import test from "node:test";
import assert from "node:assert/strict";
import {
  intervalCost,
  frameDue,
  storyInMotion,
  STEPS,
  TUNING,
  baseSettings,
  qualityLadder,
  renderSizes,
  createQualityState,
  stepQuality,
  pinQuality,
  qualitySettings,
  easeBias,
} from "../src/quality.js";

// Feed `seconds` of frames at `fps` with a constant cost; the camera moving
// unless `still`.
function run(state, { from = 0, seconds, cost, source = "gpu", fps = 60, still = false }) {
  let s = state;
  let now = from;
  const levels = [];
  for (let i = 0; i < seconds * fps; i++) {
    now = from + i / fps;
    s = stepQuality(s, { now, cost: typeof cost === "function" ? cost(s, now) : cost, source, still: typeof still === "function" ? still(now) : still });
    levels.push(s.level);
  }
  return { state: s, now, levels };
}

// Times (seconds) at which the level changed.
function changes(levels, fps = 60, from = 0) {
  const out = [];
  for (let i = 1; i < levels.length; i++) if (levels[i] !== levels[i - 1]) out.push(from + i / fps);
  return out;
}

test("the ladder sheds only what the visitor cannot see change, in order", () => {
  const ladder = qualityLadder(baseSettings({ dpr: 2 }));
  const order = [];
  for (let i = 1; i < ladder.length; i++) {
    const changed = Object.keys(ladder[i]).filter((k) => ladder[i][k] !== ladder[i - 1][k]);
    order.push(...changed.map((k) => `${k}:${ladder[i][k]}`));
  }
  assert.deepEqual(order, [
    "shadowSlices:8", "cloudSteps:32", "skyScale:0.75", "seaScale:0.82",
    "seaScale:0.68", "lodBias:0.85", "lodBias:0.72", "fps:30",
  ]);
  for (let i = 1; i < ladder.length; i++) assert.notDeepEqual(ladder[i], ladder[i - 1]);
});

test("the land's resolution and MSAA are fixed for the session on every budget", () => {
  assert.ok(STEPS.every((s) => !("landScale" in s) && !("msaa" in s)));
  for (const options of [{ dpr: 2 }, { dpr: 1 }, { light: true }]) {
    const ladder = qualityLadder(baseSettings(options));
    const sizes = ladder.map((l) => renderSizes({ width: 1440, height: 900, dpr: options.dpr ?? 2, light: options.light }, l).land.join("x"));
    assert.equal(new Set(sizes).size, 1, `land sizes ${[...new Set(sizes)]}`);
    assert.equal(new Set(ladder.map((l) => l.msaa)).size, 1);
  }
  assert.equal(baseSettings({ dpr: 1 }).msaa, 4);
  assert.equal(baseSettings({ dpr: 2 }).msaa, 2);
  assert.equal(baseSettings({ light: true }).msaa, 0);
});

test("40 fps is offered only where the display paces it evenly", () => {
  const paces = (refresh) => [...new Set(qualityLadder(baseSettings(), { refresh }).map((l) => l.fps))];
  assert.deepEqual(paces(60), [60, 30]);
  assert.deepEqual(paces(120), [60, 40, 30]);
});

test("the light budget never gains MSAA and keeps its cheaper clouds", () => {
  const ladder = qualityLadder(baseSettings({ light: true }));
  assert.ok(ladder.every((l) => l.msaa === 0));
  assert.ok(ladder.every((l) => l.cloudSteps === 32));
});

test("render sizes: land, sea and sky from one place", () => {
  const settings = baseSettings({ dpr: 2 });
  const retina = renderSizes({ width: 1440, height: 900, dpr: 2 }, settings);
  // A Retina laptop's land at its pixel budget (0.61 of native linear).
  assert.ok(Math.abs(retina.land[0] * retina.land[1] - 1.94e6) < 0.02e6);
  assert.ok(retina.sea[0] * retina.sea[1] <= 1.52e6);
  assert.deepEqual(retina.cloud, [Math.ceil(retina.sky[0] / 2), Math.ceil(retina.sky[1] / 2)]);
  // A small window at 1x renders at its own size.
  const small = renderSizes({ width: 800, height: 600, dpr: 1 }, baseSettings({ dpr: 1 }));
  assert.deepEqual(small.land, [800, 600]);
  assert.deepEqual(small.sea, [800, 600]);
  // A coarse grid and a photo override the budget.
  const grid = renderSizes({ width: 1440, height: 900, dpr: 2, reveal: 1 / 8 }, settings);
  assert.deepEqual(grid.land, [180, 113]);
  assert.deepEqual(renderSizes({ width: 1440, height: 900, dpr: 2, photo: [2400, 1500] }, settings).land, [2400, 1500]);
});

test("light load holds full quality", () => {
  const { levels } = run(createQualityState(qualityLadder(baseSettings())), { seconds: 60, cost: 9 });
  assert.ok(levels.every((l) => l === 0));
});

test("sustained load sheds one level at a time, never two changes within the dwell", () => {
  // Each level saves 8% of the cost; 19 ms at full quality (moderate, not severe).
  const cost = (s) => 19 * Math.pow(0.92, s.level);
  const { state, levels } = run(createQualityState(qualityLadder(baseSettings())), { seconds: 90, cost });
  for (let i = 1; i < levels.length; i++) assert.ok(Math.abs(levels[i] - levels[i - 1]) <= 1);
  const at = changes(levels);
  for (let i = 1; i < at.length; i++) assert.ok(at[i] - at[i - 1] >= TUNING.dwell - 1e-6, `changes ${at}`);
  // Settled where it fits, and only shed (no restore under the same load).
  assert.ok(cost(state) < 0.9 * (1000 / qualitySettings(state).fps));
  assert.ok(levels.every((l, i) => i === 0 || l >= levels[i - 1]));
});

test("a stutter (severe overload) sheds within seconds", () => {
  const ladder = qualityLadder(baseSettings());
  const { state, levels } = run(createQualityState(ladder), { seconds: 20, cost: 45 });
  assert.ok(state.level >= 4, `level ${state.level}`);
  assert.ok(levels.indexOf(1) / 60 < 3);
});

test("at rest it sheds only when it must, and never restores", () => {
  const ladder = qualityLadder(baseSettings());
  // A brief overload while still (5 s) changes nothing: a moving camera would have shed.
  const brief = (s, now) => (now < 5 ? 17 : 9);
  assert.ok(run(createQualityState(ladder), { seconds: 30, cost: brief, still: true }).levels.every((l) => l === 0));
  assert.ok(run(createQualityState(ladder), { seconds: 30, cost: brief }).levels.some((l) => l > 0));
  // Shed under load, then the load goes while the camera stays still: hold.
  const loaded = run(createQualityState(ladder), { seconds: 30, cost: 30 });
  const held = run(loaded.state, { from: loaded.now, seconds: 120, cost: 6, still: true });
  assert.ok(held.levels.every((l) => l === loaded.state.level));
  // The camera moves: restores, slowly, one level per dwell.
  const moving = run(held.state, { from: held.now, seconds: 400, cost: 6 });
  assert.equal(moving.state.level, 0);
  const at = changes(moving.levels, 60, held.now);
  for (let i = 1; i < at.length; i++) assert.ok(at[i] - at[i - 1] >= TUNING.restoreDwell - 1e-6);
});

test("no oscillation on a boundary: a failed restore backs off for longer each time", () => {
  // Level 3 has headroom enough to tempt a restore; level 2 cannot hold.
  const cost = (s) => (s.level >= 3 ? 9.5 : 15.8);
  const ladder = qualityLadder(baseSettings());
  const { levels } = run(createQualityState(ladder), { seconds: 900, cost });
  const at = changes(levels);
  // Down to 3, then a handful of failed restores whose gaps keep growing.
  assert.ok(at.length < 12, `${at.length} changes in 15 minutes`);
  const restores = [];
  for (let i = 1; i < levels.length; i++) if (levels[i] < levels[i - 1]) restores.push(i / 60);
  for (let i = 2; i < restores.length; i++) assert.ok(restores[i] - restores[i - 1] > restores[i - 1] - restores[i - 2]);
});

test("quantised intervals: sheds when frames are missed, without saw-tooth", () => {
  const ladder = qualityLadder(baseSettings());
  const interval = (s) => (s.level < 4 ? 33.3 : 16.7);
  const { state, levels } = run(createQualityState(ladder), { seconds: 300, cost: interval, source: "interval" });
  assert.ok(state.level >= 4 && state.level <= 5);
  // Down four, then a few probes back up whose gaps double (60, 120, 240 s).
  assert.ok(changes(levels).length <= 10, `${changes(levels).length} changes`);
});

test("a pinned level holds whatever the load", () => {
  const ladder = qualityLadder(baseSettings());
  const pinned = pinQuality(createQualityState(ladder), 2);
  const { state } = run(pinned, { seconds: 10, cost: 40 });
  assert.equal(state.level, 2);
  const released = run(pinQuality(state, null), { seconds: 10, cost: 40 });
  assert.ok(released.state.level > 2);
  assert.equal(stepQuality(createQualityState(ladder), { now: 1, cost: NaN, source: "gpu" }).cost, null);
});

test("the LOD bias eases over seconds in 1% steps, never jumps", () => {
  let eased = 1;
  const drawn = [];
  for (let i = 0; i < 60 * 5; i++) {
    const b = easeBias(eased, 0.85, 1 / 60);
    eased = b.eased;
    drawn.push(b.drawn);
  }
  for (let i = 1; i < drawn.length; i++) assert.ok(Math.abs(drawn[i] - drawn[i - 1]) <= 0.0100001);
  assert.equal(drawn[drawn.length - 1], 0.85);
  // It takes about 2.5 s, not one frame.
  const reached = drawn.indexOf(0.85) / 60;
  assert.ok(reached > 2 && reached < 3, `${reached} s`);
  // The values handed on are exact steps, so the vegetation repacks only on a step.
  assert.ok(new Set(drawn).size <= 17);
});

test("unified keeps coverage aligned while both ocean steps shed pixels", () => {
  for (const light of [true, false]) {
    const viewport = { unified: true, width: 1728, height: 1117, dpr: 2, light };
    let previous = Infinity;
    for (const seaScale of [1, 0.82, 0.68]) {
      const settings = { ...baseSettings({ light }), seaScale };
      const { land, sea } = renderSizes(viewport, settings);
      assert.deepEqual(land, sea);
      assert.ok(land[0] * land[1] < previous);
      previous = land[0] * land[1];
      assert.deepEqual(renderSizes({ ...viewport, photo: [3000, 2000] }, settings).land, [3000, 2000]);
    }
  }
});

test("slow frames trigger adaptation even below eight fps", () => {
  let s = createQualityState(qualityLadder(baseSettings()));
  for (let i = 0; i < 60; i++) {
    s = stepQuality(s, { now: i / 6, cost: intervalCost(1 / 6, false), source: "interval" });
  }
  assert.ok(s.level > 0);
  assert.equal(intervalCost(1 / 30, true), 0);
  assert.equal(intervalCost(4, false), 0);
});

test("frame limiter holds the requested average across uneven display rates", () => {
  for (const hz of [60, 75, 90, 100, 120, 144, 165, 240]) {
    for (const fps of [30, 60]) {
      let frames = 0;
      const pacer = {};
      for (let i = 0; i < hz * 10; i++) {
        if (frameDue(pacer, i * 1000 / hz, fps)) frames++;
      }
      assert.ok(Math.abs(frames - 10 * fps) <= 1, `${hz} Hz yielded ${frames / 10} fps`);
    }
  }
});

test("waking from idle draws immediately and a stall creates no burst", () => {
  const p = {};
  assert.ok(frameDue(p, 0, 30));
  assert.ok(frameDue(p, 8, 60));
  assert.ok(frameDue(p, 1500, 60));
  assert.ok(!frameDue(p, 1508, 60));
  assert.ok(frameDue(p, 1517, 60));
});

test("sustained slow delivery overrides optimistic GPU readings, not isolated stalls", () => {
  for (const light of [false, true]) {
    let s = createQualityState(qualityLadder(baseSettings({ light })));
    const step = (now, frameMs) => stepQuality(s, { now, cost: 5, source: "gpu", frameMs });
    for (let i = 0; i < 180; i++) s = step(i / 60, i % 15 ? 16.67 : 90);
    assert.equal(s.level, 0);
    for (let i = 0; i < 25; i++) s = step(3 + i / 20, 50);
    assert.equal(qualitySettings(s).seaScale, 0.82);
    assert.equal(qualitySettings(s).fps, 60);
  }
});

test("a high GPU timer with every frame on time holds quality; late frames shed", () => {
  const ladder = qualityLadder(baseSettings({ dpr: 2 }));
  let s = createQualityState(ladder);
  // Timers sum past the frame (17 ms) while frames arrive every 16.7 ms.
  for (let i = 0; i < 60 * 60; i++) s = stepQuality(s, { now: i / 60, cost: 17, source: "gpu", frameMs: 16.7 });
  assert.equal(s.level, 0);
  // The same timers with a fifth of the frames taking two refreshes.
  for (let i = 0; i < 60 * 20; i++) s = stepQuality(s, { now: 60 + i / 60, cost: 17, source: "gpu", frameMs: i % 5 ? 16.7 : 33.4 });
  assert.ok(s.level > 0);
  // Deliberate idle pacing (frameMs 0) neither sheds nor restores.
  const level = s.level;
  for (let i = 0; i < 60 * 60; i++) s = stepQuality(s, { now: 80 + i / 60, cost: 17, source: "gpu", frameMs: 0, still: true });
  assert.equal(s.level, level);
});

test("unified sheds actual work on every rung and keeps classic's effective floor", () => {
  for (const light of [true, false]) for (const refresh of [60, 120]) {
    const base = baseSettings({ light });
    const classic = qualityLadder(base, { refresh });
    const unified = qualityLadder(base, { refresh, unified: true });
    // Only the redundant light rung should vanish. Desktop still reduces 44→32.
    assert.equal(unified.length, classic.length - Number(light));
    assert.deepEqual(unified[0], base);
    assert.deepEqual(unified.at(-1), { ...classic.at(-1), shadowSlices: base.shadowSlices });
    for (let i = 1; i < unified.length; i++) {
      assert.equal(unified[i].shadowSlices, base.shadowSlices);
      assert.ok(["cloudSteps", "skyScale", "seaScale", "lodBias", "fps"]
        .some(k => unified[i][k] < unified[i - 1][k]));
    }
    assert.equal(unified[1].cloudSteps, 32);
    assert.equal(unified[1].skyScale, light ? 0.75 : 1);
  }
});

test("a moving unified phone under moderate load reduces cloud work on the first change", () => {
  const ladder = qualityLadder(baseSettings({ light: true }), { unified: true });
  const { state } = run(createQualityState(ladder), { source: "interval", cost: 22, fps: 45, seconds: 4 });
  assert.equal(qualitySettings(state).skyScale, 0.75);
  assert.equal(qualitySettings(state).seaScale, 1);
});

test("still paws do not idle the camera or a moving light", () => {
  for (const mode of ["fall","rise","dive"]) assert.ok(storyInMotion({mind:{mode}}, null));
  assert.ok(storyInMotion({ceremony:{}}, null));
  assert.ok(storyInMotion(null, {age:1, frozen:false}));
  assert.equal(storyInMotion({mind:{mode:"company"}}, null), false);
  assert.equal(storyInMotion(null, {age:1, frozen:true}), false);
  assert.equal(storyInMotion(undefined, null), false);
});
