// joined.html: the joined frame (island core + new sea) in the browser, to
// walk around and flag faults. Not for players; the live game is unchanged.
//
// You are the cat, as in the game: WASD or arrows walk it (camera-relative),
// Shift runs, Space jumps, on land and swimming; drag turns the game's
// follow camera round it, the wheel draws it in or out (walker.js, as the
// live game drives it). F: a free camera instead (WASD flies it on the
// ground height, floating at sea level over water; the cat waits), F again
// back to the cat. 1-6 the six views (the cat goes there), P half/quarter/
// full pixels, H hides the text. The line at the bottom (frame ms,
// position, view) is there so a screenshot says where it was taken.
//
// window.joined: setView, setPart, setPixelShare, render, bench(n), sync:
// the benchmark path (fixed views, time moving), separate from walking.
import * as vg from "vgpu";
import { createJoinedFrame, VIEW_ORDER, PART_NAMES } from "./frame.js";
import { loadJoinedShaders } from "./shaders-browser.js";
import { createStarAtlas, createStarCatalog } from "../stars.js";
import { renderSizes, baseSettings } from "../quality.js";
import { groundHeight, shoreDistance } from "../terrain.js";
import { buildCameraMatrices } from "../core/cameras.js";
import { SWIM_LIMIT } from "../walker.js";

const params = new URLSearchParams(location.search);
// Main draws from bundles in every browser (since the bin slot moved into
// firstVertex Safari draws them right); the sun's draws are issued directly
// (src/core/renderer.js). `?draws=direct`, `?shadowDraws=bundle` override.
const canvas = document.getElementById("joined-canvas");
const hud = document.getElementById("hud");
const line = document.getElementById("line");
if (params.get("hud") === "0") hud.hidden = true;

const EYE_HEIGHT = 1.6; // metres over the ground or the sea
const WALK = 3.0;       // m/s; Shift x4

// As the live game sizes its picture (src/quality.js, desktop budget).
function outputSize() {
  const dpr = window.devicePixelRatio || 1;
  const sizes = renderSizes(
    { unified: false, width: window.innerWidth, height: window.innerHeight, dpr, light: false },
    baseSettings({ light: false, dpr }),
  );
  return sizes.land;
}

async function boot() {
  line.textContent = "starting WebGPU...";
  const gpu = await vg.init({ powerPreference: "low-power" });
  const device = gpu.gpu;
  const format = navigator.gpu.getPreferredCanvasFormat();
  const output = outputSize();
  canvas.width = output[0];
  canvas.height = output[1];
  const ctx = canvas.getContext("webgpu");
  ctx.configure({ device, format, alphaMode: "opaque" });
  const errors = [];
  gpu.onError((e) => errors.push(String(e?.message ?? e)));

  line.textContent = "building the island...";
  await new Promise((r) => setTimeout(r, 0));
  const stars = { atlas: createStarAtlas(device).createView(), catalog: createStarCatalog(device).createView() };
  const share = Number(params.get("px")) > 0 ? Number(params.get("px")) : 0.5;
  const directDraws = params.get("draws") === "direct";
  const jf = createJoinedFrame(vg, gpu, {
    shaders: loadJoinedShaders(), stars, output, canvasFormat: format, pixelShare: share,
    seed: Number(params.get("seed")) || 1847, directDraws,
    // Shrubs from the grown shoot atlas (shrub-shoots.js), one family a
    // bush; ?shoots=old for live's shootMap.
    forms: { grownShoots: params.get("shoots") !== "old", pincushions: params.get("pincushions") === "on", nearShoots: params.get("nearshoots") === "on" },
    // magic: ?magic=all or a list wakes gifts at load; ?story=0: no fallen star.
    magic: { force: (params.get("magic") ?? "").split(",").filter(Boolean), story: params.get("story") !== "0" },
    // Sun shadow draws on their own: ?shadowDraws=bundle|direct (default: as ?draws).
    shadowDirectDraws: params.has("shadowDraws") ? params.get("shadowDraws") === "direct" : undefined,
  });
  // ?shadow=0: no sun shadow. ?shadowmap=1 (or M): both sun depth layers in
  // the corner, the one shading reads framed green. R: a sliced refresh.
  if (params.get("shadow") === "0") jf.setPart("shadows", false);
  // sky-events: ?sky=rainbow,lightning,... forces them, as live's ?perf&sky=.
  if (params.get("sky")) jf.setSkyEvents({ force: params.get("sky").split(",") });
  jf.shadowOverlay = params.get("shadowmap") === "1";
  // Bounced light (src/core/bounce.js): on unless ?bounce=0; built in a
  // worker after the page opens, then faded in over a second.
  jf.bounce = params.get("bounce") !== "0";
  // Depth of field: only with ?blur=on.
  jf.blur = params.get("blur") === "on";
  // Resolve switches for flicker hunts: ?sharpen=0..1, ?landcap=frames, ?seacap=frames, ?clipcut=, ?histtaps=1|5, ?film=0 (tone without film saturation).
  const resolveParams = { sharpen: "sharpen", landCap: "landcap", seaCap: "seacap", clipCut: "clipcut", film: "film" };
  for (const [key, name] of Object.entries(resolveParams)) if (params.has(name)) jf.setResolve({ [key]: Number(params.get(name)) });
  if (params.has("histtaps")) jf.resolveHistoryTaps = params.get("histtaps");
  // Exposure meter share (meter.js): ?meter=0 is the fixed eye.
  if (params.has("meter")) jf.meter = Number(params.get("meter"));
  const drawsLabel = `draws ${directDraws ? "direct" : "bundle"}, sun ${params.get("shadowDraws") ?? "direct"}`;
  const startView = VIEW_ORDER.includes(params.get("view")) ? params.get("view") : "seaback";

  // ---- The cat (the game's walker) or a free camera (F) ---------------
  // The walker owns the cat: the frame steps it, and its follow camera
  // frames it (src/joined/actors-cat.js). ?cat=0 starts on the free camera.
  const cam = { eye: [0, 0, 0], azimuth: 0, pitch: 0, free: params.get("cat") === "0" || !jf.catActor };
  const walker = jf.catActor?.walker;
  jf.driven = !!jf.catActor;
  let jump = false;
  function takeView(name) {
    jf.setView(name);
    const v = jf.views[name];
    cam.eye = v.eye.slice();
    cam.azimuth = v.azimuth;
    cam.pitch = v.pitch;
    cam.moved = false;
    if (cam.free) jf.setFreeCamera(cam);
  }
  function setFree(on) {
    cam.free = on;
    if (on) {
      const c = jf.camera; // the picture on screen
      cam.eye = c.eye.slice();
      cam.azimuth = c.azimuth;
      cam.pitch = c.pitch;
      jf.setFreeCamera(cam);
    } else jf.setFreeCamera(null);
  }
  takeView(startView);
  // ?at=x,y,z,azimuth,pitch: start on the free camera there (a link to a
  // place, e.g. a pincushion cushion for a picture).
  const at = (params.get("at") ?? "").split(",").map(Number);
  if (at.length === 5 && at.every(Number.isFinite)) {
    cam.free = true;
    cam.eye = at.slice(0, 3);
    cam.azimuth = at[3];
    cam.pitch = at[4];
    cam.cat = at.slice(0, 3); // (the sun's shadow window follows it)
    jf.setFreeCamera(cam);
  }

  const KINDLE = ["home", "fireflies", "tideglow", "lamp", "seafolk", "boat", "stars"];
  let kindle = -1;
  const keys = new Set();
  window.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey) return;
    const k = e.key.toLowerCase();
    if (k >= "1" && k <= "6") { takeView(VIEW_ORDER[Number(k) - 1]); return; }
    if (k === "h") { hud.hidden = !hud.hidden; return; }
    // P: half -> quarter -> full pixels.
    if (k === "p") { jf.setPixelShare(jf.pixelShare === 0.5 ? 0.25 : jf.pixelShare === 0.25 ? 1 : 0.5); return; }
    if (k === "m") { jf.shadowOverlay = !jf.shadowOverlay; return; }
    if (k === "r") { jf.requestShadowRefresh(); return; }
    if (k === "f" && walker) { setFree(!cam.free); return; }
    // K: kindle the next gift at its keepsake (QA; the story does it in play).
    if (k === "k" && jf.magicLife) { kindle = (kindle + 1) % KINDLE.length; jf.magicLife.wakeNow(KINDLE[kindle]); return; }
    if (e.code === "Space") { if (!e.repeat) jump = true; e.preventDefault(); return; }
    keys.add(e.code);
    if (e.code.startsWith("Arrow")) e.preventDefault();
  });
  window.addEventListener("keyup", (e) => keys.delete(e.code));
  window.addEventListener("blur", () => keys.clear());
  let drag = null;
  let press = null;
  canvas.addEventListener("pointerdown", (e) => { drag = [e.clientX, e.clientY]; press = { x: e.clientX, y: e.clientY, t: performance.now() }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener("pointerup", (e) => {
    drag = null;
    // A tap, as live's (src/main.js): aboard, sail there; else walk or swim there.
    if (press && !cam.free && walker && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 8 && performance.now() - press.t < 400) tap(e.clientX, e.clientY);
    press = null;
  });
  function tap(clientX, clientY) {
    const r = canvas.getBoundingClientRect();
    const m = buildCameraMatrices(jf.camera, canvas.width, canvas.height).invViewProjUnjittered;
    const nx = ((clientX - r.left) / r.width) * 2 - 1, ny = 1 - ((clientY - r.top) / r.height) * 2;
    const un = (z) => {
      const x = m[0] * nx + m[4] * ny + m[8] * z + m[12], y = m[1] * nx + m[5] * ny + m[9] * z + m[13];
      const zz = m[2] * nx + m[6] * ny + m[10] * z + m[14], w = m[3] * nx + m[7] * ny + m[11] * z + m[15];
      return [x / w, y / w, zz / w];
    };
    // Reverse-Z: 1 is the near plane.
    const o = un(1), f = un(0.5);
    const d = [f[0] - o[0], f[1] - o[1], f[2] - o[2]];
    const dl = Math.hypot(...d) || 1;
    d[0] /= dl; d[1] /= dl; d[2] /= dl;
    const aboard = jf.boatLife?.aboard;
    let prev = 0;
    for (let t = 0.3; t < 90; t += Math.max(0.05, t * 0.02)) {
      const x = o[0] + d[0] * t, y = o[1] + d[1] * t, z = o[2] + d[2] * t;
      if (aboard && y < 0.3) { jf.boatLife.ride.sailTo(x, z); return; }
      if (y < 0 && shoreDistance(x, z) < 0) {
        if (shoreDistance(x, z) > -SWIM_LIMIT + 1) walker.walkTo(x, z);
        return;
      }
      if (y < walker.surface(x, z)) {
        let lo = prev, hi = t;
        for (let i = 0; i < 8; i++) {
          const mid = (lo + hi) / 2;
          if (o[1] + d[1] * mid < walker.surface(o[0] + d[0] * mid, o[2] + d[2] * mid)) hi = mid; else lo = mid;
        }
        const hx = o[0] + d[0] * hi, hz = o[2] + d[2] * hi;
        if (aboard) jf.boatLife.ride.sailTo(hx, hz);
        else walker.walkTo(hx, hz);
        return;
      }
      if (y < -1) break;
      prev = t;
    }
  }
  canvas.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dx = e.clientX - drag[0];
    const dy = e.clientY - drag[1];
    drag = [e.clientX, e.clientY];
    if (!cam.free) { walker.orbit(-dx * 0.006, dy * 0.004); return; } // as the live game (src/main.js)
    cam.azimuth += dx * 0.004;
    cam.pitch = Math.max(-1.3, Math.min(1.3, cam.pitch - dy * 0.004));
    cam.moved = true;
  });
  canvas.addEventListener("wheel", (e) => {
    if (!cam.free) walker.zoom(Math.exp(e.deltaY * 0.0012));
    e.preventDefault();
  }, { passive: false });

  function move(dt) {
    const f = (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0) - (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0);
    const s = (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0) - (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0);
    const shift = keys.has("ShiftLeft") || keys.has("ShiftRight");
    if (!cam.free) {
      // The cat: input as walker.update takes it; the frame steps the walker.
      jf.catInput = { move: [s, f], run: shift, jump };
      jump = false;
      return;
    }
    jf.catInput = { move: [0, 0], run: false, jump: false };
    jump = false;
    if (f || s) {
      const speed = WALK * (shift ? 4 : 1) * dt;
      const h = cam.azimuth + Math.PI / 4; // the heading in coast x, z
      cam.eye[0] += (Math.sin(h) * f + Math.cos(h) * s) * speed;
      cam.eye[2] += (Math.cos(h) * f - Math.sin(h) * s) * speed;
      cam.moved = true;
    }
    if (cam.moved) {
      // Walk on the ground; over water, float at sea level.
      const ground = Math.max(groundHeight(cam.eye[0], cam.eye[2]), 0);
      cam.eye[1] = ground + EYE_HEIGHT;
      jf.setFreeCamera({ eye: cam.eye, azimuth: cam.azimuth, pitch: cam.pitch, cat: [cam.eye[0], ground, cam.eye[2]] });
      cam.moved = false;
    }
  }

  // ---- Loop ------------------------------------------------------------
  let benching = false;
  let last = performance.now();
  let frameMs = 16.7;
  let cpuMs = 0;
  let lineAt = 0;
  function loop(now) {
    requestAnimationFrame(loop);
    if (benching) return;
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    frameMs = frameMs * 0.9 + (now - last) * 0.1;
    last = now;
    move(dt);
    const t0 = performance.now();
    jf.render(dt, { targetView: ctx.getCurrentTexture().createView() });
    cpuMs = cpuMs * 0.9 + (performance.now() - t0) * 0.1;
    if (now - lineAt > 250) {
      lineAt = now;
      const c = jf.camera;
      line.textContent =
        `${jf.viewName}${cam.free ? " (free camera)" : ""}${walker ? ` · cat ${walker.cat.x.toFixed(1)}, ${walker.cat.z.toFixed(1)}${walker.cat.swim > 0.5 ? " swimming" : ""}` : ""} · x ${c.eye[0].toFixed(1)} y ${c.eye[1].toFixed(1)} z ${c.eye[2].toFixed(1)}` +
        ` · az ${(c.azimuth * 180 / Math.PI).toFixed(0)}° pitch ${(c.pitch * 180 / Math.PI).toFixed(0)}°` +
        ` · frame ${frameMs.toFixed(1)} ms (cpu ${cpuMs.toFixed(1)}) · ${jf.inner.join("x")} -> ${output.join("x")}` +
        ` · t ${jf.time.toFixed(1)} · ${drawsLabel}${jf.parts.shadows ? "" : " (off)"}` +
        ` · sun layer ${jf.shadowInfo.layer ?? "-"}${jf.shadowInfo.drawing !== null ? ` drawing ${jf.shadowInfo.drawing}` : ""}` +
        `${errors.length ? ` · ${errors.length} GPU errors: ${errors[0].slice(0, 80)}` : ""}`;
    }
  }
  requestAnimationFrame(loop);

  // Colour tuning: ?tune=1 opens it, T toggles it. Not loaded otherwise.
  if (params.has("tune")) {
    const { createTunePanel } = await import("./tune-panel.js");
    createTunePanel({ jf, params, takeView, views: jf.views, hud });
  } else {
    window.addEventListener("keydown", async (e) => {
      if (e.key.toLowerCase() !== "t" || e.metaKey || e.ctrlKey || window.__tunePanel) return;
      window.__tunePanel = true;
      const { createTunePanel } = await import("./tune-panel.js");
      createTunePanel({ jf, params: new URLSearchParams("tune=1"), takeView, views: jf.views, hud });
    });
  }

  // ---- Benchmark API (fixed views, time moving) -------------------------
  window.joined = {
    views: VIEW_ORDER.slice(),
    parts: PART_NAMES.slice(),
    errors,
    get state() { return { view: jf.viewName, parts: jf.parts, share: jf.pixelShare, inner: jf.inner, output, time: jf.time, camera: jf.camera }; },
    setView: (n) => takeView(n),
    setPart: (n, on) => jf.setPart(n, on),
    setPixelShare: (s) => jf.setPixelShare(s),
    async sync() { await device.queue.onSubmittedWorkDone(); },
    // n frames with dt = 1/60 on the view's fixed camera, drained.
    async bench(n = 24, { view = null, warm = 8 } = {}) {
      benching = true;
      const driven = jf.driven;
      jf.driven = false; // the fixed views' cats
      try {
        if (view) jf.setView(view);
        else jf.setFreeCamera(null);
        const tv = () => ctx.getCurrentTexture().createView();
        for (let i = 0; i < warm; i++) jf.render(1 / 60, { targetView: tv() });
        await device.queue.onSubmittedWorkDone();
        const t0 = performance.now();
        for (let i = 0; i < n; i++) jf.render(1 / 60, { targetView: tv() });
        const cpu = performance.now() - t0;
        await device.queue.onSubmittedWorkDone();
        return { view: jf.viewName, share: jf.pixelShare, frames: n, wallMs: (performance.now() - t0) / n, cpuMs: cpu / n };
      } finally {
        jf.driven = driven;
        benching = false;
      }
    },
  };
}

boot().catch((err) => {
  line.textContent = `failed: ${err?.message ?? err}`;
  console.error(err);
});
