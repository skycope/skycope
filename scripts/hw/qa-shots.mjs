// QA pictures of the joined frame in headless Node, with defect counters.
//
//   gpu.sh node scripts/hw/qa-shots.mjs --out <dir> [--shots shore@1050,forest@750:overcast,...]
//          [--bounce] [--near shrubs|shoots|turf] [--d 1.6] [--frames 12] [--seed 1847] [--set k=v,...] [--label x]
//
// A shot is <view>@<minutes>[:<weather>]; with --near the camera stands --d
// metres from the nearest such plant ahead of the view, 0.35 m up.
// Counters per shot (last frame, per million pixels):
//   redPpm   saturated red pixels whose 5x5 neighbourhood is mostly not red
//            (isolated red specks: R > 120, G and B under 0.45 R)
//   whitePpm near-white pixels (all channels over 245)
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import * as THREE from "three";
import * as vg from "vgpu/node";
import { createJoinedFrame } from "../../src/joined/frame.js";
import { loadJoinedShaders, createStarsNode } from "../../src/joined/shaders-node.js";
import { createForest } from "../../src/forest.js";
import { groundHeight } from "../../src/terrain.js";

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
const OUTPUT = opt("size", "1762x1101").split("x").map(Number);
const OUT = opt("out", "/tmp/qa-shots");
const frames = Number(opt("frames", 12));
const seed = Number(opt("seed", 1847));
const near = opt("near", null);
const dist = Number(opt("d", 1.6));
const label = opt("label", "base");
const flag = (v) => v === undefined || v === "1" || v === "true" ? true : v === "0" || v === "false" ? false : Number(v);
const sets = Object.fromEntries(opt("set", "").split(",").filter(Boolean).map((kv) => { const [k, v] = kv.split("="); return [k, flag(v)]; }));
const resolve = Object.fromEntries(opt("resolve", "").split(",").filter(Boolean).map((kv) => { const [k, v] = kv.split("="); return [k, Number(v)]; }));
const shots = opt("shots", "shore@750,shore@1050,storm@750,forest@1050").split(",");

let plants = null;
if (near) {
  const land = new THREE.Group();
  createForest(land, seed, { milkwood: true, joinedForms: true, grownShoots: true });
  plants = [];
  for (const chunk of land.userData.lodChunks ?? []) {
    const name = chunk.meshes.find(Boolean)?.material?.name;
    if (name !== near || !chunk.levels.set?.startsWith(name)) continue;
    for (let i = 0; i < chunk.positions.length / 3; i++) plants.push([chunk.positions[i * 3], chunk.positions[i * 3 + 1], chunk.positions[i * 3 + 2]]);
  }
}

const gpu = await vg.init();
const device = gpu.gpu;
const errors = [];
gpu.onError((e) => { if (errors.length < 20) errors.push(String(e?.message ?? e)); });
const shaders = await loadJoinedShaders();
const stars = await createStarsNode(device);
const jf = createJoinedFrame(vg, gpu, { shaders, stars, seed, output: OUTPUT, canvasFormat: "bgra8unorm", pixelShare: Number(opt("share", 0.5)) });
// --bounce: bounced light on, as joined.html has it.
if (args.includes("--bounce")) { jf.bounce = true; await jf.bounceReady; console.log("bounce", JSON.stringify(jf.bounceInfo)); }
const TU = globalThis.GPUTextureUsage, BU = globalThis.GPUBufferUsage;
const canvas = device.createTexture({ size: OUTPUT, format: "bgra8unorm", usage: TU.RENDER_ATTACHMENT | TU.COPY_SRC });
const canvasView = canvas.createView();
const row = Math.ceil((OUTPUT[0] * 4) / 256) * 256;
const readBuf = device.createBuffer({ size: row * OUTPUT[1], usage: BU.MAP_READ | BU.COPY_DST });
const N = OUTPUT[0] * OUTPUT[1];

async function grab() {
  const e = device.createCommandEncoder();
  e.copyTextureToBuffer({ texture: canvas }, { buffer: readBuf, bytesPerRow: row }, OUTPUT);
  device.queue.submit([e.finish()]);
  await readBuf.mapAsync(1);
  const mm = new Uint8Array(readBuf.getMappedRange());
  const bgra = Buffer.alloc(N * 4);
  for (let y = 0; y < OUTPUT[1]; y++) bgra.set(mm.subarray(y * row, y * row + OUTPUT[0] * 4), y * OUTPUT[0] * 4);
  readBuf.unmap();
  return bgra;
}
function jpeg(bgra, file, crop = null) {
  writeFileSync(`${file}.raw`, bgra);
  const vf = crop ? `crop=200:120:${crop[0]}:${crop[1]},scale=800:-2:flags=neighbor` : "scale=1400:-2";
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgra", "-s", `${OUTPUT[0]}x${OUTPUT[1]}`, "-i", `${file}.raw`, "-vf", vf, "-q:v", "3", file]);
  unlinkSync(`${file}.raw`);
}
function counters(bgra) {
  const W = OUTPUT[0], H = OUTPUT[1];
  const red = new Uint8Array(N);
  let white = 0;
  for (let i = 0; i < N; i++) {
    const b = bgra[i * 4], g = bgra[i * 4 + 1], r = bgra[i * 4 + 2];
    if (r > 120 && g < 0.45 * r && b < 0.45 * r) red[i] = 1;
    if (r > 245 && g > 245 && b > 245) white++;
  }
  let specks = 0;
  const samples = [];
  const mask = Buffer.from(bgra);
  for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) {
    const i = y * W + x;
    if (!red[i]) continue;
    let n = 0;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) n += red[i + dy * W + dx];
    if (n <= 12 && specks < 400 && specks % 40 === 0) samples.push([x, y, bgra[i * 4 + 2], bgra[i * 4 + 1], bgra[i * 4]]);
    if (n <= 12) { specks++; mask[i * 4] = 255; mask[i * 4 + 1] = 255; mask[i * 4 + 2] = 0; }
  }
  // The 200 x 120 window with the most specks (for a zoomed crop).
  let best = [0, 0, -1];
  for (let y0 = 0; y0 + 120 <= H; y0 += 30) for (let x0 = 0; x0 + 200 <= W; x0 += 40) {
    let n = 0;
    for (let y = y0; y < y0 + 120; y += 1) for (let x = x0; x < x0 + 200; x++) if (mask[(y * W + x) * 4 + 2] === 0 && mask[(y * W + x) * 4] === 255 && red[y * W + x]) n++;
    if (n > best[2]) best = [x0, y0, n];
  }
  return { redPpm: Math.round(specks / N * 1e6), whitePpm: Math.round(white / N * 1e6), mask, crop: best, samples };
}

mkdirSync(OUT, { recursive: true });
const results = [];
try {
  if (Object.keys(sets).length) jf.setCoreSwitches(sets);
  if (Object.keys(resolve).length) jf.setResolve(resolve);
  // --off shadows,sea,...: frame parts off.
  for (const part of opt("off", "").split(",").filter(Boolean)) jf.setPart(part, false);
  for (const spec of shots) {
    const [, view, minutes, weather] = /^(\w+)@(\d+)(?::(\w+))?$/.exec(spec);
    jf.setView(view);
    const v = jf.views[view];
    let cam = { eye: v.eye.slice(), azimuth: v.azimuth, pitch: v.pitch, cat: v.cat, yaw: v.yaw, elevation: v.elevation, distance: v.distance, minutes: Number(minutes), weather: weather ?? v.weather };
    if (plants) {
      const az = v.azimuth + Math.PI / 4, fwd = [Math.sin(az), Math.cos(az)];
      let best = null, bd = Infinity;
      for (const p of plants) {
        const dx = p[0] - v.eye[0], dz = p[2] - v.eye[2], d = Math.hypot(dx, dz);
        if (d < 3 || d > 25 || (dx * fwd[0] + dz * fwd[1]) / d < 0.6) continue;
        if (d < bd) { bd = d; best = p; }
      }
      if (best) {
        const dx = best[0] - v.eye[0], dz = best[2] - v.eye[2], l = Math.hypot(dx, dz), fx = dx / l, fz = dz / l;
        const ex = best[0] - fx * dist, ez = best[2] - fz * dist, ey = groundHeight(ex, ez) + 0.35;
        cam = { ...cam, eye: [ex, ey, ez], azimuth: Math.atan2(fx, fz) - Math.PI / 4, pitch: Math.atan2(best[1] + 0.3 - ey, dist), cat: [best[0] - fz, groundHeight(best[0] - fz, best[2] + fx), best[2] + fx] };
      }
    }
    jf.setFreeCamera(cam);
    jf.resetHistory();
    jf.requestShadowRefresh();
    jf.time = 100;
    // --turn deg/s: the camera turns while the frames run (a player dragging
    // the view); --slide m/s: it moves sideways.
    const turn = Number(opt("turn", 0)) * Math.PI / 180, slide = Number(opt("slide", 0));
    const az0 = cam.azimuth, e0 = cam.eye.slice();
    for (let i = 0; i < frames; i++) {
      if (turn || slide) {
        const t = (i - frames) / 30, a = az0 + Math.PI / 4;
        jf.setFreeCamera({ ...cam, azimuth: az0 + turn * t, eye: [e0[0] + Math.cos(a) * slide * t, e0[1], e0[2] - Math.sin(a) * slide * t] });
      }
      jf.render(1 / 30, { targetView: canvasView });
    }
    await device.queue.onSubmittedWorkDone();
    const img = await grab();
    const c = counters(img);
    const name = `${spec.replace(/[@:]/g, "-")}${near ? `-${near}` : ""}-${label}`;
    jpeg(img, join(OUT, `${name}.jpg`));
    if (c.redPpm > 50) { jpeg(c.mask, join(OUT, `${name}-red.jpg`)); jpeg(img, join(OUT, `${name}-zoom.jpg`), c.crop); }
    const r = { shot: spec, near, label, samples: c.samples, redPpm: c.redPpm, whitePpm: c.whitePpm, eye: cam.eye.map((x) => +x.toFixed(2)) };
    results.push(r);
    console.log(JSON.stringify(r), errors.length ? `${errors.length} GPU errors: ${errors.splice(0).join(" | ").slice(0, 300)}` : "ok");
  }
} finally {
  jf.dispose();
  stars.dispose();
  canvas.destroy();
  readBuf.destroy();
  gpu.dispose();
}
writeFileSync(join(OUT, `qa-shots-${label}.json`), JSON.stringify(results, null, 1));
process.exit(0);
