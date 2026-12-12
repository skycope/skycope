// The floor everything sits on (bus `amb`): the sea and the surf panned
// toward the nearest shore, the swash close by, wind with gusts, leaves
// that follow the real wind, breaking waves, a gull now and then from
// over the shore, and crickets at night from fixed spots in the grass
// round the cat that hush as it walks near.

import { shoreAlong, swashState } from "../sea-surface.js";
import { panToward } from "./space.js";
import { animalPlace } from "./fauna.js";

const clamp01 = x => Math.max(0, Math.min(1, x));

// Follow the front travelling through the canopy (gpu-plants.js), using
// coast metres. The air's low rush arrives before the leaves answer.
export function gustAt(c, time) {
  if (!c.windVector || !c.cat || !c.wind)
    return 0.6 * Math.sin(time * 0.81) + 0.4 * Math.sin(time * 1.37 + 1);
  const dx = c.windVector[0] / c.wind, dz = c.windVector[1] / c.wind;
  const along = c.cat.x * dx + c.cat.z * dz;
  const across = c.cat.x * dz - c.cat.z * dx;
  const bend = Math.sin(across * 0.11 + time * 0.16);
  const front = Math.sin(along * 0.18 + bend * 1.2 - time * 0.78);
  const ripple = Math.sin(along * 0.5 + across * 0.17 - bend - time * 2.4);
  return 2 * clamp01(0.54 + 0.35 * front + 0.21 * ripple) - 1;
}

// Listen to two stretches of the beach. Their bearings turn with the
// camera and converge as the listener moves away from the breakers.
function coastStrip(core, bed, along, side, c, gain, distance, pan, surge) {
  const sw = along == null ? null : swashState(along + side * 8, 0, c.time, c.swell);
  const wash = sw ? clamp01(sw.depth / sw.reach) : surge;
  const bearing = core.listener && along != null ? Math.sin(along / 62 + core.listener.yaw) : 1;
  const width = 8 / Math.hypot(distance, 8);
  const direction = pan * Math.sqrt(1 - width * width) - side * bearing * width;
  core.follow(bed.pan.pan, Math.max(-0.92, Math.min(0.92, direction * 0.87)), 0.095);
  core.follow(bed.gain.gain, gain * (0.052 + 0.047 * wash), 0.23);
  core.follow(bed.filter.frequency, 540 + 500 * width + side * 110 + 750 * wash, 0.26);
  core.follow(bed.sources[0].playbackRate, 0.91 + side * 0.052 + wash * 0.17, 0.41);
}

export function createBeds(core, { gate = null } = {}) {
  const { ctx } = core;
  const beds = {
    sea: core.bed({ colour: "brown", type: "lowpass", f: 480, q: 0 }),
    surf: core.bed({ colour: "pink", type: "bandpass", f: 900, q: 0.6 }),
    farSurf: core.bed({ colour: "pink", type: "bandpass", f: 810, q: 0.6 }),
    swash: core.bed({ colour: "pink", type: "bandpass", f: 2500, q: 0.5 }),
    wind: core.bed({ colour: "pink", type: "bandpass", f: 520, q: 0.8, stereo: true }),
    leaves: core.bed({ colour: "white", type: "highpass", f: 2600, q: 0, stereo: true }),
  };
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
    const spacing = core.rand(0.038, 0.056);
    for (let i = 0; i < 3; i++) {
      core.tone(v, { hz: c.hz, to: c.hz * 0.97, attack: 0.005, tail: 0.029,
        gain: i === 1 ? 0.0042 : 0.003, at: i * spacing });
    }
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
        const along = synced ? shoreAlong(c.cat.x, c.cat.z) : null;
        const sw = synced ? swashState(along, 0, c.time, c.swell) : null;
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
        const coastPan = pan * Math.max(-1, Math.min(1, (shore + 6) / 4));
        breakLevel = sea * sea * coast * (1 - 0.26 * shelter);
        const deep = beds.sea;
        const swell = 0.14 * Math.sin(now * 0.23) + 0.19 * Math.sin(now * 0.55) + 0.27 * (surge - 0.5);
        set(deep.gain.gain, (0.05 + sea * (0.24 + 0.06 * coast)) * (1 + swell));
        set(deep.pan.pan, pan * 0.48 * coast, 0.12);
        set(deep.filter.frequency, 360 + 180 * surge + 70 * coast);
        set(deep.sources[0].playbackRate, 0.98 + swell * 0.16);
        coastStrip(core, beds.surf, along, -1, c, breakLevel, shore + 6, coastPan, surge);
        coastStrip(core, beds.farSurf, along, 1, c, breakLevel, shore + 6, coastPan, surge);
        const foam = sw ? sw.foam : surge;
        set(beds.swash.gain.gain, 0.063 * nearSwash * (0.4 * surge + 0.6 * foam), 0.1);
        set(beds.swash.pan.pan, pan * 0.6 * Math.tanh((shore - (sw?.depth ?? 0)) * 0.65), 0.13);
        if (nearSwash > 0) set(beds.swash.filter.frequency, (flow > 0 ? 2350 : 1100) + 1450 * foam, 0.18);

        const gust = gustAt(c, c.time ?? now);
        const exposed = 1 - 0.46 * shelter;
        const trees = Math.max(c.trees ?? 0, c.canopy ?? 0);
        windPan = c.windVector ? panToward(core.listener, -c.windVector[0], -c.windVector[1]) : 0;
        set(beds.wind.gain.gain, Math.min(0.2, 0.012 + wind * 0.012) * exposed * (1 + 0.26 * gust), 0.18);
        set(beds.wind.filter.frequency, (400 + Math.min(245, wind * 17) + 165 * gust) * (1 - 0.32 * shelter));
        set(beds.wind.filter.Q, 0.68 + wind * 0.045);
        set(beds.wind.pan.pan, windPan * 0.38, 0.14);
        set(beds.leaves.pan.pan, -windPan * 0.22, 0.24);
        set(beds.leaves.gain.gain, trees * Math.min(0.052, 0.003 + wind * 0.0045) * (1 + 0.48 * gust), 0.34);
        set(beds.leaves.filter.frequency, 2700 - gust * 800 + 600 * shelter, 0.22);
        set(beds.leaves.sources[0].playbackRate, 0.92 + 0.08 * gust);
        set(beds.leaves.sources[1].playbackRate, 1.07 + 0.13 * gust);
        if (nearSwash > 0.2 && retreat && surge > 0.5 && now - lastFizz > 5) {
          lastFizz = now;
          const v = core.voice({ bus: "amb", pan: pan * 0.5 });
          // The fine hiss collapses into bubbles in the draining film.
          core.noise(v, { colour: "white", type: "bandpass", f: 5600, to: 2100, q: 0.55, attack: 0.24, tail: 1.7, gain: 0.023 * nearSwash });
          for (let i = 0; i < 5; i++) {
            core.bubble(v, { f: core.rand(780, 2400), ratio: core.rand(1.15, 1.6), gain: 0.0022 * nearSwash,
              tail: core.rand(0.016, 0.047), at: 0.3 + i * 0.17 + core.rand(0, 0.12) });
          }
          v?.done();
        }
      }
      if (now > nextWave && (breaking || !synced)) {
        nextWave = now + 5 + core.random() * 5;
        if (breakLevel > 0.028) {
          const strength = core.rand(0.74, 1.12);
          const level = (0.02 + breakLevel * 0.17) * strength;
          const v = core.voice({ bus: "amb", pan: pan * (shore < -6 ? -0.6 : 0.6), sendA: 0.09 });
          // The lip lands first. The hiss follows it up the beach.
          core.noise(v, { colour: "brown", type: "bandpass", f: 180, to: 84, q: 0.8, attack: 0.13, tail: 1.3, gain: level * 0.49 });
          core.noise(v, { colour: "pink", type: "lowpass", f: 1950 * strength, to: 310, q: 0, attack: 0.48, tail: 3.4, gain: level, at: 0.07 });
          core.noise(v, { colour: "white", type: "bandpass", f: 3600, to: 1200, q: 0.58, attack: 0.62, tail: 2.1, gain: level * 0.31, at: core.rand(0.25, 0.54) });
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
          else if (d < 6 && (cat.sit ?? 0) > 0.9 && !k.sitting) k.quiet = 10;
          else k.quiet = Math.max(0, k.quiet - (c.dt ?? 1 / 30));
          k.sitting = (cat.sit ?? 0) > 0.9;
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
