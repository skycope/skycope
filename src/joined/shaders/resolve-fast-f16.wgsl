// f16 variant of resolve-fast.wgsl (used only when device.features has
// "shader-f16"). Keeps UV/screen coordinates, depth, and tonemap() in f32;
// runs colour filtering, Catmull-Rom accumulation, YCoCg variance clip, and
// sharpen in f16 to cut register pressure and double ALU throughput on M4.
enable f16;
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

fn squash_h(raw: vec3f) -> vec3<f16> {
  let pos = max(raw, vec3f(0.0));
  let l = dot(pos, vec3f(0.2126, 0.7152, 0.0722));
  return vec3<f16>(pos / (1.0 + l));
}
fn unsquash_f(c: vec3<f16>) -> vec3f {
  let cf = vec3f(c);
  return cf / max(1.0 - dot(cf, vec3f(0.2126, 0.7152, 0.0722)), 1e-3);
}
fn to_ycocg_h(c: vec3<f16>) -> vec3<f16> {
  return vec3<f16>(
    0.25h * c.r + 0.5h * c.g + 0.25h * c.b,
    0.5h * c.r - 0.5h * c.b,
    -0.25h * c.r + 0.5h * c.g - 0.25h * c.b
  );
}
fn from_ycocg_h(c: vec3<f16>) -> vec3<f16> {
  return vec3<f16>(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z);
}

struct PrepInfo {
  mean: vec3<f16>,
  sigma: vec3<f16>,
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
  let sigma = vec3<f16>(0.5 * su2 / max(vec3f(1.0) - su2, vec3f(1e-4)));
  let ncode = (w1 >> 28u) & 15u;
  let all_sky = ncode == 9u;
  let nearest_idx = select(min(ncode, 8u), 4u, all_sky);
  return PrepInfo(vec3<f16>(f16(y), f16(co), f16(cg)), sigma, nearest_idx, all_sky, is_flat);
}

fn history_cr_h(uv: vec2f) -> vec4<f16> {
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
  let k0 = f16(w12.x * w0.y);
  let k1 = f16(w0.x * w12.y);
  let k2 = f16(w12.x * w12.y);
  let k3 = f16(w3.x * w12.y);
  let k4 = f16(w12.x * w3.y);
  var acc = vec4<f16>(0.0h);
  acc += vec4<f16>(textureSampleLevel(historyTex, linearSampler, vec2f(t12.x, t0.y), 0.0)) * k0;
  acc += vec4<f16>(textureSampleLevel(historyTex, linearSampler, vec2f(t0.x, t12.y), 0.0)) * k1;
  acc += vec4<f16>(textureSampleLevel(historyTex, linearSampler, vec2f(t12.x, t12.y), 0.0)) * k2;
  acc += vec4<f16>(textureSampleLevel(historyTex, linearSampler, vec2f(t3.x, t12.y), 0.0)) * k3;
  acc += vec4<f16>(textureSampleLevel(historyTex, linearSampler, vec2f(t12.x, t3.y), 0.0)) * k4;
  return acc / (k0 + k1 + k2 + k3 + k4);
}

fn encode_compact(lin: vec3f) -> vec3f {
  let c = max(lin, vec3f(0.0));
  return sqrt(c / (vec3f(1.0) + c));
}

fn decode_compact_squashed_h(enc: vec3<f16>) -> vec3<f16> {
  let u = clamp(vec3f(enc), vec3f(0.0), vec3f(0.9995));
  let u2 = u * u;
  let lin = u2 / max(vec3f(1.0) - u2, vec3f(1e-5));
  return squash_h(lin);
}

fn proximity_from_a(a: f32, sea: bool) -> f32 {
  var prox = select(0.0, 1.0, a > 0.0);
  if (a < 0.0) {
    prox = select(-a, -a - 2.0, sea);
  }
  return clamp(prox, 0.0, 1.0);
}

struct SampledNew {
  current: vec3<f16>,
  seen: f16,
  a: f32,
};

struct GatherInput {
  uv: vec2f,
  cur: SampledNew,
  mean: vec3<f16>,
  sigma: vec3<f16>,
  mv: vec2f,
  is_flat: bool,
};

struct CoreResult {
  srgb: vec3f,
  res_sq: vec3f,
  conf: f32,
};

fn sample_new_hdr(ip: vec2f, base: vec2i, isize: vec2i, scale: f32, use_flat: bool) -> SampledNew {
  if (use_flat) {
    let raw = textureSampleLevel(hdrTex, linearSampler, ip / R.in_size, 0.0);
    return SampledNew(squash_h(raw.rgb), f16(min(2.0 / (scale * scale), 1.0)), raw.a);
  }

  let f = ip - vec2f(base);
  let k = -1.6 * scale * scale / max(scale * scale * 0.25, 1.0);
  let sx = select(-1, 1, f.x >= 0.5);
  let sy = select(-1, 1, f.y >= 0.5);
  let d0x = 0.5 - f.x;
  let d1x = f32(sx) + 0.5 - f.x;
  let d0y = 0.5 - f.y;
  let d1y = f32(sy) + 0.5 - f.y;
  let w4 = vec4<f16>(exp(vec4f(d0x * d0x, d1x * d1x, d0y * d0y, d1y * d1y) * k));
  var wsum = (w4.x + w4.y) * (w4.z + w4.w);

  let lo_px = vec2i(0);
  let hi_px = isize - 1;
  let h00 = textureLoad(hdrTex, base, 0);
  let h10 = textureLoad(hdrTex, clamp(base + vec2i(sx, 0), lo_px, hi_px), 0);
  let h01 = textureLoad(hdrTex, clamp(base + vec2i(0, sy), lo_px, hi_px), 0);
  let h11 = textureLoad(hdrTex, clamp(base + vec2i(sx, sy), lo_px, hi_px), 0);

  let c00 = squash_h(h00.rgb);
  let c10 = squash_h(h10.rgb);
  let c01 = squash_h(h01.rgb);
  let c11 = squash_h(h11.rgb);
  var sum = (c00 * w4.x + c10 * w4.y) * w4.z + (c01 * w4.x + c11 * w4.y) * w4.w;

  if (scale < 1.75) {
    let d2x = f32(-sx) + 0.5 - f.x;
    let d2y = f32(-sy) + 0.5 - f.y;
    let w2 = vec2<f16>(exp(vec2f(d2x * d2x, d2y * d2y) * k));
    let wx2 = w2.x * w4.z;
    let wy2 = w4.x * w2.y;
    let hx = squash_h(textureLoad(hdrTex, clamp(base + vec2i(-sx, 0), lo_px, hi_px), 0).rgb);
    let hy = squash_h(textureLoad(hdrTex, clamp(base + vec2i(0, -sy), lo_px, hi_px), 0).rgb);
    sum += hx * wx2 + hy * wy2;
    wsum += wx2 + wy2;
  }

  return SampledNew(sum / max(wsum, 1e-4h), min(wsum, 1.0h), h00.a);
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
    let w4 = vec4<f16>(exp(vec4f(d0x * d0x, d1x * d1x, d0y * d0y, d1y * d1y) * k));
    var wsum = (w4.x + w4.y) * (w4.z + w4.w);
    let lo_px = vec2i(0);
    let hi_px = isize - 1;
    let h00 = textureLoad(hdrTex, base, 0);
    let c00 = squash_h(h00.rgb);
    let c10 = squash_h(textureLoad(hdrTex, clamp(base + vec2i(sx, 0), lo_px, hi_px), 0).rgb);
    let c01 = squash_h(textureLoad(hdrTex, clamp(base + vec2i(0, sy), lo_px, hi_px), 0).rgb);
    let c11 = squash_h(textureLoad(hdrTex, clamp(base + vec2i(sx, sy), lo_px, hi_px), 0).rgb);
    var sum = (c00 * w4.x + c10 * w4.y) * w4.z + (c01 * w4.x + c11 * w4.y) * w4.w;
    let y00 = to_ycocg_h(c00); let y10 = to_ycocg_h(c10); let y01 = to_ycocg_h(c01); let y11 = to_ycocg_h(c11);
    var m1 = vec3f(y00 + y10 + y01 + y11);
    var m2 = vec3f(y00 * y00 + y10 * y10 + y01 * y01 + y11 * y11);
    var inv_n = 0.25;
    if (scale < 1.75) {
      let d2x = f32(-sx) + 0.5 - f.x;
      let d2y = f32(-sy) + 0.5 - f.y;
      let w2 = vec2<f16>(exp(vec2f(d2x * d2x, d2y * d2y) * k));
      let wx2 = w2.x * w4.z;
      let wy2 = w4.x * w2.y;
      let hx = squash_h(textureLoad(hdrTex, clamp(base + vec2i(-sx, 0), lo_px, hi_px), 0).rgb);
      let hy = squash_h(textureLoad(hdrTex, clamp(base + vec2i(0, -sy), lo_px, hi_px), 0).rgb);
      sum += hx * wx2 + hy * wy2;
      wsum += wx2 + wy2;
      let yx = to_ycocg_h(hx); let yy = to_ycocg_h(hy);
      m1 += vec3f(yx + yy);
      m2 += vec3f(yx * yx + yy * yy);
      inv_n = 1.0 / 6.0;
    }
    let mf = m1 * inv_n;
    mean = vec3<f16>(mf);
    sigma = max(vec3<f16>(sqrt(max(m2 * inv_n - mf * mf, vec3f(0.0))) * 1.1), prep.sigma * 0.85h);
    cur = SampledNew(sum / max(wsum, 1e-4h), min(wsum, 1.0h), h00.a);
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
  let wx = vec3<f16>(exp(dx_v * dx_v * k));
  let wy = vec3<f16>(exp(dy_v * dy_v * k));

  var sum = vec3<f16>(0.0h);
  var wsum = 0.0h;
  var m1 = vec3<f16>(0.0h);
  var m2 = vec3<f16>(0.0h);
  var a = 0.0;
  var same_mat = true;
  var first_m = 0u;
  for (var dy = -1; dy <= 1; dy++) {
    let wy_i = wy[dy + 1];
    for (var dx = -1; dx <= 1; dx++) {
      let px = clamp(base + vec2i(dx, dy), vec2i(0), isize - 1);
      let h = textureLoad(hdrTex, px, 0);
      let c = squash_h(h.rgb);
      let y = to_ycocg_h(c);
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
  let mean_f = vec3f(m1) * (1.0 / 9.0);
  let sigma_f = sqrt(max(vec3f(m2) * (1.0 / 9.0) - mean_f * mean_f, vec3f(0.0)));
  let mean = vec3<f16>(mean_f);
  let sigma = vec3<f16>(sigma_f);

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
  let max_sig = max(sigma_f.x, max(sigma_f.y, sigma_f.z));
  let is_flat = same_mat && (max_sig < 0.0025);
  let cur = SampledNew(sum / max(wsum, 1e-4h), min(wsum, 1.0h), a);
  return GatherInput(uv, cur, mean, sigma, mv, is_flat);
}

fn finish_with_history(g: GatherInput, has_hist: bool, h_sq: vec3<f16>, h_conf_raw: f32) -> CoreResult {
  let sea = g.cur.a <= -1.5;
  let early_on = R.early > 0.5;
  var res = g.cur.current;
  var conf = f32(g.cur.seen);
  if (has_hist) {
    let hc = to_ycocg_h(h_sq);
    var clipped = hc;
    var k = 0.0h;
    if (RESOLVE_CLIP) {
      let ext = max(f16(R.gamma) * g.sigma, vec3<f16>(1e-4h));
      let off = hc - g.mean;
      k = max(max(abs(off.x) / ext.x, abs(off.y) / ext.y), abs(off.z) / ext.z);
      clipped = select(hc, g.mean + off / k, k > 1.0h);
    }
    let cap = select(R.land_cap, R.sea_cap, sea);
    let hconf = min(h_conf_raw, cap) * select(1.0, R.clip_cut, k > 1.5h);
    let seen_f = f32(g.cur.seen);
    let alpha = f16(clamp(seen_f / (seen_f + hconf), 1.0 / cap, 1.0));
    res = mix(from_ycocg_h(clipped), g.cur.current, alpha);
    conf = min(hconf + seen_f, cap);
  }

  var shown: vec3f;
  if (!RESOLVE_SHARPEN || (early_on && g.is_flat) || R.sharpen <= 0.0) {
    shown = unsquash_f(res);
  } else {
    let ry = to_ycocg_h(res);
    let bound = 2.0h * g.sigma + 1e-3h;
    let sharp = clamp(ry + (ry - g.mean) * f16(R.sharpen), g.mean - bound, g.mean + bound);
    shown = unsquash_f(from_ycocg_h(sharp));
  }

  let prox = proximity_from_a(g.cur.a, sea);
  var srgb = clamp(shown, vec3f(0.0), vec3f(1.0));
  if (RESOLVE_TONE) {
    srgb = tune_post(tonemap_tuned(tune_pre(max(shown, vec3f(0.0)) * (R.tone_gain_rgb.g / TONE_GAIN), R.tune), R.adapt, prox, tune_photo(R.tune)), R.tune); // the meter's exposure rides in the gain (frame.js)
  }
  return CoreResult(srgb, max(vec3f(res), vec3f(0.0)), conf);
}

fn resolve_16f(pos_xy: vec2f, g: GatherInput) -> ResolveOut {
  let prev = g.uv + g.mv;
  let inside = all(prev >= vec2f(0.0)) && all(prev <= vec2f(1.0));
  let has_hist = R.history_ok > 0.5 && inside;
  var h_sq = vec3<f16>(0.0h);
  var h_conf = 0.0;
  if (has_hist) {
    var h: vec4<f16>;
    if (RESOLVE_HIST_TAPS == 1u) {
      let hf = textureSampleLevel(historyTex, linearSampler, prev, 0.0);
      h = vec4<f16>(hf);
      h_conf = hf.a;
    } else {
      let early_on = R.early > 0.5;
      let is_still = abs(g.mv.x) * R.out_size.x < 0.01 && abs(g.mv.y) * R.out_size.y < 0.01;
      if (early_on && is_still) {
        let ipos = clamp(vec2i(pos_xy), vec2i(0), vec2i(R.out_size) - 1);
        let hf = textureLoad(historyTex, ipos, 0);
        h = vec4<f16>(hf);
        h_conf = hf.a;
      } else if (early_on && g.is_flat) {
        let hf = textureSampleLevel(historyTex, linearSampler, prev, 0.0);
        h = vec4<f16>(hf);
        h_conf = hf.a;
      } else {
        h = history_cr_h(prev);
        h_conf = f32(h.a);
      }
    }
    h_sq = max(h.rgb, vec3<f16>(0.0h));
  }
  let r = finish_with_history(g, has_hist, h_sq, h_conf);
  return ResolveOut(vec4f(r.srgb, 1.0), vec4f(r.res_sq, r.conf));
}

fn resolve_compact(pos_xy: vec2f, g: GatherInput) -> ResolveCompactOut {
  let prev = g.uv + g.mv;
  let inside = all(prev >= vec2f(0.0)) && all(prev <= vec2f(1.0));
  let has_hist = R.history_ok > 0.5 && inside;
  let max_cap = max(max(R.land_cap, R.sea_cap), 1.0);
  var h_sq = vec3<f16>(0.0h);
  var h_conf = 0.0;
  if (has_hist) {
    var h: vec4<f16>;
    if (RESOLVE_HIST_TAPS == 1u) {
      h = vec4<f16>(textureSampleLevel(historyTex, linearSampler, prev, 0.0));
      h_conf = textureSampleLevel(confTex, linearSampler, prev, 0.0).r * max_cap;
    } else {
      let early_on = R.early > 0.5;
      let is_still = abs(g.mv.x) * R.out_size.x < 0.01 && abs(g.mv.y) * R.out_size.y < 0.01;
      if (early_on && is_still) {
        let ipos = clamp(vec2i(pos_xy), vec2i(0), vec2i(R.out_size) - 1);
        h = vec4<f16>(textureLoad(historyTex, ipos, 0));
        h_conf = textureLoad(confTex, ipos, 0).r * max_cap;
      } else if (early_on && g.is_flat) {
        h = vec4<f16>(textureSampleLevel(historyTex, linearSampler, prev, 0.0));
        h_conf = textureSampleLevel(confTex, linearSampler, prev, 0.0).r * max_cap;
      } else {
        h = history_cr_h(prev);
        h_conf = textureSampleLevel(confTex, linearSampler, prev, 0.0).r * max_cap;
      }
    }
    h_sq = decode_compact_squashed_h(h.rgb);
  }
  let r = finish_with_history(g, has_hist, h_sq, h_conf);
  let enc = encode_compact(unsquash_f(vec3<f16>(r.res_sq)));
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
