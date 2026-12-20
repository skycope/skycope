// The near-ground carpet into the visibility buffer: one long non-indexed
// draw of every placed clump (cover-place.wgsl), 45 vertices a clump, grown
// here from the clump's record, in the wind and the cat's push. Clumps in a
// window's rim dissolve by the screen door, as live (LOD_BAYER_GLSL).
import { FrameUniforms, VisTargets, vis_targets, corner_weights, lod_bayer } from "./common.wgsl";
import {
  CoverUniforms, CoverInstance, COVER_VERTS, COVER_VIS_TAG,
  cover_vertex, cover_corner, cover_deform
} from "./cover-common.wgsl";

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var<storage, read> clumps: array<CoverInstance>;
@group(0) @binding(2) var<uniform> cover: CoverUniforms;

struct CoverOut {
  @builtin(position) clip: vec4f,
  @location(0) @interpolate(flat) visId: u32,
  @location(1) corner: vec2f,
  @location(2) @interpolate(flat) grow: f32,
  @location(3) @interpolate(flat) bayerTurn: f32,
}

@vertex
fn vs_cover(@builtin(vertex_index) vi: u32) -> CoverOut {
  let slot = vi / COVER_VERTS;
  let local = vi - slot * COVER_VERTS;
  let tri = local / 3u;
  let inst = clumps[slot];
  let cv = cover_vertex(inst, cover_corner(tri, local % 3u), cover.eye.xyz, cover.eye.w);
  let pos = cover_deform(cv.pos, inst.a.xz, cv.anchorY, cv.wind, frame.motionCurr, frame.switches.x);
  var out: CoverOut;
  out.clip = frame.viewProj * vec4f(pos, 1.0);
  out.visId = COVER_VIS_TAG | ((slot & 0x1FFFFFFu) << 4u) | tri;
  out.corner = corner_weights(local);
  out.grow = unpack2x16float(inst.tintBGrow).y;
  out.bayerTurn = select(0.0, f32((frame.switches.w * 7u) & 15u) / 16.0, (frame.switches.x & 64u) != 0u);
  return out;
}

@fragment
fn fs_cover(in: CoverOut) -> VisTargets {
  if (in.grow < 1.0 && fract(lod_bayer(in.clip.xy) + in.bayerTurn) >= in.grow) {
    discard;
  }
  return vis_targets(in.visId, in.corner);
}
