// TAAU quality: one tab with `?taau=1`, the land layer read back straight
// from its canvas (premultiplied, composited here over a flat sky colour).
//
//   still: per view, a frozen moment drawn four ways in the same tab:
//     taau  (settled, after `--settle` frames), half  (the same half-size
//     frame upscaled without history), today (canvas size, today's MSAA),
//     ref (4× the pixels, 4× MSAA, LOD held at today's) — PSNR of each
//     against ref, and the images.
//   film: per case, the same motion twice (today, then TAAU), page
//     screenshots at even steps of 1/60 s.
//
//   node scripts/hw/taau-look.mjs --mode still|film --views forest,shore --out dir [--q "taaupx=0.5"]
import { writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { PNG } from "pngjs";
import { launch, openTab, installProbe, pageKit, sleep } from "./lib.mjs";
import { ISLAND } from "../../src/terrain.js";

const arg = (name, fallback) => { const i = process.argv.indexOf("--" + name); return i < 0 ? fallback : process.argv[i + 1] ?? true; };
const PORT = Number(arg("port", 5371)), CDP = Number(arg("cdp", 9499));
const MODE = arg("mode", "still"), OUT = arg("out", "/tmp/taau-look"), Q = arg("q", "");
const SETTLE = Number(arg("settle", 48));
const VIEWS = String(arg("views", "forest")).split(",");
const CROP = arg("crop", null); // x,y,w,h in screenshot pixels for film crops
await mkdir(OUT, { recursive: true });

const HOME = Math.atan2(-ISLAND.z, 6 - ISLAND.x);
const SHORE = `__kit.shore = (t, inland) => {
  const s = skycope, cx = ${ISLAND.x}, cz = ${ISLAND.z};
  let r = 20; while (r < 140 && s.walker.surface(cx + Math.cos(t) * r, cz + Math.sin(t) * r) > 0.05) r += 0.25;
  r -= inland;
  return { x: cx + Math.cos(t) * r, z: cz + Math.sin(t) * r, out: Math.atan2(Math.cos(t), Math.sin(t)), along: Math.atan2(-Math.sin(t), Math.cos(t)) };
}`;
// Views: weather/time, then a place. `move` (film): per-frame action.
const VIEW = {
  forest: { pre: `__kit.weather("clear"); __kit.time(750)`, at: `__kit.place(73, 49, 0.9, 0.22, 4.2)` },
  leaves: { pre: `__kit.weather("clear"); __kit.time(750)`, at: `__kit.place(80, 55, 2.4, 0.05, 3.2)` },
  storm: { pre: `__kit.weather("storm"); __kit.time(750)`, at: `__kit.place(75.3, 50.9, 0.9, 0.22, 4.2)` },
  shore: { pre: `__kit.weather("clear"); __kit.time(750)`, at: `(() => { const p = __kit.shore(${HOME} - 0.5, 3); __kit.place(p.x, p.z, p.along, 0.22, 4); })()` },
  sea: { pre: `__kit.weather("clear"); __kit.time(750)`, at: `(() => { const p = __kit.shore(${HOME}, 2); __kit.place(p.x, p.z, p.out, 0.25, 3.4); })()` },
  seaback: { pre: `__kit.weather("clear"); __kit.time(1050)`, at: `(() => { const p = __kit.shore(-1.2, -20); __kit.place(p.x, p.z, p.out + Math.PI, 0.2, 3.4); })()` },
  night: { pre: `__kit.weather("clear"); __kit.time(1380); skycope.waking && ["fireflies", "lamp", "home"].forEach((g) => { try { skycope.waking.freeze(g, 30); } catch {} })`, at: `__kit.place(73, 49, 0.9, 0.22, 4.2)` },
  boat: { pre: `__kit.weather("clear"); __kit.time(750); (() => { const r = skycope.boat.ride; r.ride.state = "aboard"; r.ride.t = 0; r.ride.still = 0; })()`, at: `true` },
};
// Film cases: view, keys held, camera action per frame, frames.
// Film cases, deterministic: scene time held (skycope.frozen) and moved
// by hand 1/60 s a frame (wind, water), the camera moved by cuts.
// `each` runs before every frame with `i` the frame number.
const WIND = `skycope.time += 1 / 60;`;
const FILM = {
  leaves: { view: "leaves", each: WIND, n: 8 },
  orbit: { view: "forest", each: `${WIND} skycope.walker.camera.yaw = 0.9 + 0.035 * i;`, n: 8 },
  walk: { view: "forest", each: `${WIND} __kit.place(73 + 0.025 * i, 49 + 0.02 * i, 0.9, 0.22, 4.2);`, n: 8 },
  run: { view: "shore", each: `${WIND} (() => { const p = __kit.shore(${HOME} - 0.5 + 0.0012 * i, 3); __kit.place(p.x, p.z, p.along, 0.22, 4); })();`, n: 8 },
  gust: { view: "storm", each: WIND, n: 8 },
  night: { view: "night", each: `${WIND} skycope.walker.camera.yaw = 0.9 + 0.01 * i;`, n: 8 },
  seaback: { view: "seaback", each: `${WIND} skycope.walker.camera.yaw += 0.004;`, n: 8 },
};

// In-page: own paused clock at 60 Hz, a read-back of the land canvas.
const TOOLS = `window.__t = (() => {
  const s = skycope, L = s.landscape, gl = L.renderer.getContext();
  const real = window.requestAnimationFrame; let q = [], paused = false, clock = 0;
  return {
    async pause() { if (!paused) { paused = true; window.requestAnimationFrame = (cb) => { q.push(cb); return 0; }; }
      for (let i = 0; i < 400 && q.length < 1; i++) await new Promise((r) => setTimeout(r, 5));
      clock = Math.max(clock, performance.now(), s.lastFrame ?? 0); },
    step(n = 1, each = null) { for (let i = 0; i < n; i++) { if (each) each(); s.lastInput = performance.now(); clock += 1000 / 60; const c = q; q = []; for (const cb of c) cb(clock); } },
    read(down = 1) {
      const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, px = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const W = Math.floor(w / down), H = Math.floor(h / down), out = new Uint8Array(W * H * 4);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 4; c++) {
        let sum = 0; for (let j = 0; j < down; j++) for (let i = 0; i < down; i++) sum += px[((H - 1 - y) * down + (down - 1 - j)) * w * 4 + (x * down + i) * 4 + c] ?? 0;
        out[(y * W + x) * 4 + c] = Math.round(sum / (down * down));
      }
      let b = ""; for (let i = 0; i < out.length; i += 0x8000) b += String.fromCharCode.apply(null, out.subarray(i, i + 0x8000));
      return { w: W, h: H, data: btoa(b) };
    },
  };
})(); true`;

const SKY = [178, 198, 222];
function composite({ w, h, data }) {
  const px = Buffer.from(data, "base64");
  const rgb = new Float64Array(w * h * 3);
  for (let i = 0; i < w * h; i++) { const a = px[i * 4 + 3] / 255; for (let c = 0; c < 3; c++) rgb[i * 3 + c] = px[i * 4 + c] + (1 - a) * SKY[c]; }
  return { w, h, rgb, alpha: px };
}
async function savePng(file, img) {
  const png = new PNG({ width: img.w, height: img.h });
  for (let i = 0; i < img.w * img.h; i++) { for (let c = 0; c < 3; c++) png.data[i * 4 + c] = Math.max(0, Math.min(255, Math.round(img.rgb[i * 3 + c]))); png.data[i * 4 + 3] = 255; }
  await writeFile(file, PNG.sync.write(png));
}
function psnr(a, b) {
  let se = 0; const n = Math.min(a.rgb.length, b.rgb.length);
  for (let i = 0; i < n; i++) { const d = a.rgb[i] - b.rgb[i]; se += d * d; }
  return 10 * Math.log10((255 * 255) / (se / n));
}
// PSNR over 16×16 tiles: the worst decile tells edges from flat ground.
function tilePsnr(a, b, t = 16) {
  const out = [];
  for (let ty = 0; ty + t <= a.h; ty += t) for (let tx = 0; tx + t <= a.w; tx += t) {
    let se = 0;
    for (let y = ty; y < ty + t; y++) for (let x = tx; x < tx + t; x++) for (let c = 0; c < 3; c++) { const i = (y * a.w + x) * 3 + c; const d = a.rgb[i] - b.rgb[i]; se += d * d; }
    out.push(se === 0 ? 99 : 10 * Math.log10((255 * 255) / (se / (t * t * 3))));
  }
  out.sort((x, y) => x - y);
  return out[Math.floor(out.length * 0.1)];
}

const browser = await launch({ cdp: CDP, profile: join(OUT, "profile") });
const results = [];
try {
  const tab = await openTab(browser, { init: `() => { ${installProbe.toString()}; installProbe({ hooks: false }); }` });
  await tab.activate();
  await tab.navigate(`http://127.0.0.1:${PORT}/?perf&seed=1847&weather=clear&minutes=750&magic=boat&taau=1${Q ? "&" + Q : ""}`);
  await tab.waitFor("!!(window.skycope && skycope.revealedAt !== undefined && skycope.boat)", 900, 100);
  await sleep(5000);
  await tab.evaluate(`(${pageKit})(); ${SHORE}; skycope.budget.pin(0); ${TOOLS}`);
  const ev = (x) => tab.evaluate(x);
  const setMode = async (mode, size = null, msaa = null, lodHeight = null) => ev(`(() => {
    const s = skycope, L = s.landscape, T = L.taau;
    T.bypass = ${mode !== "taau" && mode !== "half"}; T.params.off = ${mode === "half" ? 1 : 0}; T.reset();
    L.debug.lodHeight = ${lodHeight ?? "undefined"};
    const [w, h] = ${size ? JSON.stringify(size) : "s.sizes.land"};
    L.setQuality({ ...s.settings, msaa: ${msaa ?? "s.settings.msaa"} });
    L.resize(innerWidth, innerHeight, [w, h]);
    return [w, h];
  })()`);
  if (MODE === "probe") {
    const pv = VIEW[VIEWS[0]];
    await ev(`__kit.resume(); ${pv.pre}; ${pv.at}; true`); await sleep(2500);
    const expr = arg("exprfile", null) ? (await import("node:fs")).readFileSync(arg("exprfile"), "utf8") : String(arg("expr", "true"));
    console.log(JSON.stringify(await ev(expr)));
  } else if (MODE === "still") {
    for (const name of VIEWS) {
      const v = VIEW[name];
      await setMode("taau");
      await ev(`__kit.resume(); ${v.pre}; ${v.at}; true`);
      await sleep(2500);
      await ev(`skycope.frozen = true; await __t.pause(); __t.step(4); true`);
      const [W, H] = await ev(`skycope.sizes.land`);
      const shots = {};
      // Settle first (shadow slices, the eye's adaptation), then today and
      // the reference, TAAU, the half frame, and today again (drift).
      await setMode("today"); await ev(`__t.step(90); true`);
      shots.today = composite(await ev(`__t.step(1); __t.read(1)`));
      await setMode("ref", [W * 2, H * 2], 4, H); await ev(`__t.step(3); true`);
      shots.ref = composite(await ev(`__t.step(1); __t.read(2)`));
      await setMode("taau"); await ev(`__t.step(${SETTLE}); true`);
      shots.taau = composite(await ev(`__t.step(1); __t.read(1)`));
      await setMode("half"); await ev(`__t.step(2); true`);
      shots.half = composite(await ev(`__t.step(1); __t.read(1)`));
      await setMode("today"); await ev(`__t.step(3); true`);
      const again = composite(await ev(`__t.step(1); __t.read(1)`));
      if (arg("tune", null)) {
        // Each line: a JSON object of params; PSNR of the settled image.
        for (const set of String(arg("tune")).split(";")) {
          await setMode("taau"); await ev(`Object.assign(skycope.landscape.taau.params, ${set}); skycope.landscape.taau.reset(); __t.step(${SETTLE}); true`);
          const img = composite(await ev(`__t.step(1); __t.read(1)`));
          console.log(name, set, (+psnr(img, shots.ref).toFixed(2)), (+tilePsnr(img, shots.ref).toFixed(2)));
          await savePng(join(OUT, `${name}-tune-${set.replace(/[^a-z0-9.]+/gi, "_")}.png`), img);
        }
      }
      await setMode("taau"); await ev(`skycope.frozen = false; __t.step(2); true`);
      const row = { view: name, size: [W, H], drift: +psnr(again, shots.today).toFixed(2) };
      for (const k of ["today", "taau", "half"]) row[k] = { psnr: +psnr(shots[k], shots.ref).toFixed(2), worst10: +tilePsnr(shots[k], shots.ref).toFixed(2) };
      results.push(row);
      console.log(JSON.stringify(row));
      for (const [k, img] of Object.entries(shots)) await savePng(join(OUT, `${name}-${k}.png`), img);
    }
  } else {
    // The same motion four times (today, the reference, TAAU, today again),
    // the land canvas read back every other 60 Hz frame: PSNR against the
    // reference frame by frame, and flicker (mean |Δ| between captures).
    for (const name of VIEWS) {
      const f = FILM[name], v = VIEW[f.view];
      const seq = {};
      const [W, H] = await ev(`skycope.sizes.land`);
      const MODES = String(arg("modes", "today|ref|taau|today2")).split("|");
      for (const mode of MODES) {
        const m = mode === "today2" ? "today" : mode.startsWith("taau") ? "taau" : mode;
        const set = mode.startsWith("taau:") ? mode.slice(5) : "{}";
        await ev(`__kit.resume(); skycope.frozen = false; ${v.pre}; ${v.at}; __kit.keys([]); true`);
        if (m === "ref") await setMode("ref", [W * 2, H * 2], 4, H); else await setMode(m);
        if (m === "taau") await ev(`Object.assign(skycope.landscape.taau.params, skycope.__base ??= { ...skycope.landscape.taau.params }, ${set}); true`);
        await sleep(2000);
        await ev(`await __t.pause(); skycope.frozen = true; window.__i = 0; skycope.time = 5000; ${v.at}; __t.step(40, () => { const i = window.__i++; ${f.each} }); true`);
        seq[mode] = [];
        for (let k = 0; k < f.n; k++) {
          seq[mode].push(composite(await ev(`__t.step(2, () => { const i = window.__i++; ${f.each} }); __t.read(${m === "ref" ? 2 : 1})`)));
        }
        await ev(`__kit.keys([]); true`);
      }
      const flick = (a) => { let t = 0, n = 0; for (let i = 1; i < a.length; i++) { for (let j = 0; j < a[i].rgb.length; j++) t += Math.abs(a[i].rgb[j] - a[i - 1].rgb[j]); n += a[i].rgb.length; } return +(t / n).toFixed(2); };
      const mean = (xs) => +(xs.reduce((x, y) => x + y, 0) / xs.length).toFixed(2);
      const row = { film: name, drift: seq.today2 ? mean(seq.today.map((im, i) => psnr(im, seq.today2[i]))) : null };
      for (const k of MODES.filter((k) => k !== "ref" && k !== "today2")) row[k] = { psnr: mean(seq[k].map((im, i) => psnr(im, seq.ref[i]))), worst10: mean(seq[k].map((im, i) => tilePsnr(im, seq.ref[i]))), flicker: flick(seq[k]) };
      row.ref = { flicker: flick(seq.ref) };
      results.push(row);
      console.log(JSON.stringify(row));
      for (const k of MODES.filter((k) => !k.includes(":") && k !== "today2")) for (const i of [0, 2, 4, 6]) if (seq[k][i]) await savePng(join(OUT, `${name}-${k}-${i}.png`), seq[k][i]);
    }
  }
  if (tab.errors.length) console.log("page errors:", tab.errors.slice(0, 4));
  await writeFile(join(OUT, `results-${MODE}.json`), JSON.stringify(results, null, 1));
} finally {
  await browser.close();
}
