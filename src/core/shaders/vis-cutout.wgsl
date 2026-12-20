// Visibility pass for alpha-tested cutout shrubs (shootMap, alphaTest 0.37)
// plus complementary Bayer LOD cross-fade when fading.
import {
  CUTOUT_MIP, FrameUniforms, SceneTables, MeshVertex,
  InstanceData, VisibleInstance, DrawBinUniform, GEO_FLAG_HIGH_TRI,
  oct_decode, shoot_family_uv, VisTargets, vis_targets, corner_weights, lod_bayer, lens_keep, CULL_LENS_FADE, encode_vis_high_tri, encode_vis_plant
} from "./common.wgsl";
import { deform_instance_vertex } from "./plant-motion.wgsl";

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var<storage, read> meshVertices: array<MeshVertex>;
@group(0) @binding(2) var<storage, read> meshIndices: array<u32>;
@group(0) @binding(3) var<uniform> tables: SceneTables;
@group(0) @binding(6) var<storage, read> instances: array<InstanceData>;
@group(0) @binding(7) var<storage, read> visible: array<VisibleInstance>;
@group(0) @binding(8) var leafTex: texture_2d<f32>;
@group(0) @binding(9) var leafSampler: sampler;
// Every bin's record; the draw's slot rides in the top 8 bits of its
// indirect firstVertex (no dynamic offsets: Safari replays those wrong).
@group(1) @binding(0) var<uniform> bins: array<DrawBinUniform, 256>;

struct CutoutOut {
  @builtin(position) clip: vec4f,
  @location(0) @interpolate(flat) visId: u32,
  @location(3) corner: vec2f,
  @location(1) @interpolate(flat) fade: vec2f,
  @location(2) uv: vec2f,
}

@vertex
fn vs_cutout(
  @builtin(vertex_index) slotVertex: u32,
) -> CutoutOut {
  let bin = bins[slotVertex >> 24u];
  let flatIdx = slotVertex & 0xFFFFFFu;
  let instIdx = flatIdx / bin.indexCount;
  let vertIdx = flatIdx - instIdx * bin.indexCount;
  let visSlot = bin.sliceBase + instIdx;
  let visRec = visible[visSlot];
  let instId = visRec.instAndLevel & 0xFFFFFFu;
  let lvlIdx = (visRec.instAndLevel >> 24u) & 0xFFu;

  let geo = tables.geos[bin.geoId];
  let idx = meshIndices[geo.firstIndex + vertIdx];
  let v = meshVertices[geo.baseVertex + idx];
  let inst = instances[instId];
  let setInfo = tables.sets[(inst.taper_setId >> 16u) & 0xFFFFu];
  let lvl = tables.levels[setInfo.firstLevel + lvlIdx];
  let pos = deform_instance_vertex(
    vec3f(v.px, v.py, v.pz), oct_decode(v.normOct), unpack2x16float(v.flutter),
    inst, setInfo, lvl.grow, frame.motionCurr, frame.switches.x,
  ).pos;

  let triId = vertIdx / 3u;
  let visId = select(
    encode_vis_plant(visSlot, triId),
    encode_vis_high_tri(visSlot, triId),
    (geo.flags & GEO_FLAG_HIGH_TRI) != 0u,
  );

  var out: CutoutOut;
  out.clip = frame.viewProj * vec4f(pos, 1.0);
  out.visId = visId;
  out.corner = corner_weights(vertIdx);
  out.fade = unpack2x16unorm(visRec.fadePacked);
  out.uv = shoot_family_uv(unpack2x16float(v.uvOrProfile), inst.flags);
  return out;
}

@fragment
fn fs_cutout(in: CutoutOut) -> VisTargets {
  let alpha = textureSample(leafTex, leafSampler, in.uv).a;
  // Take derivatives before any discard, on the actual wind-bent card.
  let texel = in.uv * vec2f(textureDimensions(leafTex));
  let dx = dpdx(texel);
  let dy = dpdy(texel);
  if (alpha < 0.37) {
    discard;
  }
  let hi = min(in.fade.x, select(1.0, lens_keep(1.0 / in.clip.w), (frame.switches.x & CULL_LENS_FADE) != 0u));
  if (hi < 1.0 || in.fade.y > 0.0) {
    let b = lod_bayer(in.clip.xy);
    if (b >= hi || b < in.fade.y) {
      discard;
    }
  }
  if ((frame.switches.y & CUTOUT_MIP) != 0u) {
    // Two 12-bit weights and an 8-bit log footprint (32 steps per mip).
    let weights = vec2u(round(saturate(in.corner) * 4095.0));
    let lod = log2(max(1.0, max(dot(dx, dx), dot(dy, dy)))) * 0.5;
    let mip = min(255u, u32(round(lod * 32.0)));
    return VisTargets(in.visId, weights.x | (weights.y << 12u) | (mip << 24u));
  }
  return vis_targets(in.visId, in.corner);
}
