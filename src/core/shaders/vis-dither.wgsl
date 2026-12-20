// Secondary visibility pass ONLY for the ~8-15% of instances currently inside
// an LOD cross-fade band or lens-fade zone. Drawn AFTER opaque bins with exact
// complementary 4x4 Bayer screen-door dither (matching src/instance-lod.js).
import {
  FrameUniforms, SceneTables, MeshVertex,
  InstanceData, VisibleInstance, DrawBinUniform, GEO_FLAG_HIGH_TRI,
  oct_decode, VisTargets, vis_targets, corner_weights, lod_bayer, lens_keep, FLAG_FOLIAGE, CULL_LENS_FADE, encode_vis_high_tri, encode_vis_plant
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

struct DitherOut {
  @builtin(position) clip: vec4f,
  @location(0) @interpolate(flat) visId: u32,
  @location(3) corner: vec2f,
  @location(1) @interpolate(flat) fade: vec2f,
  // The Bayer threshold's turn this frame (0 without jitter); the frame
  // uniforms are visible to the vertex stage only.
  @location(2) @interpolate(flat) bayerTurn: f32,
  @location(4) @interpolate(flat) foliage: f32,
}

@vertex
fn vs_dither(
  @builtin(vertex_index) slotVertex: u32,
) -> DitherOut {
  let bin = bins[slotVertex >> 24u];
  let flatIdx = slotVertex & 0xFFFFFFu;
  let instIdx = flatIdx / bin.indexCount;
  let vertIdx = flatIdx - instIdx * bin.indexCount;
  let visSlot = bin.sliceEnd - 1u - instIdx;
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

  var out: DitherOut;
  out.clip = frame.viewProj * vec4f(pos, 1.0);
  out.visId = visId;
  out.corner = corner_weights(vertIdx);
  out.fade = unpack2x16unorm(visRec.fadePacked);
  out.foliage = select(0.0, 1.0, (setInfo.flags & FLAG_FOLIAGE) != 0u && (frame.switches.x & CULL_LENS_FADE) != 0u);
  out.bayerTurn = select(0.0, f32((frame.switches.w * 7u) & 15u) / 16.0, (frame.switches.x & 64u) != 0u);
  return out;
}

@fragment
fn fs_dither(in: DitherOut) -> VisTargets {
  let keep = select(1.0, lens_keep(1.0 / in.clip.w), in.foliage > 0.5);
  let hi = min(in.fade.x, keep);
  if (hi < 1.0 || in.fade.y > 0.0) {
    // With jitter (a resolve behind), the threshold turns a step each frame:
    // both levels of a cross-fade still test the same value at a pixel (so
    // they stay complementary), and the screen door averages out in time.
    let b = fract(lod_bayer(in.clip.xy) + in.bayerTurn);
    if (b >= hi || b < in.fade.y) {
      discard;
    }
  }
  return vis_targets(in.visId, in.corner);
}
