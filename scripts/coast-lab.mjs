// Offline diagnostics. These probe geometric support, not final pixel colour.
import { placeRocks } from "../src/place-rocks.js";
import { seededRandom } from "../src/random.js";
import { rockLayout, shoreRockData, SHORE_GRID, SHORE_ROCK_FLOATS } from "../src/rocks.js";
import { shoreDistance, smoothstep } from "../src/terrain.js";
import { createWake } from "../src/wake.js";

const { cells, cell, x0, z0 } = SHORE_GRID;
function survey(seed) {
  const { rocks, grid, count } = shoreRockData(placeRocks(seed, rockLayout(seededRandom(seed))));
  const slots = Array.from({ length: cells * cells }, (_, i) =>
    Array.from({ length: 8 }, (_, k) => ((grid[i * 4 + (k >> 1)] >>> ((k & 1) * 16)) & 65535) - 1).filter(n => n >= 0));
  const summary = { seed, count, fullCells: slots.filter(s => s.length === 8).length,
    samples: 0, traceSupportLost: 0, collarLost: 0, worst: null };
  // Limit approaching the same point from each side. The shader may or may
  // not trace a hit. A missing entry with nonzero fade means it CAN jump.
  function compare(a, b, x, z) {
    const inland = shoreDistance(x, z);
    if (inland > 1.5 || inland < -14) return;
    summary.samples++;
    let jump = 0, contact = Infinity;
    for (const n of [...a, ...b]) {
      if (a.includes(n) && b.includes(n)) continue;
      const i = n * SHORE_ROCK_FLOATS, r = rocks[i + 35];
      const fade = 1 - smoothstep(r - 3, r - 0.3, Math.hypot(x - rocks[i + 36], z - rocks[i + 38]));
      jump = Math.max(jump, fade);
      if (rocks[i + 14] <= 0) continue;
      const dx = x - rocks[i + 12], dz = z - rocks[i + 13];
      const f = (Math.atan2(dz, dx) / (2 * Math.PI) + 1) * 16;
      const k = Math.floor(f), t = smoothstep(0, 1, f - k);
      const radius = (1 - t) * rocks[i + 16 + k % 16] + t * rocks[i + 16 + (k + 1) % 16];
      contact = Math.min(contact, Math.abs(Math.hypot(dx, dz) - radius));
    }
    if (jump > 0) summary.traceSupportLost++;
    if (contact < 0.38) summary.collarLost++;
    if (jump > (summary.worst?.jump ?? 0)) summary.worst = { x, z, jump };
  }
  for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) {
    const index = j * cells + i;
    for (let k = 0; k < 10; k++) {
      const x = x0 + cell * i, z = z0 + cell * j, offset = cell * (k + 0.5) / 10;
      if (i) compare(slots[index], slots[index - 1], x, z + offset);
      if (j) compare(slots[index], slots[index - cells], x + offset, z);
    }
  }
  return summary;
}
for (const seed of [1847, 1, 42, 73, 2026, 8675309]) console.log(JSON.stringify(survey(seed)));

// Synthetic constant-speed straight swim. Compare whole-disk trail visits
// with a conservative per-segment tile list, including the ripple's reach.
function swim(speed, tile) {
  const wake = createWake();
  for (let i = 0; i <= 720; i++) {
    wake.tick(i / 60);
    wake.move(0, speed * i / 60, 0, 1, speed, 1, 0.075);
  }
  const w = wake.pack();
  const n = w[7], r = w[10];
  let points = 0, visits = 0, occupied = 0;
  for (let x = w[8] - r; x < w[8] + r; x += 0.05) for (let z = w[9] - r; z < w[9] + r; z += 0.05) {
    if (Math.hypot(x - w[8], z - w[9]) > r) continue;
    points++;
    let prev = w[1], used = 0;
    for (let k = 0; k < n; k++) {
      const p = 12 + k * 4, age = wake.now - w[p + 2];
      const foam = 3 * (w[6] * (1 + 0.5 * age) + 0.03);
      const ripple = age < 4.5 ? w[6] + age * 0.32 + 3 * (0.08 + 0.09 * age) : 0;
      const dx = Math.abs((Math.floor(x / tile) + 0.5) * tile);
      const tz = (Math.floor(z / tile) + 0.5) * tile;
      const dz = Math.max(w[p + 1] - tz, tz - prev, 0);
      if (Math.hypot(dx, dz) <= Math.max(foam, ripple) + tile / Math.SQRT2) used++;
      prev = w[p + 1];
    }
    visits += used;
    if (used) occupied++;
  }
  console.log(JSON.stringify({ speed, tile, n, r, points, occupied, baseline: points * n, visits,
    reduction: 1 - visits / (points * n) }));
}
for (const speed of [0.5, 0.78]) for (const tile of [0.5, 1]) swim(speed, tile);
