// Ground pictures: shore sand, the floor under milkwoods and open fynbos
// scrub, each at cat eye height and standing, for the live game and the
// joined frame, with a photo | live | base | new sheet per place.
//
//   node scripts/hw/ground-shots.mjs list  --out <dir> [--seed 1847]             (CPU)
//   gpu.sh node scripts/hw/ground-shots.mjs build --out <dir> [--ref origin/master]   (the live game, built from that ref)
//   gpu.sh node scripts/hw/ground-shots.mjs live  --out <dir>                    (headless Chrome, port 5411)
//   gpu.sh node scripts/hw/ground-shots.mjs new   --out <dir> [--seeds 1847,7,99] [--ref <git ref> --label base] [--frames 40] [--share 0.5]
//   node scripts/hw/ground-shots.mjs sheet --out <dir> [--label base] [--seed 1847]   (CPU)
//
// Spots come from rules on the seed's own island (shore 3-9 m inland and
// bare; forest under a crown, clear of trunks; scrub inland among shrubs,
// not in one), by a seeded draw, never by hand. The live camera is the
// walker's boom after its own clearance solve; its real eye goes to
// live/cams.json and the new side draws seed 1847 from it.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, existsSync, unlinkSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const args = process.argv.slice(2);
const mode = args[0];
const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
const OUT = resolve(opt("out", "/private/tmp/claude-502/s/614229638100/scratchpad/d3/gs"));
const SEED = Number(opt("seed", 1847));
const OUTPUT = [1400, 875];
const MINUTES = 690;
const settingsFile = join(OUT, "settings.json");
const camsFile = join(OUT, "live", "cams.json");
const readJson = (f, d) => (existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : d);
const PHOTOS = { shore: "11-", forest: "26-", scrub: "08-" };
const PHOTO_DIR = "/Users/skycope/Code/skycope/.claude/worktrees/integrate-dec16/docs/review/reference-photos";
// Boom placed for each framing: [distance m, elevation rad]. The lens rides
// ~0.35 m above the cat's head pivot, so low and short is as close to the
// ground as the boom allows.
const BOOM = { cat: [1.1, 0.06], stand: [2.6, 0.5] };
const FRAMING = { cat: { eye: 0.3, pitch: -0.2 }, stand: { eye: 1.6, pitch: -0.6 } };

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- list
async function pickSettings(seed) {
  const { buildIslandCoreData } = await import("../../src/core/pack.js");
  const { surfaceOf } = await import("../../src/walker.js");
  const { shoreDistance, groundHeight, ISLAND } = await import("../../src/terrain.js");
  const { createVegetation } = await import("../../src/vegetation.js");
  const packed = buildIslandCoreData(seed);
  const surface = surfaceOf(packed.obstacles);
  const trunks = packed.obstacles.trunks;
  const veg = createVegetation(seed, {});
  const trees = veg.layout.filter((p) => p.kind === "tree" && p.form !== "snag")
    .map((p) => ({ x: p.x, z: p.z, r: Math.min(7.5, p.height * 0.48) }));
  const masses = veg.masses.map((m) => ({ x: m.position.x, z: m.position.z, r: Math.max(m.scale.x, m.scale.z) * 0.5 }));
  const rnd = mulberry32(seed * 7919 + 20261219);
  const grad = (x, z) => [(groundHeight(x + 1, z) - groundHeight(x - 1, z)) / 2, (groundHeight(x, z + 1) - groundHeight(x, z - 1)) / 2];
  const slopeDeg = (x, z) => Math.atan(Math.hypot(...grad(x, z))) * 180 / Math.PI;
  const clearOf = (list, x, z, pad) => !list.some((o) => Math.hypot(o.x - x, o.z - z) < (o.r ?? 0) + pad);
  const nearCount = (list, x, z, d) => list.filter((o) => Math.hypot(o.x - x, o.z - z) < d).length;
  const rockLift = (x, z) => {
    let lift = 0;
    for (let a = 0; a < 8; a++) for (const r of [0, 0.75, 1.5]) {
      const px = x + Math.cos(a * Math.PI / 4) * r, pz = z + Math.sin(a * Math.PI / 4) * r;
      lift = Math.max(lift, surface(px, pz) - groundHeight(px, pz));
    }
    return lift;
  };
  const clearTrunks = (x, z, d) => !trunks.some((t) => Math.hypot(t.x - x, t.z - z) < d);
  const shoreDir = (x, z) => {
    const e = 1.5, gx = shoreDistance(x + e, z) - shoreDistance(x - e, z), gz = shoreDistance(x, z + e) - shoreDistance(x, z - e);
    return Math.atan2(gx, gz); // the way inland, as a heading
  };
  const crownDepth = (x, z) => Math.max(0, ...trees.map((t) => 1 - Math.hypot(t.x - x, t.z - z) / t.r));
  const openestHeading = (x, z) => {
    let best = 0, bestD = -1;
    for (let k = 0; k < 16; k++) {
      const h = (k / 16) * Math.PI * 2;
      let d = 0;
      while (d < 8 && clearTrunks(x + Math.sin(h) * d, z + Math.cos(h) * d, 0.8)) d += 0.5;
      if (d > bestD + 0.01) { best = h; bestD = d; }
    }
    return best;
  };
  const RULES = {
    shore: {
      ok: (x, z, d) => d >= 3 && d <= 9 && slopeDeg(x, z) < 8 && clearOf(masses, x, z, 1.5) && rockLift(x, z) < 0.15 && clearTrunks(x, z, 2),
      heading: (x, z) => shoreDir(x, z) + (rnd() < 0.5 ? 1 : -1) * (Math.PI / 2) + (rnd() - 0.5) * 0.5,
    },
    forest: {
      ok: (x, z, d) => d > 8 && crownDepth(x, z) > 0.5 && clearTrunks(x, z, 1.2) && clearOf(masses, x, z, 0.6) && slopeDeg(x, z) < 20 && rockLift(x, z) < 0.15,
      heading: (x, z) => openestHeading(x, z),
    },
    scrub: {
      ok: (x, z, d) => {
        const s = slopeDeg(x, z);
        return d > 15 && crownDepth(x, z) === 0 && clearOf(trees, x, z, 2.5) && s > 5 && s < 25 && clearOf(masses, x, z, 0.5)
          && nearCount(masses, x, z, 5) >= 3 && clearTrunks(x, z, 1.5) && rockLift(x, z) < 0.15;
      },
      heading: (x, z) => { const [gx, gz] = grad(x, z); return Math.atan2(gx, gz) + (rnd() < 0.5 ? 1 : -1) * (Math.PI / 2) + (rnd() - 0.5) * 0.4; },
    },
  };
  const out = [];
  for (const place of ["shore", "forest", "scrub"]) {
    const rule = RULES[place];
    let spot = null;
    for (let tries = 0; tries < 300000 && !spot; tries++) {
      const x = ISLAND.x + (rnd() - 0.5) * 190, z = ISLAND.z + (rnd() - 0.5) * 190;
      if (rule.ok(x, z, shoreDistance(x, z))) spot = [x, z];
    }
    if (!spot) { console.log(`seed ${seed}: no ${place} spot`); continue; }
    const [x, z] = spot, heading = rule.heading(x, z), g = groundHeight(x, z);
    for (const [framing, f] of Object.entries(FRAMING)) {
      const [distance, elevation] = BOOM[framing];
      // The cat sits where the live boom puts the lens in front of it.
      const reach = distance * Math.cos(elevation), cx = x + Math.sin(heading) * reach, cz = z + Math.cos(heading) * reach;
      out.push({
        id: out.length, name: `${place}-${framing}`, place, framing, seed,
        x: +x.toFixed(2), z: +z.toFixed(2), heading: +heading.toFixed(3),
        inland: +shoreDistance(x, z).toFixed(1), slope: +slopeDeg(x, z).toFixed(1),
        eye: [+x.toFixed(2), +(g + f.eye).toFixed(2), +z.toFixed(2)],
        azimuth: +(heading - Math.PI / 4).toFixed(3), pitch: f.pitch,
        cat: [+cx.toFixed(2), +groundHeight(cx, cz).toFixed(2), +cz.toFixed(2)],
        // place() puts the cat at the spot plus the boom's reach; its heading and boom give this eye.
        placeX: +cx.toFixed(2), placeZ: +cz.toFixed(2), distance, elevation,
        minutes: MINUTES, weather: "clear",
      });
    }
  }
  return out;
}

async function list() {
  const settings = await pickSettings(SEED);
  mkdirSync(OUT, { recursive: true });
  writeFileSync(settingsFile, JSON.stringify(settings, null, 1));
  console.log(`${settings.length} settings -> ${settingsFile}`);
  for (const s of settings) console.log(s.name, s.x, s.z, `h${s.heading} inland ${s.inland} slope ${s.slope}`);
}

// ---------------------------------------------------------------- build
function build() {
  mkdirSync(join(OUT, "builds"), { recursive: true });
  execFileSync(process.execPath, [join(ROOT, "scripts/hw/build-ref.mjs"), opt("ref", "origin/master"), "real", join(OUT, "builds")], { cwd: ROOT, stdio: "inherit" });
}

// ---------------------------------------------------------------- live
async function live() {
  const { launch, openTab, installProbe, pageKit, sleep } = await import("./lib.mjs");
  const settings = readJson(settingsFile, null);
  mkdirSync(join(OUT, "live"), { recursive: true });
  const cams = readJson(camsFile, {});
  const server = spawn(process.execPath, [join(ROOT, "scripts/hw/serve.mjs"), "5411", join(OUT, "builds/real"), join(OUT, "builds")], { stdio: "ignore" });
  process.once("exit", () => { try { server.kill("SIGKILL"); } catch {} });
  await sleep(600);
  const b = await launch({ cdp: 9561, profile: join(OUT, "profile"), width: 1440, height: 900 });
  try {
    const t = await openTab(b, { width: 1440, height: 900, dpr: 2, init: `() => { ${installProbe.toString()}; installProbe({ hooks: false }); }` });
    await t.activate();
    await t.navigate(`http://127.0.0.1:5411/real/?perf&seed=${SEED}&weather=clear&minutes=${MINUTES}`);
    await t.waitFor("!!(window.skycope && skycope.revealedAt !== undefined)", 900, 100);
    await sleep(4000);
    await t.evaluate(`(${pageKit})(); skycope.budget.pin(0);
      const st = document.createElement("style");
      st.textContent = "html *{visibility:hidden!important} #sky,#landscape,.vignette{visibility:visible!important}";
      document.head.append(st); true`);
    for (const s of settings) {
      await t.evaluate(`__kit.resume(); __kit.weather("clear"); __kit.time(${s.minutes}); __kit.place(${s.placeX}, ${s.placeZ}, ${s.heading}, ${s.elevation}, ${s.distance}); true`);
      await sleep(3000);
      await t.evaluate("await __kit.pause(); __kit.step(4); true");
      const shot = await t.send("Page.captureScreenshot", { format: "png" });
      const png = join(OUT, "live", `${s.name}.png`);
      writeFileSync(png, Buffer.from(shot.result.data, "base64"));
      execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", png, "-vf", `scale=${OUTPUT[0]}:${OUTPUT[1]}:flags=area`, "-q:v", "3", join(OUT, "live", `${s.name}.jpg`)]);
      unlinkSync(png);
      const cam = JSON.parse(await t.evaluate(`JSON.stringify((() => { const s = skycope, c = s.walker.camera, k = s.walker.cat;
        return { eye: [c.x, c.y, c.z], azimuth: c.azimuth, pitch: c.pitch, cat: [k.x, k.y, k.z], heading: k.heading, time: s.time }; })())`));
      cam.eyeAboveGround = +(cam.eye[1] - (await groundAt(cam.eye[0], cam.eye[2]))).toFixed(2);
      cams[s.name] = cam;
      writeFileSync(camsFile, JSON.stringify(cams, null, 1));
      console.log(s.name, `eye ${cam.eye.map((v) => v.toFixed(2))} above ground ${cam.eyeAboveGround} pitch ${cam.pitch.toFixed(2)}`);
    }
    if (t.errors.length) console.log("page errors", JSON.stringify(t.errors.slice(0, 5)));
  } finally {
    await b.close();
    server.kill("SIGKILL");
  }
}
async function groundAt(x, z) { return (await import("../../src/terrain.js")).groundHeight(x, z); }

// ---------------------------------------------------------------- new
function treeFor(ref, label) {
  const dir = join(OUT, "trees", label);
  if (!existsSync(join(dir, "src"))) {
    mkdirSync(dir, { recursive: true });
    execFileSync("sh", ["-c", `git archive ${ref} | tar -x -C "${dir}"`], { cwd: ROOT });
    execFileSync("ln", ["-sfn", join(ROOT, "node_modules"), join(dir, "node_modules")]);
  }
  return dir;
}

async function renderNew() {
  const vg = await import("vgpu/node");
  const ref = opt("ref", null), label = opt("label", ref?.replace(/[^\w.-]/g, "_"));
  const tree = ref ? treeFor(ref, label) : ROOT;
  const imp = (p) => import(pathToFileURL(join(tree, p)).href);
  const { createJoinedFrame } = await imp("src/joined/frame.js");
  const { loadJoinedShaders, createStarsNode } = await imp("src/joined/shaders-node.js");
  const seeds = opt("seeds", "1847").split(",").map(Number);
  const cams = readJson(camsFile, {});
  const dir = join(OUT, label ? `new-${label}` : "new");
  mkdirSync(dir, { recursive: true });
  const gpu = await vg.init();
  const device = gpu.gpu;
  const shaders = await loadJoinedShaders();
  const stars = await createStarsNode(device);
  const TU = globalThis.GPUTextureUsage, BU = globalThis.GPUBufferUsage;
  const canvas = device.createTexture({ size: OUTPUT, format: "bgra8unorm", usage: TU.RENDER_ATTACHMENT | TU.COPY_SRC });
  const canvasView = canvas.createView();
  const row = Math.ceil((OUTPUT[0] * 4) / 256) * 256;
  const readBuf = device.createBuffer({ size: row * OUTPUT[1], usage: BU.MAP_READ | BU.COPY_DST });
  const frames = Number(opt("frames", 40));
  try {
    for (const seed of seeds) {
      const settings = seed === SEED && existsSync(settingsFile) ? readJson(settingsFile, []) : await pickSettings(seed);
      const jf = createJoinedFrame(vg, gpu, { seed, shaders, stars, output: OUTPUT, canvasFormat: "bgra8unorm", pixelShare: Number(opt("share", 0.5)) });
      jf.setView("forest");
      for (const s of settings) {
        const c = seed === SEED ? cams[s.name] : null;
        const cam = c
          ? { eye: c.eye, azimuth: c.azimuth, pitch: c.pitch, cat: c.cat, yaw: c.heading }
          : { eye: s.eye, azimuth: s.azimuth, pitch: s.pitch, cat: s.cat, yaw: s.heading };
        jf.setFreeCamera({ ...cam, minutes: s.minutes, weather: s.weather });
        jf.resetHistory();
        jf.requestShadowRefresh();
        jf.time = 100;
        for (let i = 0; i < frames; i++) jf.render(1 / 30, { targetView: canvasView });
        await device.queue.onSubmittedWorkDone();
        const e = device.createCommandEncoder();
        e.copyTextureToBuffer({ texture: canvas }, { buffer: readBuf, bytesPerRow: row }, OUTPUT);
        device.queue.submit([e.finish()]);
        await readBuf.mapAsync(1);
        const mm = new Uint8Array(readBuf.getMappedRange());
        const bytes = Buffer.alloc(OUTPUT[0] * OUTPUT[1] * 4);
        for (let y = 0; y < OUTPUT[1]; y++) bytes.set(mm.subarray(y * row, y * row + OUTPUT[0] * 4), y * OUTPUT[0] * 4);
        readBuf.unmap();
        const raw = join(dir, `${seed}-${s.name}.raw`);
        writeFileSync(raw, bytes);
        execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgra", "-s", `${OUTPUT[0]}x${OUTPUT[1]}`, "-i", raw, "-q:v", "3", join(dir, `${seed}-${s.name}.jpg`)]);
        unlinkSync(raw);
        console.log(seed, s.name, c ? "live camera" : "rule camera");
      }
      jf.dispose();
    }
  } finally {
    stars.dispose(); canvas.destroy(); readBuf.destroy(); gpu.dispose();
  }
}

// ---------------------------------------------------------------- sheet
function sheet() {
  const settings = readJson(settingsFile, null);
  const label = opt("label", null);
  const photos = (prefix) => {
    const f = execFileSync("sh", ["-c", `ls "${PHOTO_DIR}"/${prefix}*.png 2>/dev/null | head -1`]).toString().trim();
    return f || null;
  };
  for (const place of ["shore", "forest", "scrub"]) {
    const rows = [];
    for (const s of settings.filter((x) => x.place === place)) {
      const cols = [photos(PHOTOS[place]), join(OUT, "live", `${s.name}.jpg`), label && join(OUT, `new-${label}`, `${SEED}-${s.name}.jpg`), join(OUT, "new", `${SEED}-${s.name}.jpg`)]
        .filter((f) => f && existsSync(f));
      if (!cols.length) continue;
      const row = join(OUT, `row-${s.name}.png`);
      const filt = cols.map((_, i) => `[${i}:v]scale=-2:460[v${i}]`).join(";") + `;${cols.map((_, i) => `[v${i}]`).join("")}hstack=inputs=${cols.length}`;
      execFileSync("ffmpeg", ["-loglevel", "error", "-y", ...cols.flatMap((f) => ["-i", f]), "-filter_complex", filt, row]);
      rows.push(row);
    }
    if (!rows.length) continue;
    const file = join(OUT, `sheet-${place}.jpg`);
    const filt = rows.map((_, i) => `[${i}:v]scale=1400:-2[r${i}]`).join(";") + `;${rows.map((_, i) => `[r${i}]`).join("")}vstack=inputs=${rows.length}`;
    execFileSync("ffmpeg", ["-loglevel", "error", "-y", ...rows.flatMap((f) => ["-i", f]), "-filter_complex", filt, "-q:v", "3", file]);
    for (const r of rows) unlinkSync(r);
    console.log("wrote", file);
  }
}

if (mode === "list") await list();
else if (mode === "build") build();
else if (mode === "live") await live();
else if (mode === "new") await renderNew();
else if (mode === "sheet") sheet();
else console.log("modes: list build live new sheet");
