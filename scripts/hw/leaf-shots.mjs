// Leaves and low sun: the joined frame with the new light in a leaf on and
// off, at the detail survey's cameras and close variants of them, in one
// process (docs/review/briefs/leaves-and-low-sun.md).
//
//   gpu.sh node scripts/hw/leaf-shots.mjs --survey <dir with live/cams.json> --out <dir>
//          [--only 08,08-close,...] [--frames 40] [--off leafLight] [--share 0.5]
//
// Writes <out>/<shot>-old.jpg (leafLight off) and <shot>-new.jpg.
// A shot is a survey setting, or one moved: `fwd` metres along the view,
// `up` metres (absolute height above the ground with `ground`), `turn`
// radians, `pitch` replaced, and the clock and weather replaced.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, unlinkSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as vg from "vgpu/node";
import { createJoinedFrame } from "../../src/joined/frame.js";
import { loadJoinedShaders, createStarsNode } from "../../src/joined/shaders-node.js";
import { groundHeight } from "../../src/terrain.js";

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
const OUTPUT = [1762, 1101];
const SURVEY = opt("survey", "/private/tmp/claude-502/s/614229638100/scratchpad/leaves/survey");
const OUT = opt("out", "/private/tmp/claude-502/s/614229638100/scratchpad/leaves/shots");
const frames = Number(opt("frames", 40));
const settings = Object.fromEntries(JSON.parse(readFileSync(join(SURVEY, "settings.json"), "utf8")).map((s) => [s.id, s]));
const cams = JSON.parse(readFileSync(join(SURVEY, "live", "cams.json"), "utf8"));

const SHOTS = {
  "38": { id: 38 },
  "11": { id: 11 },
  "12": { id: 12 },
  "08": { id: 8 },
  "35": { id: 35 },
  // Into the low sun at a cat's height among the slope's shrubs.
  "08-low": { id: 8, fwd: 2.2, ground: 0.45, pitch: 0.02 },
  "08-near": { id: 8, fwd: 3.6, ground: 0.6, pitch: -0.25, turn: 0.35 },
  // The same shrubs with the sun at the camera's back.
  "08-front": { id: 8, fwd: 6.5, ground: 0.7, turn: Math.PI, pitch: -0.15 },
  // From above and from the side, close: flat cards would show here.
  "08-above": { id: 8, fwd: 4.2, ground: 2.6, pitch: -1.0, turn: 0.35 },
  "08-side": { id: 8, fwd: 4.4, ground: 0.9, pitch: -0.3, turn: 1.4 },
  // Under the crown at the pool, looking up into it against the sun.
  "38-up": { id: 38, ground: 1.0, pitch: 0.55, turn: 0.0 },
  // The pool at noon and on an overcast morning.
  "38-noon": { id: 38, minutes: 750, weather: "clear" },
  "08-overcast": { id: 8, fwd: 2.2, ground: 0.45, pitch: 0.02, minutes: 600, weather: "overcast" },
  "08-dusk": { id: 8, fwd: 2.2, ground: 0.45, pitch: 0.02, minutes: 1205 },
  // A pincushion cushion on the 08 slope (--forms pincushions, seed 1847):
  // close, at a few metres, and against the sun.
  "pin-near": { id: 8, at: [39.4, 104.4], from: 1.7, ground: 0.85, pitch: -0.3, turn: Math.PI },
  "pin-mid": { id: 8, at: [39.8, 104.0], from: 5.5, ground: 1.1, pitch: -0.14, turn: Math.PI + 0.3 },
  "pin-low": { id: 8, at: [39.4, 104.4], from: 3.4, ground: 0.5, pitch: 0.02, turn: Math.PI - 0.5 },
};

function shotCamera(shot) {
  const s = settings[shot.id], c = cams[shot.id];
  const az = c.azimuth + (shot.turn ?? 0);
  const dir = [Math.sin(az + Math.PI / 4), Math.cos(az + Math.PI / 4)];
  const fwd = shot.fwd ?? 0;
  // (at: look at this ground point from `from` metres back along az.)
  const ex = shot.at ? shot.at[0] - dir[0] * shot.from : c.eye[0] + dir[0] * fwd;
  const ez = shot.at ? shot.at[1] - dir[1] * shot.from : c.eye[2] + dir[1] * fwd;
  const ey = shot.ground != null ? groundHeight(ex, ez) + shot.ground : c.eye[1] + (shot.up ?? 0);
  return {
    cam: { eye: [ex, ey, ez], azimuth: az, pitch: shot.pitch ?? c.pitch, cat: c.cat, yaw: c.heading, elevation: s.elevation, distance: s.distance, minutes: shot.minutes ?? s.minutes, weather: shot.weather ?? s.weather },
    time: c.time ?? 100,
  };
}

const gpu = await vg.init();
const device = gpu.gpu;
const errors = [];
gpu.onError((e) => { if (errors.length < 20) errors.push(String(e?.message ?? e)); });
const shaders = await loadJoinedShaders();
const stars = await createStarsNode(device);
// --forms grownShoots,...: plant-form switches built into the island.
const forms = Object.fromEntries(opt("forms", "").split(",").filter(Boolean).map((k) => [k, true]));
const jf = createJoinedFrame(vg, gpu, { shaders, stars, output: OUTPUT, canvasFormat: "bgra8unorm", pixelShare: Number(opt("share", 0.5)), forms });
const TU = globalThis.GPUTextureUsage, BU = globalThis.GPUBufferUsage;
const canvas = device.createTexture({ size: OUTPUT, format: "bgra8unorm", usage: TU.RENDER_ATTACHMENT | TU.COPY_SRC });
const canvasView = canvas.createView();
const row = Math.ceil((OUTPUT[0] * 4) / 256) * 256;
const readBuf = device.createBuffer({ size: row * OUTPUT[1], usage: BU.MAP_READ | BU.COPY_DST });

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
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgra", "-s", `${OUTPUT[0]}x${OUTPUT[1]}`, "-i", `${file}.raw`, "-q:v", "2", file]);
  unlinkSync(`${file}.raw`);
}

mkdirSync(OUT, { recursive: true });
const names = opt("only", Object.keys(SHOTS).join(",")).split(",");
const off = opt("off", "leafLight").split(",");
try {
  jf.setView("forest");
  let weather = null;
  for (const name of names) {
    const shot = SHOTS[name];
    if (!shot) { console.log(`${name}: no such shot`); continue; }
    const { cam, time } = shotCamera(shot);
    jf.setFreeCamera(cam);
    if (cam.weather !== weather) {
      weather = cam.weather;
      jf.time = time - 20;
      for (let i = 0; i < 100; i++) { jf.render(0.1, { targetView: canvasView }); if (i % 50 === 49) await device.queue.onSubmittedWorkDone(); }
    }
    for (const side of opt("sides", "old,new").split(",")) {
      // --on: core switches on for the new side only (e.g. leafLight, off by default).
      const on = Object.fromEntries(opt("on", "").split(",").filter(Boolean).map((k) => [k, true]));
      jf.setCoreSwitches(side === "old" ? Object.fromEntries(off.map((k) => [k, false])) : on);
      jf.resetHistory();
      jf.requestShadowRefresh();
      // The same run-up for both sides: anything that eases in over frames
      // (the leaves that clear round the cat) settles before the picture.
      jf.time = time - (frames + 60) / 30;
      for (let i = 0; i < frames + 60; i++) jf.render(1 / 30, { targetView: canvasView });
      await device.queue.onSubmittedWorkDone();
      await save(join(OUT, `${name}-${side}.jpg`));
    }
    console.log(name, errors.length ? `${errors.length} GPU errors: ${errors.splice(0).join(" | ").slice(0, 400)}` : "ok");
  }
} finally {
  jf.dispose();
  stars.dispose();
  canvas.destroy();
  readBuf.destroy();
  gpu.dispose();
}
