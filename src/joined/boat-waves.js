// Live wooden-boat wave dynamics for the joined frame (Item 5):
// Drives src/boat-dynamics.js on the exact same sea-surface.js + swell + wind
// clock as the sea mesh, swash and surf spray. Produces:
//   - bow slaps into oncoming swells -> shared waveHits ("boat-slap") + bow spray
//   - low white bow curl peeling into lace along the hull (refs 37, 38)
//   - windward hull foam on a beam sea
//   - wake crossing the breaking surf belt -> shared waveHits ("boat-surf")
//   - live packed wake row (src/wake.js) for the sea's Kelvin wake & reflection
import { createBoatDynamics, BOAT } from "../boat-dynamics.js";
import { createSea, shoreAlong } from "../sea-surface.js";
import { createWaveModes } from "../wave-modes.js";
import { createWake } from "../wake.js";
import { swellUniform } from "../swell.js";
import { groundHeight, shoreDistance, ISLAND } from "../terrain.js";

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export function createBoatWaves({ seed = 1847 } = {}) {
  const modes = createWaveModes(seed);
  const sea = createSea(seed, modes.data);
  const wake = createWake();
  // Seabed/sand height under the boat (water-only bed, matching walker.bed over sea).
  const bed = (x, z) => {
    const inl = shoreDistance(x, z);
    if (inl >= 0) return groundHeight(x, z);
    const off = -inl;
    return -Math.max(0.05, off * 0.06 + Math.max(0, off - 13) * 0.16 + Math.max(0, off - 30) * 0.3);
  };
  const dyn = createBoatDynamics({ sea, bed });

  const state = {
    enabled: true, // the hull is drawn (actors-boat.js); jf.boatWaves switches the cruise off
    active: false,
    centerX: 0,
    centerZ: 0,
    baseHeading: 2.2,
    swimmerOffset: [2.5, 1.0],
    lastSurfHit: -10,
    loop: 1,
    along: [1, 0],
    clock: 0,
  };
  let wind = [3.5, 0];
  let swell = swellUniform(seed, wind);
  let lastWakeRow = null;
  const dirScratch = [0, 0];

  function tickSea(t, swellNow, windNow) {
    if (windNow) wind = windNow;
    if (swellNow) swell = swellNow;
    state.clock = t;
    modes.update(t, wind);
    sea.set(t, swell, wind);
    wake.tick(t);
  }

  // Place the wooden boat at a view's wakeAt spot and pre-warm a short wake
  // trail so frame 1 already shows a natural wake and bow curl.
  function activate(wakeAt, time = 20.5, swellNow = null, windNow = null) {
    if (!wakeAt) {
      state.active = false;
      return;
    }
    state.active = true;
    // Start slightly astern of the view's focal point so the boat glides
    // across the view, crossing swells and the outer surf belt.
    const heading = 2.2;
    const fx = Math.sin(heading), fz = Math.cos(heading);
    state.centerX = wakeAt.x + 11 * 0.55;
    state.centerZ = wakeAt.z - 11 * 0.35;
    state.baseHeading = heading;
    state.lastSurfHit = -10;
    // The shore's direction here, the loop pushed out to sea so its
    // landward side keeps about 9 m of water, and round it the way the boat heads.
    {
      const rx = state.centerX - ISLAND.x, rz = state.centerZ - ISLAND.z;
      const rl = Math.hypot(rx, rz) || 1;
      const nx = rx / rl, nz = rz / rl; // seaward
      state.along = [nz, -nx];
      const off = -shoreDistance(state.centerX, state.centerZ);
      const push = Math.max(0, 11 - off);
      state.centerX += nx * push;
      state.centerZ += nz * push;
      state.loop = fx * nz - fz * nx >= 0 ? 1 : -1;
    }
    const startX = state.centerX - fx * 3.5;
    const startZ = state.centerZ - fz * 3.5;
    const t0 = Math.max(0, time - 3.6);
    tickSea(t0, swellNow, windNow);
    dyn.place(startX, startZ, heading);
    dyn.state.vx = fx * 1.45;
    dyn.state.vz = fz * 1.45;
    dyn.events.length = 0;

    // Pre-warm 2.4 seconds of motion on the same swell clock.
    const warmDt = 1 / 15;
    for (let i = 0; i < 36; i++) {
      const ti = t0 + (i + 1) * warmDt;
      tickSea(ti, swellNow, windNow);
      dirScratch[0] = fx;
      dirScratch[1] = fz;
      dyn.step(warmDt, { dir: dirScratch, throttle: 0.72 });
      const s = dyn.state;
      wake.boat(s.x, s.z, s.heading, s.y, s.u, s.v, s.chop, s.vy);
    }
    dyn.events.length = 0;
    lastWakeRow = wake.pack();
  }

  function deactivate() {
    state.active = false;
    wake.noBoat();
  }

  // Step the wooden boat on the frame's shared wave clock and record wave hits.
  function update(dt, { time, swell: swellNow, wind: windNow, waveHits = null }) {
    if (!state.enabled || !state.active) return null;
    if (dt <= 0) return lastWakeRow;
    tickSea(time, swellNow, windNow);

    // A steady loop round the view's focal spot (an ellipse 12 × 7 m), the
    // boat chasing a point a little ahead of itself on the loop, so it keeps
    // its way and meets the swell bow-on, beam-on and from astern in turn.
    // (It used to chase a point moving on a figure-8 and kept overshooting
    // it, turning back through a near stop: the view's boat looked stalled.)
    const s = dyn.state;
    // The loop lies along the shore (t) and reaches less across it (n,
    // seaward), clear of the sand: a loop square to it ran the boat aground
    // on its landward side.
    const [tx, tz] = state.along, nx = -tz, nz = tx;
    const RA = 5.5, RB = 2.2;
    const ox = s.x - state.centerX, oz = s.z - state.centerZ;
    const a = (ox * tx + oz * tz) / RA, b = (ox * nx + oz * nz) / RB;
    const phi = Math.atan2(b, a);
    // Inside the loop, aim further out; on it, a little ahead.
    const lead = 0.55 + 0.35 * Math.max(0, 1 - Math.hypot(a, b));
    const ca = Math.cos(phi + state.loop * lead) * RA, cb = Math.sin(phi + state.loop * lead) * RB;
    const targetX = state.centerX + tx * ca + nx * cb;
    const targetZ = state.centerZ + tz * ca + nz * cb;
    let dx = targetX - s.x;
    let dz = targetZ - s.z;
    const dist = Math.hypot(dx, dz) || 1;
    dx /= dist;
    dz /= dist;
    dirScratch[0] = dx;
    dirScratch[1] = dz;
    const throttle = 0.85;
    dyn.step(dt, { dir: dirScratch, throttle, hurry: false });

    // Drain boat wave events into the shared wave-hit list.
    for (let i = 0; i < dyn.events.length; i++) {
      const e = dyn.events[i];
      if (e.type === "bow-slap") {
        wake.ring(e.x, e.z, 0.4 + e.strength * 0.65);
        if (waveHits) {
          waveHits.record({
            kind: "boat-slap",
            x: e.x,
            y: e.y,
            z: e.z,
            time,
            strength: e.strength,
            dx: e.fx,
            dz: e.fz,
            radius: 0.75,
            sourceId: "boat",
          });
        }
      }
    }
    dyn.events.length = 0;

    // Wake crossing a breaking surf crest.
    if (waveHits && s.surfCross > 0.35 && s.breaking > 0.4 && time - state.lastSurfHit > 1.8) {
      state.lastSurfHit = time;
      const fx = Math.sin(s.heading), fz = Math.cos(s.heading);
      const sx = s.x - fx * (BOAT.length * 0.6), sz = s.z - fz * (BOAT.length * 0.6);
      const rx = sx - ISLAND.x, rz = sz - ISLAND.z;
      const rl = Math.hypot(rx, rz) || 1;
      waveHits.record({
        kind: "boat-surf",
        x: sx,
        y: s.level,
        z: sz,
        time,
        strength: clamp(s.surfCross * (0.5 + 0.5 * s.breaking), 0.15, 1.0),
        dx: -rx / rl,
        dz: -rz / rl,
        radius: 1.1,
        sourceId: "boat",
      });
    }

    wake.boat(s.x, s.z, s.heading, s.y, s.u, s.v, s.chop, s.vy);
    const row = wake.pack();
    if (row) lastWakeRow = row;
    return lastWakeRow;
  }

  // Current swell phase at the boat's stern for surf-crossing foam sync.
  function surfPhase(time) {
    const s = dyn.state;
    const along = shoreAlong(s.x, s.z);
    return along * swell[0] - swell[1] * time + swell[2];
  }

  return {
    state,
    boat: dyn.state,
    wake,
    activate,
    deactivate,
    update,
    surfPhase,
  };
}
