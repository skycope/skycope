// Seeds the sea transport's depth (half size per side, rounded up) from the
// land's depth: the farthest of each 2x2 block (reverse Z: the minimum), so a
// transport texel is dropped only when all four pixels it covers are land in
// front of the sea. Colours are cleared by the same pass (write mask 0).
@group(0) @binding(0) var landDepth: texture_depth_2d;

@vertex
fn vs_seed(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(p[i], 0.0, 1.0);
}

struct SeedOut {
  @builtin(frag_depth) depth: f32,
};

@fragment
fn fs_seed(@builtin(position) pos: vec4f) -> SeedOut {
  let hi = vec2i(textureDimensions(landDepth)) - 1;
  let base = vec2i(pos.xy) * 2;
  let a = textureLoad(landDepth, min(base, hi), 0);
  let b = textureLoad(landDepth, min(base + vec2i(1, 0), hi), 0);
  let c = textureLoad(landDepth, min(base + vec2i(0, 1), hi), 0);
  let d = textureLoad(landDepth, min(base + vec2i(1, 1), hi), 0);
  return SeedOut(min(min(a, b), min(c, d)));
}
