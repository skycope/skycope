// Dedicated WebGL2 veil renderer on OffscreenCanvas: keeps the ocean and wisp
// moving at 30 fps through main-thread stalls, then releases the GPU and closes.
import { FRAME_MS, createSceneLoop, createScenePainter } from "./loading-scene.js";

const epochNow = () => (performance.timeOrigin || 0) + performance.now();
const raf = (fn) => (typeof self.requestAnimationFrame === "function" ? self.requestAnimationFrame(fn) : setTimeout(fn, FRAME_MS));
const cancelRaf = (id) => (typeof self.cancelAnimationFrame === "function" ? self.cancelAnimationFrame(id) : clearTimeout(id));
let loop = null;

self.onmessage = ({ data: m }) => {
  if (m.type === "init") {
    try {
      const painter = createScenePainter(m.canvas, m.toneGlsl);
      if (!painter) return self.postMessage({ type: "fail" });
      loop = createSceneLoop({ painter, startAt: m.startAt, raf, cancelRaf, now: epochNow, view: m.view, weather: m.weather, width: m.width, height: m.height });
      loop.setTable(m.table, false, m.weather, m.startAt);
      self.postMessage({ type: "ready" });
    } catch { self.postMessage({ type: "fail" }); }
    return;
  }
  if (!loop) return;
  if (m.type === "table") loop.setTable(m.table, m.fade, m.weather, m.at);
  else if (m.type === "milestone") loop.milestone(m.name, m.at);
  else if (m.type === "view") loop.setView(m.view, m.seconds, m.at);
  else if (m.type === "resize") loop.resize(m.width, m.height);
  else if (m.type === "leave") loop.leave(m.target, m.at);
  else if (m.type === "dispose") { loop.stop(); loop = null; self.postMessage({ type: "disposed" }); self.close(); }
};
