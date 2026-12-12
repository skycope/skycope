import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { createContactShadow, createDust, createPawPrints } from "../src/cat-ground.js";

test("contact shadow only resamples new strips and follows dynamic surfaces", () => {
  const contact = createContactShadow(new THREE.Group(), {});
  const positions = contact.mesh.geometry.attributes.position;
  let count = 0, height = 0;
  const surface = (x, z) => { count++; return x * 0.3 + z * 0.2 + height; };
  const check = (x, z, dynamic, expected) => {
    count = 0;
    contact.place(x, z, 2.2, surface, dynamic);
    assert.equal(count, expected);
    for (let i = 0; i < positions.count; i++) {
      const target = surface(positions.getX(i), positions.getZ(i)) + 0.003;
      assert.ok(Math.abs(positions.getY(i) - target) < 1e-6);
    }
  };
  check(0, 0, false, 529);
  check(0.01, 0, false, 0);
  check(0.1, 0, false, 23);
  check(0, -0.1, false, 45);
  check(8, 1, false, 529);
  height = 0.2;
  check(8, 1, true, 529);
  height = 0;
  check(8, 1, false, 529);
  contact.dispose();
});

test("prints and spray submit populated slots only", () => {
  const parent = new THREE.Group();
  const prints = createPawPrints(parent);
  assert.equal(prints.mesh.count, 0);
  prints.add({ x: 0, y: 0, z: 0, normal: [0, 1, 0], heading: 0, front: true, side: 1,
    strength: 1, time: 0, speed: 0, soft: 0, wet: 0, rock: false });
  assert.equal(prints.mesh.count, 1);
  const dust = createDust(parent, { grains: 10 });
  for (const [time, count, expected] of [[0, 3, 3], [0.1, 8, 10], [3, 1, 1]]) {
    dust.spray(time, 0, 0, 0, 0, 1, count, 1);
    dust.update(time, 1, 500);
    assert.equal(dust.points.geometry.drawRange.count, expected);
  }
  dust.dispose();
  prints.dispose();
});
