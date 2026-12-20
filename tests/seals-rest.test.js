import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { createForest } from "../src/forest.js";
import { createWildlife } from "../src/wildlife.js";
import { faunaKinds } from "../src/animal-forms.js";
import { shoreDistance } from "../src/terrain.js";

// A hauled-out seal lies heavy on its rock: the belly along most of the body
// within a few cm of the stone, none of it hanging out past the edge or
// sunk into it. Measured on the posed body (the instance matrix and the
// spine's rear and chest joints, as SEAL_DEFORM bends them), not on the
// fit that placed it.
const water = (x, z) => ({ level: shoreDistance(x, z) < 0 ? 0 : -Infinity });
const BELLY = [-0.62, -0.42, -0.22, -0.02, 0.18]; // model units, the rear two thirds
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function bend(q, pivotZ, angle, w) {
  if (w < 0.001) return q;
  const c = Math.cos(-angle), s = Math.sin(-angle);
  const y = q.y - 0.06, z = q.z - pivotZ;
  const ry = 0.06 + c * y - s * z, rz = pivotZ + s * y + c * z;
  return new THREE.Vector3(q.x, q.y + (ry - q.y) * w, q.z + (rz - q.z) * w);
}

function lying(seed) {
  const land = new THREE.Group();
  land.scale.z = -1;
  const forest = createForest(land, seed);
  const group = new THREE.Group();
  const wild = createWildlife(group, seed, { obstacles: forest.obstacles });
  // The cat 30 m off: near enough that the herd is grown in (it grows out
  // past 110 m), far enough that no seal minds it.
  const rock = wild.seals.rock;
  const pose = { x: rock.x + 30, z: rock.z, y: 0, speed: 0, air: 0, sit: 0, swim: 0 };
  const eye = { x: pose.x, y: 2, z: pose.z };
  let time = 0;
  for (let i = 0; i < 150; i++) {
    time += 1 / 30;
    wild.update({ dt: 1 / 30, time, night: 0, wind: [3, 1], pose, water, eye });
  }
  let mesh = null;
  group.traverse((o) => { if (o.isInstancedMesh && o.material?.userData?.faunaKind === faunaKinds.seal) mesh = o; });
  const out = [];
  const m = new THREE.Matrix4();
  const { surface, seals } = wild.seals;
  const pose4 = mesh.geometry.attributes.pose.array, pose3 = mesh.geometry.attributes.pose3.array;
  for (const s of seals) {
    if (s.state !== "haul") continue;
    mesh.getMatrixAt(s.i, m);
    const gaps = BELLY.map((t) => {
      let q = new THREE.Vector3(0, 0, t);
      q = bend(q, -0.12, pose3[s.i * 4 + 2], smooth(0, 0.4, -t));
      q = bend(q, 0.12, pose4[s.i * 4 + 2], smooth(0, 0.4, t));
      const p = q.applyMatrix4(m);
      const w = 0.17 * s.size, fx = Math.sin(s.heading), fz = Math.cos(s.heading);
      const under = Math.max(surface(p.x, p.z), surface(p.x + fz * w, p.z - fx * w), surface(p.x - fz * w, p.z + fx * w));
      return p.y - under;
    });
    out.push({ i: s.i, gaps });
  }
  return out;
}

for (const seed of [1847, 7, 31]) {
  test(`hauled-out seals lie on their rock (seed ${seed})`, () => {
    const lie = lying(seed);
    assert.ok(lie.length >= 3, `${lie.length} seals hauled out`);
    for (const { i, gaps } of lie) {
      const at = gaps.map((g) => g.toFixed(2)).join(" ");
      assert.ok(gaps.filter((g) => Math.abs(g) <= 0.08).length >= 4, `seal ${i}: belly on the rock along most of the body (gaps ${at})`);
      assert.ok(Math.max(...gaps) <= 0.25, `seal ${i}: nothing hangs out past the rock (gaps ${at})`);
      assert.ok(Math.min(...gaps) >= -0.08, `seal ${i}: not sunk into it (gaps ${at})`);
    }
  });
}
