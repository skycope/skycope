// The frame budget on a real GPU: per scene, free-running frame intervals
// (vsynced), CPU per frame, GPU time per pass, and the whole-frame cost with
// vsync out of the way (frames stepped back to back, GPU drained).
//
//   node scripts/hw/budget.mjs [--port 5343] [--cdp 9471] [--path /] [--renderer classic|unified]
//        [--scenes forest,shore,pulse,boat,storm,swim] [--seconds 8] [--pin 0] [--split] [--out dir]
//
// --pin holds a quality level (the governor off); without it the governor
// runs and its level changes are reported. --split (classic) hides one part
// of the mesh layer at a time and reports the whole-frame saving.
import { writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { launch, openTab, installProbe, pageKit, sleep, load, summary, intervals, median, q, r2 } from "./lib.mjs";
import { ISLAND } from "../../src/terrain.js";

const arg = (name, fallback) => { const i = process.argv.indexOf("--" + name); return i < 0 ? fallback : process.argv[i + 1] ?? true; };
const has = (name) => process.argv.includes("--" + name);
const PORT = Number(arg("port", 5343)), CDP = Number(arg("cdp", 9471)), PATH = arg("path", "/");
const RENDERER = arg("renderer", "classic"), SECONDS = Number(arg("seconds", 8));
const SCENES = arg("scenes", "forest,shore,pulse,boat,storm,swim").split(",");
const PIN = arg("pin", null), OUT = arg("out", "/tmp/hw-budget");
await mkdir(OUT, { recursive: true });

// Scene setups, run in the page. The cat is driven with held keys.
const HOME = Math.atan2(-ISLAND.z, 6 - ISLAND.x);
const setup = {
  forest: `__kit.weather("clear"); __kit.time(750); __kit.place(73, 49, 0.9, 0.22, 4.2); __kit.keys(["w", "shift"])`,
  shore: `__kit.weather("clear"); __kit.time(750); (() => { const p = __kit.shore(${HOME - 0.7}, 3); __kit.place(p.x, p.z, p.along, 0.22, 4); })(); __kit.keys(["w", "shift"])`,
  pulse: `__kit.weather("clear"); __kit.time(1290); (() => { const p = __kit.shore(${HOME}, 2); __kit.place(p.x, p.z, p.out, 0.25, 3.4); })(); __kit.keys([]); setTimeout(() => skycope.magic.wake("tideglow"), 1800); setTimeout(() => skycope.magic.wake("fireflies"), 4500)`,
  boat: `__kit.weather("clear"); __kit.time(750); (() => { const r = skycope.boat.ride; r.ride.state = "aboard"; r.ride.t = 0; r.ride.still = 0; })(); __kit.keys(["w"])`,
  storm: `__kit.weather("storm"); __kit.time(750); __kit.place(73, 49, 0.9, 0.22, 4.2); __kit.keys(["w", "shift"])`,
  seaback: `__kit.weather("clear"); __kit.time(1050); (() => { const p = __kit.shore(-1.2, -20); __kit.place(p.x, p.z, p.out + Math.PI, 0.2, 3.4); })(); __kit.keys(["a"])`,
  swim: `__kit.weather("clear"); __kit.time(750); (() => { const p = __kit.shore(${HOME}, -7); __kit.place(p.x, p.z, p.along, 0.3, 3.4); })(); __kit.keys(["w"])`,
};
const SHORE = `__kit.shore = (t, inland) => {
  const s = skycope, cx = ${ISLAND.x}, cz = ${ISLAND.z};
  let r = 20; while (r < 140 && s.walker.surface(cx + Math.cos(t) * r, cz + Math.sin(t) * r) > 0.05) r += 0.25;
  r -= inland;
  return { x: cx + Math.cos(t) * r, z: cz + Math.sin(t) * r, out: Math.atan2(Math.cos(t), Math.sin(t)), along: Math.atan2(-Math.sin(t), Math.cos(t)) };
}`;

const browser = await launch({ cdp: CDP, profile: join(OUT, "profile"), fresh: false });
const rows = [];
try {
  const tab = await openTab(browser, { init: `() => { ${installProbe.toString()}; installProbe({ hooks: false }); }` });
  await tab.navigate(`http://127.0.0.1:${PORT}${PATH}?perf&seed=1847&weather=clear&minutes=750&magic=boat${RENDERER === "unified" ? "&renderer=unified" : ""}`);
  await tab.waitFor("!!(window.skycope && skycope.revealedAt !== undefined && skycope.boat)", 900, 100);
  await sleep(6000);
  await tab.evaluate(`(${pageKit})(); ${SHORE}; true`);
  if (PIN !== null) await tab.evaluate(`skycope.budget.pin(${Number(PIN)})`);
  const env = await tab.evaluate(`({ sizes: skycope.sizes, settings: skycope.settings, ladder: skycope.quality.ladder.length, dpr: devicePixelRatio, inner: [innerWidth, innerHeight], pipeline: document.body.dataset.pipeline, ts: skycope.gpu.gpu.features.has("timestamp-query") })`);
  console.log(`${RENDERER} ${PATH} | ${JSON.stringify(env)} | chrome ${browser.version} | load ${load()}`);
  for (const scene of SCENES) {
    await tab.evaluate(`__kit.resume(); ${setup[scene]}; true`);
    await sleep(2500);
    await tab.evaluate(`__kit.mark()`);
    await sleep(SECONDS * 1000);
    const d = await tab.evaluate(`__kit.read()`);
    // Whole-frame cost without vsync, same scene still moving.
    await tab.evaluate(`await __kit.pause()`);
    await tab.evaluate(`__kit.step(6)`);
    const whole = [], cpu = [];
    await tab.evaluate(`skycope.atmosphereTimings = []; if (skycope.landscape.native?.timings) skycope.landscape.native.timings.samples.length = 0; true`);
    for (let i = 0; i < 9; i++) { const [a, b] = await tab.evaluate(`await __kit.bench(8)`); whole.push(a); cpu.push(b); }
    await sleep(100);
    // Pass timers while the GPU is kept busy (frames back to back): closer
    // to the work itself than the vsynced timers above.
    const busy = await tab.evaluate(`await __kit.sync(), skycope.passReport().map((r) => r.pass + " " + r.p50Ms.toFixed(2)).join(" | ")`);
    let split = null;
    if (has("split")) {
      split = {};
      const parts = await tab.evaluate(`__kit.parts ? Object.keys(__kit.parts()) : []`);
      if (parts.length) {
        parts.push("msaa", "landPixelsHalf");
        // One whole sun-shadow refresh (its slices), against frames without.
        const delta = [];
        for (let i = 0; i < 7; i++) {
          const [off] = await tab.evaluate(`await __kit.bench(4)`);
          const [on] = await tab.evaluate(`Object.assign(skycope.landscape.shadows, { pending: true, slice: 0, jump: false, again: false }), await __kit.bench(4)`);
          delta.push((on - off) * 4);
        }
        split.shadowRefreshTotal = r2(median(delta));
      }
      for (const part of parts) {
        const delta = [];
        for (let i = 0; i < 7; i++) {
          const [on] = await tab.evaluate(`await __kit.bench(6)`);
          await tab.evaluate(`__kit.hide(${JSON.stringify(part)}, true); __kit.step(2)`);
          const [off] = await tab.evaluate(`await __kit.bench(6)`);
          await tab.evaluate(`__kit.hide(${JSON.stringify(part)}, false); __kit.step(2)`);
          delta.push(on - off);
        }
        split[part] = r2(median(delta));
      }
    }
    await tab.evaluate(`__kit.resume(); __kit.keys([])`);
    const iv = intervals(d.stamps);
    const pass = Object.fromEntries(Object.entries(d.passes).map(([k, v]) => [k, v.length ? { n: v.length, p50: r2(median(v)), p95: r2(q(v, 0.95)) } : null]));
    const sumP50 = r2(Object.values(pass).reduce((a, p) => a + (p && p.n > d.passes.water.length / 2 ? p.p50 : 0), 0));
    const row = {
      scene, load: load(), interval: summary(iv), cpu: { p50: r2(median(d.cpu)), p95: r2(q(d.cpu, 0.95)), max: r2(Math.max(...d.cpu)) }, land: { p50: r2(median(d.land)), p95: r2(q(d.land, 0.95)) },
      mesh: d.mesh, pass, passSum: sumP50, report: d.report, island: d.island, tri: d.tri, calls: d.calls, quality: d.quality, sizes: d.sizes, events: d.events,
      gov: d.gov, whole: { p50: r2(median(whole)), min: r2(Math.min(...whole)), max: r2(Math.max(...whole)) }, wholeCpu: r2(median(cpu)), split, cat: d.cat.map((v) => Math.round(v)),
    };
    rows.push(row);
    console.log(`\n${scene} (load ${row.load}) cat ${row.cat} Q${row.quality} tri ${row.tri} calls ${row.calls}`);
    console.log(`  interval ${JSON.stringify(row.interval)}`);
    console.log(`  cpu/frame p50 ${row.cpu.p50} p95 ${row.cpu.p95} max ${row.cpu.max} (land p50 ${row.land.p50} p95 ${row.land.p95})`);
    if (row.mesh) console.log(`  GL mesh layer GPU p50 ${row.mesh.p50} p95 ${row.mesh.p95} (n ${row.mesh.n}; submit cpu ${row.mesh.submit})`);
    console.log(`  WebGPU passes ${Object.entries(pass).map(([k, p]) => `${k} ${p ? `${p.p50}/${p.p95} (n${p.n})` : "-"}`).join(" | ")} sum p50 ${sumP50}`);
    if (row.report?.length) console.log(`  passReport ${row.report.map((r) => `${r.group}.${r.pass} n${r.samples} ${r2(r.p50Ms)}/${r2(r.p95Ms)}/${r2(r.maxMs)}`).join(" | ")}${row.island ? ` busy ${row.island.busy} failed ${row.island.failed}` : ""}`);
    console.log(`  unthrottled whole frame ${row.whole.p50} ms (min ${row.whole.min} max ${row.whole.max}), cpu ${row.wholeCpu} ms; pass p50 while busy: ${busy}`);
    if (split) console.log(`  split (whole-frame ms saved by hiding): ${JSON.stringify(split)}`);
    if (row.events.length) console.log(`  events ${[...new Set(row.events)].map((k) => `${k}×${row.events.filter((e) => e === k).length}`).join(" ")}`);
  }
  if (tab.errors.length) console.log("page errors:", tab.errors.slice(0, 5));
  await writeFile(join(OUT, `budget-${RENDERER}${PIN !== null ? "-pin" + PIN : ""}.json`), JSON.stringify({ env, rows }, null, 1));
} finally {
  await browser.close();
}
