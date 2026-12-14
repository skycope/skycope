import { HULL, hullPoint, keel, sheer, halfBreadth } from "./boat-forms.js";
import { shoreDistance, groundHeight } from "./terrain.js";
import { seabedDepth, shoreAlong } from "./sea-surface.js";

// The launch, without any drawing: the boat lies upturned on its two logs
// (places' prop) until the cat pushes at it or hops onto it; then it rocks
// on the logs, rolls over onto its keel down off them and scrapes down the
// sand, bow or stern first (whichever end already points that way), into
// the water, where it floats off and the dynamics take over with the way it
// carries. At every moment some part of it bears on the logs, the sand or
// the water: its height is the highest of those contacts, never more.
//
// pose(t, out): out = { x, y, z, heading, pitch, roll, vx, vz, phase,
// floating }; phase "rock" | "roll" | "slide"; floating once the water
// under its keel holds it (ride.js hands it to the dynamics).

export const LAUNCH = {
  // Seconds rocking on the logs, then rolling over.
  rock: 0.8,
  roll: 1.7,
  // The slide: acceleration down the sand (m/s²), top speed, the logs'
  // height under the gunwale.
  push: 0.7,
  top: 1.4,
  logs: 0.2,
};

const H = HULL.half;
// The midship section's outline (across, up), for its lowest point at any
// roll; and the keel's contact stations along the hull.
const SECTION = [];
for (let i = 0; i <= 10; i++) for (const side of [-1, 1]) {
  const p = hullPoint(0, i / 10, side);
  SECTION.push([p[0], p[1]]);
}
const KEEL = [-0.92, -0.45, 0, 0.45, 0.8].map((s) => [s * H, keel(s) - 0.02]);
// The bottom, finely (along, across, height): where it rides over a log.
const BOTTOM = [];
for (let s = -0.98; s <= 0.92; s += 0.05)
  for (const t of [0, 0.2, 0.4]) for (const side of t ? [-1, 1] : [1]) {
    const p = hullPoint(s, t, side);
    BOTTOM.push([s * H, p[0], p[1] - (t ? 0 : 0.02)]);
  }
// (along, height) pairs a hull over a log may bear on; reused.
const support = new Float64Array(2 * (KEEL.length + BOTTOM.length));

// The bare sand and seabed: what the launch slides on (not the hull's own
// walk tile).
export function bareSand(x, z) {
  const inland = shoreDistance(x, z);
  return inland < 0 ? Math.max(groundHeight(x, z), -seabedDepth(-inland, shoreAlong(x, z))) : groundHeight(x, z);
}

// The lowest point of the midship section rolled by `roll` (hull frame).
function lowest(roll) {
  const c = Math.cos(roll), s = Math.sin(roll);
  let low = Infinity;
  for (const [v, y] of SECTION) low = Math.min(low, y * c - v * s);
  return low;
}

// Upturned on its two logs (landmark { x, z, facing }; bed: bareSand):
// each end's gunwale LAUNCH.logs above the highest sand under that end,
// the gunwale straight between them. The pose the places prop draws its
// hull in (place-shore.js) and the launch starts from, so nothing jumps
// when the cat pushes it: { x, y, z, heading, pitch, roll, logY } (y the
// hull frame's origin; boat.js's euler (−pitch, heading, −roll), YXZ).
export function restPose(landmark, bed = bareSand) {
  const fx = Math.sin(landmark.facing), fz = Math.cos(landmark.facing);
  const endRest = (s0, s1) => {
    let g = -Infinity;
    for (let s = s0; s <= s1 + 1e-6; s += 0.125)
      for (const v of [-0.8, 0, 0.8]) g = Math.max(g, bed(landmark.x + fx * s * H + fz * v, landmark.z + fz * s * H - fx * v));
    return g;
  };
  const sternRest = endRest(-1, -0.4), bowRest = endRest(0.4, 1);
  const logY = (sternRest + bowRest) / 2;
  return { x: landmark.x, y: logY + LAUNCH.logs - lowest(Math.PI), z: landmark.z, heading: landmark.facing, pitch: Math.atan2(bowRest - sternRest, 2 * H), roll: Math.PI, logY };
}

// landmark { x, z, facing }; to { x, z } where it is going (the cove);
// bed(x, z): the sand, seabed or a boulder's top; water(x, z): the sea's
// surface as drawn (−∞ on dry land).
// logs(x, z): the top of the logs it lay on (−∞ off them): once it is on
// its keel it slides over them, not through them.
export function createLaunch({ landmark, to, bed, water, logs = null }) {

  const dx = to.x - landmark.x, dz = to.z - landmark.z;
  const run = Math.hypot(dx, dz) || 1;
  const ux = dx / run, uz = dz / run;
  // Bow first if it already points down the beach, else stern first.
  const down = Math.atan2(ux, uz);
  const bowFirst = Math.cos(down - landmark.facing) >= 0;
  const slideHeading = bowFirst ? down : down + Math.PI;
  const turn = wrap(slideHeading - landmark.facing);
  // Upturned on its logs, as the places prop lies (restPose; the pitch
  // was steeper here than the prop's, so the hull jumped at the push).
  const rest0 = restPose(landmark, bed);
  const logPitch = rest0.pitch;
  const logY = rest0.logY;
  // Resting on its keel at (x, z, heading): height and pitch from the sand
  // under its keel stations (and the logs while it is still on them).
  const rest = { y: 0, pitch: 0 };
  let previousTime = -1, pitch = logPitch, height = rest0.y;
  function onKeel(x, z, heading, dt) {
    const fx = Math.sin(heading), fz = Math.cos(heading);
    // Each keel station's height were the hull level there (sand less its
    // keel's own height), the pitch that lays it on both ends, and the
    // height that keeps every station on or above its sand.
    const h = KEEL.map(([u, k]) => bed(x + fx * u, z + fz * u) - k);
    const first = KEEL[0][0], last = KEEL[KEEL.length - 1][0];
    let tan = Math.max(-0.25, Math.min(0.25, (h[h.length - 1] - h[0]) / (last - first)));
    let y = -Infinity;
    for (let i = 0; i < KEEL.length; i++) y = Math.max(y, h[i] - KEEL[i][0] * tan);
    // The logs are narrower than the stations' spacing: the bottom bears
    // on them wherever it crosses one. Include those contacts in the
    // same support calculation as the sand.
    if (logs) {
      let n = 0;
      for (let i = 0; i < KEEL.length; i++) {
        support[n++] = KEEL[i][0];
        support[n++] = h[i];
      }
      for (const [u, v, k] of BOTTOM) {
        const top = logs(x + fx * u + fz * v, z + fz * u - fx * v);
        if (top > -Infinity) {
          support[n++] = u;
          support[n++] = top - k;
        }
      }
      // The lowest legal centre height is a convex function of slope.
      // Penalise departures from the beach grade so that a bearer moving
      // across the centre of mass cannot flip the hull between two slopes.
      const grade = tan;
      function centre(slope) {
        let floor = -Infinity;
        for (let i = 0; i < n; i += 2) floor = Math.max(floor, support[i + 1] - support[i] * slope);
        return floor;
      }
      let lo = -0.4, hi = 0.4;
      for (let i = 0; i < 11; i++) {
        const mid = (lo + hi) * 0.5;
        const gradient = (centre(mid + 0.001) - centre(mid - 0.001)) * 500;
        if (gradient + 2.5 * (mid - grade) < 0) lo = mid;
        else hi = mid;
      }
      const target = Math.atan((lo + hi) * 0.5);
      pitch += (target - pitch) * (1 - Math.exp(-dt * 12));
      tan = Math.tan(pitch);
      y = centre(tan);
    }
    rest.pitch = Math.atan(tan);
    rest.y = y;
    return rest;
  }
  // The water's hold: the surface at the hull's middle and ends.
  function afloatAt(x, z, heading) {
    const fx = Math.sin(heading), fz = Math.cos(heading);
    let level = Infinity;
    for (const u of [-0.8 * H, 0, 0.8 * H]) level = Math.min(level, water(x + fx * u, z + fz * u));
    return level;
  }

  const slideFrom = 0.6;
  return {
    bowFirst,
    slideHeading,
    // Reserve the turn on the logs and the slide before the hull moves.
    clearance(x, z) {
      const rx = x - landmark.x, rz = z - landmark.z;
      const along = Math.min(run + H, Math.max(0, rx * ux + rz * uz));
      return Math.min(Math.hypot(rx, rz) - H - slideFrom,
        Math.hypot(rx - along * ux, rz - along * uz) - HULL.beam / 2);
    },
    // The pose `t` seconds after the cat's push.
    pose(t, out) {
      const previousY = out.y, previousPitch = out.pitch;
      out.vy = out.vp = 0;
      const dt = previousTime < 0 || t < previousTime ? 1 : t - previousTime;
      previousTime = t;
      const rockEnd = LAUNCH.rock, rollEnd = LAUNCH.rock + LAUNCH.roll;
      out.vx = out.vz = 0;
      out.floating = false;
      if (t < rockEnd) {
        // Knocked on its logs: it rocks, still upside down.
        const k = t / rockEnd;
        out.phase = "rock";
        out.x = landmark.x;
        out.z = landmark.z;
        out.heading = landmark.facing;
        out.roll = Math.PI + Math.sin(t * 15) * 0.07 * (1 - k) * Math.min(1, t * 6);
        out.pitch = logPitch;
        out.y = logY + LAUNCH.logs - lowest(out.roll);
        return out;
      }
      if (t < rollEnd) {
        // Over onto its keel, sliding off the logs as it goes.
        const k = smooth01((t - rockEnd) / LAUNCH.roll);
        out.phase = "roll";
        out.roll = Math.PI * (1 - k);
        out.heading = landmark.facing + turn * k;
        // A little way down the beach as it comes over.
        const along = 0.6 * k;
        out.x = landmark.x + ux * along;
        out.z = landmark.z + uz * along;
        const logs = LAUNCH.logs * (1 - smooth01(k * 1.6));
        const sand = onKeel(out.x, out.z, out.heading, dt);
        out.pitch = logPitch * (1 - k) + sand.pitch * k;
        // Its lowest point on the logs or the sand beneath it; coming onto
        // its keel, the keel's own rest.
        const support = Math.max(logY + logs, bed(out.x, out.z));
        out.y = Math.max(support - lowest(out.roll), k > 0.7 ? sand.y - 0.3 * (1 - smooth01((k - 0.7) / 0.3)) : -Infinity);

        height = out.y;
        return out;
      }
      // Down the sand: pushed, then running with the slope, then afloat.
      const ts = t - rollEnd;
      const tTop = LAUNCH.top / LAUNCH.push;
      const along = slideFrom + (ts < tTop ? 0.5 * LAUNCH.push * ts * ts : 0.5 * LAUNCH.push * tTop * tTop + LAUNCH.top * (ts - tTop));
      const speed = Math.min(LAUNCH.top, LAUNCH.push * ts);
      out.phase = "slide";
      out.heading = slideHeading;
      out.roll = 0;
      out.x = landmark.x + ux * along;
      out.z = landmark.z + uz * along;
      out.vx = ux * speed;
      out.vz = uz * speed;
      const sand = onKeel(out.x, out.z, out.heading, dt);
      const level = afloatAt(out.x, out.z, out.heading);
      out.pitch = sand.pitch;
      // Once a log drops away, limit the descent rate instead of
      // dropping the full bearer height in one frame.
      height = Math.max(sand.y, height - 1.6 * dt);
      out.y = height;
      // The sea lifts it once its surface is above where the sand holds it.
      if (Number.isFinite(level) && level > sand.y - 0.03) {
        const lift = Math.min(1, (level - sand.y + 0.03) / 0.08);
        out.y = Math.max(height, level);
        out.pitch *= 1 - lift;
        out.floating = lift >= 1 || along > run + 2;
      }
      if (along > run + 6) out.floating = true;
      if (dt > 0 && dt < 0.1 && Number.isFinite(previousY) && Number.isFinite(previousPitch)) {
        out.vy = Math.max(-1.6, Math.min(1.6, (out.y - previousY) / dt));
        out.vp = Math.max(-1, Math.min(1, (out.pitch - previousPitch) / dt));
      }
      return out;
    },
  };
}

// Whether a cat at (x, y, z) is pushing at or standing on the upturned hull
// on its logs: within `reach` of its outline (pushing toward it), or over
// it and above the logs.
export function touchesUpturned(landmark, cat, wantX, wantZ, reach = 0.45) {
  const fx = Math.sin(landmark.facing), fz = Math.cos(landmark.facing);
  const dx = cat.x - landmark.x, dz = cat.z - landmark.z;
  const u = dx * fx + dz * fz, v = dx * fz - dz * fx;
  const s = Math.max(-1, Math.min(1, u / H));
  const gap = Math.hypot(Math.max(0, Math.abs(u) - H), Math.max(0, Math.abs(v) - halfBreadth(s)));
  if (gap === 0) return true;
  const pushing = Math.hypot(wantX, wantZ) > 0.3 && wantX * -dx + wantZ * -dz > 0;
  return gap < reach && pushing;
}

function smooth01(x) {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
}
function wrap(a) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}
export { sheer };
