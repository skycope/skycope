// The joined frame's resolve: rebuild the output from few jittered pixels
// and earlier frames, then Skycope's one tone curve. Writes the canvas and
// the next history (rgb, and confidence in alpha).
//
// - New samples: the 3x3 internal pixels nearest the output pixel, each
//   weighted by its true distance (its jittered position) from the output
//   pixel's centre. Their summed weight says how much this frame saw here.
// - History: read with a 5-tap Catmull-Rom (sharp; bilinear softens every
//   frame), at the position the nearest surface in the 3x3 came from.
// - Clamp: history clipped toward the 3x3 mean, into mean +- gamma * sigma
//   (YCoCg of squashed colour, so glints do not ghost or flicker).
// - Confidence: history alpha accumulates seen weight (decaying, capped);
//   the blend is new weight / (new + confidence). Clipping and leaving the
//   screen cut confidence. The cap sets the longest memory: land, sky ~1/10,
//   sea 1/4 (waves move without motion vectors).
//
// hdr alpha (see src/joined/sea-adapter.js): > 0 land (distance), 0 core
// sky, [-1, 0) the sky background (proximity -a), <= -2 sea (proximity -a - 2).
import { tonemap_tuned, TONE_GAIN } from "../../shaders/tone.wgsl";
import { tune_pre, tune_post, tune_photo } from "../../shaders/tune.wgsl";

struct Resolve {
  jitter_uv: vec2f,   // this frame's jitter as a uv offset into the hdr image
  history_ok: f32,
  adapt: f32,         // tone_adapt(night, cover)
  in_size: vec2f,
  out_size: vec2f,
  land_cap: f32,      // confidence cap on land and sky (frames of memory)
  sea_cap: f32,       // ... on the sea
  sharpen: f32,       // 0 .. 1, light unsharp from the 3x3
  gamma: f32,         // variance clip width
  clip_cut: f32,      // confidence kept when the history clips hard (k > 1.5)
  dilate: f32,        // 1: motion from the nearest surface in the 3x3; 0: own pixel
  pad: vec2f,
  tone_gain_rgb: vec3f, // exposure incl. the meter's (frame.js); tonemap() applies TONE_GAIN itself
  pad_gap: vec4f,
  tune: array<vec4f, 4>,
};

@group(0) @binding(0) var<uniform> R: Resolve;
@group(0) @binding(1) var hdrTex: texture_2d<f32>;
@group(0) @binding(2) var motionTex: texture_2d<f32>;
@group(0) @binding(3) var historyTex: texture_2d<f32>;
@group(0) @binding(4) var linearSampler: sampler;
@group(0) @binding(5) var depthTex: texture_depth_2d;

@vertex
fn vs_resolve(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(p[i], 0.0, 1.0);
}

struct ResolveOut {
  @location(0) color: vec4f,
  @location(1) history: vec4f,
};

fn luma(c: vec3f) -> f32 {
  return dot(c, vec3f(0.2126, 0.7152, 0.0722));
}
fn squash(c: vec3f) -> vec3f {
  return c / (1.0 + luma(c));
}
fn unsquash(c: vec3f) -> vec3f {
  return c / max(1.0 - luma(c), 1e-3);
}
fn to_ycocg(c: vec3f) -> vec3f {
  return vec3f(0.25 * c.r + 0.5 * c.g + 0.25 * c.b, 0.5 * c.r - 0.5 * c.b, -0.25 * c.r + 0.5 * c.g - 0.25 * c.b);
}
fn from_ycocg(c: vec3f) -> vec3f {
  return vec3f(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z);
}

// Catmull-Rom in 5 bilinear taps (the corners dropped).
fn history_cr(uv: vec2f) -> vec4f {
  let size = R.out_size;
  let pos = uv * size;
  let c = floor(pos - 0.5) + 0.5;
  let f = pos - c;
  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  let w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  let w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  let w3 = f * f * (-0.5 + 0.5 * f);
  let w12 = w1 + w2;
  let t0 = (c - 1.0) / size;
  let t3 = (c + 2.0) / size;
  let t12 = (c + w2 / w12) / size;
  var acc = vec4f(0.0);
  acc += textureSampleLevel(historyTex, linearSampler, vec2f(t12.x, t0.y), 0.0) * (w12.x * w0.y);
  acc += textureSampleLevel(historyTex, linearSampler, vec2f(t0.x, t12.y), 0.0) * (w0.x * w12.y);
  acc += textureSampleLevel(historyTex, linearSampler, vec2f(t12.x, t12.y), 0.0) * (w12.x * w12.y);
  acc += textureSampleLevel(historyTex, linearSampler, vec2f(t3.x, t12.y), 0.0) * (w3.x * w12.y);
  acc += textureSampleLevel(historyTex, linearSampler, vec2f(t12.x, t3.y), 0.0) * (w12.x * w3.y);
  let wsum = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
  return acc / wsum;
}

@fragment
fn fs_resolve(@builtin(position) pos: vec4f) -> ResolveOut {
  let uv = pos.xy / R.out_size;
  let isize = vec2i(R.in_size);
  // Where this output pixel's centre falls in the jittered internal image.
  let ip = uv * R.in_size + R.jitter_uv * R.in_size;
  let base = vec2i(floor(ip));
  // Output pixels per internal pixel: the kernel is in output pixels, but
  // never narrower than the internal spacing.
  let scale = R.out_size.x / R.in_size.x;

  var sum = vec3f(0.0);
  var wsum = 0.0;
  var m1 = vec3f(0.0);
  var m2 = vec3f(0.0);
  var nearest = 0.0;
  var nearestPx = clamp(base, vec2i(0), isize - 1);
  var bestW = -1.0;
  var bestPx = nearestPx;
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let px = clamp(base + vec2i(dx, dy), vec2i(0), isize - 1);
      let c = squash(max(textureLoad(hdrTex, px, 0).rgb, vec3f(0.0)));
      let y = to_ycocg(c);
      m1 += y;
      m2 += y * y;
      // Distance from this sample's (jittered) centre to the output pixel
      // centre, in output pixels.
      let d = (vec2f(px) + 0.5 - ip) * scale;
      let w = exp(-1.6 * dot(d, d) / max(scale * scale * 0.25, 1.0));
      sum += c * w;
      wsum += w;
      if (w > bestW) { bestW = w; bestPx = px; }
      let z = textureLoad(depthTex, px, 0);
      if (z > nearest) { nearest = z; nearestPx = px; }
    }
  }
  let current = sum / max(wsum, 1e-5);
  let mean = m1 / 9.0;
  let sigma = sqrt(max(m2 / 9.0 - mean * mean, vec3f(0.0)));

  let a = textureLoad(hdrTex, bestPx, 0).a;
  let sea = a <= -1.5;
  let mv = textureLoad(motionTex, select(clamp(base, vec2i(0), isize - 1), nearestPx, R.dilate > 0.5), 0).xy;
  let prev = uv + mv;
  let inside = all(prev >= vec2f(0.0)) && all(prev <= vec2f(1.0));

  // New weight this frame saw: about 1 where a sample sits on the pixel.
  let seen = min(wsum, 1.0);
  var res = current;
  var conf = seen;
  if (R.history_ok > 0.5 && inside) {
    let h = history_cr(prev);
    let hc = to_ycocg(squash(max(h.rgb, vec3f(0.0))));
    // Clip toward the mean (not a per-channel clamp): keeps the hue.
    let lo = mean - R.gamma * sigma;
    let hi = mean + R.gamma * sigma;
    let centre = 0.5 * (lo + hi);
    let ext = max(0.5 * (hi - lo), vec3f(1e-4));
    let off = hc - centre;
    let k = max(max(abs(off.x) / ext.x, abs(off.y) / ext.y), abs(off.z) / ext.z);
    let clipped = select(hc, centre + off / k, k > 1.0);
    let cap = select(R.land_cap, R.sea_cap, sea);
    // Clipping hard means the history was wrong here: trust it less.
    let hconf = min(h.a, cap) * select(1.0, R.clip_cut, k > 1.5);
    let alpha = clamp(seen / (seen + hconf), 1.0 / cap, 1.0);
    res = mix(from_ycocg(clipped), current, alpha);
    conf = min(hconf + seen, cap);
  }

  // Light sharpen: push away from the local mean, bounded by the 3x3.
  let ry = to_ycocg(res);
  let sharp = clamp(ry + (ry - mean) * R.sharpen, mean - 2.0 * sigma - 1e-3, mean + 2.0 * sigma + 1e-3);
  let shown = unsquash(from_ycocg(select(ry, sharp, R.sharpen > 0.0)));
  let hist = unsquash(res);

  var prox = select(0.0, 1.0, a > 0.0);
  if (a < 0.0) {
    prox = select(-a, -a - 2.0, sea);
  }
  let srgb = tune_post(tonemap_tuned(tune_pre(max(shown, vec3f(0.0)) * (R.tone_gain_rgb.g / TONE_GAIN), R.tune), R.adapt, clamp(prox, 0.0, 1.0), tune_photo(R.tune)), R.tune); // the meter's exposure rides in the gain (frame.js)
  return ResolveOut(vec4f(srgb, 1.0), vec4f(max(hist, vec3f(0.0)), conf));
}
