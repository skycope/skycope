import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { register } from "node:module";
import {
  HALF, HOME_VIEW, SKY, STAGES, TABLE_W, TONE, cssSky, skyField, horizonAt, progressAt, project, skyColour, skyTable, tableColour,
  toneCurve, viewRay, wispRise,
} from "../src/loading-sky.js";
import { skyAt } from "../src/astronomy.js";
import { createWalker } from "../src/walker.js";
import { presetWeather } from "../src/weather-panel.js";

// The veil's controller imports tone.wgsl as text (Vite's `?raw`): the
// same here, so it loads in node.
register(
  "data:text/javascript," +
    encodeURIComponent(`
import { readFileSync } from "node:fs";
export async function resolve(specifier, context, next) {
  if (specifier.endsWith(".wgsl?raw")) return { url: new URL(specifier, context.parentURL).href, shortCircuit: true };
  return next(specifier, context);
}
export async function load(url, context, next) {
  if (url.includes(".wgsl?raw")) {
    const text = readFileSync(new URL(url.split("?")[0]), "utf8");
    return { format: "module", source: "export default " + JSON.stringify(text), shortCircuit: true };
  }
  return next(url, context);
}`),
);
const { createLoadingScreen } = await import("../src/loading-screen.js");

// Cape Town minutes on 15 Nov 2026 (UTC+2), as scripts/loading-capture.mjs.
const at = (minutes) => skyAt(new Date(Date.UTC(2026, 10, 15, 0, minutes) - 2 * 3600000));
const shader = (name) => readFileSync(new URL(`../src/shaders/${name}`, import.meta.url), "utf8");
const numbers = (text) => text.match(/-?[\d.]+/g).map(Number);

test("progress only moves forward, through the milestones, to 1", () => {
  let p = 0;
  let last = 0;
  for (const stage of ["start", "gpu", "island", "world", "shaders", "ready"]) {
    p = progressAt(stage, p);
    assert.ok(p > last, stage);
    last = p;
  }
  assert.equal(p, 1);
  assert.equal(progressAt("gpu", 0.5), 0.5, "a late milestone never moves it back");
  assert.equal(progressAt("unknown", 0.3), 0.3);
  assert.ok(Object.values(STAGES).every((v) => v > 0 && v <= 1));
});

test("the veil frames the camera the walker opens on", () => {
  const camera = createWalker({ trunks: [], domes: [] }).camera;
  for (const k of ["x", "y", "z"]) assert.ok(Math.abs(HOME_VIEW[k] - camera[k]) < 0.01, `${k}: ${HOME_VIEW[k]} vs ${camera[k]}`);
  assert.ok(Math.abs(HOME_VIEW.azimuth - camera.azimuth) < 1e-6);
  assert.ok(Math.abs(HOME_VIEW.pitch - camera.pitch) < 1e-6);
});

test("the horizon line sits where the renderer's level ray crosses the screen", () => {
  for (const pitch of [-0.4, -0.279, -0.25, 0, 0.2])
    for (const aspect of [375 / 812, 16 / 10, 21 / 9]) {
      const view = { azimuth: 0.7, pitch };
      const h = horizonAt(view);
      // view.wgsl view_ray: level exactly on the line, up above it, down below.
      for (const u of [0.05, 0.5, 0.95]) {
        assert.ok(Math.abs(viewRay(view, u, h, aspect)[1]) < 1e-9, `pitch ${pitch} u ${u}`);
        assert.ok(viewRay(view, u, h - 0.01, aspect)[1] > 0);
        assert.ok(viewRay(view, u, h + 0.01, aspect)[1] < 0);
      }
    }
  // The home view's horizon is in the upper third of the frame.
  assert.ok(horizonAt(HOME_VIEW) > 0.2 && horizonAt(HOME_VIEW) < 0.33);
});

test("projection: straight ahead is the centre, the wisp's rise is in view", () => {
  // azimuth -π/4 looks along coast +z.
  const view = { x: 0, y: 2, z: 0, azimuth: -Math.PI / 4, pitch: 0 };
  const [u, v] = project(view, [0, 2, 50], 16 / 9);
  assert.ok(Math.abs(u - 0.5) < 1e-9 && Math.abs(v - 0.5) < 1e-9);
  assert.ok(project(view, [3, 2, 50], 16 / 9)[0] > 0.5, "+x is to the right");
  assert.ok(project(view, [0, 4, 50], 16 / 9)[1] < 0.5, "up is up");
  assert.equal(project(view, [0, 2, -5], 1), null);
  const walker = createWalker({ trunks: [], domes: [] });
  const rise = project(walker.camera, wispRise(walker.cat), 16 / 10);
  assert.ok(rise && rise[0] > 0 && rise[0] < 1 && rise[1] > horizonAt(walker.camera) && rise[1] < 1, String(rise));
});

test("the tone curve and the sky's constants are the shaders'", () => {
  const tone = shader("tone.wgsl");
  const constant = (name) => tone.match(new RegExp(`const ${name}: \\w+ = ([^;]+);`))[1];
  assert.equal(Number(constant("TONE_GAIN")), TONE.gain);
  assert.equal(Number(constant("VIBRANCE")), TONE.vibrance);
  assert.equal(Number(constant("OVERCAST_VIBRANCE")), TONE.overcastVibrance);
  assert.deepEqual(numbers(constant("OVERCAST_BALANCE").replace(/^\w+\(/, "")), TONE.overcastBalance);
  assert.deepEqual(toneCurve([0, 0, 0], 0), [0, 0, 0]);
  assert.ok(toneCurve([20, 20, 20], 0).every((v) => v > 0.9 && v <= 1));
  const view = shader("skyview.wgsl");
  assert.deepEqual(numbers(view.match(/MOON_TINT: vec3f = vec3f\(([^)]+)\)/)[1]), SKY.moonTint);
  assert.deepEqual(numbers(view.match(/vec3f\(gray\) \* vec3f\(([^)]+)\)/)[1]), SKY.overcastGrey);
  const sky = shader("sky.wgsl");
  assert.deepEqual(numbers(sky.match(/color \+= vec3f\(([^)]+)\) \* night \* \(1\.0 \+/)[1]), SKY.airglow);
  assert.deepEqual(numbers(sky.match(/color \+= vec3f\(([^)]+)\) \* exp\(-moon_distance \* 14\.0\)/)[1]), SKY.aureole);
  // The painter tones on the GPU with the same block, translated (tone-glsl.js).
  const screen = readFileSync(new URL("../src/loading-screen.js", import.meta.url), "utf8");
  assert.match(screen, /wgslToGlsl\(toneBlock\(toneSource\)\)/);
});

test("the sky follows the hour and the weather", () => {
  const up = [0, 1, 0];
  const noon = skyColour(at(750), null, up);
  const night = skyColour(at(1320), null, up);
  assert.ok(noon[2] > noon[0] + 40, `noon zenith is blue: ${noon}`);
  assert.ok(night.reduce((a, b) => a + b) < noon.reduce((a, b) => a + b) / 3, `night is dark: ${night}`);
  const grey = skyColour(at(750), presetWeather("overcast"), [0.6, 0.2, 0.6]);
  const clear = skyColour(at(750), presetWeather("clear"), [0.6, 0.2, 0.6]);
  assert.ok(Math.abs(grey[2] - grey[0]) < Math.abs(clear[2] - clear[0]), `${grey} vs ${clear}`);
  // Sea below the horizon is darker than the sky above it.
  const sum = (c) => c[0] + c[1] + c[2];
  assert.ok(sum(skyColour(at(750), null, [0.7, -0.08, 0.7])) < sum(skyColour(at(750), null, [0.7, 0.02, 0.7])));
});

// The rendered pixels the veil was fitted against (docs/review/loading/,
// scripts/loading-capture.mjs agree): the WebGPU sky and sea canvases for
// the same camera, ten scenes. The model must stay close to them.
const AGREEMENT = new URL("../docs/review/loading/after-colour-agreement.json", import.meta.url);
test("the veil's colours agree with the rendered sky", { skip: !existsSync(AGREEMENT) }, () => {
  const rows = JSON.parse(readFileSync(AGREEMENT, "utf8"));
  const MIN = { dawn: 350, noon: 750, golden: 1145, dusk: 1188, night: 1320 };
  const lab = (rgb) => {
    const l = rgb.map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    const x = f((0.4124 * l[0] + 0.3576 * l[1] + 0.1805 * l[2]) / 0.95047);
    const y = f(0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]);
    const z = f((0.0193 * l[0] + 0.1192 * l[1] + 0.9505 * l[2]) / 1.08883);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
  };
  const deltaE = (a, b) => Math.hypot(...lab(a).map((v, i) => v - lab(b)[i]));
  const errors = { clearSky: [], firstView: [] };
  const fields = new Map();
  const srgb = (v) => Math.round((v <= 0.0031308 ? v * 12.92 : 1.055 * Math.min(1, v) ** (1 / 2.4) - 0.055) * 255);
  for (const r of rows) {
    const [time, weather] = r.scene.split("-");
    if (!fields.has(r.scene)) fields.set(r.scene, skyField(at(MIN[time]), presetWeather(weather)));
    const field = fields.get(r.scene);
    const veil = toneCurve(r.ray[1] >= 0 ? field.sky(r.ray) : field.sea(r.ray), field.adapt).map(srgb);
    const e = deltaE(veil, r.world);
    // (By night the Milky Way's diffuse light, not modelled, adds a little.)
    if (weather === "clear" && r.ray[1] > 0) errors.clearSky.push(time === "night" ? e / 2 : e);
    // What the first frame shows: the home view, horizon to 15°, sea at −1°.
    if (r.view === "home") errors.firstView.push(e);
  }
  const median = (v) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];
  assert.ok(Math.max(...errors.clearSky) < 2.5, `clear sky ΔE max ${Math.max(...errors.clearSky).toFixed(1)}`);
  assert.ok(median(errors.firstView) < 3, `first view ΔE median ${median(errors.firstView).toFixed(1)}`);
  assert.ok(errors.firstView.filter((e) => e > 8).length <= errors.firstView.length * 0.1, "first view: few samples off by more than ΔE 8");
});

test("the table: whole, finite, half floats that read back", () => {
  const table = skyTable(at(1188), presetWeather("overcast"));
  assert.equal(table.hdr.length, TABLE_W * HALF * 2 * 4);
  assert.ok(table.hdr.every(Number.isFinite));
  const fromHalf = (h) => {
    const e = (h >> 10) & 31;
    const m = h & 1023;
    return (h >> 15 ? -1 : 1) * (e ? (1 + m / 1024) * 2 ** (e - 15) : m * 2 ** -24);
  };
  for (let i = 0; i < table.hdr.length; i += 97)
    assert.ok(Math.abs(fromHalf(table.half[i]) - table.hdr[i]) <= Math.abs(table.hdr[i]) * 1e-3 + 1e-7, `${i}`);
  // Row 0 is the sky at the horizon, row HALF the sea there.
  assert.equal(tableColour(table, 0, 0).length, 3);
  assert.match(cssSky(table, HOME_VIEW), /^linear-gradient\(#[0-9a-f]{6} /);
});

test("the first paint: index.html's inline sky is the table the model writes, and close to the drawn one", async () => {
  const { block, inlined } = await import("../scripts/veil-palette.mjs");
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const script = inlined(html);
  assert.equal(script, block().trim(), "run `node scripts/veil-palette.mjs` after changing the sky model");
  // In <head>: it runs before anything is drawn.
  assert.ok(html.indexOf("veil palette: begin") < html.indexOf("</head>"));
  assert.match(html, /\.loading-screen \{[^}]*background: var\(--veil-sky,/);
  const body = script.replace(/^<script>/, "").replace(/<\/script>$/, "");
  const deltaE = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
  const cases = [350, 420, 750, 1050, 1145, 1188, 1320].flatMap((minutes) => [[minutes, "clear"], [minutes, "overcast"]]);
  for (const [minutes, weather] of cases) {
    const when = Date.UTC(2026, 10, 15, 0, minutes) - 2 * 3600000;
    class Then extends Date {
      constructor(...a) {
        super(...(a.length ? a : [when]));
      }
    }
    const element = { style: { setProperty(name, value) { if (name === "--veil-sky") this.backgroundImage = value; } } };
    new Function("document", "Date", "location", "localStorage", body)({ documentElement: element }, Then, { search: `?weather=${weather}` }, null);
    const painted = [...element.style.backgroundImage.matchAll(/rgb\((\d+),(\d+),(\d+)\) ([\d.]+)%/g)].map((m) => ({ c: m.slice(1, 4).map(Number), at: Number(m[4]) / 100 }));
    assert.ok(painted.length >= 6, `${minutes}: ${element.style.backgroundImage}`);
    // Against the exact sky for that moment (no moon), stop by stop: within
    // a few sRGB levels.
    const sky = skyAt(new Date(when));
    const exact = skyTable({ ...sky, moon: [0, -1, 0] }, presetWeather(weather === "clear" ? null : weather));
    for (const { c, at: v } of painted) {
      const [r, g, b] = (await import("../src/loading-sky.js")).cssStops(exact, HOME_VIEW, 1, 64, 64).reduce((best, s) => (Math.abs(s.at - v) < Math.abs(best.at - v) ? s : best)).colour.match(/../g).map((x) => parseInt(x, 16));
      assert.ok(deltaE(c, [r, g, b]) < 14, `${minutes} at ${v}: ${c} vs ${[r, g, b]}`);
    }
  }
});

// A DOM just big enough for the controller (no WebGL: the CSS sky).
function fakePage({ reduced = false } = {}) {
  const frames = [];
  const attrs = () => new Proxy({}, {});
  const element = (extra = {}) => ({ dataset: attrs(), style: { setProperty() {}, backgroundImage: "" }, hidden: false, ...extra });
  const canvas = element({ getContext: () => null });
  const wisp = element();
  const root = element({ querySelector: (s) => (s === "canvas" ? canvas : s === ".wisp" ? wisp : null) });
  const marks = [];
  const view = {
    innerWidth: 1440, innerHeight: 900, devicePixelRatio: 2,
    location: { search: "?weather=clear" },
    matchMedia: () => ({ matches: reduced }),
    addEventListener() {},
    requestAnimationFrame: (f) => frames.push(f),
    cancelAnimationFrame() {},
    performance: { mark: (name) => marks.push(name) },
  };
  const body = element({ offsetWidth: 0 });
  const document = { defaultView: view, body, querySelector: (s) => (s === "#loading-screen" ? root : null) };
  return { document, root, body, wisp, frames, marks, flush: () => frames.splice(0).forEach((f) => f(0)) };
}

test("the hand-over: out of focus under the veil first, no blank frame, everything stopped after", async () => {
  const page = fakePage();
  const veil = createLoadingScreen({ document: page.document, storage: null });
  assert.ok(page.marks.includes("loading:painted"), "the sky paints at once");
  assert.match(page.root.style.backgroundImage, /linear-gradient/);
  veil.progress("world");
  const walker = createWalker({ trunks: [], domes: [] });
  veil.ready({ view: walker.camera, cat: walker.cat });
  // Until the world's first frame is drawn (a fence on the land canvas;
  // none here) and two more frames, the veil holds.
  assert.equal(page.body.dataset.focus, undefined);
  assert.equal(page.root.dataset.state, undefined);
  veil.scene({ celestial: at(1320) });
  page.flush();
  assert.equal(page.root.dataset.state, undefined);
  page.flush();
  assert.ok(page.marks.includes("loading:shown"));
  // The world goes soft before the veil starts to fade, in the same task.
  assert.equal(page.body.dataset.focus, "soft");
  assert.equal(page.root.dataset.state, "leaving");
  assert.equal(page.root.hidden, false, "the veil stays until the pull is done");
  page.flush();
  assert.equal(page.body.dataset.focus, "pull");
  // Once begun, nothing repaints the veil.
  const before = page.root.style.backgroundImage;
  veil.scene({ celestial: at(1320) });
  assert.equal(page.root.style.backgroundImage, before);
  await new Promise((r) => setTimeout(r, 1700));
  assert.equal(page.root.hidden, true);
  assert.equal(page.body.dataset.focus, undefined, "the blur is gone, not left at zero");
  assert.equal(page.frames.length, 0, "no frames left running");
  const css = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(css, /\.loading-screen::after \{ transition: opacity/);
  assert.doesNotMatch(css, /#(?:sky|landscape)\s*\{[^}]*filter:\s*blur/);
  assert.match(css, /body\[data-focus\] \.fallback \{ visibility: hidden; \}/);
});

test("reduced motion: a plain cross-fade, no focus pull", async () => {
  const page = fakePage({ reduced: true });
  const veil = createLoadingScreen({ document: page.document, storage: null });
  veil.ready();
  page.flush();
  page.flush();
  assert.equal(page.body.dataset.focus, undefined);
  assert.equal(page.root.dataset.state, "leaving");
  veil.dispose();
});

test("without its markup the veil is a quiet no-op", () => {
  const absent = createLoadingScreen({ document: { querySelector: () => null } });
  absent.progress("gpu");
  absent.scene({});
  absent.ready();
  absent.fail();
  absent.dispose();
});

test("classic reveals once both GPU layers have completed in either order", async () => {
  for (const landFirst of [false, true]) {
    const page = fakePage();
    let landDone = landFirst, shown = 0, released = 0, complete;
    const submitted = new Promise(resolve => { complete = resolve; });
    const gl = {
      ALREADY_SIGNALED: 1, CONDITION_SATISFIED: 2, WAIT_FAILED: 3,
      fenceSync: () => ({}), flush() {}, clientWaitSync: () => landDone ? 1 : 0,
      deleteSync() { released++; },
    };
    const find = page.document.querySelector;
    page.document.querySelector = s => s === "#landscape" ? { getContext: () => gl } : find(s);
    const veil = createLoadingScreen({ document: page.document, storage: null });
    veil.ready({ submitted, onShown: () => shown++ });
    if (!landFirst) complete();
    await Promise.resolve();
    for (let i = 0; i < 5; i++) page.flush();
    assert.equal(shown, 0);
    landDone = true;
    complete();
    await Promise.resolve();
    for (let i = 0; i < 5; i++) page.flush();
    assert.equal(shown, 1);
    assert.equal(released, 1);
    veil.dispose();
  }
});

test("unified handoff leaves the hidden WebGL canvas untouched", async () => {
  const page = fakePage();
  const find = page.document.querySelector;
  page.document.querySelector = s => {
    assert.notEqual(s, "#landscape");
    return find(s);
  };
  let shown = 0;
  const veil = createLoadingScreen({ document: page.document, storage: null });
  veil.ready({ unified: true, submitted: Promise.resolve(), onShown: () => shown++ });
  await Promise.resolve();
  for (let i = 0; i < 5; i++) page.flush();
  assert.equal(shown, 1);
  veil.dispose();
});

test("the title waits for the visible frame sequence to settle", () => {
  const page = fakePage();
  const veil = createLoadingScreen({ document: page.document, storage: null });
  let ready = false, shown = 0;
  veil.ready({ settled: () => ready, onShown: () => shown++ });
  for (let i = 0; i < 6; i++) page.flush();
  assert.equal(shown, 0);
  ready = true;
  page.flush();
  assert.equal(shown, 1);
  veil.dispose();
});

test("the light's way: milestones approach from the horizon toward the shore, drift never reaches the next", async () => {
  const { LAMPS, DRIFT, driftAfter, wayAt } = await import("../src/loading-sky.js");
  const names = Object.keys(STAGES);
  assert.deepEqual(LAMPS, names.slice(1), "a lamp for every milestone after the first");
  let last = wayAt(0);
  for (const name of names) {
    const at = wayAt(STAGES[name]);
    assert.ok(at > last && at > 0 && at < 1, `${name} is nearer the shore`);
    const drift = driftAfter(name);
    const next = names[names.indexOf(name) + 1];
    assert.ok(drift.to > STAGES[name], `${name}: the light moves on`);
    if (next) assert.ok(drift.to < STAGES[next], `${name}: but not to the next milestone`);
    assert.ok(wayAt(drift.to) > 0 && wayAt(drift.to) < 1, "stays on the sea");
    assert.ok(DRIFT[name] > 0);
    last = at;
  }
  assert.equal(driftAfter("unknown"), null);
});

test("a lamp lights only when its milestone is reached, and the title carries Cape Town's hour", () => {
  const page = fakePage();
  const lamps = [0, 1, 2, 3, 4].map(() => ({ dataset: {}, style: { setProperty() {} } }));
  const stamps = [{ textContent: "" }, { textContent: "" }];
  page.root.querySelectorAll = (s) => (s === ".way i" ? lamps : []);
  page.document.querySelectorAll = (s) => (s === ".cape-time" ? stamps : []);
  const veil = createLoadingScreen({ document: page.document, storage: null });
  const lit = () => lamps.map((l) => "lit" in l.dataset);
  for (const stamp of stamps) assert.match(stamp.textContent, /^ · \d\d:\d\d$/);
  assert.deepEqual(lit(), [false, false, false, false, false]);
  veil.progress("start");
  assert.deepEqual(lit(), [false, false, false, false, false]);
  veil.progress("gpu");
  assert.deepEqual(lit(), [true, false, false, false, false]);
  veil.progress("world");
  assert.deepEqual(lit(), [true, true, true, false, false]);
  veil.progress("island");
  assert.deepEqual(lit(), [true, true, true, false, false], "never back");
  veil.ready();
  assert.deepEqual(lit(), [true, true, true, true, true]);
  veil.dispose();
});

test("the invitation: shown once the world is up, gone at the first input, not again", async () => {
  const { invite } = await import("../src/loading-screen.js");
  const make = (saved = {}) => {
    const listeners = {};
    const el = { dataset: {}, hidden: true };
    const store = { ...saved };
    const storage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = v) };
    const view = { addEventListener: (type, fn, o) => { listeners[type] = fn; o.signal.addEventListener("abort", () => delete listeners[type]); } };
    const doc = { defaultView: view, querySelector: (s) => (s === "#invite" ? el : null) };
    return { el, store, listeners, handle: invite({ doc, view, storage, delay: 5 }) };
  };
  const first = make();
  assert.equal(first.el.hidden, false);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(first.el.dataset.state, "in");
  first.listeners.keydown({ metaKey: true });
  assert.equal(first.el.dataset.state, "in", "a shortcut is not walking");
  first.listeners.pointerdown({});
  assert.equal(first.el.dataset.state, "out");
  assert.equal(first.store["skycope.invited"], "1");
  assert.deepEqual(first.listeners, {}, "nothing left listening");
  first.handle.dismiss();
  assert.equal(make({ "skycope.invited": "1" }).handle, null);
  assert.equal(make({ "skycope.lessons": '["walk"]' }).handle, null, "someone who has walked here");
  assert.equal(invite({ doc: { querySelector: () => null } }), null);
});

test("loading scene: shader integrity, stall-proof progress clock, and 3D framing across devices", async () => {
  const {
    VERTEX_SHADER, fragmentShader, createProgressClock, wispDepthAt, wispLocalAt,
    projectLocal, projectWorld, screenToSeaWorld, REVEAL_SECONDS,
  } = await import("../src/loading-scene.js");
  assert.ok(REVEAL_SECONDS > 0.5 && REVEAL_SECONDS <= 0.85, `fast reveal: ${REVEAL_SECONDS}s`);
  const { toneBlock, wgslToGlsl } = await import("../src/tone-glsl.js");
  const toneGlsl = wgslToGlsl(toneBlock(shader("tone.wgsl")));
  const frag = fragmentShader(toneGlsl);
  assert.ok(VERTEX_SHADER.startsWith("#version 300 es"));
  assert.ok(frag.startsWith("#version 300 es"));
  assert.match(frag, /tone_curve\(/);
  assert.doesNotMatch(frag.replace(/\/\/.*$/gm, ""), /\b(?:vec[234]f|f32|fn )\b/);
  // Reveal: sky cross-fades cleanly with no outline; sea recedes as a sheet with broken foam lace.
  assert.match(frag, /float skyA = uReveal > 0\.0005 \? \(1\.0 - smoothstep/);
  assert.match(frag, /\blace = smoothstep\(/);
  assert.doesNotMatch(frag, /pow\(\(od -/, "no negative-base pow() in reveal foam");
  let braces = 0, parens = 0;
  for (const ch of frag) {
    if (ch === "{") braces++; else if (ch === "}") braces--;
    if (ch === "(") parens++; else if (ch === ")") parens--;
    assert.ok(braces >= 0 && parens >= 0);
  }
  assert.equal(braces, 0, "balanced shader braces");
  assert.equal(parens, 0, "balanced shader parens");
  // Ensure no helper function name is shadowed by a local variable declaration.
  const fnNames = [...frag.matchAll(/^(?:float|vec[234]|void)\s+(\w+)\s*\(/gm)].map((m) => m[1]).filter((n) => n !== "main");
  const mainBody = frag.slice(frag.indexOf("void main()"));
  for (const fn of fnNames) {
    assert.doesNotMatch(mainBody, new RegExp(`\\b(?:float|int|vec[234])\\s+${fn}\\b`), `local variable must not shadow ${fn}()`);
  }
  // Ensure every uniform name bound in JS is declared in the fragment shader.
  const declared = new Set([...frag.matchAll(/^uniform\s+\w+\s+([^;]+);/gm)].flatMap((m) => m[1].split(",").map((s) => s.trim().replace(/\[\d+\]$/, ""))));
  const sceneSrc = readFileSync(new URL("../src/loading-scene.js", import.meta.url), "utf8");
  for (const m of sceneSrc.matchAll(/loc\("(\w+)(?:\[0\])?"\)/g)) {
    assert.ok(declared.has(m[1]), `uniform ${m[1]} declared in shader`);
  }

  // Progress clock: pure function of wall time, never fakes past next milestone, survives 400ms stalls.
  const clock = createProgressClock(1000);
  assert.deepEqual(clock.milestoneTimes(), [-1, -1, -1, -1, -1]);
  assert.equal(clock.mark("start", 1100).length, 0);
  assert.ok(clock.progressAt(30000) < STAGES.gpu, "20s+ drift after start never reaches gpu");
  assert.deepEqual(clock.mark("gpu", 1400), [0]);
  assert.ok(clock.dipAt(1650) > 0.3, "milestone triggers surface-kiss dip");
  assert.equal(clock.dipAt(3000), 0, "dip settles cleanly to zero");
  assert.ok(clock.progressAt(40000) < STAGES.island, "long wait after gpu never reaches island");
  // Same timestamp evaluated directly after a 400 ms stall equals continuous ticking.
  const pAfterStall = clock.progressAt(2600);
  const clockB = createProgressClock(1000);
  clockB.mark("start", 1100);
  clockB.mark("gpu", 1400);
  for (let t = 1433; t < 2600; t += 33) clockB.progressAt(t);
  assert.equal(clockB.progressAt(2600), pAfterStall, "pure function of time across stalls");
  assert.deepEqual(clock.mark("gpu", 2700), [], "duplicate milestone ignored");

  // 3D wisp depth and screen projection across phone portrait and ultrawide desktop.
  assert.ok(wispDepthAt(0) > wispDepthAt(0.5) && wispDepthAt(0.5) > wispDepthAt(1));
  assert.ok(wispDepthAt(1) > 4 && wispDepthAt(1) < 8);
  const h = horizonAt(HOME_VIEW);
  for (const aspect of [375 / 812, 16 / 10, 21 / 9]) {
    for (const p of [0.04, 0.2, 0.36, 0.7, 0.86, 1]) {
      const proj = projectLocal(HOME_VIEW, wispLocalAt(p, 1.7, 0.2), aspect);
      assert.ok(proj && proj[0] > 0.15 && proj[0] < 0.85, `u in frame (${aspect}, ${p}): ${proj}`);
      assert.ok(proj[1] > h && proj[1] < 0.9, `v on sea below horizon (${aspect}, ${p}): ${proj}`);
    }
    const world = screenToSeaWorld(HOME_VIEW, [0.44, 0.56], aspect, 0.25);
    const back = projectWorld(HOME_VIEW, world, aspect);
    assert.ok(Math.abs(back[0] - 0.44) < 1e-4 && Math.abs(back[1] - 0.56) < 1e-4, `screenToSeaWorld round-trip (${aspect})`);
  }
});

test("WebGL2 ocean painter: draws immediately, caps at 30fps, hands over in alpha, and stops cleanly", async () => {
  const uniforms = {};
  let draws = 0, lost = 0;
  const mockGl = {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
    ARRAY_BUFFER: 5, STATIC_DRAW: 6, FLOAT: 7, TEXTURE0: 10, TEXTURE_2D: 11,
    TEXTURE_MIN_FILTER: 12, TEXTURE_MAG_FILTER: 13, LINEAR: 14,
    TEXTURE_WRAP_S: 15, TEXTURE_WRAP_T: 16, REPEAT: 17, CLAMP_TO_EDGE: 18,
    RGBA16F: 19, RGBA: 20, HALF_FLOAT: 21, TRIANGLES: 22,
    createShader: () => ({}), shaderSource() {}, compileShader() {},
    getShaderParameter: () => true, getShaderInfoLog: () => "",
    createProgram: () => ({}), attachShader() {}, linkProgram() {},
    getProgramParameter: () => true, getProgramInfoLog: () => "",
    useProgram() {}, createBuffer: () => ({}), bindBuffer() {}, bufferData() {},
    getAttribLocation: () => 0, enableVertexAttribArray() {}, vertexAttribPointer() {},
    getUniformLocation: (_, name) => name,
    createTexture: () => ({}), activeTexture() {}, bindTexture() {}, texParameteri() {}, texImage2D() {},
    viewport() {},
    uniform1i: (n, v) => { uniforms[n] = v; },
    uniform1f: (n, v) => { uniforms[n] = v; },
    uniform2f: (n, a, b) => { uniforms[n] = [a, b]; },
    uniform3f: (n, a, b, c) => { uniforms[n] = [a, b, c]; },
    uniform4f: (n, a, b, c, d) => { uniforms[n] = [a, b, c, d]; },
    uniform3fv: (n, v) => { uniforms[n] = [...v]; },
    uniform4fv: (n, v) => { uniforms[n] = [...v]; },
    drawArrays() { draws++; },
    getExtension: (name) => (name === "WEBGL_lose_context" ? { loseContext() { lost++; } } : null),
  };

  // Full motion with WebGL2
  const page = fakePage();
  const canvas = page.root.querySelector("canvas");
  canvas.getContext = (id) => (id === "webgl2" ? mockGl : null);
  const veil = createLoadingScreen({ document: page.document, storage: null });
  assert.equal(page.root.dataset.painted, "");
  assert.equal(page.root.dataset.fallback, undefined);
  assert.equal(draws, 1, "first frame drawn immediately");
  assert.equal(uniforms.uReveal, 0);
  assert.ok(uniforms.uRes[0] * uniforms.uRes[1] <= 1050000, `capped near 1.0M pixels: ${uniforms.uRes}`);
  // Rapid ticks within <15 ms do not exceed 60 fps.
  const beforeRapid = draws;
  page.flush();
  assert.equal(draws, beforeRapid, "60fps gate skips sub-15ms RAF tick");
  veil.progress("gpu");
  page.flush();
  assert.ok(uniforms["uRings[0]"][2] >= 0, "gpu milestone activates ring 0");
  assert.ok(uniforms["uRings[0]"][6] < 0, "unreached island milestone stays inactive");
  const walker = createWalker({ trunks: [], domes: [] });
  veil.ready({ view: walker.camera, cat: walker.cat });
  page.flush();
  page.flush();
  assert.equal(page.root.dataset.state, "leaving");
  await new Promise((r) => setTimeout(r, 45));
  page.flush();
  assert.ok(uniforms.uReveal > 0 && uniforms.uReveal < 1, `reveal advances in alpha: ${uniforms.uReveal}`);
  veil.dispose();
  assert.equal(lost, 1, "WebGL context released on dispose");

  // Reduced motion with WebGL2: single calm frame, no running loop, plain cross-fade.
  draws = 0;
  const rPage = fakePage({ reduced: true });
  rPage.root.querySelector("canvas").getContext = (id) => (id === "webgl2" ? mockGl : null);
  const rVeil = createLoadingScreen({ document: rPage.document, storage: null });
  assert.equal(draws, 1, "reduced motion paints one still frame");
  assert.equal(rPage.frames.length, 0, "reduced motion runs no continuous animation loop");
  rVeil.ready();
  rPage.flush();
  rPage.flush();
  assert.equal(rPage.root.dataset.state, "leaving");
  assert.equal(uniforms.uReveal, 0, "reduced motion uses plain CSS fade, not aperture reveal");
  rVeil.dispose();
});

test("OffscreenCanvas worker: keeps rendering off main thread, syncs milestones/reveal, falls back and terminates cleanly", async () => {
  const workers = [];
  const PrevWorker = globalThis.Worker;
  globalThis.Worker = class FakeWorker {
    constructor(url, opts) {
      this.url = String(url);
      this.opts = opts;
      this.sent = [];
      this.terminated = 0;
      workers.push(this);
    }
    postMessage(msg, transfer) { this.sent.push({ msg, transfer }); }
    terminate() { this.terminated++; }
  };
  try {
    const page = fakePage();
    const offscreen = { kind: "offscreen" };
    const canvas = page.root.querySelector("canvas");
    canvas.transferControlToOffscreen = () => offscreen;
    canvas.cloneNode = () => ({ dataset: {}, style: { setProperty() {} }, getContext: () => null });
    canvas.replaceWith = () => {};

    const veil = createLoadingScreen({ document: page.document, storage: null });
    assert.equal(workers.length, 1);
    const w = workers[0];
    assert.match(w.url, /loading-worker\.js$/);
    assert.equal(w.sent[0].msg.type, "init");
    assert.equal(w.sent[0].msg.canvas, offscreen);
    assert.ok(w.sent[0].transfer.includes(offscreen), "transfers OffscreenCanvas immediately on boot");
    assert.equal(w.sent[1].msg.type, "table", "streams sky table once ready");
    assert.equal(page.root.dataset.painted, undefined, "waits for worker first frame before showing canvas");
    w.onmessage({ data: { type: "ready" } });
    assert.equal(page.root.dataset.painted, "");

    veil.progress("gpu");
    const mGpu = w.sent.find((e) => e.msg.type === "milestone" && e.msg.name === "gpu");
    assert.ok(mGpu && Number.isFinite(mGpu.msg.at), "forwards milestone with shared epoch timestamp");

    const walker = createWalker({ trunks: [], domes: [] });
    veil.ready({ view: walker.camera, cat: walker.cat });
    page.flush();
    page.flush();
    const leaveMsg = w.sent.find((e) => e.msg.type === "leave");
    assert.ok(leaveMsg && Array.isArray(leaveMsg.msg.target), "forwards wisp reveal target to worker");

    await new Promise((r) => setTimeout(r, 900));
    assert.equal(page.root.hidden, true, "veil clears within ~0.85s after ready");
    assert.ok(w.sent.some((e) => e.msg.type === "dispose"), "asks worker to release WebGL2 context");
    w.onmessage({ data: { type: "disposed" } });
    assert.equal(w.terminated, 1, "worker terminated after GPU context release");

    // Worker failure falls back cleanly to CSS/main-thread without throwing.
    const fPage = fakePage();
    const fCanvas = fPage.root.querySelector("canvas");
    fCanvas.transferControlToOffscreen = () => ({ kind: "offscreen2" });
    fCanvas.cloneNode = () => ({ dataset: {}, style: { setProperty() {} }, getContext: () => null });
    fCanvas.replaceWith = () => {};
    const fVeil = createLoadingScreen({ document: fPage.document, storage: null });
    const fw = workers[1];
    fw.onmessage({ data: { type: "fail" } });
    assert.equal(fPage.root.dataset.fallback, "", "falls back cleanly when worker WebGL2 fails");
    fVeil.dispose();
    await new Promise((r) => setTimeout(r, 80));
    assert.ok(fw.terminated >= 1, "failed worker terminated");
  } finally {
    globalThis.Worker = PrevWorker;
  }
});

test("ocean waves: no dominant period near lens, balanced left/right at noon & overcast, wisp stays >= 0.15 m above crests", async () => {
  const {
    WISP_CAM_H, sampleOcean, swellBuildAt, seaStateFor, wispCrestHeight, wispWorldAt, createProgressClock,
  } = await import("../src/loading-scene.js");

  // 1. Spectral check: slope along a 12 m line near the lens has no dominant periodic spike.
  const N = 256, span = 12;
  for (const angle of [0, 0.7, 1.57]) {
    const cx = Math.cos(angle), cz = Math.sin(angle);
    const series = [];
    for (let i = 0; i < N; i++) {
      const s = (i / N) * span;
      const [gx, gz] = sampleOcean(-6 + s * cx, s * cz, 0.02, 4.2, 1.0, 1.0);
      series.push(gx * cx + gz * cz);
    }
    const mean = series.reduce((a, b) => a + b, 0) / N;
    const ac = series.map((v) => v - mean);
    let totalPow = 0, maxPow = 0;
    for (let k = 1; k < N / 2; k++) {
      let re = 0, im = 0;
      for (let n = 0; n < N; n++) {
        const a = (2 * Math.PI * k * n) / N;
        re += ac[n] * Math.cos(a);
        im -= ac[n] * Math.sin(a);
      }
      const p = re * re + im * im;
      totalPow += p;
      if (p > maxPow) maxPow = p;
    }
    assert.ok(totalPow > 0, "near-lens slope is alive");
    assert.ok(maxPow / totalPow < 0.16, `no dominant periodic spike (angle ${angle}): ${(maxPow / totalPow).toFixed(3)}`);
  }

  // Far-distance band-limiting: fine ripples fade cleanly near the horizon.
  let nearVar = 0, farVar = 0;
  for (let i = 0; i < 64; i++) {
    const [ngx, ngz] = sampleOcean(-6 - i * 0.1, i * 0.13, 0.015, 3.0, 1.0, 1.0);
    const [fgx, fgz] = sampleOcean(-80 - i * 0.5, i * 0.6, 3.5, 3.0, 1.0, 1.0);
    nearVar += ngx * ngx + ngz * ngz;
    farVar += fgx * fgx + fgz * fgz;
  }
  assert.ok(farVar < nearVar * 0.15, `far ripples damped cleanly: far=${farVar.toFixed(4)} vs near=${nearVar.toFixed(4)}`);

  // 2. Left vs. right fifth brightness at noon and under overcast cloud: within 4%.
  for (const [label, weather] of [["noon-clear", null], ["noon-overcast", presetWeather("overcast")]]) {
    const field = skyField(at(750), weather);
    const ss = seaStateFor(weather), asp = 16 / 10;
    const meanBand = (u0, u1) => {
      let sum = 0, count = 0;
      for (const t of [1.5, 4.5, 8.0]) {
        const build = swellBuildAt(t);
        for (let iv = 0; iv < 8; iv++) {
          const v = 0.42 + (iv / 7) * 0.20;
          for (let iu = 0; iu < 8; iu++) {
            const u = u0 + (iu / 7) * (u1 - u0);
            const ray = viewRay(HOME_VIEW, u, v, asp);
            const ny = Math.max(-ray[1], 0.0015), dist = WISP_CAM_H / ny;
            const fp = dist / (0.9 * 900 * ny);
            const [gx, gz] = sampleOcean(ray[0] * dist, ray[2] * dist, fp, t, ss, build);
            const len = Math.hypot(-gx, 1, -gz);
            const nx = -gx / len, nyN = 1 / len, nz = -gz / len;
            const ndotv = Math.max(0, Math.min(1, -(nx * ray[0] + nyN * ray[1] + nz * ray[2])));
            const rx = ray[0] + 2 * ndotv * nx, ry = Math.max(0.0025, ray[1] + 2 * ndotv * nyN), rz = ray[2] + 2 * ndotv * nz;
            const rLen = Math.hypot(rx, ry, rz);
            const sky = field.sky([rx / rLen, ry / rLen, rz / rLen]);
            const fr = (0.02 + 0.98 * Math.pow(1 - ndotv, 5)) * 0.62;
            const hdr = [0, 1, 2].map((c) => field.body[c] * (1 - fr) + sky[c] * fr);
            const mapped = toneCurve(hdr, field.adapt);
            sum += mapped[0] * 0.2126 + mapped[1] * 0.7152 + mapped[2] * 0.0722;
            count++;
          }
        }
      }
      return sum / count;
    };
    const left = meanBand(0.02, 0.20), right = meanBand(0.80, 0.98);
    const diff = Math.abs(left - right) / ((left + right) * 0.5);
    assert.ok(diff < 0.04, `${label}: left (${left.toFixed(4)}) vs right (${right.toFixed(4)}) diff ${(diff * 100).toFixed(2)}% < 4%`);
  }

  // 3. Wisp crest-riding: over 30 s and all milestones, always >= 0.15 m above highest water within 0.5 m & sightline.
  const clock = createProgressClock(0);
  const schedule = [[500, "start"], [2000, "gpu"], [7000, "island"], [15000, "world"], [22000, "shaders"], [28000, "ready"]];
  let idx = 0;
  for (let ms = 0; ms <= 30000; ms += 100) {
    while (idx < schedule.length && ms >= schedule[idx][0]) {
      clock.mark(schedule[idx][1], schedule[idx][0]);
      idx++;
    }
    const t = ms * 0.001, p = clock.progressAt(ms), dip = clock.dipAt(ms);
    const pos = wispWorldAt(HOME_VIEW, p, t, dip, presetWeather("overcast"));
    const peak = wispCrestHeight(HOME_VIEW, pos[0], pos[2], t, presetWeather("overcast"), swellBuildAt(t));
    assert.ok(pos[1] - peak >= 0.15 - 1e-9, `t=${t.toFixed(1)}s dip=${dip.toFixed(2)} clearance=${(pos[1] - peak).toFixed(3)}m`);
  }
});

// The way in always ends (src/boot-guard.js): a compile that never
// resolves still ends with the veil lifted and a plain line, in bounded time.
test("a pipeline that never resolves ends in the fallback and a plain line, not a veil left up", async () => {
  const { within } = await import("../src/boot-guard.js");
  const { failureText } = await import("../src/loading-screen.js");
  const page = fakePage();
  const said = [], marks = [];
  let done = null;
  const boot = { mark: (n) => marks.push(n), done: (how) => (done = how), say: (t) => said.push(t), trace: () => ({ stage: marks.at(-1) }) };
  const veil = createLoadingScreen({ document: page.document, storage: null, boot });
  const started = performance.now();
  const load = async () => {
    veil.progress("gpu");
    veil.progress("island");
    await within(new Promise(() => {}), "compile", { ms: 60 });
    veil.progress("world");
  };
  const warn = console.warn;
  const lines = [];
  console.warn = (...a) => lines.push(a.join(" "));
  try {
    await load().catch((error) => veil.fail(error));
  } finally {
    console.warn = warn;
  }
  assert.deepEqual(marks.slice(0, 3), ["veil", "gpu", "island"]);
  assert.equal(page.root.dataset.state, "failed");
  assert.equal(done, "failed");
  assert.equal(said.length, 1, "the visitor is told");
  assert.ok(lines.some((l) => /failed at "compile"/.test(l)), "the console names the stage");
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal(page.root.hidden, true, "the veil is gone");
  assert.ok(performance.now() - started < 1500);
  // What the line says: without WebGPU, what would draw it; else plainly.
  assert.match(failureText(new Error("x"), undefined), /needs webgpu/);
  assert.match(failureText({ code: "VGPU-RING1-UNSUPPORTED", message: "navigator.gpu.requestAdapter() returned null." }, {}), /needs webgpu/);
  assert.match(failureText(new Error('loading stalled at "compile" after 60 s'), {}), /couldn't start/);
});

test("a worker that never paints: the CSS wisp moves instead, and a late first frame still takes over", async () => {
  const PrevWorker = globalThis.Worker;
  const workers = [];
  globalThis.Worker = class { constructor() { this.sent = []; workers.push(this); } postMessage(m) { this.sent.push(m); } terminate() {} };
  const warn = console.warn;
  console.warn = () => {};
  try {
    const page = fakePage();
    const canvas = page.root.querySelector("canvas");
    canvas.transferControlToOffscreen = () => ({});
    const veil = createLoadingScreen({ document: page.document, storage: null, workerPaintMs: 40 });
    assert.equal(page.root.dataset.fallback, undefined);
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(page.root.dataset.fallback, "", "the CSS veil shows while the worker is silent");
    workers[0].onmessage({ data: { type: "ready" } });
    assert.equal(page.root.dataset.painted, "");
    assert.equal(page.root.dataset.fallback, undefined, "the worker's sea takes over");
    veil.dispose();
  } finally {
    globalThis.Worker = PrevWorker;
    console.warn = warn;
  }
});
