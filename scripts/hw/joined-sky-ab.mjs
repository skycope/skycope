// Two trees' joined frames drawn at the same instants in ONE process, and
// compared: the whole picture and the sky alone (pixels where no surface was
// drawn), PSNR, the share of pixels off by more than 8/255, and a side by
// side picture (A | B | difference x8).
//   nice -n 10 node scripts/hw/joined-sky-ab.mjs --a <treeA> --b <treeB> --out <dir>
//        [--views forest,storm,shore,boat,seaback,night] [--frames 12] [--time 20.5]
//        [--mode still|first|turn|drift] [--turn 0.6] [--share 0.5]
// Modes: still: `frames` frames with time moving, the last compared.
// first: the first frame after the jump cut (setView), no history.
// turn: the camera turns `turn` degrees a frame for `frames` frames; every
// frame compared (steps, seams, swimming show as a falling PSNR) and the
// worst kept. drift: still camera, time moving; each side's own sky flicker
// (mean |frame - previous frame| on sky pixels, x255) beside the A/B numbers.
import * as vg from "vgpu/node";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { writeFileSync, unlinkSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const trees = { A: resolve(opt("a", ".")), B: resolve(opt("b", ".")) };
const views = opt("views", "forest,storm,shore,boat,seaback,night").split(",");
const frames = Number(opt("frames", 12));
const pin = Number(opt("time", 20.5));
const mode = opt("mode", "still");
const turn = Number(opt("turn", 0.6)) * Math.PI / 180;
const share = Number(opt("share", 0.5));
const out = opt("out", null);
const OUTPUT = [1762, 1101];
if (out) mkdirSync(out, { recursive: true });

const gpu = await vg.init();
const device = gpu.gpu;
const errors = [];
gpu.onError((e) => errors.push(String(e?.message ?? e)));
const TU = globalThis.GPUTextureUsage;
const canvas = device.createTexture({ size: OUTPUT, format: "bgra8unorm", usage: TU.RENDER_ATTACHMENT | TU.COPY_SRC });
const canvasView = canvas.createView();
const row = Math.ceil((OUTPUT[0] * 4) / 256) * 256;
const readBuf = device.createBuffer({ size: row * OUTPUT[1], usage: globalThis.GPUBufferUsage.MAP_READ | globalThis.GPUBufferUsage.COPY_DST });

const sides = {};
for (const k of ["A", "B"]) {
  const root = pathToFileURL(trees[k] + "/").href;
  const { createJoinedFrame } = await import(`${root}src/joined/frame.js`);
  const { loadJoinedShaders, createStarsNode } = await import(`${root}src/joined/shaders-node.js`);
  const stars = await createStarsNode(device);
  sides[k] = { jf: createJoinedFrame(vg, gpu, { shaders: await loadJoinedShaders(), stars, output: OUTPUT, pixelShare: share }), stars };
}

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

// Sky mask at output size from the core's depth (0 where nothing was drawn).
async function skyMask(jf) {
  const tex = jf.core.textures.depthTex;
  const [w, h] = [jf.core.width, jf.core.height];
  const r = Math.ceil((w * 4) / 256) * 256;
  const buf = device.createBuffer({ size: r * h, usage: globalThis.GPUBufferUsage.MAP_READ | globalThis.GPUBufferUsage.COPY_DST });
  const e = device.createCommandEncoder();
  e.copyTextureToBuffer({ texture: tex }, { buffer: buf, bytesPerRow: r }, [w, h]);
  device.queue.submit([e.finish()]);
  await buf.mapAsync(1);
  const d = new Float32Array(buf.getMappedRange().slice(0));
  buf.unmap(); buf.destroy();
  const mask = new Uint8Array(OUTPUT[0] * OUTPUT[1]);
  for (let y = 0; y < OUTPUT[1]; y++) for (let x = 0; x < OUTPUT[0]; x++) {
    const sx = Math.min(w - 1, Math.floor(x * w / OUTPUT[0])), sy = Math.min(h - 1, Math.floor(y * h / OUTPUT[1]));
    mask[y * OUTPUT[0] + x] = d[sy * (r / 4) + sx] === 0 ? 1 : 0;
  }
  return mask;
}

function compare(a, b, mask = null) {
  let se = 0, n = 0, big = 0;
  for (let i = 0, p = 0; i < a.length; i += 4, p++) {
    if (mask && !mask[p]) continue;
    let px = 0;
    for (let c = 0; c < 3; c++) { const d = a[i + c] - b[i + c]; se += d * d; px = Math.max(px, Math.abs(d)); }
    if (px > 8) big++;
    n++;
  }
  const mse = se / Math.max(1, n * 3);
  return { psnr: mse === 0 ? 99 : +(10 * Math.log10(255 * 255 / mse)).toFixed(1), over8: +(100 * big / Math.max(1, n)).toFixed(3), share: n };
}
const meanAbs = (a, b, mask) => {
  let s = 0, n = 0;
  for (let i = 0, p = 0; i < a.length; i += 4, p++) {
    if (mask && !mask[p]) continue;
    s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); n += 3;
  }
  return +(s / Math.max(1, n)).toFixed(3);
};

function savePair(file, a, b) {
  const W = OUTPUT[0], H = OUTPUT[1];
  const o = Buffer.alloc(W * 3 * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4, j = (y * W * 3 + x) * 4;
    for (let c = 0; c < 4; c++) { o[j + c] = a[i + c]; o[j + W * 4 + c] = b[i + c]; }
    for (let c = 0; c < 3; c++) o[j + W * 8 + c] = Math.min(255, Math.abs(a[i + c] - b[i + c]) * 8);
    o[j + W * 8 + 3] = 255;
  }
  const raw = `${file}.raw`;
  writeFileSync(raw, o);
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgra", "-s", `${W * 3}x${H}`, "-i", raw, "-vf", "scale=2643:-1", file]);
  unlinkSync(raw);
}

async function run(k, v, onFrame) {
  const { jf } = sides[k];
  jf.setView(v);
  jf.time = pin;
  const base = jf.camera;
  const n = mode === "first" ? 1 : frames;
  for (let i = 0; i < n; i++) {
    if (mode === "turn") jf.setFreeCamera({ eye: base.eye, azimuth: base.azimuth + turn * i, pitch: base.pitch, cat: base.cat });
    jf.render(1 / 60, { targetView: canvasView });
    await device.queue.onSubmittedWorkDone();
    if (mode === "turn" || mode === "drift" || i === n - 1) await onFrame(i, await grab());
  }
  const mask = await skyMask(jf);
  jf.setFreeCamera(null);
  return mask;
}

const rows = [];
try {
  for (const v of views) {
    const seq = { A: [], B: [] };
    const masks = {};
    for (const k of ["A", "B"]) masks[k] = await run(k, v, async (i, px) => { seq[k][i] = px; });
    if (errors.length) throw new Error(`GPU errors (a failed submit leaves the other tree's picture): ${errors[0].slice(0, 1500)}`);
    const idx = Object.keys(seq.A).map(Number);
    let worst = null;
    for (const i of idx) {
      const all = compare(seq.A[i], seq.B[i]);
      const sky = compare(seq.A[i], seq.B[i], masks.A);
      if (!worst || sky.psnr < worst.sky.psnr) worst = { i, all, sky };
    }
    const r = { view: v, mode, frame: worst.i, psnr: worst.all.psnr, over8: worst.all.over8, skyPsnr: worst.sky.psnr, skyOver8: worst.sky.over8, skyShare: +(worst.sky.share / (OUTPUT[0] * OUTPUT[1])).toFixed(3) };
    if (mode === "drift") {
      const fl = (k) => { let s = 0; for (let i = 1; i < idx.length; i++) s += meanAbs(seq[k][idx[i]], seq[k][idx[i - 1]], masks.A); return +(s / (idx.length - 1)).toFixed(3); };
      r.flickerA = fl("A"); r.flickerB = fl("B");
    }
    rows.push(r);
    if (out) savePair(`${out}/${v}-${mode}.png`, seq.A[worst.i], seq.B[worst.i]);
  }
  console.table(rows);
  console.log(JSON.stringify(rows));
  if (errors.length) console.log("GPU errors", errors.length, errors.slice(0, 2).map((e) => e.slice(0, 1500)));
} finally {
  for (const k of ["A", "B"]) { sides[k].jf.dispose(); sides[k].stars.dispose(); }
  canvas.destroy();
  gpu.dispose();
}
