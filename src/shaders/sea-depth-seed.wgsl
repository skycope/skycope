// Fullscreen land-depth seeder (Draw 0 inside seaSurface pass when landDepth is supplied).
// Copies the caller's read-only Reversed-Z landDepth texture into seaSurface's on-tile
// depth32float attachment with color writeMask = [] so every subsequent sea bucket
// (OPEN, COAST, ROCK, WAKE) and sea-sky-bg automatically reject behind-land pixels via
// Hardware Early-Z with ZERO extra sampled texture bindings in the surface shaders!
@group(0) @binding(0) var landDepthTex: texture_depth_2d;

@vertex
fn vs_main(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  var corners = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(corners[vi], 0.0, 1.0);
}

struct DepthOut {
  @builtin(frag_depth) depth: f32,
};

@fragment
fn fs_main(@builtin(position) pos: vec4f) -> DepthOut {
  let dim = vec2i(textureDimensions(landDepthTex));
  let px = clamp(vec2i(pos.xy), vec2i(0), dim - vec2i(1));
  return DepthOut(textureLoad(landDepthTex, px, 0));
}
