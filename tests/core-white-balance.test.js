// Daylight white balance (src/core/lighting.js): a grey card under the noon
// sun and sky comes out grey; in open shade, lit by the sky alone, a little
// blue; under a low sun still golden.
import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateLighting, evalSkySH } from "../src/core/lighting.js";

// A horizontal card, or one turned to face the sun.
function card(minutes, inSun, facing = false) {
  const L = evaluateLighting({ minutes, weatherName: "clear" });
  const sky = evalSkySH(facing ? L.sunWorld : [0, 1, 0], L.skySH);
  const sun = inSun ? (facing ? 1 : Math.max(L.sunWorld[1], 0)) : 0;
  const c = sky.map((e, i) => (L.sunColor[i] * sun + e) / Math.PI);
  return { rg: c[0] / c[1], bg: c[2] / c[1] };
}

test("a grey card in noon sun is grey; in open shade slightly blue", () => {
  const sun = card(750, true);
  assert.ok(Math.abs(sun.rg - 1) < 0.02 && Math.abs(sun.bg - 1) < 0.02, `noon sun card R/G ${sun.rg.toFixed(3)} B/G ${sun.bg.toFixed(3)}`);
  const shade = card(750, false);
  assert.ok(shade.bg > 1.15 && shade.bg < 1.7 && shade.rg < 0.95, `noon shade card R/G ${shade.rg.toFixed(3)} B/G ${shade.bg.toFixed(3)}`);
});

test("a low sun stays golden", () => {
  const low = card(1150, true, true);
  assert.ok(low.rg > 1.05 && low.bg < 0.95, `low sun card R/G ${low.rg.toFixed(3)} B/G ${low.bg.toFixed(3)}`);
});
