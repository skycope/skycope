// The joined frame's CPU, per stage, on an idle GPU (each frame drained).
//
//   node scripts/hw/joined-cpu.mjs [--views shore,forest] [--frames 120] [--driven] [--made] [--off actors,sea] [--prof <path prefix>]
//
// Each view: 16 warm frames, then `frames` frames, each timed from render()
// to its return (CPU encode alone: the queue is drained before the next).
// Stages are timed by wrapping the frame's parts in place (the frame calls
// them through these same objects): cat update and encode, world.encode
// (inside vg frame A), core.render (B, includes the cat's encode and the
// sea's depth copy and seed), sea.prepare (C), sea.encode (inside D).
import * as vg from "vgpu/node";
import { createJoinedFrame, VIEW_ORDER } from "../../src/joined/frame.js";
import { loadJoinedShaders, createStarsNode } from "../../src/joined/shaders-node.js";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const views = opt("views", VIEW_ORDER.join(",")).split(",");
const frames = Number(opt("frames", 120));
const OUTPUT = [1762, 1101];

const gpu = await vg.init();
const device = gpu.gpu;
const errors = [];
gpu.onError((e) => { if (errors.length < 20) errors.push(String(e?.message ?? e)); });
const shaders = await loadJoinedShaders();
const stars = await createStarsNode(device);
const jf = createJoinedFrame(vg, gpu, { shaders, stars, output: OUTPUT, pixelShare: Number(opt("share", 0.5)) });
const TU = globalThis.GPUTextureUsage;
const canvas = device.createTexture({ size: OUTPUT, format: "bgra8unorm", usage: TU.RENDER_ATTACHMENT | TU.COPY_SRC });
const target = canvas.createView();
const drain = () => device.queue.onSubmittedWorkDone();

const acc = {};
function wrap(obj, name, label) {
  if (!obj || typeof obj[name] !== "function") return;
  const f = obj[name];
  obj[name] = function (...a) {
    const t = performance.now();
    try { return f.apply(this, a); } finally { acc[label] = (acc[label] ?? 0) + performance.now() - t; }
  };
}
wrap(jf.catActor, "update", "cat.update");
wrap(jf.catActor, "advance", "cat.advance");
wrap(jf.catActor, "encode", "cat.encode");
wrap(jf.world, "encode", "world.encode");
wrap(jf.core, "render", "core.render");
wrap(jf.sea, "prepare", "sea.prepare");
wrap(jf.sea, "encode", "sea.encode");
const subm = device.queue.submit.bind(device.queue);
let submits = 0;
const submitMs = [];
let submitIndex = 0;
device.queue.submit = (b) => {
  const t = performance.now();
  try { return subm(b); } finally { submitMs[submitIndex] = (submitMs[submitIndex] ?? 0) + performance.now() - t; submitIndex++; submits++; }
};
const wb = device.queue.writeBuffer.bind(device.queue);
let writes = 0, writeBytes = 0;
// A buffer written twice in one frame would make a single submission at the
// frame's end wrong (both writes land before any of the frame's commands).
const writtenNow = new Map();
let twice = new Set();
device.queue.writeBuffer = (buf, off, data, ...rest) => {
  writes++; writeBytes += (rest[1] ?? data.byteLength);
  const key = buf.label || "?";
  const seen = writtenNow.get(buf);
  if (seen && seen.has(off)) twice.add(key);
  if (seen) seen.add(off); else writtenNow.set(buf, new Set([off]));
  return wb(buf, off, data, ...rest);
};

// Objects made per frame (none should be, once warm): label tallies.
const made = new Map();
for (const fn of ["createRenderPipeline", "createComputePipeline", "createBindGroup", "createBuffer", "createTexture", "createCommandEncoder"]) {
  const f = device[fn].bind(device);
  device[fn] = (d) => { const k = `${fn}:${d?.label ?? "?"}`; made.set(k, (made.get(k) ?? 0) + 1); return f(d); };
}

// --prof <file>: a CPU profile of the timed frames only (warm frames left out).
const profFile = opt("prof", null);
let session = null;
if (profFile) {
  const { Session } = await import("node:inspector/promises");
  session = new Session();
  session.connect();
  await session.post("Profiler.enable");
  await session.post("Profiler.setSamplingInterval", { interval: 100 });
}

const rows = [];
try {
  for (const v of views) {
    jf.setView(v);
    if (args.includes("--driven")) jf.driven = true;
    for (const part of opt("off", "").split(",").filter(Boolean)) jf.setPart(part, false);
    for (let i = 0; i < 16; i++) jf.render(1 / 60, { targetView: target });
    await drain();
    for (const k of Object.keys(acc)) acc[k] = 0;
    submits = 0; writes = 0; writeBytes = 0; made.clear(); submitMs.length = 0; twice = new Set();
    const each = [];
    if (session) await session.post("Profiler.start");
    for (let i = 0; i < frames; i++) {
      const t = performance.now();
      submitIndex = 0;
      writtenNow.clear();
      jf.render(1 / 60, { targetView: target });
      each.push(performance.now() - t);
      await drain();
    }
    if (session) {
      const { profile } = await session.post("Profiler.stop");
      const { writeFileSync } = await import("node:fs");
      writeFileSync(`${profFile}-${v}.cpuprofile`, JSON.stringify(profile));
    }
    each.sort((a, b) => a - b);
    const row = { view: v, median: +each[frames >> 1].toFixed(3), mean: +(each.reduce((a, b) => a + b, 0) / frames).toFixed(3), submits: submits / frames, writes: writes / frames, writeKB: +(writeBytes / frames / 1024).toFixed(1) };
    for (const [k, s] of Object.entries(acc)) row[k] = +(s / frames).toFixed(3);
    if (twice.size) row.writtenTwice = [...twice].join(" ");
    twice = new Set();
    row.submitMs = submitMs.map((x) => +(x / frames).toFixed(3)).join(" ");
    rows.push(row);
    if (args.includes("--made")) console.log(v, JSON.stringify(Object.fromEntries([...made].map(([k, n]) => [k, +(n / frames).toFixed(2)]))));
  }
  console.table(rows);
  console.log(JSON.stringify(rows));
  if (errors.length) console.log("GPU errors", errors.slice(0, 3));
} finally {
  jf.dispose();
  stars.dispose();
  canvas.destroy();
  gpu.dispose();
}
