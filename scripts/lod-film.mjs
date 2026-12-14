// Approach filmstrips for level-of-detail review: the cat walks straight at
// a subject (the forest's densest crown from outside it, the thickest trunk,
// the densest shrub chunk, the boulders nearest the shore), stopping at a
// ladder of distances, in two builds served side by side
// (scripts/hw/serve.mjs). One PNG per build, subject and distance in <out>;
// with ffmpeg on the PATH, one sheet per subject: a row per build, nearest
// on the right.
//   node scripts/lod-film.mjs --a /base/ --b /step3/ --out dir [--port 5352] [--cdp 9652]
//        [--steps 12] [--from 90] [--to 5] [--minutes 750]
import { writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { launch, openTab, installProbe, pageKit, sleep } from "./hw/lib.mjs";
import { ISLAND } from "../src/terrain.js";

const arg = (name, fallback) => { const i = process.argv.indexOf("--" + name); return i < 0 ? fallback : process.argv[i + 1]; };
const PORT = Number(arg("port", 5352)), CDP = Number(arg("cdp", 9652));
const BUILDS = [["before", arg("a", "/base/")], ["after", arg("b", "/work/")]];
const OUT = arg("out", "/tmp/lod-film"), STEPS = Number(arg("steps", 12));
const FROM = Number(arg("from", 90)), TO = Number(arg("to", 5)), MINUTES = Number(arg("minutes", 750));
await mkdir(OUT, { recursive: true });
const distances = Array.from({ length: STEPS }, (_, i) => +(FROM * (TO / FROM) ** (i / (STEPS - 1))).toFixed(1));

// The subjects, found in the page from the packed sets (coast coordinates).
const FIND = `(() => {
  const land = skycope.landscape.scene.children.find((c) => c.userData?.lodChunks);
  const sets = (name) => land.userData.lodChunks.filter((c) => (c.levels.set ?? "").replace(/#\\d+$/, "") === name);
  const centre = (c) => [(c.min[0] + c.max[0]) / 2, (c.min[2] + c.max[2]) / 2];
  const densest = (name) => centre(sets(name).sort((a, b) => b.count - a.count)[0]);
  let trunk = null, r = 0;
  for (const c of sets("wood")) { const m = c.fields.find((f) => f.name === "matrix").data;
    for (let i = 0; i < c.count; i++) { const s = Math.hypot(m[i * 16], m[i * 16 + 1], m[i * 16 + 2]); if (s > r) { r = s; trunk = [c.positions[i * 3], c.positions[i * 3 + 2]]; } } }
  const out = (p) => { const dx = p[0] - ${ISLAND.x}, dz = p[1] - ${ISLAND.z}, l = Math.hypot(dx, dz) || 1; return [dx / l, dz / l]; };
  let rocks = null, best = Infinity;
  for (const c of sets("boulders")) { const p = centre(c); const d = -Math.hypot(p[0] - ${ISLAND.x}, p[1] - ${ISLAND.z}); if (d < best) { best = d; rocks = p; } }
  const list = { forest: densest("shoots"), tree: trunk, shrubs: densest("shrubs"), rocks };
  return Object.fromEntries(Object.entries(list).filter(([, p]) => p).map(([k, p]) => [k, { at: p, dir: out(p) }]));
})()`;

const browser = await launch({ cdp: CDP, profile: join(OUT, "profile") });
try {
  // (Subjects are found in the second build, which names its sets, and
  // filmed in both.)
  let subjects = null;
  for (const [name, path] of [...BUILDS].reverse()) {
    const tab = await openTab(browser, { init: `() => { ${installProbe.toString()}; installProbe({ hooks: false }); }` });
    await tab.activate();
    await tab.navigate(`http://127.0.0.1:${PORT}${path}?perf&seed=1847&weather=clear&minutes=${MINUTES}`);
    await tab.waitFor("!!(window.skycope && skycope.revealedAt !== undefined)", 900, 100);
    await sleep(5000);
    await tab.evaluate(`(${pageKit})(); skycope.budget.pin(0); __kit.weather("clear"); __kit.time(${MINUTES}); true`);
    subjects ??= await tab.evaluate(FIND);
    for (const [subject, { at, dir }] of Object.entries(subjects)) {
      for (const d of distances) {
        // From outside, walking in: the cat d m out along `dir`, facing the subject.
        const x = at[0] + dir[0] * d, z = at[1] + dir[1] * d, yaw = Math.atan2(-dir[0], -dir[1]);
        await tab.evaluate(`__kit.resume(); __kit.place(${x}, ${z}, ${yaw}, 0.12, 3.6); true`);
        await sleep(1300);
        await tab.evaluate(`await __kit.pause(); __kit.step(3); await __kit.sync(); true`);
        const shot = await tab.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: 1440, height: 900, scale: 0.5 } });
        await writeFile(join(OUT, `${subject}-${name}-${String(distances.indexOf(d)).padStart(2, "0")}.png`), Buffer.from(shot.result.data, "base64"));
      }
      console.log(`${name} ${subject} at (${at.map((v) => v.toFixed(1))}) from ${distances[0]} to ${distances.at(-1)} m`);
    }
    await tab.evaluate(`__kit.resume(); true`);
    await tab.send("Page.close").catch(() => {});
  }
} finally {
  await browser.close();
}
// Sheets: a row per build, distances left (far) to right (near).
try {
  for (const subject of ["forest", "tree", "shrubs", "rocks"]) {
    const inputs = [];
    for (const [name] of BUILDS) for (let i = 0; i < STEPS; i++) inputs.push("-i", join(OUT, `${subject}-${name}-${String(i).padStart(2, "0")}.png`));
    const n = BUILDS.length * STEPS;
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...inputs, "-filter_complex", `${Array.from({ length: n }, (_, i) => `[${i}:v]scale=360:-1[v${i}]`).join(";")};${Array.from({ length: n }, (_, i) => `[v${i}]`).join("")}xstack=inputs=${n}:layout=${Array.from({ length: n }, (_, i) => `${(i % STEPS) ? Array.from({ length: i % STEPS }, () => "w0").join("+") : "0"}_${Math.floor(i / STEPS) ? "h0" : "0"}`).join("|")}`, "-q:v", "4", join(OUT, `sheet-${subject}.jpg`)]);
  }
  console.log(`sheets in ${OUT}`);
} catch (e) { console.log("no sheets:", e.message.slice(0, 200)); }
