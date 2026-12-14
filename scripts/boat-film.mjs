// Film the boat in a real browser: one headless Chrome (WebGPU sea + WebGL
// land), its own vite, both killed by PID when the run ends. Saves a frame
// every SHOT ms, a per-rendered-frame log (follow camera, hull pose, cat,
// state, nearest bird to the hull), contact sheets (ffmpeg) and a summary of
// the worst single-frame steps.
//
//   node scripts/boat-film.mjs <outDir> scenario=launch seed=1847 angle=180
//     weather=clear view=follow|side|bow|top seconds=22 shot=200
//     mode=quest|lab hold=1.8 renderer=classic port=5341 cdp=9441
//
// Scenarios:
//   launch   the cat walks (held W) into the upturned boat from `angle`
//            degrees round it. mode=quest starts outside the keepsake's radius
//            so the real ceremony plays; mode=lab wakes the gift directly at
//            3 m (launch-contact.test.js's replay). hold: seconds W stays
//            down after the launch starts (99: never released).
//   board    boat afloat (?magic=boat); the cat pushes at it from `side`
//            (port|starboard|bow|stern), stands aboard, then jumps out.
//   sail     aboard; W, then hard A, hard D, S; then steered at the beach
//            until it grounds and the cat hops out.
// view: follow is the game's own camera (the only one whose continuity is
// judged); side/bow/top replace the picture only: the walker's camera is
// still logged.
import { spawn, execFileSync } from "node:child_process";
import { mkdir, writeFile, rm, readFile } from "node:fs/promises";
import { resolve } from "node:path";

const out = resolve(process.argv[2] ?? "boat-film");
const opt = Object.fromEntries(process.argv.slice(3).map((a) => a.split("=")));
const scenario = opt.scenario ?? "launch";
const seed = Number(opt.seed ?? 1847), angle = Number(opt.angle ?? 180);
const weather = opt.weather ?? "clear", view = opt.view ?? "follow", mode = opt.mode ?? "quest";
const seconds = Number(opt.seconds ?? 22), SHOT = Number(opt.shot ?? 200), hold = Number(opt.hold ?? 1.8);
const port = Number(opt.port ?? 5341), cdp = Number(opt.cdp ?? 9441);
const renderer = opt.renderer ?? "classic", side = opt.side ?? "port";
const W = Number(opt.width ?? 1280), H = Number(opt.height ?? 800);
const profile = resolve(opt.profile ?? `${out}/../.chrome-profile`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

const children = [];
const stop = () => { for (const c of children) try { c.kill("SIGKILL"); } catch {} };
process.on("exit", stop);
process.on("SIGINT", () => process.exit(1));
process.on("SIGTERM", () => process.exit(1));

const vite = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "--port", String(port), "--host", "127.0.0.1", "--strictPort"], { stdio: "ignore" });
children.push(vite);
const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
  "--headless=new", "--enable-unsafe-webgpu", `--remote-debugging-port=${cdp}`, "--no-first-run", `--user-data-dir=${profile}`,
  `--window-size=${W},${H}`, "--hide-scrollbars", "--mute-audio", "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
], { stdio: "ignore" });
children.push(chrome);

let targets = [];
for (let i = 0; i < 100; i++) {
  try {
    targets = await (await fetch(`http://127.0.0.1:${cdp}/json`)).json();
    if (targets.some((t) => t.type === "page") && (await fetch(`http://127.0.0.1:${port}/`)).ok) break;
  } catch {}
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
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") errors.push(m.params.args.map((a) => a.value ?? a.description).join(" ").slice(0, 300));
  if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description?.slice(0, 300));
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (expr) => {
  const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? "eval failed");
  return r.result?.result?.value;
};
await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false, screenWidth: 1440, screenHeight: 900 });

async function load(query) {
  await send("Page.navigate", { url: `http://127.0.0.1:${port}/?perf&seed=${seed}&minutes=750&weather=${weather}${renderer === "classic" ? "" : "&renderer=" + renderer}${query}` });
  for (let i = 0; i < 400; i++) {
    await sleep(250);
    try { if (await js("!!(window.skycope && skycope.walker && skycope.boat && skycope.revealedAt)")) return; } catch {}
  }
  throw new Error("the game never revealed: " + errors.join(" | "));
}

// In the page: the per-frame log, a label burnt into every screenshot, and
// the alternate views.
const PAGE = `(() => {
  const S = skycope, F = window.__film = { frames: [], n: 0, view: ${JSON.stringify(view)}, note: "", on: false };
  const label = document.createElement("div");
  label.style.cssText = "position:fixed;left:6px;top:6px;z-index:99999;font:600 15px ui-monospace,monospace;color:#fff;background:rgba(0,0,0,.6);padding:3px 7px;pointer-events:none";
  document.body.append(label);
  const hull = () => { const r = S.boat.ride; return r.ride.state === "launching" || !r.afloat ? r.ride.pose : r.state; };
  F.hull = hull;
  // Metres between a bird's body and the hull's plan (4.6 x 1.55 m box).
  const gap = (p, b) => {
    const fx = Math.sin(p.heading), fz = Math.cos(p.heading), dx = b.x - p.x, dz = b.z - p.z;
    const u = Math.abs(dx * fx + dz * fz) - 2.3, v = Math.abs(dx * fz - dz * fx) - 0.775;
    return Math.hypot(Math.max(u, 0), Math.max(v, 0)) + Math.min(0, Math.max(u, v)) - 0.17 * (b.size ?? 1);
  };
  const look = (cx, cy, cz, tx, ty, tz) => {
    const dx = tx - cx, dz = tz - cz;
    S.flight = { x: cx, y: cy, z: cz, azimuth: Math.atan2(dx, dz) - Math.PI / 4, pitch: Math.atan2(ty - cy, Math.hypot(dx, dz)), pointer: [0.5, 0.5], yaw: Math.atan2(dx, dz), elevation: 0.2, distance: Math.hypot(dx, dz) };
  };
  const tick = () => {
    requestAnimationFrame(tick);
    const r = S.boat.ride, p = hull(), c = S.walker.camera, cat = S.walker.cat;
    if (F.view !== "follow") {
      const fx = Math.sin(p.heading), fz = Math.cos(p.heading);
      const at = F.view === "side" ? [0.3, 6.2, 1.5] : F.view === "port" ? [0.3, -6.2, 1.5] : F.view === "bow" ? [5.2, 1.6, 1.3] : F.view === "low" ? [0.4, 3.4, 0.55] : F.view === "high" ? [-1.5, 0.01, 13] : [-0.6, 0.01, 6.5];
      const g = S.walker.surface(p.x + fx * at[0] + fz * at[1], p.z + fz * at[0] - fx * at[1]);
      look(p.x + fx * at[0] + fz * at[1], Math.max(p.y, g, 0) + at[2], p.z + fz * at[0] - fx * at[1], p.x, p.y + 0.25, p.z);
    }
    if (!F.on) return;
    let near = Infinity, who = -1;
    const birds = S.landscape.wildlife.penguins.birds;
    for (const b of birds) { const d = gap(p, b); if (d < near) { near = d; who = b.i; } }
    const s = r.state;
    F.frames.push([performance.now(), S.time, c.x, c.y, c.z, c.azimuth, c.pitch, r.ride.state, p.phase ?? "", p.x, p.y, p.z, p.heading, p.pitch, p.roll, cat.x, cat.y, cat.z, cat.heading, cat.air, cat.speed, near, who, document.body.dataset.ceremony ? 1 : 0, s.immersion, F.note]);
    label.textContent = F.n + " · " + (S.time - F.t0).toFixed(2) + " s · " + r.ride.state + (p.phase ? "/" + p.phase : "") + " · bird " + near.toFixed(2) + " m" + (F.note ? " · " + F.note : "");
    F.n++;
  };
  F.start = () => { F.t0 = S.time; F.on = true; };
  requestAnimationFrame(tick);
})()`;

let shots = 0;
async function snap() {
  const r = await send("Page.captureScreenshot", { format: "jpeg", quality: 72 });
  if (!r.result?.data) return; // (a capture the compositor refused: skip it)
  await writeFile(`${out}/f${String(shots++).padStart(4, "0")}.jpg`, Buffer.from(r.result.data, "base64"));
}
// Screenshots every SHOT ms for `s` seconds, calling step(elapsed) between.
async function film(s, step = async () => {}) {
  const t0 = Date.now();
  for (;;) {
    const at = Date.now();
    if (at - t0 > s * 1000) return;
    if (SHOT > 0) await snap();
    if (await step((Date.now() - t0) / 1000) === "done") return;
    await sleep(Math.max(0, (SHOT || 100) - (Date.now() - at)));
  }
}
const key = (k, down) => js(`skycope.keys.${down ? "add" : "delete"}(${JSON.stringify(k)})`);
const status = () => js(`(() => { const r = skycope.boat.ride, s = r.state, c = skycope.walker.cat; return { state: r.ride.state, t: r.ride.t, afloat: r.afloat, x: s.x, z: s.z, heading: s.heading, offshore: s.offshore, bow: s.bowGrounded, cat: [c.x, c.y, c.z], ceremony: !!document.body.dataset.ceremony }; })()`);

// inject=<file.js>: evaluated in the page once it is up; whatever it leaves
// in window.__probe is saved as probe.json.
const inject = opt.inject ? await readFile(opt.inject, "utf8") : null;
const meta = { scenario, seed, angle, weather, view, mode, hold, renderer, side, shot: SHOT, inventory: null };
try {
  if (scenario === "launch") {
    await load("");
    await js("localStorage.clear()");
    await load("");
    await js(PAGE);
    if (inject) await js(inject);
    await sleep(5200);
    // Who lives on this beach before anything moves.
    meta.inventory = await js(`(() => { const w = skycope.landscape.wildlife, p = skycope.boat.landmark, d = (a) => +Math.hypot(a.x - p.x, a.z - p.z).toFixed(1);
      return { boat: [p.x, p.z, p.facing], cove: skycope.boat.ride.cove, penguins: w.penguins.birds.length, colony: d(w.penguins.centre), birds: w.penguins.birds.map(d).sort((a, b) => a - b), seals: (w.seals.seals ?? []).map(d), tortoise: w.tortoise.tortoise ? d(w.tortoise.tortoise) : null, oystercatchers: (w.oystercatchers.birds ?? []).map(d), home: d(skycope.landscape.home ?? p) }; })()`);
    const start = Number(opt.start ?? (mode === "quest" ? 9 : 3));
    await js(`(() => { const S = skycope, w = S.walker, p = S.boat.landmark, yaw = p.facing + ${angle} * Math.PI / 180;
      const x = p.x - Math.sin(yaw) * ${start}, z = p.z - Math.cos(yaw) * ${start};
      Object.assign(w.cat, { x, z, y: w.surface(x, z), heading: yaw, speed: 0 });
      Object.assign(w.camera, { yaw, targetY: w.cat.y });
      ${mode === "lab" ? "S.boat.ride.wake();" : ""} })()`);
    await sleep(1500);
    await js("__film.start()");
    await key("w", true);
    let launchedAt = null, released = false;
    await film(seconds, async (t) => {
      const st = await status();
      if (st.state === "launching" && launchedAt === null) launchedAt = t;
      if (!released && launchedAt !== null && (t - launchedAt >= hold || st.afloat)) { released = true; await key("w", false); }
      if (launchedAt === null && t > 24 && !released) { released = true; await key("w", false); }
    });
    meta.launchedAt = launchedAt;
  } else {
    await load("&magic=boat");
    await js(PAGE);
    if (inject) await js(inject);
    await sleep(5200);
    // Beside the moored hull, on the chosen side, facing it.
    const place = { port: [0, -1.6], starboard: [0, 1.6], bow: [3.4, 0], stern: [-3.4, 0] }[side];
    await js(`(() => { const S = skycope, w = S.walker, s = S.boat.ride.state, fx = Math.sin(s.heading), fz = Math.cos(s.heading);
      const x = s.x + fx * ${place[0]} + fz * ${place[1]}, z = s.z + fz * ${place[0]} - fx * ${place[1]};
      const yaw = Math.atan2(s.x - x, s.z - z);
      Object.assign(w.cat, { x, z, y: w.surface(x, z), heading: yaw, speed: 0 });
      Object.assign(w.camera, { yaw, targetY: w.cat.y }); })()`);
    await sleep(1200);
    await js("__film.start()");
    const note = (n) => js(`__film.note = ${JSON.stringify(n)}`);
    await note("push");
    await key("w", true);
    await film(3, async () => ((await status()).state === "aboard" ? "done" : null));
    await key("w", false);
    await film(1.2);
    if (scenario === "board") {
      await note("jump out");
      await js("skycope.jump = true");
      await film(3);
    } else {
      await note("ahead");
      await key("w", true);
      await film(opt.sail === "short" ? 2.5 : 5);
      if (opt.sail !== "short") {
      await note("hard a");
      await key("a", true); await key("w", false);
      await film(3.5);
      await note("hard d");
      await key("a", false); await key("d", true);
      await film(3.5);
      await key("d", false);
      await note("astern");
      await key("s", true);
      await film(2.5);
      await key("s", false);
      }
      await key("w", false);
      await note("to the beach");
      await js(`(() => { const r = skycope.boat.ride, p = skycope.boat.landmark; r.sailTo(p.x, p.z); })()`);
      let ashore = null;
      await film(seconds, async (t) => {
        const st = await status();
        if (st.state !== "aboard" && ashore === null) { ashore = t; await note("ashore"); }
        if (ashore !== null && t - ashore > 2.5) return "done";
        if (st.state === "aboard" && !st.bow && t > 3 && Math.floor(t) % 4 === 0) await js(`(() => { const r = skycope.boat.ride, p = skycope.boat.landmark; if (!r.ride.target) r.sailTo(p.x, p.z); })()`);
      });
    }
  }
  if (inject) await writeFile(`${out}/probe.json`, JSON.stringify(await js("window.__probe ?? null")));
  const frames = await js("__film.frames");
  await writeFile(`${out}/frames.json`, JSON.stringify({ meta, frames }));
  // Worst single rendered-frame steps of the follow camera, the hull and the cat.
  const turn = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) * 180 / Math.PI;
  const worst = { camStep: [0], camTurn: [0], hullStep: [0], hullTurn: [0], catStep: [0], birdGap: [Infinity], gapMs: [0] };
  const put = (k, v, i, f) => { if (k === "birdGap" ? v < worst[k][0] : v > worst[k][0]) worst[k] = [+v.toFixed(3), i, +(f[1] - frames[0][1]).toFixed(2), f[7] + (f[8] ? "/" + f[8] : ""), f[25]]; };
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1], f = frames[i];
    put("gapMs", f[0] - a[0], i, f);
    put("camStep", Math.hypot(f[2] - a[2], f[3] - a[3], f[4] - a[4]), i, f);
    put("camTurn", Math.max(turn(f[5], a[5]), turn(f[6], a[6])), i, f);
    put("hullStep", Math.hypot(f[9] - a[9], f[10] - a[10], f[11] - a[11]), i, f);
    put("hullTurn", Math.max(turn(f[12], a[12]), turn(f[13], a[13]), turn(f[14], a[14])), i, f);
    put("catStep", Math.hypot(f[15] - a[15], f[16] - a[16], f[17] - a[17]), i, f);
    if (f[7] !== "asleep" && f[7] !== "ready") put("birdGap", f[21], i, f);
  }
  meta.frames = frames.length;
  meta.worst = worst;
  meta.errors = errors.slice(0, 8);
  console.log(JSON.stringify(meta, null, 1));
  await writeFile(`${out}/summary.json`, JSON.stringify(meta, null, 1));
} finally {
  try { ws.close(); } catch {}
  stop();
}
if (shots) {
  const cols = Number(opt.cols ?? 6), rows = Number(opt.rows ?? 5);
  try {
    execFileSync("/opt/homebrew/bin/ffmpeg", ["-loglevel", "error", "-y", "-framerate", "1", "-i", `${out}/f%04d.jpg`, "-vf", `scale=${Number(opt.tile ?? 480)}:-1,tile=${cols}x${rows}:padding=2`, "-q:v", "4", `${out}/sheet%02d.jpg`]);
  } catch (e) { console.log("sheet failed", e.message); }
}
process.exit(0);
