// Water touching things, in pictures: the cat running into the shallows and
// landing in water, a wave front hitting a wading cat, swimming from above and
// behind, a swell bursting on a boulder (calm, storm, low sun) as a run of
// frames, and the boat view. Any jf switch can be turned off for a pair.
//
//   node scripts/hw/splash-shots.mjs --out <dir> [--only run-in,rock-calm] [--off spraySheets,catWaveFoam]
//        [--set name=value] [--share 0.5] [--tree <root>]
//
// Each scene writes <scene>-<k>.png; the clock and placements are fixed, so
// two runs (switch on, switch off) draw the same instants.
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
const { groundHeight, shoreDistance, ISLAND, islandPoint } = await import(`${R}src/terrain.js`);
const { evaluateLighting } = await import(`${R}src/core/lighting.js`);
const { rockSwellHit } = await import(`${R}src/joined/spray.js`);
const { buildIslandCoreData } = await import(`${R}src/core/pack.js`).catch(() => ({}));

const OUTPUT = [Number(opt("w", 1762)), Number(opt("h", 1101))];
const out = opt("out", ".");
mkdirSync(out, { recursive: true });

const gpu = await vg.init();
const device = gpu.gpu;
const errors = [];
gpu.onError((e) => { if (errors.length < 20) errors.push(String(e?.message ?? e)); });
const jf = createJoinedFrame(vg, gpu, { shaders: await loadJoinedShaders(), stars: await createStarsNode(device), output: OUTPUT, canvasFormat: "bgra8unorm", pixelShare: Number(opt("share", 0.5)) });
for (const k of opt("off", "").split(",").filter(Boolean)) jf[k] = false;
for (const kv of args.flatMap((a, i) => (a === "--set" ? [args[i + 1]] : []))) {
  const [k, v] = kv.split("=");
  jf[k] = v === "true" ? true : v === "false" ? false : Number(v);
}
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
  const file = `${out}/${name}.png`;
  writeFileSync(`${file}.raw`, o);
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgra", "-s", `${OUTPUT[0]}x${OUTPUT[1]}`, "-i", `${file}.raw`, file]);
  unlinkSync(`${file}.raw`);
  if (errors.length) { console.log(`${name}: GPU errors`); for (const x of errors.splice(0)) console.log("  ", x.slice(0, 300)); }
}

// A camera dist metres from a point, `heading` the way it looks (coast x,z).
function lookAt(target, eye, extra = {}) {
  const dx = target[0] - eye[0], dz = target[2] - eye[2];
  return { cat: target.slice(), eye, azimuth: Math.atan2(dx, dz) - Math.PI / 4, pitch: Math.atan2(target[1] - eye[1], Math.hypot(dx, dz)), ...extra };
}
function around(c, dist, elev, side, lift = 0.15, extra = {}) {
  const h = c.yaw + side;
  const ey = Math.max(c.y + lift + dist * Math.sin(elev), 0.45); // the sea draws nothing for an eye at or below 0.2 m
  const eye = [c.x - Math.sin(h) * dist * Math.cos(elev), ey, c.z - Math.cos(h) * dist * Math.cos(elev)];
  return lookAt([c.x, c.y + lift, c.z], eye, extra);
}
const catNow = () => {
  const c = jf.catActor.walker.cat;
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
const walker = () => jf.catActor.walker;
const isClear = (x, z) => walker().surface(x, z) <= groundHeight(x, z) + 0.02;

// A strip of shore by the shore view's cat, clear of boulders from 2.5 m
// inland to 2.5 m out.
function clearShore(theta0) {
  for (let k = 0; k < 60; k++) {
    for (const sgn of [1, -1]) {
      const t = theta0 + sgn * k * 0.02;
      let ok = true;
      for (let inl = -3; inl <= 3; inl += 0.4) {
        const p = islandPoint(t, inl);
        if (!isClear(p.x, p.z)) { ok = false; break; }
      }
      if (ok) return t;
    }
  }
  return theta0;
}

const SCENES = {
  // Running from wet sand into the shallows, seen from the side and in front.
  async "run-in"() {
    jf.driven = true;
    jf.setView("shore");
    const v = jf.views.shore;
    const theta = clearShore(Math.atan2(v.cat[2] - ISLAND.z, v.cat[0] - ISLAND.x));
    const p = islandPoint(theta, 1.0);
    const seaYaw = Math.atan2(p.x - ISLAND.x, p.z - ISLAND.z);
    jf.catActor.place(p.x, p.z, seaYaw, { yaw: seaYaw, elevation: 0.2, distance: 2 });
    render(30, still);
    // A fixed camera out in the shallows, off to one side of the run.
    const mid = islandPoint(theta, -0.8);
    const front = islandPoint(theta, -3.0);
    const cam = () => lookAt([mid.x, 0.15, mid.z], [front.x + Math.cos(seaYaw) * 1.8, 0.5, front.z - Math.sin(seaYaw) * 1.8]);
    const run = { move: [0, 1], run: true, jump: false };
    let k = 0;
    for (const n of [14, 8, 8, 8, 10, 14]) { render(n, run, cam); await save(`run-in-${k++}`); }
    console.log("run-in inland", shoreDistance(catNow().x, catNow().z).toFixed(2), "y", catNow().y.toFixed(2));
  },
  // Leaping off the sand into the water: the landing.
  async "jump-in"() {
    jf.driven = true;
    jf.setView("shore");
    const v = jf.views.shore;
    const theta = clearShore(Math.atan2(v.cat[2] - ISLAND.z, v.cat[0] - ISLAND.x));
    const p = islandPoint(theta, 1.0);
    const seaYaw = Math.atan2(p.x - ISLAND.x, p.z - ISLAND.z);
    jf.catActor.place(p.x, p.z, seaYaw, { yaw: seaYaw, elevation: 0.2, distance: 2 });
    render(30, still);
    const mid = islandPoint(theta, -0.9);
    const front = islandPoint(theta, -3.2);
    const cam = () => lookAt([mid.x, 0.15, mid.z], [front.x + Math.cos(seaYaw) * 0.8, 0.6, front.z - Math.sin(seaYaw) * 0.8]);
    render(24, { move: [0, 1], run: true, jump: false }, cam);
    render(1, { move: [0, 1], run: true, jump: true }, cam);
    let wasAir = false, i = 0;
    for (; i < 120; i++) {
      render(1, { move: [0, 1], run: true, jump: false }, cam);
      const air = walker().cat.air;
      if (air > 0.02) wasAir = true;
      if (wasAir && air === 0) break;
    }
    let k = 0;
    for (const n of [2, 6, 8, 12, 20]) { render(n, { move: [0, 0.4], run: false, jump: false }, cam); await save(`jump-in-${k++}`); }
    console.log("jump-in landed after", i, "frames; inland", shoreDistance(catNow().x, catNow().z).toFixed(2));
  },
  // Standing in the swash while a wave front arrives (storm swell for a real bore).
  async "wave-hit"() {
    jf.driven = true;
    jf.setView(opt("hitView", "shore"));
    const v = jf.views[opt("hitView", "shore")];
    const theta = clearShore(Math.atan2(v.cat[2] - ISLAND.z, v.cat[0] - ISLAND.x));
    const p = islandPoint(theta, Number(opt("hitInland", 0.2)));
    const landYaw = Math.atan2(ISLAND.x - p.x, ISLAND.z - p.z);
    jf.catActor.place(p.x, p.z, landYaw + 1.2, { yaw: landYaw, elevation: 0.2, distance: 2 });
    const cam = () => around(catNow(), 1.5, 0.22, Math.PI * 0.6, 0.12);
    let last = walker().cat.waveHit, k = 0, t = 0;
    for (; t < 900 && k < 5; t++) {
      render(1, still, cam);
      const h = walker().cat.waveHit;
      if (h > last + 0.05 && k === 0) {
        console.log("wave-hit at frame", t, "strength", h.toFixed(2));
        await save(`wave-hit-${k++}`);
        for (const n of [6, 9, 12, 18]) { render(n, still, cam); await save(`wave-hit-${k++}`); }
      }
      last = h;
    }
    if (k === 0) { console.log("wave-hit: none in 15 s"); await save("wave-hit-none"); }
  },
  // Swimming slowly, from above and from behind.
  async swim() {
    jf.driven = true;
    jf.setView("seaback");
    const v = jf.views.seaback;
    // Along the shore (straight out it stops at the swim limit).
    const along = v.yaw + Math.PI / 2;
    jf.catActor.place(v.cat[0] + Math.sin(v.yaw) * 4, v.cat[2] + Math.cos(v.yaw) * 4, along, { yaw: along, elevation: 0.2, distance: 2 });
    render(150, still);
    const go = { move: [0, 1], run: false, jump: false };
    if (opt("noRide", "") === "1") walker().ride = null;
    const c0 = catNow();
    render(90, go);
    const c1 = catNow();
    console.log("swim moved", Math.hypot(c1.x - c0.x, c1.z - c0.z).toFixed(2), "m in 1.5 s; wake speed", jf.catActor.wake.pack()?.[4]?.toFixed(2));
    render(20, go, () => around(catNow(), 1.3, 1.05, 0.5, 0.0));
    await save("swim-above");
    render(20, go, () => around(catNow(), 2.2, 0.16, 0, 0.05));
    await save("swim-behind");
    render(20, go, () => around(catNow(), 1.4, 0.25, Math.PI * 0.85, 0.05));
    await save("swim-front");
    console.log("swim", walker().cat.swim.toFixed(2), "speed", Math.hypot(walker().cat.vx ?? 0, walker().cat.vz ?? 0).toFixed(2), walker().cat.speed?.toFixed?.(2));
  },
  // A swell bursting on a boulder: a run of frames, calm, storm and against a low sun.
  async rocks() {
    jf.driven = false;
    const rocks = jf.packed?.surfRocks ?? [];
    const v = jf.views.shore;
    const pick = (score) => rocks.reduce((b, r) => (score(r) > score(b) ? r : b), rocks[0]);
    // A boulder standing in the surf near the shore view, side on.
    const wet = (r) => (r.inland < -0.3 && r.inland > -4 ? 0 : -50) + (r.r > 0.5 && r.r < 1.8 ? 0 : -20);
    const near = pick((r) => wet(r) - Math.hypot(r.x - v.cat[0], r.z - v.cat[2]) * 0.3);
    const side = (r, minutes, weather) => {
      const sw = r.seaward, pp = [-sw[1], sw[0]], d = r.r + Number(opt("rockDist", 8));
      const eye = [r.x + pp[0] * d - sw[0] * 1.2, 1.7, r.z + pp[1] * d - sw[1] * 1.2];
      return () => lookAt([r.x + sw[0] * r.r * 0.8, 0.55, r.z + sw[1] * r.r * 0.8], eye, { minutes, weather });
    };
    // Low sun: a low boulder whose sea lies toward the evening sun, looking into it.
    const sunMin = Number(opt("sunMinutes", 1165));
    const L = evaluateLighting({ minutes: sunMin, weatherName: "clear" });
    const sun = [L.sunWorld[0], -L.sunWorld[2]];
    const sl = Math.hypot(sun[0], sun[1]) || 1;
    const west = pick((r) => wet(r) + 3 * (r.seaward[0] * sun[0] + r.seaward[1] * sun[1]) / sl - (r.top > 1 ? 3 : 0));
    const into = (r, minutes, weather) => {
      const sw = r.seaward, pp = [-sw[1], sw[0]], d = r.r + Number(opt("rockDist", 8));
      const eye = [r.x - sw[0] * d + pp[0] * 1.2, 0.9, r.z - sw[1] * d + pp[1] * 1.2];
      return () => lookAt([r.x + sw[0] * r.r, 0.6, r.z + sw[1] * r.r], eye, { minutes, weather });
    };
    // Looking into the low sun through the boulder's spray.
    const intoSun = (r, minutes, weather) => {
      const d = r.r + Number(opt("sunDist", 5));
      const sx = sun[0] / sl, sz = sun[1] / sl;
      const eye = [r.x - sx * d, 1.0, r.z - sz * d];
      return () => lookAt([r.x + r.seaward[0] * r.r * 0.8, 0.75, r.z + r.seaward[1] * r.r * 0.8], eye, { minutes, weather });
    };
    const runs = [
      ["rock-calm", "shore", near, side(near, v.minutes, v.weather), v.minutes, v.weather],
      ["rock-storm", "storm", near, side(near, jf.views.storm.minutes, "storm"), jf.views.storm.minutes, "storm"],
      ["rock-lowsun", "shore", near, intoSun(near, sunMin, "clear"), sunMin, "clear"],
    ];
    for (const [name, view, r, cam, minutes, weather] of runs) {
      if (!r) { console.log(name, "no rock"); continue; }
      jf.setView(view);
      // Start the run just before this boulder's next swell hit.
      const sw = evaluateLighting({ minutes, weatherName: weather, seed: 1847 }).swell;
      let T = jf.time, hit = rockSwellHit(r, T, sw).time;
      for (let i = 0; i < 80 && !(hit > jf.time + 1); i++) { T += 0.5; hit = rockSwellHit(r, T, sw).time; }
      jf.time = hit - 0.35 - 20 / 60;
      render(20, null, cam);
      for (let k = 0; k < Number(opt("rockFrames", 24)); k++) { render(6, null, cam); await save(`${name}-${String(k).padStart(2, "0")}`); }
      console.log(name, "rock", r.x.toFixed(1), r.z.toFixed(1), "r", r.r.toFixed(2), "top", r.top?.toFixed?.(2), "inland", r.inland.toFixed(2));
    }
  },
  // The boat view under way, and closer.
  async boat() {
    jf.driven = false;
    jf.setFreeCamera(null);
    jf.setView("boat");
    for (let k = 0; k < 8; k++) { render(15); await save(`boat-${k}`); }
    const b = jf.boatWaveDriver?.boat;
    if (b) {
      const cam = () => {
        const fx = Math.sin(b.heading), fz = Math.cos(b.heading);
        return lookAt([b.x + fx * 0.8, 0.2, b.z + fz * 0.8], [b.x + fx * 4 + fz * 2.5, 1.6, b.z + fz * 4 - fx * 2.5]);
      };
      for (let k = 0; k < 6; k++) { render(15, null, cam); await save(`boat-close-${k}`); }
      console.log("boat at", b.x.toFixed(1), b.z.toFixed(1), "u", b.u.toFixed(2), "curl", b.bowCurl.toFixed(2), "beam", b.beamFoam.toFixed(2), "slapAge", b.bowSlapAge.toFixed(2));
    }
    jf.setFreeCamera(null);
  },
  // The boat under way in rougher water, side-on from just above the
  // water (bow curl, beam foam, slaps: photos 37-39). --boatWeather.
  async boatfx() {
    jf.driven = false;
    jf.setFreeCamera(null);
    jf.setView("boat");
    const b = jf.boatWaveDriver?.boat;
    if (!b) return;
    const weather = opt("boatWeather", "storm");
    const way = Number(opt("boatWay", 1.4)); // m/s held on it (a rowing pace)
    const cam = () => {
      const fx = Math.sin(b.heading), fz = Math.cos(b.heading);
      if (way > 0) { b.vx = fx * way; b.vz = fz * way; }
      return lookAt([b.x + fx * 0.6, 0.15, b.z + fz * 0.6], [b.x + fx * 3.2 + fz * 3.4, 1.1, b.z + fz * 3.2 - fx * 3.4], { weather });
    };
    const step = Number(opt("boatStep", 12));
    for (let k = 0; k < Number(opt("boatFrames", 8)); k++) {
      render(step, null, cam);
      if (b.bowSlapAge > 0.6 && opt("boatSlapOnly", "") === "1") { k--; if (b.bowSlapAge > 30) break; continue; }
      await save(`boatfx-${k}`);
      console.log("spray", jf.waveEffects?.state.activeSlapSpray, "surfs", jf.waveEffects?.state.activeSurfs);
      console.log("boatfx", k, "u", b.u.toFixed(2), "curl", b.bowCurl.toFixed(2), "beam", b.beamFoam.toFixed(2), "slapAge", b.bowSlapAge.toFixed(2), "chop", b.chop.toFixed(2));
    }
    jf.setFreeCamera(null);
  },
  // Play: the boat at its mooring in the cove, the cat swimming up and
  // boarding it, sailing out (a tap's sailTo) and in rough water side-on,
  // then jumping out. --coveWeather.
  async cove() {
    const life = jf.boatLife;
    if (!life) { console.log("cove: no boat life"); return; }
    jf.driven = true;
    jf.setView("shore");
    const weather = opt("coveWeather", "clear");
    const s = life.ride.state;
    const fx = Math.sin(s.heading), fz = Math.cos(s.heading);
    // Overview from the sand behind the post, and the follow camera.
    const shoreSide = [life.post.x + fx * 4.5 + fz * 2.5, 1.6, life.post.z + fz * 4.5 - fx * 2.5];
    const over = () => lookAt([s.x, s.y + 0.2, s.z], shoreSide, { weather });
    const side = [-fz, fx]; // the hull's starboard (local +x) in coast x, z
    const beam = 0.95;
    const cx = s.x + side[0] * beam, cz = s.z + side[1] * beam;
    const toBoat = Math.atan2(s.x - cx, s.z - cz);
    jf.catActor.place(cx, cz, toBoat, { yaw: toBoat, elevation: 0.25, distance: 2.2 });
    render(40, still, over);
    await save("cove-0");
    console.log("cove moored", life.ride.ride.state, "at", s.x.toFixed(1), s.z.toFixed(1), "post", life.post.x.toFixed(1), life.post.z.toFixed(1), "rope", life.rope.on);
    jf.setFreeCamera(null);
    render(20, still);
    await save("cove-1");
    // Push at it: the cat climbs in.
    render(50, { move: [0, 1], run: false, jump: false });
    console.log("cove board", life.ride.ride.state, "aboard", life.aboard);
    render(30, still);
    await save("cove-2");
    // Sail out to sea (a tap's sailTo), in the follow camera and side-on.
    const r = Math.hypot(s.x - ISLAND.x, s.z - ISLAND.z) || 1;
    const out = (k) => [s.x + ((s.x - ISLAND.x) / r) * k, s.z + ((s.z - ISLAND.z) / r) * k];
    jf.setFreeCamera(null);
    for (let k = 0; k < 3; k++) {
      life.ride.sailTo(...out(12));
      render(60, still);
      await save(`cove-${3 + k}`);
      console.log("cove sail", k, "state", life.ride.ride.state, "u", s.u.toFixed(2), "curl", s.bowCurl.toFixed(2), "offshore", s.offshore?.toFixed(1));
    }
    const sideCam = () => {
      const hx = Math.sin(s.heading), hz = Math.cos(s.heading);
      return lookAt([s.x + hx * 0.6, 0.15, s.z + hz * 0.6], [s.x + hx * 3.2 + hz * 3.4, 1.1, s.z + hz * 3.2 - hx * 3.4], { weather: opt("coveSea", weather) });
    };
    for (let k = 0; k < 3; k++) {
      // Along the shore at its pace.
      const a = Math.atan2(s.z - ISLAND.z, s.x - ISLAND.x) + 0.25;
      life.ride.sailTo(ISLAND.x + Math.cos(a) * r, ISLAND.z + Math.sin(a) * r);
      render(k === 0 ? 150 : 40, { move: [0, 0], run: true, jump: false }, sideCam);
      await save(`cove-${6 + k}`);
      console.log("cove side", k, "u", s.u.toFixed(2), "curl", s.bowCurl.toFixed(2), "beam", s.beamFoam.toFixed(2));
    }
    // From above the stem, looking down at the bow wave (photo 38).
    const topCam = () => {
      const hx = Math.sin(s.heading), hz = Math.cos(s.heading);
      return lookAt([s.x + hx * 2.6, 0.0, s.z + hz * 2.6], [s.x + hx * 1.2 + hz * 0.5, 1.9, s.z + hz * 1.2 - hx * 0.5], { weather: opt("coveSea", weather) });
    };
    render(20, { move: [0, 0], run: true, jump: false }, topCam);
    await save("cove-10");
    jf.setFreeCamera(null);
    // Over the side and back to swimming.
    render(4, { move: [0, 0], run: false, jump: true });
    render(40, still);
    await save("cove-9");
    console.log("cove leave", life.ride.ride.state, "cat in water", !!jf.catActor.walker.cat.swimming);
  },
};

try {
  for (const name of opt("only", Object.keys(SCENES).join(",")).split(",")) {
    jf.setFreeCamera(null);
    await SCENES[name]();
  }
} finally {
  jf.dispose?.();
}
console.log(`errors ${JSON.stringify(errors)}`);
process.exit(0);
