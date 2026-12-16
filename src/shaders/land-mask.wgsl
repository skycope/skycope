// land-mask (src/land-mask.js): the island's ground mesh, lowered so it only
// claims pixels the land layer covers with opaque ground, drawn at half the
// sea's size with the land camera of the same frame. The water pass returns
// at once where this is set.
struct LandMaskView {
  // three's projection × view × the land group (coast metres → GL clip).
  viewProj: mat4x4f,
  // The eye (coast metres); w: the margin k (radians).
  eye: vec4f,
  // Vertex (0, 0) of the ground grid (x, z, coast metres), its step (m),
  // the land camera's far plane (m).
  grid: vec4f,
  // x: the value written (1 skip, 0.6 show in magenta); y: the floor height
  // (m); z: below this eye height only rays going down are claimed; w: the
  // grid's vertices per side.
  out: vec4f,
  // x: the largest ball radius the secants bound (m).
  limits: vec4f,
};

@group(0) @binding(0) var<uniform> view: LandMaskView;

struct MaskGround {
  @builtin(vertex_index) index: u32,
  // The ground mesh's height at this vertex, and the steepest facet's
  // secant within the reach.
  @location(0) ground: vec2f,
};

struct MaskVertex {
  @builtin(position) position: vec4f,
  @location(0) world: vec3f,
  @location(1) lowered: f32,
  @location(2) secant: f32,
  @location(3) depth: f32,
};

@vertex fn vs_main(input: MaskGround) -> MaskVertex {
  let n = u32(view.out.w);
  let step = view.grid.z;
  let k = view.eye.w;
  let h = input.ground.x;
  let f = input.ground.y;
  let at = vec3f(view.grid.x + f32(input.index % n) * step, h, view.grid.y + f32(input.index / n) * step);
  // The ball radius the points round this vertex will need, with room for
  // the triangle's extent (src/land-mask.js maskVertex is the CPU twin).
  let d = distance(at, view.eye.xyz);
  let r = k * (d + 1.0 + 0.71 * step * (1.0 + sqrt(max(0.0, f * f - 1.0)))) / max(0.001, 1.0 - 2.0 * k * f);
  let lowered = r * f * 1.5;
  let world = at - vec3f(0.0, lowered, 0.0);
  let clip = view.viewProj * vec4f(world, 1.0);
  var out: MaskVertex;
  out.position = vec4f(clip.x, clip.y, (clip.z + clip.w) * 0.5, clip.w);
  out.world = world;
  out.lowered = lowered;
  out.secant = f;
  out.depth = clip.w;
  return out;
}

@fragment fn fs_main(in: MaskVertex) -> @location(0) vec4f {
  let r = view.eye.w * distance(in.world, view.eye.xyz);
  // The ball round this point, radius r, lies under the ground...
  if (r > view.limits.x || in.lowered < r * in.secant) { discard; }
  // ...every ray through it met the ground above the waterline fade...
  if (in.world.y - r < view.out.y) { discard; }
  if (view.eye.y < view.out.z && in.world.y + r >= view.eye.y) { discard; }
  // ...and nearer than the land camera's far plane.
  if (in.depth + r > view.grid.w) { discard; }
  return vec4f(view.out.x, 0.0, 0.0, 1.0);
}
