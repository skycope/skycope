// The joined frame's cat, driven as a player drives it, filmed: a strip of
// frames and a per-frame log of the cat and its follow camera.
//
//   gpu.sh node scripts/hw/qa-walk.mjs --out <dir> --name <label>
//          --at x,z,headingDeg [--seconds 4] [--run] [--side 0] [--turn degPerS]
//          [--view shore] [--minutes 750] [--every 10] [--seed 1847] [--magic all] [--fromView seaback] [--dist 1]
//
// Writes <name>-strip.jpg (every --every frames, 4 across) and <name>.json:
// per frame the cat (x, y, z, heading, air, swim), the camera eye and pitch,
// the camera's height over the ground under it and how much of the frame
// is ground (pixels whose depth is land, from the core's depth, if read).
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import * as vg from "vgpu/node";
import { createJoinedFrame } from "../../src/joined/frame.js";
import { loadJoinedShaders, createStarsNode } from "../../src/joined/shaders-node.js";
import { groundHeight } from "../../src/terrain.js";

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
const OUTPUT = opt("size", "1762x1101").split("x").map(Number);
const OUT = opt("out", "/tmp/qa-walk");
const name = opt("name", "walk");
const seed = Number(opt("seed", 1847));
const [ax, az, ahDeg] = opt("at", "0,0,0").split(",").map(Number);
const seconds = Number(opt("seconds", 4));
const every = Number(opt("every", 10));
const hz = 30;
const run = args.includes("--run");
const side = Number(opt("side", 0));
const turn = Number(opt("turn", 0)) * Math.PI / 180;

const gpu = await vg.init();
const device = gpu.gpu;
const errors = [];
gpu.onError((e) => { if (errors.length < 20) errors.push(String(e?.message ?? e)); });
const shaders = await loadJoinedShaders();
const stars = await createStarsNode(device);
const jf = createJoinedFrame(vg, gpu, { shaders, stars, seed, output: OUTPUT, canvasFormat: "bgra8unorm", pixelShare: Number(opt("share", 0.5)), magic: { force: opt("magic", "").split(",").filter(Boolean) } });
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

mkdirSync(OUT, { recursive: true });
const log = [];
const frames = [];
try {
  jf.setView(opt("view", "shore"));
  jf.driven = true;
  const cat = jf.catActor;
  // --fromView: start 4 m out from that view's cat, walking along the shore (as splash-shots swims).
  const v = opt("fromView", "") && jf.views[opt("fromView", "")];
  const h = v ? v.yaw + Math.PI / 2 : ahDeg * Math.PI / 180;
  // --dist: the follow camera's distance (m) for close films of the coat.
  const cam0 = { yaw: h, ...(opt("dist", "") ? { distance: Number(opt("dist")), elevation: 0.25 } : {}) };
  if (v) cat.place(v.cat[0] + Math.sin(v.yaw) * 4, v.cat[2] + Math.cos(v.yaw) * 4, h, cam0);
  else cat.place(ax, az, h, cam0);
  jf.time = 100;
  const total = Math.round(seconds * hz);
  for (let f = 0; f < total + 6; f++) {
    const moving = f >= 6;
    if (turn && moving) cat.walker.orbit(turn / hz, 0);
    jf.catInput = { move: moving ? [side, 1] : [0, 0], run: moving && run, jump: false };
    jf.render(1 / hz, { targetView: canvasView });
    const c = cat.walker.cat, cam = jf.camera;
    const eg = groundHeight(cam.eye[0], cam.eye[2]);
    log.push({ f, cat: [c.x, c.y, c.z].map((v) => +v.toFixed(3)), heading: +c.heading.toFixed(3), air: +c.air.toFixed(3), swim: +(c.swim ?? 0).toFixed(2), eye: cam.eye.map((v) => +v.toFixed(3)), pitch: +cam.pitch.toFixed(3), eyeOverGround: +(cam.eye[1] - eg).toFixed(3), eyeOverCat: +(cam.eye[1] - c.y).toFixed(3), dist: +Math.hypot(cam.eye[0] - c.x, cam.eye[2] - c.z).toFixed(3) });
    if (moving && (f - 6) % every === 0) {
      await device.queue.onSubmittedWorkDone();
      const img = await grab();
      const file = join(OUT, `${name}-${String(f).padStart(3, "0")}.raw`);
      writeFileSync(file, img);
      frames.push(file);
    }
  }
} finally {
  jf.dispose();
  stars.dispose();
  canvas.destroy();
  readBuf.destroy();
  gpu.dispose();
}
// The strip: each frame to 350 px wide, 4 across.
const parts = frames.map((f) => { const j = f.replace(/\.raw$/, ".jpg"); execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgra", "-s", `${OUTPUT[0]}x${OUTPUT[1]}`, "-i", f, "-vf", "scale=350:-2", "-q:v", "3", j]); unlinkSync(f); return j; });
const cols = 4, rows = Math.ceil(parts.length / cols);
if (parts.length) {
  const inputs = parts.flatMap((p) => ["-i", p]);
  const layout = parts.map((_, i) => `${(i % cols) * 350}_${Math.floor(i / cols) * 219}`).join("|");
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", ...inputs, "-filter_complex", `${parts.map((_, i) => `[${i}:v]scale=350:219[v${i}]`).join(";")};${parts.map((_, i) => `[v${i}]`).join("")}xstack=inputs=${parts.length}:layout=${layout}:fill=black`, "-q:v", "3", join(OUT, `${name}-strip.jpg`)]);
  for (const p of parts) unlinkSync(p);
}
writeFileSync(join(OUT, `${name}.json`), JSON.stringify({ seed, at: [ax, az, ahDeg], run, side, turn, errors, log }));
const lo = log.slice(6);
console.log(JSON.stringify({ name, frames: lo.length, end: lo.at(-1)?.cat, minEyeOverGround: Math.min(...lo.map((l) => l.eyeOverGround)), errors: errors.length }));
process.exit(0);
