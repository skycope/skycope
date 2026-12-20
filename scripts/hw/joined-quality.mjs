// How close fewer pixels plus the resolve come to the truth.
//   nice -n 10 node scripts/hw/joined-quality.mjs --out <dir> [--views forest,seaback] [--shares 0.5,0.25]
//        [--set landCap=10,seaCap=4,sharpen=0.25,gamma=1.25] [--walk 1.4] [--frames 32]
// Truth: full pixels, time frozen, a long history over 32 jitter phases
// (close to a supersampled picture). Still: each share, time frozen, after
// `frames` frames. Walk: each share and full pixels walking (time moving),
// same frame number, compared with each other. Prints PSNR (dB, sRGB) and
// writes PNGs and 3x crops for the eye.
//
// --flicker [--flickerWalk 0,0.6]: temporal flicker instead. 32 consecutive
// frames (time moving, same start clock), camera still or walking slowly;
// per output pixel the temporal standard deviation of luma (0-255), averaged
// by distance band (core depth) and material (land / sea / sky), for each
// share and for full pixels over the same frames. Wind and waves move both
// alike, so the excess over full pixels is flicker. Prints the table and
// `flickerFar`: the far land (> 40 m) excess, the number that must not grow.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, unlinkSync } from "node:fs";
import * as vg from "vgpu/node";
import { createJoinedFrame } from "../../src/joined/frame.js";
import { loadJoinedShaders, createStarsNode } from "../../src/joined/shaders-node.js";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const out = opt("out", ".");
const views = opt("views", "forest,seaback").split(",");
const shares = opt("shares", "0.5,0.25").split(",").map(Number);
const frames = Number(opt("frames", 32));
const walkSpeed = Number(opt("walk", 1.4));
const settings = Object.fromEntries(opt("set", "").split(",").filter(Boolean).map((kv) => { const [k, v] = kv.split("="); return [k, Number(v)]; }));
const OUTPUT = [1762, 1101];
mkdirSync(out, { recursive: true });

const gpu = await vg.init();
const device = gpu.gpu;
const errors = [];
gpu.onError((e) => errors.push(String(e?.message ?? e)));
const stars = await createStarsNode(device);
const jf = createJoinedFrame(vg, gpu, { shaders: await loadJoinedShaders(), stars, output: OUTPUT, pixelShare: 1 });
// --sea clearShelf=0,localRocks=1: sea switches (sea-mesh.js setSwitch) for an A/B.
for (const kv of opt("sea", "").split(",").filter(Boolean)) { const [k, v] = kv.split("="); jf.sea.setSwitch(k, v === "1"); }
const canvas = device.createTexture({ size: OUTPUT, format: "bgra8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
const view = canvas.createView();
const row = Math.ceil((OUTPUT[0] * 4) / 256) * 256;
const readBuf = device.createBuffer({ size: row * OUTPUT[1], usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
const base = { ...jf.resolveSettings };

async function grab() {
  const e = device.createCommandEncoder();
  e.copyTextureToBuffer({ texture: canvas }, { buffer: readBuf, bytesPerRow: row }, OUTPUT);
  device.queue.submit([e.finish()]);
  await readBuf.mapAsync(1);
  const m = new Uint8Array(readBuf.getMappedRange());
  const o = new Uint8Array(OUTPUT[0] * OUTPUT[1] * 4);
  for (let y = 0; y < OUTPUT[1]; y++) o.set(m.subarray(y * row, y * row + OUTPUT[0] * 4), y * OUTPUT[0] * 4);
  readBuf.unmap();
  return o;
}
function psnr(a, b) {
  let se = 0, n = 0;
  for (let i = 0; i < a.length; i += 4) for (let c = 0; c < 3; c++) { const d = a[i + c] - b[i + c]; se += d * d; n++; }
  return 10 * Math.log10((255 * 255) / Math.max(se / n, 1e-9));
}
function save(px, file) {
  writeFileSync(`${file}.raw`, px);
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgra", "-s", `${OUTPUT[0]}x${OUTPUT[1]}`, "-i", `${file}.raw`, file]);
  unlinkSync(`${file}.raw`);
}
function crops(files, file) {
  // The same 3x crop (centre-left third) of each picture, side by side.
  const inputs = files.flatMap((f) => ["-i", f]);
  const [cx, cy] = opt("crop", "640,380").split(",").map(Number);
  const chains = files.map((_, i) => `[${i}]crop=300:220:${cx}:${cy},scale=600:440:flags=neighbor[c${i}]`).join(";");
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", ...inputs, "-filter_complex", `${chains};${files.map((_, i) => `[c${i}]`).join("")}hstack=inputs=${files.length}`, file]);
}
async function settle(n, dt) {
  for (let i = 0; i < n; i++) jf.render(dt, { targetView: view });
  await device.queue.onSubmittedWorkDone();
}

const BANDS = [[0, 10], [10, 40], [40, 120], [120, 1e9]];
const NEAR = 0.05;
function halfToF(h) {
  const sgn = h >> 15, e = (h >> 10) & 31, f = h & 1023;
  const v = e === 0 ? f * 2 ** -24 : e === 31 ? Infinity : (1 + f / 1024) * 2 ** (e - 15);
  return sgn ? -v : v;
}
async function readInternal(texture, bpp, w, h) {
  const r = Math.ceil((w * bpp) / 256) * 256;
  const b = device.createBuffer({ size: r * h, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const e = device.createCommandEncoder();
  e.copyTextureToBuffer({ texture }, { buffer: b, bytesPerRow: r }, [w, h]);
  device.queue.submit([e.finish()]);
  await b.mapAsync(1);
  const src = new Uint8Array(b.getMappedRange()).slice();
  b.destroy();
  return { src, r };
}
// Per output pixel: class index (band * 3 + material), or -1 for sky.
async function classes() {
  const [w, h] = jf.inner;
  const d = await readInternal(jf.core.textures.depthTex, 4, w, h);
  const c = await readInternal(jf.core.textures.hdrTex, 8, w, h);
  const depth = new Float32Array(d.src.buffer);
  const hdr = new Uint16Array(c.src.buffer);
  const out = new Int8Array(OUTPUT[0] * OUTPUT[1]);
  for (let y = 0; y < OUTPUT[1]; y++) {
    const iy = Math.min(h - 1, Math.floor((y * h) / OUTPUT[1]));
    for (let x = 0; x < OUTPUT[0]; x++) {
      const ix = Math.min(w - 1, Math.floor((x * w) / OUTPUT[0]));
      const z = depth[(iy * d.r) / 4 + ix];
      const a = halfToF(hdr[(iy * c.r) / 2 + ix * 4 + 3]);
      if (z <= 0) { out[y * OUTPUT[0] + x] = -1; continue; }
      const dist = NEAR / z;
      const band = BANDS.findIndex(([lo, hi]) => dist >= lo && dist < hi);
      const mat = a > 0 ? 0 : a <= -1.5 ? 1 : 2;
      out[y * OUTPUT[0] + x] = band * 3 + mat;
    }
  }
  return out;
}
// 32 frames from clock tf: mean temporal std of luma per class.
async function temporal(share, set, walk, tf, n = 32) {
  jf.setPixelShare(share);
  jf.setView(currentView);
  jf.setResolve(set);
  if (process.env.QDEBUG) console.log("TEMPORAL", share, JSON.stringify(jf.resolveSettings));
  jf.render(tf - 0.5 - jf.time, { targetView: view });
  jf.resetHistory();
  jf.walk = walk;
  await settle(30, 1 / 60); // fill the history (0.5 s), walking if walking
  const sum = new Float64Array(OUTPUT[0] * OUTPUT[1]);
  const sq = new Float64Array(OUTPUT[0] * OUTPUT[1]);
  let cls = null;
  for (let f = 0; f < n; f++) {
    jf.render(1 / 60, { targetView: view });
    await device.queue.onSubmittedWorkDone();
    if (f === n >> 1) cls = await classes();
    const px = await grab();
    for (let i = 0, j = 0; i < px.length; i += 4, j++) {
      const l = 0.0722 * px[i] + 0.7152 * px[i + 1] + 0.2126 * px[i + 2]; // bgra
      sum[j] += l;
      sq[j] += l * l;
    }
  }
  jf.walk = 0;
  const acc = new Float64Array(BANDS.length * 3);
  const cnt = new Float64Array(BANDS.length * 3);
  const hist = Array.from({ length: BANDS.length * 3 }, () => new Float64Array(256));
  for (let j = 0; j < sum.length; j++) {
    const k = cls[j];
    if (k < 0) continue;
    const m = sum[j] / n;
    const sd = Math.sqrt(Math.max(sq[j] / n - m * m, 0));
    acc[k] += sd;
    cnt[k]++;
    hist[k][Math.min(255, Math.floor(sd * 4))]++; // quarter-luma bins
  }
  // 99th percentile of the per-pixel std, and the share of pixels over 8.
  const p99 = hist.map((h, k) => { let c = 0; for (let b = 0; b < 256; b++) { c += h[b]; if (c >= 0.99 * cnt[k]) return b / 4; } return 64; });
  const over8 = hist.map((h, k) => (cnt[k] ? h.slice(32).reduce((a, v) => a + v, 0) / cnt[k] : 0));
  return { std: Array.from(acc, (a, k) => (cnt[k] > 500 ? a / cnt[k] : null)), cnt: Array.from(cnt), p99, over8 };
}
let currentView = views[0];
const MATS = ["land", "sea", "sky"];

const rows = [];
try {
  // --nowind: the land holds still (core wind off), so on land any change
  // from frame to frame is flicker, not wind.
  // --core "ditherTurn=0,...": more core switch overrides (suspects).
  const coreSw = Object.fromEntries(opt("core", "").split(",").filter(Boolean).map((kv) => { const [k, v] = kv.split("="); return [k, v === "1"]; }));
  if (args.includes("--nowind")) coreSw.wind = false;
  jf.setCoreSwitches(coreSw);
  if (args.includes("--seaDetailDrawn")) jf.seaDetailShown = false;
  // --sea "glitter=0,foam=0": the sea's own feature switches.
  for (const kv of opt("sea", "").split(",").filter(Boolean)) { const [k, v] = kv.split("="); jf.sea.setSwitch(k, v === "1"); }
  if (args.includes("--flicker")) {
    const walks = opt("flickerWalk", "0,0.6").split(",").map(Number);
    const frows = [];
    const summary = [];
    for (const v of views) {
      currentView = v;
      jf.setView(v);
      await settle(20, 1 / 60);
      const tf = jf.time + 2;
      for (const walk of walks) {
        const ref = await temporal(1, { ...base }, walk, tf);
        for (const s of shares) {
          const t = await temporal(s, { ...base, ...settings }, walk, tf);
          let farX = 0, farN = 0;
          BANDS.forEach(([lo, hi], b) => MATS.forEach((m, mi) => {
            const k = b * 3 + mi;
            if (t.std[k] === null || ref.std[k] === null) return;
            frows.push({ view: v, walk, share: s, band: `${lo}-${hi > 1e8 ? "inf" : hi} m`, mat: m, std: +t.std[k].toFixed(2), full: +ref.std[k].toFixed(2), excess: +(t.std[k] - ref.std[k]).toFixed(2), p99: t.p99[k], p99full: ref.p99[k], over8: +(100 * t.over8[k]).toFixed(2), over8full: +(100 * ref.over8[k]).toFixed(2) });
            if (m === "land" && lo >= 40) { farX += (t.std[k] - ref.std[k]) * t.cnt[k]; farN += t.cnt[k]; }
          }));
          summary.push({ view: v, walk, share: s, flickerFar: farN ? +(farX / farN).toFixed(2) : null });
        }
      }
    }
    for (const r of frows) console.log(`BAND ${r.view} walk ${r.walk} ${r.share} ${r.band} ${r.mat}: mean ${r.std} vs ${r.full} | p99 ${r.p99} vs ${r.p99full} | >8: ${r.over8}% vs ${r.over8full}%`);
    console.table(summary);
    console.log(JSON.stringify(summary));
    if (errors.length) console.log("GPU errors", errors.slice(0, 3));
    process.exitCode = 0;
  } else for (const v of views) {
    // Truth: full pixels, frozen, long memory.
    jf.setPixelShare(1);
    jf.setView(v);
    jf.setResolve({ ...base, landCap: 64, seaCap: 64, sharpen: 0 });
    await settle(40, 1 / 60);       // let wind, sky and foam history settle
    jf.resetHistory();
    await settle(64, 0);
    const truth = await grab();
    const truthFile = `${out}/${v}-truth.png`;
    save(truth, truthFile);
    const files = [truthFile];
    const t0 = jf.time;
    for (const s of shares) {
      jf.setPixelShare(s);
      jf.setView(v);
      jf.setResolve({ ...base, ...settings });
      // Same clock as the truth: frozen at t0.
      await settle(40, 1 / 60);
      const dtBack = t0 - jf.time;
      jf.render(dtBack, { targetView: view });
      jf.resetHistory();
      await settle(frames, 0);
      const still = await grab();
      const f = `${out}/${v}-still-${s}.png`;
      save(still, f);
      files.push(f);
      rows.push({ view: v, share: s, still: +psnr(still, truth).toFixed(2) });
    }
    crops(files, `${out}/${v}-crops-still.png`);

    // Walking: each share against full pixels at the same frame.
    const walkFiles = [];
    const walked = {};
    const tw = jf.time + 1;
    for (const s of [1, ...shares]) {
      jf.setPixelShare(s);
      jf.setView(v);
      jf.setResolve(s === 1 ? { ...base } : { ...base, ...settings });
      jf.render(tw - jf.time, { targetView: view }); // every run walks from the same clock
      jf.resetHistory();
      jf.walk = walkSpeed;
      await settle(frames, 1 / 60);
      walked[s] = await grab();
      jf.walk = 0;
      const f = `${out}/${v}-walk-${s}.png`;
      save(walked[s], f);
      walkFiles.push(f);
    }
    crops(walkFiles, `${out}/${v}-crops-walk.png`);
    for (const s of shares) rows.find((r) => r.view === v && r.share === s).walkVsFull = +psnr(walked[s], walked[1]).toFixed(2);
  }
  console.table(rows);
  console.log(JSON.stringify(rows));
  if (errors.length) console.log("GPU errors", errors.slice(0, 3));
} finally {
  jf.dispose();
  stars.dispose();
  canvas.destroy();
  readBuf.destroy();
  gpu.dispose();
}
