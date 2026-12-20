// Run via gpu.sh. Sea variants side by side at the photo cameras of
// joined-sea-compare.mjs, one JPEG row per camera (reference photo first).
//   node scripts/hw/joined-sea-probe.mjs --out <dir> [--cams 41,18] [--crop x,y,w,h]
//        [--variants "base;noRocks:rocks=0;noFoam:foam=0"]
// A variant is name:key=0|1+key=0|1 (sea switches, else frame setters).
import { mkdirSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import * as vg from "vgpu/node";
import { createJoinedFrame } from "../../src/joined/frame.js";
import { loadJoinedShaders, createStarsNode } from "../../src/joined/shaders-node.js";
import { seededRandom } from "../../src/random.js";

// The GPU device keeps node alive after the last frame: exit explicitly,
// and never hold a lane past the two-minute rule.
setTimeout(() => { console.error("joined-sea-probe: 110 s limit reached"); process.exit(2); }, 110000).unref();
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const out = opt("out", "perf-head/sea/probe");
mkdirSync(out, { recursive: true });
const OUTPUT = [1246, 779];
const rad = Math.PI / 180;
const az = (dx, dz) => Math.atan2(dx, dz) - Math.PI / 4;
const day = { minutes: 780, weather: "clear" };
const CAMS = {
  "12": { view: "forest", cam: { eye: [12.5, 11.3, 46.6], cat: [9.9, 0, 48.5], azimuth: -98 * rad, pitch: -31 * rad } },
  "03": { view: "forest", cam: { eye: [72, 5, 11], azimuth: az(0.23, 1), pitch: -0.48, ...day } },
  "41": { view: "forest", cam: { eye: [51, 1.9, 17], azimuth: az(-0.8, -0.6), pitch: -0.49, ...day } },
  "18": { view: "forest", cam: { eye: [44, 3, 15.1], azimuth: az(0.48, -1), pitch: -1.36, ...day } },
  "02": { view: "forest", cam: { eye: [69, 6, 30], azimuth: az(0.65, -1), pitch: -0.43, ...day } },
  "11": { view: "forest", cam: { eye: [43, 5.3, 24], azimuth: az(0.53, -1), pitch: -0.29, minutes: 750, weather: "clear" } },
};
for (const extra of (opt("cam", "") ? [opt("cam")] : [])) {
  // --cam "name=ex,ey,ez,azDeg,pitchDeg"
  const [name, v] = extra.split("=");
  const [x, y, z, a, p] = v.split(",").map(Number);
  CAMS[name] = { view: "forest", cam: { eye: [x, y, z], azimuth: a * rad, pitch: p * rad, ...day } };
}
const cams = opt("cams", "03,41,18,02").split(",");
const variants = opt("variants", "base").split(";").map((s) => {
  const [name, sets = ""] = s.split(":");
  return { name, sets: sets.split("+").filter(Boolean).map((kv) => { const [k, v] = kv.split("="); return [k, v === "1"]; }) };
});

const gpu = await vg.init();
const device = gpu.gpu;
const errors = [];
gpu.onError((e) => errors.push(String(e?.message ?? e)));
const stars = await createStarsNode(device);
Math.random = seededRandom(1847);
const jf = createJoinedFrame(vg, gpu, { shaders: await loadJoinedShaders(), stars, output: OUTPUT, pixelShare: 0.5, seed: Number(opt("seed", 1847)) });
const defaults = { ...jf.sea.setSwitch("transport", true) };
const TU = globalThis.GPUTextureUsage;
const canvas = device.createTexture({ size: OUTPUT, format: "bgra8unorm", usage: TU.RENDER_ATTACHMENT | TU.COPY_SRC });
const cv = canvas.createView();
const row = Math.ceil((OUTPUT[0] * 4) / 256) * 256;
const readBuf = device.createBuffer({ size: row * OUTPUT[1], usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });

function apply(sets) {
  for (const [k, v] of Object.entries(defaults)) jf.sea.setSwitch(k, v);
  for (const [k, v] of sets) {
    if (Object.hasOwn(defaults, k)) jf.sea.setSwitch(k, v);
    else jf[k] = v;
  }
}
async function shot({ view, cam }, file) {
  Math.random = seededRandom(412);
  jf.time = Number(opt("time", 20.5));
  jf.setView(view);
  jf.setFreeCamera({ cat: [cam.eye[0], 0, cam.eye[2]], ...cam });
  for (let i = 0; i < 16; i++) jf.render(1 / 60, { targetView: cv });
  const e = device.createCommandEncoder();
  e.copyTextureToBuffer({ texture: canvas }, { buffer: readBuf, bytesPerRow: row }, OUTPUT);
  device.queue.submit([e.finish()]);
  await readBuf.mapAsync(1);
  const m = new Uint8Array(readBuf.getMappedRange());
  const o = Buffer.alloc(OUTPUT[0] * OUTPUT[1] * 4);
  for (let y = 0; y < OUTPUT[1]; y++) o.set(m.subarray(y * row, y * row + OUTPUT[0] * 4), y * OUTPUT[0] * 4);
  readBuf.unmap();
  const crop = opt("crop", "") ? `crop=${opt("crop")},` : "";
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgra", "-s", OUTPUT.join("x"), "-i", "-",
    "-vf", `${crop}scale=-2:360`, "-frames:v", "1", "-q:v", "3", file], { input: o });
}
const refs = readdirSync("reference-photos-link");
try {
  for (const c of cams) {
    const files = [];
    const ref = refs.find((f) => f.startsWith(c + "-"));
    if (ref && !args.includes("--noref")) {
      files.push(`${out}/${c}-ref.jpg`);
      execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", `reference-photos-link/${ref}`, "-vf", "scale=-2:360", "-q:v", "3", files[0]]);
    }
    for (const v of variants) {
      apply(v.sets);
      const f = `${out}/${c}-${v.name}.jpg`;
      await shot(CAMS[c], f);
      files.push(f);
    }
    const inputs = files.flatMap((f) => ["-i", f]);
    const join = files.length > 1 ? ["-filter_complex", `hstack=${files.length}`] : [];
    execFileSync("ffmpeg", ["-loglevel", "error", "-y", ...inputs, ...join, "-q:v", "4", `${out}/row-${c}.jpg`]);
    console.log(`${out}/row-${c}.jpg`);
  }
  if (errors.length) throw Error(errors[0]);
} finally {
  jf.dispose();
  stars.dispose();
  setTimeout(() => process.exit(process.exitCode ?? 0), 100);
}
