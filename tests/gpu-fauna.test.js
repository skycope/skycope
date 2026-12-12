import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { animalMesh, animalMaterial, faunaKinds, formGeometry, placeInstance } from "../src/animal-forms.js";
import { createFauna } from "../src/fauna.js";
import { packFaunaInstance, packFaunaVertex } from "../src/gpu-fauna.js";
import { penguinGeometry } from "../src/penguins.js";
import { sealGeometry } from "../src/seals.js";
import { whaleGeometry } from "../src/whale.js";
import { tortoiseGeometry, oystercatcherGeometry } from "../src/shore-life.js";

test("the native skin keeps markings and joint weights at both animal detail levels", () => {
  const species = {
    penguin: penguinGeometry, seal: sealGeometry, whale: whaleGeometry,
    tortoise: tortoiseGeometry, oystercatcher: oystercatcherGeometry,
  };
  const stream = new Float32Array(20);
  for (const [name, build] of Object.entries(species)) {
    const material = animalMaterial({ name });
    assert.equal(material.userData.faunaKind, faunaKinds[name]);
    for (const coarse of [undefined, 260]) {
      const body = formGeometry(name, { light: true, coarse }, build);
      const a = body.attributes;
      const seen = new Set();
      for (let i = 0; i < a.position.count; i++) {
        packFaunaVertex(a, i, stream, 0);
        for (let c = 0; c < 4; c++) {
          assert.equal(stream[12 + c], a.part.getComponent(i, c));
          assert.equal(stream[16 + c], a.tags.getComponent(i, c));
          if (stream[16 + c] > 0.5) seen.add(c);
        }
        assert.ok(stream.every(Number.isFinite));
      }
      if (name === "penguin") assert.deepEqual([...seen].sort(), [0, 1, 2, 3], "bill, feet, flippers and eyes");
      body.dispose();
    }
    material.dispose();
  }
});

test("the wetness and waterline share only the spare matrix row and all seal poses fit", () => {
  const { mesh, attrs } = animalMesh(new THREE.Group(), new THREE.BufferGeometry(),
    animalMaterial({ name: "seal" }), 2, { pose: 4, pose2: 4, pose3: 4 });
  placeInstance(mesh, 1, 8, 2, 17, 0.51, 0.12, 0.08, 1.4);
  const data = new Float32Array(56);
  data.set(mesh.instanceMatrix.array.subarray(16), 28);
  attrs.wet.setX(1, 0.5);
  attrs.waterline.setX(1, -0.125);
  attrs.pose.setXYZW(1, 1, 2, 3, 4);
  attrs.pose2.setXYZW(1, 5, 6, 7, 8);
  attrs.pose3.setXYZW(1, 9, 10, 11, 12);
  packFaunaInstance(mesh, 1, data, 28);
  assert.ok(data.subarray(0, 28).every(x => x === 0));
  for (let i = 0; i < 16; i++) {
    assert.equal(data[28 + i], i === 3 ? 0.5 : i === 7 ? -0.125 : mesh.instanceMatrix.array[16 + i]);
  }
  assert.deepEqual([...data.slice(44)], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
});

test("the seabirds carry the signed wing span and per-bird beat, independent of the dolphin pod", () => {
  const group = new THREE.Group();
  const wildlife = createFauna(group, 1847);
  wildlife.update(45, [3, 1], 0);
  const flocks = group.children.filter(o => o.material.userData.faunaKind === faunaKinds.flock);
  assert.equal(flocks.length, 2);
  const stream = new Float32Array(28);
  const rates = [];
  for (const mesh of flocks) {
    const a = mesh.geometry.attributes;
    const spans = new Set();
    for (let i = 0; i < a.position.count; i++) {
      packFaunaVertex(a, i, stream, 0);
      spans.add(stream[12]);
    }
    assert.ok(spans.has(-0.5) && spans.has(0) && spans.has(0.5));
    packFaunaInstance(mesh, 2, stream, 0);
    assert.equal(stream[16], a.flapping.getX(2));
    assert.equal(stream[17], a.phase.getX(2));
    rates.push(stream[18]);
  }
  assert.deepEqual(rates.sort(), [13, 20]);
  wildlife.dispose();
});
