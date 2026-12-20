// One-time GPU compute baker for tiling 3D bark fissures, plates & bump normals
// (1 m x 1 m x 1 m periodic cube in warped barkQ space, 64^3 desktop / 32^3 phone,
// full mip chain):
//   R: plates  = smoothstep(0.34, 0.6, fissure)
//   G: crack   = 1 - smoothstep(0.2, 0.34, fissure)
//   B: 0.5 + clamp(dH/dx * 4.0, -0.5, 0.5)
//   A: 0.5 + clamp(dH/dz * 4.0, -0.5, 0.5)

struct BakeBarkParams {
  size: vec4u,
}

@group(0) @binding(0) var<uniform> params: BakeBarkParams;
@group(0) @binding(1) var surfaceVolume: texture_3d<f32>;
@group(0) @binding(2) var dstTex: texture_storage_3d<rgba8unorm, write>;

fn tile_noise3(uv: vec3f, period: f32, shift: vec3i) -> f32 {
  let p = uv * period;
  let i0 = vec3i(floor(p));
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let per = max(i32(period), 1);

  let x0 = ((i0.x % per) + per) % per;
  let y0 = ((i0.y % per) + per) % per;
  let z0 = ((i0.z % per) + per) % per;
  let x1 = (x0 + 1) % per;
  let y1 = (y0 + 1) % per;
  let z1 = (z0 + 1) % per;

  let c000 = textureLoad(surfaceVolume, vec3i((x0 + shift.x) & 63, (y0 + shift.y) & 63, (z0 + shift.z) & 63), 0).r;
  let c100 = textureLoad(surfaceVolume, vec3i((x1 + shift.x) & 63, (y0 + shift.y) & 63, (z0 + shift.z) & 63), 0).r;
  let c010 = textureLoad(surfaceVolume, vec3i((x0 + shift.x) & 63, (y1 + shift.y) & 63, (z0 + shift.z) & 63), 0).r;
  let c110 = textureLoad(surfaceVolume, vec3i((x1 + shift.x) & 63, (y1 + shift.y) & 63, (z0 + shift.z) & 63), 0).r;
  let c001 = textureLoad(surfaceVolume, vec3i((x0 + shift.x) & 63, (y0 + shift.y) & 63, (z1 + shift.z) & 63), 0).r;
  let c101 = textureLoad(surfaceVolume, vec3i((x1 + shift.x) & 63, (y0 + shift.y) & 63, (z1 + shift.z) & 63), 0).r;
  let c011 = textureLoad(surfaceVolume, vec3i((x0 + shift.x) & 63, (y1 + shift.y) & 63, (z1 + shift.z) & 63), 0).r;
  let c111 = textureLoad(surfaceVolume, vec3i((x1 + shift.x) & 63, (y1 + shift.y) & 63, (z1 + shift.z) & 63), 0).r;

  let c00 = mix(c000, c100, u.x);
  let c10 = mix(c010, c110, u.x);
  let c01 = mix(c001, c101, u.x);
  let c11 = mix(c011, c111, u.x);
  return mix(mix(c00, c10, u.y), mix(c01, c11, u.y), u.z);
}

fn bark_fissure(uv: vec3f) -> vec3f {
  // BARK_COLOUR_GLSL:1572-1576: 22/m plates (55%), 53/m ridges (30%), mean 0.5*0.15 for 8mm grain.
  let fissure = tile_noise3(uv, 22.0, vec3i(0, 0, 0)) * 0.55
    + tile_noise3(uv, 53.0, vec3i(3, 17, 29)) * 0.30
    + 0.075;
  let plates = smoothstep(0.34, 0.6, fissure);
  let crack = 1.0 - smoothstep(0.2, 0.34, fissure);
  let h = plates * 0.01 - crack * 0.006;
  return vec3f(plates, crack, h);
}

@compute @workgroup_size(4, 4, 4)
fn cs_bake_bark(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= params.size.x || gid.y >= params.size.y || gid.z >= params.size.z) {
    return;
  }
  let invSz = 1.0 / vec3f(params.size.xyz);
  let uv = (vec3f(gid) + 0.5) * invSz;
  let eps = invSz.x;

  let c = bark_fissure(uv);
  let hxp = bark_fissure(fract(uv + vec3f(eps, 0.0, 0.0))).z;
  let hxm = bark_fissure(fract(uv - vec3f(eps, 0.0, 0.0) + 1.0)).z;
  let hzp = bark_fissure(fract(uv + vec3f(0.0, 0.0, eps))).z;
  let hzm = bark_fissure(fract(uv - vec3f(0.0, 0.0, eps) + 1.0)).z;

  let inv2dx = 0.5 / eps;
  let dhdx = (hxp - hxm) * inv2dx;
  let dhdz = (hzp - hzm) * inv2dx;

  let encX = 0.5 + clamp(dhdx * 4.0, -0.5, 0.5);
  let encZ = 0.5 + clamp(dhdz * 4.0, -0.5, 0.5);
  textureStore(dstTex, vec3i(gid), vec4f(c.x, c.y, encX, encZ));
}
