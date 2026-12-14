import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { packInstances, packVertices, createInstanceWriter } from "../src/gpu-world.js";
import { prepareNoise, noiseData, rngFrom } from "../src/sound/core.js";

test("instance stream updates only dirty rows and preserves the coast transform", () => {
  const geo = new THREE.BoxGeometry();
  const mesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial(), 3);
  mesh.setMatrixAt(1, new THREE.Matrix4().makeTranslation(8, 3, -7));
  mesh.setColorAt(1, new THREE.Color(0.5, 1, 0.25));
  const data = new Float32Array(3 * 28);
  packInstances(mesh, data, 1, 2);
  assert.deepEqual([...data.slice(40, 48)], [8, 3, -7, 1, 0.5, 1, 0.25, 3]);
  assert.ok(data.slice(0, 28).every(x => x === 0));
  assert.ok(data.slice(56).every(x => x === 0));
});

test("uncoloured geometry preserves its base material and normals", () => {
  const geo = new THREE.PlaneGeometry();
  const data = packVertices(geo, 0);
  assert.equal(data.length, geo.attributes.position.count * 20);
  assert.deepEqual([...data.slice(4, 7)], [0, 0, 1]);
  assert.deepEqual([...data.slice(8, 12)], [1, 1, 1, 1]);
});

test("preparing sound before input preserves noise samples and random sequence", () => {
  const noise = prepareNoise(1847, 48000);
  const rng = rngFrom(1847);
  for (const name of ["white", "pink", "brown"]) {
    assert.deepEqual(noise.channels[name], noiseData(name, 96000, rng));
  }
  assert.equal(noise.random(), rng());
});

test("shared instance staging preserves dirty offsets and clears stale lanes", () => {
  let previous;
  const write = createInstanceWriter({
    writeBuffer(mesh, offset, data, start, size) {
      if (previous) assert.equal(data, previous);
      previous = data;
      const expected = new Float32Array(4*28);
      packInstances(mesh, expected, 1, 3);
      assert.equal(offset, 28*4);
      assert.deepEqual(data.slice(start, start+size), expected.slice(28, 84));
    }
  });
  const g = new THREE.BoxGeometry();
  const m = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial(), 4);
  m.setMatrixAt(2, new THREE.Matrix4().makeTranslation(9, 2, -7));
  const attr = n => new THREE.InstancedBufferAttribute(new Float32Array(n*4).fill(7), n);
  g.setAttribute("lodFade", attr(4));
  write(m, m, 1, 3);
  m.material.userData.faunaKind = "bird";
  g.setAttribute("flapping", attr(1));
  g.setAttribute("phase", attr(1));
  m.material.userData.flapRate = 2;
  write(m, m, 1, 3);
  for (const key of ["ringA","ringB","ringTint"]) g.setAttribute(key, attr(4));
  write(m, m, 1, 3);
});
