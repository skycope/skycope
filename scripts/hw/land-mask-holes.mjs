// land-mask hole test (src/land-mask.js): over many cameras, counts the sea
// pixels the mask skips that any sea or sky could show through. For each
// frame it reads, in the same task, the land canvas's alpha (gl.readPixels)
// and the mask, and calls a skipped 2×2 block a hole when any land pixel
// whose bilinear footprint reaches within one sea pixel of it is not fully
// opaque (alpha < 255). Zero is the pass mark. With --shots it also saves
// the composited page with `landmask=show` (skipped pixels magenta).
//
//   node scripts/hw/land-mask-holes.mjs --port 5411 --cdp 9515 [--path /cur/] [--seeds 1847,42,755]
//        [--quality 0|99] [--views all|name,name] [--q "landmaskk=0"] [--size 1440x900] [--shots dir] [--marks dir] [--out dir]
import { writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { PNG } from "pngjs";
import { launch, openTab, installProbe, pageKit, sleep, load } from "./lib.mjs";
import { ISLAND } from "../../src/terrain.js";

const arg = (name, fallback) => { const i = process.argv.indexOf("--" + name); return i < 0 ? fallback : process.argv[i + 1] ?? true; };
const PORT = Number(arg("port", 5411)), CDP = Number(arg("cdp", 9515)), PATH = arg("path", "/cur/");
const SEEDS = String(arg("seeds", "1847")).split(",").map(Number);
const QUALITY = arg("quality", null), SHOTS = arg("shots", null), OUT = arg("out", "/tmp/hw-holes");
const ONLY = arg("views", "all"), EXTRA = arg("q", ""), MARKS = arg("marks", null);
const SIZE = (arg("size", "1440x900")).split("x").map(Number);
await mkdir(OUT, { recursive: true });
if (SHOTS) await mkdir(SHOTS, { recursive: true });
if (MARKS) await mkdir(MARKS, { recursive: true });

const HOME = Math.atan2(-ISLAND.z, 6 - ISLAND.x);
// Views: [name, setup expression run before frames, frames stepped live].
// `__kit.shore(theta, inland)` finds the beach; `__orbit` turns the camera.
function views() {
  const list = [];
  const at = (name, js, live = 900) => list.push([name, js, live]);
  // The forest walk and its orbits, low and high.
  for (let t = 0; t < 6; t++) at(`forest-${t}`, `__kit.place(${73 + 2.3 * t}, ${49 + 1.9 * t}, ${0.9 + 1.05 * t}, 0.22, 4.2)`);
  for (let a = 0; a < 8; a++) at(`orbit-${a}`, `__kit.place(80, 56, ${a * Math.PI / 4}, ${[0.05, 0.22, 0.5, 0.9][a % 4]}, ${[2.5, 4.2, 6, 9][a % 4]})`);
  // Shore, looking along, out and in, at several bearings.
  for (let b = 0; b < 8; b++) {
    const th = HOME + b * Math.PI / 4;
    at(`shore-along-${b}`, `(() => { const p = __kit.shore(${th}, 3); __kit.place(p.x, p.z, p.along, 0.22, 4); })()`);
    at(`shore-in-${b}`, `(() => { const p = __kit.shore(${th}, 1); __kit.place(p.x, p.z, p.out + Math.PI, ${[0.05, 0.3][b % 2]}, ${[3, 6][b % 2]}); })()`);
  }
  // From the water, looking back at the island (swimming), near and far.
  for (let b = 0; b < 6; b++) at(`swim-${b}`, `(() => { const p = __kit.shore(${HOME + b * 1.05}, ${[-4, -9, -20][b % 3]}); __kit.place(p.x, p.z, p.out + Math.PI, 0.15, 3.4); })()`, 1500);
  // Hilltops: the highest ground, looking round.
  for (let a = 0; a < 4; a++) at(`hill-${a}`, `(() => { const h = __kit.hill(); __kit.place(h.x, h.z, ${a * Math.PI / 2}, ${[0.1, 0.35][a % 2]}, ${[4, 8][a % 2]}); })()`);
  // Jumps: the cat mid-air, the camera rising with it.
  for (let a = 0; a < 3; a++) at(`jump-${a}`, `(() => { __kit.place(${70 + 6 * a}, ${52 + 5 * a}, ${a * 2.1}, 0.22, 4.2); const c = skycope.walker.cat; c.vy = 5; c.air = 0.01; })()`, 350);
  // Behind boulders on the beach.
  for (let r = 0; r < 4; r++) at(`rock-${r}`, `(() => { const k = __kit.rock(${r}); if (!k) return; __kit.place(k.x, k.z, k.yaw, 0.12, 3); })()`);
  // Close to boulders, looking past their outlines at the hill.
  for (let r = 0; r < 12; r++) at(`rockface-${r}`, `(() => { const k = __kit.rock(${r * 2 + 1}, ${[2.5, 5][r % 2]}); if (!k) return; __kit.place(k.x, k.z, k.yaw + ${(r % 3 - 1) * 0.35}, ${[0.05, 0.15, 0.3][r % 3]}, ${[2, 3.5][r % 2]}); })()`);
  // The boat, afloat.
  at("boat-0", `(() => { const r = skycope.boat?.ride; if (!r) return; r.ride.state = "aboard"; r.ride.t = 0; r.ride.still = 0; __kit.keys(["w"]); })()`, 2500);
  at("boat-1", `(() => { __kit.keys(["w", "a"]); })()`, 2500);
  // Very low and very high cameras.
  at("low-0", `__kit.place(85, 60, 2.0, -0.25, 1.2)`);
  at("high-0", `__kit.place(85, 60, 4.0, 1.3, 14)`);
  return ONLY === "all" ? list : list.filter(([n]) => ONLY.split(",").some((o) => n.startsWith(o)));
}

const KIT = `__kit.shore = (t, inland) => {
  const s = skycope, cx = ${ISLAND.x}, cz = ${ISLAND.z};
  let r = 20; while (r < 140 && s.walker.surface(cx + Math.cos(t) * r, cz + Math.sin(t) * r) > 0.05) r += 0.25;
  r -= inland;
  return { x: cx + Math.cos(t) * r, z: cz + Math.sin(t) * r, out: Math.atan2(Math.cos(t), Math.sin(t)), along: Math.atan2(-Math.sin(t), Math.cos(t)) };
};
__kit.hill = () => { let best = { y: -1 }; for (let x = ${ISLAND.x} - 60; x < ${ISLAND.x} + 60; x += 3) for (let z = ${ISLAND.z} - 60; z < ${ISLAND.z} + 60; z += 3) { const y = skycope.walker.surface(x, z); if (y > best.y) best = { x, z, y }; } return best; };
__kit.rock = (i, out = 4) => { const all = skycope.landscape.shoreRocks?.list ?? skycope.landscape.obstacles?.domes ?? []; const r = all[(i * 7) % Math.max(1, all.length)]; if (!r) return null; const x = r.x ?? r.position?.x, z = r.z ?? r.position?.z; const dx = x - ${ISLAND.x}, dz = z - ${ISLAND.z}, d = Math.hypot(dx, dz); return { x: x + dx / d * out, z: z + dz / d * out, yaw: Math.atan2(-dx, -dz) }; };
// One frame stepped, then (same task) the land's alpha; then the mask.
__kit.holes = async () => {
  const s = skycope, L = s.landscape, gl = L.renderer.getContext();
  __kit.step(1);
  const mask = s.landMask;
  const lw = gl.drawingBufferWidth, lh = gl.drawingBufferHeight;
  const alpha = new Uint8Array(lw * lh * 4);
  gl.readPixels(0, 0, lw, lh, gl.RGBA, gl.UNSIGNED_BYTE, alpha);
  const [sw, sh] = s.output.size;
  const on = !!(mask?.ready);
  if (!on) return { on, sw, sh, lw, lh };
  const m = await mask.pass.target.read();
  const [mw, mh] = mask.pass.target.size;
  let set = 0, holes = 0, worst = null;
  const list = [];
  // Opaque land as a summed table: is any pixel in a rectangle below 255?
  const open = new Uint32Array((lw + 1) * (lh + 1));
  for (let y = 0; y < lh; y++) { let row = 0; for (let x = 0; x < lw; x++) { row += alpha[((lh - 1 - y) * lw + x) * 4 + 3] < 255 ? 1 : 0; open[(y + 1) * (lw + 1) + x + 1] = open[y * (lw + 1) + x + 1] + row; } }
  const openIn = (x0, y0, x1, y1) => { x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(lw - 1, x1); y1 = Math.min(lh - 1, y1); if (x1 < x0 || y1 < y0) return 0; return open[(y1 + 1) * (lw + 1) + x1 + 1] - open[y0 * (lw + 1) + x1 + 1] - open[(y1 + 1) * (lw + 1) + x0] + open[y0 * (lw + 1) + x0]; };
  // Every block whose footprint the land covers opaquely: the most any
  // mask could skip.
  let ideal = 0;
  for (let j = 0; j < mh; j++) for (let i = 0; i < mw; i++) {
    const u0 = (2 * i - 1) / sw, u1 = (Math.min(2 * i + 2, sw) + 1) / sw, v0 = (2 * j - 1) / sh, v1 = (Math.min(2 * j + 2, sh) + 1) / sh;
    if (!openIn(Math.floor(u0 * lw - 0.5), Math.floor(v0 * lh - 0.5), Math.ceil(u1 * lw - 0.5), Math.ceil(v1 * lh - 0.5))) ideal++;
  }
  for (let j = 0; j < mh; j++) for (let i = 0; i < mw; i++) {
    if (m[j * mw + i] < 77) continue;
    set++;
    // The block's sea pixels, one sea pixel wider (the browser's bilinear),
    // in land pixels, one land pixel wider again (the land's bilinear).
    const u0 = (2 * i - 1) / sw, u1 = (Math.min(2 * i + 2, sw) + 1) / sw;
    const v0 = (2 * j - 1) / sh, v1 = (Math.min(2 * j + 2, sh) + 1) / sh;
    const x0 = Math.floor(u0 * lw - 0.5), x1 = Math.ceil(u1 * lw - 0.5), y0 = Math.floor(v0 * lh - 0.5), y1 = Math.ceil(v1 * lh - 0.5);
    const n = openIn(x0, y0, x1, y1);
    if (n) {
      holes++;
      if (list.length < 4000) list.push([i, j]);
      if (!worst || n > worst.n) {
        // The least opaque land pixel there, and what it holds.
        let low = 256, at = null;
        for (let y = Math.max(0, y0); y <= Math.min(lh - 1, y1); y++) for (let x = Math.max(0, x0); x <= Math.min(lw - 1, x1); x++) {
          const o = ((lh - 1 - y) * lw + x) * 4;
          if (alpha[o + 3] < low) { low = alpha[o + 3]; at = [x, y, alpha[o], alpha[o + 1], alpha[o + 2], alpha[o + 3]]; }
        }
        worst = { i, j, n, at, u: +(((i + 0.5) * 2) / sw).toFixed(3), v: +(((j + 0.5) * 2) / sh).toFixed(3) };
      }
    }
  }
  const skipped = __kit.overlay ? Array.from(m) : null;
  return { on, sw, sh, lw, lh, mw, mh, set, holes, worst, list, skipped, share: set * 4 / (sw * sh), ideal: ideal * 4 / (sw * sh) };
};
true`;

const results = [];
const browser = await launch({ cdp: CDP, profile: join(OUT, "profile") });
try {
  for (const seed of SEEDS) {
    for (const show of SHOTS ? [false, true] : [false]) {
      const tab = await openTab(browser, { width: SIZE[0], height: SIZE[1], init: `() => { ${installProbe.toString()}; installProbe({ hooks: false }); }` });
      await tab.activate();
      await tab.navigate(`http://127.0.0.1:${PORT}${PATH}?perf&seed=${seed}&weather=clear&minutes=750&magic=boat${show ? "&landmask=show" : ""}${EXTRA ? "&" + EXTRA : ""}`);
      await tab.waitFor("!!(window.skycope && skycope.revealedAt !== undefined && skycope.boat)", 900, 100);
      await tab.waitFor("!!skycope.landMask?.ready", 200, 100);
      await tab.evaluate(`(${pageKit})(); ${KIT}; __kit.overlay = ${!!arg("overlay", null)}; ${arg("js", "")}; ${QUALITY !== null ? `skycope.budget.pin(${QUALITY})` : "skycope.budget.pin(0)"}; true`);
      await sleep(800);
      for (const [name, js, live] of views()) {
        await tab.evaluate(`__kit.resume(); __kit.keys([]); ${js}; true`);
        await sleep(live);
        await tab.evaluate(`await __kit.pause(); __kit.step(2); true`);
        if (show) {
          await tab.evaluate(`__kit.step(1); true`);
          const shot = await tab.send("Page.captureScreenshot", { format: "jpeg", quality: 80 });
          await writeFile(join(SHOTS, `${seed}-${name}.jpg`), Buffer.from(shot.result.data, "base64"));
          continue;
        }
        const r = await tab.evaluate(`await __kit.holes()`);
        const cam = await tab.evaluate(`(() => { const v = skycope.landscape.maskView({ viewProj: new Float32Array(16), eye: [0,0,0] }); return v.eye.map((x) => Math.round(x * 100) / 100); })()`);
        if (r.worst?.at && arg("who", false)) {
          // What the land drew at the least opaque pixel: the nearest hit of
          // a ray from the land camera (`skycope.landscape.pick`).
          r.who = await tab.evaluate(`(() => {
            const L = skycope.landscape, [x, y] = ${JSON.stringify(r.worst.at.slice(0, 2))};
            return L.whoAt(((x + 0.5) / ${r.lw}) * 2 - 1, ((y + 0.5) / ${r.lh}) * -2 + 1);
          })()`).catch((e) => String(e).slice(0, 200));
        }
        if (MARKS && r.holes) {
          // The composited page with each hole block outlined in red.
          const shot = await tab.send("Page.captureScreenshot", { format: "png" });
          const png = PNG.sync.read(Buffer.from(shot.result.data, "base64"));
          for (const [i, j] of r.list) {
            const xa = Math.floor((2 * i / r.sw) * png.width) - 2, xb = Math.ceil(((2 * i + 2) / r.sw) * png.width) + 2;
            const ya = Math.floor((2 * j / r.sh) * png.height) - 2, yb = Math.ceil(((2 * j + 2) / r.sh) * png.height) + 2;
            for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
              if (x < 0 || y < 0 || x >= png.width || y >= png.height || (x > xa && x < xb && y > ya && y < yb)) continue;
              const o = (y * png.width + x) * 4; png.data[o] = 255; png.data[o + 1] = 0; png.data[o + 2] = 0;
            }
          }
          await writeFile(join(MARKS, `${seed}-${name}.png`), PNG.sync.write(png));
        }
        if (arg("overlay", null) && r.skipped) {
          // The page with the skipped blocks tinted blue: what the mask takes.
          const shot = await tab.send("Page.captureScreenshot", { format: "png" });
          const png = PNG.sync.read(Buffer.from(shot.result.data, "base64"));
          for (let y = 0; y < png.height; y++) for (let x = 0; x < png.width; x++) {
            const i = Math.min(r.mw - 1, Math.floor((x / png.width) * r.sw / 2)), j = Math.min(r.mh - 1, Math.floor((y / png.height) * r.sh / 2));
            if (r.skipped[j * r.mw + i] < 77) continue;
            const o = (y * png.width + x) * 4; png.data[o] *= 0.55; png.data[o + 1] *= 0.55; png.data[o + 2] = png.data[o + 2] * 0.55 + 115;
          }
          await mkdir(arg("overlay"), { recursive: true });
          await writeFile(join(arg("overlay"), `${seed}-${name}.png`), PNG.sync.write(png));
        }
        delete r.list; delete r.skipped;
        results.push({ seed, name, ...r, eye: cam });
        console.log(`${seed} ${name.padEnd(14)} ${r.on ? `skipped ${(100 * r.share).toFixed(1)}% of ${(100 * r.ideal).toFixed(1)}% hidden  holes ${r.holes}${r.worst ? ` (worst at ${r.worst.u},${r.worst.v}: ${r.worst.n} open land px, least ${JSON.stringify(r.worst.at)}${r.who ? " ray " + JSON.stringify(r.who) : ""})` : ""}` : "mask off"}  eye ${cam.join(",")}  sea ${r.sw}x${r.sh} land ${r.lw}x${r.lh}`);
      }
      if (tab.errors.length) console.log("page errors:", tab.errors.slice(0, 4));
      await browser.send("Target.closeTarget", { targetId: tab.targetId });
    }
  }
} finally {
  await browser.close();
}
const total = results.reduce((a, r) => a + (r.holes ?? 0), 0);
const on = results.filter((r) => r.on);
console.log(`views ${results.length}, mask on in ${on.length}, holes ${total}, mean skipped ${(100 * on.reduce((a, r) => a + r.share, 0) / Math.max(1, on.length)).toFixed(1)}% of ${(100 * on.reduce((a, r) => a + r.ideal, 0) / Math.max(1, on.length)).toFixed(1)}% hidden  load ${load()}`);
await writeFile(join(OUT, "holes.json"), JSON.stringify(results, null, 1));
process.exit(total ? 1 : 0);
