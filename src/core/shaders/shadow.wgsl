import {
  FrameUniforms, SceneTables, MeshVertex, InstanceData, DrawBinUniform,
  oct_decode, shadow_grow, shoot_family_uv
} from "./common.wgsl";
import { deform_instance_vertex } from "./plant-motion.wgsl";

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var<storage, read> vertices: array<MeshVertex>;
@group(0) @binding(2) var<storage, read> indices: array<u32>;
@group(0) @binding(3) var<uniform> tables: SceneTables;
@group(0) @binding(6) var<storage, read> instances: array<InstanceData>;
@group(0) @binding(7) var<storage, read> rows: array<u32>;
@group(0) @binding(8) var leafTex: texture_2d<f32>;
@group(0) @binding(9) var leafSampler: sampler;
// Every bin's record; the draw's slot rides in the top 8 bits of its
// indirect firstVertex (no dynamic offsets: Safari replays those wrong).
@group(1) @binding(0) var<uniform> bins: array<DrawBinUniform, 256>;

struct ShadowVertex {
  @builtin(position) clip: vec4f,
  @location(0) uv: vec2f,
}

@vertex
fn vs_shadow(@builtin(vertex_index) slotVertex: u32) -> ShadowVertex {
  let bin = bins[slotVertex >> 24u];
  let i = slotVertex & 0xFFFFFFu;
  let row = i / bin.indexCount;
  let rec = rows[bin.sliceBase + row];
  let geo = tables.geos[bin.geoId];
  let v = vertices[geo.baseVertex + indices[geo.firstIndex + i - row * bin.indexCount]];
  let inst = instances[rec & 0xffffffu];
  let setInfo = tables.sets[inst.taper_setId >> 16u];
  let lvl = tables.levels[setInfo.firstLevel + (rec >> 24u)];
  let p = deform_instance_vertex(
    vec3f(v.px, v.py, v.pz), oct_decode(v.normOct), unpack2x16float(v.flutter),
    inst, setInfo, lvl.grow * shadow_grow(setInfo.flags), frame.motionCurr, frame.switches.x,
  ).pos;
  return ShadowVertex(frame.viewProj * vec4f(p, 1.0), shoot_family_uv(unpack2x16float(v.uvOrProfile), inst.flags));
}

@fragment
fn fs_shadow(in: ShadowVertex) {
  if (textureSample(leafTex, leafSampler, in.uv).a < 0.37) { discard; }
}
