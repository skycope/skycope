// Lean single-pass branchless resolve fragments (Variants 1 and 4) + trivial
// canvas copy fragment (for Variants 3 and 5).
// - Variant 1 (fs_resolve_lean): no prep pass, 1 textureGather 2x2 depth,
//   1 center load + 4 corner bilinears (mean/sigma from those 5) + 1 bilinear
//   current, rational polynomial weights (no exp), Y-channel squash, exact tonemap().
// - Variant 4 (fs_resolve_fasttone): zero-prep branchless fragment with exact
//   3x3 hdr + 3x3 depth gather, rational polynomial weights (no exp), fast
//   tonemap (CPU-hoisted adapt constants, uniform daytime skip of night rods,
//   2-sqrt cubic sRGB fit with zero pow(), proximity-aware grade skip) and
//   inline YCoCg blend+sharpen.
// - Ablation overrides (compile-time dead-code elimination):
//   RESOLVE_TONE, RESOLVE_SHARPEN, RESOLVE_CLIP, RESOLVE_HIST_TAPS (1 or 5).
import { tonemap_tuned, TONE_GAIN } from "../../shaders/tone.wgsl";
import { tune_pre, tune_post, tune_photo } from "../../shaders/tune.wgsl";

@id(7401) override RESOLVE_TONE: bool = true;
@id(7402) override RESOLVE_SHARPEN: bool = true;
@id(7403) override RESOLVE_CLIP: bool = true;
@id(7404) override RESOLVE_HIST_TAPS: u32 = 5u;

struct Resolve {
  jitter_uv: vec2f,
  history_ok: f32,
  adapt: f32,
  in_size: vec2f,
  out_size: vec2f,
  land_cap: f32,
  sea_cap: f32,
  sharpen: f32,
  gamma: f32,
  clip_cut: f32,
  dilate: f32,
  early: f32,
  film_sat: f32, // FILM_SAT (tone.wgsl); 1 = off
  tone_gain_rgb: vec3f,
  rods: f32,
  daylight: f32,
  vib_scale: f32,
  dof: vec2f, // depth of field: x focus distance (m), y widest blur (output px); 0 = off
  tune: array<vec4f, 4>,
};

@group(0) @binding(0) var<uniform> R: Resolve;
@group(0) @binding(1) var hdrTex: texture_2d<f32>;
@group(0) @binding(2) var motionTex: texture_2d<f32>;
@group(0) @binding(3) var historyTex: texture_2d<f32>;
@group(0) @binding(4) var linearSampler: sampler;
@group(0) @binding(5) var depthTex: texture_depth_2d;
@group(0) @binding(6) var nearestSampler: sampler;
@group(0) @binding(7) var copyTex: texture_2d<f32>;

@vertex
fn vs_resolve(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(p[i], 0.0, 1.0);
}

struct ResolveOut {
  @location(0) color: vec4f,
  @location(1) history: vec4f,
};

// Cheapest highlight-preserving squash: reuse YCoCg Y directly (zero dot/max3).
// y_sq = y_raw / (1 + y_raw.x) has exact inverse y_raw = y_sq / (1 - y_sq.x).
fn to_ycocg(c: vec3f) -> vec3f {
  return vec3f(0.25 * c.r + 0.5 * c.g + 0.25 * c.b, 0.5 * c.r - 0.5 * c.b, -0.25 * c.r + 0.5 * c.g - 0.25 * c.b);
}
fn from_ycocg(c: vec3f) -> vec3f {
  return vec3f(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z);
}
fn squash_ycocg_fast(raw: vec3f) -> vec3f {
  let y = to_ycocg(max(raw, vec3f(0.0)));
  return y / (1.0 + y.x);
}
fn unsquash_ycocg_fast(y: vec3f) -> vec3f {
  return from_ycocg(y / max(1.0 - y.x, 1e-3));
}

// Rational approximation to exp(-x) for x >= 0 (no SFU exp).
fn fast_exp_neg(x: f32) -> f32 {
  return 1.0 / (1.0 + x * (1.0 + x * (0.5 + 0.1666667 * x)));
}
fn fast_exp_neg3(x: vec3f) -> vec3f {
  return 1.0 / (vec3f(1.0) + x * (vec3f(1.0) + x * (vec3f(0.5) + 0.1666667 * x)));
}
fn luma(c: vec3f) -> f32 {
  return dot(c, vec3f(0.2126, 0.7152, 0.0722));
}
fn squash_ycocg_luma(raw: vec3f) -> vec3f {
  let pos = max(raw, vec3f(0.0));
  return to_ycocg(pos / (1.0 + luma(pos)));
}
fn unsquash_luma(c: vec3f) -> vec3f {
  return c / max(1.0 - luma(c), 1e-3);
}

// 5-tap Catmull-Rom (only compiled when RESOLVE_HIST_TAPS != 1u).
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
  let inv_s = 1.0 / size;
  let t0 = (c - 1.0) * inv_s;
  let t3 = (c + 2.0) * inv_s;
  let t12 = (c + w2 / w12) * inv_s;
  var acc = textureSampleLevel(historyTex, linearSampler, vec2f(t12.x, t0.y), 0.0) * (w12.x * w0.y);
  acc += textureSampleLevel(historyTex, linearSampler, vec2f(t0.x, t12.y), 0.0) * (w0.x * w12.y);
  acc += textureSampleLevel(historyTex, linearSampler, vec2f(t12.x, t12.y), 0.0) * (w12.x * w12.y);
  acc += textureSampleLevel(historyTex, linearSampler, vec2f(t3.x, t12.y), 0.0) * (w3.x * w12.y);
  acc += textureSampleLevel(historyTex, linearSampler, vec2f(t12.x, t3.y), 0.0) * (w12.x * w3.y);
  return acc / (w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y);
}

// Exact Skycope tone curve + coastal grade with CPU-hoisted adapt constants,
// uniform daytime skip of night rod adaptation, proximity-aware grade skip,
// and a 2-sqrt cubic sRGB fit (max error < 0.1/255, zero pow/log2/exp2).
fn tonemap_fast(hdr: vec3f, prox: f32) -> vec3f {
  var color = max(hdr * R.tone_gain_rgb, vec3f(0.0));
  if (R.rods > 0.0) {
    let scotopic = dot(color, vec3f(0.06, 0.56, 0.38));
    let warm = clamp((color.r - color.b) / max(color.r, 1e-4), 0.0, 1.0);
    let flame = smoothstep(0.7, 0.88, warm) * smoothstep(0.004, 0.03, scotopic);
    let cones = max(smoothstep(0.18, 0.55, warm) * smoothstep(0.08, 0.3, scotopic), flame);
    color = mix(color, vec3f(0.72, 0.9, 1.35) * scotopic, R.rods * 0.6 * (1.0 - smoothstep(0.25, 1.5, scotopic)) * (1.0 - 0.9 * cones));
  }
  if (R.film_sat != 1.0) {
    let film_y = max(dot(color, vec3f(0.2126, 0.7152, 0.0722)), 1e-6);
    let film = film_y * pow(max(color, vec3f(1e-6)) / film_y, vec3f(R.film_sat));
    color = mix(color, film * film_y / max(dot(film, vec3f(0.2126, 0.7152, 0.0722)), 1e-6), 1.0 - R.rods);
  }
  // Toe: half by the lowest channel, half on luminance (tone.wgsl).
  let toe_low = min(min(color.r, min(color.g, color.b)), 0.1);
  let toe_y = dot(color, vec3f(0.2126, 0.7152, 0.0722));
  let toe = min(toe_y, 0.1);
  color = max(0.5 * (color - toe_low * (0.8 - 4.0 * toe_low) + color * max(1.0 - toe * (0.8 - 4.0 * toe) / max(toe_y, 1e-5), 0.0)), vec3f(0.0));
  let peak = max(color.r, max(color.g, color.b));
  if (peak >= 0.76) {
    let new_peak = 1.0 - 0.0576 / (peak - 0.52);
    color *= new_peak / peak;
    color = mix(color, vec3f(new_peak), 1.0 - 1.0 / (0.15 * (peak - new_peak) + 1.0));
  }
  let luma = dot(color, vec3f(0.2126, 0.7152, 0.0722));
  let top = max(color.r, max(color.g, color.b));
  let chroma = (top - min(color.r, min(color.g, color.b))) / max(top, 1e-4);
  let base = max(vec3f(luma) + (color - luma) * (1.0 + R.vib_scale * (1.0 - chroma)), vec3f(0.0));

  var mapped = base;
  if (R.daylight > 0.0) {
    let y = dot(base, vec3f(0.2126, 0.7152, 0.0722));
    let pk = max(base.r, max(base.g, base.b));
    let rich_term = 0.2 * (1.0 - smoothstep(0.7, 1.0, pk));
    if (prox <= 0.0) {
      mapped = base + (base - y) * rich_term * R.daylight;
    } else {
      let floor_c = min(base.r, min(base.g, base.b));
      let shade = 1.0 - smoothstep(0.0, 0.26, y);
      let lift = shade * y / (y + 0.052);
      let ch = floor_c / max(pk, 0.001);
      let bias = base * lift * 0.35;
      let contrast = 0.19 * (y - 0.27) * (1.0 - y) * smoothstep(0.0, 0.16, y);
      let neutral = smoothstep(0.62, 0.9, ch); // near-grey keeps its grey (tone.wgsl)
      let vivid = 0.34 * (ch * (1.0 - neutral) + 0.15 * (1.0 - pk)) + rich_term * (1.0 - 0.6 * neutral);
      let graded = max(base + R.daylight * (bias + contrast + (base - y) * vivid * base / max(max(base, vec3f(y)), vec3f(1e-5))), vec3f(0.0));
      if (prox >= 1.0) {
        mapped = graded;
      } else {
        let far = base + (base - y) * rich_term * R.daylight;
        mapped = mix(far, graded, prox);
      }
    }
  }
  mapped = clamp(mapped, vec3f(0.0), vec3f(1.0));
  let u = sqrt(sqrt(mapped));
  let hi = -0.0723276 + u * (0.2602156 + u * (0.9440800 - 0.1319680 * u));
  return select(hi, mapped * 12.92, mapped <= vec3f(0.0031308));
}


// Depth of field (?blur=on): how far a point is from sharp, in output pixels.
// Depth is reverse-Z infinite (near 0.05 m): distance = 0.05 / depth.
fn dof_coc(z: f32) -> f32 {
  let dist = 0.05 / max(z, 1e-6);
  let far = smoothstep(1.5, 4.5, dist / max(R.dof.x, 0.5));
  let near = 1.0 - smoothstep(0.45, 1.0, dist);
  return max(far, near) * R.dof.y;
}

// A soft disc of four taps round uv (the input is half size and bilinear, so
// four read as a disc; six cost 0.13 ms on the shore view), each weighted by its own blur so the
// sharp cat and leaves in front of a soft background do not smear into it.
fn dof_blur(uv: vec2f, shown: vec3f) -> vec3f {
  let coc = dof_coc(textureSampleLevel(depthTex, nearestSampler, uv, 0u));
  if (coc < 0.6) { return shown; }
  let px = coc / R.out_size;
  var sum = shown;
  var wsum = 1.0;
  for (var i = 0; i < 4; i++) {
    let a = f32(i) * 1.5708 + 0.46;
    let t = uv + vec2f(cos(a), sin(a)) * px;
    let tc = dof_coc(textureSampleLevel(depthTex, nearestSampler, t, 0u));
    let w = clamp(tc / coc, 0.0, 1.0);
    sum += textureSampleLevel(hdrTex, linearSampler, t, 0.0).rgb * w;
    wsum += w;
  }
  return mix(shown, sum / wsum, clamp(coc / 2.5, 0.0, 1.0));
}

@fragment
fn fs_resolve_lean(@builtin(position) pos: vec4f) -> ResolveOut {
  let uv = pos.xy / R.out_size;
  let isize = vec2i(R.in_size);
  let inv_in = 1.0 / R.in_size;
  let ip = uv * R.in_size + R.jitter_uv * R.in_size;
  let base = clamp(vec2i(floor(ip)), vec2i(0), isize - 1);
  let lo_px = vec2i(0);
  let hi_px = isize - 1;
  let scale = R.out_size.x / R.in_size.x;
  let k_pos = 1.6 * scale * scale / max(scale * scale * 0.25, 1.0);

  // Full 3x3 coverage in 6 fetches (branchless, no exp):
  // - 1 point load at base (centre colour + hdr.a)
  // - 4 corner bilinear taps at base + 0.5 +- 0.75 covering all 8 neighbours
  // - 1 hardware-bilinear tap at exact jittered ip for current
  let h0 = textureLoad(hdrTex, base, 0);
  let y0 = squash_ycocg_fast(h0.rgb);
  let bc = vec2f(base) + 0.5;
  let yTL = squash_ycocg_fast(textureSampleLevel(hdrTex, linearSampler, (bc + vec2f(-0.75, -0.75)) * inv_in, 0.0).rgb);
  let yTR = squash_ycocg_fast(textureSampleLevel(hdrTex, linearSampler, (bc + vec2f( 0.75, -0.75)) * inv_in, 0.0).rgb);
  let yBL = squash_ycocg_fast(textureSampleLevel(hdrTex, linearSampler, (bc + vec2f(-0.75,  0.75)) * inv_in, 0.0).rgb);
  let yBR = squash_ycocg_fast(textureSampleLevel(hdrTex, linearSampler, (bc + vec2f( 0.75,  0.75)) * inv_in, 0.0).rgb);
  let cur_y = squash_ycocg_fast(textureSampleLevel(hdrTex, linearSampler, ip * inv_in, 0.0).rgb);

  // Analytic seen weight (no exp) from distance to nearest 2x2 centres.
  let f = ip - vec2f(base);
  let sx = select(-1.0, 1.0, f.x >= 0.5);
  let sy = select(-1.0, 1.0, f.y >= 0.5);
  let d0x = 0.5 - f.x;
  let d1x = sx + 0.5 - f.x;
  let d0y = 0.5 - f.y;
  let d1y = sy + 0.5 - f.y;
  let wsum = (fast_exp_neg(d0x * d0x * k_pos) + fast_exp_neg(d1x * d1x * k_pos))
           * (fast_exp_neg(d0y * d0y * k_pos) + fast_exp_neg(d1y * d1y * k_pos));
  let seen = min(wsum, 1.0);

  let mean = (y0 + yTL + yTR + yBL + yBR) * 0.2;
  let m2 = (y0 * y0 + yTL * yTL + yTR * yTR + yBL * yBL + yBR * yBR) * 0.2;
  let sigma = sqrt(max(m2 - mean * mean, vec3f(0.0))) * 1.45;

  // Motion of the nearest surface in the 3x3 (4 gathers at the pixel's corners):
  // the 2x2 around ip left moving edges a little stair-stepped.
  var best_z = 0.0;
  var best_off = vec2i(0, 0);
  for (var q = 0; q < 4; q++) {
    let o = vec2i(q & 1, q >> 1);
    let g = textureGather(depthTex, nearestSampler, vec2f(base + o) * inv_in);
    if (g.w > best_z) { best_z = g.w; best_off = o + vec2i(-1, -1); }
    if (g.z > best_z) { best_z = g.z; best_off = o + vec2i(0, -1); }
    if (g.x > best_z) { best_z = g.x; best_off = o + vec2i(-1, 0); }
    if (g.y > best_z) { best_z = g.y; best_off = o; }
  }
  let mv_px = select(base, clamp(base + best_off, lo_px, hi_px), R.dilate > 0.5 && best_z > 0.0);
  let mv = textureLoad(motionTex, mv_px, 0).xy;
  let prev = uv + mv;
  let inside = all(prev >= vec2f(0.0)) && all(prev <= vec2f(1.0));

  let a = h0.a;
  let sea = a <= -1.5;
  var res_y = cur_y;
  var conf = seen;
  if (R.history_ok > 0.5 && inside) {
    var h: vec4f;
    if (RESOLVE_HIST_TAPS == 1u) {
      h = textureSampleLevel(historyTex, linearSampler, prev, 0.0);
    } else {
      h = history_cr(prev);
    }
    let hc = to_ycocg(max(h.rgb, vec3f(0.0)));
    var clipped = hc;
    var k = 0.0;
    if (RESOLVE_CLIP) {
      let ext = max(R.gamma * sigma, vec3f(1e-4));
      let off = hc - mean;
      k = max(max(abs(off.x) / ext.x, abs(off.y) / ext.y), abs(off.z) / ext.z);
      clipped = select(hc, mean + off / k, k > 1.0);
    }
    let cap = select(R.land_cap, R.sea_cap, sea);
    let hconf = min(h.a, cap) * select(1.0, R.clip_cut, k > 1.5);
    let alpha = clamp(seen / (seen + hconf), 1.0 / cap, 1.0);
    res_y = mix(clipped, cur_y, alpha);
    conf = min(hconf + seen, cap);
  }

  let res_rgb = max(from_ycocg(res_y), vec3f(0.0));
  var shown_y = res_y;
  if (RESOLVE_SHARPEN && R.sharpen > 0.0) {
    let bound = 2.0 * sigma + 1e-3;
    shown_y = clamp(res_y + (res_y - mean) * R.sharpen, mean - bound, mean + bound);
  }
  var shown = max(unsquash_ycocg_fast(shown_y), vec3f(0.0));
  if (R.dof.y > 0.0) { shown = dof_blur(uv, shown); }

  var prox = select(0.0, 1.0, a > 0.0);
  if (a < 0.0) {
    prox = select(-a, -a - 2.0, sea);
  }
  prox = clamp(prox, 0.0, 1.0);

  var srgb = clamp(shown, vec3f(0.0), vec3f(1.0));
  if (RESOLVE_TONE) {
    srgb = tune_post(tonemap_tuned(tune_pre(shown * (R.tone_gain_rgb.g / TONE_GAIN), R.tune), R.adapt, prox, tune_photo(R.tune)), R.tune); // the meter's exposure rides in the gain (frame.js)
  }
  return ResolveOut(vec4f(srgb, 1.0), vec4f(res_rgb, conf));
}

// Variant 4: zero-prep single-pass branchless fragment with exact 3x3 HDR,
// 3x3 depth via textureGather, rational polynomial weights (no exp), inline
// YCoCg blend+sharpen, and fast tonemap (CPU-hoisted adapt, 2-sqrt sRGB, no pow).
@fragment
fn fs_resolve_fasttone(@builtin(position) pos: vec4f) -> ResolveOut {
  let uv = pos.xy / R.out_size;
  let isize = vec2i(R.in_size);
  let inv_in = 1.0 / R.in_size;
  let ip = uv * R.in_size + R.jitter_uv * R.in_size;
  let base = clamp(vec2i(floor(ip)), vec2i(0), isize - 1);
  let lo_px = vec2i(0);
  let hi_px = isize - 1;
  let scale = R.out_size.x / R.in_size.x;
  let f = ip - vec2f(base);
  let k_pos = 1.6 * scale * scale / max(scale * scale * 0.25, 1.0);
  let dx_v = vec3f(-0.5 - f.x, 0.5 - f.x, 1.5 - f.x);
  let dy_v = vec3f(-0.5 - f.y, 0.5 - f.y, 1.5 - f.y);
  let wx = fast_exp_neg3(dx_v * dx_v * k_pos);
  let wy = fast_exp_neg3(dy_v * dy_v * k_pos);

  var sum_y = vec3f(0.0);
  var wsum = 0.0;
  var m1 = vec3f(0.0);
  var m2 = vec3f(0.0);
  var a = 0.0;
  for (var dy = -1; dy <= 1; dy++) {
    let wy_i = wy[dy + 1];
    for (var dx = -1; dx <= 1; dx++) {
      let h = textureLoad(hdrTex, clamp(base + vec2i(dx, dy), lo_px, hi_px), 0);
      if (dx == 0 && dy == 0) { a = h.a; }
      let y = squash_ycocg_luma(h.rgb);
      m1 += y;
      m2 += y * y;
      let w = wx[dx + 1] * wy_i;
      sum_y += y * w;
      wsum += w;
    }
  }
  let cur_y = sum_y / max(wsum, 1e-5);
  let seen = min(wsum, 1.0);
  let mean = m1 * (1.0 / 9.0);
  let sigma = sqrt(max(m2 * (1.0 / 9.0) - mean * mean, vec3f(0.0)));

  let g0 = textureGather(depthTex, nearestSampler, vec2f(base) * inv_in);
  let g1 = textureGather(depthTex, nearestSampler, (vec2f(base) + vec2f(1.0, 0.0)) * inv_in);
  let g2 = textureGather(depthTex, nearestSampler, (vec2f(base) + vec2f(0.0, 1.0)) * inv_in);
  let z11 = textureLoad(depthTex, clamp(base + vec2i(1, 1), lo_px, hi_px), 0);
  let zs = array<f32, 9>(g0.w, g0.z, g1.z, g0.x, g0.y, g1.y, g2.x, g2.y, z11);
  let offs = array<vec2i, 9>(
    vec2i(-1, -1), vec2i(0, -1), vec2i(1, -1),
    vec2i(-1,  0), vec2i(0,  0), vec2i(1,  0),
    vec2i(-1,  1), vec2i(0,  1), vec2i(1,  1),
  );
  var bz = 0.0;
  var bo = vec2i(0, 0);
  for (var idx = 0u; idx < 9u; idx++) {
    if (zs[idx] > bz) { bz = zs[idx]; bo = offs[idx]; }
  }
  let mv_px = select(base, clamp(base + bo, lo_px, hi_px), R.dilate > 0.5 && bz > 0.0);
  let mv = textureLoad(motionTex, mv_px, 0).xy;
  let prev = uv + mv;
  let inside = all(prev >= vec2f(0.0)) && all(prev <= vec2f(1.0));
  let sea = a <= -1.5;

  var res_y = cur_y;
  var conf = seen;
  if (R.history_ok > 0.5 && inside) {
    var h: vec4f;
    if (RESOLVE_HIST_TAPS == 1u) {
      h = textureSampleLevel(historyTex, linearSampler, prev, 0.0);
    } else {
      h = history_cr(prev);
    }
    let hc = to_ycocg(max(h.rgb, vec3f(0.0)));
    var clipped = hc;
    var k = 0.0;
    if (RESOLVE_CLIP) {
      let ext = max(R.gamma * sigma, vec3f(1e-4));
      let off = hc - mean;
      k = max(max(abs(off.x) / ext.x, abs(off.y) / ext.y), abs(off.z) / ext.z);
      clipped = select(hc, mean + off / k, k > 1.0);
    }
    let cap = select(R.land_cap, R.sea_cap, sea);
    let hconf = min(h.a, cap) * select(1.0, R.clip_cut, k > 1.5);
    let alpha = clamp(seen / (seen + hconf), 1.0 / cap, 1.0);
    res_y = mix(clipped, cur_y, alpha);
    conf = min(hconf + seen, cap);
  }

  let res_rgb = max(from_ycocg(res_y), vec3f(0.0));
  var shown_y = res_y;
  if (RESOLVE_SHARPEN && R.sharpen > 0.0) {
    let bound = 2.0 * sigma + 1e-3;
    shown_y = clamp(res_y + (res_y - mean) * R.sharpen, mean - bound, mean + bound);
  }
  let shown = max(unsquash_luma(max(from_ycocg(shown_y), vec3f(0.0))), vec3f(0.0));

  var prox = select(0.0, 1.0, a > 0.0);
  if (a < 0.0) {
    prox = select(-a, -a - 2.0, sea);
  }
  prox = clamp(prox, 0.0, 1.0);

  var srgb = clamp(shown, vec3f(0.0), vec3f(1.0));
  if (RESOLVE_TONE) {
    srgb = tune_post(tonemap_fast(tune_pre(shown, R.tune), prox), R.tune);
  }
  return ResolveOut(vec4f(srgb, 1.0), vec4f(res_rgb, conf));
}

// Trivial canvas copy fragment for compute-resolve Variants 3 and 5
// (keeps the canvas as a render target in Safari 27).
@fragment
fn fs_copy(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  return textureLoad(copyTex, vec2i(pos.xy), 0);
}
