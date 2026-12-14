// The moving half of the QA census (tests/qa-census.js has the placed
// half): every mover simulated at 30, 60 and 120 Hz and its motion bounded;
// the camera on scripted input traces; the cat fuzzed for traps and
// penetration; and the matrix of who disturbs which water.
//
// Movers are found, not listed: every instanced animal mesh in the scene is
// read back each frame (position, heading, scale from its instance
// matrices), so a new animal is covered the day it draws.
import * as THREE from 'three';
import { groundHeight, shoreDistance, islandPoint, HOME_START, HOME_THETA, ISLAND } from '../src/terrain.js';
import { primitiveDistance } from '../src/blockers.js';
import { landPaw } from '../src/paw-contact.js';
import { strandWalk } from './qa-paws.js';
import { SWIM_LIMIT } from '../src/walker.js';
import { seededRandom } from '../src/random.js';
import { stepWorld, placeCat } from './qa-world.js';
import { animalMeshes, REAL } from './qa-census.js';

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const DEG = 180 / Math.PI;
const quantile = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : 0);
const _m = new THREE.Matrix4();

// How fast the real animal can go (m/s), for "is that speed possible".
// qa: QA-04/QA-07 closed by moving every animal on from its last pose:
// headings turn at a bounded rate, state changes hand over velocity. These
// hold it: a turn of over SNAP degrees in a 60th of a second, or a change of
// velocity of over JOLT m/s within one frame, is a finding for any animal.
export const SNAP = 30;
export const JOLT = 4;
const TOP_SPEED = { penguin: 6, seal: 8, whale: 6, tortoise: 0.25, oystercatcher: 16, 'standing-gull': 16, 'gull-flock': 20, 'cormorant-flock': 22, dolphin: 11, butterfly: 5, crab: 4, klipfish: 2, jelly: 0.5, cat: 13 };

// ---------------------------------------------------------------------------
// Reads every animal instance each frame.
export function createTracker(world) {
  const meshes = animalMeshes(world).filter((a) => a.mesh.isInstancedMesh);
  const tracks = meshes.map((a) => {
    a.mesh.geometry.computeBoundingBox();
    const size = a.mesh.geometry.boundingBox.getSize(new THREE.Vector3());
    return { ...a, length: Math.max(size.x, size.y, size.z), height: size.y, baseY: a.mesh.geometry.boundingBox.min.y, instances: [], stats: null };
  });
  const blank = () => ({ frames: 0, moved: 0, maxSpeed: 0, maxStep: 0, teleports: 0, accel: [], yawRate: [], maxYawRate: 0, headingSnaps: 0, reversals: 0, movingSeconds: 0, yawFlips: 0, scalePops: 0, maxScale: [0, 0, 0], floatFrames: 0, groundFrames: 0, buriedFrames: 0, worstFloat: 0, worstBuried: 0, worstFloatAt: null, longestFloat: 0, verticalSnaps: 0, maxVerticalStep: 0, seaFrames: 0, draftFrames: 0, draft: 0, onTopFrames: 0, worstOnTop: 0, onTopAt: null, pairFrames: 0, overlapFrames: 0, worstOverlap: 1, firstTeleport: null, firstSnap: null, jolts: 0, maxJolt: 0, firstJolt: null });
  for (const t of tracks) t.stats = blank();
  return {
    tracks,
    reset() { for (const t of tracks) { t.stats = blank(); t.instances.length = 0; } },
    // The cat was placed somewhere else: nothing carries over the cut.
    cut() { for (const t of tracks) t.instances.length = 0; },
    // After a world step of dt.
    sample(dt, { measureGround = true } = {}) {
      const eye = world.walker.camera;
      for (const t of tracks) {
        const { mesh, stats } = t;
        const medium = REAL[t.real].medium;
        const drawn = t.scale ?? 1.4;
        if (!mesh.visible) { t.instances.length = 0; continue; }
        if (mesh.count > 1 && mesh.count <= 20 && t.indexed !== false && t.instances.length === mesh.count && (stats.frames & 7) === 0) {
          let closest = Infinity;
          for (let a = 0; a < mesh.count; a++) for (let b = a + 1; b < mesh.count; b++) {
            const p = t.instances[a], q = t.instances[b];
            if (!p || !q || !(p.s > 0.05) || !(q.s > 0.05)) continue;
            const d = Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) / (t.length * Math.max(p.s, q.s));
            if (d < closest) closest = d;
          }
          if (closest < Infinity) {
            stats.pairFrames++;
            // Nearer than a fifth of a body length, centre to centre: one inside the other.
            if (closest < 0.2) stats.overlapFrames++;
            if (closest < stats.worstOverlap) stats.worstOverlap = closest;
          }
        }
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, _m);
          const e = _m.elements;
          const sx = Math.hypot(e[0], e[1], e[2]), sy = Math.hypot(e[4], e[5], e[6]), sz = Math.hypot(e[8], e[9], e[10]);
          const now = { x: e[12], y: e[13], z: e[14], s: sy, yaw: Math.atan2(e[8], e[10]), up: e[5] / (sy || 1), vx: 0, vy: 0, vz: 0, w: 0, ok: false, float: 0 };
          const was = t.indexed === false ? null : t.instances[i];
          t.instances[i] = now;
          if (!(sy > 0.05) || !Number.isFinite(now.x + now.y + now.z)) continue;
          stats.maxScale[0] = Math.max(stats.maxScale[0], sx); stats.maxScale[1] = Math.max(stats.maxScale[1], sy); stats.maxScale[2] = Math.max(stats.maxScale[2], sz);
          const far = Math.hypot(now.x - eye.x, now.z - eye.z);
          const body = t.length * sy;
          if (was && was.s > 0.05) {
            if (Math.abs(sy - was.s) / was.s > 0.25 && far < 60) stats.scalePops++;
            const dx = now.x - was.x, dy = now.y - was.y, dz = now.z - was.z;
            const step = Math.hypot(dx, dy, dz);
            now.vx = dx / dt; now.vy = dy / dt; now.vz = dz / dt;
            now.w = wrap(now.yaw - was.yaw) / dt;
            now.ok = true;
            const speed = step / dt;
            stats.frames++;
            stats.moved += step;
            if (step > stats.maxStep) stats.maxStep = step;
            const cap = (TOP_SPEED[t.class] ?? 10) * drawn * 1.5;
            // A teleport: further in one frame than its top speed allows in
            // five, and more than half a body (wrap-arounds far out to sea
            // count too: they are seen from the boat).
            if (step > Math.max(0.3, cap * Math.max(dt, 1 / 60) * 3)) {
              stats.teleports++;
              stats.firstTeleport ??= { i, step: +step.toFixed(2), from: [+was.x.toFixed(1), +was.y.toFixed(2), +was.z.toFixed(1)], to: [+now.x.toFixed(1), +now.y.toFixed(2), +now.z.toFixed(1)], time: +(world.time ?? 0).toFixed(2), eye: +far.toFixed(0) };
              now.ok = false;
              continue;
            }
            if (speed > stats.maxSpeed) { stats.maxSpeed = speed; stats.fastest = { i, time: +(world.time ?? 0).toFixed(2), from: [+was.x.toFixed(2), +was.y.toFixed(2), +was.z.toFixed(2)], to: [+now.x.toFixed(2), +now.y.toFixed(2), +now.z.toFixed(2)] }; }
            if (was.ok) {
              const dv = Math.hypot(now.vx - was.vx, now.vy - was.vy, now.vz - was.vz);
              const a = dv / dt;
              stats.accel.push(a);
              // A jolt: the velocity changes by more than JOLT m/s within one
              // frame (and the path bends by over 5 cm): a pose set from
              // another formula than the one it left, a landing set on the
              // ground, an arc restarted mid-air. Rate-free: gravity, springs
              // and a launch stay well under it at any frame rate.
              if (dv > JOLT && dv * dt > 0.05) {
                stats.jolts++;
                if (dv > stats.maxJolt) { stats.maxJolt = dv; stats.firstJolt = { i, dv: +dv.toFixed(1), dy: +(now.vy * dt - was.vy * dt).toFixed(2), time: +(world.time ?? 0).toFixed(2), at: [+now.x.toFixed(1), +now.y.toFixed(2), +now.z.toFixed(1)] }; }
              }
              const speedWas = Math.hypot(was.vx, was.vz), speedNow = Math.hypot(now.vx, now.vz);
              if (speedWas > 0.25 && speedNow > 0.25) {
                stats.movingSeconds += dt;
                if (now.vx * was.vx + now.vz * was.vz < 0) stats.reversals++;
              }
              // Heading: only while upright enough for yaw to mean something.
              if (Math.abs(now.up) > 0.5) {
                const rate = Math.abs(now.w) * DEG;
                stats.yawRate.push(rate);
                if (rate > stats.maxYawRate) stats.maxYawRate = rate;
                // A snap: more than SNAP° in a frame-time of 1/60 s (1800°/s).
                if (Math.abs(wrap(now.yaw - was.yaw)) * DEG > SNAP * Math.max(1, dt * 60)) { stats.headingSnaps++; stats.firstSnap ??= { i, degrees: +(wrap(now.yaw - was.yaw) * DEG).toFixed(0), time: +(world.time ?? 0).toFixed(2), at: [+now.x.toFixed(1), +now.z.toFixed(1)] }; }
                // A tremor: the turn reversing frame after frame (a gait's sway reverses a few times a second, not every frame).
                now.flip = now.w * was.w < 0 && Math.abs(now.w) * DEG > 90 && Math.abs(was.w) * DEG > 90 ? (was.flip ?? 0) + 1 : 0;
                if (now.flip === 3) stats.yawFlips++;
              }
              if (Math.abs(dy) > stats.maxVerticalStep) stats.maxVerticalStep = Math.abs(dy);
            }
          }
          // Support: its base against the ground or rock under it, or the sea.
          if (measureGround && medium !== 'air' && medium !== 'pool' && far < 90) {
            const base = now.y + t.baseY * sy;
            stats.groundFrames++;
            if (medium === 'sea') continue;
            const s = world.surface(now.x, now.z);
            const dry = base - s;
            let sea = -Infinity;
            if (medium !== 'ground' && (dry > 0.12 || dry < -0.05)) {
              const level = world.water(now.x, now.z).level;
              sea = Number.isFinite(level) ? level : shoreDistance(now.x, now.z) < 0 ? 0 : -Infinity;
            }
            // (A swimmer lies along the surface: its origin may ride up to half a body above it.)
            const above = base - Math.max(s, sea + 0.6 * body);
            // On top of the water: afloat (well clear of the bed) with its
            // underside at or above the surface, so the whole body shows dry.
            if (medium === 'ground+sea' && Number.isFinite(sea) && sea - s > 0.5 * body * 0.3 && dry > 0.3) {
              stats.seaFrames++;
              // Draft: how much of a level body's height is under the surface.
              if (Math.abs(now.up) > 0.8) { stats.draftFrames++; stats.draft += Math.max(0, Math.min(1, (sea - base) / (t.height * sy))); }
              if (base > sea - 0.02) { stats.onTopFrames++; if (base - sea > stats.worstOnTop) { stats.worstOnTop = base - sea; stats.onTopAt = [+now.x.toFixed(1), +now.y.toFixed(2), +now.z.toFixed(1)]; } }
            }
            const flying = medium === 'ground+air' && dry > 0.25;
            if (above > 0.12 && !flying) {
              now.float = (was?.float ?? 0) + dt;
              stats.floatFrames++;
              if (now.float > stats.longestFloat) stats.longestFloat = now.float;
              if (above > stats.worstFloat) { stats.worstFloat = above; stats.worstFloatAt = [+now.x.toFixed(1), +now.y.toFixed(2), +now.z.toFixed(1)]; }
            }
            // Buried: its base well under the ground it stands on, on land.
            const sunk = s - base;
            if (sunk > 0.1 * body + 0.05 && s > Math.max(sea, 0.15) + 0.05) {
              stats.buriedFrames++;
              if (sunk > stats.worstBuried) { stats.worstBuried = sunk; stats.worstBuriedAt = [+now.x.toFixed(1), +now.y.toFixed(2), +now.z.toFixed(1)]; }
            }
          }
        }
      }
    },
  };
}

// Where each class lives, for the cat to visit: the mean of its placed
// instances (after a frame beside the wildlife's own places).
function anchors(world) {
  const out = [];
  const w = world.wildlife;
  out.push({ class: 'penguin', x: w.penguins.centre.x, z: w.penguins.centre.z });
  out.push({ class: 'seal', x: w.seals.rock.x, z: w.seals.rock.z });
  if (w.tortoise.tortoise) out.push({ class: 'tortoise', x: w.tortoise.tortoise.x, z: w.tortoise.tortoise.z });
  if (w.oystercatchers.birds?.[0]) out.push({ class: 'oystercatcher', x: w.oystercatchers.birds[0].x, z: w.oystercatchers.birds[0].z });
  const whale = w.whale.whale;
  const view = islandPoint(whale.along, 1.5);
  out.push({ class: 'whale', x: view.x, z: view.z, watch: true });
  const pool = world.places.layout.find((p) => p.kind === 'pool');
  if (pool) out.push({ class: 'klipfish', x: pool.x, z: pool.z });
  return out;
}

// The visit: stand off and watch, walk in, run and pounce through, go away.
// Every class gets the same script; critters and flocks (which live round
// the cat wherever it is) are sampled throughout.
export function moverCensus(world, { hz = 60, seconds = { watch: 14, approach: 9, through: 6, away: 16 } } = {}) {
  const dt = 1 / hz;
  const tracker = createTracker(world);
  const gait = createGaitMeter(world);
  const { walker } = world;
  const idle = { move: [0, 0], run: false, jump: false };
  const run = (secs, input, each = null) => {
    const n = Math.round(secs * hz);
    for (let f = 0; f < n; f++) {
      stepWorld(world, dt, typeof input === 'function' ? input(f) : input);
      tracker.sample(dt);
      gait.sample(dt);
      each?.(f);
    }
  };
  for (const a of anchors(world)) {
    const toSea = Math.atan2(a.x - ISLAND.x, a.z - ISLAND.z);
    // Stand off inland of it.
    const off = a.watch ? 0 : 13;
    placeCat(walker, a.x - Math.sin(toSea) * off, a.z - Math.cos(toSea) * off, toSea);
    stepWorld(world, dt, idle);
    tracker.cut();
    run(seconds.watch, idle);
    if (a.watch) { run(seconds.watch * 2, idle); continue; }
    run(seconds.approach, { move: [0, 1], run: false, jump: false });
    run(seconds.through, (f) => ({ move: [0, 1], run: true, jump: f % Math.round(hz * 0.9) === 3 }));
    // Away: far enough to calm them, near enough to still be drawn.
    placeCat(walker, a.x - Math.sin(toSea) * 26, a.z - Math.cos(toSea) * 26, toSea);
    stepWorld(world, dt, idle);
    tracker.cut();
    run(seconds.away, idle);
  }
  // Home beach, for the critters: walk the swash line both ways.
  placeCat(walker, HOME_START.x, HOME_START.z, HOME_THETA + Math.PI / 2);
  stepWorld(world, dt, idle);
  tracker.cut();
  run(10, { move: [0, 1], run: false, jump: false });
  run(10, { move: [0, -1], run: true, jump: false });
  const rows = [], findings = [];
  for (const t of tracker.tracks) {
    const s = t.stats;
    s.accel.sort((p, q) => p - q);
    s.yawRate.sort((p, q) => p - q);
    const drawn = t.scale ?? 1.4;
    const body = t.length * (s.maxScale[1] || 1);
    const cap = (TOP_SPEED[t.class] ?? 10) * drawn;
    const row = {
      class: t.class, hz, frames: s.frames, travelled: +s.moved.toFixed(1), maxSpeed: +s.maxSpeed.toFixed(2), speedCap: +cap.toFixed(1), maxStep: +s.maxStep.toFixed(3),
      teleports: s.teleports, jolts: s.jolts, maxJolt: +s.maxJolt.toFixed(1), accelP99: +quantile(s.accel, 0.99).toFixed(1), accelMax: +(s.accel.at(-1) ?? 0).toFixed(1),
      yawP99: +quantile(s.yawRate, 0.99).toFixed(0), yawMax: +s.maxYawRate.toFixed(0), headingSnaps: s.headingSnaps, yawFlipsPerMin: +(s.yawFlips / Math.max(0.05, s.frames / hz / 60)).toFixed(1),
      reversalsPerMovingSecond: +(s.reversals / Math.max(1, s.movingSeconds)).toFixed(2), scalePops: s.scalePops,
      floatShare: +(s.floatFrames / Math.max(1, s.groundFrames)).toFixed(3), longestFloat: +s.longestFloat.toFixed(2), worstFloat: +s.worstFloat.toFixed(2), worstBuried: +s.worstBuried.toFixed(2), buriedShare: +(s.buriedFrames / Math.max(1, s.groundFrames)).toFixed(3),
      draft: s.draftFrames > 60 ? +(s.draft / s.draftFrames).toFixed(2) : null, onTopShare: +(s.onTopFrames / Math.max(1, s.seaFrames)).toFixed(2), worstOnTop: +s.worstOnTop.toFixed(2), overlapShare: +(s.overlapFrames / Math.max(1, s.pairFrames)).toFixed(3), closestPair: +s.worstOverlap.toFixed(2), maxScale: s.maxScale.map((v) => +v.toFixed(3)), body: +body.toFixed(2),
    };
    rows.push(row);
    const F = (rule, severity, message, at) => findings.push({ rule, class: t.class, seed: world.seed, hz, severity, message, at });
    if (s.teleports) F('teleport', 3, `${t.class} jumped ${s.firstTeleport.step} m in one frame ${s.teleports}× at ${hz} Hz (first: instance ${s.firstTeleport.i} at t=${s.firstTeleport.time}s, ${s.firstTeleport.from} → ${s.firstTeleport.to}, ${s.firstTeleport.eye} m from the eye)`, s.firstTeleport.to);
    const small = body < 0.2 ? 1 : 0; // (a butterfly or a crab: seen, but small)
    if (s.maxSpeed > cap * 1.5) F('speed', 2 - small, `${t.class} reached ${s.maxSpeed.toFixed(1)} m/s at ${hz} Hz (instance ${s.fastest.i} at t=${s.fastest.time}s, ${s.fastest.from} → ${s.fastest.to} in one frame); a real one tops out near ${(cap / drawn).toFixed(1)} m/s (${cap.toFixed(1)} drawn)`, s.fastest.to);
    if (s.headingSnaps) F('heading-snap', (s.headingSnaps > 20 ? 3 : 2) - small, `${t.class} turned more than ${SNAP}° in a single frame ${s.headingSnaps}× at ${hz} Hz (first: ${s.firstSnap.degrees}° at t=${s.firstSnap.time}s)`, s.firstSnap && [s.firstSnap.at[0], 0, s.firstSnap.at[1]]);
    if (s.jolts) F('jolt', (s.jolts > 20 ? 3 : 2) - small, `${t.class} changed velocity by over ${JOLT} m/s in a single frame ${s.jolts}× at ${hz} Hz (worst: ${s.firstJolt.dv} m/s, instance ${s.firstJolt.i} at t=${s.firstJolt.time}s): its pose was set, not moved on`, s.firstJolt.at);
    if (row.yawFlipsPerMin > 2) F('jitter', 2 - small, `${t.class} heading trembles (reverses every frame at over 90°/s for 4+ frames) ${row.yawFlipsPerMin}× a minute per animal at ${hz} Hz`);
    if (row.reversalsPerMovingSecond > 1.5) F('jitter', 2, `${t.class} reverses its direction of travel ${row.reversalsPerMovingSecond}× per moving second at ${hz} Hz`);
    if (s.scalePops) F('pop', 2, `${t.class} changed size by over 25% in one frame ${s.scalePops}× within 60 m of the eye`);
    if (s.seaFrames > 60 && row.onTopShare > 0.2) F('floating', 3, `${t.class} afloat rides on top of the water: its underside is at or above the surface in ${(row.onTopShare * 100).toFixed(0)}% of its frames at sea (up to ${s.worstOnTop.toFixed(2)} m clear), so the whole body shows dry`, s.onTopAt);
    if (row.draft !== null && row.draft < 0.45) F('floating', 3, `${t.class} swims with only ${(row.draft * 100).toFixed(0)}% of its height under water: it lies on the sea as on a rock, body dry (a swimming ${t.class} shows its head and back)`);
    if (row.overlapShare > 0.05) F('overlap', 2, `two ${t.class}s are within a fifth of a body length of each other, centre to centre, in ${(row.overlapShare * 100).toFixed(0)}% of frames (closest ${row.closestPair} body lengths): one inside another`);
    const medium = REAL[t.real].medium;
    if (s.longestFloat > (medium === 'ground' ? 0.25 : 2.5) && s.worstFloat > 0.2) F('floating', 3, `${t.class} hung ${s.worstFloat.toFixed(2)} m above the ground or rock under it for ${s.longestFloat.toFixed(1)} s (${(row.floatShare * 100).toFixed(1)}% of frames)`, s.worstFloatAt);
    if (row.buriedShare > 0.01 && s.worstBuried > 0.1) F('buried', 2 - small, `${t.class} was ${s.worstBuried.toFixed(2)} m inside the ground or a rock (${(row.buriedShare * 100).toFixed(1)}% of frames): it walks through what the cat walks over`, s.worstBuriedAt);
  }
  const g = gait.report(hz, world.seed);
  return { rows, findings: [...findings, ...g.findings], gait: g.rows };
}

// Foot-slide: for the animals that walk (they carry `gait`, a phase, and
// `gaitAmp`), the ground covered while the legs are not going (a glide),
// and the stride: metres per gait cycle against the body.
function createGaitMeter(world) {
  const w = world.wildlife;
  const groups = [
    { class: 'penguin', list: w.penguins.birds ?? [], land: (b) => b.swim < 0.3, height: 0.57 },
    { class: 'seal', list: (w.seals.seals ?? []).filter((s) => !s.player), land: (s) => s.state === 'gallop' || s.state === 'haul' || s.state === 'climb', height: 1.83 },
    { class: 'tortoise', list: w.tortoise.tortoise ? [w.tortoise.tortoise] : [], land: () => true, height: 0.34 * 1.25 },
    { class: 'oystercatcher', list: w.oystercatchers.birds ?? [], land: (b) => b.state !== 'fly', height: 0.32 * 1.4 },
  ];
  for (const g of groups) {
    g.last = new Map();
    g.travel = 0; g.glide = 0; g.phase = 0; g.walkTravel = 0;
  }
  return {
    sample() {
      for (const g of groups)
        for (const b of g.list) {
          const was = g.last.get(b);
          g.last.set(b, { x: b.x, z: b.z, gait: b.gait });
          if (!was || !g.land(b)) continue;
          const d = Math.hypot(b.x - was.x, b.z - was.z);
          if (d < 1e-5 || d > 0.5) continue;
          g.travel += d;
          const dg = Math.abs(b.gait - was.gait);
          if ((b.gaitAmp ?? 1) < 0.2 || dg < 1e-6) g.glide += d;
          else { g.walkTravel += d; g.phase += dg; }
        }
    },
    report(hz, seed) {
      const rows = [], findings = [];
      for (const g of groups) {
        if (g.travel < 0.5) { rows.push({ class: g.class, hz, travelled: +g.travel.toFixed(2), glideShare: null, stride: null }); continue; }
        const size = g.list[0]?.size ?? 1;
        const stride = g.phase > 0 ? (2 * Math.PI * g.walkTravel) / g.phase : null;
        const row = { class: g.class, hz, travelled: +g.travel.toFixed(1), glideShare: +(g.glide / g.travel).toFixed(3), stride: stride && +stride.toFixed(3), strideOverBody: stride && +(stride / (g.height * (g.class === 'penguin' || g.class === 'seal' ? size : 1))).toFixed(2) };
        rows.push(row);
        if (row.glideShare > 0.12) findings.push({ rule: 'foot-slide', class: g.class, seed, hz, severity: row.glideShare > 0.3 ? 3 : 2, message: `${g.class} covers ${(row.glideShare * 100).toFixed(0)}% of its ground (${g.glide.toFixed(1)} of ${g.travel.toFixed(1)} m) with its legs still: it slides` });
        if (row.strideOverBody && (row.strideOverBody > 1.6 || row.strideOverBody < 0.06)) findings.push({ rule: 'foot-slide', class: g.class, seed, hz, severity: 2, message: `${g.class} stride is ${stride.toFixed(2)} m per gait cycle, ${row.strideOverBody}× its body: the feet do not match the ground speed` });
      }
      return { rows, findings };
    },
  };
}

// ---------------------------------------------------------------------------
// The camera on scripted input traces. Each trace gives percentiles of the
// lens's acceleration and jerk (linear, and angular for where it looks),
// counts hitches (a change of velocity in one frame the eye reads as a
// jolt), and the wobble of the cat on screen.
// A hitch: an acceleration no spring makes (m/s², °/s²) that also moves the
// picture (a change of m/s, °/s within the frame).
const HITCH = { accel: 54, dv: 0.4, alpha: 1680, dw: 14 };
// The camera's motion bounds (QA-03), on every trace the player does not
// drive the boom on (orbits and zooms are the player's own): the lens never
// faster than `speed` m/s, never accelerating harder than `accel` m/s², its
// jerk's 99th percentile under `jerk` m/s³, at 30, 60 and 120 Hz. (Before the
// continuous boom: 2,900 m/s², 2.6 million m/s³ at the wreck; after, on seed
// 1847, under 40 m/s² and 410 m/s³.)
const BOUND = { speed: 15, accel: 60, jerk: 800 };
export function traces(world) {
  const { walker } = world;
  const home = HOME_START;
  const inland = Math.atan2(ISLAND.x - home.x, ISLAND.z - home.z);
  const along = inland + Math.PI / 2;
  const walk = (extra = {}) => ({ move: [0, 1], run: false, jump: false, ...extra });
  const at = (x, z, heading) => () => placeCat(walker, x, z, heading);
  const list = [
    { id: 'walk-beach', start: at(home.x, home.z, along), seconds: 8, input: () => walk() },
    { id: 'run-beach', start: at(home.x, home.z, along), seconds: 8, input: () => walk({ run: true }) },
    { id: 'reverse', start: at(home.x, home.z, along), seconds: 6, input: (t) => (t < 2 ? walk() : { move: [0, -1], run: false, jump: false }) },
    { id: 'strafe-turn', start: at(home.x, home.z, along), seconds: 8, input: (t) => ({ move: [t % 4 < 2 ? 1 : -1, 0.5], run: false, jump: false }) },
    { id: 'stop-start', start: at(home.x, home.z, along), seconds: 8, input: (t) => (t % 2 < 1 ? walk({ run: true }) : { move: [0, 0], run: false, jump: false }) },
    { id: 'hop', start: at(home.x, home.z, along), seconds: 8, input: (t, f, hz) => walk({ jump: f % hz === 5 }) },
    { id: 'uphill-run', start: at(home.x, home.z, inland), seconds: 16, input: () => walk({ run: true }) },
    { id: 'downhill-run', start: () => { const p = islandPoint(HOME_THETA, 40); placeCat(walker, p.x, p.z, inland + Math.PI); }, seconds: 16, input: () => walk({ run: true }) },
    { id: 'into-water', start: at(home.x, home.z, inland + Math.PI), seconds: 22, input: () => walk() },
    { id: 'swim-turn', start: () => { const p = islandPoint(HOME_THETA, -14); placeCat(walker, p.x, p.z, along); }, seconds: 12, input: (t) => ({ move: [t % 6 < 3 ? 0.7 : -0.7, 1], run: false, jump: false }) },
    { id: 'orbit-fast', orbits: true, start: at(home.x, home.z, along), seconds: 6, input: () => ({ move: [0, 0], run: false, jump: false }), each: (t, dt) => { if (t > 1 && t < 2.5) walker.orbit(3.0 * dt, 0); if (t > 3 && t < 3.4) walker.orbit(-6 * dt, 0.5 * dt); } },
    { id: 'orbit-while-running', start: at(home.x, home.z, along), seconds: 8, input: () => walk({ run: true }), each: (t, dt) => { if (t > 1 && t < 5) walker.orbit(1.2 * dt, 0); } },
    { id: 'zoom', zooms: true, start: at(home.x, home.z, along), seconds: 6, input: () => walk(), each: (t, dt, f, hz) => { if (f % Math.round(hz / 6) === 0 && t > 1 && t < 2) walker.zoom(1.15); if (f % Math.round(hz / 6) === 0 && t > 3 && t < 4) walker.zoom(0.85); } },
    { id: 'idle-sit', start: at(home.x, home.z, along), seconds: 26, input: () => ({ move: [0, 0], run: false, jump: false }) },
  ];
  // Past trunks: the line through the densest stand near home.
  const trunks = world.obstacles.trunks.filter((t) => t.r > 0.08 && t.r < 0.5);
  let best = null;
  for (let k = 0; k < 60; k++) {
    const t = trunks[Math.floor((k / 60) * trunks.length)];
    if (!t) break;
    const n = trunks.filter((o) => Math.hypot(o.x - t.x, o.z - t.z) < 6).length;
    if (!best || n > best.n) best = { t, n };
  }
  if (best) {
    const h = Math.atan2(best.t.x - home.x, best.t.z - home.z);
    list.push({ id: 'past-trunks', start: at(best.t.x - Math.sin(h) * 9, best.t.z - Math.cos(h) * 9, h), seconds: 12, input: () => walk({ run: true }) });
    list.push({ id: 'weave-trunks', start: at(best.t.x - Math.sin(h) * 9, best.t.z - Math.cos(h) * 9, h), seconds: 14, input: (t) => ({ move: [Math.sin(t * 1.7) > 0 ? 0.8 : -0.8, 1], run: false, jump: false }) });
  }
  // Past and over rocks: at the largest boulder on land.
  const rock = [...world.forest.rocks].filter((r) => shoreDistance(r.position.x, r.position.z) > 2).sort((a, b) => b.scale.x - a.scale.x)[0];
  if (rock) {
    const h = Math.atan2(rock.position.x - ISLAND.x, rock.position.z - ISLAND.z) + Math.PI;
    const d = rock.scale.x + 6;
    list.push({ id: 'at-boulder', start: at(rock.position.x - Math.sin(h) * d, rock.position.z - Math.cos(h) * d, h), seconds: 10, input: (t, f, hz) => walk({ jump: f % (2 * hz) === hz }) });
    list.push({ id: 'round-boulder', start: at(rock.position.x - Math.sin(h) * d, rock.position.z - Math.cos(h) * d, h), seconds: 12, input: () => ({ move: [0.45, 1], run: false, jump: false }) });
  }
  // Round each landmark at arm's length, and through the pool.
  for (const p of world.places.layout) {
    const r = (p.r ?? 5) * 0.75 + 1.5;
    list.push({ id: `round-${p.id}`, start: at(p.x + r, p.z, Math.PI), seconds: 12, input: () => ({ move: [0.5, 1], run: false, jump: false }) });
  }
  // Through the penguins (moving solids behind and beside the boom).
  const c = world.wildlife.penguins.centre;
  list.push({ id: 'through-penguins', start: at(c.x - 9, c.z, Math.PI / 2), seconds: 10, input: () => walk({ run: true }) });
  return list;
}

export function cameraCensus(world, { hz = 60, only = null, onFrame = null } = {}) {
  const dt = 1 / hz;
  const { walker } = world;
  const rows = [], findings = [];
  for (const trace of traces(world)) {
    if (only && !only.includes(trace.id)) continue;
    trace.start();
    // Settle the rig where it starts (a placement is a cut).
    for (let f = 0; f < Math.round(hz * 0.5); f++) stepWorld(world, dt, { move: [0, 0], run: false, jump: false });
    const cam = walker.camera, cat = walker.cat;
    let prev = null, prev2 = null;
    const lin = [], jerk = [], ang = [], wobble = [];
    let linHitch = 0, angHitch = 0, worstLin = 0, worstAng = 0, worstAt = null, inside = 0, under = 0, worstWobble = 0, topSpeed = 0;
    let angWorstAt = null, worstCat = 0;
    const catWas = [cat.x, cat.z, cat.y];
    const frames = Math.round(trace.seconds * hz);
    for (let f = 0; f < frames; f++) {
      const t = f * dt;
      trace.each?.(t, dt, f, hz);
      stepWorld(world, dt, trace.input(t, f, hz));
      const now = { x: cam.x, y: cam.y, z: cam.z, az: cam.azimuth, pitch: cam.pitch, off: wrap(Math.atan2(cat.x - cam.x, cat.z - cam.z) - cam.azimuth) };
      if (prev) {
        now.v = [(now.x - prev.x) / dt, (now.y - prev.y) / dt, (now.z - prev.z) / dt];
        topSpeed = Math.max(topSpeed, Math.hypot(now.v[0], now.v[1], now.v[2]));
        now.w = [wrap(now.az - prev.az) / dt, (now.pitch - prev.pitch) / dt];
        now.woff = wrap(now.off - prev.off) / dt;
        if (prev.v) {
          const dv = Math.hypot(now.v[0] - prev.v[0], now.v[1] - prev.v[1], now.v[2] - prev.v[2]);
          const dw = Math.hypot(now.w[0] - prev.w[0], now.w[1] - prev.w[1]) * DEG;
          now.a = dv / dt;
          lin.push(now.a);
          ang.push(dw / dt);
          if (prev.a !== undefined) jerk.push(Math.abs(now.a - prev.a) / dt);
          const dwob = Math.abs(now.woff - prev.woff) * DEG;
          wobble.push(dwob);
          if (dwob > worstWobble) worstWobble = dwob;
          if (!trace.orbits && dv > HITCH.dv && now.a > HITCH.accel) { linHitch++; }
          if (dv > worstLin) { worstLin = dv; worstAt = +t.toFixed(2); worstCat = +Math.hypot(cat.x - catWas[0], cat.z - catWas[1], cat.y - catWas[2]).toFixed(3); }
          if (dw > HITCH.dw && dw / dt > HITCH.alpha) { angHitch++; }
          if (dw > worstAng) { worstAng = dw; angWorstAt = +t.toFixed(2); }
        }
      }
      onFrame?.({ trace: trace.id, f, t, now, prev });
      prev2 = prev; prev = now;
      catWas[0] = cat.x; catWas[1] = cat.z; catWas[2] = cat.y;
      // The lens inside something, or under the ground.
      if (walker.solids.distance(cam.x, cam.y, cam.z, 1) < -0.02) inside++;
      if (cam.y < groundHeight(cam.x, cam.z) + 0.02) under++;
    }
    void prev2;
    lin.sort((a, b) => a - b); jerk.sort((a, b) => a - b); ang.sort((a, b) => a - b); wobble.sort((a, b) => a - b);
    const row = {
      trace: trace.id, hz, accelP50: +quantile(lin, 0.5).toFixed(2), accelP95: +quantile(lin, 0.95).toFixed(1), accelP99: +quantile(lin, 0.99).toFixed(1), accelMax: +(lin.at(-1) ?? 0).toFixed(1),
      jerkP95: +quantile(jerk, 0.95).toFixed(0), jerkP99: +quantile(jerk, 0.99).toFixed(0), jerkMax: +(jerk.at(-1) ?? 0).toFixed(0),
      angAccelP95: +quantile(ang, 0.95).toFixed(0), angAccelP99: +quantile(ang, 0.99).toFixed(0), angAccelMax: +(ang.at(-1) ?? 0).toFixed(0),
      lensSpeedMax: +topSpeed.toFixed(1), linearHitches: linHitch, angularHitches: angHitch, worstDv: +worstLin.toFixed(2), worstDvAt: worstAt, catStepThen: worstCat, worstDw: +worstAng.toFixed(1), worstDwAt: angWorstAt, catWobbleP99: +quantile(wobble, 0.99).toFixed(1), insideSolid: inside, underGround: under,
    };
    rows.push(row);
    const F = (rule, severity, message) => findings.push({ rule, class: `camera:${trace.id}`, seed: world.seed, hz, severity, message });
    if (linHitch) F('camera-hitch', linHitch > 5 ? 3 : 2, `${trace.id} @${hz} Hz: the lens jolted (over ${HITCH.accel} m/s²) ${linHitch}× (worst ${worstLin.toFixed(2)} m/s in one frame at t=${worstAt}s, when the cat itself stepped ${worstCat} m)`);
    if (angHitch) F('camera-hitch', angHitch > 5 ? 3 : 2, `${trace.id} @${hz} Hz: the view's turn rate jolted (over ${HITCH.alpha}°/s²) ${angHitch}× (worst ${worstAng.toFixed(0)}°/s in one frame at t=${angWorstAt}s)`);
    if (inside) F('camera-inside', 3, `${trace.id} @${hz} Hz: the lens was inside a solid for ${inside} frame(s)`);
    if (under) F('camera-inside', 3, `${trace.id} @${hz} Hz: the lens was under the ground for ${under} frame(s)`);
    if (!trace.orbits && !trace.zooms) {
      if (topSpeed > BOUND.speed) F('camera-bound', 3, `${trace.id} @${hz} Hz: the lens moved at ${topSpeed.toFixed(1)} m/s (bound ${BOUND.speed}): a cut`);
      if (row.accelMax > BOUND.accel) F('camera-bound', row.accelMax > 2 * BOUND.accel ? 3 : 2, `${trace.id} @${hz} Hz: the lens accelerated at ${row.accelMax} m/s² (bound ${BOUND.accel})`);
      if (row.jerkP99 > BOUND.jerk) F('camera-bound', 2, `${trace.id} @${hz} Hz: the lens's jerk reached ${row.jerkP99} m/s³ at the 99th percentile (bound ${BOUND.jerk})`);
    }
  }
  return { rows, findings };
}

// ---------------------------------------------------------------------------
// Solidity and traps: random-walk fuzz. From many starts the cat is driven
// at random (turns, runs, jumps); every frame it must be inside nothing,
// and wherever it ends up it must be able to get away.
export function solidityFuzz(world, { starts = 40, seconds = 12, hz = 30, fuzzSeed = 7 } = {}) {
  const dt = 1 / hz;
  const { walker } = world;
  const { cat, solids } = walker;
  const random = seededRandom((world.seed * 31 + fuzzSeed) >>> 0 || 1);
  const trunks = world.obstacles.trunks;
  const counts = new Map();
  const first = new Map();
  const note = (kind, at) => { counts.set(kind, (counts.get(kind) ?? 0) + 1); if (!first.has(kind)) first.set(kind, at); };
  const features = [
    ...world.places.layout.map((p) => ({ x: p.x, z: p.z, r: (p.r ?? 5) + 2 })),
    { x: world.wildlife.penguins.centre.x, z: world.wildlife.penguins.centre.z, r: 5 },
    { x: world.wildlife.seals.rock.x, z: world.wildlife.seals.rock.z, r: 5 },
    ...world.forest.rocks.filter((r) => r.scale.x > 1.2).slice(0, 12).map((r) => ({ x: r.position.x, z: r.position.z, r: r.scale.x + 2 })),
  ];
  let traps = 0, run = 0;
  const trapped = [];
  for (let s = 0; s < starts; s++) {
    // Half the starts hug a feature (a landmark, an animal, a big rock).
    let x, z;
    for (let k = 0; k < 50; k++) {
      if (s % 2 === 0) {
        const f = features[Math.floor(random() * features.length)];
        const a = random() * Math.PI * 2, r = random() * f.r;
        x = f.x + Math.sin(a) * r; z = f.z + Math.cos(a) * r;
      } else ({ x, z } = islandPoint(random() * Math.PI * 2, -4 + random() * 50));
      const y = walker.surface(x, z);
      if (shoreDistance(x, z) < -SWIM_LIMIT + 4) continue;
      if (solids.distance(x, y + 0.17, z, 1) < 0.2) continue;
      if (trunks.some((t) => Math.hypot(t.x - x, t.z - z) < t.r + 0.25)) continue;
      break;
    }
    placeCat(walker, x, z, random() * Math.PI * 2);
    let input = { move: [0, 1], run: false, jump: false }, until = 0;
    const frames = Math.round(seconds * hz);
    for (let f = 0; f < frames; f++) {
      if (f >= until) {
        input = { move: [Math.round(random() * 2 - 1), random() < 0.85 ? 1 : -1], run: random() < 0.5, jump: false };
        until = f + Math.round((0.4 + random() * 1.6) * hz);
      }
      stepWorld(world, dt, { ...input, jump: random() < 0.02 });
      run++;
      const at = [+cat.x.toFixed(2), +cat.y.toFixed(2), +cat.z.toFixed(2)];
      const surf = walker.surface(cat.x, cat.z);
      if (cat.y < groundHeight(cat.x, cat.z) - 0.05 && cat.water <= 0) note('under the terrain', at);
      if (cat.air === 0 && cat.water <= 0 && !walker.ride && cat.y > surf + 0.05) note('standing on nothing', at);
      for (const q of solids.list) {
        if (q.body === false || q.live === false) continue;
        if (Math.abs(q.x - cat.x) > (q.r ?? 2) + 0.6 || Math.abs(q.z - cat.z) > (q.r ?? 2) + 0.6) continue;
        if (primitiveDistance(q, cat.x, cat.y + 0.17, cat.z) < -0.08) note(`inside a ${q.k ?? 'solid'}${world.wildlife.bodies.includes(q) ? ' (animal)' : ''}`, at);
      }
      for (const t of trunks) {
        if (Math.abs(t.x - cat.x) > t.r + 0.2 || Math.abs(t.z - cat.z) > t.r + 0.2) continue;
        if (Math.hypot(t.x - cat.x, t.z - cat.z) < t.r - 0.06 && cat.y < (t.top ?? Infinity)) note('inside a trunk', at);
      }
      if (!Number.isFinite(cat.x + cat.y + cat.z)) { note('not a number', at); break; }
    }
    // Wherever that left it: can it get two body lengths away?
    const x0 = cat.x, z0 = cat.z;
    let free = false;
    for (let k = 0; k < 8 && !free; k++)
      for (const jump of [false, true]) {
        placeCat(walker, x0, z0, (k / 8) * Math.PI * 2);
        for (let f = 0; f < 3 * hz; f++) stepWorld(world, dt, { move: [0, 1], run: false, jump: jump && f % 20 === 2 });
        if (Math.hypot(cat.x - x0, cat.z - z0) > 1.0) { free = true; break; }
      }
    if (!free) { traps++; trapped.push([+x0.toFixed(2), +walker.surface(x0, z0).toFixed(2), +z0.toFixed(2)]); }
  }
  const rows = [{ starts, frames: run, traps, ...Object.fromEntries(counts) }];
  const findings = [];
  if (traps) findings.push({ rule: 'trap', class: 'cat', seed: world.seed, severity: 3, message: `the cat could not get 1 m away from ${traps} of ${starts} random-walk end points: ${trapped.slice(0, 4).map((p) => p.join(',')).join(' | ')}`, at: trapped[0] });
  for (const [kind, n] of counts) findings.push({ rule: 'penetration', class: `cat:${kind}`, seed: world.seed, severity: n > 10 ? 3 : 2, message: `the cat was ${kind} for ${n} frame(s) of ${run} (first at ${first.get(kind).join(',')})`, at: first.get(kind) });
  return { rows, findings };
}

// ---------------------------------------------------------------------------
// The interaction matrix: actor × medium → what answers. Probed live where
// the actor can be driven here (cat, seal, penguin), read from the source
// where it cannot (whale, boat). An empty cell is a defect.
export const MEDIA = ['tide pool', 'shallows', 'surf', 'deep water', 'wet sand'];
export const CHANNELS = ['ripple', 'wake', 'spray', 'wet', 'print', 'sound', 'pose'];

function mediumAt(world, x, z) {
  const water = world.water(x, z);
  const bed = world.surface(x, z);
  const depth = water.level - bed;
  if (!(depth > 0.008)) return shoreDistance(x, z) < 1.7 && shoreDistance(x, z) > -1 ? 'wet sand' : 'dry';
  if (water.breaking > 0.4 || (depth > 0.12 && depth < 0.6 && shoreDistance(x, z) < -1.5)) return depth > 0.9 ? 'deep water' : 'surf';
  if (depth < 0.32) return 'shallows';
  return depth > 0.9 ? 'deep water' : 'surf';
}

export function interactionMatrix(world, { hz = 30 } = {}) {
  const dt = 1 / hz;
  const { walker, wake } = world;
  const cells = {};
  const cell = (actor, medium) => ((cells[actor] ??= {})[medium] ??= { reached: false, channels: new Set(), notes: [] });
  // Count what the wake receives and what the animals emit.
  // Rings carry the size of the body that made them (0: the cat's own);
  // sources are other bodies' wakes (wake.js source), counted when the body
  // cuts the water and its trail is being laid.
  const rings = [], sprays = [], claims = [];
  const ring0 = wake.ring.bind(wake);
  wake.ring = (x, z, s, size = 0) => { rings.push({ x, z, size, m: size > 0 ? mediumAt(world, x, z) : null }); return ring0(x, z, s, size); };
  const source0 = wake.source.bind(wake);
  wake.source = (key, o) => { const held = source0(key, o); if (held && o.mark > 0.02 && o.strength > 0.03) claims.push({ x: o.x, z: o.z, m: mediumAt(world, o.x, o.z) }); return held; };
  const spray = world.wildlife.spray;
  const emit0 = spray.emit.bind(spray);
  spray.emit = (o) => { sprays.push({ x: o.x, z: o.z, m: mediumAt(world, o.x, o.z) }); return emit0(o); };
  const light = { night: 0, direct: 1, sun: new THREE.Vector3(0.3, 0.8, 0.3), sunX: 0.3, sunZ: 0.3, eye: new THREE.Vector3(), pixelScale: 900, wind: [4, 2], rain: 0, aboard: false, lamp: null };
  const cat = walker.cat;

  // --- The cat, walked through each medium.
  const pool = world.places.layout.find((p) => p.kind === 'pool');
  const still = pool && (world.obstacles.waters ?? []).find((w) => w.contains(pool.x, pool.z));
  const poolWater = pool && world.places.blockers.find((b) => b.body === false && Math.hypot(b.x - pool.x, b.z - pool.z) < 0.05);
  // The pool (the cat is set down in its basin and walks about in it), then
  // one walk from the dry sand straight out to sea: every frame is filed
  // under the medium the cat is in at that moment.
  const out = islandPoint(HOME_THETA, 3);
  const legs = [];
  // From the middle (deep enough to swim) out to the margin, where it wades.
  if (pool) legs.push({ x: pool.x, z: pool.z, heading: 0, seconds: 4, move: [0, 1], pool: true });
  legs.push({ x: out.x, z: out.z, heading: Math.atan2(out.x - ISLAND.x, out.z - ISLAND.z), seconds: 55, move: [0, 1] });
  // A paw and the cat's centre often land in different media. Score sand
  // separately along the strand so a fast crossing cannot skip the test.
  let pawCell;
  const pawState = {walker, wake, pawWet:0, landscape:{addPrint() {}},
    sound:{step(kind) { if (kind === 5 && pawCell) {
      pawCell.reached = true;
      pawCell.channels.add('sound');
    } }}};
  for (const leg of legs) {
    placeCat(walker, leg.x, leg.z, leg.heading);
    walker.events.length = 0;
    let steps = 0, wetSteps = 0, here = 'dry';
    for (let f = 0; f < leg.seconds * hz; f++) {
      const t = stepWorld(world, dt, { move: leg.move, run: false, jump: false });
      here = leg.pool ? (Math.hypot(cat.x - pool.x, cat.z - pool.z) < 1.5 ? 'tide pool' : 'dry') : mediumAt(world, cat.x, cat.z);
      const c = here === 'dry' ? null : cell('cat', here);
      if (c) c.reached = true;
      const before = rings.length;
      pawState.time = t;
      world.cat.update(cat, dt, t, walker.surface, (name, x, z, ...args) => {
        steps++;
        const medium = leg.pool ? (Math.hypot(x-pool.x,z-pool.z)<1.5 ? 'tide pool' : 'dry') : mediumAt(world,x,z);
        pawCell = medium === 'dry' ? null : cell('cat',medium);
        const kind = landPaw(pawState,name,x,z,...args);
        if (kind === 5) wetSteps++;
        return kind;
      }, light, wake);
      if (c) {
        if (rings.length > before) c.channels.add('ripple');
        // Rings the pool's own surface took this frame (the body's path).
        if (leg.pool && still?.rings.some((g) => g[2] === wake.now)) c.channels.add('ripple');
        if (cat.water > 0.01) { c.channels.add('pose'); c.channels.add('spray'); } // wading/swimming posture; cat.js throws spray on the same depth
        if (wake.body.immersion > 0.02 && wake.body.strength > 0.03) c.channels.add('wake');
        if (cat.soak > 0) c.channels.add('wet');
        if (walker.events.some((e) => e.type === 'splash')) { c.channels.add('spray'); c.channels.add('sound'); }
      }
      walker.events.length = 0;
    }
    if (leg.pool && poolWater) {
      const level = poolWater.y1 - 0.05, floor = walker.surface(pool.x, pool.z);
      const here = walker.water(pool.x, pool.z).level;
      const declared = still ? `declared still body ${still.id}, level ${still.level.toFixed(2)}` : 'NO declared still body (place-kit stillWater)';
      cell('cat', 'tide pool').notes.push(`${steps} paw steps, ${wetSteps} in water; the drawn water stands ${(level - floor).toFixed(2)} m over the floor's middle (leg ${(0.2 * 1.4).toFixed(2)} m); ${declared}; walker.water() there ${Number.isFinite(here) ? here.toFixed(2) : 'dry'}${still && Math.abs(here - still.level) > 1e-6 ? ' (NOT the pool: the walker does not see it)' : ''}`);
    }
  }

  const sand = cell('cat','wet sand');
  const p = strandWalk(world.seed);
  sand.reached = p.contacts > 0;
  sand.channels.delete('sound');
  if (p.contacts && p.prints === p.contacts) sand.channels.add('print');
  if (p.contacts && p.sounds === p.contacts) sand.channels.add('sound');
  sand.notes.push('Strand probe at 30 Hz, '+p.contacts+' sand contacts, '+p.prints+' prints, '+p.sounds+' steps, '+p.splashes+' water sounds');

  // --- Seals and penguins: sent into the sea by the cat, and watched.
  const watch = (actor, list, afloat, centre, seconds) => {
    const toSea = Math.atan2(centre.x - ISLAND.x, centre.z - ISLAND.z);
    placeCat(walker, centre.x - Math.sin(toSea) * 7, centre.z - Math.cos(toSea) * 7, toSea);
    const r0 = rings.length, s0 = sprays.length, c0 = claims.length;
    const seen = new Set();
    const events = [];
    const spots = [];
    for (let f = 0; f < seconds * hz; f++) {
      stepWorld(world, dt, { move: [0, f < 5 * hz ? 1 : 0], run: true, jump: f % hz === 3 && f < 5 * hz });
      for (const e of world.wildlife.events) if (e.source === actor) events.push({ type: e.type, x: e.x, z: e.z, m: mediumAt(world, e.x, e.z) });
      for (const a of list) {
        const m = mediumAt(world, a.x, a.z);
        if (m === 'dry') continue;
        // Ashore on the wet sand or standing in the wash: it is there, and
        // nothing in these modules prints or rings for it.
        if (!afloat(a)) { if (m === 'wet sand' || m === 'shallows') { cell(actor, m).reached = true; cell(actor, m).channels.add('pose'); spots.push({ x: a.x, z: a.z }); seen.add(m); } continue; }
        if (m === 'wet sand') continue;
        spots.push({ x: a.x, z: a.z });
        seen.add(m);
        const c = cell(actor, m);
        c.reached = true;
        c.channels.add('pose'); // it swims: its own animation answers
        if ((a.wet ?? 0) > 0.2) c.channels.add('wet');
      }
    }
    const near = (list2, a, r) => list2.some((p) => Math.hypot(p.x - a.x, p.z - a.z) < r);
    for (const m of seen) {
      const c = cell(actor, m);
      // The medium where and when it happened (the surf moves).
      const here = (p) => (p.m ?? mediumAt(world, p.x, p.z)) === m;
      const ev = events.filter(here);
      if (ev.some((e) => e.type === 'splash' || e.type === 'blow')) c.channels.add('sound');
      const mine = (p) => here(p) && spots.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 4);
      if (sprays.slice(s0).some(mine)) c.channels.add('spray');
      const theirs = rings.slice(r0).filter((p) => p.size > 0 && mine(p));
      if (theirs.length) c.channels.add('ripple');
      // A wake laid here: froth at the waterline, a trail, and rings from
      // each point of it (wake.wgsl movers_sea).
      const laid = claims.slice(c0).filter(mine);
      if (laid.length) { c.channels.add('wake'); c.channels.add('ripple'); }
      c.notes.push(`events here: ${[...new Set(ev.map((e) => e.type))].join(', ') || 'none'}; spray bursts ${sprays.slice(s0).filter(mine).length}; rings ${theirs.length}; wake frames ${laid.length}`);
    }
    void near;
    return { events: events.length, sprays: sprays.length - s0, rings: rings.length - r0, wake: claims.length - c0 };
  };
  const w = world.wildlife;
  const seals = watch('seals', w.seals.seals, (s) => s.state === 'swim' || s.state === 'play' || s.state === 'leap' || s.state === 'climb-swim' || (s.state === 'climb' && s.waterline > -1e3), w.seals.rock, 30); // (a seal swimming in to haul out, or heaving up out of the water, is in it)
  const penguins = watch('penguins', w.penguins.birds, (b) => b.swim > 0.5 || b.mode === 'sea', w.penguins.centre, 40);

  // --- The whale, alone (it is 100 m out): its own module stepped on the
  // sea's clock until it has surfaced and dived again, everything it
  // leaves counted.
  {
    const wm = w.whale, body = wm.whale;
    const r1 = rings.length, s1 = sprays.length, c1 = claims.length;
    const types = new Set();
    let surfaced = 0;
    const eye = { x: body.x, y: 6, z: body.z };
    const whaleDt = 1 / 15;
    for (let f = 0; f < 150 * 15; f++) {
      world.time += whaleDt;
      world.tick(world.time);
      eye.x = body.x - 30; eye.z = body.z;
      wm.update({ dt: whaleDt, time: world.time, night: 0, wind: [4, 2], pose: { x: eye.x, y: 0, z: eye.z, sit: 0, speed: 0 }, water: world.water, wake, eye });
      for (const e of wm.events) types.add(e.type);
      wm.events.length = 0;
      wake.pack();
      if (body.state !== 'under') surfaced++;
      else if (surfaced > 20 * 15) break;
    }
    const c = cell('whale', 'deep water');
    c.reached = true;
    c.channels.add('pose');
    if (sprays.length > s1) c.channels.add('spray');
    if (types.size) c.channels.add('sound');
    if (rings.slice(r1).some((p) => p.size > 0)) c.channels.add('ripple');
    if (claims.length > c1) { c.channels.add('wake'); c.channels.add('ripple'); }
    c.notes.push(`${(surfaced / 15).toFixed(0)} s at the surface; events ${[...types].join(', ') || 'none'}; spray bursts ${sprays.length - s1}; rings ${rings.length - r1}; wake frames ${claims.length - c1}`);
  }
  wake.ring = ring0;
  wake.source = source0;
  spray.emit = emit0;

  // --- The boat: from the source (the boat's own tests belong to the boat
  // lane).
  cells.boat = {
    shallows: { reached: true, channels: new Set(['wake', 'ripple', 'sound', 'pose']), notes: ['boat.js: wake.boat() each frame afloat; wake.ring on launch (boat.js:245)'] },
    surf: { reached: true, channels: new Set(['wake', 'sound', 'pose']), notes: ['boat-dynamics.js rides the drawn swell; wake.boat() trail; no bow spray'] },
    'deep water': { reached: true, channels: new Set(['wake', 'sound', 'pose']), notes: ['wake.boat() trail (9 points, 14 s life)'] },
    'wet sand': { reached: true, channels: new Set(['sound', 'pose']), notes: ['launch slides on the logs (boat-launch.js); no keel groove or wet trail in the sand'] },
  };
  // What each actor can meet.
  const EXPECT = {
    cat: MEDIA, seals: ['shallows', 'surf', 'deep water'], penguins: ['wet sand', 'shallows', 'surf', 'deep water'], whale: ['deep water'], boat: ['wet sand', 'shallows', 'surf', 'deep water'],
  };
  // What a real one visibly does to each medium (the least the game owes).
  const OWED = {
    'tide pool': ['ripple', 'wet', 'pose', 'sound'], shallows: ['ripple', 'spray', 'sound'], surf: ['wake', 'spray', 'sound'], 'deep water': ['wake'], 'wet sand': ['print', 'sound'],
  };
  const rows = [], findings = [];
  for (const [actor, media] of Object.entries(EXPECT))
    for (const medium of media) {
      const c = cells[actor]?.[medium];
      const have = c ? [...c.channels] : [];
      const owed = OWED[medium].map((ch) => (actor === 'whale' && ch === 'wake' ? 'ripple' : ch)).filter((ch) => !(actor === 'boat' && ch === 'spray' && medium === 'shallows'));
      const missing = owed.filter((ch) => !have.includes(ch));
      rows.push({ actor, medium, reached: Boolean(c?.reached), responds: have.join(' ') || '—', missing: missing.join(' ') || '', notes: (c?.notes ?? []).join('; ') });
      if (!c?.reached) { findings.push({ rule: 'interaction', class: `${actor} × ${medium}`, seed: world.seed, severity: 1, message: `${actor} never met ${medium} in the probe (not measured)` }); continue; }
      if (!have.filter((ch) => ch !== 'pose').length) findings.push({ rule: 'interaction', class: `${actor} × ${medium}`, seed: world.seed, severity: actor === 'cat' ? 3 : 2, message: `${actor} in ${medium}: nothing answers at all (no ripple, wake, spray, wetness or sound)` });
      else if (missing.length) findings.push({ rule: 'interaction', class: `${actor} × ${medium}`, seed: world.seed, severity: (missing.includes('ripple') || missing.includes('wake')) && !have.includes('wake') && !have.includes('ripple') ? 2 : 1, message: `${actor} in ${medium}: answers with ${have.join(', ')} but not ${missing.join(', ')}${medium !== 'wet sand' && !have.includes('wake') && !have.includes('ripple') ? ' (it leaves no mark on the water itself)' : ''}` });
    }
  return { rows, findings, probe: { seals, penguins, rings: rings.length, sprays: sprays.length, wake: claims.length } };
}

// ---------------------------------------------------------------------------
// The wisp (the little light that leads): its mind runs without a browser
// (wisp-mind.js), so its drawn position is traced like any mover while a
// cat follows it, stops, runs, sits and calls. Flags a jump, a jolt (an
// acceleration no light on a spring makes), more speed, acceleration or
// jerk than a drifting light has (the same bounds at every frame rate), a
// tremor (its travel reversing several times a second), and going under the
// ground, into a trunk, a landmark's solid or the cat.
export const WISP_BOUNDS = { speed: 12, accel: 25, jerkP99: 150, jerkMax: 1000, catClear: 0.35 };
export async function wispCensus(world, { hz = 60 } = {}) {
  const { createWispMind } = await import('../src/wisp-mind.js');
  const dt = 1 / hz;
  const { walker } = world;
  const cat = walker.cat;
  const mind = createWispMind({ seed: world.seed, obstacles: world.obstacles, surface: walker.surface, swimLimit: SWIM_LIMIT });
  const targets = world.places.layout.map((p) => ({ id: p.id, x: p.x, z: p.z, r: p.r ?? 5 }));
  const inland = Math.atan2(ISLAND.x - HOME_START.x, ISLAND.z - HOME_START.z);
  placeCat(walker, HOME_START.x, HOME_START.z, inland);
  mind.appear(cat);
  const stats = { frames: 0, maxStep: 0, maxSpeed: 0, accel: [], jerk: [], jolts: 0, teleports: 0, reversals: 0, movingSeconds: 0, under: 0, worstUnder: 0, inTrunk: 0, inSolid: 0, minCat: Infinity, minLens: Infinity, modes: new Set(), first: {} };
  let was = null;
  const phases = [
    ['follow at a walk', 35, () => ({ move: [0, 1], run: false, jump: false }), true],
    ['stop', 12, () => ({ move: [0, 0], run: false, jump: false }), false],
    ['follow at a run', 12, () => ({ move: [0, 1], run: true, jump: false }), true],
    ['sit still', 22, () => ({ move: [0, 0], run: false, jump: false }), false],
    ['walk away from it', 10, () => ({ move: [0, -1], run: false, jump: false }), true],
  ];
  const target = targets.find((t) => t.id === 'pool') ?? targets[0];
  for (const [phase, seconds, input, steer] of phases) {
    for (let f = 0; f < seconds * hz; f++) {
      const p = mind.position;
      // The player steers at the light: the view turns toward it.
      if (steer && mind.visible) walker.orbit(wrap(Math.atan2(p.x - cat.x, p.z - cat.z) - walker.camera.yaw) * Math.min(1, dt * 4), 0);
      stepWorld(world, dt, input(f));
      mind.update(dt, { cat, target, night: 0, call: phase === 'sit still' && f === hz * 12, trying: cat.speed > 0.05 });
      if (!mind.visible) { was = null; continue; }
      stats.modes.add(mind.mode);
      const now = { x: p.x, y: p.y, z: p.z, mode: mind.mode };
      if (was) {
        const step = Math.hypot(now.x - was.x, now.y - was.y, now.z - was.z);
        now.v = [(now.x - was.x) / dt, (now.y - was.y) / dt, (now.z - was.z) / dt];
        stats.frames++;
        const speed = step / dt;
        if (step > stats.maxStep) stats.maxStep = step;
        if (speed > stats.maxSpeed) stats.maxSpeed = speed;
        const note = (kind) => { stats.first[kind] ??= { phase, mode: mind.mode, from: was.mode, t: +(f * dt).toFixed(2), step: +step.toFixed(2), at: [+now.x.toFixed(1), +now.y.toFixed(2), +now.z.toFixed(1)] }; };
        if (step > Math.max(0.35, 9 * Math.max(dt, 1 / 60) * 3)) { stats.teleports++; note('teleport'); now.v = null; }
        if (now.v && was.v) {
          now.a = [(now.v[0] - was.v[0]) / dt, (now.v[1] - was.v[1]) / dt, (now.v[2] - was.v[2]) / dt];
          const a = Math.hypot(...now.a);
          stats.accel.push(a);
          if (was.a) { stats.jerk.push(Math.hypot(now.a[0] - was.a[0], now.a[1] - was.a[1], now.a[2] - was.a[2]) / dt); if (stats.jerk.at(-1) > WISP_BOUNDS.jerkMax) note('jerk'); }
          if (a > WISP_BOUNDS.accel) note('accel');
          if (a > 90 && a * dt > 0.6) { stats.jolts++; note('jolt'); }
          const s0 = Math.hypot(...was.v), s1 = Math.hypot(...now.v);
          if (s0 > 0.4 && s1 > 0.4) {
            stats.movingSeconds += dt;
            if (now.v[0] * was.v[0] + now.v[1] * was.v[1] + now.v[2] * was.v[2] < 0) { stats.reversals++; note('reversal'); }
          }
        }
      }
      const under = walker.surface(now.x, now.z) - now.y;
      if (under > 0.02) { stats.under++; if (under > stats.worstUnder) stats.worstUnder = under; }
      if (walker.solids.distance(now.x, now.y, now.z, 0.5) < -0.02) { stats.inSolid++; stats.first.solid ??= { phase, mode: mind.mode, from: mind.mode, t: +(f * dt).toFixed(2), step: 0, at: [+now.x.toFixed(1), +now.y.toFixed(2), +now.z.toFixed(1)] }; }
      stats.minCat = Math.min(stats.minCat, Math.hypot(now.x - cat.x, now.y - (cat.y + 0.2), now.z - cat.z));
      const lens = walker.camera;
      if (Number.isFinite(lens?.x)) stats.minLens = Math.min(stats.minLens, Math.hypot(now.x - lens.x, now.y - lens.y, now.z - lens.z));
      for (const t of world.obstacles.trunks) {
        if (Math.abs(t.x - now.x) > t.r || Math.abs(t.z - now.z) > t.r) continue;
        if (Math.hypot(t.x - now.x, t.z - now.z) < t.r - 0.03 && now.y < groundHeight(t.x, t.z) + 2) { stats.inTrunk++; break; }
      }
      was = now;
    }
  }
  stats.accel.sort((a, b) => a - b);
  stats.jerk.sort((a, b) => a - b);
  const B = WISP_BOUNDS;
  const row = { class: 'wisp', hz, frames: stats.frames, modes: [...stats.modes].join(' '), maxSpeed: +stats.maxSpeed.toFixed(2), maxStep: +stats.maxStep.toFixed(3), teleports: stats.teleports, accelP99: +quantile(stats.accel, 0.99).toFixed(1), accelMax: +(stats.accel.at(-1) ?? 0).toFixed(1), jerkP99: +quantile(stats.jerk, 0.99).toFixed(0), jerkMax: +(stats.jerk.at(-1) ?? 0).toFixed(0), jolts: stats.jolts, reversalsPerMovingSecond: +(stats.reversals / Math.max(1, stats.movingSeconds)).toFixed(2), underGround: stats.under, worstUnder: +stats.worstUnder.toFixed(2), inTrunk: stats.inTrunk, inSolid: stats.inSolid, minCat: +stats.minCat.toFixed(2), minLens: +stats.minLens.toFixed(2) };
  const findings = [];
  const F = (rule, severity, message, at) => findings.push({ rule, class: 'wisp', seed: world.seed, hz, severity, message, at });
  const say = (k) => { const e = stats.first[k]; return e ? ` (first: ${e.phase}, mode ${e.from}→${e.mode}, t=${e.t}s, step ${e.step} m)` : ''; };
  if (stats.teleports) F('teleport', 3, `the wisp jumped up to ${stats.maxStep.toFixed(2)} m in one frame ${stats.teleports}× at ${hz} Hz${say('teleport')}`, stats.first.teleport?.at);
  if (stats.jolts) F('jolt', stats.jolts > 10 ? 3 : 2, `the wisp's velocity jolted (over 90 m/s², 0.6 m/s in a frame) ${stats.jolts}× at ${hz} Hz${say('jolt')}`, stats.first.jolt?.at);
  if (row.maxSpeed > B.speed) F('speed', 2, `the wisp moved at ${row.maxSpeed} m/s at ${hz} Hz (a drifting light: at most ${B.speed})`);
  if (row.accelMax > B.accel) F('accel', 2, `the wisp accelerated at ${row.accelMax} m/s² at ${hz} Hz (at most ${B.accel}, the same at every frame rate)${say('accel')}`, stats.first.accel?.at);
  if (row.jerkP99 > B.jerkP99 || row.jerkMax > B.jerkMax) F('jerk', 2, `the wisp's acceleration changed at ${row.jerkP99} m/s³ (99th percentile; most ${row.jerkMax}) at ${hz} Hz: its path kinks (at most ${B.jerkP99} and ${B.jerkMax})${say('jerk')}`, stats.first.jerk?.at);
  if (row.reversalsPerMovingSecond > 1.5) F('jitter', 2, `the wisp reverses its travel ${row.reversalsPerMovingSecond}× per moving second at ${hz} Hz: its trail zigzags${say('reversal')}`);
  if (stats.under > 5) F('buried', 2, `the wisp was under the ground or a rock for ${stats.under} frame(s), up to ${stats.worstUnder.toFixed(2)} m`);
  if (stats.inTrunk > 5) F('buried', 2, `the wisp was inside a trunk for ${stats.inTrunk} frame(s)`);
  if (stats.inSolid > 5) F('penetration', 2, `the wisp was inside a landmark's solid for ${stats.inSolid} frame(s)${say('solid')}`, stats.first.solid?.at);
  if (stats.minCat < B.catClear) F('penetration', 2, `the wisp came within ${row.minCat} m of the middle of the cat's body (at least ${B.catClear})`);
  return { rows: [row], findings };
}

// ---------------------------------------------------------------------------
// rule: placement. An animal's home may not lie inside a landmark's zone
// (seen in the sweep: the penguin colony standing in the shipwreck).
export function placement(world) {
  const w = world.wildlife;
  const homes = [
    { class: 'penguin', x: w.penguins.centre.x, z: w.penguins.centre.z, r: 4 },
    { class: 'seal', x: w.seals.rock.x, z: w.seals.rock.z, r: 3 },
  ];
  if (w.tortoise.tortoise) homes.push({ class: 'tortoise', x: w.tortoise.tortoise.x, z: w.tortoise.tortoise.z, r: 1 });
  if (w.oystercatchers.birds?.[0]) homes.push({ class: 'oystercatcher', x: w.oystercatchers.birds[0].x, z: w.oystercatchers.birds[0].z, r: 2 });
  const rows = [], findings = [];
  const places = [...world.places.layout.map((p) => ({ id: p.id, x: p.x, z: p.z, r: p.r ?? 5 })), { id: 'home-lantern', x: world.home.site.x, z: world.home.site.z, r: 1.5 }];
  for (const h of homes) {
    let near = null;
    for (const p of places) {
      const gap = Math.hypot(h.x - p.x, h.z - p.z) - p.r - h.r;
      if (!near || gap < near.gap) near = { id: p.id, gap };
    }
    rows.push({ class: h.class, nearest: near.id, gap: +near.gap.toFixed(1) });
    if (near.gap < 0) findings.push({ rule: 'placement', class: h.class, seed: world.seed, severity: near.gap < -3 ? 3 : 2, message: `the ${h.class}s live inside the ${near.id}'s zone (their ground overlaps it by ${(-near.gap).toFixed(1)} m): animals stand among its parts and a chase ends in them`, at: [h.x, 0, h.z] });
  }
  return { rows, findings };
}
