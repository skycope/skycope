// The near-ground carpet in the core (src/core/cover.js): the GPU's cell hash
// against the game's, and the clumps the GPU places against near-ground.js's
// own nearCell for the same windows.
import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { coverHashGpu, coverHashLive, coverWindows, COVER_INSTANCE_BYTES } from "../src/core/cover.js";

const wrapErr = (a, b) => { const d = Math.abs(a - b); return Math.min(d, 1 - d); };

test("the GPU's cell hash lands on the game's (doubles) within a few thousandths", () => {
  const errs = [];
  // Cells across the island in both windows (0.18 and 0.29 m), tussocks
  // (0.5 m), and noise2's lattice (k = 0), with negative cells.
  for (let x = -400; x <= 1200; x += 7) {
    for (let z = -300; z <= 1100; z += 11) {
      for (const k of [0, 1, 4, 9, 13, 20, 23]) errs.push(wrapErr(coverHashGpu(x, z, k), coverHashLive(x, z, k)));
    }
  }
  errs.sort((a, b) => a - b);
  const median = errs[errs.length >> 1];
  const p99 = errs[Math.floor(errs.length * 0.99)];
  const over = errs.filter((e) => e > 0.01).length / errs.length;
  assert.ok(median < 0.002, `median hash error ${median}`);
  assert.ok(p99 < 0.008, `p99 hash error ${p99}`);
  assert.ok(over < 0.002, `share over 0.01: ${over}`);
});

test("the windows sit where near-ground.js puts them", () => {
  const [a, b] = coverWindows([60, 5, 60], [60, 7, 55]);
  // Ahead of the cat along the eye's heading, snapped to the cell grid.
  assert.ok(Math.abs(a.cx - 60) < 1e-9 && Math.abs(a.cz - 61) < 1e-9);
  assert.ok(Math.abs(b.cz - 62) < 1e-9);
  assert.equal(a.n, 46);
  assert.equal(b.n, 56);
  assert.equal(b.first, 46 * 46);
  assert.ok(Math.abs(a.radius - (45 * 0.18 * 0.5 - 0.21)) < 1e-9);
  assert.equal(a.ox, Math.round(60 / 0.18 - 23));
});

// GPU: needs a WebGPU device (vgpu/node); run through gpu.sh.
test("the GPU places the same clumps in the same places as nearCell", async () => {
  const { init } = await import("vgpu/node");
  const { createForest } = await import("../src/forest.js");
  const { packForestScene } = await import("../src/core/pack.js");
  const { createCameras, buildCameraMatrices } = await import("../src/core/cameras.js");
  const { evaluateLighting } = await import("../src/core/lighting.js");
  const { loadNodeShaders } = await import("../src/core/shaders-node.js");
  const { createCoreRenderer, DEFAULT_SWITCHES } = await import("../src/core/renderer.js");
  const { nearCell, NEAR_GROUND } = await import("../src/near-ground.js");

  const land = new THREE.Group();
  const forest = createForest(land, 1847, {});
  const packed = packForestScene(land, forest, 1847);
  assert.ok(packed.cover, "the forest hands the core its near-ground masks");

  const gpu = await init();
  const device = gpu.gpu;
  const errors = [];
  const unsub = gpu.onError((e) => errors.push(e));
  try {
    const renderer = createCoreRenderer(device, packed, await loadNodeShaders(), { presentationFormat: "rgba8unorm" });
    const W = 320, H = 200;
    renderer.resize(W, H);
    const cameras = createCameras(packed.obstacles);
    for (const name of ["forest", "shore"]) {
      const cam = cameras[name];
      const lighting = evaluateLighting({ minutes: cam.minutes, weatherName: cam.weather });
      renderer.render({ camera: cam, lighting, switches: DEFAULT_SWITCHES, lodReferenceHeight: 1101 });
      const count = await renderer.cover.count();
      const read = device.createBuffer({ size: Math.max(16, count * COVER_INSTANCE_BYTES), usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      const enc = device.createCommandEncoder();
      if (count) enc.copyBufferToBuffer(renderer.cover.buffers.clumpBuf, 0, read, 0, count * COVER_INSTANCE_BYTES);
      device.queue.submit([enc.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      const f32 = new Float32Array(read.getMappedRange().slice(0));
      read.unmap();
      read.destroy();
      const gpuClumps = [];
      for (let i = 0; i < count; i++) {
        const o = i * 12;
        gpuClumps.push({ x: f32[o], y: f32[o + 1], z: f32[o + 2], kind: f32[o + 4] % 8 });
      }

      // The same windows on the CPU, with near-ground.js's own nearCell and
      // RING_VERTEX_GLSL's rim, the eye's fade and the shader's frustum.
      const mats = buildCameraMatrices(cam, W, H, [0, 0]);
      const eye = mats.eyeCoast;
      const wins = coverWindows(cam.cat ?? eye, eye);
      const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
      const visible = (x, y, z) => mats.frustumPlanes.every((p) => p[0] * x + p[1] * y + p[2] * z + p[3] >= -0.75);
      const cpuClumps = [];
      wins.forEach((w, layer) => {
        for (let j = 0; j < w.n; j++) for (let i = 0; i < w.n; i++) {
          const c = nearCell(forest.nearField, w.ox + i, w.oz + j, NEAR_GROUND.desktop[layer].cell, layer, {});
          if (c.kind < 0) continue;
          const start = (layer ? 0.53 : 0.26) + 0.22 * c.seed;
          let grow = 1 - ss(start, 1, Math.hypot(c.x - w.cx, c.z - w.cz) / w.radius);
          grow *= 1 - ss(8.5, 13, Math.hypot(c.x - eye[0], c.z - eye[2]));
          if (grow <= 0 || !visible(c.x, c.y + 0.25, c.z)) continue;
          cpuClumps.push({ x: c.x, y: c.y, z: c.z, kind: c.kind });
        }
      });

      const near = (list, c) => list.some((d) => d.kind === c.kind && Math.abs(d.x - c.x) < 0.003 && Math.abs(d.z - c.z) < 0.003 && Math.abs(d.y - c.y) < 0.003);
      const gpuInCpu = gpuClumps.filter((c) => near(cpuClumps, c)).length / Math.max(1, gpuClumps.length);
      const cpuInGpu = cpuClumps.filter((c) => near(gpuClumps, c)).length / Math.max(1, cpuClumps.length);
      console.log(`${name}: gpu ${gpuClumps.length}, cpu ${cpuClumps.length}, gpu in cpu ${(gpuInCpu * 100).toFixed(1)} %, cpu in gpu ${(cpuInGpu * 100).toFixed(1)} %`);
      assert.ok(cpuClumps.length > 200, `${name}: the live carpet has clumps here (${cpuClumps.length})`);
      assert.ok(gpuInCpu > 0.97 && cpuInGpu > 0.97, `${name}: same clumps in the same places (${gpuInCpu}, ${cpuInGpu})`);
    }
    await gpu.settled();
    assert.equal(errors.length, 0, `WebGPU errors: ${errors.map((e) => e.message).join("; ")}`);
    renderer.dispose();
  } finally {
    unsub();
    gpu.dispose();
    land.traverse((o) => { o.geometry?.dispose(); o.material?.dispose?.(); });
  }
});
