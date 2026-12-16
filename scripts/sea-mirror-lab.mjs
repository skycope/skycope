// The sea's mirror image of the island (ocean.wgsl land_reflection) and of
// the far islands (archipelago.wgsl archipelago_radiance), translated to JS
// line for line where it matters. Keep in step with the shaders.
// tests/sea-mirror.test.js holds the properties; `node scripts/sea-mirror-lab.mjs`
// prints where the march misses, by distance offshore and elevation.
import { LAND_FIELD, landFieldData, landFieldLevels, addLandFieldDomes } from "../src/land-field.js";
import { ISLAND, islandPoint, HOME_THETA, shoreDistance, terrainHeight } from "../src/terrain.js";

const { size: N, span: SPAN, x0: X0, z0: Z0 } = LAND_FIELD;
const LAND_COARSE = 32, LAND_TOP = 23;
// The island with a synthetic wood: crowns 5 to 11 m up from 3 m inland
// (the real ones come from the vegetation build, too slow for a test).
// Without them every coarse cell at the coast is low and the old march's
// failure (tall cells reaching the waterline) cannot happen.
export function wood() {
  const shoots = [];
  for (let k = 0; k < 360; k++) {
    const theta = (k / 360) * Math.PI * 2;
    for (let inland = 3; inland < 40; inland += 4.5) {
      const h = 5 + 6 * (0.5 + 0.5 * Math.sin(k * 1.7 + inland));
      const w = islandPoint(theta + 0.01 * Math.sin(inland), inland);
      shoots.push({ position: { x: w.x, y: terrainHeight(w.x, w.z) + h, z: w.z }, scale: { x: 2.4, y: 2, z: 2.4 }, color: { r: 0.06, g: 0.1, b: 0.03 } });
    }
  }
  return shoots;
}
export let field = landFieldData(wood());
let levels = landFieldLevels(field);
// Another field (the game's own, dumped from the page: Array.from(
// skycope.landscape.landField) as JSON).
export function useField(data) {
  field = Float32Array.from(data);
  levels = landFieldLevels(field);
}

// textureSampleLevel with a clamped linear sampler, level 0.
export function sample(data, x, z) {
  const u = Math.min(Math.max((x - X0) / SPAN, 0.5 / N), 1 - 0.5 / N) * N - 0.5;
  const v = Math.min(Math.max((z - Z0) / SPAN, 0.5 / N), 1 - 0.5 / N) * N - 0.5;
  const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
  const at = (a, b, c) => data[((Math.min(N - 1, Math.max(0, b)) * N) + Math.min(N - 1, Math.max(0, a))) * 4 + c];
  const out = [0, 0, 0, 0];
  for (let c = 0; c < 4; c++) {
    out[c] = (at(i, j, c) * (1 - fu) + at(i + 1, j, c) * fu) * (1 - fv) + (at(i, j + 1, c) * (1 - fu) + at(i + 1, j + 1, c) * fu) * fv;
  }
  return out;
}

// The march of land_reflection (cover and lighting left out): the t of the
// crossing, or null when the shader would draw no land there (no crossing,
// or one placed over the sea, where it returns nothing). `old`: the march
// before 14 December (the secant after a coarse leap fell back to the
// point before the leap, over the water; no distance steps; no second
// secant) and before 16 December (a start under the field met land at once).
export function trace(p, dir, { old = false, steps = 16 } = {}) {
  const leap = !old;
  const centre = [ISLAND.x, ISLAND.z];
  const flatLen = Math.max(Math.hypot(dir[0], dir[2]), 1e-4);
  const flat = [dir[0] / flatLen, dir[2] / flatLen];
  const to = [centre[0] - p[0], centre[1] - p[2]];
  const along = to[0] * flat[0] + to[1] * flat[1];
  const miss = Math.hypot(to[0] - flat[0] * along, to[1] - flat[1] * along);
  if (miss > 90) return null;
  const half = Math.sqrt(Math.max(90 * 90 - miss * miss, 0));
  const tEnter = Math.max((along - half) / flatLen, 0.05);
  const tExit = Math.min((along + half) / flatLen, (LAND_TOP - p[1]) / Math.max(dir[1], 1e-4), 220);
  if (tEnter >= tExit) return null;
  let t = tEnter, previous = t, lastGap = 0;
  // A start under the field passes through until it has been above it.
  let risen = old || p[1] > sample(field, p[0], p[2])[0];
  for (let i = 0; i < steps; i++) {
    if (t > tExit) break;
    const q = [p[0] + dir[0] * t, p[1] + dir[1] * t, p[2] + dir[2] * t];
    const cu = (q[0] - X0) / SPAN, cv = (q[2] - Z0) / SPAN;
    if (cu < 0 || cv < 0 || cu >= 1 || cv >= 1) break;
    const ci = Math.floor(cu * LAND_COARSE), cj = Math.floor(cv * LAND_COARSE);
    const coarse = levels[2][(cj * LAND_COARSE + ci) * 4];
    if (q[1] > coarse + 0.3) {
      const cell = SPAN / LAND_COARSE;
      const lo = [X0 + ci * cell, Z0 + cj * cell];
      const bx = dir[0] > 0 ? lo[0] + cell : lo[0], bz = dir[2] > 0 ? lo[1] + cell : lo[1];
      const ex = Math.abs(dir[0]) < 1e-5 ? 1e9 : (bx - q[0]) / dir[0];
      const ez = Math.abs(dir[2]) < 1e-5 ? 1e9 : (bz - q[2]) / dir[2];
      const clear = field[(Math.floor(cv * N) * N + Math.floor(cu * N)) * 4 + 3] - 0.6;
      previous = t;
      if (leap) lastGap = q[1] - coarse;
      risen = true;
      t += Math.max(Math.max(Math.min(ex, ez), 0) + 0.05, clear / flatLen);
      continue;
    }
    const s = sample(field, q[0], q[2]);
    const gap = q[1] - s[0];
    if (gap < 0 && !risen) {
      previous = t;
      t += Math.max(0.4, t * 0.08);
      continue;
    }
    if (gap < 0) {
      let hit = mix(previous, t, Math.min(1, Math.max(0, lastGap / Math.max(lastGap - gap, 1e-4))));
      if (!old) {
        const m = hit, mq = [p[0] + dir[0] * m, p[1] + dir[1] * m, p[2] + dir[2] * m];
        const midGap = mq[1] - sample(field, mq[0], mq[2])[0];
        hit = midGap < 0 ? mix(previous, m, Math.min(1, Math.max(0, lastGap / Math.max(lastGap - midGap, 1e-4))))
          : mix(m, t, Math.min(1, Math.max(0, midGap / Math.max(midGap - gap, 1e-4))));
      }
      const h = [p[0] + dir[0] * hit, p[2] + dir[2] * hit];
      return sample(field, h[0], h[1])[0] < -0.5 ? null : hit;
    }
    lastGap = gap;
    risen = true;
    previous = t;
    const step = Math.min(6, Math.max(0.4, Math.max(gap * 0.8, t * 0.08)));
    t += leap ? Math.max(step, (s[3] - 0.6) / flatLen) : step;
  }
  return null;
}
const mix = (a, b, f) => a + (b - a) * f;

// Dense reference: 5 cm steps to the same exit.
export function reference(p, dir) {
  for (let t = 0.05; t < 220; t += 0.05) {
    const q = [p[0] + dir[0] * t, p[1] + dir[1] * t, p[2] + dir[2] * t];
    if (q[1] > LAND_TOP) return null;
    if (q[0] < X0 || q[2] < Z0 || q[0] >= X0 + SPAN || q[2] >= Z0 + SPAN) return null;
    if (q[1] < sample(field, q[0], q[2])[0]) return t;
  }
  return null;
}

// Water points from the shallows to 40 m out, all round the island, rays
// heading inland at the elevations a swimmer's or a beach walker's sea
// mirrors (2 to 25 degrees).
export function cases() {
  const out = [];
  for (let k = 0; k < 24; k++) {
    const theta = HOME_THETA + (k / 24) * Math.PI * 2;
    for (const off of [2, 6, 12, 25, 40]) {
      const w = islandPoint(theta, -off);
      if (shoreDistance(w.x, w.z) > -1) continue;
      const inward = Math.atan2(ISLAND.x - w.x, ISLAND.z - w.z);
      for (const turn of [-0.4, 0, 0.4])
        for (const elevation of [0.035, 0.08, 0.15, 0.3, 0.45]) {
          const h = Math.cos(elevation);
          out.push({ p: [w.x, 0.02, w.z], dir: [Math.sin(inward + turn) * h, Math.sin(elevation), Math.cos(inward + turn) * h] });
        }
    }
  }
  return out;
}

// archipelago_radiance's cover: the share of the visible mirror lobe that
// meets an island's skyline.
const cdf = (x) => 1 / (1 + Math.exp(-1.702 * x));
export function islandCover(rise, top, blur) {
  const r = Math.max(rise, 0);
  const under = cdf(-r / blur);
  return Math.min(1, Math.max(0, (cdf((top - r) / blur) - under) / Math.max(1 - under, 1e-4)));
}


if (import.meta.url === `file://${process.argv[1]}`) {
  const at = process.argv.indexOf("--field");
  if (at > 0) useField(JSON.parse(await (await import("node:fs/promises")).readFile(process.argv[at + 1], "utf8")));
  const rows = {};
  for (const { p, dir } of cases()) {
    const want = reference(p, dir);
    if (want === null) continue;
    const k = `offshore ${(-shoreDistance(p[0], p[2])).toFixed(0).padStart(2)} m, elevation ${Math.asin(dir[1]).toFixed(3)}`;
    rows[k] ??= { cases: 0, missed: 0, missedOld: 0, missed64: 0 };
    rows[k].cases++;
    if (trace(p, dir) === null) rows[k].missed++;
    if (trace(p, dir, { old: true }) === null) rows[k].missedOld++;
    if (trace(p, dir, { steps: 64 }) === null) rows[k].missed64++;
  }
  console.table(rows);
}
