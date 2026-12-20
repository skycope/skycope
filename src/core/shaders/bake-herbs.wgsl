import { FrameUniforms } from "./common.wgsl";
import { CachedHerb, HERB_SEARCH, HERB_SIDE, herb_origin, herb_cell } from "./herbs.wgsl";

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var<storage, read_write> cells: array<CachedHerb>;

@compute @workgroup_size(8, 8)
fn cs_bake_herbs(@builtin(global_invocation_id) gid: vec3u) {
  // Form the world cell in integers. With a float sum, fast math can
  // reassociate the origin with the fractional hash seeds, moving leaves.
  let id = vec2f(vec2i(herb_origin(frame.eyeCoast.xz)) + vec2i(gid.xy));
  let leaf = herb_cell(id);
  var shape = vec4f(leaf.axis, leaf.squash, leaf.radius);
  if ((frame.switches.y & HERB_SEARCH) != 0u) {
    // R's rows: R rotates into leaf space and divides by the radii, so
    // L = R*c is the leaf-space point (its outline is drawn from it),
    // dot(L, L) the squared distance and Rᵀ*L the dome slope.
    let ca = leaf.axis.x;
    let sa = leaf.axis.y;
    shape = vec4f(vec2f(ca, -sa) / leaf.radius, vec2f(sa, ca) / (leaf.radius * leaf.squash));
  }
  cells[gid.y * HERB_SIDE + gid.x] = CachedHerb(leaf.offset, leaf.threshold, shape);
}
