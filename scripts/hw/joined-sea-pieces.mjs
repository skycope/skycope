// The joined sea (and sky) by pieces: one tree, one process, every variant timed in
// turn each round (rotating order), each against the base drawn beside it.
//   nice -n 10 node scripts/hw/joined-sea-pieces.mjs [--views boat,seaback,night] [--rounds 6] [--frames 24]
//        [--variants noWake,noTransport,...] [--share 0.5] [--time 20.5]
// A variant switches one thing (a sea switch, a part, the wake data) and is
// switched back after its block. --time pins the world clock at the start of
// every block, so a frozen wake (the boat view's) does not age through the run.
import * as vg from "vgpu/node";
import { createJoinedFrame } from "../../src/joined/frame.js";
import { loadJoinedShaders, createStarsNode } from "../../src/joined/shaders-node.js";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const views = opt("views", "boat,seaback,night").split(",");
const rounds = Number(opt("rounds", 6));
const frames = Number(opt("frames", 24));
const share = Number(opt("share", 0.5));
const pin = opt("time", "20.5");
const OUTPUT = [1762, 1101];

const sw = (name) => ({ on: (jf) => jf.sea.setSwitch(name, false), off: (jf) => jf.sea.setSwitch(name, true) });
const part = (name) => ({ on: (jf) => jf.setPart(name, false), off: (jf) => jf.setPart(name, true) });
const hold = (...names) => ({ on: (jf) => names.forEach((n) => jf.setSkyHold(n, true)), off: (jf) => names.forEach((n) => jf.setSkyHold(n, false)) });
const ALL = {
  base: { on: () => {}, off: () => {} },
  noWake: { on: (jf) => { jf.wakeOn = false; }, off: (jf) => { jf.wakeOn = true; } },
  oldMarch: sw("coherentMarch"),
  eagerFoam: sw("lazyFoam"),
  noWakeSw: sw("wakes"),
  allFull: sw("split"), // every triangle through the full (wake) surface
  noTriSplit: sw("triSplit"),
  noTransport: sw("transport"),
  noUpsample: sw("upsample"),
  noWaves: sw("waves"),
  noCapillaries: sw("capillaries"),
  noGlitter: sw("glitter"),
  noFoam: sw("foam"),
  noRocks: sw("rocks"),
  noSea: part("sea"),
  noSky: part("sky"),
  noLand: part("land"),
  // The sky by pieces: the cloud march, the sky map (last frame's stays for
  // the sea and the background), the background draw, all three.
  noClouds: part("clouds"),
  noSkyPass: hold("skyPass"),
  noSkyBg: hold("skyBg"),
  noSkyTiles: hold("skyTiles"),
  noSkyAll: { on: (jf) => { jf.setPart("clouds", false); hold("skyPass", "skyBg").on(jf); }, off: (jf) => { jf.setPart("clouds", true); hold("skyPass", "skyBg").off(jf); } },
};
// Compare switch groups in a single process. Pin the reference state
// before warming, then restore it after every timed block.
const baseline = opt("pairs", "").split(/[,+]/).filter(Boolean);
for (const keys of opt("pairs", "").split(",").filter(Boolean)) {
  const set = (jf, on) => keys.split("+").forEach((key) => jf.sea.setSwitch(key, on));
  ALL[keys] = { on: (jf) => set(jf, true), off: (jf) => set(jf, false) };
}
const names = ["base", ...opt("variants", opt("pairs", "noWake,noTransport,noSea,noSky")).split(",").filter((n) => n !== "base")];
const api = args.includes("--probes") ? (await import("./joined-sea-probes.mjs")).probes(vg, ALL) : vg;

const gpu = await vg.init();
const device = gpu.gpu;
const errors = [];
gpu.onError((e) => errors.push(String(e?.message ?? e)));
const TU = globalThis.GPUTextureUsage;
const canvas = device.createTexture({ size: OUTPUT, format: "bgra8unorm", usage: TU.RENDER_ATTACHMENT | TU.COPY_SRC });
const view = canvas.createView();
const stars = await createStarsNode(device);
const jf = createJoinedFrame(api, gpu, { shaders: await loadJoinedShaders(), stars, output: OUTPUT, pixelShare: share });
for (const key of baseline) jf.sea.setSwitch(key, false);
for (const n of names) if (!ALL[n]) throw new Error(`unknown variant ${n}: ${Object.keys(ALL).join(",")}`);
const drain = () => device.queue.onSubmittedWorkDone();
async function time(v, variant) {
  // setView seeds the boat path from the current clock.
  if (pin !== "none") jf.time = Number(pin);
  jf.setView(v);
  if (args.includes("--analytic")) jf.sea.setSwitch("laceTex", false);
  ALL[variant].on(jf);
  for (let i = 0; i < 8; i++) jf.render(1 / 60, { targetView: view });
  await drain();
  const t0 = performance.now();
  for (let i = 0; i < frames; i++) jf.render(1 / 60, { targetView: view });
  await drain();
  const ms = (performance.now() - t0) / frames;
  ALL[variant].off(jf);
  return ms;
}
const res = Object.fromEntries(views.map((v) => [v, Object.fromEntries(names.map((n) => [n, []]))]));
const med = (a) => { const s = [...a].sort((p, q) => p - q); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
try {
  for (const v of views) for (const n of names) await time(v, n); // exclude pipeline setup and cold clocks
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
      out.push({ view: v, variant: n, ms: +med(res[v][n]).toFixed(2), dMs: +med(d).toFixed(2), dMin: +Math.min(...d).toFixed(2), dMax: +Math.max(...d).toFixed(2) });
    }
  }
  console.table(out);
  console.log(JSON.stringify(out));
  if (errors.length) throw Error(errors[0]);
} finally {
  jf.dispose();
  stars.dispose();
  canvas.destroy();
  gpu.dispose();
}
