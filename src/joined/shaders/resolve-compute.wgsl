// Single-pass compute resolve (Variants 3 and 5) at output resolution, sharing
// the internal hdr and depth neighbourhood across each 8x8 output workgroup
// via a 10x10 workgroup tile (1.0 hdr load + 0.25 depth gather per output px
// at 0.5x; 0.77 + 0.25 at 0.25x). Writes rgba16float history + rgba8unorm
// output storage textures; a trivial fs_copy fragment fills the Safari canvas.
// - Variant 3 (RESOLVE_FAST_TONE = false, RESOLVE_POLY_WEIGHT = false): exact
//   3x3 + exact tonemap + 5-tap Catmull-Rom history.
// - Variant 5 (RESOLVE_FAST_TONE = true, RESOLVE_POLY_WEIGHT = true): exact
//   3x3 from shared memory + polynomial weights (no exp) + fast tonemap (no
//   pow, CPU-hoisted adapt) + inline YCoCg blend & sharpen.
import { tonemap_tuned, TONE_GAIN } from "../../shaders/tone.wgsl";
import { tune_pre, tune_post, tune_photo } from "../../shaders/tune.wgsl";

@id(7401) override RESOLVE_TONE: bool = true;
@id(7402) override RESOLVE_SHARPEN: bool = true;
@id(7403) override RESOLVE_CLIP: bool = true;
@id(7404) override RESOLVE_HIST_TAPS: u32 = 5u;
@id(7406) override RESOLVE_FAST_TONE: bool = false;
@id(7407) override RESOLVE_POLY_WEIGHT: bool = false;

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
  pad2: vec2f,
  tune: array<vec4f, 4>,
};

@group(0) @binding(0) var<uniform> R: Resolve;
@group(0) @binding(1) var hdrTex: texture_2d<f32>;
@group(0) @binding(2) var depthTex: texture_depth_2d;
@group(0) @binding(3) var motionTex: texture_2d<f32>;
@group(0) @binding(4) var historyTex: texture_2d<f32>;
@group(0) @binding(5) var linearSampler: sampler;
@group(0) @binding(6) var nearestSampler: sampler;
@group(0) @binding(7) var historyOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(8) var srgbOut: texture_storage_2d<rgba8unorm, write>;

var<workgroup> tile_y: array<vec4f, 100>; // xyz = squashed YCoCg, w = hdr.a
var<workgroup> tile_z: array<f32, 100>;

fn luma(c: vec3f) -> f32 {
  return dot(c, vec3f(0.2126, 0.7152, 0.0722));
}
fn squash_ycocg(raw: vec3f) -> vec3f {
  let pos = max(raw, vec3f(0.0));
  let c = pos / (1.0 + luma(pos));
  return vec3f(0.25 * c.r + 0.5 * c.g + 0.25 * c.b, 0.5 * c.r - 0.5 * c.b, -0.25 * c.r + 0.5 * c.g - 0.25 * c.b);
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

fn fast_exp_neg3(x: vec3f) -> vec3f {
  return 1.0 / (vec3f(1.0) + x * (vec3f(1.0) + x * (vec3f(0.5) + 0.1666667 * x)));
}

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
  let y_l = dot(color, vec3f(0.2126, 0.7152, 0.0722));
  let top = max(color.r, max(color.g, color.b));
  let chroma = (top - min(color.r, min(color.g, color.b))) / max(top, 1e-4);
  let base = max(vec3f(y_l) + (color - y_l) * (1.0 + R.vib_scale * (1.0 - chroma)), vec3f(0.0));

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

@compute @workgroup_size(8, 8)
fn cs_resolve_all(
  @builtin(workgroup_id) wg: vec3u,
  @builtin(local_invocation_index) lidx: u32,
  @builtin(global_invocation_id) gid: vec3u,
) {
  let isize = vec2i(R.in_size);
  let osize = vec2i(R.out_size);
  let inv_in = 1.0 / R.in_size;
  let inv_out = 1.0 / R.out_size;

  // Map this 8x8 output workgroup to its internal bounding box + 1-px halo.
  let out_min = vec2f(wg.xy * 8u) + 0.5;
  let out_max = min(out_min + 7.0, R.out_size - 0.5);
  let ip_min = (out_min * inv_out + R.jitter_uv) * R.in_size;
  let ip_max = (out_max * inv_out + R.jitter_uv) * R.in_size;
  let base_min = clamp(vec2i(floor(ip_min)), vec2i(0), isize - 1);
  let base_max = clamp(vec2i(floor(ip_max)), vec2i(0), isize - 1);
  let origin = base_min - vec2i(1, 1);
  let span = min(base_max - base_min + vec2i(3, 3), vec2i(10, 10));
  let tile_n = u32(span.x * span.y);

  // Load internal hdr tile once per workgroup (<= 64 loads at 0.5x = 1.0/out px).
  for (var i = lidx; i < tile_n; i += 64u) {
    let tx = i32(i) % span.x;
    let ty = i32(i) / span.x;
    let px = clamp(origin + vec2i(tx, ty), vec2i(0), isize - 1);
    let h = textureLoad(hdrTex, px, 0);
    tile_y[u32(ty) * 10u + u32(tx)] = vec4f(squash_ycocg(h.rgb), h.a);
  }

  // Load internal depth tile via textureGather (16 gathers at 0.5x = 0.25/out px).
  let gw = u32((span.x + 1) / 2);
  let gh = u32((span.y + 1) / 2);
  let g_n = gw * gh;
  let g_start = 64u - g_n;
  if (lidx >= g_start) {
    let gi = lidx - g_start;
    let bx = i32(gi % gw);
    let by = i32(gi / gw);
    let gx = origin.x + bx * 2;
    let gy = origin.y + by * 2;
    let guv = (vec2f(f32(gx), f32(gy)) + 1.0) * inv_in;
    let g = textureGather(depthTex, nearestSampler, guv);
    let r0 = u32(by * 2) * 10u + u32(bx * 2);
    let r1 = r0 + 10u;
    tile_z[r0] = g.w;
    tile_z[r0 + 1u] = g.z;
    tile_z[r1] = g.x;
    tile_z[r1 + 1u] = g.y;
  }

  workgroupBarrier();

  if (i32(gid.x) >= osize.x || i32(gid.y) >= osize.y) { return; }

  let pos_xy = vec2f(gid.xy) + 0.5;
  let uv = pos_xy * inv_out;
  let ip = (uv + R.jitter_uv) * R.in_size;
  let base = clamp(vec2i(floor(ip)), vec2i(0), isize - 1);
  let lbase = clamp(base - origin, vec2i(1, 1), vec2i(8, 8));
  let scale = R.out_size.x / R.in_size.x;
  let f = ip - vec2f(base);
  let k_pos = 1.6 * scale * scale / max(scale * scale * 0.25, 1.0);
  let dx_v = vec3f(-0.5 - f.x, 0.5 - f.x, 1.5 - f.x);
  let dy_v = vec3f(-0.5 - f.y, 0.5 - f.y, 1.5 - f.y);
  var wx: vec3f;
  var wy: vec3f;
  if (RESOLVE_POLY_WEIGHT) {
    wx = fast_exp_neg3(dx_v * dx_v * k_pos);
    wy = fast_exp_neg3(dy_v * dy_v * k_pos);
  } else {
    wx = exp(dx_v * dx_v * (-k_pos));
    wy = exp(dy_v * dy_v * (-k_pos));
  }

  // Exact 3x3 from 1-cycle workgroup shared memory.
  var sum_y = vec3f(0.0);
  var wsum = 0.0;
  var m1 = vec3f(0.0);
  var m2 = vec3f(0.0);
  var nearest = 0.0;
  var best_off = vec2i(0, 0);
  for (var dy = -1; dy <= 1; dy++) {
    let wy_i = wy[dy + 1];
    let row = u32(lbase.y + dy) * 10u + u32(lbase.x - 1);
    for (var dx = 0; dx < 3; dx++) {
      let ti = row + u32(dx);
      let y = tile_y[ti].xyz;
      m1 += y;
      m2 += y * y;
      let w = wx[dx] * wy_i;
      sum_y += y * w;
      wsum += w;
      let z = tile_z[ti];
      if (z > nearest) {
        nearest = z;
        best_off = vec2i(dx - 1, dy);
      }
    }
  }
  let a = tile_y[u32(lbase.y) * 10u + u32(lbase.x)].w;
  let cur_y = sum_y / max(wsum, 1e-5);
  let seen = min(wsum, 1.0);
  let mean = m1 * (1.0 / 9.0);
  let sigma = sqrt(max(m2 * (1.0 / 9.0) - mean * mean, vec3f(0.0)));

  let mv_px = select(base, clamp(base + best_off, vec2i(0), isize - 1), R.dilate > 0.5 && nearest > 0.0);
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
  let shown = max(unsquash(max(from_ycocg(shown_y), vec3f(0.0))), vec3f(0.0));

  var prox = select(0.0, 1.0, a > 0.0);
  if (a < 0.0) {
    prox = select(-a, -a - 2.0, sea);
  }
  prox = clamp(prox, 0.0, 1.0);

  var srgb = clamp(shown, vec3f(0.0), vec3f(1.0));
  if (RESOLVE_TONE) {
    if (RESOLVE_FAST_TONE) {
      srgb = tune_post(tonemap_fast(tune_pre(shown, R.tune), prox), R.tune);
    } else {
      srgb = tune_post(tonemap_tuned(tune_pre(shown * (R.tone_gain_rgb.g / TONE_GAIN), R.tune), R.adapt, prox, tune_photo(R.tune)), R.tune); // the meter's exposure rides in the gain (frame.js)
    }
  }
  let coord = vec2i(gid.xy);
  textureStore(historyOut, coord, vec4f(res_rgb, conf));
  textureStore(srgbOut, coord, vec4f(srgb, 1.0));
}
