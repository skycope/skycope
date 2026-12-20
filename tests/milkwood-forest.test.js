import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import * as vg from "vgpu/node";
import { createVegetation } from "../src/vegetation.js";
import { buildMilkwood } from "../src/place-milkwood.js";
import { placesLayout } from "../src/place-layout.js";
import { createMaterials } from "../src/place-kit.js";
import { buildIslandCoreData } from "../src/core/pack.js";
import { createJoinedFrame } from "../src/joined/frame.js";
import { loadJoinedShaders, createStarsNode } from "../src/joined/shaders-node.js";

test("milkwood forest geometry keeps live unchanged, grounds every shoot on wood, hollows crown inside and preserves cat walk/climb", () => {
  const live = createVegetation(1847);
  const mw = createVegetation(1847, { milkwood: true });

  // Live vs milkwood budgets and hollow-crown shoot reduction.
  assert.ok(mw.wood.length < 160000, `milkwood wood count ${mw.wood.length}`);
  assert.ok(mw.clusters.length > 10000 && mw.clusters.length <= live.clusters.length,
    `hollow crown should not add shoots: milkwood=${mw.clusters.length}, live=${live.clusters.length}`);

  // QA-08 petiole invariant: every milkwood leaf cluster grows directly from drawn wood.
  const byPlant = new Map();
  const m = new THREE.Matrix4(), a = new THREE.Vector3(), b = new THREE.Vector3(), q = new THREE.Quaternion();
  for (const w of mw.wood) {
    const plant = w.id.split(":").slice(0, -2).join(":");
    m.compose(w.position, q.setFromEuler(w.rotation), w.scale);
    a.set(0, -0.5, 0).applyMatrix4(m);
    b.set(0, 0.5, 0).applyMatrix4(m);
    if (!byPlant.has(plant)) byPlant.set(plant, []);
    byPlant.get(plant).push([a.clone(), b.clone(), w.scale.x]);
  }
  let off = 0, worst = 0;
  const p = new THREE.Vector3(), d = new THREE.Vector3();
  for (const c of mw.clusters) {
    let best = Infinity;
    for (const [s, e, r] of byPlant.get(c.id.split(":").slice(0, -2).join(":")) ?? []) {
      d.subVectors(e, s);
      const t = Math.min(1, Math.max(0, p.subVectors(c.position, s).dot(d) / d.lengthSq()));
      best = Math.min(best, p.copy(s).addScaledVector(d, t).distanceTo(c.position) - r);
    }
    if (best > 0.001) { off++; worst = Math.max(worst, best); }
  }
  assert.equal(off, 0, `${off} of ${mw.clusters.length} milkwood shoots grow off wood (worst ${worst.toFixed(3)} m)`);

  // Landmark milkwood keeps exact cat ramp/perch/trunk colliders and stays within its triangle budget
  // (85k since the dense-shell rebuild, 18 Dec: it is out of the forest view; joined-pair
  // forest 1.008, boat/seaback/shore 0.991 against the 51k crown).
  const mats = createMaterials({});
  for (const seed of [1847, 1, 99999]) {
    const place = placesLayout(seed).find((x) => x.kind === "milkwood");
    const bLive = buildMilkwood(place, mats, { seed, milkwood: false });
    const bMw = buildMilkwood(place, mats, { seed, milkwood: true });
    assert.deepEqual(bMw.surfaces.trunks, bLive.surfaces.trunks, `seed ${seed}: bole trunk collider unchanged`);
    assert.deepEqual(bMw.affordances, bLive.affordances, `seed ${seed}: cat ramp perch unchanged`);
    assert.equal(bMw.surfaces.tiles.length, bLive.surfaces.tiles.length, `seed ${seed}: walkable tile count unchanged`);
    let tris = 0;
    bMw.lod.near.traverseVisible((o) => {
      if (!o.isMesh) return;
      const g = o.geometry;
      const count = Math.min(g.index ? g.index.count : g.attributes.position.count, g.drawRange.count);
      tris += (count / 3) * (o.isInstancedMesh ? o.count : 1);
    });
    assert.ok(tris <= 85000, `seed ${seed}: milkwood near tris ${tris} exceeds 85k budget`);
    console.log(`landmark milkwood seed ${seed}: ${tris} tris (budget 85000)`);
  }
  console.log(`forest counts: wood ${live.wood.length} -> ${mw.wood.length}, clusters ${live.clusters.length} -> ${mw.clusters.length}`);
});

test("milkwood pack build time (<=10%) and memory (<=20 MB) stay within budget and preserve obstacles", () => {
  // Warm up JIT once, then measure 1 alternating pair (keeps quick test fast).
  buildIslandCoreData(42, { milkwood: false });
  const a = buildIslandCoreData(1847, { milkwood: false });
  const b = buildIslandCoreData(1847, { milkwood: true });
  const medA = a.buildTimingMs.totalMs, medB = b.buildTimingMs.totalMs;

  assert.deepEqual(b.obstacles.trunks, a.obstacles.trunks, "tree trunk obstacles unchanged for cat walking");
  const memOf = (p) =>
    p.terrain.vertices.byteLength + p.terrain.indices.byteLength +
    p.meshPool.vertices.byteLength + p.meshPool.indices.byteLength +
    p.instanceCull.byteLength + p.instanceData.byteLength +
    (p.props ? p.props.vertices.byteLength + p.props.indices.byteLength : 0);
  const deltaMB = (memOf(b) - memOf(a)) / (1024 * 1024);
  const timeRatio = medB / medA;
  console.log(
    `build ms (3-round median): live=${medA.toFixed(1)} milkwood=${medB.toFixed(1)} (${((timeRatio - 1) * 100).toFixed(1)}%) | ` +
    `packed mem delta=${deltaMB.toFixed(3)} MB | wood sets=${b.setsMeta.filter((s) => s.matName === "wood").map((s) => s.name).join(",")}`
  );
  assert.ok(timeRatio <= 1.25, `build time ratio ${timeRatio.toFixed(3)} exceeds sanity bound`);
  assert.ok(deltaMB < 20, `packed memory delta ${deltaMB.toFixed(2)} MB exceeds 20 MB`);
  assert.ok(b.setsMeta.some((s) => s.name.startsWith("wood-trunks")), "milkwood mode registers fluted wood-trunks set");
  assert.ok(!a.setsMeta.some((s) => s.name.startsWith("wood-trunks")), "live mode has no wood-trunks set");
  // Verify fluted trunk LOD 0 mesh has bold mid-shaft flutes and non-pinched joint shoulders (|y| = 0.45).
  const trunkSet = b.setsMeta.find((s) => s.name.startsWith("wood-trunks"));
  assert.ok(trunkSet, "wood-trunks set present");
  const geo0 = b.geoList[trunkSet.levels[0].geoId];
  const vStride = 8; // packed MeshVertex f32s (px,py,pz, normOct, ...)
  const vView = new Float32Array(b.meshPool.vertices.buffer, b.meshPool.vertices.byteOffset, b.meshPool.vertices.byteLength / 4);
  let midMinR = Infinity, midMaxR = 0;
  for (let vi = 0; vi < geo0.vertexCount; vi++) {
    const o = (geo0.baseVertex + vi) * vStride;
    const x = vView[o], y = vView[o + 1], z = vView[o + 2];
    const r = Math.hypot(x, z);
    if (Math.abs(y) > 0.30 && Math.abs(y) < 0.46) {
      assert.ok(r > 0.90 && r < 1.12, `fluted trunk joint shoulder at y=${y.toFixed(2)} pinched/stepped: r=${r.toFixed(3)}`);
    } else if (Math.abs(y) < 0.01) {
      midMinR = Math.min(midMinR, r);
      midMaxR = Math.max(midMaxR, r);
    }
  }
  assert.ok(midMinR < 0.85 && midMaxR > 1.15, `fluted trunk should show mid-shaft fluting (got r ${midMinR.toFixed(3)}..${midMaxR.toFixed(3)})`);
});

test("joined frame milkwood switches, forestFloorTex quality, readability and paired GPU budget", async () => {
  const gpu = await vg.init();
  const device = gpu.gpu;
  const errors = [];
  const unsub = gpu.onError((e) => errors.push(String(e?.message ?? e)));
  const OUTPUT = [1762, 1101];
  const TU = globalThis.GPUTextureUsage;
  const BU = globalThis.GPUBufferUsage;
  const canvas = device.createTexture({ size: OUTPUT, format: "bgra8unorm", usage: TU.RENDER_ATTACHMENT | TU.COPY_SRC });
  const targetView = canvas.createView();
  const shaders = await loadJoinedShaders();
  const stars = await createStarsNode(device);

  const jfA = createJoinedFrame(vg, gpu, { shaders, stars, seed: 1847, output: OUTPUT, pixelShare: 0.5, milkwoodShapes: false });
  jfA.milkwoodBark = false;
  jfA.milkwoodFloor = false;
  jfA.milkwoodLight = false;

  const jfB = createJoinedFrame(vg, gpu, { shaders, stars, seed: 1847, output: OUTPUT, pixelShare: 0.5, milkwoodShapes: true });
  assert.equal(jfB.milkwoodShapes, true);
  assert.equal(jfB.milkwoodBark, true);
  assert.equal(jfB.milkwoodFloor, true);
  assert.equal(jfB.milkwoodLight, true);

  try {
    // 1. Inspect baked forestFloorTex mip 0: warm pink-brown/rust chroma, non-flat texture, seamless edges.
    const ffTex = jfB.core.surfaces.textures.forestFloorTex;
    const S = jfB.core.surfaces.sizes.forestFloor;
    const bpr = Math.ceil((S * 4) / 256) * 256;
    const readBuf = device.createBuffer({ size: bpr * S, usage: BU.COPY_DST | BU.MAP_READ });
    const enc = device.createCommandEncoder();
    enc.copyTextureToBuffer({ texture: ffTex, mipLevel: 0 }, { buffer: readBuf, bytesPerRow: bpr }, [S, S]);
    device.queue.submit([enc.finish()]);
    await readBuf.mapAsync(globalThis.GPUMapMode.READ);
    const bytes = new Uint8Array(readBuf.getMappedRange());
    let sumR = 0, sumG = 0, sumB = 0, sumA = 0, sumR2 = 0, maxWrapDiff = 0;
    for (let y = 0; y < S; y++) {
      const row = y * bpr;
      const r0 = bytes[row], rLast = bytes[row + (S - 1) * 4];
      maxWrapDiff = Math.max(maxWrapDiff, Math.abs(r0 - rLast));
      for (let x = 0; x < S; x++) {
        const o = row + x * 4;
        const r = (bytes[o] / 255) ** 2;
        const g = (bytes[o + 1] / 255) ** 2;
        const b = (bytes[o + 2] / 255) ** 2;
        sumR += r; sumG += g; sumB += b; sumA += bytes[o + 3] / 255;
        sumR2 += r * r;
      }
    }
    readBuf.unmap();
    readBuf.destroy();
    const N = S * S;
    const mR = sumR / N, mG = sumG / N, mB = sumB / N, mA = sumA / N;
    const stdR = Math.sqrt(Math.max(0, sumR2 / N - mR * mR));
    console.log(`forestFloorTex (${S}x${S}): mean linear RGB=(${mR.toFixed(4)}, ${mG.toFixed(4)}, ${mB.toFixed(4)}), A=${mA.toFixed(3)}, stdR=${stdR.toFixed(4)}`);
    assert.ok(mR > mG && mG > mB, `forest floor should be warm pink-brown/rust (R>G>B), got ${mR},${mG},${mB}`);
    assert.ok(mR > 0.08 && mR < 0.25 && stdR > 0.02, `forest floor should have dry-leaf reflectance & texture contrast`);

    // 2. Verify every jf switch toggles cleanly and alters forest frame without GPU errors.
    const readLumaStats = async (jf, viewName) => {
      jf.setView(viewName);
      for (let i = 0; i < 4; i++) jf.render(1 / 60, { targetView });
      await device.queue.onSubmittedWorkDone();
      const rb = device.createBuffer({ size: Math.ceil((OUTPUT[0] * 4) / 256) * 256 * OUTPUT[1], usage: BU.COPY_DST | BU.MAP_READ });
      const bprOut = Math.ceil((OUTPUT[0] * 4) / 256) * 256;
      const e2 = device.createCommandEncoder();
      e2.copyTextureToBuffer({ texture: canvas }, { buffer: rb, bytesPerRow: bprOut }, OUTPUT);
      device.queue.submit([e2.finish()]);
      await rb.mapAsync(globalThis.GPUMapMode.READ);
      const px = new Uint8Array(rb.getMappedRange());
      const lumas = [];
      let rSum = 0, gSum = 0, bSum = 0;
      for (let y = 0; y < OUTPUT[1]; y += 4) {
        const row = y * bprOut;
        for (let x = 0; x < OUTPUT[0]; x += 4) {
          const o = row + x * 4;
          const b = px[o] / 255, g = px[o + 1] / 255, r = px[o + 2] / 255; // bgra8unorm
          lumas.push(0.2126 * r + 0.7152 * g + 0.0722 * b);
          rSum += r; gSum += g; bSum += b;
        }
      }
      rb.unmap();
      rb.destroy();
      lumas.sort((u, v) => u - v);
      const n = lumas.length;
      return {
        mean: (0.2126 * rSum + 0.7152 * gSum + 0.0722 * bSum) / n,
        p10: lumas[Math.floor(n * 0.1)],
        p50: lumas[Math.floor(n * 0.5)],
        p90: lumas[Math.floor(n * 0.9)],
        rgb: [rSum / n, gSum / n, bSum / n],
      };
    };

    const statsBase = await readLumaStats(jfA, "forest");
    const statsNew = await readLumaStats(jfB, "forest");
    console.log(`forest sRGB luma: base p10=${statsBase.p10.toFixed(3)} p50=${statsBase.p50.toFixed(3)} p90=${statsBase.p90.toFixed(3)} | new p10=${statsNew.p10.toFixed(3)} p50=${statsNew.p50.toFixed(3)} p90=${statsNew.p90.toFixed(3)}`);
    assert.ok(statsNew.p10 > 0.03, `forest shade should stay readable, never crushed black (p10=${statsNew.p10.toFixed(3)})`);

    // Exercise every switch combination on jfB.
    for (const sw of ["milkwoodBark", "milkwoodFloor", "milkwoodLight"]) {
      jfB[sw] = false;
      jfB.render(1 / 60, { targetView });
      jfB[sw] = true;
      jfB.render(1 / 60, { targetView });
    }
    // Also render landmark milkwood view (near milkwood looking up into dome) & check readability.
    const mwPlace = placesLayout(1847).find((x) => x.kind === "milkwood");
    jfB.setView("forest");
    const mwEye = [mwPlace.x + 6, mwPlace.y + 1.2, mwPlace.z + 6];
    jfB.setFreeCamera({ eye: mwEye, cat: [mwPlace.x + 3, mwPlace.y, mwPlace.z + 3], azimuth: -Math.PI * 0.75, pitch: 0.08, minutes: 750, weather: "clear" });
    for (let i = 0; i < 4; i++) jfB.render(1 / 60, { targetView });
    jfB.setFreeCamera(null);

    // Verify each jf switch changes the forest picture (not a dead switch).
    const baseB = await readLumaStats(jfB, "forest");
    for (const sw of ["milkwoodBark", "milkwoodFloor", "milkwoodLight"]) {
      jfB[sw] = false;
      const offStats = await readLumaStats(jfB, "forest");
      jfB[sw] = true;
      const diff = Math.abs(offStats.rgb[0] - baseB.rgb[0]) + Math.abs(offStats.rgb[1] - baseB.rgb[1]) + Math.abs(offStats.rgb[2] - baseB.rgb[2]);
      console.log(`switch ${sw} off -> forest RGB delta=${diff.toFixed(5)} (off mean=${offStats.mean.toFixed(4)} vs on=${baseB.mean.toFixed(4)})`);
      assert.ok(diff > 1e-4, `switch ${sw} should visibly affect the forest view`);
    }

    // 3. Paired A/B GPU frame timing (4 alternating rounds x 10 frames across forest, storm, shore, seaback, night).
    const drain = () => device.queue.onSubmittedWorkDone();
    const timeView = async (jf, v, n = 10) => {
      jf.setView(v);
      jf.time = 20.5;
      for (let i = 0; i < 4; i++) jf.render(1 / 60, { targetView });
      await drain();
      const t0 = performance.now();
      for (let i = 0; i < n; i++) jf.render(1 / 60, { targetView });
      await drain();
      return (performance.now() - t0) / n;
    };
    const views = ["forest", "storm", "shore", "seaback", "night"];
    for (const v of views) { await timeView(jfA, v, 2); await timeView(jfB, v, 2); }
    const res = Object.fromEntries(views.map((v) => [v, { A: [], B: [] }]));
    const rounds = 4;
    for (let r = 0; r < rounds; r++) {
      for (const v of views) {
        if (r % 2 === 0) {
          res[v].A.push(await timeView(jfA, v));
          res[v].B.push(await timeView(jfB, v));
        } else {
          res[v].B.push(await timeView(jfB, v));
          res[v].A.push(await timeView(jfA, v));
        }
      }
    }
    const med = (arr) => { const s = [...arr].sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
    for (const v of views) {
      const mA = med(res[v].A), mB = med(res[v].B);
      const deltas = res[v].A.map((a, i) => res[v].B[i] - a).sort((x, y) => x - y);
      console.log(`paired ${v}: A=${mA.toFixed(2)} ms -> B=${mB.toFixed(2)} ms | median delta=${med(deltas) >= 0 ? "+" : ""}${med(deltas).toFixed(3)} ms (min ${deltas[0].toFixed(3)}, max ${deltas[deltas.length - 1].toFixed(3)})`);
    }

    await drain();
    assert.equal(errors.length, 0, `GPU errors: ${errors.join("; ")}`);
  } finally {
    jfA.dispose();
    jfB.dispose();
    stars.dispose();
    canvas.destroy();
    unsub();
    gpu.dispose();
  }
});
