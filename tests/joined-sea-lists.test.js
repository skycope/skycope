import test from "node:test";
import assert from "node:assert/strict";
import { localRockLists } from "../src/joined/world.js";
import { seededRandom } from "../src/random.js";
import { rockLayout, shoreRockData, shoreCellRocks, SHORE_GRID, SHORE_ROCK_FLOATS } from "../src/rocks.js";

function unpack(grid, word) {
  return Array.from({ length: word & 63 }, (_, i) =>
    grid[4 * (word >>> 6) + (i >>> 1)] >>> (16 * (i & 1)) & 65535);
}

test("joined rock lists keep long rays and every possible local hit in index order", () => {
  const { cells, cell, x0, z0 } = SHORE_GRID;
  const shore = shoreRockData(rockLayout(seededRandom(1847)));
  const { grid, gridSize, rocks } = localRockLists(shore);
  assert.equal(grid.length, gridSize[0] * gridSize[1] * 4);
  let original = 0, short = 0;
  for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) {

    const ids = shoreCellRocks(shore, i, j);
    assert.deepEqual(shoreCellRocks({ grid }, i, j), ids);
    if (!ids.length) continue;
    for (let sub = 0; sub < 16; sub++) {
      const k = 4 * ((grid[2] + j * 16 + sub) * cells + i);
      const contact = unpack(grid, grid[k]), below = unpack(grid, grid[k + 1]);
      original += ids.length;
      short += contact.length + below.length;
      for (const list of [contact, below]) assert.deepEqual(list, ids.filter((n) => list.includes(n)));
      const dx = (a, origin, index) => Math.max(0, Math.abs(a - origin - cell * (index + 0.125)) - cell / 8);
      const gap = (x, z) => Math.hypot(dx(x, x0, i + (sub % 4) / 4), dx(z, z0, j + (sub >> 2) / 4));
      for (const n of ids) {
        const r = n * SHORE_ROCK_FLOATS;
        if (rocks[r + 14] > 0 && gap(rocks[r + 12], rocks[r + 13]) <= rocks[r + 14] + 3.2) {
          assert.ok(contact.includes(n));
        }
        // Closest approach of a ray aimed straight at the centre in plan,
        // at the shallowest angle covered by the fast path.
        const range = gap(rocks[r + 36], rocks[r + 38]);
        const drop = Math.max(0, 0.5 - rocks[r + 37]);
        if (range * 0.6 - drop * 0.8 <= rocks[r + 39]) assert.ok(below.includes(n));
      }
    }
  }
  assert.ok(original > 0 && short < original);
});
