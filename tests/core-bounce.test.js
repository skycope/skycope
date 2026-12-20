// Bounced light (src/core/bounce.js) without a graphics chip: energy is
// never gained, a closed box is dark, sand at low sun makes the shade
// redder, no light comes through a hill, and the lookup is continuous.
import test from "node:test";
import assert from "node:assert/strict";
import {
  buildBounce, keyBlend, probeLight, bounceIrradiance, sampleField, layerCoord,
  bounceKeys, BOUNCE_LAYERS,
} from "../src/core/bounce.js";
import { evaluateLighting, evalSkySH } from "../src/core/lighting.js";

const KEYS = bounceKeys(evaluateLighting);

function scene({ n = 24, cell = 1, height = () => 0, albedo = () => [0.3, 0.3, 0.3], leaves = [], rocks = [], keys = KEYS, options = {} }) {
  const ground = new Float32Array(n * n);
  const alb = new Float32Array(n * n * 3);
  for (let iz = 0; iz < n; iz++) for (let ix = 0; ix < n; ix++) {
    const x = (ix + 0.5) * cell, z = (iz + 0.5) * cell;
    ground[iz * n + ix] = height(x, z);
    alb.set(albedo(x, z), (iz * n + ix) * 3);
  }
  return buildBounce({
    grid: { nx: n, nz: n, x0: 0, z0: 0, cell },
    ground, albedo: alb,
    leaves: Float32Array.from(leaves), rocks: Float32Array.from(rocks),
    keys: Float32Array.from(keys),
    options: { keepFloats: true, upRays: 24, gatherRays: 12, maxDist: 30, ...options },
  });
}

const probe = (b, ix, iz, layer) => (layer * b.nz + iz) * b.nx + ix;
const lit = (minutes) => evaluateLighting({ minutes, weatherName: "clear" });
const coastSun = (L) => [L.sunWorld[0], L.sunWorld[1], -L.sunWorld[2]];

test("bounce: energy is never gained", () => {
  // White everything (the worst case), trees and boulders about.
  const random = (() => { let s = 7; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();
  const leaves = [], rocks = [];
  for (let i = 0; i < 300; i++) leaves.push(4 + random() * 16, 2 + random() * 6, 4 + random() * 16, 0.4, 0.5);
  for (let i = 0; i < 6; i++) rocks.push(3 + random() * 18, 0.5, 3 + random() * 18, 1 + random(), 1 + random(), 1 + random());
  const b = scene({ height: (x, z) => 1.5 * Math.sin(x * 0.3) * Math.cos(z * 0.25), albedo: () => [1, 1, 1], leaves, rocks });
  for (let p = 0; p < b.probes; p++) {
    assert.ok(b.V[p] >= 0 && b.V[p] <= 1 + 1e-6, `V ${b.V[p]}`);
    for (let c = 0; c < 3; c++) {
      assert.ok(b.upSky[p * 3 + c] <= 1 + 1e-6 && b.downSky[p * 3 + c] <= 1 + 1e-6);
      for (let k = 0; k < b.K; k++) {
        assert.ok(b.upSun[(p * b.K + k) * 3 + c] <= 1 + 1e-6 && b.downSun[(p * b.K + k) * 3 + c] <= 1 + 1e-6);
      }
    }
  }
  // At any hour, what a probe gets back from round it is less than what
  // falls on open ground: the sun on it face-on plus the whole sky.
  for (const minutes of [360, 750, 1140]) {
    const L = lit(minutes);
    const skyUp = evalSkySH([0, 1, 0], L.skySH);
    for (let p = 0; p < b.probes; p += 7) {
      const { up, down } = probeLight(b, p, L.sunColor, skyUp, coastSun(L));
      for (let c = 0; c < 3; c++) {
        const open = L.sunColor[c] + skyUp[c];
        assert.ok(up[c] <= open * 1.001 && down[c] <= open * 1.001, `probe ${p} ${up[c]} ${down[c]} > ${open}`);
      }
    }
  }
});

test("bounce: a closed box is dark", () => {
  // Thick rock walls and roof round the middle columns, on flat ground.
  const c = 6, h = 2.5, r = 3.2; // metres: the grid is 24 cells of 0.5 m
  const rocks = [
    c - r, h, c, 1.2, 6, 6, c + r, h, c, 1.2, 6, 6, // x walls
    c, h, c - r, 6, 6, 1.2, c, h, c + r, 6, 6, 1.2, // z walls
    c, 2 * h + 0.4, c, 6, 1.4, 6, // roof
  ];
  const b = scene({ n: 24, cell: 0.5, albedo: () => [0.8, 0.8, 0.8], rocks, options: { top: 8 } });
  const open = scene({ n: 24, cell: 0.5, albedo: () => [0.8, 0.8, 0.8], options: { top: 8 } });
  const L = lit(750);
  const skyUp = evalSkySH([0, 1, 0], L.skySH);
  const mid = Math.floor(c / 0.5);
  for (const layer of [0, 1, 2, 3]) {
    if (open.top * (layer / (BOUNCE_LAYERS - 1)) ** 2 > 3) continue;
    const p = probe(b, mid, mid, layer);
    const inside = probeLight(b, p, L.sunColor, skyUp, coastSun(L));
    const outside = probeLight(open, p, L.sunColor, skyUp, coastSun(L));
    assert.ok(inside.V < 0.03, `V inside ${inside.V}`);
    for (let ch = 0; ch < 3; ch++) {
      assert.ok(inside.down[ch] < 0.03 * outside.down[ch], `down ${inside.down[ch]} vs ${outside.down[ch]}`);
      assert.ok(inside.up[ch] < 0.03 * (L.sunColor[ch] + skyUp[ch]), `up ${inside.up[ch]}`);
    }
  }
});

test("bounce: shade over sand at low sun gets redder", () => {
  const sand = () => [0.55, 0.46, 0.33];
  const b = scene({ albedo: sand });
  for (const minutes of [1140, 1160]) {
    const L = lit(minutes);
    const skyUp = evalSkySH([0, 1, 0], L.skySH);
    const G = evalSkySH([0, -1, 0], L.skySH);
    const s = coastSun(L);
    // A vertical face 1 m up, turned from the sun: no sun on it, only sky and bounce.
    const away = [-s[0], 0, -s[2]];
    const len = Math.hypot(away[0], away[2]);
    const nWorld = [away[0] / len, 0, -away[2] / len];
    const E_sh = evalSkySH(nWorld, L.skySH);
    const p = probe(b, 12, 12, 2);
    const { up, down, V } = probeLight(b, p, L.sunColor, skyUp, s);
    const on = bounceIrradiance(E_sh, up, down, V, G, 0);
    const red = (e) => e[0] / e[2];
    assert.ok(red(on) > red(E_sh) * 1.05, `${minutes}: on ${red(on).toFixed(3)} vs today's ${red(E_sh).toFixed(3)}`);
  }
});

test("bounce: no light through a hill", () => {
  // A ridge across x = 12 (6 m high); the sun low over it from +x at the
  // evening keys (coast x of the sun is negative in the evening, so use a
  // key list of our own: one low sun from +x, one from -x).
  const keys = [0.95, 0.31, 0, -0.95, 0.31, 0];
  const ridge = (x) => 6 * Math.exp(-((x - 12) ** 2) / 4);
  const b = scene({ n: 24, height: (x) => ridge(x), albedo: () => [0.5, 0.5, 0.5], keys });
  const lee = probe(b, 8, 12, 0); // west of the ridge, the sun east of it
  const sunny = probe(b, 16, 12, 0); // east of it
  const k = 0; // the sun from +x
  const leeDown = b.downSun[(lee * b.K + k) * 3];
  const sunnyDown = b.downSun[(sunny * b.K + k) * 3];
  assert.ok(sunnyDown > 0.2, `sunny side ${sunnyDown}`);
  assert.ok(leeDown < 0.02 * sunnyDown + 1e-4, `lee ${leeDown} vs ${sunnyDown}`);
  assert.equal(b.S[lee * b.K + k], 0);
  // ...and with the sun from the other side the lee is lit.
  assert.ok(b.downSun[(lee * b.K + 1) * 3] > 0.2);
});

test("bounce: lookups are continuous across cell edges and layers", () => {
  const leaves = [];
  for (let i = 0; i < 200; i++) leaves.push(8 + (i % 10), 3 + (i % 5), 8 + ((i * 7) % 10), 0.4, 0.5);
  const b = scene({ leaves, rocks: [12, 0.5, 6, 1.5, 1, 1.5] });
  const grid = { x0: 0, z0: 0, cell: 1 };
  const eps = 1e-4;
  let worst = 0;
  for (let i = 1; i < 23; i++) for (const h of [0.2, 1, 3.5, 9]) {
    // Across the cell edge in x at x = i, and in z.
    const z = 5.37 + i * 0.61, x = 7.11 + i * 0.53;
    worst = Math.max(worst, Math.abs(sampleField(b.V, b, grid, i - eps, z, h) - sampleField(b.V, b, grid, i + eps, z, h)));
    worst = Math.max(worst, Math.abs(sampleField(b.V, b, grid, x, i - eps, h) - sampleField(b.V, b, grid, x, i + eps, h)));
  }
  // Across each layer's height.
  for (let l = 1; l < BOUNCE_LAYERS - 1; l++) {
    const h = b.top * (l / (BOUNCE_LAYERS - 1)) ** 2;
    assert.ok(Math.abs(layerCoord(h) - l) < 1e-9);
    worst = Math.max(worst, Math.abs(sampleField(b.V, b, grid, 11.3, 9.7, h - eps) - sampleField(b.V, b, grid, 11.3, 9.7, h + eps)));
  }
  assert.ok(worst < 2e-3, `jump ${worst}`);
  // At a probe's own place the lookup gives the probe.
  const p = probe(b, 9, 10, 3);
  assert.ok(Math.abs(sampleField(b.V, b, grid, 9.5, 10.5, b.top * (3 / 7) ** 2) - b.V[p]) < 1e-5);
  // The hour's key blend moves smoothly along the sun's path.
  let prev = null;
  for (let m = 350; m <= 1180; m += 2) {
    const L = lit(m);
    const [k0, k1, t] = keyBlend(b.keys, coastSun(L));
    const pos = k0 + t * (k1 - k0);
    if (prev !== null) assert.ok(Math.abs(pos - prev) < 0.25, `minute ${m}: ${prev} -> ${pos}`);
    prev = pos;
  }
});
