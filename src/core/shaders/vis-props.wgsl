// The landmarks into the visibility buffer and the sun's map: one
// non-indexed draw per place and sidedness, pulling each corner through
// the index list (src/core/props.js). The vis id is the triangle.
import { FrameUniforms, VisTargets, vis_targets, corner_weights } from "./common.wgsl";
import { PropVertex, PROP_VIS_TAG, PROP_TRI_MASK, prop_pos } from "./props-common.wgsl";

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var<storage, read> vertices: array<PropVertex>;
@group(0) @binding(2) var<storage, read> indices: array<u32>;

struct PropOut {
  @builtin(position) clip: vec4f,
  @location(0) @interpolate(flat) visId: u32,
  @location(1) corner: vec2f,
}

@vertex
fn vs_props(@builtin(vertex_index) vi: u32) -> PropOut {
  let v = vertices[indices[vi]];
  var out: PropOut;
  out.clip = frame.viewProj * vec4f(prop_pos(v), 1.0);
  out.visId = PROP_VIS_TAG | ((vi / 3u) & PROP_TRI_MASK);
  out.corner = corner_weights(vi);
  return out;
}

@fragment
fn fs_props(in: PropOut) -> VisTargets {
  return vis_targets(in.visId, in.corner);
}

// The sun's map: the shadow pass binds its own frame (viewProj = the sun's).
@vertex
fn vs_props_shadow(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  return frame.viewProj * vec4f(prop_pos(vertices[indices[vi]]), 1.0);
}
