// Fast joined resolve (f32): reads the packed 3x3 stats & nearest-surface
// offset from resolve-prep (1 load), filters the 2x2 nearest internal hdr
// pixels with separable Gaussian weights (4 loads, or 1 bilinear tap on flat
// same-material regions), reprojects history with 1 load when still / 1
// bilinear tap when flat / 5-tap Catmull-Rom on moving detail, clips in YCoCg,
// sharpens, and applies Skycope's one tone curve.
//
// Entry points (all share vs_resolve and the 64 B Resolve uniform):
// - fs_resolve_fast:           prepTex + rgba16float history (2 targets)
// - fs_resolve_fast_compact:   prepTex + rgb10a2unorm history + r8unorm conf (3 targets)
// - fs_resolve_noprep:         single-pass fallback (depth textureGather + 3x3 hdr), rgba16float
// - fs_resolve_noprep_compact: single-pass fallback, rgb10a2unorm + r8unorm
import { tonemap_tuned, TONE_GAIN } from "../../shaders/tone.wgsl";
import { tune_pre, tune_post, tune_photo } from "../../shaders/tune.wgsl";

@id(7401) override RESOLVE_TONE: bool = true;
@id(7402) override RESOLVE_SHARPEN: bool = true;
@id(7403) override RESOLVE_CLIP: bool = true;
@id(7404) override RESOLVE_HIST_TAPS: u32 = 5u;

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
  early: f32,         // 1: early path for sky, flat and still pixels; 0: full path
  pad: f32,
  tone_gain_rgb: vec3f, // exposure incl. the meter's (frame.js); tonemap() applies TONE_GAIN itself
  pad_gap: vec4f,
  tune: array<vec4f, 4>,
};

@group(0) @binding(0) var<uniform> R: Resolve;
@group(0) @binding(1) var hdrTex: texture_2d<f32>;
@group(0) @binding(2) var motionTex: texture_2d<f32>;
@group(0) @binding(3) var historyTex: texture_2d<f32>;
@group(0) @binding(4) var linearSampler: sampler;
@group(0) @binding(5) var prepTex: texture_2d<u32>;
@group(0) @binding(6) var confTex: texture_2d<f32>;
@group(0) @binding(7) var depthTex: texture_depth_2d;
@group(0) @binding(8) var nearestSampler: sampler;

@vertex
fn vs_resolve(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(p[i], 0.0, 1.0);
}

struct ResolveOut {
  @location(0) color: vec4f,
  @location(1) history: vec4f,
};

struct ResolveCompactOut {
  @location(0) color: vec4f,
  @location(1) history: vec4f,
  @location(2) conf: vec4f,
};

const OFF9 = array<vec2i, 9>(
  vec2i(-1, -1), vec2i(0, -1), vec2i(1, -1),
  vec2i(-1,  0), vec2i(0,  0), vec2i(1,  0),
  vec2i(-1,  1), vec2i(0,  1), vec2i(1,  1),
);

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

struct PrepInfo {
  mean: vec3f,
  sigma: vec3f,
  nearest_idx: u32,
  all_sky: bool,
  is_flat: bool,
};

fn unpack_prep(packed: vec2u) -> PrepInfo {
  let w0 = packed.x;
  let w1 = packed.y;
  let u_y = f32(w0 & 2047u) * (1.0 / 2047.0);
  let y = 4.0 * u_y * u_y;
  let co = (f32((w0 >> 11u) & 1023u) * (2.0 / 1023.0) - 1.0) * (2.0 * y);
  let cg = (f32((w0 >> 21u) & 1023u) * (2.0 / 1023.0) - 1.0) * y;
  let is_flat = (w0 >> 31u) != 0u;

  let su = vec3f(
    f32(w1 & 1023u) * (1.0 / 1023.0),
    f32((w1 >> 10u) & 511u) * (1.0 / 511.0),
    f32((w1 >> 19u) & 511u) * (1.0 / 511.0),
  );
  let su2 = su * su;
  let sigma = 0.5 * su2 / max(vec3f(1.0) - su2, vec3f(1e-4));
  let ncode = (w1 >> 28u) & 15u;
  let all_sky = ncode == 9u;
  let nearest_idx = select(min(ncode, 8u), 4u, all_sky);
  return PrepInfo(vec3f(y, co, cg), sigma, nearest_idx, all_sky, is_flat);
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

fn encode_compact(lin: vec3f) -> vec3f {
  let c = max(lin, vec3f(0.0));
  return sqrt(c / (vec3f(1.0) + c));
}

fn decode_compact_squashed(enc: vec3f) -> vec3f {
  let u = clamp(enc, vec3f(0.0), vec3f(0.9995));
  let u2 = u * u;
  let lin = u2 / max(vec3f(1.0) - u2, vec3f(1e-5));
  return squash(lin);
}

fn proximity_from_a(a: f32, sea: bool) -> f32 {
  var prox = select(0.0, 1.0, a > 0.0);
  if (a < 0.0) {
    prox = select(-a, -a - 2.0, sea);
  }
  return clamp(prox, 0.0, 1.0);
}

struct SampledNew {
  current: vec3f,
  seen: f32,
  a: f32,
};

struct GatherInput {
  uv: vec2f,
  cur: SampledNew,
  mean: vec3f,
  sigma: vec3f,
  mv: vec2f,
  is_flat: bool,
};

struct CoreResult {
  srgb: vec3f,
  res_sq: vec3f,
  conf: f32,
};

// Weighted current-frame HDR sample:
// - 1 bilinear tap on flat single-material neighbourhoods (sky, calm water, shade)
// - 4 loads (nearest 2x2) when scale >= 1.75 (0.25x, 0.11x: > 99.7% of 3x3 weight)
// - 6 loads (nearest 2x2 + 2 opposite axial neighbours) at 0.5x/1.0x (> 99.5% of 3x3 weight,
//   symmetric at texel centres, dropping only the 3 outer corners <= 0.17% weight each).
fn sample_new_hdr(ip: vec2f, base: vec2i, isize: vec2i, scale: f32, use_flat: bool) -> SampledNew {
  if (use_flat) {
    let raw = textureSampleLevel(hdrTex, linearSampler, ip / R.in_size, 0.0);
    return SampledNew(squash(max(raw.rgb, vec3f(0.0))), min(2.0 / (scale * scale), 1.0), raw.a);
  }

  let f = ip - vec2f(base);
  let k = -1.6 * scale * scale / max(scale * scale * 0.25, 1.0);
  let sx = select(-1, 1, f.x >= 0.5);
  let sy = select(-1, 1, f.y >= 0.5);
  let d0x = 0.5 - f.x;
  let d1x = f32(sx) + 0.5 - f.x;
  let d0y = 0.5 - f.y;
  let d1y = f32(sy) + 0.5 - f.y;
  let w4 = exp(vec4f(d0x * d0x, d1x * d1x, d0y * d0y, d1y * d1y) * k);
  var wsum = (w4.x + w4.y) * (w4.z + w4.w);

  let lo_px = vec2i(0);
  let hi_px = isize - 1;
  let h00 = textureLoad(hdrTex, base, 0);
  let h10 = textureLoad(hdrTex, clamp(base + vec2i(sx, 0), lo_px, hi_px), 0);
  let h01 = textureLoad(hdrTex, clamp(base + vec2i(0, sy), lo_px, hi_px), 0);
  let h11 = textureLoad(hdrTex, clamp(base + vec2i(sx, sy), lo_px, hi_px), 0);

  let c00 = squash(max(h00.rgb, vec3f(0.0)));
  let c10 = squash(max(h10.rgb, vec3f(0.0)));
  let c01 = squash(max(h01.rgb, vec3f(0.0)));
  let c11 = squash(max(h11.rgb, vec3f(0.0)));
  var sum = (c00 * w4.x + c10 * w4.y) * w4.z + (c01 * w4.x + c11 * w4.y) * w4.w;

  // Uniform branch across the frame: at 0.5x/1.0x add the 2 opposite axial taps.
  if (scale < 1.75) {
    let d2x = f32(-sx) + 0.5 - f.x;
    let d2y = f32(-sy) + 0.5 - f.y;
    let w2 = exp(vec2f(d2x * d2x, d2y * d2y) * k);
    let wx2 = w2.x * w4.z;
    let wy2 = w4.x * w2.y;
    let hx = squash(max(textureLoad(hdrTex, clamp(base + vec2i(-sx, 0), lo_px, hi_px), 0).rgb, vec3f(0.0)));
    let hy = squash(max(textureLoad(hdrTex, clamp(base + vec2i(0, -sy), lo_px, hi_px), 0).rgb, vec3f(0.0)));
    sum += hx * wx2 + hy * wy2;
    wsum += wx2 + wy2;
  }

  return SampledNew(sum / max(wsum, 1e-5), min(wsum, 1.0), h00.a);
}

fn gather_from_prep(pos: vec4f) -> GatherInput {
  let uv = pos.xy / R.out_size;
  let isize = vec2i(R.in_size);
  let ip = uv * R.in_size + R.jitter_uv * R.in_size;
  let base = clamp(vec2i(floor(ip)), vec2i(0), isize - 1);
  let scale = R.out_size.x / R.in_size.x;

  let prep = unpack_prep(textureLoad(prepTex, base, 0).xy);
  let use_flat = (R.early > 0.5) && prep.is_flat;
  let cur = sample_new_hdr(ip, base, isize, scale, use_flat);
  let mv_px = select(base, clamp(base + OFF9[prep.nearest_idx], vec2i(0), isize - 1), R.dilate > 0.5 && !prep.all_sky);
  let mv = textureLoad(motionTex, mv_px, 0).xy;
  return GatherInput(uv, cur, prep.mean, prep.sigma, mv, prep.is_flat);
}

fn gather_from_halfprep(pos: vec4f) -> GatherInput {
  let uv = pos.xy / R.out_size;
  let isize = vec2i(R.in_size);
  let ip = uv * R.in_size + R.jitter_uv * R.in_size;
  let base = clamp(vec2i(floor(ip)), vec2i(0), isize - 1);
  let scale = R.out_size.x / R.in_size.x;

  let prep_coord = base >> vec2u(1u);
  let prep = unpack_prep(textureLoad(prepTex, prep_coord, 0).xy);
  let use_flat = (R.early > 0.5) && prep.is_flat;
  var mean = prep.mean;
  var sigma = prep.sigma;
  var cur: SampledNew;
  if (!use_flat) {
    let f = ip - vec2f(base);
    let k = -1.6 * scale * scale / max(scale * scale * 0.25, 1.0);
    let sx = select(-1, 1, f.x >= 0.5);
    let sy = select(-1, 1, f.y >= 0.5);
    let d0x = 0.5 - f.x;
    let d1x = f32(sx) + 0.5 - f.x;
    let d0y = 0.5 - f.y;
    let d1y = f32(sy) + 0.5 - f.y;
    let w4 = exp(vec4f(d0x * d0x, d1x * d1x, d0y * d0y, d1y * d1y) * k);
    var wsum = (w4.x + w4.y) * (w4.z + w4.w);
    let lo_px = vec2i(0);
    let hi_px = isize - 1;
    let h00 = textureLoad(hdrTex, base, 0);
    let c00 = squash(max(h00.rgb, vec3f(0.0)));
    let c10 = squash(max(textureLoad(hdrTex, clamp(base + vec2i(sx, 0), lo_px, hi_px), 0).rgb, vec3f(0.0)));
    let c01 = squash(max(textureLoad(hdrTex, clamp(base + vec2i(0, sy), lo_px, hi_px), 0).rgb, vec3f(0.0)));
    let c11 = squash(max(textureLoad(hdrTex, clamp(base + vec2i(sx, sy), lo_px, hi_px), 0).rgb, vec3f(0.0)));
    var sum = (c00 * w4.x + c10 * w4.y) * w4.z + (c01 * w4.x + c11 * w4.y) * w4.w;
    let y00 = to_ycocg(c00); let y10 = to_ycocg(c10); let y01 = to_ycocg(c01); let y11 = to_ycocg(c11);
    var m1 = y00 + y10 + y01 + y11;
    var m2 = y00 * y00 + y10 * y10 + y01 * y01 + y11 * y11;
    var inv_n = 0.25;
    if (scale < 1.75) {
      let d2x = f32(-sx) + 0.5 - f.x;
      let d2y = f32(-sy) + 0.5 - f.y;
      let w2 = exp(vec2f(d2x * d2x, d2y * d2y) * k);
      let wx2 = w2.x * w4.z;
      let wy2 = w4.x * w2.y;
      let hx = squash(max(textureLoad(hdrTex, clamp(base + vec2i(-sx, 0), lo_px, hi_px), 0).rgb, vec3f(0.0)));
      let hy = squash(max(textureLoad(hdrTex, clamp(base + vec2i(0, -sy), lo_px, hi_px), 0).rgb, vec3f(0.0)));
      sum += hx * wx2 + hy * wy2;
      wsum += wx2 + wy2;
      let yx = to_ycocg(hx); let yy = to_ycocg(hy);
      m1 += yx + yy;
      m2 += yx * yx + yy * yy;
      inv_n = 1.0 / 6.0;
    }
    mean = m1 * inv_n;
    sigma = max(sqrt(max(m2 * inv_n - mean * mean, vec3f(0.0))) * 1.1, prep.sigma * 0.85);
    cur = SampledNew(sum / max(wsum, 1e-5), min(wsum, 1.0), h00.a);
  } else {
    cur = sample_new_hdr(ip, base, isize, scale, true);
  }

  var mv_px = base;
  if (R.dilate > 0.5) {
    let p0 = vec2i(floor(ip - 0.5));
    let gd = textureGather(depthTex, nearestSampler, (vec2f(p0) + 1.0) / R.in_size);
    var bz = gd.w;
    var bo = vec2i(0, 0);
    if (gd.z > bz) { bz = gd.z; bo = vec2i(1, 0); }
    if (gd.x > bz) { bz = gd.x; bo = vec2i(0, 1); }
    if (gd.y > bz) { bz = gd.y; bo = vec2i(1, 1); }
    if (bz > 0.0) { mv_px = clamp(p0 + bo, vec2i(0), isize - 1); }
  }
  let mv = textureLoad(motionTex, mv_px, 0).xy;
  return GatherInput(uv, cur, mean, sigma, mv, prep.is_flat);
}

fn gather_noprep(pos: vec4f) -> GatherInput {
  let uv = pos.xy / R.out_size;
  let isize = vec2i(R.in_size);
  let inv_in = 1.0 / R.in_size;
  let ip = uv * R.in_size + R.jitter_uv * R.in_size;
  let base = clamp(vec2i(floor(ip)), vec2i(0), isize - 1);
  let scale = R.out_size.x / R.in_size.x;

  let f = ip - vec2f(base);
  let k = -1.6 * scale * scale / max(scale * scale * 0.25, 1.0);
  let dx_v = vec3f(-0.5 - f.x, 0.5 - f.x, 1.5 - f.x);
  let dy_v = vec3f(-0.5 - f.y, 0.5 - f.y, 1.5 - f.y);
  let wx = exp(dx_v * dx_v * k);
  let wy = exp(dy_v * dy_v * k);

  var sum = vec3f(0.0);
  var wsum = 0.0;
  var m1 = vec3f(0.0);
  var m2 = vec3f(0.0);
  var a = 0.0;
  var same_mat = true;
  var first_m = 0u;
  for (var dy = -1; dy <= 1; dy++) {
    let wy_i = wy[dy + 1];
    for (var dx = -1; dx <= 1; dx++) {
      let px = clamp(base + vec2i(dx, dy), vec2i(0), isize - 1);
      let h = textureLoad(hdrTex, px, 0);
      let c = squash(max(h.rgb, vec3f(0.0)));
      let y = to_ycocg(c);
      m1 += y;
      m2 += y * y;
      let w = wx[dx + 1] * wy_i;
      sum += c * w;
      wsum += w;
      let m = select(select(1u, 2u, h.a <= -1.5), 0u, h.a > 0.0);
      if (dx == -1 && dy == -1) { first_m = m; }
      if (dx == 0 && dy == 0) { a = h.a; }
      same_mat = same_mat && (m == first_m);
    }
  }
  let mean = m1 * (1.0 / 9.0);
  let sigma = sqrt(max(m2 * (1.0 / 9.0) - mean * mean, vec3f(0.0)));

  let g0 = textureGather(depthTex, nearestSampler, vec2f(base) * inv_in);
  let g1 = textureGather(depthTex, nearestSampler, (vec2f(base) + vec2f(1.0, 0.0)) * inv_in);
  let g2 = textureGather(depthTex, nearestSampler, (vec2f(base) + vec2f(0.0, 1.0)) * inv_in);
  let z11 = textureLoad(depthTex, clamp(base + vec2i(1, 1), vec2i(0), isize - 1), 0);
  let zs = array<f32, 9>(g0.w, g0.z, g1.z, g0.x, g0.y, g1.y, g2.x, g2.y, z11);
  var nearest = 0.0;
  var nearest_idx = 4u;
  for (var idx = 0u; idx < 9u; idx++) {
    if (zs[idx] > nearest) {
      nearest = zs[idx];
      nearest_idx = idx;
    }
  }
  let mv_px = select(base, clamp(base + OFF9[nearest_idx], vec2i(0), isize - 1), R.dilate > 0.5 && nearest > 0.0);
  let mv = textureLoad(motionTex, mv_px, 0).xy;
  let max_sig = max(sigma.x, max(sigma.y, sigma.z));
  let is_flat = same_mat && (max_sig < 0.0025);
  let cur = SampledNew(sum / max(wsum, 1e-5), min(wsum, 1.0), a);
  return GatherInput(uv, cur, mean, sigma, mv, is_flat);
}

fn finish_with_history(g: GatherInput, has_hist: bool, h_sq: vec3f, h_conf_raw: f32) -> CoreResult {
  let sea = g.cur.a <= -1.5;
  let early_on = R.early > 0.5;
  var res = g.cur.current;
  var conf = g.cur.seen;
  if (has_hist) {
    let hc = to_ycocg(h_sq);
    var clipped = hc;
    var k = 0.0;
    if (RESOLVE_CLIP) {
      let ext = max(R.gamma * g.sigma, vec3f(1e-4));
      let off = hc - g.mean;
      k = max(max(abs(off.x) / ext.x, abs(off.y) / ext.y), abs(off.z) / ext.z);
      clipped = select(hc, g.mean + off / k, k > 1.0);
    }
    let cap = select(R.land_cap, R.sea_cap, sea);
    let hconf = min(h_conf_raw, cap) * select(1.0, R.clip_cut, k > 1.5);
    let alpha = clamp(g.cur.seen / (g.cur.seen + hconf), 1.0 / cap, 1.0);
    res = mix(from_ycocg(clipped), g.cur.current, alpha);
    conf = min(hconf + g.cur.seen, cap);
  }

  var shown: vec3f;
  if (!RESOLVE_SHARPEN || (early_on && g.is_flat) || R.sharpen <= 0.0) {
    shown = unsquash(res);
  } else {
    let ry = to_ycocg(res);
    let bound = 2.0 * g.sigma + 1e-3;
    let sharp = clamp(ry + (ry - g.mean) * R.sharpen, g.mean - bound, g.mean + bound);
    shown = unsquash(from_ycocg(sharp));
  }

  let prox = proximity_from_a(g.cur.a, sea);
  var srgb = clamp(shown, vec3f(0.0), vec3f(1.0));
  if (RESOLVE_TONE) {
    srgb = tune_post(tonemap_tuned(tune_pre(max(shown, vec3f(0.0)) * (R.tone_gain_rgb.g / TONE_GAIN), R.tune), R.adapt, prox, tune_photo(R.tune)), R.tune); // the meter's exposure rides in the gain (frame.js)
  }
  return CoreResult(srgb, max(res, vec3f(0.0)), conf);
}

fn resolve_16f(pos_xy: vec2f, g: GatherInput) -> ResolveOut {
  let prev = g.uv + g.mv;
  let inside = all(prev >= vec2f(0.0)) && all(prev <= vec2f(1.0));
  let has_hist = R.history_ok > 0.5 && inside;
  var h_sq = vec3f(0.0);
  var h_conf = 0.0;
  if (has_hist) {
    var h: vec4f;
    if (RESOLVE_HIST_TAPS == 1u) {
      h = textureSampleLevel(historyTex, linearSampler, prev, 0.0);
    } else {
      let early_on = R.early > 0.5;
      let is_still = abs(g.mv.x) * R.out_size.x < 0.01 && abs(g.mv.y) * R.out_size.y < 0.01;
      if (early_on && is_still) {
        let ipos = clamp(vec2i(pos_xy), vec2i(0), vec2i(R.out_size) - 1);
        h = textureLoad(historyTex, ipos, 0);
      } else if (early_on && g.is_flat) {
        h = textureSampleLevel(historyTex, linearSampler, prev, 0.0);
      } else {
        h = history_cr(prev);
      }
    }
    h_sq = max(h.rgb, vec3f(0.0));
    h_conf = h.a;
  }
  let r = finish_with_history(g, has_hist, h_sq, h_conf);
  return ResolveOut(vec4f(r.srgb, 1.0), vec4f(r.res_sq, r.conf));
}

fn resolve_compact(pos_xy: vec2f, g: GatherInput) -> ResolveCompactOut {
  let prev = g.uv + g.mv;
  let inside = all(prev >= vec2f(0.0)) && all(prev <= vec2f(1.0));
  let has_hist = R.history_ok > 0.5 && inside;
  let max_cap = max(max(R.land_cap, R.sea_cap), 1.0);
  var h_sq = vec3f(0.0);
  var h_conf = 0.0;
  if (has_hist) {
    var h: vec4f;
    if (RESOLVE_HIST_TAPS == 1u) {
      h = textureSampleLevel(historyTex, linearSampler, prev, 0.0);
      h_conf = textureSampleLevel(confTex, linearSampler, prev, 0.0).r * max_cap;
    } else {
      let early_on = R.early > 0.5;
      let is_still = abs(g.mv.x) * R.out_size.x < 0.01 && abs(g.mv.y) * R.out_size.y < 0.01;
      if (early_on && is_still) {
        let ipos = clamp(vec2i(pos_xy), vec2i(0), vec2i(R.out_size) - 1);
        h = textureLoad(historyTex, ipos, 0);
        h_conf = textureLoad(confTex, ipos, 0).r * max_cap;
      } else if (early_on && g.is_flat) {
        h = textureSampleLevel(historyTex, linearSampler, prev, 0.0);
        h_conf = textureSampleLevel(confTex, linearSampler, prev, 0.0).r * max_cap;
      } else {
        h = history_cr(prev);
        h_conf = textureSampleLevel(confTex, linearSampler, prev, 0.0).r * max_cap;
      }
    }
    h_sq = decode_compact_squashed(h.rgb);
  }
  let r = finish_with_history(g, has_hist, h_sq, h_conf);
  let enc = encode_compact(unsquash(r.res_sq));
  return ResolveCompactOut(vec4f(r.srgb, 1.0), vec4f(enc, 1.0), vec4f(clamp(r.conf / max_cap, 0.0, 1.0), 0.0, 0.0, 1.0));
}

@fragment
fn fs_resolve_fast(@builtin(position) pos: vec4f) -> ResolveOut {
  return resolve_16f(pos.xy, gather_from_prep(pos));
}

@fragment
fn fs_resolve_halfprep(@builtin(position) pos: vec4f) -> ResolveOut {
  return resolve_16f(pos.xy, gather_from_halfprep(pos));
}

@fragment
fn fs_resolve_fast_compact(@builtin(position) pos: vec4f) -> ResolveCompactOut {
  return resolve_compact(pos.xy, gather_from_prep(pos));
}

@fragment
fn fs_resolve_noprep(@builtin(position) pos: vec4f) -> ResolveOut {
  return resolve_16f(pos.xy, gather_noprep(pos));
}

@fragment
fn fs_resolve_noprep_compact(@builtin(position) pos: vec4f) -> ResolveCompactOut {
  return resolve_compact(pos.xy, gather_noprep(pos));
}
