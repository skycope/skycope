// Phase 1 visibility pass for terrain chunks: pure opaque, zero discard,
// writing only Reverse-Z hardware depth and 32-bit visibility ID.
import {
  FrameUniforms, TerrainVertex, DrawBinUniform, encode_vis_terrain, VisTargets, vis_targets, corner_weights
} from "./common.wgsl";

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var<storage, read> terrainVertices: array<TerrainVertex>;
@group(0) @binding(2) var<storage, read> terrainIndices: array<u32>;
// Every bin's record; the draw's slot rides in the top 8 bits of its
// indirect firstVertex (no dynamic offsets: Safari replays those wrong).
@group(1) @binding(0) var<uniform> bins: array<DrawBinUniform, 256>;

struct VisOut {
  @builtin(position) clip: vec4f,
  @location(0) @interpolate(flat) visId: u32,
  @location(3) corner: vec2f,
}

@vertex
fn vs_terrain(@builtin(vertex_index) slotVertex: u32) -> VisOut {
  let bin = bins[slotVertex >> 24u];
  let vertIdx = slotVertex & 0xFFFFFFu;
  let globalTri = bin.firstTri + (vertIdx / 3u);
  let idx = terrainIndices[bin.firstTri * 3u + vertIdx];
  let v = terrainVertices[idx];
  var out: VisOut;
  out.clip = frame.viewProj * vec4f(v.px, v.py, v.pz, 1.0);
  out.visId = encode_vis_terrain(globalTri);
  out.corner = corner_weights(vertIdx);
  return out;
}

@fragment
fn fs_terrain(in: VisOut) -> VisTargets {
  return vis_targets(in.visId, in.corner);
}
