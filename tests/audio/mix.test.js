// The mix: each bus on its loudness target over its reference scene, the
// whole mix on −30 ± 2 LUFS, true peaks under −6 dBTP, a limiter that does
// not act, and the makeup-gain cancellation that keeps it at unity.
import test from "node:test";
import assert from "node:assert/strict";
import { measureBus, measureMix } from "../../scripts/sound-calibrate.mjs";
import { SCENES } from "./scenes.js";
import { BUSES, LIMITER, compressorMakeup, createMix } from "../../src/sound/mix.js";
import { OfflineAudioContext } from "./sim.js";
import * as A from "./analysis.js";

for (const name of Object.keys(SCENES)) {
  test(`bus ${name}: within ±2 LU of ${BUSES[name].target} LUFS over its reference scene`, async () => {
    const m = await measureBus(name);
    assert.ok(Math.abs(m.integrated - BUSES[name].target) <= 2, `${name} ${m.integrated.toFixed(1)} LUFS`);
    assert.ok(m.shortMax <= BUSES[name].short + 1, `${name} short-term max ${m.shortMax.toFixed(1)} (≤ ${BUSES[name].short})`);
    assert.ok(m.truePeak <= -6, `${name} true peak ${m.truePeak.toFixed(1)} dBTP`);
    assert.ok(m.reduction > -1, `limiter idle (${m.reduction.toFixed(2)} dB)`);
  });
}

test("the mix: home beach at noon, walking, one meow — −30 ± 2 LUFS, true peak ≤ −6 dBTP", async () => {
  const m = await measureMix();
  assert.ok(Math.abs(m.integrated + 30) <= 2, `mix ${m.integrated.toFixed(1)} LUFS`);
  assert.ok(m.truePeak <= -6, `true peak ${m.truePeak.toFixed(1)}`);
  assert.ok(Math.max(...m.short.filter(Number.isFinite)) <= -22, "short-term ≤ −22");
  assert.ok(m.render.sound._qa.mix.reduction > -1, "the limiter did not act");
  assert.ok(A.dcOffset(m.render.channels) < 1e-3, "no DC");
});

test("the limiter's makeup gain is cancelled: unity below threshold", async () => {
  const sr = 48000;
  const ctx = new OfflineAudioContext(2, sr, sr);
  const mix = createMix(ctx);
  // Bypass the bus and master gains: a −20 dBFS tone straight into the sum.
  mix.master.gain.value = 1;
  const osc = ctx.createOscillator();
  osc.frequency.value = 997;
  const g = ctx.createGain();
  g.gain.value = 0.1;
  osc.connect(g).connect(mix.limiter);
  osc.start(0);
  const out = await ctx.startRendering();
  const level = A.db(A.samplePeak([out.channels[0].subarray(sr / 2)]));
  assert.ok(Math.abs(level + 20) < 0.1, `limiter chain gain ${(level + 20).toFixed(2)} dB`);
  // Chrome measured +3.42 dB of makeup for these settings (the audition
  // page's soundCheck()); the formula agrees.
  assert.ok(Math.abs(20 * Math.log10(compressorMakeup(LIMITER)) - 3.42) < 0.02);
});

// The visitor's volume (Sky, 17 Dec: "very loud by default"): the default
// sits 6 dB under the calibrated mix, measured on rendered audio, and the
// slider's level is remembered.
test("the default volume: the reference mix about 6 dB quieter, and remembered", async () => {
  const { render, SR } = await import("./render.js");
  const { MIX } = await import("./scenes.js");
  const { DEFAULT_VOLUME, volumeGain } = await import("../../src/sound/mix.js");
  const { createSound } = await import("../../src/sound.js");
  const scene = { ...MIX, seconds: 12 };
  const full = await render(scene);
  const quiet = await render({ ...scene, setup: (s, ctx) => { MIX.setup?.(s, ctx); s.setVolume(DEFAULT_VOLUME); } });
  const drop = A.integratedLoudness(quiet.channels, SR) - A.integratedLoudness(full.channels, SR);
  assert.ok(Math.abs(drop - 20 * Math.log10(volumeGain(DEFAULT_VOLUME))) < 0.3, `drop ${drop.toFixed(2)} dB`);
  assert.ok(drop < -5 && drop > -8, `default ${drop.toFixed(1)} dB under the calibrated mix`);
  assert.ok(A.integratedLoudness(quiet.channels, SR) < -35, "the reference mix lands under −35 LUFS by default");
  // Remembered: a later visit reads it back; nonsense reads as the default.
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
  const ctx = new OfflineAudioContext(2, 128, SR);
  const first = createSound({ context: ctx, storage, volume: DEFAULT_VOLUME });
  first.setVolume(0.35);
  assert.equal(store.get("skycope.volume"), "0.35");
  assert.equal(createSound({ storage }).volume, 0.35);
  store.set("skycope.volume", "loud");
  assert.equal(createSound({ storage }).volume, DEFAULT_VOLUME);
  assert.equal(createSound({ storage: null }).volume, DEFAULT_VOLUME);
  assert.equal(volumeGain(0), 0);
  assert.equal(volumeGain(1), 1);
});
