import { createWalker } from "./walker.js";

// worlds: the scene host (docs/review/worlds-study.md 7d). The island is the
// world the game starts in; a scene is another, enclosed one the cat can go
// into and come back out of (the roots under the milkwood, the sea below).
// No three.js and no DOM here: main.js and landscape.js do the drawing, and
// tests/scene-host.test.js drives this with fakes.
//
// A scene, as its factory returns it (a plain function, or a generator
// function that yields between pieces of work so the host can build it a
// slice at a time in idle moments, src/prewarm.js style):
//
//   id        its name ("roots")
//   root      the Object3D holding everything it draws (coast metres, like
//             the island's land group: landscape.js adds it under `land`)
//   provider  its world (world.js enclosedWorld): ground, shore, seabed,
//             kind, spawn, and `obstacles` ({ trunks, domes, blockers,
//             bodies, waters }; ceilings are `roof` blockers)
//   rig       its light (landscape.js enterScene): { key: { direction
//             [x, y, z] toward the light, colour [r, g, b], intensity },
//             sky [r, g, b] (the cat's fill), environment (the island's sky
//             light, scaled), exposure, fog: { colour, density },
//             background [r, g, b], bounce [r, g, b] }
//   passes    which of the six WebGPU passes still run (PASSES; NO_PASSES
//             for an enclosed scene: the sky canvas is hidden)
//   update(frame)  each frame while it is in: { dt, time, cat, camera,
//             host }; may call host.leave() (the cat walked back out)
//   dispose() frees what it built
//
// Going in and out is a dip through dark (DIP, the veil's REVEAL_MS split
// into a fade out and a fade in): the swap happens at black. Going in, the
// island's walker, camera and clock are set aside on `stage` (main.js's
// state: walker, flight, time) and the scene's own put there; coming out
// they are put back exactly as they were, untouched while away.
export const PASSES = ["waves", "foam", "table", "clouds", "sky", "water"];
export const ALL_PASSES = Object.freeze(Object.fromEntries(PASSES.map((p) => [p, true])));
export const NO_PASSES = Object.freeze(Object.fromEntries(PASSES.map((p) => [p, false])));
// Seconds: to black, held at black (and as long as the scene still needs
// building), back from black. out + in = the veil's reveal (1.4 s).
export const DIP = { out: 0.7, hold: 0.15, in: 0.7, wait: 4 };

const idle = (fn) => (globalThis.requestIdleCallback ? globalThis.requestIdleCallback(fn, { timeout: 200 }) : setTimeout(fn, 16));

export function createSceneHost({
  scenes = {},
  stage,
  seed = 0,
  onSwap = () => {},
  warm = null,
  schedule = idle,
  sliceMs = 4,
  now = () => performance.now(),
} = {}) {
  // island | out | hold | in | away
  let phase = "island";
  let dark = 0;
  let hold = 0;
  let waited = 0;
  // Where the dip is heading: a scene's id, or null for the island.
  let target = null;
  let building = null;
  let scene = null;
  let walker = null;
  let saved = null;
  let clock = 0;

  const host = {
    get phase() { return phase; },
    // The veil's opacity (0 clear … 1 black).
    get dark() { return dark; },
    // True while a scene, not the island, is the world (from the swap at
    // black going in to the swap at black coming out).
    get away() { return scene !== null; },
    get scene() { return scene; },
    get walker() { return walker; },
    // Seconds since the scene came in.
    get clock() { return clock; },
    get passes() { return scene ? scene.passes ?? NO_PASSES : ALL_PASSES; },
    // Whether a scene is ready to go into at once.
    ready(id) { return building?.id === id && building.ready; },
    // Start building a scene ahead of going in (the cat nears its way in),
    // a slice at a time in idle moments.
    prepare(id, context = {}) {
      if (!scenes[id] || building?.id === id || scene?.id === id) return;
      building?.scene?.dispose?.();
      building = start(id, context);
      if (!building.done) schedule(() => slice(building));
    },
    // Go into a scene: false if a dip is already under way or there is no
    // such scene.
    enter(id, context = {}) {
      if (phase !== "island" || !scenes[id]) return false;
      host.prepare(id, context);
      target = id;
      phase = "out";
      waited = 0;
      return true;
    },
    // Come back out to the island.
    leave() {
      if (phase !== "away" && phase !== "in") return false;
      if (!scene) return false;
      target = null;
      phase = "out";
      waited = 0;
      return true;
    },
    // Each frame, wall-clock seconds (the dip runs on real time). Returns
    // the veil's opacity. On the island with nothing under way: nothing.
    update(dt) {
      if (phase === "island") return dark;
      if (scene && (phase === "away" || phase === "in" || (phase === "out" && target === null))) {
        clock += dt;
        scene.update?.({ dt, time: clock, cat: walker.cat, camera: walker.camera, host });
      }
      if (phase === "out") {
        dark = Math.min(1, dark + dt / DIP.out);
        if (dark >= 1) {
          phase = "hold";
          hold = DIP.hold;
        }
      } else if (phase === "hold") {
        hold -= dt;
        waited += dt;
        if (target !== null && scene?.id !== target) {
          // At black: finish building (what idle slices have not done yet),
          // then wait (a little) for its programs before showing it.
          if (building?.id !== target) host.prepare(target);
          if (!building.done) finish(building);
          if (!building.ready && waited < DIP.wait) return dark;
          swapIn();
        } else if (target === null && scene) swapOut();
        if (hold <= 0) phase = "in";
      } else if (phase === "in") {
        dark = Math.max(0, dark - dt / DIP.in);
        if (dark <= 0) phase = scene ? "away" : "island";
      }
      return dark;
    },
    // Back to the island at once (if away) and free everything.
    dispose() {
      if (scene) swapOut();
      building?.scene?.dispose?.();
      building = null;
      phase = "island";
      dark = 0;
      target = null;
    },
  };
  return host;

  function start(id, context) {
    const made = scenes[id]({ seed, ...context });
    const b = { id, iter: null, scene: null, done: false, ready: false };
    if (made && typeof made.next === "function") b.iter = made;
    else built(b, made);
    return b;
  }
  function slice(b) {
    if (b !== building || b.done) return;
    // (At least one step a slice, so a long step still gets done.)
    const t0 = now();
    do {
      const r = b.iter.next();
      if (r.done) built(b, r.value);
    } while (!b.done && now() - t0 < sliceMs);
    if (!b.done) schedule(() => slice(b));
  }
  function finish(b) {
    while (!b.done) {
      const r = b.iter.next();
      if (r.done) built(b, r.value);
    }
  }
  function built(b, made) {
    b.scene = made;
    b.done = true;
    if (!warm) {
      b.ready = true;
      return;
    }
    Promise.resolve(warm(made)).then(
      () => { b.ready = true; },
      () => { b.ready = true; },
    );
  }

  function swapIn() {
    const s = building.scene;
    building = null;
    const provider = s.provider;
    walker = createWalker(provider.obstacles ?? { trunks: [], domes: [] }, null, null, provider);
    saved = { walker: stage.walker, flight: stage.flight, time: stage.time };
    scene = s;
    clock = 0;
    stage.walker = walker;
    stage.flight = walker.camera;
    stage.time = 0;
    onSwap(scene, walker);
  }
  function swapOut() {
    const s = scene;
    onSwap(null, saved.walker, s);
    stage.walker = saved.walker;
    stage.flight = saved.flight;
    stage.time = saved.time;
    saved = null;
    scene = null;
    walker = null;
    s.dispose?.();
  }
}
