// The joined frame on a GPU (vgpu/node, small picture):
//  - land standing above the waves keeps its pixels: sea hidden behind it
//    is dropped, and the sea does show elsewhere
//  - under a moving camera with time held still, every land, sea and sky
//    pixel's motion vector points to where its point was last frame
import { CAMERA } from "../src/walker.js";
import test from "node:test";
import assert from "node:assert/strict";
import * as vg from "vgpu/node";
import { createJoinedFrame } from "../src/joined/frame.js";
import { loadJoinedShaders, createStarsNode } from "../src/joined/shaders-node.js";
import { buildCameraMatrices } from "../src/core/cameras.js";
import * as THREE from "three";

const W = 320, H = 200;

function half(h) {
  const s = h >> 15, e = (h >> 10) & 31, f = h & 1023;
  const v = e === 0 ? f * 2 ** -24 : e === 31 ? (f ? NaN : Infinity) : (1 + f / 1024) * 2 ** (e - 15);
  return s ? -v : v;
}

async function readTexture(device, texture, bytesPerPixel) {
  const row = Math.ceil((W * bytesPerPixel) / 256) * 256;
  const buf = device.createBuffer({ size: row * H, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const e = device.createCommandEncoder();
  e.copyTextureToBuffer({ texture }, { buffer: buf, bytesPerRow: row }, [W, H]);
  device.queue.submit([e.finish()]);
  await buf.mapAsync(1);
  const src = new Uint8Array(buf.getMappedRange()).slice();
  buf.destroy();
  return { src, row };
}
async function readRgba16f(device, texture) {
  const { src, row } = await readTexture(device, texture, 8);
  const u16 = new Uint16Array(src.buffer);
  const out = new Float32Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W * 4; x++) out[y * W * 4 + x] = half(u16[(y * row) / 2 + x]);
  return out;
}
async function readDepth(device, texture) {
  const { src, row } = await readTexture(device, texture, 4);
  const f = new Float32Array(src.buffer);
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out[y * W + x] = f[(y * row) / 4 + x];
  return out;
}
function project(m, p, w = 1) {
  const v = new THREE.Vector4(p[0], p[1], p[2], w).applyMatrix4(new THREE.Matrix4().fromArray(m));
  return [v.x / v.w, v.y / v.w, v.z / v.w];
}
const toUv = (ndc) => [ndc[0] * 0.5 + 0.5, 0.5 - ndc[1] * 0.5];

async function withFrame(fn) {
  const gpu = await vg.init();
  const device = gpu.gpu;
  const errors = [];
  gpu.onError((e) => errors.push(String(e?.message ?? e)));
  const stars = await createStarsNode(device);
  const jf = createJoinedFrame(vg, gpu, { shaders: await loadJoinedShaders(), stars, output: [W, H], pixelShare: 1 });
  const canvas = device.createTexture({ size: [W, H], format: "bgra8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
  try {
    await fn({ jf, device, view: canvas.createView() });
    assert.deepEqual(errors, [], "GPU errors");
  } finally {
    jf.dispose();
    stars.dispose();
    canvas.destroy();
    gpu.dispose();
  }
}

test("sea hidden behind land is dropped; the sea shows elsewhere", async () => {
  await withFrame(async ({ jf, device, view }) => {
    jf.setView("seaback");
    for (let i = 0; i < 4; i++) jf.render(1 / 60, { targetView: view });
    await device.queue.onSubmittedWorkDone();
    const hdr = await readRgba16f(device, jf.core.textures.hdrTex);
    const depth = await readDepth(device, jf.core.textures.depthTex);
    const inv = new THREE.Matrix4().fromArray(buildCameraMatrices(jf.camera, W, H, jf.lastJitter).viewProj).invert().elements;
    let highLand = 0, sea = 0, hiddenSeaShown = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const a = hdr[i * 4 + 3];
      if (a <= -1.5) sea++;
      const d = depth[i];
      if (d <= 0) continue;
      const p = project(inv, [((x + 0.5) / W) * 2 - 1, 1 - ((y + 0.5) / H) * 2, d]);
      // Above any wave (the mesh's waves stay under 1.4 m), land must win.
      if (p[1] > 1.5) {
        highLand++;
        if (a <= -1.5) hiddenSeaShown++;
      }
    }
    assert.ok(highLand > 2000, `only ${highLand} land pixels above the waves`);
    assert.ok(sea > 2000, `only ${sea} sea pixels`);
    assert.equal(hiddenSeaShown, 0, "sea drawn over land that stands above it");
  });
});

test("motion vectors reproject land, sea and sky to last frame's pixel", async () => {
  await withFrame(async ({ jf, device, view }) => {
    jf.setView("seaback");
    for (let i = 0; i < 4; i++) jf.render(1 / 60, { targetView: view });
    jf.walked = 0;
    jf.render(0, { targetView: view });
    const cam1 = jf.camera;
    jf.walked = 0.8; // 0.8 m along the heading, with a small turn: time held still
    jf.render(0, { targetView: view });
    const cam2 = jf.camera;
    await device.queue.onSubmittedWorkDone();
    assert.notDeepEqual(cam1.eye, cam2.eye);
    const m1 = buildCameraMatrices(cam1, W, H).viewProjUnjittered;
    const mats2 = buildCameraMatrices(cam2, W, H, jf.lastJitter);
    const inv2 = new THREE.Matrix4().fromArray(mats2.viewProj).invert().elements;
    const inv2u = new THREE.Matrix4().fromArray(mats2.viewProjUnjittered).invert().elements;
    const hdr = await readRgba16f(device, jf.core.textures.hdrTex);
    const motion = await readRgba16f(device, jf.core.textures.motionTex);
    const depth = await readDepth(device, jf.core.textures.depthTex);
    const errs = { land: [], sea: [], sky: [] };
    let seaShifted = 0, seaUnshifted = 0;
    const reprojectErr = (ndc, d, mv) => {
      const p = project(inv2, [ndc[0], ndc[1], d]);
      const uvCurr = toUv(project(mats2.viewProjUnjittered, p));
      const uvPrev = toUv(project(m1, p));
      return Math.hypot(uvCurr[0] + mv[0] - uvPrev[0], uvCurr[1] + mv[1] - uvPrev[1]) * W;
    };
    for (let y = 1; y < H - 1; y += 3) for (let x = 1; x < W - 1; x += 3) {
      const i = y * W + x;
      const a = hdr[i * 4 + 3];
      const mv = [motion[i * 4], motion[i * 4 + 1]];
      const ndc = [((x + 0.5) / W) * 2 - 1, 1 - ((y + 0.5) / H) * 2];
      let kind, err;
      if (a > 0) {
        if (Math.abs(depth[i]) < 1e-7) continue;
        kind = "land";
        err = reprojectErr(ndc, depth[i], mv);
      } else if (a <= -1.5) {
        if (Math.abs(depth[i]) < 1e-7) continue;
        kind = "sea";
        // Coast and rock buckets sit 4.2 cm nearer in depth so the waterline rim
        // survives the depth test (src/joined/sea-adapter.js), while open and
        // wake buckets write true depth; all buckets project the true water
        // point `world_pos` for motion vectors.
        const eRaw = reprojectErr(ndc, depth[i], mv);
        const eUn = reprojectErr(ndc, 0.05 / (0.05 / depth[i] + 0.042), mv);
        if (eUn < eRaw) { seaShifted++; err = eUn; } else { seaUnshifted++; err = eRaw; }
      } else if (a < 0) {
        kind = "sky"; // drawn unjittered: the direction through the pixel centre
        const far = new THREE.Vector4(ndc[0], ndc[1], 0, 1).applyMatrix4(new THREE.Matrix4().fromArray(inv2u));
        const dir = [far.x - cam2.eye[0] * far.w, far.y - cam2.eye[1] * far.w, far.z - cam2.eye[2] * far.w];
        const uvCurr = toUv(ndc);
        const uvPrev = toUv(project(m1, dir, 0));
        err = Math.hypot(uvCurr[0] + mv[0] - uvPrev[0], uvCurr[1] + mv[1] - uvPrev[1]) * W;
      } else continue;
      errs[kind].push(err);
    }
    const stats = Object.entries(errs).map(([kind, list]) => {
      list.sort((p, q) => p - q);
      const n = list.length;
      const st = { kind, n, median: list[n >> 1] ?? Infinity, p99: list[Math.floor(n * 0.99)] ?? Infinity, max: list[n - 1] ?? Infinity };
      console.log(`${kind}: ${n} pixels, median ${st.median.toFixed(4)} p99 ${st.p99.toFixed(4)} max ${st.max.toFixed(4)} px`);
      return st;
    });
    console.log(`sea depth split: ${seaShifted} shifted (-4.2 cm, coast/rock), ${seaUnshifted} unshifted (open)`);
    for (const { kind, n, median, p99, max } of stats) {
      assert.ok(n > 100, `${kind}: only ${n} pixels sampled`);
      // Plants take their current point from the deformed interpolated
      // position rather than from depth, so edge pixels differ by a fraction
      // of a pixel; the bulk must be exact.
      assert.ok(median < 0.02, `${kind}: median motion vector misses by ${median.toFixed(3)} px`);
      assert.ok(p99 < 0.25, `${kind}: 1 % of motion vectors miss by over ${p99.toFixed(3)} px`);
      assert.ok(max < 0.5, `${kind}: a motion vector misses last frame's pixel by ${max.toFixed(3)} px`);
    }
  });
});

// actors: the cat walked by the game's walker (joined.html's default), the
// follow camera framing it: each visible vertex of the cat, skinned on the
// CPU with this frame's and last frame's bones, lands where the GPU's
// motion vector at its pixel says it was.
test("the walked cat's motion vectors reproject it to last frame's pixel", async () => {
  await withFrame(async ({ jf, device, view }) => {
    const actor = jf.catActor;
    assert.ok(actor, "the cat is built");
    jf.setView("shore");
    jf.driven = true;
    // Play frames the cat with the walker's own boom (live's), not the view's.
    assert.equal(actor.walker.camera.elevation, CAMERA.elevation);
    assert.equal(actor.walker.camera.distance, CAMERA.distance);
    jf.catInput = { move: [0.4, 1], run: true, jump: false };
    for (let i = 0; i < 40; i++) jf.render(1 / 60, { targetView: view });
    const cam1 = jf.camera;
    jf.render(1 / 60, { targetView: view });
    const cam2 = jf.camera;
    await device.queue.onSubmittedWorkDone();
    const cat = actor.walker.cat;
    assert.ok(Math.abs(cat.speed) > 1, `the cat runs (speed ${cat.speed.toFixed(2)})`);
    assert.notDeepEqual(cam1.eye, cam2.eye, "the follow camera moves with it");
    const m1 = buildCameraMatrices(cam1, W, H).viewProjUnjittered;
    const mats2 = buildCameraMatrices(cam2, W, H, jf.lastJitter);
    const hdr = await readRgba16f(device, jf.core.textures.hdrTex);
    const motion = await readRgba16f(device, jf.core.textures.motionTex);
    const depth = await readDepth(device, jf.core.textures.depthTex);
    const { boneData, prevData, meshes } = actor.probe;
    const g = meshes[actor.state.bodyMesh].geometry.attributes;
    const skin = (bones, i) => {
      const p = [0, 0, 0];
      for (let k = 0; k < 4; k++) {
        const w = g.skinWeight.getComponent(i, k);
        if (!w) continue;
        const m = bones.subarray(g.skinIndex.getComponent(i, k) * 16);
        const x = g.position.getX(i), y = g.position.getY(i), z = g.position.getZ(i);
        p[0] += w * (m[0] * x + m[4] * y + m[8] * z + m[12]);
        p[1] += w * (m[1] * x + m[5] * y + m[9] * z + m[13]);
        p[2] += w * (m[2] * x + m[6] * y + m[10] * z + m[14]);
      }
      return p;
    };
    const errs = [];
    let moved = 0;
    for (let i = 0; i < g.position.count; i += 3) {
      const now = skin(boneData, i), was = skin(prevData, i);
      const ndc = project(mats2.viewProj, now);
      const px = Math.floor((ndc[0] * 0.5 + 0.5) * W), py = Math.floor((0.5 - ndc[1] * 0.5) * H);
      if (px < 0 || py < 0 || px >= W || py >= H) continue;
      const k = py * W + px;
      // Visible: the depth there is this vertex's (within 0.2 %), and drawn as land.
      if (!(hdr[k * 4 + 3] > 0) || Math.abs(depth[k] - ndc[2]) > 0.002 * ndc[2]) continue;
      const uvCurr = toUv(project(mats2.viewProjUnjittered, now));
      const uvPrev = toUv(project(m1, was));
      moved = Math.max(moved, Math.hypot(uvPrev[0] - uvCurr[0], uvPrev[1] - uvCurr[1]) * W);
      errs.push(Math.hypot(uvCurr[0] + motion[k * 4] - uvPrev[0], uvCurr[1] + motion[k * 4 + 1] - uvPrev[1]) * W);
    }
    errs.sort((p, q) => p - q);
    const n = errs.length;
    console.log(`cat: ${n} vertices seen, moved up to ${moved.toFixed(2)} px, median ${errs[n >> 1]?.toFixed(4)} p90 ${errs[Math.floor(n * 0.9)]?.toFixed(4)} max ${errs[n - 1]?.toFixed(4)} px`);
    assert.ok(n > 40, `only ${n} cat vertices seen`);
    assert.ok(moved > 0.3, "the cat moved on screen between the frames");
    assert.ok(errs[n >> 1] < 0.05, `median miss ${errs[n >> 1].toFixed(3)} px`);
    assert.ok(errs[Math.floor(n * 0.9)] < 0.25, `10 % of the cat misses by over ${errs[Math.floor(n * 0.9)].toFixed(3)} px`);
  });
});

function psnr(a, b) {
  let se = 0, n = 0;
  for (let i = 0; i < a.length; i += 4) for (let c = 0; c < 3; c++) { const d = a[i + c] - b[i + c]; se += d * d; n++; }
  return 10 * Math.log10((255 * 255) / Math.max(se / n, 1e-9));
}

async function grabCanvas(device, canvas, readBuf, w, h, row) {
  const e = device.createCommandEncoder();
  e.copyTextureToBuffer({ texture: canvas }, { buffer: readBuf, bytesPerRow: row }, [w, h]);
  device.queue.submit([e.finish()]);
  await readBuf.mapAsync(1);
  const src = new Uint8Array(readBuf.getMappedRange());
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) out.set(src.subarray(y * row, y * row + w * 4), y * w * 4);
  readBuf.unmap();
  return out;
}

test("fast resolve matches reference PSNR within 0.2 dB standing and walking, with no added flicker", async () => {
  const RW = 480, RH = 300;
  const gpu = await vg.init();
  const device = gpu.gpu;
  const errors = [];
  gpu.onError((e) => errors.push(String(e?.message ?? e)));
  const stars = await createStarsNode(device);
  const shaders = await loadJoinedShaders();
  const canvas = device.createTexture({ size: [RW, RH], format: "bgra8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
  const view = canvas.createView();
  const row = Math.ceil((RW * 4) / 256) * 256;
  const readBuf = device.createBuffer({ size: row * RH, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });

  // Three instances run in lockstep (identical gustTravel, foam, jitter phase).
  const mk = (share) => createJoinedFrame(vg, gpu, { shaders, stars, output: [RW, RH], pixelShare: share });
  const jfTruth = mk(1);
  const jfOld = mk(0.5);
  const jfFast = mk(0.5);
  const base = { ...jfOld.resolveSettings };

  // Lockstep renderer with separate canvases so every instance sees the exact
  // same frame sequence without overwriting each other's final output.
  const canvases = [0, 1, 2].map(() => device.createTexture({ size: [RW, RH], format: "bgra8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC }));
  const views = canvases.map((c) => c.createView());
  const runLockstep = async (instances, viewName, walkSpeed, frames, optsList) => {
    instances.forEach((jf, idx) => {
      const o = optsList[idx];
      if (jf.pixelShare !== o.share) jf.setPixelShare(o.share);
      jf.setView(viewName);
      jf.setResolve({ ...base, ...(o.resolve ?? {}) });
      jf.resolveFast = o.fast ?? true;
      jf.resolveVariant = o.variant ?? 0;
      jf.resolvePrep = o.prep ?? true;
      jf.resolveEarly = o.early ?? true;
      jf.resolveSmallHistory = o.compact ?? false;
      jf.resolveTone = true;
      jf.resolveSharpen = true;
      jf.resolveClip = true;
      jf.resolveHistoryTaps = o.histTaps ?? 0;
      jf.walk = 0;
      jf.walked = 0;
    });
    for (let i = 0; i < 6; i++) instances.forEach((jf, idx) => jf.render(1 / 60, { targetView: views[idx] }));
    instances.forEach((jf) => { jf.resetHistory(); jf.walk = walkSpeed; });
    for (let i = 0; i < frames; i++) instances.forEach((jf, idx) => jf.render(walkSpeed ? 1 / 60 : 0, { targetView: views[idx] }));
    instances.forEach((jf) => { jf.walk = 0; });
    await device.queue.onSubmittedWorkDone();
    const out = [];
    for (let idx = 0; idx < instances.length; idx++) out.push(await grabCanvas(device, canvases[idx], readBuf, RW, RH, row));
    return out;
  };

  try {
    for (const viewName of ["forest", "seaback", "night"]) {
      for (const share of [0.5, 0.25]) {
        const [truthS, oldS, fastS] = await runLockstep([jfTruth, jfOld, jfFast], viewName, 0, 16, [
          { share: 1, fast: false, resolve: { landCap: 64, seaCap: 64, sharpen: 0 } },
          { share, fast: false },
          { share, fast: true, prep: true, early: true, compact: false },
        ]);
        const [truthW, oldW, fastW] = await runLockstep([jfTruth, jfOld, jfFast], viewName, 1.4, 16, [
          { share: 1, fast: false },
          { share, fast: false },
          { share, fast: true, prep: true, early: true, compact: false },
        ]);
        const pOldS = psnr(oldS, truthS), pFastS = psnr(fastS, truthS), dS = psnr(fastS, oldS);
        const pOldW = psnr(oldW, truthW), pFastW = psnr(fastW, truthW), dW = psnr(fastW, oldW);
        console.log(`${viewName}@${share} STILL: old=${pOldS.toFixed(2)} fast=${pFastS.toFixed(2)} (${(pFastS - pOldS).toFixed(2)} dB) fast-vs-old=${dS.toFixed(2)}`);
        console.log(`${viewName}@${share} WALK:  old=${pOldW.toFixed(2)} fast=${pFastW.toFixed(2)} (${(pFastW - pOldW).toFixed(2)} dB) fast-vs-old=${dW.toFixed(2)}`);
        assert.ok(pFastS >= pOldS - 0.2, `${viewName}@${share} still PSNR dropped ${(pOldS - pFastS).toFixed(2)} dB`);
        assert.ok(pFastW >= pOldW - 0.2, `${viewName}@${share} walk PSNR dropped ${(pOldW - pFastW).toFixed(2)} dB`);
      }
    }

    // Variants 1..5 in lockstep with truth & variant 0 (before flicker/switch runs
    // desynchronize wind gustTravel between instances).
    // Full-quality variants (V3, V4, V5) must match V0 within 0.2 dB on every view
    // standing and walking; reduced-tap probes (V1, V2) are logged and checked for
    // zero GPU errors and still-frame sanity.
    const variantFails = [];
    for (const [label, variant, histTaps, strict] of [
      ["V1", 1, 0, false], ["V1(1tap)", 1, 1, false],
      ["V2", 2, 0, false], ["V3", 3, 0, true],
      ["V4", 4, 0, true], ["V5", 5, 0, true],
    ]) {
      for (const viewName of ["forest", "seaback", "night"]) {
        const [truthS, v0S, vnS] = await runLockstep([jfTruth, jfOld, jfFast], viewName, 0, 16, [
          { share: 1, fast: false, resolve: { landCap: 64, seaCap: 64, sharpen: 0 } },
          { share: 0.5, fast: true, variant: 0 },
          { share: 0.5, fast: true, variant, histTaps },
        ]);
        const [truthW, v0W, vnW] = await runLockstep([jfTruth, jfOld, jfFast], viewName, 1.4, 16, [
          { share: 1, fast: false },
          { share: 0.5, fast: true, variant: 0 },
          { share: 0.5, fast: true, variant, histTaps },
        ]);
        const pS = psnr(vnS, truthS), p0S = psnr(v0S, truthS), dS = pS - p0S;
        const pW = psnr(vnW, truthW), p0W = psnr(v0W, truthW), dW = pW - p0W;
        console.log(`${label} ${viewName}@0.5: still ${pS.toFixed(2)} (${dS >= 0 ? "+" : ""}${dS.toFixed(2)} dB, vsV0=${psnr(vnS, v0S).toFixed(1)}) | walk ${pW.toFixed(2)} (${dW >= 0 ? "+" : ""}${dW.toFixed(2)} dB, vsV0=${psnr(vnW, v0W).toFixed(1)})`);
        if (strict && (dS < -0.2 || dW < -0.2)) variantFails.push(`${label} ${viewName}: dS=${dS.toFixed(2)} dW=${dW.toFixed(2)}`);
      }
    }

    // Temporal flicker check (16 frames standing & walking, seaback@0.5, lockstep).
    for (const walkSpeed of [0, 0.6]) {
      const pair = [jfOld, jfFast];
      pair.forEach((jf, idx) => {
        jf.setPixelShare(0.5);
        jf.setView("seaback");
        jf.setResolve(base);
        jf.resolveFast = idx === 1;
        jf.resolveVariant = 0;
        jf.resolvePrep = true;
        jf.resolveEarly = true;
        jf.resolveSmallHistory = false;
        jf.resolveTone = true;
        jf.resolveSharpen = true;
        jf.resolveClip = true;
        jf.resolveHistoryTaps = 0;
        jf.walk = 0;
        jf.walked = 0;
      });
      for (let i = 0; i < 6; i++) pair.forEach((jf, idx) => jf.render(1 / 60, { targetView: views[idx] }));
      pair.forEach((jf) => { jf.resetHistory(); jf.walk = walkSpeed; });
      for (let i = 0; i < 12; i++) pair.forEach((jf, idx) => jf.render(1 / 60, { targetView: views[idx] }));
      const n = 16;
      const sums = [new Float64Array(RW * RH), new Float64Array(RW * RH)];
      const sqs = [new Float64Array(RW * RH), new Float64Array(RW * RH)];
      for (let f = 0; f < n; f++) {
        pair.forEach((jf, idx) => jf.render(1 / 60, { targetView: views[idx] }));
        await device.queue.onSubmittedWorkDone();
        for (let idx = 0; idx < 2; idx++) {
          const px = await grabCanvas(device, canvases[idx], readBuf, RW, RH, row);
          for (let i = 0, j = 0; i < px.length; i += 4, j++) {
            const l = 0.0722 * px[i] + 0.7152 * px[i + 1] + 0.2126 * px[i + 2];
            sums[idx][j] += l;
            sqs[idx][j] += l * l;
          }
        }
      }
      pair.forEach((jf) => { jf.walk = 0; });
      const meanSd = [0, 1].map((idx) => {
        let tot = 0;
        for (let j = 0; j < RW * RH; j++) { const m = sums[idx][j] / n; tot += Math.sqrt(Math.max(sqs[idx][j] / n - m * m, 0)); }
        return tot / (RW * RH);
      });
      console.log(`Flicker (seaback@0.5 walk=${walkSpeed}): old=${meanSd[0].toFixed(3)} fast=${meanSd[1].toFixed(3)}`);
      assert.ok(meanSd[1] <= meanSd[0] + 0.15, `fast flicker ${meanSd[1].toFixed(3)} > old ${meanSd[0].toFixed(3)}`);
    }

    // Exercise every switch & resize cleanly.
    jfFast.setView("forest");
    jfFast.resolveFast = true;
    jfFast.resolveVariant = 0;
    jfFast.resolvePrep = false;
    jfFast.resolveEarly = false;
    jfFast.resolveSmallHistory = true;
    jfFast.setResolve({ dilate: 0 });
    for (let i = 0; i < 3; i++) jfFast.render(1 / 60, { targetView: view });
    jfFast.resolvePrep = true;
    jfFast.resolveEarly = true;
    jfFast.setPixelShare(0.25);
    for (let i = 0; i < 3; i++) jfFast.render(1 / 60, { targetView: view });
    jfFast.setPart("resolve", false);
    jfFast.render(1 / 60, { targetView: view });
    jfFast.setPart("resolve", true);
    jfFast.resolveSmallHistory = false;
    for (const [k, val] of [["resolveTone", false], ["resolveSharpen", false], ["resolveClip", false], ["resolveHistoryTaps", 1]]) {
      jfFast[k] = val;
      jfFast.render(1 / 60, { targetView: view });
      jfFast[k] = k === "resolveHistoryTaps" ? 0 : true;
    }
    await device.queue.onSubmittedWorkDone();
    assert.deepEqual(variantFails, [], "variant PSNR failures");
    assert.deepEqual(errors, [], "GPU errors");
  } finally {
    jfTruth.dispose();
    jfOld.dispose();
    jfFast.dispose();
    canvases.forEach((c) => c.destroy());
    canvas.destroy();
    readBuf.destroy();
    stars.dispose();
    gpu.dispose();
  }
});

test("shader-f16 resolve compiles and matches f32 when supported", async () => {
  let gpu;
  try {
    gpu = await vg.init({ requiredFeatures: ["shader-f16"] });
  } catch {
    return;
  }
  const RW = 480, RH = 300;
  const device = gpu.gpu;
  const errors = [];
  gpu.onError((e) => errors.push(String(e?.message ?? e)));
  const stars = await createStarsNode(device);
  const shaders = await loadJoinedShaders();
  const c0 = device.createTexture({ size: [RW, RH], format: "bgra8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
  const c1 = device.createTexture({ size: [RW, RH], format: "bgra8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
  const v0 = c0.createView(), v1 = c1.createView();
  const row = Math.ceil((RW * 4) / 256) * 256;
  const readBuf = device.createBuffer({ size: row * RH, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const jf32 = createJoinedFrame(vg, gpu, { shaders, stars, output: [RW, RH], pixelShare: 0.5 });
  const jf16 = createJoinedFrame(vg, gpu, { shaders, stars, output: [RW, RH], pixelShare: 0.5 });
  try {
    assert.equal(jf16.resolveHasF16, true);
    assert.equal(jf16.resolveF16, true);
    jf32.resolveF16 = false;
    // The cat's splashes and whiskers are random: never alike in two frames.
    for (const k of ["catSplash", "catWhiskers"]) jf32[k] = jf16[k] = false;
    jf32.setView("seaback");
    jf16.setView("seaback");
    for (let i = 0; i < 4; i++) { jf32.render(1 / 60, { targetView: v0 }); jf16.render(1 / 60, { targetView: v1 }); }
    jf32.resetHistory(); jf16.resetHistory();
    jf32.walk = 1.4; jf16.walk = 1.4;
    for (let i = 0; i < 12; i++) { jf32.render(1 / 60, { targetView: v0 }); jf16.render(1 / 60, { targetView: v1 }); }
    await device.queue.onSubmittedWorkDone();
    const a = await grabCanvas(device, c0, readBuf, RW, RH, row);
    const b = await grabCanvas(device, c1, readBuf, RW, RH, row);
    const p = psnr(a, b);
    console.log(`f16 vs f32 (seaback@0.5 walk): PSNR = ${p.toFixed(2)} dB`);
    assert.ok(p > 50, `f16 diverged from f32 (${p.toFixed(2)} dB)`);
    // Exercise f16 compact & noprep paths too
    for (const [prep, compact] of [[true, true], [false, false], [false, true]]) {
      jf16.resolvePrep = prep;
      jf16.resolveSmallHistory = compact;
      jf16.render(1 / 60, { targetView: v1 });
    }
    await device.queue.onSubmittedWorkDone();
    assert.deepEqual(errors, [], "GPU errors on f16 path");
  } finally {
    jf32.dispose();
    jf16.dispose();
    c0.destroy();
    c1.destroy();
    readBuf.destroy();
    stars.dispose();
    gpu.dispose();
  }
});
