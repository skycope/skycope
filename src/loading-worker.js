// Dedicated WebGL2 veil renderer on OffscreenCanvas: compiles immediately on
// boot (in parallel with sky table creation), paints on the first table at up
// to 60 fps through main-thread stalls, then releases the GPU and closes.
import { FRAME_MS, createSceneLoop, createScenePainter } from "./loading-scene.js";

const epochNow = () => (performance.timeOrigin || 0) + performance.now();
// Without a worker requestAnimationFrame, a timer at the display's 60 Hz
// (a 15 ms timer beats against a 60 Hz display: a doubled, then a dropped frame).
const TIMER_MS = Math.max(FRAME_MS, 1000 / 60);
const raf = (fn) => (typeof self.requestAnimationFrame === "function" ? self.requestAnimationFrame(fn) : setTimeout(fn, TIMER_MS));
const cancelRaf = (id) => (typeof self.cancelAnimationFrame === "function" ? self.cancelAnimationFrame(id) : clearTimeout(id));
let loop = null, painted = false;

self.onmessage = ({ data: m }) => {
  if (m.type === "init") {
    try {
      const painter = createScenePainter(m.canvas, m.toneGlsl);
      if (!painter) return self.postMessage({ type: "fail" });
      loop = createSceneLoop({ painter, startAt: m.startAt, raf, cancelRaf, now: epochNow, view: m.view, weather: m.weather ?? null, width: m.width, height: m.height });
      if (m.table) { loop.setTable(m.table, false, m.weather ?? null, m.startAt); painted = true; self.postMessage({ type: "ready" }); }
    } catch (e) { console.warn("loading veil worker:", e); self.postMessage({ type: "fail" }); }
    return;
  }
  if (!loop) return;
  if (m.type === "table") {
    loop.setTable(m.table, painted && m.fade, m.weather, m.at);
    if (!painted) { painted = true; self.postMessage({ type: "ready" }); }
  } else if (m.type === "milestone") loop.milestone(m.name, m.at);
  else if (m.type === "view") loop.setView(m.view, m.seconds, m.at);
  else if (m.type === "resize") loop.resize(m.width, m.height);
  else if (m.type === "leave") loop.leave(m.target, m.at);
  else if (m.type === "dispose") { loop.stop(); loop = null; self.postMessage({ type: "disposed" }); self.close(); }
};
