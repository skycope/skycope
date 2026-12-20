// Visibility pass for ALL non-fading opaque rocks and plants (~90% of scene):
// ZERO discard in fragment shader -> full hardware Early-Z and Apple TBDR HSR.
// Outputs clip position, the 32-bit visibility ID and the barycentrics.
import {
  FrameUniforms, SceneTables, MeshVertex,
  InstanceData, VisibleInstance, DrawBinUniform, GEO_FLAG_HIGH_TRI,
  oct_decode, VisTargets, vis_targets, corner_weights, encode_vis_high_tri, encode_vis_plant
} from "./common.wgsl";
import { deform_instance_vertex } from "./plant-motion.wgsl";

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var<storage, read> meshVertices: array<MeshVertex>;
@group(0) @binding(2) var<storage, read> meshIndices: array<u32>;
@group(0) @binding(3) var<uniform> tables: SceneTables;
@group(0) @binding(6) var<storage, read> instances: array<InstanceData>;
@group(0) @binding(7) var<storage, read> visible: array<VisibleInstance>;
// Every bin's record; the draw's slot rides in the top 8 bits of its
// indirect firstVertex (no dynamic offsets: Safari replays those wrong).
@group(1) @binding(0) var<uniform> bins: array<DrawBinUniform, 256>;

struct VisOut {
  @builtin(position) clip: vec4f,
  @location(0) @interpolate(flat) visId: u32,
  @location(3) corner: vec2f,
}

@vertex
fn vs_opaque(
  @builtin(vertex_index) slotVertex: u32,
) -> VisOut {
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

  var out: VisOut;
  out.clip = frame.viewProj * vec4f(pos, 1.0);
  out.visId = visId;
  out.corner = corner_weights(vertIdx);
  return out;
}

@fragment
fn fs_opaque(in: VisOut) -> VisTargets {
  return vis_targets(in.visId, in.corner);
}
