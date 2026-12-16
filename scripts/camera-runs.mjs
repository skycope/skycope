// Runs: every time the boom shortens or lifts while the cat runs (the calm
// traces' `run` group, tests/qa-camera.js), with its cause. An event is a
// stretch where the lens is more than 8% nearer the cat than the player's
// distance, or more than 3° above the player's elevation. For each: its
// largest shortening and lift, how long, the nearest thing to the boom's
// line at its worst (ground, a solid or a trunk; how far along the boom
// from the cat and from the lens) and how many of its frames the cat was
// really hidden from the lens (by a solid or a trunk below its top).
//   node scripts/camera-runs.mjs [--seeds 1847,42,1] [--hz 60] [--out file.json]
import fs from 'node:fs';
import { buildWorld, dropWorld, stepWorld, placeCat } from '../tests/qa-world.js';
import { calmTraces } from '../tests/qa-camera.js';
import { CAMERA } from '../src/walker.js';
import { groundHeight, shoreDistance } from '../src/terrain.js';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const seeds = arg('seeds', '1847').split(',').map(Number);
const hz = +arg('hz', 60), dt = 1 / hz;
const IDLE = { move: [0, 0], run: false, jump: false };
const all = [];
for (const seed of seeds) {
  const world = buildWorld(seed);
  for (let i = 0; i < 10; i++) stepWorld(world, 1 / 30);
  const { walker } = world, cam = walker.camera, cat = walker.cat, P = walker.probe, solids = walker.solids;
  const trunks = world.obstacles.trunks;
  const top = (t) => groundHeight(t.x, t.z) + 0.8 * Math.max(1.5, (t.r - 0.02) / 0.034);
  // The nearest thing to the segment a→b: { kind, clearance, s (0 cat … 1 lens) }.
  const nearest = (ax, ay, az, bx, by, bz) => {
    let best = { kind: 'none', clearance: Infinity, s: 0 };
    for (let k = 1; k <= 16; k++) {
      const s = k / 16, x = ax + (bx - ax) * s, y = ay + (by - ay) * s, z = az + (bz - az) * s;
      const g = shoreDistance(x, z) > -1 ? Math.max(groundHeight(x, z), walker.surface(x, z)) : -Infinity;
      if (y - g < best.clearance) best = { kind: walker.surface(x, z) > groundHeight(x, z) + 0.05 ? 'rock or tile' : 'ground', clearance: y - g, s };
      const d = solids.distance(x, y, z, 2);
      if (d < best.clearance) best = { kind: `solid k${solids.hit?.prim?.k ?? '?'}`, clearance: d, s };
      for (const t of trunks) {
        if (Math.abs(t.x - x) > 2 || Math.abs(t.z - z) > 2 || y > top(t)) continue;
        const c = Math.hypot(t.x - x, t.z - z) - t.r;
        if (c < best.clearance) best = { kind: `trunk r${t.r.toFixed(2)}`, clearance: c, s };
      }
    }
    return best;
  };
  const hidden = (lx, ly, lz, hx, hy, hz2) => {
    if (solids.trace(lx, ly, lz, hx, hy, hz2, 0.02) < 0.95) return true;
    const ex = hx - lx, ez = hz2 - lz, ll = ex * ex + ez * ez || 1;
    for (const t of trunks) {
      if (Math.abs(t.x - (lx + hx) / 2) > 4 || Math.abs(t.z - (lz + hz2) / 2) > 4) continue;
      const f = Math.max(0.05, Math.min(0.95, ((t.x - lx) * ex + (t.z - lz) * ez) / ll));
      if (Math.hypot(lx + ex * f - t.x, lz + ez * f - t.z) < t.r && ly + (hy - ly) * f < top(t)) return true;
    }
    return false;
  };
  for (const trace of calmTraces(world, { landmarks: false, ceremonies: false }).filter((t) => t.group === 'run')) {
    if (P.state().free) walker.freeCamera(false);
    walker.settleTo(null);
    trace.start();
    cam.distance = CAMERA.distance; cam.elevation = CAMERA.elevation; cam.targetY = cat.y;
    for (let f = 0; f < hz * 0.5; f++) stepWorld(world, dt, IDLE);
    const events = [];
    let ev = null, worstShort = 0, worstLift = 0;
    for (let f = 0; f < trace.seconds * hz; f++) {
      const t = f * dt;
      stepWorld(world, dt, trace.input(t, f, hz));
      const a = P.rig.at;
      const D = Math.hypot(cam.x - a.tx, cam.y - a.ty, cam.z - a.tz);
      const want = cam.distance * P.rig.frame.x;
      const short = 1 - D / want;
      const lift = (Math.asin((cam.y - a.ty) / D) - cam.elevation) * 57.3;
      worstShort = Math.max(worstShort, short); worstLift = Math.max(worstLift, lift);
      const on = short > 0.08 || lift > 3;
      if (on) {
        if (!ev) ev = { from: t, short: 0, lift: 0, hidden: 0, frames: 0, at: null };
        ev.frames++;
        if (hidden(cam.x, cam.y, cam.z, cat.x, cat.y + 0.36, cat.z)) ev.hidden++;
        if (short + lift / 30 > ev.short + ev.lift / 30) {
          ev.short = short; ev.lift = lift;
          // What the player's own boom (no arm, no lift) would meet.
          const e = cam.elevation, bx = a.tx - Math.sin(cam.yaw) * Math.cos(e) * want, by = a.ty + Math.sin(e) * want, bz = a.tz - Math.cos(cam.yaw) * Math.cos(e) * want;
          const n = nearest(a.tx, a.ty, a.tz, bx, by, bz);
          ev.at = { t: +t.toFixed(2), kind: n.kind, clearance: +n.clearance.toFixed(2), fromCat: +(n.s * want).toFixed(2), fromLens: +((1 - n.s) * want).toFixed(2), arm: +P.rig.arm.x.toFixed(2), tilt: +(P.rig.tilt.x * 57.3).toFixed(1), slope: +((P.rig.slope?.x ?? 0) * 57.3).toFixed(1) };
        }
      } else if (ev) { ev.to = t; events.push(ev); ev = null; }
    }
    if (ev) { ev.to = trace.seconds; events.push(ev); }
    const row = { seed, trace: trace.id, seconds: trace.seconds, worstShortening: +(100 * worstShort).toFixed(0), worstLift: +worstLift.toFixed(1), events: events.length, eventSeconds: +events.reduce((s, e) => s + e.frames * dt, 0).toFixed(1), hiddenSeconds: +events.reduce((s, e) => s + e.hidden * dt, 0).toFixed(2), list: events.map((e) => ({ from: +e.from.toFixed(2), to: +e.to.toFixed(2), shortening: +(100 * e.short).toFixed(0), lift: +e.lift.toFixed(1), hidden: +(e.hidden * dt).toFixed(2), ...e.at })) };
    all.push(row);
    console.log(`${seed} ${trace.id}: worst ${row.worstShortening}% nearer, ${row.worstLift}° up; ${row.events} events, ${row.eventSeconds} s, cat hidden ${row.hiddenSeconds} s`);
    for (const e of row.list) console.log(`   ${e.from}-${e.to}s ${e.shortening}% nearer ${e.lift}° up, hidden ${e.hidden}s; at worst: ${e.kind} clear ${e.clearance} m, ${e.fromCat} m from cat / ${e.fromLens} m from lens (arm ${e.arm}, tilt ${e.tilt}°, slope ${e.slope}°)`);
  }
  dropWorld(seed);
}
if (arg('out', null)) fs.writeFileSync(arg('out'), JSON.stringify(all, null, 1));
