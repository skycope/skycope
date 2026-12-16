import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { init } from "vgpu/node";
import { createForest } from "../src/forest.js";
import { packForestScene, buildIslandCoreData, INSTANCE_DATA_BYTES } from "../src/core/pack.js";
import { createCameras } from "../src/core/cameras.js";
import { evaluateLighting } from "../src/core/lighting.js";
import { loadNodeShaders } from "../src/core/shaders-node.js";
import { createCoreRenderer, DEFAULT_SWITCHES, defaultMotionState } from "../src/core/renderer.js";

test("real island seed 1847 packs exact plant positions and renders all 4 benchmark cameras on GPU", async () => {
  // 1. Build real forest and verify compact TRS encoding matches source matrices!
  const land = new THREE.Group();
  const forest = createForest(land, 1847, {});
  const packed = packForestScene(land, forest, 1847);

  assert.ok(packed.counts.totalInstances > 150000, `expected >150k instances, got ${packed.counts.totalInstances}`);
  assert.ok(packed.counts.terrainTriangles > 80000, `expected >80k terrain tris, got ${packed.counts.terrainTriangles}`);
  assert.ok(packed.geoCount > 40 && packed.geoCount <= 80, `unexpected geo count ${packed.geoCount}`);

  // Verify packed TRS (f32 pos, f32 scale, snorm16x4 quat) matches Three.js
  // source instance matrices across sampled rows of rocks and plants!
  const dataF32 = new Float32Array(packed.instanceData.buffer);
  const dataU32 = new Uint32Array(packed.instanceData.buffer);
  const srcMat = new THREE.Matrix4();
  const recMat = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();

  // Reconstruct rocks then plants in exact pack order and spot-check every 97th instance.
  let cursor = 0;
  let checked = 0;
  let maxMatErr = 0;
  const setsByOrder = [
    ...packed.setsMeta.filter((x) => x.isRock),
    ...packed.setsMeta.filter((x) => !x.isRock),
  ];
  // Group source lodChunks by set label to match pack order.
  const chunksBySet = new Map();
  for (const ch of land.userData.lodChunks) {
    const key = ch.levels.set;
    if (!chunksBySet.has(key)) chunksBySet.set(key, []);
    chunksBySet.get(key).push(ch);
  }
  for (const setMeta of setsByOrder) {
    for (const ch of chunksBySet.get(setMeta.name) ?? []) {
      const mData = ch.fields.find((f) => f.name === "matrix").data;
      for (let i = 0; i < ch.count; i++) {
        const id = cursor++;
        if (id % 97 !== 0) continue;
        srcMat.fromArray(mData, i * 16);
        const o = id * (INSTANCE_DATA_BYTES / 4);
        p.set(dataF32[o], dataF32[o + 1], dataF32[o + 2]);
        s.set(dataF32[o + 4], dataF32[o + 5], dataF32[o + 6]);
        const qxy = dataU32[o + 7], qzw = dataU32[o + 8];
        const s16 = (v) => Math.max(-1, ((v << 16) >> 16) / 32767);
        q.set(s16(qxy), s16(qxy >>> 16), s16(qzw), s16(qzw >>> 16)).normalize();
        recMat.compose(p, q, s);
        for (let k = 0; k < 16; k++) {
          maxMatErr = Math.max(maxMatErr, Math.abs(srcMat.elements[k] - recMat.elements[k]));
        }
        checked++;
      }
    }
  }
  assert.equal(cursor, packed.counts.totalInstances, "pack cursor matches total instances");
  assert.ok(checked > 1500 && maxMatErr < 2e-3, `packed TRS max matrix error ${maxMatErr} over ${checked} sampled rows`);

  // Dispose temporary Three.js scene before starting GPU work.
  land.traverse((o) => { o.geometry?.dispose(); o.material?.dispose?.(); });
  land.clear();

  // 2. Run real GPU CoreRenderer across all 4 benchmark cameras (forest, storm, shore, seaback).
  const gpu = await init();
  const device = gpu.gpu;
  const errors = [];
  const unsub = gpu.onError((e) => errors.push(e));
  try {
    const shaders = await loadNodeShaders();
    const renderer = createCoreRenderer(device, packed, shaders, { presentationFormat: "rgba8unorm" });
    const W = 256, H = 160;
    renderer.resize(W, H);
    const cameras = createCameras(packed.obstacles);

    const report = {};
    for (const camName of ["forest", "storm", "shore", "seaback"]) {
      const cam = cameras[camName];
      const lighting = evaluateLighting({ minutes: cam.minutes, weatherName: cam.weather });
      const motion = {
        ...defaultMotionState(),
        breezeStrength: lighting.breezeStrength,
        breezeDir: lighting.breezeDir,
        breezeTime: 2.0,
        gustTravel: 8.0,
        windOn: 1,
      };
      renderer.resetHistory();
      // Render 2 frames (t=2.0, t=2.05) with full 1101p LOD scale (matching Q0 land target).
      renderer.render({ camera: cam, lighting, motion, switches: DEFAULT_SWITCHES, lodReferenceHeight: 1101 });
      motion.breezeTime += 0.05;
      motion.gustTravel += 0.05 * (2 + lighting.breezeStrength * 3);
      renderer.render({ camera: cam, lighting, motion, switches: DEFAULT_SWITCHES, lodReferenceHeight: 1101 });
      const stats = await renderer.readStats();
      report[camName] = stats;

      // Sanity assertions per camera:
      assert.ok(stats.afterOcclusion.instances > 500, `${camName}: expected >500 visible instances`);
      assert.ok(
        stats.afterOcclusion.instances < stats.total.instances,
        `${camName}: culling must reduce instances (${stats.afterOcclusion.instances} vs ${stats.total.instances})`,
      );
      assert.ok(
        stats.afterOcclusion.triangles < stats.total.trianglesLod0 * 0.5,
        `${camName}: frustum+LOD+Hi-Z must cut plant triangles >50%`,
      );
      // Dither split must keep the vast majority of non-cutout geometry opaque (zero discard)!
      const nonCutout = stats.bins.opaqueInstances + stats.bins.ditherInstances;
      const opaqueShare = stats.bins.opaqueInstances / Math.max(1, nonCutout);
      assert.ok(
        opaqueShare > 0.6, // about a third of rows sit in a level or lens fade band (measured 66-78%)
        `${camName}: expected >60% opaque non-discard instances, got ${(opaqueShare * 100).toFixed(1)}%`,
      );
      assert.ok(stats.tiles.totalDispatched > 0, `${camName}: expected non-zero classified tiles`);
      // Every visible plant row fits the deform cache, so nothing falls back.
      assert.equal(stats.bins.cacheOverflowRows, 0, `${camName}: deform cache overflowed`);
      assert.ok(stats.bins.cacheRows > 0 && stats.bins.cacheVerts > 0, `${camName}: deform cache unused`);
      console.log(`${camName}: ${stats.bins.cacheRows} cached rows, ${stats.bins.cacheVerts} cached vertices`);
    }

    // Verify Hi-Z occlusion specifically removes hidden geometry on forest view!
    const forestCam = cameras.forest;
    const forestLight = evaluateLighting({ minutes: forestCam.minutes, weatherName: forestCam.weather });
    renderer.render({ camera: forestCam, lighting: forestLight, switches: { ...DEFAULT_SWITCHES, occlusion: false }, lodReferenceHeight: 1101 });
    const forestNoOcc = await renderer.readStats();
    assert.ok(
      report.forest.afterOcclusion.instances <= forestNoOcc.afterOcclusion.instances,
      "Hi-Z must never increase instance count",
    );

    // Check memory report at full desktop 1762x1101 resolution for CORE-NOTES accuracy.
    renderer.resize(1762, 1101);
    const mem = renderer.memoryReport();
    assert.ok(mem.staticBytes > 10_000_000 && mem.staticBytes < 120_000_000, `unexpected static VRAM ${mem.staticBytes}`);

    await renderer.sync();
    await gpu.settled();
    assert.equal(errors.length, 0, `WebGPU errors: ${errors.map((e) => e.message).join("; ")}`);
    renderer.dispose();
  } finally {
    unsub();
    gpu.dispose();
  }
});

test("any other seed (42) builds and packs cleanly", () => {
  const packed = buildIslandCoreData(42);
  assert.equal(packed.seed, 42);
  assert.ok(packed.counts.totalInstances > 100000);
  assert.ok(packed.counts.terrainTriangles > 80000);
  assert.ok(packed.totalSliceCap <= 2097150);
});
