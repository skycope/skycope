import { passReport } from "./island-timer.js";
import {
  clock,
  draw,
  effect,
  frame,
  geometry,
  init,
  pingPong,
  sampler,
  storage,
  surface,
  target,
  timer,
} from "vgpu";
import skyTableShader from "./shaders/sky-table.wgsl";
import cloudShader from "./shaders/clouds.wgsl";
import skyShader from "./shaders/sky.wgsl";
import waterShader from "./shaders/water.wgsl";
import landMaskShader from "./shaders/land-mask.wgsl";
import { buildLandMask, createLandMaskPass, maskMargin, MASK } from "./land-mask.js";
import wavesShader from "./shaders/waves.wgsl";
import foamShader from "./shaders/foam.wgsl";
import { createWaveModes } from "./wave-modes.js";
import { swellUniform } from "./swell.js";
import { createShoreTextures, createLandTexture } from "./shore-textures.js";
import { createCloudNoise } from "./cloud-noise.js";
import { createStarAtlas, createStarCatalog } from "./stars.js";
// arrival: this visit's seed, hour and weather, as the veil drew them.
import { arrivalNow, currentArrival } from "./arrival.js";
// visits: memory across visits (the counter, islands, what was seen).
import { rememberVisit } from "./visits.js";
import {
  capeTime,
  capeMinutes,
  dateAtCapeMinutes,
  skyAt,
} from "./astronomy.js";
import {
  fetchWeather,
  WEATHER_REFRESH_MS,
  WEATHER_MAX_AGE_MS,
} from "./weather.js";
import { groundHeight, shoreDistance, shoreDistance as islandShore, ISLAND } from "./terrain.js";
import { lightingAt } from "./sunlight.js";
// sky-events: rainbows, halos, rays, lightning, meteors (src/sky-events.js).
import { createSkyEvents, parseSkyForce, skySpectacles } from "./sky-events.js";
import { spectacleSeen } from "./discoveries.js";
import { createMagic, parseMagicForce } from "./magic.js";
import { createWakingQA } from "./journey.js"; // waking: `?perf` QA
// sea-sky-magic: the gifts' sea and sky uniforms (src/sea-sky-magic.js).
import { magicUniforms, magicVariant, magicPasses } from "./sea-sky-magic.js";
import { archipelagoUniform, archipelagoSunVisibility, ISLAND_SLOTS } from "./archipelago.js";
import { createWeatherPanel } from "./weather-panel.js";
import { landPaw } from "./paw-contact.js";
import { createWalker, SWIM_LIMIT } from "./walker.js";
import { createSea } from "./sea-surface.js";
import { createWake, WAKE } from "./wake.js";
import { createSound } from "./sound.js";
import { CAT_SCALE } from "./cat-rig.js";
import { reviewFixture, applyReviewFixture, storyFixture, applyStoryFixture } from "./review-fixtures.js";
// The loading veil (index.html starts it before this module loads).
import { loading } from "./loading-screen.js";
import { HOME_VIEW } from "./loading-sky.js";
// thread: discoveries, score inputs, photo mode, small moments (thread.js).
import { createThread } from "./thread.js";
// quality: render sizes and what to shed under load (src/quality.js).
import { storyInMotion, frameDue, intervalCost, baseSettings, qualityLadder, renderSizes, createQualityState, stepQuality, pinQuality, qualitySettings } from "./quality.js";
// stability: the `?perf` event log scripts/stability.mjs reads.
import { note, noteFrame, stabilityLog } from "./stability-log.js";
import { previewDate } from "./moments.js";
import { BOAT } from "./boat-dynamics.js"; // sound: the stem, for the painter coming taut
// worlds: the scene host and the scenes (src/scene-host.js, src/scenes.js).
import { createSceneHost, ALL_PASSES, PASSES } from "./scene-host.js";
import { SCENES } from "./scenes.js";
const BOAT_HALF = BOAT.length / 2;

const review = reviewFixture(window.location.search);
const arrival = currentArrival();
const PERF = new URLSearchParams(window.location.search).has("perf");
// `?perf&seaoff=1`: no water pass at all (the ceiling of any saving on it).
const SEA_OFF = PERF && new URLSearchParams(window.location.search).has("seaoff");
// land-mask (src/land-mask.js): the water pass skips what the ground hides.
// `?landmask=0` turns it off; `?landmask=show` paints the skipped pixels
// magenta instead (holes then show through the land).
const LAND_MASK = new URLSearchParams(window.location.search).get("landmask");
// `?perf&landmaskk=0`: scales the mask's margin (0 makes holes on purpose:
// the hole test's own check that it can see one).
const LAND_MASK_K = PERF ? Number(new URLSearchParams(window.location.search).get("landmaskk") ?? 1) : 1;

// You are a cat: WASD/arrows walk (relative to the camera), shift runs,
// space jumps, M meows. Click or tap the ground to walk there; drag orbits
// the follow camera; scroll or pinch zooms.
const WALK_KEYS = new Set([
  "w", "a", "s", "d", " ", "shift", "m",
  "arrowup", "arrowdown", "arrowleft", "arrowright",
]);

// Phones and small or low-core machines get a lighter budget throughout.
const unified = new URLSearchParams(location.search).get("renderer") === "unified";
// Unified experiments (docs/review/performance-pass.md): `&msaa=1` draws the
// island at one sample; `&grid=land` uses classic's land grid for the
// shared grid (equal land sharpness) instead of classic's sea grid.
const UNIFIED_SAMPLES = Number(new URLSearchParams(location.search).get("msaa")) || null;
const UNIFIED_GRID = new URLSearchParams(location.search).get("grid");
const LIGHT =
  window.matchMedia("(pointer: coarse)").matches ||
  (navigator.hardwareConcurrency ?? 8) <= 4 ||
  Math.min(window.screen.width, window.screen.height) < 700;
// Pixel budgets and the order quality is shed under load: src/quality.js.
// Frame pacing: 60 fps at most (a 120 Hz display otherwise renders twice
// as often for no visible gain), 30 once the cat has settled and nothing is
// being pressed, or lower while the budget sheds load. The small tolerance
// keeps vsync jitter from skipping frames.
const ACTIVE_FPS = 60;
const IDLE_FPS = 30;
// Fade the veil over full-size canvases without reallocating them.
const REVEAL_MS = 1400;

const canvas = document.querySelector("#sky");
const slider = document.querySelector("#time");
const timeToggle = document.querySelector("#time-toggle");
const timePanel = document.querySelector("#time-panel");
const soundButton = document.querySelector("#sound");
const hint = document.querySelector("#hint");
const liveButton = document.querySelector("#live");
const timeLabel = document.querySelector("#time-label");
const weatherLabel = document.querySelector("#conditions");
const motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");
const events = new AbortController();
const state = {
  seed: arrival.seed,
  date: new Date(),
  // The arrival's clock (arrival.js): ms added to the real time while the
  // world runs on this visit's hour; 0 is Cape Town's live sky.
  clockOffset: arrival.offset,
  debugMinutes: review?.minutes ?? storyFixture(window.location.search)?.minutes ?? null,
  celestial: null,
  pointer: [0.5, 0.5],
  // magic: which of the island's gifts are awake (magic.js); every layer reads
  // `state.magic.levels`.
  magic: createMagic({ force: parseMagicForce(window.location.search) }),
  // thread: see thread.js. photoPixels: the render size while a photo is taken.
  thread: null,
  photoPixels: null,
  // The camera the WebGPU passes and Three.js share (walker.camera).
  flight: null,
  walker: null,
  sound: null,
  keys: new Set(),
  jump: false,
  pointers: new Map(),
  pinch: 0,
  lastInput: 0,
  pacer: {},
  lastFrame: null,
  frameMsActual: 0,
  weatherFrame: 0,
  firstFrame: false,
  warming: false,
  readyFrames: 0,
  // renderSizes' coarse-grid fraction (1: full size; see REVEAL_MS).
  reveal: 1,
  resumeWarmup: 0,
  loadingRaf: 0,
  lastChirp: -10,
  // How wet the cat's paws are (from wet sand); they print on rock.
  pawWet: 0,
  // The sea under the cat (CPU twin of the water pass) and its wake.
  sea: null,
  wake: createWake(),
  wakeTexture: null,
  hintShown: true,
  // The renderer reads `weather`: the live forecast, or the panel's override.
  weather: null,
  liveWeather: null,
  // "live", "delayed" or "unavailable" once the first request settles.
  liveStatus: null,
  // This frame's light (sunlight.js lightingAt), shared with the land layer.
  lighting: null,
  weatherOverride: null,
  weatherPanel: null,
  weatherRequest: null,
  weatherTimer: null,
  clockTimer: null,
  landscape: null,
  gpu: null,
  output: null,
  skyTarget: null,
  // Sky passes (see sky.wgsl): the scattering table, the quarter-resolution
  // cloud march, and the resolve's history ping-pong. skyFrames counts frames
  // since the history was last invalidated.
  skyTable: null,
  cloudTarget: null,
  skyFrames: 0,
  previousView: null,
  // The sea: wind-sea cascades, recomputed every frame, and the whitecap
  // history. foamFrames counts frames since it was last invalidated; calm
  // counts seconds without whitecap-strength wind (the history pass sleeps).
  foamFrames: 0,
  // Seconds of sea time since the whitecap history last stepped.
  foamStep: 0,
  calm: 0,
  atmosphere: null,
  water: null,
  raf: 0,
  targetFps: 0,
  renderFrame: null,
  time: 24,
  // The interval between rendered frames (smoothed), for sky events.
  frameMs: 16.7,
  // quality.js: the governor's state, this frame's settings, and the render
  // sizes last applied. gpuMs: the WebGPU passes' time, where measurable.
  quality: createQualityState(qualityLadder(baseSettings({ light: LIGHT, dpr: window.devicePixelRatio || 1 }), { unified })),
  settings: baseSettings({ light: LIGHT, dpr: window.devicePixelRatio || 1 }),
  sizes: null,
  gpuMs: null,
  refreshHz: 0,
  disposed: false,
  // visits.js: this browser's memory of its visits, once recorded.
  memory: null,
};

// The score is seeded by the world's seed, so a permalink plays the same.
state.sound = createSound({ seed: state.seed, perf: PERF });

// `?perf` QA exposes live state, e.g. to aim the camera at the sun.
if (PERF) {
  window.skycope = state;
  state.passReport = () => passReport(state.landscape?.native?.timings, state.atmosphereTimings);
}
if (PERF) state.stability = stabilityLog;
// waking: `?perf` QA, skycope.waking.freeze(gift, age) / play(gift) / clear().
if (PERF) state.waking = createWakingQA(state);
// `?perf` QA: hold a quality level (0 = full; null releases), or read it.
if (PERF) {
  state.budget = {
    pin(level) {
      state.quality = pinQuality(state.quality, level);
      applyQuality();
    },
    get level() { return state.quality.level; },
    get ladder() { return state.quality.ladder; },
    get settings() { return state.settings; },
    get sizes() { return state.sizes; },
  };
}

start();

async function start() {
  // thread: before the controls, so its keys come first.
  state.thread = createThread({ state, signal: events.signal, reduced: motionPreference, capture: capturePhoto, preview: previewAt, light: LIGHT });
  connectControls();
  // `?weather=clear|cloudy|overcast|rain|storm` opens on that preset; a
  // visit without one on its arrival's weather.
  state.weatherPanel = createWeatherPanel({
    toggle: document.querySelector("#weather-toggle"),
    panel: document.querySelector("#weather-panel"),
    initial: new URLSearchParams(window.location.search).get("weather") ?? (arrival.deck ? arrival.weather : null),
    signal: events.signal,
    onChange(override) {
      state.weatherOverride = override;
      // Live weather is the live sky: the arrival's hour goes too.
      if (!override && state.clockOffset !== 0) toLiveClock();
      applyWeather();
    },
  });
  state.weatherOverride = state.weatherPanel.initial && arrival.deck ? { ...state.weatherPanel.initial, arrival: true } : state.weatherPanel.initial;
  applyWeather();
  // QA and captures read which arrival this visit drew.
  if (arrival.deck) canvas.dataset.arrival = `${arrival.hour} ${arrival.weather}`;
  updateTime();
  refreshWeather();
  state.clockTimer = setInterval(updateTime, 1000);
  state.weatherTimer = setInterval(refreshWeather, WEATHER_REFRESH_MS);
  // This visit into the memory, and old islands' keys tidied, once the
  // browser has a quiet moment (a few small storage reads, off the load).
  (window.requestIdleCallback ?? ((f) => setTimeout(f, 4000)))(() => {
    let storage = null;
    try {
      storage = window.localStorage;
    } catch {
      storage = null;
    }
    state.memory = rememberVisit({ storage, seed: state.seed, arrival });
  }, { timeout: 10000 });
  try {
    await startAtmosphere();
  } catch (error) {
    useFallback(error);
  }
}

function connectControls() {
  const options = { signal: events.signal };
  slider.addEventListener(
    "input",
    () => {
      state.debugMinutes = Number(slider.value);
      note("time", { minutes: state.debugMinutes });
      resetSkyHistory();
      updateTime();
    },
    options,
  );
  liveButton.addEventListener(
    "click",
    () => {
      state.debugMinutes = null;
      toLiveClock();
      // The live sky: the arrival's weather goes too (a chosen one stays).
      if (state.weatherOverride?.arrival) state.weatherPanel?.select("live");
    },
    options,
  );
  // Panels: the time slider lives tucked away under the clock, top right.
  timeToggle.addEventListener("click", () => showTime(timePanel.hidden), options);
  window.addEventListener(
    "pointerdown",
    (event) => {
      if (!timePanel.hidden && !timePanel.contains(event.target) && !timeToggle.contains(event.target))
        showTime(false);
    },
    options,
  );
  soundButton.addEventListener(
    "click",
    () => {
      state.sound.start();
      state.sound.setEnabled(!state.sound.enabled);
      soundButton.setAttribute("aria-pressed", String(state.sound.enabled));
    },
    options,
  );
  const scene = (event) => !event.target.closest("button, input, a, .weather-panel, .time-panel, .notes-panel, .photo-bar");
  window.addEventListener(
    "pointerdown",
    (event) => {
      state.sound.start();
      state.thread?.input(); // thread: any touch hands the view back
      if (motionPreference.matches || !scene(event)) return;
      state.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, at: performance.now() });
      state.lastInput = performance.now();
      if (state.pointers.size >= 2) {
        for (const point of state.pointers.values()) point.dragged = true;
        state.pinch = pinchDistance();
      }
    },
    options,
  );
  window.addEventListener(
    "pointermove",
    (event) => {
      const p = state.pointers.get(event.pointerId);
      if (!p || !state.walker) return;
      const dx = event.clientX - p.x;
      const dy = event.clientY - p.y;
      p.x = event.clientX;
      p.y = event.clientY;
      state.lastInput = performance.now();
      if (state.pointers.size === 2) {
        const d = pinchDistance();
        if (state.pinch > 0 && d > 0) state.walker.zoom(state.pinch / d);
        state.pinch = d;
        state.thread?.did("look");
        return;
      }
      // Drag the world: orbit the cat.
      if (p.dragged || Math.hypot(event.clientX - p.startX, event.clientY - p.startY) > 6) {
        p.dragged = true;
        state.walker.orbit(-dx * 0.006, dy * 0.004);
        state.thread?.did("look");
      }
    },
    { ...options, passive: true },
  );
  for (const end of ["pointerup", "pointercancel"])
    window.addEventListener(
      end,
      (event) => {
        const p = state.pointers.get(event.pointerId);
        state.pointers.delete(event.pointerId);
        state.pinch = 0;
        // A tap, not a drag: walk there (or pet the cat).
        if (p && !p.dragged && end === "pointerup" && Math.hypot(event.clientX - p.startX, event.clientY - p.startY) < 8 && performance.now() - p.at < 500)
          tap(event.clientX, event.clientY);
      },
      options,
    );
  window.addEventListener(
    "wheel",
    (event) => {
      if (!state.walker || !scene(event)) return;
      state.walker.zoom(Math.exp(event.deltaY * 0.0012));
      state.thread?.input("look");
      state.lastInput = performance.now();
      event.preventDefault();
    },
    { ...options, passive: false },
  );
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      state.sound.start();
      // Sliders keep their arrow keys; a focused button gives up space.
      if (event.target.closest?.("input, select, textarea")) return;
      // thread: photo mode's keys (p, s, space, c, f, +/-, esc) come first.
      state.thread?.input();
      if (state.thread?.key(event)) {
        event.preventDefault();
        return;
      }
      if (key === " " && event.target.closest?.("button")) event.target.blur();
      if (key === "h") {
        state.walker?.home();
        resetSkyHistory();
        renderStill();
        return;
      }
      if (!WALK_KEYS.has(key) || motionPreference.matches) return;
      if (key === " " && !event.repeat) state.jump = true;
      if (key === "m" && !event.repeat) meow();
      state.keys.add(key);
      state.lastInput = performance.now();
      event.preventDefault();
    },
    options,
  );
  window.addEventListener(
    "keyup",
    (event) => state.keys.delete(event.key.toLowerCase()),
    options,
  );
  window.addEventListener("blur", () => state.keys.clear(), options);
  // stability: a new size is applied at the next frame boundary, in the task
  // that draws both canvases at it (resizing clears a canvas; done here, a
  // blank or half-drawn frame could be shown). Without the loop (reduced
  // motion) applySizes draws the still itself.
  window.addEventListener("resize", () => {
    if (state.raf && !motionPreference.matches) state.sizesPending = true;
    else applySizes();
  }, options);
  document.addEventListener(
    "visibilitychange",
    () => {
      state.weatherFrame = performance.now();
      state.sound.setHidden(document.hidden);
      updateTime();
      syncLoop();
      if (
        !document.hidden &&
        (!state.liveWeather ||
          Date.now() - state.liveWeather.observedAt > WEATHER_REFRESH_MS)
      )
        refreshWeather();
    },
    options,
  );
  motionPreference.addEventListener(
    "change",
    () => syncLoop(),
    options,
  );
}

function showTime(open) {
  timePanel.hidden = !open;
  timeToggle.setAttribute("aria-expanded", String(open));
}

function pinchDistance() {
  const [a, b] = [...state.pointers.values()];
  return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
}

function meow() {
  state.walker?.meow();
  state.sound.meow();
  state.thread?.did("meow");
}

// Tap the cat to hear it; tap the ground to walk there. The ray is marched
// against the walkable surface (ground mesh and boulder tops).
function tap(clientX, clientY) {
  if (!state.landscape || !state.walker || state.thread?.holdsCat) return;
  // worlds: the shore of the world the cat is in (the island's own function).
  const shoreDistance = state.walker.world?.shore ?? islandShore;
  const { origin, direction } = state.landscape.pick(
    (clientX / window.innerWidth) * 2 - 1,
    1 - (clientY / window.innerHeight) * 2,
  );
  const cat = state.walker.cat;
  // Distance from the cat's middle to the ray.
  const cx = cat.x - origin[0];
  const cy = cat.y + 0.15 * CAT_SCALE - origin[1];
  const cz = cat.z - origin[2];
  const along = cx * direction[0] + cy * direction[1] + cz * direction[2];
  const miss = Math.hypot(cx - direction[0] * along, cy - direction[1] * along, cz - direction[2] * along);
  if (along > 0 && miss < 0.25 + along * 0.02) {
    meow();
    return;
  }
  let previous = 0;
  for (let t = 0.3; t < 90; t += Math.max(0.05, t * 0.02)) {
    const x = origin[0] + direction[0] * t;
    const y = origin[1] + direction[1] * t;
    const z = origin[2] + direction[2] * t;
    // boat: aboard, a tap on the sea (or the shore) sails there.
    if (state.boat?.ride?.aboard && y < 0.3) {
      state.boat.ride.sailTo(x, z);
      dismissHint();
      return;
    }
    // The sea surface: swim there (not past the kelp).
    if (y < 0 && shoreDistance(x, z) < 0) {
      state.walker.walkTo(...(shoreDistance(x, z) > -SWIM_LIMIT + 1 ? [x, z] : pullInland(x, z, SWIM_LIMIT - 1)));
      dismissHint();
      return;
    }
    if (y < state.walker.surface(x, z)) {
      // Bisect for the crossing.
      let lo = previous;
      let hi = t;
      for (let i = 0; i < 8; i++) {
        const mid = (lo + hi) / 2;
        const my = origin[1] + direction[1] * mid;
        if (my < state.walker.surface(origin[0] + direction[0] * mid, origin[2] + direction[2] * mid)) hi = mid;
        else lo = mid;
      }
      const hx = origin[0] + direction[0] * hi;
      const hz = origin[2] + direction[2] * hi;
      if (state.boat?.ride?.aboard) state.boat.ride.sailTo(hx, hz);
      else if (shoreDistance(hx, hz) > 0.3) state.walker.walkTo(hx, hz);
      else state.walker.walkTo(...pullInland(hx, hz));
      dismissHint();
      return;
    }
    if (y < -1) break;
    previous = t;
  }
}

// A tap beyond reach brings the target back toward the island, to `offshore`
// metres out.
function pullInland(x, z, offshore = -0.6) {
  const dx = ISLAND.x - x;
  const dz = ISLAND.z - z;
  const r = Math.hypot(dx, dz) || 1;
  const pull = -offshore - shoreDistance(x, z);
  return [x + (dx / r) * pull, z + (dz / r) * pull];
}

// The hint teaches by doing now (thread.js lessons): walking is one lesson.
function dismissHint() {
  state.thread?.did("walk");
}

// Back to Cape Town's real clock from the arrival's.
function toLiveClock() {
  state.clockOffset = 0;
  resetSkyHistory();
  updateTime();
}

// Now on the clock the world runs on: the real one, or the arrival's.
function clockNow() {
  return arrivalNow({ offset: state.clockOffset });
}

function updateTime() {
  const running = state.debugMinutes === null;
  // Live: the real sky, not a preview and not the arrival's hour.
  const live = running && state.clockOffset === 0;
  // Preview minutes may be fractional and run past midnight (the dawn lapse).
  state.date = running ? clockNow() : previewDate(state.debugMinutes, review?.date ?? clockNow());
  state.celestial = skyAt(state.date);
  timeLabel.textContent = capeTime(state.date);
  timeToggle.querySelector("span").textContent = `${capeTime(state.date)}${running ? "" : " · preview"}`;
  slider.value = String(running ? capeMinutes(state.date) : Math.round(state.debugMinutes) % 1440);
  slider.setAttribute(
    "aria-valuetext",
    `${capeTime(state.date)} Cape Town time${live ? ", live" : running ? ", this visit's hour" : ", preview"}`,
  );
  liveButton.setAttribute("aria-pressed", String(live));
  liveButton.textContent = live ? "live" : "back to live";
  document.body.dataset.preview = String(!running);
  document.body.dataset.scene = String(Math.round(state.celestial.scene));
  document.querySelector('meta[name="theme-color"]').content = [
    "#8fc4e3",
    "#a9819c",
    "#132039",
  ][Math.round(state.celestial.scene)];
  canvas.dataset.sunAltitude = state.celestial.sunAltitude.toFixed(2);
  canvas.dataset.sunAzimuth = state.celestial.sunAzimuth.toFixed(2);
  canvas.dataset.time = state.date.toISOString();
  canvas.dataset.frameMs = state.frameMs.toFixed(1);
  canvas.dataset.seed = String(state.seed);
  loading.scene({ celestial: state.celestial, weather: state.weather });
  renderStill();
}

async function refreshWeather() {
  if (document.hidden || state.weatherRequest || state.disposed) return;
  const request = new AbortController();
  state.weatherRequest = request;
  const timeout = setTimeout(() => request.abort(), 12000);
  try {
    state.liveWeather = await fetchWeather(request.signal);
    state.liveStatus = "live";
  } catch (error) {
    if (state.disposed) return;
    const fresh =
      state.liveWeather &&
      Date.now() - state.liveWeather.observedAt < WEATHER_MAX_AGE_MS;
    if (!fresh) state.liveWeather = null;
    state.liveStatus = fresh ? "delayed" : "unavailable";
    console.warn("Cape Town weather:", error.message);
  } finally {
    clearTimeout(timeout);
    state.weatherRequest = null;
    state.weatherPanel?.setLive(state.liveWeather);
    applyWeather();
  }
}

// One place decides what the renderer sees and what the label says.
function applyWeather() {
  note("weather");
  resetSkyHistory();
  const override = state.weatherOverride;
  const live = state.liveWeather;
  state.weather = override ?? live;
  // Rainy, heavy skies are dark enough to need light text.
  document.body.dataset.gloom = String(
    (state.weather?.rain ?? 0) > 1.5 || (state.weather?.cover ?? 0) > 0.97,
  );
  if (override) {
    const temperature = override.temperature ?? live?.temperature;
    weatherLabel.textContent = `${temperature != null ? `${temperature}° · ` : ""}${override.description}${override.arrival ? "" : " · set"}`;
    weatherLabel.title = override.arrival
      ? "This visit's weather, not the live forecast. Open to return to live."
      : "Chosen weather, not the live forecast. Open to return to live.";
    document.body.dataset.weather = "set";
  } else if (live) {
    const delayed = state.liveStatus === "delayed";
    weatherLabel.textContent = `${live.temperature}° · ${delayed ? "weather delayed" : live.description}`;
    weatherLabel.title = `Cape Town weather model, updated ${capeTime(new Date(live.observedAt))} SAST · Open-Meteo`;
    document.body.dataset.weather = state.liveStatus ?? "live";
  } else {
    weatherLabel.textContent = state.liveStatus === "unavailable" ? "weather unavailable" : "weather…";
    document.body.dataset.weather = state.liveStatus ?? "loading";
  }
  if (state.celestial) loading.scene({ celestial: state.celestial, weather: state.weather });
  renderStill();
}

async function startAtmosphere() {
  // Low power: the sky and sea are cheap now, and a discrete GPU would spin
  // up fans for no visible gain.
  // quality: GPU timestamps, where the adapter has them, tell the budget
  // what the sky and sea passes cost (not vsync-quantised frame intervals).
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "low-power" }).catch(() => null);
  const timed = !!adapter?.features.has("timestamp-query");
  const gpu = await init({ powerPreference: "low-power", ...(timed ? { requiredFeatures: ["timestamp-query"] } : {}) });
  loading.progress("gpu");
  if (state.disposed) {
    gpu.dispose();
    return;
  }
  state.gpu = gpu;
  state.sizes = currentSizes();
  const output = surface(gpu, canvas, {
    size: state.sizes.sea,
    autoResize: false,
    dpr: 1,
    alphaMode: "opaque",
  });
  state.output = output;
  // The resolved sky alternates between two MRT targets: colour 0 is the sky
  // the water reads, colour 1 the cloud layer the next frame reprojects.
  const [skyWidth, skyHeight] = state.sizes.sky;
  const skyTarget = pingPong(gpu, skyWidth, skyHeight, {
    colors: [{ format: "rgba16float" }, { format: "rgba16float" }],
  });
  state.skyTarget = skyTarget;
  const skyTable = target(gpu, { size: [256, 128], format: "rgba16float" });
  state.skyTable = skyTable;
  const cloudTarget = target(gpu, { size: state.sizes.cloud, format: "rgba16float" });
  state.cloudTarget = cloudTarget;
  const noise = createCloudNoise(gpu.gpu, state.seed);
  // The wind sea: 128 modes from the CPU, summed into four 128² cascades,
  // and a 512² whitecap history over the largest tile (see waves.wgsl).
  const cascade = { format: "rgba16float" };
  const waveModes = createWaveModes(state.seed);
  const modes = storage(gpu, waveModes.data.byteLength, "read");
  const wavesTarget = target(gpu, { size: [128, 128], colors: [cascade, cascade, cascade, cascade] });
  const foamTarget = pingPong(gpu, 512, 512, { format: "rgba16float" });
  const stars = createStarAtlas(gpu.gpu);
  const starCatalog = createStarCatalog(gpu.gpu);
  const skySampler = sampler(gpu, {
    minFilter: "linear",
    magFilter: "linear",
    addressModeU: "repeat",
    addressModeV: "repeat",
    addressModeW: "repeat",
  });
  const tablePass = effect(gpu, skyTableShader, {
    label: "skycope-sky-table",
    set: { atmosphere: createUniforms() },
  });
  const cloudPass = effect(gpu, cloudShader, {
    label: "skycope-clouds",
    set: {
      atmosphere: createUniforms(),
      cloudNoise: noise.createView(),
      cloudSampler: skySampler,
      skyTable: skyTable.color,
    },
  });
  // sea-sky-magic: the sky and water passes compile the gifts out
  // (magicVariant) while every gift sleeps; the awake pipelines are built
  // the first time a magic uniform is non-zero (wakeMagicPasses).
  const skySet = {
    atmosphere: createUniforms(),
    cloudNoise: noise.createView(),
    starAtlas: stars.createView(),
    cloudSampler: skySampler,
    skyTable: skyTable.color,
    cloudLayer: cloudTarget.color,
    cloudHistory: skyTarget.read.colors[1],
  };
  const atmosphere = effect(gpu, magicVariant(skyShader, false), {
    label: "skycope-cape-town",
    set: skySet,
  });
  state.atmosphere = atmosphere;
  const seaSampler = sampler(gpu, {
    minFilter: "linear",
    magFilter: "linear",
    addressModeU: "repeat",
    addressModeV: "repeat",
    addressModeW: "repeat",
  });
  const wavesPass = effect(gpu, wavesShader, { label: "skycope-waves", set: { modes } });
  const foamPass = effect(gpu, foamShader, {
    label: "skycope-foam",
    set: {
      atmosphere: createUniforms(),
      waves0: wavesTarget.colors[0],
      waves1: wavesTarget.colors[1],
      waves2: wavesTarget.colors[2],
      foamHistory: foamTarget.read.color,
      filtering: seaSampler,
    },
  });
  const waterSet = {
    atmosphere: createUniforms(),
    cloudNoise: noise.createView(),
    skyTexture: skyTarget.write.color,
    starCatalog: starCatalog.createView(),
    waves0: wavesTarget.colors[0],
    waves1: wavesTarget.colors[1],
    waves2: wavesTarget.colors[2],
    waves3: wavesTarget.colors[3],
    foamLayer: foamTarget.write.color,
    skyTable: skyTable.color,
    // Repeat: the ocean tiles the noise volume and wave cascades across the
    // whole sea. Sky lookups clamp their own coordinates.
    filtering: seaSampler,
  };
  // land-mask: the classic water's coverage slot holds the land mask, 1×1
  // (off) until the mask is built after the reveal (water.wgsl).
  const maskOff = gpu.gpu.createTexture({ label: "skycope-land-mask-off", size: [1, 1], format: "r8unorm", usage: GPUTextureUsage.TEXTURE_BINDING }).createView();
  const maskView = { viewProj: new Float32Array(16), eye: [0, 0, 0], far: 230 };
  const water = effect(gpu, magicVariant(waterShader, false), { label: "skycope-water", set: waterSet });
  state.water = water;
  // Let the loading veil paint before synchronous seeded geometry preparation.
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const [{ createLandscape }, world] = await Promise.all([
    import("./landscape.js"), unified ? import("./gpu-world.js") : null,
  ]);
  const layer = document.querySelector("#landscape");
  layer.hidden = unified;
  document.body.dataset.pipeline = unified ? "unified" : "classic";
  if (state.disposed) return;
  loading.progress("island");
  state.sound.prepare();
  // Compile both variants behind the veil. A first discovery can happen
  // immediately on a restored game. Never start driver work in that frame.
  note("prewarm-start");
  const magicPipelines = {
    sky: effect(gpu, magicVariant(skyShader, true), {
      label: "skycope-cape-town-magic",
      set: { ...skySet, cloudLayer: cloudTarget.color, cloudHistory: skyTarget.read.colors[1] },
    }),
    water: effect(gpu, magicVariant(waterShader, true), {
      label: "skycope-water-magic",
      set: { ...waterSet, skyTexture: skyTarget.write.color, foamLayer: foamTarget.read.color },
    }),
  };
  // Pipeline layouts are fixed before the shore textures are bound.
  // Start the driver work alongside CPU island generation. All variants
  // compile independently and only need to meet before the first draw.
  let warmup, paused = false, resume;
  await Promise.all([
    magicPipelines.sky.compile(skyTarget.write),
    magicPipelines.water.compile({ colors: [output.format] }),
    tablePass.compile(skyTable),
    cloudPass.compile(cloudTarget),
    atmosphere.compile(skyTarget.write),
    wavesPass.compile(wavesTarget),
    foamPass.compile(foamTarget.write),
    water.compile({ colors: [output.format] }),
    Promise.resolve().then(() => {
      state.landscape = createLandscape(layer, state.seed, {
        light: LIGHT, worldFactory: unified ? options => world.createGpuWorld(gpu.gpu,{...options,samples:UNIFIED_SAMPLES},noise.createView()) : null,
      });
      state.landscape.resize(window.innerWidth,window.innerHeight,state.sizes.land);
      // Use the WebGPU compilation window to link classic materials too.
      // Pause hidden variants while the first visible frames settle.
      state.landscape.setQuality(state.settings);
      if (!unified) warmup = state.landscape.prewarm({
        sliceMs: 2,
        schedule: (run, defer) => {
          if (state.disposed || state.gpu !== gpu) return;
          if (paused) resume = defer;
          else run();
        },
      });
      return state.landscape.native?.ready;
    }),
  ]);
  if (state.disposed) return;
  // The boulders the sea laps against, from the same seeded layout.
  const shore = createShoreTextures(gpu.gpu, state.landscape.shoreRocks);
  const land = createLandTexture(gpu.gpu, state.landscape.landField);
  // The cat's wake: one row of texels, written only while it is in the water.
  state.wakeTexture = gpu.gpu.createTexture({
    label: "skycope-cat-wake",
    size: [WAKE.width, 1],
    format: "rgba32float",
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  // The distant islands' skylines for the sea (archipelago.wgsl).
  const islandTable = gpu.gpu.createTexture({
    label: "skycope-islands",
    size: [ISLAND_SLOTS, 1],
    format: "rgba32float",
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  updateIslandTable(islandTable, state.flight ?? HOME_VIEW, state.celestial);
  Object.assign(waterSet, { shoreRocks: shore.rocks.createView(), shoreGrid: shore.grid.createView(), landField: land.createView(), catWake: state.wakeTexture.createView(), islandTable: islandTable.createView() });
  // The reference renderer draws land in a separate canvas. One empty
  // pixel preserves that path and offline ocean-only fixtures.
  waterSet.worldLayer = state.landscape.native?.view ?? gpu.gpu.createTexture({
    size: [1,1], format: "rgba16float", usage: GPUTextureUsage.TEXTURE_BINDING,
  }).createView();
  waterSet.coverageLayer = state.landscape.native?.coverage ?? maskOff;
  water.set(waterSet);
  magicPipelines.water.set(waterSet);
  state.sea = createSea(state.seed, waveModes.data);
  state.walker = createWalker(state.landscape.obstacles, state.sea, state.wake);
  // worlds: the scene host. It swaps state.walker, state.flight and
  // state.time for a scene's own at the dip's black and puts the island's
  // back coming out (scene-host.js). Not with the unified renderer, which
  // has no scene path.
  state.scenes = unified ? null : createSceneHost({
    scenes: SCENES,
    stage: state,
    seed: state.seed,
    onSwap: swapScene,
    warm: (scene) => state.landscape.warmScene(scene.root),
  });
  // boat: the fisherman's boat joins the walker (it carries the cat afloat).
  state.boat = state.landscape.boat?.attach({ walker: state.walker, sea: state.sea, magic: state.magic, wake: state.wake }) ?? null;
  applyReviewFixture(state.walker, review, state.landscape.obstacles);
  applyStoryFixture(state.walker, storyFixture(window.location.search), state.landscape.pois); // story: `?perf&at=beacon`
  state.flight = state.walker.camera;
  loading.progress("world");
  loading.scene({ view: state.flight });
  state.thread.attach(); // thread: the island's discoveries, watch and dawn lapse
  joinWorld();
  state.landscape.resize(window.innerWidth, window.innerHeight, state.sizes.land);
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  if (state.disposed) return;
  loading.progress("shaders");
  gpu.onError(useFallback);
  // `?perf`: count WebGPU validation errors nothing else caught, so a
  // regression (a target resized mid-frame) shows on the sky canvas.
  if (PERF) {
    canvas.dataset.gpuErrors = "0";
    gpu.gpu.addEventListener?.("uncapturederror", (event) => {
      canvas.dataset.gpuErrors = String(Number(canvas.dataset.gpuErrors) + 1);
      canvas.dataset.gpuLastError = String(event.error?.message ?? event.error).slice(0, 200);
    });
  }
  gpu.gpu.lost.then((info) => {
    if (!state.disposed && state.gpu === gpu) useFallback(info.message);
  });
  if (warmup) {
    await Promise.race([warmup, new Promise(resolve => setTimeout(resolve, 400))]);
    paused = true;
  }
  if (state.disposed || state.gpu !== gpu) return;
  note("prewarm-end");
  const gpuClock = clock(gpu);
  // quality: one span per WebGPU pass; their sum is the sky and sea's cost.
  const passTimer = timed ? timer(gpu) : null;
  const spans = passTimer ? Object.fromEntries(["waves", "foam", "table", "clouds", "sky", "mask", "water"].map((name) => [name, passTimer.span(name)])) : null;
  passTimer?.onResults((results) => {
    let total = 0;
    for (const name in results) total += results[name];
    state.gpuMs = total;
    if (PERF) {
      const samples = state.atmosphereTimings ??= [];
      if (samples.length >= 240) samples.shift();
      samples.push({ ...results });
    }
  });
  const timedPass = (name, output) => (spans ? { target: output, timer: spans[name] } : output);
  // The scattering table is in world directions. Only the astronomical
  // clock changes it, regardless of camera motion, weather and resolution.
  let tableSky = null;
  state.renderFrame = (currentFrame) => {
    state.inFrame = true;
    const cpuStarted = performance.now();
    // thread: a paused photo stops scene time (the camera keeps its own clock).
    const realDt = Math.min(gpuClock.deltaTime, 0.05);
    const dt = realDt * state.thread.timeScale;
    const weatherDt = (state.weatherFrame ? Math.max(0, Math.min(2, (cpuStarted - state.weatherFrame) / 1000)) : dt) * state.thread.timeScale;
    state.weatherFrame = cpuStarted;
    // worlds: a dip through dark into or out of a scene; while a scene is in
    // and keeps no WebGPU pass, its own frame (renderAway). On the island,
    // with nothing under way, one test.
    const host = state.scenes;
    if (host && host.phase !== "island") {
      dipVeil(host.update(realDt));
      if (host.away && !PASSES.some((p) => host.passes[p])) return renderAway(dt, realDt, cpuStarted, gpuClock);
    }
    // (A scene that keeps some passes, as the sea below will, still runs
    // the island's frame below with them masked: it will want its own
    // uniforms and land render here first. None does yet.)
    const passes = host?.passes ?? ALL_PASSES;
    if (!motionPreference.matches) {
      state.time += dt;
      const weather = state.weather;
      state.sea.set(state.time, swellUniform(state.seed, weather?.wind ?? [0, 0]), weather?.wind ?? [0, 0]);
      state.wake.tick(state.time);
      updateCat(dt, realDt);
    }
    state.magic.update(motionPreference.matches ? 0 : dt, state.time, realDt); // waking: its light runs on wall time
    const uniforms = createUniforms();
    // sea-sky-magic: each pass's awake pipeline only while a gift it draws
    // shows (the wisp wakes the water's, not the sky's).
    const awake = magicPasses(uniforms);
    const skyPass = awake.sky ? magicPipelines.sky : atmosphere;
    const waterPass = awake.water ? magicPipelines.water : water;
    const wind = uniforms.wind;
    modes.write(waveModes.update(state.time, wind));
    // Whitecaps need wind; once the last foam has long decayed in a calm,
    // the history pass sleeps and the water skips its lookups.
    state.calm = Math.hypot(wind[0], wind[1]) > 3.5 ? 0 : state.calm + dt;
    const whitecaps = state.calm < 20;
    // Whitecap foam lives for seconds: stepping its history every other
    // frame, over both frames' time, looks the same and halves its cost.
    state.foamStep += motionPreference.matches ? 0 : dt;
    const stepFoam = whitecaps && (state.foamFrames === 0 || state.skyFrames % 2 === 0);
    const seaUniforms = {
      ...uniforms,
      // z: trace the island's reflection in the sea (not on the phone budget).
      ocean: [stepFoam ? state.foamStep : 0, state.foamFrames > 0 ? 1 : 0, LIGHT ? 0 : 1, state.landscape?.cloudTransmission ?? 1],
    };
    // Temporal clouds: each frame marches one pixel of every 2x2 block, in
    // turn; the resolve reprojects the rest from last frame's cloud layer.
    const jitter = JITTER[state.skyFrames % 4];
    const view = state.previousView ?? state.flight;
    const skyUniforms = {
      ...uniforms,
      resolution: skyTarget.write.size,
      temporal: [jitter[0], jitter[1], state.skyFrames > 0 ? 1 : 0, 0],
      previous: [view.azimuth, view.pitch, ...(view.pointer ?? state.pointer)],
    };
    const refreshTable = tableSky !== state.celestial;
    if (refreshTable) tablePass.set({ atmosphere: skyUniforms });
    cloudPass.set({ atmosphere: skyUniforms });
    // Textures are rebound every frame: the history alternates, and a resize
    // replaces the cloud layer's texture.
    skyPass.set({
      atmosphere: skyUniforms,
      cloudLayer: cloudTarget.color,
      cloudHistory: skyTarget.read.colors[1],
    });
    if (stepFoam) foamPass.set({ atmosphere: seaUniforms, foamHistory: foamTarget.read.color });
    // Between steps the water reads the history last written.
    waterPass.set({ coverageLayer: state.landscape.native?.coverage ?? maskOff, worldLayer: state.landscape.native?.view ?? waterSet.worldLayer, atmosphere: seaUniforms, skyTexture: skyTarget.write.color, foamLayer: stepFoam ? foamTarget.write.color : foamTarget.read.color });
    state.landscape.render({
      celestial: state.celestial,
      cover: state.weather?.cover ?? 0,
      time: state.time,
      wind: state.weather?.wind ?? [0, 0],
      rain: state.weather?.rain ?? 0,
      weather: state.weather,
      weatherDt,
      reducedMotion: motionPreference.matches,
      view: state.flight,
      lighting: state.lighting,
      pose: state.walker.cat,
      dt: motionPreference.matches ? 0 : dt,
      surface: state.walker.surface,
      water: state.walker.water,
      onStep: footstep,
      // sky-events: a lightning flash lights the land for a few frames.
      skyFlash: state.skyFrame?.landFlash ?? 0,
      // magic: the awakenings' levels and wake times, for the land layer.
      magic: state.magic,
      wake: state.wake,
    });
    updateIslandTable(islandTable, state.flight, state.celestial);
    const wake = state.wake.pack();
    if (wake) gpu.gpu.queue.writeTexture({ texture: state.wakeTexture }, wake, { bytesPerRow: WAKE.width * 16 }, [WAKE.width, 1]);
    // worlds: each pass only where the world keeps it (scene-host.js
    // passes: all six on the island).
    if (passes.waves) currentFrame.pass(timedPass("waves", wavesTarget), wavesPass);
    if (stepFoam && passes.foam) currentFrame.pass(timedPass("foam", foamTarget.write), foamPass);
    if (refreshTable && passes.table) {
      currentFrame.pass(timedPass("table", skyTable), tablePass);
      tableSky = state.celestial;
    }
    if (passes.clouds) currentFrame.pass(timedPass("clouds", cloudTarget), cloudPass);
    if (passes.sky) currentFrame.pass(timedPass("sky", skyTarget.write), skyPass);
    // land-mask: with the camera the land was just drawn with, on the
    // island only, the eye over the island and clear of the ground; else
    // the water reads 1×1. (From the water the island is small on screen,
    // and ocean.wgsl already skips the sea under it cheaply: there the
    // mask cost more than it saved, 0.12 ms swimming.)
    let landMask = maskOff;
    const mask = state.landMask;
    if (mask?.ready && passes.water && (!host || host.phase === "island")) {
      const v = state.landscape.maskView(maskView);
      if (shoreDistance(v.eye[0], v.eye[2]) > 0 && v.eye[1] > groundHeight(v.eye[0], v.eye[2]) + MASK.clearance) {
        landMask = mask.pass.draw(currentFrame, { ...v, k: maskMargin(state.output.size, state.sizes.land) * LAND_MASK_K, size: state.output.size }, spans?.mask) ?? maskOff;
      }
    }
    // (`?perf&landmask=draw`: the mask is drawn but not used, its own cost;
    // `?perf&landmask=all`: every pixel skipped, what a skipped one costs.)
    if (!state.landscape.native) waterPass.set({ coverageLayer: PERF && LAND_MASK === "draw" ? maskOff : landMask });
    if (passes.water && !SEA_OFF) currentFrame.pass(timedPass("water", output), waterPass);
    skyTarget.swap();
    state.skyFrames++;
    if (stepFoam) {
      foamTarget.swap();
      state.foamFrames++;
      state.foamStep = 0;
    } else if (!whitecaps) {
      state.foamFrames = 0;
      state.foamStep = 0;
    }
    state.previousView = {
      azimuth: state.flight.azimuth,
      pitch: state.flight.pitch,
      pointer: [...state.pointer],
    };
    const cpuMs = performance.now() - cpuStarted;
    if (!motionPreference.matches) adaptQuality(gpuClock.deltaTime, cpuMs);
    if (PERF) {
      canvas.dataset.frameIntervalMs = (gpuClock.deltaTime * 1000).toFixed(2);
      canvas.dataset.cpuFrameMs = cpuMs.toFixed(2);
    }
    state.inFrame = false;
    noteFrame(state.flight, state.quality.level);
    if (!state.firstFrame) {
      state.firstFrame = true;
      note("first-frame");
      state.loadingRaf = requestAnimationFrame(() => {
        note("veil-ready");
        if (state.disposed || state.gpu !== gpu) return;
        loading.ready({
          view: state.flight, cat: state.walker.cat, unified,
          submitted: gpu.gpu.queue.onSubmittedWorkDone(),
          settled: motionPreference.matches ? null : () => {
            state.warming = true;
            return state.readyFrames >= 3 || motionPreference.matches;
          },
          onShown() {
            if (state.disposed || state.gpu !== gpu) return;
            state.revealedAt = performance.now();
            note("reveal", { ms: REVEAL_MS });
            // land-mask: built once the island shows (a few ms of CPU),
            // in an idle moment; compiled off the frame, then used.
            if (!unified && LAND_MASK !== "0") setTimeout(() => (window.requestIdleCallback ?? ((f) => f()))(() => {
              if (state.disposed || state.gpu !== gpu || state.landMask) return;
              const grid = state.landscape.groundGrid();
              if (!grid) return;
              const started = performance.now();
              const pass = createLandMaskPass(gpu, { draw, geometry, target }, landMaskShader, buildLandMask(grid), { show: LAND_MASK === "show", all: PERF && LAND_MASK === "all" });
              const mask = state.landMask = { pass, ready: false };
              note("land-mask", { cells: pass.count, ms: Math.round(performance.now() - started) });
              pass.compile().then(() => { if (state.landMask === mask) mask.ready = true; }, (error) => console.warn("land mask:", error));
            }, { timeout: 2000 }), 1500);
            state.thread.arrive();
            // worlds: `?scene=<id>` goes straight into a scene (review).
            const into = new URLSearchParams(window.location.search).get("scene");
            if (into) state.scenes?.enter(into);
            if (warmup) state.resumeWarmup = setTimeout(() => {
              paused = false;
              if (!state.disposed && state.gpu === gpu) resume?.();
            }, 3000);
          },
        });
      });
    }
  };
  document.body.dataset.renderer = "webgpu";
  syncLoop();
}

function createUniforms() {
  const view = state.flight ?? HOME_VIEW;
  const sky = state.celestial;
  const weather = state.weather;
  // grade: the eye opens under trees (sunlight.js lightingAt). Eased over
  // a couple of seconds and stepped in fiftieths, so walking through a
  // gap neither pumps the exposure nor recomputes the light every frame.
  const cat = state.walker?.cat;
  const open = cat && state.landscape?.skyVisible ? state.landscape.skyVisible(cat.x, cat.z) : 1;
  const wantShelter = Math.min(1, Math.max(0, (1 - open) / 0.7));
  const shelterNow = performance.now();
  const ease = state.shelterAt === undefined ? 1 : 1 - Math.exp(-Math.min(1, (shelterNow - state.shelterAt) / 1000) / 2.2);
  state.shelterAt = shelterNow;
  state.shelter = (state.shelter ?? wantShelter) + (wantShelter - (state.shelter ?? wantShelter)) * ease;
  const shelter = Math.round(state.shelter * 50) / 50;
  if (state.lightSky !== sky || state.lightWeather !== weather || state.lightShelter !== shelter) {
    state.lighting = lightingAt(sky, weather, shelter);
    state.lightSky = sky;
    state.lightWeather = weather;
    state.lightShelter = shelter;
  }
  const light = state.lighting;
  return {
    resolution: state.output.size,
    pointer: state.pointer,
    time: state.time,
    scene: sky.scene,
    steps: state.settings.cloudSteps,
    seed: (state.seed % 65536) / 65536,
    sun: sky.sun,
    moon: sky.moon,
    celestial: [sky.sidereal, sky.latitude, sky.moonPhase, sky.moonAngle],
    // A neutral clear atmosphere is used if the API is unavailable, and labelled as such.
    weather: [
      weather?.low ?? 0,
      weather?.mid ?? 0,
      weather?.high ?? 0,
      weather?.cover ?? 0,
    ],
    wind: weather?.wind ?? [0, 0],
    rain: weather?.rain ?? 0,
    flight: [view.x, view.y, view.z, view.azimuth],
    pitch: view.pitch,
    light: [...light.direct, light.exposure],
    ambient: [...light.sky, light.night],
    // Filled in per frame for the sky passes; unused by the water pass.
    temporal: [0, 0, 0, 0],
    previous: [0, 0, 0, 0],
    swell: swellUniform(state.seed, weather?.wind ?? [0, 0]),
    // Filled in per frame for the sea passes.
    ocean: [0, 0, 0, state.landscape?.cloudTransmission ?? 1],
    ...skyEventUniforms(sky, weather, light, view),
    // sea-sky-magic: the awakened gifts for the sea and sky (all zero asleep).
    ...magicUniforms(state.magic, { time: state.time, lamp: lampPosition(), lantern: state.boat?.lantern ?? null, night: wakingNight(), reduced: motionPreference.matches }), // boat: lantern; waking: night
  };
}

// waking: how far into night it is (0…1), as the land layer reckons it
// (landscape.js), so the kindled light is the same on the land and the sea.
function wakingNight() {
  const x = Math.max(0, Math.min(1, (state.celestial?.scene ?? 0) - 1));
  return x * x * (3 - 2 * x);
}

// sea-sky-magic: the lighthouse lamp in coast metres (place-lighthouse.js
// puts it ~15 m above the ground at the tower's foot), once the land exists.
function lampPosition() {
  // land-magic: the land's own lamp (angle, lit, coast position), so the
  // beam on the land and its path on the sea are one beam.
  if (state.landscape?.lamp) return state.landscape.lamp;
  if (state.lampPosition !== undefined) return state.lampPosition;
  const pois = state.landscape?.pois;
  if (!pois) return null;
  const tower = pois.find((p) => p.id === "lighthouse");
  state.lampPosition = tower ? { x: tower.x, y: groundHeight(tower.x, tower.z) + 15.2, z: tower.z } : null;
  return state.lampPosition;
}

// sky-events: this frame's sky events. `state.skyEvents.on(fn)` publishes
// each lightning strike ({ type: "lightning", at, strength, bearing,
// distanceKm, thunderDelay }; `at` is in state.time seconds) and meteor;
// `state.skyFrame.landFlash` is the flash's skylight gain for the land.
// `?perf&sky=rainbow|lightning|meteor|...` forces one (see sky-events.js).
function skyEventUniforms(sky, weather, light, view) {
  state.skyEvents ??= createSkyEvents({ seed: state.seed, force: parseSkyForce(window.location.search) });
  state.skyFrame = state.skyEvents.update({
    time: state.time,
    date: state.date,
    celestial: sky,
    weather,
    sunlit: state.landscape?.cloudTransmission ?? null,
    lighting: light,
    view,
    frameSeconds: Math.min(0.05, state.frameMs / 1000),
    // sea-sky-magic: the stars gift's meteors and the meow's falling star.
    magic: { stars: state.magic.levels.stars, finale: state.magic.levels.finale, callAt: state.magic.call?.at, fall: state.magic.fall }, // story: the fall's streak
  });
  return state.skyFrame.uniforms;
}

// The archipelago for the sea (archipelago.js), with the share of the sun
// (or moon) its islands leave visible from the camera, refreshed as either
// moves.
const islandCache = { seed: null, data: null, key: "", texels: new Float32Array(ISLAND_SLOTS * 4) };
function updateIslandTable(texture, view, sky) {
  if (islandCache.seed !== state.seed) {
    islandCache.seed = state.seed;
    islandCache.data = archipelagoUniform(state.seed);
    islandCache.key = "";
  }
  const night = smooth(1, 2, sky.scene);
  const l = sky.sun.map((v, i) => v * (1 - night) + sky.moon[i] * night);
  const n = Math.hypot(...l) || 1;
  const coast = [Math.SQRT1_2 * (l[0] + l[2]) / n, l[1] / n, Math.SQRT1_2 * (l[2] - l[0]) / n];
  const key = `${coast.map((v) => v.toFixed(4))}:${Math.round(view.x * 2)}:${Math.round(view.y * 2)}:${Math.round(view.z * 2)}`;
  if (key !== islandCache.key) {
    islandCache.key = key;
    islandCache.data[0][1] = archipelagoSunVisibility([view.x, view.y, view.z], coast, state.seed);
    islandCache.data.forEach((v, i) => islandCache.texels.set(v, i * 4));
    state.gpu.gpu.queue.writeTexture({ texture }, islandCache.texels, { bytesPerRow: ISLAND_SLOTS * 16 }, [ISLAND_SLOTS, 1]);
  }
}

// The cat walks; the camera follows. Keys are camera-relative.
function updateCat(dt, realDt = dt) {
  const keys = state.keys;
  // thread: in photo mode the cat holds still and the keys move the camera.
  const hold = state.thread.holdsCat;
  const held = (...names) => !hold && names.some((name) => keys.has(name));
  const move = [
    (held("d", "arrowright") ? 1 : 0) - (held("a", "arrowleft") ? 1 : 0),
    (held("w", "arrowup") ? 1 : 0) - (held("s", "arrowdown") ? 1 : 0),
  ];
  if (review?.run && state.time < 27) move[1] = 1;
  if (move[0] || move[1]) dismissHint();
  const walker = state.walker;
  const cat = walker.update(
    dt,
    { move, held: hold, run: held("shift") || Boolean(review?.run && state.time < 27), jump: state.jump && !hold, rain: (state.weather?.rain ?? 0) > 0.5 },
    state.thread.interest(state.landscape.interest),
    realDt,
  );
  state.jump = false;
  if (cat.air > 0 && !hold) state.thread.did("run");
  state.thread.update(dt, realDt);
  boatAfter(dt); // boat:
  hearWildlife();
  for (const event of walker.events.splice(0)) {
    if (event.type === "jump") state.sound.jump();
    if (event.type === "shake") state.sound.shake();
    if (event.type === "splash") {
      // Leaping or bounding into the water.
      const strength = Math.min(1.5, event.speed / 3);
      state.sound.splash(strength, 0);
      state.wake.ring(cat.x, cat.z, 0.6 + strength);
      state.landscape.catSplashed(state.time, strength, cat.waterY);
    }
    if (event.type === "land") {
      let kind = 2;
      for (const front of [true, false])
        for (const side of [-1, 1]) {
          const across = side * 0.03 * CAT_SCALE;
          const along = (front ? 0.12 : -0.1) * CAT_SCALE;
          const sin = Math.sin(cat.heading);
          const cos = Math.cos(cat.heading);
          kind = footstep(side < 0 ? "l" : "r", cat.x + cos * across + sin * along, cat.z - sin * across + cos * along, cat.heading, front, { side: -side, speed: 1 }, true);
        }
      state.sound.land(event.speed, kind, { x: cat.x, z: cat.z, under: walker.surfaceAt?.(cat.x, cat.z) }); // sound: the landing by surface
      state.landscape.catLanded(state.time, Math.min(1.5, event.speed / 3), kind, walker.surface);
    }
  }
  state.sound.setSwim(cat.swim, Math.abs(cat.speed));
  // Purr once settled; chirrup at something new to watch.
  state.sound.setPurr(cat.sit > 0.9 && cat.idle > 12);
  const interest = state.landscape.interest;
  if (interest?.near && state.time - state.lastChirp > 12) {
    state.lastChirp = state.time;
    state.sound.chirrup();
  }
  // The soundscape from where the cat stands.
  const inland = shoreDistance(cat.x, cat.z);
  const seaX = cat.x - ISLAND.x;
  const seaZ = cat.z - ISLAND.z;
  const r = Math.hypot(seaX, seaZ) || 1;
  const yaw = state.flight.azimuth + Math.PI / 4;
  const wind = state.weather?.wind ?? [0, 0];
  state.sound.update({
    time: state.time, swell: swellUniform(state.seed, wind), windVector: wind,
    sea: 1 - smooth(0, 30, inland),
    seaPan: (seaX / r) * Math.cos(yaw) - (seaZ / r) * Math.sin(yaw),
    wind: Math.hypot(wind[0], wind[1]),
    rain: state.weather?.rain ?? 0,
    night: smooth(1, 2, state.celestial.scene),
    trees: smooth(8, 16, inland),
    // sound: where the listener is and what is round it (src/sound/index.js).
    shore: inland,
    cat: { x: cat.x, y: cat.y, z: cat.z, speed: cat.speed, sit: cat.sit, swim: cat.swim, wade: cat.wade, air: cat.air },
    camera: state.walker.camera,
    interest,
    boat: boatSound(),
    levels: state.magic?.levels,
    lamp: state.landscape.lamp,
  });
}

// sound: the boat as the sound engine hears it (src/sound/world.js).
function boatSound() {
  const ride = state.boat?.ride;
  if (!ride?.afloat) return null;
  const s = ride.state;
  const t = ride.tether;
  const stem = BOAT_HALF + 0.02;
  const stretch = t ? Math.hypot(t.x - (s.x + Math.sin(s.heading) * stem), t.z - (s.z + Math.cos(s.heading) * stem)) - t.length : -1;
  return { afloat: true, aboard: ride.aboard, x: s.x, z: s.z, y: s.y ?? 0, speed: Math.hypot(s.vx, s.vz), roll: s.roll, vr: s.vr, stretch };
}

// boat: after the wisp's mind, the boat tows it (boat.js), and its events
// are heard (src/sound/world.js: knock, scrape, launch, slap, creak).
function boatAfter(dt) {
  const boat = state.boat;
  if (!boat) return;
  boat.afterThread(dt, smooth(1, 2, state.celestial?.scene ?? 0));
  const heard = boatSound() ?? boat.ride?.state;
  for (const e of boat.events) {
    if (e.type === "jump") state.sound.jump();
    else state.sound.boatEvent(e, { ...heard, aboard: boat.ride?.aboard });
  }
}

// The landmarks (places.js), the animals (wildlife.js) and the sky's events
// (sky-events.js) join the thread: each is something to find, the animals
// and the lightning are heard, and what the sky is staging swells the score
// and is what a sitting cat's camera turns to watch.
const SKY_FINDS = [["rainbow", "a rainbow"], ["moonbow", "a moonbow"], ["lightning", "lightning over the sea"], ["halo", "a halo round the sun"], ["green-flash", "the green flash"]];
let spectacleList = [];
let spectacleAt = -Infinity;
function joinWorld() {
  state.sound.setWorld({ ...state.landscape.soundWorld, pois: state.landscape.pois }); // sound: plants, roofs, places
  const lower = (p, kind) => ({ ...p, kind, title: p.title.charAt(0).toLowerCase() + p.title.slice(1) });
  state.thread.discoveries.add([
    ...(state.landscape.pois ?? []).map((p) => lower(p, "place")),
    ...(state.boat?.pois ?? []).map((p) => lower(p, "place")), // boat: places only the boat reaches
    // (No creature finds by proximity: an animal is written when it answers
    // an act, with its own line; story-and-wow.md 6.)
    ...SKY_FINDS.map(([id, title]) => ({ id, title, kind: "sky", scope: "island", hold: 1.5, when: spectacleSeen(id) })),
  ]);
  // What the sky is staging, refreshed once a second.
  state.thread.setSpectacles(() => {
    const now = performance.now();
    if (now - spectacleAt > 1000) {
      spectacleAt = now;
      spectacleList = skySpectacles({ date: state.date, celestial: state.celestial, weather: state.weather, seed: state.seed, sunlit: state.landscape?.cloudTransmission ?? 1 })
        .filter((s) => s.active !== false)
        .map((s) => {
          const flat = s.elevation == null ? 0 : (s.elevation * Math.PI) / 180;
          const turn = s.bearing == null ? null : (s.bearing * Math.PI) / 180;
          return { id: s.id, title: s.title, visible: s.strength, direction: turn === null ? undefined : [Math.sin(turn) * Math.cos(flat), Math.sin(flat), Math.cos(turn) * Math.cos(flat)] };
        });
    }
    return spectacleList;
  });
  // Thunder follows each strike by its distance (sound.js delays it).
  state.skyEvents?.on((event) => {
    if (event.type !== "lightning") return;
    state.sound.play("thunder", { distance: event.distanceKm * 1000, gain: 0.5 + 0.5 * event.strength });
    state.thread.discoveries.find?.("lightning");
  });
}

// The animals' voices, from the events their last frame left (wildlife.js).
function hearWildlife() {
  const events = state.landscape.wildlife?.events;
  if (!events?.length) return;
  for (const event of events) state.sound.wild(event); // sound: each animal's voice and reaction (src/sound/world.js)
}

function footstep(leg, x, z, heading, front, gait, silent) {
  return landPaw(state, leg, x, z, heading, front, gait, silent);
}

// worlds: the scene host's swap, at the dip's black (scene-host.js). In:
// the land layer draws the scene in place of the island, and the sky
// canvas is hidden when the scene keeps none of its passes. Out: the
// island's drawables and light come back exactly as they were.
function swapScene(scene) {
  if (scene) {
    state.landscape.enterScene(scene);
    state.keys.clear();
    // (The sea and sky passes' last cost no longer applies: quality.js then
    // weighs the scene's land layer alone.)
    if (!PASSES.some((p) => scene.passes?.[p])) state.gpuMs = 0;
    canvas.style.visibility = PASSES.some((p) => scene.passes?.[p]) ? "" : "hidden";
  } else {
    state.landscape.leaveScene();
    state.keys.clear();
    canvas.style.visibility = "";
    // (The clouds' history is from before; rebuild it from fresh samples.)
    resetSkyHistory();
  }
  note("scene", { id: scene?.id ?? "island" });
}

// worlds: the dip's black veil over both canvases (opacity 0…1, eased),
// made the first time it is needed.
function dipVeil(dark) {
  const opacity = Math.round(dark * dark * (3 - 2 * dark) * 1000) / 1000;
  if (!state.dip) {
    if (opacity <= 0) return;
    state.dip = document.createElement("div");
    state.dip.setAttribute("aria-hidden", "true");
    state.dip.style.cssText = "position:fixed;inset:0;z-index:1;pointer-events:none;background:#000;opacity:0";
    document.body.append(state.dip);
  }
  if (state.dipOpacity !== opacity) {
    state.dipOpacity = opacity;
    state.dip.style.opacity = String(opacity);
  }
}

// worlds: one frame while a scene with no WebGPU pass is in: the scene's
// clock and walker, its sounds, and the land layer's scene render. Nothing
// of the island (sea, wake, gifts, vegetation, wildlife, story) runs.
function renderAway(dt, realDt, cpuStarted, gpuClock) {
  if (!motionPreference.matches) {
    state.time += dt;
    updateAway(dt, realDt);
  }
  state.landscape.renderScene({
    time: state.time,
    dt: motionPreference.matches ? 0 : dt,
    view: state.flight,
    pose: state.walker.cat,
    surface: state.walker.surface,
    onStep: footstep,
  });
  const cpuMs = performance.now() - cpuStarted;
  if (!motionPreference.matches) adaptQuality(gpuClock.deltaTime, cpuMs);
  if (PERF) {
    canvas.dataset.frameIntervalMs = (gpuClock.deltaTime * 1000).toFixed(2);
    canvas.dataset.cpuFrameMs = cpuMs.toFixed(2);
  }
  state.inFrame = false;
  noteFrame(state.flight, state.quality.level);
}

// worlds: the cat in a scene: the same keys as on the island (updateCat),
// its jumps and landings heard, and a quiet soundscape (no sea, wind or
// rain reach it).
function updateAway(dt, realDt) {
  const keys = state.keys;
  const hold = state.thread.holdsCat;
  const held = (...names) => !hold && names.some((name) => keys.has(name));
  const move = [
    (held("d", "arrowright") ? 1 : 0) - (held("a", "arrowleft") ? 1 : 0),
    (held("w", "arrowup") ? 1 : 0) - (held("s", "arrowdown") ? 1 : 0),
  ];
  const walker = state.walker;
  const cat = walker.update(dt, { move, held: hold, run: held("shift"), jump: state.jump && !hold, rain: false }, null, realDt);
  state.jump = false;
  for (const event of walker.events.splice(0)) {
    if (event.type === "jump") state.sound.jump();
    if (event.type === "shake") state.sound.shake();
    if (event.type === "land") {
      const kind = walker.world.kind(cat.x, cat.z, cat.onRock, false);
      state.sound.land(event.speed, kind, { x: cat.x, z: cat.z, under: walker.surfaceAt(cat.x, cat.z) });
      state.landscape.catLanded(state.time, Math.min(1.5, event.speed / 3), kind, walker.surface);
    }
  }
  state.sound.setSwim(cat.swim, Math.abs(cat.speed));
  state.sound.setPurr(cat.sit > 0.9 && cat.idle > 12);
  state.sound.update({
    time: state.time, swell: swellUniform(state.seed, [0, 0]), windVector: [0, 0],
    sea: 0, seaPan: 0, wind: 0, rain: 0,
    night: 1, trees: 0, shore: 1e3,
    cat: { x: cat.x, y: cat.y, z: cat.z, speed: cat.speed, sit: cat.sit, swim: cat.swim, wade: cat.wade, air: cat.air },
    camera: walker.camera, interest: null, boat: null,
    levels: state.magic?.levels, lamp: null,
  });
}

function smooth(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// quality.js: one measurement per frame in, settings and sizes out. The
// cost is GPU time where the platform reports it (the mesh layer's timer
// query plus the WebGPU passes' timestamps, or the CPU's own share if that
// is larger); otherwise the interval between frames, which vsync quantises.
function adaptQuality(deltaTime, cpuMs) {
  if (deltaTime > 0 && deltaTime < 0.12) state.frameMs += (deltaTime * 1000 - state.frameMs) * 0.05;
  // Development fixture captures and `?perf` pins hold their level; and
  // the first seconds after the reveal (shaders and buffers still arriving)
  // say nothing about the steady cost.
  if (review || state.quality.pinned) return;
  if (state.revealedAt === undefined || performance.now() - state.revealedAt < 2500) return;
  const frameMs = intervalCost(state.frameMsActual / 1000, settled());
  const mesh = state.landscape?.gpuMs ?? null;
  let sample;
  if (mesh !== null) {
    // Without pass timestamps the sky and sea are taken as a third of the
    // mesh layer (they measured a fifth to a half of the frame).
    sample = { cost: Math.max(cpuMs, mesh + (state.gpuMs ?? mesh * 0.3)), source: "gpu" };
  } else {
    // Settled 30 fps pacing is intentional, not evidence of missed work.
    if (!frameMs) return;
    sample = { cost: frameMs, source: "interval" };
  }
  const level = state.quality.level;
  // stability: the budget restores only while the camera moves, and sheds
  // at rest only when it cannot help it (quality.js).
  const view = state.flight;
  const pose = (state.budgetPose ??= [NaN, 0, 0, 0, 0]);
  const moved = Math.abs(view.x - pose[0]) + Math.abs(view.y - pose[1]) + Math.abs(view.z - pose[2]) > 0.002 || Math.abs(view.azimuth - pose[3]) + Math.abs(view.pitch - pose[4]) > 0.0005;
  pose[0] = view.x; pose[1] = view.y; pose[2] = view.z; pose[3] = view.azimuth; pose[4] = view.pitch;
  const now = performance.now() / 1000;
  if (moved) state.budgetMoved = now;
  const still = now - (state.budgetMoved ?? 0) > 0.5;
  state.quality = stepQuality(state.quality, { now, still, frameMs, ...sample });
  // Applied before the next frame (tick), never inside this one: resizing
  // the sea's swap chain after its texture was acquired destroys it before
  // the submit.
  if (state.quality.level !== level) {
    state.qualityChanged = true;
    note("quality", { from: level, to: state.quality.level, cost: Math.round(sample.cost) });
  }
}

function applyQuality() {
  state.settings = qualitySettings(state.quality);
  state.landscape?.setQuality(state.settings);
  applySizes();
  if (PERF) canvas.dataset.quality = String(state.quality.level);
}

function currentSizes() {
  return renderSizes({
    unified,
    width: window.innerWidth,
    height: window.innerHeight,
    dpr: window.devicePixelRatio || 1,
    light: LIGHT,
    reveal: state.reveal,
    photo: state.photoPixels,
    grid: UNIFIED_GRID,
  }, state.settings);
}

// Resizes only the layers whose size changed: a land or sea step keeps the
// cloud history; only a new sky size has to rebuild it.
function applySizes() {
  // A resize inside a frame destroys textures that frame already uses
  // (Dawn: "Destroyed texture used in a submit"): `?perf` counts any.
  if (state.inFrame && PERF) canvas.dataset.midFrameResizes = String(Number(canvas.dataset.midFrameResizes ?? 0) + 1);
  const sizes = currentSizes();
  const old = state.sizes;
  state.sizes = sizes;
  const changed = (key) => !old || old[key][0] !== sizes[key][0] || old[key][1] !== sizes[key][1];
  for (const key of ["land", "sea", "sky"]) if (old && changed(key)) note("resize", { layer: key, from: old[key], to: sizes[key], boundary: !!state.atBoundary });
  if (changed("sea")) state.output?.resize(sizes.sea);
  if (changed("sky") || changed("cloud")) {
    state.skyTarget?.read.resize(sizes.sky);
    state.skyTarget?.write.resize(sizes.sky);
    state.cloudTarget?.resize(sizes.cloud);
    resetSkyHistory();
  }
  state.landscape?.resize(window.innerWidth, window.innerHeight, sizes.land);
  renderStill();
}

// The display's refresh rate, from the first second of animation frames:
// 40 fps is only offered where it paces evenly (120 Hz, not 60).
function measureRefresh(timestamp) {
  const samples = (state.refreshSamples ??= []);
  if (state.refreshHz || samples.length > 120) return;
  if (state.refreshLast) samples.push(timestamp - state.refreshLast);
  state.refreshLast = timestamp;
  if (samples.length < 90) return;
  const sorted = samples.slice().sort((a, b) => a - b);
  const period = sorted[Math.floor(sorted.length * 0.25)];
  if (!(period > 2 && period < 40)) return;
  state.refreshHz = 1000 / period;
  if (!state.quality.pinned && state.quality.level === 0) {
    state.quality = createQualityState(qualityLadder(baseSettings({ light: LIGHT, dpr: window.devicePixelRatio || 1 }), { refresh: state.refreshHz, unified }));
  }
}

function settled() {
  const cat = state.walker?.cat;
  return !!cat && cat.idle > 6 && performance.now() - state.lastInput > 6000 && !state.keys.size
    && !storyInMotion(state.thread?.journey, state.magic?.waking);
}

// photo-mode: a larger render of the frame, and both canvases handed back
// in the same task (a canvas stays readable until the task that drew it
// ends, so neither needs preserveDrawingBuffer). restore() puts the live
// view back before anything is shown.
const PHOTO_PIXELS = LIGHT ? 1200000 : 3600000;
function capturePhoto() {
  if (!state.gpu || !state.renderFrame || state.reveal < 1) return null;
  const pixels = photoSize(PHOTO_PIXELS, 2);
  state.photoPixels = pixels;
  applySizes();
  // Four frames: one per cloud jitter, so the clouds are whole.
  resetSkyHistory();
  for (let i = 0; i < 4; i++) frame(state.gpu, state.renderFrame);
  return {
    layers: state.landscape.native ? [canvas] : [canvas, document.querySelector("#landscape")],
    width: pixels[0],
    height: pixels[1],
    restore() {
      state.photoPixels = null;
      applySizes();
      for (let i = 0; i < 2; i++) frame(state.gpu, state.renderFrame);
    },
  };
}

function photoSize(budget, most = 1) {
  const width = window.innerWidth;
  const height = window.innerHeight;
  const scale = Math.min(most, Math.sqrt(budget / (width * height)));
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}

// dawn-lapse: preview a (fractional, unwrapped) minute; the labels are
// written only when asked (a few times a second), the sky every frame.
function previewAt(minutes, labels = true) {
  state.debugMinutes = minutes;
  if (labels) updateTime();
  else {
    state.date = previewDate(minutes, review?.date ?? clockNow());
    state.celestial = skyAt(state.date);
  }
}

function syncLoop() {
  cancelAnimationFrame(state.raf);
  state.raf = 0;
  state.lastFrame = null;
  state.pacer = {};
  if (!state.gpu || !state.renderFrame || document.hidden) return;
  if (motionPreference.matches) renderStill();
  else state.raf = requestAnimationFrame(tick);
}

// Optional local diagnostic. Count rendered callbacks only, excluding
// idle tabs, and update the DOM at most once per second.
const showFps = new URLSearchParams(location.search).has("fps");
let meter, elapsedMs = 0, frames = 0, worstMs = 0;
function measureCadence(ms) {
  if (ms <= 0 || ms >= 1000) {
    elapsedMs = frames = worstMs = 0;
    return;
  }
  elapsedMs += ms;
  frames++;
  worstMs = Math.max(ms, worstMs);
  if (elapsedMs < 1000) return;
  if (!meter) {
    meter = document.createElement("div");
    meter.setAttribute("aria-hidden", "true");
    meter.style.cssText = "position:fixed;left:12px;bottom:12px;z-index:9999;pointer-events:none;background:#101819dc;color:white;padding:5px 9px;border-radius:6px;font:12px monospace";
    document.body.append(meter);
  }
  const fps = Math.round(frames * 1000 / elapsedMs);
  meter.textContent = `${fps}/${state.targetFps} fps · worst ${Math.round(worstMs)} ms · ${unified ? "unified" : "classic"} · Q${state.quality.level}`;
  elapsedMs = frames = worstMs = 0;
}

function tick(timestamp) {
  state.raf = requestAnimationFrame(tick);
  // Keep the queue short while the first frame is still on the GPU.
  // The veil polls its own fences independently of this animation loop.
  if (state.firstFrame && !state.warming && state.revealedAt === undefined) {
    state.lastFrame = null;
    return;
  }
  measureRefresh(timestamp);
  // quality: the budget may pace below 60 under sustained load.
  const targetFps = Math.min(settled() ? IDLE_FPS : ACTIVE_FPS, state.settings.fps);
  // (A DOM write only when the pacing changes, not every display refresh.)
  if (targetFps !== state.targetFps) {
    state.targetFps = targetFps;
    canvas.dataset.targetFps = String(targetFps);
  }
  if (!frameDue(state.pacer, timestamp, targetFps)) return;
  // quality: a new level's sizes, at the frame boundary.
  if (state.qualityChanged || state.sizesPending) {
    state.atBoundary = true;
    if (state.qualityChanged) applyQuality();
    else applySizes();
    state.qualityChanged = state.sizesPending = false;
    state.atBoundary = false;
  }
  state.frameMsActual = state.lastFrame === null ? 0 : timestamp - state.lastFrame;
  if (state.warming && state.revealedAt === undefined) {
    state.readyFrames = state.frameMsActual > 0 && state.frameMsActual < 42 ? state.readyFrames + 1 : 0;
  }
  state.lastFrame = timestamp;
  frame(state.gpu, state.renderFrame);
  if (showFps) measureCadence(state.frameMsActual);
}

function renderStill() {
  if (
    motionPreference.matches &&
    state.gpu &&
    state.renderFrame &&
    !document.hidden
  ) {
    // Four frames: one per cloud jitter, so a still has full-resolution clouds.
    resetSkyHistory();
    for (let i = 0; i < 4; i++) frame(state.gpu, state.renderFrame);
  }
}

// Sub-pixel order within each 2x2 block: diagonals first, so two frames
// already cover the block evenly.
const JITTER = [[0, 0], [1, 1], [1, 0], [0, 1]];

// Discontinuities (time scrubbing, new weather, a resize, returning home)
// make last frame's clouds useless: rebuild them from fresh samples.
function resetSkyHistory() {
  state.skyFrames = 0;
  state.previousView = null;
}

function useFallback(error) {
  cancelAnimationFrame(state.loadingRaf);
  loading.fail(error);
  state.thread?.fallback();
  document.body.dataset.renderer = "fallback";
  cancelAnimationFrame(state.raf);
  const gpu = state.gpu;
  state.gpu = null;
  state.output = null;
  // The targets die with the device: a later resize (the window's, or a
  // pending reveal step) must not touch them.
  state.skyTarget = null;
  state.cloudTarget = null;
  clearTimeout(state.resumeWarmup);
  state.renderFrame = null;
  gpu?.dispose();
  state.landscape?.dispose();
  state.landscape = null;
  console.warn("Using the static sky fallback:", error);
}

function stopAtmosphere() {
  state.disposed = true;
  clearTimeout(state.resumeWarmup);
  events.abort();
  clearInterval(state.clockTimer);
  clearInterval(state.weatherTimer);
  state.weatherRequest?.abort();
  cancelAnimationFrame(state.raf);
  cancelAnimationFrame(state.loadingRaf);
  loading.dispose();
  state.thread?.dispose();
  state.sound.dispose();
  state.gpu?.dispose();
  state.landscape?.dispose();
}

if (import.meta.hot) import.meta.hot.dispose(stopAtmosphere);
