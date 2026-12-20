// Parity, shade-ratio, linear-mip, budget, and switch tests for the core's
// baked and live island surfaces (ground, rock, bark, contact, foliage).
// Every test compares real GPU output against independent plain-JS evaluations
// of the live game's GLSL formulas (src/forest.js & src/landscape.js).
import test from "node:test";
import assert from "node:assert/strict";
import { init } from "vgpu/node";
import * as THREE from "three";
import { createLodChunk } from "../src/instance-lod.js";
import { shoreDistance } from "../src/terrain.js";
import { buildIslandCoreData, packForestScene } from "../src/core/pack.js";
import { evaluateLighting, shelterFromOpen } from "../src/core/lighting.js";
import { createCameras } from "../src/core/cameras.js";
import { loadNodeShaders } from "../src/core/shaders-node.js";
import { createCoreRenderer, DEFAULT_SWITCHES } from "../src/core/renderer.js";
import { SURFACE_DEFAULT_SWITCHES } from "../src/core/surfaces.js";

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const mix = (a, b, t) => a + (b - a) * t;
const mix3 = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const mul3 = (a, b) => [a[0] * b[0], a[1] * b[1], a[2] * b[2]];
const scale3 = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const fract = (x) => x - Math.floor(x);
const step = (e, x) => (x < e ? 0 : 1);

// Plain-JS twins of DETAIL_GLSL (forest.js:1600-1616) using hardware linear texture sampling.
function dHash(px, py) {
  let qx = fract(px * 0.1031), qy = fract(py * 0.1031), qz = fract(px * 0.1031);
  if (qx < 0) qx += 1; if (qy < 0) qy += 1; if (qz < 0) qz += 1;
  const d = qx * (qy + 33.33) + qy * (qz + 33.33) + qz * (qx + 33.33);
  const f = fract(((qx + d) + (qy + d)) * (qz + d));
  return f < 0 ? f + 1 : f;
}

// Exact DETAIL_GLSL dNoise: cubic-smoothed bilinear repeat sample of r8unorm surfaceField.
function sampleSurfaceField(sf, px, py) {
  const W = sf.width, H = sf.height, data = sf.data;
  const fx = px - Math.floor(px), fy = py - Math.floor(py);
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const sx = Math.floor(px) + ux, sy = Math.floor(py) + uy;
  const x0 = Math.floor(sx), y0 = Math.floor(sy);
  const tx = sx - x0, ty = sy - y0;
  const ix0 = ((x0 % W) + W) % W, ix1 = (ix0 + 1) % W;
  const iy0 = ((y0 % H) + H) % H, iy1 = (iy0 + 1) % H;
  const c00 = data[iy0 * W + ix0] / 255;
  const c10 = data[iy0 * W + ix1] / 255;
  const c01 = data[iy1 * W + ix0] / 255;
  const c11 = data[iy1 * W + ix1] / 255;
  return mix(mix(c00, c10, tx), mix(c01, c11, tx), ty);
}

// Bilinear clamp-to-edge sample of groundField.g (contact shade).
function sampleGroundFieldContact(packed, cx, cz) {
  const gf = packed.textures.groundField;
  const rect = packed.textures.groundRect;
  if (!gf || !rect) return 0;
  const u = clamp((cx - rect[0]) * rect[2], 0, 1);
  const v = clamp((cz - rect[1]) * rect[3], 0, 1);
  const fx = clamp(u * gf.width - 0.5, 0, gf.width - 1);
  const fy = clamp(v * gf.height - 0.5, 0, gf.height - 1);
  const x0 = Math.floor(fx), y0 = Math.floor(fy);
  const x1 = Math.min(x0 + 1, gf.width - 1), y1 = Math.min(y0 + 1, gf.height - 1);
  const tx = fx - x0, ty = fy - y0;
  const g = (x, y) => THREE.DataUtils.fromHalfFloat(gf.data[(y * gf.width + x) * 4 + 1]);
  return mix(mix(g(x0, y0), g(x1, y0), tx), mix(g(x0, y1), g(x1, y1), tx), ty);
}

// Exact periodic 3D value noise from surfaceVolume bytes (matches bake-rock / bake-bark).
function tileNoise3(sv, uv, period, shift) {
  const W = sv.width, H = sv.height, data = sv.data;
  const px = uv[0] * period[0], py = uv[1] * period[1], pz = uv[2] * period[2];
  const ix = Math.floor(px), iy = Math.floor(py), iz = Math.floor(pz);
  const fx = px - ix, fy = py - iy, fz = pz - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);
  const perX = Math.max(1, Math.trunc(period[0]));
  const perY = Math.max(1, Math.trunc(period[1]));
  const perZ = Math.max(1, Math.trunc(period[2]));
  const x0 = ((ix % perX) + perX) % perX, x1 = (x0 + 1) % perX;
  const y0 = ((iy % perY) + perY) % perY, y1 = (y0 + 1) % perY;
  const z0 = ((iz % perZ) + perZ) % perZ, z1 = (z0 + 1) % perZ;
  const at = (x, y, z) => {
    const xi = (x + shift[0]) & 63;
    const yi = (y + shift[1]) & 63;
    const zi = (z + shift[2]) & 63;
    return data[(zi * H + yi) * W + xi] / 255;
  };
  const c00 = mix(at(x0, y0, z0), at(x1, y0, z0), ux);
  const c10 = mix(at(x0, y1, z0), at(x1, y1, z0), ux);
  const c01 = mix(at(x0, y0, z1), at(x1, y0, z1), ux);
  const c11 = mix(at(x0, y1, z1), at(x1, y1, z1), ux);
  return mix(mix(c00, c10, uy), mix(c01, c11, uy), uz);
}

// Unpack terrain grid vertex colour & masks matching pack.js layout (9 x 4B = 36 B per vert).
function sampleTerrainVertexGrid(packed, uvx, uvy) {
  const { grid, vertices } = packed.terrain;
  const f32 = new Float32Array(vertices.buffer, vertices.byteOffset, vertices.byteLength / 4);
  const u32 = new Uint32Array(vertices.buffer, vertices.byteOffset, vertices.byteLength / 4);
  const gx = clamp(uvx * grid.segments, 0, grid.segments - 1e-4);
  const gz = clamp(uvy * grid.segments, 0, grid.segments - 1e-4);
  const ix = Math.floor(gx), iz = Math.floor(gz);
  const fx = gx - ix, fz = gz - iz;
  const ix1 = Math.min(ix + 1, grid.nx - 1), iz1 = Math.min(iz + 1, grid.nx - 1);
  const unpack2f16 = (u) => [THREE.DataUtils.fromHalfFloat(u & 0xffff), THREE.DataUtils.fromHalfFloat(u >>> 16)];
  const unpack4u8 = (u) => [(u & 255) / 255, ((u >>> 8) & 255) / 255, ((u >>> 16) & 255) / 255, ((u >>> 24) & 255) / 255];
  const readV = (vx, vz) => {
    const o = (vz * grid.nx + vx) * 9;
    const rg = unpack2f16(u32[o + 5]);
    const bs = unpack2f16(u32[o + 6]);
    return {
      col: [rg[0], rg[1], bs[0]],
      shade: bs[1],
      m0: unpack4u8(u32[o + 7]),
      m1: unpack4u8(u32[o + 8]),
      inland: f32[o + 3],
    };
  };
  const v00 = readV(ix, iz), v10 = readV(ix1, iz), v01 = readV(ix, iz1), v11 = readV(ix1, iz1);
  const w00 = (1 - fx) * (1 - fz), w10 = fx * (1 - fz), w01 = (1 - fx) * fz, w11 = fx * fz;
  const b3 = (k) => [
    v00[k][0] * w00 + v10[k][0] * w10 + v01[k][0] * w01 + v11[k][0] * w11,
    v00[k][1] * w00 + v10[k][1] * w10 + v01[k][1] * w01 + v11[k][1] * w11,
    v00[k][2] * w00 + v10[k][2] * w10 + v01[k][2] * w01 + v11[k][2] * w11,
  ];
  const b4 = (k) => [
    v00[k][0] * w00 + v10[k][0] * w10 + v01[k][0] * w01 + v11[k][0] * w11,
    v00[k][1] * w00 + v10[k][1] * w10 + v01[k][1] * w01 + v11[k][1] * w11,
    v00[k][2] * w00 + v10[k][2] * w10 + v01[k][2] * w01 + v11[k][2] * w11,
    v00[k][3] * w00 + v10[k][3] * w10 + v01[k][3] * w01 + v11[k][3] * w11,
  ];
  return { col: b3("col"), m0: b4("m0"), m1: b4("m1"), shade: v00.shade * w00 + v10.shade * w10 + v01.shade * w01 + v11.shade * w11 };
}

// Independent plain-JS evaluator of live GROUND_COLOUR_GLSL macro albedo & roughness
// (src/forest.js lines 920-1285, at mid/macro pixel footprint where high-freq micro
// averages to its analytical mean — matching what groundColorTex bakes).
function evalLiveGroundMacroJS(packed, uvx, uvy) {
  const { grid } = packed.terrain;
  const sf = packed.textures.surfaceField;
  const dNoise = (x, y) => sampleSurfaceField(sf, x, y);
  const cx = grid.x0 + uvx * grid.spanX;
  const cz = grid.z0 + uvy * grid.spanZ;
  const ts = sampleTerrainVertexGrid(packed, uvx, uvy);
  let col = scale3(ts.col, 1 - 0.18 * sampleGroundFieldContact(packed, cx, cz));
  const [mottled, rocky, litter, grassy] = ts.m0;
  const sourfig = ts.m1[1];
  const inland = shoreDistance(cx, cz);

  const grain = 0.5;
  const dry = smoothstep(1.2, 3.0, inland) * (1 - smoothstep(6.0, 11.0, inland));
  const ripple = dry > 0 ? Math.sin((cx * 0.44 + cz * 0.9) * 9 + dNoise(cx * 0.8, cz * 0.8) * 6) : 0;
  const wet = 1 - smoothstep(0.1, 1.6, inland + (mottled - 0.5) * 0.8);

  col = scale3(col, 0.69 + grain * mix(0.48, 0.14, wet) + (mottled - 0.5) * 0.35);
  col = scale3(col, 1 + ripple * 0.06 * dry);

  const damp = inland > 1.0 && inland < 4.8
    ? smoothstep(1.0, 1.8, inland) * (1 - smoothstep(2.4, 4.0, inland + (dNoise(cx * 0.45, cz * 0.45) - 0.5) * 1.6))
    : 0;
  col = mul3(col, mix3([1, 1, 1], [0.8, 0.8, 0.82], damp));

  let strandWrack = 0;
  if (inland > 2.65 && inland < 6.55) {
    const strand = inland - (4.6 + (dNoise(cx * 0.22, cz * 0.22) - 0.5) * 2.4);
    strandWrack = Math.exp(-strand * strand * 9) * smoothstep(0.4, 0.62, dNoise(cx * 0.35 + 21, cz * 0.35 + 21));
  }
  if (strandWrack > 0.01) {
    col = mix3(col, [0.13, 0.1, 0.06], strandWrack * 0.31 * 0.52);
    col = mix3(col, [0.78, 0.74, 0.68], strandWrack * 0.08 * 0.6);
  }
  col = mix3(col, mul3(col, [0.74, 0.72, 0.7]), wet);

  if (rocky > 0.01) {
    // The (5, 15) octave is baked at its mean; the detail tile carries it.
    const strata = dNoise(cx * 2, cz * 7) * 0.6 + 0.5 * 0.4;
    let granite = mix3([0.16, 0.15, 0.14], [0.34, 0.32, 0.29], strata);
    granite = mix3(granite, [0.32, 0.3, 0.12], smoothstep(0.62, 0.72, dNoise(cx * 5, cz * 5)) * 0.6);
    col = mix3(col, granite, rocky);
  }

  col = mix3(col, scale3([0.17, 0.12, 0.08], 0.7 + grain * 0.6), litter * 0.55);

  const floorGreen = litter > 0
    ? litter * smoothstep(0.3, 0.6, dNoise(cx * 0.85 + 5, cz * 0.85 + 5) * 0.7 + mottled * 0.3 + litter * 0.15)
    : 0;

  const soilZone = smoothstep(4.0, 9.0, inland) * (1 - rocky);
  if (soilZone > 0.01) {
    const soilPatch = dNoise(cx * 0.7 + 41, cz * 0.7 + 41) * 0.65 + dNoise(cx * 1.9 - 3, cz * 1.9 - 3) * 0.35;
    const tone = mix3([0.72, 0.68, 0.62], [1.2, 1.14, 1.04], smoothstep(0.3, 0.75, soilPatch));
    col = mul3(col, mix3([1, 1, 1], tone, soilZone));
  }

  if (grassy > 0.02) {
    const tufts = dNoise(cx * 2.7 + 7, cz * 2.7 + 7);
    const cover = smoothstep(0.1, 0.6, grassy);
    col = scale3(col, mix(1, 0.72 + 0.15 + tufts * 0.3, cover));
  }

  let figCover = 0;
  if (sourfig > 0.02) {
    const lobes = dNoise(cx * 5 + 1, cz * 5 + 1);
    const matN = dNoise(cx * 0.8 + 21, cz * 0.8 + 21) * 0.62 + dNoise(cx * 2.1 + 3, cz * 2.1 + 3) * 0.26 + lobes * 0.12;
    const figEdge = mix(0.84, 0.66, sourfig);
    const figN = matN + (lobes - 0.5) * 0.06;
    figCover = smoothstep(figEdge - 0.015, figEdge + 0.075, figN) * smoothstep(0.02, 0.2, sourfig);
    let fig = mix3([0.045, 0.07, 0.024], [0.1, 0.052, 0.03], smoothstep(0.62, 0.85, dNoise(cx * 0.9 + 8, cz * 0.9 + 8)));
    fig = scale3(fig, 0.9 * (0.6 + lobes * 0.8) * 0.85);
    fig = mix3(fig, [0.5, 0.05, 0.28], 0.015);
    col = scale3(col, 1 - smoothstep(figEdge - 0.1, figEdge, matN) * (1 - figCover) * 0.15 * sourfig);
    col = mix3(col, fig, figCover);
  }

  let herbCover = 0;
  if (floorGreen > 0.02) {
    const mat = smoothstep(0.05, 0.4, floorGreen) * (1 - figCover) * (1 - rocky);
    const density = mat * (0.35 + 0.5 * smoothstep(0.2, 0.8, floorGreen + (dNoise(cx * 3.1 + 2, cz * 3.1 + 2) - 0.5) * 0.6));
    herbCover = density * 0.55 * mat;
    col = mix3(col, [0.062, 0.078, 0.036], herbCover);
  }

  let rough = mix(mix(0.95, 0.9, rocky), 0.28, wet);
  rough = mix(rough, 0.55, damp);
  rough = mix(rough, 0.55, figCover);
  return { rgb: col, rough, inland, rocky, litter, grassy, sourfig, wet };
}

// Plain-JS evaluator of ROCK_COLOUR_GLSL 3D weathering volume (8 m periodic cube).
function evalLiveRockVolJS(sv, uv) {
  const macroN = tileNoise3(sv, uv, [4, 4, 4], [0, 0, 0]) * 0.65
    + tileNoise3(sv, uv, [7, 7, 7], [17, 29, 43]) * 0.35;
  const midN = tileNoise3(sv, uv, [17, 17, 17], [5, 11, 19]) * 0.6
    + tileNoise3(sv, uv, [31, 31, 31], [33, 7, 51]) * 0.4;
  const base = 0.66 + macroN * 0.6 + (midN - 0.5) * 0.24;
  let w = [base, base, base];
  const iron = smoothstep(0.52, 0.78, tileNoise3(sv, uv, [10, 2, 10], [3, 13, 27])) * smoothstep(0.35, 0.65, macroN);
  w = mix3(w, mul3(w, [1.3, 0.98, 0.72]), iron * 0.45);
  const blot = tileNoise3(sv, uv, [11, 11, 11], [9, 21, 37]) * 0.6 + tileNoise3(sv, uv, [26, 26, 26], [2, 41, 15]) * 0.4;
  w = scale3(w, 0.58 + blot * 0.84);
  const hue = tileNoise3(sv, uv, [6, 6, 6], [21, 5, 31]);
  w = mul3(w, mix3([0.93, 0.96, 1.02], [1.1, 1.0, 0.86], smoothstep(0.3, 0.75, hue)));
  const drip = smoothstep(0.56, 0.86, tileNoise3(sv, uv, [16, 2, 16], [8, 19, 3]) + (midN - 0.5) * 0.2);
  return { weather: w, drip };
}

// Plain-JS evaluator of BARK_COLOUR_GLSL 3D fissures/plates/cracks volume.
function evalLiveBarkVolJS(sv, uv) {
  const fissure = tileNoise3(sv, uv, [22, 22, 22], [0, 0, 0]) * 0.55
    + tileNoise3(sv, uv, [53, 53, 53], [3, 17, 29]) * 0.30
    + 0.075;
  const plates = smoothstep(0.34, 0.6, fissure);
  const crack = 1 - smoothstep(0.2, 0.34, fissure);
  return { plates, crack };
}

// GPU texture readback helpers (2D & 3D, any mip level).
async function readTexture2dRgba8(device, tex, size, mipLevel = 0) {
  const s = Math.max(1, size >> mipLevel);
  const bpr = Math.ceil((s * 4) / 256) * 256;
  const buf = device.createBuffer({ size: bpr * s, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const enc = device.createCommandEncoder();
  enc.copyTextureToBuffer({ texture: tex, mipLevel }, { buffer: buf, bytesPerRow: bpr, rowsPerImage: s }, [s, s, 1]);
  device.queue.submit([enc.finish()]);
  await buf.mapAsync(GPUMapMode.READ);
  const raw = new Uint8Array(buf.getMappedRange());
  const out = new Uint8Array(s * s * 4);
  for (let y = 0; y < s; y++) out.set(raw.subarray(y * bpr, y * bpr + s * 4), y * s * 4);
  buf.unmap();
  buf.destroy();
  return { size: s, data: out };
}

async function readTexture3dRgba8(device, tex, size, mipLevel = 0) {
  const s = Math.max(1, size >> mipLevel);
  const bpr = Math.ceil((s * 4) / 256) * 256;
  const buf = device.createBuffer({ size: bpr * s * s, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const enc = device.createCommandEncoder();
  enc.copyTextureToBuffer({ texture: tex, mipLevel }, { buffer: buf, bytesPerRow: bpr, rowsPerImage: s }, [s, s, s]);
  device.queue.submit([enc.finish()]);
  await buf.mapAsync(GPUMapMode.READ);
  const raw = new Uint8Array(buf.getMappedRange());
  const out = new Uint8Array(s * s * s * 4);
  for (let z = 0; z < s; z++) {
    for (let y = 0; y < s; y++) {
      const srcOff = (z * s + y) * bpr;
      const dstOff = (z * s + y) * s * 4;
      out.set(raw.subarray(srcOff, srcOff + s * 4), dstOff);
    }
  }
  buf.unmap();
  buf.destroy();
  return { size: s, data: out };
}

async function readHdrF16(device, tex, w, h) {
  const bpr = Math.ceil((w * 8) / 256) * 256;
  const buf = device.createBuffer({ size: bpr * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const enc = device.createCommandEncoder();
  enc.copyTextureToBuffer({ texture: tex }, { buffer: buf, bytesPerRow: bpr }, [w, h]);
  device.queue.submit([enc.finish()]);
  await buf.mapAsync(GPUMapMode.READ);
  const raw = new Uint16Array(buf.getMappedRange());
  const out = new Float32Array(w * h * 4);
  const stride = bpr / 2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s = y * stride + x * 4;
      const d = (y * w + x) * 4;
      out[d + 0] = THREE.DataUtils.fromHalfFloat(raw[s + 0]);
      out[d + 1] = THREE.DataUtils.fromHalfFloat(raw[s + 1]);
      out[d + 2] = THREE.DataUtils.fromHalfFloat(raw[s + 2]);
      out[d + 3] = THREE.DataUtils.fromHalfFloat(raw[s + 3]);
    }
  }
  buf.unmap();
  buf.destroy();
  return out;
}

async function readVisU32(device, tex, w, h) {
  const bpr = Math.ceil((w * 4) / 256) * 256;
  const buf = device.createBuffer({ size: bpr * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const enc = device.createCommandEncoder();
  enc.copyTextureToBuffer({ texture: tex }, { buffer: buf, bytesPerRow: bpr }, [w, h]);
  device.queue.submit([enc.finish()]);
  await buf.mapAsync(GPUMapMode.READ);
  const raw = new Uint32Array(buf.getMappedRange());
  const out = new Uint32Array(w * h);
  const stride = bpr / 4;
  for (let y = 0; y < h; y++) out.set(raw.subarray(y * stride, y * stride + w), y * w);
  buf.unmap();
  buf.destroy();
  return out;
}

test("baked ground, rock, and bark textures match live GLSL formulas and preserve linear mip means under 44 MiB", async () => {
  const packed = buildIslandCoreData(1847);
  const cameras = createCameras(packed.obstacles);
  const shaders = await loadNodeShaders();
  const gpu = await init();
  const errors = [];
  const unsub = gpu.onError((e) => errors.push(e));
  try {
    // 1. Desktop bake (< 44 MiB) + halfSize phone bake (< 13 MiB).
    const renderer = createCoreRenderer(gpu.gpu, packed, shaders, { passTimers: false });
    const surf = renderer.surfaces;
    assert.ok(surf.bakedBytes < 44 * 1024 * 1024, `desktop bakedBytes ${surf.bakedBytes} exceeds 44 MiB`);
    assert.deepEqual(surf.sizes, { groundColor: 2048, groundMeta: 1024, groundScrub: 1024, rockVol: 64, barkVol: 64, groundDetail: 512, forestFloor: 256 });

    const phoneRenderer = createCoreRenderer(gpu.gpu, packed, shaders, { passTimers: false, halfSize: true });
    assert.ok(phoneRenderer.surfaces.bakedBytes < 13 * 1024 * 1024, `phone bakedBytes ${phoneRenderer.surfaces.bakedBytes} too large`);
    assert.deepEqual(phoneRenderer.surfaces.sizes, { groundColor: 1024, groundMeta: 512, groundScrub: 512, rockVol: 32, barkVol: 32, groundDetail: 512, forestFloor: 128 });
    phoneRenderer.dispose();

    // 2. Ground parity: pick 6 diverse real island biomes (wet sand, dry sand,
    //    forest litter, grassy sward, exposed granite, sour fig dune) and compare
    //    GPU-baked groundColorTex mip 0 against independent plain-JS GROUND_COLOUR_GLSL.
    const gcMip0 = await readTexture2dRgba8(gpu.gpu, surf.textures.groundColorTex, surf.sizes.groundColor, 0);
    const S = gcMip0.size;
    const picked = {};
    for (let py = 64; py < S - 64; py += 23) {
      for (let px = 64; px < S - 64; px += 23) {
        const uvx = (px + 0.5) / S, uvy = (py + 0.5) / S;
        const js = evalLiveGroundMacroJS(packed, uvx, uvy);
        if (!picked.wetSand && js.wet > 0.7 && js.rocky < 0.05) picked.wetSand = { px, py, js };
        if (!picked.drySand && js.inland > 2.0 && js.inland < 5.0 && js.rocky < 0.05 && js.litter < 0.05) picked.drySand = { px, py, js };
        if (!picked.forestLitter && js.litter > 0.75 && js.rocky < 0.05) picked.forestLitter = { px, py, js };
        if (!picked.grassySoil && js.grassy > 0.65 && js.rocky < 0.05) picked.grassySoil = { px, py, js };
        if (!picked.granite && js.rocky > 0.65) picked.granite = { px, py, js };
        if (!picked.sourfig && js.sourfig > 0.45 && js.rocky < 0.05) picked.sourfig = { px, py, js };
      }
    }
    const foundNames = Object.keys(picked);
    assert.ok(foundNames.length >= 5, `expected >= 5 distinct island ground biomes, found ${foundNames.join(", ")}`);
    for (const [biome, { px, py, js }] of Object.entries(picked)) {
      const o = (py * S + px) * 4;
      const r = (gcMip0.data[o + 0] / 255) ** 2;
      const g = (gcMip0.data[o + 1] / 255) ** 2;
      const b = (gcMip0.data[o + 2] / 255) ** 2;
      const rough = gcMip0.data[o + 3] / 255;
      const errRgb = Math.max(Math.abs(r - js.rgb[0]), Math.abs(g - js.rgb[1]), Math.abs(b - js.rgb[2]));
      const errRough = Math.abs(rough - js.rough);
      assert.ok(
        errRgb < 0.015,
        `ground ${biome} RGB mismatch: GPU=[${r.toFixed(4)},${g.toFixed(4)},${b.toFixed(4)}] vs JS=[${js.rgb.map((v) => v.toFixed(4)).join(",")}] (err=${errRgb.toFixed(4)})`,
      );
      assert.ok(
        errRough < 0.015,
        `ground ${biome} roughness mismatch: GPU=${rough.toFixed(4)} vs JS=${js.rough.toFixed(4)}`,
      );
    }

    // 3. Rock 3D parity: compare GPU-baked rockAlbedoTex mip 0 against plain-JS ROCK_COLOUR_GLSL.
    const rockMip0 = await readTexture3dRgba8(gpu.gpu, surf.textures.rockAlbedoTex, surf.sizes.rockVol, 0);
    const RS = rockMip0.size;
    const sv = packed.textures.surfaceVolume;
    const rockSamples = [[3, 11, 29], [19, 44, 7], [47, 5, 53], [31, 31, 31], [59, 52, 14]];
    for (const [x, y, z] of rockSamples) {
      const uv = [(x + 0.5) / RS, (y + 0.5) / RS, (z + 0.5) / RS];
      const js = evalLiveRockVolJS(sv, uv);
      const o = ((z * RS + y) * RS + x) * 4;
      const gpuWeather = [
        (rockMip0.data[o + 0] / 255) ** 2 * 2,
        (rockMip0.data[o + 1] / 255) ** 2 * 2,
        (rockMip0.data[o + 2] / 255) ** 2 * 2,
      ];
      const gpuDrip = rockMip0.data[o + 3] / 255;
      const errW = Math.max(
        Math.abs(gpuWeather[0] - js.weather[0]),
        Math.abs(gpuWeather[1] - js.weather[1]),
        Math.abs(gpuWeather[2] - js.weather[2]),
      );
      assert.ok(errW < 0.025, `rock voxel (${x},${y},${z}) weather mismatch: GPU=${gpuWeather.map((v) => v.toFixed(3))} vs JS=${js.weather.map((v) => v.toFixed(3))}`);
      assert.ok(Math.abs(gpuDrip - js.drip) < 0.015, `rock voxel (${x},${y},${z}) drip mismatch: GPU=${gpuDrip.toFixed(3)} vs JS=${js.drip.toFixed(3)}`);
    }

    // 4. Bark 3D parity: compare GPU-baked barkVolTex mip 0 against plain-JS BARK_COLOUR_GLSL.
    const barkMip0 = await readTexture3dRgba8(gpu.gpu, surf.textures.barkVolTex, surf.sizes.barkVol, 0);
    const BS = barkMip0.size;
    const barkSamples = [[4, 12, 20], [27, 41, 9], [51, 18, 60], [15, 55, 33], [38, 3, 45]];
    for (const [x, y, z] of barkSamples) {
      const uv = [(x + 0.5) / BS, (y + 0.5) / BS, (z + 0.5) / BS];
      const js = evalLiveBarkVolJS(sv, uv);
      const o = ((z * BS + y) * BS + x) * 4;
      const gpuPlates = barkMip0.data[o + 0] / 255;
      const gpuCrack = barkMip0.data[o + 1] / 255;
      assert.ok(Math.abs(gpuPlates - js.plates) < 0.015, `bark (${x},${y},${z}) plates mismatch: GPU=${gpuPlates.toFixed(3)} vs JS=${js.plates.toFixed(3)}`);
      assert.ok(Math.abs(gpuCrack - js.crack) < 0.015, `bark (${x},${y},${z}) crack mismatch: GPU=${gpuCrack.toFixed(3)} vs JS=${js.crack.toFixed(3)}`);
    }

    // 5. Linear-space mip preservation: coarse top 1x1 mip must match mip 0's true
    //    linear average (squaring sqrt-encoded RGB channels before averaging!).
    function assertLinearMean(label, mip0Data, topData, sqrtRgb) {
      const n = mip0Data.length / 4;
      let mr = 0, mg = 0, mb = 0, ma = 0;
      for (let i = 0; i < mip0Data.length; i += 4) {
        const r = mip0Data[i] / 255, g = mip0Data[i + 1] / 255, b = mip0Data[i + 2] / 255, a = mip0Data[i + 3] / 255;
        mr += sqrtRgb ? r * r : r;
        mg += sqrtRgb ? g * g : g;
        mb += sqrtRgb ? b * b : b;
        ma += a;
      }
      mr /= n; mg /= n; mb /= n; ma /= n;
      const tr = sqrtRgb ? (topData[0] / 255) ** 2 : topData[0] / 255;
      const tg = sqrtRgb ? (topData[1] / 255) ** 2 : topData[1] / 255;
      const tb = sqrtRgb ? (topData[2] / 255) ** 2 : topData[2] / 255;
      const ta = topData[3] / 255;
      const maxErr = Math.max(Math.abs(tr - mr), Math.abs(tg - mg), Math.abs(tb - mb), Math.abs(ta - ma));
      assert.ok(
        maxErr < 0.012,
        `${label} top mip linear mean drifted: mip0=[${mr.toFixed(4)},${mg.toFixed(4)},${mb.toFixed(4)},${ma.toFixed(4)}] vs top=[${tr.toFixed(4)},${tg.toFixed(4)},${tb.toFixed(4)},${ta.toFixed(4)}] (err=${maxErr.toFixed(4)})`,
      );
    }
    const gcTop = await readTexture2dRgba8(gpu.gpu, surf.textures.groundColorTex, surf.sizes.groundColor, Math.log2(surf.sizes.groundColor));
    assertLinearMean("groundColorTex", gcMip0.data, gcTop.data, true);

    const scrubMip0 = await readTexture2dRgba8(gpu.gpu, surf.textures.groundScrubTex, surf.sizes.groundScrub, 0);
    const scrubTop = await readTexture2dRgba8(gpu.gpu, surf.textures.groundScrubTex, surf.sizes.groundScrub, Math.log2(surf.sizes.groundScrub));
    assertLinearMean("groundScrubTex", scrubMip0.data, scrubTop.data, true);

    const rockTop = await readTexture3dRgba8(gpu.gpu, surf.textures.rockAlbedoTex, surf.sizes.rockVol, Math.log2(surf.sizes.rockVol));
    assertLinearMean("rockAlbedoTex", rockMip0.data, rockTop.data, true);

    const barkTop = await readTexture3dRgba8(gpu.gpu, surf.textures.barkVolTex, surf.sizes.barkVol, Math.log2(surf.sizes.barkVol));
    assertLinearMean("barkVolTex", barkMip0.data, barkTop.data, false);

    // 6. Real island forest camera: verify shaded ground is NOT black & switches work cleanly.
    const W = 256, H = 160;
    renderer.resize(W, H);
    const cam = cameras.forest;
    const open = packed.skyVisible(cam.cat[0], cam.cat[2]);
    const lightingShelter = evaluateLighting({ minutes: cam.minutes, weatherName: cam.weather, shelter: shelterFromOpen(open), seed: 1847 });
    const lightingNoShelter = evaluateLighting({ minutes: cam.minutes, weatherName: cam.weather, shelter: 0, seed: 1847 });

    // Render full fixed core vs old stand-in (groundSurface=false, pbrIbl=false, shelter=0).
    renderer.render({ camera: cam, lighting: lightingShelter, switches: DEFAULT_SWITCHES, lodReferenceHeight: 1101 });
    const hdrFixed = await readHdrF16(gpu.gpu, renderer.textures.hdrTex, W, H);
    const vis = await readVisU32(gpu.gpu, renderer.textures.visTex, W, H);

    renderer.render({
      camera: cam,
      lighting: lightingNoShelter,
      switches: { ...DEFAULT_SWITCHES, groundSurface: false, pbrIbl: false, shelter: false },
      lodReferenceHeight: 1101,
    });
    const hdrOld = await readHdrF16(gpu.gpu, renderer.textures.hdrTex, W, H);

    // Measure median & p25 terrain brightness (terrain pixels have bit 31 set in visTex).
    const fixedLuma = [], oldLuma = [], fixedBlue = [], oldBlue = [];
    for (let i = 0; i < W * H; i++) {
      if (((vis[i] & 0xC0000000) >>> 0) !== 0x80000000) continue;
      const o = i * 4;
      fixedLuma.push(0.2126 * hdrFixed[o] + 0.7152 * hdrFixed[o + 1] + 0.0722 * hdrFixed[o + 2]);
      oldLuma.push(0.2126 * hdrOld[o] + 0.7152 * hdrOld[o + 1] + 0.0722 * hdrOld[o + 2]);
      fixedBlue.push(hdrFixed[o + 2]);
      oldBlue.push(hdrOld[o + 2]);
    }
    fixedLuma.sort((a, b) => a - b);
    oldLuma.sort((a, b) => a - b);
    fixedBlue.sort((a, b) => a - b);
    oldBlue.sort((a, b) => a - b);
    assert.ok(fixedLuma.length > 500, `expected >500 terrain pixels in forest view, got ${fixedLuma.length}`);
    const p10Fixed = fixedLuma[Math.floor(fixedLuma.length * 0.10)];
    const p10Old = oldLuma[Math.floor(oldLuma.length * 0.10)];
    const p25Fixed = fixedLuma[Math.floor(fixedLuma.length * 0.25)];
    const p25Old = oldLuma[Math.floor(oldLuma.length * 0.25)];
    const p25BlueFixed = fixedBlue[Math.floor(fixedBlue.length * 0.25)];
    const p25BlueOld = oldBlue[Math.floor(oldBlue.length * 0.25)];
    assert.ok(
      // The lift is measured in light whose hue is the frame's: 1.45 / 1.35
      // before 18 Dec; with the daylight white balance and the greyer shade
      // light (lighting.js) it is 1.19 / 1.14, the textures unchanged. The
      // floor is in HDR before the exposure (1.85): shade deeper against the
      // sun, as in photos 28-29, but not black.
      p10Fixed > p10Old * 1.12 && p25Fixed > p25Old * 1.08 && p25Fixed > 0.010,
      `shaded forest terrain should lift markedly vs stand-in: p10 fixed=${p10Fixed.toFixed(4)} vs old=${p10Old.toFixed(4)}, p25 fixed=${p25Fixed.toFixed(4)} vs old=${p25Old.toFixed(4)}`,
    );
    assert.ok(
      // Was 1.3 x old: the cool tint in forest shade is milder since the
      // white balance made the sky's light bluer against the sun (the forest
      // frame's blue/green was 0.88 against photos 28-29's 0.62). Floor in
      // HDR before the exposure, as above.
      p25BlueFixed >= p25BlueOld && p25BlueFixed > 0.006,
      `shaded forest terrain p25 blue should stay well above black: fixed=${p25BlueFixed.toFixed(4)} vs old=${p25BlueOld.toFixed(4)}`,
    );

    // 7. Toggle every single new runtime switch and verify zero GPU errors.
    for (const key of Object.keys(SURFACE_DEFAULT_SWITCHES)) {
      renderer.render({
        camera: cam,
        lighting: key === "shelter" ? lightingNoShelter : lightingShelter,
        switches: { ...DEFAULT_SWITCHES, [key]: false },
        lodReferenceHeight: 1101,
      });
    }
    // Also verify shore camera (swash + coastal rock wet band + barnacles/lichen) renders cleanly.
    const shoreCam = cameras.shore;
    const shoreLight = evaluateLighting({ minutes: shoreCam.minutes, weatherName: shoreCam.weather, shelter: 0, seed: 1847 });
    renderer.render({ camera: shoreCam, lighting: shoreLight, switches: DEFAULT_SWITCHES, lodReferenceHeight: 1101 });
    await renderer.sync();
    await gpu.settled();
    assert.equal(errors.length, 0, `WebGPU errors: ${errors.map((e) => e.message).join("; ")}`);
    renderer.dispose();
  } finally {
    unsub();
    gpu.dispose();
  }
});

function makeSandShadowScene() {
  const land = new THREE.Group();
  land.userData.lodChunks = [];
  const segs = 8;
  const ground = new THREE.PlaneGeometry(36, 36, segs, segs).rotateX(-Math.PI / 2);
  const vCount = (segs + 1) * (segs + 1);
  const col = new Float32Array(vCount * 3);
  const m0 = new Float32Array(vCount * 4);
  const m1 = new Float32Array(vCount * 3);
  for (let i = 0; i < vCount; i++) {
    col[i * 3 + 0] = 0.58; col[i * 3 + 1] = 0.51; col[i * 3 + 2] = 0.37; // dry beach sand
    m0[i * 4 + 0] = 0.5;   m0[i * 4 + 1] = 0;    m0[i * 4 + 2] = 0;    m0[i * 4 + 3] = 0;
    m1[i * 3 + 0] = 0;     m1[i * 3 + 1] = 0;    m1[i * 3 + 2] = 3.0;  // inland = 3 m
  }
  ground.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  ground.setAttribute("groundMask", new THREE.Float32BufferAttribute(m0, 4));
  ground.setAttribute("groundMask2", new THREE.Float32BufferAttribute(m1, 3));
  land.add(new THREE.Mesh(ground, new THREE.MeshBasicMaterial({ name: "ground" })));

  // Overhead opaque rock slab at (-6, 6, 0) casting a clean shadow over x in [-12, -2].
  // Because coast->world mirrors Z, looking along -Z places -X on screen-right and +X on screen-left.
  const slabGeo = new THREE.BoxGeometry(10, 0.8, 14);
  slabGeo.computeBoundingSphere();
  const matrix = new Float32Array(16);
  new THREE.Matrix4().makeTranslation(-6, 6.0, 0).toArray(matrix, 0);
  const rockChunk = createLodChunk({
    positions: new Float32Array([-6, 6.0, 0]),
    radii: new Float32Array([slabGeo.boundingSphere.radius]),
    kept: new Uint8Array([1]),
    fields: [{ name: "matrix", size: 16, data: matrix }],
    levels: [{ geometry: slabGeo, grow: 1, px: Infinity }],
  });
  const mesh = new THREE.InstancedMesh(slabGeo, new THREE.MeshBasicMaterial({ name: "rock" }), 1);
  mesh.castShadow = true;
  rockChunk.meshes = [mesh];
  land.add(mesh);
  land.userData.lodChunks.push(rockChunk);
  return packForestScene(land, {}, 1);
}

test("shaded vs open ground point matches the live game's sky-shade ratio and bluish hue", async () => {
  const packed = makeSandShadowScene();
  const shaders = await loadNodeShaders();
  const gpu = await init();
  const errors = [];
  const unsub = gpu.onError((e) => errors.push(e));
  try {
    const renderer = createCoreRenderer(gpu.gpu, packed, shaders, { passTimers: false });
    const W = 128, H = 96;
    renderer.resize(W, H);
    const lighting = evaluateLighting({ minutes: 750, weatherName: "clear", shelter: 0, seed: 1847 });
    // Look down from above-south along -Z: screen-left is +X (open sunlit), screen-right is -X (in shadow).
    const camera = {
      name: "shade-ratio",
      eye: [0.0, 4.5, 11.0],
      cat: [0.0, 0.0, 0.0],
      azimuth: Math.PI - Math.PI / 4,
      pitch: -0.4,
      minutes: 750,
      weather: "clear",
    };
    // Run enough frames for sliced shadow cache to complete all slices & settle.
    for (let i = 0; i < 6; i++) {
      renderer.render({
        camera,
        lighting,
        switches: { ...DEFAULT_SWITCHES, fog: false, groundMicro: false, groundSwash: false, groundScrub: false },
      });
    }
    const hdr = await readHdrF16(gpu.gpu, renderer.textures.hdrTex, W, H);
    const vis = await readVisU32(gpu.gpu, renderer.textures.visTex, W, H);

    const avgRegion = (x0, x1, y0, y1) => {
      let r = 0, g = 0, b = 0, n = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const idx = y * W + x;
          if (((vis[idx] & 0xC0000000) >>> 0) !== 0x80000000) continue;
          const o = idx * 4;
          r += hdr[o]; g += hdr[o + 1]; b += hdr[o + 2]; n++;
        }
      }
      return n ? [r / n, g / n, b / n, n] : [0, 0, 0, 0];
    };
    const open = avgRegion(14, 38, 48, 70);
    const shaded = avgRegion(90, 114, 48, 70);
    assert.ok(shaded[3] > 100 && open[3] > 100, `expected >100 pixels in both regions (shaded=${shaded[3]}, open=${open[3]})`);

    const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    const ratio = luma(shaded) / luma(open);

    // Live game / light-lab.md: open sand in shadow at clear noon is ~17-24% of sunlit sand
    // (skySH irradiance / (sun*NdotL + skySH) + dielectric IBL specular), and strongly cooler/bluish.
    assert.ok(
      ratio >= 0.14 && ratio <= 0.28,
      `shaded/open sand luminance ratio ${ratio.toFixed(3)} outside live band [0.14, 0.28] (shaded=${shaded.slice(0, 3).map((v) => v.toFixed(3))}, open=${open.slice(0, 3).map((v) => v.toFixed(3))})`,
    );
    const shadeCool = shaded[2] / shaded[0];
    const openCool = open[2] / open[0];
    assert.ok(
      shadeCool > openCool * 1.35,
      `shaded sand must be cooler/bluish than sunlit sand: B/R shade=${shadeCool.toFixed(3)} vs open=${openCool.toFixed(3)}`,
    );

    await renderer.sync();
    await gpu.settled();
    assert.equal(errors.length, 0, `WebGPU errors: ${errors.map((e) => e.message).join("; ")}`);
    renderer.dispose();
  } finally {
    unsub();
    gpu.dispose();
  }
});
