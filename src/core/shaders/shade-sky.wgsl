// Specialized compute shading pass for Sky pixels (MAT_SKY = 0).
// Dispatched indirectly only on 8x8 tiles containing at least one sky pixel.
import { FrameUniforms, MAT_SKY, CULL_MOTION } from "./common.wgsl";
import { coast_to_world_dir } from "./shade-common.wgsl";

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var visTex: texture_2d<u32>;
@group(0) @binding(2) var<storage, read> tileLists: array<u32>;
@group(0) @binding(3) var hdrDst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(4) var motionDst: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8)
fn cs_shade_sky(
  @builtin(workgroup_id) wgid: vec3u,
  @builtin(local_invocation_id) lid: vec3u,
) {
  let dims = textureDimensions(visTex);
  let tilesX = (dims.x + 7u) / 8u;
  let tilesY = (dims.y + 7u) / 8u;
  let packedTile = tileLists[MAT_SKY * tilesX * tilesY + wgid.x];
  let px = vec2u((packedTile & 0xFFFFu) * 8u + lid.x, (packedTile >> 16u) * 8u + lid.y);
  if (px.x >= dims.x || px.y >= dims.y) {
    return;
  }
  let vis = textureLoad(visTex, vec2i(px), 0).r;
  if (vis != 0u) {
    return;
  }

  let ndc = vec2f(
    (f32(px.x) + 0.5) * frame.viewport.z * 2.0 - 1.0,
    1.0 - (f32(px.y) + 0.5) * frame.viewport.w * 2.0,
  ) - frame.jitter.xy; // pixel centres were drawn jittered, as in position_from_depth
  // With the infinite reverse-Z projection, depth 0 unprojects to a direction
  // (w = 0): the sky is reprojected as a direction, not as a point 41 m away.
  let farH = frame.invViewProjUnjittered * vec4f(ndc, 0.0, 1.0);
  let dirCoast = normalize(farH.xyz - frame.eyeCoast.xyz * farH.w);
  let dirWorld = coast_to_world_dir(dirCoast);

  // Smooth sky-coloured gradient matching horizon haze + zenith.
  let elev = saturate(dirWorld.y);
  let sunAlign = pow(clamp(0.5 + 0.5 * dot(dirWorld, frame.sunDir.xyz), 0.0, 1.0), 2.5);
  let horizon = mix(frame.hazeAway.rgb, frame.hazeToward.rgb, sunAlign);
  let skyCol = mix(horizon, frame.skyZenith.rgb, pow(elev, 0.55));

  var mot = vec4f(0.0);
  if ((frame.switches.x & CULL_MOTION) != 0u) {
    let cPrev = frame.prevViewProjUnjittered * vec4f(dirCoast, 0.0);
    let ndcPrev = cPrev.xy / select(cPrev.w, 1e-6, abs(cPrev.w) < 1e-6);
    let uvCurr = vec2f(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
    let uvPrev = vec2f(ndcPrev.x * 0.5 + 0.5, 0.5 - ndcPrev.y * 0.5);
    mot = vec4f(uvPrev - uvCurr, 0.0, 0.0);
  }

  textureStore(hdrDst, vec2i(px), vec4f(max(skyCol, vec3f(0.0)), 0.0));
  textureStore(motionDst, vec2i(px), mot);
}
