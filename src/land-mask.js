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
//  1. The mask surface lies under the real ground mesh: each 1 m cell's
//     corners hold the lowest real vertex over a box round them, and a plane
//     over three corners is never above the lowest of them.
//  2. It is eroded by a ball whose angular radius `k` covers the half-size
//     sample, the browser's bilinear scaling of both canvases and the land's
//     multisampled edges: lowered by R = k·distance, and its corners take the
//     lowest real vertex over a box R wider. Every ray within k of a claimed
//     pixel's ray then passes under the real ground, so it crossed the ground
//     on its way there.
//  3. The ground is translucent only within 1.2 m of the shore (its waterline
//     fade, forest.js), all of it below 0.09 m. A claimed point stands at
//     least FLOOR + R high, so every ray in the cone met the ground above
//     0.25 m: opaque. (A camera below LOW_EYE only claims rays going down.)
//  4. Near and far: the mask is off with the camera within CLEARANCE of the
//     ground; points beyond the land camera's far plane are not claimed.
// tests/land-mask.test.js checks 1 and 3 against the ground mesh's own
// heights; scripts/hw/land-mask-holes.mjs counts holes on the GPU.
import { shoreDistance } from "./terrain.js";

// Erosion radii (m) of the eight levels; a corner's level L holds the lowest
// real vertex over the cells within RHO[L] + 1 of it.
export const RHO = [1, 2, 3, 4, 6, 8, 16, 32];
export const MASK = { cell: 1, floor: 0.25, lowEye: 0.3, clearance: 0.15, outside: -100 };
// The ground's waterline fade ends this far inland (forest.js, ground fade:
// smoothstep(-0.35, 0.7, inland + noise within ±0.5)).
export const GROUND_OPAQUE_INLAND = 1.2;
const INSTANCE_FLOATS = 4 + RHO.length;

// grid: the real ground mesh's vertex heights, row-major (j along z, i along
// x), `vertices` per side, `step` metres apart, vertex (0, 0) at (x0, z0) in
// coast metres. Returns the coarse grid: cellMin per cell, the eight levels
// per corner (two RGBA32F images), and the cells to draw.
export function buildLandMask({ heights, vertices, step, x0, z0 }, { cell = MASK.cell, floor = MASK.floor, inland = shoreDistance } = {}) {
  const per = Math.round(cell / step);
  const cells = Math.floor((vertices - 1) / per);
  const corners = cells + 1;
  const OUT = MASK.outside;
  const cellMin = new Float32Array(cells * cells);
  for (let cj = 0; cj < cells; cj++)
    for (let ci = 0; ci < cells; ci++) {
      let lo = Infinity;
      for (let dj = 0; dj <= per; dj++)
        for (let di = 0; di <= per; di++) lo = Math.min(lo, heights[(cj * per + dj) * vertices + ci * per + di]);
      // Belt and braces for 3: a cell that reaches the waterline fade is
      // never drawn, whatever its height.
      if (lo >= floor) {
        const cx = x0 + ci * cell, cz = z0 + cj * cell;
        const near = Math.min(inland(cx, cz), inland(cx + cell, cz), inland(cx, cz + cell), inland(cx + cell, cz + cell));
        if (near < GROUND_OPAQUE_INLAND + cell) lo = OUT;
      }
      cellMin[cj * cells + ci] = lo;
    }
  // Level L at corner v: min of cellMin over cells [v − n, v + n − 1]², n =
  // RHO[L] + 1 (all cells meeting the box of half-width n round v); off the
  // grid counts as sea. Separable: rows, then columns.
  const levels = RHO.map((rho) => {
    const n = Math.ceil(rho + cell) / cell;
    const rows = new Float32Array(cells * corners);
    for (let j = 0; j < cells; j++) slide(cellMin, j * cells, 1, cells, rows, j * corners, 1, n, OUT);
    const out = new Float32Array(corners * corners);
    for (let i = 0; i < corners; i++) slide(rows, i, corners, cells, out, i, corners, n, OUT);
    return out;
  });
  const low = new Float32Array(corners * corners * 4), high = new Float32Array(corners * corners * 4);
  for (let k = 0; k < corners * corners; k++)
    for (let l = 0; l < 4; l++) {
      low[k * 4 + l] = levels[l][k];
      high[k * 4 + l] = levels[l + 4][k];
    }
  // One instance per drawn cell: its index, its lowest real vertex, and per
  // level the lowest of its four corners (so the vertex stage chooses the
  // level without reading the textures).
  const drawn = [];
  for (let cj = 0; cj < cells; cj++)
    for (let ci = 0; ci < cells; ci++) {
      const lo = cellMin[cj * cells + ci];
      if (lo < floor) continue;
      drawn.push(ci, cj, lo, 0);
      for (const L of levels) drawn.push(Math.min(L[cj * corners + ci], L[cj * corners + ci + 1], L[(cj + 1) * corners + ci], L[(cj + 1) * corners + ci + 1]));
    }
  return { cells, corners, cell, x0, z0, cellMin, levels, low, high, instances: new Float32Array(drawn), count: drawn.length / INSTANCE_FLOATS };
}

// out[v] = min of src over indices [v − n, v + n − 1] (length `len`, stride
// `stride`); out has len + 1 entries; anything off the ends is `outside`.
function slide(src, start, stride, len, out, outStart, outStride, n, outside) {
  for (let v = 0; v <= len; v++) {
    let lo = Infinity;
    const a = v - n, b = v + n - 1;
    if (a < 0 || b >= len) lo = outside;
    else for (let c = a; c <= b; c++) lo = Math.min(lo, src[start + c * stride]);
    out[outStart + v * outStride] = lo;
  }
}

// The CPU twin of the vertex stage's level choice (land-mask.wgsl): the
// erosion reach for one cell, and its level (RHO.length: none fits).
export function cellReach(mask, ci, cj, eye, k) {
  const { cells, corners, cell, x0, z0, cellMin, levels } = mask;
  const top = cellMin[cj * cells + ci];
  const cx = x0 + (ci + 0.5) * cell, cz = z0 + (cj + 0.5) * cell;
  const d = Math.hypot(cx - eye[0], top - eye[1], cz - eye[2]);
  for (let l = 0; l < RHO.length; l++) {
    const L = levels[l];
    const lo = Math.min(L[cj * corners + ci], L[cj * corners + ci + 1], L[(cj + 1) * corners + ci], L[(cj + 1) * corners + ci + 1]);
    const reach = (k * (d + 0.75 * cell + (top - lo))) / (1 - k);
    if (RHO[l] >= reach) return { level: l, reach };
  }
  return { level: RHO.length, reach: Infinity };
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
// grid. `draw(frame, view)` renders the mask for this frame's land camera
// (view: { viewProj (coast → GL clip, 16 floats), eye (coast), far }) at half
// the sea's size and returns its texture; `off` is the 1×1 empty stand-in.
export function createLandMaskPass(gpu, vgpu, shader, mask, { show = false } = {}) {
  const device = gpu.gpu;
  const levelTexture = (data, label) => {
    const t = device.createTexture({ label, size: [mask.corners, mask.corners], format: "rgba32float", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    device.queue.writeTexture({ texture: t }, data, { bytesPerRow: mask.corners * 16 }, [mask.corners, mask.corners]);
    return t;
  };
  const low = levelTexture(mask.low, "skycope-land-mask-low");
  const high = levelTexture(mask.high, "skycope-land-mask-high");
  const empty = device.createTexture({ label: "skycope-land-mask-off", size: [1, 1], format: "r8unorm", usage: GPUTextureUsage.TEXTURE_BINDING });
  const shape = vgpu.geometry(gpu, {
    buffers: [{ attributes: { cell: "float32x4", lowest: "float32x4", lowestFar: "float32x4" }, data: mask.instances, stepMode: "instance" }],
    vertexCount: 6,
    instanceCount: mask.count,
    label: "skycope-land-mask-cells",
  });
  const out = vgpu.target(gpu, { size: [1, 1], format: "r8unorm", label: "skycope-land-mask" });
  const view = { viewProj: new Float32Array(16), eye: [0, 0, 0, 0], grid: [mask.x0, mask.z0, mask.cell, 230], out: [show ? 0.6 : 1, MASK.floor, MASK.lowEye, 0] };
  const pass = vgpu.draw(gpu, {
    shader,
    geometry: shape,
    label: "skycope-land-mask",
    set: { view, levelsLow: low.createView(), levelsHigh: high.createView() },
    targets: [out],
  });
  return {
    off: empty.createView(),
    target: out,
    count: mask.count,
    // Encodes the mask pass into `frame` for the sea's `size`; returns the
    // texture the water pass reads.
    draw(frame, { viewProj, eye, far, k, size }, timer = null) {
      const want = [Math.max(1, Math.ceil(size[0] / 2)), Math.max(1, Math.ceil(size[1] / 2))];
      if (out.size[0] !== want[0] || out.size[1] !== want[1]) out.resize(want);
      view.viewProj.set(viewProj);
      view.eye = [eye[0], eye[1], eye[2], k];
      view.grid = [mask.x0, mask.z0, mask.cell, far];
      pass.set({ view });
      frame.pass({ ...(timer ? { timer } : {}), target: out, clear: [0, 0, 0, 0], viewport: { x: 0, y: 0, width: size[0] / 2, height: size[1] / 2 } }, pass);
      return out.color;
    },
    compile() { return pass.compile(out); },
  };
}
