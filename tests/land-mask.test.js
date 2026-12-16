// land-mask (src/land-mask.js): the mask never claims a pixel the land
// leaves open. These check its two geometric premises against the ground
// mesh's own heights (terrain.js: the mesh samples terrainHeight on GROUND's
// grid): the eroded surface, ball and all, stays under the ground, and
// ground at the mask's floor height is past the waterline fade.
import test from "node:test";
import assert from "node:assert/strict";
import { buildLandMask, cellReach, maskMargin, RHO, MASK, GROUND_OPAQUE_INLAND } from "../src/land-mask.js";
import { GROUND, ISLAND, groundHeight, terrainHeight, shoreDistance } from "../src/terrain.js";

const step = GROUND.size / GROUND.segments, vertices = GROUND.segments + 1;
const x0 = ISLAND.x - GROUND.size / 2, z0 = ISLAND.z - GROUND.size / 2;
const heights = new Float32Array(vertices * vertices);
for (let j = 0; j < vertices; j++) for (let i = 0; i < vertices; i++) heights[j * vertices + i] = terrainHeight(x0 + i * step, z0 + j * step);
const mask = buildLandMask({ heights, vertices, step, x0, z0 });

// A tiny seeded generator, so a failure repeats.
let seed = 12345;
const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);

// The mask surface at (u, v) within cell (ci, cj), as the vertex stage
// draws it: the cell's level at its corners, lowered by the reach, on the
// (1,0)–(0,1) diagonal split.
function maskAt(ci, cj, u, v, level, reach) {
  const L = mask.levels[level], n = mask.corners;
  const at = (di, dj) => L[(cj + dj) * n + ci + di] - reach;
  if (u + v <= 1) return at(0, 0) + u * (at(1, 0) - at(0, 0)) + v * (at(0, 1) - at(0, 0));
  return at(1, 1) + (1 - u) * (at(0, 1) - at(1, 1)) + (1 - v) * (at(1, 0) - at(1, 1));
}

test("the mask covers the island's interior and nothing at the shore", () => {
  assert.ok(mask.count > 8000 && mask.count < 16000, `cells ${mask.count}`);
  for (let k = 0; k < mask.count; k++) {
    const [ci, cj] = [mask.instances[k * 12], mask.instances[k * 12 + 1]];
    const cx = x0 + (ci + 0.5) * mask.cell, cz = z0 + (cj + 0.5) * mask.cell;
    assert.ok(shoreDistance(cx, cz) > GROUND_OPAQUE_INLAND, `cell ${ci},${cj} at the shore`);
  }
});

test("a claimed point's ball lies under the real ground (the cone argument)", () => {
  let checked = 0;
  for (let trial = 0; trial < 4000; trial++) {
    const k = [0.0035, 0.006, 0.012][trial % 3];
    const eye = [ISLAND.x + (rand() - 0.5) * 220, 0.3 + rand() * 25, ISLAND.z + (rand() - 0.5) * 220];
    const index = Math.floor(rand() * mask.count);
    const ci = mask.instances[index * 12], cj = mask.instances[index * 12 + 1];
    const { level, reach } = cellReach(mask, ci, cj, eye, k);
    if (level >= RHO.length) continue;
    const u = rand(), v = rand();
    const px = x0 + (ci + u) * mask.cell, pz = z0 + (cj + v) * mask.cell;
    const py = maskAt(ci, cj, u, v, level, reach);
    const R = k * Math.hypot(px - eye[0], py - eye[1], pz - eye[2]);
    // The fragment stage keeps only points whose own ball fits the reach and
    // that stand above the floor.
    if (R > reach || py - reach < MASK.floor) continue;
    // Every point of the ball is under the ground: its top under the lowest
    // ground across the disc.
    for (let s = 0; s < 24; s++) {
      const a = (s / 24) * Math.PI * 2, r = s % 3 === 0 ? 0 : R * (s % 3) / 2;
      const gx = px + Math.cos(a) * r, gz = pz + Math.sin(a) * r;
      assert.ok(py + R <= groundHeight(gx, gz) + 1e-4, `ball above ground at ${gx.toFixed(2)},${gz.toFixed(2)}: ${(py + R).toFixed(3)} > ${groundHeight(gx, gz).toFixed(3)} (k ${k}, eye ${eye.map((e) => e.toFixed(1))})`);
    }
    checked++;
  }
  assert.ok(checked > 2000, `only ${checked} points checked`);
});

test("the mask surface lies under the ground mesh everywhere, unlowered", () => {
  for (let trial = 0; trial < 20000; trial++) {
    const index = Math.floor(rand() * mask.count);
    const ci = mask.instances[index * 12], cj = mask.instances[index * 12 + 1];
    const u = rand(), v = rand();
    for (let level = 0; level < RHO.length; level++) {
      const h = maskAt(ci, cj, u, v, level, 0);
      const g = groundHeight(x0 + (ci + u) * mask.cell, z0 + (cj + v) * mask.cell);
      assert.ok(h <= g + 1e-4, `level ${level} above ground: ${h} > ${g}`);
    }
  }
});

test("ground at the floor height is past the waterline fade", () => {
  // Any point of the mesh at or above the floor lies in a 0.5 m triangle
  // with a vertex at or above it, so such vertices must stand well inland:
  // the fade's 1.2 m plus half a cell's diagonal at the shore's steepest
  // (shoreDistance changes up to ~1.6 m per metre).
  for (let j = 0; j < vertices; j++)
    for (let i = 0; i < vertices; i++) {
      const h = heights[j * vertices + i];
      if (h < MASK.floor) continue;
      const inland = shoreDistance(x0 + i * step, z0 + j * step);
      assert.ok(inland >= GROUND_OPAQUE_INLAND + 0.71 * 1.6, `vertex ${i},${j} at ${h.toFixed(2)} m is ${inland.toFixed(2)} m inland`);
    }
});

test("the margin covers the half-size sample, both canvases' scaling and the land's edges", () => {
  const k = maskMargin([1549, 968], [1762, 1101]);
  const px = 1 / (0.9 * 968);
  assert.ok(k > 3 * px && k < 8 * px, `k ${k} is ${k / px} sea pixels`);
  assert.ok(maskMargin([700, 400], [800, 450]) > k);
});
