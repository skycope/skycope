// Visibility pass for alpha-tested cutout shrubs (shootMap, alphaTest 0.37)
// plus complementary Bayer LOD cross-fade when fading.
import {
  FrameUniforms, MeshVertex, GeoInfo, SetInfo, SetLevel,
  InstanceData, VisibleInstance, DrawBinUniform, GEO_FLAG_HIGH_TRI,
  oct_decode, lod_bayer, encode_vis_high_tri, encode_vis_plant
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
@group(0) @binding(8) var leafTex: texture_2d<f32>;
@group(0) @binding(9) var leafSampler: sampler;
@group(1) @binding(0) var<uniform> bin: DrawBinUniform;

struct CutoutOut {
  @builtin(position) clip: vec4f,
  @location(0) @interpolate(flat) visId: u32,
  @location(1) @interpolate(flat) fade: vec2f,
  @location(2) uv: vec2f,
}

@vertex
fn vs_cutout(
  @builtin(vertex_index) flatIdx: u32,
) -> CutoutOut {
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

  var out: CutoutOut;
  out.clip = frame.viewProj * vec4f(def.pos, 1.0);
  out.visId = visId;
  out.fade = unpack2x16unorm(visRec.fadePacked);
  out.uv = unpack2x16float(v.uvOrProfile);
  return out;
}

@fragment
fn fs_cutout(in: CutoutOut) -> @location(0) u32 {
  let alpha = textureSample(leafTex, leafSampler, in.uv).a;
  if (alpha < 0.37) {
    discard;
  }
  if (in.fade.x < 1.0 || in.fade.y > 0.0) {
    let b = lod_bayer(in.clip.xy);
    if (b >= in.fade.x || b < in.fade.y) {
      discard;
    }
  }
  return in.visId;
}
