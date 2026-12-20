// What a pass costs in the joined frame: extra passes put in place (after the
// cat, on the core's hdr + motion + depth; or after the resolve, on the
// output), and existing pieces left out, each timed against the base drawn
// beside it, in one process, rotating order (as joined-sea-pieces.mjs).
//   nice -n 10 node scripts/hw/joined-passes-cost.mjs [--views forest,boat] [--rounds 5] [--frames 24]
//        [--variants empty4,scissor4,...] [--share 0.5] [--time 20.5]
// Extra passes come in fours (the delta / 4 is one pass).
import * as vg from "vgpu/node";
import { createJoinedFrame } from "../../src/joined/frame.js";
import { loadJoinedShaders, createStarsNode } from "../../src/joined/shaders-node.js";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const views = opt("views", "forest,boat").split(",");
const rounds = Number(opt("rounds", 5));
const frames = Number(opt("frames", 24));
const share = Number(opt("share", 0.5));
const pin = opt("time", "20.5");
const OUTPUT = [1762, 1101];

const gpu = await vg.init();
const device = gpu.gpu;
const errors = [];
gpu.onError((e) => errors.push(String(e?.message ?? e)));
const TU = globalThis.GPUTextureUsage;
const canvas = device.createTexture({ size: OUTPUT, format: "bgra8unorm", usage: TU.RENDER_ATTACHMENT | TU.COPY_SRC });
const view = canvas.createView();
const stars = await createStarsNode(device);
const jf = createJoinedFrame(vg, gpu, { shaders: await loadJoinedShaders(), stars, output: OUTPUT, pixelShare: share });
const core = jf.core;

// Extra-pass pipelines: a triangle (tiny or full screen) into hdr + motion
// with depth (compare given), writing nothing (writeMask 0) or colour.
const mod = device.createShaderModule({ code: `
  struct U { box: vec4f };
  @group(0) @binding(0) var<uniform> u: U;
  @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
    var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
    return vec4f(u.box.xy + p[i] * u.box.z, 0.0, 1.0);
  }
  struct O { @location(0) a: vec4f, @location(1) b: vec4f };
  @fragment fn fs() -> O { return O(vec4f(0.0), vec4f(0.0)); }
  @fragment fn fs1() -> @location(0) vec4f { return vec4f(0.0); }
` });
const pipe = (compare, outFormat) => device.createRenderPipeline({
  layout: "auto",
  vertex: { module: mod, entryPoint: "vs" },
  fragment: outFormat
    ? { module: mod, entryPoint: "fs1", targets: [{ format: outFormat, writeMask: 0 }] }
    : { module: mod, entryPoint: "fs", targets: [{ format: "rgba16float", writeMask: 0 }, { format: "rgba16float", writeMask: 0 }] },
  primitive: { topology: "triangle-list" },
  depthStencil: outFormat ? undefined : { format: "depth32float", depthWriteEnabled: false, depthCompare: compare },
});
const P = { never: pipe("never"), always: pipe("always"), out: pipe(null, "bgra8unorm") };
const ubuf = (box) => { const b = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }); device.queue.writeBuffer(b, 0, new Float32Array(box)); return b; };
const FULL = ubuf([0, 0, 1, 0]);
const TINY = ubuf([0, 0, 0.002, 0]); // a few pixels at the centre
const group = (p, b) => device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: b } }] });

function corePass(enc, { draw = null, scissor = null, store = "store", load = "load", depth = true } = {}) {
  const { hdrTex, motionTex, depthTex } = core.textures;
  const pass = enc.beginRenderPass({
    colorAttachments: [hdrTex, motionTex].map((t) => ({ view: t.createView(), loadOp: load, storeOp: store })),
    depthStencilAttachment: depth ? { view: depthTex.createView(), depthLoadOp: "load", depthStoreOp: store } : undefined,
  });
  if (scissor) pass.setScissorRect(...scissor);
  if (draw) { pass.setPipeline(P[draw.p]); pass.setBindGroup(0, group(P[draw.p], draw.u)); pass.draw(3); }
  pass.end();
}
function outPass(enc, tv, { draw = null, scissor = null } = {}) {
  const pass = enc.beginRenderPass({ colorAttachments: [{ view: tv, loadOp: "load", storeOp: "store" }] });
  if (scissor) pass.setScissorRect(...scissor);
  if (draw) { pass.setPipeline(P.out); pass.setBindGroup(0, group(P.out, draw.u)); pass.draw(3); }
  pass.end();
}

const cat = jf.catActor;
const origEncode = cat.encode;
const origGhost = cat.encodeGhost;
let extra = null;      // (encoder) => void, after the cat
let extraOut = null;   // (encoder, targetView) => void, after the ghost
cat.encode = (enc) => { origEncode(enc); extra?.(enc); };
cat.encodeGhost = (enc, tv, o) => { origGhost(enc, tv, o); extraOut?.(enc, tv); };
const x4 = (f) => (...a) => { for (let i = 0; i < 4; i++) f(...a); };
const setExtra = (f) => ({ on: () => { extra = x4(f); }, off: () => { extra = null; } });
const setOut = (f) => ({ on: () => { extraOut = x4(f); }, off: () => { extraOut = null; } });
const sw = (k) => ({ on: () => jf.setCoreSwitches({ [k]: false }), off: () => jf.setCoreSwitches({}) });

const ALL = {
  base: { on() {}, off() {} },
  // Four extra passes over hdr + motion + depth, load/store:
  empty4: setExtra((e) => corePass(e)),                                   // nothing drawn
  scissor4: setExtra((e) => corePass(e, { scissor: [600, 380, 16, 16] })), // nothing drawn, a 16 px scissor
  tiny4: setExtra((e) => corePass(e, { draw: { p: "always", u: TINY } })), // a few pixels drawn
  fullNever4: setExtra((e) => corePass(e, { draw: { p: "never", u: FULL } })), // full screen, depth test fails
  fullAlways4: setExtra((e) => corePass(e, { draw: { p: "always", u: FULL } })), // full screen, fragments run, write nothing
  emptyNoDepth4: setExtra((e) => corePass(e, { depth: false })),          // hdr + motion only
  // On the output (1762 x 1101 bgra8), after the resolve:
  outEmpty4: setOut((e, tv) => outPass(e, tv)),
  outScissor4: setOut((e, tv) => outPass(e, tv, { draw: { u: FULL }, scissor: [800, 500, 64, 64] })),
  outFull4: setOut((e, tv) => outPass(e, tv, { draw: { u: FULL } })),
  // Pieces left out:
  noIslands: sw("farIslands"),
  noLensFade: sw("lensFade"),
  noActors: { on: () => jf.setPart("actors", false), off: () => jf.setPart("actors", true) },
  noSeed: { on: () => { jf.seedTransport = false; }, off: () => { jf.seedTransport = true; } },
  noTransport: { on: () => jf.sea.setSwitch("transport", false), off: () => jf.sea.setSwitch("transport", true) },
  // The sea's surface draws left out (the pass and the sky background stay).
  noSurfDraws: { on: () => { surfFilter = (label) => !/surface|land-mul/.test(label); }, off: () => { surfFilter = null; } },
  // Only the sea's open-water draws left out, or only the coast and rock ones.
  noOpenDraws: { on: () => { surfFilter = (label) => !/surface-open/.test(label); }, off: () => { surfFilter = null; } },
  noCoastDraws: { on: () => { surfFilter = (label) => !/coast|rock/.test(label); }, off: () => { surfFilter = null; } },
  noCatGround: { on: () => { cat.state.ground = false; }, off: () => { cat.state.ground = true; } },
  noGhost: { on: () => { cat.state.ghost = false; }, off: () => { cat.state.ghost = true; } },
  // Fixed costs: an empty frame, the resolve alone, extra command buffers,
  // extra compute passes, compute -> render switches.
  fullHdr4: setExtra((e) => attPass(e, ["hdr"], false)),
  fullHdrMotion4: setExtra((e) => attPass(e, ["hdr", "motion"], false)),
  fullDepth4: setExtra((e) => attPass(e, [], true)),
  fullHdrDepth4: setExtra((e) => attPass(e, ["hdr"], true)),
  fullVis4: setExtra((e) => attPass(e, ["vis", "bary"], true)),
  // Does the storage usage make a touched rgba16float tile dear? Same
  // content (a copy of hdr), with and without STORAGE_BINDING.
  copyPlain4: { on: () => { extra = (e) => usageTouch(e, false); }, off: () => { extra = null; } },
  copyStorage4: { on: () => { extra = (e) => usageTouch(e, true); }, off: () => { extra = null; } },
  // The sea's surface pass with its colour loads turned into clears (timing
  // only: the picture is wrong), or with its depth load as a clear too.
  seaClear: { on: () => { rewrite = (d) => d.label === "joined-sea-surface" ? { ...d, colorAttachments: d.colorAttachments.map((c) => ({ ...c, loadOp: "clear", clearValue: [0, 0, 0, 0] })) } : d; }, off: () => { rewrite = null; } },
  islandsClear: { on: () => { rewrite = (d) => d.label === "core-islands" ? { ...d, colorAttachments: d.colorAttachments.map((c) => ({ ...c, loadOp: "clear", clearValue: [0, 0, 0, 0] })) } : d; }, off: () => { rewrite = null; } },
  noSkyTiles: { on: () => jf.setSkyHold("skyTiles", true), off: () => jf.setSkyHold("skyTiles", false) },
  // The seed's colours (the transport clears them again) and the transport's
  // depth (nobody reads it) not stored.
  seedDiscard: { on: () => { rewrite = (d) => d.label === "joined-depth-seed" ? { ...d, colorAttachments: d.colorAttachments.map((c) => ({ ...c, storeOp: "discard" })) } : d; }, off: () => { rewrite = null; } },
  transportDepthDiscard: { on: () => { rewrite = (d) => (d.depthStencilAttachment?.view && d.colorAttachments?.length === 3 && !d.label) ? { ...d, depthStencilAttachment: { ...d.depthStencilAttachment, depthStoreOp: "discard" } } : d; }, off: () => { rewrite = null; } },
  // visMain's loads as clears (timing only): the most one visibility pass could save.
  visMainClear: { on: () => { rewrite = (d) => d.label === "visMain" ? { ...d, colorAttachments: d.colorAttachments.map((c) => ({ ...c, loadOp: "clear", clearValue: [0, 0, 0, 0] })), depthStencilAttachment: { ...d.depthStencilAttachment, depthLoadOp: "clear", depthClearValue: 0 } } : d; }, off: () => { rewrite = null; } },
  // The land depth copy left out (timing only: the sea reads a stale copy).
  noDepthCopy: { on: () => { skipCopy = true; }, off: () => { skipCopy = false; } },
  // Replacement work in leave-one-out: what fills a left-out piece's pixels.
  noSkyBg: { on: () => jf.setSkyHold("skyBg", true), off: () => jf.setSkyHold("skyBg", false) },
  seaAndBg: { on: () => { jf.setPart("sea", false); jf.setSkyHold("skyBg", true); }, off: () => { jf.setPart("sea", true); jf.setSkyHold("skyBg", false); } },
  surfAndBg: { on: () => { surfFilter = (l) => !/surface|land-mul/.test(l); jf.setSkyHold("skyBg", true); }, off: () => { surfFilter = null; jf.setSkyHold("skyBg", false); } },
  landSurfBg: { on: () => { jf.setPart("land", false); surfFilter = (l) => !/surface|land-mul/.test(l); jf.setSkyHold("skyBg", true); jf.sea.setSwitch("transport", false); }, off: () => { jf.setPart("land", true); surfFilter = null; jf.setSkyHold("skyBg", false); jf.sea.setSwitch("transport", true); } },
  surfBgTr: { on: () => { surfFilter = (l) => !/surface|land-mul/.test(l); jf.setSkyHold("skyBg", true); jf.sea.setSwitch("transport", false); }, off: () => { surfFilter = null; jf.setSkyHold("skyBg", false); jf.sea.setSwitch("transport", true); } },
  // Render-only twins of hdr / motion: filled by a copy after the cat (in the
  // core's encoder), then read and drawn into by everything downstream (the
  // sea's surface pass, the sky background, the resolve) when swapped.
  // c:* copies only (the filling's cost); t:* copies and swaps. The gain of
  // reading render-only images is c:* - t:* (same copy in both).
  "c:hm": twin(["hdrTex", "motionTex"], []),
  "t:hm": twin(["hdrTex", "motionTex"], ["hdrTex", "motionTex"]),
  "c:h": twin(["hdrTex"], []),
  "t:h": twin(["hdrTex"], ["hdrTex"]),
  "c:m": twin(["motionTex"], []),
  "t:m": twin(["motionTex"], ["motionTex"]),
  // The twins filled by a full-screen draw (clear, then each pixel loaded
  // from the storage image) instead of a copy: the filling cost of a design
  // where compute writes storage and a first draw moves it to render targets.
  "d:hm": { on: () => { extra = (e) => drawFill(e); }, off: () => { extra = null; } },
  // Write side: two full-screen rgba16float images written once, by compute
  // into storage images, or by a fragment pass into render-only ones.
  "w:compute": { on: () => { extra = (e) => writeTest(e, true); }, off: () => { extra = null; } },
  "w:frag": { on: () => { extra = (e) => writeTest(e, false); }, off: () => { extra = null; } },
  allOff: parts([]),
  onlyResolve: parts(["resolve"]),
  cmdbuf4: setExtra(() => { const e = device.createCommandEncoder(); dummyCompute(e); device.queue.submit([e.finish()]); }),
  compute4: setExtra((e) => dummyCompute(e)),
  xition4: setExtra((e) => { dummyCompute(e); corePass(e, { draw: { p: "always", u: TINY } }); }),
};
// A full-screen triangle (depth test "always", nothing written) into the
// named core images: which attachment carries the cost of a touched tile.
const attPipes = new Map();
function attPass(enc, names, depth) {
  const T = core.textures;
  const texOf = { hdr: T.hdrTex, motion: T.motionTex, vis: T.visTex, bary: T.baryTex };
  const key = names.join("+") + (depth ? "+d" : "");
  let p = attPipes.get(key);
  if (!p) {
    const fm = device.createShaderModule({ code: `
      @group(0) @binding(0) var<uniform> box: vec4f;
      @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
        var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
        return vec4f(box.xy + p[i] * box.z, 0.0, 1.0);
      }
      @fragment fn fs() {}` });
    p = device.createRenderPipeline({
      layout: "auto", vertex: { module: fm, entryPoint: "vs" },
      fragment: { module: fm, entryPoint: "fs", targets: names.map((n) => ({ format: texOf[n].format, writeMask: 0 })) },
      depthStencil: depth ? { format: "depth32float", depthWriteEnabled: false, depthCompare: "always" } : undefined,
    });
    p = { p, g: device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: FULL } }] }) };
    attPipes.set(key, p);
  }
  const pass = enc.beginRenderPass({
    colorAttachments: names.map((n) => ({ view: texOf[n].createView(), loadOp: "load", storeOp: "store" })),
    depthStencilAttachment: depth ? { view: T.depthTex.createView(), depthLoadOp: "load", depthStoreOp: "store" } : undefined,
  });
  pass.setPipeline(p.p); pass.setBindGroup(0, p.g); pass.draw(3); pass.end();
}
const usageTex = {};
function usageTouch(enc, storage) {
  const T = core.textures;
  const k = storage ? "s" : "p";
  if (!usageTex[k] || usageTex[k].width !== T.hdrTex.width) {
    usageTex[k] = device.createTexture({ size: [T.hdrTex.width, T.hdrTex.height], format: "rgba16float",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | (storage ? GPUTextureUsage.STORAGE_BINDING : 0) });
  }
  const t = usageTex[k];
  enc.copyTextureToTexture({ texture: T.hdrTex }, { texture: t }, [t.width, t.height]);
  let p = attPipes.get("usage");
  if (!p) {
    const fm = device.createShaderModule({ code: `
      @group(0) @binding(0) var<uniform> box: vec4f;
      @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
        var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
        return vec4f(box.xy + p[i] * box.z, 0.0, 1.0);
      }
      @fragment fn fs() {}` });
    const pp = device.createRenderPipeline({ layout: "auto", vertex: { module: fm, entryPoint: "vs" }, fragment: { module: fm, entryPoint: "fs", targets: [{ format: "rgba16float", writeMask: 0 }] } });
    p = { p: pp, g: device.createBindGroup({ layout: pp.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: FULL } }] }) };
    attPipes.set("usage", p);
  }
  for (let i = 0; i < 4; i++) {
    const pass = enc.beginRenderPass({ colorAttachments: [{ view: t.createView(), loadOp: "load", storeOp: "store" }] });
    pass.setPipeline(p.p); pass.setBindGroup(0, p.g); pass.draw(3); pass.end();
  }
}
// Render pass descriptors rewritten on the way in (timing experiments).
let rewrite = null;
{
  const e = device.createCommandEncoder();
  const proto = Object.getPrototypeOf(e);
  e.finish();
  const orig = proto.beginRenderPass;
  proto.beginRenderPass = function (d) { return orig.call(this, rewrite ? rewrite(d) : d); };
}
let skipCopy = false;
{
  const e = device.createCommandEncoder();
  const proto = Object.getPrototypeOf(e);
  e.finish();
  const orig = proto.copyTextureToTexture;
  proto.copyTextureToTexture = function (a, b, c) { if (skipCopy && b.texture?.label === "joined-land-depth") return; return orig.call(this, a, b, c); };
}
// Twins: core.textures is redefined on the core object (frame.js and the
// joined target read it; the core's own passes and the cat's bind groups keep
// the originals).
const coreTexDesc = Object.getOwnPropertyDescriptor(core, "textures");
const twins = {};
function twinOf(k) {
  const o = coreTexDesc.get.call(core)[k];
  if (!twins[k] || twins[k].width !== o.width) {
    twins[k] = device.createTexture({ label: `twin-${k}`, size: [o.width, o.height], format: o.format,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC });
  }
  return twins[k];
}
let fillPipe = null;
function drawFill(enc) {
  const o = coreTexDesc.get.call(core);
  const h = twinOf("hdrTex"), m = twinOf("motionTex");
  if (!fillPipe || fillPipe.key !== o.hdrTex) {
    const fm = device.createShaderModule({ code: `
      @group(0) @binding(0) var hdr: texture_2d<f32>;
      @group(0) @binding(1) var mot: texture_2d<f32>;
      @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
        var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
        return vec4f(p[i], 0.0, 1.0);
      }
      struct O { @location(0) a: vec4f, @location(1) b: vec4f };
      @fragment fn fs(@builtin(position) q: vec4f) -> O {
        let c = vec2i(q.xy);
        return O(textureLoad(hdr, c, 0), textureLoad(mot, c, 0));
      }` });
    const pp = device.createRenderPipeline({ layout: "auto", vertex: { module: fm, entryPoint: "vs" },
      fragment: { module: fm, entryPoint: "fs", targets: [{ format: "rgba16float" }, { format: "rgba16float" }] } });
    fillPipe = { key: o.hdrTex, p: pp, g: device.createBindGroup({ layout: pp.getBindGroupLayout(0), entries: [
      { binding: 0, resource: o.hdrTex.createView() }, { binding: 1, resource: o.motionTex.createView() }] }) };
  }
  const pass = enc.beginRenderPass({ colorAttachments: [h, m].map((t) => ({ view: t.createView(), loadOp: "clear", clearValue: [0, 0, 0, 0], storeOp: "store" })) });
  pass.setPipeline(fillPipe.p); pass.setBindGroup(0, fillPipe.g); pass.draw(3); pass.end();
}
const wt = {};
function writeTest(enc, compute) {
  const o = coreTexDesc.get.call(core);
  const [W, H] = [o.hdrTex.width, o.hdrTex.height];
  if (!wt.key || wt.key !== o.hdrTex) {
    wt.key = o.hdrTex;
    const mk = (u) => [0, 1].map(() => device.createTexture({ size: [W, H], format: "rgba16float", usage: u | GPUTextureUsage.TEXTURE_BINDING }));
    wt.s = mk(GPUTextureUsage.STORAGE_BINDING);
    wt.r = mk(GPUTextureUsage.RENDER_ATTACHMENT);
    const cm = device.createShaderModule({ code: `
      @group(0) @binding(0) var a: texture_storage_2d<rgba16float, write>;
      @group(0) @binding(1) var b: texture_storage_2d<rgba16float, write>;
      @compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
        let d = textureDimensions(a);
        if (id.x >= d.x || id.y >= d.y) { return; }
        let v = vec4f(f32(id.x & 255u) / 255.0, f32(id.y & 255u) / 255.0, 0.5, 1.0);
        textureStore(a, id.xy, v); textureStore(b, id.xy, v.yxzw);
      }` });
    wt.cp = device.createComputePipeline({ layout: "auto", compute: { module: cm, entryPoint: "main" } });
    wt.cg = device.createBindGroup({ layout: wt.cp.getBindGroupLayout(0), entries: wt.s.map((t, i) => ({ binding: i, resource: t.createView() })) });
    const fm = device.createShaderModule({ code: `
      @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
        var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
        return vec4f(p[i], 0.0, 1.0);
      }
      struct O { @location(0) a: vec4f, @location(1) b: vec4f };
      @fragment fn fs(@builtin(position) q: vec4f) -> O {
        let id = vec2u(q.xy);
        let v = vec4f(f32(id.x & 255u) / 255.0, f32(id.y & 255u) / 255.0, 0.5, 1.0);
        return O(v, v.yxzw);
      }` });
    wt.fp = device.createRenderPipeline({ layout: "auto", vertex: { module: fm, entryPoint: "vs" }, fragment: { module: fm, entryPoint: "fs", targets: [{ format: "rgba16float" }, { format: "rgba16float" }] } });
  }
  if (compute) {
    const p = enc.beginComputePass(); p.setPipeline(wt.cp); p.setBindGroup(0, wt.cg); p.dispatchWorkgroups(Math.ceil(W / 8), Math.ceil(H / 8)); p.end();
  } else {
    const p = enc.beginRenderPass({ colorAttachments: wt.r.map((t) => ({ view: t.createView(), loadOp: "clear", clearValue: [0, 0, 0, 0], storeOp: "store" })) });
    p.setPipeline(wt.fp); p.draw(3); p.end();
  }
}
function twin(copy, swap) {
  return {
    on: () => {
      extra = (e) => { const o = coreTexDesc.get.call(core); for (const k of copy) e.copyTextureToTexture({ texture: o[k] }, { texture: twinOf(k) }, [o[k].width, o[k].height]); };
      Object.defineProperty(core, "textures", { configurable: true, enumerable: true, get() { const t = coreTexDesc.get.call(core); for (const k of swap) t[k] = twinOf(k); return t; } });
    },
    off: () => { extra = null; Object.defineProperty(core, "textures", coreTexDesc); },
  };
}
function parts(keep) {
  const all = ["land", "sea", "sky", "clouds", "shadows", "resolve", "actors"];
  return { on: () => all.forEach((p) => jf.setPart(p, keep.includes(p))), off: () => all.forEach((p) => jf.setPart(p, true)) };
}
const dummyBuf = device.createBuffer({ size: 256, usage: GPUBufferUsage.STORAGE });
const dummyPipe = device.createComputePipeline({ layout: "auto", compute: { module: device.createShaderModule({ code: `
  @group(0) @binding(0) var<storage, read_write> b: array<u32>;
  @compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) { b[id.x] = id.x; }` }), entryPoint: "main" } });
const dummyGroup = device.createBindGroup({ layout: dummyPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: dummyBuf } }] });
function dummyCompute(e) { const p = e.beginComputePass(); p.setPipeline(dummyPipe); p.setBindGroup(0, dummyGroup); p.dispatchWorkgroups(1); p.end(); }
// The sea's surface pass, filtered (outside wrapFrame: the joined frame's
// own wrapper still drops the sea's sky-bg and depth seed).
let surfFilter = null;
const origSeaEncode = jf.sea.encode;
jf.sea.encode = (f) => origSeaEncode({
  pass(opts, body) {
    if (!surfFilter) return f.pass(opts, body);
    f.pass(opts, (p) => body({ ...p, draw: (d, o) => (surfFilter(String(d.label ?? "")) ? p.draw(d, o) : undefined), bundles: (...b) => p.bundles(...b), occlusion: (...a) => p.occlusion(...a), get target() { return p.target; } }));
  },
});

for (const p of ["land", "sea", "sky", "clouds", "shadows", "resolve", "actors"]) ALL[`part:${p}`] = { on: () => jf.setPart(p, false), off: () => jf.setPart(p, true) };
ALL["part:skyall"] = { on: () => { jf.setPart("sky", false); jf.setPart("clouds", false); }, off: () => { jf.setPart("sky", true); jf.setPart("clouds", true); } };
const names = ["base", ...opt("variants", "empty4,scissor4,tiny4,fullNever4,fullAlways4,outEmpty4,outFull4").split(",").filter((n) => n !== "base")];
for (const n of names) if (!ALL[n]) throw new Error(`unknown variant ${n}: ${Object.keys(ALL).join(",")}`);

const drain = () => device.queue.onSubmittedWorkDone();
async function time(v, variant) {
  jf.setView(v);
  if (pin !== "none") jf.time = Number(pin);
  ALL[variant].on();
  for (let i = 0; i < 8; i++) jf.render(1 / 60, { targetView: view });
  await drain();
  const t0 = performance.now();
  for (let i = 0; i < frames; i++) jf.render(1 / 60, { targetView: view });
  await drain();
  const ms = (performance.now() - t0) / frames;
  ALL[variant].off();
  return ms;
}
const res = Object.fromEntries(views.map((v) => [v, Object.fromEntries(names.map((n) => [n, []]))]));
const med = (a) => { const s = [...a].sort((p, q) => p - q); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
try {
  for (const v of views) for (const n of names) await time(v, n); // warm
  for (let r = 0; r < rounds; r++) {
    for (const v of views) {
      const order = names.map((_, i) => names[(i + r) % names.length]);
      for (const n of order) res[v][n].push(await time(v, n));
    }
  }
  const out = [];
  for (const v of views) {
    const b = res[v].base;
    for (const n of names) {
      const d = res[v][n].map((x, i) => x - b[i]);
      out.push({ view: v, variant: n, ms: +med(res[v][n]).toFixed(3), dMs: +med(d).toFixed(3), dMin: +Math.min(...d).toFixed(3), dMax: +Math.max(...d).toFixed(3) });
    }
  }
  console.table(out);
  console.log(JSON.stringify(out));
  if (errors.length) console.log("GPU errors", errors.slice(0, 3));
} finally {
  jf.dispose();
  stars.dispose();
  canvas.destroy();
  gpu.dispose();
}
