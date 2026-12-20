import { groundHeight, shoreDistance } from "./terrain.js";
import { seabedDepth, shoreAlong } from "./sea-surface.js";
import { tileHeight, spring } from "./walker.js";

// The bed under (x, z) as the cat's walker has it (walker.js base): sand
// ashore, and offshore the seabed the sea draws where that is higher than
// the terrain. On the terrain alone, seals swam in water they took for a
// metre deep where the drawn bed was 0.3 m under them, and rode high in it.
export function islandGround(x, z) {
  const g = groundHeight(x, z);
  const inland = shoreDistance(x, z);
  return inland < 0 ? Math.max(g, -seabedDepth(-inland, shoreAlong(x, z))) : g;
}

// One ground and one way of moving for the island's small animals
// (critters.js, shore-life.js; seals.js stands on the same surface).
//
// Upstream of QA-07: each mover had its own idea of the ground (sand from
// groundHeight, which knows no boulders; boulders as their centres plus a
// margin) and set its heading and height outright when its state changed.
// So gulls and oystercatchers walked through rocks and dropped a metre on
// landing, and butterflies flipped round in a frame. Here every small
// mover gets the same things:
//
//   surface(x, z)   the ground the cat walks: sand, and the boulder and
//                   landmark tiles (walker.surfaceOf over the domes). An
//                   animal stands at this height, so it is never inside rock.
//   canStep(y, x, z, run)
//                   whether a step of `run` metres from height y onto (x, z)
//                   is one a small animal takes: up no steeper than ~50°,
//                   down no more than a hop. A rock face is a wall; a low
//                   flat stone is walked over.
//   flat(x, z)      open sand or a low, level stone: somewhere to stand,
//                   land or appear.
//   steer(m, want, turnRate, speed, accel, dt)
//                   headings are only ever turned, at a bounded rate, and
//                   speed only eased; the animal goes forward only as far
//                   as it faces where it wants to go. Returns the step.
//   flight(m, want, omega, dt)
//                   height above the surface on a critically damped spring
//                   (m.lift = { x, v }), so a bird flares down onto the
//                   ground rather than being set on it.
//
// domes: forest.obstacles.domes (with the landmarks' tiles). avoid(x, z):
// a predicate for places to keep off, for a caller that has no tiles.
// ground(x, z): the terrain (worlds: a scene's world provider, world.js;
// the island's by default). Nothing allocates per call.
export function createFooting({ domes = null, avoid = null, ground = islandGround } = {}) {
  const groundHeight = ground;
  const surface = domes?.length ? groundOf(domes, ground) : ground;
  const canStep = (y, x, z, run) => {
    if (avoid?.(x, z)) return false;
    const s = surface(x, z);
    return s - y <= 0.02 + run * 1.2 && y - s <= 0.05 + run * 3;
  };
  const flat = (x, z) => {
    if (avoid?.(x, z)) return false;
    const s = surface(x, z);
    if (s - groundHeight(x, z) > 0.25) return false;
    const e = 0.25;
    return Math.abs(surface(x + e, z) - s) < 0.12 && Math.abs(surface(x - e, z) - s) < 0.12
      && Math.abs(surface(x, z + e) - s) < 0.12 && Math.abs(surface(x, z - e) - s) < 0.12;
  };
  return { surface, canStep, flat };
}

// The ground under (x, z): sand, or the highest tile there. Tiles are
// bucketed in 4 m cells by their true extent, not their nominal radius (a
// boulder's tile runs past its r, and a culling by r left penguins walking
// 0.7 m inside one on seed 42). No allocation per query.
export function groundOf(domes, groundHeight = islandGround) {
  const CELL = 4;
  const cells = new Map();
  for (const d of domes) {
    const x1 = d.x0 + (d.nx - 1) * d.cell, z1 = d.z0 + (d.nz - 1) * d.cell;
    for (let i = Math.floor(d.x0 / CELL); i <= Math.floor(x1 / CELL); i++)
      for (let j = Math.floor(d.z0 / CELL); j <= Math.floor(z1 / CELL); j++) {
        const key = i * 4096 + j;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(d);
      }
  }
  return (x, z) => {
    let y = groundHeight(x, z);
    const c = cells.get(Math.floor(x / CELL) * 4096 + Math.floor(z / CELL));
    if (c) for (let k = 0; k < c.length; k++) {
      const h = tileHeight(c[k], x, z);
      if (h > y) y = h;
    }
    return y;
  };
}

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// m: { heading, speed }. Turns m.heading toward `want` at no more than
// `turnRate` rad/s and eases m.speed toward `speed` (scaled by how nearly it
// faces the way it wants to go) at `accel` m/s². Returns the distance to
// move along the new heading this frame.
export function steer(m, want, turnRate, speed, accel, dt) {
  const d = wrap(want - m.heading);
  const t = turnRate * dt;
  m.heading = wrap(m.heading + (d > t ? t : d < -t ? -t : d));
  const facing = Math.cos(wrap(want - m.heading));
  const goal = speed * (facing > 0 ? facing * facing : 0);
  const a = accel * dt;
  const ds = goal - m.speed;
  m.speed += ds > a ? a : ds < -a ? -a : ds;
  return m.speed * dt;
}

// A bird's height above the ground, eased: m.lift = { x, v } (metres, m/s).
export function flight(m, want, omega, dt) {
  return spring(m.lift, want, omega, dt);
}
