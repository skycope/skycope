// The gifts' wakings, live beside the joined frame: the same keepsake, camera
// and moments (wall seconds into the waking, held with live's
// skycope.waking.freeze), and in-process frame times with the magic idle
// and active. Seed 1847. Every mode but `cams` and `sheet` runs under
// scripts/agents/gpu.sh.
//
//   node scripts/hw/magic-strip.mjs cams  --out <dir>    (cameras: the cat 7 m inland of each keepsake, facing it)
//   node scripts/hw/magic-strip.mjs live  --out <dir>    (needs <dir>/builds/real: detail-survey.mjs build --out <dir>)
//   node scripts/hw/magic-strip.mjs new   --out <dir> [--share 0.5]
//   node scripts/hw/magic-strip.mjs sheet --out <dir>    (one strip per gift: live row over new row)
//   node scripts/hw/magic-strip.mjs time  [--rounds 5] [--frames 60] [--views shore,night]
//
// --gifts home,tideglow,...  --ages 0.8,1.6,3,6  --minutes 1290
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const args = process.argv.slice(2);
const mode = args[0];
const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
const OUT = resolve(opt("out", "."));
const SEED = 1847;
const OUTPUT = [1280, 800];
const GIFTS = opt("gifts", "home,fireflies,tideglow,lamp,seafolk").split(",");
const AGES = opt("ages", "0.8,1.6,3,6").split(",").map(Number);
const MINUTES = Number(opt("minutes", 1290));
const camsFile = join(OUT, "cams.json");
const readJson = (f, d) => (existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : d);
const ISLAND = [58, 70];

async function cams() {
  const { buildIslandCoreData } = await import("../../src/core/pack.js");
  const { createWalker } = await import("../../src/walker.js");
  const { createMagicLife } = await import("../../src/joined/magic-life.js");
  const packed = buildIslandCoreData(SEED, { milkwood: true, grownShoots: true });
  const walker = createWalker(packed.obstacles);
  const life = createMagicLife({ seed: SEED, walker, obstacles: packed.obstacles, lights: packed.props.lights, story: false });
  const out = {};
  for (const gift of GIFTS) {
    const w = life.wakeNow(gift, 1, true);
    if (!w) { console.log(gift, "no source"); continue; }
    // The cat stands 7 m from the source toward the island's middle (on
    // land: walked in until the walker's surface is above the sea), facing it.
    let dx = ISLAND[0] - w.x, dz = ISLAND[1] - w.z;
    const l = Math.hypot(dx, dz) || 1;
    dx /= l; dz /= l;
    let r = 7, x = w.x + dx * r, z = w.z + dz * r;
    while (walker.surface(x, z) < 0.2 && r < 30) { r += 1; x = w.x + dx * r; z = w.z + dz * r; }
    out[gift] = { source: [w.x, w.y, w.z], cat: [x, Math.max(walker.surface(x, z), 0), z], heading: Math.atan2(w.x - x, w.z - z) };
    console.log(gift, JSON.stringify(out[gift]));
  }
  mkdirSync(OUT, { recursive: true });
  writeFileSync(camsFile, JSON.stringify(out, null, 1));
}

async function live() {
  const { launch, openTab, installProbe, pageKit, sleep } = await import("./lib.mjs");
  const set = readJson(camsFile, {});
  mkdirSync(join(OUT, "live"), { recursive: true });
  const server = spawn(process.execPath, [join(ROOT, "scripts/hw/serve.mjs"), "5412", join(OUT, "builds/real"), join(OUT, "builds")], { stdio: "ignore" });
  process.once("exit", () => { try { server.kill("SIGKILL"); } catch {} });
  await sleep(600);
  const b = await launch({ cdp: 9562, profile: join(OUT, "profile"), width: 1280, height: 800 });
  try {
    const t = await openTab(b, { width: 1280, height: 800, dpr: 1, init: `() => { ${installProbe.toString()}; installProbe({ hooks: false }); }` });
    await t.activate();
    await t.navigate(`http://127.0.0.1:5412/real/?perf&seed=${SEED}&weather=clear&minutes=${MINUTES}`);
    await t.waitFor("!!(window.skycope && skycope.revealedAt !== undefined)", 900, 100);
    await sleep(4000);
    await t.evaluate(`(${pageKit})(); skycope.budget.pin(0);
      const st = document.createElement("style");
      st.textContent = "html *{visibility:hidden!important} #sky,#landscape,.vignette{visibility:visible!important}";
      document.head.append(st); true`);
    for (const gift of GIFTS) {
      const c = set[gift];
      if (!c) continue;
      for (const age of AGES) {
        await t.evaluate(`__kit.resume(); __kit.time(${MINUTES}); __kit.place(${c.cat[0]}, ${c.cat[2]}, ${c.heading}, 0.3, 4.2); ${gift === "home" ? "skycope.magic.wake('home', { quiet: true }); skycope.magic.waking = null;" : `skycope.waking.freeze(${JSON.stringify(gift)}, ${age});`} true`);
        await sleep(1800);
        await t.evaluate("await __kit.pause(); __kit.step(6); true");
        const shot = await t.send("Page.captureScreenshot", { format: "png" });
        const png = join(OUT, "live", `${gift}-${age}.png`);
        writeFileSync(png, Buffer.from(shot.result.data, "base64"));
        execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", png, "-vf", `scale=${OUTPUT[0]}:${OUTPUT[1]}:flags=area`, "-q:v", "4", join(OUT, "live", `${gift}-${age}.jpg`)]);
        unlinkSync(png);
        const cam = JSON.parse(await t.evaluate(`JSON.stringify((() => { const c = skycope.walker.camera, k = skycope.walker.cat; return { eye: [c.x, c.y, c.z], azimuth: c.azimuth, pitch: c.pitch, cat: [k.x, k.y, k.z], heading: k.heading }; })())`));
        set[gift].live = cam;
        console.log(gift, age, JSON.stringify(cam));
      }
    }
    writeFileSync(camsFile, JSON.stringify(set, null, 1));
    if (t.errors.length) console.log("page errors", JSON.stringify(t.errors.slice(0, 5)));
  } finally {
    await b.close();
    server.kill("SIGKILL");
  }
}

async function frameKit() {
  const vg = await import("vgpu/node");
  const { createJoinedFrame } = await import("../../src/joined/frame.js");
  const { loadJoinedShaders, createStarsNode } = await import("../../src/joined/shaders-node.js");
  const gpu = await vg.init();
  const device = gpu.gpu;
  const errors = [];
  gpu.onError((e) => { if (errors.length < 20) errors.push(String(e?.message ?? e)); });
  const jf = createJoinedFrame(vg, gpu, { shaders: await loadJoinedShaders(), stars: await createStarsNode(device), output: OUTPUT, canvasFormat: "bgra8unorm", pixelShare: Number(opt("share", 0.5)) });
  const TU = globalThis.GPUTextureUsage;
  const canvas = device.createTexture({ size: OUTPUT, format: "bgra8unorm", usage: TU.RENDER_ATTACHMENT | TU.COPY_SRC });
  const view = canvas.createView();
  const row = Math.ceil((OUTPUT[0] * 4) / 256) * 256;
  const readBuf = device.createBuffer({ size: row * OUTPUT[1], usage: globalThis.GPUBufferUsage.MAP_READ | globalThis.GPUBufferUsage.COPY_DST });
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
    execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgra", "-s", `${OUTPUT[0]}x${OUTPUT[1]}`, "-i", `${file}.raw`, "-q:v", "4", file]);
    unlinkSync(`${file}.raw`);
  }
  const drain = () => device.queue.onSubmittedWorkDone();
  const report = (label) => { if (errors.length) { console.log(`${label}: GPU errors`); for (const e of errors.splice(0)) console.log("  ", e.slice(0, 400)); } };
  return { jf, view, save, drain, report, device };
}

async function renderNew() {
  const set = readJson(camsFile, {});
  const { jf, view, save, drain, report } = await frameKit();
  const dir = join(OUT, "new");
  mkdirSync(dir, { recursive: true });
  for (const gift of GIFTS) {
    const c = set[gift];
    if (!c?.live) continue;
    const cam = c.live;
    jf.setFreeCamera({ eye: cam.eye, azimuth: cam.azimuth, pitch: cam.pitch, cat: cam.cat, yaw: cam.heading, minutes: MINUTES, weather: "clear" });
    for (const age of AGES) {
      if (gift === "home") { jf.magicLife.waking.clear(); jf.magicLife.magic.wake("home", { quiet: true }); }
      else jf.magicLife.wakeNow(gift, age, true);
      for (let i = 0; i < 40; i++) jf.render(1 / 60, { targetView: view });
      await drain();
      await save(join(dir, `${gift}-${age}.jpg`));
      report(`${gift} ${age}`);
      console.log(gift, age, "on", jf.magicLife.light.state.on);
    }
    jf.magicLife.waking.clear();
    for (const g of ["home"]) jf.magicLife.magic.sleep(g);
  }
}

function sheet() {
  const dir = join(OUT, "sheets");
  mkdirSync(dir, { recursive: true });
  for (const gift of GIFTS) {
    const row = (side) => AGES.map((a) => join(OUT, side, `${gift}-${a}.jpg`)).filter(existsSync);
    const L = row("live"), N = row("new");
    if (!L.length || L.length !== N.length) continue;
    const inputs = [...L, ...N].flatMap((f) => ["-i", f]);
    const n = L.length;
    const scale = [...L, ...N].map((_, i) => `[${i}:v]scale=350:-1[s${i}]`).join(";");
    const layout = [...Array(2 * n).keys()].map((i) => `${(i % n) * 350}_${Math.floor(i / n) * 219}`).join("|");
    const filter = `${scale};${[...Array(2 * n).keys()].map((i) => `[s${i}]`).join("")}xstack=inputs=${2 * n}:layout=${layout}`;
    execFileSync("ffmpeg", ["-loglevel", "error", "-y", ...inputs, "-filter_complex", filter, "-q:v", "4", join(dir, `${gift}.jpg`)]);
    console.log(join(dir, `${gift}.jpg`));
  }
}

// Frame times, A/B inside one process: magic off, on and idle (no gift
// awake: on.x 0), on and active (every gift awake, a waking frozen
// mid-front); motes: idle with the day's motes. Rounds interleave the arms;
// medians reported.
async function time() {
  const { jf, view, drain, report } = await frameKit();
  const rounds = Number(opt("rounds", 5)), frames = Number(opt("frames", 60));
  const views = opt("views", "shore,forest,night").split(",");
  const idleArm = (keepMotes = false) => { jf.magic = true; jf.motes = keepMotes === true; jf.magicLife.waking.clear(); for (const g of Object.keys(jf.magicLife.magic.levels)) { jf.magicLife.magic.sleep(g); jf.magicLife.magic.levels[g] = 0; } };
  const arms = {
    off: () => { jf.magic = false; },
    motes: () => { jf.magic = true; jf.motes = true; idleArm(true); },
    idle: idleArm,
    active: () => { jf.magic = true; jf.motes = true; for (const g of ["home", "fireflies", "lamp", "stars", "seafolk", "boat"]) jf.magicLife.magic.wake(g, { quiet: true }); jf.magicLife.wakeNow("tideglow", 2.5, true); },
  };
  for (const g of ["home", "fireflies", "lamp", "stars", "seafolk", "boat"]) {
    arms[`g-${g}`] = () => { idleArm(); jf.magic = true; jf.motes = false; jf.magicLife.magic.wake(g, { quiet: true }); };
  }
  arms["g-tideglow"] = () => { idleArm(); jf.magic = true; jf.motes = false; jf.magicLife.wakeNow("tideglow", 2.5, true); };
  const wk = (extra) => () => { arms["g-tideglow"](); Object.assign(jf.parts, { noSeaMagic: false, noLandMagic: false, noGlows: false, noMotion: false }, extra); };
  arms["w-nosea"] = wk({ noSeaMagic: true }); arms["w-noland"] = wk({ noLandMagic: true }); arms["w-noglows"] = wk({ noGlows: true }); arms["w-nomotion"] = wk({ noMotion: true });
  arms["g-tideglow"] = ((f) => () => { Object.assign(jf.parts, { noSeaMagic: false, noLandMagic: false, noGlows: false, noMotion: false }); f(); })(arms["g-tideglow"]);
  const only = opt("arms", "");
  if (only) for (const k of Object.keys(arms)) if (!only.split(",").includes(k)) delete arms[k];
  for (const v of views) {
    jf.setView(v);
    const times = Object.fromEntries(Object.keys(arms).map((k) => [k, []]));
    for (let r = 0; r < rounds; r++) {
      for (const [name, arm] of Object.entries(arms)) {
        arm();
        for (let i = 0; i < 10; i++) jf.render(1 / 60, { targetView: view });
        await drain();
        const t0 = performance.now();
        for (let i = 0; i < frames; i++) jf.render(1 / 60, { targetView: view });
        await drain();
        times[name].push((performance.now() - t0) / frames);
      }
    }
    const med = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];
    console.log(v, Object.entries(times).map(([k, a]) => `${k} min ${Math.min(...a).toFixed(2)} med ${med(a).toFixed(2)}`).join("  |  "));
    report(v);
  }
}

// The wisp and the home lantern's halo by night, the motes by day: one
// picture each from the home and fireflies cameras (needs cams.json).
async function extras() {
  const set = readJson(camsFile, {});
  const { jf, view, save, drain, report } = await frameKit();
  const dir = join(OUT, "extras");
  mkdirSync(dir, { recursive: true });
  const shots = [
    ["wisp-night", "fireflies", 1290, true], ["lantern-night", "home", 1290, false],
    ["motes-day", "fireflies", 780, false], ["motes-day-home", "home", 780, false],
  ];
  for (const [name, key, minutes, wisp] of shots) {
    if (opt("only", name) !== name) continue;
    const cam = set[key].live;
    jf.setFreeCamera({ eye: cam.eye, azimuth: cam.azimuth, pitch: cam.pitch, cat: cam.cat, yaw: cam.heading, minutes, weather: "clear" });
    if (name.startsWith("lantern")) { jf.magicLife.waking.clear(); jf.magicLife.magic.wake("home", { quiet: true }); }
    for (let i = 0; i < 40; i++) {
      if (wisp) {
        const w = jf.magicLife.magic.wisp;
        const t = i / 20;
        const k = 0.75 + 0.05 * Math.sin(t);
        Object.assign(w, { visible: true, glow: 1, position: [0, 1, 2].map((a) => cam.eye[a] + (cam.cat[a] - cam.eye[a]) * k + (a === 1 ? 0.5 + 0.15 * Math.sin(t * 2.3) : 0)) });
      }
      jf.render(1 / 60, { targetView: view });
    }
    await drain();
    await save(join(dir, `${name}.jpg`));
    report(name);
    console.log(join(dir, `${name}.jpg`));
  }
}

// The home lantern close up at noon, dusk and night, asleep and awake.
async function lantern() {
  const set = readJson(camsFile, {});
  const { jf, view, save, drain, report } = await frameKit();
  const dir = join(OUT, "lantern");
  mkdirSync(dir, { recursive: true });
  const cam = set.home.live;
  const lamp = jf.magicLife.home.lamp;
  const pull = Number(opt("pull", 0.8));
  const eye = [cam.eye[0] + (lamp.x - cam.eye[0]) * pull, cam.eye[1] + (lamp.y - cam.eye[1]) * pull, cam.eye[2] + (lamp.z - cam.eye[2]) * pull];
  for (const [label, minutes] of [["noon", 720], ["dusk", 1130], ["night", 1290]]) {
    for (const awake of [false, true]) {
      jf.setFreeCamera({ eye, azimuth: cam.azimuth, pitch: cam.pitch, cat: cam.cat, yaw: cam.heading, minutes, weather: "clear" });
      jf.magicLife.waking.clear();
      if (awake) jf.magicLife.magic.wake("home", { quiet: true }); else { jf.magicLife.magic.sleep("home"); jf.magicLife.magic.levels.home = 0; }
      for (let i = 0; i < 40; i++) jf.render(1 / 60, { targetView: view });
      await drain();
      const f = join(dir, `${opt("tag", "now")}-${label}-${awake ? "awake" : "asleep"}.jpg`);
      await save(f);
      report(label);
      console.log(f);
    }
  }
}

const run = { cams, live, new: renderNew, sheet, time, extras, lantern }[mode];
if (!run) { console.log("modes: cams live new sheet time"); process.exit(64); }
await run();
process.exit(0);
