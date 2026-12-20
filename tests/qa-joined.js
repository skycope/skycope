// The cat in the joined frame, without a graphics chip: the walker built
// exactly as src/joined/frame.js builds it (pack.js obstacles, the moored
// boat on boat-life.js), driven into everything solid the island has and
// through its tight gaps, frame by frame. The truth for "solid" is the live
// game's own collision set (landscape.js: forest + places + home lantern),
// so a landmark the joined walker does not know about reads as a
// penetration.
//
// Measures per run (30 Hz unless asked):
//   depth    deepest the body sphere went into a solid (m; negative distance)
//   trunk    deepest inside a trunk's radius (m)
//   jitter   path length over the last second against the net move there:
//            a cat pinned against something should stand still, not buzz
//   flips    heading reversals over 60° in one frame (snap-turns)
//   hops     unasked airborne spells (no jump pressed)
//   ystep    largest frame-to-frame change in the cat's height (m)
import * as THREE from 'three';
import { buildIslandCoreData } from '../src/core/pack.js';
import { createPlaces } from '../src/places.js';
import { homeLanternSite, buildHomeLantern } from '../src/place-home.js';
import { createWalker, SWIM_LIMIT } from '../src/walker.js';
import { primitiveDistance } from '../src/blockers.js';
import { createSea } from '../src/sea-surface.js';
import { createWaveModes } from '../src/wave-modes.js';
import { swellUniform } from '../src/swell.js';
import { createWake } from '../src/wake.js';
import { createBoatLife } from '../src/joined/boat-life.js';
import { groundHeight, shoreDistance } from '../src/terrain.js';
import { ISLAND_WORLD } from '../src/world.js';

const BODY = 0.17; // body sphere height over the feet, as qa-motion's solidity rule

// The joined walker for one seed, as frame.js and actors-cat.js make it.
export function joinedWalker(seed, { packed = null, slopeView = true } = {}) {
  packed ??= buildIslandCoreData(seed, { milkwood: true, grownShoots: true });
  const obstacles = packed.obstacles;
  const modes = createWaveModes(seed);
  const sea = createSea(seed, modes.data);
  const wake = createWake();
  const spot = { x: 0, z: 0, heading: 0 };
  const world = { ...ISLAND_WORLD, get spawn() { return spot; } };
  const walker = createWalker(obstacles, sea, wake, world);
  walker.wavePush = true;
  walker.crowns = true;
  walker.slopeView = slopeView;
  const boatLife = createBoatLife({ walker, sea, wake, seed, storage: null });
  const wind = [4, 2];
  const swell = swellUniform(seed, wind);
  let time = 0;
  const step = (dt, input) => {
    time += dt;
    modes.update(time, wind); sea.set(time, swell, wind); wake.tick(time);
    const cat = walker.update(dt, input, null);
    boatLife?.after(dt, { time, swell });
    return cat;
  };
  const place = (x, z, heading) => {
    spot.x = x; spot.z = z; spot.heading = heading;
    walker.home();
    walker.camera.yaw = heading;
  };
  return { seed, packed, obstacles, walker, boatLife, sea, step, place };
}

// The same interface on the live game's world (tests/qa-world.js), to tell
// what the joined frame adds from what the walker does anyway.
export async function liveWalker(seed) {
  const { buildWorld, stepWorld, placeCat } = await import('./qa-world.js');
  const w = buildWorld(seed);
  return {
    seed, obstacles: w.obstacles, walker: w.walker, boatLife: null, live: w,
    step: (dt, input) => stepWorld(w, dt, input),
    place: (x, z, heading) => placeCat(w.walker, x, z, heading),
  };
}

// What live's walker treats as solid that pack.js might not carry: the
// places' solids, trunks and stones and the home lantern, built as
// landscape.js builds them (with the boat afloat, as the joined frame has it).
// home: also the home lantern, which the joined frame does not draw yet.
export function liveSolids(seed, forestObstacles, { home = false } = {}) {
  const host = new THREE.Group();
  const places = createPlaces(host, seed, { milkwood: true });
  places.boatHull?.launch();
  const blockers = [...places.blockers];
  const trunks = [...places.obstacles.trunks];
  const domes = [...places.obstacles.domes];
  const layout = places.layout.map((p) => ({ id: p.id, x: p.x, z: p.z, r: p.r ?? 5 }));
  if (home) {
    const site = homeLanternSite({ ...forestObstacles, trunks: [...forestObstacles.trunks, ...trunks], blockers });
    const lantern = buildHomeLantern(site, {});
    trunks.push(...lantern.surfaces.trunks);
    blockers.push(...lantern.surfaces.solids);
    layout.push({ id: 'home-lantern', x: site.x, z: site.z, r: 1.5 });
  }
  places.dispose?.();
  return { blockers, trunks, domes, layout, waters: places.obstacles.waters ?? [] };
}

// One drive: from (x, z) facing `heading`, the input held for `seconds`.
export function drive(J, truth, { x, z, heading, seconds = 4, hz = 30, run = false, side = 0, jumpAt = -1, label = '' }) {
  const { walker, step } = J;
  J.place(x, z, heading);
  const cat = walker.cat;
  const dt = 1 / hz;
  const frames = Math.round(seconds * hz);
  const path = [];
  let depth = 0, trunk = 0, flips = 0, hops = 0, ystep = 0, wasAir = false, what = null;
  let prevH = cat.heading, prevY = cat.y;
  for (let f = 0; f < frames; f++) {
    const jump = f === jumpAt;
    step(dt, { move: [side, 1], run, jump });
    path.push([cat.x, cat.y, cat.z]);
    if (f > 2) {
      const dh = Math.abs(Math.atan2(Math.sin(cat.heading - prevH), Math.cos(cat.heading - prevH)));
      if (dh > Math.PI / 3) flips++;
      if (cat.water <= 0 && !walker.ride?.aboard) ystep = Math.max(ystep, Math.abs(cat.y - prevY));
    }
    const air = cat.air > 0;
    if (air && !wasAir && Math.abs(f - jumpAt) > 3 && cat.water <= 0) hops++;
    wasAir = air;
    prevH = cat.heading; prevY = cat.y;
    for (const q of truth.blockers) {
      if (q.body === false || q.live === false) continue;
      const reach = (q.r ?? 3) + 1;
      if (Math.abs((q.x ?? cat.x) - cat.x) > reach || Math.abs((q.z ?? cat.z) - cat.z) > reach) continue;
      const d = primitiveDistance(q, cat.x, cat.y + BODY, cat.z);
      if (-d > depth) { depth = -d; what = q.k ?? 'solid'; }
    }
    for (const t of truth.trunks) {
      if (Math.abs(t.x - cat.x) > t.r + 0.3 || Math.abs(t.z - cat.z) > t.r + 0.3) continue;
      // (Over 1.2 m up the cat is in the crown, on branches the trunk record does not describe.)
      if (cat.y > (t.top ?? groundHeight(t.x, t.z) + 1.2)) continue;
      const d = t.r - Math.hypot(t.x - cat.x, t.z - cat.z);
      if (d > trunk) trunk = d;
    }
  }
  // Jitter over the last second: how much the cat moved to get nowhere.
  const tail = path.slice(-hz);
  let len = 0;
  for (let i = 1; i < tail.length; i++) len += Math.hypot(tail[i][0] - tail[i - 1][0], tail[i][2] - tail[i - 1][2]);
  const net = Math.hypot(tail.at(-1)[0] - tail[0][0], tail.at(-1)[2] - tail[0][2]);
  const r3 = (v) => Math.round(v * 1000) / 1000;
  return { label, x: r3(x), z: r3(z), heading: r3(heading), run, depth: r3(depth), what, trunk: r3(trunk), jitter: r3(len - net), net: r3(net), flips, hops, ystep: r3(ystep), end: [r3(cat.x), r3(cat.y), r3(cat.z)], path };
}

// Targets: every live solid's centre, every trunk, the boat, the tightest
// gaps between trunks and between stones.
export function targets(J, truth) {
  const out = [];
  for (const p of truth.layout) out.push({ kind: 'landmark', id: p.id, x: p.x, z: p.z, r: Math.min(p.r, 4) });
  const seen = new Set();
  for (const q of truth.blockers) {
    if (q.body === false || !Number.isFinite(q.x)) continue;
    const key = `${Math.round(q.x * 2)},${Math.round(q.z * 2)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind: `solid:${q.k ?? '?'}`, x: q.x, z: q.z, r: Math.min(q.r ?? 0.5, 3) });
  }
  const trunks = [...J.obstacles.trunks, ...truth.trunks].filter((t) => t.r > 0.06 && shoreDistance(t.x, t.z) > 0);
  // Narrow gaps: pairs of trunks (or trunk and stone) 0.25-0.6 m apart.
  const gaps = [];
  for (let i = 0; i < trunks.length; i++) for (let j = i + 1; j < trunks.length; j++) {
    const a = trunks[i], b = trunks[j];
    const gap = Math.hypot(a.x - b.x, a.z - b.z) - a.r - b.r;
    if (gap > 0.2 && gap < 0.6) gaps.push({ kind: 'trunk-gap', x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, r: 0, gap, axis: Math.atan2(b.x - a.x, b.z - a.z) });
  }
  const domes = J.obstacles.domes.filter((d) => !d.gradient && !d.bridge && d.r > 0.3);
  for (let i = 0; i < domes.length && gaps.length < 400; i++) for (let j = i + 1; j < domes.length; j++) {
    const a = domes[i], b = domes[j];
    const gap = Math.hypot(a.x - b.x, a.z - b.z) - a.r - b.r;
    if (gap > -0.1 && gap < 0.35 && shoreDistance((a.x + b.x) / 2, (a.z + b.z) / 2) > -1) gaps.push({ kind: 'rock-gap', x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, r: 0, gap, axis: Math.atan2(b.x - a.x, b.z - a.z) });
  }
  gaps.sort((a, b) => a.gap - b.gap);
  out.push(...gaps.filter((_, i) => i % Math.max(1, Math.floor(gaps.length / 24)) === 0).slice(0, 24));
  // A sample of single trunks.
  const big = trunks.filter((t) => t.r > 0.12).sort((a, b) => b.r - a.r);
  out.push(...big.filter((_, i) => i % Math.max(1, Math.floor(big.length / 12)) === 0).slice(0, 12).map((t) => ({ kind: 'trunk', x: t.x, z: t.z, r: t.r })));
  if (J.boatLife?.pose) { const s = J.boatLife.pose; out.push({ kind: 'boat', x: s.x, z: s.z, r: 1.2 }); }
  return out;
}

// Runs at a target: from 8 bearings (gaps: along their crossing, both ways
// and slanted), walking and running; bearing points where the cat starts.
export function approach(J, truth, t, { bearings = 8, hz = 30 } = {}) {
  const runs = [];
  const starts = [];
  if (t.axis !== undefined) {
    for (const off of [Math.PI / 2, -Math.PI / 2, Math.PI / 2 + 0.4, -Math.PI / 2 - 0.4]) starts.push(t.axis + off);
  } else for (let k = 0; k < bearings; k++) starts.push((k / bearings) * Math.PI * 2);
  for (const b of starts) {
    const d = t.r + 1.6;
    const x = t.x + Math.sin(b) * d, z = t.z + Math.cos(b) * d;
    if (shoreDistance(x, z) < -SWIM_LIMIT + 2) continue;
    const heading = Math.atan2(t.x - x, t.z - z);
    for (const run of [false, true]) runs.push(drive(J, truth, { x, z, heading, run, hz, seconds: run ? 2.5 : 4, label: `${t.kind}${t.id ? ':' + t.id : ''}` }));
  }
  return runs;
}

export { groundHeight };

// ---------------------------------------------------------------------------
// The follow camera. Per frame of a drive: how far the lens is from the
// nearest plant crown (obstacles.canopies, as the walker's crown rule reads
// them; negative inside), the lens over the ground under it, and the share
// of a 9 x 7 fan of view rays (58° high, 16:10) that meet the ground within
// 25 m (how much of the picture is ground, without a graphics chip).
const FOV = (2 * Math.atan(0.5 / 0.9));
export function cameraFrame(J, cam) {
  const fwdA = cam.azimuth + Math.PI / 4;
  let crown = Infinity;
  for (const c of J.obstacles.canopies ?? []) {
    if (Math.abs(c.x - cam.x) > c.r + 2 || Math.abs(c.z - cam.z) > c.r + 2) continue;
    crown = Math.min(crown, Math.hypot(c.x - cam.x, c.y - cam.y, c.z - cam.z) - c.r * 0.8);
  }
  let ground = 0, n = 0;
  const half = FOV / 2, aspect = 1.6;
  for (let j = 0; j < 7; j++) for (let i = 0; i < 9; i++) {
    const v = (j / 6 - 0.5) * 2 * Math.tan(half), u = (i / 8 - 0.5) * 2 * Math.tan(half) * aspect;
    const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
    // camera basis: forward (pitched), right, up
    const f = [Math.sin(fwdA) * cp, sp, Math.cos(fwdA) * cp];
    const r = [Math.cos(fwdA), 0, -Math.sin(fwdA)];
    const up = [-Math.sin(fwdA) * sp, cp, -Math.cos(fwdA) * sp];
    const d = [f[0] + r[0] * u + up[0] * -v, f[1] + up[1] * -v, f[2] + r[2] * u + up[2] * -v];
    const l = Math.hypot(...d);
    n++;
    for (let t = 0.3; t < 25; t += 0.25 + t * 0.05) {
      const x = cam.x + d[0] / l * t, y = cam.y + d[1] / l * t, z = cam.z + d[2] / l * t;
      if (y < Math.max(groundHeight(x, z), shoreDistance(x, z) < 0 ? 0 : -Infinity)) { ground++; break; }
    }
  }
  return { crown, overGround: cam.y - groundHeight(cam.x, cam.z), groundShare: ground / n };
}

// A camera drive: the cat walks (or runs) for `seconds`, the player turning
// the view by `orbit` rad/s; per frame cameraFrame plus the lens's jump.
export function cameraDrive(J, { x, z, heading, seconds = 5, hz = 30, run = false, orbit = 0, label = '' }) {
  const { walker, step } = J;
  J.place(x, z, heading);
  for (let f = 0; f < 10; f++) step(1 / hz, { move: [0, 0], run: false, jump: false });
  const cat = walker.cat, cam = walker.camera;
  let prev = null, prevCat = null;
  const rows = [];
  for (let f = 0; f < Math.round(seconds * hz); f++) {
    if (orbit) walker.orbit(orbit / hz, 0);
    step(1 / hz, { move: [0, 1], run, jump: false });
    const m = cameraFrame(J, cam);
    const jump = prev ? Math.hypot(cam.x - prev[0], cam.y - prev[1], cam.z - prev[2]) - Math.hypot(cat.x - prevCat[0], cat.y - prevCat[1], cat.z - prevCat[2]) : 0;
    const slope = (groundHeight(cat.x + Math.sin(cat.heading) * 1.5, cat.z + Math.cos(cat.heading) * 1.5) - groundHeight(cat.x, cat.z)) / 1.5;
    rows.push({ ...m, jump, pitch: cam.pitch, slope, catY: cat.y, eyeOverCat: cam.y - cat.y, dist: Math.hypot(cam.x - cat.x, cam.z - cat.z) });
    prev = [cam.x, cam.y, cam.z]; prevCat = [cat.x, cat.y, cat.z];
  }
  const r3 = (v) => Math.round(v * 1000) / 1000;
  const min = (k) => r3(Math.min(...rows.map((r) => r[k])));
  const mean = (k) => r3(rows.reduce((s, r) => s + r[k], 0) / rows.length);
  return {
    label, x: r3(x), z: r3(z), heading: r3(heading), run, orbit,
    inCrown: rows.filter((r) => r.crown < 0).length, nearCrown: rows.filter((r) => r.crown < 0.25).length,
    pops: rows.filter((r) => r.jump > 0.12).length, maxJump: r3(Math.max(...rows.map((r) => r.jump))),
    minOverGround: min('overGround'), meanGround: mean('groundShare'), maxGround: r3(Math.max(...rows.map((r) => r.groundShare))), meanSlope: mean('slope'), meanPitch: mean('pitch'), meanEyeOverCat: mean('eyeOverCat'),
    rows,
  };
}

// Where to film the camera: through low crowns (shrubs), under trees, and
// straight down and up the steepest ground.
export function cameraTargets(J, { shrubs = 10, trees = 6, slopes = 8 } = {}) {
  const can = (J.obstacles.canopies ?? []).filter((c) => shoreDistance(c.x, c.z) > 2);
  const low = can.filter((c) => c.y - groundHeight(c.x, c.z) < 1.2 && c.r > 0.5);
  const high = can.filter((c) => c.y - groundHeight(c.x, c.z) > 2);
  const pick = (list, n) => list.filter((_, i) => i % Math.max(1, Math.floor(list.length / n)) === 0).slice(0, n);
  const out = [];
  for (const c of pick(low, shrubs)) out.push({ kind: 'shrub', x: c.x, z: c.z });
  for (const c of pick(high, trees)) out.push({ kind: 'tree', x: c.x, z: c.z });
  // Steepest: sample the island, keep the steepest well apart.
  const steep = [];
  for (let x = -60; x < 200; x += 3) for (let z = -40; z < 200; z += 3) {
    if (shoreDistance(x, z) < 6) continue;
    const gx = (groundHeight(x + 1, z) - groundHeight(x - 1, z)) / 2, gz = (groundHeight(x, z + 1) - groundHeight(x, z - 1)) / 2;
    const g = Math.hypot(gx, gz);
    if (g > 0.3) steep.push({ x, z, g, down: Math.atan2(-gx, -gz) });
  }
  steep.sort((a, b) => b.g - a.g);
  const kept = [];
  for (const s of steep) { if (kept.length >= slopes) break; if (kept.every((k) => Math.hypot(k.x - s.x, k.z - s.z) > 15)) kept.push(s); }
  for (const s of kept) out.push({ kind: 'slope', x: s.x, z: s.z, down: s.down, grade: s.g });
  return out;
}
