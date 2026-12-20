// One-time GPU compute baker for tiling 3D granite weathering & normal volumes
// (8 m x 8 m x 8 m periodic cube, 64^3 desktop / 32^3 phone, full mip chain):
//   cs_bake_rock         -> rockAlbedo (RGB=sqrt(weatherRGB * 0.5), A=dripRuns)
//                           + temp rockHeight (R=height, G=rosette, B=runs, A=crust)
//   cs_bake_rock_normals -> rockNormal (RGB=0.5+0.5*clamp(gradH*3,-1,1), A=rosette)
import { TURN3 } from "./surface-common.wgsl";

struct BakeVolParams {
  size: vec4u, // xyz: volume dims, w: unused
}

@group(0) @binding(0) var<uniform> params: BakeVolParams;
@group(0) @binding(1) var srcVol: texture_3d<f32>;
@group(0) @binding(2) var dstA: texture_storage_3d<rgba8unorm, write>;
@group(0) @binding(3) var dstB: texture_storage_3d<rgba8unorm, write>;

// Strictly periodic 3D value noise with integer frequency `period` over [0, 1)^3,
// sampled from the seeded 64^3 surfaceVolume bytes so adjacent 8 m tiles are seamless.
fn tile_noise3(uv: vec3f, period: vec3f, shift: vec3i) -> f32 {
  let p = uv * period;
  let i0 = vec3i(floor(p));
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let per = max(vec3i(period), vec3i(1));

  let x0 = ((i0.x % per.x) + per.x) % per.x;
  let y0 = ((i0.y % per.y) + per.y) % per.y;
  let z0 = ((i0.z % per.z) + per.z) % per.z;
  let x1 = (x0 + 1) % per.x;
  let y1 = (y0 + 1) % per.y;
  let z1 = (z0 + 1) % per.z;

  let sx = shift.x;
  let sy = shift.y;
  let sz = shift.z;

  let c000 = textureLoad(srcVol, vec3i((x0 + sx) & 63, (y0 + sy) & 63, (z0 + sz) & 63), 0).r;
  let c100 = textureLoad(srcVol, vec3i((x1 + sx) & 63, (y0 + sy) & 63, (z0 + sz) & 63), 0).r;
  let c010 = textureLoad(srcVol, vec3i((x0 + sx) & 63, (y1 + sy) & 63, (z0 + sz) & 63), 0).r;
  let c110 = textureLoad(srcVol, vec3i((x1 + sx) & 63, (y1 + sy) & 63, (z0 + sz) & 63), 0).r;
  let c001 = textureLoad(srcVol, vec3i((x0 + sx) & 63, (y0 + sy) & 63, (z1 + sz) & 63), 0).r;
  let c101 = textureLoad(srcVol, vec3i((x1 + sx) & 63, (y0 + sy) & 63, (z1 + sz) & 63), 0).r;
  let c011 = textureLoad(srcVol, vec3i((x0 + sx) & 63, (y1 + sy) & 63, (z1 + sz) & 63), 0).r;
  let c111 = textureLoad(srcVol, vec3i((x1 + sx) & 63, (y1 + sy) & 63, (z1 + sz) & 63), 0).r;

  let c00 = mix(c000, c100, u.x);
  let c10 = mix(c010, c110, u.x);
  let c01 = mix(c001, c101, u.x);
  let c11 = mix(c011, c111, u.x);
  return mix(mix(c00, c10, u.y), mix(c01, c11, u.y), u.z);
}

@compute @workgroup_size(4, 4, 4)
fn cs_bake_rock(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= params.size.x || gid.y >= params.size.y || gid.z >= params.size.z) {
    return;
  }
  let uv = (vec3f(gid) + 0.5) / vec3f(params.size.xyz);

  // Match ROCK_COLOUR_GLSL frequencies on an 8 m periodic cube:
  // macro: 0.45/m (~4/8), 0.93/m (~7/8); mid: 2.1/m (~17/8), 4.3/m (~32/8).
  let macroN = tile_noise3(uv, vec3f(4.0), vec3i(0, 0, 0)) * 0.65
    + tile_noise3(uv, vec3f(7.0), vec3i(17, 29, 43)) * 0.35;
  let midN = tile_noise3(uv, vec3f(17.0), vec3i(5, 11, 19)) * 0.6
    + tile_noise3(uv, vec3f(31.0), vec3i(33, 7, 51)) * 0.4;

  // Base weathering tone (ROCK_COLOUR_GLSL:1406).
  var weather = vec3f(0.66 + macroN * 0.6 + (midN - 0.5) * 0.24);

  // Iron-oxide staining: warm streaks drawn down flanks (1.3, 0.3, 1.3 /m -> 10, 2, 10 / 8m).
  let iron = smoothstep(0.52, 0.78, tile_noise3(uv, vec3f(10.0, 2.0, 10.0), vec3i(3, 13, 27)))
    * smoothstep(0.35, 0.65, macroN);
  weather = mix(weather, weather * vec3f(1.3, 0.98, 0.72), iron * 0.45);

  // Boulder-scale blotches & feldspar warm/cool hue (1423-1426).
  let blot = tile_noise3(uv, vec3f(11.0), vec3i(9, 21, 37)) * 0.6
    + tile_noise3(uv, vec3f(26.0), vec3i(2, 41, 15)) * 0.4;
  weather *= 0.58 + blot * 0.84;
  let hue = tile_noise3(uv, vec3f(6.0), vec3i(21, 5, 31));
  weather *= mix(vec3f(0.93, 0.96, 1.02), vec3f(1.1, 1.0, 0.86), smoothstep(0.3, 0.75, hue));

  // Flank dark water streaks & rain runs (orientation-gated live by `up`).
  let drip = smoothstep(0.56, 0.86, tile_noise3(uv, vec3f(16.0, 2.0, 16.0), vec3i(8, 19, 3)) + (midN - 0.5) * 0.2);
  let runs = smoothstep(0.42, 0.78, tile_noise3(uv, vec3f(24.0, 2.0, 24.0), vec3i(13, 29, 47)));

  // Store sqrt(weather * 0.5) in rockAlbedo RGB, drip in A.
  let encRgb = sqrt(clamp(weather * 0.5, vec3f(0.0), vec3f(1.0)));
  textureStore(dstA, vec3i(gid), vec4f(encRgb, drip));

  // Temp height/aux volume for cs_bake_rock_normals:
  // R: normalized height (macro*0.05 + mid*0.018 in [0, 0.068], scaled * 12.0 -> [0, 0.82])
  // G: rosette (mid*0.7 + macro*0.3), B: runs, A: mid
  let h = (macroN * 0.05 + midN * 0.018) * 12.0;
  let rosette = midN * 0.7 + macroN * 0.3;
  textureStore(dstB, vec3i(gid), vec4f(h, rosette, runs, midN));
}

@compute @workgroup_size(4, 4, 4)
fn cs_bake_rock_normals(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= params.size.x || gid.y >= params.size.y || gid.z >= params.size.z) {
    return;
  }
  let sz = vec3i(params.size.xyz);
  let p = vec3i(gid);
  let xm = vec3i((p.x - 1 + sz.x) % sz.x, p.y, p.z);
  let xp = vec3i((p.x + 1) % sz.x, p.y, p.z);
  let ym = vec3i(p.x, (p.y - 1 + sz.y) % sz.y, p.z);
  let yp = vec3i(p.x, (p.y + 1) % sz.y, p.z);
  let zm = vec3i(p.x, p.y, (p.z - 1 + sz.z) % sz.z);
  let zp = vec3i(p.x, p.y, (p.z + 1) % sz.z);

  let c = textureLoad(srcVol, p, 0);
  // Undo the * 12.0 height scale and divide by 2 * voxelSize (8 m / sz).
  let inv2dx = f32(sz.x) / (16.0 * 12.0);
  let gx = (textureLoad(srcVol, xp, 0).r - textureLoad(srcVol, xm, 0).r) * inv2dx;
  let gy = (textureLoad(srcVol, yp, 0).r - textureLoad(srcVol, ym, 0).r) * inv2dx;
  let gz = (textureLoad(srcVol, zp, 0).r - textureLoad(srcVol, zm, 0).r) * inv2dx;

  // Encode 3D gradient in [-1/3, +1/3] -> [0, 1], rosette in A.
  let encG = vec3f(0.5) + clamp(vec3f(gx, gy, gz) * 3.0, vec3f(-0.5), vec3f(0.5));
  // Pack runs and rosette: store encG in RGB, and pack rosette in A (runs derived from drip or rosette).
  textureStore(dstA, p, vec4f(encG, c.g));
}
