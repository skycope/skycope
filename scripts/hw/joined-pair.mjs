// Paired A/B of two source trees' joined frames in ONE process and device,
// alternating every round, so battery and load drift hit both alike.
//   nice -n 10 node scripts/hw/joined-pair.mjs --a <treeA> --b <treeB> [--views boat,seaback,night]
//        [--formsA grownShoots] [--formsB grownShoots] [--rounds 6] [--frames 24] [--share 0.5] [--setA "seaLandDepth=0"] [--setB ...] [--offA nearGround] [--offB ...]
//        [--more <treeC>,<treeD>] [--time 20.5]
// A tree is a checkout root (its src/joined/frame.js and shaders-node.js are
// imported). Prints per-view medians, B/A ratio and its spread. --more adds
// trees to the rotation (each reported against A); --time pins the world
// clock at the start of every block (a frozen wake does not age through the run).
import * as vg from "vgpu/node";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { readFileSync } from "node:fs";
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const trees = { A: resolve(opt("a", ".")), B: resolve(opt("b", ".")) };
const extra = opt("more", "").split(",").filter(Boolean);
extra.forEach((t, i) => { trees[String.fromCharCode(67 + i)] = resolve(t); });
const sides = Object.keys(trees);
const pin = opt("time", null);
const views = opt("views", "boat,seaback,night").split(",");
const rounds = Number(opt("rounds", 6));
const frames = Number(opt("frames", 24));
const share = Number(opt("share", 0.5));
const OUTPUT = [1762, 1101];
const sets = Object.fromEntries(sides.map((k) => [k, opt(`set${k}`, "")]));
const direct = Object.fromEntries(sides.map((k) => [k, args.includes(`--direct${k}`)]));
// --offA nearGround,groundMid: core switches turned off on that side.
const offs = Object.fromEntries(sides.map((k) => [k, opt(`off${k}`, "")]));
const metric = opt("metric", "wall"); // wall: drained ms/frame; cpu: encode ms with an idle GPU

const gpu = await vg.init();
const device = gpu.gpu;
const errors = [];
gpu.onError((e) => errors.push(String(e?.message ?? e)));
const TU = globalThis.GPUTextureUsage;
const canvas = device.createTexture({ size: OUTPUT, format: "bgra8unorm", usage: TU.RENDER_ATTACHMENT | TU.COPY_SRC });
const view = canvas.createView();
const frames2 = {};
for (const side of sides) {
  const root = pathToFileURL(trees[side] + "/").href;
  const { createJoinedFrame } = await import(`${root}src/joined/frame.js`);
  const { loadJoinedShaders, createStarsNode } = await import(`${root}src/joined/shaders-node.js`);
  const stars = await createStarsNode(device);
  // --formsA/--formsB grownShoots,...: plant-form switches built into
  // that side's island (frame.js forms), so one tree compares with itself.
  const forms = Object.fromEntries(opt(`forms${side}`, "").split(",").filter(Boolean).map((k) => [k, true]));
  const jf = createJoinedFrame(vg, gpu, { shaders: await loadJoinedShaders(), stars, output: OUTPUT, pixelShare: share, directDraws: direct[side], forms });
  frames2[side] = { jf, stars };
}
const drain = () => device.queue.onSubmittedWorkDone();
// A view "cam:<survey dir>:<id>" is a detail-survey setting: the live
// camera (live/cams.json) at that setting's hour and weather.
function setCamera(jf, v) {
  if (!v.startsWith("cam:")) return jf.setView(v);
  const [, dir, id] = v.split(":");
  const s = JSON.parse(readFileSync(`${dir}/settings.json`, "utf8")).find((x) => String(x.id) === id);
  const c = JSON.parse(readFileSync(`${dir}/live/cams.json`, "utf8"))[id];
  jf.setView("forest");
  jf.setFreeCamera({ eye: c.eye, azimuth: c.azimuth, pitch: c.pitch, cat: c.cat, yaw: c.heading, elevation: s.elevation, distance: s.distance, minutes: s.minutes, weather: s.weather });
  if (pin === null && c.time != null) jf.time = c.time;
}
async function time(jf, v, side) {
  setCamera(jf, v);
  if (pin !== null) jf.time = Number(pin);
  for (const kv of sets[side].split(",").filter(Boolean)) {
    const [k, val] = kv.split("=");
    jf[k] = k === "resolveVariant" || k === "resolveHistoryTaps" ? Number(val) : (val === "1" || val === "true");
  }
  if (jf.bounceReady) await jf.bounceReady; // bounced light: its build, once
  for (const p of (opt(`partsOff${side}`, "")).split(",").filter(Boolean)) jf.setPart(p, false); // e.g. --partsOffB resolve
  if (offs[side]) jf.setCoreSwitches(Object.fromEntries(offs[side].split(",").map((k) => [k, false])));
  for (let i = 0; i < 8; i++) jf.render(1 / 60, { targetView: view });
  await drain();
  if (metric === "cpu") {
    let cpu = 0;
    for (let i = 0; i < frames; i++) {
      const a = performance.now();
      jf.render(1 / 60, { targetView: view });
      cpu += performance.now() - a;
      await drain();
    }
    return cpu / frames;
  }
  const t0 = performance.now();
  for (let i = 0; i < frames; i++) jf.render(1 / 60, { targetView: view });
  await drain();
  return (performance.now() - t0) / frames;
}
const res = Object.fromEntries(views.map((v) => [v, Object.fromEntries(sides.map((k) => [k, []]))]));
try {
  // Warm-up: pipelines compile on first use, outside the timed rounds.
  for (const v of views) for (const side of sides) await time(frames2[side].jf, v, side);
  for (let r = 0; r < rounds; r++) {
    for (const v of views) {
      const order = sides.map((_, i) => sides[(i + r) % sides.length]);
      for (const side of order) res[v][side].push(await time(frames2[side].jf, v, side));
    }
  }
  const med = (a) => { const s = [...a].sort((p, q) => p - q); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
  const out = [];
  for (const v of views) {
    for (const k of sides.slice(1)) {
      const ratios = res[v].A.map((a, i) => res[v][k][i] / a).sort((p, q) => p - q);
      out.push({ view: v, side: k, A: +med(res[v].A).toFixed(2), [k === "B" ? "B" : "X"]: +med(res[v][k]).toFixed(2), ratio: +med(ratios).toFixed(3), ratioMin: +ratios[0].toFixed(3), ratioMax: +ratios[ratios.length - 1].toFixed(3) });
    }
  }
  console.table(out);
  console.log(JSON.stringify(out));
  if (errors.length) console.log("GPU errors", errors.slice(0, 3));
} finally {
  for (const s of Object.values(frames2)) { s.jf.dispose(); s.stars.dispose(); }
  canvas.destroy();
  gpu.dispose();
}
