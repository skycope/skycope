// Marks the 16 x 16 pixel tiles of the land's depth that hold any empty
// pixel (infinite reverse Z: depth 0), after the land and the actors. The
// sky background draws only those tiles (sea-adapter.js vs_sky_tiles): its
// depth test (equal 0) already hides it everywhere else, but a full-screen
// triangle made every tile of the sea's surface pass load and store its
// images, about 0.3 ms in the forest, where 6 % of the pixels are sky.
@group(0) @binding(0) var landDepth: texture_depth_2d;
@group(0) @binding(1) var skyTiles: texture_storage_2d<r32uint, write>;

var<workgroup> anyEmpty: atomic<u32>;

@compute @workgroup_size(8, 8)
fn cs_sky_tiles(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_id) li: vec3u, @builtin(local_invocation_index) lx: u32) {
  if (lx == 0u) { atomicStore(&anyEmpty, 0u); }
  workgroupBarrier();
  let dims = vec2i(textureDimensions(landDepth));
  let base = vec2i(wg.xy * 16u + li.xy * 2u);
  var empty = false;
  for (var dy = 0; dy < 2; dy++) {
    for (var dx = 0; dx < 2; dx++) {
      let p = base + vec2i(dx, dy);
      if (all(p < dims) && textureLoad(landDepth, p, 0) == 0.0) { empty = true; }
    }
  }
  if (empty) { atomicOr(&anyEmpty, 1u); }
  workgroupBarrier();
  if (lx == 0u) { textureStore(skyTiles, vec2i(wg.xy), vec4u(atomicLoad(&anyEmpty), 0u, 0u, 0u)); }
}
