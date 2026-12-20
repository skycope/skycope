// The joined frame's passes, as the GPU gets them: every submit, command
// buffer, render and compute pass and copy of one frame, in order, with its
// attachments (size, format, load and store, bytes), its draws and
// dispatches, and the images and buffers its bind groups touch.
//   nice -n 10 node scripts/hw/joined-passes.mjs [--views forest,...] [--frames 6] [--share 0.5]
//        [--json out.json] [--set "k=v,..."]
// Hooks the WebGPU prototypes (Dawn in Node) after warm-up; prints one table
// per view for the last recorded frame and a line per frame of the others
// when they differ (the sun map refreshes on some frames only).
import * as vg from "vgpu/node";
import { writeFileSync } from "node:fs";
import { createJoinedFrame, VIEW_ORDER } from "../../src/joined/frame.js";
import { loadJoinedShaders, createStarsNode } from "../../src/joined/shaders-node.js";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const views = opt("views", VIEW_ORDER.join(",")).split(",");
const nFrames = Number(opt("frames", 6));
const share = Number(opt("share", 0.5));
const OUTPUT = [1762, 1101];

const BPP = {
  rgba16float: 8, rgba32float: 16, rg32uint: 8, rg32float: 8, r32uint: 4, r32float: 4, depth32float: 4,
  bgra8unorm: 4, rgba8unorm: 4, rgb10a2unorm: 4, r8unorm: 1, rg16float: 4, r16float: 2, rgba8snorm: 4,
  "depth24plus": 4, "depth24plus-stencil8": 4, rg8unorm: 2, r16uint: 2, rg16uint: 4, rgba16uint: 8, rgba32uint: 16, r32sint: 4,
  rg11b10ufloat: 4, rgba8uint: 4,
};

// ---- hooks ---------------------------------------------------------------
const viewTex = new WeakMap();   // view -> texture
const groupRes = new WeakMap();  // bind group -> [names]
let rec = null;                  // current frame's record, or null
let cur = null;                  // current pass
const texName = (t) => t ? `${t.label || "?"}` : "?";
const texInfo = (t) => t ? { name: texName(t), w: t.width, h: t.height, layers: t.depthOrArrayLayers, format: t.format } : null;

function hook(proto, name, wrap) {
  const orig = proto[name];
  if (typeof orig !== "function" || orig.__hooked) return;
  const f = function (...a) { return wrap.call(this, orig, a); };
  f.__hooked = true;
  proto[name] = f;
}

function install(device) {
  const tex = device.createTexture({ size: [4, 4], format: "rgba8unorm", usage: globalThis.GPUTextureUsage.TEXTURE_BINDING });
  hook(Object.getPrototypeOf(tex), "createView", function (orig, a) {
    const v = orig.apply(this, a);
    viewTex.set(v, { tex: this, desc: a[0] });
    return v;
  });
  tex.destroy();
  hook(Object.getPrototypeOf(device), "createBindGroup", function (orig, a) {
    const g = orig.apply(this, a);
    const names = [];
    for (const e of a[0].entries ?? []) {
      const r = e.resource;
      if (!r) continue;
      if (r.buffer) names.push(`buf:${r.buffer.label || "?"}(${r.buffer.size})`);
      else if (viewTex.has(r)) { const { tex } = viewTex.get(r); names.push(`tex:${texName(tex)}`); }
    }
    groupRes.set(g, names);
    return g;
  });
  hook(Object.getPrototypeOf(device), "createCommandEncoder", function (orig, a) {
    const e = orig.apply(this, a);
    if (rec) rec.events.push({ kind: "encoder", label: a[0]?.label ?? "" });
    return e;
  });
  const enc = device.createCommandEncoder();
  const encProto = Object.getPrototypeOf(enc);
  hook(encProto, "beginRenderPass", function (orig, a) {
    const p = orig.apply(this, a);
    if (rec) {
      const d = a[0];
      const atts = [];
      for (const c of d.colorAttachments ?? []) {
        if (!c) continue;
        const t = viewTex.get(c.view)?.tex;
        atts.push({ ...texInfo(t), load: c.loadOp, store: c.storeOp });
      }
      const ds = d.depthStencilAttachment;
      if (ds) {
        const t = viewTex.get(ds.view)?.tex;
        atts.push({ ...texInfo(t), load: ds.depthLoadOp ?? "-", store: ds.depthStoreOp ?? "-", ro: !!ds.depthReadOnly, layer: viewTex.get(ds.view)?.desc?.baseArrayLayer });
      }
      cur = { kind: "render", label: d.label ?? "", atts, draws: 0, inst: 0, verts: 0, indirect: 0, bundles: 0, groups: new Set(), pipes: new Set() };
      rec.events.push(cur);
    }
    return p;
  });
  hook(encProto, "beginComputePass", function (orig, a) {
    const p = orig.apply(this, a);
    if (rec) {
      cur = { kind: "compute", label: a[0]?.label ?? "", dispatches: 0, groupsRun: 0, indirect: 0, groups: new Set(), pipes: new Set() };
      rec.events.push(cur);
    }
    return p;
  });
  for (const m of ["copyTextureToTexture", "copyBufferToBuffer", "copyTextureToBuffer", "copyBufferToTexture", "clearBuffer"]) {
    hook(encProto, m, function (orig, a) {
      if (rec) {
        let what = m;
        if (m === "copyTextureToTexture") what += ` ${texName(a[0].texture)} -> ${texName(a[1].texture)} ${a[2]}`;
        if (m === "clearBuffer") what += ` ${a[0].label || "?"}`;
        rec.events.push({ kind: "copy", label: what });
      }
      return orig.apply(this, a);
    });
  }
  hook(encProto, "finish", function (orig, a) {
    if (rec) rec.events.push({ kind: "finish" });
    return orig.apply(this, a);
  });
  // Pass encoders.
  const rp = enc.beginRenderPass({ colorAttachments: [{ view: device.createTexture({ size: [4, 4], format: "rgba8unorm", usage: globalThis.GPUTextureUsage.RENDER_ATTACHMENT }).createView(), loadOp: "clear", storeOp: "store" }] });
  const rpProto = Object.getPrototypeOf(rp);
  rp.end();
  const cp = enc.beginComputePass();
  const cpProto = Object.getPrototypeOf(cp);
  cp.end();
  enc.finish();
  hook(rpProto, "draw", function (orig, a) { if (rec && cur) { cur.draws++; cur.verts += a[0] * (a[1] ?? 1); cur.inst += a[1] ?? 1; } return orig.apply(this, a); });
  hook(rpProto, "drawIndexed", function (orig, a) { if (rec && cur) { cur.draws++; cur.verts += a[0] * (a[1] ?? 1); cur.inst += a[1] ?? 1; } return orig.apply(this, a); });
  hook(rpProto, "drawIndirect", function (orig, a) { if (rec && cur) { cur.draws++; cur.indirect++; } return orig.apply(this, a); });
  hook(rpProto, "drawIndexedIndirect", function (orig, a) { if (rec && cur) { cur.draws++; cur.indirect++; } return orig.apply(this, a); });
  hook(rpProto, "executeBundles", function (orig, a) { if (rec && cur) cur.bundles += a[0].length; return orig.apply(this, a); });
  for (const proto of [rpProto, cpProto]) {
    hook(proto, "setBindGroup", function (orig, a) { if (rec && cur && a[1]) for (const n of groupRes.get(a[1]) ?? []) cur.groups.add(n); return orig.apply(this, a); });
    hook(proto, "setPipeline", function (orig, a) { if (rec && cur) cur.pipes.add(a[0]?.label || "?"); return orig.apply(this, a); });
    hook(proto, "end", function (orig, a) { if (rec) cur = null; return orig.apply(this, a); });
  }
  hook(cpProto, "dispatchWorkgroups", function (orig, a) { if (rec && cur) { cur.dispatches++; cur.groupsRun += a[0] * (a[1] ?? 1) * (a[2] ?? 1); } return orig.apply(this, a); });
  hook(cpProto, "dispatchWorkgroupsIndirect", function (orig, a) { if (rec && cur) { cur.dispatches++; cur.indirect++; } return orig.apply(this, a); });
  hook(Object.getPrototypeOf(device.queue), "submit", function (orig, a) {
    if (rec) rec.events.push({ kind: "submit", buffers: a[0].length });
    return orig.apply(this, a);
  });
  hook(Object.getPrototypeOf(device.queue), "writeBuffer", function (orig, a) {
    if (rec) { rec.writes++; rec.writeBytes += (a[4] ?? (a[2].byteLength - (a[3] ?? 0))); }
    return orig.apply(this, a);
  });
}

// ---- run -----------------------------------------------------------------
const gpu = await vg.init();
const device = gpu.gpu;
const errors = [];
gpu.onError((e) => errors.push(String(e?.message ?? e)));
install(device);
const TU = globalThis.GPUTextureUsage;
const canvas = device.createTexture({ label: "canvas", size: OUTPUT, format: "bgra8unorm", usage: TU.RENDER_ATTACHMENT | TU.COPY_SRC });
const view = canvas.createView();
const stars = await createStarsNode(device);
const jf = createJoinedFrame(vg, gpu, { shaders: await loadJoinedShaders(), stars, output: OUTPUT, pixelShare: share });
for (const kv of opt("set", "").split(",").filter(Boolean)) { const [k, v] = kv.split("="); jf[k] = v === "1" || v === "true"; }

const MB = (b) => +(b / 1e6).toFixed(2);
function attBytes(a) {
  const px = (a.w ?? 0) * (a.h ?? 0);
  const b = px * (BPP[a.format] ?? 4);
  return { loadB: a.load === "load" ? b : 0, storeB: a.store === "store" ? b : 0, clearB: a.load === "clear" ? b : 0 };
}
function summarize(r) {
  let submit = 0, encIdx = 0;
  const rows = [];
  for (const e of r.events) {
    if (e.kind === "encoder") { encIdx++; rows.push(`-- encoder ${encIdx} "${e.label}"`); continue; }
    if (e.kind === "submit") { submit++; rows.push(`== submit ${submit} (${e.buffers} buffers)`); continue; }
    if (e.kind === "finish") continue;
    if (e.kind === "copy") { rows.push(`   copy   ${e.label}`); continue; }
    if (e.kind === "compute") {
      rows.push(`   comp   ${e.label.padEnd(26)} dispatch ${e.dispatches} (${e.indirect} indirect) wg ${e.groupsRun}  pipes ${[...e.pipes].join(",")}`);
      rows.push(`          reads/writes ${[...e.groups].join(" ")}`);
      continue;
    }
    let L = 0, S = 0;
    const atts = e.atts.map((a) => {
      const b = attBytes(a); L += b.loadB; S += b.storeB;
      return `${a.name}[${a.w}x${a.h} ${a.format} ${a.load}/${a.store}${a.ro ? " ro" : ""}${a.layer != null ? ` L${a.layer}` : ""}]`;
    });
    rows.push(`   render ${e.label.padEnd(26)} draws ${e.draws} (ind ${e.indirect}, bundles ${e.bundles}, verts ${e.verts}, inst ${e.inst}) load ${MB(L)} MB store ${MB(S)} MB`);
    rows.push(`          ${atts.join(" ")}`);
    rows.push(`          pipes ${[...e.pipes].join(",")}  binds ${[...e.groups].join(" ")}`);
    e.loadMB = MB(L); e.storeMB = MB(S);
  }
  const passes = r.events.filter((e) => e.kind === "render" || e.kind === "compute");
  const render = passes.filter((e) => e.kind === "render");
  const tot = render.reduce((s, e) => { for (const a of e.atts) { const b = attBytes(a); s.L += b.loadB; s.S += b.storeB; } return s; }, { L: 0, S: 0 });
  rows.push(`   totals: submits ${submit}, encoders ${encIdx}, render ${render.length}, compute ${passes.length - render.length}, copies ${r.events.filter((e) => e.kind === "copy").length}, attachment load ${MB(tot.L)} MB, store ${MB(tot.S)} MB, writes ${r.writes} (${r.writeBytes} B)`);
  return { rows, sig: passes.map((e) => e.label).join("|") };
}

const out = {};
try {
  for (const v of views) {
    jf.setView(v);
    jf.time = 20.5;
    for (let i = 0; i < 16; i++) jf.render(1 / 60, { targetView: view });
    await device.queue.onSubmittedWorkDone();
    const recs = [];
    for (let i = 0; i < nFrames; i++) {
      rec = { events: [], writes: 0, writeBytes: 0 };
      jf.render(1 / 60, { targetView: view });
      recs.push(rec);
      rec = null;
      await device.queue.onSubmittedWorkDone();
    }
    const sums = recs.map(summarize);
    const sigs = [...new Set(sums.map((s) => s.sig))];
    console.log(`\n######## ${v}: ${nFrames} frames, ${sigs.length} distinct pass lists`);
    // Print the longest (a sun-map frame if any) and note the others.
    let longest = 0;
    sums.forEach((s, i) => { if (recs[i].events.length > recs[longest].events.length) longest = i; });
    console.log(sums[longest].rows.join("\n"));
    if (sigs.length > 1) {
      sums.forEach((s, i) => { if (i !== longest && s.sig !== sums[longest].sig) console.log(`   frame ${i} differs: ${s.sig.split("|").length} passes; last line: ${s.rows.at(-1).trim()}`); });
    }
    out[v] = recs.map((r) => r.events.map((e) => ({ ...e, groups: e.groups ? [...e.groups] : undefined, pipes: e.pipes ? [...e.pipes] : undefined })));
  }
  if (opt("json", null)) writeFileSync(opt("json"), JSON.stringify(out, null, 1));
  if (errors.length) console.log("GPU errors", errors.slice(0, 3));
} finally {
  jf.dispose();
  stars.dispose();
  canvas.destroy();
  gpu.dispose();
}
