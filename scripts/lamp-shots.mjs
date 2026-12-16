// The practical lights at night (docs/review/light/look2.md): the boat's
// hurricane lantern afloat and the home lantern on the beach, from locked
// cameras, seed 1847, the `home-noon` fixture's date (or `--date`).
//   node scripts/lamp-shots.mjs <outDir> [--port 5356] [--cdp 9656]
//     [--minutes 1320] [--date 2026-10-10] [--only boat,home] [--path /perf-base/]
// Needs the dev server. Exactly one Chrome, killed on exit. Stills are PNG.
import { spawn } from "node:child_process";
import { mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";

const argv = process.argv.slice(2);
const opt = { _: [] };
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith("--")) opt[argv[i].slice(2)] = argv[i + 1] === undefined || argv[i + 1].startsWith("--") ? true : argv[++i];
  else opt._.push(argv[i]);
}
const OUT = opt._[0] ?? "lamp-shots";
const PORT = opt.port ?? 5356, CDP = opt.cdp ?? 9656;
const MINUTES = Number(opt.minutes ?? 1320);
const W = 1280, H = 800;
const only = opt.only ? opt.only.split(",") : null;
const want = (n) => !only || only.some((o) => n.startsWith(o));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  const js = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? "eval failed");
    return r.result?.result?.value;
  };
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false, screenWidth: 1440, screenHeight: 900 });
  const HELPERS = `window.__b = {
    look(cx, cy, cz, tx, ty, tz) {
      const dx = tx - cx, dz = tz - cz;
      skycope.flight = { x: cx, y: cy, z: cz, azimuth: Math.atan2(dx, dz) - Math.PI / 4, pitch: Math.atan2(ty - cy, Math.hypot(dx, dz)), pointer: [0.5, 0.5], yaw: Math.atan2(dx, dz), elevation: 0.2, distance: Math.hypot(dx, dz) };
    },
    orbit(along, across, up, lookUp = 0.15, lookAlong = 0) {
      const s = skycope.boat.ride.state, fx = Math.sin(s.heading), fz = Math.cos(s.heading);
      const cx = s.x + fx * along + fz * across, cz = s.z + fz * along - fx * across;
      this.look(cx, s.y + up, cz, s.x + fx * lookAlong, s.y + lookUp, s.z + fz * lookAlong);
    },
    follow(...a) { clearInterval(this.timer); this.timer = setInterval(() => this.orbit(...a), 16); this.orbit(...a); },
    release() { clearInterval(this.timer); skycope.flight = skycope.walker.camera; },
    time(m) { const sl = document.querySelector('#time'); sl.value = m; sl.dispatchEvent(new Event('input')); },
  };`;
  async function load(query) {
    await send("Page.navigate", { url: `http://127.0.0.1:${PORT}${opt.path ?? "/"}?perf&seed=1847&review=home-noon${opt.date ? "&date=" + opt.date : ""}&${query}` });
    for (let i = 0; i < 300; i++) {
      await sleep(200);
      if (await js("!!(window.skycope && skycope.walker && skycope.landscape && skycope.renderFrame && skycope.revealedAt !== undefined && skycope.time > 1)").catch(() => false)) break;
    }
    await sleep(2500);
    await js(HELPERS);
    await js("skycope.thread.journey.tick = () => {}; skycope.budget.pin(0)");
  }
  async function snap(name) {
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await sleep(400);
    const shot = await send("Page.captureScreenshot", { format: "png" });
    await writeFile(join(OUT, `${name}.png`), Buffer.from(shot.result.data, "base64"));
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
    const info = await js(`(() => { const l = skycope.lighting; return { exposure: l && +l.exposure.toPrecision(3), sky: l && Array.from(l.sky, (v) => +v.toPrecision(3)), moon: skycope.celestial && +skycope.celestial.moon[1].toFixed(3) }; })()`).catch(() => ({}));
    console.log(name, JSON.stringify(info));
  }

  if (opt.probe) {
    await load(opt.query ?? "magic=home&weather=clear");
    await js(`__b.time(${MINUTES})`);
    await sleep(Number(opt.settle ?? 1500));
    console.log(JSON.stringify(await js(opt.probe), null, 1));
    only?.splice(0, only.length, "-none-");
  }
  if (want("boat") && !opt.probe) {
    await load("magic=boat&weather=clear");
    await js(`__b.time(${MINUTES})`);
    // Aboard, out from the cove along the shore.
    await js(`(() => { const r = skycope.boat.ride; r.ride.state = 'aboard'; r.ride.t = 0; r.ride.still = 0; })()`);
    await js(`(() => { const r = skycope.boat.ride, s = r.state; const ox = s.x - 58, oz = s.z - 70, L = Math.hypot(ox, oz); r.sailTo(s.x + ox / L * 18 + oz / L * 14, s.z + oz / L * 18 - ox / L * 14); })()`);
    await sleep(9000);
    await js(`(() => { const r = skycope.boat.ride; r.sailTo(r.state.x, r.state.z); })()`);
    await sleep(3000);
    for (const [name, args] of [
      ["boat-astern", [-5.5, 0.8, 1.9, 0.4]],
      ["boat-abeam", [0.4, 4.6, 1.2, 0.3]],
      ["boat-quarter-low", [-2.6, 2.4, 0.7, 0.35, 0.5]],
    ]) {
      if (!want(name)) continue;
      await js(`__b.follow(${args.join(",")})`);
      await sleep(1800);
      await snap(name);
    }
    await js("__b.release()");
    await sleep(2500);
    if (want("boat-aboard")) await snap("boat-aboard");
  }
  if (want("home") && !opt.probe) {
    await load("magic=home&weather=clear");
    await js(`__b.time(${MINUTES})`);
    const site = await js("(() => { const h = skycope.landscape.home; return [h.x, h.z, h.lamp.y]; })()");
    // The cat a metre from the post, the camera 4 m off looking at both.
    await js(`(() => { const w = skycope.walker, c = w.cat; c.x = ${site[0]} + 1.0; c.z = ${site[1]} + 0.4; c.y = w.surface(c.x, c.z); c.speed = 0; c.heading = -1.6; })()`);
    await sleep(800);
    const gy = await js(`skycope.walker.surface(${site[0]} + 3.6, ${site[1]} + 2.2)`);
    await js(`__b.look(${site[0]} + 3.6, ${gy} + 1.3, ${site[1]} + 2.2, ${site[0] + 0.4}, ${gy} + 0.3, ${site[1] + 0.2})`);
    await sleep(2500);
    await snap("home-near");
    const gy2 = await js(`skycope.walker.surface(${site[0]} - 9, ${site[1]} + 6)`);
    await js(`__b.look(${site[0]} - 9, ${Math.max(gy2, 0)} + 2.2, ${site[1]} + 6, ${site[0]}, 0.4, ${site[1]})`);
    await sleep(2000);
    await snap("home-far");
    await js("__b.release()");
  }
  if (errors.length) console.log("page errors:", [...new Set(errors)].slice(0, 6));
  try { ws.close(); } catch {}
} finally {
  await stop();
}
process.exit(0);
