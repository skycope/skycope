// The cat's marks on the beach, in pictures: a walk, a run and a jump along
// the dry upper sand, then a walk along the wet sand the swash reaches; then
// low cameras looking back along each trail, now and a few seconds on.
//
//   node scripts/hw/print-shots.mjs --out <dir> [--minutes 1020] [--tree <root>] [--set name=value]
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, unlinkSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import * as vg from "vgpu/node";

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
const R = pathToFileURL(resolve(opt("tree", ".")) + "/").href;
const { createJoinedFrame } = await import(`${R}src/joined/frame.js`);
const { loadJoinedShaders, createStarsNode } = await import(`${R}src/joined/shaders-node.js`);
const { groundHeight, ISLAND, islandPoint } = await import(`${R}src/terrain.js`);

const OUTPUT = [Number(opt("w", 1762)), Number(opt("h", 1101))];
const out = opt("out", ".");
const minutes = Number(opt("minutes", 1020));
mkdirSync(out, { recursive: true });

const gpu = await vg.init();
const device = gpu.gpu;
const errors = [];
gpu.onError((e) => { if (errors.length < 20) errors.push(String(e?.message ?? e)); });
const jf = createJoinedFrame(vg, gpu, { shaders: await loadJoinedShaders(), stars: await createStarsNode(device), output: OUTPUT, canvasFormat: "bgra8unorm", pixelShare: Number(opt("share", 0.5)) });
for (const kv of args.flatMap((a, i) => (a === "--set" ? [args[i + 1]] : []))) {
  const [k, v] = kv.split("=");
  jf[k] = v === "true" ? true : v === "false" ? false : Number(v);
}
const TU = globalThis.GPUTextureUsage;
const canvas = device.createTexture({ size: OUTPUT, format: "bgra8unorm", usage: TU.RENDER_ATTACHMENT | TU.COPY_SRC });
const canvasView = canvas.createView();
const row = Math.ceil((OUTPUT[0] * 4) / 256) * 256;
const readBuf = device.createBuffer({ size: row * OUTPUT[1], usage: globalThis.GPUBufferUsage.MAP_READ | globalThis.GPUBufferUsage.COPY_DST });
async function save(name) {
  await device.queue.onSubmittedWorkDone();
  const e = device.createCommandEncoder();
  e.copyTextureToBuffer({ texture: canvas }, { buffer: readBuf, bytesPerRow: row }, OUTPUT);
  device.queue.submit([e.finish()]);
  await readBuf.mapAsync(1);
  const m = new Uint8Array(readBuf.getMappedRange());
  const o = Buffer.alloc(OUTPUT[0] * OUTPUT[1] * 4);
  for (let y = 0; y < OUTPUT[1]; y++) o.set(m.subarray(y * row, y * row + OUTPUT[0] * 4), y * OUTPUT[0] * 4);
  readBuf.unmap();
  const file = `${out}/${name}.jpg`;
  writeFileSync(`${file}.raw`, o);
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgra", "-s", `${OUTPUT[0]}x${OUTPUT[1]}`, "-i", `${file}.raw`, file]);
  unlinkSync(`${file}.raw`);
  if (errors.length) { console.log(`${name}: GPU errors`); for (const x of errors.splice(0)) console.log("  ", x.slice(0, 300)); }
}
function lookAt(target, eye) {
  const dx = target[0] - eye[0], dz = target[2] - eye[2];
  return { cat: target.slice(), eye, azimuth: Math.atan2(dx, dz) - Math.PI / 4, pitch: Math.atan2(target[1] - eye[1], Math.hypot(dx, dz)), minutes };
}
const render = (n, input = null, cam = null) => {
  for (let i = 0; i < n; i++) {
    if (input) jf.catInput = input;
    if (cam) jf.setFreeCamera(cam());
    jf.render(1 / 60, { targetView: canvasView });
  }
};
const walker = () => jf.catActor.walker;
const catNow = () => { const c = walker().cat; return [c.x, c.y, c.z]; };
const walk = { move: [0, 1], run: false, jump: false };
const run = { move: [0, 1], run: true, jump: false };
const hop = { move: [0, 1], run: true, jump: true };
const still = { move: [0, 0], run: false, jump: false };

// Look across a trail: from 1.1 m to its side, 0.55 m up, at its last metre.
async function lookBack(name, start, end, n = 2) {
  const dx = end[0] - start[0], dz = end[2] - start[2], L = Math.hypot(dx, dz) || 1;
  const mid = [end[0] - dx / L * 0.8, 0, end[2] - dz / L * 0.8];
  mid[1] = groundHeight(mid[0], mid[2]);
  const eye = [mid[0] + dz / L * 1.1 + dx / L * 0.3, mid[1] + 0.55, mid[2] - dx / L * 1.1 + dz / L * 0.3];
  const cam = () => lookAt(mid, eye);
  render(12, still, cam);
  console.log(name, "prints", jf.catTraces?.state.activePrints, "mesh", jf.catActor?.cat?.prints?.mesh?.count, "trail", L.toFixed(2));
  await save(`${name}-0`);
  for (let k = 1; k < n; k++) { render(150, still, cam); await save(`${name}-${k}`); }
}

try {
  jf.driven = true;
  jf.setView("shore");
  const v = jf.views.shore;
  const theta = Math.atan2(v.cat[2] - ISLAND.z, v.cat[0] - ISLAND.x);
  for (const [name, inland, plan] of [["dry", 3.2, [[walk, 70], [run, 40], [hop, 2], [run, 40]]], ["wet", 1.4, [[walk, 90], [run, 30]]]]) {
    const a = islandPoint(theta, inland), b = islandPoint(theta + 0.01, inland);
    const yaw = Math.atan2(b.x - a.x, b.z - a.z);
    jf.setFreeCamera(null);
    jf.catActor.place(a.x, a.z, yaw, { yaw, elevation: 0.3, distance: 2.5 });
    render(20, still);
    const start = catNow();
    for (const [input, n] of plan) render(n, input);
    render(20, still);
    await lookBack(name, start, catNow(), name === "wet" ? 3 : 2);
  }
} finally {
  jf.dispose?.();
}
console.log(`errors ${JSON.stringify(errors)}`);
process.exit(0);
