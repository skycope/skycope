import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { init } from "vgpu/node";
import { createLodChunk, levelStart, fadeWidth } from "../src/instance-lod.js";
import { buildCameraMatrices } from "../src/core/cameras.js";
import { evaluateLighting } from "../src/core/lighting.js";
import { packForestScene, fromF16 } from "../src/core/pack.js";
import { loadNodeShaders } from "../src/core/shaders-node.js";
import { createCoreRenderer, DEFAULT_SWITCHES, defaultMotionState } from "../src/core/renderer.js";
import { createShadowCache, shadowAnchor, sunMatrix, SHADOW_SIZE, SHADOW_SLICES } from "../src/core/shadow.js";

const unit = (...xyz) => new THREE.Vector3(...xyz).normalize().toArray();
const project = (matrix, point) => new THREE.Vector3(...point).applyMatrix4(new THREE.Matrix4().fromArray(matrix));
const camera = { cat: [0, 0, 0], eye: [0, 9, 0], azimuth: -Math.PI / 4, pitch: -Math.PI / 2 };

test("walking translates a fixed caster by whole texels and leaves sun rays parallel to depth", () => {
  for (const sun of [unit(-3, 4, 5), unit(1, 0.03, -2), [0, 1, 0]]) {
    const a = sunMatrix(sun, 70, 40);
    const b = sunMatrix(sun, 80, 30);
    const p = [73.142, 4.54, 49.8];
    const first = project(a, p);
    const next = project(b, p);
    const caster = project(a, [p[0] + sun[0] * 8, p[1] + sun[1] * 8, p[2] - sun[2] * 8]);
    for (const axis of ["x", "y"]) {
      const step = (next[axis] - first[axis]) * SHADOW_SIZE / 2;
      assert.ok(Math.abs(step - Math.round(step)) < 1e-5);
      assert.ok(Math.abs(caster[axis] - first[axis]) < 1e-6);
    }
    assert.ok(caster.z < first.z);
    const center = project(b, [80, 0, 30]);
    assert.ok(Math.max(Math.abs(center.x), Math.abs(center.y)) <= 1.001 / SHADOW_SIZE);
  }
});

test("anchor hysteresis and slow sun motion hold a complete projection, a teleport replaces an unfinished job", () => {
  const cache = createShadowCache();
  const first = cache.update(camera, unit(0, 1, 1), true);
  const move = x => ({ ...camera, cat: [x, 0, 0] });
  for (const x of [5, 6, 4, 8.9]) {
    const state = cache.update(move(x), unit(0.001, 1, 1), true);
    assert.equal(state.draw, null);
    assert.equal(state.front, first.front);
  }
  const pending = cache.update(move(10), unit(0, 1, 1), true);
  assert.equal(pending.front, first.front);
  assert.ok(pending.draw.first);
  const jump = cache.update(move(60), unit(0, 1, 1), true);
  assert.equal(jump.front, jump.draw.map);
  assert.equal(jump.front.x, 60);
  assert.equal(jump.previous, null);
  assert.equal(cache.update(move(60), unit(0, 1, 1), true).draw, null);
});

const rocks = [[0, 3, 8], [14, 3, 14], [50, 3, 0]];
const leaves = [[-3, 2, 2], [3, 2, 8], [-18, 2, 2], [48, 2, 10]];

// All these casters are above the eye and lie on sun rays from the
// visible ground strip x = 3.8. Span several workgroups and both LODs.
const crowns = Array.from({ length: 137 }, (_, i) => {
  const y = 11 + (i * 73 % 137) / 5;
  return [3.8, y, y + i / 20 - 3];
});

function scene() {
  const land = new THREE.Group();
  land.userData.lodChunks = [];
  const ground = new THREE.PlaneGeometry(24, 24, 8, 8).rotateX(-Math.PI / 2);
  for (const [name, size] of [["color", 3], ["groundMask", 4], ["groundMask2", 3]]) {
    ground.setAttribute(name, new THREE.Float32BufferAttribute(new Float32Array(81 * size).fill(0.5), size));
  }
  land.add(new THREE.Mesh(ground, new THREE.MeshBasicMaterial({ name: "ground" })));

  function add(name, points, geometry, map = null) {
    geometry.computeBoundingSphere();
    const matrix = new Float32Array(points.length * 16);
    points.forEach((p, i) => new THREE.Matrix4().makeTranslation(...p).toArray(matrix, 16 * i));
    const levels = [{ geometry, grow: 1, px: Infinity }];
    if (name === "shoots") levels.push({ geometry: new THREE.PlaneGeometry(0.4, 0.4).rotateX(-Math.PI / 2), grow: 1.1, px: 20 });
    const chunk = createLodChunk({
      positions: Float32Array.from(points.flat()),
      radii: new Float32Array(points.length).fill(geometry.boundingSphere.radius),
      kept: new Uint8Array(points.length).fill((1 << levels.length) - 1),
      fields: [{ name: "matrix", size: 16, data: matrix }],
      levels,
    });
    const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshBasicMaterial({ name, map }), points.length);
    mesh.castShadow = true;
    chunk.meshes = [mesh];
    land.add(mesh);
    land.userData.lodChunks.push(chunk);
  }
  add("rock", rocks, new THREE.BoxGeometry(2, 6, 2));
  const rgba = new Uint8Array(8 * 8 * 4).fill(255);
  for (let i = 0; i < 64; i++) if (i % 8 < 4) rgba[i * 4 + 3] = 0;
  add("shrubs", leaves, new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), new THREE.DataTexture(rgba, 8, 8));
  add("shoots", crowns, new THREE.BoxGeometry(0.4, 0.4, 0.4));
  return packForestScene(land, {}, 1);
}

const W = 192;
async function read(device, size, encode) {
  const buf = device.createBuffer({ size, usage: 8 | 1 });
  const enc = device.createCommandEncoder();
  encode(enc, buf);
  device.queue.submit([enc.finish()]);
  await buf.mapAsync(1);
  const data = buf.getMappedRange().slice(0);
  buf.unmap();
  buf.destroy();
  return data;
}

test("GPU sun rows, offscreen shadow, alpha holes, cache and sliced swap match independent references", async () => {
  const packed = scene();
  const gpu = await init();
  const device = gpu.gpu;
  const errors = [];
  const unsub = gpu.onError(e => errors.push(e.message));
  try {
    const renderer = createCoreRenderer(device, packed, await loadNodeShaders(), { passTimers: false });
    renderer.resize(W, W);
    const sun = unit(0, 1, -1);
    const lighting = { ...evaluateLighting({ minutes: 750, weatherName: "clear" }), sunWorld: sun, sunColor: [3, 3, 3] };
    const switches = { ...DEFAULT_SWITCHES, skySH: false, fog: false, wind: false, present: false, groundScrub: false }; // painted scrub throws its own shade
    const render = () => renderer.render({ camera, lighting, switches, lodScale: 1 });
    const image = async () => new Uint16Array(await read(device, W * W * 8, (enc, buffer) =>
      enc.copyTextureToBuffer({ texture: renderer.textures.hdrTex }, { buffer, bytesPerRow: W * 8 }, [W, W])));
    const eye = buildCameraMatrices(camera, W, W).viewProj;
    const red = (pixels, x, z) => {
      const ndc = project(eye, [x, 0, z]);
      const col = Math.floor((1 + ndc.x) * W / 2);
      const row = Math.floor((1 - ndc.y) * W / 2);
      return fromF16(pixels[(row * W + col) * 4]);
    };
    render();
    const first = await renderer.readStats();
    const { shadowRowsBuf, shadowDrawBuf } = renderer.buffers;
    const words = async buf => new Uint32Array(await read(device, buf.size, (enc, dest) =>
      enc.copyBufferToBuffer(buf, 0, dest, 0, buf.size)));
    const draws = await words(shadowDrawBuf);
    const rows = await words(shadowRowsBuf);
    const actual = [];
    for (const geo of packed.geoList) {
      const count = draws[geo.opaqueDrawIdx * 4] / geo.indexCount;
      actual.push(...rows.slice(geo.sliceStart, geo.sliceStart + count));
    }
    // At 45 degrees with zero X, light-plane coordinates are x and
    // (z - anchor.z - y) / sqrt(2). No sphere straddles an edge here.
    const center = shadowAnchor(camera);
    const expected = [...rocks, ...leaves].flatMap(([x, y, z], id) =>
      Math.abs(x - center.x) < 32 && Math.abs(z - center.z - y) < 32 * Math.SQRT2 ? [id] : []);
    const radius = Math.sqrt(3) * 0.2;
    const start = levelStart(packed.setsMeta.find(s => s.name === "shoots").levels, 1, radius);
    crowns.forEach(([x, y, z], i) => {
      const edge = Math.hypot(x, y - camera.eye[1], z) - radius;
      const level = edge > start - fadeWidth(start) / 2 ? 1 : 0;
      expected.push((level << 24) | (i + rocks.length + leaves.length));
    });
    const ascending = (a, b) => a - b;
    assert.deepEqual(actual.sort(ascending), expected.sort(ascending));
    assert.equal(first.shadow.rows, expected.length);
    assert.equal(first.bins.rockVisibleInstances, 0);
    const lit = await image();
    assert.ok(red(lit, 0, 2) < 0.01, "sun ray intersects the offscreen rock");
    assert.ok(red(lit, 2, 2) > 0.1, "sun ray misses the rock");
    assert.ok(red(lit, -3.5, 0) > 0.1, "through the alpha hole");
    assert.ok(red(lit, -2.5, 0) < 0.01, "behind the opaque half");
    render();
    assert.equal((await renderer.readStats()).shadow.slice, null);
    switches.shadowHook = false;
    render();
    assert.ok(red(await image(), 0, 2) > 0.1);
    switches.shadowHook = true;

    // The light moves enough to shift the rock edge several pixels.
    lighting.sunWorld = unit(0.04, 1, -1);
    let held, rowsDrawn = 0, triangles = 0;
    for (let i = 1; i <= SHADOW_SLICES; i++) {
      render();
      const { shadow } = await renderer.readStats();
      assert.equal(shadow.slice, i);
      rowsDrawn += shadow.rows;
      triangles += shadow.triangles;
      if (i < SHADOW_SLICES) {
        assert.equal(shadow.layer, first.shadow.layer);
        const current = await image();
        held ??= current;
        assert.deepEqual(current, held);
        assert.ok(red(current, 0, 2) < 0.01);
      } else {
        assert.notEqual(shadow.layer, first.shadow.layer);
        assert.deepEqual({ rows: rowsDrawn, triangles }, shadow.refresh);
      }
    }
    const blended = await image();
    for (let i = 0; i < 5; i++) render();
    const finished = await image();
    assert.ok(finished.some((v, i) => i % 4 === 0 && Math.abs(fromF16(v) - fromF16(held[i])) > 0.1));
    for (let i = 0; i < finished.length; i += 4) {
      const v = fromF16(blended[i]);
      assert.ok(Math.abs(v - (0.75 * fromF16(held[i]) + 0.25 * fromF16(finished[i]))) < 0.002);
    }
    // A fresh one-pass render of exactly the same geometry must agree.
    renderer.render({ camera, lighting: { ...lighting, sunWorld: unit(1, 1, 0) }, switches, lodScale: 1 });
    render();
    assert.equal((await renderer.readStats()).shadow.slice, 0);
    assert.deepEqual(await image(), finished);
    // The shallow sun makes adjacent terrain texels differ by much more
    // than the constant depth bias. A clear strip should still be fully lit.
    lighting.sunWorld = unit(0, 0.15, -1);
    render();
    const grazing = await image();
    switches.shadowHook = false;
    render();
    const clear = await image();
    for (let i = -80; i <= 80; i++) {
      const ratio = red(grazing, 1.6, i / 20) / red(clear, 1.6, i / 20);
      assert.ok(ratio > 0.99, `terrain shadowed itself at z=${i / 20}: ${ratio}`);
    }
    // Refresh in a gale, changing the clock on every slice after the first.
    // With the eye back at t=0 it must match the original single draw.
    switches.shadowHook = switches.wind = true;
    lighting.sunWorld = sun;
    const windy = breezeTime => renderer.render({
      camera, lighting, switches, lodScale: 1,
      motion: { ...defaultMotionState(), breezeTime, breezeStrength: 1.5, gustTravel: breezeTime * 6 },
    });
    windy(0);
    const frozen = await image();
    const frames = renderer.requestShadowRefresh();
    for (let i = 0; i < frames; i++) windy(i);
    windy(0);
    assert.deepEqual(await image(), frozen);
    await gpu.settled();
    assert.deepEqual(errors, []);
    renderer.dispose();
  } finally {
    unsub();
    gpu.dispose();
  }
});
