// land-mask stills: the same views drawn by two builds (A, B) and by A
// twice, so B − A can be read against A's own frame-to-frame noise (the
// sea, surf and wind move between any two captures). Writes the captures
// and prints, per view, PSNR and the share of pixels that differ by more
// than 8/255 for A vs A and A vs B.
//
//   node scripts/hw/land-mask-stills.mjs --port 5411 --cdp 9515 --a /pre/ --b /cur/ --out dir
import { writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { PNG } from "pngjs";
import { launch, openTab, installProbe, pageKit, sleep } from "./lib.mjs";
import { ISLAND } from "../../src/terrain.js";

const arg = (name, fallback) => { const i = process.argv.indexOf("--" + name); return i < 0 ? fallback : process.argv[i + 1] ?? true; };
const PORT = Number(arg("port", 5411)), CDP = Number(arg("cdp", 9515));
const A = arg("a", "/pre/"), B = arg("b", "/cur/"), OUT = arg("out", "/tmp/hw-stills"), SEED = Number(arg("seed", 1847));
await mkdir(OUT, { recursive: true });
const HOME = Math.atan2(-ISLAND.z, 6 - ISLAND.x);
const VIEWS = [
  ["forest", `__kit.place(73, 49, 0.9, 0.22, 4.2)`],
  ["orbit", `__kit.place(80, 56, ${Math.PI / 4}, 0.22, 4.2)`],
  ["shore", `(() => { const p = __kit.shore(${HOME - 0.7}, 3); __kit.place(p.x, p.z, p.along, 0.22, 4); })()`],
  ["sea", `(() => { const p = __kit.shore(${HOME}, 2); __kit.place(p.x, p.z, p.out, 0.25, 3.4); })()`],
  ["seaback", `(() => { const p = __kit.shore(-1.2, -20); __kit.place(p.x, p.z, p.out + Math.PI, 0.2, 3.4); })()`],
  ["hill", `__kit.place(61, 85, 0, 0.35, 8)`],
  ["night", `__kit.time(1380); __kit.place(73, 49, 0.9, 0.22, 4.2)`],
];
const SHORE = `__kit.shore = (t, inland) => {
  const s = skycope, cx = ${ISLAND.x}, cz = ${ISLAND.z};
  let r = 20; while (r < 140 && s.walker.surface(cx + Math.cos(t) * r, cz + Math.sin(t) * r) > 0.05) r += 0.25;
  r -= inland;
  return { x: cx + Math.cos(t) * r, z: cz + Math.sin(t) * r, out: Math.atan2(Math.cos(t), Math.sin(t)), along: Math.atan2(-Math.sin(t), Math.cos(t)) };
}`;

const browser = await launch({ cdp: CDP, profile: join(OUT, "profile") });
const shots = {};
try {
  for (const [label, path] of [["A", A], ["B", B], ["A2", A]]) {
    const tab = await openTab(browser, { init: `() => { ${installProbe.toString()}; installProbe({ hooks: false }); }` });
    await tab.activate();
    await tab.navigate(`http://127.0.0.1:${PORT}${path}?perf&seed=${SEED}&weather=clear&minutes=750&magic=boat`);
    await tab.waitFor("!!(window.skycope && skycope.revealedAt !== undefined && skycope.boat)", 900, 100);
    await sleep(5000);
    await tab.evaluate(`(${pageKit})(); ${SHORE}; skycope.budget.pin(0); __kit.weather("clear"); __kit.time(750); true`);
    for (const [name, js] of VIEWS) {
      await tab.evaluate(`__kit.resume(); ${js}; true`);
      await sleep(1500);
      await tab.evaluate(`await __kit.pause(); __kit.step(4); true`);
      const shot = await tab.send("Page.captureScreenshot", { format: "png" });
      const buf = Buffer.from(shot.result.data, "base64");
      await writeFile(join(OUT, `${name}-${label}.png`), buf);
      (shots[name] ??= {})[label] = PNG.sync.read(buf);
    }
    if (tab.errors.length) console.log(label, "page errors:", tab.errors.slice(0, 3));
    await browser.send("Target.closeTarget", { targetId: tab.targetId });
  }
} finally {
  await browser.close();
}
const compare = (p, q) => {
  let se = 0, over = 0;
  const n = p.width * p.height;
  for (let i = 0; i < n; i++) {
    let m = 0;
    for (let c = 0; c < 3; c++) { const d = p.data[i * 4 + c] - q.data[i * 4 + c]; se += d * d; m = Math.max(m, Math.abs(d)); }
    if (m > 8) over++;
  }
  return { psnr: +(10 * Math.log10((255 * 255) / Math.max(1e-9, se / (n * 3)))).toFixed(1), over: +((100 * over) / n).toFixed(2) };
};
for (const [name, s] of Object.entries(shots)) {
  const noise = compare(s.A, s.A2), change = compare(s.A, s.B);
  console.log(`${name.padEnd(8)} A vs A again: PSNR ${noise.psnr} dB, ${noise.over}% px > 8/255   A vs B: PSNR ${change.psnr} dB, ${change.over}% px > 8/255`);
}
