// Off/on pictures of the bounced light at fixed cameras and hours.
//   node scripts/hw/bounce-shots.mjs <tree> <outdir> <case,case,...> [--frames 40] [--only on|off] [--label before]
// --blur: depth of field on. --share 1: pixel share. --sharpen 0.5: resolve sharpen. --label: one picture per case, bounce as --only says (default on), named <case>-<label>.png.
// A case may give a play camera as the HUD shows it: { eye: [x, y, z], az: deg, pitch: deg, cat: [x, z] }.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, unlinkSync } from "node:fs";
import * as vg from "vgpu/node";
const [tree, out, list] = process.argv.slice(2);
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const FR = Number(opt("frames", 40));
const { createJoinedFrame } = await import(`${tree}/src/joined/frame.js`);
const { loadJoinedShaders, createStarsNode } = await import(`${tree}/src/joined/shaders-node.js`);
const { groundHeight } = await import(`${tree}/src/terrain.js`);
const OUTPUT = [1762, 1101];
const gpu = await vg.init();
const device = gpu.gpu;
const errors = [];
gpu.onError((e) => { if (errors.length < 20) errors.push(String(e?.message ?? e)); });
const jf = createJoinedFrame(vg, gpu, { shaders: await loadJoinedShaders(), stars: await createStarsNode(device), output: OUTPUT, pixelShare: 0.5 });
const TU = globalThis.GPUTextureUsage;
const canvas = device.createTexture({ size: OUTPUT, format: "bgra8unorm", usage: TU.RENDER_ATTACHMENT | TU.COPY_SRC });
const canvasView = canvas.createView();
const row = Math.ceil((OUTPUT[0] * 4) / 256) * 256;
const readBuf = device.createBuffer({ size: row * OUTPUT[1], usage: globalThis.GPUBufferUsage.MAP_READ | globalThis.GPUBufferUsage.COPY_DST });
async function savePng(file) {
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
// A cat at (x, z) seen from behind along yaw (core cameras.js placeCamera, plain ground).
function place(x, z, yaw, elevation = 0.22, distance = 4.2) {
  const catY = Math.max(groundHeight(x, z), 0), ty = catY + 0.45;
  const camX = x - Math.sin(yaw) * Math.cos(elevation) * distance, camZ = z - Math.cos(yaw) * Math.cos(elevation) * distance;
  const camY = Math.max(ty + Math.sin(elevation) * distance, groundHeight(camX, camZ) + 0.45, 0.9);
  const dx = x - camX, dz = z - camZ;
  return { cat: [x, catY, z], eye: [camX, camY, camZ], azimuth: Math.atan2(dx, dz) - Math.PI / 4, pitch: Math.atan2(ty - camY, Math.hypot(dx, dz)) + 0.05 };
}
const CASES = JSON.parse(process.env.CASES ?? "{}");
const STD = {
  forest: { view: "forest" },
  forestdusk: { view: "forest", minutes: 1150 },
  shore: { view: "shore" },
  night: { view: "night" },
  storm: { view: "storm" },
  seaback: { view: "seaback" },
  // Sky's two cameras, 18 Dec: the shore from the slope ("live vs current")
  // and the forest floor with tree shadows on sand (sheet 06).
  skyshore: { view: "forest", eye: [12.5, 11.3, 46.6], az: -98, pitch: -31, cat: [9.9, 48.5] },
  skyfloor: { view: "forest", eye: [46.9, 13.2, 51.6], az: -55, pitch: -46, cat: [46.3, 54.2] },
  milkwood: { view: "forest", at: [27.1, 67.5, 0, 0.12, 4.5], minutes: 750 },
  boulders: { view: "shore", at: [4.3, 13.1, -1.12, 0.16, 5], minutes: 1120 },
  // A cat's-eye view of plants with the bay behind (photo 10), for the blur.
  catseye: { view: "forest", at: [9.9, 48.5, -0.925, 0.05, 2.2] },
  catclose: { view: "forest", at: [9.9, 48.5, -0.925, 0.12, 1.3] },
  forestfar: { view: "forest", eye: [58.3, 4.3, 119.1], az: 132, pitch: -9, cat: [58.7, 114.8] },
};
const all = { ...STD, ...CASES };
mkdirSync(out, { recursive: true });
const label = opt("label", null);
const only = opt("only", label ? "on" : null);
for (const name of list.split(",")) {
  const c = all[name];
  for (const on of [false, true]) {
    if (only && only !== (on ? "on" : "off")) continue;
    jf.setView(c.view ?? "forest");
    if (c.eye) jf.setFreeCamera({ eye: c.eye, azimuth: c.az * Math.PI / 180, pitch: c.pitch * Math.PI / 180, cat: [c.cat[0], Math.max(groundHeight(c.cat[0], c.cat[1]), 0), c.cat[1]], minutes: c.minutes, weather: c.weather });
    else if (c.at) jf.setFreeCamera({ ...place(...c.at), minutes: c.minutes, weather: c.weather });
    else if (c.minutes || c.weather) { const v = jf.views[c.view ?? "forest"]; jf.setFreeCamera({ eye: v.eye, azimuth: v.azimuth, pitch: v.pitch, cat: v.cat, minutes: c.minutes ?? v.minutes, weather: c.weather ?? v.weather }); }
    jf.time = 20.5;
    jf.bounce = on;
    jf.blur = args.includes("--blur");
    if (opt("share", null)) jf.setPixelShare(Number(opt("share")));
    if (opt("sharpen", null)) jf.setResolve({ sharpen: Number(opt("sharpen")) });
    if (on) { const ms = await jf.bounceReady; if (ms != null) console.log("bounce built", ms.toFixed(0), "ms", jf.bounceInfo.error ?? ""); }
    for (let i = 0; i < FR; i++) jf.render(1 / 60, { targetView: canvasView });
    await device.queue.onSubmittedWorkDone();
    const file = `${out}/${name}-${label ?? (on ? "on" : "off")}.png`;
    await savePng(file);
    if (errors.length) { console.log("GPU errors:"); for (const e of errors.splice(0)) console.log("  ", e.slice(0, 600)); }
    console.log(file);
  }
}
process.exit(0);
