// land-mask (src/land-mask.js): the island's ground, eroded and lowered so
// it only claims pixels the land layer covers with opaque ground, drawn at
// half the sea's size with the land camera of the same frame. The water
// pass returns at once where this is set.
struct LandMaskView {
  // three's projection × view × the land group (coast metres → GL clip).
  viewProj: mat4x4f,
  // The eye (coast metres); w: the margin k (radians).
  eye: vec4f,
  // Corner (0, 0) of the grid (x, z, coast metres), cell size (m), far (m).
  grid: vec4f,
  // x: the value written (1 skip, 0.6 show in magenta); y: the floor height
  // (m); z: below this eye height only rays going down are claimed.
  out: vec4f,
};

@group(0) @binding(0) var<uniform> view: LandMaskView;
// The lowest real ground over boxes round each corner, levels 0-3 and 4-7.
@group(0) @binding(1) var levelsLow: texture_2d<f32>;
@group(0) @binding(2) var levelsHigh: texture_2d<f32>;

struct MaskVertex {
  @builtin(position) position: vec4f,
  @location(0) world: vec3f,
  @location(1) @interpolate(flat) reach: f32,
  @location(2) depth: f32,
};

fn level(corner: vec2i, l: u32) -> f32 {
  if (l < 4u) { return textureLoad(levelsLow, corner, 0)[l]; }
  return textureLoad(levelsHigh, corner, 0)[l - 4u];
}

// One instance per 1 m cell (x, z index; its lowest real vertex), six
// vertices: its two triangles. Every vertex of a cell picks the same level
// and reach (src/land-mask.js cellReach is the CPU twin).
struct MaskCell {
  @builtin(vertex_index) vi: u32,
  @location(0) cell: vec3f,
};

@vertex fn vs_main(input: MaskCell) -> MaskVertex {
  let vi = input.vi;
  let cell = input.cell;
  var rho = array<f32, 8>(1.0, 2.0, 3.0, 4.0, 6.0, 8.0, 16.0, 32.0);
  var corners = array<vec2i, 6>(vec2i(0, 0), vec2i(1, 0), vec2i(0, 1), vec2i(1, 0), vec2i(1, 1), vec2i(0, 1));
  let c = vec2i(cell.xy);
  let size = view.grid.z;
  let k = view.eye.w;
  let centre = vec3f(view.grid.x + (f32(c.x) + 0.5) * size, cell.z, view.grid.y + (f32(c.y) + 0.5) * size);
  let d = distance(centre, view.eye.xyz);
  var chosen = 8u;
  var reach = 0.0;
  for (var l = 0u; l < 8u; l++) {
    let lo = min(min(level(c, l), level(c + vec2i(1, 0), l)), min(level(c + vec2i(0, 1), l), level(c + vec2i(1, 1), l)));
    // Any point of this cell's eroded surface is within 0.71 cell across and
    // (cell.z − lo) + reach up or down of the centre: its own ball radius
    // never exceeds the reach.
    let r = k * (d + 0.75 * size + (cell.z - lo)) / (1.0 - k);
    if (rho[l] >= r) {
      chosen = l;
      reach = r;
      break;
    }
  }
  var out: MaskVertex;
  out.reach = reach;
  if (chosen == 8u) {
    out.position = vec4f(2.0, 2.0, 2.0, 1.0);
    out.world = vec3f(0.0);
    out.depth = 0.0;
    return out;
  }
  let corner = c + corners[vi];
  let world = vec3f(view.grid.x + f32(corner.x) * size, level(corner, chosen) - reach, view.grid.y + f32(corner.y) * size);
  let clip = view.viewProj * vec4f(world, 1.0);
  out.position = vec4f(clip.x, clip.y, (clip.z + clip.w) * 0.5, clip.w);
  out.world = world;
  out.depth = clip.w;
  return out;
}

@fragment fn fs_main(in: MaskVertex) -> @location(0) vec4f {
  let k = view.eye.w;
  // The ball round this point, radius k·distance, lies under the ground...
  if (k * distance(in.world, view.eye.xyz) > in.reach) { discard; }
  // ...every ray through it met the ground above the waterline fade...
  if (in.world.y - in.reach < view.out.y) { discard; }
  if (view.eye.y < view.out.z && in.world.y + in.reach >= view.eye.y) { discard; }
  // ...and nearer than the land camera's far plane.
  if (in.depth + in.reach > view.grid.w) { discard; }
  return vec4f(view.out.x, 0.0, 0.0, 1.0);
}
