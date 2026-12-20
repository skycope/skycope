// Standalone entry point for core.html: builds the real island for any seed,
// runs the GPU-driven visibility-buffer core, exposes window.core benchmark
// harness, and renders a lightweight HUD with camera & stage switches.
import { init } from "vgpu";
import { renderSizes, baseSettings } from "../quality.js";
import { buildIslandCoreData } from "./pack.js";
import { evaluateLighting, shelterFromOpen } from "./lighting.js";
import { createCameras } from "./cameras.js";
import { loadBrowserShaders } from "./shaders-browser.js";
import { createCoreRenderer, DEFAULT_SWITCHES, defaultMotionState } from "./renderer.js";

const CAMERA_ORDER = ["forest", "storm", "shore", "seaback"];
const DEBUG_MODES = ["color", "depth", "visId", "motion", "material"];
const PIXEL_SCALES = [1.0, 0.5, 0.02];

const params = new URLSearchParams(location.search);
const initialSeed = Number(params.get("seed")) || 1847;
const initialCam = CAMERA_ORDER.includes(params.get("cam")) ? params.get("cam") : "forest";
const initialPx = params.has("px") ? Math.max(0.005, Math.min(2, Number(params.get("px")) || 1)) : 1;
const explicitW = params.has("w") ? Number(params.get("w")) : null;
const explicitH = params.has("h") ? Number(params.get("h")) : null;
const startPaused = params.get("paused") === "1";
const showHudInit = params.get("hud") !== "0";
const halfSize = params.get("half") === "1";

const canvas = document.getElementById("core-canvas");
const hudEl = document.getElementById("hud");
const statusEl = document.getElementById("status");
const timingsEl = document.getElementById("timings");
const countsEl = document.getElementById("counts");
const camButtonsEl = document.getElementById("cam-buttons");
const switchesEl = document.getElementById("switches");

if (!showHudInit && hudEl) hudEl.hidden = true;

function computeBaseLandSize() {
  const sizes = renderSizes(
    {
      unified: false,
      width: window.innerWidth || 1440,
      height: window.innerHeight || 900,
      dpr: window.devicePixelRatio || 1,
      light: false,
    },
    baseSettings(false),
  );
  return sizes.land;
}

async function boot() {
  const setStatus = (msg) => {
    if (statusEl) statusEl.textContent = msg;
  };
  setStatus("Initializing WebGPU…");

  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "low-power" }).catch(() => null);
  if (!adapter) {
    setStatus("WebGPU adapter unavailable in this browser.");
    throw new Error("WebGPU adapter unavailable");
  }
  const hasTimestamp = adapter.features.has("timestamp-query");
  const gpu = await init({
    powerPreference: "low-power",
    ...(hasTimestamp ? { requiredFeatures: ["timestamp-query"] } : {}),
  });
  const device = gpu.gpu;
  const presentationFormat = navigator.gpu.getPreferredCanvasFormat();
  const ctx = canvas.getContext("webgpu");
  ctx.configure({ device, format: presentationFormat, alphaMode: "opaque" });

  const shaders = loadBrowserShaders();

  const state = {
    seed: initialSeed,
    packed: null,
    cameras: null,
    renderer: null,
    cameraName: initialCam,
    lighting: null,
    pixelScale: initialPx,
    explicitSize: explicitW && explicitH ? [explicitW, explicitH] : null,
    baseHeight: 1101,
    lodScaleOverride: null,
    switches: { ...DEFAULT_SWITCHES },
    debugMode: 0,
    paused: startPaused,
    simTime: 0,
    gustTravel: 0,
    motion: defaultMotionState(),
    lastStats: null,
    rafId: 0,
    lastRafMs: 0,
    hudTimer: 0,
    disposed: false,
  };

  function applyResolution() {
    const [baseW, baseH] = state.explicitSize ?? computeBaseLandSize();
    state.baseHeight = baseH;
    const scale = Math.sqrt(state.pixelScale);
    const w = state.explicitSize ? baseW : Math.max(16, Math.round(baseW * scale));
    const h = state.explicitSize ? baseH : Math.max(16, Math.round(baseH * scale));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    state.renderer.resize(w, h);
    state.renderer.resetHistory();
  }

  function loadSeed(seed) {
    setStatus(`Generating island seed ${seed}…`);
    state.renderer?.dispose();
    state.seed = seed;
    state.packed = buildIslandCoreData(seed);
    state.cameras = createCameras(state.packed.obstacles);
    state.renderer = createCoreRenderer(device, state.packed, shaders, {
      presentationFormat,
      halfSize,
      passTimers: params.get("timers") !== "0",
    });
    applyResolution();
    setCamera(state.cameraName);
    setStatus(
      `seed ${seed} · build ${Math.round(state.packed.buildTimingMs.totalMs)} ms · ${state.packed.counts.totalInstances.toLocaleString()} inst · ${state.packed.geoCount} geos · ${hasTimestamp ? "GPU timestamps ON" : "no timestamp-query"}`,
    );
  }

  function refreshLighting() {
    const cam = state.cameras[state.cameraName];
    const open = state.packed.skyVisible ? state.packed.skyVisible(cam.cat[0], cam.cat[2]) : 1;
    const shelter = state.switches.shelter ? shelterFromOpen(open) : 0;
    state.lighting = evaluateLighting({ minutes: cam.minutes, weatherName: cam.weather, shelter, seed: state.seed });
    state.motion.breezeStrength = state.lighting.breezeStrength;
    state.motion.breezeDir = state.lighting.breezeDir.slice();
  }

  function setCamera(name) {
    if (!state.cameras[name]) throw new Error(`Unknown camera: ${name} (expected ${CAMERA_ORDER.join(", ")})`);
    state.cameraName = name;
    refreshLighting();
    state.renderer.resetHistory();
    state.renderer.timer.clear();
    syncHudControls();
    if (state.paused) renderOne(0);
  }

  function advanceMotion(dt) {
    state.simTime += dt;
    const bStr = state.lighting.breezeStrength;
    state.gustTravel += dt * (2 + bStr * 3);
    state.motion.breezeStrength = bStr;
    state.motion.breezeTime = state.simTime;
    state.motion.gustTravel = state.gustTravel;
    state.motion.breezeDir = state.lighting.breezeDir;
    state.motion.windOn = state.switches.wind ? 1 : 0;
  }

  function renderOne(dt = 1 / 60, targetOverride = null) {
    advanceMotion(dt);
    const targetView = targetOverride ?? (state.switches.present ? ctx.getCurrentTexture().createView() : null);
    state.renderer.render({
      camera: state.cameras[state.cameraName],
      lighting: state.lighting,
      motion: state.motion,
      switches: state.switches,
      debugMode: state.debugMode,
      lodScale: state.lodScaleOverride,
      lodReferenceHeight: state.baseHeight,
      targetView,
    });
  }

  function step(n = 1, dt = 1 / 60) {
    const t0 = performance.now();
    for (let i = 0; i < n; i++) renderOne(dt);
    return performance.now() - t0;
  }

  async function sync() {
    await state.renderer.sync();
  }

  async function bench(k = 16, warmup = 4) {
    const wasPaused = state.paused;
    state.paused = true;
    step(warmup);
    await sync();
    state.renderer.timer.clear();
    const t0 = performance.now();
    const cpuTotal = step(k);
    await sync();
    const wholeTotal = performance.now() - t0;
    const timings = state.renderer.timer.summary();
    const stats = await state.renderer.readStats();
    state.lastStats = stats;
    updateHudText(timings, stats);
    if (!wasPaused) state.paused = false;
    return {
      camera: state.cameraName,
      seed: state.seed,
      size: [state.renderer.width, state.renderer.height],
      pixelScale: state.pixelScale,
      frames: k,
      wholeMs: Math.round((wholeTotal / k) * 1000) / 1000,
      cpuMs: Math.round((cpuTotal / k) * 1000) / 1000,
      timings,
      stats,
    };
  }

  // ---- Interactive HUD -----------------------------------------------------
  const HUD_SWITCHES = [
    "frustum", "lod", "occlusion", "wind", "ditherSplit",
    "visOccluders", "visMain", "classify", "shade",
    "sun", "skySH", "leafTrans", "fog", "shadowHook", "motion", "jitter",
    "groundSurface", "groundMicro", "groundScrub", "groundSwash",
    "rockSurface", "barkSurface", "contact", "surfaceNormals",
    "leafSparkle", "pbrIbl", "shelter",
  ];

  function buildHud() {
    if (!camButtonsEl || !switchesEl) return;
    camButtonsEl.innerHTML = "";
    for (let i = 0; i < CAMERA_ORDER.length; i++) {
      const name = CAMERA_ORDER[i];
      const btn = document.createElement("button");
      btn.textContent = `${i + 1} ${name}`;
      btn.dataset.cam = name;
      btn.addEventListener("click", () => setCamera(name));
      camButtonsEl.appendChild(btn);
    }
    switchesEl.innerHTML = "";
    for (const key of HUD_SWITCHES) {
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = Boolean(state.switches[key]);
      input.dataset.sw = key;
      input.addEventListener("change", () => {
        state.switches[key] = input.checked;
        if (key === "shelter") refreshLighting();
        state.renderer.timer.clear();
        if (state.paused) renderOne(0);
      });
      label.append(input, " ", key);
      switchesEl.appendChild(label);
    }
  }

  function syncHudControls() {
    if (!camButtonsEl || !switchesEl) return;
    for (const btn of camButtonsEl.querySelectorAll("button")) {
      btn.classList.toggle("active", btn.dataset.cam === state.cameraName);
    }
    for (const input of switchesEl.querySelectorAll("input")) {
      input.checked = Boolean(state.switches[input.dataset.sw]);
    }
  }

  function updateHudText(t, s) {
    if (!timingsEl || !countsEl || hudEl?.hidden) return;
    const p = t.p50;
    const fmt = (v) => (v === undefined ? "-" : v.toFixed(2));
    timingsEl.textContent =
      `${state.cameraName} ${state.renderer.width}x${state.renderer.height} (px=${state.pixelScale}) view=${DEBUG_MODES[state.debugMode]}\n` +
      `CPU p50 ${fmt(t.cpuMs.p50)} ms | GPU p50 ${fmt(p.gpuTotal)} ms (cull ${fmt(p.cullTotal)} | vis ${fmt(p.visTotal)} | shade ${fmt(p.shadeTotal)} | present ${fmt(p.present)})\n` +
      `  cull: rst ${fmt(p.reset)} occ ${fmt(p.cullOccluders)} hiz ${fmt(p.hiz)} chk ${fmt(p.cullChunks)} inst ${fmt(p.cullInstances)}\n` +
      `  vis:  ph1 ${fmt(p.visOccluders)} ph2 ${fmt(p.visMain)} | cls ${fmt(p.classifyTiles)}\n` +
      `  shd:  sky ${fmt(p.shadeSky)} ter ${fmt(p.shadeTerrain)} rck ${fmt(p.shadeRock)} brk ${fmt(p.shadeBark)} fol ${fmt(p.shadeFoliage)}`;
    if (s) {
      countsEl.textContent =
        `Inst: total ${s.total.instances.toLocaleString()} -> frust ${s.afterFrustum.instances.toLocaleString()} -> lod ${s.afterLod.instances.toLocaleString()} -> hiz ${s.afterOcclusion.instances.toLocaleString()} ` +
        `(opq ${s.bins.opaqueInstances.toLocaleString()} dit ${s.bins.ditherInstances.toLocaleString()} [${s.bins.ditherSharePct}%] cut ${s.bins.cutoutInstances.toLocaleString()})\n` +
        `Tris: total ${s.total.trianglesWithTerrain.toLocaleString()} -> draw ${s.afterOcclusion.trianglesWithTerrain.toLocaleString()} ` +
        `(ter ${s.bins.terrainVisibleTriangles.toLocaleString()} + inst ${s.afterOcclusion.triangles.toLocaleString()})\n` +
        `Tiles (${s.tiles.totalScreenTiles}): sky ${s.tiles.sky} ter ${s.tiles.terrain} rck ${s.tiles.rock} brk ${s.tiles.bark} fol ${s.tiles.foliage}`;
    }
  }

  buildHud();
  loadSeed(initialSeed);

  // Keyboard shortcuts.
  window.addEventListener("keydown", (e) => {
    if (e.target && ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName)) return;
    const k = e.key.toLowerCase();
    if (k === "1") setCamera("forest");
    else if (k === "2") setCamera("storm");
    else if (k === "3") setCamera("shore");
    else if (k === "4") setCamera("seaback");
    else if (k === " ") { e.preventDefault(); state.paused = !state.paused; }
    else if (k === "v") { state.debugMode = (state.debugMode + 1) % DEBUG_MODES.length; if (state.paused) renderOne(0); }
    else if (k === "h" && hudEl) { hudEl.hidden = !hudEl.hidden; }
    else if (k === "o") { state.switches.occlusion = !state.switches.occlusion; syncHudControls(); state.renderer.timer.clear(); if (state.paused) renderOne(0); }
    else if (k === "f") { state.switches.frustum = !state.switches.frustum; syncHudControls(); state.renderer.timer.clear(); if (state.paused) renderOne(0); }
    else if (k === "l") { state.switches.lod = !state.switches.lod; syncHudControls(); state.renderer.timer.clear(); if (state.paused) renderOne(0); }
    else if (k === "w") { state.switches.wind = !state.switches.wind; syncHudControls(); state.renderer.timer.clear(); if (state.paused) renderOne(0); }
    else if (k === "d") { state.switches.ditherSplit = !state.switches.ditherSplit; syncHudControls(); state.renderer.timer.clear(); if (state.paused) renderOne(0); }
    else if (k === "p") {
      const idx = (PIXEL_SCALES.indexOf(state.pixelScale) + 1) % PIXEL_SCALES.length;
      api.setPixelScale(PIXEL_SCALES[idx]);
    }
  });

  window.addEventListener("resize", () => {
    if (!state.explicitSize) {
      applyResolution();
      if (state.paused) renderOne(0);
    }
  });

  // Expose full benchmark & inspection API on window.core.
  const api = {
    cameras: CAMERA_ORDER.slice(),
    get camera() { return state.cameras[state.cameraName]; },
    get cameraName() { return state.cameraName; },
    get seed() { return state.seed; },
    get size() { return [state.renderer.width, state.renderer.height]; },
    get pixelScale() { return state.pixelScale; },
    get switches() { return state.switches; },
    get defaultSwitches() { return { ...DEFAULT_SWITCHES }; },
    get paused() { return state.paused; },
    get debugMode() { return DEBUG_MODES[state.debugMode]; },
    setCamera,
    setSeed: loadSeed,
    setSwitch(name, value) {
      if (!(name in state.switches)) throw new Error(`Unknown switch: ${name}`);
      state.switches[name] = Boolean(value);
      if (name === "shelter") refreshLighting();
      syncHudControls();
      state.renderer.timer.clear();
      if (state.paused) renderOne(0);
    },
    setPixelScale(areaFraction) {
      state.explicitSize = null;
      state.pixelScale = Math.max(0.005, Math.min(2, Number(areaFraction) || 1));
      applyResolution();
      state.renderer.timer.clear();
      if (state.paused) renderOne(0);
    },
    setLodScale(scale) {
      state.lodScaleOverride = scale === null || scale === undefined ? null : Number(scale);
      if (state.paused) renderOne(0);
    },
    resize(w, h) {
      state.explicitSize = [Math.max(16, Math.floor(w)), Math.max(16, Math.floor(h))];
      state.pixelScale = 1;
      applyResolution();
      state.renderer.timer.clear();
      if (state.paused) renderOne(0);
    },
    setDebugView(mode) {
      const idx = typeof mode === "number" ? mode : DEBUG_MODES.indexOf(String(mode));
      state.debugMode = idx >= 0 && idx < DEBUG_MODES.length ? idx : 0;
      if (state.paused) renderOne(0);
    },
    setCatPush(x, z, strength = 1, reach = 0.4) {
      state.motion.catPush = [x, z, reach, strength];
      state.motion.pushBounds = strength > 0 ? [x - reach, z - reach, x + reach, z + reach] : [1e9, 1e9, -1e9, -1e9];
      if (state.paused) renderOne(0);
    },
    setWake(source, front, wave, echo) {
      if (source) state.motion.wakeSource = source;
      if (front) state.motion.wakeFront = front;
      if (wave) state.motion.wakeWave = wave;
      if (echo) state.motion.wakeEcho = echo;
      if (state.paused) renderOne(0);
    },
    // Puts the wind clock at a fixed time so two builds draw the same frame.
    setTime(t) {
      state.simTime = Number(t) || 0;
      state.gustTravel = state.simTime * (2 + state.lighting.breezeStrength * 3);
      if (state.paused) renderOne(0);
    },
    // Renders one frame at the current time into an offscreen target and
    // returns its tonemapped RGBA8 pixels as base64 (for image comparisons).
    async capture() {
      const w = state.renderer.width, h = state.renderer.height;
      const T = globalThis.GPUTextureUsage;
      const tex = device.createTexture({ size: [w, h], format: presentationFormat, usage: T.RENDER_ATTACHMENT | T.COPY_SRC });
      const rowBytes = Math.ceil((w * 4) / 256) * 256;
      const buf = device.createBuffer({ size: rowBytes * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      renderOne(0, tex.createView());
      const enc = device.createCommandEncoder();
      enc.copyTextureToBuffer({ texture: tex }, { buffer: buf, bytesPerRow: rowBytes }, [w, h]);
      device.queue.submit([enc.finish()]);
      await buf.mapAsync(GPUMapMode.READ);
      const src = new Uint8Array(buf.getMappedRange());
      const out = new Uint8Array(w * h * 4);
      const bgra = presentationFormat.startsWith("bgra");
      for (let y = 0; y < h; y++) {
        const row = src.subarray(y * rowBytes, y * rowBytes + w * 4);
        if (!bgra) { out.set(row, y * w * 4); continue; }
        for (let x = 0; x < w * 4; x += 4) {
          const o = y * w * 4 + x;
          out[o] = row[x + 2]; out[o + 1] = row[x + 1]; out[o + 2] = row[x]; out[o + 3] = 255;
        }
      }
      buf.unmap();
      buf.destroy();
      tex.destroy();
      let bin = "";
      for (let i = 0; i < out.length; i += 0x8000) bin += String.fromCharCode.apply(null, out.subarray(i, i + 0x8000));
      return { width: w, height: h, rgba: btoa(bin) };
    },
    pause() { state.paused = true; },
    resume() { state.paused = false; state.lastRafMs = performance.now(); },
    step,
    sync,
    bench,
    timings() { return state.renderer.timer.summary(); },
    resetTimings() { state.renderer.timer.clear(); },
    requestShadowRefresh() { return state.renderer.requestShadowRefresh(); },
    stats() { return state.renderer.readStats(); },
    memory() { return state.renderer.memoryReport(); },
    dispose() {
      state.disposed = true;
      cancelAnimationFrame(state.rafId);
      state.renderer?.dispose();
      gpu.dispose();
    },
  };

  window.core = api;

  // Render initial frame and start rAF loop.
  renderOne(0);
  state.lastStats = await state.renderer.readStats();
  await sync();
  updateHudText(state.renderer.timer.summary(), state.lastStats);

  let statReadActive = false;
  function loop(now) {
    if (state.disposed) return;
    state.rafId = requestAnimationFrame(loop);
    if (state.paused) return;
    const dt = state.lastRafMs ? Math.min(0.05, Math.max(0.001, (now - state.lastRafMs) / 1000)) : 1 / 60;
    state.lastRafMs = now;
    renderOne(dt);
    if (!hudEl?.hidden && now - state.hudTimer > 400 && !statReadActive) {
      state.hudTimer = now;
      statReadActive = true;
      state.renderer.readStats().then((s) => {
        state.lastStats = s;
        updateHudText(state.renderer.timer.summary(), s);
      }).catch(() => {}).finally(() => { statReadActive = false; });
    }
  }
  state.rafId = requestAnimationFrame(loop);
  return api;
}

window.coreReady = boot().catch((err) => {
  console.error("core boot failed:", err);
  if (statusEl) statusEl.textContent = `Error: ${err.message}`;
  throw err;
});
