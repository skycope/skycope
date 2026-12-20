import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { init } from "vgpu/node";
import { packForestScene, fromF16, GEO_FLAG_CUTOUT } from "../src/core/pack.js";
import { createLodChunk } from "../src/instance-lod.js";
import { evaluateLighting } from "../src/core/lighting.js";
import { buildCameraMatrices } from "../src/core/cameras.js";
import { loadNodeShaders } from "../src/core/shaders-node.js";
import { createCoreRenderer, DEFAULT_SWITCHES, defaultMotionState } from "../src/core/renderer.js";

// Build a tiny deterministic Three.js `land` group with the exact same schema
// as src/forest.js `createForest`, so every GPU pass can be verified against
// plain-JS oracles in milliseconds.
function buildSyntheticLand() {
  const land = new THREE.Group();
  land.userData.lodChunks = [];

  // 1. Flat terrain plane covering [-10, 40] x [-10, 40] at y = 0.
  const groundGeo = new THREE.PlaneGeometry(50, 50, 4, 4);
  groundGeo.rotateX(-Math.PI / 2);
  groundGeo.translate(15, 0, 15);
  const nVerts = groundGeo.attributes.position.count;
  const col = new Float32Array(nVerts * 3);
  for (let i = 0; i < nVerts; i++) { col[i * 3] = 0.35; col[i * 3 + 1] = 0.32; col[i * 3 + 2] = 0.22; }
  groundGeo.setAttribute("color", new THREE.BufferAttribute(col, 3));
  groundGeo.setAttribute("groundMask", new THREE.BufferAttribute(new Float32Array(nVerts * 4).fill(0.5), 4));
  groundGeo.setAttribute("groundMask2", new THREE.BufferAttribute(new Float32Array(nVerts * 3).fill(0.2), 3));
  groundGeo.setAttribute("canopyShade", new THREE.BufferAttribute(new Float32Array(nVerts).fill(0.1), 1));
  const groundMat = new THREE.MeshStandardMaterial({ name: "ground" });
  land.add(new THREE.Mesh(groundGeo, groundMat));

  // Helper to register one addInstances-style lod chunk.
  const makeChunk = ({ setName, matName, levels, rows, texture = null }) => {
    const n = rows.length;
    const positions = new Float32Array(n * 3);
    const radii = new Float32Array(n);
    const sizes = new Float32Array(n);
    const kept = new Uint8Array(n);
    const matrix = new Float32Array(n * 16);
    const anchor = new Float32Array(n);
    const bend = new Float32Array(n * 3);
    const shade = new Float32Array(n);
    const color = new Float32Array(n * 3);
    const obj = new THREE.Object3D();
    for (let i = 0; i < n; i++) {
      const r = rows[i];
      obj.position.set(r.x, r.y, r.z);
      obj.scale.set(r.sx ?? 1, r.sy ?? 1, r.sz ?? 1);
      obj.rotation.set(0, r.ry ?? 0, 0);
      obj.updateMatrix();
      obj.matrix.toArray(matrix, i * 16);
      positions.set([r.x, r.y, r.z], i * 3);
      radii[i] = r.radius ?? Math.max(r.sx ?? 1, r.sy ?? 1, r.sz ?? 1);
      sizes[i] = r.size ?? radii[i];
      kept[i] = r.kept ?? ((1 << levels.length) - 1);
      anchor[i] = r.anchor ?? 0;
      bend.set([0, 1, 0], i * 3);
      shade[i] = r.shade ?? 0.1;
      color.set(r.color ?? [0.25, 0.55, 0.18], i * 3);
    }
    levels.set = setName;
    const lod = createLodChunk({
      positions, radii, sizes, kept,
      fields: [
        { name: "matrix", size: 16, data: matrix },
        { name: "anchorHeight", size: 1, data: anchor },
        { name: "bendNormal", size: 3, data: bend },
        { name: "canopyShade", size: 1, data: shade },
        { name: "color", size: 3, data: color },
      ],
      levels,
    });
    const mat = new THREE.MeshStandardMaterial({ name: matName, map: texture });
    lod.meshes = levels.map((lvl, l) => (l === 0 ? new THREE.InstancedMesh(lvl.geometry, mat, n) : null));
    land.userData.lodChunks.push(lod);
  };

  // 2. Large wall-like rock boulder right in front of the camera at (0, 2, 10)
  //    to create a guaranteed Hi-Z occluder for plants placed at (0, 1.5, 22).
  const rockGeo0 = new THREE.BoxGeometry(8, 6, 1.2);
  const rockGeo1 = new THREE.BoxGeometry(8, 6, 1.2);
  makeChunk({
    setName: "boulders#0",
    matName: "rock",
    levels: [{ geometry: rockGeo0, grow: 1, px: Infinity }, { geometry: rockGeo1, grow: 1, px: 100 }],
    rows: [
      { x: 0, y: 2.5, z: 10, sx: 1, sy: 1, sz: 1, radius: 5.1, size: 5.1, color: [0.45, 0.43, 0.4] },
    ],
  });

  // 3. Foliage plants:
  //    - inst 0: visible foreground at (-3, 1.5, 6), non-fading LOD 0
  //    - inst 1: hidden strictly BEHIND the rock wall at (0, 1.5, 20) -> MUST be Hi-Z occluded!
  //    - inst 2: BEHIND the camera at (0, 1.5, -15) -> MUST be frustum culled!
  //    - inst 3: placed right inside the LOD 0->1 cross-fade band -> MUST emit 2 dither rows!
  const shootGeo0 = new THREE.BoxGeometry(1.2, 1.2, 1.2);
  const shootGeo1 = new THREE.BoxGeometry(1.0, 1.0, 1.0);
  // Add leafFlutter attribute for motion testing.
  for (const g of [shootGeo0, shootGeo1]) {
    const fl = new Float32Array(g.attributes.position.count * 2);
    for (let i = 0; i < g.attributes.position.count; i++) { fl[i * 2] = 0.3; fl[i * 2 + 1] = 1.0; }
    g.setAttribute("leafFlutter", new THREE.BufferAttribute(fl, 2));
  }
  // At lodScale = 1, size = 0.5, px = 97.2 -> level 1 start = 2*0.5*972/97.2 = 10.0 m;
  // fade band = [8.75, 10.0] in dEdge = d - r! With r = 0.5, d = 9.9 -> dEdge = 9.4 (mid-fade!).
  makeChunk({
    setName: "shoots#1",
    matName: "shoots",
    levels: [
      { geometry: shootGeo0, grow: 1, px: Infinity },
      { geometry: shootGeo1, grow: 1.15, px: 97.2 },
    ],
    rows: [
      { x: -3.2, y: 1.4, z: 5.5, sx: 0.5, sy: 0.5, sz: 0.5, radius: 0.5, size: 0.5, anchor: 0, color: [0.22, 0.58, 0.18] },
      { x: 0.0, y: 1.5, z: 22.0, sx: 0.4, sy: 0.4, sz: 0.4, radius: 0.4, size: 0.5, anchor: 0, color: [0.22, 0.58, 0.18] },
      { x: 0.0, y: 1.5, z: -15.0, sx: 0.5, sy: 0.5, sz: 0.5, radius: 0.5, size: 0.5, anchor: 0, color: [0.22, 0.58, 0.18] },
      { x: 3.4, y: 1.4, z: 9.3, sx: 0.5, sy: 0.5, sz: 0.5, radius: 0.5, size: 0.5, anchor: 0, color: [0.28, 0.62, 0.2] },
    ],
  });

  // 4. One bark trunk on the left at (-5, 1.5, 7) to exercise MAT_BARK shading.
  const woodGeo = new THREE.CylinderGeometry(0.4, 0.4, 3, 6, 1, true);
  makeChunk({
    setName: "wood#2",
    matName: "wood",
    levels: [{ geometry: woodGeo, grow: 1, px: Infinity }],
    rows: [{ x: -5.2, y: 1.5, z: 7.5, sx: 1, sy: 1, sz: 1, radius: 1.6, size: 0.4, anchor: 0, color: [0.35, 0.25, 0.17] }],
  });

  // 5. Cutout shrub texture (4x4 opaque center, transparent border).
  const leafPixels = new Uint8Array(4 * 4 * 4);
  for (let i = 0; i < 16; i++) {
    leafPixels[i * 4 + 0] = 110;
    leafPixels[i * 4 + 1] = 180;
    leafPixels[i * 4 + 2] = 90;
    leafPixels[i * 4 + 3] = 255;
  }
  const shootTex = new THREE.DataTexture(leafPixels, 4, 4);
  const shrubGeo = new THREE.PlaneGeometry(1.5, 1.5);
  makeChunk({
    setName: "shrubs#3",
    matName: "shrubs",
    texture: shootTex,
    levels: [{ geometry: shrubGeo, grow: 1, px: Infinity }],
    rows: [{ x: -1.6, y: 1.0, z: 5.0, sx: 1, sy: 1, sz: 1, radius: 1.1, size: 1.1, anchor: 0, color: [0.25, 0.45, 0.2] }],
  });

  land.userData.forestShared = {
    surfaceField: { value: { image: { data: new Uint8Array(16 * 16).fill(128), width: 16, height: 16 } } },
    surfaceVolume: { value: { image: { data: new Uint8Array(8 * 8 * 8).fill(128), width: 8, height: 8, depth: 8 } } },
    groundField: { value: { image: { data: new Uint16Array(4 * 4 * 4), width: 4, height: 4 } } },
    groundRect: { value: new THREE.Vector4(0, 0, 1, 1) },
  };

  return packForestScene(land, { obstacles: null }, 1);
}

async function readTexture2D(device, tex, width, height, bytesPerPixel, mipLevel = 0) {
  const unalignedRow = width * bytesPerPixel;
  const bytesPerRow = Math.ceil(unalignedRow / 256) * 256;
  const staging = device.createBuffer({
    size: bytesPerRow * height,
    usage: (globalThis.GPUBufferUsage?.COPY_DST ?? 8) | (globalThis.GPUBufferUsage?.MAP_READ ?? 1),
  });
  const enc = device.createCommandEncoder();
  enc.copyTextureToBuffer({ texture: tex, mipLevel }, { buffer: staging, bytesPerRow }, [width, height]);
  device.queue.submit([enc.finish()]);
  await staging.mapAsync(globalThis.GPUMapMode?.READ ?? 1);
  const raw = new Uint8Array(staging.getMappedRange()).slice();
  staging.unmap();
  staging.destroy();
  const out = new Uint8Array(width * height * bytesPerPixel);
  for (let y = 0; y < height; y++) {
    out.set(raw.subarray(y * bytesPerRow, y * bytesPerRow + unalignedRow), y * unalignedRow);
  }
  return out;
}

// Plain-JS conservative NPOT min-reduction matching hiz-depth.wgsl & hiz-mip.wgsl.
function buildHizJS(depthF32, srcW, srcH) {
  const mips = [];
  let cur = depthF32;
  let w = srcW, h = srcH;
  let dstW = Math.max(1, w >> 1);
  let dstH = Math.max(1, h >> 1);
  while (true) {
    const next = new Float32Array(dstW * dstH);
    const oddX = (w & 1) !== 0 && w > 1;
    const oddY = (h & 1) !== 0 && h > 1;
    for (let y = 0; y < dstH; y++) {
      for (let x = 0; x < dstW; x++) {
        const sx = x * 2, sy = y * 2;
        const at = (ix, iy) => cur[Math.min(iy, h - 1) * w + Math.min(ix, w - 1)];
        let d = Math.min(at(sx, sy), at(sx + 1, sy), at(sx, sy + 1), at(sx + 1, sy + 1));
        if (oddX) d = Math.min(d, at(sx + 2, sy), at(sx + 2, sy + 1));
        if (oddY) d = Math.min(d, at(sx, sy + 2), at(sx + 1, sy + 2));
        if (oddX && oddY) d = Math.min(d, at(sx + 2, sy + 2));
        next[y * dstW + x] = d;
      }
    }
    mips.push({ w: dstW, h: dstH, data: next });
    if (dstW === 1 && dstH === 1) break;
    cur = next;
    w = dstW;
    h = dstH;
    dstW = Math.max(1, w >> 1);
    dstH = Math.max(1, h >> 1);
  }
  return mips;
}

test("GPU compute culling, NPOT Hi-Z pyramid, visibility, tile classification, shading, and motion vectors match JS references", async () => {
  const gpu = await init();
  const device = gpu.gpu;
  try {
    const packed = buildSyntheticLand();
    const shaders = await loadNodeShaders();
    const renderer = createCoreRenderer(device, packed, shaders, { presentationFormat: "rgba8unorm" });
    // Intentionally odd NPOT resolution to stress conservative Hi-Z downsampling.
    const W = 131, H = 83;
    renderer.resize(W, H);

    // Camera at (0, 2, 0) looking straight down +Z coast (yaw = 0 -> azimuth = -PI/4).
    const cam0 = { eye: [0, 2.0, 0], azimuth: -Math.PI / 4, pitch: -0.05, cat: [0, 0, 5] };
    const lighting = evaluateLighting({ minutes: 750, weatherName: "clear" });

    // Create offscreen present target to test present.wgsl end-to-end as well.
    const presentTex = device.createTexture({
      size: [W, H],
      format: "rgba8unorm",
      usage: (globalThis.GPUTextureUsage?.RENDER_ATTACHMENT ?? 16) | (globalThis.GPUTextureUsage?.COPY_SRC ?? 1),
    });
    const presentView = presentTex.createView();

    // ---- 1. Test full pipeline with frustum + LOD + Hi-Z ON -----------------
    const motion0 = {
      ...defaultMotionState(),
      breezeStrength: 1.2,
      breezeTime: 1.0,
      gustTravel: 2.0,
      breezeDir: [1, 0],
      windOn: 1,
    };
    renderer.render({
      camera: cam0,
      lighting,
      motion: motion0,
      switches: DEFAULT_SWITCHES,
      lodScale: 1.0,
      targetView: presentView,
    });
    const statsFull = await renderer.readStats();

    // Total instances: 1 rock + 4 shoots + 1 wood + 1 shrub = 7.
    assert.equal(statsFull.total.instances, 7);
    // inst 2 (behind camera at z=-15) MUST be frustum culled!
    // Remaining after frustum: 1 rock + 3 shoots + 1 wood + 1 shrub = 6.
    assert.equal(statsFull.afterFrustum.instances, 6, `expected 6 after frustum, got ${statsFull.afterFrustum.instances}`);
    // inst 3 at (3.4, 1.4, 9.3) is at d = 9.919 m -> dEdge = 9.419 m inside [8.75, 10.0],
    // so it emits BOTH LOD 0 and LOD 1 into the dither bin!
    // Before Hi-Z, active LOD rows = 1 rock + (1+1+2) shoots + 1 wood + 1 shrub = 7.
    assert.equal(statsFull.afterLod.instances, 7, `expected 7 active LOD rows (with 2-level cross-fade), got ${statsFull.afterLod.instances}`);
    // inst 1 at (0, 1.5, 22) is strictly behind the 8x6 rock wall at z=10 -> Hi-Z MUST cull it!
    // After Hi-Z: 7 - 1 = 6 surviving rows!
    assert.equal(statsFull.afterOcclusion.instances, 6, `expected 6 after Hi-Z occlusion, got ${statsFull.afterOcclusion.instances}`);
    // Opaque vs Dither vs Cutout split:
    //   opaque: 1 rock + 1 shoot (inst 0) + 1 wood = 3
    //   dither: 2 rows (inst 3 fine+coarse cross-fade)
    //   cutout: 1 shrub
    assert.equal(statsFull.bins.opaqueInstances, 3, "expected 3 opaque instances");
    assert.equal(statsFull.bins.ditherInstances, 2, "expected 2 cross-fading dither instances");
    assert.equal(statsFull.bins.cutoutInstances, 1, "expected 1 cutout shrub instance");

    // ---- 2. Verify Hi-Z OFF lets the occluded plant behind the rock survive -
    renderer.render({
      camera: cam0,
      lighting,
      motion: motion0,
      switches: { ...DEFAULT_SWITCHES, occlusion: false },
      lodScale: 1.0,
      targetView: presentView,
    });
    const statsNoOcc = await renderer.readStats();
    assert.equal(statsNoOcc.afterOcclusion.instances, 7, "disabling Hi-Z must restore the occluded plant");

    // ---- 3. Verify Frustum OFF restores the behind-camera plant -------------
    renderer.render({
      camera: cam0,
      lighting,
      motion: motion0,
      switches: { ...DEFAULT_SWITCHES, frustum: false, occlusion: false },
      lodScale: 1.0,
      targetView: presentView,
    });
    const statsNoFrust = await renderer.readStats();
    assert.equal(statsNoFrust.afterFrustum.instances, 7, "disabling frustum must keep behind-camera plant");

    // ---- 4. Verify ditherSplit OFF routes all non-cutout to dither ----------
    renderer.render({
      camera: cam0,
      lighting,
      motion: motion0,
      switches: { ...DEFAULT_SWITCHES, ditherSplit: false, occlusion: false },
      lodScale: 1.0,
      targetView: presentView,
    });
    const statsNoSplit = await renderer.readStats();
    assert.equal(statsNoSplit.bins.opaqueInstances, 0, "ditherSplit=false sends zero instances to opaque bins");
    assert.equal(statsNoSplit.bins.ditherInstances, 6, "ditherSplit=false routes all 6 non-cutout rows to dither");

    // ---- 5. Render Frame 0 and Frame 1 (with camera shift + wind + push + wake)
    //         and verify NPOT Hi-Z, tile classification, HDR shading, and MVs!
    renderer.resetHistory();
    renderer.render({
      camera: cam0,
      lighting,
      motion: motion0,
      switches: DEFAULT_SWITCHES,
      lodScale: 1.0,
      targetView: presentView,
    });

    // Verify NPOT Hi-Z mip chain against JS conservative min-reduction!
    const depthBytes = await readTexture2D(device, renderer.textures.depthTex, W, H, 4);
    const depthF32 = new Float32Array(depthBytes.buffer, depthBytes.byteOffset, W * H);
    // Note: depthTex has Phase 2 plants too; test Hi-Z specifically with visMain=false
    // so depthTex matches the exact Phase 1 occluder depth that fed Hi-Z!
    renderer.render({
      camera: cam0,
      lighting,
      motion: motion0,
      switches: { ...DEFAULT_SWITCHES, visMain: false },
      lodScale: 1.0,
      targetView: presentView,
    });
    const occDepthBytes = await readTexture2D(device, renderer.textures.depthTex, W, H, 4);
    const occDepthF32 = new Float32Array(occDepthBytes.buffer, occDepthBytes.byteOffset, W * H);
    const expectedMips = buildHizJS(occDepthF32, W, H);
    const [hizW, hizH, hizMipCount] = renderer.hizSize;
    assert.equal(hizMipCount, expectedMips.length);
    for (let m = 0; m < hizMipCount; m++) {
      const mw = Math.max(1, hizW >> m);
      const mh = Math.max(1, hizH >> m);
      const gotBytes = await readTexture2D(device, renderer.textures.hizTex, mw, mh, 4, m);
      const got = new Float32Array(gotBytes.buffer, gotBytes.byteOffset, mw * mh);
      const ref = expectedMips[m].data;
      let maxDiff = 0;
      for (let i = 0; i < ref.length; i++) maxDiff = Math.max(maxDiff, Math.abs(got[i] - ref[i]));
      assert.ok(maxDiff < 1e-6, `Hi-Z mip ${m} (${mw}x${mh}) maxDiff ${maxDiff}`);
    }

    // Now render 2 full frames with camera translation + wind advance -> check vis, tiles, HDR, MVs!
    renderer.resetHistory();
    renderer.render({
      camera: cam0,
      lighting,
      motion: motion0,
      switches: DEFAULT_SWITCHES,
      lodScale: 1.0,
      targetView: presentView,
    });

    const cam1 = { ...cam0, eye: [0.25, 2.0, 0.15] };
    const motion1 = {
      ...motion0,
      breezeTime: 1.35,
      gustTravel: 3.8,
      catPush: [-3.1, 5.4, 0.4, 1.0],
      pushBounds: [-3.6, 4.9, -2.6, 5.9],
      wakeSource: [-3.0, 0, -5.0, 0.5],
      wakeFront: [0.8, 0.6, 1.0, 0.0],
      wakeWave: [0.8, 0.6, 1.5, 1.0],
      wakeEcho: [0.8, 0.6, 1.0, 0.8],
    };
    renderer.render({
      camera: cam1,
      lighting,
      motion: motion1,
      switches: DEFAULT_SWITCHES,
      lodScale: 1.0,
      targetView: presentView,
    });
    const stats1 = await renderer.readStats();

    // Read visTex, hdrTex, motionTex, and presentTex.
    const visBytes = await readTexture2D(device, renderer.textures.visTex, W, H, 4);
    const visU32 = new Uint32Array(visBytes.buffer, visBytes.byteOffset, W * H);
    const hdrBytes = await readTexture2D(device, renderer.textures.hdrTex, W, H, 8);
    const hdrU16 = new Uint16Array(hdrBytes.buffer, hdrBytes.byteOffset, W * H * 4);
    const motBytes = await readTexture2D(device, renderer.textures.motionTex, W, H, 8);
    const motU16 = new Uint16Array(motBytes.buffer, motBytes.byteOffset, W * H * 4);
    const srgbBytes = await readTexture2D(device, presentTex, W, H, 4);

    // Check that sky, terrain, rock, and plant visibility IDs are all present.
    let nSky = 0, nTerrain = 0, nRock = 0, nPlant = 0;
    const tilesX = Math.ceil(W / 8), tilesY = Math.ceil(H / 8);
    const skyTileSet = new Set(), terTileSet = new Set(), rockTileSet = new Set();
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const v = visU32[y * W + x];
        const tid = (y >> 3) * tilesX + (x >> 3);
        if (v === 0) { nSky++; skyTileSet.add(tid); }
        // Bit 31 alone: terrain (with bit 30, a near-ground clump; 30 and 29, a landmark).
        else if ((v & 0xC0000000) >>> 0 === 0x80000000) { nTerrain++; terTileSet.add(tid); }
        else if (v & 0x80000000) { /* clump or landmark */ }
        else if (v & 0x40000000) { nRock++; rockTileSet.add(tid); }
        else { nPlant++; }
      }
    }
    assert.ok(nSky > 100, `expected sky pixels, got ${nSky}`);
    assert.ok(nTerrain > 100, `expected terrain pixels, got ${nTerrain}`);
    assert.ok(nRock > 100, `expected rock pixels, got ${nRock}`);
    assert.ok(nPlant > 50, `expected plant pixels, got ${nPlant}`);

    // Verify GPU tile classification matches plain-JS tile counts exactly!
    assert.equal(stats1.tiles.sky, skyTileSet.size, "sky tile count matches JS");
    assert.equal(stats1.tiles.terrain, terTileSet.size, "terrain tile count matches JS");
    assert.equal(stats1.tiles.rock, rockTileSet.size, "rock tile count matches JS");
    assert.ok(stats1.tiles.foliage > 0, "foliage tiles classified");
    assert.ok(stats1.tiles.bark > 0, "bark tiles classified");

    // Verify every shaded HDR pixel is finite and non-negative, and present has variation.
    let nonZeroHdr = 0;
    let maxTerrainMv = 0;
    let maxPlantDisp = 0;
    let checkedTerrainMv = 0;
    const mats0 = buildCameraMatrices(cam0, W, H);
    const mats1 = buildCameraMatrices(cam1, W, H);
    const inv1 = new THREE.Matrix4().fromArray(mats1.invViewProjUnjittered);
    const vp0 = new THREE.Matrix4().fromArray(mats0.viewProjUnjittered);
    const vp1 = new THREE.Matrix4().fromArray(mats1.viewProjUnjittered);
    const depth1Bytes = await readTexture2D(device, renderer.textures.depthTex, W, H, 4);
    const depth1F32 = new Float32Array(depth1Bytes.buffer, depth1Bytes.byteOffset, W * H);

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const r = fromF16(hdrU16[i * 4]);
        const g = fromF16(hdrU16[i * 4 + 1]);
        const b = fromF16(hdrU16[i * 4 + 2]);
        assert.ok(Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b), `NaN/Inf HDR at (${x},${y})`);
        if (r + g + b > 0.01) nonZeroHdr++;

        const mvX = fromF16(motU16[i * 4]);
        const mvY = fromF16(motU16[i * 4 + 1]);
        const disp = fromF16(motU16[i * 4 + 3]);
        assert.ok(Number.isFinite(mvX) && Number.isFinite(mvY), `NaN MV at (${x},${y})`);

        const v = visU32[i];
        if ((v & 0xC0000000) >>> 0 === 0x80000000) {
          // Verify static terrain pixel motion vector matches JS reprojection!
          const ndcX = ((x + 0.5) / W) * 2 - 1;
          const ndcY = 1 - ((y + 0.5) / H) * 2;
          const ndcZ = depth1F32[i];
          const wp = new THREE.Vector4(ndcX, ndcY, ndcZ, 1).applyMatrix4(inv1);
          wp.divideScalar(wp.w);
          const cCurr = wp.clone().applyMatrix4(vp1);
          const cPrev = wp.clone().applyMatrix4(vp0);
          const uvCurrX = (cCurr.x / cCurr.w) * 0.5 + 0.5;
          const uvCurrY = 0.5 - (cCurr.y / cCurr.w) * 0.5;
          const uvPrevX = (cPrev.x / cPrev.w) * 0.5 + 0.5;
          const uvPrevY = 0.5 - (cPrev.y / cPrev.w) * 0.5;
          const refVx = uvPrevX - uvCurrX;
          const refVy = uvPrevY - uvCurrY;
          const err = Math.hypot(mvX - refVx, mvY - refVy);
          assert.ok(err < 2e-3, `terrain MV mismatch at (${x},${y}): got (${mvX},${mvY}) ref (${refVx},${refVy})`);
          maxTerrainMv = Math.max(maxTerrainMv, Math.hypot(mvX, mvY));
          checkedTerrainMv++;
        } else if (v !== 0 && !(v & 0x40000000)) {
          maxPlantDisp = Math.max(maxPlantDisp, disp);
        }
      }
    }
    assert.equal(nonZeroHdr, W * H, "every pixel should have valid positive HDR radiance");

    // The visibility pass's barycentrics: terrain pixels match plain-JS
    // perspective-correct barycentrics of their triangle at the pixel centre;
    // every covered pixel's weights are non-negative and sum to at most 1.
    const baryBytes = await readTexture2D(device, renderer.textures.baryTex, W, H, 4);
    const baryU32 = new Uint32Array(baryBytes.buffer, baryBytes.byteOffset, W * H);
    const tv = new Float32Array(packed.terrain.vertices.buffer, packed.terrain.vertices.byteOffset, packed.terrain.vertices.byteLength / 4);
    const vpJ = mats1.viewProj;
    const clipOf = (vi) => {
      const x = tv[vi * 9], y = tv[vi * 9 + 1], z = tv[vi * 9 + 2];
      return [0, 1, 3].map((r) => vpJ[r] * x + vpJ[4 + r] * y + vpJ[8 + r] * z + vpJ[12 + r]);
    };
    const cutouts = packed.geoList.filter(g => g.flags & GEO_FLAG_CUTOUT);
    let checkedBary = 0, maxBaryErr = 0;
    for (let i = 0; i < W * H; i++) {
      const v = visU32[i];
      if (v === 0) continue;
      const slot = v & 0x40000000 ? (v >>> 12) & 0x3ffff : (v >>> 9) - 1;
      const hasMip = DEFAULT_SWITCHES.cutoutMip && !(v & 0x80000000) &&
        cutouts.some(g => slot >= g.sliceStart && slot < g.sliceStart + g.sliceCap);
      const bits = hasMip ? 12 : 16;
      const mask = (1 << bits) - 1;
      const b0 = (baryU32[i] & mask) / mask, b1 = ((baryU32[i] >>> bits) & mask) / mask;
      assert.ok(b0 + b1 <= 1 + 1e-4, `barycentrics sum past 1 at pixel ${i}`);
      if ((v & 0xC0000000) >>> 0 !== 0x80000000) continue;
      const tri = v & 0x7fffffff;
      const [c0, c1, c2] = [0, 1, 2].map((k) => clipOf(packed.terrain.indices[tri * 3 + k]));
      const px = ((i % W) + 0.5) / W * 2 - 1, py = 1 - (Math.floor(i / W) + 0.5) / H * 2;
      // 2D homogeneous barycentrics: solve for weights of (x/w, y/w) at the pixel, then perspective-correct.
      const p = [c0, c1, c2].map((c) => [c[0] / c[2], c[1] / c[2], 1 / c[2]]);
      const det = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1]);
      if (Math.abs(det) < 1e-9) continue;
      const s1 = ((px - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (py - p[0][1])) / det;
      const s2 = ((p[1][0] - p[0][0]) * (py - p[0][1]) - (px - p[0][0]) * (p[1][1] - p[0][1])) / det;
      const s0 = 1 - s1 - s2;
      const w = s0 * p[0][2] + s1 * p[1][2] + s2 * p[2][2];
      const ref0 = (s0 * p[0][2]) / w, ref1 = (s1 * p[1][2]) / w;
      if (Math.min(s0, s1, s2) < 0.01) continue; // edge pixels: rasteriser tie rules
      maxBaryErr = Math.max(maxBaryErr, Math.abs(ref0 - b0), Math.abs(ref1 - b1));
      checkedBary++;
    }
    assert.ok(checkedBary > 100, `expected terrain barycentric checks, got ${checkedBary}`);
    assert.ok(maxBaryErr < 2e-3, `terrain barycentrics differ from JS by ${maxBaryErr}`);
    assert.ok(checkedTerrainMv > 100 && maxTerrainMv > 0.005, "static terrain has exact non-zero camera motion vectors");
    assert.ok(maxPlantDisp > 0.01, `moving plants must report non-zero prev->curr world displacement (got ${maxPlantDisp})`);

    // Present sRGB pixels must be non-uniform (not blank/black).
    let minLuma = 255, maxLuma = 0;
    for (let i = 0; i < W * H; i++) {
      const l = srgbBytes[i * 4] * 0.21 + srgbBytes[i * 4 + 1] * 0.72 + srgbBytes[i * 4 + 2] * 0.07;
      if (l < minLuma) minLuma = l;
      if (l > maxLuma) maxLuma = l;
    }
    assert.ok(maxLuma - minLuma > 30, `expected visible image contrast in present output (luma ${minLuma}..${maxLuma})`);

    presentTex.destroy();
    renderer.dispose();
  } finally {
    gpu.dispose();
  }
});
