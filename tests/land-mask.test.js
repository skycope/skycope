// land-mask (src/land-mask.js): the mask never claims a pixel the land
// leaves open. These check its geometric premises against the ground mesh's
// own heights (terrain.js: the mesh samples terrainHeight on GROUND's grid,
// split as groundHeight splits it): a kept point's ball lies under the
// ground, and ground at the mask's floor height is past the waterline fade.
import test from "node:test";
import assert from "node:assert/strict";
import { buildLandMask, maskVertex, maskMargin, MASK, GROUND_OPAQUE_INLAND } from "../src/land-mask.js";
import { GROUND, ISLAND, groundHeight, terrainHeight, shoreDistance } from "../src/terrain.js";

const step = GROUND.size / GROUND.segments, vertices = GROUND.segments + 1;
const x0 = ISLAND.x - GROUND.size / 2, z0 = ISLAND.z - GROUND.size / 2;
const heights = new Float32Array(vertices * vertices);
for (let j = 0; j < vertices; j++) for (let i = 0; i < vertices; i++) heights[j * vertices + i] = terrainHeight(x0 + i * step, z0 + j * step);
const mask = buildLandMask({ heights, vertices, step, x0, z0 });

let seed = 12345;
const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);

// A random point of a random drawn triangle, as the GPU draws and keeps it:
// barycentric over the lowered corners, δ and f interpolated, and the
// fragment stage's tests. Returns null where the fragment is discarded.
function fragment(eye, k) {
  const t = Math.floor(rand() * mask.index.length / 3) * 3;
  const corners = [0, 1, 2].map((c) => {
    const v = mask.index[t + c], i = v % vertices, j = Math.floor(v / vertices);
    const { h, f, delta } = maskVertex(mask, i, j, eye, k);
    return { x: x0 + i * step, z: z0 + j * step, y: h - delta, delta, f };
  });
  let a = rand(), b = rand();
  if (a + b > 1) { a = 1 - a; b = 1 - b; }
  const w = [1 - a - b, a, b];
  const mix = (key) => w[0] * corners[0][key] + w[1] * corners[1][key] + w[2] * corners[2][key];
  const p = { x: mix("x"), y: mix("y"), z: mix("z"), delta: mix("delta"), f: mix("f") };
  const r = k * Math.hypot(p.x - eye[0], p.y - eye[1], p.z - eye[2]);
  if (r > mask.reach - 0.75 * step || p.delta < r * p.f) return null;
  if (p.y - r < MASK.floor) return null;
  if (eye[1] < MASK.lowEye && p.y + r >= eye[1]) return null;
  return { ...p, r };
}

test("the mask is the island's interior and nothing at the shore", () => {
  assert.ok(mask.cells > 30000 && mask.cells < 60000, `cells ${mask.cells}`);
  for (let t = 0; t < mask.index.length; t += 6) {
    const v = mask.index[t], i = v % vertices, j = Math.floor(v / vertices);
    assert.ok(shoreDistance(x0 + (i + 0.5) * step, z0 + (j + 0.5) * step) > GROUND_OPAQUE_INLAND, `cell ${i},${j} at the shore`);
  }
});

test("a kept point's ball lies under the real ground (the cone argument)", () => {
  let kept = 0, tried = 0;
  for (let trial = 0; trial < 30000; trial++) {
    const k = [0.0035, 0.006, 0.012][trial % 3];
    const eye = [ISLAND.x + (rand() - 0.5) * 200, 0.3 + rand() * 25, ISLAND.z + (rand() - 0.5) * 200];
    if (eye[1] < groundHeight(eye[0], eye[2]) + MASK.clearance) continue;
    tried++;
    const p = fragment(eye, k);
    if (!p) continue;
    kept++;
    // Points over the ball: its top under the ground across the disc, and
    // points round its rim at every height.
    for (let s = 0; s < 40; s++) {
      const az = (s / 40) * Math.PI * 2, el = ((s % 5) / 4 - 0.5) * Math.PI;
      const q = [p.x + Math.cos(az) * Math.cos(el) * p.r, p.y + Math.sin(el) * p.r, p.z + Math.sin(az) * Math.cos(el) * p.r];
      const g = groundHeight(q[0], q[2]);
      assert.ok(q[1] <= g + 1e-5, `ball point above ground at ${q.map((v) => v.toFixed(3))}: ground ${g.toFixed(3)} (k ${k}, r ${p.r.toFixed(3)}, δ ${p.delta.toFixed(3)}, f ${p.f.toFixed(2)})`);
    }
    const top = groundHeight(p.x, p.z);
    assert.ok(p.y + p.r <= top + 1e-5, `ball top above ground: ${(p.y + p.r).toFixed(3)} > ${top.toFixed(3)}`);
  }
  assert.ok(kept > tried * 0.5, `only ${kept} of ${tried} points kept`);
});

test("near the eye the mask hugs the ground (centimetres, not metres)", () => {
  const eye = [77, 12.7, 56.8], k = maskMargin([1549, 968], [1762, 1101]);
  const i = Math.round((77.6 - x0) / step), j = Math.round((52.8 - z0) / step);
  const { delta } = maskVertex(mask, i, j, eye, k);
  assert.ok(delta < 0.25, `lowered ${delta.toFixed(3)} m at 4 m`);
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

test("a chunk is skipped only when no corner of its box can be in view", async () => {
  const { chunkInView } = await import("../src/land-mask.js");
  // A camera at the home beach looking out to sea (−z in three, +z coast
  // flipped): a GL projection × view of a simple setup, coast metres.
  const perspective = (fov, aspect, near, far) => { const f = 1 / Math.tan(fov / 2); return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0]; };
  const P = perspective(1.1, 1.6, 0.05, 230);
  // The eye at the origin looking down −z: a box ahead is in view, one
  // behind and one far to the side are not.
  assert.equal(chunkInView(P, [-5, 5, -40, -30, 3]), true);
  assert.equal(chunkInView(P, [-5, 5, 30, 40, 3]), false);
  assert.equal(chunkInView(P, [200, 210, -20, -10, 3]), false);
  assert.equal(chunkInView(P, [-5, 5, -300, -250, 3]), false);
  // Every drawn cell lies in its chunk's box.
  for (const c of mask.chunks)
    for (let t = c.first; t < c.first + c.count; t++) {
      const v = mask.index[t], x = x0 + (v % vertices) * step, z = z0 + Math.floor(v / vertices) * step;
      assert.ok(x >= c.box[0] - 1e-6 && x <= c.box[1] + 1e-6 && z >= c.box[2] - 1e-6 && z <= c.box[3] + 1e-6 && heights[v] <= c.box[4] + 1e-6);
    }
});
