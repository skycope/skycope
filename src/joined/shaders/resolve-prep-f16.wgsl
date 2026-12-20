// f16 variant of resolve-prep.wgsl (used only when device.features has
// "shader-f16"). Keeps coordinates and depth in f32; runs colour/stats and
// workgroup colour tile in f16 to halve threadgroup storage and register pressure.
enable f16;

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
};

@group(0) @binding(0) var<uniform> R: Resolve;
@group(0) @binding(1) var hdrTex: texture_2d<f32>;
@group(0) @binding(2) var depthTex: texture_depth_2d;
@group(0) @binding(3) var nearestSampler: sampler;
@group(0) @binding(4) var prepOut: texture_storage_2d<rg32uint, write>;

var<workgroup> tile_y: array<vec3<f16>, 100>;
var<workgroup> tile_z: array<f32, 100>;
var<workgroup> tile_m: array<u32, 100>;

fn squash_ycocg_h(raw: vec3f) -> vec3<f16> {
  let pos = max(raw, vec3f(0.0));
  let l = dot(pos, vec3f(0.2126, 0.7152, 0.0722));
  let c = vec3<f16>(pos / (1.0 + l));
  return vec3<f16>(
    0.25h * c.r + 0.5h * c.g + 0.25h * c.b,
    0.5h * c.r - 0.5h * c.b,
    -0.25h * c.r + 0.5h * c.g - 0.25h * c.b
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
fn cs_resolve_prep(
  @builtin(workgroup_id) wg: vec3u,
  @builtin(local_invocation_id) lid: vec3u,
  @builtin(local_invocation_index) lidx: u32,
  @builtin(global_invocation_id) gid: vec3u,
) {
  let isize = vec2i(R.in_size);
  let inv_in = 1.0 / R.in_size;
  let origin = vec2i(wg.xy * 8u) - vec2i(1, 1);

  for (var i = lidx; i < 100u; i += 64u) {
    let tx = i32(i % 10u);
    let ty = i32(i / 10u);
    let px = clamp(origin + vec2i(tx, ty), vec2i(0), isize - 1);
    let h = textureLoad(hdrTex, px, 0);
    tile_y[i] = squash_ycocg_h(h.rgb);
    tile_m[i] = mat_class(h.a);
  }

  if (lidx >= 36u && lidx < 61u) {
    let gidx = lidx - 36u;
    let bx = i32(gidx % 5u);
    let by = i32(gidx / 5u);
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

  if (i32(gid.x) >= isize.x || i32(gid.y) >= isize.y) { return; }

  let cx = lid.x + 1u;
  let cy = lid.y + 1u;
  let center_m = tile_m[cy * 10u + cx];
  var m1 = vec3<f16>(0.0h);
  var m2 = vec3<f16>(0.0h);
  var nearest = 0.0;
  var nearest_idx = 4u;
  var same_mat = true;
  var idx = 0u;
  for (var dy = 0u; dy < 3u; dy++) {
    let row = (lid.y + dy) * 10u + lid.x;
    for (var dx = 0u; dx < 3u; dx++) {
      let ti = row + dx;
      let y = tile_y[ti];
      m1 += y;
      m2 += y * y;
      let z = tile_z[ti];
      if (z > nearest) {
        nearest = z;
        nearest_idx = idx;
      }
      same_mat = same_mat && (tile_m[ti] == center_m);
      idx++;
    }
  }

  let mean = vec3f(m1) * (1.0 / 9.0);
  let sigma = sqrt(max(vec3f(m2) * (1.0 / 9.0) - mean * mean, vec3f(0.0)));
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
  let ncode = select(nearest_idx, 9u, all_sky);
  let w1 = qsy | (qsco << 10u) | (qscg << 19u) | (ncode << 28u);

  textureStore(prepOut, vec2i(gid.xy), vec4u(w0, w1, 0u, 0u));
}
