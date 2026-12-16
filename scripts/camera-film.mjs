// Filmstrips of the follow camera on the calm traces (tests/qa-camera.js):
// the cat placed where the trace starts, the keys held as it holds them, the
// game stepped at 30 fps and a frame kept every `every` s, one sheet per case
// (a row of frames, left to right). Run once per build with --label; the
// page is the dev server's (one Chrome, closed at the end).
//   node scripts/camera-film.mjs --label before|after [--port 5351] [--cdp 9491]
//        [--out docs/review/camera/film] [--cases crest-out,cottage-corner-3,hill-down]
import { writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { launch, openTab, installProbe, pageKit, sleep } from "./hw/lib.mjs";

const arg = (name, fallback) => { const i = process.argv.indexOf("--" + name); return i < 0 ? fallback : process.argv[i + 1]; };
const PORT = Number(arg("port", 5351)), CDP = Number(arg("cdp", 9491));
const LABEL = arg("label", "after"), OUT = arg("out", "docs/review/camera/film");
// Where each trace starts on seed 1847 (x, z, heading; from calmTraces), its
// keys against time (s), and the stretch filmed [from, to, every].
const CASES = {
  "crest-out": { at: [59.205, 66.384, 2.8198], keys: () => ["w"], film: [0, 12, 1] },
  "cottage-corner-3": { at: [121.444, 77.671, 2.7538], keys: (t) => (t < 7 ? ["w"] : ["s"]), film: [5, 10.5, 0.5] },
  "hill-down": { at: [95.687, 52.998, 3.165], keys: () => ["w"], film: [1, 12, 1] },
  "run-up": { at: [95.126, 29.004, 0.0234], keys: () => ["w", "shift"], film: [0, 9, 0.75] },
  "run-beach-rocks": { at: [60.43, 25.492, 1.3126], keys: () => ["w", "shift"], film: [0, 9, 0.75] },
  "run-trunks": { at: [115.452, 101.449, 3.1736], keys: () => ["w", "shift"], film: [0, 9, 0.75] },
  "to-milkwood-0": { at: [14.2, 75.525, 1.6963], keys: (t) => (t < 10 ? ["w"] : t < 13 ? [] : ["s"]), film: [3, 14, 1] },
};
const SCALE = Number(arg("scale", 0.3));
const wanted = arg("cases", "crest-out,cottage-corner-3,hill-down").split(",");
await mkdir(OUT, { recursive: true });
const browser = await launch({ cdp: CDP, profile: join("/tmp", `camera-film-${CDP}`) });
console.log(`chrome pid ${browser.pid}`);
try {
  const tab = await openTab(browser, { width: 1280, height: 800, dpr: 1, init: `() => { ${installProbe.toString()}; installProbe({ hooks: false }); }` });
  await tab.activate();
  await tab.navigate(`http://127.0.0.1:${PORT}/?perf&seed=1847&weather=clear&minutes=720`);
  await tab.waitFor("!!(window.skycope && skycope.revealedAt !== undefined)", 900, 100);
  await sleep(4000);
  await tab.evaluate(`(${pageKit})(); __kit.weather("clear"); __kit.time(720); true`);
  for (const name of wanted) {
    const c = CASES[name];
    const [from, to, every] = c.film;
    await tab.evaluate(`__kit.resume(); __kit.keys([]); __kit.place(${c.at[0]}, ${c.at[1]}, ${c.at[2]}, 0.32, 2.6); true`);
    await sleep(800);
    // (In real time: stepped frames ran the game at a tenth of its pace.)
    await tab.evaluate(`__kit.keys([]); true`);
    await sleep(500);
    const frames = [], log = [];
    const t0 = Date.now();
    let next = from;
    for (;;) {
      const t = (Date.now() - t0) / 1000;
      if (t > to + 0.05) break;
      await tab.evaluate(`__kit.keys(${JSON.stringify(c.keys(t))}); true`);
      if (t >= next) {
        next += every;
        const shot = await tab.send("Page.captureScreenshot", { format: "jpeg", quality: 80, clip: { x: 0, y: 0, width: 1280, height: 800, scale: SCALE } });
        const st = await tab.evaluate(`(() => { const w = skycope.walker, c = w.cat, k = w.camera; return [c.x, c.y, c.z, Math.hypot(k.x - c.x, k.y - c.y - 0.36, k.z - c.z), Math.asin((k.y - c.y - 0.36) / Math.hypot(k.x - c.x, k.y - c.y - 0.36, k.z - c.z)) * 57.3].map((v) => +v.toFixed(2)); })()`);
        log.push(`${t.toFixed(1)}s cat ${st.slice(0, 3)} lens ${st[3]} m ${st[4]}°`);
        const file = join(OUT, `${name}-${LABEL}-${String(frames.length).padStart(2, "0")}.jpg`);
        await writeFile(file, Buffer.from(shot.result.data, "base64"));
        frames.push(file);
      }
      await sleep(30);
    }
    await tab.evaluate(`__kit.keys([]); true`);
    // One row, left to right.
    const inputs = frames.flatMap((f) => ["-i", f]);
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...inputs, "-filter_complex", `${frames.map((_, i) => `[${i}:v]`).join("")}hstack=inputs=${frames.length}`, "-q:v", "4", join(OUT, `${name}-${LABEL}.jpg`)]);
    for (const f of frames) execFileSync("rm", ["-f", f]);
    console.log(log.join("\n"));
    console.log(`${name} ${LABEL}: ${frames.length} frames, ${from}–${to} s every ${every} s`);
  }
  await tab.send("Page.close").catch(() => {});
} finally {
  await browser.close();
}
process.exit(0);
