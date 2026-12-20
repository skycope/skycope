// Flicker in the joined frame: consecutive frames of a still or slowly
// moving camera beside near grass or grown shrubs, and how many pixels
// flash (jump one way for a frame and back the next).
//
//   gpu.sh node scripts/hw/flicker-walk.mjs --out <dir> [--only grass-0.6,shore-1.5,forest-2,cushion-1.2,sand-2]
//          [--mode still|wind|walk] [--speed 0.4] [--frames 24] [--forms ...] [--set "k=v"] [--save 3]
//
// A flash: a pixel whose luma (0-255) rises above both neighbours in time
// by more than 40 (or falls below both by as much). Under a still camera
// and frozen wind nothing should flash; under wind or a slow walk thin
// blades may sweep a pixel legitimately, so `white` counts only flashes up
// to near white (luma over 200), which are highlights, not geometry.
// Prints per shot: mean |frame - previous| luma, flash and white-flash
// fractions (per million pixels a frame); writes <shot>-<mode>-flash.jpg
// (the last frame, flashes red) and the first --save frames.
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
const OUTPUT = (opt("size", "1762x1101")).split("x").map(Number);
const OUT = opt("out", "/tmp/flicker");
const frames = Number(opt("frames", 24));
const mode = opt("mode", "walk");
const speed = Number(opt("speed", 0.4));
const save = Number(opt("save", 0));
const turnRate = Number(opt("turn", 6)) * Math.PI / 180;
const flag = (v) => v === undefined || v === "1" || v === "true" ? true : v === "0" || v === "false" ? false : Number(v);
const forms = Object.fromEntries(opt("forms", "").split(",").filter(Boolean).map((kv) => { const [k, v] = kv.split("="); return [k, flag(v)]; }));
const sets = Object.fromEntries(opt("set", "").split(",").filter(Boolean).map((kv) => { const [k, v] = kv.split("="); return [k, flag(v)]; }));
const labelBase = opt("label", mode);

// Each frame's neighbours are read where the motion vectors say this
// pixel's surface was (prev) and, at the same speed, will be (next), so a
// moving camera alone does not flash. `mv(x, y)`: uv offset to last frame.
export function flashes(prev, cur, next, [W, H], mv, { step = 40, white = 200 } = {}) {
  let flash = 0, bright = 0, err = 0, n = 0;
  const mask = new Uint8Array(W * H);
  const at = (img, x, y) => {
    const xi = Math.min(W - 1, Math.max(0, Math.round(x))), yi = Math.min(H - 1, Math.max(0, Math.round(y)));
    return img[yi * W + xi];
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    const [mu, mvv] = mv(x, y);
    const dx = mu * W, dy = mvv * H;
    if (x + dx < 0 || x + dx >= W || y + dy < 0 || y + dy >= H || x - dx < 0 || x - dx >= W || y - dy < 0 || y - dy >= H) continue;
    const a = at(prev, x + dx, y + dy), b = cur[i], c = at(next, x - dx, y - dy);
    n++; err += Math.abs(b - a);
    const up = b - a > step && b - c > step, down = a - b > step && c - b > step;
    if (up || down) { flash++; mask[i] = 1; }
    if (up && b > white) { bright++; mask[i] = 2; }
  }
  return { flash, bright, mask, err: err / Math.max(1, n) };
}

const land = new THREE.Group();
createForest(land, 1847, { milkwood: true, joinedForms: true, ...forms });
const where = { shoots: [], shrubs: [], turf: [] };
for (const chunk of land.userData.lodChunks ?? []) {
  const name = chunk.meshes.find(Boolean)?.material?.name;
  if (!(name in where) || !chunk.levels.set?.startsWith(name)) continue;
  for (let i = 0; i < chunk.positions.length / 3; i++) where[name].push(new THREE.Vector3(chunk.positions[i * 3], chunk.positions[i * 3 + 1], chunk.positions[i * 3 + 2]));
}
const views = createViews(buildIslandCoreData(1847, { milkwood: true }).obstacles);

// The nearest plant of a kind 4-25 m ahead of a view's camera; grass: the
// tuft with the most others round it.
// Fixed ground-cover subjects (seed 1847): a dune cushion of white
// everlastings, and open sand toward the noon sun. Eye height (m) by
// distance: farther shots look down over the scrub, as the game camera does.
const SUBJECTS = {
  cushion: { at: [9.25, 0.28, 17.5], from: [10.4, 16.3], height: (d) => 0.6 + 0.25 * d },
  sand: { at: [8.6, 0.0, 14.4], from: [8.6, 11.0], height: () => 1.2 },
};
function target(viewName, kind) {
  if (SUBJECTS[kind]) {
    const s = SUBJECTS[kind];
    const at = new THREE.Vector3(s.at[0], groundHeight(s.at[0], s.at[2]) + s.at[1], s.at[2]);
    return { v: { ...views.forest, eye: [s.from[0], 0, s.from[1]] }, at };
  }
  const v = views[viewName];
  const az = v.azimuth + Math.PI / 4, fwd = [Math.sin(az), Math.cos(az)];
  let best = null, bestD = Infinity;
  for (const q of where[kind]) {
    const dx = q.x - v.eye[0], dz = q.z - v.eye[2], d = Math.hypot(dx, dz);
    if (d < 4 || d > 25 || (dx * fwd[0] + dz * fwd[1]) / d < 0.6) continue;
    const h = q.y - groundHeight(q.x, q.z);
    if (kind !== "turf" && (h < (kind === "shrubs" ? -0.2 : 0.6) || h > (kind === "shrubs" ? 3 : 4.5))) continue;
    const score = kind === "turf" ? -where.turf.filter((o) => Math.hypot(o.x - q.x, o.z - q.z) < 1.5).length + d * 0.01 : d;
    if (score < bestD) { bestD = score; best = q; }
  }
  if (!best) throw new Error(`${viewName}: no ${kind} ahead`);
  return { v, at: best };
}

// The camera `d` metres from the target, slid `side` metres across the line of sight.
function camera(view, kind, d, side, catAlong = null) {
  const { v, at } = target(view, kind);
  const dx0 = at.x - v.eye[0], dz0 = at.z - v.eye[2], len = Math.hypot(dx0, dz0);
  const fx = dx0 / len, fz = dz0 / len;
  const ex = at.x - fx * d - fz * side, ez = at.z - fz * d + fx * side;
  const lookY = at.y + (kind === "shrubs" ? 0.35 : kind === "turf" ? 0.15 : 0);
  const ey = Math.max(groundHeight(ex, ez) + Number(opt("height", SUBJECTS[kind]?.height(d) ?? (kind === "turf" ? 0.25 : 0.35))), lookY + 0.1);
  return {
    eye: [ex, ey, ez], azimuth: Math.atan2(fx, fz) - Math.PI / 4, pitch: Math.atan2(lookY - ey, d),
    cat: catAlong === null ? [at.x - fz, groundHeight(at.x - fz, at.z + fx), at.z + fx]
      : [at.x - fz * catAlong, groundHeight(at.x - fz * catAlong, at.z + fx * catAlong), at.z + fx * catAlong], yaw: v.yaw, elevation: v.elevation, distance: v.distance,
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
const N = OUTPUT[0] * OUTPUT[1];
let motionBuf = null;
function half(h) {
  const sg = h >> 15, e = (h >> 10) & 31, f = h & 1023;
  const v = e === 0 ? f * 2 ** -24 : e === 31 ? 0 : (1 + f / 1024) * 2 ** (e - 15);
  return sg ? -v : v;
}
async function grabMotion() {
  const motionTex = jf.core.textures.motionTex;
  const MW = motionTex.width, MH = motionTex.height;
  const mrow = Math.ceil((MW * 8) / 256) * 256;
  motionBuf ??= device.createBuffer({ size: mrow * MH, usage: BU.MAP_READ | BU.COPY_DST });
  const e = device.createCommandEncoder();
  e.copyTextureToBuffer({ texture: motionTex }, { buffer: motionBuf, bytesPerRow: mrow }, [MW, MH]);
  device.queue.submit([e.finish()]);
  await motionBuf.mapAsync(1);
  const u16 = new Uint16Array(motionBuf.getMappedRange().slice(0));
  motionBuf.unmap();
  const out = new Float32Array(MW * MH * 2);
  for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) { out[(y * MW + x) * 2] = half(u16[(y * mrow) / 2 + x * 4]); out[(y * MW + x) * 2 + 1] = half(u16[(y * mrow) / 2 + x * 4 + 1]); }
  return (px, py) => { const k = (Math.min(MH - 1, Math.floor(py * MH / OUTPUT[1])) * MW + Math.min(MW - 1, Math.floor(px * MW / OUTPUT[0]))) * 2; return [out[k], out[k + 1]]; };
}

async function grab() {
  const e = device.createCommandEncoder();
  e.copyTextureToBuffer({ texture: canvas }, { buffer: readBuf, bytesPerRow: row }, OUTPUT);
  device.queue.submit([e.finish()]);
  await readBuf.mapAsync(1);
  const mm = new Uint8Array(readBuf.getMappedRange());
  const bgra = Buffer.alloc(N * 4);
  for (let y = 0; y < OUTPUT[1]; y++) bgra.set(mm.subarray(y * row, y * row + OUTPUT[0] * 4), y * OUTPUT[0] * 4);
  readBuf.unmap();
  const luma = new Float32Array(N);
  for (let i = 0; i < N; i++) luma[i] = 0.114 * bgra[i * 4] + 0.587 * bgra[i * 4 + 1] + 0.299 * bgra[i * 4 + 2];
  return { bgra, luma };
}
function jpeg(bgra, file) {
  writeFileSync(`${file}.raw`, bgra);
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgra", "-s", `${OUTPUT[0]}x${OUTPUT[1]}`, "-i", `${file}.raw`, "-vf", "scale=1400:-2", "-q:v", "3", file]);
  unlinkSync(`${file}.raw`);
}

mkdirSync(OUT, { recursive: true });
const results = [];
try {
  jf.setView("forest");
  jf.setCoreSwitches(sets);
  // --resolve "sharpen=0,landCap=1": the resolve's own settings (frame.js state.resolve).
  const resolve = Object.fromEntries(opt("resolve", "").split(",").filter(Boolean).map((kv) => { const [k, v] = kv.split("="); return [k, Number(v)]; }));
  if (Object.keys(resolve).length) jf.setResolve(resolve);
  // --variants base,nosharpen,...: every shot again with one suspect switched off.
  let resolveDefault = null;
const VARIANTS = {
    base: {}, nosharpen: { resolve: { sharpen: 0 } }, noblend: { resolve: { landCap: 1 } }, full: { share: 1 },
    nowind: { set: { wind: false } }, nojitter: { set: { jitter: false } }, noturn: { set: { ditherTurn: false } },
    nocutmip: { set: { cutoutMip: false } }, noshootdata: { set: { shootData: false } }, nolod: { set: { lod: false } }, nocap: { set: { capNear: false } }, notrans: { set: { leafTrans: false } }, gamma2: { resolve: { gamma: 2 } }, clipkeep: { resolve: { clipCut: 1 } },
  };
  const runs = [];
  for (const v of opt("variants", "").split(",").filter(Boolean)) for (const name of opt("only", "grass-0.6,shore-1.5,forest-2").split(",")) runs.push([v, name]);
  if (!runs.length) for (const name of opt("only", "grass-0.6,shore-1.5,forest-2").split(",")) runs.push([null, name]);
  for (const [variant, name] of runs) {
    let label = labelBase;
    if (variant) {
      resolveDefault ??= { ...jf.resolveSettings };
      const v = VARIANTS[variant];
      label = `${labelBase}-${variant}`;
      jf.setCoreSwitches({ ...sets, ...(v.set ?? {}) });
      jf.setResolve({ ...resolveDefault, ...resolve, ...(v.resolve ?? {}) });
      jf.setPixelShare(v.share ?? Number(opt("share", 0.5)));
    }
    // grass-<d>: turf ahead of the shore view; fgrass-<d>: of the forest
    // view; view-<name>: that view's own camera (distant plants).
    const dt = mode === "still" ? 0 : 1 / 30;
    let cam;
    const vm = /^view-(\w+)$/.exec(name);
    if (vm) {
      const v = views[vm[1]];
      const az = v.azimuth + Math.PI / 4, right = [Math.cos(az), -Math.sin(az)];
      cam = (k) => {
        const s = mode === "walk" ? (k - (frames + 20) / 2) * speed / 30 : 0;
        const turn = mode === "turn" ? (k - (frames + 20) / 2) * turnRate / 30 : 0;
        const ex = v.eye[0] + right[0] * s, ez = v.eye[2] + right[1] * s, cx = ex + Math.sin(az) * 3, cz = ez + Math.cos(az) * 3;
        return { eye: [ex, v.eye[1], ez], cat: v.cat ?? [cx, groundHeight(cx, cz), cz], azimuth: v.azimuth + turn, pitch: v.pitch, yaw: v.yaw, elevation: v.elevation, distance: v.distance, minutes: Number(opt("minutes", v.minutes)), weather: opt("weather", v.weather) };
      };
    } else {
      const m = /^(forest|shore|grass|fgrass|cushion|sand)-([\d.]+)$/.exec(name);
      const view = m[1] === "grass" ? "shore" : m[1] === "fgrass" || SUBJECTS[m[1]] ? "forest" : m[1];
      const kind = { forest: "shoots", shore: "shrubs", grass: "turf", fgrass: "turf", cushion: "cushion", sand: "sand" }[m[1]], d = Number(m[2]);
      // walk: across the line of sight; dolly: toward the plant, ending at d; turn: the camera pans.
      const slide = (k) => (mode === "walk" ? (k - (frames + 20) / 2) * speed / 30 : 0);
      const back = (k) => (mode === "dolly" ? (frames + 20 - k) * speed / 30 : 0);
      // cat: the camera holds still and the cat walks across through the plant.
      const along = (k) => (mode === "cat" ? -1.4 + Math.max(0, k - 16) * speed / 30 : null);
      cam = (k) => {
        const c = camera(view, kind, d + back(k), slide(k), along(k));
        if (mode === "turn") c.azimuth += (k - (frames + 20) / 2) * turnRate / 30;
        return c;
      };
    }
    jf.setFreeCamera(cam(0));
    jf.resetHistory();
    jf.requestShadowRefresh();
    jf.time = 100;
    for (let i = 0; i < 20; i++) {
      jf.setFreeCamera(cam(i));
      jf.render(dt, { targetView: canvasView });
    }
    const shots = [];
    const heat = new Uint16Array(N);
    const bands = [0, 0, 0];
    let diff = 0, flash = 0, bright = 0, reproj = 0, last = null;
    for (let k = 0; k < frames; k++) {
      jf.setFreeCamera(cam(20 + k));
      jf.render(dt, { targetView: canvasView });
      await device.queue.onSubmittedWorkDone();
      const g = await grab();
      g.mv = await grabMotion();
      if (k < save) jpeg(g.bgra, join(OUT, `${name}-${label}-${k}.jpg`));
      shots.push(g);
      if (shots.length > 3) shots.shift();
      if (shots.length >= 2) { const a = shots[shots.length - 2].luma, b = shots[shots.length - 1].luma; let s = 0; for (let i = 0; i < N; i += 7) s += Math.abs(a[i] - b[i]); diff += s / (N / 7); }
      if (shots.length === 3) {
        const f = flashes(shots[0].luma, shots[1].luma, shots[2].luma, OUTPUT, shots[1].mv);
        flash += f.flash; bright += f.bright; reproj += f.err; last = { f, frame: shots[1] };
        for (let i = 0; i < N; i++) if (f.mask[i]) { heat[i]++; bands[Math.min(2, Math.floor((i / OUTPUT[0]) / OUTPUT[1] * 3))]++; }
      }
    }
    const per = (x, of = N) => Math.round((x / Math.max(1, frames - 2)) / of * 1e6);
    // Bands: the top, middle and bottom thirds of the picture (far, mid, near in a ground-level view).
    const r = { shot: name, label, variant, meanDiff: +(diff / (frames - 1)).toFixed(2), reprojErr: +(reproj / Math.max(1, frames - 2)).toFixed(2), flashPpm: per(flash), whitePpm: per(bright), thirds: bands.map((b) => per(b, N / 3)) };
    results.push(r);
    console.log(JSON.stringify(r), errors.length ? `${errors.length} GPU errors: ${errors.splice(0).join(" | ").slice(0, 300)}` : "ok");
    if (last) {
      // Heat: the frame dimmed, every pixel that flashed in the burst red, brighter the more often.
      const img = Buffer.from(last.frame.bgra);
      for (let i = 0; i < N; i++) {
        for (let c = 0; c < 3; c++) img[i * 4 + c] = img[i * 4 + c] * 0.45;
        if (heat[i]) { const h = Math.min(1, 0.35 + heat[i] / 4); img[i * 4] = 40 * (1 - h); img[i * 4 + 1] = 40 * (1 - h); img[i * 4 + 2] = 255 * h; }
      }
      jpeg(img, join(OUT, `${name}-${label}-heat.jpg`));
    }
  }
} finally {
  jf.dispose();
  stars.dispose();
  canvas.destroy();
  readBuf.destroy();
  motionBuf?.destroy();
  gpu.dispose();
}
writeFileSync(join(OUT, `flicker-${labelBase}.json`), JSON.stringify(results, null, 1));
