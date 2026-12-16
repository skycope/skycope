// land-mask: the sea and sky that the island hides are not shaded.
//
// The land is drawn by three.js on a transparent WebGL canvas in front; the
// water pass (water.wgsl) is a full-screen WebGPU pass on the canvas behind,
// and in the forest nearly all of it is hidden. Copying the land canvas
// across APIs stalls Chrome for milliseconds (skycope-cost-model), so the
// WebGPU side draws its own coarse silhouette of the ground, with the very
// camera the land was drawn with that frame, into a half-size target; the
// water pass returns at once where it is set.
//
// It must never claim a pixel through which any sea or sky can show. The
// argument (docs/review/handback/land-mask.md has it in full):
//  1. The mask is the ground mesh itself (its own 0.5 m grid, heights and
//     diagonals), lowered at each point by δ. Where the ground's facets
//     within W of a point are no steeper than secant f, the ground there
//     lies above a cone of that slope, so the ball of radius δ/f round the
//     lowered point lies wholly under the ground.
//  2. The ball must hold every ray within an angle k of a claimed pixel's
//     ray: k covers the half-size sample, the browser's bilinear scaling of
//     both canvases and the land's multisampled edges. The fragment stage
//     keeps a point only if δ ≥ f·k·distance (δ and f as drawn there; f
//     interpolated is never below the lowest corner's, which already bounds
//     the facets round the point). Every such ray then passed under the
//     ground, so it crossed the ground on its way there.
//  3. The ground is translucent only within 1.2 m of the shore (its waterline
//     fade, forest.js), all of it below 0.09 m. A kept point's ball stands
//     at least FLOOR high, so every ray in the cone met the ground above
//     0.25 m: opaque. (A camera below LOW_EYE only claims rays going down.)
//  4. Near and far: the mask is off with the camera within CLEARANCE of the
//     ground; points beyond the land camera's far plane are not claimed.
// tests/land-mask.test.js checks 1 to 3 against the ground mesh's heights;
// scripts/hw/land-mask-holes.mjs counts holes on the GPU.
import { shoreDistance } from "./terrain.js";

export const MASK = { floor: 0.25, lowEye: 0.3, clearance: 0.15, reach: 4 };
// The ground's waterline fade ends this far inland (forest.js, ground fade:
// smoothstep(-0.35, 0.7, inland + noise within ±0.5)).
export const GROUND_OPAQUE_INLAND = 1.2;
const CHUNKS = 8;

// grid: the real ground mesh's vertex heights, row-major (j along z, i along
// x), `vertices` per side, `step` metres apart, vertex (0, 0) at (x0, z0) in
// coast metres. Returns per vertex its height and the steepest facet's
// secant within MASK.reach (m), and the triangles of every cell that stands
// clear of the shore, split as the ground mesh splits them.
export function buildLandMask({ heights, vertices, step, x0, z0 }, { floor = MASK.floor, inland = shoreDistance, reach = MASK.reach } = {}) {
  const n = vertices, cells = n - 1;
  // Each cell's steeper facet (PlaneGeometry splits it along (0,1)–(1,0)).
  const steep = new Float32Array(cells * cells);
  for (let j = 0; j < cells; j++)
    for (let i = 0; i < cells; i++) {
      const h00 = heights[j * n + i], h10 = heights[j * n + i + 1], h01 = heights[(j + 1) * n + i], h11 = heights[(j + 1) * n + i + 1];
      const a = Math.hypot(h10 - h00, h01 - h00) / step, b = Math.hypot(h11 - h01, h11 - h10) / step;
      steep[j * cells + i] = Math.sqrt(1 + Math.max(a, b) ** 2);
    }
  // Per vertex: the largest secant over the cells within `reach` (a box).
  const w = Math.ceil(reach / step);
  const rows = new Float32Array(cells * n);
  for (let j = 0; j < cells; j++)
    for (let i = 0; i < n; i++) {
      let hi = 1;
      for (let c = Math.max(0, i - w); c <= Math.min(cells - 1, i + w - 1); c++) hi = Math.max(hi, steep[j * cells + c]);
      rows[j * n + i] = hi;
    }
  const data = new Float32Array(n * n * 2);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      let hi = 1;
      for (let r = Math.max(0, j - w); r <= Math.min(cells - 1, j + w - 1); r++) hi = Math.max(hi, rows[r * n + i]);
      // Off the grid's edge nothing bounds the ground: never claimed.
      const edge = i < w || j < w || i > cells - w || j > cells - w;
      data[(j * n + i) * 2] = heights[j * n + i];
      data[(j * n + i) * 2 + 1] = edge ? 1e6 : hi;
    }
  // The cells in square chunks, each one draw a frustum test can skip:
  // { first, count } in the index list and its bounds (coast metres).
  const index = [], chunks = [];
  const per = Math.ceil(cells / CHUNKS);
  for (let cj = 0; cj < CHUNKS; cj++)
    for (let ci = 0; ci < CHUNKS; ci++) {
      const first = index.length;
      let top = -Infinity;
      for (let j = cj * per; j < Math.min(cells, (cj + 1) * per); j++)
        for (let i = ci * per; i < Math.min(cells, (ci + 1) * per); i++) {
          const k00 = j * n + i, k10 = k00 + 1, k01 = k00 + n, k11 = k01 + 1;
          if (Math.min(heights[k00], heights[k10], heights[k01], heights[k11]) < floor) continue;
          // Belt and braces for 3: a cell reaching the waterline fade is never drawn.
          const x = x0 + i * step, z = z0 + j * step;
          if (Math.min(inland(x, z), inland(x + step, z), inland(x, z + step), inland(x + step, z + step)) < GROUND_OPAQUE_INLAND + step) continue;
          index.push(k00, k10, k01, k11, k01, k10);
          top = Math.max(top, heights[k00], heights[k10], heights[k01], heights[k11]);
        }
      if (index.length > first) chunks.push({ first, count: index.length - first, box: [x0 + ci * per * step, x0 + Math.min(cells, (ci + 1) * per) * step, z0 + cj * per * step, z0 + Math.min(cells, (cj + 1) * per) * step, top] });
    }
  return { vertices: n, step, x0, z0, reach, data, index: new Uint32Array(index), chunks, cells: index.length / 6 };
}

// Whether a chunk's box (x0, x1, z0, z1 coast metres, up to `top`; down to
// a few metres under the floor, the deepest a lowered point can be kept)
// can be in view: false only when all eight corners lie beyond one clip
// plane of `viewProj` (GL clip space).
export function chunkInView(viewProj, [xa, xb, za, zb, top]) {
  const m = viewProj;
  let outside = 0b111111;
  for (let c = 0; c < 8; c++) {
    const x = c & 1 ? xb : xa, z = c & 2 ? zb : za, y = c & 4 ? top : -8;
    const X = m[0] * x + m[4] * y + m[8] * z + m[12], Y = m[1] * x + m[5] * y + m[9] * z + m[13];
    const Z = m[2] * x + m[6] * y + m[10] * z + m[14], W = m[3] * x + m[7] * y + m[11] * z + m[15];
    outside &= (X < -W ? 1 : 0) | (X > W ? 2 : 0) | (Y < -W ? 4 : 0) | (Y > W ? 8 : 0) | (Z < -W ? 16 : 0) | (Z > W ? 32 : 0);
    if (!outside) return true;
  }
  return false;
}

// The CPU twin of the vertex stage (land-mask.wgsl): the lowering δ and the
// secant f at vertex (i, j) for an eye (coast metres) and margin k.
export function maskVertex(mask, i, j, eye, k) {
  const { vertices: n, step, x0, z0, data } = mask;
  const h = data[(j * n + i) * 2], f = data[(j * n + i) * 2 + 1];
  const d = Math.hypot(x0 + i * step - eye[0], h - eye[1], z0 + j * step - eye[2]);
  const R = (k * (d + 1 + 0.71 * step * (1 + Math.sqrt(Math.max(0, f * f - 1))))) / Math.max(1e-3, 1 - 2 * k * f);
  return { h, f, delta: R * f * 1.5 };
}

// The margin k (radians): every ray within k of a claimed sample's ray must
// meet opaque ground. A half-size mask sample stands for 2×2 sea pixels
// (0.71 px off), the browser's bilinear scaling reaches a pixel of each
// canvas, and the land's multisampled edge another 0.75 of its pixel; half
// as much again to spare. The pixel angle is the centre's (largest) for the
// land camera's 2·atan(0.5/0.9) vertical field.
export function maskMargin(sea, land) {
  const angle = (h) => 1 / (0.9 * Math.max(1, h));
  return 1.5 * (1.71 * angle(sea[1]) + 1.75 * angle(land[1]));
}

// The GPU half: `vgpu` (draw, geometry, target) and the device, the built
// mesh. `draw(frame, view)` renders the mask for this frame's land camera
// (viewProj: coast → GL clip, 16 floats; eye in coast metres; far) at half
// the sea's size into an r8 target and returns its texture (null when no
// chunk of ground is in view: nothing drawn).
export function createLandMaskPass(gpu, vgpu, shader, mask, { show = false, all = false } = {}) {
  const shape = vgpu.geometry(gpu, {
    buffers: [{ attributes: { ground: "float32x2" }, data: mask.data }],
    indices: mask.index,
    label: "skycope-land-mask-ground",
  });
  const out = vgpu.target(gpu, { size: [1, 1], format: "r8unorm", label: "skycope-land-mask" });
  const view = {
    viewProj: new Float32Array(16), eye: [0, 0, 0, 0],
    grid: [mask.x0, mask.z0, mask.step, 230],
    out: [show ? 0.6 : 1, MASK.floor, MASK.lowEye, mask.vertices],
    limits: [mask.reach - 0.75 * mask.step, 0, 0, 0],
  };
  const pass = vgpu.draw(gpu, { shader, geometry: shape, label: "skycope-land-mask", set: { view }, targets: [out] });
  const visible = [];
  return {
    target: out,
    count: mask.cells,
    draw(frame, { viewProj, eye, far, k, size }, timer = null) {
      const want = [Math.max(1, Math.ceil(size[0] / 2)), Math.max(1, Math.ceil(size[1] / 2))];
      if (out.size[0] !== want[0] || out.size[1] !== want[1]) out.resize(want);
      view.viewProj.set(viewProj);
      view.eye = [eye[0], eye[1], eye[2], k];
      view.grid = [mask.x0, mask.z0, mask.step, far];
      visible.length = 0;
      for (const c of mask.chunks) if (chunkInView(viewProj, c.box)) visible.push(c);
      this.drawn = visible.length;
      // No ground in view: no pass, and the water reads nothing.
      if (!visible.length && !all) return null;
      pass.set({ view });
      frame.pass({ ...(timer ? { timer } : {}), target: out, clear: [all ? 1 : 0, 0, 0, 0], viewport: { x: 0, y: 0, width: size[0] / 2, height: size[1] / 2 } }, (p) => {
        for (const c of visible) p.draw(pass, { firstIndex: c.first, indices: c.count });
      });
      return out.color;
    },
    compile() { return pass.compile(out); },
  };
}
