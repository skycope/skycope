import test from "node:test";
import assert from "node:assert/strict";
import { createSceneHost, ALL_PASSES, NO_PASSES, DIP } from "../src/scene-host.js";
import { createWalker } from "../src/walker.js";
import { enclosedWorld } from "../src/world.js";
import { box } from "../src/blockers.js";

// worlds: the scene host (src/scene-host.js), driven with a fake scene and
// main.js's `state` as a plain object.

const FRAME = 1 / 60;
const WALK = { move: [0, 1], run: false, jump: false, held: false };

function island() {
  const walker = createWalker({ trunks: [], domes: [] });
  for (let i = 0; i < 90; i++) walker.update(FRAME, { ...WALK, move: [0.3, 1] }, null);
  return { walker, flight: walker.camera, time: 123.25, other: "kept" };
}

// A room 6 m square, walled, with a flat floor 0.2 m up; built in four
// slices; records what is done to it.
function roomScene(log = []) {
  return function* room({ seed }) {
    log.push(`build ${seed}`);
    const blockers = [];
    for (let k = 0; k < 4; k++) {
      blockers.push(box(k < 2 ? (k ? 3.4 : -3.4) : 0, k < 2 ? 0 : (k === 2 ? 3.4 : -3.4), k < 2 ? 0 : Math.PI / 2, 3.8, 0.4, -1, 3));
      yield;
    }
    const scene = {
      id: "room",
      root: { name: "room" },
      provider: enclosedWorld({ id: "room", ground: () => 0.2, spawn: { x: 0, z: -2, heading: 0 }, obstacles: { trunks: [], domes: [], blockers } }),
      passes: NO_PASSES,
      rig: {},
      updates: 0,
      update({ cat, host }) {
        scene.updates++;
        if (cat.z > 2.2) host.leave();
      },
      dispose() { log.push("dispose"); },
    };
    return scene;
  };
}

const snapshot = (s) => JSON.stringify({ cat: s.walker.cat, camera: s.walker.camera, time: s.time, other: s.other });

function run(host, seconds, stage, input = null) {
  for (let t = 0; t < seconds; t += FRAME) {
    host.update(FRAME);
    if (input) stage.walker.update(FRAME, input, null);
  }
}

test("with no scene entered the host does nothing to the island", () => {
  const stage = island();
  const before = snapshot(stage);
  const swaps = [];
  let scheduled = 0;
  const host = createSceneHost({ scenes: { room: roomScene() }, stage, onSwap: (s) => swaps.push(s), schedule: () => scheduled++ });
  for (let i = 0; i < 600; i++) assert.equal(host.update(FRAME), 0);
  assert.equal(host.passes, ALL_PASSES);
  assert.equal(host.away, false);
  assert.equal(host.phase, "island");
  assert.equal(snapshot(stage), before);
  assert.equal(swaps.length, 0);
  assert.equal(scheduled, 0);
  assert.equal(host.enter("nowhere"), false);
  assert.equal(host.leave(), false);
});

test("entering dips to black, swaps at black, and leaving puts the island back exactly", () => {
  const stage = island();
  const islandWalker = stage.walker;
  const before = snapshot(stage);
  const log = [];
  const swaps = [];
  const host = createSceneHost({ scenes: { room: roomScene(log) }, stage, seed: 42, onSwap: (s) => swaps.push(s?.id ?? null), schedule: (fn) => fn() });
  assert.equal(host.enter("room"), true);
  assert.equal(host.enter("room"), false, "one dip at a time");
  // Fading out: still the island, darkening.
  run(host, DIP.out * 0.5, stage);
  assert.equal(host.away, false);
  assert.ok(host.dark > 0.3 && host.dark < 0.7);
  assert.equal(stage.walker, islandWalker);
  run(host, DIP.out * 0.5 + 2 * FRAME, stage);
  assert.equal(host.away, true);
  assert.equal(host.dark, 1);
  assert.deepEqual(swaps, ["room"]);
  assert.deepEqual(log, ["build 42"]);
  // The scene's walker, at its spawn, on its ground; its own clock; no passes.
  assert.notEqual(stage.walker, islandWalker);
  assert.equal(stage.flight, stage.walker.camera);
  assert.equal(stage.walker.cat.x, 0);
  assert.equal(stage.walker.cat.z, -2);
  assert.equal(stage.walker.cat.y, 0.2);
  assert.equal(stage.time, 0);
  assert.equal(host.passes, NO_PASSES);
  // Fades in, then away.
  run(host, DIP.hold + DIP.in + 2 * FRAME, stage);
  assert.equal(host.phase, "away");
  assert.equal(host.dark, 0);
  // Walk about inside (the walls hold), then out through the far side: the
  // scene asks to leave once the cat is past z = 2.2.
  run(host, 1.5, stage, { ...WALK, move: [1, 0] });
  assert.ok(stage.walker.cat.x < 3, "the wall held");
  assert.equal(host.away, true);
  for (let i = 0; i < 600 && host.away; i++) {
    host.update(FRAME);
    if (host.away) stage.walker.update(FRAME, { ...WALK, move: [0, 1] }, null);
  }
  assert.equal(host.away, false);
  assert.deepEqual(swaps, ["room", null]);
  assert.deepEqual(log, ["build 42", "dispose"]);
  assert.equal(stage.walker, islandWalker);
  assert.equal(stage.flight, islandWalker.camera);
  assert.equal(snapshot(stage), before, "the island's cat, camera and clock exactly as they were");
  assert.equal(host.passes, ALL_PASSES);
  run(host, DIP.hold + DIP.in + 2 * FRAME, stage);
  assert.equal(host.phase, "island");
  assert.equal(host.dark, 0);
  // The island goes on from where it was.
  islandWalker.update(FRAME, WALK, null);
});

test("a scene builds a slice at a time ahead of entry, and at black if it has to", () => {
  const stage = island();
  const queue = [];
  const host = createSceneHost({ scenes: { room: roomScene() }, stage, schedule: (fn) => queue.push(fn), sliceMs: -1 });
  host.prepare("room");
  host.prepare("room");
  assert.equal(queue.length, 1, "one build at a time");
  assert.equal(host.ready("room"), false);
  // Each idle moment runs one slice (sliceMs −1: a single step each).
  let slices = 0;
  while (queue.length) { queue.shift()(); slices++; }
  assert.equal(slices, 5);
  assert.equal(host.ready("room"), true);

  // Not prepared: built at black, all at once.
  const stage2 = island();
  const host2 = createSceneHost({ scenes: { room: roomScene() }, stage: stage2, schedule: () => {} });
  host2.enter("room");
  run(host2, DIP.out + 2 * FRAME, stage2);
  assert.equal(host2.away, true);
});

test("the host waits at black for the scene's programs, but not for ever", async () => {
  const stage = island();
  let release;
  const host = createSceneHost({ scenes: { room: roomScene() }, stage, schedule: (fn) => fn(), warm: () => new Promise((r) => { release = r; }) });
  host.enter("room");
  run(host, DIP.out + 0.5, stage);
  assert.equal(host.away, false);
  assert.equal(host.dark, 1);
  release();
  await new Promise((r) => setTimeout(r, 0));
  run(host, 2 * FRAME, stage);
  assert.equal(host.away, true);

  const stage2 = island();
  const host2 = createSceneHost({ scenes: { room: roomScene() }, stage: stage2, schedule: (fn) => fn(), warm: () => new Promise(() => {}) });
  host2.enter("room");
  run(host2, DIP.out + DIP.wait + 0.1, stage2);
  assert.equal(host2.away, true, "gone in after DIP.wait regardless");
});

test("disposing the host while away restores the island and frees the scene", () => {
  const stage = island();
  const before = snapshot(stage);
  const log = [];
  const host = createSceneHost({ scenes: { room: roomScene(log) }, stage, schedule: (fn) => fn() });
  host.enter("room");
  run(host, DIP.out + DIP.hold + DIP.in + 0.2, stage);
  assert.equal(host.away, true);
  run(host, 1, stage, WALK);
  host.dispose();
  assert.equal(host.away, false);
  assert.equal(host.phase, "island");
  assert.equal(snapshot(stage), before);
  assert.deepEqual(log, ["build 0", "dispose"]);
  // A prepared but never entered scene is freed too.
  const log2 = [];
  const host2 = createSceneHost({ scenes: { room: roomScene(log2) }, stage, schedule: (fn) => fn() });
  host2.prepare("room");
  host2.dispose();
  assert.deepEqual(log2, ["build 0", "dispose"]);
});
