import { test } from "node:test";
import assert from "node:assert/strict";
import { createMagicLight, MAGIC_LIGHT_FLOATS } from "../src/joined/magic-light.js";
import { createMagicLife } from "../src/joined/magic-life.js";
import { createMagic } from "../src/magic.js";
import { WAKE_LIGHT, wakingAt, waveAt, createWaking } from "../src/waking.js";
import { PRINT_MAGIC } from "../src/cat-ground.js";
import { FRAME_UNIFORM_FLOATS, MAGIC_LIGHT_FLOATS as CORE_FLOATS } from "../src/core/renderer.js";
import { buildIslandCoreData } from "../src/core/pack.js";
import { createWalker } from "../src/walker.js";

const CEL = { scene: 2.5, sunAltitude: -30, latitude: -0.59 };

test("magic block fits the core's frame uniforms (common.wgsl MagicLight)", () => {
  assert.equal(MAGIC_LIGHT_FLOATS, CORE_FLOATS);
  assert.equal(FRAME_UNIFORM_FLOATS, 320 + MAGIC_LIGHT_FLOATS + 4);
  assert.equal((FRAME_UNIFORM_FLOATS * 4) % 16, 0);
});

test("every gift asleep: the block's gate is off and nothing else is lit", () => {
  const light = createMagicLight({ beacon: { x: 1, y: 15, z: 2 } });
  const magic = createMagic();
  magic.update(1 / 60, 1);
  const s = light.update({ magic, time: 1, dt: 1 / 60, night: 1, pose: { x: 0, y: 0, z: 0, heading: 0 } });
  assert.equal(s.on, false);
  assert.equal(light.block[0], 0);
  for (let i = 4; i < MAGIC_LIGHT_FLOATS; i++) assert.equal(light.block[i], 0, `float ${i}`);
});

test("a waking packs live's curves: front, wave and the print flash", () => {
  const light = createMagicLight();
  const magic = createMagic();
  magic.wake("tideglow");
  const age = 1.2;
  magic.waking = createWaking("tideglow", [10, 1, 20], { age, frozen: true });
  magic.update(0, 0, 0);
  const pose = { x: 10 + 6, y: 1, z: 20, heading: 0 };
  light.update({ magic, time: 0, dt: 0, night: 1, pose });
  const b = light.block;
  const w = wakingAt(age, WAKE_LIGHT.tideglow, 1);
  const v = waveAt(age, WAKE_LIGHT.tideglow, 1);
  assert.equal(b[0], 1);
  assert.deepEqual([b[48], b[49], b[50]], [10, 1, -20]); // Three world: z negated
  assert.ok(Math.abs(b[52] - w.radius) < 1e-4 && Math.abs(b[68] - v.radius) < 1e-4);
  assert.ok(Math.abs(b[71] - v.strength) < 1e-4);
  assert.ok(PRINT_MAGIC.level.value > 0.1, "the tideglow answers in the prints");
  assert.deepEqual(light.motion.wakeSource.slice(0, 3), [10, 1, -20]);
});

test("the lighthouse catches and its beams turn; the lamp glass lights", () => {
  const light = createMagicLight({ beacon: { x: 100, y: 15, z: 50 }, lamps: [{ x: 3, y: 1, z: 3, colour: [1, 0.6, 0.3], reach: 3, power: 0.8 }] });
  const magic = createMagic({ force: ["lamp"] });
  let s;
  for (let i = 0; i < 120; i++) { magic.update(1 / 60, i / 60); s = light.update({ magic, time: i / 60, dt: 1 / 60, night: 1, pose: { x: 3, y: 1, z: 4, heading: 0 } }); }
  assert.ok(s.lamp.lit > 0.9 && light.block[39] > 0.5, "lamp strength");
  assert.ok(light.block[84] > 0, "glass");
  assert.ok(light.block[32] > 0, "nearest lamp's pool in slot 3");
});

test("the story runs on the joined walker: the star falls by the home lantern and leads", () => {
  const packed = buildIslandCoreData(1847, { milkwood: true, grownShoots: true });
  const L = packed.props.lights;
  assert.ok(packed.props.places.some((p) => p.id === "home"), "home lantern packed as a place");
  assert.ok(packed.obstacles.trunks.some((t) => Math.hypot(t.x - L.home.site.x, t.z - L.home.site.z) < 0.01), "its post is solid");
  const walker = createWalker(packed.obstacles);
  let t = 0;
  const life = createMagicLife({ seed: 1847, walker, obstacles: packed.obstacles, lights: L, now: () => t });
  let lead = false;
  for (let i = 0; i < 60 * 16 && !lead; i++) {
    t += 1 / 60;
    life.update(1 / 60, 1 / 60, { time: t, celestial: CEL, night: 1, pixelAngle: 0.001 });
    lead = life.journey.mind?.mode === "lead";
  }
  assert.ok(lead, "the wisp leads");
  const p = life.magic.wisp.position;
  assert.ok(Math.hypot(p[0] - L.home.lamp.x, p[2] - L.home.lamp.z) < 8, "near the home lantern");
  assert.ok(life.light.block[0] === 1 && life.light.block[31] > 0, "the wisp's light on the land");
});
