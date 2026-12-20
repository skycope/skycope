// Close-up plants: the joined frame at 1, 3 and 10 metres from the nearest
// tree shoot (forest) or shrub (shore) ahead of a page view's camera, for
// before/after pairs of leaf detail (Sky, 18 Dec: "these leaves way too
// over simplistic").
//
//   gpu.sh node scripts/hw/near-shots.mjs --out <dir> [--only forest-1,shore-3] [--forms grownShoots]
//          [--set "leafLight=1"] [--minutes 1050] [--weather clear] [--frames 30] [--tag new]
//
// Writes <out>/<shot>-<tag>.jpg. The target is found by rule (the nearest
// shoot or shrub 4-25 m ahead, 0.6-3 m above the ground), so a tree that
// changes keeps the same cameras.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import * as THREE from "three";
import * as vg from "vgpu/node";
import { createJoinedFrame } from "../../src/joined/frame.js";
import { loadJoinedShaders, createStarsNode } from "../../src/joined/shaders-node.js";
import { createViews } from "../../src/joined/views.js";
import { buildIslandCoreData } from "../../src/core/pack.js";
import { createForest } from "../../src/forest.js";
import { groundHeight } from "../../src/terrain.js";

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
const OUTPUT = [1762, 1101];
const OUT = opt("out", "/private/tmp/claude-502/s/614229638100/scratchpad/leaves/near");
const frames = Number(opt("frames", 30));
const tag = opt("tag", "new");
const forms = Object.fromEntries(opt("forms", "").split(",").filter(Boolean).map((k) => [k, true]));
const sets = Object.fromEntries(opt("set", "").split(",").filter(Boolean).map((kv) => { const [k, v] = kv.split("="); return [k, v === "1" || v === "true" ? true : v === "0" || v === "false" ? false : Number(v)]; }));

// Targets: instance positions of the shoots and shrubs (level 0 meshes).
const land = new THREE.Group();
createForest(land, 1847, { milkwood: true, joinedForms: true, ...forms });
const where = { shoots: [], shrubs: [], turf: [] };
for (const chunk of land.userData.lodChunks ?? []) {
  const name = chunk.meshes.find(Boolean)?.material?.name;
  if (!(name in where) || !chunk.levels.set?.startsWith(name)) continue;
  const fam = chunk.fields.find((f) => f.name === "shootFamily")?.data;
  for (let i = 0; i < chunk.positions.length / 3; i++) {
    const q = new THREE.Vector3(chunk.positions[i * 3], chunk.positions[i * 3 + 1], chunk.positions[i * 3 + 2]);
    q.family = fam ? fam[i] - 1 : -1;
    where[name].push(q);
  }
}
const views = createViews(buildIslandCoreData(1847, { milkwood: true }).obstacles);

function target(viewName, kind) {
  const v = views[viewName];
  const az = v.azimuth + Math.PI / 4, fwd = [Math.sin(az), Math.cos(az)];
  let best = null, bestD = Infinity;
  // --family N: only grown shrubs of that shoot family (shrub-shoots.js FAMILIES).
  const family = opt("family", null);
  for (const q of where[kind]) {
    if (family !== null && q.family !== Number(family)) continue;
    const dx = q.x - v.eye[0], dz = q.z - v.eye[2], d = Math.hypot(dx, dz);
    if (d < 4 || d > (family !== null ? 60 : 25) || (dx * fwd[0] + dz * fwd[1]) / d < 0.6) continue;
    const h = q.y - groundHeight(q.x, q.z);
    if (kind !== "turf" && (h < (kind === "shrubs" ? -0.2 : 0.6) || h > (kind === "shrubs" ? 3 : 4.5))) continue;
    // Grass: the tuft with the most others within 1.5 m (a sward, not a lone tuft).
    const score = kind === "turf" ? -where.turf.filter((o) => Math.hypot(o.x - q.x, o.z - q.z) < 1.5).length + d * 0.01 : d;
    if (score < bestD) { bestD = score; best = q; }
  }
  if (!best) throw new Error(`${viewName}: no ${kind} ahead`);
  return { v, at: best };
}

const SHOTS = {};
for (const [view, kind] of [["forest", "shoots"], ["shore", "shrubs"]]) {
  for (const d of [1, 3, 10]) SHOTS[`${view}-${d}`] = { view, kind, d };
}

// A shot name may end in ~<radians>: the camera circles the target by that
// much (e.g. forest-1~3.1 looks back the other way, to find the sun).
function shotCamera(shot, turn = 0) {
  const { v, at } = target(shot.view, shot.kind);
  const dx0 = at.x - v.eye[0], dz0 = at.z - v.eye[2];
  const c = Math.cos(turn), s = Math.sin(turn);
  const dx = dx0 * c - dz0 * s, dz = dx0 * s + dz0 * c, len = Math.hypot(dx, dz);
  const ex = at.x - (dx / len) * shot.d, ez = at.z - (dz / len) * shot.d;
  const lookY = at.y + (shot.kind === "shrubs" ? 0.35 : shot.kind === "turf" ? 0.15 : 0);
  const ey = Math.max(groundHeight(ex, ez) + (shot.kind === "turf" ? 0.25 : 0.35), lookY + (shot.d > 5 ? 0.6 : 0.1));
  const azimuth = Math.atan2(dx, dz) - Math.PI / 4;
  const pitch = Math.atan2(lookY - ey, shot.d);
  return {
    // (The cat sits a metre to the side, not inside the plant.)
    eye: [ex, ey, ez], azimuth, pitch, cat: [at.x - (dz / len), groundHeight(at.x - (dz / len), at.z + (dx / len)), at.z + (dx / len)], yaw: v.yaw, elevation: v.elevation, distance: v.distance,
    minutes: Number(opt("minutes", v.minutes)), weather: opt("weather", v.weather),
  };
}

const gpu = await vg.init();
const device = gpu.gpu;
const errors = [];
gpu.onError((e) => { if (errors.length < 20) errors.push(String(e?.message ?? e)); });
const shaders = await loadJoinedShaders();
const stars = await createStarsNode(device);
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
  const mm = new Uint8Array(readBuf.getMappedRange());
  const o = Buffer.alloc(OUTPUT[0] * OUTPUT[1] * 4);
  for (let y = 0; y < OUTPUT[1]; y++) o.set(mm.subarray(y * row, y * row + OUTPUT[0] * 4), y * OUTPUT[0] * 4);
  readBuf.unmap();
  writeFileSync(`${file}.raw`, o);
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgra", "-s", `${OUTPUT[0]}x${OUTPUT[1]}`, "-i", `${file}.raw`, "-q:v", "2", file]);
  unlinkSync(`${file}.raw`);
}

mkdirSync(OUT, { recursive: true });
const names = opt("only", Object.keys(SHOTS).join(",")).split(",");
try {
  jf.setView("forest");
  jf.setCoreSwitches(sets);
  for (const name of names) {
    const [base, turn] = name.split("~");
    // Any distance: forest-2, shore-2. `sky`: Sky's page camera on 18 Dec.
    // grass-<d>: a grass tuft ahead of the shore view.
    const m = /^(forest|shore|grass)-([\d.]+)$/.exec(base);
    const shot = SHOTS[base] ?? (m ? { view: m[1] === "grass" ? "shore" : m[1], kind: { forest: "shoots", shore: "shrubs", grass: "turf" }[m[1]], d: Number(m[2]) } : null);
    if (!shot && base !== "sky") { console.log(`${name}: no such shot`); continue; }
    const cam = base === "sky"
      ? { ...shotCamera(SHOTS["forest-3"]), eye: [12.5, 11.3, 46.6], azimuth: -98 * Math.PI / 180, pitch: -31 * Math.PI / 180, cat: [9.9, groundHeight(9.9, 48.5), 48.5] }
      : shotCamera(shot, Number(turn ?? 0));
    jf.setFreeCamera(cam);
    jf.resetHistory();
    jf.requestShadowRefresh();
    jf.time = 100;
    for (let i = 0; i < frames + 40; i++) jf.render(1 / 30, { targetView: canvasView });
    await device.queue.onSubmittedWorkDone();
    await save(join(OUT, `${name}-${tag}.jpg`));
    console.log(name, cam.eye.map((x) => x.toFixed(1)).join(","), errors.length ? `${errors.length} GPU errors: ${errors.splice(0).join(" | ").slice(0, 300)}` : "ok");
  }
} finally {
  jf.dispose();
  stars.dispose();
  canvas.destroy();
  readBuf.destroy();
  gpu.dispose();
}
