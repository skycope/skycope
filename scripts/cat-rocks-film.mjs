// Filmstrips of the cat crossing small stones (tests/qa-rocks.js), close
// enough to see the paws: the game paused and stepped at 30 fps (even time
// steps, whatever the machine), a frame kept every `every` steps, the camera
// held side-on and low (photo mode's free boom). One sheet per case, two
// rows of frames, left to right. Run once per build with --label; the page
// is the dev server's (one Chrome, closed at the end).
//   node scripts/cat-rocks-film.mjs --label before|after [--port 5391] [--cdp 9507]
//        [--out docs/review/cat-rocks/film] [--cases pebble-walk,stone-walk]
import { writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { launch, openTab, installProbe, pageKit, sleep } from "./hw/lib.mjs";

const arg = (name, fallback) => { const i = process.argv.indexOf("--" + name); return i < 0 ? fallback : process.argv[i + 1]; };
const PORT = Number(arg("port", 5391)), CDP = Number(arg("cdp", 9507));
const LABEL = arg("label", "after"), OUT = arg("out", "docs/review/cat-rocks/film");
// Seed 1847's stones (tests/qa-rocks.js smallRocks): where the cat starts
// (the stone's centre and the heading over it; the cat starts `back` m
// before it and is sent 1.2 m past it), how many 30 fps steps to film, every how many
// to keep a frame, and the camera (yaw off the heading, elevation, distance).
const CASES = {
  // A 9 cm pebble (rim 11 cm), walked over head on, uphill.
  "pebble-walk": { at: [20.66, 9.89, -0.06], back: 0.75, keys: [], steps: 48, every: 2, view: [1.35, 0.18, 1.5] },
  // A 15 cm stone (rim 13 cm), walked over head on, downhill.
  "stone-walk": { at: [100.87, 38.36, 3.13], back: 0.85, keys: [], steps: 52, every: 2, view: [1.35, 0.18, 1.6] },
};
const SCALE = Number(arg("scale", 0.35));
const wanted = arg("cases", "pebble-walk,stone-walk").split(",");
await mkdir(OUT, { recursive: true });
const browser = await launch({ cdp: CDP, profile: join("/tmp", `cat-rocks-film-${CDP}`) });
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
    const [x, z, heading] = c.at;
    const [yawOff, el, dist] = c.view;
    // Stand back from the stone, the free boom side-on, and let the view settle.
    const sx = x - Math.sin(heading) * c.back, sz = z - Math.cos(heading) * c.back;
    await tab.evaluate(`__kit.resume(); __kit.keys([]); skycope.walker.freeCamera(true); __kit.place(${sx}, ${sz}, ${heading}, ${el}, ${dist}); skycope.walker.camera.yaw = ${heading + yawOff}; true`);
    await sleep(1500);
    await tab.evaluate(`__kit.pause()`);
    await tab.evaluate(`__kit.place(${sx}, ${sz}, ${heading}, ${el}, ${dist}); skycope.walker.camera.yaw = ${heading + yawOff}; __kit.step(20); true`);
    const frames = [], log = [];
    // (Keys steer by the camera, which is side-on here: the cat is sent to
    // a point past the stone instead, straight over it.)
    const tx = x + Math.sin(heading) * 1.2, tz = z + Math.cos(heading) * 1.2;
    await tab.evaluate(`__kit.keys([]); skycope.walker.walkTo(${tx}, ${tz}); true`);
    for (let i = 0; i <= c.steps; i++) {
      if (i % c.every === 0) {
        await tab.evaluate(`__kit.sync()`);
        const shot = await tab.send("Page.captureScreenshot", { format: "jpeg", quality: 82, clip: { x: 160, y: 100, width: 960, height: 600, scale: SCALE } });
        const st = await tab.evaluate(`(() => { const c = skycope.walker.cat; return [c.x, c.y, c.z, c.air, c.footing?.y ?? 0].map((v) => +v.toFixed(3)); })()`);
        log.push(`${(i / 30).toFixed(3)}s cat ${st.slice(0, 3)} air ${st[3]} footing ${st[4]}`);
        const file = join(OUT, `${name}-${LABEL}-${String(frames.length).padStart(2, "0")}.jpg`);
        await writeFile(file, Buffer.from(shot.result.data, "base64"));
        frames.push(file);
      }
      await tab.evaluate(`__kit.step(1); true`);
    }
    await tab.evaluate(`__kit.keys([]); skycope.walker.freeCamera(false); __kit.resume(); true`);
    // Two rows, left to right.
    const half = Math.ceil(frames.length / 2);
    const row = (list, out) => execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...list.flatMap((f) => ["-i", f]), "-filter_complex", `${list.map((_, i) => `[${i}:v]`).join("")}hstack=inputs=${list.length}`, "-q:v", "4", out]);
    const top = join(OUT, `${name}-${LABEL}-top.jpg`), bottom = join(OUT, `${name}-${LABEL}-bottom.jpg`);
    const pad = frames.slice(half);
    while (pad.length < half) pad.push(frames.at(-1));
    row(frames.slice(0, half), top);
    row(pad, bottom);
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", top, "-i", bottom, "-filter_complex", "[0:v][1:v]vstack=inputs=2", "-q:v", "4", join(OUT, `${name}-${LABEL}.jpg`)]);
    for (const f of [...frames, top, bottom]) execFileSync("rm", ["-f", f]);
    console.log(log.join("\n"));
    console.log(`${name} ${LABEL}: ${frames.length} frames, every ${c.every} of ${c.steps} steps at 30 fps`);
  }
  await tab.send("Page.close").catch(() => {});
} finally {
  await browser.close();
}
process.exit(0);
