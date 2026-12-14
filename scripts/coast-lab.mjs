// Offline diagnostics. These probe geometric support, not final pixel colour.
import { placeRocks } from "../src/place-rocks.js";
import { seededRandom } from "../src/random.js";
import { pathToFileURL } from "node:url";
import { rockLayout, shoreRockData, shoreCellRocks, SHORE_GRID, SHORE_ROCK_FLOATS, SHORE_SUPPORT } from "../src/rocks.js";
import { shoreDistance, smoothstep } from "../src/terrain.js";
import { createWake } from "../src/wake.js";

const { cells, cell, x0, z0 } = SHORE_GRID;
const REACH = 3.2; // rocks.wgsl
// The weights rocks.wgsl gives rock n at a sea point: its traced shadow and
// reflection (rock_traces' fade) and its ripples, foam and lee (rock_sea's
// support). Either above zero means the rock must be listed there.
export function rockWeights(rocks, n, x, z) {
  const i = n * SHORE_ROCK_FLOATS, r = rocks[i + 35];
  const trace = 1 - smoothstep(r - 3, r - 0.3, Math.hypot(x - rocks[i + 36], z - rocks[i + 38]));
  let sea = 0, edge = Infinity;
  if (rocks[i + 14] > 0) {
    const dx = x - rocks[i + 12], dz = z - rocks[i + 13];
    const f = ((Math.atan2(dz, dx) / (2 * Math.PI) + 1) % 1) * 16;
    const k = Math.floor(f), t = smoothstep(0, 1, f - k);
    edge = Math.hypot(dx, dz) - ((1 - t) * rocks[i + 16 + k % 16] + t * rocks[i + 16 + (k + 1) % 16]);
    sea = edge > REACH ? 0 : 1 - smoothstep(REACH - 1.3, REACH - 0.1, edge);
  }
  return { trace, sea, edge };
}

// Every internal edge of the 2 m grid, sampled at 20 cm from 1.5 m inland
// to the end of the rocks' support offshore: the limit approaching one
// point from each side. A rock listed on one side only, with weight there,
// is a step in the water along that edge. (The shader may or may not trace a
// hit, and another surface may hide the pixel: this is what CAN jump.)
export function survey(seed) {
  const shore = shoreRockData(placeRocks(seed, rockLayout(seededRandom(seed))));
  const { rocks, count } = shore;
  const slots = Array.from({ length: cells * cells }, (_, i) => shoreCellRocks(shore, i % cells, Math.floor(i / cells)));
  const summary = { seed, count, overfull: shore.overfull, longest: Math.max(...slots.map((s) => s.length)),
    over8: slots.filter(s => s.length > 8).length, samples: 0, traceSupportLost: 0, seaSupportLost: 0, collarLost: 0, worst: null,
    unlisted: 0, beyondGate: 0 };
  function compare(a, b, x, z) {
    const inland = shoreDistance(x, z);
    if (inland > 1.5 || inland < -SHORE_SUPPORT) return;
    summary.samples++;
    let jump = 0, sea = 0, contact = Infinity;
    for (const n of [...a, ...b]) {
      if (a.includes(n) && b.includes(n)) continue;
      const w = rockWeights(rocks, n, x, z);
      jump = Math.max(jump, w.trace);
      sea = Math.max(sea, w.sea);
      contact = Math.min(contact, Math.abs(w.edge));
    }
    if (jump > 0) summary.traceSupportLost++;
    if (sea > 0) summary.seaSupportLost++;
    if (contact < 0.38) summary.collarLost++;
    if (Math.max(jump, sea) > (summary.worst?.jump ?? 0)) summary.worst = { x, z, jump: Math.max(jump, sea) };
  }
  for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) {
    const index = j * cells + i;
    for (let k = 0; k < 10; k++) {
      const x = x0 + cell * i, z = z0 + cell * j, offset = cell * (k + 0.5) / 10;
      if (i) compare(slots[index], slots[index - 1], x, z + offset);
      if (j) compare(slots[index], slots[index - cells], x + offset, z);
    }
  }
  // And from the rocks' side: round each rock's two circles of support, is
  // it listed wherever it still has weight, and is that inside the gate
  // (ocean.wgsl reads no list beyond ROCK_SUPPORT metres offshore)?
  for (let n = 0; n < count; n++) {
    const i = n * SHORE_ROCK_FLOATS;
    for (const [cx, cz, radius] of [[rocks[i + 36], rocks[i + 38], rocks[i + 35] - 0.3], [rocks[i + 12], rocks[i + 13], rocks[i + 14] + REACH]]) {
      if (!(radius > 0)) continue;
      for (let ring = 1; ring <= 12; ring++) for (let a = 0; a < 96; a++) {
        const x = cx + Math.cos(a / 96 * 2 * Math.PI) * radius * ring / 12.0001, z = cz + Math.sin(a / 96 * 2 * Math.PI) * radius * ring / 12.0001;
        const w = rockWeights(rocks, n, x, z);
        if (!(w.trace > 0 || w.sea > 0)) continue;
        if (!shoreCellRocks(shore, Math.floor((x - x0) / cell), Math.floor((z - z0) / cell)).includes(n)) summary.unlisted++;
        if (-shoreDistance(x, z) >= SHORE_SUPPORT) summary.beyondGate++;
      }
    }
  }
  return summary;
}

export const PANEL = [1847, 1, 42, 73, 128, 755, 889, 948, 2026, 8675309];
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const seed of PANEL) console.log(JSON.stringify(survey(seed)));
  for (const speed of [0.5, 0.78]) for (const tile of [0.5, 1]) swim(speed, tile);
  }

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
