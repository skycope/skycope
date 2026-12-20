// The joined frame's rain (src/joined/rain.js) against the live game's
// (src/precipitation.js), without a GPU:
//  - the drops: same traits, places, culling and streak ends as live's loop
//  - the shelter: a packed column gives live's transmission at any height
//  - the camera: the allocation-free view-projection matches the core's
//  - the shader parses and keeps its bindings
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { resolveShader, reflectSource } from "@vgpu/wgsl/runtime";
import { createPrecipitation } from "../src/precipitation.js";
import { groundHeight } from "../src/terrain.js";
import { buildCameraMatrices } from "../src/core/cameras.js";
import { createViews, VIEW_ORDER } from "../src/joined/views.js";
import { rainTraits, dropAt, rainViewProj, createShelter, packColumn, columnTransmission, RAIN_DROPS } from "../src/joined/rain.js";

const SEED = 1847;

// Live's camera for a joined camera (landscape.js: three world, z mirrored).
function threeCamera(cam) {
  const sinA = Math.sin(cam.azimuth), cosA = Math.cos(cam.azimuth);
  const hx = (sinA + cosA) * Math.SQRT1_2, hz = (cosA - sinA) * Math.SQRT1_2;
  const cp = Math.cos(cam.pitch);
  const c = new THREE.PerspectiveCamera(58, 1.6, 0.05, 230);
  c.position.set(cam.eye[0], cam.eye[1], -cam.eye[2]);
  c.lookAt(c.position.x + hx * cp, c.position.y + Math.sin(cam.pitch), c.position.z - hz * cp);
  c.updateMatrixWorld(true);
  return c;
}

test("drops fall where live's fall, with the same streaks", () => {
  const views = createViews(null);
  const scene = new THREE.Scene();
  const live = createPrecipitation(scene, SEED, {});
  const streaks = scene.children.find((o) => o.isLineSegments);
  const { traits } = rainTraits(SEED);
  const wind = [-7.5, 13];
  const rain = 8;
  let clock = 0, drift = [0, 0], compared = 0;
  const forward = new THREE.Vector3();
  const wrap = (v, r) => ((v % r) + r) % r;
  for (const name of ["storm", "forest", "shore"]) {
    const cam = views[name];
    const camera = threeCamera(cam);
    for (let frame = 0; frame < 5; frame++) {
      const dt = 1 / 60 + frame * 0.013;
      live.update({ dt, rain, wind, camera, brightness: 1 });
      clock += Math.min(0.1, dt);
      drift = [wrap(drift[0] + wind[0] * Math.min(0.1, dt) * 0.45, 18), wrap(drift[1] + wind[1] * Math.min(0.1, dt) * 0.45, 18)];
      camera.getWorldDirection(forward);
      const s = { origin: cam.eye, clock, drift, wind, rain };
      const ours = [];
      for (let i = 0; i < RAIN_DROPS; i++) {
        const d = dropAt(traits, i, s, groundHeight, () => 1);
        if (!d) continue;
        const [dx, dy, dz] = [d.head[0] - cam.eye[0], d.head[1] - cam.eye[1], d.head[2] - cam.eye[2]];
        if (dx * forward.x - dz * forward.z + dy * forward.y < -0.35) continue; // live's behind-the-eye cull
        ours.push(d);
      }
      const p = streaks.geometry.attributes.position.array;
      const n = streaks.geometry.drawRange.count / 2;
      assert.equal(ours.length, n, `${name} frame ${frame}: ${ours.length} drops, live ${n}`);
      for (let k = 0; k < n; k++) {
        const d = ours[k];
        const want = [p[k * 6], p[k * 6 + 1], -p[k * 6 + 2], p[k * 6 + 3], p[k * 6 + 4], -p[k * 6 + 5]];
        const got = [...d.head, ...d.tail];
        for (let c = 0; c < 6; c++) assert.ok(Math.abs(want[c] - got[c]) < 2e-4, `${name} drop ${k}: ${got} vs ${want}`);
        compared++;
      }
    }
  }
  assert.ok(compared > 1000, `only ${compared} drops compared`);
  live.dispose();
});

test("a packed column shelters as live's covers do", () => {
  // Synthetic crowns and a boulder over a 6 x 6 m patch.
  const crowns = new Map();
  const add = (c) => { const k = `${Math.floor(c.x / 8)},${Math.floor(c.z / 8)}`; if (!crowns.has(k)) crowns.set(k, []); crowns.get(k).push(c); };
  add({ x: 20.3, y: 6, z: 30.1, r: 2.6 });
  add({ x: 21.8, y: 3.5, z: 31.4, r: 1.4 });
  add({ x: 19.1, y: 9, z: 29.2, r: 3.1 });
  add({ x: 22.5, y: 4.2, z: 28.7, r: 1.9 });
  add({ x: 20.9, y: 7.7, z: 30.6, r: 2.2 });
  const heights = new Float32Array(16).fill(NaN);
  heights[5] = 2.1; heights[6] = 2.4;
  const domes = [{ x0: 20, z0: 30, cell: 0.5, nx: 4, nz: 4, heights }];
  const wind = [-7, 12];
  const coversAt = createShelter({ crowns, domes });
  // Live's sampleShelter, its column first asked at the column's centre.
  const scene = new THREE.Scene();
  const live = createPrecipitation(scene, SEED, { habitat: { crowns }, obstacles: { domes } });
  const out = new Float32Array(12);
  let tested = 0;
  for (let cx = 17; cx < 25; cx++) for (let cz = 27; cz < 34; cz++) {
    const x = cx + 0.5, z = cz + 0.5;
    packColumn(coversAt(x, z, wind, []), out, 0);
    for (let y = -1; y < 14; y += 0.37) {
      const want = live.sampleShelter(x, z, y, wind);
      const covers = coversAt(x, z, wind, []);
      const got = columnTransmission(out, 0, y);
      if (covers.length <= 4) assert.ok(Math.abs(got - want) < 1e-6, `(${x}, ${z}, ${y}): ${got} vs ${want}`);
      else assert.ok(got <= want + 1e-6, `(${x}, ${z}, ${y}): ${got} past live's ${want}`);
      tested++;
    }
  }
  assert.ok(tested > 100);
  live.dispose();
});

test("the rain's view-projection is the core's, unjittered", () => {
  const views = createViews(null);
  const out = new Float32Array(16);
  for (const name of VIEW_ORDER) {
    const cam = views[name];
    const want = buildCameraMatrices(cam, 1246, 779).viewProjUnjittered;
    rainViewProj(cam, 1246 / 779, out);
    for (let i = 0; i < 16; i++) assert.ok(Math.abs(out[i] - want[i]) < 1e-5 * Math.max(1, Math.abs(want[i])), `${name}[${i}]: ${out[i]} vs ${want[i]}`);
  }
});

test("the rain shader parses, with its five bindings", async () => {
  const { wgsl } = await resolveShader({ entry: fileURLToPath(new URL("../src/joined/shaders/rain.wgsl", import.meta.url)), validate: "off" });
  const info = reflectSource(wgsl);
  const names = JSON.stringify(info);
  for (const k of ["vs_rain", "fs_rain", "traits", "columns", "splashes", "depthTex"]) assert.ok(names.includes(k), `missing ${k}`);
});
