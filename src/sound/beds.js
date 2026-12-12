// The floor everything sits on (bus `amb`): the sea and the surf panned
// toward the nearest shore, the swash close by, wind with gusts, leaves
// that follow the real wind, breaking waves, a gull now and then from
// over the shore, and crickets at night from fixed spots in the grass
// round the cat that hush as it walks near.

import { shoreAlong, swashState } from "../sea-surface.js";
import { panToward } from "./space.js";
import { animalPlace } from "./fauna.js";

export function createBeds(core, { gate = null } = {}) {
  const { ctx } = core;
  const beds = {
    sea: core.bed({ colour: "brown", type: "lowpass", f: 480, q: 0 }),
    surf: core.bed({ colour: "pink", type: "bandpass", f: 900, q: 0.6 }),
    swash: core.bed({ colour: "pink", type: "bandpass", f: 2500, q: 0.5 }),
    wind: core.bed({ colour: "pink", type: "bandpass", f: 520, q: 0.8, stereo: true }),
    leaves: core.bed({ colour: "white", type: "highpass", f: 2600, q: 0, stereo: true }),
  };
  // Slow swells breathe through the sea.
  for (const [rate, depth] of [[0.09, 0.25], [0.037, 0.2]]) {
    const lfo = core.counted.createOscillator();
    lfo.frequency.value = rate;
    const amount = core.counted.createGain();
    amount.gain.value = depth;
    lfo.connect(amount).connect(beds.sea.swell.gain);
    lfo.start();
  }
  // Swash and gust envelopes follow the world at 20 Hz. AudioParams
  // interpolate between samples, independently of the display refresh.
  let nextSample = 0;
  let previousFlow = 0;
  let windPan = 0;
  let nearSwash = 0;
  let breakLevel = 0;
  let nextWave = ctx.currentTime + 1;
  let nextGull = ctx.currentTime + 8;
  let nextGust = ctx.currentTime + 6;
  let nextChirp = 0;
  const swashPhase0 = ctx.currentTime;
  let lastFizz = -Infinity;
  let crickets = [];
  let lastCat = null;
  const set = core.follow;

  // Five to seven cricket spots in the grass round the cat, re-seeded as
  // it moves on. Each keeps a `quiet` clock: hushed while the cat moves
  // within 6 m, back 4–8 s after it has passed (10 s after it sits).
  function seedCrickets(cat) {
    const n = 5 + Math.floor(core.random() * 3);
    crickets = Array.from({ length: n }, () => {
      const a = core.random() * Math.PI * 2;
      const r = 5 + core.random() * 20;
      return { x: cat.x + Math.cos(a) * r, z: cat.z + Math.sin(a) * r, quiet: 0, hz: 4300 + core.random() * 600 };
    });
  }

  const chirps = [];
  function chirp(c) {
    chirps.push({ t: ctx.currentTime, x: c.x, z: c.z });
    core.noteHeard("crickets:chirp", c);
    if (chirps.length > 400) chirps.shift();
    const v = core.voice({ bus: "amb", at: { x: c.x, z: c.z }, ref: 4 });
    for (let i = 0; i < 3; i++) core.tone(v, { hz: c.hz, attack: 0.008, tail: 0.022, gain: 0.004, at: i * 0.05 });
    v?.done();
  }

  const api = {
    beds,
    // c: { sea 0…1, seaPan, wind m/s, trees 0…1, night 0…1, rain mm/h,
    //      shore (m inland, negative in the water), cat { x, z, speed, sit },
    //      dt, sheltered 0…1 }
    update(c) {
      const now = ctx.currentTime;
      const sea = c.sea ?? 0;
      const wind = c.wind ?? 0;
      const shore = c.shore ?? 30;
      const pan = c.seaPan ?? 0;
      const synced = !!(c.swell && c.cat && Number.isFinite(c.time) && Math.abs(shore) < 30);
      const shelter = c.sheltered ?? 0;
      let breaking = false;
      if (now >= nextSample) {
        nextSample = now + 0.05;
        const t = Math.min(1, Math.abs(shore) / 6);
        nearSwash = 1 - t * t * (3 - 2 * t);
        // Sample the shore directly opposite the listener. The front
        // races in then drains away more slowly, with a lower, grainier
        // wash. The audition page can run without a simulated sea.
        const sw = synced ? swashState(shoreAlong(c.cat.x, c.cat.z), 0, c.time, c.swell) : null;
        const phase = (now - swashPhase0) * 0.11;
        const surge = sw ? Math.min(1, sw.depth / Math.max(0.1, sw.reach)) : 0.5 + 0.5 * Math.sin(phase * Math.PI * 2);
        const flow = sw ? sw.flow : Math.cos(phase * Math.PI * 2);
        breaking = flow > 0 && previousFlow <= 0;
        const retreat = flow <= 0 && previousFlow > 0;
        previousFlow = flow;
        // Out at sea the shore recedes behind the boat. Keep the deep
        // water all around, but let the hull replace the close breakers.
        const offshore = Math.max(0, -shore) / 18;
        const coast = 1 / (1 + offshore * offshore);
        const coastPan = pan * (shore < 0 ? 2 * coast - 1 : 1);
        breakLevel = sea * sea * coast;
        set(beds.sea.gain.gain, 0.05 + sea * (0.24 + 0.06 * coast));
        set(beds.sea.pan.pan, pan * 0.6 * coast);
        set(beds.surf.gain.gain, breakLevel * (0.088 + 0.024 * surge));
        set(beds.surf.pan.pan, coastPan * 0.7);
        set(beds.swash.gain.gain, 0.05 * nearSwash * surge, 0.14);
        set(beds.swash.pan.pan, pan * 0.5);
        if (nearSwash > 0) set(beds.swash.filter.frequency, flow > 0 ? 2800 : 1750, 0.22);
        // Gusts through grass, leaves and open air share one movement.
        // Wind uses the renderer's mirrored z. Pan towards its source.
        windPan = c.windVector ? panToward(core.listener, -c.windVector[0], c.windVector[1]) : 0;
        const gust = 0.6 * Math.sin(now * 0.81) + 0.4 * Math.sin(now * 1.37 + 1);
        const exposed = 1 - 0.37 * shelter;
        set(beds.wind.gain.gain, Math.min(0.2, 0.012 + wind * 0.012) * exposed * (1 + 0.12 * gust));
        set(beds.wind.filter.frequency, (410 + Math.min(200, wind * 16) + 155 * gust) * (1 - 0.22 * shelter));
        set(beds.wind.filter.Q, 0.8 + wind * 0.05);
        set(beds.wind.pan.pan, windPan * 0.32);
        set(beds.leaves.pan.pan, -windPan * 0.18);
        set(beds.leaves.gain.gain, (c.trees ?? 0) * Math.min(0.06, 0.003 + wind * 0.005) * (1 + 0.24 * gust));
        if (nearSwash > 0.2 && retreat && surge > 0.5 && now - lastFizz > 5) {
          lastFizz = now;
          const v = core.voice({ bus: "amb", pan: pan * 0.5 });
          core.noise(v, { colour: "white", type: "highpass", f: 5000, q: 0, attack: 0.3, tail: 1.4, gain: 0.012 * nearSwash });
          v?.done();
        }
      }
      if (now > nextWave && (breaking || !synced)) {
        nextWave = now + 5 + core.random() * 5;
        if (breakLevel > 0.028) {
          const level = 0.02 + breakLevel * 0.18;
          const v = core.voice({ bus: "amb", pan: pan * (shore < -18 ? -0.6 : 0.6) });
          core.noise(v, { colour: "pink", type: "lowpass", f: 2200, to: 300, q: 0, attack: 0.5, tail: 2.8, gain: level });
          core.noise(v, { colour: "white", type: "highpass", f: 3000, q: 0, attack: 0.9, tail: 1.8, gain: level * 0.25, at: 0.4 });
          v?.done();
        }
      }
      // A gust through the grass: a band sweeping up, 2–4 s.
      if (now > nextGust) {
        nextGust = now + 6 + core.random() * 14;
        if (wind > 3) {
          const v = core.voice({ bus: "amb", pan: windPan * 0.6 + core.rand(-0.3, 0.3) });
          const len = core.rand(2, 4);
          core.noise(v, { colour: "pink", type: "bandpass", f: 350, to: 900, q: 0.9, attack: len * 0.45, tail: len * 0.55, gain: Math.min(0.03, (0.02 * wind) / 10) * (1 - 0.6 * shelter) });
          v?.done();
        }
      }
      // A gull from over the shore (day, by the sea).
      if (now > nextGull) {
        nextGull = now + 15 + core.random() * 25;
        if ((c.night ?? 0) < 0.5 && (c.rain ?? 0) < 3 && sea > 0.3 && c.cat) api.gull(c.cat, c.seaPan ?? 0);
      }
      // Crickets at night, hushing round a moving cat.
      const cat = c.cat;
      if (cat && (c.night ?? 0) > 0.6 && (c.rain ?? 0) < 1 && (c.trees ?? 0) > 0.2) {
        if (!crickets.length || !lastCat || Math.hypot(cat.x - lastCat.x, cat.z - lastCat.z) > 15) {
          seedCrickets(cat);
          lastCat = { x: cat.x, z: cat.z };
        }
        const moving = Math.abs(cat.speed ?? 0) > 0.3;
        for (const k of crickets) {
          const d = Math.hypot(k.x - cat.x, k.z - cat.z);
          if (d < 6 && moving) k.quiet = 4 + core.random() * 4;
          else if (d < 6 && (cat.sit ?? 0) > 0.9) k.quiet = Math.min(k.quiet, 10);
          else k.quiet = Math.max(0, k.quiet - (c.dt ?? 1 / 30));
        }
        if (now > nextChirp) {
          // At most two chirps a second in all: a sparse, quiet bed.
          nextChirp = now + 0.5 + core.random() * 1.0;
          const awake = crickets.filter((k) => k.quiet <= 0);
          if (awake.length) chirp(awake[Math.floor(core.random() * awake.length)]);
        }
      }
    },
    // A kelp gull from over the shore, 30–60 m seaward (or at `at`):
    // soft and far, and only when the fauna governor allows.
    gull(cat, seaPan = 0, at = null) {
      const bearing = (core.listener?.yaw ?? 0) + Math.asin(Math.max(-1, Math.min(1, seaPan))) + core.rand(-0.6, 0.6);
      const d = core.rand(30, 60);
      at ??= { x: cat.x + Math.sin(bearing) * d, z: cat.z + Math.cos(bearing) * d, y: (cat.y ?? 0) + 15 };
      const rule = gate ? gate("gull:idle", at) : { ref: 12, level: 1 };
      if (!rule) return null;
      const v = core.voice({ bus: "world", at, ref: rule.ref, gain: rule.level, law: (dist) => animalPlace(dist, rule.ref) });
      const calls = 1 + Math.floor(core.random() * 2);
      for (let i = 0; i < calls; i++) {
        const base = core.rand(1500, 1900);
        core.voiced(v, { type: "triangle", contour: [[0, base * 0.85], [0.25, base], [1, base * 0.6]], formants: [[1900, 1.5, 1.2]], length: 0.3, gain: 0.025, attack: 0.05, release: 0.08, at: i * core.rand(0.4, 0.55) });
      }
      return v?.done();
    },
    // One cricket's chirp from `at` (audition, tests).
    chirpAt(at) {
      chirp({ x: at.x, z: at.z, hz: 4300 + core.random() * 600 });
    },
    // The cricket spots and the chirps so far (tests).
    get crickets() {
      return crickets;
    },
    chirps,
  };
  return api;
}
