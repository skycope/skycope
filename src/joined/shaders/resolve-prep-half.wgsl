// Half-drawn-resolution compute prepass (Variant 2): runs at ceil(in_size/2)
// (4x fewer threads, 4x smaller prepTex: 1.94 MB at 0.5x, 0.97 MB at 0.25x).
// An 8x8 workgroup covers 16x16 drawn pixels, loads an 18x18 halo tile once
// into shared memory, and computes 4x4 stats + nearest-surface offset per 2x2
// drawn block, packed into 64 bits (rg32uint).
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
  tone_gain_rgb: vec3f,
  rods: f32,
  daylight: f32,
  vib_scale: f32,
  pad2: vec2f,
};

@group(0) @binding(0) var<uniform> R: Resolve;
@group(0) @binding(1) var hdrTex: texture_2d<f32>;
@group(0) @binding(2) var depthTex: texture_depth_2d;
@group(0) @binding(3) var nearestSampler: sampler;
@group(0) @binding(4) var prepOut: texture_storage_2d<rg32uint, write>;

var<workgroup> tile_y: array<vec3f, 324>;
var<workgroup> tile_z: array<f32, 324>;
var<workgroup> tile_m: array<u32, 324>;

fn squash_ycocg(raw: vec3f) -> vec3f {
  let pos = max(raw, vec3f(0.0));
  let l = dot(pos, vec3f(0.2126, 0.7152, 0.0722));
  let c = pos / (1.0 + l);
  return vec3f(
    0.25 * c.r + 0.5 * c.g + 0.25 * c.b,
    0.5 * c.r - 0.5 * c.b,
    -0.25 * c.r + 0.5 * c.g - 0.25 * c.b
  );
}

fn mat_class(a: f32) -> u32 {
  if (a > 0.0) { return 0u; }
  if (a <= -1.5) { return 2u; }
  return 1u;
}

fn pack_sigma(s: f32, bits: f32) -> u32 {
  let u = sqrt(clamp(s / (0.5 + s), 0.0, 1.0));
  return u32(round(u * bits));
}

@compute @workgroup_size(8, 8)
fn cs_resolve_prep_half(
  @builtin(workgroup_id) wg: vec3u,
  @builtin(local_invocation_id) lid: vec3u,
  @builtin(local_invocation_index) lidx: u32,
  @builtin(global_invocation_id) gid: vec3u,
) {
  let isize = vec2i(R.in_size);
  let hsize = (isize + vec2i(1, 1)) / 2;
  let inv_in = 1.0 / R.in_size;
  let origin = vec2i(wg.xy * 16u) - vec2i(1, 1);

  // Load 18x18 hdr tile (324 pixels across 64 threads = 5.06 loads/thread).
  for (var i = lidx; i < 324u; i += 64u) {
    let tx = i32(i % 18u);
    let ty = i32(i / 18u);
    let px = clamp(origin + vec2i(tx, ty), vec2i(0), isize - 1);
    let h = textureLoad(hdrTex, px, 0);
    tile_y[i] = squash_ycocg(h.rgb);
    tile_m[i] = mat_class(h.a);
  }

  // Load 18x18 depth tile via 9x9 = 81 textureGather calls.
  for (var gi = lidx; gi < 81u; gi += 64u) {
    let bx = i32(gi % 9u);
    let by = i32(gi / 9u);
    let gx = origin.x + bx * 2;
    let gy = origin.y + by * 2;
    let guv = (vec2f(f32(gx), f32(gy)) + 1.0) * inv_in;
    let g = textureGather(depthTex, nearestSampler, guv);
    let r0 = u32(by * 2) * 18u + u32(bx * 2);
    let r1 = r0 + 18u;
    tile_z[r0] = g.w;
    tile_z[r0 + 1u] = g.z;
    tile_z[r1] = g.x;
    tile_z[r1 + 1u] = g.y;
  }

  workgroupBarrier();

  if (i32(gid.x) >= hsize.x || i32(gid.y) >= hsize.y) { return; }

  // 4x4 drawn window covering this 2x2 block + 1-pixel halo.
  let sx = lid.x * 2u;
  let sy = lid.y * 2u;
  let center_m = tile_m[(sy + 1u) * 18u + (sx + 1u)];
  var m1 = vec3f(0.0);
  var m2 = vec3f(0.0);
  var nearest = 0.0;
  var best_dx = 0u;
  var best_dy = 0u;
  var same_mat = true;
  for (var dy = 0u; dy < 4u; dy++) {
    let row = (sy + dy) * 18u + sx;
    for (var dx = 0u; dx < 4u; dx++) {
      let ti = row + dx;
      let y = tile_y[ti];
      m1 += y;
      m2 += y * y;
      let z = tile_z[ti];
      if (z > nearest) {
        nearest = z;
        best_dx = dx;
        best_dy = dy;
      }
      same_mat = same_mat && (tile_m[ti] == center_m);
    }
  }

  let mean = m1 * (1.0 / 16.0);
  let sigma = sqrt(max(m2 * (1.0 / 16.0) - mean * mean, vec3f(0.0)));
  let all_sky = nearest == 0.0;
  let max_sig = max(sigma.x, max(sigma.y, sigma.z));
  let is_flat = same_mat && (max_sig < 0.0025);

  let qy = u32(round(sqrt(clamp(mean.x * 0.25, 0.0, 1.0)) * 2047.0));
  let inv2y = 1.0 / max(2.0 * mean.x, 1e-6);
  let qco = u32(round(clamp(0.5 + 0.5 * mean.y * inv2y, 0.0, 1.0) * 1023.0));
  let qcg = u32(round(clamp(0.5 + 0.5 * mean.z * (2.0 * inv2y), 0.0, 1.0) * 1023.0));
  let w0 = qy | (qco << 11u) | (qcg << 21u) | (select(0u, 1u, is_flat) << 31u);

  let qsy = pack_sigma(sigma.x, 1023.0);
  let qsco = pack_sigma(sigma.y, 511.0);
  let qscg = pack_sigma(sigma.z, 511.0);
  // In half-res prep, nearest_idx packs (best_dx in 0..3, best_dy in 0..3) directly into 4 bits;
  // all_sky is signalled by bit 31 (is_flat) when mean & nearest == 0, or simply ncode = (best_dy<<2)|best_dx.
  // For all_sky, best_dx=1, best_dy=1 -> offset (0,0) on the 2x2 origin.
  let ncode = select((best_dy << 2u) | best_dx, 5u, all_sky);
  let w1 = qsy | (qsco << 10u) | (qscg << 19u) | (ncode << 28u);

  textureStore(prepOut, vec2i(gid.xy), vec4u(w0, w1, 0u, 0u));
}
