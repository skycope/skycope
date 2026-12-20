// The joined frame's GPU timeline: a begin and end timestamp on every render
// and compute pass of the frame (hooked in, so vgpu's passes are caught too),
// medians over N frames, printed in order with the gap before each pass.
//   nice -n 10 node scripts/hw/joined-timeline.mjs [--views forest,...] [--frames 24] [--share 0.5]
// Needs "timestamp-query". On Apple GPUs a render pass's timestamps are taken
// at stage boundaries (vertex start, fragment end); passes overlap, so a
// pass's span is not its cost, and gaps < 0 mean overlap.
import * as vg from "vgpu/node";
import { createJoinedFrame, VIEW_ORDER } from "../../src/joined/frame.js";
import { loadJoinedShaders, createStarsNode } from "../../src/joined/shaders-node.js";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const views = opt("views", VIEW_ORDER.join(",")).split(",");
const nFrames = Number(opt("frames", 24));
const share = Number(opt("share", 0.5));
const OUTPUT = [1762, 1101];

const gpu = await vg.init({ requiredFeatures: ["timestamp-query"] });
const device = gpu.gpu;
const errors = [];
gpu.onError((e) => errors.push(String(e?.message ?? e)));
const MAXQ = 1024;
const qs = device.createQuerySet({ type: "timestamp", count: MAXQ });
const qbuf = device.createBuffer({ size: MAXQ * 8, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
const rbuf = device.createBuffer({ size: MAXQ * 8, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });

let on = false;
let labels = [];
{
  const e = device.createCommandEncoder();
  const proto = Object.getPrototypeOf(e);
  e.finish();
  for (const m of ["beginRenderPass", "beginComputePass"]) {
    const orig = proto[m];
    proto[m] = function (d = {}) {
      if (!on || labels.length * 2 + 2 > MAXQ) return orig.call(this, d);
      const i = labels.length;
      let label = d.label || "";
      if (!label && m === "beginRenderPass") {
        const n = d.colorAttachments?.length ?? 0;
        label = `vgpu-render(${n})`;
      }
      labels.push(`${m === "beginRenderPass" ? "R" : "C"} ${label}`);
      return orig.call(this, { ...d, timestampWrites: { querySet: qs, beginningOfPassWriteIndex: 2 * i, endOfPassWriteIndex: 2 * i + 1 } });
    };
  }
}

const TU = globalThis.GPUTextureUsage;
const canvas = device.createTexture({ size: OUTPUT, format: "bgra8unorm", usage: TU.RENDER_ATTACHMENT | TU.COPY_SRC });
const view = canvas.createView();
const stars = await createStarsNode(device);
const jf = createJoinedFrame(vg, gpu, { shaders: await loadJoinedShaders(), stars, output: OUTPUT, pixelShare: share });
for (const kv of opt("set", "").split(",").filter(Boolean)) { const [k, v] = kv.split("="); jf[k] = v === "1" || v === "true"; }
const med = (a) => { const s = [...a].sort((p, q) => p - q); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };

try {
  for (const v of views) {
    jf.setView(v);
    jf.time = 20.5;
    for (let i = 0; i < 12; i++) jf.render(1 / 60, { targetView: view });
    await device.queue.onSubmittedWorkDone();
    const runs = [];
    let names = null;
    for (let f = 0; f < nFrames; f++) {
      labels = [];
      on = true;
      jf.render(1 / 60, { targetView: view });
      on = false;
      const n = labels.length;
      const e = device.createCommandEncoder();
      e.resolveQuerySet(qs, 0, n * 2, qbuf, 0);
      e.copyBufferToBuffer(qbuf, 0, rbuf, 0, n * 16);
      device.queue.submit([e.finish()]);
      await rbuf.mapAsync(GPUMapMode.READ, 0, n * 16);
      const t = new BigUint64Array(rbuf.getMappedRange(0, n * 16).slice(0));
      rbuf.unmap();
      if (names && names.join() !== labels.join()) continue; // a different pass list (sun map): skip
      names ??= labels.slice();
      const t0 = t[0];
      runs.push(Array.from(t, (x) => Number(x - t0) / 1e6));
    }
    const n = names.length;
    const begin = names.map((_, i) => med(runs.map((r) => r[2 * i])));
    const end = names.map((_, i) => med(runs.map((r) => r[2 * i + 1])));
    const total = med(runs.map((r) => Math.max(...r)));
    console.log(`\n######## ${v}: ${runs.length} frames, GPU span ${total.toFixed(3)} ms (first pass begin to last end)`);
    let prevEnd = 0;
    let busyEnd = 0, idle = 0;
    for (let i = 0; i < n; i++) {
      const gap = begin[i] - prevEnd;
      if (begin[i] > busyEnd) idle += begin[i] - busyEnd;
      busyEnd = Math.max(busyEnd, end[i]);
      console.log(`${String(i).padStart(2)} ${names[i].padEnd(34)} ${begin[i].toFixed(3).padStart(7)} -> ${end[i].toFixed(3).padStart(7)}  span ${(end[i] - begin[i]).toFixed(3).padStart(6)}  gap ${gap.toFixed(3).padStart(7)}`);
      prevEnd = end[i];
    }
    console.log(`   idle inside the frame (no pass open): ${idle.toFixed(3)} ms`);
    // Frames back to back, as a game sends them: the period between frame
    // starts against each frame's own span (the rest is the GPU waiting).
    const chain = Number(opt("chain", 8));
    labels = [];
    const starts = [];
    on = true;
    for (let f = 0; f < chain; f++) { starts.push(labels.length); jf.render(1 / 60, { targetView: view }); }
    on = false;
    const nq = labels.length;
    {
      const e = device.createCommandEncoder();
      e.resolveQuerySet(qs, 0, nq * 2, qbuf, 0);
      e.copyBufferToBuffer(qbuf, 0, rbuf, 0, nq * 16);
      const t0w = performance.now();
      device.queue.submit([e.finish()]);
      await rbuf.mapAsync(GPUMapMode.READ, 0, nq * 16);
      const t = Array.from(new BigUint64Array(rbuf.getMappedRange(0, nq * 16).slice(0)), (x) => Number(x - 0n) / 1e6);
      rbuf.unmap();
      const fb = [], fe = [];
      for (let f = 0; f < chain; f++) {
        const a = starts[f], b = f + 1 < chain ? starts[f + 1] : nq;
        const seg = t.slice(2 * a, 2 * b);
        fb.push(Math.min(...seg)); fe.push(Math.max(...seg));
      }
      const periods = fb.slice(1).map((x, i) => x - fb[i]);
      const spans = fe.map((x, i) => x - fb[i]);
      const gaps = fb.slice(1).map((x, i) => x - fe[i]);
      console.log(`   back to back (${chain} frames): period ${med(periods).toFixed(3)} ms, span ${med(spans).toFixed(3)}, gap between frames ${med(gaps).toFixed(3)} (min ${Math.min(...gaps).toFixed(3)}, max ${Math.max(...gaps).toFixed(3)})`);
    }
  }
  if (errors.length) console.log("GPU errors", errors.slice(0, 3));
} finally {
  jf.dispose();
  stars.dispose();
  canvas.destroy();
  gpu.dispose();
}
