// The render budget: what every layer draws at, and what to give up first
// when the GPU cannot keep up. Pure (no DOM, no GPU): main.js feeds it
// measurements and applies the settings it returns; tests/quality.test.js
// drives it with synthetic load.
//
// Classic keeps land separate. Its resolution
// and MSAA are fixed for the session (chosen from the device, never changed
// at run time in either direction): a budget that moved the land across a
// 1.44× range made sharpness visibly wander and park at the bottom, and an
// MSAA toggle reallocates and changes every edge. The ladder sheds only
// what the visitor cannot see change: the shadow map's refresh cadence and
// the cloud march steps; the sky and cloud scale (they upscale smoothly);
// the sea's scale; vegetation detail distance (a LOD bias, which the land
// layer eases in over seconds, never steps); then a steady 40 or 30 fps.
// And the governor changes level rarely: a level holds for seconds at
// least, a restore waits for long headroom and for the camera to move, and
// a restore that fails backs off for longer each time.

// Each step is applied on top of the ones before it. Steps that change
// nothing for a budget are dropped from that budget's ladder, so every
// level costs less than the one above.
export const STEPS = [
  { shadowSlices: 8, cloudSteps: 32 },
  { skyScale: 0.75 },
  { seaScale: 0.82 },
  { seaScale: 0.68 },
  { lodBias: 0.85 },
  { lodBias: 0.72 },
  { fps: 40 },
  { fps: 30 },
];

// Full quality on each budget. `msaa` is the mesh layer's sample count,
// fixed for the session: 4 where the land renders at its native size
// (dpr ≤ 1.25), 2 on high-DPI screens, where two samples at more pixels
// look sharper for the same cost (rocks fade at the waterline by
// alpha-to-coverage, so 2 is the desktop floor), none on the light budget.
// `shadowSlices` is how many frames a sun shadow refresh is spread over;
// `lodBias` scales every vegetation LOD distance; `landScale` is the land's
// size relative to its budget (always 1: the land never changes size).
export function baseSettings({ light = false, dpr = 2 } = {}) {
  const hidpi = !light && dpr > 1.25;
  return {
    shadowSlices: 4,
    cloudSteps: light ? 32 : 44,
    skyScale: 1,
    seaScale: 1,
    lodBias: 1,
    msaa: light ? 0 : hidpi ? 2 : 4,
    fps: 60,
    landScale: 1,
  };
}

// The levels of one budget, best first. A pace is only offered where the
// display can hold it evenly (40 fps on 120 Hz, not on 60 Hz, where it
// would alternate one and two refreshes).
export function qualityLadder(base, { refresh = 60, unified = false } = {}) {
  const ladder = [{ ...base }];
  for (const step of STEPS) {
    if (step.fps && Math.abs(refresh / step.fps - Math.round(refresh / step.fps)) > 0.08) continue;
    const previous = ladder[ladder.length - 1];
    const next = { ...previous };
    for (const [key, value] of Object.entries(step)) {
      // Only classic slices the shadow map. On light WebGPU, clouds
      // already start at 32 steps, so the first rung otherwise burns
      // a full dwell interval without reducing any work.
      if (unified && key === "shadowSlices") continue;
      // A step only ever sheds: never raises what the budget starts below
      // (more shadow slices is the cheaper direction).
      next[key] = key === "shadowSlices" ? Math.max(previous[key], value) : Math.min(previous[key], value);
    }
    if (Object.keys(next).some((key) => next[key] !== previous[key])) ladder.push(next);
  }
  return ladder;
}

// Pixel budgets. The sky and clouds upscale smoothly; the sea is sharper;
// the land sharpest (MSAA'd geometry). The desktop land budget (1.94 MP at
// MSAA 2) costs about what 1.6 MP at MSAA 4 did, measured whole-frame
// (November 2026).
export const BUDGET = {
  desktop: { landPixels: 1940000, landDpr: 1.5, seaPixels: 1500000, seaDpr: 1.5, skyPixels: 450000 },
  light: { landPixels: 800000, landDpr: 1.5, seaPixels: 650000, seaDpr: 1.25, skyPixels: 220000 },
};

// Every layer's render size, decided here and nowhere else. `viewport` is
// the CSS size and device pixel ratio; `reveal` (a fraction) renders every
// layer on one coarse grid; `photo` ([w, h]) is a still's size.
export function renderSizes({ unified = false, width, height, dpr = 1, light = false, reveal = 1, photo = null, grid = null }, settings) {
  const budget = light ? BUDGET.light : BUDGET.desktop;
  const css = Math.max(1, width * height);
  const size = (scale) => [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
  if (reveal < 1) {
    const grid = [Math.max(1, Math.ceil(width * reveal)), Math.max(1, Math.ceil(height * reveal))];
    return { land: grid, sea: grid, sky: grid, cloud: half(grid) };
  }
  if (photo) {
    const sky = size(Math.min(1, Math.sqrt((budget.skyPixels * 2) / css)));
    return { land: photo, sea: photo, sky, cloud: half(sky) };
  }
  const fit = Math.min(dpr, budget.landDpr, Math.sqrt(budget.landPixels / css));
  const land = size(fit * (settings.landScale ?? 1));
  const sea = size(Math.min(dpr, budget.seaDpr, Math.sqrt(budget.seaPixels / css)) * settings.seaScale);
  const sky = size(Math.min(1, Math.sqrt(budget.skyPixels / css)) * settings.skyScale);
  // Native WebGPU uses one pixel grid for colour, coverage and the ocean.
  // Four samples per desktop pixel. Treat seaScale as an area fraction
  // here to limit shifts in silhouette sharpness when under load.
  if (unified) {
    // Experiment (`grid=land`): the shared grid at classic's land size, so
    // land sharpness matches classic; the sea steps do not move it.
    if (grid === "land") return { land, sea: land, sky, cloud: half(sky) };
    const shared = size(Math.min(fit, Math.sqrt(budget.seaPixels / css)) * Math.sqrt(settings.seaScale));
    return { land: shared, sea: shared, sky, cloud: half(sky) };
  }
  return { land, sea, sky, cloud: half(sky) };
}

// The temporal clouds march one pixel of every 2×2 block per frame.
function half([w, h]) {
  return [Math.ceil(w / 2), Math.ceil(h / 2)];
}

// The governor. A measurement is a frame's cost in milliseconds: GPU time
// where the platform reports it (`source: "gpu"`), else the interval
// between rendered frames, which vsync quantises (`source: "interval"`);
// `still` is true while the camera is at rest. Separate thresholds shed
// and restore, so it never sits on a boundary flipping.
export const TUNING = {
  // `restoreOnTime`: the restore threshold while delivery intervals are
  // known and on time. GPU timers read high under vsync (a GPU that is not
  // pressed clocks down, and other apps' work counts). Measured on an M4:
  // timers summed to 17 ms on a route whose frames all arrived on time and
  // whose whole frame cost 11.6 ms unthrottled.
  gpu: { shed: 0.9, restore: 0.6, restoreOnTime: 0.75 },
  // A frame this far over its period is late; this share of late frames is
  // the evidence that the timers are right about an overload.
  lateFrame: 1.25,
  lateShare: 0.1,
  // Intervals never fall below the frame period, so restoring can only be
  // tried, with growing patience, while frames are on time.
  interval: { shed: 1.22, restore: 1.06 },
  // A cost this far over the frame is a stutter: shed sooner.
  severe: 1.6,
  // Seconds: the cost average's time constant; how long after a change
  // before its effect is judged.
  smoothing: 0.8,
  settle: 1,
  // How long the cost must stay over before a shed: moving, at rest (where
  // a change is easiest to see, so only when unavoidable), and severe.
  shedAfter: 3,
  shedAfterStill: 8,
  shedAfterSevere: 1,
  // No two changes closer than this (a severe overload: `dwellSevere`).
  dwell: 8,
  dwellSevere: 2,
  // A restore needs this long since the last change, this long of
  // sustained headroom, and the camera moving.
  restoreDwell: 30,
  restoreAfter: 10,
  // A failed restore makes the next try at that level wait twice as long.
  retry: 60,
  maxRetry: 600,
  // A restore shed again within this many seconds counts as failed.
  failWindow: 40,
};

export function createQualityState(ladder) {
  return {
    ladder,
    level: 0,
    missed: 0,
    cost: null,
    source: null,
    changed: -Infinity,
    over: 0,
    under: 0,
    retry: ladder.map(() => TUNING.retry),
    notBefore: ladder.map(() => -Infinity),
    restoredAt: -Infinity,
    pinned: false,
  };
}

// One measurement in; the (new) state out. `now` is seconds; `cost` ms;
// `source` "gpu" or "interval"; `still` the camera at rest. Never mutates
// `state`.
export function stepQuality(state, { now, cost, source, still = false, frameMs }) {
  if (state.pinned || !(cost > 0) || !Number.isFinite(cost)) return state;
  const s = { ...state };
  if (source !== s.source) {
    s.source = source;
    s.cost = null;
  }
  // Ignore what was measured before the last change took effect.
  if (now - s.changed < TUNING.settle) return s;
  const dt = s.lastSample === undefined ? 1 / 60 : Math.min(0.25, Math.max(0, now - s.lastSample));
  s.lastSample = now;
  const k = 1 - Math.exp(-dt / TUNING.smoothing);
  s.cost = s.cost === null ? cost : s.cost + (cost - s.cost) * k;
  const tune = TUNING[source] ?? TUNING.interval;
  const period = 1000 / s.ladder[s.level].fps;
  // GPU timers miss browser scheduling and presentation delays. Require
  // a sustained shortfall before acting, even with a healthy timer.
  s.missed = frameMs > period * 1.5 ? s.missed + dt : 0;
  if (s.missed >= 1 && s.level < s.ladder.length - 1 && now - s.changed >= TUNING.dwellSevere) {
    // Under 24 fps at a 60 fps target, reach the first cheaper water
    // pass immediately instead of waiting through two cloud-only steps.
    const water = frameMs >= period * 2.5 ? s.ladder.findIndex(l => l.seaScale < 1) : -1;
    return change(s, Math.max(s.level + 1, water), now);
  }
  // Where delivery intervals are known (`frameMs`; 0 while pacing is
  // deliberately idle), a GPU timer alone does not shed: frames must also be
  // arriving late. Shedding on the timer alone walked a Mac that never
  // missed a frame down the whole ladder within a minute.
  const paced = source === "gpu" && frameMs !== undefined;
  if (paced && frameMs > 0) s.late = (s.late ?? 0) + ((frameMs > period * TUNING.lateFrame ? 1 : 0) - (s.late ?? 0)) * k;
  const onTime = paced && (frameMs === 0 || (s.late ?? 0) < TUNING.lateShare);
  const severe = s.cost > TUNING.severe * period * (source === "interval" ? tune.shed : 1);
  const over = s.level < s.ladder.length - 1 && s.cost > tune.shed * period && !onTime;
  s.over = over ? s.over + dt : 0;
  const since = now - s.changed;
  const patience = severe ? TUNING.shedAfterSevere : still ? TUNING.shedAfterStill : TUNING.shedAfter;
  if (over && s.over >= patience && since >= (severe ? TUNING.dwellSevere : TUNING.dwell)) return change(s, s.level + 1, now);
  const up = s.level - 1;
  const clean = paced && frameMs > 0 && (s.late ?? 0) < TUNING.lateShare / 5;
  const roomy = s.missed === 0 && up >= 0 && s.cost < (clean ? tune.restoreOnTime : tune.restore) * (1000 / s.ladder[up].fps);
  s.under = roomy ? s.under + dt : 0;
  if (roomy && !still && s.under >= TUNING.restoreAfter && since >= TUNING.restoreDwell && now >= s.notBefore[up]) return change(s, up, now);
  return s;
}

function change(s, level, now) {
  const next = { ...s, level, changed: now, missed: 0, late: 0, over: 0, under: 0, cost: null, lastSample: undefined };
  if (level > s.level && now - s.restoredAt < TUNING.failWindow) {
    // The level just restored could not hold: back off before retrying it.
    const failed = s.level;
    next.retry = s.retry.slice();
    next.notBefore = s.notBefore.slice();
    next.notBefore[failed] = now + s.retry[failed];
    next.retry[failed] = Math.min(TUNING.maxRetry, s.retry[failed] * 2);
  }
  next.restoredAt = level < s.level ? now : s.restoredAt;
  return next;
}

// Hold a level (QA captures, review fixtures); `null` releases it.
export function pinQuality(state, level) {
  if (level === null || level === undefined) return { ...state, pinned: false };
  const clamped = Math.max(0, Math.min(state.ladder.length - 1, level));
  return { ...state, level: clamped, pinned: true, cost: null, over: 0, under: 0 };
}

export function qualitySettings(state) {
  return state.ladder[state.level];
}

// The LOD bias the land layer draws with, eased toward the budget's at most
// `rate` per second (`eased`), and what it hands the vegetation: that value
// in steps of `quantum` (`drawn`). Each step moves every fade band by 1%,
// which the per-instance fades absorb, and repacks only every few frames; a
// whole 15% step at once moved every band in view in one frame.
export function easeBias(eased, target, dt, { rate = 0.06, quantum = 0.01 } = {}) {
  const step = Math.min(Math.abs(target - eased), rate * Math.max(0, dt));
  const next = eased + Math.sign(target - eased) * step;
  const drawn = Math.abs(target - next) < 1e-6 ? target : Math.round(next / quantum) * quantum;
  return { eased: next, drawn };
}

// Keep sustained single-digit FPS visible to the governor. Bound isolated
// stalls and exclude tab suspensions and deliberate idle pacing.
export function intervalCost(seconds, idle) {
  if (idle || !(seconds > 0 && seconds < 1)) return 0;
  return Math.min(100, seconds * 1000);
}

// Preserve fractional progress on displays whose refresh is not a
// multiple of the cap. Discard debt after a stall or a change in pace.
export function frameDue(pacer, timestamp, fps) {
  const period = 1000 / fps;
  if (pacer.fps !== fps || timestamp - pacer.next >= period) {
    pacer.fps = fps;
    pacer.next = timestamp + period;
    return true;
  }
  if (timestamp + 1 < pacer.next) return false;
  pacer.next += period;
  return true;
}

// A scripted camera or light can be moving while the player stands still.
// Ordinary hovering and a paused QA fixture must still allow idle pacing.
export function storyInMotion(journey, waking) {
  if (journey?.ceremony || (waking && !waking.frozen)) return true;
  const mode = journey?.mind?.mode;
  return mode === "fall" || mode === "rise" || mode === "dive";
}
