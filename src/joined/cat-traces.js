// What the cat leaves behind in the joined frame:
//   1. Paw prints in sand and wet-paw marks on rock (cat-ground.js createPawPrints)
//   2. Kicked-up sand (cat-ground.js createDust)
//   3. Water splashes, drops and torn sheets (cat-ground.js createSpray)
//   4. Whiskers (cat.js whiskers)
//
// Reads cat.js's own three.js buffers each frame — no second simulation.
// Prints draw before the resolve (multiplying core hdr inside a scissor,
// masked by visTex and shore bed so plants and the sea are never darkened,
// plus additive bioluminescence at night). Dust, splashes and whiskers draw
// in one pass after the resolve at output size, depth-tested against land,
// cat and sea, so fine drops and 1-pixel whiskers never smear or break up.
// When a trace has no active instances (or is switched off), nothing is
// uploaded and no pass is encoded.
import { CAMERA_FOV_DEG, CAMERA_NEAR } from "../core/cameras.js";
import { PRINT_MAGIC } from "../cat-ground.js";

export const PRINT_COUNT = 800;
export const DUST_MAX = 384;
export const SPLASH_MAX = 6144;
export const WHISKER_MAX = 256; // cat.js builds 30 strands x 5 segments = 150

export const PRINT_STRIDE = 24;   // 6 vec4f: mat4 (16) + life (4) + shape (4)
export const PARTICLE_STRIDE = 12; // 3 vec4f: origin (4) + velocity (4) + birth (4)
export const WHISKER_STRIDE = 8;   // 2 vec4f: a.xyz, alphaA, b.xyz, alphaB

const PRINT_U_FLOATS = 12; // 3 vec4f = 48 bytes
const POST_U_FLOATS = 64;  // 2 mat4 (32) + 8 vec4 (32) = 64 floats = 256 bytes

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
// Allocation-free luminance of evalSkySH([0, 1, 0], sh).
function skyUpLum(sh) {
  const r = Math.max(0, sh[0][0] * 0.886227 + sh[1][0] * 1.023328 - sh[6][0] * 0.247708 - sh[8][0] * 0.429043);
  const g = Math.max(0, sh[0][1] * 0.886227 + sh[1][1] * 1.023328 - sh[6][1] * 0.247708 - sh[8][1] * 0.429043);
  const b = Math.max(0, sh[0][2] * 0.886227 + sh[1][2] * 1.023328 - sh[6][2] * 0.247708 - sh[8][2] * 0.429043);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// Allocation-free unjittered view-projection in coast metres (infinite reverse Z,
// matches core/cameras.js buildCameraMatrices().viewProjUnjittered and rain.js).
export function traceViewProj(cam, aspect, out) {
  const sinA = Math.sin(cam.azimuth), cosA = Math.cos(cam.azimuth);
  const hx = (sinA + cosA) * Math.SQRT1_2, hz = (cosA - sinA) * Math.SQRT1_2;
  const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
  let zx = -hx * cp, zy = -sp, zz = hz * cp;
  const zl = Math.hypot(zx, zy, zz) || 1; zx /= zl; zy /= zl; zz /= zl;
  let xx = zz, xy = 0, xz = -zx;
  const xl = Math.hypot(xx, xz) || 1; xx /= xl; xz /= xl;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  const f = 1 / Math.tan((CAMERA_FOV_DEG * Math.PI) / 360);
  const ex = cam.eye[0], ey = cam.eye[1], ez = cam.eye[2];
  const fa = f / aspect;
  out[0] = fa * xx; out[4] = fa * xy; out[8] = -fa * xz; out[12] = -fa * (xx * ex + xy * ey - xz * ez);
  out[1] = f * yx; out[5] = f * yy; out[9] = -f * yz; out[13] = -f * (yx * ex + yy * ey - yz * ez);
  out[2] = 0; out[6] = 0; out[10] = 0; out[14] = CAMERA_NEAR;
  out[3] = -zx; out[7] = -zy; out[11] = zz; out[15] = zx * ex + zy * ey - zz * ez;
  return out;
}

// Clear Three.js updateRanges without allocating (WebGL never consumes them here).
function clearRanges(attr) {
  if (!attr) return;
  if (attr.updateRanges?.length) attr.updateRanges.length = 0;
  attr.needsUpdate = false;
}

// Compact live paw prints from cat.js's InstancedMesh into `out` (PRINT_STRIDE floats each).
// Writes counts into `counts` ({ total, prints, glow, hasMagic }) with zero allocation.
export function packActivePrints(mesh, time, night, magicLevel, out, counts) {
  let total = 0, prints = 0, glow = 0, hasMagic = 0;
  const n = mesh ? mesh.count : 0;
  if (n > 0) {
    const mats = mesh.instanceMatrix.array;
    const life = mesh.geometry.attributes.printLife.array;
    const shape = mesh.geometry.attributes.printShape.array;
    const checkGlow = night > 0.01 || magicLevel > 0.003;
    const maxSlots = Math.min(n, Math.floor(out.length / PRINT_STRIDE));
    for (let i = 0; i < maxSlots; i++) {
      const i4 = i * 4;
      const born = life[i4];
      const strength = life[i4 + 1];
      const wet = life[i4 + 2];
      const rock = life[i4 + 3];
      const age = time - born;
      if (age <= 0 || strength <= 0) continue;
      const span = rock > 0.5 ? 18 : 110 + (10 - 110) * wet * (1 - rock);
      const fade = strength * smoothstep(0, 0.08, age) * (1 - smoothstep(span * 0.45, span, age));
      let g = 0, m = 0;
      if (checkGlow) {
        g = night * wet * (1 - rock) * strength
          * smoothstep(0, 0.05, age) * (Math.exp(-age * 1.4) * 0.8 + Math.exp(-age * 0.25) * 0.2);
        m = magicLevel * Math.max(strength, 0.6) * (strength >= 0.01 ? 1 : 0)
          * smoothstep(0, 0.12, age) * (Math.exp(-age * 0.9) * 0.75 + Math.exp(-age * 0.22) * 0.25);
      }
      const isPrint = fade > 0.001;
      const isGlow = g > 0.003 || m > 0.003;
      if (!isPrint && !isGlow) continue;
      if (isPrint) prints++;
      if (isGlow) glow++;
      if (m > 0.003) hasMagic = 1;
      const dst = total * PRINT_STRIDE;
      const m0 = i * 16;
      for (let k = 0; k < 16; k++) out[dst + k] = mats[m0 + k];
      out[dst + 16] = born;
      out[dst + 17] = strength;
      out[dst + 18] = wet;
      out[dst + 19] = rock;
      out[dst + 20] = shape[i4];
      out[dst + 21] = shape[i4 + 1];
      out[dst + 22] = shape[i4 + 2];
      out[dst + 23] = shape[i4 + 3];
      total++;
    }
  }
  counts.total = total;
  counts.prints = prints;
  counts.glow = glow;
  counts.hasMagic = hasMagic;
  return counts;
}

// Tight screen-space scissor [x, y, w, h] in internal pixels around packed prints.
// Returns `outRect` (mutated in place) or `null` when all prints lie outside the view.
export function computePrintScissor(data, count, vp, width, height, grow, outRect) {
  if (count <= 0) return null;
  let sx0 = Infinity, sx1 = -Infinity, sy0 = Infinity, sy1 = -Infinity;
  let behind = false;
  const hx = 0.5 * grow, hy = 0.04, hz = 0.5 * grow;
  for (let i = 0; i < count; i++) {
    const o = i * PRINT_STRIDE;
    const c0x = data[o], c0y = data[o + 1], c0z = data[o + 2];
    const c1x = data[o + 4], c1y = data[o + 5], c1z = data[o + 6];
    const c2x = data[o + 8], c2y = data[o + 9], c2z = data[o + 10];
    const ox = data[o + 12], oy = data[o + 13], oz = data[o + 14];
    for (let k = 0; k < 8; k++) {
      const a = (k & 1) ? hx : -hx;
      const b = (k & 2) ? hy : -hy;
      const c = (k & 4) ? hz : -hz;
      const x = ox + c0x * a + c1x * b + c2x * c;
      const y = oy + c0y * a + c1y * b + c2y * c;
      const z = oz + c0z * a + c1z * b + c2z * c;
      const cw = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
      if (cw <= 0.05) { behind = true; continue; }
      const nx = (vp[0] * x + vp[4] * y + vp[8] * z + vp[12]) / cw;
      const ny = (vp[1] * x + vp[5] * y + vp[9] * z + vp[13]) / cw;
      const px = (nx * 0.5 + 0.5) * width;
      const py = (0.5 - ny * 0.5) * height;
      if (px < sx0) sx0 = px;
      if (px > sx1) sx1 = px;
      if (py < sy0) sy0 = py;
      if (py > sy1) sy1 = py;
    }
  }
  if (behind) {
    outRect[0] = 0; outRect[1] = 0; outRect[2] = width; outRect[3] = height;
    return outRect;
  }
  const x0 = Math.max(0, Math.floor(sx0 - 3));
  const y0 = Math.max(0, Math.floor(sy0 - 3));
  const x1 = Math.min(width, Math.ceil(sx1 + 3));
  const y1 = Math.min(height, Math.ceil(sy1 + 3));
  if (x1 <= x0 || y1 <= y0) return null;
  outRect[0] = x0; outRect[1] = y0; outRect[2] = x1 - x0; outRect[3] = y1 - y0;
  return outRect;
}

// Compact live kicked-sand grains from cat.js's dust Points into `out` (PARTICLE_STRIDE floats each).
export function packActiveDust(points, time, out) {
  if (!points || !points.visible) return 0;
  const count = points.geometry.drawRange.count;
  if (count <= 0) return 0;
  const pos = points.geometry.attributes.position.array;
  const vel = points.geometry.attributes.velocity.array;
  const birth = points.geometry.attributes.birth.array;
  const maxOut = Math.floor(out.length / PARTICLE_STRIDE);
  const n = Math.min(count, pos.length / 3);
  let active = 0;
  for (let i = 0; i < n && active < maxOut; i++) {
    const i4 = i * 4;
    const born = birth[i4];
    const seed = birth[i4 + 1];
    const t = time - born;
    const life = 0.55 + seed * 0.5;
    if (t <= 0 || t >= life) continue;
    const i3 = i * 3;
    const dst = active * PARTICLE_STRIDE;
    out[dst] = pos[i3];
    out[dst + 1] = pos[i3 + 1];
    out[dst + 2] = pos[i3 + 2];
    out[dst + 3] = 0;
    out[dst + 4] = vel[i3];
    out[dst + 5] = vel[i3 + 1];
    out[dst + 6] = vel[i3 + 2];
    out[dst + 7] = 0;
    out[dst + 8] = born;
    out[dst + 9] = seed;
    out[dst + 10] = birth[i4 + 2];
    out[dst + 11] = birth[i4 + 3];
    active++;
  }
  return active;
}

// Compact live water drops and torn sheets from cat.js's splash Points into `out`.
export function packActiveSplash(points, time, out) {
  if (!points || !points.visible) return 0;
  const count = points.geometry.drawRange.count;
  if (count <= 0) return 0;
  const pos = points.geometry.attributes.position.array;
  const vel = points.geometry.attributes.velocity.array;
  const birth = points.geometry.attributes.birth.array;
  const maxOut = Math.floor(out.length / PARTICLE_STRIDE);
  const n = Math.min(count, pos.length / 3);
  let active = 0;
  for (let i = 0; i < n && active < maxOut; i++) {
    const i4 = i * 4;
    const born = birth[i4];
    const t = time - born;
    if (t <= 0 || t >= 2.08) continue;
    const seed = birth[i4 + 1];
    const size = birth[i4 + 2];
    const clump = smoothstep(0.012, 0.045, size);
    const life = (1 + 0.6 * seed) * (1 + 0.3 * clump);
    if (t >= life) continue;
    const i3 = i * 3;
    const dst = active * PARTICLE_STRIDE;
    out[dst] = pos[i3];
    out[dst + 1] = pos[i3 + 1];
    out[dst + 2] = pos[i3 + 2];
    out[dst + 3] = 0;
    out[dst + 4] = vel[i3];
    out[dst + 5] = vel[i3 + 1];
    out[dst + 6] = vel[i3 + 2];
    out[dst + 7] = 0;
    out[dst + 8] = born;
    out[dst + 9] = seed;
    out[dst + 10] = size;
    out[dst + 11] = birth[i4 + 3];
    active++;
  }
  return active;
}

// Pack whisker line segments from cat.js's LineSegments into `out` (WHISKER_STRIDE floats each).
export function packWhiskers(lines, out) {
  if (!lines || !lines.visible) return 0;
  const posAttr = lines.geometry.attributes.position;
  const colAttr = lines.geometry.attributes.color;
  if (!posAttr || !colAttr) return 0;
  const pos = posAttr.array;
  const col = colAttr.array;
  const segs = Math.min(Math.floor(posAttr.count / 2), Math.floor(out.length / WHISKER_STRIDE));
  for (let s = 0; s < segs; s++) {
    const v0 = s * 2;
    const v1 = v0 + 1;
    const p0 = v0 * 3, p1 = v1 * 3;
    const dst = s * WHISKER_STRIDE;
    out[dst] = pos[p0];
    out[dst + 1] = pos[p0 + 1];
    out[dst + 2] = pos[p0 + 2];
    out[dst + 3] = col[v0 * 4 + 3];
    out[dst + 4] = pos[p1];
    out[dst + 5] = pos[p1 + 1];
    out[dst + 6] = pos[p1 + 2];
    out[dst + 7] = col[v1 * 4 + 3];
  }
  return segs;
}

// Build GPU resources and passes for the cat's four traces.
export function createCatTraces(device, { shader, core, catActor, canvasFormat = "bgra8unorm", output }) {
  const U = globalThis.GPUBufferUsage;
  const S = globalThis.GPUShaderStage;
  const VF = S.VERTEX | S.FRAGMENT;
  const objs = catActor.traceObjects;

  // CPU staging arrays (allocated once, zero allocation per frame).
  const printData = new Float32Array(PRINT_COUNT * PRINT_STRIDE);
  const dustData = new Float32Array(DUST_MAX * PARTICLE_STRIDE);
  const splashData = new Float32Array(SPLASH_MAX * PARTICLE_STRIDE);
  const whiskerData = new Float32Array(WHISKER_MAX * WHISKER_STRIDE);
  const printUData = new Float32Array(PRINT_U_FLOATS);
  const postUData = new Float32Array(POST_U_FLOATS);
  const vp = new Float32Array(16);
  const scissorBuf = [0, 0, 1, 1];
  const printCounts = { total: 0, prints: 0, glow: 0, hasMagic: 0 };

  // GPU buffers.
  const mkBuf = (label, bytes, usage) => device.createBuffer({ label, size: Math.ceil(bytes / 16) * 16, usage: usage | U.COPY_DST });
  const printUBuf = mkBuf("cat-traces-print-u", printUData.byteLength, U.UNIFORM);
  const printBuf = mkBuf("cat-traces-prints", printData.byteLength, U.STORAGE);
  const postUBuf = mkBuf("cat-traces-post-u", postUData.byteLength, U.UNIFORM);
  const dustBuf = mkBuf("cat-traces-dust", dustData.byteLength, U.STORAGE);
  const splashBuf = mkBuf("cat-traces-splash", splashData.byteLength, U.STORAGE);
  const whiskerBuf = mkBuf("cat-traces-whiskers", whiskerData.byteLength, U.STORAGE);
  const cmp = device.createSampler({ compare: "less-equal", minFilter: "linear", magFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });

  const module = device.createShaderModule({ label: "cat-traces", code: shader });

  // Pass 1 (before resolve): paw prints (multiply) + bioluminescent/magic glow (additive).
  const printLayout = device.createBindGroupLayout({
    label: "cat-traces-prints",
    entries: [
      { binding: 0, visibility: VF, buffer: { type: "uniform" } },
      { binding: 1, visibility: VF, buffer: { type: "uniform" } },
      { binding: 2, visibility: VF, buffer: { type: "read-only-storage" } },
      { binding: 3, visibility: S.FRAGMENT, texture: { sampleType: "depth", viewDimension: "2d-array" } },
      { binding: 4, visibility: S.FRAGMENT, sampler: { type: "comparison" } },
      { binding: 5, visibility: S.FRAGMENT, texture: { sampleType: "uint" } },
      { binding: 6, visibility: S.FRAGMENT, texture: { sampleType: "depth" } },
    ],
  });
  const printPipeLayout = device.createPipelineLayout({ bindGroupLayouts: [printLayout] });
  const printPipe = device.createRenderPipeline({
    label: "cat-traces-prints",
    layout: printPipeLayout,
    vertex: { module, entryPoint: "vs_print" },
    fragment: {
      module, entryPoint: "fs_print",
      targets: [{
        format: "rgba16float",
        blend: {
          color: { srcFactor: "dst", dstFactor: "zero", operation: "add" },
          alpha: { srcFactor: "zero", dstFactor: "one", operation: "add" },
        },
      }],
    },
    primitive: { topology: "triangle-strip", cullMode: "none" },
  });
  const printGlowPipe = device.createRenderPipeline({
    label: "cat-traces-print-glow",
    layout: printPipeLayout,
    vertex: { module, entryPoint: "vs_print_glow" },
    fragment: {
      module, entryPoint: "fs_print_glow",
      targets: [{
        format: "rgba16float",
        blend: {
          color: { srcFactor: "one", dstFactor: "one", operation: "add" },
          alpha: { srcFactor: "zero", dstFactor: "one", operation: "add" },
        },
      }],
    },
    primitive: { topology: "triangle-strip", cullMode: "none" },
  });

  // Pass 2 (after resolve): kicked sand, water splashes, whiskers.
  const postLayout = device.createBindGroupLayout({
    label: "cat-traces-post",
    entries: [
      { binding: 8, visibility: VF, buffer: { type: "uniform" } },
      { binding: 9, visibility: S.VERTEX, buffer: { type: "read-only-storage" } },
      { binding: 10, visibility: S.VERTEX, buffer: { type: "read-only-storage" } },
      { binding: 11, visibility: S.VERTEX, buffer: { type: "read-only-storage" } },
      { binding: 12, visibility: S.FRAGMENT, texture: { sampleType: "depth" } },
    ],
  });
  const postPipeLayout = device.createPipelineLayout({ bindGroupLayouts: [postLayout] });
  const overBlend = {
    color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
    alpha: { srcFactor: "zero", dstFactor: "one", operation: "add" },
  };
  const mkPostPipe = (label, vs, fs) => device.createRenderPipeline({
    label: `cat-traces-${label}`,
    layout: postPipeLayout,
    vertex: { module, entryPoint: vs },
    fragment: { module, entryPoint: fs, targets: [{ format: canvasFormat, blend: overBlend }] },
    primitive: { topology: "triangle-strip", cullMode: "none" },
  });
  const dustPipe = mkPostPipe("dust", "vs_dust", "fs_dust");
  const splashPipe = mkPostPipe("splash", "vs_splash", "fs_splash");
  const stringPipe = mkPostPipe("strings", "vs_string", "fs_string");
  const whiskerPipe = mkPostPipe("whiskers", "vs_whisker", "fs_whisker");

  // Cached bind groups (rebuilt only when core.textures.depthTex changes on resize).
  let printGroup = null, postGroup = null, hdrView = null, groupKey = null;
  function syncGroups() {
    const tex = core.textures;
    if (tex.depthTex === groupKey) return;
    groupKey = tex.depthTex;
    const depthView = tex.depthTex.createView();
    hdrView = tex.hdrTex.createView();
    printGroup = device.createBindGroup({
      layout: printLayout,
      entries: [
        { binding: 0, resource: { buffer: core.buffers.frameUniforms } },
        { binding: 1, resource: { buffer: printUBuf } },
        { binding: 2, resource: { buffer: printBuf } },
        { binding: 3, resource: tex.shadowTex.createView({ dimension: "2d-array" }) },
        { binding: 4, resource: cmp },
        { binding: 5, resource: tex.visTex.createView() },
        { binding: 6, resource: depthView },
      ],
    });
    postGroup = device.createBindGroup({
      layout: postLayout,
      entries: [
        { binding: 8, resource: { buffer: postUBuf } },
        { binding: 9, resource: { buffer: dustBuf } },
        { binding: 10, resource: { buffer: splashBuf } },
        { binding: 11, resource: { buffer: whiskerBuf } },
        { binding: 12, resource: depthView },
      ],
    });
  }

  const state = {
    prints: true,
    dust: true,
    splash: true,
    splashSheets: true,
    // Drops with volume and aerated clumps (off: the strings and crown walls).
    splashDrops: true,
    whiskers: true,
    activePrints: 0,
    activeGlow: 0,
    activePrintSlots: 0,
    activeDust: 0,
    activeSplash: 0,
    activeWhiskers: 0,
    printScissor: null,
  };

  let postReady = false;

  // Read cat.js's buffers for this frame, compact live instances, upload only active ones.
  function update({ camera, lighting, size, output: outSize = output }) {
    const printsMesh = objs.prints?.mesh ?? null;
    const printGlowMesh = objs.printGlow ?? null;
    const dustPoints = objs.dustPoints ?? null;
    const splashPoints = objs.splashPoints ?? null;
    const whiskerLines = objs.whiskerLines ?? null;

    // Always drain Three.js updateRanges so they never grow unboundedly.
    if (printsMesh) {
      clearRanges(printsMesh.instanceMatrix);
      clearRanges(printsMesh.geometry.attributes.printLife);
      clearRanges(printsMesh.geometry.attributes.printShape);
    }
    if (dustPoints) {
      clearRanges(dustPoints.geometry.attributes.position);
      clearRanges(dustPoints.geometry.attributes.velocity);
      clearRanges(dustPoints.geometry.attributes.birth);
    }
    if (splashPoints) {
      clearRanges(splashPoints.geometry.attributes.position);
      clearRanges(splashPoints.geometry.attributes.velocity);
      clearRanges(splashPoints.geometry.attributes.birth);
    }
    if (whiskerLines) clearRanges(whiskerLines.geometry.attributes.position);

    state.activePrints = 0;
    state.activeGlow = 0;
    state.activePrintSlots = 0;
    state.activeDust = 0;
    state.activeSplash = 0;
    state.activeWhiskers = 0;
    state.printScissor = null;
    postReady = false;

    if (!catActor.state.visible) return;

    const aspect = size[0] / size[1];
    traceViewProj(camera, aspect, vp);

    // 1. Paw prints (before resolve).
    if (state.prints && printsMesh && printsMesh.count > 0) {
      const printTime = printsMesh.material.uniforms.printTime.value;
      const printNight = printGlowMesh ? printGlowMesh.material.uniforms.printNight.value : (lighting.night ?? 0);
      const magicLevel = PRINT_MAGIC.level.value;
      packActivePrints(printsMesh, printTime, printNight, magicLevel, printData, printCounts);
      if (printCounts.total > 0) {
        const grow = printCounts.hasMagic ? 4.0 : 1.0;
        const rect = computePrintScissor(printData, printCounts.total, vp, size[0], size[1], grow, scissorBuf);
        if (rect) {
          state.activePrintSlots = printCounts.total;
          state.activePrints = printCounts.prints;
          state.activeGlow = printCounts.glow;
          state.printScissor = rect;
          const mc = PRINT_MAGIC.colour.value;
          printUData[0] = printTime;
          printUData[1] = printNight;
          printUData[2] = skyUpLum(lighting.skySH);
          printUData[3] = magicLevel;
          printUData[4] = mc.r;
          printUData[5] = mc.g;
          printUData[6] = mc.b;
          printUData[7] = PRINT_MAGIC.night.value;
          printUData[8] = lum(lighting.sunColor);
          printUData[9] = 0;
          printUData[10] = 0;
          printUData[11] = 0;
          device.queue.writeBuffer(printUBuf, 0, printUData);
          device.queue.writeBuffer(printBuf, 0, printData, 0, printCounts.total * PRINT_STRIDE);
        }
      }
    }

    // 2. Kicked sand (after resolve).
    if (state.dust && dustPoints && dustPoints.visible && dustPoints.geometry.drawRange.count > 0) {
      const dustTime = dustPoints.material.uniforms.dustTime.value;
      const n = packActiveDust(dustPoints, dustTime, dustData);
      if (n > 0) {
        state.activeDust = n;
        device.queue.writeBuffer(dustBuf, 0, dustData, 0, n * PARTICLE_STRIDE);
      }
    }

    // 3. Water splashes (after resolve).
    if (state.splash && splashPoints && splashPoints.visible && splashPoints.geometry.drawRange.count > 0) {
      const splashTime = splashPoints.material.uniforms.dustTime.value;
      const n = packActiveSplash(splashPoints, splashTime, splashData);
      if (n > 0) {
        state.activeSplash = n;
        device.queue.writeBuffer(splashBuf, 0, splashData, 0, n * PARTICLE_STRIDE);
      }
    }

    // 4. Whiskers (after resolve).
    if (state.whiskers && whiskerLines && whiskerLines.visible && objs.headBone) {
      const he = objs.headBone.matrixWorld.elements;
      const cw = vp[3] * he[12] + vp[7] * he[13] + vp[11] * he[14] + vp[15];
      if (cw > 0.02) {
        const n = packWhiskers(whiskerLines, whiskerData);
        if (n > 0) {
          state.activeWhiskers = n;
          device.queue.writeBuffer(whiskerBuf, 0, whiskerData, 0, n * WHISKER_STRIDE);
        }
      }
    }

    if (state.activeDust === 0 && state.activeSplash === 0 && state.activeWhiskers === 0) return;

    // Stage post-resolve uniforms (jitterUv filled & uploaded in encodePost).
    postUData.set(vp, 0);
    if (objs.headBone) postUData.set(objs.headBone.matrixWorld.elements, 16);
    const du = dustPoints?.material.uniforms;
    const su = splashPoints?.material.uniforms;
    const wc = whiskerLines?.material.color;
    postUData[32] = du ? du.dustLight.value.r : 1;
    postUData[33] = du ? du.dustLight.value.g : 1;
    postUData[34] = du ? du.dustLight.value.b : 1;
    postUData[35] = du ? du.dustTime.value : 0;
    postUData[36] = su ? su.dustLight.value.r : 1;
    postUData[37] = su ? su.dustLight.value.g : 1;
    postUData[38] = su ? su.dustLight.value.b : 1;
    postUData[39] = su ? su.dustTime.value : 0;
    postUData[40] = wc ? wc.r : 0.5;
    postUData[41] = wc ? wc.g : 0.5;
    postUData[42] = wc ? wc.b : 0.5;
    postUData[43] = du ? du.dustScale.value : 500;
    postUData[44] = outSize[0];
    postUData[45] = outSize[1];
    postUData[46] = size[0];
    postUData[47] = size[1];
    postUData[48] = su ? su.dustScale.value : 500;
    postUData[49] = su ? su.dustMax.value : 72;
    postUData[50] = CAMERA_NEAR;
    postUData[51] = lighting.toneAdapt ?? 0;
    postUData[52] = 0; // jitterU (filled in encodePost)
    postUData[53] = 0; // jitterV (filled in encodePost)
    postUData[54] = lighting.night ?? 0;
    const windSpd = lighting.wind ? Math.hypot(lighting.wind[0], lighting.wind[1]) : 0;
    postUData[55] = smoothstep(7, 14, windSpd);
    const sw = lighting.sunWorld ?? [0.4, 0.8, 0.4];
    postUData[56] = sw[0];
    postUData[57] = sw[1];
    postUData[58] = -sw[2]; // coast-space sun direction
    postUData[59] = state.splashSheets ? 1 : 0;
    postUData[60] = camera.eye[0];
    postUData[61] = camera.eye[1];
    postUData[62] = camera.eye[2];
    postUData[63] = state.splashDrops ? 1 : 0;
    postReady = true;
  }

  // Before resolve (inside core's afterShade encoder), before the cat coat and sea.
  function encodePrints(encoder) {
    if (!state.printScissor || (state.activePrints === 0 && state.activeGlow === 0)) return;
    syncGroups();
    const pass = encoder.beginRenderPass({
      label: "cat-traces-prints",
      colorAttachments: [{ view: hdrView, loadOp: "load", storeOp: "store" }],
    });
    pass.setScissorRect(state.printScissor[0], state.printScissor[1], state.printScissor[2], state.printScissor[3]);
    pass.setBindGroup(0, printGroup);
    if (state.activePrints > 0) {
      pass.setPipeline(printPipe);
      pass.draw(4, state.activePrintSlots);
    }
    if (state.activeGlow > 0) {
      pass.setPipeline(printGlowPipe);
      pass.draw(4, state.activePrintSlots);
    }
    pass.end();
  }

  // After resolve, over the finished output image (dust, splashes, whiskers in one pass).
  // extra(pass): more draws in the same pass (fauna: the whale's water), so
  // the output image is loaded and stored once, not twice.
  function encodePost(encoder, targetView, jitterNdc, extra = null) {
    if (!targetView) return;
    const any = postReady && !(state.activeDust === 0 && state.activeSplash === 0 && state.activeWhiskers === 0);
    if (!any && !extra) return;
    const pass = encoder.beginRenderPass({
      label: "cat-traces-post",
      colorAttachments: [{ view: targetView, loadOp: "load", storeOp: "store" }],
    });
    if (!any) { extra(pass); pass.end(); return; }
    syncGroups();
    if (jitterNdc) {
      postUData[52] = jitterNdc[0] * 0.5;
      postUData[53] = -jitterNdc[1] * 0.5;
    }
    device.queue.writeBuffer(postUBuf, 0, postUData);
    pass.setBindGroup(0, postGroup);
    if (state.activeWhiskers > 0) {
      pass.setPipeline(whiskerPipe);
      pass.draw(4, state.activeWhiskers);
    }
    if (state.activeDust > 0) {
      pass.setPipeline(dustPipe);
      pass.draw(4, state.activeDust);
    }
    if (state.activeSplash > 0) {
      pass.setPipeline(splashPipe);
      pass.draw(4, state.activeSplash);
      // Strings and drops (8 pairs of vertices along each one's arc).
      pass.setPipeline(stringPipe);
      pass.draw(16, state.activeSplash);
    }
    if (extra) extra(pass);
    pass.end();
  }

  return {
    state,
    probe: { printData, dustData, splashData, whiskerData, printUData, postUData },
    update,
    encodePrints,
    encodePost,
    dispose() {
      printUBuf.destroy();
      printBuf.destroy();
      postUBuf.destroy();
      dustBuf.destroy();
      splashBuf.destroy();
      whiskerBuf.destroy();
    },
  };
}
