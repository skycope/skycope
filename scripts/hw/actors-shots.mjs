// Pictures of the cat in the joined frame, and its cost by removal.
//
//   node scripts/hw/actors-shots.mjs shots --out <dir> [--only name,name] [--frames 16]
//   node scripts/hw/actors-shots.mjs drive --out <dir>   (the walked cat, as joined.html)
//   node scripts/hw/actors-shots.mjs traces --out <dir>  (prints, kicked sand, splashes, whiskers)
//   node scripts/hw/actors-shots.mjs bench [--rounds 4] [--frames 24] [--views shore,forest,seaback]
//
// Shots: named cameras round the cat at the core's cat-follow views (from
// behind, the side, close up; dry, wet, swimming, behind a bush). The cat
// is posed by the game's walker and cat.js; "wet" soaks the coat (catWet
// is cat.js's own, from rain), "swim" puts the cat in the sea.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, unlinkSync } from "node:fs";
import * as vg from "vgpu/node";
import { createJoinedFrame } from "../../src/joined/frame.js";
import { loadJoinedShaders, createStarsNode } from "../../src/joined/shaders-node.js";
import { groundHeight, shoreDistance, ISLAND, islandPoint } from "../../src/terrain.js"; // traces:

const args = process.argv.slice(2);
const mode = args[0] ?? "shots";
const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
const OUTPUT = [Number(opt("w", 1762)), Number(opt("h", 1101))];
const frames = Number(opt("frames", 16));

// A camera looking at the view's cat: dist metres away at `side` radians
// round from behind (0 behind, pi/2 its left), elev radians up.
function around(view, dist, elev, side, lift = 0.2) {
  const [cx, cy, cz] = view.cat;
  const h = view.yaw + side;
  // The sea draws nothing for an eye at or below 0.2 m (sea-surface*.wgsl
  // discard eye.y <= 0.2): a swimming cat's low camera would see only the
  // sand below. Keep every eye clear of that.
  const ex = cx - Math.sin(h) * dist, ez = cz - Math.cos(h) * dist, ey = Math.max(cy + lift + dist * Math.sin(elev), 0.45);
  const dx = cx - ex, dz = cz - ez;
  return { cat: view.cat, eye: [ex, ey, ez], azimuth: Math.atan2(dx, dz) - Math.PI / 4, pitch: Math.atan2(cy + lift - ey, Math.hypot(dx, dz)) };
}

// cam(cat): cat = { cat: [x, y, z], yaw } where the walker has it now.
const SHOTS = {
  "shore": { view: "shore" },
  "forest": { view: "forest" },
  "seaback": { view: "seaback" },
  "behind": { view: "shore", cam: (v) => around(v, 1.3, 0.3, 0) },
  "side": { view: "shore", cam: (v) => around(v, 1.1, 0.12, Math.PI / 2, 0.15) },
  "close": { view: "shore", cam: (v) => around(v, 0.6, 0.08, Math.PI * 0.8, 0.27) },
  "wet": { view: "shore", cam: (v) => around(v, 1.1, 0.12, Math.PI / 2, 0.15), wet: 1 },
  "swim": { view: "seaback", swim: true, settle: 150, cam: (v) => around(v, 1.4, 0.2, Math.PI * 0.85, 0.05) },
  "swim-behind": { view: "seaback", swim: true, settle: 150, cam: (v) => around(v, 2.6, 0.12, 0, 0.1) },
  // Behind a tall plant (0.93 m, at 71.05, 48.08) beside the forest cat.
  "bush": { view: "forest", cam: (v) => {
    const f = [71.05, 48.08], d = [f[0] - v.cat[0], f[1] - v.cat[2]], l = Math.hypot(d[0], d[1]);
    const eye = [f[0] + d[0] / l * 1.3, groundHeight(f[0] + d[0] / l * 1.3, f[1] + d[1] / l * 1.3) + 0.5, f[1] + d[1] / l * 1.3];
    const dx = v.cat[0] - eye[0], dz = v.cat[2] - eye[2];
    return { cat: v.cat, eye, azimuth: Math.atan2(dx, dz) - Math.PI / 4, pitch: Math.atan2(v.cat[1] + 0.15 - eye[1], Math.hypot(dx, dz)) };
  } },
  "forest-side": { view: "forest", cam: (v) => around(v, 1.2, 0.15, Math.PI / 2, 0.15) },
};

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
const drain = () => device.queue.onSubmittedWorkDone();
const report = (label) => { if (errors.length) { console.log(`${label}: GPU errors`); for (const e of errors.splice(0)) console.log("  ", e.slice(0, 300)); } };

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

function setup(shot) {
  jf.setView(shot.view);
  const view = jf.views[shot.view];
  const actor = jf.catActor;
  actor.state.hold = !!shot.swim;
  // Out in the sea ahead of the view's cat; the walker floats it.
  if (shot.swim) actor.place(view.cat[0] + Math.sin(view.yaw) * 3, view.cat[2] + Math.cos(view.yaw) * 3, view.yaw);
  actor.state.forceWet = shot.wet ?? null;
  actor.state.shells = !args.includes("--noshells");
  actor.state.ghost = !args.includes("--noghost");
}
// (Swimming, the walker's y is the seabed: aim from the water's surface.)
const catNow = () => { const c = jf.catActor.walker.cat; return { cat: [c.x, Math.max(c.y, Number.isFinite(c.waterY) ? c.waterY : -Infinity), c.z], yaw: c.heading }; };

try {
  if (mode === "shots") {
    const out = opt("out", ".");
    mkdirSync(out, { recursive: true });
    const names = opt("only", Object.keys(SHOTS).join(",")).split(",");
    for (const name of names) {
      const shot = SHOTS[name];
      setup(shot);
      for (let i = 0; i < (shot.settle ?? frames); i++) jf.render(1 / 60, { targetView: canvasView });
      if (shot.cam) {
        jf.setFreeCamera(shot.cam(catNow()));
        for (let i = 0; i < 12; i++) jf.render(1 / 60, { targetView: canvasView });
      }
      await drain();
      await savePng(`${out}/${name}.png`);
      const p = jf.catActor.walker.cat;
      console.log(name, `swim ${p.swim?.toFixed?.(2)} wade ${p.wade?.toFixed?.(2)} y ${p.y.toFixed(2)} mesh ${jf.catActor.state.bodyMesh} baked ${jf.catActor.state.baked} shells ${jf.catActor.state.shellCount}`);
      report(name);
    }
  } else if (mode === "drive") {
    // joined.html's default: the game's walker drives the cat and its follow
    // camera frames it. A short script of keys, a picture after each.
    const out = opt("out", ".");
    mkdirSync(out, { recursive: true });
    const STEPS = [
      ["shore-walk", "shore", { move: [0, 1] }, 1.5],
      ["shore-run", null, { move: [0.5, 1], run: true }, 1.5],
      ["shore-jump", null, { move: [0, 1], run: true, jump: true }, 0.25],
      ["shore-turned", null, { move: [0, 0], orbit: [1.6, 0.1] }, 1.2],
      ["sea-swim", "seaback", { move: [0, -1] }, 3],
      ["forest-walk", "forest", { move: [-0.3, 1] }, 2],
    ];
    jf.driven = true;
    for (const k of opt("off", "").split(",").filter(Boolean)) jf[k] = false; // e.g. plantPush,catWake
    for (const [name, view, keys, seconds] of STEPS) {
      if (view) jf.setView(view);
      if (keys.orbit) jf.catActor.walker.orbit(...keys.orbit);
      const n = Math.round(seconds * 60);
      for (let i = 0; i < n; i++) {
        jf.catInput = { move: keys.move, run: !!keys.run, jump: !!keys.jump && i === 0 };
        jf.render(1 / 60, { targetView: canvasView });
      }
      await drain();
      await savePng(`${out}/${name}.png`);
      const c = jf.catActor.walker.cat;
      console.log(name, `at ${c.x.toFixed(1)}, ${c.z.toFixed(1)} speed ${c.speed.toFixed(2)} air ${c.air.toFixed(2)} swim ${c.swim.toFixed(2)} mesh ${jf.catActor.state.bodyMesh}`);
      report(name);
    }
  } else if (mode === "traces") {
    // traces: dry-sand walk (prints), wet-edge run (wet prints + splashes),
    // jump landing (kicked sand + landing prints), wet shake (flying drops + whiskers).
    const out = opt("out", ".");
    mkdirSync(out, { recursive: true });
    jf.driven = true;
    for (const k of opt("off", "").split(",").filter(Boolean)) jf[k] = false;
    const step = (input, n = 1) => {
      for (let i = 0; i < n; i++) {
        jf.catInput = input;
        jf.render(1 / 60, { targetView: canvasView });
      }
    };
    const save = async (name) => {
      await drain();
      await savePng(`${out}/${name}.png`);
      const c = jf.catActor.walker.cat;
      const ts = jf.catTraces?.state;
      console.log(name, `at ${c.x.toFixed(2)}, ${c.z.toFixed(2)} inland ${shoreDistance(c.x, c.z).toFixed(2)} speed ${c.speed.toFixed(2)} shake ${c.shake.toFixed(2)} prints ${ts?.activePrints ?? 0} dust ${ts?.activeDust ?? 0} splash ${ts?.activeSplash ?? 0} whiskers ${ts?.activeWhiskers ?? 0}`);
      report(name);
    };
    const shore = jf.views.shore;
    const yaw = shore.yaw;
    // Direction seaward perpendicular to `along` (facing downslope toward shoreDistance = 0).
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const seaDir = shoreDistance(shore.cat[0] + rx, shore.cat[2] + rz) < shoreDistance(shore.cat[0] - rx, shore.cat[2] - rz) ? 1 : -1;

    // 1. Walk over dry sand (inland ~3 m): paw prints behind the cat.
    jf.setView("shore");
    jf.catActor.place(shore.cat[0], shore.cat[2], yaw, { yaw, elevation: 0.3, distance: 2.0 });
    step({ move: [0, 1], run: false, jump: false }, 135);
    await save("dry-walk");

    // 2. Run along the open wet edge (inland ~0.8 m, clear of boulders): wet prints and shallow splashes.
    let wx = shore.cat[0], wz = shore.cat[2];
    for (let s = 0; s < 40 && shoreDistance(wx, wz) > 0.85; s++) { wx += rx * seaDir * 0.15; wz += rz * seaDir * 0.15; }
    for (let s = 0; s < 30 && jf.catActor.walker.surface(wx, wz) > groundHeight(wx, wz) + 0.02; s++) {
      wx -= Math.sin(yaw) * 0.4; wz -= Math.cos(yaw) * 0.4;
    }
    const wetYaw = yaw + Math.PI;
    jf.catActor.place(wx, wz, wetYaw, { yaw: wetYaw, elevation: 0.24, distance: 2.2 });
    step({ move: [-0.14 * seaDir, 1], run: true, jump: false }, 105);
    await save("wet-run");

    // 3. Land a jump on dry sand: kicked-up sand cloud and landing prints.
    jf.catActor.place(shore.cat[0], shore.cat[2], yaw, { yaw, elevation: 0.24, distance: 2.0 });
    step({ move: [0, 1], run: true, jump: false }, 36);
    step({ move: [0, 1], run: true, jump: true }, 1);
    let wasAir = false;
    for (let i = 0; i < 120; i++) {
      step({ move: [0, 1], run: true, jump: false }, 1);
      const air = jf.catActor.walker.cat.air;
      if (air > 0.02) wasAir = true;
      if (wasAir && air === 0) break;
    }
    step({ move: [0, 0], run: false, jump: false }, 5);
    await save("jump-land");

    // 4. Wade into the sea, climb out onto sand, and shake off water.
    const shoreTheta = Math.atan2(shore.cat[2] - ISLAND.z, shore.cat[0] - ISLAND.x);
    let shakeTheta = shoreTheta;
    for (let k = 0; k < 20; k++) {
      const t = shoreTheta + k * 0.04;
      let ok = true;
      for (let inl = -2.5; inl <= 2.5; inl += 0.5) {
        const pt = islandPoint(t, inl);
        if (jf.catActor.walker.surface(pt.x, pt.z) > groundHeight(pt.x, pt.z) + 0.02) { ok = false; break; }
      }
      if (ok) { shakeTheta = t; break; }
    }
    const seaPt = islandPoint(shakeTheta, -1.5);
    const outSeaYaw = Math.atan2(ISLAND.x - seaPt.x, ISLAND.z - seaPt.z);
    jf.catActor.place(seaPt.x, seaPt.z, outSeaYaw, { yaw: outSeaYaw, elevation: 0.2, distance: 1.8 });
    step({ move: [0, 0], run: false, jump: false }, 20);
    for (let i = 0; i < 720; i++) {
      const ashore = shoreDistance(jf.catActor.walker.cat.x, jf.catActor.walker.cat.z) > 2.2;
      step({ move: [0, ashore ? 0 : 1], run: false, jump: false }, 1);
      if (jf.catActor.walker.cat.shake >= 0.35) break;
    }
    await save("shake");
  } else if (mode === "bench") {
    const viewNames = opt("views", "shore,forest,seaback").split(",");
    // The cat's CPU share: its update (walker, cat.js, uniforms) and encode.
    let cpu = 0, cpuFrames = 0;
    for (const k of ["update", "encode", "encodeGhost"]) {
      const f = jf.catActor[k];
      jf.catActor[k] = (...a) => { const t = performance.now(); try { return f(...a); } finally { cpu += performance.now() - t; } };
    }
    const rounds = Number(opt("rounds", 4));
    const res = {};
    for (let r = 0; r < rounds; r++) {
      for (const v of viewNames) for (const on of [true, false]) {
        jf.setView(v);
        jf.setPart("actors", on);
        for (let i = 0; i < 6; i++) jf.render(1 / 60, { targetView: canvasView });
        await drain();
        const t0 = performance.now();
        for (let i = 0; i < frames; i++) { jf.render(1 / 60, { targetView: canvasView }); await drain(); }
        const ms = (performance.now() - t0) / frames;
        (res[`${v} ${on ? "with" : "without"}`] ??= []).push(ms);
        if (on) cpuFrames += frames + 6;
      }
    }
    const med = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];
    for (const v of viewNames) {
      const a = med(res[`${v} with`]), b = med(res[`${v} without`]);
      console.log(`${v}: with ${a.toFixed(3)} ms, without ${b.toFixed(3)} ms, cat ${(a - b).toFixed(3)} ms`);
    }
    console.log(`cat CPU (update + encode): ${(cpu / cpuFrames).toFixed(3)} ms a frame`);
    report("bench");
  }
} finally {
  // Everything let go, or Node stays alive on the GPU (and holds gpu.sh's lock).
  jf.dispose();
  stars.dispose();
  canvas.destroy();
  readBuf.destroy();
  gpu.dispose();
}
