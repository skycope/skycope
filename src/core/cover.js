// The near-ground carpet (src/near-ground.js) in the core: grass, sprigs,
// sour fig and fallen leaves in two windows round the cat, placed and grown
// on the GPU from the same cell hashes and ground masks as the game, so the
// same clump stands in the same place. Nothing is filled on the CPU per
// frame: the CPU writes one small uniform (where the windows are); a compute
// pass places the clumps that show (cover-place.wgsl), one long draw puts
// them in the visibility buffer (vis-cover.wgsl), and they are shaded as the
// game's foliage patch shades them (shade-cover.wgsl), as material 5.
//
// The ground's masks come from forest.js once, at load: per ground vertex,
// what field.sample() and the cover splat (coverFor) give there.
import * as THREE from "three";
import { NEAR_GROUND, NEAR_PALETTE } from "../near-ground.js";
import { ISLAND, GROUND } from "../terrain.js";
import { CAMERA_FOV_DEG } from "./cameras.js";

export const COVER_FIELD_WORDS = 6;
export const COVER_VERTS = 45;
export const COVER_INSTANCE_BYTES = 48;
// CoverUniforms (cover-common.wgsl): 2 + 2 + 1 + 1 + 13 + 1 vec4s.
export const COVER_UNIFORM_FLOATS = 20 * 4;

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const unorm16 = (v) => Math.round(clamp01(v) * 65535);
const half = (v) => THREE.DataUtils.toHalfFloat(Math.max(-65504, Math.min(65504, v)));

// The ground grid near-ground.js samples (forest.js addGround).
export function coverGrid() {
  const n = GROUND.segments + 1;
  const cell = GROUND.size / GROUND.segments;
  return { n, cell, x0: ISLAND.x - GROUND.size / 2, z0: ISLAND.z - GROUND.size / 2 };
}

// field: forest.js's near-ground field ({ plane, sample }). Per ground vertex:
// unorm16 (rocky, litter), (grass, scrub), (sourfig, shade), (moss, tufted);
// f16 (tint r, g), (tint b, has tint).
export function packCoverField(field) {
  const { n, cell, x0, z0 } = coverGrid();
  const out = new Uint32Array(n * n * COVER_FIELD_WORDS);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      // Inside the cell's corner so the bilinear weights are (1, 0, 0, 0).
      const m = field.sample(x0 + i * cell, z0 + j * cell);
      const o = (j * n + i) * COVER_FIELD_WORDS;
      out[o] = unorm16(m.rocky) | (unorm16(m.litter) << 16);
      out[o + 1] = unorm16(m.grass) | (unorm16(m.scrub) << 16);
      out[o + 2] = unorm16(m.sourfig) | (unorm16(m.shade) << 16);
      out[o + 3] = unorm16(m.moss) | (unorm16(m.tufted ?? 0) << 16);
      const t = m.tint;
      out[o + 4] = half(t ? t.r : 0) | (half(t ? t.g : 0) << 16);
      out[o + 5] = half(t ? t.b : 0) | (half(t ? 1 : 0) << 16);
    }
  }
  return { data: out, ...coverGrid() };
}

// The palette near-ground.js paints with (linear), in the shader's order.
export function coverPalette() {
  const p = NEAR_PALETTE;
  return [...p.LITTER, ...p.SPRIG, p.SHADE_HERB, ...p.FIG, p.GRASS, p.GRASS_FRESH].map((c) => [c.r, c.g, c.b]);
}

// ---- The hash, as the GPU computes it (cover-common.wgsl) -----------------
// For tests: the same integer reduction and f32 steps in JavaScript.
const R_HI = 68356527, R_MID = 2395059130, R_LO = 2790115480;
const f = Math.fround;
function mulHi(a, b) {
  const a0 = a & 0xffff, a1 = a >>> 16, b0 = b & 0xffff, b1 = b >>> 16;
  const p00 = a0 * b0, p01 = a0 * b1, p10 = a1 * b0, p11 = a1 * b1;
  const mid = Math.floor(p00 / 65536) + (p01 % 65536) + (p10 % 65536);
  return (p11 + Math.floor(p01 / 65536) + Math.floor(p10 / 65536) + Math.floor(mid / 65536)) >>> 0;
}
const bits = new DataView(new ArrayBuffer(4));
function sinTenth(n) {
  const a = Math.abs(n) >>> 0;
  const midLo = Math.imul(a, R_MID) >>> 0;
  const s1 = (midLo + mulHi(a, R_LO)) >>> 0;
  const carry = s1 < midLo ? 1 : 0;
  const turn = ((Math.imul(a, R_HI) >>> 0) + mulHi(a, R_MID) + carry) >>> 0;
  let q = turn >>> 30;
  let fr = turn & 0x3fffffff;
  if (fr >= 0x20000000) { fr -= 0x40000000; q += 1; }
  const x = f(f(fr) * f(1.4629180792671596e-9));
  const z = f(x * x);
  const s = f(f(f(f(f(f(f(f(-1.9515295891e-4) * z) + f(8.3321608736e-3)) * z) - f(1.6666654611e-1)) * z) * x) + x);
  const c = f(f(f(f(f(f(f(f(2.443315711809948e-5) * z) - f(1.388731625493765e-3)) * z) + f(4.166664568298827e-2)) * z) * z) - f(f(0.5 * z) - 1));
  const quad = q & 3;
  let r = quad & 1 ? c : s;
  if (quad >= 2) r = -r;
  return n < 0 ? -r : r;
}
const fract = (v) => v - Math.floor(v);
export function coverHashGpu(x, z, k) {
  const s = sinTenth(1271 * x + 3117 * z + 747 * k);
  bits.setFloat32(0, s);
  bits.setUint32(0, bits.getUint32(0) & 0xffff0000);
  const sh = bits.getFloat32(0);
  const sl = f(s - sh);
  return fract(f(fract(f(sh * 43758)) + fract(f(sl * 43758))) + fract(f(s * f(0.5453))));
}
// near-ground.js and terrain.js, in doubles.
export function coverHashLive(x, z, k) {
  const v = Math.sin(x * 127.1 + z * 311.7 + k * 74.7) * 43758.5453;
  return v - Math.floor(v);
}

// ---- The windows each frame (near-ground.js update) -----------------------
// cat, eye: coast [x, y, z]. Returns the uniform's window part.
export function coverWindows(cat, eye, specs = NEAR_GROUND.desktop) {
  let fx = cat[0] - eye[0], fz = cat[2] - eye[2];
  const len = Math.hypot(fx, fz);
  if (len * len < 1e-4) { fx = 0; fz = 1; } else { fx /= len; fz /= len; }
  let first = 0;
  return specs.map((spec) => {
    const n = Math.ceil((2 * spec.radius) / spec.cell);
    const cx = cat[0] + fx * spec.ahead, cz = cat[2] + fz * spec.ahead;
    const w = {
      cx, cz, cell: spec.cell, n, first,
      // The rim, with half a cell for snapping and 21 cm for a tussock's pull.
      radius: (n - 1) * spec.cell * 0.5 - 0.21,
      ox: Math.round(cx / spec.cell - n * 0.5),
      oz: Math.round(cz / spec.cell - n * 0.5),
    };
    first += n * n;
    return w;
  });
}

export function createCoverPass(device, packed, shaders, { terrainVerticesBuf, frameUniformBuf }) {
  const U = globalThis.GPUBufferUsage;
  const cells = NEAR_GROUND.desktop.reduce((sum, s) => sum + Math.ceil((2 * s.radius) / s.cell) ** 2, 0);
  const field = packed.cover.field;
  const memEntries = [];
  const buffer = (label, size, usage, data = null, desc = "") => {
    const buf = device.createBuffer({ label, size: Math.max(16, Math.ceil(size / 4) * 4), usage: usage | U.COPY_DST, mappedAtCreation: Boolean(data) });
    if (data) {
      new Uint32Array(buf.getMappedRange()).set(data);
      buf.unmap();
    }
    memEntries.push({ name: label, kind: "buffer", bytes: buf.size, scope: "static", desc });
    return buf;
  };
  const fieldBuf = buffer("coverField", field.data.byteLength, U.STORAGE, field.data, `${field.n}² ground vertices x 24 B near-ground masks`);
  const clumpBuf = buffer("coverClumps", cells * COVER_INSTANCE_BYTES, U.STORAGE | U.COPY_SRC, null, `${cells} near-ground clumps x 48 B`);
  const argsBuf = buffer("coverDraw", 16, U.STORAGE | U.INDIRECT | U.COPY_SRC, null, "near-ground indirect draw");
  const uniformBuf = buffer("coverUniforms", COVER_UNIFORM_FLOATS * 4, U.UNIFORM, null, "near-ground windows, grid, palette");
  const uniform = new ArrayBuffer(COVER_UNIFORM_FLOATS * 4);
  const uf = new Float32Array(uniform), ui = new Int32Array(uniform), uu = new Uint32Array(uniform);
  uf.set([field.x0, field.z0, field.cell, field.n], 20);
  coverPalette().forEach((c, i) => uf.set([...c, 0], 24 + i * 4));
  uu[76] = cells;
  uu[77] = cells;
  const resetArgs = new Uint32Array([0, 1, 0, 0]);

  const mod = (label, code) => device.createShaderModule({ label, code });
  const placePipeline = device.createComputePipeline({
    label: "core-cover-place", layout: "auto",
    compute: { module: mod("cover-place", shaders.coverPlace), entryPoint: "cs_cover_place" },
  });
  const placeGroup = device.createBindGroup({
    layout: placePipeline.getBindGroupLayout(0),
    entries: [frameUniformBuf, uniformBuf, fieldBuf, terrainVerticesBuf, clumpBuf, argsBuf]
      .map((b, binding) => ({ binding, resource: { buffer: b } })),
  });
  const visModule = mod("vis-cover", shaders.visCover);
  const visPipeline = device.createRenderPipeline({
    label: "core-vis-cover", layout: "auto",
    vertex: { module: visModule, entryPoint: "vs_cover" },
    fragment: { module: visModule, entryPoint: "fs_cover", targets: [{ format: "r32uint" }, { format: "r32uint" }] },
    // Two-sided, as live (DoubleSide).
    primitive: { topology: "triangle-list", cullMode: "none" },
    depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "greater" },
  });
  const visGroup = device.createBindGroup({
    layout: visPipeline.getBindGroupLayout(0),
    entries: [frameUniformBuf, clumpBuf, uniformBuf].map((b, binding) => ({ binding, resource: { buffer: b } })),
  });
  const shadeModule = mod("shade-cover", shaders.shadeCover);
  let shadePipeline = null;
  function buildShade(derivScale) {
    shadePipeline = device.createComputePipeline({
      label: "core-shade-cover", layout: "auto",
      compute: { module: shadeModule, entryPoint: "cs_shade_cover", ...(/@id\(7301\)/.test(shaders.shadeCover) ? { constants: { 7301: derivScale } } : {}) },
    });
  }
  buildShade(1);

  return {
    memEntries,
    buffers: { fieldBuf, clumpBuf, argsBuf, uniformBuf },
    cells,
    // derivScale: as the other shading pipelines (rebuilt with them).
    rebuild(derivScale) { buildShade(derivScale); },
    // The shading pass's group, against this size's targets.
    shadeGroup(t) {
      return device.createBindGroup({
        layout: shadePipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: frameUniformBuf } },
          { binding: 1, resource: t.visView },
          { binding: 2, resource: { buffer: t.tileListsBuf } },
          { binding: 3, resource: { buffer: clumpBuf } },
          { binding: 4, resource: { buffer: uniformBuf } },
          { binding: 5, resource: t.shadowView },
          { binding: 6, resource: t.shadowSampler },
          { binding: 7, resource: t.hdrView },
          { binding: 8, resource: t.motionView },
          { binding: 9, resource: t.baryView },
          { binding: 10, resource: t.depthView },
          { binding: 22, resource: { buffer: t.pixelCountsBuf } },
          { binding: 30, resource: t.bounceGroundView },
          { binding: 31, resource: t.bounceSampler },
        ],
      });
    },
    // Each frame before encoding: where the windows are. eye: coast; cat:
    // coast (the eye when there is no cat); height: drawn pixels high.
    update(eye, cat, height) {
      const w = coverWindows(cat ?? eye, eye);
      w.forEach((win, i) => {
        uf.set([win.cx, win.cz, win.radius, win.cell], i * 4);
        ui.set([win.ox, win.oz, win.n, win.first], 8 + i * 4);
      });
      // A drawn organ is at least 0.6 of a pixel wide (half-width 0.3).
      const pixel = (2 * Math.tan((CAMERA_FOV_DEG * Math.PI) / 360)) / height;
      uf.set([eye[0], eye[1], eye[2], 0.3 * pixel], 16);
      device.queue.writeBuffer(uniformBuf, 0, uniform);
      device.queue.writeBuffer(argsBuf, 0, resetArgs);
    },
    place(pass) {
      pass.setPipeline(placePipeline);
      pass.setBindGroup(0, placeGroup);
      pass.dispatchWorkgroups(Math.ceil(cells / 64));
    },
    draw(pass) {
      pass.setPipeline(visPipeline);
      pass.setBindGroup(0, visGroup);
      pass.drawIndirect(argsBuf, 0);
    },
    shade(pass, group, dispatchBuf, offset) {
      pass.setPipeline(shadePipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroupsIndirect(dispatchBuf, offset);
    },
    // Tests: how many clumps were placed last frame.
    async count() {
      const read = device.createBuffer({ size: 16, usage: U.MAP_READ | U.COPY_DST });
      const enc = device.createCommandEncoder();
      enc.copyBufferToBuffer(argsBuf, 0, read, 0, 16);
      device.queue.submit([enc.finish()]);
      await read.mapAsync(globalThis.GPUMapMode.READ);
      const n = new Uint32Array(read.getMappedRange())[0] / COVER_VERTS;
      read.unmap();
      read.destroy();
      return n;
    },
    dispose() {
      for (const b of [fieldBuf, clumpBuf, argsBuf, uniformBuf]) b.destroy();
    },
  };
}
