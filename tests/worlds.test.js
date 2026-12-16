import test from "node:test";
import assert from "node:assert/strict";
import { createWalker, surfaceKind } from "../src/walker.js";
import { ISLAND_WORLD, enclosedWorld } from "../src/world.js";
import { groundHeight, shoreDistance, HOME_START } from "../src/terrain.js";
import { box } from "../src/blockers.js";

// worlds: the world provider (src/world.js). On the island the walker asks
// terrain.js's own functions, so it behaves exactly as before; a scene's
// walker asks the scene.

test("the island provider is terrain.js itself, and the walker's default", () => {
  assert.equal(ISLAND_WORLD.ground, groundHeight);
  assert.equal(ISLAND_WORLD.shore, shoreDistance);
  assert.equal(ISLAND_WORLD.spawn, HOME_START);
  assert.equal(createWalker({ trunks: [], domes: [] }).world, ISLAND_WORLD);
  for (const [x, z] of [[0, 0], [58, 70], [6, 12], [-30, 40], [120, 60]]) {
    const inland = shoreDistance(x, z);
    for (const rock of [false, true]) for (const wet of [false, true]) assert.equal(ISLAND_WORLD.kind(x, z, rock, wet), surfaceKind(x, z, rock, wet));
    if (inland >= 0) assert.equal(ISLAND_WORLD.seabed(x, z, inland), -Infinity);
  }
});

test("a walker given the island explicitly walks exactly as the default one", () => {
  const a = createWalker({ trunks: [], domes: [] });
  const b = createWalker({ trunks: [], domes: [] }, null, null, ISLAND_WORLD);
  for (let f = 0; f < 600; f++) {
    const input = { move: [f % 200 < 100 ? 0.4 : -0.6, 1], run: f % 300 > 150, jump: f % 97 === 0, held: false };
    a.update(1 / 60, input, null);
    b.update(1 / 60, input, null);
  }
  assert.deepEqual(a.cat, b.cat);
  assert.deepEqual(a.camera, b.camera);
});

test("a scene's walker stands on the scene's ground, spawns at its spawn and never meets the sea", () => {
  const floor = (x, z) => 0.05 * Math.sin(x * 0.7) * Math.cos(z * 0.5);
  // A corridor 3 m wide along +z, walled both sides.
  const walls = [box(-1.5 - 0.4, 10, 0, 12, 0.4, -1, 3), box(1.5 + 0.4, 10, 0, 12, 0.4, -1, 3)];
  const world = enclosedWorld({ id: "test", ground: floor, spawn: { x: 0, z: 1, heading: 0 } });
  const w = createWalker({ trunks: [], domes: [], blockers: walls }, null, null, world);
  assert.equal(w.cat.x, 0);
  assert.equal(w.cat.z, 1);
  assert.equal(w.cat.y, floor(0, 1));
  assert.equal(w.water(0, 1).level, -Infinity);
  // Run diagonally into a wall: the walls hold, the cat keeps to the floor.
  for (let f = 0; f < 400; f++) {
    w.update(1 / 60, { move: [0.8, 1], run: true, jump: false, held: false }, null);
    assert.ok(Math.abs(w.cat.x) < 1.5, `inside the corridor (${w.cat.x})`);
    assert.ok(Math.abs(w.cat.y - floor(w.cat.x, w.cat.z)) < 1e-9 || w.cat.air > 0);
    assert.equal(w.cat.water, 0);
  }
  assert.ok(w.cat.z > 4, "it went on up the corridor");
  assert.equal(w.surfaceAt(w.cat.x, w.cat.z).on, "ground");
  assert.equal(world.kind(0, 0, false, false), 0);
});
