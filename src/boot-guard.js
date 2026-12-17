// Bounded waits for the way in (main.js startAtmosphere). Every promise the
// load awaits from the browser (an adapter, a device, a module over the
// network, a pipeline compile) can in principle never settle; each one is
// given a deadline here, and a stall rejects with an error that names its
// stage, which main.js hands to useFallback (the veil lifts, a plain line
// shows, the console says where it stopped).

export const STAGE_MS = {
  adapter: 10000, // navigator.gpu.requestAdapter
  device: 15000, // adapter.requestDevice (vgpu init)
  modules: 60000, // landscape.js and friends over the network, cold cache
  compile: 60000, // every pipeline, cold shader caches on a slow machine
  "first-frame": 20000, // the loop's first frame, visible time only
};

export class StageTimeout extends Error {
  constructor(stage, ms) {
    super(`loading stalled at "${stage}" after ${Math.round(ms / 100) / 10} s`);
    this.name = "StageTimeout";
    this.stage = stage;
  }
}

// `promise`, or a StageTimeout after `ms`. A late result goes to `onLate`
// (to release a device that arrived after we gave up on it).
export function within(promise, stage, { ms = STAGE_MS[stage] ?? 30000, onLate = null, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  return new Promise((resolve, reject) => {
    let over = false;
    const id = setTimer(() => {
      over = true;
      reject(new StageTimeout(stage, ms));
    }, ms);
    Promise.resolve(promise).then(
      (value) => {
        if (over) onLate?.(value);
        else {
          clearTimer(id);
          resolve(value);
        }
      },
      (error) => {
        if (over) return;
        clearTimer(id);
        if (error && typeof error === "object" && !error.stage) {
          try { error.stage = stage; } catch { /* frozen */ }
        }
        reject(error);
      },
    );
  });
}

// A deadline that only counts visible time: a background tab draws no
// frames, and that is not a stall. `done()` says the wait is over (checked
// at each poll); `onStall` runs once if it is not, with a StageTimeout.
export function visibleDeadline({ stage, ms = STAGE_MS[stage] ?? 20000, done, onStall, hidden = () => globalThis.document?.hidden ?? false, poll = 500, setTimer = setTimeout, clearTimer = clearTimeout, now = () => performance.now() }) {
  let spent = 0, last = now(), id = 0, stopped = false, wasHidden = hidden();
  const step = () => {
    if (stopped) return;
    const t = now(), isHidden = hidden();
    // An interval counts only if the page was visible at both ends of it.
    if (!isHidden && !wasHidden) spent += t - last;
    last = t;
    wasHidden = isHidden;
    if (done()) return;
    if (spent >= ms) {
      stopped = true;
      onStall(new StageTimeout(stage, ms));
      return;
    }
    id = setTimer(step, Math.min(poll, Math.max(1, ms - spent)));
  };
  id = setTimer(step, Math.min(poll, ms));
  return {
    stop() {
      stopped = true;
      clearTimer(id);
    },
  };
}
