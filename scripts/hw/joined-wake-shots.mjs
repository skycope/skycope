// The boat view and its wake in pictures, from any tree (its joined frame):
//   node scripts/hw/joined-wake-shots.mjs <treeRoot> <outDir> [share]
// Cameras: the boat view, a close look at the hull and trail, a high look
// over the whole wake; wakes under way (the view's), standing, none; then
// seaback and night. The clock is pinned (20.5 s) so two trees draw the same instant.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, unlinkSync } from "node:fs";
import { pathToFileURL } from "node:url";
import * as vg from "vgpu/node";
const [root, out, shareArg] = process.argv.slice(2);
const R = pathToFileURL(root + "/").href;
const { createJoinedFrame } = await import(`${R}src/joined/frame.js`);
const { loadJoinedShaders, createStarsNode } = await import(`${R}src/joined/shaders-node.js`);
const { createWake } = await import(`${R}src/wake.js`);
mkdirSync(out, { recursive: true });
const OUTPUT = [1762, 1101];
const gpu = await vg.init();
const device = gpu.gpu;
const errors = [];
gpu.onError((e) => errors.push(String(e?.message ?? e)));
const stars = await createStarsNode(device);
const jf = createJoinedFrame(vg, gpu, { shaders: await loadJoinedShaders(), stars, output: OUTPUT, pixelShare: Number(shareArg ?? 0.5) });
const TU = globalThis.GPUTextureUsage;
const canvas = device.createTexture({ size: OUTPUT, format: "bgra8unorm", usage: TU.RENDER_ATTACHMENT | TU.COPY_SRC });
const cv = canvas.createView();
const row = Math.ceil((OUTPUT[0] * 4) / 256) * 256;
const readBuf = device.createBuffer({ size: row * OUTPUT[1], usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
async function save(file) {
  const e = device.createCommandEncoder();
  e.copyTextureToBuffer({ texture: canvas }, { buffer: readBuf, bytesPerRow: row }, OUTPUT);
  device.queue.submit([e.finish()]);
  await readBuf.mapAsync(1);
  const m = new Uint8Array(readBuf.getMappedRange());
  const o = Buffer.alloc(OUTPUT[0] * OUTPUT[1] * 4);
  for (let y = 0; y < OUTPUT[1]; y++) o.set(m.subarray(y * row, y * row + OUTPUT[0] * 4), y * OUTPUT[0] * 4);
  readBuf.unmap();
  writeFileSync(`${file}.raw`, o);
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgra", "-s", `${OUTPUT[0]}x${OUTPUT[1]}`, "-i", `${file}.raw`, file]);
  unlinkSync(`${file}.raw`);
}
const bv = jf.views.boat;
const p = bv.wakeAt;
const boatAt = [p.x + 11 * 0.55, p.z - 11 * 0.35];
function standing() {
  const w = createWake();
  for (let s = 0; s < 12; s++) {
    w.tick(12 + s * 0.65);
    w.boat(boatAt[0], boatAt[1], 2.2, 0.04, 0, 0.04, 0.28, 0.08);
    w.move(p.x + s * 0.55 + 2.5, p.z - s * 0.35 + 1.0, 2.2, 0.85, 0.9, 0.9, 0.08);
  }
  return w.pack();
}
const az = (dx, dz) => Math.atan2(dx, dz) - Math.PI / 4;
const fwd = [Math.sin(2.2), Math.cos(2.2)];
const side = [fwd[1], -fwd[0]];
const cams = {
  view: null,
  close: (() => { const e = [boatAt[0] + side[0] * 6 - fwd[0] * 3, 2.2, boatAt[1] + side[1] * 6 - fwd[1] * 3]; return { eye: e, azimuth: az(boatAt[0] - fwd[0] * 3 - e[0], boatAt[1] - fwd[1] * 3 - e[2]), pitch: -0.22 }; })(),
  high: (() => { const c = [boatAt[0] - fwd[0] * 7, boatAt[1] - fwd[1] * 7]; const e = [c[0] + side[0] * 14, 9, c[1] + side[1] * 14]; return { eye: e, azimuth: az(c[0] - e[0], c[1] - e[2]), pitch: -0.5 }; })(),
};
const wakes = { way: null, stand: standing(), none: "none" };
for (const [wn, wd] of Object.entries(wakes)) {
  for (const [cn, cam] of Object.entries(cams)) {
    jf.setView("boat");
    if (wd === "none") jf.wakeOn = false; else if (wd) jf.wakeData = wd;
    if (cam) jf.setFreeCamera({ ...cam, cat: [cam.eye[0], 0, cam.eye[2]] });
    jf.time = 20.5;
    for (let i = 0; i < 16; i++) jf.render(1 / 60, { targetView: cv });
    await device.queue.onSubmittedWorkDone();
    await save(`${out}/${wn}-${cn}.png`);
    const st = jf.sea.stats();
    console.log(wn, cn, `patches ${st.visiblePatches} open ${st.openPatches} coast ${st.coastPatches} rock ${st.rockPatches} wake ${st.wakePatches}`);
    jf.setFreeCamera(null);
    jf.wakeOn = true;
  }
}
for (const v of ["seaback", "night"]) {
  jf.setView(v); jf.time = 20.5;
  for (let i = 0; i < 16; i++) jf.render(1 / 60, { targetView: cv });
  await device.queue.onSubmittedWorkDone();
  await save(`${out}/${v}.png`);
}
if (errors.length) console.log("GPU errors", errors.slice(0, 3));
jf.dispose(); stars.dispose(); gpu.dispose();
