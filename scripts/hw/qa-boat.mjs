// Full-size frames round the boat in the joined frame: cat moored beside it or
// aboard, the lens low, inside the hull, over the gunwale, in calm and storm.
//
//   gpu.sh node scripts/hw/qa-boat.mjs --out <dir> [--seed 1847] [--weather clear|storm]
//          [--aboard 0|1] [--shots a,b,...] [--minutes 750] [--label x]
// Shots (boat frame: along the keel, across it, height over the waterline):
//   inside      lens 0.35 m over the floor, looking down the keel
//   deck        lens at thwart height, looking across at the far side
//   low-side    0.25 m over the water 1.6 m off the beam, looking at the hull
//   bow-low     lens at the stem, 0.2 m over the water, looking aft along the hull
//   under-rail  lens just over the gunwale, looking down into the boat
//   follow      the normal follow camera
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
const weather = opt("weather", "clear"), minutes = Number(opt("minutes", 750)), aboard = opt("aboard", "0") === "1", label = opt("label", "x");
const hz = 30;
const SHOTS = opt("shots", "inside,deck,low-side,bow-low,under-rail,follow").split(",");

const gpu = await vg.init();
const device = gpu.gpu;
const errors = [];
gpu.onError((e) => { if (errors.length < 20) errors.push(String(e?.message ?? e)); });
const shaders = await loadJoinedShaders();
const stars = await createStarsNode(device);
const jf = createJoinedFrame(vg, gpu, { shaders, stars, seed, output: OUTPUT, canvasFormat: "bgra8unorm", pixelShare: Number(opt("share", 0.5)) });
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
const J = (a) => execFileSync("ffmpeg", a);
try {
  jf.setView("shore");
  jf.driven = true;
  const cat = jf.catActor;
  const ride = cat.walker.ride;
  const s = ride.state;
  const hdg = s.heading ?? 0;
  cat.place(s.x - Math.sin(hdg) * 3, s.z - Math.cos(hdg) * 3, hdg, { yaw: hdg });
  jf.time = 100;
  for (let f = 0; f < 20; f++) { jf.catInput = { move: [0, 0], run: false, jump: false }; jf.render(1 / hz, { targetView: canvasView }); }
  if (aboard) { ride.state = "aboard"; }
  const b = { x: s.x, z: s.z, h: s.heading };
  console.log("boat", JSON.stringify(b), "state", ride.state);
  console.log("pose", JSON.stringify(Object.fromEntries(Object.entries(s).filter(([, v]) => typeof v === "number").map(([k, v]) => [k, +v.toFixed(3)]))));
  const bp = jf.boatWaves?.boat ?? null; if (bp) console.log("cruise", JSON.stringify(bp));
  const sea0 = 0;
  const spots = {
    inside: { a: 0.3, c: 0, y: 0.45, look: [1, 0, -0.35] },
    deck: { a: -0.3, c: -0.5, y: 0.55, look: [0, 1, -0.1] },
    "low-side": { a: 0, c: 1.6, y: 0.25, look: [0, -1, 0.12] },
    "bow-low": { a: 2.6, c: 0.3, y: 0.2, look: [-1, 0, 0.1] },
    "under-rail": { a: 0, c: 0.4, y: 0.9, look: [0, 0, -1] },
  };
  for (const name of SHOTS) {
    let cam;
    const cz0 = Math.cos(b.h), sz0 = Math.sin(b.h);
    const toWorld = (a, c) => [b.x + sz0 * a + cz0 * c, b.z + cz0 * a - sz0 * c];
    if (name !== "follow") {
      const sp = spots[name];
      const [ex, ez] = toWorld(sp.a, sp.c);
      const lx = sz0 * sp.look[0] + cz0 * sp.look[1], lz = cz0 * sp.look[0] - sz0 * sp.look[1];
      const l = Math.hypot(lx, lz);
      const waterY = jf.catActor.sea ? 0 : 0;
      cam = { eye: [ex, (s.y ?? 0) + sp.y, ez], azimuth: Math.atan2(lx, lz) - Math.PI / 4, pitch: Math.atan2(sp.look[2], 1), cat: [b.x, 0, b.z], yaw: Math.atan2(lx, lz), elevation: 0.2, distance: 1, minutes, weather };
      jf.setFreeCamera(cam);
    } else {
      jf.setFreeCamera(null);
    }
    jf.resetHistory?.();
    jf.requestShadowRefresh();
    for (let f = 0; f < 14; f++) { jf.catInput = { move: [0, 0], run: false, jump: false }; jf.render(1 / hz, { targetView: canvasView }); }
    await device.queue.onSubmittedWorkDone();
    const img = await grab();
    const raw = join(OUT, `${name}-${label}.raw`), jpg = join(OUT, `boat-${name}-${label}.jpg`);
    writeFileSync(raw, img);
    J(["-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgra", "-s", `${OUTPUT[0]}x${OUTPUT[1]}`, "-i", raw, "-vf", "scale=1400:-2", "-q:v", "3", jpg]);
    unlinkSync(raw);
    console.log(name, "eye", cam?.eye?.map((v) => +v.toFixed(2)), errors.length ? errors.splice(0).join("|").slice(0, 200) : "ok");
  }
} finally {
  jf.dispose();
  stars.dispose();
  canvas.destroy();
  readBuf.destroy();
  gpu.dispose();
}
process.exit(0);
