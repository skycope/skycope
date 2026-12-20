// Run via gpu.sh. Compare identical clocks and camera paths in two independent
// frames, so temporal history, wave buffers and particle ageing start alike.
import { mkdirSync, readdirSync } from "node:fs";
import { spawn, execFileSync } from "node:child_process";
import { shoreDistance } from "../../src/terrain.js";
import { SHORE_ROCK_FLOATS } from "../../src/rocks.js";
import { swellUniform } from "../../src/swell.js";
import * as vg from "vgpu/node";
import { createJoinedFrame } from "../../src/joined/frame.js";
import { loadJoinedShaders, createStarsNode } from "../../src/joined/shaders-node.js";
import { createWake } from "../../src/wake.js";
import { seededRandom } from "../../src/random.js";

// --isolate excludes variable actors and spray. --rock 5 and --swim
// instead emit a before/after pair as two base64 JPEG lines.
const photos = process.argv.includes("--photos");
const swim = process.argv.includes("--swim");
const OUTPUT = [1762, 1101];
const gpu = await vg.init();
const device = gpu.gpu;
const errors = [];
gpu.onError((e) => errors.push(String(e?.message ?? e)));
const shaders = await loadJoinedShaders();
const stars = await createStarsNode(device);
const frames = [false, true].map((on) => {
  // Match animal poses and spray births between the two instances.
  Math.random = seededRandom(1847);
  const jf = createJoinedFrame(vg, gpu, { shaders, stars, output: OUTPUT, pixelShare: 0.5 });
  if (process.argv.includes("--isolate")) {
    jf.spray = jf.faunaOn = jf.catSplash = jf.catDust = false;
    jf.setPart("actors", false);
  }
  for (const key of (process.argv[2] || "localRocks").split(",")) jf[key] = on && !process.argv.includes("--control");
  return jf;
});
const TU = globalThis.GPUTextureUsage;
const canvas = device.createTexture({ size: OUTPUT, format: "bgra8unorm", usage: TU.RENDER_ATTACHMENT | TU.COPY_SRC });
const cv = canvas.createView();
const row = Math.ceil((OUTPUT[0] * 4) / 256) * 256;
const readBuf = device.createBuffer({ size: row * OUTPUT[1], usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
async function capture(jf, v, wake, cam, walk) {
  Math.random = seededRandom(412);
  if (swim) jf.driven = true;
  jf.time = cam?.clock ?? 20.5;
  jf.setView(v);
  if (wake === "none") jf.wakeOn = false;
  else if (wake) jf.wakeData = wake;
  if (cam) jf.setFreeCamera({ cat: [cam.eye[0], 0, cam.eye[2]], ...cam });
  jf.walk = walk;
  for (let i = 0; i < (swim ? 180 : 16); i++) {
    if (swim) jf.catInput = { move: [0, -1] };
    jf.render(1 / 60, { targetView: cv });
  }
  const e = device.createCommandEncoder();
  e.copyTextureToBuffer({ texture: canvas }, { buffer: readBuf, bytesPerRow: row }, OUTPUT);
  device.queue.submit([e.finish()]);
  await readBuf.mapAsync(1);
  const m = new Uint8Array(readBuf.getMappedRange());
  const o = Buffer.alloc(OUTPUT[0] * OUTPUT[1] * 4);
  for (let y = 0; y < OUTPUT[1]; y++) o.set(m.subarray(y * row, y * row + OUTPUT[0] * 4), y * OUTPUT[0] * 4);
  readBuf.unmap();
  return o;
}

// Same moving and stationary hull, close and overhead cameras as joined-wake-shots.
const bv = frames[0].views.boat;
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

async function compare(name, v, wake = null, cam = null, walk = 0) {
  const a = await capture(frames[0], v, wake, cam, walk);
  const b = await capture(frames[1], v, wake, cam, walk);
  let worst = 0, changed = 0;
  const [w, h] = OUTPUT;
  for (let y = 0; y < h; y += 128) for (let x = 0; x < w; x += 128) {
    let sum = 0, samples = 0;
    for (let j = y; j < Math.min(y + 128, h); j++) for (let i = x; i < Math.min(x + 128, w); i++) {
      const k = 4 * (j * w + i);
      for (let c = k; c < k + 3; c++) {
        sum += (a[c] - b[c]) ** 2;
        changed += Number(a[c] !== b[c]);
        samples++;
      }
    }
    worst = Math.max(worst, sum / samples);
  }
  const db = 10 * Math.log10(255 ** 2 / worst);
  console.log(name, changed, "changed channels, worst block", db.toFixed(2), "dB");
  if (photos) {
    // GPU captures stay in the ignored survey output. Keep native aspect
    // ratios so depth cues remain comparable even for a portrait reference.
    const dir = process.argv.includes("--flow") ? "perf-head/sea/flow" : "perf-head/sea";
    mkdirSync(dir, { recursive: true });
    const src = ["-loglevel","error","-y","-f","rawvideo","-pix_fmt","bgra","-s",w+"x"+h,"-i","-"];
    for (const [label,input] of [["before",a],["after",b]]) {
      execFileSync("ffmpeg", [...src,"-frames:v","1","-q:v","2",dir+"/"+name+"-"+label+".jpg"], { input });
    }
    const ref = readdirSync("reference-photos-link").find(f => f.startsWith(name.slice(0,2)+"-"));
    execFileSync("ffmpeg", [...src,"-i","reference-photos-link/"+ref,"-filter_complex",
      "[1:v]scale=-2:600,setsar=1[l];[0:v]scale=-2:600,setsar=1[r];[l][r]hstack",
      "-frames:v","1","-q:v","2",dir+"/"+name+".jpg"], { input:b });
  } else if (swim || process.argv.includes("--rock")) {
    for (const input of [a, b]) {
      const ff = spawn("ffmpeg", ["-loglevel","error","-f","rawvideo","-pix_fmt","bgra","-s",w+"x"+h,"-i","-","-vf","scale=900:-2","-frames:v","1","-q:v","2","-f","mjpeg","-"]);
      const chunks = [];
      ff.stdin.end(input);
      for await (const data of ff.stdout) chunks.push(data);
      console.log(Buffer.concat(chunks).toString("base64"));
    }
  } else if (db < 40) process.exitCode = 1;
}
async function rockPair() {
  // Look across a waterline from the lee two seconds after a crest.
  const { rocks, count } = frames[0].world.shoreData;
  const [k, omega, phase] = swellUniform(1847);
  let skip = Number(process.argv[process.argv.indexOf("--rock") + 1] ?? 0);
  for (let i = 0; i < count; i++) {
    const j = i * SHORE_ROCK_FLOATS;
    const [x, z, r] = rocks.subarray(j + 12, j + 15);
    const off = -shoreDistance(x, z);
    if (r < 0.65 || off < 1.8 || off > 9 || skip-- > 0) continue;
    const a = Math.atan2(z - 70, x - 58);
    const nx = Math.cos(a), nz = Math.sin(a);
    const eye = [x - 3 * nx + (r + 1) * nz, 7.0, z - 3 * nz - (r + 1) * nx];
    const clock = (62 * a * k + phase + 4 * Math.PI) / omega + 2;
    await compare(photos ? "20-rock" : "rock-" + i, "boat", "none", { eye, clock, pitch: -1.04,
      azimuth: az(x - nx - eye[0], z - nz - eye[2]) });
    return;
  }
  throw Error("No matching waterline");
}

try {
  if (photos) {
    const rad = Math.PI / 180;
    const sky = { eye:[12.5,11.3,46.6], cat:[9.9,0,48.5], azimuth:-98*rad, pitch:-31*rad };
    await compare("12-forest", "forest", null, sky);
    await compare("03-reef", "forest", null, { eye:[72,5,11], azimuth:az(0.23,1), pitch:-0.48, minutes:780, weather:"clear" });
    await compare("41-sand", "forest", null, { eye:[51,1.9,17], azimuth:az(-0.8,-0.6), pitch:-0.49, minutes:780, weather:"clear" });
    await compare("18-lace", "forest", null, { eye:[44,3,15.1], azimuth:az(0.48,-1), pitch:-1.36, minutes:780, weather:"clear" });
    await rockPair();
    await compare("02-shore", "forest", null, { eye:[69,6,30], azimuth:az(0.65,-1), pitch:-0.43, minutes:780, weather:"clear" });
    await compare("11-beach", "forest", null, { eye:[43,5.3,24], azimuth:az(0.53,-1), pitch:-0.29, minutes:750, weather:"clear" });
  } else if (swim) await compare("swim", "seaback");
  else if (process.argv.includes("--rock")) await rockPair();
  else {
    for (const [wn, wake] of Object.entries(wakes)) {
      for (const [cn, cam] of Object.entries(cams)) await compare(wn + "-" + cn, "boat", wake, cam);
    }
    for (const v of ["boat", "seaback", "night", "shore", "storm", "coastwater"]) {
      await compare(v, v);
      await compare(v + "-walk", v, null, null, 0.6);
    }
  }
  if (errors.length) throw Error(errors[0]);
} finally {
  for (const jf of frames) jf.dispose();
  stars.dispose();
  readBuf.destroy();
  canvas.destroy();
  gpu.dispose();
}
