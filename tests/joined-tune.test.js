import test from "node:test";
import assert from "node:assert/strict";
import { TUNE_DEFAULTS, TUNE_CONTROLS, packTune, applyLightTune, changedTune, tuneIsNeutral } from "../src/joined/tune.js";
import { evaluateLighting } from "../src/core/lighting.js";

test("neutral tune packs to off and leaves lighting as the same object", () => {
  assert.ok(packTune(TUNE_DEFAULTS).every((v) => v === 0));
  const l = evaluateLighting({ minutes: 750, weatherName: "clear" });
  assert.equal(applyLightTune(l, TUNE_DEFAULTS), l);
  assert.deepEqual(changedTune(TUNE_DEFAULTS), {});
});

test("moved knobs pack on and scale the light", () => {
  const v = { ...TUNE_DEFAULTS, exposure: 1, sun: 2, haze: 0 };
  assert.equal(tuneIsNeutral(v), false);
  const p = packTune(v);
  assert.equal(p[0], 1);
  assert.ok(Math.abs(p[5] - 2) < 1e-6);
  const l = evaluateLighting({ minutes: 750, weatherName: "clear" });
  const t = applyLightTune(l, v);
  assert.ok(Math.abs(t.sunColor[1] - 2 * l.sunColor[1]) < 1e-9);
  assert.equal(t.fogDensity, 0);
  assert.equal(l.fogDensity > 0, true);
});

test("film toggle alone is neutral for the uniform", () => {
  assert.ok(tuneIsNeutral({ ...TUNE_DEFAULTS, film: 0 }));
  assert.ok(TUNE_CONTROLS.length >= 15);
});
