// Sea stills for the reflection and swimmer work (docs/review/coast-lab.md,
// "Sea lane"): seed 1847, clear, classic renderer, fixed scene time, so a
// before and an after set match pixel for pixel apart from the change.
//   node scripts/sea-views.mjs <outDir> [--port 5351] [--cdp 9651] [--path /]
//        [--views hill,along,isles,seaback,swim,swimtop] [--times 750,1155]
//        [--eval "js after load"] [--size 1280x800] [--scene 1000]
// Needs a server on --port (dev or scripts/hw/serve.mjs). One Chrome,
// killed by PID on exit, on a time limit, or when the parent goes away.
import { writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { launch, openTab, pageKit, sleep } from "./hw/lib.mjs";
import { ISLAND, islandPoint, HOME_THETA } from "../src/terrain.js";

const argv = process.argv.slice(2);
const arg = (name, fallback) => { const i = argv.indexOf("--" + name); return i < 0 ? fallback : argv[i + 1]; };
const OUT = argv.find((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--")) ?? "sea-views";
const PORT = Number(arg("port", 5351)), CDP = Number(arg("cdp", 9651)), PATH = arg("path", "/");
const [W, H] = String(arg("size", "1280x800")).split("x").map(Number);
const TIMES = String(arg("times", "750,1155")).split(",").map(Number);
const SCENE = Number(arg("scene", 1000));
await mkdir(OUT, { recursive: true });

const seaward = (t) => Math.atan2(Math.cos(t), Math.sin(t));
const landward = (t) => seaward(t) + Math.PI;
const along = (t) => seaward(t) + Math.PI / 2;
const P = (t, inland) => islandPoint(t, inland);
const H0 = HOME_THETA;
// [cat x, z, heading, camera yaw, elevation, distance, keys held while settling]
const VIEWS = {
  // Calm water beside the wooded hill, from the water (QA-15, QA-14 sheet).
  hill: () => { const p = P(H0, -9); return [p.x, p.z, landward(H0), landward(H0), 0.1, 2.4]; },
  // Further out, the whole hill over the water.
  hillfar: () => { const p = P(H0 + 0.25, -16); return [p.x, p.z, landward(H0 + 0.25), landward(H0 + 0.25), 0.08, 2.4]; },
  // Along the shore from the shallows: land over water at a low angle.
  along: () => { const p = P(H0 + Math.PI / 2, -2.5); return [p.x, p.z, along(H0 + Math.PI / 2), along(H0 + Math.PI / 2), 0.08, 2.4]; },
  // From the beach to the far islets (the slab sheet).
  isles: () => { const p = P(H0 + 0.2, 1.5); return [p.x, p.z, seaward(H0 + 0.2), seaward(H0 + 0.2), 0.16, 3.4]; },
  // 20 m offshore looking back at the island (the frame-budget view).
  seaback: () => { const p = P(-1.2, -20); return [p.x, p.z, landward(-1.2), landward(-1.2), 0.2, 3.4]; },
  // A swimming cat, close, and from above.
  swim: () => { const p = P(H0, -9); return [p.x, p.z, along(H0), along(H0) + 2.6, 0.2, 1.8, ["w"]]; },
  swimtop: () => { const p = P(H0, -9); return [p.x, p.z, along(H0), along(H0) + 2.9, 0.7, 2.4, ["w"]]; },
};
const views = String(arg("views", Object.keys(VIEWS).join(","))).split(",");

const browser = await launch({ cdp: CDP, profile: join(OUT, ".chrome"), width: W, height: H });
try {
  const tab = await openTab(browser, { width: W, height: H, dpr: 1 });
  const reduce = (on) => tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: on ? "reduce" : "no-preference" }] });
  await tab.navigate(`http://127.0.0.1:${PORT}${PATH}?perf&seed=1847&weather=clear&minutes=${TIMES[0]}`);
  await tab.waitFor("!!(window.skycope && skycope.revealedAt !== undefined && skycope.walker)", 900, 100);
  await sleep(4000);
  await tab.evaluate(`(${pageKit})(); skycope.budget.pin(0);
    const st = document.createElement('style'); st.textContent = 'header, .hint, .notes-panel, .time-panel, .weather-panel, #fps, .photo-bar, .controls, nav, button { opacity: 0 !important; }'; document.head.appendChild(st); true`);
  if (arg("eval")) await tab.evaluate(arg("eval"));
  for (const minutes of TIMES) {
    await tab.evaluate(`__kit.time(${minutes}); true`);
    for (const name of views) {
      const [x, z, heading, yaw, el, dist, keys = []] = VIEWS[name]();
      const place = `(() => { const s = skycope, w = s.walker, c = w.cat, cam = w.camera; s.keys.clear(); w.freeCamera?.(false);
        c.x = ${x}; c.z = ${z}; c.y = w.surface(${x}, ${z}); c.speed = 0; c.vy = 0; c.air = 0; c.sit = 0; c.idle = 0; c.heading = ${heading};
        cam.yaw = ${yaw}; cam.elevation = ${el}; cam.distance = ${dist}; cam.targetY = c.y; s.lastInput = performance.now(); return true; })()`;
      await reduce(false);
      await tab.evaluate(place);
      await sleep(2500);
      await tab.evaluate(place);
      if (keys.length) {
        await tab.evaluate(`__kit.keys(${JSON.stringify(keys)}); true`);
        await sleep(2600);
        await tab.evaluate(`skycope.walker.camera.yaw = skycope.walker.cat.heading + ${yaw - heading}; true`);
        await sleep(600);
        await tab.evaluate(`__kit.keys([]); true`);
      } else await sleep(900);
      await reduce(true);
      await sleep(300);
      await tab.evaluate(`skycope.time = ${SCENE}; true`);
      await sleep(700);
      const shot = await tab.send("Page.captureScreenshot", { format: "png" });
      const file = join(OUT, `${minutes}-${name}.png`);
      await writeFile(file, Buffer.from(shot.result.data, "base64"));
      const cat = await tab.evaluate(`[skycope.walker.cat.x, skycope.walker.cat.z, skycope.walker.camera.y ?? 0].map((v) => +v.toFixed(2))`).catch(() => null);
      console.log(file, JSON.stringify(cat));
    }
  }
  if (tab.errors.length) console.log("page errors:", [...new Set(tab.errors)].slice(0, 6));
} finally {
  await browser.close();
}
process.exit(0);
