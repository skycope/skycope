// What the cat does to the sea, packed for the water pass (wake.wgsl) as one
// row of RGBA32F texels, uploaded only while something is happening:
//   0  the body at the waterline: x, z, heading, immersion (0 dry … 1 afloat)
//   1  speed, half length and radius of the body's waterline capsule, trail count
//   2  a bounding circle of everything below (x, z, radius; 0 = nothing), ring count
//   3… the trail, newest first: x, z, birth time, strength
//   …  four paws: x, z, depth in the water (first two w: cat bound x, z)
//   …  splash rings: x, z, birth time, strength
//   …  the water's velocity past the cat: x, z, cat-only bound radius
//   boat (boat.js; its own texels, so a cat can swim beside it):
//   52 its bounding circle (x, z, radius; 0 = none), trail count
//   53 the hull: x, z, heading, its waterline's height
//   54 speed through the water, sideways speed, chop (0…1), heave rate
//   55… its path, newest first: x, z, birth time, strength
//   other bodies in the water (seals, penguins, the whale: any mover that
//   claims a source with `source(key, o)`, usually through animal-forms.js
//   `waterMark`), their own texels behind their own gate so a seal far
//   from the cat does not widen the cat's circle:
//   64 the gate: a circle round every source and ring below (x, z, r; 0 =
//      none), how many sources are packed
//   65… per source (MOVER_STRIDE texels):
//      +0 the body: x, z, heading, mark (0 gone … 1 cutting the surface)
//      +1 speed, half length and half breadth of its waterline, trail count
//      +2 its own circle: x, z, r, and how far the oldest point is to
//         being dropped (0…1, so a full trail's tail fades, never pops)
//      +3… its trail, newest first: x, z, birth time, strength
//   …  their rings (entries, surfacings, footfalls in the wash):
//      x, z, birth time, size (metres: the body's, which sets the rings'
//      wavelength, speed and life, so a whale's are not a penguin's)
// Still water (a tide pool, place-kit.js stillWater) is not the sea: any
// ring, trail or paw that falls inside a registered still body goes to that
// body's own ripples (`still(bodies)`), and nothing of it reaches the sea's
// texels.
// Coast metres, on the sea's clock (main.js state.time).
export const WAKE = { width: 128, trail: 28, paws: 4, rings: 16, boatTrail: 9, sources: 4, sourceTrail: 6, sourceRings: 8 };
const PAWS = 3 + WAKE.trail;
const RINGS = PAWS + WAKE.paws;
const FLOW = RINGS + WAKE.rings;
const BOAT = FLOW + 1;
const BOAT_TRAIL = BOAT + 3;
const MOVERS = 64;
export const MOVER_STRIDE = 3 + WAKE.sourceTrail;
const MOVER_RINGS = MOVERS + 1 + WAKE.sources * MOVER_STRIDE;
if (BOAT_TRAIL + WAKE.boatTrail > MOVERS || MOVER_RINGS + WAKE.sourceRings > WAKE.width) throw new Error("wake: texel layout overflows");
// The worst a water pixel can pay in trail segments (the shader's loops):
// the cat's trail, the boat's path and every source's trail at once.
export const WAKE_SEGMENTS = { before: WAKE.trail + WAKE.boatTrail, sources: WAKE.sources * WAKE.sourceTrail };
// Another body's ripples, from its size r (metres): wavenumber (a cat's
// 15 cm rings at 0.1 m, a whale's 2.5 m swell of rings at 1.7 m), group
// speed (capillary-gravity: never under 0.3 m/s) and how long they last.
export const sourceRipple = (r) => {
  const k = Math.min(50, Math.max(2.2, 4.2 / Math.max(r, 0.02)));
  return { k, speed: Math.max(0.3, 0.5 * Math.sqrt(9.81 / k)), life: Math.min(9, 3 * Math.sqrt(Math.max(r, 0.1) / 0.1)) };
};
// The boat drops a point of its path every this many metres or seconds;
// its wake lives as long.
const BOAT_STEP = 1.6;
const BOAT_EVERY = 1.4;
const BOAT_LIFE = 14;
// How long foam and ripples outlive their source.
const TRAIL_LIFE = 11;
const RING_LIFE = 3;

export function createWake() {
  const data = new Float32Array(WAKE.width * 4);
  const trail = [];
  const rings = [];
  const bound = new Float64Array(3);
  const paws = Array.from({ length: WAKE.paws }, () => [0, 0, 0]);
  // boat: trailBack drops the trail that many metres behind the body's
  // middle (a boat's transom), so its foam starts where the water leaves it.
  const body = { stroke: 0, x: 0, z: 0, heading: 0, immersion: 0, speed: 0, half: 0.2, radius: 0.08, strength: 0, flow: [0, 0], trailBack: 0 };
  // The boat afloat (boat.js `boat(...)` each frame it floats; `on` false
  // once it is out of the water).
  const boat = { on: false, x: 0, z: 0, heading: 0, level: 0, speed: 0, sway: 0, chop: 0, heave: 0 };
  const boatTrail = [];
  // Other bodies: a fixed pool of sources, each keeping its key while its
  // owner claims it each frame and its trail while that fades.
  const sources = Array.from({ length: WAKE.sources }, () => ({ key: null, seen: -1, x: 0, z: 0, heading: 0, mark: 0, speed: 0, half: 0, radius: 0, strength: 0, priority: 0, life: 0, spacing: 0.5, progress: 0, trail: [] }));
  const sourceRings = [];
  const sourceBound = new Float64Array(3);
  const slotBound = new Float64Array(3);
  // Still bodies (place-kit.js stillWater): where water stands apart from
  // the sea. The cat's own trail into one, and where it last dropped a ring.
  let stills = [];
  const stillTrail = { x: 0, z: 0, at: -1 };
  let now = 0;
  let idle = false;
  const stillAt = (x, z) => {
    for (const s of stills) if (s.contains(x, z)) return s;
    return null;
  };

  return {
    body,
    sources,
    // Where each paw stands and how deep in the water (x, z, depth).
    paws,
    get now() {
      return now;
    },
    tick(time) {
      if (!Number.isFinite(time)) return;
      // A preview/reset clock must not expose future events to sqrt/decay.
      if (time < now) {
        trail.length = rings.length = boatTrail.length = sourceRings.length = 0;
        for (const s of sources) { s.key = null; s.seen = -1; s.trail.length = 0; s.mark = 0; }
        for (const s of stills) s.clear();
        stillTrail.at = -1;
        boat.on = false;
        body.immersion = body.speed = body.strength = 0;
        paws.forEach((p) => { p[2] = 0; });
      }
      now = time;
      for (const s of stills) s.tick(time);
    },
    // The still bodies to route into (walker.js passes obstacles.waters).
    still(bodies) {
      stills = Array.isArray(bodies) ? bodies.filter((b) => b && typeof b.contains === "function" && typeof b.ring === "function") : [];
    },
    // The still body over (x, z), or null.
    stillAt,
    // The body each frame (walker.js). A trail point is dropped every
    // quarter metre, or every stroke-length of time while treading water.
    move(x, z, heading, immersion, speed, strength, radius) {
      if (![x, z, heading, immersion, speed, strength, radius].every(Number.isFinite)) return;
      immersion = Math.max(0, Math.min(1, immersion));
      speed = Math.max(0, speed);
      strength = Math.max(0, Math.min(2, strength));
      radius = Math.max(0.008, Math.min(1, radius));
      Object.assign(body, { x, z, heading, immersion, speed, strength, radius });
      // In still water the body's path is rings on that water (a V of them
      // behind a moving body), and the sea sees nothing.
      const pool = stillAt(x, z);
      if (pool) {
        body.immersion = body.strength = 0;
        if (strength < 0.03 || speed < 0.05) return;
        if (stillTrail.at < 0 || Math.hypot(x - stillTrail.x, z - stillTrail.z) > 0.3 || now - stillTrail.at > 0.6) {
          pool.ring(x, z, now, Math.min(1.2, strength * (0.5 + 0.5 * Math.min(1, speed / 0.8))));
          stillTrail.x = x; stillTrail.z = z; stillTrail.at = now;
        }
        return;
      }
      if (strength < 0.03) return;
      // boat: from the transom.
      if (body.trailBack) {
        x -= Math.sin(heading) * body.trailBack;
        z -= Math.cos(heading) * body.trailBack;
      }
      const last = trail[0];
      // boat: a wider body drops its points further apart (a boat's
      // 0.5 m waterline every 0.6 m), so the trail keeps its seconds.
      if (!last || Math.hypot(x - last[0], z - last[1]) > Math.max(0.25, radius * 1.2) || now - last[2] > 0.45) {
        trail.unshift([x, z, now, strength]);
        if (trail.length > WAKE.trail) trail.pop();
      }
    },
    // The boat each frame it floats (coast metres; speed through the water
    // along and across its heading, m/s): its hull in the water and its
    // path, which the water pass turns into its wake.
    boat(x, z, heading, level, speed, sway, chop, heave) {
      if (![x, z, heading, level, speed, sway, chop, heave].every(Number.isFinite)) return;
      Object.assign(boat, { on: true, x, z, heading, level, speed, sway, chop: Math.max(0, Math.min(1, chop)), heave });
      // The path from the transom.
      const sx = x - Math.sin(heading) * 2.2, sz = z - Math.cos(heading) * 2.2;
      const strength = Math.min(1.5, Math.max(0, speed) / 1.5);
      const last = boatTrail[0];
      if (!last || Math.hypot(sx - last[0], sz - last[1]) > BOAT_STEP || now - last[2] > BOAT_EVERY) {
        boatTrail.unshift([sx, sz, now, strength]);
        if (boatTrail.length > WAKE.boatTrail) boatTrail.pop();
      }
    },
    // Out of the water (ashore or asleep): its wake still fades out.
    noBoat() {
      boat.on = false;
    },
    paw(i, x, z, depth) {
      if (!Number.isInteger(i) || i < 0 || i >= WAKE.paws || ![x, z, depth].every(Number.isFinite)) return;
      // A leg in still water stirs that water, not the sea's texels.
      depth = stillAt(x, z) ? 0 : Math.max(0, depth);
      const p = paws[i];
      p[0] = x;
      p[1] = z;
      p[2] = depth;
    },
    // A splash or a footfall. `size` (metres) is the body's that made it:
    // 0 for the cat's own (its rings, in its texels); larger for another
    // body, whose rings go to the sources' pool, sized to it. In still
    // water either goes to that water. `delay` (s): it starts that much
    // later (a thrown drop landing).
    ring(x, z, strength, size = 0, delay = 0) {
      if (![x, z, strength, size, delay].every(Number.isFinite) || strength <= 0) return;
      const pool = stillAt(x, z);
      if (pool) return pool.ring(x, z, now, Math.min(strength, 2) * (size > 0 ? Math.min(2, Math.sqrt(size / 0.1)) : 1));
      if (size > 0) {
        sourceRings.unshift([x, z, now, Math.min(6, Math.max(0.04, size * Math.min(strength, 2)))]);
        if (sourceRings.length > WAKE.sourceRings) sourceRings.pop();
        return;
      }
      rings.unshift([x, z, now + Math.max(0, delay), Math.min(strength, 2)]);
      if (rings.length > WAKE.rings) rings.pop();
    },
    // Another body in the water this frame (animal-forms.js waterMark):
    // o = { x, z, heading, mark (0…1, how much it cuts the surface), speed
    // (m/s through the water), half, radius (its waterline's half length
    // and half breadth), strength (0…2), priority (who keeps a source when
    // more claim than there are) }. Returns whether it holds a source.
    source(key, o) {
      if (key == null || !o || ![o.x, o.z, o.heading, o.mark, o.speed, o.half, o.radius, o.strength, o.priority].every(Number.isFinite)) return false;
      if (stillAt(o.x, o.z)) return false;
      let slot = sources.find((s) => s.key === key);
      if (!slot) {
        // A free source (nobody's, its trail gone), else the weakest one,
        // if this body is much more worth seeing. A holder keeps its worth
        // for a moment between claims, so the order bodies are updated in
        // never decides who holds a source.
        slot = sources.find((s) => s.key === null || (s.seen !== now && !s.trail.length));
        if (!slot) {
          const worth = (s) => (now - s.seen < 0.25 ? s.priority : 0);
          let weakest = null;
          for (const s of sources) if (!weakest || worth(s) < worth(weakest)) weakest = s;
          if (worth(weakest) * 1.3 >= o.priority) return false;
          slot = weakest;
        }
        slot.key = key;
        slot.trail.length = 0;
        slot.progress = 0;
      }
      const radius = Math.min(2.5, Math.max(0.03, o.radius));
      Object.assign(slot, {
        seen: now, x: o.x, z: o.z, heading: o.heading, mark: Math.max(0, Math.min(1, o.mark)), speed: Math.max(0, o.speed),
        half: Math.min(8, Math.max(0, o.half)), radius, strength: Math.max(0, Math.min(2, o.strength)), priority: o.priority,
        // Wider bodies drop their points further apart and keep them longer.
        spacing: Math.max(0.5, radius * 1.5), life: Math.min(14, 4 + radius * 4),
      });
      if (slot.strength < 0.03 || slot.mark < 0.02) return true;
      const last = slot.trail[0];
      const gone = last ? Math.max(Math.hypot(o.x - last[0], o.z - last[1]) / slot.spacing, (now - last[2]) / 1.2) : 1;
      slot.progress = Math.min(1, gone);
      if (gone >= 1) {
        slot.trail.unshift([o.x, o.z, now, slot.strength * slot.mark]);
        if (slot.trail.length > WAKE.sourceTrail) slot.trail.pop();
        slot.progress = 0;
      }
      return true;
    },
    // The texels, or null when nothing has changed since an empty upload.
    pack() {
      while (trail.length && now - trail[trail.length - 1][2] > TRAIL_LIFE) trail.pop();
      while (rings.length && now - rings[rings.length - 1][2] > RING_LIFE) rings.pop();
      while (boatTrail.length && now - boatTrail[boatTrail.length - 1][2] > BOAT_LIFE) boatTrail.pop();
      while (sourceRings.length && now - sourceRings[sourceRings.length - 1][2] > sourceRipple(sourceRings[sourceRings.length - 1][3]).life) sourceRings.pop();
      let moving = sourceRings.length > 0;
      for (const s of sources) {
        while (s.trail.length && now - s.trail[s.trail.length - 1][2] > s.life) s.trail.pop();
        // Not claimed this frame: the body has left the water (or the
        // view); its trail fades out, then the source is free.
        if (s.seen !== now) {
          s.mark = 0;
          if (!s.trail.length) s.key = null;
        }
        if (s.key !== null) moving = true;
      }
      const wading = paws.some((p) => p[2] > 0.005);
      const active = body.immersion > 0.01 || wading || trail.length || rings.length || boat.on || boatTrail.length || moving;
      if (!active) {
        if (idle) return null;
        idle = true;
        data.fill(0);
        return data;
      }
      idle = false;
      data.fill(0);
      data.set([body.x, body.z, body.heading, body.immersion, body.speed, body.half, body.radius, trail.length], 0);
      // Enclose active sources, rather than centring a broad disk on the cat.
      // Three Gaussian widths retain >99.9% of the visible ripple packet;
      // bounds include the expanding foam as well as its advancing front.
      bound[2] = -1;
      if (body.immersion > 0.01) encloseSource(bound, body.x, body.z, body.half + body.radius + 0.9 + 2.2 * Math.min(Math.max(body.speed, 0), 1.2)); // its V (wake.wgsl)
      for (const t of trail) {
        const age = Math.max(0, now - t[2]);
        const foam = 3 * (body.radius * (1 + age * 0.5) + 0.03);
        const ripple = age < 4.5 ? body.radius + 0.32 * age + 3 * (0.08 + 0.09 * age) : 0;
        encloseSource(bound, t[0], t[1], Math.max(foam, ripple));
      }
      for (const r of rings) {
        const age = Math.max(0, now - r[2]);
        encloseSource(bound, r[0], r[1], Math.max(0.4 * age + 3 * (0.04 + 0.1 * age), 3 * (0.05 + 0.22 * Math.sqrt(age) * (0.5 + r[3] * 0.5))));
      }
      // Paws in a passing wash trail froth downstream, farther the faster it runs.
      const rush = Math.min(Math.hypot(body.flow[0], body.flow[1]), 2.5);
      for (const p of paws) if (p[2] > 0.005) encloseSource(bound, p[0], p[1], 0.925 + 0.25 * rush);
      // Keep the swimmer's own bounds too. A moored boat and distant
      // swimmer can otherwise put most of the bay through both wake loops.
      for (let i = 0; i < paws.length; i++) {
        const offset = (PAWS + i) * 4;
        data.set(paws[i], offset);
        data[offset + 3] = i < 2 && bound[2] > 0 ? bound[i] : 0;
      }
      data[FLOW * 4] = body.flow[0];
      data[FLOW * 4 + 1] = body.flow[1];
      data[FLOW * 4 + 2] = Math.max(bound[2], 0);
      data[FLOW * 4 + 3] = body.stroke;
      // The boat: its hull and reflection reach, and its wake's wedge
      // (spreading ~0.35 m a side per metre astern) out to where it fades.
      const boatBound = BOAT_BOUND;
      boatBound[2] = -1;
      if (boat.on) encloseSource(boatBound, boat.x, boat.z, 2.3 + 2.4 + Math.min(Math.abs(boat.speed), 3) * 0.6);
      let along = 0;
      for (let i = 0; i < boatTrail.length; i++) {
        const t = boatTrail[i];
        const prev = i ? boatTrail[i - 1] : boat.on ? [boat.x - Math.sin(boat.heading) * 2.2, boat.z - Math.cos(boat.heading) * 2.2] : t;
        along += Math.hypot(t[0] - prev[0], t[1] - prev[1]);
        if (t[3] > 0.02) encloseSource(boatBound, t[0], t[1], 1.6 + along * 0.4);
      }
      if (boatBound[2] > 0) {
        if (bound[2] < 0) bound.set(boatBound);
        else encloseSource(bound, boatBound[0], boatBound[1], boatBound[2]);
        data.set([boatBound[0], boatBound[1], boatBound[2], boatTrail.length], BOAT * 4);
        data.set([boat.x, boat.z, boat.heading, boat.on ? boat.level : -100], (BOAT + 1) * 4);
        data.set([boat.speed, boat.sway, boat.chop, boat.heave], (BOAT + 2) * 4);
        boatTrail.forEach((t, i) => data.set(t, (BOAT_TRAIL + i) * 4));
      }
      data.set(bound, 8);
      data[11] = rings.length;
      trail.forEach((t, i) => data.set(t, (3 + i) * 4));
      rings.forEach((r, i) => data.set(r, (RINGS + i) * 4));
      // Other bodies, packed densely behind their own gate.
      sourceBound[2] = -1;
      let packed = 0;
      for (const s of sources) {
        if (s.key === null || (!s.trail.length && s.mark < 0.02)) continue;
        const base = (MOVERS + 1 + packed * MOVER_STRIDE) * 4;
        const { speed: c, life } = sourceRipple(s.radius);
        slotBound[2] = -1;
        if (s.mark > 0.02) encloseSource(slotBound, s.x, s.z, s.half + s.radius * 2 + 0.6 + Math.min(s.speed, 3) * 0.3);
        for (const t of s.trail) {
          const age = Math.max(0, now - t[2]);
          const foam = 3 * (s.radius * (1 + age * 0.4) + 0.03);
          const ripple = age < life ? s.radius + c * age + 3 * (s.radius * 0.6 + 0.06 * age) : 0;
          encloseSource(slotBound, t[0], t[1], Math.max(foam, ripple));
        }
        if (slotBound[2] <= 0) continue;
        data.set([s.x, s.z, s.heading, s.mark], base);
        data.set([s.speed, s.half, s.radius, s.trail.length], base + 4);
        data.set([slotBound[0], slotBound[1], slotBound[2], s.trail.length >= WAKE.sourceTrail ? s.progress : 0], base + 8);
        s.trail.forEach((t, i) => data.set(t, base + 12 + i * 4));
        encloseSource(sourceBound, slotBound[0], slotBound[1], slotBound[2]);
        packed++;
      }
      sourceRings.forEach((r, i) => {
        const { speed: c } = sourceRipple(r[3]);
        const age = Math.max(0, now - r[2]);
        encloseSource(sourceBound, r[0], r[1], Math.max(c * age + r[3] + 3 * (r[3] * 0.5 + 0.08 * age), 3 * r[3] * (1 + Math.sqrt(age))));
        data.set(r, (MOVER_RINGS + i) * 4);
      });
      if (sourceBound[2] > 0) data.set([sourceBound[0], sourceBound[1], sourceBound[2], packed + sourceRings.length * 16], MOVERS * 4);
      return data;
    },
  };
}

const BOAT_BOUND = new Float64Array(3);

// Conservative circle union using one reusable CPU scratch buffer.
function encloseSource(bound, x, z, radius) {
  if (bound[2] < 0) { bound[0] = x; bound[1] = z; bound[2] = radius; return; }
  const d = Math.hypot(x - bound[0], z - bound[1]);
  if (d + radius <= bound[2]) return;
  if (d + bound[2] <= radius) { bound[0] = x; bound[1] = z; bound[2] = radius; return; }
  const grown = (bound[2] + d + radius) * 0.5;
  const shift = (grown - bound[2]) / Math.max(d, 1e-6);
  bound[0] += (x - bound[0]) * shift;
  bound[1] += (z - bound[1]) * shift;
  bound[2] = grown;
}
