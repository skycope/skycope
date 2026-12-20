// The island's animals in the joined frame: birds (fauna.js: kelp gulls,
// Cape cormorants) and wildlife.js's herds (seals, penguins, whale,
// tortoise, oystercatchers). Behaviour, placement and poses are the game's
// own: its modules run here unchanged on a three group that is never
// rendered, and write their instance matrices and pose attributes as in
// the live game. Only the drawing is new (shaders/actor-fauna.wgsl): one
// forward pass into the core's hdr, motion and depth, before the cat and
// the sea, with gpu-fauna.js's WGSL port of every pose and paint.
//
// - One pipeline per kind (an override constant), so each kind's paint is
//   compiled alone and its derivatives sit in uniform control flow.
// - Motion: each instance keeps last frame's matrix and pose, and the pose
//   runs again at last frame's clock.
// - Nothing is paid when no herd is in view: herds are culled as spheres
//   round their placed instances; with none left there is no pass.
// - Far birds keep at least ~0.8 internal pixels of height (their own
//   vertical scale grows with distance), so they do not flicker away at
//   half pixels.
// Coordinates are coast metres: the game builds these under its z-mirrored
// land group, whose children are placed in coast metres, the core's space.
import * as THREE from "three";
import { createFauna } from "../fauna.js";
import { createWildlife } from "../wildlife.js";
import { faunaKinds, smooth } from "../animal-forms.js";
import { faunaShader } from "../gpu-fauna.js";
import { rainViewProj } from "./rain.js";
import { CAMERA_FOV_DEG, CAMERA_NEAR } from "../core/cameras.js";
import { flukeEdges, SOUND_T } from "../whale.js";

export const FAUNA_INSTANCE_FLOATS = 32;
export const FAUNA_VERTEX_FLOATS = 20;
const U_FLOATS = 8;
const BLOB_FLOATS = 12;
// Ground animals: one contact-and-sun shadow each (the flock and the whale
// have none).
const GROUND = new Set([faunaKinds.penguin, faunaKinds.seal, faunaKinds.tortoise, faunaKinds.oystercatcher]);
// Smallest height a far bird is drawn at, in internal pixels.
const MIN_PIXELS = 0.8;

// What gpu-fauna.js's functions read, appended to the shader unrenamed
// (the shader linker renames the .wgsl file's own names): its vertex and
// pixel shapes, the pose clock, and live's value noise (animal-forms.js
// PAINT_GLSL hash31, vnoise) where the unified renderer read textures.
export const FAUNA_GLUE = /* wgsl */ `
struct Vertex { pos: vec4f, norm: vec4f, extra: vec4f, tint: vec4f, lod: vec4f, bend: vec4f }
struct FaunaScene { windTime: vec4f }
var<private> scene: FaunaScene;
struct Surface { color: vec3f, normal: vec3f, rough: f32 }
struct Pixel { world: vec3f, base: vec4f, extra: vec4f, aux: vec4f, local: vec3f }
fn fa_hash31(q: vec3f) -> f32 {
  var p = fract(q * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
fn fa_vnoise(x: vec3f) -> f32 {
  let i = floor(x);
  var f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(fa_hash31(i), fa_hash31(i + vec3f(1, 0, 0)), f.x), mix(fa_hash31(i + vec3f(0, 1, 0)), fa_hash31(i + vec3f(1, 1, 0)), f.x), f.y),
    mix(mix(fa_hash31(i + vec3f(0, 0, 1)), fa_hash31(i + vec3f(1, 0, 1)), f.x), mix(fa_hash31(i + vec3f(0, 1, 1)), fa_hash31(i + vec3f(1, 1, 1)), f.x), f.y),
    f.z);
}
fn granite_noise(q: vec3f) -> f32 { return fa_vnoise(q); }
fn soil_tex(q: vec2f) -> f32 { return fa_hash31(vec3f(q, 0.37)); }
// The pose at clock t (part: the body's part weights, or a wing's span).
fn fa_posed(k: f32, pos: vec4f, norm: vec4f, part: vec4f, pose: vec4f, pose2: vec4f, pose3: vec4f, t: f32) -> AnimalPose {
  scene.windTime = vec4f(0.0, 0.0, t, 0.0);
  return fauna_pose(k, Vertex(pos, norm, part, pose, pose2, pose3));
}
// The painted surface (base: colour, waterline; extra: rest normal, wet).
fn fa_skin(k: f32, world: vec3f, base: vec4f, extra: vec4f, tags: vec4f, local: vec3f, n: vec3f, rough: f32) -> Surface {
  return fauna_skin(k, Pixel(world, base, extra, tags, local), Surface(base.rgb, n, rough));
}
`;

// The kinds this pass draws (src/animal-forms.js faunaKinds).
const KINDS = new Set(Object.values(faunaKinds));

// Vertices for vertex pulling: position, normal, colour, part, tags (a
// flock's wing `span` goes in part.x, as gpu-fauna.js reads it).
export function packFaunaVertices(g) {
  const a = g.attributes;
  const n = a.position.count;
  const out = new Float32Array(n * FAUNA_VERTEX_FLOATS);
  for (let i = 0; i < n; i++) {
    const o = i * FAUNA_VERTEX_FLOATS;
    for (let c = 0; c < 3; c++) {
      out[o + c] = a.position.getComponent(i, c);
      out[o + 4 + c] = a.normal.getComponent(i, c);
      out[o + 8 + c] = a.color ? a.color.getComponent(i, c) : 1;
    }
    if (a.span) out[o + 12] = a.span.getX(i);
    else if (a.part) for (let c = 0; c < 4; c++) out[o + 12 + c] = a.part.getComponent(i, c);
    if (a.tags) for (let c = 0; c < 4; c++) out[o + 16 + c] = a.tags.getComponent(i, c);
  }
  return out;
}

// One instance (FaunaInstance in actor-fauna.wgsl): matrix columns with
// wet, waterline, kind and roughness in their w; pose, pose2, pose3 (a
// flock's: flapping, phase, flap rate); misc: (-, -, body height, -).
export function packFaunaInstance(herd, i, out, o) {
  const m = herd.mesh.instanceMatrix.array;
  const a = herd.attrs;
  const j = i * 16;
  out[o] = m[j]; out[o + 1] = m[j + 1]; out[o + 2] = m[j + 2]; out[o + 3] = a.wet ? a.wet.array[i] : 0;
  out[o + 4] = m[j + 4]; out[o + 5] = m[j + 5]; out[o + 6] = m[j + 6]; out[o + 7] = a.waterline ? a.waterline.array[i] : -1e4;
  out[o + 8] = m[j + 8]; out[o + 9] = m[j + 9]; out[o + 10] = m[j + 10]; out[o + 11] = herd.kind;
  out[o + 12] = m[j + 12]; out[o + 13] = m[j + 13]; out[o + 14] = m[j + 14]; out[o + 15] = herd.roughness;
  if (a.flapping) {
    out[o + 16] = a.flapping.array[i]; out[o + 17] = a.phase.array[i]; out[o + 18] = herd.flapRate; out[o + 19] = 0;
    for (let c = 20; c < 28; c++) out[o + c] = 0;
  } else {
    for (const [name, at] of [["pose", 16], ["pose2", 20], ["pose3", 24]]) {
      const p = a[name];
      for (let c = 0; c < 4; c++) out[o + at + c] = p ? p.array[i * 4 + c] : 0;
    }
  }
  out[o + 28] = 0; out[o + 29] = 0; out[o + 30] = herd.height; out[o + 31] = 0;
}

// The game's animal modules on a group of their own. obstacles: the
// forest's, as the core packs them (domes, flowers, …).
export function createFaunaWorld(seed, obstacles) {
  const group = new THREE.Group();
  const fauna = createFauna(group, seed);
  const wildlife = createWildlife(group, seed, { obstacles });
  const herds = [];
  group.traverse((o) => {
    const kind = o.material?.userData?.faunaKind;
    if (!o.isInstancedMesh || !KINDS.has(kind)) return;
    const g = o.geometry;
    herds.push({
      mesh: o, kind,
      name: o.name || `kind${kind}`,
      // Instanced attributes are shared by both of a herd's bodies.
      attrs: Object.fromEntries(["wet", "waterline", "pose", "pose2", "pose3", "flapping", "phase"].filter((n) => g.attributes[n]).map((n) => [n, g.attributes[n]])),
      roughness: o.material.roughness,
      flapRate: o.material.userData.flapRate ?? 0,
      height: 0,
      capacity: o.count,
      base: 0,
    });
  });
  let base = 0;
  for (const h of herds) { h.base = base; base += h.capacity; }
  return { group, fauna, wildlife, herds, capacity: base };
}

// shader: actor-fauna.wgsl (resolved); core: the core renderer.
export function createFaunaActor(device, { shader, core, obstacles, seed = 1847, canvasFormat = "bgra8unorm" }) {
  const U = globalThis.GPUBufferUsage, S = globalThis.GPUShaderStage;
  const world = createFaunaWorld(seed, obstacles);
  const { fauna, wildlife, herds, capacity } = world;

  const buffer = (size, usage, data) => {
    const b = device.createBuffer({ size: Math.max(16, Math.ceil(size / 4) * 4), usage: usage | U.COPY_DST });
    if (data) device.queue.writeBuffer(b, 0, data);
    return b;
  };
  const instBytes = capacity * FAUNA_INSTANCE_FLOATS * 4;
  const now = buffer(instBytes, U.STORAGE);
  const before = buffer(instBytes, U.STORAGE);
  const data = new Float32Array(capacity * FAUNA_INSTANCE_FLOATS);
  const prev = new Float32Array(capacity * FAUNA_INSTANCE_FLOATS);
  const faunaU = buffer(U_FLOATS * 4, U.UNIFORM);
  const u = new Float32Array(U_FLOATS);
  const blobCap = herds.filter((h) => GROUND.has(h.kind)).reduce((n, h) => n + h.capacity, 0);
  const blobData = new Float32Array(Math.max(1, blobCap) * BLOB_FLOATS);
  const blobBuf = buffer(blobData.byteLength, U.STORAGE);
  let blobCount = 0;
  const cmp = device.createSampler({ compare: "less-equal", minFilter: "linear", magFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });

  // Derivatives in the paints follow a discard (the waterline); every
  // branch on the kind is on a constant.
  const code = `diagnostic(off, derivative_uniformity);\n${shader}\n${FAUNA_GLUE}\n${faunaShader}`;
  const module = device.createShaderModule({ label: "actor-fauna", code });
  const VF = S.VERTEX | S.FRAGMENT;
  const layout = device.createBindGroupLayout({
    label: "actor-fauna",
    entries: [
      { binding: 0, visibility: VF, buffer: { type: "uniform" } },
      { binding: 1, visibility: VF, buffer: { type: "uniform" } },
      { binding: 2, visibility: S.VERTEX, buffer: { type: "read-only-storage" } },
      { binding: 3, visibility: S.VERTEX, buffer: { type: "read-only-storage" } },
      { binding: 4, visibility: S.VERTEX, buffer: { type: "read-only-storage" } },
      { binding: 5, visibility: S.FRAGMENT, texture: { sampleType: "depth", viewDimension: "2d-array" } },
      { binding: 6, visibility: S.FRAGMENT, sampler: { type: "comparison" } },
    ],
  });
  const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
  const HDR = "rgba16float";
  const pipes = new Map();
  const pipeFor = (kind) => {
    if (!pipes.has(kind)) {
      const constants = { 0: kind };
      pipes.set(kind, device.createRenderPipeline({
        label: `actor-fauna-${kind}`, layout: pipelineLayout,
        vertex: { module, entryPoint: "vs_fauna", constants },
        fragment: { module, entryPoint: "fs_fauna", constants, targets: [{ format: HDR }, { format: HDR }] },
        // Double-sided, as the game's (thin wings, flippers and fins).
        primitive: { topology: "triangle-list", cullMode: "none" },
        depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "greater" },
      }));
    }
    return pipes.get(kind);
  };

  // Ground shadows: hdr only, multiplied; the land's depth is read.
  const blobLayout = device.createBindGroupLayout({
    label: "actor-fauna-blobs",
    entries: [
      { binding: 0, visibility: VF, buffer: { type: "uniform" } },
      { binding: 5, visibility: S.FRAGMENT, texture: { sampleType: "depth", viewDimension: "2d-array" } },
      { binding: 6, visibility: S.FRAGMENT, sampler: { type: "comparison" } },
      { binding: 7, visibility: VF, buffer: { type: "read-only-storage" } },
      { binding: 8, visibility: S.FRAGMENT, texture: { sampleType: "depth" } },
    ],
  });
  const blobPipe = device.createRenderPipeline({
    label: "actor-fauna-blobs", layout: device.createPipelineLayout({ bindGroupLayouts: [blobLayout] }),
    vertex: { module, entryPoint: "vs_blob" },
    fragment: { module, entryPoint: "fs_blob", targets: [{
      format: HDR,
      blend: { color: { srcFactor: "zero", dstFactor: "src", operation: "add" }, alpha: { srcFactor: "zero", dstFactor: "one", operation: "add" } },
    }] },
    // Back faces: the box still draws with the eye inside it.
    primitive: { topology: "triangle-list", cullMode: "front" },
  });
  let blobGroup = null, blobKey = null;

  // The water the whale marks, after the resolve (output pixels, blended).
  const MARKS = 24, MARK_FLOATS = 12, POUR_STREAMS = 64, WATER_U_FLOATS = 36;
  const markData = new Float32Array(MARKS * MARK_FLOATS);
  const markBuf = buffer(markData.byteLength, U.STORAGE);
  const waterU = new Float32Array(WATER_U_FLOATS);
  const waterUBuf = buffer(waterU.byteLength, U.UNIFORM);
  const waterLayout = device.createBindGroupLayout({
    label: "actor-fauna-water",
    entries: [
      { binding: 9, visibility: VF, buffer: { type: "uniform" } },
      { binding: 10, visibility: VF, buffer: { type: "read-only-storage" } },
      { binding: 11, visibility: S.FRAGMENT, texture: { sampleType: "depth" } },
      { binding: 12, visibility: S.VERTEX, buffer: { type: "read-only-storage" } },
      { binding: 13, visibility: S.VERTEX, buffer: { type: "read-only-storage" } },
    ],
  });
  // The flukes' edges (whale.js planform), one station per pouring stream.
  const edgeData = flukeEdges(POUR_STREAMS / 2);
  const edgeBuf = buffer(edgeData.byteLength, U.STORAGE, edgeData);
  const over = { color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" }, alpha: { srcFactor: "zero", dstFactor: "one", operation: "add" } };
  const waterPipe = (vs, fs) => device.createRenderPipeline({
    label: `actor-fauna-${vs}`, layout: device.createPipelineLayout({ bindGroupLayouts: [waterLayout] }),
    vertex: { module, entryPoint: vs },
    fragment: { module, entryPoint: fs, targets: [{ format: canvasFormat, blend: over }] },
    primitive: { topology: "triangle-strip", cullMode: "none" },
  });
  const markPipe = waterPipe("vs_mark", "fs_mark");
  const pourPipe = waterPipe("vs_pour", "fs_pour");
  let waterGroup = null, waterKey = null, markCount = 0, pourFlow = 0, lastDt = 0;
  // The whale's moments on the water: the flukes' lift (its start, where).
  const lift = { at: -1e9, x: 0, z: 0, flow: 0 };

  // Bodies on the GPU, one per geometry the game draws (a herd swaps
  // between its fine and coarse bodies; both share its instance data).
  // In the browser the game meshes bodies in a worker: a body is uploaded
  // once it is ready, and its herd waits until then.
  const bodies = new Map();
  let groupsKey = null;
  const bodyOf = (g) => {
    let b = bodies.get(g);
    if (b) return b;
    if (g.userData.ready === false || !g.attributes.position) return null;
    const verts = packFaunaVertices(g);
    const n = g.attributes.position.count;
    const index = g.index ? Uint32Array.from(g.index.array) : Uint32Array.from({ length: n }, (_, i) => i);
    b = { verts: buffer(verts.byteLength, U.STORAGE, verts), index: buffer(index.byteLength, U.INDEX, index), count: index.length, group: null };
    bodies.set(g, b);
    return b;
  };
  const groupFor = (b) => {
    const tex = core.textures;
    if (groupsKey !== tex.shadowTex) { groupsKey = tex.shadowTex; for (const x of bodies.values()) x.group = null; }
    if (!b.group) {
      b.group = device.createBindGroup({ layout, entries: [
        { binding: 0, resource: { buffer: core.buffers.frameUniforms } },
        { binding: 1, resource: { buffer: faunaU } },
        { binding: 2, resource: { buffer: b.verts } },
        { binding: 3, resource: { buffer: now } },
        { binding: 4, resource: { buffer: before } },
        { binding: 5, resource: tex.shadowTex.createView({ dimension: "2d-array" }) },
        { binding: 6, resource: cmp },
      ] });
    }
    return b.group;
  };
  // A flock's body height (its rest spindle), for the far-bird floor.
  for (const h of herds) {
    if (h.kind !== faunaKinds.flock) continue;
    const g = h.mesh.geometry;
    g.computeBoundingBox();
    h.height = g.boundingBox.max.y - g.boundingBox.min.y;
  }

  const state = { on: true, draw: true, shadows: true, water: true, drawn: [], instances: 0, blobs: 0, cpuMs: 0, simMs: 0 };
  // Per herd: drawn this frame, and whether last frame's data is its own.
  const shown = new Uint8Array(herds.length);
  const wasShown = new Uint8Array(herds.length);
  const draws = [];
  const vp = new Float32Array(16);
  const planes = new Float32Array(20);
  let clock = null, lastClock = 0;
  const idlePose = { x: 1e4, y: 0, z: 1e4, heading: 0, speed: 0, air: 0, sit: 0, swim: 0 };
  const eye = { x: 0, y: 0, z: 0 };

  // Frustum planes (normalised) of a coast view-projection (column-major):
  // w ± x, w ± y, and w > 0 (in front; the far plane is at infinity).
  const PLANE_ROWS = [[0, 1], [0, -1], [1, 1], [1, -1], [0, 0]];
  function setPlanes(m) {
    for (let p = 0; p < 5; p++) {
      const [r, s] = PLANE_ROWS[p];
      let len = 0;
      for (let c = 0; c < 4; c++) {
        const v = m[c * 4 + 3] + s * m[c * 4 + r];
        planes[p * 4 + c] = v;
        if (c < 3) len += v * v;
      }
      len = Math.sqrt(len) || 1;
      for (let c = 0; c < 4; c++) planes[p * 4 + c] /= len;
    }
  }
  const inView = (x, y, z, r) => {
    for (let p = 0; p < 5; p++) {
      const o = p * 4;
      if (planes[o] * x + planes[o + 1] * y + planes[o + 2] * z + planes[o + 3] < -r) return false;
    }
    return true;
  };

  // One blob an animal on the ground (not one in the water): its feet,
  // heading, and the body's footprint and height (from the body's bounds,
  // scaled as placed; live's seal blob is 1.1 by 0.55 of its size).
  function addBlobs(herd, g) {
    if (!herd.blob) {
      if (!g.boundingBox) g.computeBoundingBox();
      const b = g.boundingBox;
      const L = b.max.z - b.min.z, Wd = b.max.x - b.min.x;
      herd.blob = { len: 0.62 * L, wid: 0.7 * Wd, h: b.max.y - Math.max(0, b.min.y), L, W: Wd };
    }
    const m = herd.mesh.instanceMatrix.array, wl = herd.attrs.waterline?.array;
    for (let i = 0; i < herd.mesh.count && blobCount < blobCap; i++) {
      // In the water: its shadow on the bed below, along the sun.
      const swim = wl && wl[i] > -1e3 ? 1 : 0;
      const j = i * 16;
      const sx = Math.hypot(m[j], m[j + 1], m[j + 2]), sy = Math.hypot(m[j + 4], m[j + 5], m[j + 6]), sz = Math.hypot(m[j + 8], m[j + 9], m[j + 10]);
      if (sy < 1e-4) continue;
      const ax = m[j + 8], az = m[j + 10], al = Math.hypot(ax, az) || 1;
      const o = blobCount * BLOB_FLOATS;
      blobData[o] = m[j + 12]; blobData[o + 1] = m[j + 13]; blobData[o + 2] = m[j + 14]; blobData[o + 3] = 1;
      blobData[o + 4] = ax / al; blobData[o + 5] = az / al; blobData[o + 6] = herd.blob.len * sz; blobData[o + 7] = herd.blob.wid * sx;
      // A seal's coat wets the rock it lies on, a little even once dry.
      const damp = herd.kind === faunaKinds.seal && !swim ? 0.35 + 0.65 * (herd.attrs.wet?.array[i] ?? 0) : 0;
      blobData[o + 8] = swim ? 3 : herd.blob.h * sy; blobData[o + 9] = herd.blob.L * sz; blobData[o + 10] = herd.blob.W * sx; blobData[o + 11] = swim || -damp;
      blobCount++;
    }
  }

  // The whale's water: its back through the swell, the flukes' ring and the
  // water pouring off them (whale.js states). Only when it is drawn.
  const whaleHerd = herds.find((h) => h.kind === faunaKinds.whale);
  const whaleIndex = whaleHerd ? whaleHerd.base : 0;
  function waterMarks(time, lighting, camera) {
    markCount = 0;
    pourFlow = 0;
    const w = wildlife.whale?.whale;
    const h = whaleHerd ? herds.indexOf(whaleHerd) : -1;
    if (w && h >= 0 && shown[h]) whaleMarks(w, time);
    else if (w && time - lift.at < 14) liftRing(time, whaleLevel, Math.sin(w.heading), Math.cos(w.heading));
    swimmerMarks();
    if (!markCount && pourFlow <= 0) return;
    waterU.set(vp, 0);
    waterU[16] = outSize[0]; waterU[17] = outSize[1]; waterU[18] = innerSize[0]; waterU[19] = innerSize[1];
    waterU[20] = CAMERA_NEAR; waterU[21] = lighting.toneAdapt ?? 0;
    const fl = lighting.foamLight ?? [1, 1, 1];
    waterU[24] = fl[0]; waterU[25] = fl[1]; waterU[26] = fl[2]; waterU[27] = time;
    waterU[28] = camera.eye[0]; waterU[29] = camera.eye[1]; waterU[30] = camera.eye[2]; waterU[31] = whaleIndex;
    waterU[32] = pourFlow; waterU[33] = POUR_STREAMS; waterU[34] = whaleLevel; waterU[35] = 1 / Math.tan((CAMERA_FOV_DEG * Math.PI) / 360);
  }
  let whaleLevel = 0;
  // The foam ring and, once it has gone under, a slick (photo 44): the
  // water's, so it stays after the whale has dived out of sight.
  function liftRing(time, level, fx, fz) {
    const age = time - lift.at;
    if (!(age >= 0 && age < 14)) return;
    const s = smooth(0, 1.2, age);
    if (s > 0.01) putMark(lift.x, lift.z, level, 1, fx, fz, 1.7, 1.7, s, 0, age, 0.71);
  }
  function whaleMarks(w, time) {
    const level = whaleHerd.attrs.waterline ? whaleHerd.attrs.waterline.array[0] : 0;
    const fx = Math.sin(w.heading), fz = Math.cos(w.heading);
    // The back through the surface: the body's outline at the waterline
    // (whale.js: an ellipsoid 1.65 wide, 1.75 high, ~5.5 long a side).
    const d = (level - w.y) / 1.75;
    const cut = Math.min(1, Math.max(0, (1 - d + 0.2) / 0.3));
    if (cut > 0.01 && w.state !== "breach") {
      const f = Math.sqrt(Math.max(1 - d * d, 0.04));
      putMark(w.x + fx * 0.6, w.z + fz * 0.6, level, 0, fx, fz, Math.max(1.2, 5.5 * f), Math.max(0.3, 1.65 * f), cut, w.state === "under" ? 1.6 : 1.1, 0, 0.37);
    }
    // The flukes: a sounding lift, a sail; a slap's crack rings too.
    let flow = 0;
    if (w.state === "sound" && w.fluke) {
      const k = w.t / SOUND_T;
      if (k > 0.42 && lift.at < time - 20) lift.at = time;
      // Where the tail stock meets the water, followed while it stands.
      if (k < 0.75) {
        const back = Math.min(4, Math.max(0, (level - w.y) / Math.tan(Math.max(w.pitch, 0.3))));
        lift.x = w.x - fx * back; lift.z = w.z - fz * back;
      }
      // Sheets off as the flukes clear the water, thinning to drops while
      // they stand (photo 45).
      // thickest as they clear, thin within about two seconds.
      flow = smooth(0.37, 0.42, k) * (1 - 0.8 * smooth(0.43, 0.58, k));
    } else if (w.state === "sail" || w.state === "slap") {
      if (lift.at < time - 30) { lift.at = time; lift.x = w.x - fx * 5.5; lift.z = w.z - fz * 5.5; }
      flow = w.state === "sail" ? 0.5 : 0.3;
    }
    liftRing(time, level, fx, fz);
    pourFlow = flow;
    whaleLevel = level;
  }
  // Swimmers near the surface: rings, and a V while they move (photo 41).
  let waterFn = null; // the walker's water(x, z), for feet in the shallows
  function swimmerMarks() {
    for (let hI = 0; hI < herds.length; hI++) {
      const herd = herds[hI];
      if ((herd.kind !== faunaKinds.penguin && herd.kind !== faunaKinds.seal) || !shown[hI] || !herd.attrs.waterline) continue;
      const wl = herd.attrs.waterline.array, m = herd.mesh.instanceMatrix.array;
      if (!herd.blob) continue;
      for (let i = 0; i < herd.mesh.count && markCount < MARKS; i++) {
        if (wl[i] < -1e3) {
          // Standing or galumphing in the shallows: rings at its feet, so it
          // stands in the water and not pasted over it.
          if (!waterFn) continue;
          const j = i * 16, lv = waterFn(m[j + 12], m[j + 14]).level, d = lv - m[j + 13];
          if (!(d > 0.015 && d < 0.35)) continue;
          const o = (herd.base + i) * FAUNA_INSTANCE_FLOATS;
          const sp = wasShown[hI] && lastDt > 0 ? Math.hypot(data[o + 12] - prev[o + 12], data[o + 14] - prev[o + 14]) / lastDt : 0;
          const ax = m[j + 8], az = m[j + 10], al = Math.hypot(ax, az) || 1, s = herd.kind === faunaKinds.seal ? 0.3 : 0.07;
          putMark(m[j + 12], m[j + 14], lv, 2, ax / al, az / al, s, s, 3, Math.max(0.4, Math.min(sp, 3)), 0, ((i * 0.618) % 1));
          continue;
        }
        const j = i * 16, y = m[j + 13];
        const h = herd.blob.h * Math.hypot(m[j + 4], m[j + 5], m[j + 6]);
        if (y > wl[i] + 0.1 || y + h * 0.5 < wl[i] - 0.1) continue;
        const ax = m[j + 8], az = m[j + 10], al = Math.hypot(ax, az) || 1;
        const o = (herd.base + i) * FAUNA_INSTANCE_FLOATS;
        const sp = wasShown[hI] && lastDt > 0 ? Math.hypot(data[o + 12] - prev[o + 12], data[o + 14] - prev[o + 14]) / lastDt : 0;
        const sz = Math.hypot(m[j + 8], m[j + 9], m[j + 10]), sx = Math.hypot(m[j], m[j + 1], m[j + 2]);
        putMark(m[j + 12], m[j + 14], wl[i], 2, ax / al, az / al, Math.max(0.12, 0.5 * herd.blob.L * sz), Math.max(0.08, 0.5 * herd.blob.W * sx), 1, Math.min(sp, 3), 0, ((i * 0.618) % 1));
      }
    }
  }
  function putMark(x, z, level, kind, fx, fz, hl, hw, strength, speed, age, seed) {
    if (markCount >= MARKS) return;
    const o = markCount++ * MARK_FLOATS;
    markData[o] = x; markData[o + 1] = z; markData[o + 2] = level; markData[o + 3] = kind;
    markData[o + 4] = fx; markData[o + 5] = fz; markData[o + 6] = hl; markData[o + 7] = hw;
    markData[o + 8] = strength; markData[o + 9] = speed; markData[o + 10] = age; markData[o + 11] = seed;
  }
  const outSize = [1762, 1101], innerSize = [1246, 779];

  // After the resolve, into the output: the whale's foam and pouring water.
  // The water's draws in a pass another post pass has open (the cat traces'
  // pass: one pass, not two, over the output image); encodePost opens its own.
  function preparePost(jitterNdc, output) {
    if (!state.draw || !state.water || (!markCount && pourFlow <= 0)) return false;
    if (output) { outSize[0] = output[0]; outSize[1] = output[1]; waterU[16] = outSize[0]; waterU[17] = outSize[1]; }
    // The depth that hides the water is the core's, at its internal size.
    const dt = core.textures.depthTex;
    if (dt) { innerSize[0] = dt.width; innerSize[1] = dt.height; waterU[18] = dt.width; waterU[19] = dt.height; }
    waterU[22] = jitterNdc ? jitterNdc[0] * 0.5 : 0;
    waterU[23] = jitterNdc ? -jitterNdc[1] * 0.5 : 0;
    device.queue.writeBuffer(waterUBuf, 0, waterU);
    if (markCount) device.queue.writeBuffer(markBuf, 0, markData, 0, markCount * MARK_FLOATS);
    const tex = core.textures;
    if (waterKey !== tex.depthTex) {
      waterKey = tex.depthTex;
      waterGroup = device.createBindGroup({ layout: waterLayout, entries: [
        { binding: 9, resource: { buffer: waterUBuf } },
        { binding: 10, resource: { buffer: markBuf } },
        { binding: 11, resource: tex.depthTex.createView() },
        { binding: 12, resource: { buffer: now } },
        { binding: 13, resource: { buffer: edgeBuf } },
      ] });
    }
    return true;
  }
  function drawPost(pass) {
    pass.setBindGroup(0, waterGroup);
    if (markCount) { pass.setPipeline(markPipe); pass.draw(4, markCount); }
    if (pourFlow > 0) { pass.setPipeline(pourPipe); pass.draw(4, POUR_STREAMS - 1); }
  }
  function encodePost(encoder, targetView, jitterNdc, output) {
    if (!targetView || !preparePost(jitterNdc, output)) return;
    const pass = encoder.beginRenderPass({ label: "actor-fauna-water", colorAttachments: [{ view: targetView, loadOp: "load", storeOp: "store" }] });
    drawPost(pass);
    pass.end();
  }

  // dt: s; time: the frame's clock; camera: core camera; lighting: core
  // lighting (night, wind); size: internal; pose: the walker's cat (or
  // null: no cat in this view); water: the walker's water(x, z).
  function update(dt, { camera, lighting, time, size, pose = null, water = null }) {
    state.drawn.length = 0;
    draws.length = 0;
    blobCount = 0;
    state.instances = 0;
    if (!state.on) { shown.fill(0); return; }
    const t0 = performance.now();
    const night = lighting.night ?? 0;
    const wind = lighting.wind ?? [0, 0];
    // The game's own simulation, as landscape.js calls it.
    fauna.update(time, wind, night, null);
    eye.x = camera.eye[0]; eye.y = camera.eye[1]; eye.z = camera.eye[2];
    wildlife.update({ dt, time, night, wind, pose: pose ?? idlePose, water, wake: null, eye });
    waterFn = water;
    const t1 = performance.now();
    state.simMs = t1 - t0;

    rainViewProj(camera, size[0] / size[1], vp);
    setPlanes(vp);
    for (let h = 0; h < herds.length; h++) {
      const herd = herds[h];
      const mesh = herd.mesh;
      wasShown[h] = shown[h];
      shown[h] = 0;
      if (!mesh.visible || mesh.count === 0) continue;
      const body = bodyOf(mesh.geometry);
      if (!body) continue;
      // A sphere round the placed instances.
      const m = mesh.instanceMatrix.array;
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity, s = 0;
      for (let i = 0, j = 0; i < mesh.count; i++, j += 16) {
        const x = m[j + 12], y = m[j + 13], z = m[j + 14];
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
        const k = m[j] * m[j] + m[j + 1] * m[j + 1] + m[j + 2] * m[j + 2];
        if (k > s) s = k;
      }
      const r = Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 + (mesh.geometry.boundingSphere?.radius ?? 2) * Math.sqrt(s) * 1.5 + 1;
      if (!inView((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, r)) continue;
      shown[h] = 1;
      for (let i = 0; i < mesh.count; i++) packFaunaInstance(herd, i, data, (herd.base + i) * FAUNA_INSTANCE_FLOATS);
      if (GROUND.has(herd.kind) && state.shadows) addBlobs(herd, mesh.geometry);
      const from = herd.base * FAUNA_INSTANCE_FLOATS, to = (herd.base + mesh.count) * FAUNA_INSTANCE_FLOATS;
      // A herd new to view moves on from where it is now.
      if (!wasShown[h]) prev.set(data.subarray(from, to), from);
      draws.push({ herd, body, count: mesh.count });
      state.drawn.push(herd.name);
      state.instances += mesh.count;
    }
    innerSize[0] = size[0]; innerSize[1] = size[1];
    lastDt = dt;
    waterMarks(time, lighting, camera);
    if (blobCount) device.queue.writeBuffer(blobBuf, 0, blobData, 0, blobCount * BLOB_FLOATS);
    if (draws.length) {
      device.queue.writeBuffer(now, 0, data, 0, capacity * FAUNA_INSTANCE_FLOATS);
      device.queue.writeBuffer(before, 0, prev, 0, capacity * FAUNA_INSTANCE_FLOATS);
      const pixelScale = size[1] / (2 * Math.tan((CAMERA_FOV_DEG * Math.PI) / 360));
      u[0] = time; u[1] = clock === null ? time : lastClock; u[2] = pixelScale; u[3] = MIN_PIXELS;
      // Clear sea air (landscape.js archipelago: ~50 km visibility), closed
      // in by cloud and rain.
      const cover = lighting.cover ?? 0, x = Math.min(1, Math.max(0, (cover - 0.4) / 0.6));
      const thick = 1 + 3 * x * x * (3 - 2 * x) + Math.min(lighting.rain ?? 0, 8) * 1.2;
      u[4] = 5e-5 * thick; u[5] = 6e-5 * thick; u[6] = 8e-5 * thick;
      device.queue.writeBuffer(faunaU, 0, u);
    }
    // Next frame's "before" is this frame's data.
    for (const d of draws) {
      const from = d.herd.base * FAUNA_INSTANCE_FLOATS;
      prev.set(data.subarray(from, from + d.count * FAUNA_INSTANCE_FLOATS), from);
    }
    lastClock = time;
    clock = time;
    state.blobs = blobCount;
    state.cpuMs = performance.now() - t1;
  }

  const targets = { key: null, hdr: null, motion: null, depth: null };
  // Into the core's images, after its shading, before the cat and the sea.
  function encode(encoder) {
    if (!draws.length || !state.draw) return;
    const tex = core.textures;
    if (blobCount) {
      if (blobKey !== tex.depthTex) {
        blobKey = tex.depthTex;
        blobGroup = device.createBindGroup({ layout: blobLayout, entries: [
          { binding: 0, resource: { buffer: core.buffers.frameUniforms } },
          { binding: 5, resource: tex.shadowTex.createView({ dimension: "2d-array" }) },
          { binding: 6, resource: cmp },
          { binding: 7, resource: { buffer: blobBuf } },
          { binding: 8, resource: tex.depthTex.createView() },
        ] });
        targets.key = null;
      }
      if (targets.key !== tex.depthTex) {
        targets.key = tex.depthTex;
        targets.hdr = tex.hdrTex.createView();
        targets.motion = tex.motionTex.createView();
        targets.depth = tex.depthTex.createView();
      }
      const pass = encoder.beginRenderPass({ label: "actor-fauna-blobs", colorAttachments: [{ view: targets.hdr, loadOp: "load", storeOp: "store" }] });
      pass.setPipeline(blobPipe);
      pass.setBindGroup(0, blobGroup);
      pass.draw(36, blobCount);
      pass.end();
    }
    if (targets.key !== tex.depthTex) {
      targets.key = tex.depthTex;
      targets.hdr = tex.hdrTex.createView();
      targets.motion = tex.motionTex.createView();
      targets.depth = tex.depthTex.createView();
    }
    const pass = encoder.beginRenderPass({
      label: "actor-fauna",
      colorAttachments: [
        { view: targets.hdr, loadOp: "load", storeOp: "store" },
        { view: targets.motion, loadOp: "load", storeOp: "store" },
      ],
      depthStencilAttachment: { view: targets.depth, depthLoadOp: "load", depthStoreOp: "store" },
    });
    for (const { herd, body, count } of draws) {
      pass.setPipeline(pipeFor(herd.kind));
      pass.setBindGroup(0, groupFor(body));
      pass.setIndexBuffer(body.index, "uint32");
      pass.drawIndexed(body.count, count, 0, 0, herd.base);
    }
    pass.end();
  }

  return {
    world, fauna, wildlife, herds, state, update, encode, encodePost, preparePost, drawPost,
    // The animals' bodies, solid to the cat (landscape.js puts them in the
    // walker's obstacles).
    bodies: wildlife.bodies,
    probe: { data, prev, u, blobData, markData, waterU, get marks() { return markCount; }, get pour() { return pourFlow; } },
    dispose() {
      for (const b of bodies.values()) { b.verts.destroy(); b.index.destroy(); }
      now.destroy(); before.destroy(); edgeBuf.destroy(); faunaU.destroy(); blobBuf.destroy(); markBuf.destroy(); waterUBuf.destroy();
      fauna.dispose(); wildlife.dispose();
    },
  };
}
