// The cat in the water, in frame strips, for several switch settings in one
// process (so A/B pictures share one GPU, one build and the same moments):
//   node scripts/hw/water-shots.mjs --out <dir> [--only swim,wade,run-in,jump-in]
//        [--variants "on:;off:catSplashDrops=false"] [--share 0.5] [--tree <root>]
// A variant is name:key=value,key=value (jf switches). Writes
// <scene>-<variant>-<k>.jpg (1400 px wide).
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
mkdirSync(out, { recursive: true });
const gpu = await vg.init();
const device = gpu.gpu;
const errors = [];
gpu.onError((e) => { if (errors.length < 20) errors.push(String(e?.message ?? e)); });
const jf = createJoinedFrame(vg, gpu, { shaders: await loadJoinedShaders(), stars: await createStarsNode(device), output: OUTPUT, canvasFormat: "bgra8unorm", pixelShare: Number(opt("share", 0.5)) });
if (opt("fauna", "off") === "off") jf.faunaOn = false;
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
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgra", "-s", `${OUTPUT[0]}x${OUTPUT[1]}`, "-i", `${file}.raw`, "-vf", "scale=1400:-2", "-q:v", "3", file]);
  unlinkSync(`${file}.raw`);
}

function lookAt(target, eye) {
  const dx = target[0] - eye[0], dz = target[2] - eye[2];
  return { cat: target.slice(), eye, azimuth: Math.atan2(dx, dz) - Math.PI / 4, pitch: Math.atan2(target[1] - eye[1], Math.hypot(dx, dz)) };
}
function around(c, dist, elev, side, lift = 0.1) {
  const h = c.yaw + side;
  const ey = Math.max(c.y + lift + dist * Math.sin(elev), 0.45);
  return lookAt([c.x, c.y + lift, c.z], [c.x - Math.sin(h) * dist * Math.cos(elev), ey, c.z - Math.cos(h) * dist * Math.cos(elev)]);
}
const walker = () => jf.catActor.walker;
const catNow = () => {
  const c = walker().cat;
  return { x: c.x, y: Math.max(c.y, Number.isFinite(c.waterY) ? c.waterY : -Infinity), z: c.z, yaw: c.heading };
};
const render = (n, input = null, cam = null) => {
  for (let i = 0; i < n; i++) {
    if (input) jf.catInput = input;
    if (cam) jf.setFreeCamera(cam());
    jf.render(1 / 60, { targetView: canvasView });
  }
};
const still = { move: [0, 0], run: false, jump: false };
const isClear = (x, z) => walker().surface(x, z) <= groundHeight(x, z) + 0.02;
function clearShore(theta0) {
  for (let k = 0; k < 60; k++) {
    for (const sgn of [1, -1]) {
      const t = theta0 + sgn * k * 0.02;
      let ok = true;
      for (let inl = -3; inl <= 3; inl += 0.4) { const p = islandPoint(t, inl); if (!isClear(p.x, p.z)) { ok = false; break; } }
      if (ok) return t;
    }
  }
  return theta0;
}
function shoreStart(inland) {
  jf.driven = true;
  jf.setView("shore");
  const v = jf.views.shore;
  const theta = clearShore(Math.atan2(v.cat[2] - ISLAND.z, v.cat[0] - ISLAND.x));
  const p = islandPoint(theta, inland);
  return { theta, p, seaYaw: Math.atan2(p.x - ISLAND.x, p.z - ISLAND.z) };
}

const SCENES = {
  // Paddling along the shore at its own pace: behind, beside, in front, above.
  async swim(tag) {
    jf.driven = true;
    jf.setView("seaback");
    const v = jf.views.seaback;
    const along = v.yaw + Math.PI / 2;
    jf.catActor.place(v.cat[0] + Math.sin(v.yaw) * 4, v.cat[2] + Math.cos(v.yaw) * 4, along, { yaw: along, elevation: 0.2, distance: 2 });
    render(150, still);
    const go = { move: [0, 1], run: false, jump: false };
    render(90, go);
    const c = walker().cat;
    const root = jf.catActor.cat.root?.position;
    console.log("swim water", c.waterY?.toFixed(3), "cat y", c.y?.toFixed(3), "root y", root?.y?.toFixed(3), "speed", Math.abs(c.speed).toFixed(2));
    const cams = [[2.2, 0.16, 0], [2.4, 0.38, 0.05], [1.6, 0.2, Math.PI * 0.5], [1.4, 0.25, Math.PI * 0.85], [1.4, 1.0, 0.5]];
    for (let k = 0; k < cams.length; k++) {
      const [d, e, s] = cams[k];
      render(24, go, () => around(catNow(), d, e, s, 0.02));
      await save(`swim-${tag}-${k}`);
    }
  },
  // Walking out through ankle- to belly-deep water, seen from the side.
  async wade(tag) {
    const { theta, seaYaw } = shoreStart(-0.4);
    const p = islandPoint(theta, -0.4);
    jf.catActor.place(p.x, p.z, seaYaw, { yaw: seaYaw, elevation: 0.2, distance: 2 });
    render(30, still);
    const go = { move: [0, 0.55], run: false, jump: false };
    for (let k = 0; k < 4; k++) {
      render(k ? 40 : 60, go, () => around(catNow(), 1.5, 0.3, Math.PI * 0.6, 0.0));
      await save(`wade-${tag}-${k}`);
    }
  },
  async "run-in"(tag) {
    const { theta, p, seaYaw } = shoreStart(1.0);
    jf.catActor.place(p.x, p.z, seaYaw, { yaw: seaYaw, elevation: 0.2, distance: 2 });
    render(30, still);
    const mid = islandPoint(theta, -0.8);
    const front = islandPoint(theta, -3.0);
    const cam = () => lookAt([mid.x, 0.15, mid.z], [front.x + Math.cos(seaYaw) * 1.8, 0.5, front.z - Math.sin(seaYaw) * 1.8]);
    const run = { move: [0, 1], run: true, jump: false };
    let k = 0;
    for (const n of [22, 8, 8, 10, 14]) { render(n, run, cam); await save(`run-in-${tag}-${k++}`); }
  },
  async "jump-in"(tag) {
    const { theta, p, seaYaw } = shoreStart(1.0);
    jf.catActor.place(p.x, p.z, seaYaw, { yaw: seaYaw, elevation: 0.2, distance: 2 });
    render(30, still);
    const mid = islandPoint(theta, -0.9);
    const front = islandPoint(theta, -3.2);
    const cam = () => lookAt([mid.x, 0.15, mid.z], [front.x + Math.cos(seaYaw) * 0.8, 0.6, front.z - Math.sin(seaYaw) * 0.8]);
    render(24, { move: [0, 1], run: true, jump: false }, cam);
    render(1, { move: [0, 1], run: true, jump: true }, cam);
    let wasAir = false;
    for (let i = 0; i < 120; i++) {
      render(1, { move: [0, 1], run: true, jump: false }, cam);
      const air = walker().cat.air;
      if (air > 0.02) wasAir = true;
      if (wasAir && air === 0) break;
    }
    let k = 0;
    for (const n of [2, 6, 10, 18, 30]) { render(n, { move: [0, 0.4], run: false, jump: false }, cam); await save(`jump-in-${tag}-${k++}`); }
  },
};

const variants = opt("variants", "on:").split(";").filter(Boolean).map((v) => {
  const [name, sets = ""] = v.split(":");
  return { name, sets: sets.split(",").filter(Boolean).map((kv) => kv.split("=")) };
});
const defaults = {};
try {
  for (const name of opt("only", Object.keys(SCENES).join(",")).split(",")) {
    for (const v of variants) {
      for (const [k, val] of v.sets) {
        if (!(k in defaults)) defaults[k] = jf[k];
        jf[k] = val === "true" ? true : val === "false" ? false : Number(val);
      }
      jf.setFreeCamera(null);
      const t0 = performance.now();
      await SCENES[name](v.name);
      console.log(name, v.name, `${((performance.now() - t0) / 1000).toFixed(1)} s`);
      for (const [k, val] of Object.entries(defaults)) jf[k] = val;
    }
  }
} finally {
  jf.dispose?.();
}
console.log(`errors ${JSON.stringify(errors)}`);
process.exit(0);
