// Unit and GPU tests for actor-side wave interactions (Part B):
//   - Torn-sheet & backlit droplet shaders (cat-traces.wgsl, spray.js, wave-effects.wgsl)
//   - Calm-day restraint vs storm bursts & chop slaps (spray.js)
//   - Shared wave-hit registry (src/wave-hits.js): deduplication, cursor consumption, sound mapping
//   - Cat wading wave-front push, backwash tug & player control preservation (walker.js)
//   - Cat swimming smooth V + rings without foam clumps (cat.js, wave-effects.js)
//   - Boat bow slap, bow curl, beam-sea hull foam, surf crossing (boat-dynamics.js, boat-waves.js)
//   - Full joined-frame GPU smoke across boat, shore, seaback, storm (half pixels, 0.2 s sequences)
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { resolveShader, reflectSource } from "@vgpu/wgsl/runtime";
import * as vg from "vgpu/node";
import { createWaveHits, waveHitToSoundCue } from "../src/wave-hits.js";
import { SPRAY_SHADER, rockSwellHit, rockChopSlap, createSpray } from "../src/joined/spray.js";
import { createBoatDynamics, BOAT } from "../src/boat-dynamics.js";
import { createBoatWaves } from "../src/joined/boat-waves.js";
import { createSea } from "../src/sea-surface.js";
import { createWaveModes } from "../src/wave-modes.js";
import { swellUniform } from "../src/swell.js";
import { createWalker } from "../src/walker.js";
import { createWake } from "../src/wake.js";
import { buildIslandCoreData } from "../src/core/pack.js";
import { groundHeight, shoreDistance, islandPoint, ISLAND } from "../src/terrain.js";
import { createJoinedFrame } from "../src/joined/frame.js";
import { loadJoinedShaders, createStarsNode } from "../src/joined/shaders-node.js";

test("spray and wave-effects WGSL shaders parse cleanly with required entry points and bindings", async () => {
  const sprayInfo = reflectSource(SPRAY_SHADER);
  const sprayText = JSON.stringify(sprayInfo);
  assert.ok(sprayText.includes("vs_main") && sprayText.includes("fs_main"));
  assert.equal((sprayInfo.bindings ?? []).length, 1);

  const { wgsl } = await resolveShader({
    entry: fileURLToPath(new URL("../src/joined/shaders/wave-effects.wgsl", import.meta.url)),
    validate: "off",
  });
  const fxInfo = reflectSource(wgsl);
  const fxText = JSON.stringify(fxInfo);
  for (const ep of ["vs_surface", "fs_surface", "vs_boat_spray", "fs_boat_spray"]) {
    assert.ok(fxText.includes(ep), `missing entry point ${ep}`);
  }
  assert.equal((fxInfo.bindings ?? []).length, 1);
});

test("the spray's copy of the water piece matches water-piece.wgsl", () => {
  const src = readFileSync(new URL("../src/joined/shaders/water-piece.wgsl", import.meta.url), "utf8");
  const block = (t) => t.slice(t.indexOf("// wp-begin"), t.indexOf("// wp-end")).replaceAll("export fn", "fn");
  assert.ok(block(src).includes("fn water_piece("));
  assert.equal(block(SPRAY_SHADER), block(src));
});

test("shared waveHits deduplicates deterministic hits, consumes once for sound, and resets on clock rewind", () => {
  const hits = createWaveHits({ capacity: 16, maxAge: 3.0 });
  const h1 = hits.record({ kind: "rock-swell", x: 10, y: 0.2, z: 20, time: 5.0, strength: 0.8, dx: -1, dz: 0, radius: 0.9, sourceId: 3, key: "rs:3:12" });
  assert.ok(h1 && h1.id === 1);
  // Same key must not duplicate on next frame.
  assert.equal(hits.record({ kind: "rock-swell", x: 10, y: 0.2, z: 20, time: 5.0, strength: 0.8, key: "rs:3:12" }), null);
  const h2 = hits.record({ kind: "boat-slap", x: 15, y: 0.1, z: 25, time: 5.2, strength: 0.65, dx: 0, dz: 1, radius: 0.75, sourceId: "boat" });
  assert.ok(h2 && h2.id === 2);

  // Sound consumes each hit once.
  const first = hits.consumeSince(0);
  assert.equal(first.hits.length, 2);
  assert.equal(first.lastId, 2);
  const cue1 = waveHitToSoundCue(first.hits[0]);
  const cue2 = waveHitToSoundCue(first.hits[1]);
  assert.equal(cue1.cue, "splash-big");
  assert.equal(cue2.cue, "hull-slap");

  const second = hits.consumeSince(first.lastId);
  assert.equal(second.hits.length, 0);

  // Pruning expires old hits; clock rewind clears cleanly.
  hits.prune(6.0);
  assert.equal(hits.active(6.0).length, 2);
  hits.prune(9.5);
  assert.equal(hits.active(9.5).length, 0);
  hits.record({ kind: "cat-wave", x: 1, y: 0, z: 2, time: 9.6, strength: 0.5 });
  assert.equal(hits.active(9.6).length, 1);
  hits.prune(2.0); // rewind
  assert.equal(hits.active(2.0).length, 0);

  // Disabled switch blocks recording.
  hits.enabled = false;
  assert.equal(hits.record({ kind: "cat-wave", x: 1, y: 0, z: 2, time: 2.1, strength: 0.5 }), null);
});

test("surf spray is restrained on calm days, strong in storms, and ports chop slaps to waveHits", () => {
  const mockVg = {
    storage: () => ({ write() {} }),
    draw: () => ({}),
  };
  const packed = buildIslandCoreData(1847);
  const rocks = packed.surfRocks ?? [];
  assert.ok(rocks.length > 0, "island has surf rocks");
  const spray = createSpray(mockVg, {}, { sections: rocks });
  const r0 = rocks[0];
  const cam = { eye: [r0.x + 6, 2.0, r0.z + 6], azimuth: 0, pitch: -0.1 };
  const calmWind = [3.5, 0];
  const stormWind = [15, 0];
  const calmSwell = swellUniform(1847, calmWind);
  const stormSwell = swellUniform(1847, stormWind);

  // Sample right after rock 0's swell hit in calm vs storm.
  const hitCalm = rockSwellHit(r0, 20.5, calmSwell);
  const tCalm = hitCalm.time + 0.15;
  const calmHits = createWaveHits();
  spray.update({ camera: cam, size: [640, 400], jitterPx: [0, 0], time: tCalm, light: [1, 1, 1], swell: calmSwell, wind: calmWind, waveHits: calmHits });
  const calmInst = spray.instances;
  const calmStrength = calmHits.active(tCalm).find((h) => h.kind === "rock-swell")?.strength ?? 0;

  const hitStorm = rockSwellHit(r0, 20.5, stormSwell);
  const tStorm = hitStorm.time + 0.15;
  const stormHits = createWaveHits();
  spray.update({ camera: cam, size: [640, 400], jitterPx: [0, 0], time: tStorm, light: [1, 1, 1], swell: stormSwell, wind: stormWind, waveHits: stormHits });
  const stormInst = spray.instances;
  const stormStrength = stormHits.active(tStorm).find((h) => h.kind === "rock-swell")?.strength ?? 0;

  assert.ok(calmInst > 0 && stormInst > calmInst * 1.6, `storm spray (${stormInst}) should clearly exceed calm (${calmInst})`);
  assert.ok(stormStrength > calmStrength * 1.8, `storm hit strength (${stormStrength.toFixed(2)}) > calm (${calmStrength.toFixed(2)})`);
  assert.ok(spray.activeSlaps > 0, "chop slaps active in storm");
  assert.ok(stormHits.active(tStorm).some((h) => h.kind === "rock-slap"), "chop slaps recorded in waveHits");

  // Switching slaps off removes chop slaps cleanly.
  spray.state.slaps = false;
  spray.update({ camera: cam, size: [640, 400], jitterPx: [0, 0], time: tStorm, light: [1, 1, 1], swell: stormSwell, wind: stormWind });
  assert.equal(spray.activeSlaps, 0);
  assert.ok(spray.instances < stormInst, "disabling slaps reduces instances");

  // Chop slap helper returns deterministic hits for waterline rocks.
  const wlRock = rocks.find((r) => r.inland < r.r);
  assert.ok(wlRock, "at least one waterline rock");
  let sawSlap = false;
  for (let t = 10; t < 16; t += 0.1) {
    const s = rockChopSlap({ ...wlRock, id: 1, phase: 1.0 }, t, 12);
    if (s && s.strength > 0.1) { sawSlap = true; break; }
  }
  assert.ok(sawSlap, "deterministic chop slap triggers in fresh wind");
});

test("wading cat feels wave-front push & backwash, emits wave-hit, and never loses player control", () => {
  const packed = buildIslandCoreData(1847);
  const modes = createWaveModes(1847);
  const sea = createSea(1847, modes.data);
  const wind = [14, 2]; // strong swell so a real bore arrives in the shallows
  const swell = swellUniform(1847, wind);
  const wake = createWake();
  const walker = createWalker(packed.obstacles, sea, wake);
  assert.equal(walker.wavePush, false, "off by default: the live game's walker is unchanged");
  walker.wavePush = true;

  // Find a boulder-free wading spot in the swash/shallows (~0.4 m inland where waves wash over).
  let spot = null;
  for (let k = 0; k < 60; k++) {
    const theta = k * 0.1;
    const pt = islandPoint(theta, 0.45);
    if (walker.surface(pt.x, pt.z) <= groundHeight(pt.x, pt.z) + 0.02) {
      spot = { x: pt.x, z: pt.z, theta };
      break;
    }
  }
  assert.ok(spot, "found clear shallow wading spot");

  // 1. Standing still while waves pass: receives wave-hit, slight push, and backwash.
  walker.cat.x = spot.x;
  walker.cat.z = spot.z;
  walker.cat.y = walker.surface(spot.x, spot.z);
  walker.cat.heading = spot.theta + Math.PI; // facing inland
  let t = 0;
  let waveHitsSeen = 0;
  let maxBackwash = 0;
  let maxWaveHit = 0;
  for (let i = 0; i < 600; i++) {
    t += 1 / 60;
    modes.update(t, wind);
    sea.set(t, swell, wind);
    wake.tick(t);
    walker.update(1 / 60, { move: [0, 0], run: false, jump: false }, null);
    for (const ev of walker.events.splice(0)) {
      if (ev.type === "wave-hit") waveHitsSeen++;
    }
    maxBackwash = Math.max(maxBackwash, walker.cat.backwash);
    maxWaveHit = Math.max(maxWaveHit, walker.cat.waveHit);
  }
  assert.ok(waveHitsSeen > 0, `expected wading wave-hit events, got ${waveHitsSeen}`);
  assert.ok(maxWaveHit > 0.15, `expected cat.waveHit > 0.15, got ${maxWaveHit.toFixed(3)}`);
  assert.ok(maxBackwash > 0.1, `expected cat.backwash > 0.1, got ${maxBackwash.toFixed(3)}`);

  // 2. Player actively steering inland keeps control even during waves.
  walker.cat.x = spot.x;
  walker.cat.z = spot.z;
  walker.cat.y = walker.surface(spot.x, spot.z);
  const inlandYaw = Math.atan2(ISLAND.x - spot.x, ISLAND.z - spot.z);
  walker.cat.heading = inlandYaw;
  walker.camera.yaw = inlandYaw;
  const startShore = shoreDistance(walker.cat.x, walker.cat.z);
  for (let i = 0; i < 180; i++) {
    t += 1 / 60;
    modes.update(t, wind);
    sea.set(t, swell, wind);
    wake.tick(t);
    walker.update(1 / 60, { move: [0, 1], run: false, jump: false }, null);
    walker.events.length = 0;
  }
  const endShore = shoreDistance(walker.cat.x, walker.cat.z);
  assert.ok(endShore > startShore + 1.2, `player walked inland despite waves (${startShore.toFixed(2)} -> ${endShore.toFixed(2)})`);
  // 3. An idle wading cat is never shoved further out to sea than the old carry takes it.
  const idleEnd = (push) => {
    const m = createWaveModes(1847), sv = createSea(1847, m.data), wk = createWake();
    const w = createWalker(packed.obstacles, sv, wk);
    w.wavePush = push;
    w.cat.x = spot.x; w.cat.z = spot.z; w.cat.y = w.surface(spot.x, spot.z);
    let tt = 0, worst = Infinity;
    for (let i = 0; i < 900; i++) {
      tt += 1 / 60; m.update(tt, wind); sv.set(tt, swell, wind); wk.tick(tt);
      w.update(1 / 60, { move: [0, 0], run: false, jump: false }, null);
      w.events.length = 0;
      worst = Math.min(worst, shoreDistance(w.cat.x, w.cat.z));
    }
    return worst;
  };
  const worstOn = idleEnd(true), worstOff = idleEnd(false);
  assert.ok(worstOn > worstOff - 0.05, `wave push never carries the cat seaward (${worstOff.toFixed(3)} -> ${worstOn.toFixed(3)})`);
});

test("boat dynamics computes bow-slap, bow curl, beam-sea foam and surf crossing on shared wave clock", () => {
  const modes = createWaveModes(1847);
  const sea = createSea(1847, modes.data);
  const wind = [14, 2];
  const swell = swellUniform(1847, wind);
  const bed = (x, z) => {
    const inl = shoreDistance(x, z);
    if (inl >= 0) return groundHeight(x, z);
    return -Math.max(0.05, -inl * 0.06);
  };
  const boat = createBoatDynamics({ sea, bed });
  // Place in outer surf belt heading seaward into oncoming swells.
  const pt = islandPoint(-1.7, -14);
  const outYaw = Math.atan2(pt.x - ISLAND.x, pt.z - ISLAND.z);
  modes.update(10, wind);
  sea.set(10, swell, wind);
  boat.place(pt.x, pt.z, outYaw);

  let slaps = 0, peakCurl = 0, peakBeam = 0, peakSurf = 0;
  let t = 10;
  for (let i = 0; i < 420; i++) {
    t += 1 / 60;
    modes.update(t, wind);
    sea.set(t, swell, wind);
    // First half into the swell (bow slap + curl), second half beam-on (beam foam).
    const h = i < 210 ? outYaw : outYaw + Math.PI * 0.5;
    boat.step(1 / 60, { dir: [Math.sin(h), Math.cos(h)], throttle: 0.9, hurry: i < 210 });
    for (const ev of boat.events.splice(0)) {
      if (ev.type === "bow-slap") slaps++;
    }
    peakCurl = Math.max(peakCurl, boat.state.bowCurl);
    peakBeam = Math.max(peakBeam, boat.state.beamFoam);
    peakSurf = Math.max(peakSurf, boat.state.surfCross);
  }
  assert.ok(slaps > 0, `expected bow-slap events into storm swell, got ${slaps}`);
  assert.ok(peakCurl > 0.35, `expected bowCurl > 0.35, got ${peakCurl.toFixed(3)}`);
  assert.ok(peakBeam > 0.15, `expected beamFoam > 0.15 on beam sea, got ${peakBeam.toFixed(3)}`);
  assert.ok(peakSurf > 0.15, `expected surfCross > 0.15 near surf belt, got ${peakSurf.toFixed(3)}`);

  // Joined boatWaves driver populates shared waveHits.
  const bw = createBoatWaves({ seed: 1847 });
  bw.state.enabled = true; // on by default now the hull is drawn (actors-boat.js)
  const hits = createWaveHits();
  bw.activate({ x: pt.x, z: pt.z }, 20.5, swell, wind);
  for (let i = 0; i < 240; i++) {
    bw.update(1 / 60, { time: 20.5 + (i + 1) / 60, swell, wind, waveHits: hits });
  }
  const boatHits = hits.active(24.5).filter((h) => h.kind === "boat-slap" || h.kind === "boat-surf");
  assert.ok(boatHits.length > 0, `expected boat-slap or boat-surf hits in shared waveHits, got ${boatHits.length}`);
});

test("joined frame renders boat, shore, seaback and storm at half pixels with all wave switches and zero GPU errors", async () => {
  const gpu = await vg.init();
  const device = gpu.gpu;
  const errors = [];
  gpu.onError((e) => errors.push(String(e?.message ?? e)));
  const stars = await createStarsNode(device);
  const jf = createJoinedFrame(vg, gpu, {
    shaders: await loadJoinedShaders(),
    stars,
    output: [320, 200],
    pixelShare: 0.5,
  });
  const canvas = device.createTexture({
    size: [320, 200],
    format: "bgra8unorm",
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
  });
  const cv = canvas.createView();
  try {
    // What ships on, and what is held back (off, there to compare and finish).
    const HELD = ["catSwimRings"];
    for (const sw of [
      "catSplashSheets", "catWavePush", "catWaveFoam", "catSwimRings", "catSwimShadow",
      "spraySheets", "spraySlaps", "boatWaves", "boatFoam", "boatSpray", "waveHitsEnabled",
    ]) {
      assert.equal(jf[sw], !HELD.includes(sw), `switch jf.${sw} should default ${!HELD.includes(sw)}`);
    }
    // The held-back pieces still draw without errors when switched on.
    for (const sw of HELD) jf[sw] = true;

    // 1. Boat view: step 0.2 s sequences, confirm boat surface effects draw.
    jf.setView("boat");
    let sawBoatSurf = false;
    for (let i = 0; i < 24; i++) {
      jf.render(1 / 60, { targetView: cv });
      if (jf.waveEffects.state.activeSurfs > 0) sawBoatSurf = true;
    }
    assert.ok(sawBoatSurf, "boat view renders active hull/surf wave-surface quads");

    // Toggling boatFoam & boatSpray off drops their draws to 0.
    jf.boatFoam = false;
    jf.boatSpray = false;
    jf.render(1 / 60, { targetView: cv });
    assert.equal(jf.waveEffects.state.activeSurfs, 0);
    assert.equal(jf.waveEffects.state.activeSlapSpray, 0);
    jf.boatFoam = true;
    jf.boatSpray = true;

    // 2. Shore, seaback (with swimming cat), and storm views.
    for (const view of ["shore", "storm", "seaback"]) {
      jf.setView(view);
      for (let i = 0; i < 6; i++) jf.render(1 / 60, { targetView: cv });
    }
    // Put cat into deep water on seaback -> catSwimRings activates.
    const sb = jf.views.seaback;
    jf.catActor.state.hold = true;
    jf.catActor.place(sb.cat[0] + Math.sin(sb.yaw) * 4, sb.cat[2] + Math.cos(sb.yaw) * 4, sb.yaw);
    for (let i = 0; i < 30; i++) jf.render(1 / 60, { targetView: cv });
    assert.ok(jf.catActor.walker.cat.swim > 0.3, "cat is swimming");
    assert.ok(jf.waveEffects.state.activeSurfs > 0, "swimming cat activates smooth V/rings surface quad");

    await device.queue.onSubmittedWorkDone();
    assert.deepEqual(errors, [], `unexpected GPU errors: ${errors.join("; ")}`);
  } finally {
    jf.dispose();
    stars.dispose();
    canvas.destroy();
    gpu.dispose();
  }
});
