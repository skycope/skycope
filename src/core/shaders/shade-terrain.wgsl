// Specialized compute shading pass for Terrain pixels (MAT_TERRAIN = 1).
// All inputs required by full GROUND_COLOUR_GLSL (masks, inland, canopyShade,
// surfaceField noise, ray differentials dPdx/dPdy) are already bound & decoded.
import {
  FrameUniforms, TerrainVertex, MAT_TERRAIN,
  SHADE_SUN, SHADE_SKY_SH, oct_decode
} from "./common.wgsl";
import {
  INV_PI, calc_barycentrics, eval_sky_sh, sample_shadow_hook,
  direct_specular, apply_fog, compute_motion, coast_to_world_dir
} from "./shade-common.wgsl";

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var visTex: texture_2d<u32>;
@group(0) @binding(2) var<storage, read> tileLists: array<u32>;
@group(0) @binding(3) var<storage, read> terrainVertices: array<TerrainVertex>;
@group(0) @binding(4) var<storage, read> terrainIndices: array<u32>;
@group(0) @binding(5) var surfaceField: texture_2d<f32>;
@group(0) @binding(6) var tilingSampler: sampler;
@group(0) @binding(7) var shadowTex: texture_depth_2d;
@group(0) @binding(8) var shadowSampler: sampler_comparison;
@group(0) @binding(9) var hdrDst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(10) var motionDst: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8)
fn cs_shade_terrain(
  @builtin(workgroup_id) wgid: vec3u,
  @builtin(local_invocation_id) lid: vec3u,
) {
  let dims = textureDimensions(visTex);
  let tilesX = (dims.x + 7u) / 8u;
  let tilesY = (dims.y + 7u) / 8u;
  let packedTile = tileLists[MAT_TERRAIN * tilesX * tilesY + wgid.x];
  let px = vec2u((packedTile & 0xFFFFu) * 8u + lid.x, (packedTile >> 16u) * 8u + lid.y);
  if (px.x >= dims.x || px.y >= dims.y) {
    return;
  }
  let vis = textureLoad(visTex, vec2i(px), 0).r;
  if ((vis & 0x80000000u) == 0u) {
    return;
  }

  let triId = vis & 0x7FFFFFFFu;
  let i0 = terrainIndices[triId * 3u];
  let i1 = terrainIndices[triId * 3u + 1u];
  let i2 = terrainIndices[triId * 3u + 2u];
  let v0 = terrainVertices[i0];
  let v1 = terrainVertices[i1];
  let v2 = terrainVertices[i2];

  let p0 = vec3f(v0.px, v0.py, v0.pz);
  let p1 = vec3f(v1.px, v1.py, v1.pz);
  let p2 = vec3f(v2.px, v2.py, v2.pz);

  let c0 = frame.viewProj * vec4f(p0, 1.0);
  let c1 = frame.viewProj * vec4f(p1, 1.0);
  let c2 = frame.viewProj * vec4f(p2, 1.0);
  let br = calc_barycentrics(c0, c1, c2, px, frame.viewport);
  let b = br.bary;

  let posCoast = p0 * b.x + p1 * b.y + p2 * b.z;
  let dPdx = p0 * br.dbdx.x + p1 * br.dbdx.y + p2 * br.dbdx.z;
  let dPdy = p0 * br.dbdy.x + p1 * br.dbdy.y + p2 * br.dbdy.z;
  let pxFootprint = sqrt(max(dot(dPdx, dPdx), dot(dPdy, dPdy)));

  let n0 = oct_decode(v0.normOct);
  let n1 = oct_decode(v1.normOct);
  let n2 = oct_decode(v2.normOct);
  let nCoast = normalize(n0 * b.x + n1 * b.y + n2 * b.z);
  let nWorld = normalize(coast_to_world_dir(nCoast));

  let rg0 = unpack2x16float(v0.colorRG);
  let rg1 = unpack2x16float(v1.colorRG);
  let rg2 = unpack2x16float(v2.colorRG);
  let bs0 = unpack2x16float(v0.colorB_shade);
  let bs1 = unpack2x16float(v1.colorB_shade);
  let bs2 = unpack2x16float(v2.colorB_shade);
  let baseCol = vec3f(rg0, bs0.x) * b.x + vec3f(rg1, bs1.x) * b.y + vec3f(rg2, bs2.x) * b.z;
  let canopyShade = bs0.y * b.x + bs1.y * b.y + bs2.y * b.z;

  // Decode full ground masks & shore distance (ready for full GROUND_COLOUR_GLSL).
  let mask0 = unpack4x8unorm(v0.mask0) * b.x + unpack4x8unorm(v1.mask0) * b.y + unpack4x8unorm(v2.mask0) * b.z;
  let mask1 = unpack4x8unorm(v0.mask1) * b.x + unpack4x8unorm(v1.mask1) * b.y + unpack4x8unorm(v2.mask1) * b.z;
  let inland = v0.inland * b.x + v1.inland * b.y + v2.inland * b.z;

  // Plain ground material using real inputs (1 filtered noise lookup).
  let relief = textureSampleLevel(surfaceField, tilingSampler, (posCoast.xz * 0.78 + 8.2 + 0.5) / 256.0, 0.0).r;
  var albedo = baseCol * (0.94 + (mask0.x - 0.5) * 0.24 + (relief - 0.5) * 0.14);
  let rockK = mask0.y;
  let grassK = max(mask0.w, max(mask1.x * 0.7, mask1.y));
  let dampShore = 1.0 - smoothstep(0.2, 2.8, inland);
  let rainWet = frame.hazeToward.w * (1.0 - grassK * 0.65);
  albedo = mix(albedo, vec3f(0.22, 0.20, 0.18), rockK * 0.45);
  albedo *= 1.0 - max(dampShore * 0.25, rainWet * (0.14 + mask1.z * 0.18));
  let rough = mix(mix(0.92, 0.55, rainWet), 0.28, dampShore * (1.0 - smoothstep(0.02, 0.2, pxFootprint)));

  let toEyeCoast = frame.eyeCoast.xyz - posCoast;
  let dist = max(length(toEyeCoast), 0.001);
  let vWorld = coast_to_world_dir(toEyeCoast / dist);
  let lWorld = frame.sunDir.xyz;
  let shadeFlags = frame.switches.y;

  let sh = sample_shadow_hook(shadowTex, shadowSampler, frame, posCoast, nCoast, canopyShade);
  let night = frame.sunColor.w;
  let skyVisible = 1.0 - canopyShade * (1.0 - 0.85 * night);

  var color = vec3f(0.0);
  if ((shadeFlags & SHADE_SUN) != 0u) {
    let ndl = max(dot(nWorld, lWorld), 0.0);
    let sunIrr = frame.sunColor.rgb * sh;
    let spec = direct_specular(nWorld, vWorld, lWorld, rough);
    color += (albedo * INV_PI + vec3f(spec)) * sunIrr * ndl;
  }
  if ((shadeFlags & SHADE_SKY_SH) != 0u) {
    let skyIrr = eval_sky_sh(nWorld, frame.skySH) * skyVisible;
    let reflIrr = eval_sky_sh(reflect(-vWorld, nWorld), frame.skySH) * INV_PI * (skyVisible * skyVisible);
    let fresnel = 0.04 + 0.35 * pow(1.0 - saturate(dot(nWorld, vWorld)), 5.0);
    color += albedo * skyIrr * INV_PI;
    color += reflIrr * fresnel * (1.0 - rough * 0.85);
    color += frame.canopyLight.rgb * vec3f(0.07, 0.10, 0.05) * albedo * (1.0 - skyVisible);
  }

  color = apply_fog(color, dist, -vWorld, frame);

  let mot = compute_motion(frame, posCoast, posCoast);

  textureStore(hdrDst, vec2i(px), vec4f(max(color, vec3f(0.0)), dist));
  textureStore(motionDst, vec2i(px), mot);
}
