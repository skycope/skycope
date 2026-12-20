// Pictures of the cat's look (coat, fur light, face) beside its reference
// photos 69-72: the cat placed at an open beach spot in sun and under the
// milkwoods in shade, each from the chase camera, the side and the face.
//
//   node scripts/hw/cat-look.mjs --out <dir> [--only chase-sun,face-sun] [--w 1400 --h 875] [--tree <checkout>]
//
// --tree draws with another checkout's renderer (its src/joined), for a
// before picture at the same cameras.
// Writes <dir>/<shot>.jpg (whole frame) and <dir>/<shot>-cat.jpg (cropped
// round the cat's projected box).
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import * as vg from "vgpu/node";

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
const tree = resolve(opt("tree", new URL("../..", import.meta.url).pathname));
const { createJoinedFrame } = await import(pathToFileURL(`${tree}/src/joined/frame.js`).href);
const { loadJoinedShaders, createStarsNode } = await import(pathToFileURL(`${tree}/src/joined/shaders-node.js`).href);
const { evaluateLighting } = await import(pathToFileURL(`${tree}/src/core/lighting.js`).href);
const OUTPUT = [Number(opt("w", 1400)), Number(opt("h", 875))];
const out = opt("out", ".");
mkdirSync(out, { recursive: true });

// One open beach spot (from the detail survey's settings), the clock at
// minutes. Each shot turns the cat relative to the sun's bearing (head:
// radians from facing the sun) and puts the camera round it (dist metres,
// elev radians, side radians round from behind, lift: aim height above the
// walker's y). "sun": lit from the camera's side; "shade": into the sun, the
// seen side in the cat's own shade with the light round its edge.
const SPOT = { x: 69.91, z: 125.13, minutes: 570, weather: "clear" };
const SHOTS = {
  "chase-sun": { head: Math.PI / 2, cam: { dist: 3.4, elev: 0.29, side: 0, lift: 0.2 } },
  "side-sun": { head: Math.PI / 2, cam: { dist: 1.2, elev: 0.12, side: Math.PI / 2, lift: 0.18 } },
  "face-sun": { head: Math.PI / 3, cam: { dist: 0.6, elev: 0.08, side: Math.PI * 0.82, lift: 0.34 } },
  "chase-shade": { head: 0, cam: { dist: 3.4, elev: 0.29, side: 0, lift: 0.2 } },
  "side-shade": { head: Math.PI / 2, cam: { dist: 1.2, elev: 0.12, side: -Math.PI / 2, lift: 0.18 } },
  "face-shade": { head: Math.PI, cam: { dist: 0.6, elev: 0.08, side: Math.PI * 0.82, lift: 0.34 } },
  "front-sun": { head: 0.35, cam: { dist: 0.6, elev: 0.1, side: Math.PI, lift: 0.3 } },
  "front-shade": { head: Math.PI, cam: { dist: 0.6, elev: 0.1, side: Math.PI, lift: 0.3 } },
  // The player's usual view of the head: behind and above.
  "head-above": { head: Math.PI / 2, cam: { dist: 0.9, elev: 0.55, side: 0.3, lift: 0.25 } },
  // Under the milkwood canopy (the survey's near-milkwood spot) at noon.
  "side-forest": { head: Math.PI / 2, cam: { dist: 1.3, elev: 0.15, side: Math.PI / 2, lift: 0.18 }, spot: { x: 33.72, z: 71.46, minutes: 720, weather: "clear" } },
  "face-forest": { head: Math.PI / 2, cam: { dist: 0.6, elev: 0.08, side: Math.PI * 0.8, lift: 0.3 }, spot: { x: 33.72, z: 71.46, minutes: 720, weather: "clear" } },
};
const sun = evaluateLighting({ minutes: SPOT.minutes, weatherName: SPOT.weather }).sunWorld;
// The walker's heading that faces the sun (coast space is Three world with z flipped).
const sunAz = Math.atan2(sun[0], -sun[2]) + Math.PI;

function around(cat, yaw, { dist, elev, side, lift }) {
  const [cx, cy, cz] = cat;
  const h = yaw + side;
  const ex = cx - Math.sin(h) * dist, ez = cz - Math.cos(h) * dist, ey = Math.max(cy + lift + dist * Math.sin(elev), 0.45);
  const dx = cx - ex, dz = cz - ez;
  return { cat, eye: [ex, ey, ez], azimuth: Math.atan2(dx, dz) - Math.PI / 4, pitch: Math.atan2(cy + lift - ey, Math.hypot(dx, dz)) };
}

const gpu = await vg.init();
const device = gpu.gpu;
const errors = [];
gpu.onError((e) => { if (errors.length < 20) errors.push(String(e?.message ?? e)); });
const shaders = await loadJoinedShaders();
const stars = await createStarsNode(device);
const jf = createJoinedFrame(vg, gpu, { shaders, stars, output: OUTPUT, canvasFormat: "bgra8unorm", pixelShare: Number(opt("share", 0.5)) });
const TU = globalThis.GPUTextureUsage;
const canvas = device.createTexture({ size: OUTPUT, format: "bgra8unorm", usage: TU.RENDER_ATTACHMENT | TU.COPY_SRC });
const canvasView = canvas.createView();
const row = Math.ceil((OUTPUT[0] * 4) / 256) * 256;
const readBuf = device.createBuffer({ size: row * OUTPUT[1], usage: globalThis.GPUBufferUsage.MAP_READ | globalThis.GPUBufferUsage.COPY_DST });

async function save(file, crop) {
  const e = device.createCommandEncoder();
  e.copyTextureToBuffer({ texture: canvas }, { buffer: readBuf, bytesPerRow: row }, OUTPUT);
  device.queue.submit([e.finish()]);
  await readBuf.mapAsync(1);
  const m = new Uint8Array(readBuf.getMappedRange());
  const o = Buffer.alloc(OUTPUT[0] * OUTPUT[1] * 4);
  for (let y = 0; y < OUTPUT[1]; y++) o.set(m.subarray(y * row, y * row + OUTPUT[0] * 4), y * OUTPUT[0] * 4);
  readBuf.unmap();
  writeFileSync(`${file}.raw`, o);
  const input = ["-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgra", "-s", `${OUTPUT[0]}x${OUTPUT[1]}`, "-i", `${file}.raw`, "-q:v", "3"];
  execFileSync("ffmpeg", [...input, `${file}.jpg`]);
  if (crop) execFileSync("ffmpeg", [...input, "-vf", `crop=${crop.w}:${crop.h}:${crop.x}:${crop.y}`, `${file}-cat.jpg`]);
  unlinkSync(`${file}.raw`);
}

// The cat's box on screen from a few body points (head, rump, paws), padded.
function catBox(cam) {
  const c = jf.catActor.walker.cat;
  const pts = [];
  for (const [f, u] of [[0.32, 0.38], [-0.4, 0.3], [0, 0], [0.25, 0], [-0.25, 0], [-0.6, 0.05]]) {
    pts.push([c.x + Math.sin(c.heading) * f, c.y + u, c.z + Math.cos(c.heading) * f]);
  }
  const fwd = [cam.cat[0] - cam.eye[0], cam.cat[1] + 0 - cam.eye[1], cam.cat[2] - cam.eye[2]];
  const yaw = Math.atan2(fwd[0], fwd[2]), pitch = cam.pitch;
  const fov = (58.1 * Math.PI) / 180, aspect = OUTPUT[0] / OUTPUT[1];
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of pts) {
    const d = [p[0] - cam.eye[0], p[1] - cam.eye[1], p[2] - cam.eye[2]];
    const cx = d[0] * Math.cos(yaw) - d[2] * Math.sin(yaw);
    const fz = d[0] * Math.sin(yaw) + d[2] * Math.cos(yaw);
    const cy = d[1] * Math.cos(pitch) - fz * Math.sin(pitch);
    const cz = d[1] * Math.sin(pitch) + fz * Math.cos(pitch);
    if (cz <= 0.05) continue;
    const t = Math.tan(fov / 2);
    const sx = (cx / (cz * t * aspect) * 0.5 + 0.5) * OUTPUT[0], sy = (0.5 - cy / (cz * t) * 0.5) * OUTPUT[1];
    x0 = Math.min(x0, sx); x1 = Math.max(x1, sx); y0 = Math.min(y0, sy); y1 = Math.max(y1, sy);
  }
  if (!Number.isFinite(x0)) return null;
  const size = Math.max(x1 - x0, y1 - y0) * 1.5 + 60;
  const w = Math.min(OUTPUT[0], Math.round(size)), h = Math.min(OUTPUT[1], Math.round(size));
  const x = Math.round(Math.min(Math.max((x0 + x1) / 2 - w / 2, 0), OUTPUT[0] - w));
  const y = Math.round(Math.min(Math.max((y0 + y1) / 2 - h / 2, 0), OUTPUT[1] - h));
  return { w: w & ~1, h: h & ~1, x, y };
}

const watchdog = setTimeout(() => { console.log("cat-look: timed out"); process.exit(3); }, 200000);
try {
  jf.setView("shore");
  const names = opt("only", Object.keys(SHOTS).join(",")).split(",");
  for (const name of names) {
    const shot = SHOTS[name];
    if (!shot) { console.log(`no shot ${name}`); continue; }
    const actor = jf.catActor;
    actor.state.shells = true;
    actor.state.ghost = true;
    const { x, z, minutes, weather } = shot.spot ?? SPOT;
    const heading = sunAz + shot.head;
    // The cat goes to the free camera's cat (as the survey places it); settle, then frame it.
    jf.setFreeCamera({ cat: [x, 0, z], yaw: heading, eye: [x, 40, z - 10], azimuth: 0, pitch: -1, minutes, weather });
    for (let i = 0; i < 30; i++) jf.render(1 / 60, { targetView: canvasView });
    const c = actor.walker.cat;
    const cam = { ...around([c.x, c.y, c.z], c.heading, shot.cam), cat: [x, 0, z], yaw: heading, minutes, weather };
    jf.setFreeCamera(cam);
    jf.resetHistory?.();
    jf.requestShadowRefresh?.();
    for (let i = 0; i < 24; i++) jf.render(1 / 60, { targetView: canvasView });
    cam.cat = [c.x, c.y, c.z];
    await device.queue.onSubmittedWorkDone();
    await save(`${out}/${name}`, catBox(cam));
    console.log(name, `want ${heading.toFixed(2)} settled ${shot.cam && cam.yaw.toFixed(2)} now ${actor.walker.cat.heading.toFixed(2)} sunAz ${sunAz.toFixed(2)}`);
    console.log(name, `mesh ${actor.state.bodyMesh} baked ${actor.state.baked} shells ${actor.state.shellCount} y ${c.y.toFixed(2)}`);
    if (errors.length) { console.log("GPU errors:"); for (const e of errors.splice(0)) console.log("  ", e.slice(0, 300)); }
  }
} finally {
  clearTimeout(watchdog);
  process.exit(0);
}
