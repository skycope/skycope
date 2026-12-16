// The cat over small rocks (Sky, 16 Dec: "cat glitches when moving over
// small rocks"). Finds the stones the cat can step onto in a built world
// (tests/qa-world.js), drives it over each (walking and running, head on and
// at a glance, uphill and downhill, stopping on top) and measures, from the
// drawn body (cat.js) as well as the walker:
//   lift     the drawn body's vertical acceleration over a 1/30 s window
//            (m/s²): a step in its height reads as a spike, whatever the
//            frame rate
//   tilt     the drawn body's pitch and roll rate over the same window (°/s)
//   stutter  the fall in ground speed along the heading over the window,
//            beyond what the walker's own braking allows (m/s²)
//   shove    speed across the heading (m/s): the cat pushed sideways
//   flicker  airborne spells per pass that the player did not ask for
//            (no jump pressed), and how many were shorter than 0.15 s
//   snap     a planted paw moving (m) or its sole turning (°) in one frame
//   inside   the drawn paws below the rock's surface under them (m), and
//            the body's belly below it (clearance, m)
//   support  the walker's support height jumping in one frame (m)
//   camera   the lens's vertical acceleration over the window (m/s²)
// Each against the same pass over flat sand nearby, so a bound measures
// what the rock adds.
import * as THREE from 'three';
import { groundHeight, shoreDistance } from '../src/terrain.js';
import { CAT_SCALE, PAW_LIFT } from '../src/cat-rig.js';
import { placeCat, stepWorld } from './qa-world.js';

const DEG = 180 / Math.PI;
const W = 1 / 30;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// Stones a cat steps onto: each rock tile's height over the ground, its
// footprint and the step at its rim. Isolated from other rocks, trunks,
// walls and the sea so a pass measures the one stone.
export function smallRocks(world, { min = 0.025, max = 0.3, limit = 8 } = {}) {
  const { walker, obstacles } = world;
  const domes = obstacles.domes.filter((d) => !d.gradient && !d.bridge);
  const out = [];
  for (const d of domes) {
    let top = -Infinity;
    for (const h of d.heights) if (h > top) top = h;
    const g = groundHeight(d.x, d.z);
    const rise = top - g;
    if (!(rise > min && rise < max)) continue;
    if (shoreDistance(d.x, d.z) < d.r + 3) continue;
    if (domes.some((e) => e !== d && Math.hypot(e.x - d.x, e.z - d.z) < d.r + e.r + 1.5)) continue;
    if (obstacles.trunks.some((t) => Math.hypot(t.x - d.x, t.z - d.z) < d.r + t.r + 1.8)) continue;
    if (walker.solids.distance(d.x, g + 0.2, d.z, 3) < d.r + 1.5) continue;
    // Footprint (where the stone stands out of the ground) and rim step,
    // along 24 rays from the centre.
    let foot = 0, rim = 0;
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2, ca = Math.sin(a), sa = Math.cos(a);
      let edge = 0, prev = walker.surface(d.x, d.z);
      for (let s = 0.01; s < d.r + 0.3; s += 0.01) {
        const x = d.x + ca * s, z = d.z + sa * s;
        const h = walker.surface(x, z);
        if (h > groundHeight(x, z) + 0.005) edge = s;
        rim = Math.max(rim, prev - h);
        prev = h;
      }
      foot += edge / 24;
    }
    out.push({ x: d.x, z: d.z, r: d.r, rise: +rise.toFixed(3), foot: +foot.toFixed(3), rim: +rim.toFixed(3), tile: d });
  }
  out.sort((a, b) => a.rise - b.rise);
  // Spread over the range of heights.
  if (out.length <= limit) return out;
  return Array.from({ length: limit }, (_, i) => out[Math.round((i * (out.length - 1)) / (limit - 1))]);
}

// The passes over one stone.
export function passes(rock, { stop = true } = {}) {
  const e = 0.25;
  const gx = groundHeight(rock.x + e, rock.z) - groundHeight(rock.x - e, rock.z);
  const gz = groundHeight(rock.x, rock.z + e) - groundHeight(rock.x, rock.z - e);
  const up = Math.hypot(gx, gz) > 1e-4 ? Math.atan2(gx, gz) : 0;
  const list = [];
  for (const [slope, heading] of [['uphill', up], ['downhill', up + Math.PI]])
    for (const [line, offset] of [['head-on', 0], ['glance', 0.6]])
      for (const gait of ['walk', 'run']) list.push({ slope, line, gait, heading, offset: offset * rock.foot, stop: false });
  if (stop) for (const [slope, heading] of [['uphill', up], ['downhill', up + Math.PI]]) list.push({ slope, line: 'head-on', gait: 'walk', heading, offset: 0, stop: true });
  return list;
}

// One pass: the cat placed `back` metres before the stone on `heading`,
// offset sideways, and driven straight on (the camera behind it) until it
// is as far past. `flat`: the same pass shifted onto open ground `shift`
// metres away (the baseline). Returns the per-frame log.
export function drive(world, rock, pass, hz, { flatAt = null } = {}) {
  const { walker } = world;
  const dt = 1 / hz;
  const model = world.cat;
  const legs = model.debug.legs;
  const fx = Math.sin(pass.heading), fz = Math.cos(pass.heading);
  const cx = flatAt ? flatAt.x : rock.x, cz = flatAt ? flatAt.z : rock.z;
  const back = rock.foot + (pass.gait === 'run' ? 2.6 : 1.0);
  const sx = cx - fx * back + fz * pass.offset, sz = cz - fz * back - fx * pass.offset;
  placeCat(walker, sx, sz, pass.heading);
  walker.camera.targetY = walker.cat.y;
  const light = { night: 0, direct: 1, sun: new THREE.Vector3(0.3, 0.8, 0.3), sunX: 0.3, sunZ: 0.3, eye: new THREE.Vector3(), pixelScale: 900, wind: [4, 2], rain: 0, aboard: false, lamp: null };
  const onStep = () => 2;
  const run = pass.gait === 'run';
  const frames = [];
  const cat = walker.cat;
  let stopped = pass.stop ? 0 : -1;
  const n = Math.round((run ? 3.2 : 5.5 + (pass.stop ? 1.6 : 0)) * hz);
  for (let f = 0; f < n; f++) {
    // Stop on top: let go over the stone's middle for 1.6 s, then go on.
    let move = [0, 1];
    const along = (cat.x - cx) * fx + (cat.z - cz) * fz;
    if (stopped === 0 && along > -0.02) stopped = f;
    if (stopped > 0 && (f - stopped) * dt < 1.6) move = [0, 0];
    const input = { move, run, jump: false };
    const t = stepWorld(world, dt, input);
    model.update(cat, dt, t, walker.surface, onStep, light, null);
    const root = model.root;
    const paws = legs.map((l) => ({ x: l.pawWorld.x, y: l.pawWorld.y, z: l.pawWorld.z, stance: l.stance && cat.air <= 0.01, up: new THREE.Vector3(0, 1, 0).applyQuaternion(l.paw.getWorldQuaternion(new THREE.Quaternion())) }));
    // The belly: the lowest of points along the underside, against the
    // surface under each (rotated with the body).
    let belly = Infinity;
    for (const u of [-0.12, -0.06, 0, 0.06, 0.12]) {
      const p = new THREE.Vector3(0, -0.06, u).applyMatrix4(root.matrixWorld);
      belly = Math.min(belly, p.y - walker.surface(p.x, p.z));
    }
    frames.push({
      t, x: cat.x, z: cat.z, y: cat.y, air: cat.air, speed: cat.speed, heading: cat.heading,
      drawn: root.position.y, pitch: -root.rotation.x, roll: root.rotation.z,
      support: walker.surface(cat.x, cat.z), sand: groundHeight(cat.x, cat.z),
      paws, belly, held: move[1] !== 0, cam: walker.camera.y, camX: walker.camera.x, camZ: walker.camera.z,
      along: (cat.x - cx) * fx + (cat.z - cz) * fz,
      foot: cat.footing ? [...cat.footing.at] : null,
      // The left and right support cat.js rolls the body by (the footing
      // when the walker gives one, else the surface at those points).
      side: cat.footing ? cat.footing.at[3] - cat.footing.at[4] : walker.surface(cat.x + Math.cos(cat.heading) * 0.05 * CAT_SCALE, cat.z - Math.sin(cat.heading) * 0.05 * CAT_SCALE) - walker.surface(cat.x - Math.cos(cat.heading) * 0.05 * CAT_SCALE, cat.z + Math.sin(cat.heading) * 0.05 * CAT_SCALE),
    });
  }
  return { frames, hz };
}

// The measures of one pass's log (see the top of the file).
export function measure({ frames, hz }, rock, pass) {
  const dt = 1 / hz;
  const k = Math.max(1, Math.round(W / dt));
  const w = k * dt;
  const m = { lift: 0, pawLift: 0, tilt: 0, stutter: 0, shove: 0, flicker: 0, shortAir: 0, pawStep: 0, pawTurn: 0, pawInside: 0, belly: Infinity, support: 0, camera: 0, over: false, top: -Infinity };
  const accel = (s, i) => (s(i + k) - 2 * s(i) + s(i - k)) / (w * w);
  const fr = frames;
  const F = (i) => fr[Math.max(0, Math.min(fr.length - 1, i))];
  // Skip the first half second (setting off, the camera settling).
  const from = Math.round(0.5 * hz);
  let airRun = 0, wasAir = false;
  let roll = null;
  for (const f of fr) {
    const target = Math.atan2(f.side, 0.1 * CAT_SCALE) * (f.air > 0 ? 0 : 1);
    roll = roll === null ? target : roll + (target - roll) * Math.min(1, Math.min(dt, 1 / 30) * 14);
    f.groundRoll = roll * 0.5;
  }
  for (let i = from; i < fr.length - k; i++) {
    const a = fr[i];
    // (Body and camera: on the ground only. A hop's launch and landing are
    // counted as air spells, below.)
    let aloft = false;
    for (let j = i - k - 1; j <= i + k; j++) if (F(j).air > 0) aloft = true;
    if (!aloft && a.along > -rock.foot - 0.4 && a.along < rock.foot + 0.4) {
      m.lift = Math.max(m.lift, Math.abs(accel((j) => F(j).drawn, i)));
      // (Pitch as drawn; roll as the ground gives it, eased as cat.js
      // eases it: the drawn roll also leans into turns and sways with the
      // gait, which the ground has no part in.)
      const pr = Math.abs(wrap(F(i + k).pitch - F(i - k).pitch)) / (2 * w);
      const rr = Math.abs(F(i + k).groundRoll - F(i - k).groundRoll) / (2 * w);
      m.tilt = Math.max(m.tilt, Math.max(pr, rr) * DEG);
      m.camera = Math.max(m.camera, Math.abs(accel((j) => F(j).cam, i)));
      for (let l = 0; l < 4; l++) m.pawLift = Math.max(m.pawLift, Math.abs(accel((j) => F(j).paws[l].y, i)));
    }
    // Ground speed along and across the heading, over the window.
    const b = F(i - k), c = F(i);
    const dx = c.x - b.x, dz = c.z - b.z;
    const h = b.heading + wrap(c.heading - b.heading) / 2;
    const vAlong = (dx * Math.sin(h) + dz * Math.cos(h)) / w;
    const vAcross = (dx * Math.cos(h) - dz * Math.sin(h)) / w;
    a.vAlong = vAlong;
    // (Speed: near the stone only; a run goes on past other things.)
    const near = a.along > -rock.foot - 0.6 && a.along < rock.foot + 0.6;
    if (near && c.held && b.held) m.shove = Math.max(m.shove, Math.abs(vAcross));
    if (near && i - 2 * k >= from && c.held && F(i - k).held && F(i - 2 * k).held) {
      // The walker brakes at most 1.4× its acceleration (walker.js): beyond
      // that, the speed was knocked off.
      const drop = (F(i - k).vAlong - vAlong) / w;
      if (Number.isFinite(drop)) m.stutter = Math.max(m.stutter, drop);
    }
    m.support = Math.max(m.support, Math.abs(c.support - fr[i - 1].support) - Math.abs(c.sand - fr[i - 1].sand));
    // Air spells: from walking off or onto the stone, no jump pressed.
    const air = a.air > 0;
    if (air) airRun += dt;
    if (wasAir && !air) { m.flicker++; if (airRun < 0.15) m.shortAir++; airRun = 0; }
    wasAir = air;
    m.top = Math.max(m.top, a.y - a.sand);
    if (Math.abs(a.along) < rock.foot * 0.5 && a.y - a.sand > rock.rise * 0.5) m.over = true;
    // Paws: planted ones hold still and lie on the surface.
    const p = fr[i - 1];
    for (let l = 0; l < 4; l++) {
      const q = a.paws[l], o = p.paws[l];
      if (q.stance && o.stance) {
        m.pawStep = Math.max(m.pawStep, Math.hypot(q.x - o.x, q.z - o.z));
        m.pawTurn = Math.max(m.pawTurn, Math.acos(Math.min(1, q.up.dot(o.up))) * DEG);
      }
    }
    // (A planted paw's bone stands PAW_LIFT over the ground: cat.js.)
    for (const q of a.paws) if (q.stance) m.pawInside = Math.max(m.pawInside, surfaceUnder(q) + PAW_LIFT * CAT_SCALE - q.y);
    m.belly = Math.min(m.belly, a.belly);
  }
  return Object.fromEntries(Object.entries(m).map(([key, v]) => [key, typeof v === 'number' ? +v.toFixed(3) : v]));
}
// (Set by run(): the walker's surface, for the paws.)
let surfaceUnder = () => 0;

// Every pass over every stone, at each rate, against the flat baseline.
export function rockCensus(world, { hz = [30, 60, 120], rocks = smallRocks(world), stop = true, flat = true, onPass = null } = {}) {
  const { walker } = world;
  surfaceUnder = (q) => walker.surface(q.x, q.z);
  const rows = [];
  for (const rock of rocks) {
    // Open ground beside the stone for the baseline: 4 m off, clear.
    let flatAt = null;
    for (let a = 0; a < (flat ? 16 : 0) && !flatAt; a++) {
      const x = rock.x + Math.sin(a) * 4, z = rock.z + Math.cos(a) * 4;
      let clear = true;
      for (let s = -3.5; s <= 3.5 && clear; s += 0.1)
        for (let o = -0.5; o <= 0.5 && clear; o += 0.25)
          for (const hd of [0, Math.PI / 2, Math.PI / 4, -Math.PI / 4]) {
            const px = x + Math.sin(hd) * s + Math.cos(hd) * o, pz = z + Math.cos(hd) * s - Math.sin(hd) * o;
            if (walker.surface(px, pz) > groundHeight(px, pz) + 0.002 || world.obstacles.trunks.some((t) => Math.abs(t.x - px) < t.r + 0.5 && Math.abs(t.z - pz) < t.r + 0.5) || walker.solids.distance(px, groundHeight(px, pz) + 0.2, pz, 1) < 0.4 || shoreDistance(px, pz) < 2) { clear = false; break; }
          }
      if (clear) flatAt = { x, z };
    }
    for (const pass of passes(rock, { stop }))
      for (const rate of hz) {
        const log = drive(world, rock, pass, rate);
        const row = { rock: [+rock.x.toFixed(2), +rock.z.toFixed(2)], rise: rock.rise, rim: rock.rim, foot: rock.foot, ...pass, heading: +pass.heading.toFixed(2), hz: rate, ...measure(log, rock, pass) };
        if (flatAt) {
          const base = measure(drive(world, rock, { ...pass, stop: false }, rate, { flatAt }), rock, pass);
          row.flat = { pawStep: base.pawStep, pawInside: base.pawInside, belly: base.belly, flicker: base.flicker, pawLift: base.pawLift, lift: base.lift, tilt: base.tilt, stutter: base.stutter, shove: base.shove, camera: base.camera, pawTurn: base.pawTurn };
        }
        onPass?.(row, log);
        rows.push(row);
      }
  }
  return rows;
}

// The bounds (16 Dec, measured on seeds 1847, 1 and 42 at 30, 60 and 120 Hz;
// docs/review/handback/cat-rocks.md). Over the passes of a census, the
// median and 90th percentile (q50, q90) and the worst (max, or min for the
// belly) of each measure. Before the footing (walker.js FOOT) the drawn body
// lifted at 69 / 122 m/s² (q50 / q90) and tipped at 201 / 309 °/s; on flat
// sand it lifts at 6 / 10 and tips at 11 / 87.
export const ROCK_BOUNDS = {
  lift: { q50: 20, q90: 45, max: 130 },
  tilt: { q90: 240, max: 360 },
  stutter: { q90: 30 },
  shove: { q90: 0.25 },
  // An air spell under 0.15 s that nobody asked for: walking, airborne,
  // walking again (a ledge just past the step down, a hop cut short).
  shortAir: { max: 0 },
  flicker: { max: 2 },
  // A planted paw's sole turning in one frame (°): it snaps.
  pawTurn: { max: 45 },
  // The drawn belly against the stone under it (m): below 0 it is in the
  // rock. (Not yet 0: see the hand-back.)
  belly: { min: -0.05 },
};

// The census as findings (rule `cat-rock`): each bound broken, with the
// pass that broke a worst-case bound.
export function rockFindings(world, { hz = [60], rocks = smallRocks(world, { limit: 6 }), flat = false } = {}) {
  const rows = rockCensus(world, { hz, rocks, flat });
  const findings = [];
  const q = (v, p) => { const s = [...v].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
  for (const [key, b] of Object.entries(ROCK_BOUNDS)) {
    const v = rows.map((r) => r[key]);
    const worst = key === 'belly' ? Math.min(...v) : Math.max(...v);
    const at = rows[v.indexOf(worst)];
    const where = `${at.slope} ${at.line} ${at.gait}${at.stop ? ' (stopping on top)' : ''} at ${at.hz} Hz over the ${Math.round(at.rise * 100)} cm stone at ${at.rock}`;
    const broke = [];
    if (b.q50 !== undefined && q(v, 0.5) > b.q50) broke.push(`median ${q(v, 0.5)} > ${b.q50}`);
    if (b.q90 !== undefined && q(v, 0.9) > b.q90) broke.push(`90th percentile ${q(v, 0.9)} > ${b.q90}`);
    if (b.max !== undefined && worst > b.max) broke.push(`worst ${worst} > ${b.max} (${where})`);
    if (b.min !== undefined && worst < b.min) broke.push(`worst ${worst} < ${b.min} (${where})`);
    if (broke.length) findings.push({ rule: 'cat-rock', class: `cat:${key}`, seed: world.seed, severity: 2, message: `the cat over small stones, ${key}: ${broke.join('; ')}` });
  }
  return { rows, findings };
}
