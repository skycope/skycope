// The loading veil: this moment's living Cape Town sky and Atlantic swell,
// the place's name and hour, and the wisp skimming in across the water.
//
// One WebGL2 full-screen pass (loading-scene.js), toned by tone.wgsl's own
// curve (tone-glsl.js), capped at 30 fps, driven purely by wall-clock time.
// Without WebGL2 the static CSS gradient and compositor wisp stand in; with
// reduced motion, one still frame and a plain cross-fade.
import { capeTime, skyAt } from "./astronomy.js";
import { HOME_VIEW, LAMPS, STAGES, cssSky, driftAfter, horizonAt, progressAt, project, skyTable, wayAt, wispRise } from "./loading-sky.js";
import {
  FRAME_MS, REVEAL_SECONDS, createProgressClock, createScenePainter,
  localToWorld, projectWorld, screenToSeaWorld, wispLocalAt,
} from "./loading-scene.js";
import toneSource from "./shaders/tone.wgsl?raw";
import { toneBlock, wgslToGlsl } from "./tone-glsl.js";
import { presetWeather } from "./weather-panel.js";
import { arrivalNow, currentArrival } from "./arrival.js";

export { STAGES, progressAt };

const TONE_GLSL = wgslToGlsl(toneBlock(toneSource));
const STILL_TIME = 2.4;
const WEATHER_KEY = "skycope.veil-weather";
const WEATHER_AGE_MS = 3 * 3600 * 1000;
const MAX_PIXELS = 1800000;

const ease = (t) => t * t * (3 - 2 * t);
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smoothstep = (a, b, x) => ease(clamp01((x - a) / (b - a)));

export function createPainter(canvas) {
  return createScenePainter(canvas, TONE_GLSL);
}

export function createLoadingScreen({ document: doc = globalThis.document, storage = safeStorage(), arrival = null } = {}) {
  const root = doc?.querySelector?.("#loading-screen");
  const noop = { progress() {}, scene() {}, ready(o) { o?.onShown?.(); }, fail() {}, dispose() {} };
  if (!root) return noop;
  arrival ??= currentArrival();
  const view = doc.defaultView, body = doc.body;
  const reduced = Boolean(view?.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  const canvas = root.querySelector("canvas"), wisp = root.querySelector(".wisp");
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
  const startTime = performance.now(), clock = createProgressClock(startTime);
  const ringWorld = new Array(LAMPS.length).fill(null);
  let painter = null, table = null, key = "", animFrame = 0, pullFrame = 0, resizeTimer = 0;
  let progress = 0.04, stage = null, state = "loading", lastDraw = -1e9, forceDraw = true;
  let fadeFrom = -1, tween = null, leaveState = null, flight = null, reachedAt = -1e9;
  const timers = [], events = new AbortController();

  const size = () => {
    const dpr = Math.max(1, view.devicePixelRatio || 1);
    const w = Math.max(1, view.innerWidth), h = Math.max(1, view.innerHeight);
    const s = Math.min(dpr, Math.sqrt(MAX_PIXELS / (w * h)));
    return [Math.round(w * s), Math.round(h * s)];
  };

  const buildFrame = (now, calm = false) => {
    const aspect = view.innerWidth / Math.max(1, view.innerHeight);
    const elapsed = calm ? 0 : reduced ? STILL_TIME : (now - startTime) * 0.001;
    const p = calm ? 0.04 : reduced ? progress : clock.progressAt(now);
    const dip = calm || reduced ? 0 : clock.dipAt(now);
    let wispPos = localToWorld(scene.view, wispLocalAt(p, elapsed, dip));
    let wispScreen = projectWorld(scene.view, wispPos, aspect) ?? [0.5, 0.45, 0.014];
    let wispPrev = [wispScreen[0], wispScreen[1]], wispTarget = [wispScreen[0], wispScreen[1]], reveal = 0;
    if (!calm && !reduced && elapsed > 0.05) {
      const pNow = now - 160;
      const proj = projectWorld(scene.view, localToWorld(scene.view, wispLocalAt(clock.progressAt(pNow), Math.max(0, elapsed - 0.16), clock.dipAt(pNow))), aspect);
      if (proj) wispPrev = [proj[0], proj[1]];
    }
    if (leaveState && !calm && !reduced) {
      reveal = clamp01((now - leaveState.start) / (REVEAL_SECONDS * 1000));
      const g = ease(clamp01(reveal / 0.48)), gp = ease(clamp01(Math.max(0, reveal - 0.055) / 0.48));
      const [u0, v0, s0] = leaveState.fromScreen, [ut, vt] = leaveState.target;
      wispScreen = [u0 + (ut - u0) * g, v0 + (vt - v0) * g - Math.sin(g * Math.PI) * 0.022, s0 + (0.019 - s0) * g];
      wispPrev = [u0 + (ut - u0) * gp, v0 + (vt - v0) * gp - Math.sin(gp * Math.PI) * 0.022];
      wispTarget = [ut, vt];
      const [e0, y0, n0] = leaveState.fromWorld, [et, yt, nt] = leaveState.targetWorld;
      wispPos = [e0 + (et - e0) * g, y0 + (yt - y0) * g, n0 + (nt - n0) * g];
    }
    const times = clock.milestoneTimes(), rings = new Array(LAMPS.length).fill(null), wakes = new Array(LAMPS.length).fill(null);
    if (!calm) for (let i = 0; i < LAMPS.length; i++) {
      if (times[i] < 0 || !ringWorld[i]) continue;
      const [east, north] = ringWorld[i], age = reduced ? 3.5 : Math.max(0, (now - times[i]) * 0.001);
      rings[i] = [east, north, reduced ? -1 : age];
      const proj = projectWorld(scene.view, [east, 0.07 + (reduced ? 0 : 0.045 * Math.sin(elapsed * 1.3 + i * 1.9)), north], aspect);
      if (proj) wakes[i] = [proj[0], proj[1], reduced ? 0.9 : smoothstep(0, 0.4, age) * (0.82 + 0.18 * Math.sin(elapsed * 1.8 + i * 1.9))];
    }
    return { time: elapsed, reveal, weather: scene.weather, wispPos, wispScreen, wispPrev, wispTarget, wispDip: dip, rings, wakes };
  };

  const currentBlend = (now) => {
    if (fadeFrom < 0) return 1;
    const t = Math.min(1, (now - fadeFrom) / 1000);
    if (t >= 1) { fadeFrom = -1; painter?.settle(); return 1; }
    return ease(t);
  };
  const draw = (blend = null, now = performance.now(), calm = false) => {
    if (!painter) return;
    painter.draw(scene.view, ...size(), blend ?? currentBlend(now), buildFrame(now, calm));
    lastDraw = now;
    forceDraw = false;
  };
  const schedule = () => {
    if (!animFrame && painter && !reduced && state !== "gone" && state !== "failed") animFrame = view.requestAnimationFrame(tick);
  };
  const tick = () => {
    animFrame = 0;
    if (!painter || state === "gone" || state === "failed") return;
    const now = performance.now(), blend = currentBlend(now);
    let busy = fadeFrom >= 0;
    if (tween) {
      const t = Math.min(1, (now - tween.start) / (tween.seconds * 1000)), k = ease(t);
      scene.view = { azimuth: tween.from.azimuth + (tween.to.azimuth - tween.from.azimuth) * k, pitch: tween.from.pitch + (tween.to.pitch - tween.from.pitch) * k };
      if (t < 1) busy = true; else tween = null;
    }
    if (forceDraw || now - lastDraw >= FRAME_MS) draw(blend, now);
    if (!reduced || busy) schedule();
  };
  const setView = (next, seconds) => {
    const to = { azimuth: next.azimuth, pitch: next.pitch };
    if (Math.abs(to.pitch - scene.view.pitch) < 1e-4 && Math.abs(to.azimuth - scene.view.azimuth) < 1e-4) return;
    if (reduced || !painter || seconds <= 0) { scene.view = to; tween = null; draw(); return; }
    tween = { from: { ...scene.view }, to, start: performance.now(), seconds };
    forceDraw = true;
    schedule();
  };

  // Fallback CSS wisp (only visible when WebGL2 is unavailable).
  const SETTLE = "cubic-bezier(0.45, 0.05, 0.3, 1)", DRIFT_EASE = "cubic-bezier(0.1, 0.62, 0.22, 1)", HOP = 0.7;
  const at = ([x, y]) => `translate3d(${(x * 100).toFixed(2)}vw, ${(y * 100).toFixed(2)}vh, 0)`;
  const moveWisp = (point, seconds, easing = SETTLE, via = null) => {
    if (!wisp || painter) return;
    const [x, y] = point;
    const from = !reduced && typeof wisp.animate === "function" ? view.getComputedStyle?.(wisp).transform : null;
    const flying = Boolean(from && from !== "none");
    flight?.cancel(); flight = null;
    wisp.style.setProperty("--move", `${reduced || flying ? 0 : seconds}s`);
    wisp.style.setProperty("--ease", easing);
    wisp.style.setProperty("--x", `${(x * 100).toFixed(2)}vw`);
    wisp.style.setProperty("--y", `${(y * 100).toFixed(2)}vh`);
    if (!flying) return;
    const frames = via ? [{ transform: from, easing: SETTLE }, { transform: at(via), offset: HOP / (HOP + seconds), easing }, { transform: at(point) }] : [{ transform: from, easing }, { transform: at(point) }];
    flight = wisp.animate(frames, { duration: (seconds + (via ? HOP : 0)) * 1000, fill: "both" });
  };
  const placeWisp = () => {
    const h = horizonAt(tween?.to ?? scene.view);
    root.style.setProperty("--h", h.toFixed(4));
    if (painter) return;
    const on = (p) => [0.5, h + (1 - h) * wayAt(p)];
    const drift = reduced || !stage ? null : driftAfter(stage);
    const via = drift && LAMPS.includes(stage) && performance.now() - reachedAt < HOP * 1000 ? on(STAGES[stage]) : null;
    if (drift) moveWisp(on(drift.to), drift.seconds, DRIFT_EASE, via);
    else moveWisp(on(progress), 2.4);
  };
  const light = () => lamps.forEach((lamp, k) => STAGES[LAMPS[k]] <= progress + 1e-6 && (lamp.dataset.lit = ""));

  const paint = () => {
    const { celestial, weather } = scene;
    const next = [...celestial.sun.map((x) => x.toFixed(3)), ...celestial.moon.map((x) => x.toFixed(2)), ...["cover", "low", "mid", "rain"].map((w) => (weather?.[w] ?? 0).toFixed(2))].join();
    const first = !table;
    if (next !== key) {
      key = next;
      table = skyTable(celestial, weather);
      if (first && canvas) try { painter = createPainter(canvas); } catch (e) { console.warn("loading veil:", e); painter = null; }
      painter?.set(table, !first && !reduced);
      if (painter && !first && !reduced) { fadeFrom = performance.now(); forceDraw = true; schedule(); }
      else { forceDraw = true; draw(); }
    } else { forceDraw = true; draw(); }
    const gradient = cssSky(table, tween?.to ?? scene.view, view.innerWidth / Math.max(1, view.innerHeight));
    if (first && painter) timers.push(setTimeout(() => state === "loading" && (root.style.backgroundImage = gradient), 900));
    else if (!(first && painter) && state === "loading") root.style.backgroundImage = gradient;
    if (first) {
      if (painter) root.dataset.painted = ""; else root.dataset.fallback = "";
      view.performance?.mark?.("loading:painted");
      placeWisp();
      schedule();
    }
  };
  const safePaint = () => { try { paint(); } catch (e) { console.warn("loading veil:", e); } };
  view.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (state === "loading") { safePaint(); placeWisp(); } }, 100);
  }, { signal: events.signal });
  safePaint();

  const setProgress = (value) => {
    const changed = value !== progress;
    progress = value;
    root.style.setProperty("--glow", progress.toFixed(3));
    light();
    if (table && state === "loading") { placeWisp(); if (changed && painter && reduced) draw(); }
  };
  setProgress(0.04);

  const recordMilestone = (name, now) => {
    const newlyLit = clock.mark(name, now), elapsed = reduced ? STILL_TIME : (now - startTime) * 0.001;
    for (const idx of newlyLit) {
      const world = localToWorld(scene.view, wispLocalAt(STAGES[LAMPS[idx]] ?? progress, elapsed, 0));
      ringWorld[idx] = [world[0], world[2]];
    }
    if (newlyLit.length && painter && !reduced) { forceDraw = true; schedule(); }
  };
  const stop = () => {
    events.abort(); clearTimeout(resizeTimer);
    view.cancelAnimationFrame?.(animFrame); view.cancelAnimationFrame?.(pullFrame);
    animFrame = 0; pullFrame = 0;
    flight?.cancel(); flight = null;
    timers.forEach(clearTimeout); timers.length = 0;
    delete body?.dataset.focus; body?.style?.removeProperty?.("--horizon");
    painter?.dispose(); painter = null;
  };
  const finish = (seconds) => {
    events.abort();
    timers.push(setTimeout(() => { state = "gone"; stop(); root.hidden = true; root.dataset.state = "gone"; }, seconds * 1000));
  };

  if (params.has("perf"))
    view.__veil = {
      show(v) {
        scene.view = { azimuth: v.azimuth, pitch: v.pitch };
        root.hidden = false; delete root.dataset.state;
        painter?.dispose();
        const fresh = canvas.cloneNode();
        root.querySelector("canvas").replaceWith(fresh);
        painter = createPainter(fresh);
        painter.set(skyTable(scene.celestial, scene.weather));
        root.dataset.painted = "";
        draw(1, performance.now(), true);
        return true;
      },
      hide() { root.hidden = true; painter?.dispose(); painter = null; return true; },
      scene: () => scene,
    };

  return {
    progress(name) {
      if (state !== "loading") return;
      const now = performance.now(), next = progressAt(name, progress);
      if (next > progress) { stage = name; reachedAt = now; recordMilestone(name, now); }
      setProgress(next); stamp();
      view.performance?.mark?.(`loading:${name}`);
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
      const now = performance.now();
      stage = "ready"; reachedAt = now; recordMilestone("ready", now); setProgress(1); stamp(); state = "arriving";
      view.performance?.mark?.("loading:ready", { detail: { pitch: camera?.pitch ?? null, veilPitch: (tween?.to ?? scene.view).pitch } });
      if (camera) setView(camera, 0.3);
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
        if (complete && landDone) { warmAt ??= tNow; ready = (settled ? settled() : after-- <= 0) || tNow - warmAt > 650; }
        if (ready || tNow - started > 8000) {
          if (fence) land.deleteSync(fence);
          view.performance?.mark?.("loading:shown");
          leave(camera, cat);
          onShown?.();
          return;
        }
        pullFrame = view.requestAnimationFrame(wait);
      };
      wait();
    },
    fail() {
      if (state !== "loading" && state !== "arriving") return;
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
    if (root.dataset.painted !== undefined) root.style.backgroundImage = "none";
    if (body) { body.style?.setProperty("--horizon", `${(horizonAt(scene.view) * 100).toFixed(2)}%`); body.dataset.focus = "soft"; void body.offsetWidth; }
    root.dataset.state = "leaving";
    pullFrame = view.requestAnimationFrame(() => { if (body && state === "leaving") body.dataset.focus = "pull"; });
    const aspect = view.innerWidth / Math.max(1, view.innerHeight);
    const rise = camera && cat ? project(camera, wispRise(cat), aspect) : null;
    const validRise = rise && rise[0] > 0.04 && rise[0] < 0.96 && rise[1] > 0.04 && rise[1] < 0.96 ? rise : null;
    if (painter) {
      const now = performance.now(), cur = buildFrame(now), h = horizonAt(scene.view);
      const target = validRise ?? [0.5, h + (1 - h) * 0.42];
      leaveState = { start: now, fromScreen: cur.wispScreen, fromWorld: cur.wispPos, target, targetWorld: screenToSeaWorld(scene.view, target, aspect, 0.25) };
      forceDraw = true; draw(null, now); schedule();
    } else if (validRise) moveWisp(validRise, 1.3);
    finish(1.6);
  }
}

const INVITED_KEY = "skycope.invited";
export function invite({ doc = globalThis.document, view = doc?.defaultView, storage = safeStorage(), delay = 1300 } = {}) {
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
