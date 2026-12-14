// The sea's mirror images: properties of the march and the far-island
// lobe, on the JS translation in scripts/sea-mirror-lab.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { LAND_FIELD, landFieldData, landFieldLevels, addLandFieldDomes } from "../src/land-field.js";
import { ISLAND, islandPoint, HOME_THETA } from "../src/terrain.js";
import { trace, reference, cases, islandCover } from "../scripts/sea-mirror-lab.mjs";

const { size: N, span: SPAN, x0: X0, z0: Z0 } = LAND_FIELD;

test("a reflected ray finds the island where a dense march does, within the shader's 16 steps", () => {
  let hits = 0, found = 0, placed = 0;
  for (const { p, dir } of cases()) {
    const want = reference(p, dir);
    if (want === null) continue;
    hits++;
    const got = trace(p, dir);
    if (got !== null) {
      found++;
      if (Math.abs(got - want) <= Math.max(1, want * 0.06)) placed++;
    }
  }
  assert.ok(hits > 1500, `cases with land in the way: ${hits}`);
  assert.ok(found / hits > 0.97, `found ${found} of ${hits}`);
  // Where it is found it is mostly where it is: within 6% of the range
  // (or 1 m), so the image's foot and colour come from the right place.
  // The rest are steep rays that step past a crown's cliff-edged rim and
  // meet the slope behind it: the same green, a little lower in the image.
  assert.ok(placed / found > 0.9, `placed ${placed} of ${found}`);
});

test("the mirror image meets the waterline: a ray grazing the shore stops at the beach's foot", () => {
  // Rays at a few hundredths of a radian from just offshore cross the
  // beach within a few metres of the water's edge, so the image of the
  // land touches the image of the shore with no band of sky between.
  for (let k = 0; k < 12; k++) {
    const theta = HOME_THETA + (k / 12) * Math.PI * 2;
    const w = islandPoint(theta, -1.5);
    const inward = Math.atan2(ISLAND.x - w.x, ISLAND.z - w.z);
    const e = 0.02;
    const dir = [Math.sin(inward) * Math.cos(e), Math.sin(e), Math.cos(inward) * Math.cos(e)];
    const t = trace([w.x, 0.0, w.z], dir);
    assert.ok(t !== null && t < 14, `bearing ${k}: crossing at ${t}`);
  }
});

test("boulders in the field are land: the distance channel and the coarse levels see them", () => {
  const data = landFieldData([]);
  // A 3 m boulder standing 10 m out from the home beach.
  const w = islandPoint(HOME_THETA, -10);
  const cell = 0.06, r = 1.5, nx = Math.ceil((2 * r) / cell) + 1;
  const heights = new Float32Array(nx * nx).fill(-Infinity);
  for (let j = 0; j < nx; j++)
    for (let i = 0; i < nx; i++) {
      const dx = -r + i * cell, dz = -r + j * cell, q = 1 - (dx * dx + dz * dz) / (r * r);
      if (q > 0) heights[j * nx + i] = 3 * Math.sqrt(q);
    }
  addLandFieldDomes(data, [{ x0: w.x - r, z0: w.z - r, cell, nx, nz: nx, heights, x: w.x, z: w.z, r }]);
  const i = Math.floor((w.x - X0) / (SPAN / N)), j = Math.floor((w.z - Z0) / (SPAN / N));
  const k = (j * N + i) * 4;
  assert.ok(data[k] > 2.5, `height at the boulder ${data[k]}`);
  assert.equal(data[k + 3], 0);
  // Half way back to the shore the nearest land is the boulder, not the beach.
  const m = islandPoint(HOME_THETA, -6);
  const km = (Math.floor((m.z - Z0) / (SPAN / N)) * N + Math.floor((m.x - X0) / (SPAN / N))) * 4;
  assert.ok(data[km + 3] < 3.5, `distance to land beside it ${data[km + 3]}`);
  const top = landFieldLevels(data)[2];
  const ck = (Math.floor(((w.z - Z0) / SPAN) * 32) * 32 + Math.floor(((w.x - X0) / SPAN) * 32)) * 4;
  assert.ok(top[ck] > 2.5, `coarse cell top ${top[ck]}`);
});

test("a far island's image never darkens where a swell back tips the ray under the horizon", () => {
  // The old box lobe went to full cover there: dark slabs below the island.
  for (const blur of [0.01, 0.05, 0.15, 0.3])
    for (const top of [0.005, 0.02, 0.05]) {
      const atWaterline = islandCover(0, top, blur);
      for (const rise of [-0.3, -0.1, -0.02, -0.001]) assert.ok(islandCover(rise, top, blur) <= atWaterline + 1e-9);
      // And it fades as the ray rises above the island.
      let last = atWaterline;
      for (let rise = 0; rise < 0.6; rise += 0.01) {
        const c = islandCover(rise, top, blur);
        assert.ok(c <= last + 1e-9, `cover rises with the ray (blur ${blur}, top ${top}, rise ${rise.toFixed(2)})`);
        last = c;
      }
    }
  // Calm water mirrors a crisp copy; a rough sea a faint smear.
  assert.ok(islandCover(0.01, 0.03, 0.006) > 0.9);
  assert.ok(islandCover(0.01, 0.03, 0.25) < 0.15);
});
