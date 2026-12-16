// Phase 1 visibility pass for terrain chunks: pure opaque, zero discard,
// writing only Reverse-Z hardware depth and 32-bit visibility ID.
import {
  FrameUniforms, TerrainVertex, DrawBinUniform, encode_vis_terrain
} from "./common.wgsl";

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var<storage, read> terrainVertices: array<TerrainVertex>;
@group(0) @binding(2) var<storage, read> terrainIndices: array<u32>;
@group(1) @binding(0) var<uniform> bin: DrawBinUniform;

struct VisOut {
  @builtin(position) clip: vec4f,
  @location(0) @interpolate(flat) visId: u32,
}

@vertex
fn vs_terrain(@builtin(vertex_index) vertIdx: u32) -> VisOut {
  let globalTri = bin.firstTri + (vertIdx / 3u);
  let idx = terrainIndices[bin.firstTri * 3u + vertIdx];
  let v = terrainVertices[idx];
  var out: VisOut;
  out.clip = frame.viewProj * vec4f(v.px, v.py, v.pz, 1.0);
  out.visId = encode_vis_terrain(globalTri);
  return out;
}

@fragment
fn fs_terrain(in: VisOut) -> @location(0) u32 {
  return in.visId;
}
