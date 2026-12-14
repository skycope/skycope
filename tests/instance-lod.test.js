import test from "node:test";
import assert from "node:assert/strict";
import { levelAt, fadeWidth, packMargin, createLodChunk, chunkLevel, packChunk, packDue, fadeScale, easeBias, projectedPixels, distanceAt, levelStart, screenScale, followScale, lodSlots, REFERENCE_FOCAL } from "../src/instance-lod.js";

// The pixel size at which an instance of radius 0.1 m is `d` metres away.
const PX = (d) => projectedPixels(0.1, d);
// Levels like the leafy shoots': full, then cards, then half of them grown;
// for the test rows' 0.1 m instances they begin at 11 and 60 m.
const LEVELS = [
  { px: Infinity, grow: 1 },
  { px: PX(11), grow: 1.12 },
  { px: PX(60), grow: 1.9 },
];

// A row of instances along +x at the given distances (radius 0.1).
function row(distances, keep = () => 0b111) {
  const n = distances.length;
  const positions = new Float32Array(n * 3);
  const matrix = new Float32Array(n * 16);
  const shade = new Float32Array(n);
  distances.forEach((d, i) => {
    positions[i * 3] = d;
    matrix.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, d, 0, 0, 1], i * 16);
    shade[i] = i;
  });
  const chunk = createLodChunk({
    positions,
    radii: new Float32Array(n).fill(0.1),
    kept: Uint8Array.from(distances, (d, i) => keep(i)),
    fields: [{ name: "matrix", size: 16, data: matrix }, { name: "canopyShade", size: 1, data: shade }],
    levels: LEVELS,
  });
  chunk.outputs = LEVELS.map(() => ({ matrix: new Float32Array(n * 16), canopyShade: new Float32Array(n), fade: new Float32Array(n * 4) }));
  return chunk;
}

// What an instance looks like from the eye at distance d: the scale it is
// drawn at in each level it is packed into (0 where it is not packed).
function drawn(chunk, index, d) {
  return chunk.outputs.map((out, level) => {
    for (let k = 0; k < chunk.counts[level]; k++)
      if (out.canopyShade[k] === index) return fadeScale(out.fade.slice(k * 4, k * 4 + 4), d);
    return 0;
  });
}

test("each instance chooses its own level by its own distance", () => {
  assert.equal(levelAt(5, LEVELS, 1, 0.1), 0);
  assert.equal(levelAt(11, LEVELS, 1, 0.1), 1);
  assert.equal(levelAt(70, LEVELS, 1, 0.1), 2);
  // A chunk straddling the 11 m boundary draws its near instances in full
  // and its far ones as cards; those near the band are in both.
  const chunk = row([3, 5, 14, 18]);
  const counts = packChunk(chunk, [0, 0, 0]);
  assert.deepEqual(counts, [2, 2, 0]);
  assert.equal(chunk.state, -1);
  // Instances keep their own attributes through the packing.
  assert.deepEqual([...chunk.outputs[1].canopyShade.slice(0, 2)], [2, 3]);
  // The far level's matrices carry its growth; translation is untouched.
  assert.ok(Math.abs(chunk.outputs[1].matrix[0] - 1.12) < 1e-6);
  assert.equal(chunk.outputs[1].matrix[12], 14);
  // One in the band is drawn at both levels.
  assert.deepEqual(packChunk(row([10]), [0, 0, 0]), [1, 1, 0]);
});

test("the render budget's bias pulls every level in, a step at a time", () => {
  assert.equal(levelAt(10, LEVELS, 1, 0.1), 0);
  assert.equal(levelAt(10, LEVELS, 0.85, 0.1), 1);
  // Bias is followed in steps of 0.02, then lands.
  assert.equal(easeBias(undefined, 0.72), 0.72);
  assert.ok(Math.abs(easeBias(1, 0.72) - 0.98) < 1e-9);
  assert.ok(Math.abs(easeBias(0.73, 0.72) - 0.72) < 1e-9);
});

test("a whole chunk well inside one level is packed once, not per instance", () => {
  const chunk = row([20, 25, 30]);
  assert.equal(chunkLevel(chunk, [0, 0, 0]), 1);
  packChunk(chunk, [0, 0, 0]);
  assert.equal(chunk.state, 1);
  assert.equal(packDue(chunk, [0.2, 0, 0], 1), false);
  // Near a band (within the margin the eye may move) it goes per instance.
  assert.equal(chunkLevel(row([11.5, 15]), [0, 0, 0]), -1);
  // A straddling chunk is re-packed once the eye has moved part of the margin.
  const mixed = row([4, 8, 12, 18]);
  packChunk(mixed, [0, 0, 0]);
  assert.equal(packDue(mixed, [0.2, 0, 0], 1), false);
  assert.equal(packDue(mixed, [packMargin(4), 0, 0], 1), true);
  // And everything is re-packed when the bias changes.
  assert.equal(packDue(chunk, [0, 0, 0], 0.85), true);
});

test("no swaps: across a band both levels are drawn, the coarse one emerging as the fine one shrinks away", () => {
  // The second instance is dropped by the far level.
  const chunk = row([55, 56], (i) => (i === 0 ? 0b111 : 0b011));
  packChunk(chunk, [0, 0, 0]);
  const boundary = 60, width = fadeWidth(boundary);
  const before = boundary - width - 0.5 + 0.1;
  // Full size at its level before the band; the coarse level packed (the
  // margin) but drawn at nothing, so packing it is never seen.
  assert.deepEqual(drawn(chunk, 0, before).map((s) => +s.toFixed(3)), [0, 1, 0]);
  // Through the band the fine one dissolves as the coarse one appears, at
  // full size, on complementary pixels: together they always cover the
  // whole instance, and the cover moves smoothly.
  let last = drawn(chunk, 0, before);
  for (let d = before; d <= boundary + 1; d += 0.02) {
    const s = drawn(chunk, 0, d);
    assert.ok(Math.abs(s[1] + s[2] - 1) < 1e-6, `cover held at ${d.toFixed(2)} m`);
    assert.ok(Math.abs(s[1] - last[1]) < 0.05 && Math.abs(s[2] - last[2]) < 0.05, `no jump at ${d.toFixed(2)} m`);
    last = s;
  }
  assert.deepEqual(drawn(chunk, 0, boundary + 0.2).map((s) => +s.toFixed(3)), [0, 0, 1]);
  // The dropped one shrinks to nothing over the same band.
  const mid = drawn(chunk, 1, boundary - width / 2 + 0.1)[1];
  assert.ok(mid > 0.3 && mid < 0.7);
  assert.equal(drawn(chunk, 1, boundary + 0.2)[1], 0);
  // Far levels keep a subset of the level before: an instance cannot
  // first appear at a far level (thinning removes, never reshuffles).
  const late = row([55], () => 0b100);
  assert.equal(late.kept[0], 0);
  assert.deepEqual(packChunk(late, [0, 0, 0]), [0, 0, 0]);
  // The last level never fades; and a mesh without the attribute reads
  // (0, 0, 0, 1): full size.
  assert.equal(fadeScale([0, 0, 0, 1], 5), 1);
  assert.equal(fadeScale([0, 0, 0, 1], 500), 1);
});

test("a late re-pack is never seen: the eye may move up to the margin and every instance is still drawn", () => {
  const distances = Array.from({ length: 80 }, (_, i) => 1 + i);
  const chunk = row(distances);
  packChunk(chunk, [0, 0, 0]);
  const margin = packMargin(chunk.min[0] - chunk.maxRadius) * 0.6;
  for (const shift of [-margin, margin])
    distances.forEach((d, i) => {
      const s = drawn(chunk, i, d - shift);
      assert.ok(s.reduce((a, b) => a + b, 0) >= 1 - 1e-6, `instance at ${d} m drawn with the eye moved ${shift.toFixed(2)} m`);
    });
});

test("through a sliced shadow refresh, packing serves the held shadow eye as well as the camera's", () => {
  const distances = Array.from({ length: 60 }, (_, i) => 1 + i);
  const chunk = row(distances);
  const held = [0, 0, 0];
  packChunk(chunk, held);
  // The camera walks on 6 m (re-packing as it goes); the shadow pass's eye
  // stays where the refresh began, and sees every instance just as then.
  const before = distances.map((d, i) => drawn(chunk, i, d));
  for (let x = 0.5; x <= 6; x += 0.5) packChunk(chunk, [x, 0, 0], 1, held);
  distances.forEach((d, i) => {
    const now = drawn(chunk, i, d);
    now.forEach((s, level) => assert.ok(Math.abs(s - before[i][level]) < 1e-6, `instance at ${d} m, level ${level}: ${before[i][level]} -> ${s}`));
  });
  // And for the camera too.
  distances.forEach((d, i) => assert.ok(drawn(chunk, i, Math.abs(d - 6)).reduce((a, b) => a + b, 0) >= 1 - 1e-6, `camera sees ${d} m`));
});

test("static output rows are reused across movement and dormant rows respect bias changes", () => {
  const distances = [3, 5, 9, 11, 13, 15, 57, 60, 71];
  const chunk = row(distances);
  for (const [x, bias] of [[0, 1], [0.01, 1], [45, 1], [90, 0.8], [0, 0.8], [0, 1]]) {
    const reference = row(distances);
    const before = chunk.outputs.map(out => out.fade.slice());
    packChunk(chunk, [x, 0, 0], bias);
    packChunk(reference, [x, 0, 0], bias);
    for (let level = 0; level < LEVELS.length; level++) {
      const count = chunk.counts[level];
      const from = chunk.dirtyFrom[level], to = chunk.dirtyTo[level];
      if (x === 0.01) assert.ok(from >= to, "no upload needed");
      if (from < to) before[level].set(chunk.outputs[level].fade.subarray(4 * from, 4 * to), 4 * from);
      assert.deepEqual(before[level].subarray(0, count * 4), reference.outputs[level].fade.subarray(0, count * 4));
      assert.deepEqual(chunk.outputs[level].matrix.subarray(0, count * 16), reference.outputs[level].matrix.subarray(0, count * 16));
    }
  }
});

test("one rule by projected size: a level begins where the instance falls below its pixels", () => {
  // The reference screen: 1080 px tall through the 58° lens.
  assert.ok(Math.abs(REFERENCE_FOCAL - 1080 / (2 * Math.tan((29 * Math.PI) / 180))) < 1e-9);
  assert.ok(Math.abs(screenScale(1080, 58) - 1) < 1e-12);
  // Where a level begins, the instance is exactly that many pixels across,
  // whatever its size: twice the size, twice as far.
  const levels = [{ px: Infinity }, { px: 12 }, { px: 1.5 }];
  for (const size of [0.01, 0.1, 1]) {
    for (const l of [1, 2]) assert.ok(Math.abs(projectedPixels(size, levelStart(levels, l, size)) - levels[l].px) < 1e-9);
    assert.ok(Math.abs(levelStart(levels, 1, 2 * size) - 2 * levelStart(levels, 1, size)) < 1e-9);
  }
  // A sharper screen keeps each level farther out, in proportion.
  assert.ok(Math.abs(levelStart(levels, 1, 0.1, screenScale(1272)) / levelStart(levels, 1, 0.1) - 1272 / 1080) < 1e-9);
  assert.equal(distanceAt(1, 0.5), 2 * 0.5 * REFERENCE_FOCAL);
  // In one chunk a big instance keeps its detail where a small one has
  // already changed; packing follows each one's size.
  const positions = new Float32Array([20, 0, 0, 20, 0, 1]);
  const matrix = new Float32Array(32);
  matrix.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 20, 0, 0, 1], 0);
  matrix.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 20, 0, 1, 1], 16);
  const chunk = createLodChunk({
    positions, radii: new Float32Array([0.05, 0.05]), sizes: new Float32Array([0.01, 1]),
    kept: new Uint8Array([0b111, 0b111]), fields: [{ name: "matrix", size: 16, data: matrix }], levels,
  });
  chunk.outputs = levels.map(() => ({ matrix: new Float32Array(32), fade: new Float32Array(8) }));
  assert.equal(chunkLevel(chunk, [0, 0, 0]), -1);
  assert.deepEqual(packChunk(chunk, [0, 0, 0]), [1, 0, 1]);
});

test("levels that share a geometry share one mesh: an instance in their band has two rows there", () => {
  const geometry = {};
  const levels = [{ px: Infinity, geometry: {} }, { px: PX(11), geometry, grow: 1.2 }, { px: PX(30), geometry, grow: 1.6 }];
  assert.deepEqual(lodSlots(levels), [0, 1, 1]);
  const distances = [5, 20, 29.5, 40];
  const n = distances.length;
  const positions = new Float32Array(n * 3), matrix = new Float32Array(n * 16), shade = new Float32Array(n);
  distances.forEach((d, i) => { positions[i * 3] = d; matrix.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, d, 0, 0, 1], i * 16); shade[i] = i; });
  const chunk = createLodChunk({ positions, radii: new Float32Array(n).fill(0.1), kept: new Uint8Array(n).fill(0b111), fields: [{ name: "matrix", size: 16, data: matrix }, { name: "canopyShade", size: 1, data: shade }], levels });
  assert.deepEqual(chunk.capacity, [4, 8, 0]);
  chunk.outputs = [0, 1, 2].map((s) => (chunk.capacity[s] ? { matrix: new Float32Array(chunk.capacity[s] * 16), canopyShade: new Float32Array(chunk.capacity[s]), fade: new Float32Array(chunk.capacity[s] * 4) } : null));
  const counts = packChunk(chunk, [0, 0, 0]);
  // 5 m: level 0. 20 m: level 1. 29.5 m: in the band before 30 m, so in
  // levels 1 and 2, both in slot 1. 40 m: level 2.
  assert.equal(counts[0], 1);
  assert.equal(counts[1], 4);
  assert.equal(counts[2], 0);
  const rows = [...chunk.outputs[1].canopyShade.slice(0, 4)];
  assert.deepEqual(rows.sort(), [1, 2, 2, 3]);
  // The two rows of the instance in the band dissolve into each other.
  const fades = [0, 1, 2, 3].filter((k) => chunk.outputs[1].canopyShade[k] === 2).map((k) => chunk.outputs[1].fade.slice(k * 4, k * 4 + 4));
  for (let d = 26; d <= 30.5; d += 0.25) assert.ok(Math.abs(fadeScale(fades[0], d) + fadeScale(fades[1], d) - 1) < 1e-6);
});

test("the screen the levels follow moves only when it changes by more than 6%", () => {
  assert.equal(followScale(undefined, 1.02), 1.02);
  assert.equal(followScale(1.02, 1.05), 1.02);
  assert.equal(followScale(1.02, 0.99), 1.02);
  assert.equal(followScale(1.02, 1.18), 1.18);
});
