// Detail survey: the live game and the joined frame at the same ~40 random
// settings (place, heading, follow distance, hour, weather), seed 1847.
// docs/review/perf/detail-survey.md has what it found.
//
//   node scripts/hw/detail-survey.mjs list  --out <dir> [--n 24|40] [--pick 20261217]
//   node scripts/hw/detail-survey.mjs build --out <dir>            (the game, built from this tree)
//   node scripts/hw/detail-survey.mjs live  --out <dir> [--only 0-9] (headless Chrome, port 5411)
//   node scripts/hw/detail-survey.mjs new   --out <dir> [--only 0-9] [--share 0.5] [--frames 60] [--bounce 0]
//   node scripts/hw/detail-survey.mjs new   --out <dir> --ref <git ref> [--label base]   (an earlier new, into new-<label>)
//   node scripts/hw/detail-survey.mjs sheet --out <dir>             (live/new pairs, crops, metrics.json; the new side under the page's vignette, --no-vignette for raw)
//   node scripts/hw/detail-survey.mjs check --out <dir> [--a new-base] [--b new] [--psnr 40]   (exit 1 if any pair differs)
//
// The standing check for speed work: list and live once; then per change
// `new --ref <before> --label base`, `new`, `check`. Same settings, same
// live cameras and clocks, so only the renderer differs.
//
// Every run but list and sheet goes through scripts/agents/gpu.sh. The live
// side writes each setting's real camera (the walker's boom after its own
// obstacle solve) to live/cams.json; the new side draws from that camera, so
// the pair lines up even where the live boom was pushed by a trunk or rock.
// Pictures are JPEG. The new side also writes a class map per setting
// (sky, sea, ground by distance, plants and rocks by distance, actors) from
// the core's visibility and hdr alpha; the sheet measures both pictures by
// those classes.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, existsSync, unlinkSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const args = process.argv.slice(2);
const mode = args[0];
const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
const OUT = resolve(opt("out", "/private/tmp/claude-502/s/614229638100/scratchpad/detail"));
const SEED = 1847;
const OUTPUT = [1762, 1101];
const only = (() => {
  const s = opt("only", null);
  if (!s) return null;
  const set = new Set();
  for (const part of s.split(",")) {
    const [a, b] = part.split("-").map(Number);
    for (let i = a; i <= (Number.isFinite(b) ? b : a); i++) set.add(i);
  }
  return set;
})();
const pad = (i) => String(i).padStart(2, "0");
const settingsFile = join(OUT, "settings.json");
const camsFile = join(OUT, "live", "cams.json");
const readJson = (f, d) => (existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : d);

// ---------------------------------------------------------------- list
const HOURS = { dawn: 330, morning: 540, noon: 750, golden: 1140, dusk: 1210, night: 1350 };
const WEATHERS = [["clear", 0.4], ["cloudy", 0.2], ["overcast", 0.14], ["rain", 0.13], ["storm", 0.13]];

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function list() {
  const { buildIslandCoreData } = await import("../../src/core/pack.js");
  const { surfaceOf } = await import("../../src/walker.js");
  const { shoreDistance, terrainHeight, groundHeight, ISLAND, HOME_START } = await import("../../src/terrain.js");
  const { placesLayout } = await import("../../src/place-layout.js");
  const packed = buildIslandCoreData(SEED);
  const surface = surfaceOf(packed.obstacles);
  const trunks = packed.obstacles.trunks;
  const rnd = mulberry32(Number(opt("pick", 20261217)));
  const n = Number(opt("n", 24));
  const pickW = (list) => { let r = rnd(), acc = 0; for (const [v, w] of list) { acc += w; if (r < acc) return v; } return list[list.length - 1][0]; };
  const hourNames = Object.keys(HOURS);
  const slope = (x, z) => Math.hypot(terrainHeight(x + 1, z) - terrainHeight(x - 1, z), terrainHeight(x, z + 1) - terrainHeight(x, z - 1)) / 2;
  const trunksNear = (x, z, r) => trunks.filter((t) => (t.x - x) ** 2 + (t.z - z) ** 2 < r * r).length;
  const rockLift = (x, z) => {
    let lift = 0;
    for (let a = 0; a < 8; a++) for (const r of [0, 1, 2]) {
      const px = x + Math.cos(a * Math.PI / 4) * r, pz = z + Math.sin(a * Math.PI / 4) * r;
      lift = Math.max(lift, surface(px, pz) - groundHeight(px, pz));
    }
    return lift;
  };
  let hmax = 0;
  for (let i = 0; i < 4000; i++) { const x = ISLAND.x + (rnd() - 0.5) * 160, z = ISLAND.z + (rnd() - 0.5) * 160; if (shoreDistance(x, z) > 0) hmax = Math.max(hmax, terrainHeight(x, z)); }
  const KINDS = {
    beach: (x, z, d) => d > 0.8 && d < 5 && rockLift(x, z) < 0.2,
    dune: (x, z, d) => d > 6 && d < 16 && slope(x, z) < 0.25 && trunksNear(x, z, 5) === 0,
    slope: (x, z, d) => d > 12 && slope(x, z) > 0.35 && trunksNear(x, z, 5) < 3,
    forest: (x, z, d) => d > 8 && trunksNear(x, z, 6) >= 4,
    hilltop: (x, z, d) => d > 10 && terrainHeight(x, z) > hmax * 0.82,
    rocks: (x, z, d) => d > -1 && d < 14 && rockLift(x, z) > 0.4,
    shallows: (x, z, d) => d > -3 && d < -0.4,
    water: (x, z, d) => d > -18 && d < -6,
    any: (x, z, d) => d > -12,
  };
  const quota = [["beach", 4], ["dune", 3], ["slope", 3], ["forest", 5], ["hilltop", 3], ["rocks", 4], ["shallows", 3], ["water", 3], ["any", 5]];
  const out = [];
  const common = (kind, x, z, heading, extra = {}) => {
    const hour = hourNames[Math.floor(rnd() * hourNames.length)];
    return {
      kind, x: +x.toFixed(2), z: +z.toFixed(2), heading: +heading.toFixed(3),
      distance: +Math.exp(Math.log(1.1) + rnd() * (Math.log(8) - Math.log(1.1))).toFixed(2),
      elevation: +(0.06 + rnd() * 0.5).toFixed(3),
      hour, minutes: HOURS[hour], weather: pickW(WEATHERS), ...extra,
    };
  };
  for (const [kind, k] of quota) {
    let got = 0, tries = 0;
    while (got < k && tries++ < 200000) {
      const x = ISLAND.x + (rnd() - 0.5) * 190, z = ISLAND.z + (rnd() - 0.5) * 190;
      const d = shoreDistance(x, z);
      if (!KINDS[kind](x, z, d)) continue;
      if (out.some((s) => Math.hypot(s.x - x, s.z - z) < 12)) continue;
      out.push(common(kind, x, z, rnd() * Math.PI * 2));
      got++;
    }
  }
  // Near each landmark: 6-11 m off, looking at it (give or take).
  for (const p of placesLayout(SEED)) {
    for (let tries = 0; tries < 500; tries++) {
      const a = rnd() * Math.PI * 2, r = 6 + rnd() * 5;
      const x = p.x + Math.cos(a) * r, z = p.z + Math.sin(a) * r;
      if (shoreDistance(x, z) < -1) continue;
      const heading = Math.atan2(p.x - x, p.z - z) + (rnd() - 0.5) * 0.6;
      out.push(common(`near ${p.id}`, x, z, heading, { landmark: p.id }));
      break;
    }
  }
  out.push(common("near home", HOME_START.x, HOME_START.z, HOME_START.heading + (rnd() - 0.5) * 2, { landmark: "home" }));
  // The full draw is 40; the standing set (the default, --n 24) keeps the
  // first half of each kind (rounded up), no "any", and every landmark. Ids
  // and names are the full draw's, so they do not move with --n.
  const full = out.map((s, i) => ({ id: i, name: `${pad(i)}-${s.kind.replace(/ /g, "-")}-${s.hour}-${s.weather}`, ...s }));
  const keep = Object.fromEntries(quota.map(([k, q]) => [k, k === "any" ? 0 : Math.ceil(q / 2)]));
  const seen = {};
  const list = n >= full.length ? full : full.filter((s) => s.landmark || (seen[s.kind] = (seen[s.kind] ?? 0) + 1) <= keep[s.kind]);
  mkdirSync(OUT, { recursive: true });
  writeFileSync(settingsFile, JSON.stringify(list, null, 1));
  console.log(`${list.length} settings -> ${settingsFile}`);
  for (const s of list) console.log(s.name, s.x, s.z, `h${s.heading} d${s.distance} e${s.elevation}`);
}

const WEATHER_ORDER = ["clear", "cloudy", "overcast", "rain", "storm"];
const byWeather = (list) => list.slice().sort((a, b) => WEATHER_ORDER.indexOf(a.weather) - WEATHER_ORDER.indexOf(b.weather) || a.id - b.id);

// ---------------------------------------------------------------- build
function build() {
  mkdirSync(join(OUT, "builds"), { recursive: true });
  execFileSync(process.execPath, [join(ROOT, "scripts/hw/build-ref.mjs"), "WORK", "real", join(OUT, "builds")], { cwd: ROOT, stdio: "inherit" });
}

// ---------------------------------------------------------------- live
async function live() {
  const { launch, openTab, installProbe, pageKit, sleep } = await import("./lib.mjs");
  // By weather: the waves ease to a new wind over ~12 s (wave-modes.js), so
  // a change of weather waits 30 s before the next picture.
  const settings = byWeather(readJson(settingsFile, null).filter((s) => !only || only.has(s.id)));
  mkdirSync(join(OUT, "live"), { recursive: true });
  const cams = readJson(camsFile, {});
  const server = spawn(process.execPath, [join(ROOT, "scripts/hw/serve.mjs"), "5411", join(OUT, "builds/real"), join(OUT, "builds")], { stdio: "ignore" });
  process.once("exit", () => { try { server.kill("SIGKILL"); } catch {} });
  await sleep(600);
  const b = await launch({ cdp: 9561, profile: join(OUT, "profile"), width: 1440, height: 900 });
  try {
    const t = await openTab(b, { width: 1440, height: 900, dpr: 2, init: `() => { ${installProbe.toString()}; installProbe({ hooks: false }); }` });
    await t.activate();
    const first = settings[0];
    await t.navigate(`http://127.0.0.1:5411/real/?perf&seed=${SEED}&weather=${first.weather}&minutes=${first.minutes}`);
    await t.waitFor("!!(window.skycope && skycope.revealedAt !== undefined)", 900, 100);
    await sleep(4000);
    // Only the picture: the land and sky canvases and the vignette over them.
    await t.evaluate(`(${pageKit})(); skycope.budget.pin(0);
      const st = document.createElement("style");
      st.textContent = "html *{visibility:hidden!important} #sky,#landscape,.vignette{visibility:visible!important}";
      document.head.append(st); true`);
    let weather = first.weather;
    for (const s of settings) {
      await t.evaluate(`__kit.resume(); __kit.weather(${JSON.stringify(s.weather)}); __kit.time(${s.minutes}); __kit.place(${s.x}, ${s.z}, ${s.heading}, ${s.elevation}, ${s.distance}); true`);
      if (s.weather !== weather) { weather = s.weather; await sleep(30000); }
      await sleep(s.weather === "storm" || s.weather === "rain" ? 3500 : 2600);
      await t.evaluate("await __kit.pause(); __kit.step(4); true");
      const shot = await t.send("Page.captureScreenshot", { format: "png" });
      const png = join(OUT, "live", `${s.name}.png`);
      writeFileSync(png, Buffer.from(shot.result.data, "base64"));
      execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", png, "-vf", `scale=${OUTPUT[0]}:${OUTPUT[1]}:flags=area`, "-q:v", "3", join(OUT, "live", `${s.name}.jpg`)]);
      unlinkSync(png);
      const cam = JSON.parse(await t.evaluate(`JSON.stringify((() => { const s = skycope, c = s.walker.camera, k = s.walker.cat;
        return { eye: [c.x, c.y, c.z], azimuth: c.azimuth, pitch: c.pitch, cat: [k.x, k.y, k.z], heading: k.heading, swim: !!s.walker.swimming,
          quality: s.quality.level, land: s.sizes.land, minutes: Number(document.querySelector("#time").value), time: s.time }; })())`));
      cams[s.id] = cam;
      writeFileSync(camsFile, JSON.stringify(cams, null, 1));
      console.log(s.name, JSON.stringify(cam));
    }
    if (t.errors.length) console.log("page errors", JSON.stringify(t.errors.slice(0, 5)));
  } finally {
    await b.close();
    server.kill("SIGKILL");
  }
}

// ---------------------------------------------------------------- new
// --ref <git ref>: draws that commit's joined frame instead of this tree's
// (archived to <out>/trees/<label>), into <out>/new-<label>; --label names
// it (default: the ref). The ref must have this script's free-camera clock,
// time and weather (frame.js, 17 December) or its pictures will not match.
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
  const { createJoinedFrame } = await import(join(tree, "src/joined/frame.js"));
  const { loadJoinedShaders, createStarsNode } = await import(join(tree, "src/joined/shaders-node.js"));
  const settings = readJson(settingsFile, null).filter((s) => !only || only.has(s.id));
  const cams = readJson(camsFile, {});
  const dir = join(OUT, label ? `new-${label}` : "new"); // --label alone: this tree, another dir (e.g. --share 1 --label full)
  mkdirSync(dir, { recursive: true });
  const gpu = await vg.init();
  const device = gpu.gpu;
  const errors = [];
  gpu.onError((e) => { if (errors.length < 20) errors.push(String(e?.message ?? e)); });
  const shaders = await loadJoinedShaders();
  const stars = await createStarsNode(device);
  const jf = createJoinedFrame(vg, gpu, { shaders, stars, output: OUTPUT, canvasFormat: "bgra8unorm", pixelShare: Number(opt("share", 0.5)) });
  // METER=<share>: the exposure meter's share (joined frame meter.js).
  if (process.env.METER !== undefined && "meter" in jf) jf.meter = Number(process.env.METER);
  const TU = globalThis.GPUTextureUsage, BU = globalThis.GPUBufferUsage;
  const canvas = device.createTexture({ size: OUTPUT, format: "bgra8unorm", usage: TU.RENDER_ATTACHMENT | TU.COPY_SRC });
  const canvasView = canvas.createView();
  const frames = Number(opt("frames", 60));
  // Bounced light is on in the page (joined/main.js) unless ?bounce=0; --bounce 0 draws without it.
  if (opt("bounce", "1") !== "0" && "bounce" in jf) {
    jf.bounce = true;
    await jf.bounceReady;
    console.log("bounce", jf.bounceInfo?.built ? "built" : "not built", jf.bounceInfo?.error ?? "");
  }
  if (!Object.getOwnPropertyDescriptor(jf, "time")?.set) console.log("warning: this tree's joined frame has no clock setter; its waves will not match");
  async function read(texture, w, h, bpp) {
    const row = Math.ceil((w * bpp) / 256) * 256;
    const buf = device.createBuffer({ size: row * h, usage: BU.MAP_READ | BU.COPY_DST });
    const e = device.createCommandEncoder();
    e.copyTextureToBuffer({ texture }, { buffer: buf, bytesPerRow: row }, [w, h]);
    device.queue.submit([e.finish()]);
    await buf.mapAsync(1);
    const m = new Uint8Array(buf.getMappedRange());
    const o = Buffer.alloc(w * h * bpp);
    for (let y = 0; y < h; y++) o.set(m.subarray(y * row, y * row + w * bpp), y * w * bpp);
    buf.unmap();
    buf.destroy();
    return o;
  }
  const half = (u) => {
    const e = (u >> 10) & 31, f = u & 1023, s = u & 0x8000 ? -1 : 1;
    if (e === 0) return s * f * 2 ** -24;
    if (e === 31) return f ? NaN : s * Infinity;
    return s * (1 + f / 1024) * 2 ** (e - 15);
  };
  try {
    // One view for the run (setView would restart the foam); each setting
    // resets history, takes the live camera and clock, and on a change of
    // weather first lets the waves ease to the new wind (40 s of 0.1 s steps).
    jf.setView("forest");
    let weather = null;
    for (const s of byWeather(settings)) {
      const c = cams[s.id];
      if (!c) { console.log(`${s.name}: no live camera, skipped`); continue; }
      jf.setFreeCamera({ eye: c.eye, azimuth: c.azimuth, pitch: c.pitch, cat: c.cat, yaw: c.heading, elevation: s.elevation, distance: s.distance, minutes: s.minutes, weather: s.weather });
      if (s.weather !== weather) {
        weather = s.weather;
        jf.time = (c.time ?? 100) - 45;
        for (let i = 0; i < 400; i++) { jf.render(0.1, { targetView: canvasView }); if (i % 50 === 49) await device.queue.onSubmittedWorkDone(); }
      }
      jf.resetHistory();
      jf.requestShadowRefresh();
      jf.time = (c.time ?? 100) - frames / 30;
      for (let i = 0; i < frames; i++) jf.render(1 / 30, { targetView: canvasView });
      await device.queue.onSubmittedWorkDone();
      if (jf.readMeter) console.log("meter", s.name, JSON.stringify(await jf.readMeter()));
      const bgra = await read(canvas, OUTPUT[0], OUTPUT[1], 4);
      const raw = join(dir, `${s.name}.raw`);
      writeFileSync(raw, bgra);
      execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgra", "-s", `${OUTPUT[0]}x${OUTPUT[1]}`, "-i", raw, "-q:v", "3", join(dir, `${s.name}.jpg`)]);
      unlinkSync(raw);
      // Class map at the inner size: 0 sky, 1 sea, 2-4 ground (< 6, 6-40,
      // > 40 m), 5-6 plants and rocks (< 15, >= 15 m), 7 actors.
      const [w, h] = jf.inner;
      const { visTex, hdrTex } = jf.core.textures;
      const vis = new Uint32Array((await read(visTex, w, h, 4)).buffer.slice(0));
      const hdr = new Uint16Array((await read(hdrTex, w, h, 8)).buffer.slice(0));
      if (opt("hdr", "0") === "1") writeFileSync(join(dir, `${s.name}.hdr16`), Buffer.from(hdr.buffer)); // --hdr 1: the core's linear hdr, rgba f16 at the inner size
      const cls = Buffer.alloc(w * h);
      for (let i = 0; i < w * h; i++) {
        const a = half(hdr[i * 4 + 3]), v = vis[i];
        let k;
        if (a <= -1.5) k = 1;
        else if (a <= 0) k = 0;
        else if (v === 0) k = 7;
        else if (v & 0x80000000) k = a < 6 ? 2 : a < 40 ? 3 : 4;
        else k = a < 15 ? 5 : 6;
        cls[i] = k;
      }
      writeFileSync(join(dir, `${s.name}.cls`), Buffer.concat([Buffer.from(new Uint32Array([w, h]).buffer), cls]));
      console.log(s.name, `inner ${w}x${h}`, errors.length ? `${errors.length} GPU errors: ${errors.splice(0).join(" | ").slice(0, 300)}` : "");
    }
  } finally {
    jf.dispose();
    stars.dispose();
    canvas.destroy();
    gpu.dispose();
  }
}

// ---------------------------------------------------------------- sheet
const CLASS_NAMES = ["sky", "sea", "ground<6m", "ground6-40m", "ground>40m", "plants+rocks<15m", "plants+rocks>15m", "actors"];

function decode(file, w = OUTPUT[0], h = OUTPUT[1]) {
  return execFileSync("ffmpeg", ["-loglevel", "error", "-i", file, "-vf", `scale=${w}:${h}`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { maxBuffer: 64 << 20 });
}
// The live page's CSS vignette (index.html .vignette; joined.html has the
// same): live screenshots carry it, the Node pictures of the joined frame do
// not. The sheet lays it over the new side as the browser would (black at
// up to 10 % opacity toward the corners), or the new sky reads 6 to 16
// levels brighter. --no-vignette leaves it off.
const VIGNETTE = [[0, 0], [0.35, 0.012], [0.7, 0.045], [1, 0.1]];
function vignette(rgb, w = OUTPUT[0], h = OUTPUT[1]) {
  const alpha = (t) => {
    for (let i = 1; i < VIGNETTE.length; i++) {
      const [a, b] = [VIGNETTE[i - 1], VIGNETTE[i]];
      if (t <= b[0]) return a[1] + (b[1] - a[1]) * (t - a[0]) / (b[0] - a[0]);
    }
    return VIGNETTE[VIGNETTE.length - 1][1];
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    // ellipse farthest-corner: t = 1 at the corners.
    const f = 1 - alpha(Math.hypot((x + 0.5 - w / 2) / (w / 2 * Math.SQRT2), (y + 0.5 - h / 2) / (h / 2 * Math.SQRT2)));
    const i = (y * w + x) * 3;
    for (let c = 0; c < 3; c++) rgb[i + c] = Math.round(rgb[i + c] * f);
  }
  return rgb;
}
function encode(rgb, w, h, file, q = 3) {
  const raw = `${file}.raw`;
  writeFileSync(raw, rgb);
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${w}x${h}`, "-i", raw, "-q:v", String(q), file]);
  unlinkSync(raw);
}

// 5x7 capitals for labels (no font renderer in ffmpeg here).
const GLYPHS = {
  A: "0E11111F111111", B: "1E11111E11111E", C: "0E11101010110E", D: "1E11111111111E", E: "1F10101E10101F", F: "1F10101E101010",
  G: "0E11101711110F", H: "1111111F111111", I: "0E04040404040E", J: "0702020202120C", K: "11121418141211", L: "1010101010101F",
  M: "111B1515111111", N: "11111915131111", O: "0E11111111110E", P: "1E11111E101010", Q: "0E11111115120D", R: "1E11111E141211",
  S: "0F10100E01011E", T: "1F040404040404", U: "1111111111110E", V: "11111111110A04", W: "1111111515150A", X: "11110A040A1111",
  Y: "11110A04040404", Z: "1F01020408101F", 0: "0E11131519110E", 1: "040C040404040E", 2: "0E11010204081F", 3: "1F02040201110E",
  4: "02060A121F0202", 5: "1F101E0101110E", 6: "0608101E11110E", 7: "1F010204080808", 8: "0E11110E11110E", 9: "0E11110F01020C",
  ".": "00000000000C0C", ",": "000000000C0408", ":": "000C0C000C0C00", "-": "0000001F000000", "/": "00010204081000", "(": "02040808080402",
  ")": "08040202020408", "%": "18190204081303", "+": "0004041F040400", "=": "00001F001F0000", "_": "0000000000001F", "<": "02040810080402", ">": "08040201020408", " ": "00000000000000",
};
function text(rgb, w, x0, y0, str, scale = 3, color = [255, 255, 255]) {
  let x = x0;
  for (const ch of String(str).toUpperCase()) {
    const g = GLYPHS[ch] ?? GLYPHS[" "];
    for (let r = 0; r < 7; r++) {
      const bits = parseInt(g.slice(r * 2, r * 2 + 2), 16);
      for (let c = 0; c < 5; c++) if (bits & (16 >> c))
        for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
          const px = x + c * scale + dx, py = y0 + r * scale + dy;
          if (px >= 0 && px < w) { const o = (py * w + px) * 3; rgb[o] = color[0]; rgb[o + 1] = color[1]; rgb[o + 2] = color[2]; }
        }
    }
    x += 6 * scale;
  }
}
function blit(dst, dw, src, sw, sh, x0, y0, sx = 0, sy = 0, cw = sw, ch = sh) {
  for (let y = 0; y < ch; y++) src.copy(dst, ((y0 + y) * dw + x0) * 3, ((sy + y) * sw + sx) * 3, ((sy + y) * sw + sx + cw) * 3);
}
function shrink(rgb, w, h, f) {
  const ow = Math.floor(w / f), oh = Math.floor(h / f), o = Buffer.alloc(ow * oh * 3);
  for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) for (let c = 0; c < 3; c++) {
    let s = 0;
    for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) s += rgb[((y * f + j) * w + x * f + i) * 3 + c];
    o[(y * ow + x) * 3 + c] = s / (f * f);
  }
  return [o, ow, oh];
}

// Box blur of a float image by integral image (radius r).
function box(src, w, h, r) {
  const I = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += src[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row; } }
  const o = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1), y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    o[y * w + x] = (I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
  }
  return o;
}
const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
function measure(rgb, w, h, mask, k) {
  const L = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) L[i] = 0.2126 * rgb[i * 3] + 0.7152 * rgb[i * 3 + 1] + 0.0722 * rgb[i * 3 + 2];
  const b1 = box(L, w, h, 1), b5 = box(L, w, h, 5);
  let n = 0, r = 0, g = 0, bl = 0, sl = 0, sl2 = 0, fine = 0, mid = 0;
  for (let i = 0; i < w * h; i++) {
    if (mask[i] !== k) continue;
    n++; r += rgb[i * 3]; g += rgb[i * 3 + 1]; bl += rgb[i * 3 + 2]; sl += L[i]; sl2 += L[i] * L[i];
    fine += Math.abs(L[i] - b1[i]); mid += Math.abs(b1[i] - b5[i]);
  }
  if (!n) return null;
  const m = sl / n;
  return { n, rgb: [r / n, g / n, bl / n].map((x) => +x.toFixed(1)), luma: +m.toFixed(1), contrast: +Math.sqrt(Math.max(0, sl2 / n - m * m)).toFixed(1), fine: +(fine / n).toFixed(2), mid: +(mid / n).toFixed(2) };
}
// Best whole-pixel shift of new against live (edges, quarter size, +-6).
function alignment(a, b, w, h) {
  const [sa, qw, qh] = shrink(a, w, h, 4), [sb] = shrink(b, w, h, 4);
  const edge = (s) => {
    const e = new Float32Array(qw * qh);
    for (let y = 1; y < qh - 1; y++) for (let x = 1; x < qw - 1; x++) {
      const l = (i) => s[i * 3] * 0.3 + s[i * 3 + 1] * 0.6 + s[i * 3 + 2] * 0.1, i = y * qw + x;
      e[i] = Math.hypot(l(i + 1) - l(i - 1), l(i + qw) - l(i - qw));
    }
    return e;
  };
  const ea = edge(sa), eb = edge(sb);
  let best = { dx: 0, dy: 0, c: -1 };
  for (let dy = -6; dy <= 6; dy++) for (let dx = -6; dx <= 6; dx++) {
    let sab = 0, saa = 0, sbb = 0;
    for (let y = 8; y < qh - 8; y++) for (let x = 8; x < qw - 8; x++) {
      const p = ea[y * qw + x], q = eb[(y + dy) * qw + x + dx];
      sab += p * q; saa += p * p; sbb += q * q;
    }
    const c = sab / Math.sqrt(saa * sbb + 1e-9);
    if (c > best.c) best = { dx: dx * 4, dy: dy * 4, c: +c.toFixed(3) };
  }
  return best;
}

// --b <dir>: measure live against another new folder (e.g. new-full).
function sheet() {
  const B = opt("b", "new");
  const settings = readJson(settingsFile, null).filter((s) => !only || only.has(s.id));
  const [W, H] = OUTPUT;
  const dir = join(OUT, B === "new" ? "sheet" : `sheet-${B}`);
  mkdirSync(dir, { recursive: true });
  const metrics = [];
  const pairs = [];
  for (const s of settings) {
    const lf = join(OUT, "live", `${s.name}.jpg`), nf = join(OUT, B, `${s.name}.jpg`), cf = join(OUT, B, `${s.name}.cls`);
    if (!existsSync(lf) || !existsSync(nf) || !existsSync(cf)) { console.log(`${s.name}: missing`); continue; }
    const a = decode(lf), b = args.includes("--no-vignette") ? decode(nf) : vignette(decode(nf));
    const clsRaw = readFileSync(cf);
    const [cw, ch] = new Uint32Array(clsRaw.buffer.slice(clsRaw.byteOffset, clsRaw.byteOffset + 8));
    const cls = clsRaw.subarray(8);
    // Class map up to the output size, kept only where a 5x5 neighbourhood
    // agrees (edges and slight misalignment out).
    const up = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) up[y * W + x] = cls[Math.min(ch - 1, Math.floor(y * ch / H)) * cw + Math.min(cw - 1, Math.floor(x * cw / W))];
    const mask = new Uint8Array(W * H).fill(255);
    for (let y = 3; y < H - 3; y++) for (let x = 3; x < W - 3; x++) {
      const k = up[y * W + x];
      if (up[(y - 3) * W + x] === k && up[(y + 3) * W + x] === k && up[y * W + x - 3] === k && up[y * W + x + 3] === k) mask[y * W + x] = k;
    }
    const row = { id: s.id, name: s.name, kind: s.kind, hour: s.hour, weather: s.weather, distance: s.distance, align: alignment(a, b, W, H), classes: {} };
    for (let k = 0; k < CLASS_NAMES.length; k++) {
      const la = measure(a, W, H, mask, k);
      if (!la || la.n < W * H * 0.004) continue;
      row.classes[CLASS_NAMES[k]] = { share: +(la.n / (W * H)).toFixed(3), live: la, new: measure(b, W, H, mask, k) };
    }
    metrics.push(row);
    // Crops: the 440 x 275 tile (of a 4 x 4 grid) where live has the most
    // fine detail over new, plus the bottom centre (near ground) and the
    // horizon strip at the centre; live above, new below, at full size.
    const TW = 440, TH = 275;
    const fineAt = (rgb, x0, y0) => {
      let s2 = 0;
      for (let y = y0 + 1; y < y0 + TH - 1; y += 2) for (let x = x0 + 1; x < x0 + TW - 1; x += 2) {
        const l = (i) => rgb[i * 3] * 0.2126 + rgb[i * 3 + 1] * 0.7152 + rgb[i * 3 + 2] * 0.0722, i = y * W + x;
        s2 += Math.abs(4 * l(i) - l(i - 1) - l(i + 1) - l(i - W) - l(i + W));
      }
      return s2;
    };
    let worst = { x: 0, y: 0, d: -Infinity };
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
      const x0 = Math.round(i * (W - TW) / 3), y0 = Math.round(j * (H - TH) / 3);
      const d = fineAt(a, x0, y0) - fineAt(b, x0, y0);
      if (d > worst.d) worst = { x: x0, y: y0, d };
    }
    const crops = [[Math.round((W - TW) / 2), H - TH, "near"], [Math.round((W - TW) / 2), Math.round(H * 0.42 - TH / 2), "centre"], [worst.x, worst.y, "most lost"]];
    const LB = 30, cwid = TW * 3 + 20, chgt = LB + TH * 2 + 10;
    const cs = Buffer.alloc(cwid * chgt * 3, 20);
    text(cs, cwid, 6, 6, `${s.name}  live above, new below`, 2);
    crops.forEach(([x0, y0, label], i) => {
      blit(cs, cwid, a, W, H, i * (TW + 10), LB, x0, y0, TW, TH);
      blit(cs, cwid, b, W, H, i * (TW + 10), LB + TH + 10, x0, y0, TW, TH);
      text(cs, cwid, i * (TW + 10) + 6, LB + 6, label, 2, [255, 255, 0]);
    });
    encode(cs, cwid, chgt, join(dir, `crops-${s.name}.jpg`));
    pairs.push({ s, a, b });
    console.log(s.name, JSON.stringify(row.align));
  }
  // Pair sheets: four pairs each, live left, new right, at 0.4.
  const PW = Math.round(W * 0.4), PH = Math.round(H * 0.4);
  for (let p = 0; p < pairs.length; p += 4) {
    const group = pairs.slice(p, p + 4);
    const LB = 34, sw = PW * 2 + 12, sh = group.length * (PH + LB + 8);
    const rgb = Buffer.alloc(sw * sh * 3, 16);
    group.forEach(({ s, a, b }, i) => {
      const y0 = i * (PH + LB + 8);
      text(rgb, sw, 8, y0 + 8, `${s.name}  d ${s.distance} m   live / new`, 3);
      const [ra] = shrinkTo(a, W, H, PW, PH), [rb] = shrinkTo(b, W, H, PW, PH);
      blit(rgb, sw, ra, PW, PH, 0, y0 + LB);
      blit(rgb, sw, rb, PW, PH, PW + 12, y0 + LB);
    });
    encode(rgb, sw, sh, join(dir, `pairs-${pad(p / 4)}.jpg`));
  }
  writeFileSync(join(OUT, B === "new" ? "metrics.json" : `metrics-${B}.json`), JSON.stringify(metrics, null, 1));
  summarize(metrics, B);
}
function shrinkTo(rgb, w, h, ow, oh) {
  const o = Buffer.alloc(ow * oh * 3);
  const fx = w / ow, fy = h / oh;
  for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) for (let c = 0; c < 3; c++) {
    let s = 0, n = 0;
    for (let yy = Math.floor(y * fy); yy < Math.floor((y + 1) * fy); yy++) for (let xx = Math.floor(x * fx); xx < Math.floor((x + 1) * fx); xx++) { s += rgb[(yy * w + xx) * 3 + c]; n++; }
    o[(y * ow + x) * 3 + c] = s / Math.max(1, n);
  }
  return [o, ow, oh];
}
// Per class over all settings: median new/live of fine and mid detail and
// contrast, median luma and colour shift, and in how many settings new has
// under 70 % of live's fine detail.
function summarize(metrics, B = "new") {
  const med = (a) => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); return s.length ? +s[Math.floor(s.length / 2)].toFixed(2) : null; };
  const rows = [];
  for (const k of CLASS_NAMES) {
    const list = metrics.map((m) => m.classes[k]).filter((c) => c?.new);
    if (!list.length) continue;
    rows.push({
      class: k, settings: list.length,
      fine: med(list.map((c) => c.new.fine / c.live.fine)), mid: med(list.map((c) => c.new.mid / c.live.mid)),
      contrast: med(list.map((c) => c.new.contrast / c.live.contrast)), dLuma: med(list.map((c) => c.new.luma - c.live.luma)),
      dR: med(list.map((c) => c.new.rgb[0] - c.live.rgb[0])), dG: med(list.map((c) => c.new.rgb[1] - c.live.rgb[1])), dB: med(list.map((c) => c.new.rgb[2] - c.live.rgb[2])),
      fineUnder70: list.filter((c) => c.new.fine < 0.7 * c.live.fine).length,
      lumaOff15: list.filter((c) => Math.abs(c.new.luma - c.live.luma) > 15).length,
    });
  }
  console.table(rows);
  writeFileSync(join(OUT, B === "new" ? "summary.json" : `summary-${B}.json`), JSON.stringify(rows, null, 1));
}

// ---------------------------------------------------------------- check
// The standing check that speed work changes no picture: new (this tree)
// against new-<label> (an earlier build, `new --ref`), or against live.
// Per setting: PSNR, and the share of pixels whose luma moved by over 8/255;
// a pair sheet of the settings under --psnr (default 40 dB). Exits 1 if any.
function check() {
  const a = opt("a", "new-base"), b = opt("b", "new"), limit = Number(opt("psnr", 40));
  const settings = readJson(settingsFile, null).filter((s) => !only || only.has(s.id));
  const [W, H] = OUTPUT;
  const rows = [], bad = [];
  for (const s of settings) {
    const fa = join(OUT, a, `${s.name}.jpg`), fb = join(OUT, b, `${s.name}.jpg`);
    if (!existsSync(fa) || !existsSync(fb)) { rows.push({ name: s.name, psnr: "missing" }); continue; }
    const pa = decode(fa), pb = decode(fb);
    let se = 0, moved = 0;
    for (let i = 0; i < W * H; i++) {
      let la = 0, lb = 0;
      for (let c = 0; c < 3; c++) { const d = pa[i * 3 + c] - pb[i * 3 + c]; se += d * d; la += pa[i * 3 + c] * [0.2126, 0.7152, 0.0722][c]; lb += pb[i * 3 + c] * [0.2126, 0.7152, 0.0722][c]; }
      if (Math.abs(la - lb) > 8) moved++;
    }
    const mse = se / (W * H * 3);
    const psnr = mse === 0 ? Infinity : 10 * Math.log10(255 * 255 / mse);
    rows.push({ name: s.name, psnr: Number.isFinite(psnr) ? +psnr.toFixed(2) : "identical", movedPct: +(100 * moved / (W * H)).toFixed(2) });
    if (psnr < limit) bad.push({ s, a: pa, b: pb });
  }
  console.table(rows);
  if (bad.length) {
    const dir = join(OUT, "check");
    mkdirSync(dir, { recursive: true });
    const PW = Math.round(W * 0.4), PH = Math.round(H * 0.4);
    for (let p = 0; p < bad.length; p += 4) {
      const group = bad.slice(p, p + 4), LB = 34, sw = PW * 2 + 12, sh = group.length * (PH + LB + 8);
      const rgb = Buffer.alloc(sw * sh * 3, 16);
      group.forEach(({ s, a: pa, b: pb }, i) => {
        const y0 = i * (PH + LB + 8);
        text(rgb, sw, 8, y0 + 8, `${s.name}   ${a} / ${b}`, 3);
        blit(rgb, sw, shrinkTo(pa, W, H, PW, PH)[0], PW, PH, 0, y0 + LB);
        blit(rgb, sw, shrinkTo(pb, W, H, PW, PH)[0], PW, PH, PW + 12, y0 + LB);
      });
      encode(rgb, sw, sh, join(dir, `${a}-vs-${b}-${pad(p / 4)}.jpg`));
    }
    console.log(`${bad.length} of ${settings.length} under ${limit} dB: ${join(OUT, "check")}`);
    process.exit(1);
  }
  console.log(`all ${settings.length} at or over ${limit} dB`);
}

if (mode === "list") await list();
else if (mode === "check") check();
else if (mode === "build") build();
else if (mode === "live") await live();
else if (mode === "new") await renderNew();
else if (mode === "sheet") sheet();
else console.log("modes: list, build, live, new, sheet, check");
process.exit(0);
