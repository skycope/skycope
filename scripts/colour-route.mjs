// The colour reference route (docs/review/light-lab.md): seed 1847, a pinned
// date (the `home-noon` review fixture: 30 Sep 2026), locked cameras, five
// subjects under six lights, in the classic renderer every visitor sees.
//   node scripts/colour-route.mjs <outDir> [--port 5342] [--cdp 9442]
//     [--lights clear-noon,storm-noon] [--views shade,granite] [--query k=v&k2=v2]
//     [--at '{"shade":{"x":40}}']   override a view's fields
//     [--probe "js expression"]     evaluate after load, print, exit
//     [--eval "js"]                 run after each load, before the stills
//     [--path /perf-base/]          a snapshot of another commit, for the before set:
//       mkdir perf-base && git archive <ref> src index.html | tar -x -C perf-base
//       sed -i '' 's#"/src/#"/perf-base/src/#g' perf-base/index.html
// Needs the dev server running. Exactly one Chrome, killed on exit.
// Stills: <outDir>/<light>-<view>.png and meta.json (the frame's light).
// scripts/colour-stats.mjs measures them; scripts/colour-sheet.sh tiles them.
import { spawn } from "node:child_process";
import { mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";

const argv = process.argv.slice(2);
const opt = { _: [] };
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith("--")) opt[argv[i].slice(2)] = argv[i + 1] === undefined || argv[i + 1].startsWith("--") ? true : argv[++i];
  else opt._.push(argv[i]);
}
const OUT = opt._[0] ?? "colour-route";
const PORT = opt.port ?? 5342, CDP = opt.cdp ?? 9442;
const W = 1280, H = 800;

const LIGHTS = {
  "clear-noon": { weather: "clear", minutes: 750 },
  "overcast-noon": { weather: "overcast", minutes: 750 },
  "storm-noon": { weather: "storm", minutes: 750 },
  "clear-gold": { weather: "clear", minutes: 1085 },
  "clear-dusk": { weather: "clear", minutes: 1140 },
  "clear-night": { weather: "clear", minutes: 1320 },
};
// Coast metres for seed 1847: the cat at (x, z), the camera looking toward
// (tx, tz) from `dist` behind it at elevation `el` (radians); `heading`
// turns the cat relative to the camera.
const VIEWS = {
  // (a) the tabby side-on in fynbos at the edge of tree shade.
  shade: { x: 44, z: 80, tx: 52, tz: 86, el: 0.1, dist: 2, heading: 1.4 },
  // (b) granite against the shallows.
  granite: { shore: [-0.2, 1.5], out: true, el: 0.16, dist: 3.4 },
  // (c) forest interior, trunks against the horizon.
  interior: { x: 70, z: 60, tx: 130, tz: 58, el: 0.12, dist: 3.4 },
  // (d) the beach, looking at the distant islands.
  isles: { shore: [0.2, 1.5], out: true, el: 0.16, dist: 3.4 },
  // (e) the hilltop, over the canopy to the sea.
  hilltop: { x: 60, z: 80, tx: 12, tz: 9, el: 0.3, dist: 8 },
  // The cat close, for its shadows and coat: sun side, and into the sun.
  cat: { shore: [0.2, 4], yaw: 0.6, el: 0.16, dist: 1.15, heading: 1.5 },
  // Into the low sun through the crowns, for transmitted light.
  backlit: { x: 70, z: 60, yaw: -0.75, el: 0.02, dist: 3 },
  "cat-back": { shore: [0.2, 4], yaw: 3.5, el: 0.1, dist: 1.15, heading: 1.3 },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lights = opt.lights ? opt.lights.split(",") : Object.keys(LIGHTS);
const views = opt.views ? opt.views.split(",") : Object.keys(VIEWS);
const overrides = opt.at ? JSON.parse(opt.at) : {};

await mkdir(OUT, { recursive: true });
const profile = join(OUT, ".chrome");
const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
  "--headless=new", "--enable-unsafe-webgpu", `--remote-debugging-port=${CDP}`, "--no-first-run", "--no-default-browser-check",
  `--user-data-dir=${profile}`, `--window-size=${W},${H}`, "--hide-scrollbars", "--mute-audio",
  "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows",
], { stdio: "ignore" });
const stop = async () => {
  try { chrome.kill("SIGKILL"); } catch {}
  await sleep(400);
  await rm(profile, { recursive: true, force: true }).catch(() => {});
};
process.on("SIGINT", () => stop().then(() => process.exit(1)));
process.on("SIGTERM", () => stop().then(() => process.exit(1)));
try {
  let targets = [];
  for (let i = 0; i < 100; i++) {
    try { targets = await (await fetch(`http://127.0.0.1:${CDP}/json`)).json(); if (targets.some((t) => t.type === "page")) break; } catch {}
    await sleep(200);
  }
  const ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  let id = 0;
  const pending = new Map();
  const errors = [];
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description?.slice(0, 300));
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") errors.push(m.params.args.map((a) => a.value ?? a.description).join(" ").slice(0, 300));
  });
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? "eval failed");
    return r.result?.result?.value;
  };
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false, screenWidth: 1440, screenHeight: 900 });
  const reduce = (on) => send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: on ? "reduce" : "no-preference" }] });

  let loaded = null;
  const meta = {};
  for (const name of lights) {
    const light = LIGHTS[name];
    if (loaded !== light.weather) {
      await reduce(false);
      await send("Page.navigate", { url: `http://127.0.0.1:${PORT}${opt.path ?? "/"}?perf&seed=1847&review=home-noon&weather=${light.weather}${opt.query ? "&" + opt.query : ""}` });
      for (let i = 0; i < 300; i++) {
        if (await evaluate("!!(window.skycope && skycope.walker && skycope.landscape && skycope.renderFrame && skycope.revealedAt !== undefined)").catch(() => false)) break;
        await sleep(200);
      }
      await sleep(2500);
      await evaluate("skycope.thread.journey.tick = () => {}; skycope.budget.pin(0)");
      loaded = light.weather;
      if (opt.eval) await evaluate(opt.eval);
      if (opt.probe) { console.log(JSON.stringify(await evaluate(opt.probe), null, 1)); break; }
    }
    for (const view of views) {
      const v = { ...VIEWS[view], ...(overrides[view] ?? {}) };
      const place = `(() => {
        const s = skycope, w = s.walker, c = w.cat, cam = w.camera, v = ${JSON.stringify(v)};
        s.keys.clear(); s.lastInput = performance.now();
        const sl = document.querySelector("#time");
        if (Number(sl.value) !== ${light.minutes}) { sl.value = ${light.minutes}; sl.dispatchEvent(new Event("input")); }
        let { x, z, tx, tz } = v;
        const I = { x: 58, z: 70 };
        if (v.rock !== undefined) {
          const list = s.landscape.surf.sections, r = list[v.rock % list.length], p = r.position ?? r.center ?? r;
          const dx = p.x - I.x, dz = p.z - I.z, L = Math.hypot(dx, dz), back = v.back ?? 5, side = v.side ?? 0;
          x = p.x - dx / L * back + side * dz / L; z = p.z - dz / L * back - side * dx / L; tx = p.x; tz = p.z;
        }
        if (v.shore) {
          const t = Math.atan2(-I.z, 6 - I.x) + v.shore[0];
          const r = 62 + 14 * Math.sin(2 * t + 0.8) + 7 * Math.sin(3 * t + 2.1) - v.shore[1];
          x = I.x + Math.cos(t) * r; z = I.z + Math.sin(t) * r;
          if (v.out) { tx = x + (x - I.x); tz = z + (z - I.z); }
        }
        c.x = x; c.z = z; c.y = w.surface(x, z); c.speed = 0; c.vy = 0; c.air = 0; c.sit = 0; c.idle = 0;
        const yaw = v.yaw ?? Math.atan2(tx - x, tz - z);
        c.heading = yaw + (v.heading ?? 0);
        cam.yaw = yaw; cam.elevation = v.el; cam.distance = v.dist; cam.targetY = c.y;
        return [x, z, yaw];
      })()`;
      await reduce(false);
      const at = await evaluate(place);
      await sleep(Number(opt.settle ?? 3200));
      await evaluate(place);
      await sleep(900);
      await reduce(true);
      await sleep(350);
      await evaluate("skycope.time = 1000");
      await sleep(600);
      const shot = await send("Page.captureScreenshot", { format: "png" });
      await writeFile(join(OUT, `${name}-${view}.png`), Buffer.from(shot.result.data, "base64"));
      const info = await evaluate(`(() => { const s = skycope, l = s.lighting, q = (a) => a && Array.from(a, (v) => +v.toPrecision(4)); return { exposure: l && +l.exposure.toPrecision(4), direct: q(l?.direct), sky: q(l?.sky), fog: +s.landscape.scene.fog.density.toPrecision(3) }; })()`).catch((e) => ({ error: String(e) }));
      meta[`${name}-${view}`] = { at, ...info };
      console.log(`${name}-${view}`, JSON.stringify({ at: at.map((n) => +n.toFixed(2)), ...info }));
    }
  }
  if (!opt.probe) await writeFile(join(OUT, "meta.json"), JSON.stringify({ query: opt.query ?? "", meta }, null, 1));
  if (errors.length) console.log("page errors:", [...new Set(errors)].slice(0, 6));
  try { ws.close(); } catch {}
} finally {
  await stop();
}
process.exit(0);
