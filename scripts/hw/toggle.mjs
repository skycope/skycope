// One tab, one switch flipped between rounds (cost attribution): the paired
// difference in whole-frame time and in each WebGPU pass's time, frames
// stepped back to back with the GPU drained.
//   node scripts/hw/toggle.mjs --path /work/ --view seaback|swim|forest|shore|boat [--minutes 750]
//        --off 'skycope.noMirror = true' --on 'skycope.noMirror = false' [--name "land reflection"]
//        [--renderer classic|unified] [--query "msaa=1"] [--rounds 14] [--k 8]
// Several switches in one launch: repeat --name/--off/--on triples.
import { join } from "node:path";
import { mkdir } from "node:fs/promises";
import { launch, openTab, installProbe, pageKit, sleep, load, median, q, r2 } from "./lib.mjs";
import { ISLAND } from "../../src/terrain.js";

const all = (name) => process.argv.flatMap((a, i) => (a === "--" + name ? [process.argv[i + 1]] : []));
const arg = (name, fallback) => all(name)[0] ?? fallback;
const PORT = Number(arg("port", 5343)), CDP = Number(arg("cdp", 9471)), PATH = arg("path", "/work/");
const RENDERER = arg("renderer", "classic"), QUERY = arg("query", ""), VIEWS = arg("view", "seaback").split(",");
const ROUNDS = Number(arg("rounds", 14)), K = Number(arg("k", 8)), MINUTES = arg("minutes", null);
const names = all("name"), offs = all("off"), ons = all("on");
const OUT = arg("out", "/tmp/hw-toggle");
await mkdir(OUT, { recursive: true });
const HOME = Math.atan2(-ISLAND.z, 6 - ISLAND.x);
const SHORE = `__kit.shore = (t, inland) => { const s = skycope, cx = ${ISLAND.x}, cz = ${ISLAND.z}; let r = 20; while (r < 140 && s.walker.surface(cx + Math.cos(t) * r, cz + Math.sin(t) * r) > 0.05) r += 0.25; r -= inland; return { x: cx + Math.cos(t) * r, z: cz + Math.sin(t) * r, out: Math.atan2(Math.cos(t), Math.sin(t)), along: Math.atan2(-Math.sin(t), Math.cos(t)) }; }`;
const VIEW = {
  seaback: [1050, `(() => { const p = __kit.shore(-1.2, -20); __kit.place(p.x, p.z, p.out + Math.PI, 0.2, 3.4); })()`],
  seaout: [750, `(() => { const p = __kit.shore(${HOME}, 2); __kit.place(p.x, p.z, p.out, 0.25, 3.4); })()`],
  swim: [750, `(() => { const p = __kit.shore(${HOME}, -7); __kit.place(p.x, p.z, p.along, 0.3, 3.4); })()`],
  forest: [750, `__kit.place(85, 59, 0.9, 0.22, 4.2)`],
  shore: [750, `(() => { const p = __kit.shore(${HOME - 0.7}, 3); __kit.place(p.x, p.z, p.along, 0.22, 4); })()`],
  dense: [1050, `__kit.place(69, 25, Math.atan2(4, 2), 0.12, 2.6)`],
};
const browser = await launch({ cdp: CDP, profile: join(OUT, "profile") });
try {
  const tab = await openTab(browser, { init: `() => { ${installProbe.toString()}; installProbe({ hooks: false }); }` });
  await tab.navigate(`http://127.0.0.1:${PORT}${PATH}?perf&seed=1847&weather=clear&minutes=750&magic=boat${RENDERER === "unified" ? "&renderer=unified" : ""}${QUERY ? "&" + QUERY : ""}`);
  await tab.waitFor("!!(window.skycope && skycope.revealedAt !== undefined && skycope.boat)", 900, 100);
  await sleep(5000);
  await tab.evaluate(`(${pageKit})(); ${SHORE}; skycope.budget.pin(0); true`);
  const measure = () => tab.evaluate(`await (async () => {
    const s = skycope, L = s.landscape;
    __kit.step(3);
    await __kit.sync(); s.atmosphereTimings = []; if (L.native?.timings) L.native.timings.samples.length = 0;
    const [whole, cpu] = await __kit.bench(${K});
    await new Promise((r) => setTimeout(r, 60)); await __kit.sync();
    const pass = {};
    for (const row of s.passReport?.() ?? []) pass[row.pass] = row.p50Ms;
    return { whole, cpu, pass };
  })()`);
  console.log(`${RENDERER} ${PATH}?${QUERY} K ${K} × ${ROUNDS}; "saved" = on − off (what the feature costs); chrome ${browser.version}`);
  for (const view of VIEWS) {
    const [minutes, at] = VIEW[view];
    await tab.evaluate(`__kit.resume(); __kit.weather("clear"); __kit.time(${MINUTES ?? minutes}); ${at}; true`);
    await sleep(1800);
    await tab.evaluate(`await __kit.pause(); __kit.step(6); true`);
    for (let n = 0; n < names.length; n++) {
      const dWhole = [], dPass = {}, onWhole = [], onPass = {};
      for (let r = 0; r < ROUNDS + 1; r++) {
        const res = {};
        for (const state of r % 2 ? ["off", "on"] : ["on", "off"]) {
          await tab.evaluate(`${state === "on" ? ons[n] : offs[n]}; true`);
          res[state] = await measure();
        }
        if (r === 0) continue;
        dWhole.push(res.on.whole - res.off.whole); onWhole.push(res.on.whole);
        for (const k of Object.keys(res.on.pass)) if (k in res.off.pass) { (dPass[k] ??= []).push(res.on.pass[k] - res.off.pass[k]); (onPass[k] ??= []).push(res.on.pass[k]); }
      }
      await tab.evaluate(`${ons[n]}; true`);
      const iq = (a) => `${r2(q(a, 0.25))}…${r2(q(a, 0.75))}`;
      const shown = Object.keys(dPass).filter((k) => Math.abs(median(dPass[k])) > 0.25 || k === "water" || k === "surfaceMs");
      console.log(`${view.padEnd(8)} ${names[n].padEnd(28)} whole ${r2(median(onWhole))} ms, saved ${r2(median(dWhole))} (${iq(dWhole)})${shown.map((k) => `; ${k} ${r2(median(onPass[k]))}, saved ${r2(median(dPass[k]))} (${iq(dPass[k])})`).join("")}  [load ${load().split(" ")[0]}]`);
    }
  }
  if (tab.errors.length) console.log("page errors:", tab.errors.slice(0, 3));
} finally {
  await browser.close();
}
