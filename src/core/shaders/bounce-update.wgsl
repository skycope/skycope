// Bounced light, when the light changes: blend the two sun keys either side
// of the light's direction, scale by the sun's colour, add the sky's share,
// and write the volume the shading passes read (shade-common.wgsl
// bounce_light, src/core/bounce.js). 128 x 128 x 8 probes: a few µs.

struct BounceParams {
  sunColor: vec4f, // rgb: the sun's (or moon's) colour as the land gets it, w: weight of key 1
  skyUp: vec4f,    // rgb: the sky's irradiance on open ground
  dims: vec4u,     // x: columns x, y: columns z, z: layers, w: keys
  keys: vec4u,     // x: key 0, y: key 1
}

@group(0) @binding(0) var<uniform> params: BounceParams;
@group(0) @binding(1) var<storage, read> keyData: array<u32>;    // [probe][key][up, down], rgba8
@group(0) @binding(2) var<storage, read> staticData: array<u32>; // [probe][up sky + V, down sky + sea], rgba8
@group(0) @binding(3) var volume: texture_storage_3d<rgba16float, write>;
@group(0) @binding(4) var ground: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8, 1)
fn cs_bounce_update(@builtin(global_invocation_id) id: vec3u) {
  let nx = params.dims.x;
  let nz = params.dims.y;
  let layers = params.dims.z;
  let keys = params.dims.w;
  if (id.x >= nx || id.y >= nz || id.z >= layers) { return; }
  let p = (id.z * nz + id.y) * nx + id.x;
  let t = params.sunColor.w;
  let a0 = (p * keys + params.keys.x) * 2u;
  let a1 = (p * keys + params.keys.y) * 2u;
  let upSun = mix(unpack4x8unorm(keyData[a0]).rgb, unpack4x8unorm(keyData[a1]).rgb, t);
  let downSun = mix(unpack4x8unorm(keyData[a0 + 1u]).rgb, unpack4x8unorm(keyData[a1 + 1u]).rgb, t);
  let s0 = unpack4x8unorm(staticData[p * 2u]);
  let s1 = unpack4x8unorm(staticData[p * 2u + 1u]);
  let up = upSun * params.sunColor.rgb + s0.rgb * params.skyUp.rgb;
  let down = downSun * params.sunColor.rgb + s1.rgb * params.skyUp.rgb;
  textureStore(volume, id, vec4f(up, s0.a));
  textureStore(volume, vec3u(id.x, id.y, id.z + layers), vec4f(down, s1.a));
  if (id.z == 0u) {
    textureStore(ground, id.xy, vec4f(up, s0.a));
  }
}
