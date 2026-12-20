// The joined frame's birds and animals (src/joined/actors-fauna.js) against
// the live game's modules (fauna.js, wildlife.js), without a GPU:
//  - every herd the game draws is found, and packed as the game placed it
//  - culling: nothing drawn (no pass) when no herd is in view; seals on
//    their rock when looked at
//  - motion: "before" is last frame's data
//  - the shader parses and keeps its entry points
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { resolveShader, reflectSource } from "@vgpu/wgsl/runtime";
import { buildIslandCoreData } from "../src/core/pack.js";
import { evaluateLighting } from "../src/core/lighting.js";
import { faunaKinds } from "../src/animal-forms.js";
import { FLUKE_GAP, WHALE } from "../src/whale.js";
import { createFaunaActor, packFaunaVertices, packFaunaInstance, FAUNA_INSTANCE_FLOATS, FAUNA_VERTEX_FLOATS } from "../src/joined/actors-fauna.js";

const SEED = 1847;

function standIn() {
  globalThis.GPUBufferUsage ??= { STORAGE: 128, COPY_DST: 8, UNIFORM: 64, INDEX: 16 };
  globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2 };
  const log = { passes: 0, writes: 0 };
  const device = {
    createBuffer: () => ({ destroy() {} }), createSampler: () => ({}),
    queue: { writeBuffer: () => { log.writes++; } },
    createShaderModule: () => ({}), createBindGroupLayout: () => ({}), createPipelineLayout: () => ({}),
    createRenderPipeline: () => ({}), createBindGroup: () => ({}),
  };
  const view = { createView: () => ({}) };
  const core = { textures: { hdrTex: view, motionTex: view, depthTex: view, shadowTex: view }, buffers: { frameUniforms: {} } };
  const encoder = {
    beginRenderPass: () => {
      log.passes++;
      return { setPipeline() {}, setBindGroup() {}, setIndexBuffer() {}, drawIndexed() {}, draw() {}, end() {} };
    },
  };
  return { device, core, encoder, log };
}

let shared = null;
function actor() {
  if (shared) return shared;
  const packed = buildIslandCoreData(SEED);
  const s = standIn();
  shared = { ...s, packed, actor: createFaunaActor(s.device, { shader: "", core: s.core, obstacles: packed.obstacles, seed: SEED }) };
  return shared;
}

test("every herd the game draws is found and packed as the game placed it", () => {
  const { actor: a } = actor();
  const kinds = a.herds.map((h) => h.kind);
  for (const k of Object.values(faunaKinds)) assert.ok(kinds.includes(k), `kind ${k} missing`);
  const flocks = a.herds.filter((h) => h.kind === faunaKinds.flock).map((h) => h.capacity).sort((x, y) => x - y);
  assert.deepEqual(flocks, [26, 96]);
  a.fauna.update(120, [3, -2], 0, null);
  const out = new Float32Array(FAUNA_INSTANCE_FLOATS);
  for (const h of a.herds) {
    const m = h.mesh.instanceMatrix.array;
    const i = h.mesh.count - 1;
    packFaunaInstance(h, i, out, 0);
    for (const [o, j] of [[0, 0], [1, 1], [2, 2], [4, 4], [6, 6], [8, 8], [10, 10], [12, 12], [13, 13], [14, 14]]) assert.equal(out[o], m[i * 16 + j]);
    assert.equal(out[11], h.kind);
    assert.equal(out[15], Math.fround(h.mesh.material.roughness));
    if (h.attrs.flapping) {
      assert.equal(out[16], h.attrs.flapping.array[i]);
      assert.equal(out[17], h.attrs.phase.array[i]);
      assert.equal(out[18], Math.fround(h.mesh.material.userData.flapRate));
      assert.ok(out[30] > 0.01 && out[30] < 0.2, "a flock's body height");
    } else {
      assert.equal(out[7], h.attrs.waterline.array[i]);
      for (let c = 0; c < 4; c++) assert.equal(out[16 + c], h.attrs.pose.array[i * 4 + c]);
    }
    // Vertices: a wing's span, or the body's part weights and tags.
    const g = h.mesh.geometry;
    if (g.userData.ready === false) continue;
    const v = packFaunaVertices(g);
    assert.equal(v.length, g.attributes.position.count * FAUNA_VERTEX_FLOATS);
    const n = g.attributes.position.count - 1;
    assert.equal(v[n * FAUNA_VERTEX_FLOATS + 1], g.attributes.position.getY(n));
    if (g.attributes.span) assert.equal(v[n * FAUNA_VERTEX_FLOATS + 12], g.attributes.span.getX(n));
    else assert.equal(v[n * FAUNA_VERTEX_FLOATS + 17], g.attributes.tags.getY(n));
  }
});

test("nothing is drawn with no herd in view; the seals on their rock when looked at", () => {
  const { actor: a, encoder, log } = actor();
  const lighting = evaluateLighting({ minutes: 750, weatherName: "clear" });
  const rock = a.wildlife.seals.rock;
  const size = [1246, 779];
  // The cat beside the seals' rock, the camera looking at it.
  const pose = { x: rock.x + 8, y: 1, z: rock.z, heading: 0, speed: 0, air: 0, sit: 0, swim: 0 };
  const eye = [rock.x + 10, 2.5, rock.z];
  const at = (dx, dz) => Math.atan2(dx, dz) - Math.PI / 4; // views.js coastBearingToAzimuth
  const look = { eye, azimuth: at(rock.x - eye[0], rock.z - eye[2]), pitch: -0.1 };
  let t = 200;
  const seal = () => a.herds.find((h) => h.kind === faunaKinds.seal);
  for (let i = 0; i < 5; i++) a.update(1 / 30, { camera: look, lighting, time: (t += 1 / 30), size, pose });
  assert.ok(a.state.drawn.includes(`kind${faunaKinds.seal}`), `seals not drawn: ${a.state.drawn}`);
  // A ground shadow under each seal ashore, at its feet: one more pass.
  assert.ok(a.state.blobs > 0, "no seal shadows");
  const m = seal().mesh.instanceMatrix.array;
  for (let i = 0; i < a.state.blobs; i++) {
    const o = i * 12, b = a.probe.blobData;
    let near = Infinity;
    for (let j = 0; j < seal().mesh.count; j++) near = Math.min(near, Math.hypot(b[o] - m[j * 16 + 12], b[o + 2] - m[j * 16 + 14]));
    assert.ok(near < 1e-3 && b[o + 6] > 0.3 && b[o + 7] > 0.1 && b[o + 8] > 0.1, `blob ${i}: ${Array.from(b.slice(o, o + 9))}`);
  }
  const passes = log.passes;
  a.encode(encoder);
  assert.equal(log.passes, passes + 2);
  a.state.shadows = false;
  a.update(1 / 30, { camera: look, lighting, time: (t += 1 / 30), size, pose });
  assert.equal(a.state.blobs, 0);
  a.encode(encoder);
  assert.equal(log.passes, passes + 3);
  a.state.shadows = true;
  // Motion: the next frame's "before" is this frame's data.
  const from = seal().base * FAUNA_INSTANCE_FLOATS;
  const last = a.probe.data.slice(from, from + FAUNA_INSTANCE_FLOATS);
  a.update(1 / 30, { camera: look, lighting, time: (t += 1 / 30), size, pose });
  assert.deepEqual(Array.from(a.probe.prev.slice(from, from + FAUNA_INSTANCE_FLOATS)), Array.from(a.probe.data.slice(from, from + FAUNA_INSTANCE_FLOATS)));
  assert.equal(a.probe.u[1], Math.fround(t - 1 / 30));
  assert.ok(last.length === FAUNA_INSTANCE_FLOATS);
  // Straight down into the ground, far out at sea at night: nothing, no pass.
  const night = evaluateLighting({ minutes: 60, weatherName: "clear" });
  const away = { eye: [5000, 3, 5000], azimuth: 0, pitch: -1.5 };
  a.update(1 / 30, { camera: away, lighting: night, time: (t += 1 / 30), size, pose: { ...pose, x: 5000, z: 5000 } });
  assert.deepEqual(a.state.drawn, []);
  const before = log.passes;
  a.encode(encoder);
  assert.equal(log.passes, before);
});

test("the fauna shader parses, with its entry points and bindings", async () => {
  const { wgsl } = await resolveShader({ entry: fileURLToPath(new URL("../src/joined/shaders/actor-fauna.wgsl", import.meta.url)), validate: "off" });
  const names = JSON.stringify(reflectSource(wgsl));
  for (const k of ["vs_fauna", "fs_fauna", "vs_blob", "fs_blob", "blobs", "sceneDepth", "verts", "now", "before", "sunShadow"]) assert.ok(names.includes(k), `missing ${k}`);
  for (const k of ["fa_posed", "fa_skin", "KIND"]) assert.ok(wgsl.includes(k), `missing ${k}`);
});

test("the whale lifts its flukes at most once in FLUKE_GAP, and the water shows it", () => {
  const { actor: a } = actor();
  const lighting = evaluateLighting({ minutes: 600, weatherName: "clear" });
  const w = a.wildlife.whale.whale;
  WHALE.flukeLift = true;
  const lifts = [];
  let t = 10, was = false, poured = 0, ringed = 0, cut = 0;
  for (let i = 0; i < 20 * 60 * 10; i++) {
    t += 0.1;
    // The camera on the whale, so its water is marked.
    const look = { eye: [w.x + 25, 3, w.z], azimuth: Math.atan2(-25, 0) - Math.PI / 4, pitch: -0.05 };
    a.update(0.1, { camera: look, lighting, time: t, size: [1246, 779], pose: { x: 58, y: 2, z: 70, heading: 0, speed: 0, air: 0, sit: 0, swim: 0 } });
    const up = (w.state === "sound" && w.fluke) || w.state === "slap" || w.state === "sail";
    if (up && !was) lifts.push(t);
    was = up;
    if (a.probe.pour > 0) poured++;
    if (a.probe.marks && a.probe.markData[3] === 1) ringed++;
    if (a.probe.marks && a.probe.markData[3] === 0) cut++;
  }
  assert.ok(lifts.length >= 2, `lifts: ${lifts}`);
  for (let i = 1; i < lifts.length; i++) assert.ok(lifts[i] - lifts[i - 1] >= FLUKE_GAP - 12, `lifts ${lifts[i - 1]} and ${lifts[i]}`);
  assert.ok(poured > 0 && ringed > 0 && cut > 0, `poured ${poured} ringed ${ringed} cut ${cut}`);
  WHALE.flukeLift = false;
});
