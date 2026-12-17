// The loading veil: Cape Town's live sky and Atlantic swell, name and hour,
// and the wisp skimming in across the sea. Renders in a Worker on OffscreenCanvas
// so main-thread stalls never freeze it; falls back to main-thread WebGL2 or CSS.
import { capeTime, skyAt } from "./astronomy.js";
import { HOME_VIEW, LAMPS, STAGES, cssSky, driftAfter, horizonAt, progressAt, project, skyTable, wayAt, wispRise } from "./loading-sky.js";
import { createSceneLoop, createScenePainter, packTable } from "./loading-scene.js";
import toneSource from "./shaders/tone.wgsl?raw";
import { toneBlock, wgslToGlsl } from "./tone-glsl.js";
import { presetWeather } from "./weather-panel.js";
import { arrivalNow, currentArrival } from "./arrival.js";

export { STAGES, progressAt };

const TONE_GLSL = wgslToGlsl(toneBlock(toneSource));
const WEATHER_KEY = "skycope.veil-weather";
const WEATHER_AGE_MS = 3 * 3600 * 1000;
const MAX_PIXELS = 1000000;
const epochNow = () => (performance.timeOrigin || 0) + performance.now();
const packWeather = (w) => (w ? { cover: w.cover ?? 0, rain: w.rain ?? 0, wind: w.wind ?? [2.5, 1.5] } : null);

export const createPainter = (canvas) => createScenePainter(canvas, TONE_GLSL);

// What the visitor reads when the island cannot come (#notice). Without
// WebGPU there is no island to draw, so say what would draw it.
export function failureText(error, gpu = globalThis.navigator?.gpu) {
  const unsupported = !gpu || /UNSUPPORTED|requestAdapter\(\) returned null/.test(`${error?.code ?? ""} ${error?.message ?? error ?? ""}`);
  return unsupported
    ? "this browser can't draw the island yet · it needs webgpu: safari 26, or a recent chrome or edge"
    : "the island couldn't start here";
}

// How long the worker may take to paint its first frame before the CSS
// veil (wisp and lamps) moves instead, so a slow or silent worker never
// leaves a still gradient. A late first frame still takes over.
export const WORKER_PAINT_MS = 2500;

export function createLoadingScreen({ document: doc = globalThis.document, storage = safeStorage(), arrival = null, boot = globalThis.window?.__skycopeBoot ?? null, workerPaintMs = WORKER_PAINT_MS } = {}) {
  const root = doc?.querySelector?.("#loading-screen");
  const noop = { progress() {}, scene() {}, ready(o) { o?.onShown?.(); }, fail() {}, dispose() {} };
  if (!root) return noop;
  boot?.mark("veil");
  const view = doc.defaultView, body = doc.body;
  const reduced = Boolean(view?.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  let canvas = root.querySelector("canvas");
  const startAt = epochNow(), history = [], timers = [], events = new AbortController();
  let worker = null, loop = null, table = null, key = "", pullFrame = 0, resizeTimer = 0;
  let progress = 0.04, stage = null, state = "loading", viewTarget = { azimuth: HOME_VIEW.azimuth, pitch: HOME_VIEW.pitch };

  const size = () => {
    const dpr = Math.max(1, view.devicePixelRatio || 1), w = Math.max(1, view.innerWidth), h = Math.max(1, view.innerHeight);
    const s = Math.min(dpr, Math.sqrt(MAX_PIXELS / (w * h)));
    return [Math.round(w * s), Math.round(h * s)];
  };
  const hasGpu = () => Boolean(worker || loop);
  // The CSS wisp and lamps move only while the CSS veil is what shows.
  const cssVeil = () => root.dataset.fallback !== undefined;

  const dropWorker = () => {
    const w = worker;
    if (!w) return;
    worker = null;
    try { w.postMessage({ type: "dispose" }); } catch {}
    const kill = setTimeout(() => { try { w.terminate?.(); } catch {} }, 60);
    w.onmessage = ({ data }) => { if (data?.type === "disposed") { clearTimeout(kill); try { w.terminate?.(); } catch {} } };
  };

  // Start the OffscreenCanvas worker immediately, before skyAt() / skyTable(),
  // so it boots and compiles WebGL2 in parallel with sky-table generation.
  const bootWorker = (el) => {
    if (reduced || typeof Worker !== "function" || typeof el?.transferControlToOffscreen !== "function") return false;
    let w = null;
    try {
      const offscreen = el.transferControlToOffscreen();
      w = new Worker(new URL("./loading-worker.js", import.meta.url), { type: "module" });
      const [width, height] = size();
      w.onmessage = ({ data }) => {
        if (w !== worker) return;
        if (data?.type === "ready" && (state === "loading" || state === "arriving")) { root.dataset.painted = ""; delete root.dataset.fallback; }
        else if (data?.type === "fail") fallbackFromWorker();
      };
      w.onerror = () => { if (w === worker) fallbackFromWorker(); };
      worker = w;
      w.postMessage({ type: "init", canvas: offscreen, toneGlsl: TONE_GLSL, startAt, width, height, view: viewTarget }, [offscreen]);
      return true;
    } catch (e) {
      try { w?.terminate?.(); } catch {}
      worker = null; console.warn("loading veil worker:", e); return false;
    }
  };
  if (canvas) bootWorker(canvas);

  arrival ??= currentArrival();
  const wisp = root.querySelector(".wisp");
  const lamps = [...(root.querySelectorAll?.(".way i") ?? [])];
  lamps.forEach((lamp, k) => lamp.style.setProperty("--f", wayAt(STAGES[LAMPS[k]] ?? 1).toFixed(3)));
  const stamp = () => {
    const hour = ` · ${capeTime(arrivalNow(arrival))}`;
    for (const el of doc.querySelectorAll?.(".cape-time") ?? []) if (el.textContent !== hour) el.textContent = hour;
  };
  stamp();
  const params = new URLSearchParams(view?.location?.search ?? "");
  const scene = {
    celestial: skyAt(arrivalNow(arrival)),
    weather: presetWeather(params.get("weather")) ?? (arrival.deck ? presetWeather(arrival.weather) : recentWeather(storage)),
    view: { azimuth: HOME_VIEW.azimuth, pitch: HOME_VIEW.pitch },
  };

  const startLocal = (el, t, now) => {
    try {
      const painter = createPainter(el);
      if (!painter) return false;
      const [width, height] = size();
      loop = createSceneLoop({
        painter, startAt, reduced, raf: (fn) => view.requestAnimationFrame(fn), cancelRaf: (id) => view.cancelAnimationFrame?.(id),
        now: epochNow, view: scene.view, weather: packWeather(scene.weather), width, height,
      });
      loop.setTable(t, false, packWeather(scene.weather), now);
      for (const [name, at] of history) loop.milestone(name, at);
      return true;
    } catch (e) { console.warn("loading veil:", e); return false; }
  };

  const fallbackFromWorker = () => {
    dropWorker();
    if (state === "gone" || state === "failed" || !table) return;
    if (canvas?.cloneNode && canvas.replaceWith) { const fresh = canvas.cloneNode(); canvas.replaceWith(fresh); canvas = fresh; }
    if (startLocal(canvas, table, epochNow())) { root.dataset.painted = ""; delete root.dataset.fallback; }
    else { delete root.dataset.painted; root.dataset.fallback = ""; placeWisp(); }
  };

  // Fallback CSS wisp (only when WebGL2 is unavailable).
  const moveWisp = ([x, y], seconds) => {
    if (!wisp || !cssVeil()) return;
    wisp.style.setProperty("--move", `${reduced ? 0 : seconds}s`);
    wisp.style.setProperty("--x", `${(x * 100).toFixed(2)}vw`);
    wisp.style.setProperty("--y", `${(y * 100).toFixed(2)}vh`);
  };
  const placeWisp = () => {
    const h = horizonAt(viewTarget);
    root.style.setProperty("--h", h.toFixed(4));
    if (!cssVeil()) return;
    const d = reduced || !stage ? null : driftAfter(stage);
    moveWisp([0.5, h + (1 - h) * wayAt(d ? d.to : progress)], d ? d.seconds : 2.4);
  };
  const light = () => lamps.forEach((lamp, k) => STAGES[LAMPS[k]] <= progress + 1e-6 && (lamp.dataset.lit = ""));

  const paint = () => {
    const { celestial, weather } = scene, now = epochNow();
    const next = [...celestial.sun.map((x) => x.toFixed(3)), ...celestial.moon.map((x) => x.toFixed(2)), ...["cover", "low", "mid", "rain"].map((k) => (weather?.[k] ?? 0).toFixed(2))].join();
    const first = !table;
    if (next !== key) {
      key = next;
      table = skyTable(celestial, weather);
      if (worker) {
        const packed = packTable(table), halfCopy = packed.half.slice();
        worker.postMessage({ type: "table", table: { ...packed, half: halfCopy }, fade: !first && !reduced, weather: packWeather(weather), at: now }, [halfCopy.buffer]);
        if (first) timers.push(setTimeout(() => {
          if (!worker || root.dataset.painted !== undefined || state !== "loading") return;
          console.warn(`loading veil: the worker has not painted after ${workerPaintMs} ms; the CSS veil moves meanwhile`);
          root.dataset.fallback = ""; placeWisp();
        }, workerPaintMs));
      } else if (first && canvas) {
        startLocal(canvas, table, now);
      } else loop?.setTable(table, !first && !reduced, packWeather(weather), now);
    } else if (!first) {
      const [width, height] = size();
      if (worker) worker.postMessage({ type: "resize", width, height });
      else loop?.resize(width, height, now);
    }
    if (first && hasGpu()) {
      const t0 = table;
      timers.push(setTimeout(() => state === "loading" && (root.style.backgroundImage = cssSky(t0, viewTarget, view.innerWidth / Math.max(1, view.innerHeight))), 900));
    } else if (!(first && hasGpu()) && state === "loading") {
      root.style.backgroundImage = cssSky(table, viewTarget, view.innerWidth / Math.max(1, view.innerHeight));
    }
    if (first) {
      if (loop) root.dataset.painted = ""; else if (!worker) root.dataset.fallback = "";
      view.performance?.mark?.("loading:painted");
      placeWisp();
    }
  };
  const safePaint = () => { try { paint(); } catch (e) { console.warn("loading veil:", e); } };
  view.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (state === "loading") { safePaint(); placeWisp(); } }, 100);
  }, { signal: events.signal });
  safePaint();

  const setProgress = (value) => {
    progress = value;
    root.style.setProperty("--glow", progress.toFixed(3));
    light();
    if (table && state === "loading") placeWisp();
  };
  setProgress(0.04);

  const recordMilestone = (name, atMs) => {
    history.push([name, atMs]);
    if (worker) worker.postMessage({ type: "milestone", name, at: atMs });
    else loop?.milestone(name, atMs);
  };
  const setView = (next, seconds) => {
    const to = { azimuth: next.azimuth, pitch: next.pitch };
    if (Math.abs(to.pitch - viewTarget.pitch) < 1e-4 && Math.abs(to.azimuth - viewTarget.azimuth) < 1e-4) return;
    scene.view = to; viewTarget = to;
    const now = epochNow();
    if (worker) worker.postMessage({ type: "view", view: to, seconds, at: now });
    else loop?.setView(to, seconds, now);
  };
  const stop = () => {
    events.abort(); clearTimeout(resizeTimer);
    view.cancelAnimationFrame?.(pullFrame); pullFrame = 0;
    timers.forEach(clearTimeout); timers.length = 0;
    delete body?.dataset.focus; body?.style?.removeProperty?.("--horizon");
    dropWorker(); loop?.stop(); loop = null;
  };
  const finish = (seconds) => {
    events.abort();
    timers.push(setTimeout(() => { state = "gone"; stop(); root.hidden = true; root.dataset.state = "gone"; }, seconds * 1000));
  };

  if (params.has("perf"))
    view.__veil = {
      show(v) {
        scene.view = { azimuth: v.azimuth, pitch: v.pitch }; viewTarget = scene.view;
        root.hidden = false; delete root.dataset.state;
        dropWorker(); loop?.stop(); loop = null;
        const fresh = canvas.cloneNode(); root.querySelector("canvas").replaceWith(fresh); canvas = fresh;
        const p = createPainter(fresh), [width, height] = size();
        p.set(skyTable(scene.celestial, scene.weather));
        root.dataset.painted = "";
        p.draw(scene.view, width, height, 1, { time: 0, reveal: 0, weather: packWeather(scene.weather) });
        loop = { stop: () => p.dispose() };
        return true;
      },
      hide() { root.hidden = true; dropWorker(); loop?.stop(); loop = null; return true; },
      scene: () => scene,
    };

  return {
    progress(name) {
      if (state !== "loading") return;
      const next = progressAt(name, progress);
      if (next > progress) { stage = name; recordMilestone(name, epochNow()); }
      setProgress(next); stamp();
      view.performance?.mark?.(`loading:${name}`);
      // ("start" arrives after main.js has already marked its own stages.)
      if (name !== "start") boot?.mark(name);
    },
    scene(next) {
      if (state !== "loading") return;
      if (next.celestial) scene.celestial = next.celestial;
      if (next.weather) { scene.weather = next.weather; if (next.weather.observedAt && !next.weather.preset) remember(storage, next.weather); }
      safePaint();
      if (next.view) {
        setView(next.view, 1.2);
        root.style.backgroundImage = cssSky(table, next.view, view.innerWidth / Math.max(1, view.innerHeight));
        placeWisp();
        view.performance?.mark?.("loading:view", { detail: { pitch: next.view.pitch } });
      }
    },
    ready({ view: camera = null, cat = null, submitted = null, unified = false, settled = null, onShown = null } = {}) {
      if (state !== "loading") return;
      stage = "ready"; recordMilestone("ready", epochNow()); setProgress(1); stamp(); state = "arriving";
      boot?.mark("ready");
      view.performance?.mark?.("loading:ready", { detail: { pitch: camera?.pitch ?? null, veilPitch: viewTarget.pitch } });
      if (camera) setView(camera, 0.22);
      let complete = !submitted;
      submitted?.then(() => { complete = true; }, () => { complete = true; });
      const land = unified ? null : doc.querySelector?.("#landscape")?.getContext?.("webgl2") ?? null;
      let fence = null;
      try { fence = land?.fenceSync(land.SYNC_GPU_COMMANDS_COMPLETE, 0) ?? null; land?.flush(); } catch { fence = null; }
      const started = performance.now();
      let after = 2, warmAt = null;
      const wait = () => {
        pullFrame = 0;
        if (state !== "arriving") return;
        let landDone = !fence;
        if (fence) {
          const st = land.clientWaitSync(fence, 0, 0);
          landDone = st === land.ALREADY_SIGNALED || st === land.CONDITION_SATISFIED || st === land.WAIT_FAILED;
        }
        const tNow = performance.now();
        let ready = false;
        if (complete && landDone) { warmAt ??= tNow; ready = (settled ? settled() : after-- <= 0) || tNow - warmAt > 300; }
        if (ready || tNow - started > 8000) {
          if (fence) land.deleteSync(fence);
          view.performance?.mark?.("loading:shown");
          if (!ready) console.warn("skycope loading: the first frames did not settle in 8 s; lifting the veil anyway");
          boot?.done("shown");
          leave(camera, cat);
          onShown?.();
          return;
        }
        pullFrame = view.requestAnimationFrame(wait);
      };
      wait();
    },
    // The island cannot come: say so plainly, name the stage in the
    // console, and lift the veil onto the static sky.
    fail(error = null, where = stage ?? "start") {
      if (state !== "loading" && state !== "arriving") return;
      console.warn(`skycope loading: failed at "${error?.stage ?? boot?.trace?.().stage ?? where}"`, error);
      boot?.say(failureText(error));
      boot?.done("failed");
      state = "failed"; root.dataset.state = "failed"; delete body?.dataset.focus;
      finish(reduced ? 0 : 0.9);
    },
    dispose() { state = "gone"; stop(); root.hidden = true; },
  };

  function leave(camera, cat) {
    state = "leaving";
    invite({ doc, view, storage });
    if (reduced) { root.dataset.state = "leaving"; return finish(0.9); }
    const under = doc.querySelector?.(".focus");
    if (under) under.style.backgroundImage = root.style.backgroundImage;
    // If the worker never finished its first paint, drop it and let CSS fade cleanly.
    if (worker && root.dataset.painted === undefined) dropWorker();
    if (root.dataset.painted !== undefined) root.style.backgroundImage = "none";
    if (body) { body.style?.setProperty("--horizon", `${(horizonAt(viewTarget) * 100).toFixed(2)}%`); body.dataset.focus = "soft"; void body.offsetWidth; }
    root.dataset.state = "leaving";
    pullFrame = view.requestAnimationFrame(() => { if (body && state === "leaving") body.dataset.focus = "pull"; });
    const aspect = view.innerWidth / Math.max(1, view.innerHeight);
    const rise = camera && cat ? project(camera, wispRise(cat), aspect) : null;
    const validRise = rise && rise[0] > 0.04 && rise[0] < 0.96 && rise[1] > 0.04 && rise[1] < 0.96 ? rise : null;
    if (hasGpu()) {
      const h = horizonAt(viewTarget), target = validRise ?? [0.5, h + (1 - h) * 0.42], now = epochNow();
      if (worker) worker.postMessage({ type: "leave", target, at: now });
      else loop.leave(target, now);
    } else if (validRise) moveWisp(validRise, 0.72);
    finish(0.84);
  }
}

const INVITED_KEY = "skycope.invited";
export function invite({ doc = globalThis.document, view = doc?.defaultView, storage = safeStorage(), delay = 800 } = {}) {
  const el = doc?.querySelector?.("#invite");
  if (!el || !view) return null;
  try {
    if (storage?.getItem(INVITED_KEY) || JSON.parse(storage?.getItem("skycope.lessons") ?? "[]").includes("walk")) return null;
  } catch {}
  const events = new AbortController();
  let timer = 0, watcher = null;
  const dismiss = (seen = true) => {
    if (events.signal.aborted) return;
    events.abort(); clearTimeout(timer); watcher?.disconnect();
    if (seen) try { storage?.setItem(INVITED_KEY, "1"); } catch {}
    el.dataset.state = "out";
    timer = setTimeout(() => (el.hidden = true), 1300);
  };
  el.hidden = false;
  timer = setTimeout(() => (el.dataset.state = "in"), delay);
  const options = { signal: events.signal, capture: true, passive: true };
  view.addEventListener("keydown", (e) => !(e.metaKey || e.ctrlKey || e.altKey) && dismiss(), options);
  view.addEventListener("pointerdown", () => dismiss(), options);
  const hint = doc.querySelector("#hint");
  if (hint && view.MutationObserver) {
    watcher = new view.MutationObserver(() => hint.dataset.hidden === "false" && dismiss());
    watcher.observe(hint, { attributes: true, attributeFilter: ["data-hidden"] });
  }
  return { dismiss };
}

function recentWeather(storage) {
  try { const s = JSON.parse(storage?.getItem(WEATHER_KEY) ?? "null"); return s && Date.now() - s.observedAt < WEATHER_AGE_MS ? s : null; } catch { return null; }
}
function remember(storage, { low, mid, high, cover, rain, observedAt }) {
  try { storage?.setItem(WEATHER_KEY, JSON.stringify({ low, mid, high, cover, rain, observedAt })); } catch {}
}
function safeStorage() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

export const loading = createLoadingScreen();
