// Visibility pass for ALL non-fading opaque rocks and plants (~90% of scene):
// ZERO discard in fragment shader -> full hardware Early-Z and Apple TBDR HSR.
// Outputs only clip position + 32-bit visibility ID (minimal tiler traffic).
import {
  FrameUniforms, MeshVertex, GeoInfo, SetInfo, SetLevel,
  InstanceData, VisibleInstance, DrawBinUniform, GEO_FLAG_HIGH_TRI,
  oct_decode, encode_vis_high_tri, encode_vis_plant
} from "./common.wgsl";
import { deform_instance_vertex } from "./plant-motion.wgsl";

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var<storage, read> meshVertices: array<MeshVertex>;
@group(0) @binding(2) var<storage, read> meshIndices: array<u32>;
@group(0) @binding(3) var<storage, read> geos: array<GeoInfo>;
@group(0) @binding(4) var<storage, read> sets: array<SetInfo>;
@group(0) @binding(5) var<storage, read> levels: array<SetLevel>;
@group(0) @binding(6) var<storage, read> instances: array<InstanceData>;
@group(0) @binding(7) var<storage, read> visible: array<VisibleInstance>;
@group(1) @binding(0) var<uniform> bin: DrawBinUniform;

struct VisOut {
  @builtin(position) clip: vec4f,
  @location(0) @interpolate(flat) visId: u32,
}

@vertex
fn vs_opaque(
  @builtin(vertex_index) flatIdx: u32,
) -> VisOut {
  let instIdx = flatIdx / bin.indexCount;
  let vertIdx = flatIdx - instIdx * bin.indexCount;
  let visSlot = bin.sliceBase + instIdx;
  let visRec = visible[visSlot];
  let instId = visRec.instAndLevel & 0xFFFFFFu;
  let lvlIdx = (visRec.instAndLevel >> 24u) & 0xFFu;

  let geo = geos[bin.geoId];
  let idx = meshIndices[geo.firstIndex + vertIdx];
  let v = meshVertices[geo.baseVertex + idx];
  let inst = instances[instId];
  let setId = (inst.taper_setId >> 16u) & 0xFFFFu;
  let setInfo = sets[setId];
  let lvl = levels[setInfo.firstLevel + lvlIdx];

  let localPos = vec3f(v.px, v.py, v.pz);
  let localNorm = oct_decode(v.normOct);
  let leafFlutter = unpack2x16float(v.flutter);
  let def = deform_instance_vertex(
    localPos, localNorm, leafFlutter, inst, setInfo, lvl.grow,
    frame.motionCurr, frame.switches.x,
  );

  let triId = vertIdx / 3u;
  let visId = select(
    encode_vis_plant(visSlot, triId),
    encode_vis_high_tri(visSlot, triId),
    (geo.flags & GEO_FLAG_HIGH_TRI) != 0u,
  );

  var out: VisOut;
  out.clip = frame.viewProj * vec4f(def.pos, 1.0);
  out.visId = visId;
  return out;
}

@fragment
fn fs_opaque(in: VisOut) -> @location(0) u32 {
  return in.visId;
}
