// The follow camera's calm: what it does that nobody asked for.
//
// tests/qa-motion.js (cameraCensus) bounds jolts and clipping: speed,
// acceleration, jerk, inside a solid. A camera can pass all of those and
// still wander: zoom in and out as trees come and go, tilt up and down on a
// hill, hunt between two answers near a wall. This file measures that.
//
// Per frame it reads the lens against the cat's head (the point the boom
// pivots on): the distance D, the elevation e (rad above the head), the
// bearing b (round the cat), and the cat on screen (its height as a share
// of the frame's, and where it sits in it). Each change of ln D and e is
// split by cause, from the rig's own stages (walker.probe):
//   zoom     camera.distance: the player's wheel, a ceremony, the hand-back
//   breadth  the follow shot's breadth (FRAMING: run, rest, trees)
//   arm      the boom's length from the clearance solve (its share of the
//            framed distance)
//   tilt     the boom's rise over the player's elevation (e only): the
//            clearance solve and the slope
//   aim      camera.elevation: the player's drag, a ceremony, the hand-back
//   floor    the lens floor over the ground (rig.floor, softMax)
//   lens     the lens body sliding off solids and trunks (moveLens)
// Sum of the parts = the whole, exactly (logs for distance, angles for e).
// D and e are the lens against the pivot (the rig's own frame), so the
// cat's own bumps, steps and hops, which the pivot's spring smooths, are
// not camera motion; they are reported as `pivot` (the cat against the
// pivot) and not counted.
//
// What counts as unasked, on a trace where the player does not touch the
// camera (no drag, no wheel): all of it. A good follow camera on steady
// input holds its distance and tilt; what it must change for a hill or a
// wall it changes once, one way, slowly. So per trace:
//   zoom travel   Σ|Δ ln D| (×100: % of the distance moved, summed)
//   tilt travel   Σ|Δe| (degrees)
//   wander        travel beyond the net change (TV − |net|): there and back
//   reversals     direction changes of ln D (band 3%) and e (band 1°), with
//                 hysteresis: a turn counts once it has come back by the band
//   screen swing  in every 2 s window of steady input (same keys held, no
//                 player camera input), the range of the cat's height on
//                 screen over its mean; the worst window
// All per trace and per 10 s, at the census's frame rate.
import { ISLAND, HOME_START, islandPoint, shoreDistance, groundHeight } from '../src/terrain.js';
import { CAT_SCALE, STAND_HEIGHT, HEAD } from '../src/cat-rig.js';
import { STICK } from '../src/blockers.js';
import { CAMERA } from '../src/walker.js';
import { ceremonyFrames, SHOTS, placeGround } from '../src/journey.js';
import { KEEPSAKES } from '../src/magic.js';
import { COTTAGE } from '../src/place-layout.js';
import { stepWorld, placeCat } from './qa-world.js';
import { traces as censusTraces } from './qa-motion.js';

const PIVOT = 0.26 * CAT_SCALE;
// The cat from paws to ear tips (m), standing.
const CAT_TALL = (STAND_HEIGHT + HEAD[1] + 0.04) * CAT_SCALE;
// The game's vertical field of view (landscape.js): tan of half of it.
const TAN = 0.5 / 0.9;
export const CAUSES = ['zoom', 'breadth', 'arm', 'tilt', 'aim', 'floor', 'lens', 'pivot'];
// The causes counted as camera motion (all but the cat against the pivot).
export const OWN = CAUSES.filter((c) => c !== 'pivot');
const BAND = { d: 0.03, e: 0.0175, b: 0.035 };
const WINDOW = 2;

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const DEG = 180 / Math.PI;
const IDLE = { move: [0, 0], run: false, jump: false };
const walk = (extra = {}) => ({ move: [0, 1], run: false, jump: false, ...extra });

// Direction changes of a series with hysteresis `band`.
function reversals(series, band) {
  let n = 0, dir = 0, hi = series[0], lo = series[0];
  for (const v of series) {
    if (v > hi) hi = v;
    if (v < lo) lo = v;
    if (dir >= 0 && hi - v > band) { if (dir > 0) n++; dir = -1; lo = v; hi = v; }
    else if (dir <= 0 && v - lo > band) { if (dir < 0) n++; dir = 1; hi = v; lo = v; }
    else if (dir > 0) lo = Math.min(lo, v);
    else if (dir < 0) hi = Math.max(hi, v);
  }
  return n;
}
function travel(series) {
  let tv = 0;
  for (let i = 1; i < series.length; i++) tv += Math.abs(series[i] - series[i - 1]);
  return tv;
}

// ---------------------------------------------------------------------------
// The situations Sky named: hills (up, down, across, over a crest), plants
// and scattered trunks, every landmark from four sides, past it, stopping at
// it and leaving, round the cottage's corners and the lighthouse, stop and
// go, a ceremony and its hand-back. Placed from the built world, so every
// seed has its own.
export function calmTraces(world, { landmarks = true, ceremonies = true } = {}) {
  const { walker } = world;
  const list = [];
  const at = (x, z, heading) => () => placeCat(walker, x, z, heading);
  // Somewhere a cat can stand: not in a wall, not up on a roof.
  const standable = (x, z) => {
    const y = walker.surface(x, z);
    return walker.solids.distance(x, y + 0.3, z, 1) > 0.1 && y < groundHeight(x, z) + 1;
  };
  const places = world.places.layout;
  const site = world.home.site;
  const marks = [...places.map((p) => ({ id: p.id, x: p.x, z: p.z, r: p.r ?? 5, place: p })), { id: 'home-lantern', x: site.x, z: site.z, r: 1.5 }];
  const clearOfMarks = (x, z, pad) => marks.every((m) => Math.hypot(x - m.x, z - m.z) > m.r + pad);
  const trunks = world.obstacles.trunks;
  const trunkCount = (x, z, r, big = 0.06) => trunks.filter((t) => t.r > big && Math.abs(t.x - x) < r && Math.abs(t.z - z) < r && Math.hypot(t.x - x, t.z - z) < r).length;

  // Hills: the steepest open ground, and the summit.
  let steep = null, summit = null;
  for (let x = ISLAND.x - 90; x < ISLAND.x + 90; x += 2.5)
    for (let z = ISLAND.z - 90; z < ISLAND.z + 90; z += 2.5) {
      if (shoreDistance(x, z) < 14 || !clearOfMarks(x, z, 10)) continue;
      const gx = (groundHeight(x + 1, z) - groundHeight(x - 1, z)) / 2, gz = (groundHeight(x, z + 1) - groundHeight(x, z - 1)) / 2;
      const g = Math.hypot(gx, gz);
      const h = groundHeight(x, z);
      if (!summit || h > summit.h) summit = { x, z, h };
      // (Steep, and sparse enough that it is the hill that is measured.)
      const score = g - 0.02 * trunkCount(x, z, 6);
      if (!steep || score > steep.score) steep = { x, z, g, score, ux: gx / g, uz: gz / g };
    }
  if (steep) {
    const { x, z, ux, uz } = steep;
    const up = Math.atan2(ux, uz);
    list.push({ id: 'hill-up', group: 'hill', start: at(x - ux * 8, z - uz * 8, up), seconds: 14, input: () => walk() });
    list.push({ id: 'hill-up-run', group: 'hill', start: at(x - ux * 14, z - uz * 14, up), seconds: 9, input: () => walk({ run: true }) });
    list.push({ id: 'hill-down', group: 'hill', start: at(x + ux * 8, z + uz * 8, up + Math.PI), seconds: 14, input: () => walk() });
    list.push({ id: 'hill-across', group: 'hill', start: at(x + uz * 7, z - ux * 7, up + Math.PI / 2), seconds: 14, input: () => walk() });
    list.push({ id: 'hill-across-back', group: 'hill', start: at(x - uz * 7, z + ux * 7, up - Math.PI / 2), seconds: 14, input: () => walk() });
    list.push({ id: 'hill-stop-go', group: 'stopgo', start: at(x - ux * 8, z - uz * 8, up), seconds: 14, input: (t) => (t % 3 < 1.5 ? walk() : IDLE) });
  }
  if (summit) {
    const u = Math.atan2(summit.x - ISLAND.x, summit.z - ISLAND.z);
    for (const [k, a] of [['out', u], ['across', u + Math.PI / 2]])
      list.push({ id: `crest-${k}`, group: 'hill', start: at(summit.x - Math.sin(a) * 12, summit.z - Math.cos(a) * 12, a), seconds: 24, input: () => walk() });
  }
  // A long walk over the island: home beach to the far side.
  {
    const h = Math.atan2(ISLAND.x - HOME_START.x, ISLAND.z - HOME_START.z);
    list.push({ id: 'cross-island', group: 'hill', start: at(HOME_START.x, HOME_START.z, h), seconds: 40, input: () => walk() });
  }

  // Runs (Sky: "when you're running it zooms in / changes to overhead before
  // backing off"): 8 s and more at a run, no camera input, up, down and
  // along the hill, through scattered trunks, past the biggest boulder on
  // land, along the beach past the rocks by the sea, and from a standing
  // start into a run.
  if (steep) {
    const { x, z, ux, uz } = steep;
    const up = Math.atan2(ux, uz);
    list.push({ id: 'run-up', group: 'run', start: at(x - ux * 16, z - uz * 16, up), seconds: 9, input: () => walk({ run: true }) });
    list.push({ id: 'run-down', group: 'run', start: at(x + ux * 16, z + uz * 16, up + Math.PI), seconds: 9, input: () => walk({ run: true }) });
    list.push({ id: 'run-contour', group: 'run', start: at(x + uz * 14, z - ux * 14, up + Math.PI / 2), seconds: 9, input: () => walk({ run: true }) });
    list.push({ id: 'run-from-standing', group: 'run', start: at(x - ux * 14, z - uz * 14, up), seconds: 10, input: (t) => (t < 1.5 ? IDLE : walk({ run: true })) });
  }
  {
    const near = trunks.filter((t) => t.r > 0.08 && shoreDistance(t.x, t.z) > 10 && clearOfMarks(t.x, t.z, 8));
    let best = null;
    for (let k = 0; k < near.length; k += Math.max(1, Math.floor(near.length / 300))) {
      const t = near[k];
      const n = trunkCount(t.x, t.z, 10, 0.08);
      if (n >= 4 && n <= 10 && (!best || Math.abs(n - 7) < Math.abs(best.n - 7))) best = { t, n };
    }
    if (best) {
      const h = Math.atan2(best.t.x - ISLAND.x, best.t.z - ISLAND.z) + 1.9;
      list.push({ id: 'run-trunks', group: 'run', start: at(best.t.x - Math.sin(h) * 14, best.t.z - Math.cos(h) * 14, h), seconds: 9, input: () => walk({ run: true }) });
    }
  }
  {
    const rocks = [...world.forest.rocks];
    const land = rocks.filter((r) => shoreDistance(r.position.x, r.position.z) > 4 && clearOfMarks(r.position.x, r.position.z, 6)).sort((a, b) => b.scale.x - a.scale.x)[0];
    if (land) {
      const p = land.position, h = Math.atan2(p.x - ISLAND.x, p.z - ISLAND.z) + Math.PI / 2, off = land.scale.x + 0.8;
      const ox = Math.sin(h + Math.PI / 2) * off, oz = Math.cos(h + Math.PI / 2) * off;
      list.push({ id: 'run-boulder', group: 'run', start: at(p.x + ox - Math.sin(h) * 14, p.z + oz - Math.cos(h) * 14, h), seconds: 9, input: () => walk({ run: true }) });
    }
    // Along the beach, a couple of metres up from the water, past the most
    // rocks by the sea within 30 m of the home beach's side of the island.
    let beach = null;
    for (let k = 0; k < 72; k++) {
      const th = (k / 72) * Math.PI * 2;
      const p = islandPoint(th, 2.5);
      if (!clearOfMarks(p.x, p.z, 4)) continue;
      const n = rocks.filter((r) => Math.hypot(r.position.x - p.x, r.position.z - p.z) < 12 && shoreDistance(r.position.x, r.position.z) > -2 && shoreDistance(r.position.x, r.position.z) < 6).length;
      if (!beach || n > beach.n) beach = { th, n };
    }
    if (beach) {
      const a = islandPoint(beach.th - 0.12, 2.5), b = islandPoint(beach.th - 0.1, 2.5);
      list.push({ id: 'run-beach-rocks', group: 'run', start: at(a.x, a.z, Math.atan2(b.x - a.x, b.z - a.z)), seconds: 10, input: () => walk({ run: true }) });
    }
  }

  // Plants and trunks: a sparse stand (a few trunks within 8 m) and the
  // densest thin stems (scrub: sticks the boom passes).
  let sparse = null, scrub = null;
  for (let k = 0; k < trunks.length; k += Math.max(1, Math.floor(trunks.length / 400))) {
    const t = trunks[k];
    if (shoreDistance(t.x, t.z) < 8 || !clearOfMarks(t.x, t.z, 6)) continue;
    const n = trunkCount(t.x, t.z, 8, 0.08);
    if (n >= 3 && n <= 7 && (!sparse || Math.abs(n - 5) < Math.abs(sparse.n - 5))) sparse = { t, n };
    const s = trunks.filter((o) => 2 * o.r < STICK && Math.abs(o.x - t.x) < 4 && Math.abs(o.z - t.z) < 4).length;
    if (!scrub || s > scrub.n) scrub = { t, n: s };
  }
  for (const [id, f] of [['scattered-trunks', sparse], ['scrub', scrub]]) {
    if (!f) continue;
    const h = Math.atan2(f.t.x - ISLAND.x, f.t.z - ISLAND.z) + 2.2;
    const x0 = f.t.x - Math.sin(h) * 9, z0 = f.t.z - Math.cos(h) * 9;
    list.push({ id, group: 'plants', start: at(x0, z0, h), seconds: 18, input: () => walk() });
    list.push({ id: `${id}-run`, group: 'plants', start: at(x0, z0, h), seconds: 8, input: () => walk({ run: true }) });
    list.push({ id: `${id}-stop-go`, group: 'stopgo', start: at(x0, z0, h), seconds: 14, input: (t) => (t % 2.4 < 1.2 ? walk() : IDLE) });
  }

  // Landmarks: up to each from four sides (walk in, stop at it, turn and
  // leave), and past it on two lines.
  if (landmarks)
    for (const m of marks) {
      const r = m.id === 'home-lantern' ? 1.2 : Math.min(m.r * 0.5, 4);
      const out = Math.atan2(m.x - ISLAND.x, m.z - ISLAND.z);
      for (let k = 0; k < 4; k++) {
        const a = out + (k * Math.PI) / 2;
        const sx = m.x + Math.sin(a) * (r + 9), sz = m.z + Math.cos(a) * (r + 9);
        if (shoreDistance(sx, sz) < -1 || !standable(sx, sz)) continue;
        list.push({ id: `to-${m.id}-${k}`, group: 'landmark', start: at(sx, sz, a + Math.PI), seconds: 17, input: (t) => (t < 10 ? walk() : t < 13 ? IDLE : { move: [0, -1], run: false, jump: false }) });
      }
      for (const s of [1, -1]) {
        const a = out + Math.PI / 2;
        const off = r + 1.2;
        const ox = Math.sin(a + Math.PI / 2) * off * s, oz = Math.cos(a + Math.PI / 2) * off * s;
        const sx = m.x + ox + Math.sin(a) * (r + 9), sz = m.z + oz + Math.cos(a) * (r + 9);
        if (shoreDistance(sx, sz) < -1 || !standable(sx, sz)) continue;
        list.push({ id: `past-${m.id}-${s > 0 ? 'l' : 'r'}`, group: 'landmark', start: at(sx, sz, a + Math.PI), seconds: 18, input: () => walk() });
      }
    }

  // The cottage: each corner met on the diagonal, the long walls grazed,
  // and once round; and tight round the lighthouse's tower.
  const light = places.find((p) => p.id === 'lighthouse');
  if (light && Number.isFinite(light.facing)) {
    const f = light.facing, side = light.side ?? 1;
    const fx = Math.sin(f), fz = Math.cos(f), rx = Math.cos(f), rz = -Math.sin(f);
    const pt = (u, v) => ({ x: light.x + u * fx + v * rx, z: light.z + u * fz + v * rz });
    const cu = COTTAGE.u, cv = side * COTTAGE.v, du = 2.2 + 0.1, dv = 3.6 + 0.1;
    const centre = pt(cu, cv);
    for (const [i, [su, sv]] of [[1, 1], [1, -1], [-1, 1], [-1, -1]].entries()) {
      const c = pt(cu + su * du, cv + sv * dv);
      const a = Math.atan2(c.x - centre.x, c.z - centre.z);
      const sx = c.x + Math.sin(a) * 6, sz = c.z + Math.cos(a) * 6;
      if (!standable(sx, sz)) continue;
      list.push({ id: `cottage-corner-${i}`, group: 'corner', start: at(sx, sz, a + Math.PI), seconds: 10, input: (t) => (t < 7 ? walk() : { move: [0, -1], run: false, jump: false }) });
    }
    for (const sv of [1, -1]) {
      // Along the long wall (u = front or back face), 0.35 m out from it.
      const a0 = pt(cu + du + 0.35, cv - sv * (dv + 5)), a1 = pt(cu + du + 0.35, cv + sv * (dv + 5));
      const h = Math.atan2(a1.x - a0.x, a1.z - a0.z);
      if (!standable(a0.x, a0.z)) continue;
      list.push({ id: `cottage-wall-${sv > 0 ? 'a' : 'b'}`, group: 'corner', start: at(a0.x, a0.z, h), seconds: 13, input: () => walk() });
    }
    const ring = pt(cu, cv + side * (dv + 1.6));
    list.push({ id: 'round-cottage', group: 'corner', start: at(ring.x, ring.z, Math.atan2(fx, fz)), seconds: 20, input: () => ({ move: [-0.45 * side, 1], run: false, jump: false }) });
    const tower = pt(1.8, -side * 4.2);
    list.push({ id: 'round-tower', group: 'corner', start: at(tower.x, tower.z, Math.atan2(-fx, -fz)), seconds: 16, input: () => ({ move: [0.4 * side, 1], run: false, jump: false }) });
  }

  // A ceremony at each keepsake's place: the cat comes up to it and the
  // journey's own shot plays (the dive, the wide, back home, hand-back),
  // then it walks on; and again with the player walking off at the release.
  if (ceremonies)
    for (const p of places) {
      const gift = KEEPSAKES[p.id];
      if (!gift) continue;
      for (const early of [false, true]) {
        const out = Math.atan2(p.x - ISLAND.x, p.z - ISLAND.z) + Math.PI;
        const d = Math.min(p.r ?? 5, 6) + 2;
        const sx = p.x + Math.sin(out) * d, sz = p.z + Math.cos(out) * d;
        const play = ceremonyPlayer(world, p, gift, early);
        list.push({ id: `ceremony-${p.id}${early ? '-early' : ''}`, group: 'ceremony', ceremony: play, start: () => { placeCat(walker, sx, sz, out + Math.PI); play.reset(); }, seconds: 16, input: (t) => play.input(t), each: (t, dt) => play.step(t, dt) });
      }
    }
  return list;
}

// The journey's ceremony camera (journey.js camStart, camAim, camEnd and
// stage's timing), driven from the trace's clock: the dive for 2 s, the
// wake, the wide shot to camHome, home until `end`, the hand-back; with
// `early`, the player walks off at the release and takes it back then.
function ceremonyPlayer(world, place, gift, early) {
  const { walker } = world;
  const shot = SHOTS[gift] ?? SHOTS.default;
  const WAKE = { release: 4, camHome: 5, end: 6.5 };
  const start = 1, gone = 3;
  const cam = { yaw: 0, elevation: 0, distance: 0, home: null, free: false };
  let frames = null, yaw0 = 0, ended = false, endedAt = Infinity;
  const walkOff = () => early && !ended ? false : true;
  const play = {
    reset() { cam.free = false; frames = null; ended = false; endedAt = Infinity; },
    get endedAt() { return endedAt; },
    input(t) {
      const g = t - gone;
      if (early && g >= WAKE.release) return walk();
      if (!early && ended && t > endedAt + 1) return walk();
      return IDLE;
    },
    step(t, dt) {
      const c = walker.camera, cat = walker.cat;
      if (t >= start && !cam.free && !ended) {
        yaw0 = Math.atan2(place.x - cat.x, place.z - cat.z);
        frames = ceremonyFrames(walker, { place, gift, ground: placeGround(place, walker.surface), shot, yaw: yaw0, crown: world.places.crown, canopies: world.obstacles.canopies ?? [], fov: 2 * Math.atan(TAN) });
        cam.home = { yaw: c.yaw, elevation: c.elevation, distance: c.distance };
        cam.yaw = c.yaw; cam.elevation = c.elevation; cam.distance = c.distance;
        walker.freeCamera(true);
        cam.free = true;
      }
      if (!cam.free) return;
      const g = t - gone;
      const end = () => { walker.lookAt(null); cam.free = false; walker.freeCamera(false); walker.settleTo(cam.home); ended = true; endedAt = t; };
      if (early && g >= WAKE.release) return end();
      if (g > (shot.end ?? WAKE.end)) return end();
      const aimTo = (yaw, elevation, distance, rate) => {
        const k = 1 - Math.exp(-dt * rate), limit = 1.05 * dt;
        const dy = Math.max(-limit, Math.min(limit, wrap(yaw - cam.yaw) * k));
        const de = Math.max(-0.55 * dt, Math.min(0.55 * dt, (elevation - cam.elevation) * k));
        const target = cam.distance + Math.max(-3.2 * dt, Math.min(3.2 * dt, (distance - cam.distance) * k));
        walker.orbit(dy, de);
        walker.zoom(target / cam.distance);
        cam.yaw += dy; cam.elevation += de; cam.distance = target;
      };
      if (g < (shot.camHome ?? WAKE.camHome)) {
        const f = g < 0 ? frames.dive : frames.wide;
        aimTo(yaw0 + (f.yaw - yaw0), f.elevation, f.distance, g < 0 ? 1.6 : shot.follow ? 0.9 : 0.45);
        walker.lookAt(f.look, 1);
      } else {
        aimTo(cam.home.yaw, cam.home.elevation, cam.home.distance, 1.8);
        walker.lookAt(null);
      }
    },
  };
  void walkOff;
  return play;
}

// ---------------------------------------------------------------------------
// One trace, measured. Returns the per-frame log and its summary.
export function measureTrace(world, trace, { hz = 60, keepLog = false } = {}) {
  const dt = 1 / hz;
  const { walker } = world;
  const cam = walker.camera, cat = walker.cat;
  const P = walker.probe;
  // Each trace from the player's own boom (a zoom or a ceremony before it
  // does not carry over).
  if (P.state().free) walker.freeCamera(false);
  walker.settleTo(null);
  walker.lookAt(null);
  trace.start();
  cam.distance = CAMERA.distance;
  cam.elevation = CAMERA.elevation;
  cam.targetY = cat.y;
  for (let f = 0; f < Math.round(hz * 0.5); f++) stepWorld(world, dt, IDLE);
  const frames = Math.round(trace.seconds * hz);
  const log = { t: [], key: [], player: [], free: [], lnD: [], e: [], b: [], yaw: [], h: [], sy: [], sx: [], parts: Object.fromEntries(CAUSES.map((c) => [c, []])) };
  let inside = 0, nearer = 0, lifted = 0;
  let player = false;
  // Player camera input this frame (a drag or a wheel from the trace).
  const orbit0 = walker.orbit, zoom0 = walker.zoom;
  const isCeremony = Boolean(trace.ceremony);
  if (!isCeremony) {
    walker.orbit = (...a) => { player = true; return orbit0(...a); };
    walker.zoom = (...a) => { player = true; return zoom0(...a); };
  }
  try {
    for (let f = 0; f < frames; f++) {
      const t = f * dt;
      player = false;
      trace.each?.(t, dt, f, hz);
      const input = trace.input(t, f, hz);
      stepWorld(world, dt, input);
      const r = P.rig, a = r.at;
      const hx = cat.x, hy = cat.y + PIVOT, hz_ = cat.z;
      // The lens against the rig's pivot T (the cat's head, followed on a
      // spring): the camera's own motion. (The cat's own bumps and hops
      // against T are the `pivot` row, reported, not counted as unasked.)
      const dist = (x, y, z, ox = a.tx, oy = a.ty, oz = a.tz) => Math.max(1e-4, Math.hypot(x - ox, y - oy, z - oz));
      const elev = (x, y, z, ox = a.tx, oy = a.ty, oz = a.tz) => Math.asin(Math.max(-1, Math.min(1, (y - oy) / dist(x, y, z, ox, oy, oz))));
      const dB = dist(a.bx, a.by, a.bz), dF = dist(a.bx, a.fy, a.bz), dL = dist(cam.x, cam.y, cam.z);
      const eB = elev(a.bx, a.by, a.bz), eF = elev(a.bx, a.fy, a.bz), eL = elev(cam.x, cam.y, cam.z);
      const D = dL, e = eL;
      // How much nearer than the player's (framed) distance, and how far
      // above their elevation, the lens is (the run bound).
      if (!player) { nearer = Math.max(nearer, 1 - dL / (cam.distance * r.frame.x)); lifted = Math.max(lifted, (eL - cam.elevation) * DEG); }
      const Dh = dist(cam.x, cam.y, cam.z, hx, hy, hz_), eh = elev(cam.x, cam.y, cam.z, hx, hy, hz_);
      const p = log.parts;
      p.zoom.push(Math.log(cam.distance));
      p.breadth.push(Math.log(r.frame.x));
      // (The boom's own length and tilt from the geometry: whatever the rig's
      // solve made of them, the share of the framed distance and the rise
      // over the player's elevation.)
      p.arm.push(Math.log(dB / (cam.distance * r.frame.x)));
      p.tilt.push(eB - cam.elevation);
      p.aim.push(cam.elevation);
      p.floor.push([Math.log(dF / dB), eF - eB]);
      p.lens.push([Math.log(dL / dF), eL - eF]);
      p.pivot.push([Math.log(Dh / dL), eh - eL]);
      log.t.push(t);
      log.key.push(`${input.move[0]},${input.move[1]},${input.run ? 1 : 0},${input.jump ? 1 : 0}`);
      log.player.push(player);
      log.free.push(Boolean(P.state().free || P.state().homing));
      log.lnD.push(Math.log(D));
      log.e.push(e);
      log.b.push(Math.atan2(a.tx - cam.x, a.tz - cam.z));
      log.yaw.push(cam.yaw);
      // The cat on screen: its paws and ear tips through the view's basis.
      const A = cam.azimuth + Math.PI / 4, Pp = cam.pitch;
      const fx = Math.sin(A) * Math.cos(Pp), fy = Math.sin(Pp), fz = Math.cos(A) * Math.cos(Pp);
      const ux = -Math.sin(Pp) * Math.sin(A), uy = Math.cos(Pp), uz = -Math.sin(Pp) * Math.cos(A);
      const rx = Math.cos(A), rz = -Math.sin(A);
      const ndc = (x, y, z) => {
        const qx = x - cam.x, qy = y - cam.y, qz = z - cam.z;
        const depth = qx * fx + qy * fy + qz * fz;
        // (A cat at or behind the lens fills the frame: capped.)
        const k = 1 / Math.max(depth, 0.05) / TAN;
        return [(qx * rx + qz * rz) * k, (qx * ux + qy * uy + qz * uz) * k];
      };
      const feet = ndc(cat.x, cat.y, cat.z), top = ndc(cat.x, cat.y + CAT_TALL, cat.z);
      log.h.push(Math.min(1, (top[1] - feet[1]) / 2));
      log.sy.push((top[1] + feet[1]) / 2);
      log.sx.push((top[0] + feet[0]) / 2);
      if (walker.solids.distance(cam.x, cam.y, cam.z, 1) < -0.02 || cam.y < groundHeight(cam.x, cam.z) + 0.02) inside++;
    }
  } finally {
    walker.orbit = orbit0;
    walker.zoom = zoom0;
  }
  const row = summarise(trace, log, hz);
  row.inside = inside;
  row.nearer = +(100 * nearer).toFixed(0);
  row.lifted = +lifted.toFixed(1);
  return keepLog ? { row, log } : { row };
}

// The summary: travel, wander and reversals of distance, elevation and
// bearing; the parts' travel by cause; the worst 2 s screen swing.
export function summarise(trace, log, hz) {
  const n = log.t.length;
  const secs = n / hz;
  const per10 = 10 / Math.max(secs, 1e-6);
  // Frames the measure counts: no player camera input, and (a ceremony) only
  // once it has handed the camera back and the boom is the follow's again.
  const counted = [];
  let from = 0;
  if (trace.ceremony) {
    const end = trace.ceremony.endedAt;
    from = Number.isFinite(end) ? Math.min(n, Math.round(end * hz)) : n;
  }
  for (let i = from; i < n; i++) if (!log.player[i]) counted.push(i);
  const pick = (s) => counted.map((i) => s[i]);
  const tvOf = (s) => {
    let tv = 0;
    for (let k = 1; k < counted.length; k++) if (counted[k] === counted[k - 1] + 1) tv += Math.abs(s[counted[k]] - s[counted[k - 1]]);
    return tv;
  };
  const d = pick(log.lnD), e = pick(log.e);
  const yawUn = [];
  { let acc = 0; for (let k = 0; k < counted.length; k++) { if (k) acc += wrap(log.b[counted[k]] - log.b[counted[k - 1]]); yawUn.push(acc); } }
  const net = (s) => (s.length ? Math.abs(s.at(-1) - s[0]) : 0);
  const zoomTV = tvOf(log.lnD), tiltTV = tvOf(log.e);
  const causes = {};
  for (const c of CAUSES) {
    const s = log.parts[c];
    const scalar = Array.isArray(s[0]);
    causes[c] = {
      d: c === 'tilt' || c === 'aim' ? 0 : tvOf(scalar ? s.map((v) => v[0]) : s),
      e: c === 'zoom' || c === 'breadth' || c === 'arm' ? 0 : tvOf(scalar ? s.map((v) => v[1]) : s),
    };
  }
  // Screen swing over 2 s windows of steady input (stride 0.25 s).
  const W = Math.round(WINDOW * hz), stride = Math.max(1, Math.round(hz / 4));
  let worstH = 0, worstAt = null, worstY = 0, windows = 0;
  for (let s = from; s + W <= n; s += stride) {
    let steady = true;
    for (let i = s + 1; i < s + W && steady; i++) if (log.key[i] !== log.key[s] || log.player[i] || log.player[s]) steady = false;
    if (!steady) continue;
    windows++;
    let lo = Infinity, hi = -Infinity, sum = 0, ylo = Infinity, yhi = -Infinity;
    for (let i = s; i < s + W; i++) {
      const h = log.h[i];
      lo = Math.min(lo, h); hi = Math.max(hi, h); sum += h;
      ylo = Math.min(ylo, log.sy[i]); yhi = Math.max(yhi, log.sy[i]);
    }
    const swing = (hi - lo) / (sum / W);
    if (swing > worstH) { worstH = swing; worstAt = +log.t[s].toFixed(2); }
    worstY = Math.max(worstY, (yhi - ylo) / 2);
  }
  const hs = log.h.slice(from).filter((v) => Number.isFinite(v)).sort((p, q) => p - q);
  const out = {
    trace: trace.id, group: trace.group ?? 'census', hz, seconds: +secs.toFixed(1), counted: counted.length,
    zoomTravel: +(100 * zoomTV).toFixed(1), zoomWander: +(100 * (zoomTV - net(d))).toFixed(1), zoomPer10: +(100 * zoomTV * per10).toFixed(1),
    tiltTravel: +(tiltTV * DEG).toFixed(1), tiltWander: +((tiltTV - net(e)) * DEG).toFixed(1), tiltPer10: +(tiltTV * DEG * per10).toFixed(1),
    yawWander: +((travel(yawUn) - net(yawUn)) * DEG).toFixed(1),
    zoomReversals: reversals(d, BAND.d), tiltReversals: reversals(e, BAND.e), yawReversals: reversals(yawUn, BAND.b),
    screenSwing: +(100 * worstH).toFixed(1), screenSwingAt: worstAt, screenDrift: +(100 * worstY).toFixed(1), windows,
    catHeight: +(100 * (hs[Math.floor(hs.length / 2)] ?? 0)).toFixed(1),
    causes: Object.fromEntries(Object.entries(causes).map(([k, v]) => [k, { d: +(100 * v.d).toFixed(1), e: +(v.e * DEG).toFixed(1) }])),
  };
  return out;
}

// Every census trace (qa-motion.js) and every calm trace, measured.
export function calmCensus(world, { hz = 60, only = null, census = true, ...opts } = {}) {
  const list = [...(census ? censusTraces(world).map((t) => ({ ...t, group: t.orbits || t.zooms || /orbit|zoom/.test(t.id) ? 'player' : 'census' })) : []), ...calmTraces(world, opts)];
  const rows = [];
  for (const trace of list) {
    if (only && !only.some((o) => trace.id.startsWith(o))) continue;
    rows.push(measureTrace(world, trace, { hz }).row);
  }
  return rows;
}

// ---------------------------------------------------------------------------
// The census rule (QA-25): on every trace the player does not drive, the
// camera may not wander. Per trace, over the frames it counts (a ceremony:
// after its hand-back): the distance the rig changes by itself (all but the
// player's and a ceremony's zoom) at most `zoom` %/10 s, the tilt at most
// `tilt` °/10 s, at most `reversals` turns of distance and tilt together,
// and the cat's height on screen swinging at most `swing` % in any 2 s of
// held keys. (Before the rework, seeds 1847, 42 and 1: 43 of 258 traces
// over; after: 16, all in the register.)
// At a run (the `run` traces), the boom holds still: at most `runNearer` %
// nearer than the player's distance and `runLift` ° over their elevation
// (the latter for a run down a steep hill, where the hill behind would hide
// the cat).
export const CALM = { zoom: 150, tilt: 120, reversals: 8, swing: 150, runNearer: 15, runLift: 38 };
export function calmFindings(world, { hz = 60, rows = null } = {}) {
  rows ??= calmCensus(world, { hz });
  const findings = [];
  for (const r of rows) {
    if (r.group === 'player') continue;
    const auto = ((r.zoomTravel - r.causes.zoom.d) * 10) / Math.max(r.seconds, 1e-6);
    const over = [];
    if (auto > CALM.zoom) over.push(`zooms ${auto.toFixed(0)} %/10 s by itself (bound ${CALM.zoom})`);
    if (r.tiltPer10 > CALM.tilt) over.push(`tilts ${r.tiltPer10} °/10 s (bound ${CALM.tilt})`);
    if (r.zoomReversals + r.tiltReversals > CALM.reversals) over.push(`turns back ${r.zoomReversals + r.tiltReversals}× (bound ${CALM.reversals})`);
    if (r.screenSwing > CALM.swing) over.push(`the cat's size on screen swings ${r.screenSwing}% in 2 s of held keys at t=${r.screenSwingAt}s (bound ${CALM.swing})`);
    if (r.group === 'run' && r.nearer > CALM.runNearer) over.push(`comes ${r.nearer}% nearer on a run (bound ${CALM.runNearer})`);
    if (r.group === 'run' && r.lifted > CALM.runLift) over.push(`lifts ${r.lifted}° on a run (bound ${CALM.runLift})`);
    if (over.length) findings.push({ rule: 'camera-wander', class: `camera:${r.trace}`, seed: world.seed, hz, severity: 2, message: `${r.trace} @${hz} Hz: the camera ${over.join('; ')}` });
  }
  return { rows, findings };
}
