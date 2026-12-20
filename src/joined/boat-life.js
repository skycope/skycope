// The fisherman's boat in play in the joined frame: live's boat-ride.js
// (moored in the cove on its painter, boarded by swimming or wading up and
// pushing at it or jumping beside it, steered by the walker's input and by
// a tap on the sea, left by jumping or over the bow on the sand) joined to
// the joined frame's walker, as boat.js attach/afterThread do in live.
//
// The joined frame has no gifts yet, so the boat starts afloat at its
// mooring (boat-ride.js wake(false)), or where it was last left (the same
// per-seed record as live's). The upturned hull on its logs is not packed
// (core/props.js launches it before packing).
//
// Each frame after the walker steps: the hull and its trail into the cat's
// wake row (wake.js boat(...): the sea's hull water, mirror and Kelvin
// wake), the bow's slaps into the shared wave hits, and the painter's two
// ends for the actor to draw. Nothing is drawn here (actors-boat.js).
import { placesLayout } from "../place-layout.js";
import { createBoatRide } from "../boat-ride.js";
import { BOAT } from "../boat-dynamics.js";
import { SWIM_LIMIT } from "../walker.js";
import { capsule } from "../blockers.js";
import { POST, HULL, sheer } from "../boat-forms.js";
import { shoreAlong } from "../sea-surface.js";
import { ISLAND } from "../terrain.js";

const PAINTER_SLACK = 0.3;

export function createBoatLife({ walker, sea, wake, seed, storage }) {
  const landmark = placesLayout(seed).find((p) => p.id === "boat");
  if (!landmark || !walker) return null;
  const ride = createBoatRide({ landmark, sea, bed: walker.bed, solids: walker.solids, magic: null, swimLimit: SWIM_LIMIT, seed, ...(storage !== undefined ? { storage } : {}) });
  walker.ride = ride;
  ride.attachHull(null);
  ride.wake(false);
  const post = ride.post;
  // The post in the cove: the cat swims round it, the boat fends off it.
  const postBody = capsule({ x: post.x, y: post.bed - 0.3, z: post.z }, { x: post.x, y: POST.top, z: post.z }, 0.09, { live: true, lens: false });
  walker.solids.addBody(postBody);

  const s = ride.state;
  let swell = null;
  let lastSurfHit = -10;
  // The painter: the stem head's ring to the post's ring (or the anchor),
  // hanging in its slack; null while the cat has the boat.
  const rope = { on: false, a: [0, 0, 0], b: [0, 0, 0], sag: 0, water: new Float32Array(11).fill(-100) };
  // wave-effects.js reads the hull's foam from a boat-waves-shaped record.
  const foam = {
    state: { enabled: true, active: false },
    boat: s,
    surfPhase(time) {
      if (!swell) return 0;
      return shoreAlong(s.x, s.z) * swell[0] - swell[1] * time + swell[2];
    },
  };

  // After the walker's step (it ran ride.update), every frame in play.
  function after(dt, { time, swell: swellNow = null, waveHits = null }) {
    if (swellNow) swell = swellNow;
    foam.state.active = ride.afloat;
    if (!ride.afloat) { wake.noBoat(); rope.on = false; return; }
    for (const e of ride.events) {
      if (e.type === "bow-slap") {
        wake.ring(e.x, e.z, 0.4 + e.strength * 0.65);
        waveHits?.record({ kind: "boat-slap", x: e.x, y: e.y, z: e.z, time, strength: e.strength, dx: e.fx, dz: e.fz, radius: 0.75, sourceId: "boat" });
      }
    }
    // Its wake crossing a breaking crest throws up the surf behind it.
    if (waveHits && s.surfCross > 0.35 && s.breaking > 0.4 && time - lastSurfHit > 1.8) {
      lastSurfHit = time;
      const fx = Math.sin(s.heading), fz = Math.cos(s.heading);
      const sx = s.x - fx * (BOAT.length * 0.6), sz = s.z - fz * (BOAT.length * 0.6);
      const rx = sx - ISLAND.x, rz = sz - ISLAND.z, rl = Math.hypot(rx, rz) || 1;
      waveHits.record({ kind: "boat-surf", x: sx, y: s.level, z: sz, time, strength: Math.min(1, Math.max(0.15, s.surfCross * (0.5 + 0.5 * s.breaking))), dx: -rx / rl, dz: -rz / rl, radius: 1.1, sourceId: "boat" });
    }
    wake.boat(s.x, s.z, s.heading, s.y, s.u, s.v, s.chop, s.vy);
    const t = ride.ride.state === "waiting" ? ride.tether : null;
    rope.on = !!t;
    if (t) {
      // The ring on the stem head, as boat.js (Euler YXZ: -pitch, heading, -roll).
      const lz = HULL.half + 0.02, ly = sheer(1) + 0.03;
      const r = -s.roll, pa = -s.pitch, sh = Math.sin(s.heading), ch = Math.cos(s.heading);
      const x1 = -ly * Math.sin(r), y1 = ly * Math.cos(r);
      const y2 = y1 * Math.cos(pa) - lz * Math.sin(pa), z2 = y1 * Math.sin(pa) + lz * Math.cos(pa);
      rope.a[0] = s.x + x1 * ch + z2 * sh; rope.a[1] = s.y + y2; rope.a[2] = s.z - x1 * sh + z2 * ch;
      rope.b[0] = t.x; rope.b[1] = t.y; rope.b[2] = t.z;
      const d = Math.hypot(rope.b[0] - rope.a[0], rope.b[1] - rope.a[1], rope.b[2] - rope.a[2]);
      const length = Math.max(d, Math.hypot(t.length, rope.a[1] - t.y) + PAINTER_SLACK);
      rope.sag = Math.min(1.2, Math.sqrt((3 * d * Math.max(0, length - d)) / 8));
      for (let i = 0; i <= 10; i++) {
        const k = i / 10;
        const h = sea.drawn(rope.a[0] + (rope.b[0] - rope.a[0]) * k, rope.a[2] + (rope.b[2] - rope.a[2]) * k);
        rope.water[i] = Number.isFinite(h) ? h : -100;
      }
    }
  }

  return {
    ride, landmark, post, rope, foam, after,
    get afloat() { return ride.afloat; },
    get aboard() { return ride.aboard; },
    // The hull's pose for the actor (dyn.state: x, y, z, heading, pitch, roll, waterline).
    get pose() { return ride.afloat ? s : null; },
  };
}
