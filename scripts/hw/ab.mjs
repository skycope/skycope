// Interleaved A/B on a real GPU: two builds (or one build with two queries)
// in two tabs of one Chrome, alternating per round; each round steps K
// frames back to back with the GPU drained (no vsync), on the same
// waypoint. Reports the median of paired differences, whole frame and CPU,
// and each WebGPU pass's time during the benched frames.
//
//   node scripts/hw/ab.mjs --a /pre/ --b /cull/ [--qa "x=1"] [--qb "x=2"] [--route forest|shore|swim|boat|storm|sea|seaback|night] [--magic all]
//        [--renderer classic|unified] [--rounds 15] [--k 8] [--shots dir]
import { writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { launch, openTab, installProbe, pageKit, sleep, load, median, q, r2 } from "./lib.mjs";
import { ISLAND } from "../../src/terrain.js";

const arg = (name, fallback) => { const i = process.argv.indexOf("--" + name); return i < 0 ? fallback : process.argv[i + 1] ?? true; };
const PORT = Number(arg("port", 5343)), CDP = Number(arg("cdp", 9471));
const A = arg("a", "/"), B = arg("b", "/"), QA = arg("qa", ""), QB = arg("qb", "");
const ROUTE = arg("route", "forest"), RENDERER = arg("renderer", "classic");
const RA = arg("ra", RENDERER), RB = arg("rb", RENDERER);
const ROUNDS = Number(arg("rounds", 15)), K = Number(arg("k", 8)), SHOTS = arg("shots", null);
const OUT = arg("out", "/tmp/hw-ab");
const MAGIC = arg("magic", "boat");
await mkdir(OUT, { recursive: true });
if (SHOTS) await mkdir(SHOTS, { recursive: true });

const HOME = Math.atan2(-ISLAND.z, 6 - ISLAND.x);
// Waypoints: [x, z, yaw] per round (cycled). Forest and shore walk a line so
// every round repacks vegetation; the sea routes hold a spot.
const ROUTES = {
  forest: { pre: `__kit.weather("clear"); __kit.time(750)`, at: (i) => { const t = (i % 8) * 3; return `__kit.place(${73 + 0.78 * t}, ${49 + 0.62 * t}, ${0.9 + 0.35 * (i % 3)}, 0.22, 4.2)`; } },
  shore: { pre: `__kit.weather("clear"); __kit.time(750)`, at: (i) => `(() => { const p = __kit.shore(${HOME} - 0.7 + ${(i % 8) * 0.06}, 3); __kit.place(p.x, p.z, p.along, 0.22, 4); })()` },
  sea: { pre: `__kit.weather("clear"); __kit.time(750)`, at: () => `(() => { const p = __kit.shore(${HOME}, 2); __kit.place(p.x, p.z, p.out, 0.25, 3.4); })()` },
  // The forest walk at 23:00 with every gift awake (run with --magic all).
  night: { pre: `__kit.weather("clear"); __kit.time(1380)`, at: (i) => { const t = (i % 8) * 3; return `__kit.place(${73 + 0.78 * t}, ${49 + 0.62 * t}, ${0.9 + 0.35 * (i % 3)}, 0.22, 4.2)`; } },
  storm: { pre: `__kit.weather("storm"); __kit.time(750)`, at: (i) => { const t = (i % 8) * 3; return `__kit.place(${73 + 0.78 * t}, ${49 + 0.62 * t}, 0.9, 0.22, 4.2)`; } },
  // In the water 20 m off, looking back at the whole island (budget.mjs).
  seaback: { pre: `__kit.weather("clear"); __kit.time(1050)`, at: (i) => `(() => { const p = __kit.shore(-1.2, -20); __kit.place(p.x, p.z, p.out + Math.PI + ${(i % 4) * 0.04}, 0.2, 3.4); })()` },
  // Swimming: the cat is left where it is, paddling (keys held), so the wake
  // trail is full; frames before each bench run in real time.
  swim: { pre: `__kit.weather("clear"); __kit.time(750); (() => { const p = __kit.shore(${HOME}, -9); __kit.place(p.x, p.z, p.along, 0.3, 3.4); })(); __kit.keys(["w"])`, live: 2500, at: () => `__kit.keys(["w", "d"])` },
  boat: { pre: `__kit.weather("clear"); __kit.time(750); (() => { const r = skycope.boat.ride; r.ride.state = "aboard"; r.ride.t = 0; r.ride.still = 0; })(); __kit.keys(["w"])`, live: 2500, at: () => `__kit.keys(["w"])` },
};
const SHORE = `__kit.shore = (t, inland) => {
  const s = skycope, cx = ${ISLAND.x}, cz = ${ISLAND.z};
  let r = 20; while (r < 140 && s.walker.surface(cx + Math.cos(t) * r, cz + Math.sin(t) * r) > 0.05) r += 0.25;
  r -= inland;
  return { x: cx + Math.cos(t) * r, z: cz + Math.sin(t) * r, out: Math.atan2(Math.cos(t), Math.sin(t)), along: Math.atan2(-Math.sin(t), Math.cos(t)) };
}`;
ROUTES.custom = { pre: arg("pre", "true"), live: 1200, at: () => arg("at", "true") };
const route = ROUTES[ROUTE];
// Every round settles live (the follow camera eases in real time: frames
// stepped back to back barely advance it, and two tabs then differ).
route.live ??= 1200;
const browser = await launch({ cdp: CDP, profile: join(OUT, "profile") });
try {
  const tabs = [];
  for (const [name, path, query, renderer] of [["A", A, QA, RA], ["B", B, QB, RB]]) {
    const tab = await openTab(browser, { init: `() => { ${installProbe.toString()}; installProbe({ hooks: false }); }` });
    await tab.activate();
    await tab.navigate(`http://127.0.0.1:${PORT}${path}?perf&seed=1847&weather=clear&minutes=750&magic=${MAGIC}${renderer === "unified" ? "&renderer=unified" : ""}${query ? "&" + query : ""}`);
    await tab.waitFor("!!(window.skycope && skycope.revealedAt !== undefined && skycope.boat)", 900, 100);
    await sleep(5000);
    await tab.evaluate(`(${pageKit})(); ${SHORE}; skycope.budget.pin(0); ${route.pre}; true`);
    await sleep(route.live ?? 1500);
    await tab.evaluate(`await __kit.pause(); __kit.step(8); true`);
    tabs.push({ name, tab, whole: [], cpu: [], pass: {}, tri: [], calls: [] });
  }
  const env = await tabs[0].tab.evaluate(`({ sizesA: skycope.sizes })`);
  const envB = await tabs[1].tab.evaluate(`({ sizesB: skycope.sizes })`);
  console.log(`A ${RA} ${A}?${QA}  B ${RB} ${B}?${QB}  route ${ROUTE}  K ${K} × ${ROUNDS}  ${JSON.stringify(env)} ${JSON.stringify(envB)}  chrome ${browser.version}  load ${load()}`);
  const dWhole = [], dCpu = [], dPass = {};
  for (let r = 0; r < ROUNDS + 1; r++) {
    const pair = {};
    for (const t of r % 2 ? [tabs[1], tabs[0]] : tabs) {
      await t.tab.activate();
      if (route.live) { await t.tab.evaluate(`__kit.resume(); ${route.at(r)}; true`); await sleep(route.live > 2000 ? 700 : 900); await t.tab.evaluate(`await __kit.pause(); __kit.step(2); true`); }
      else await t.tab.evaluate(`${route.at(r)}; __kit.step(1); true`);
      const res = await t.tab.evaluate(`await (async () => {
        const s = skycope, L = s.landscape;
        await __kit.sync(); s.atmosphereTimings = []; if (L.native?.timings) L.native.timings.samples.length = 0;
        const [whole, cpu] = await __kit.bench(${K});
        await new Promise((r) => setTimeout(r, 60)); await __kit.sync();
        const pass = {};
        for (const row of s.passReport?.() ?? []) pass[row.pass] = row.p50Ms;
        const land = document.querySelector("#landscape").dataset;
        return { whole, cpu, pass, tri: L.native ? L.native.info.render.triangles : L.renderer.info.render.triangles, calls: L.native ? L.native.info.render.calls : L.renderer.info.render.calls };
      })()`);
      pair[t.name] = res;
      if (r === 0) continue; // warm-up round
      t.whole.push(res.whole); t.cpu.push(res.cpu); t.tri.push(res.tri); t.calls.push(res.calls);
      for (const [k, v] of Object.entries(res.pass)) (t.pass[k] ??= []).push(v);
    }
    if (r === 0) continue;
    dWhole.push(pair.B.whole - pair.A.whole); dCpu.push(pair.B.cpu - pair.A.cpu);
    for (const k of Object.keys(pair.A.pass)) if (k in pair.B.pass) (dPass[k] ??= []).push(pair.B.pass[k] - pair.A.pass[k]);
  }
  if (SHOTS) for (const t of tabs) {
    await t.tab.activate();
    await t.tab.evaluate(`__kit.resume(); ${route.at(0)}; true`); await sleep(1500); await t.tab.evaluate(`await __kit.pause(); __kit.step(2); true`);
    const shot = await t.tab.send("Page.captureScreenshot", { format: "png" });
    await writeFile(join(SHOTS, `${ROUTE}-${t.name}.png`), Buffer.from(shot.result.data, "base64"));
  }
  const iq = (a) => `${r2(q(a, 0.25))}…${r2(q(a, 0.75))}`;
  const line = (t) => `${t.name}: whole ${r2(median(t.whole))} ms, cpu ${r2(median(t.cpu))} ms, tri ${Math.round(median(t.tri))}, calls ${Math.round(median(t.calls))}, passes ${Object.entries(t.pass).map(([k, v]) => `${k} ${r2(median(v))}`).join(" ")}`;
  console.log(line(tabs[0])); console.log(line(tabs[1]));
  console.log(`B − A (median of ${dWhole.length} paired differences; IQR): whole ${r2(median(dWhole))} ms (${iq(dWhole)}), cpu ${r2(median(dCpu))} ms (${iq(dCpu)})${Object.entries(dPass).map(([k, v]) => `, ${k} ${r2(median(v))} (${iq(v)})`).join("")}`);
  console.log(`B/A whole ${r2(median(tabs[1].whole) / median(tabs[0].whole))}  wins for B: ${dWhole.filter((d) => d < 0).length}/${dWhole.length}  load ${load()}`);
  for (const t of tabs) if (t.tab.errors.length) console.log(`${t.name} page errors:`, t.tab.errors.slice(0, 3));
} finally {
  await browser.close();
}
