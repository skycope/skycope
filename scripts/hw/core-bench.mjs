// Times and photographs the island core (core.html) in one headless Chrome.
//
//   node scripts/hw/core-bench.mjs bench <buildsRoot> --variants base,core[:switch=0+switch=1] \
//        [--cams forest,storm,shore,seaback] [--px 1,0.5,0.02] [--rounds 12] [--seed 1847] [--refresh 1]
//   node scripts/hw/core-bench.mjs shots <buildsRoot> --variants base,core --out <dir> [--cams ...] [--seeds 1847,42] [--t 3.2]
//   (a variant may carry URL parameters and switches: "<build>@a=1&b=2:<switch>=0+<switch>=1")
//   node scripts/hw/core-bench.mjs motion <buildsRoot> --variants core --out <dir> [--cams storm] [--frames 8]
//
// Each variant is "<build>" or "<build>:<switch>=0|1,...": builds are folders
// under buildsRoot made with `BUILD_CORE=1 vite build --base /<build>/`.
// Every variant gets its own tab; rounds visit the variants in turn, so slow
// drift (heat, battery, other work) falls on all of them alike. A round is
// step(8) then sync(), paused, and reports the whole frame with the GPU drained.
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import { launch, openTab, sleep, q } from "./lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const [mode, buildsRoot, ...rest] = process.argv.slice(2);
const opt = {};
for (let i = 0; i < rest.length; i += 2) opt[rest[i].replace(/^--/, "")] = rest[i + 1];
const list = (s, d) => (s ?? d).split(",").filter(Boolean);
const cams = list(opt.cams, "forest,storm,shore,seaback");
const pxs = list(opt.px, "1,0.5,0.02").map(Number);
const rounds = Number(opt.rounds ?? 12);
const seeds = list(opt.seeds ?? opt.seed, "1847").map(Number);
const PORT = 5401, CDP = 9511;
const profile = opt.profile ?? resolve(buildsRoot, "..", "chrome-profile");

const variants = list(opt.variants, "core").map((v) => {
  const [buildQuery, sw = ""] = v.split(":");
  const [build, query = ""] = buildQuery.split("@");
  const switches = Object.fromEntries(sw.split("+").filter(Boolean).map((kv) => {
    const [k, val] = kv.split("=");
    return [k, val !== "0"];
  }));
  return { name: v, build, query, switches };
});

const server = spawn(process.execPath, [join(here, "serve.mjs"), String(PORT), buildsRoot, buildsRoot], { stdio: "ignore" });
const browser = await launch({ cdp: CDP, profile, width: 1440, height: 900 });
const cleanup = async () => { await browser.close(); server.kill("SIGKILL"); };
process.once("exit", () => { try { server.kill("SIGKILL"); } catch {} });

try {
  await sleep(300);
  const tabs = new Map();
  async function tabFor(v, seed) {
    const key = `${v.build}|${v.query}|${seed}`;
    if (tabs.has(key)) return tabs.get(key);
    const tab = await openTab(browser, { width: 1440, height: 900, dpr: 2 });
    await tab.navigate(`http://127.0.0.1:${PORT}/${v.build}/core.html?seed=${seed}&paused=1&hud=0${v.query ? `&${v.query}` : ""}`);
    await tab.waitFor("window.core && window.coreReady && true", 600, 100);
    await tab.evaluate("await window.coreReady; core.pause(); true");
    tabs.set(key, tab);
    return tab;
  }
  const configure = (v, cam, px) => `(() => {
    const c = window.core;
    const want = Object.assign({}, c.defaultSwitches ?? ${JSON.stringify(defaultSwitchesProbe())}, ${JSON.stringify(v.switches)});
    for (const [k, on] of Object.entries(want)) if (k in c.switches && c.switches[k] !== on) c.setSwitch(k, on);
    if (c.cameraName !== ${JSON.stringify(cam)}) c.setCamera(${JSON.stringify(cam)});
    if (c.pixelScale !== ${px}) c.setPixelScale(${px});
    return true;
  })()`;

  if (mode === "bench") {
    const seed = seeds[0];
    for (const v of variants) await tabFor(v, seed);
    const results = {};
    for (let r = 0; r < rounds; r++) {
      for (const cam of cams) for (const px of pxs) for (const v of variants) {
        const tab = await tabFor(v, seed);
        await tab.evaluate(configure(v, cam, px));
        const res = await ev(tab, `(async () => {
          const c = window.core;
          c.step(4); await c.sync(); c.resetTimings();
          const t0 = performance.now(); c.step(8); await c.sync();
          const whole = (performance.now() - t0) / 8;
          const t = c.timings();
          const refresh = [];
          if (${opt.refresh === "1"}) {
            const frames = c.requestShadowRefresh();
            for (let i = 0; i < frames; i++) {
              const start = performance.now();
              c.step(1); await c.sync();
              refresh.push(performance.now() - start);
            }
          }
          return { whole, cpu: t.cpuMs.p50, p50: t.p50, refresh };
        })()`);
        if (!res?.p50) throw new Error(`no timings: ${JSON.stringify(res)} ${tab.errors.join(" | ")}`);
        const key = `${cam}|${px}|${v.name}`;
        (results[key] ??= { whole: [], cpu: [], passes: {}, refresh: [] });
        results[key].whole.push(res.whole);
        res.refresh.forEach((ms, i) => (results[key].refresh[i] ??= []).push(ms));
        results[key].cpu.push(res.cpu);
        for (const [k, ms] of Object.entries(res.p50)) (results[key].passes[k] ??= []).push(ms);
      }
      process.stderr.write(`round ${r + 1}/${rounds}\n`);
    }
    const table = [];
    for (const cam of cams) for (const px of pxs) for (const v of variants) {
      const d = results[`${cam}|${px}|${v.name}`];
      const passes = Object.fromEntries(Object.entries(d.passes).map(([k, a]) => [k, Math.round(q(a, 0.5) * 1000) / 1000]));
      const refresh = d.refresh.map(a => r3(q(a, 0.5)));
      table.push({ cam, px, variant: v.name, refresh, p25: r3(q(d.whole, 0.25)), p50: r3(q(d.whole, 0.5)), p75: r3(q(d.whole, 0.75)), cpu: r3(q(d.cpu, 0.5)), passes });
    }
    const stats = {};
    for (const v of variants) {
      const tab = await tabFor(v, seed);
      for (const cam of cams) {
        await tab.evaluate(configure(v, cam, 1));
        stats[`${cam}|${v.name}`] = await ev(tab, "(async () => { core.step(1); await core.sync(); const s = await core.stats(); return { inst: s.afterOcclusion.instances, tris: s.afterOcclusion.trianglesWithTerrain, terrainTris: s.bins.terrainVisibleTriangles, dither: s.bins.ditherInstances, tiles: s.tiles, shadow: s.shadow }; })()");
      }
    }
    for (const row of table) console.log(`${row.cam.padEnd(8)} px=${String(row.px).padEnd(4)} ${row.variant.padEnd(28)} ${row.p50.toFixed(2)} ms [${row.p25.toFixed(2)}, ${row.p75.toFixed(2)}] cpu ${row.cpu}`);
    for (const row of table) if (row.refresh.length) {
      console.log(row.cam, row.px, row.variant, "refresh (ms)", row.refresh.join(" "), "worst median", Math.max(...row.refresh));
    }
    if (opt.out) {
      await mkdir(opt.out, { recursive: true });
      await writeFile(join(opt.out, `bench-${Date.now()}.json`), JSON.stringify({ table, stats }, null, 1));
    }
    for (const [k, s] of Object.entries(stats)) console.log(k, JSON.stringify(s));
    if (opt.passes) for (const row of table) console.log(row.cam, row.px, row.variant, JSON.stringify(row.passes));
  } else if (mode === "shots" || mode === "motion") {
    await mkdir(opt.out, { recursive: true });
    const t = Number(opt.t ?? 3.2);
    const frames = mode === "motion" ? Number(opt.frames ?? 8) : 1;
    const pxShot = Number(opt.shotpx ?? 1);
    for (const seed of seeds) for (const cam of cams) {
      const images = [];
      for (const v of variants) {
        const tab = await tabFor(v, seed);
        await tab.evaluate(configure(v, cam, pxShot));
        for (let f = 0; f < frames; f++) {
          const shot = await ev(tab, `(async () => { core.setTime(${t + f / 60}); return await core.capture(); })()`);
          const rgba = Buffer.from(shot.rgba, "base64");
          const name = `${seed}-${cam}-${v.name.replace(/[^\w.-]+/g, "_")}${frames > 1 ? `-f${f}` : ""}.png`;
          await savePng(join(opt.out, name), shot.width, shot.height, rgba);
          images.push({ v: v.name, f, w: shot.width, h: shot.height, rgba, name });
        }
      }
      if (images.length > frames) {
        // Each variant's frame f against the first variant's frame f.
        for (const b of images.slice(frames)) {
          const a = images[b.f];
          const d = diff(a, b);
          await savePng(join(opt.out, `${seed}-${cam}-diff-${b.v.replace(/[^\w.-]+/g, "_")}${frames > 1 ? `-f${b.f}` : ""}.png`), a.w, a.h, d.heat);
          console.log(`${seed} ${cam}${frames > 1 ? ` f${b.f}` : ""} ${a.v} vs ${b.v}: mean ${d.mean.toFixed(4)} p99 ${d.p99} max ${d.max} changed(>2) ${(d.changed * 100).toFixed(3)}% box ${JSON.stringify(d.box)}`);
        }
      }
    }
  } else {
    throw new Error(`unknown mode ${mode}`);
  }
} finally {
  await cleanup();
}

// Values cross CDP as JSON text: plain objects from async functions did not.
async function ev(tab, expr) {
  const text = await tab.evaluate(`JSON.stringify(await (${expr}))`);
  return JSON.parse(text);
}
function r3(x) { return Math.round(x * 1000) / 1000; }
function defaultSwitchesProbe() {
  // Every run starts from the renderer's defaults; variants override.
  return { frustum: true, lod: true, occlusion: true, wind: true, ditherSplit: true, visOccluders: true, visMain: true,
    classify: true, shade: true, shadeSky: true, shadeTerrain: true, shadeRock: true, shadeBark: true, shadeFoliage: true,
    sun: true, skySH: true, leafTrans: true, fog: true, shadowHook: false, motion: true, jitter: false, present: true };
}
async function savePng(path, w, h, rgba) {
  const png = new PNG({ width: w, height: h });
  png.data = Buffer.from(rgba);
  await writeFile(path, PNG.sync.write(png));
}
// Per-pixel largest channel difference (0..255): mean, p99, max, share of
// pixels over 2, bounding box of those, and a heat map (red = changed).
function diff(a, b) {
  const n = a.w * a.h;
  const hist = new Uint32Array(256);
  const heat = Buffer.alloc(n * 4);
  let sum = 0, max = 0, changed = 0;
  let box = null;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const d = Math.max(Math.abs(a.rgba[o] - b.rgba[o]), Math.abs(a.rgba[o + 1] - b.rgba[o + 1]), Math.abs(a.rgba[o + 2] - b.rgba[o + 2]));
    hist[d]++;
    sum += d;
    if (d > max) max = d;
    const g = (a.rgba[o] * 0.3 + a.rgba[o + 1] * 0.59 + a.rgba[o + 2] * 0.11) * 0.35;
    heat[o] = d > 2 ? Math.min(255, 80 + d * 8) : g;
    heat[o + 1] = d > 2 ? 0 : g;
    heat[o + 2] = d > 2 ? 0 : g;
    heat[o + 3] = 255;
    if (d > 2) {
      changed++;
      const x = i % a.w, y = (i / a.w) | 0;
      box = box ? [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)] : [x, y, x, y];
    }
  }
  let acc = 0, p99 = 0;
  for (let d = 0; d < 256; d++) { acc += hist[d]; if (acc >= n * 0.99) { p99 = d; break; } }
  return { mean: sum / n, p99, max, changed: changed / n, box, heat };
}
