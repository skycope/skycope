// The new sea against today's in sea.html, in one tab: paired whole-frame
// times (GPU drained) and a picture of each per camera.
//   node node_modules/vite/bin/vite.js build --base /sea/ --outDir <builds>/sea
//   node scripts/hw/serve.mjs 5348 dist <builds> &
//   node scripts/hw/sea-bench.mjs <out dir> [--port 5348] [--cdp 9487] [--rounds 10] [--passes]
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { launch, openTab, sleep } from "./lib.mjs";

const out = process.argv[2] ?? "sea-bench";
const arg = (name, d) => { const i = process.argv.indexOf("--" + name); return i < 0 ? d : process.argv[i + 1]; };
const PORT = arg("port", 5348), ROUNDS = Number(arg("rounds", 10)), PASSES = process.argv.includes("--passes");
await mkdir(out, { recursive: true });
const b = await launch({ cdp: Number(arg("cdp", 9487)), profile: join(out, "profile"), width: 1440, height: 900 });
try {
  const t = await openTab(b, { width: 1440, height: 900, dpr: 2 });
  await t.navigate(`http://127.0.0.1:${PORT}/sea/sea.html?paused=1&hud=0&width=1549&height=968`);
  await t.waitFor("!!window.seaLab", 100, 100);
  await t.evaluate("await Promise.race([seaLab.ready, new Promise((r) => setTimeout(r, 25000))]); 1");
  for (const c of ["open", "shore", "back", "boat", "storm", "night"]) {
    console.log(c.padEnd(6), await t.evaluate(`await (async () => { const L = seaLab; L.setCamera('${c}');
      const run = async (m) => { L.setMode(m); L.step(3, 0); await L.sync(); const t0 = performance.now(); L.step(8, 0); await L.sync(); return (performance.now() - t0) / 8; };
      const a = [], n = [], d = []; for (let r = 0; r <= ${ROUNDS}; r++) { const x = await run('classic'), y = await run('mesh'); if (r) { a.push(x); n.push(y); d.push(x - y); } }
      const md = (v) => v.sort((p, q) => p - q)[v.length >> 1]; const A = md(a), N = md(n); return 'today ' + A.toFixed(2) + '  new ' + N.toFixed(2) + '  saved ' + md(d).toFixed(2) + ' ms  ratio ' + (N / A).toFixed(2); })()`));
    for (const m of ["classic", "mesh"]) {
      if (PASSES) console.log("  ", m, await t.evaluate(`await (async () => { const L = seaLab; L.setMode('${m}'); L.resetTimings(); for (let i = 0; i < 24; i++) { L.step(1, 0); await L.sync(); } await new Promise((r) => setTimeout(r, 200)); const x = L.passReport(); return (Array.isArray(x) ? x : Object.values(x)).map((p) => p.pass + ' ' + (+p.p50Ms).toFixed(2)).join('  '); })()`));
      await t.evaluate(`seaLab.setMode('${m}'); seaLab.step(2, 0); await seaLab.sync(); 1`);
      await sleep(300);
      const s = await t.send("Page.captureScreenshot", { format: "jpeg", quality: 82 });
      await writeFile(join(out, `${c}-${m}.jpg`), Buffer.from(s.result.data, "base64"));
    }
  }
  console.log("errors", JSON.stringify([...new Set(t.errors)].slice(0, 4)));
} finally { await b.close(); }
