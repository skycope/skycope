import * as THREE from "three";
import { seededRandom } from "./random.js";
import { islandPoint, shoreDistance, ISLAND } from "./terrain.js";
import { spring } from "./walker.js";
import { groundOf } from "./footing.js";
import {
  sculpt, ellipsoid, capsule, animalMaterial, animalMesh, DEFORM_GLSL, placeInstance, formGeometry, herdBounds,
  surfaceOf, domeHeight, wrap, clamp, smooth, turnToward, WORLD_SCALE, waterMark,
} from "./animal-forms.js";

// Cape fur seals hauled out on a boulder at the waterline: they loll in the
// sun, lift their heads to look round, scratch with a hind flipper, fan a
// fore flipper to cool, roll onto a side, yawn and bark. A cat is watched
// from ~9 m (chests up, every head on it, a bark or two); nearer than ~4.5 m,
// or on their rock, they galumph to the edge and slide into the sea, then
// bob offshore with their heads up watching it. Once it has gone they swim
// back and haul out again. A young one plays in the surf whatever happens:
// porpoising, rolling, floating on its back with its flippers held up, and
// it comes to circle a cat that swims out.
//
// Events (x, z coast metres; d from the cat; gain 0…1 with distance):
//   bark   — a harsh, goat-like bleat-bark (cows) / roar (bulls), 0.6–1.2 s
//   splash — a seal sliding off the rock into the water (heavy, ~1 s)
//   blow   — a seal surfacing near the cat: a short snorting exhale
export const SEAL_EVENTS = ["bark", "splash", "blow"];

// How a body lies on the rock under it: belly samples along the spine (model
// units, nose +z; the belly spans about -0.6 to 0.5), each the highest of
// the centre line and the flanks. The body is pitched along a line fitted to
// them and dropped until it rests on the highest; then the chest and rear
// bend down about the spine joints (SEAL_DEFORM's, 0.12 either side of the
// middle) as far as their nearest sample allows. gaps: what is left under
// each sample (m); pitch: + nose down (placeInstance's).
const REST_T = [-0.62, -0.42, -0.22, -0.02, 0.18, 0.38, 0.52];
const REST_SIDE = 0.17;
const SPINE = 0.12;
const CHEST_MAX = 0.3;
const DROOP_MAX = 0.35;
export function sealRest(surface, x, z, heading, size) {
  const fx = Math.sin(heading), fz = Math.cos(heading), w = REST_SIDE * size;
  const n = REST_T.length, t = new Array(n), h = new Array(n);
  let st = 0, sh = 0, stt = 0, sth = 0;
  for (let i = 0; i < n; i++) {
    const a = REST_T[i] * size, cx = x + fx * a, cz = z + fz * a;
    t[i] = a;
    h[i] = Math.max(surface(cx, cz), surface(cx + fz * w, cz - fx * w), surface(cx - fz * w, cz + fx * w));
    st += a; sh += h[i]; stt += a * a; sth += a * h[i];
  }
  const b = (n * sth - st * sh) / (n * stt - st * st);
  let y = -Infinity;
  for (let i = 0; i < n; i++) y = Math.max(y, h[i] - b * t[i]);
  const p = SPINE * size;
  let chest = CHEST_MAX, droop = DROOP_MAX;
  for (let i = 0; i < n; i++) {
    const g = y + b * t[i] - h[i];
    if (t[i] > p) chest = Math.min(chest, Math.atan2(g, t[i] - p));
    if (t[i] < -p) droop = Math.min(droop, Math.atan2(g, -p - t[i]));
  }
  chest = Math.max(0, chest);
  droop = Math.max(0, droop);
  // Over a hollow the middle sags into it and the ends curl up (negative
  // bends) to stay clear of the rock.
  let sag = Infinity;
  for (let i = 0; i < n; i++) if (Math.abs(t[i]) <= p * 2) sag = Math.min(sag, y + b * t[i] - h[i]);
  if (chest === 0 && droop === 0 && sag > 0.01) {
    y -= Math.min(sag, 0.12 * size);
    for (let i = 0; i < n; i++) {
      const under = h[i] - (y + b * t[i]);
      if (under <= 0) continue;
      if (t[i] > p) chest = Math.min(chest, -Math.atan2(under, t[i] - p));
      if (t[i] < -p) droop = Math.min(droop, -Math.atan2(under, -p - t[i]));
    }
    chest = Math.max(chest, -0.25);
    droop = Math.max(droop, -0.25);
  }
  const gaps = t.map((a, i) => y + b * a - h[i] - (a > p ? (a - p) * Math.tan(chest) : a < -p ? (-p - a) * Math.tan(droop) : 0));
  return { y, pitch: -Math.atan(b), chest, droop, gaps, maxGap: Math.max(...gaps), mean: gaps.reduce((u, v) => u + v, 0) / n };
}
// The closest two lying seals' spines come (chest to rear, 0.6 of a size
// either side of the middle): side by side, not across each other. Spots
// keep 0.72 of a size between spines: at half that, flippers and flanks of
// neighbours overlapped and they read as one heap from the beach.
function spineGap(a, b, size) {
  const h = 0.6 * size, ax = Math.sin(a.heading) * h, az = Math.cos(a.heading) * h, bx = Math.sin(b.heading) * h, bz = Math.cos(b.heading) * h;
  let best = Infinity;
  for (let i = 0; i <= 8; i++) {
    const u = i / 4 - 1, px = a.x + ax * u, pz = a.z + az * u;
    // The nearest point of b's spine to this point of a's.
    const t = clamp(((px - b.x) * bx + (pz - b.z) * bz) / (h * h), -1, 1);
    best = Math.min(best, Math.hypot(px - b.x - bx * t, pz - b.z - bz * t));
  }
  return best;
}
// A rest a seal would take: not steep, most of the belly on the rock (a
// gap of a few cm at most) and none of it out past the rock's edge.
const REST_TOUCH = 0.07;
export const restsWell = (r, size) => Math.abs(r.pitch) <= 0.3 && r.gaps.filter((g) => g <= REST_TOUCH).length >= 5 && r.maxGap <= 0.18 * size;

const AWARE = 9;
const FLEE = 4.5;
const CALM = 12;

// solid: grown in and out over the last 20 m before the hide radius, so
// the herd never pops in or out of view.
const grownAt = (d, radius) => 1 - Math.min(1, Math.max(0, (d - (radius - 20)) / 20)) ** 2;

export function sealGeometry({ light = false } = {}) {
  const prims = [
    ellipsoid("body", [0, 0.19, 0.02], [0.23, 0.19, 0.5], { k: 0 }),
    ellipsoid("body", [0, 0.21, 0.33], [0.21, 0.19, 0.27], { k: 0.12 }),
    capsule("rear", [0, 0.16, -0.25], [0, 0.1, -0.6], 0.18, 0.075, { k: 0.12 }),
    capsule("neck", [0, 0.23, 0.48], [0, 0.31, 0.7], 0.14, 0.095, { k: 0.1 }),
    ellipsoid("head", [0, 0.335, 0.74], [0.088, 0.083, 0.1], { k: 0.06 }),
    capsule("head", [0, 0.32, 0.8], [0, 0.302, 0.905], 0.054, 0.03, { k: 0.04 }),
  ];
  for (const s of [-1, 1]) {
    const side = s < 0 ? "L" : "R";
    prims.push(
      // Long fore flippers, resting on the rock angled out and back.
      capsule(`fore${side}`, [s * 0.16, 0.1, 0.37], [s * 0.43, 0.025, 0.26], 0.065, 0.035, { k: 0.05, squash: [1.6, 0.48], blend: 0.03 }),
      // Hind flippers, splayed behind.
      capsule(`hind${side}`, [s * 0.05, 0.08, -0.58], [s * 0.16, 0.035, -0.86], 0.05, 0.035, { k: 0.04, squash: [1.5, 0.5], blend: 0.025 }),
    );
  }
  return sculpt({
    prims,
    cell: light ? 0.034 : 0.027,
    triangles: light ? 1100 : 2000,
    blend: 0.05,
    aoRadius: 0.08,
    paint: (p, n, w) => [w.ao, w.ao, w.ao].map((v) => v ** (1 / 2.2)),
    attributes: {
      // x: head (and neck), y: fore flipper (signed), z: hind flipper
      // (signed), w: rear body.
      part: { size: 4, value: (p, n, w) => [w.head + w.neck * 0.6, w.foreR - w.foreL, w.hindR - w.hindL, w.rear] },
      tags: { size: 4, value: (p, n, w) => [w.foreL + w.foreR + w.hindL + w.hindR, w.head, w.eye ?? 0, 0] },
    },
    extras: [
      ...[-1, 1].map((s) => {
        // Big dark eyes and the small rolled ears behind them.
        const eye = new THREE.SphereGeometry(0.017, 7, 5);
        eye.translate(s * 0.056, 0.36, 0.79);
        return { geometry: eye, colour: [1, 1, 1], weights: { head: 1, eye: 1 } };
      }),
      ...[-1, 1].map((s) => {
        const ear = new THREE.ConeGeometry(0.012, 0.045, 5);
        ear.rotateX(-1.1);
        ear.rotateZ(s * -0.5);
        ear.translate(s * 0.07, 0.39, 0.7);
        return { geometry: ear, colour: [1, 1, 1], weights: { head: 1 } };
      }),
    ],
  });
}

// Fur: dark chocolate back grading to a paler grey-tan belly and throat,
// a grizzled guard-hair texture, a paler muzzle; leathery black flippers.
export const SEAL_PAINT = `
vec3 animalPaint( vec3 p, vec3 n, vec4 tags ) {
  vec3 back = srgb( vec3( 0.25, 0.19, 0.14 ) );
  vec3 belly = srgb( vec3( 0.5, 0.42, 0.33 ) );
  float under = ( 1.0 - smoothstep( -0.5, 0.2, n.y ) ) * ( 1.0 - smoothstep( 0.12, 0.32, p.y ) );
  float throat = smoothstep( 0.45, 0.75, p.z ) * ( 1.0 - smoothstep( -0.6, 0.05, n.y + 0.2 ) );
  vec3 c = mix( back, belly, max( under, throat ) );
  float detail = 1.0 - smoothstep( 0.003, 0.015, length( fwidth( p ) ) );
  float grizzle = vnoise( p * vec3( 40.0, 40.0, 14.0 ) ) * 0.6
    + mix( 0.5, vnoise( p * vec3( 185.0, 160.0, 35.0 ) ), detail ) * 0.4;
  c *= 0.82 + 0.36 * grizzle;
  // Paler muzzle and brow.
  float muzzle = smoothstep( 0.82, 0.9, p.z );
  c = mix( c, srgb( vec3( 0.42, 0.34, 0.26 ) ), muzzle * 0.7 );
  c = mix( c, srgb( vec3( 0.07, 0.06, 0.055 ) ), smoothstep( 0.4, 0.7, tags.x ) );
  c = mix( c, srgb( vec3( 0.12, 0.09, 0.07 ) ), smoothstep( 0.896, 0.91, p.z ) );
  return mix( c, srgb( vec3( 0.02, 0.018, 0.018 ) ), step( 0.5, tags.z ) );
}`;

export const SEAL_DEFORM = `${DEFORM_GLSL}
attribute vec4 part;
// pose: head yaw, head pitch (+ up), chest lift (+ up), lateral bend;
// pose2: fore flipper wave (signed side), hind scratch, gait phase, gait;
// pose3: swim scull, breathing phase offset, rear droop (+ down), -.
attribute vec4 pose;
attribute vec4 pose2;
attribute vec4 pose3;
uniform float time;
void animalDeform( inout vec3 p, inout vec3 n ) {
  // Breathing: the ribcage swells a little.
  float breathe = sin( time * 1.3 + pose3.y ) * 0.012 * ( 1.0 - smoothstep( 0.0, 0.6, abs( p.z - 0.1 ) ) );
  p.xy *= 1.0 + breathe;
  // Hind flippers: scull when swimming; one swings forward to scratch.
  float hind = part.z;
  if ( abs( hind ) > 0.01 ) {
    float s = sign( hind );
    float scull = pose3.x * sin( time * 5.0 + s * 1.6 ) * 0.5;
    float scratch = max( 0.0, pose2.y * s ) * ( 0.9 + 0.25 * sin( time * 14.0 ) );
    turnAbout( p, n, vec3( s * 0.05, 0.08, -0.56 ), rotY( -s * ( scull + scratch * 1.6 ) ) * rotX( -scratch * 0.9 ), abs( hind ) );
  }
  // The rear sweeps with the sculling.
  if ( part.w > 0.01 ) turnAbout( p, n, vec3( 0.0, 0.15, -0.2 ), rotY( pose3.x * sin( time * 5.0 ) * 0.22 ), part.w );
  // Fore flippers: the gait, and a raised one fanning.
  float fore = part.y;
  if ( abs( fore ) > 0.01 ) {
    float s = sign( fore );
    float step = sin( pose2.z + ( s > 0.0 ? 0.0 : 3.14159 ) ) * pose2.w;
    float wave = max( 0.0, pose2.x * s ) * ( 1.0 + 0.2 * sin( time * 3.0 ) );
    turnAbout( p, n, vec3( s * 0.16, 0.12, 0.36 ), rotZ( s * wave * 1.3 ) * rotX( step * 0.5 ) * rotY( -s * pose3.x * 0.6 ), abs( fore ) );
  }
  // Spine: the rear bends down over a rounded rock; the chest lifts on the
  // fore flippers; the body curls sideways.
  turnAbout( p, n, vec3( 0.0, 0.06, -0.12 ), rotX( -pose3.z ), smoothstep( 0.0, 0.4, -p.z ) );
  float front = smoothstep( 0.0, 0.4, p.z );
  turnAbout( p, n, vec3( 0.0, 0.06, 0.12 ), rotX( -pose.z ), front );
  p.x += pose.w * p.z * p.z * 0.6;
  n = normalize( n + vec3( 0.0, 0.0, -pose.w * p.z * 1.2 * n.x ) );
  // Head and neck, about the base of the neck (where the lift left it).
  vec3 neck = vec3( pose.w * 0.16, 0.06 + cos( pose.z ) * 0.22 + sin( pose.z ) * 0.4, 0.12 + cos( pose.z ) * 0.4 - sin( pose.z ) * 0.22 );
  turnAbout( p, n, neck, rotY( pose.x ) * rotX( -pose.y ), clamp( part.x, 0.0, 1.0 ) );
}`;

// domes: forest.obstacles.domes; cluster: the outcrop they haul out on.
// keepOff: [{ x, z, r }] landmark zones the haul-out spots keep clear of
// (QA-19: on seed 1 they lay in the tide pool's rim).
export function createSeals(group, { seed, domes, cluster, light = false, blobs = null, spray = null, keepOff = [] }) {
  const clearAt = (x, z, m) => keepOff.every((k) => Math.hypot(x - k.x, z - k.z) > k.r + m);
  const random = seededRandom(seed ^ 0x5ea15ea1);
  const events = [];
  const hauled = light ? 3 : 4;
  const count = hauled + 1;
  const near = domes.filter((d) => Math.hypot(d.x - cluster.x, d.z - cluster.z) < 30 + d.r); // (any tile reaching within 30 m)
  const surface = groundOf(near); // (footing.js: tiles by their true extent)
  // Water a seal swims in: out where the swimmers keep, and deep enough
  // over the bed and any stone that its body, riding low, clears it.
  const swimmable = (x, z, level) => shoreDistance(x, z) < -1.5 && level - surface(x, z) > 0.6;
  // How far into swimmable water a point is (larger is deeper and further out).
  const seaway = (x, z, level) => level - surface(x, z) - Math.max(0, shoreDistance(x, z) + 1.5);
  // Their rock: of the outcrop's stones, the one with the most flat top
  // well clear of the sea and close to it.
  const spots = [];
  const rocks = cluster.members
    .map((d) => {
      let flat = 0;
      let top = -Infinity;
      for (const h of d.heights) top = Math.max(top, h);
      for (const h of d.heights) if (h > top - 0.3) flat++;
      return { d, top, flat: flat * d.cell * d.cell, inland: shoreDistance(d.x, d.z) };
    })
    .filter((r) => r.top > 0.45 && r.top < 3.2 && r.inland < 3 && clearAt(r.d.x, r.d.z, 3))
    .sort((a, b) => b.flat - b.inland * 0.3 - (a.flat - a.inland * 0.3));
  // A spot is fitted for the largest and smallest seal, so any rests there.
  const fitSize = 1.12 * WORLD_SCALE, smallSize = 0.88 * WORLD_SCALE;
  // The way a seal lies at (x, z): of a ring of headings clear of the
  // others, the one the body rests on best (with a little chance in it, so
  // no two lie alike); null if none rests well.
  const lieAt = (x, z) => {
    const turn = random() * Math.PI * 2;
    let best = null;
    for (let j = 0; j < 12; j++) {
      const heading = turn + (j / 12) * Math.PI * 2;
      if (spots.some((o) => spineGap(o, { x, z, heading }, fitSize) < 0.72 * fitSize)) continue;
      const fit = sealRest(surface, x, z, heading, fitSize);
      const small = sealRest(surface, x, z, heading, smallSize);
      if (!restsWell(fit, fitSize) || !restsWell(small, smallSize)) continue;
      const cost = fit.mean + small.mean + 0.2 * Math.abs(fit.pitch) + 0.03 * random();
      if (!best || cost < best.cost) best = { heading, cost };
    }
    return best ? best.heading : null;
  };
  for (const r of rocks) {
    const { d } = r;
    for (let k = 0; k < 300 && spots.length < hauled; k++) {
      const x = d.x0 + random() * (d.nx - 1) * d.cell;
      const z = d.z0 + random() * (d.nz - 1) * d.cell;
      const h = domeHeight(d, x, z);
      if (!(h > r.top - 0.45)) continue;
      if (spots.some((s) => Math.hypot(s.x - x, s.z - z) < 0.72 * fitSize)) continue;
      if (!clearAt(x, z, 3.5)) continue;
      const heading = lieAt(x, z);
      if (heading !== null) spots.push({ x, z, rock: d, heading });
    }
    if (spots.length >= hauled) break;
  }
  const rock = rocks[0]?.d ?? cluster.members[0];
  // No room left on the stones: the beach beside them, above the water.
  for (let k = 0; k < 300 && spots.length < hauled; k++) {
    const a = random() * Math.PI * 2, r = 1 + random() * 6;
    const x = cluster.x + Math.cos(a) * r, z = cluster.z + Math.sin(a) * r;
    const sd = shoreDistance(x, z);
    if (sd < 0.4 || sd > 4 || !clearAt(x, z, 3.5)) continue;
    if (spots.some((s) => Math.hypot(s.x - x, s.z - z) < 0.72 * fitSize)) continue;
    const heading = lieAt(x, z);
    if (heading !== null) spots.push({ x, z, rock, heading });
  }
  while (spots.length < hauled) {
    const p = islandPoint(cluster.theta + (spots.length - 1) * 0.02, 0.3);
    spots.push({ x: p.x, z: p.z, rock, heading: random() * Math.PI * 2 });
  }
  // From each spot, the way into the sea: straight out from the island
  // until the rock falls away; then a leap out over the water, to the
  // first water a seal can swim in (deep enough over the bed and any
  // stone, and out where the swimmers keep: QA-04, a seal used to land
  // on a ledge and swim through it).
  for (const s of spots) {
    const t = Math.atan2(s.z - ISLAND.z, s.x - ISLAND.x);
    let ox = Math.cos(t);
    let oz = Math.sin(t);
    const top = surface(s.x, s.z);
    let ex = s.x;
    let ez = s.z;
    for (let k = 1; k < 40; k++) {
      const x = s.x + ox * k * 0.15;
      const z = s.z + oz * k * 0.15;
      if (surface(x, z) < top - 0.6) break;
      ex = x;
      ez = z;
    }
    s.exit = { x: ex, z: ez, y: surface(ex, ez) };
    s.water = { x: ex + ox * 1.8, z: ez + oz * 1.8 };
    for (let k = 4; k < 60; k++) {
      const x = ex + ox * k * 0.15;
      const z = ez + oz * k * 0.15;
      if (swimmable(x, z, 0)) {
        s.water = { x, z };
        break;
      }
    }
    s.out = Math.atan2(ox, oz);
  }
  const rockCentre = {
    x: spots.reduce((a, s) => a + s.x, 0) / spots.length,
    z: spots.reduce((a, s) => a + s.z, 0) / spots.length,
  };
  const rockTheta = Math.atan2(rockCentre.z - ISLAND.z, rockCentre.x - ISLAND.x);

  const geometry = formGeometry("seal", { light }, sealGeometry);
  const shared = { time: { value: 0 } };
  const material = animalMaterial({ name: "seal", uniforms: shared, pars: SEAL_DEFORM, paint: SEAL_PAINT, eyeMask: "z", roughness: 0.7, sheen: 0.22 });
  const { mesh, attrs } = animalMesh(group, geometry, material, count, { pose: 4, pose2: 4, pose3: 4 });
  // lod: a 420-triangle body beyond 26 m (2,000 near).
  const bounds = herdBounds(mesh, { coarse: formGeometry("seal", { light, coarse: 420 }, sealGeometry), far: 26 });

  const seals = Array.from({ length: count }, (_, i) => {
    const spot = spots[i] ?? null;
    const player = i === hauled;
    const start = player ? islandPoint(rockTheta + 0.05, -6) : spot;
    return {
      i,
      spot,
      player,
      x: start.x,
      z: start.z,
      y: player ? -0.2 : surface(start.x, start.z),
      heading: player ? rockTheta : spot.heading,
      pitch: 0,
      roll: 0,
      // haul | gallop | leap | swim | climb | play
      state: player ? "play" : "haul",
      act: "rest",
      actTimer: random() * 6,
      headYaw: 0,
      headPitch: 0,
      lift: 0,
      bend: 0,
      fore: 0,
      scratch: 0,
      gait: 0,
      gaitAmp: 0,
      scull: 0,
      wet: player ? 1 : 0.3 * random(),
      size: (player ? 0.7 : 0.88 + random() * 0.24) * WORLD_SCALE, // 1.5 m model → 2.1 m: life size at the island's scale
      breath: random() * 6,
      vx: 0,
      vy: 0,
      vz: 0,
      leapT: 0,
      calm: 0,
      target: null,
      trick: "swim",
      trickTimer: 3,
      spin: 0,
      climbT: 0,
      sideRoll: 0,
      // qa: every change of state hands over position and velocity; the new
      // state moves on from them (QA-04: the climb started from its own
      // start point, a leap's end set the swimming depth, a trick's arc
      // restarted mid-air). speed: m/s along the heading, eased.
      speed: 0,
      // At sea: the body's height against the waterline (x, m) and its rate
      // (v, m/s), on a spring toward the swimming depth; ballistic while a
      // porpoising arc is out of the water (arc).
      sea: { x: 0, v: 0 },
      // qa: QA-18. Afloat it rides low: about three quarters of its height
      // under the surface (draft, m below the water of its origin, the
      // belly), the head and the line of the back breaking it. It rolls
      // under on its own clock (dive, next) and keeps its own way.
      draft: 0,
      dive: 0,
      next: 4 + random() * 10,
      pace: 0.85 + 0.3 * random(),
      arc: false,
      stuck: 0,
      heave: 0,
      slope: 0,
      // The pose fitted to the rock under it (sealRest), eased.
      rest: null,
      chestFit: 0,
      droop: 0,
      sliding: false,
      // On land: the height of what holds the body up, and how fast it is
      // coming down off a ledge (crawl).
      foot: 0,
      fall: 0,
    };
  });
  // The rest under a seal where it lies now (refitted only when it moves).
  const restOf = (s) => {
    const r = s.rest;
    if (r && r.x === s.x && r.z === s.z && r.heading === s.heading) return r;
    return (s.rest = { ...sealRest(surface, s.x, s.z, s.heading, s.size), x: s.x, z: s.z, heading: s.heading });
  };
  for (const s of seals) {
    s.draft = 0.31 * s.size;
    s.sea.x = -s.draft;
    if (s.state === "haul") {
      const r = restOf(s);
      s.y = r.y - 0.015 * s.size;
      s.slope = r.pitch;
      s.chestFit = r.chest;
      s.droop = r.droop;
    }
  }
  let clock = 0;
  let catAt = null;
  let barkAt = -10;
  let atSea = 0;
  let sea0 = null;
  const circle = { x: 0, z: 0 };
  const attrList = Object.values(attrs);
  // The water level over (x, z) (0 off the CPU sea, as in tests).
  const levelAt = (x, z) => {
    if (!sea0) return 0;
    const l = sea0(x, z).level;
    return Number.isFinite(l) ? l : 0;
  };
  const interest = { x: 0, y: 0, z: 0, kind: "seal", near: false, d: 0 };
  const say = (type, s, d, gain) => events.push({ type, x: s.x, z: s.z, d, gain: gain * clamp(1 - d / 60, 0, 1) });

  let grow = 1;
  return {
    pois: [{ id: "seals", title: "Seal rock", x: rockCentre.x, z: rockCentre.z, r: 7 }],
    events,
    seals,
    rock: rockCentre,
    surface, // the ground they stand and swim over (tests)
    update({ dt, time, night, pose, water, eye = null, wake = null }) {
      clock += dt;
      catAt = pose;
      shared.time.value = time;
      sea0 = water;
      const catD = Math.hypot(pose.x - rockCentre.x, pose.z - rockCentre.z);
      const far = catD > 110 && atSea === 0;
      grow = atSea ? 1 : grownAt(catD, 110);
      mesh.visible = !far && geometry.userData.ready;
      if (far) return null;
      atSea = 0;
      const catSpeed = Math.abs(pose.speed);
      const catSwims = (pose.swim ?? 0) > 0.5;
      // On their rock: the cat's feet are well above the sand and near it.
      const catOnRock = pose.y > 0.35 && catD < 6;
      let best = null;
      let bestD = AWARE;
      bounds.begin();
      for (const s of seals) {
        const dx = s.x - pose.x;
        const dz = s.z - pose.z;
        const dc = Math.hypot(dx, dz) || 1e-3;
        const toCat = Math.atan2(-dx, -dz);
        s.calm = dc > CALM ? s.calm + dt : 0;
        if (s.state === "haul") {
          if (dc < FLEE + catSpeed * 0.6 || (catOnRock && dc < 7)) {
            s.state = "gallop";
            s.sliding = false;
            s.target = s.spot.exit;
            if (clock - barkAt > 1) {
              barkAt = clock;
              say("bark", s, dc, 1);
            }
          }
        }
        let yaw = 0;
        let pitch = 0;
        let lift = 0;
        let bend = 0;
        let fore = 0;
        let scratch = 0;
        let roll = 0;
        let gaitAmp = 0;
        let scull = 0;
        // One move a frame: a state entered this frame moves on next frame
        // from where the last one left it (no double step at a handoff).
        let moved = false;
        if (s.state === "haul") {
          const watching = dc < AWARE;
          s.actTimer -= dt;
          if (s.actTimer < 0) {
            const r = random();
            s.act = watching ? (r < 0.75 ? "watch" : "bark")
              : r < 0.35 ? "rest" : r < 0.55 ? "lookup" : r < 0.67 ? "scratch" : r < 0.77 ? "fan" : r < 0.87 ? "side" : r < 0.94 ? "yawn" : "bark";
            s.actTimer = { rest: 4 + random() * 8, lookup: 2 + random() * 3, scratch: 2.5 + random() * 2, fan: 4 + random() * 5, side: 6 + random() * 8, yawn: 1.6, bark: 1.4, watch: 2 + random() * 2 }[s.act];
            s.lookYaw = (random() - 0.5) * 2;
            s.side = random() < 0.5 ? -1 : 1;
            if (s.act === "bark" && clock - barkAt > 2.5) {
              barkAt = clock;
              say("bark", s, dc, watching ? 0.9 : 0.6);
            }
          }
          if (s.act === "rest") {
            pitch = -0.32;
            lift = -0.05;
            bend = 0.12 * Math.sin(s.i * 3);
          } else if (s.act === "lookup") {
            lift = 0.25;
            pitch = 0.15;
            yaw = s.lookYaw;
          } else if (s.act === "scratch") {
            bend = 0.55 * s.side;
            scratch = s.side;
            yaw = -s.side * 1.0;
            pitch = -0.1;
            lift = 0.1;
          } else if (s.act === "fan") {
            fore = s.side;
            roll = -s.side * 0.35;
            pitch = -0.2;
          } else if (s.act === "side") {
            roll = s.side * 0.85;
            pitch = -0.1;
            bend = -0.2 * s.side;
            fore = s.side * 0.4;
          } else if (s.act === "yawn") {
            pitch = 0.9 * Math.sin(Math.PI * clamp(1 - s.actTimer / 1.6, 0, 1));
            lift = 0.25;
          } else if (s.act === "bark") {
            lift = 0.32;
            pitch = 0.55 + Math.sin(clock * 18) * 0.06;
            yaw = clamp(wrap(toCat - s.heading), -1.2, 1.2) * (dc < AWARE ? 1 : 0);
          }
          if (watching) {
            // Chest up, every head on the cat.
            lift = Math.max(lift, 0.32 * smooth(AWARE, AWARE - 3, dc));
            yaw = clamp(wrap(toCat - s.heading), -1.3, 1.3);
            pitch = Math.max(pitch, 0.1);
            roll *= 0.3;
          }
          // Lie on the rock: dropped onto it, pitched along it, chest and
          // rear bent down over it (the fur gives a couple of cm).
          const r = restOf(s);
          // The chest's rise on top of the rock's own tilt stays under about
          // 0.45 rad, the head's under 0.7 (rad, + up): a bark on a rock
          // sloping up toward the head stood the seal on its tail.
          const tilted = r.pitch + r.chest;
          lift = Math.min(lift, 0.45 + tilted);
          pitch = Math.min(pitch, 0.7 - (lift - tilted));
          s.y += (r.y - 0.015 * s.size - s.y) * Math.min(1, dt * 4);
          s.foot = s.y;
          s.fall = 0;
        } else if (s.state === "gallop") {
          moved = true;
          // A seal on land runs on all four flippers, the body heaving.
          const tx = s.target.x - s.x;
          const tz = s.target.z - s.z;
          const td = Math.hypot(tx, tz);
          // At the edge it pivots to face the sea before it goes (its
          // heading is turned, never set: QA-04's 63° snap).
          const facing = Math.abs(wrap(s.spot.out - s.heading));
          const aim = td < 0.2 && !s.sliding ? s.spot.out : Math.atan2(tx, tz);
          s.heading = turnToward(s.heading, aim, dt * 4);
          // Single file to the edge: it waits while another seal on the move
          // fills the body length just ahead of it (they used to run over
          // and through each other to neighbouring exits).
          const ax = s.x + Math.sin(s.heading) * 0.55 * s.size, az = s.z + Math.cos(s.heading) * 0.55 * s.size;
          // The one nearer its own exit goes first: two facing each other
          // each waited on the other for good.
          const blocked = seals.some((o) => o !== s && (o.state === "gallop" || (o.state === "leap" && o.leapT < 0.5))
            && Math.hypot(o.x - ax, o.z - az) < 0.45 * (s.size + o.size)
            && (o.state === "leap" || Math.hypot(o.target.x - o.x, o.target.z - o.z) <= td));
          s.speed += (1.3 * Math.min(1, td / 0.2 + 0.2) * (td < 0.2 && !s.sliding ? 0 : 1) * (blocked ? 0 : 1) - s.speed) * Math.min(1, dt * 8);
          crawl(s, s.x + Math.sin(s.heading) * s.speed * dt, s.z + Math.cos(s.heading) * s.speed * dt, 2, dt);
          s.gait += dt * 9;
          gaitAmp = 1;
          lift = 0.35 + Math.sin(s.gait) * 0.12;
          pitch = 0.2;
          s.y = s.foot + Math.max(0, Math.sin(s.gait)) * 0.06;
          const level = levelAt(s.x, s.z);
          if (s.sliding && (level - s.draft >= surface(s.x, s.z) - 0.02 || td < 0.2)) {
            // Down the rock into the water: it swims on from the way it had.
            s.sliding = false;
            s.state = "swim";
            s.wet = 1;
            s.target = sea(s, 8 + random() * 6);
            s.sea.x = s.y - level;
            s.sea.v = -s.fall;
            // Above its swimming depth it drops in (the arc), never
            // lying on the surface while a spring eases it down.
            s.arc = s.sea.x > -s.draft;
          } else if (td < 0.2 && facing < 0.35 && !s.sliding && !clearLeap(s)) {
            // A ledge under the way out: it goes down the rock instead.
            s.sliding = true;
            s.target = s.spot.water;
          } else if (td < 0.2 && facing < 0.35 && !s.sliding) {
            // Off the edge, head first, the way it faces: a flight that
            // carries it out to the water it swims in.
            s.state = "leap";
            s.leapT = 0;
            launch(s);
          }
        } else if (s.state === "leap") {
          moved = true;
          s.leapT += dt;
          s.vy -= 9.8 * dt;
          s.x += s.vx * dt;
          s.z += s.vz * dt;
          s.y += s.vy * dt;
          // Short of the water it slides down the rock, never into it.
          const under = surface(s.x, s.z) - 0.02;
          if (s.y < under) {
            s.y = under;
            s.vy = Math.max(s.vy, -2);
          }
          lift = 0.1;
          pitch = -0.2;
          s.pitchTarget = clamp(-s.vy * 0.35, -0.2, 1.2);
          const level = levelAt(s.x, s.z);
          if (s.y < level - 0.1 || s.leapT > 4) {
            s.state = "swim";
            s.wet = 1;
            s.target = sea(s, 8 + random() * 6);
            // Into the water with the way it had on: it plunges, slows and
            // comes up to swim (the spring below), going on the way it went.
            s.sea.x = s.y - level;
            s.sea.v = s.vy;
            s.arc = s.sea.x > -s.draft;
            s.speed = Math.hypot(s.vx, s.vz);
          }
        }
        if (s.state === "swim" || s.state === "play" || s.state === "climb-swim") {
          atSea++;
          const level = levelAt(s.x, s.z);
          s.wet = 1;
          scull = 1;
          let speed = 0.7;
          if (s.state === "swim") {
            // Bobbing offshore, heads up, watching the cat.
            if (!s.target || Math.hypot(s.target.x - s.x, s.target.z - s.z) < 1) s.target = sea(s, 7 + random() * 7);
            if (s.calm > 10 + s.i * 2) {
              s.state = "climb-swim";
              s.target = s.spot.water;
            }
            // Low in the water, the neck raised and the head up, watching
            // the cat (not the chest-up pose of a seal on its rock).
            yaw = clamp(wrap(toCat - s.heading), -1.3, 1.3) * (dc < 25 ? 1 : 0);
            lift = 0.22;
            pitch = 0.4;
            speed = 0.6;
          } else if (s.state === "play") {
            // Play: tricks in the surf, and a swimming cat is irresistible.
            s.trickTimer -= dt;
            if (catSwims && dc < 25) {
              const a = Math.atan2(dx, dz) + dt * 0.5;
              circle.x = pose.x + Math.sin(a + 0.6) * 2.6;
              circle.z = pose.z + Math.cos(a + 0.6) * 2.6;
              s.target = circle;
              if (s.trick !== "circle") {
                s.trick = "circle";
                say("blow", s, dc, 0.8);
              }
              speed = 1.1;
              yaw = clamp(wrap(toCat - s.heading), -1.3, 1.3);
              lift = 0.25;
              pitch = 0.35;
            } else {
              if (s.trick === "circle") s.trick = "swim";
              if (s.trickTimer < 0) {
                const r = random();
                s.trick = r < 0.35 ? "porpoise" : r < 0.6 ? "jughandle" : r < 0.8 ? "roll" : "swim";
                s.trickTimer = { porpoise: 2.8, jughandle: 6 + random() * 4, roll: 2.2, swim: 3 + random() * 4 }[s.trick];
                s.target = playSpot();
              }
              if (!s.target || Math.hypot(s.target.x - s.x, s.target.z - s.z) < 1) s.target = playSpot();
              if (s.trick === "jughandle") {
                // On its back, fore and hind flippers held up together.
                speed = 0.15;
                s.sideRoll += (Math.PI - s.sideRoll) * Math.min(1, dt * 2);
                fore = 1.4;
                scratch = 0.6;
                lift = 0.3;
              } else if (s.trick === "roll") {
                speed = 0.9;
                s.sideRoll += dt * 5.5;
              } else {
                s.sideRoll += (Math.round(s.sideRoll / (Math.PI * 2)) * Math.PI * 2 - s.sideRoll) * Math.min(1, dt * 3);
                speed = s.trick === "porpoise" ? 2.2 : 0.8;
              }
              lift = s.trick === "jughandle" ? lift : 0.18;
              if (s.trick !== "jughandle") pitch = 0.25;
            }
            roll = s.sideRoll;
          }
          if (s.state === "climb-swim") {
            speed = 0.8;
            lift = 0.18;
            pitch = 0.3;
            const td = Math.hypot(s.target.x - s.x, s.target.z - s.z);
            // At its water, held off it by a stone close by, or by water
            // too shallow to swim on the way in (a broad shelf: it turned
            // back and came in again for good): it hauls out from where it
            // is and shuffles on (the climb finds its own way up).
            const wx = s.x + (s.target.x - s.x) / Math.max(td, 1e-3) * 0.8;
            const wz = s.z + (s.target.z - s.z) / Math.max(td, 1e-3) * 0.8;
            const shoal = levelAt(wx, wz) - surface(wx, wz) < 0.3;
            if (td < 1.0 || (s.stuck > 1.5 && (td < 3 || shoal))) {
              s.state = "climb";
              s.climbT = 0;
              s.heave = 0;
              s.foot = s.y;
              s.fall = 0;
              say("blow", s, dc, 0.4);
            }
          }
          if (s.state !== "climb" && !moved) {
            moved = true;
            // Each its own way: toward its target, kept apart from the
            // others afloat (they bunched into one clump), at its own pace.
            let ax = 0;
            let az = 0;
            for (const o of seals) {
              if (o === s || !(o.state === "swim" || o.state === "play" || o.state === "climb-swim")) continue;
              const ox = s.x - o.x;
              const oz = s.z - o.z;
              const d = Math.hypot(ox, oz);
              if (d > 1e-3 && d < 4) {
                const w = (4 - d) / 4;
                ax += (ox / d) * w;
                az += (oz / d) * w;
              }
            }
            if (s.target) {
              const tx = s.target.x - s.x;
              const tz = s.target.z - s.z;
              const td = Math.hypot(tx, tz) || 1;
              // Going home it gives way less as it nears its own water: two
              // seals with neighbouring ways up held each other off for good.
              const apart = s.state === "climb-swim" ? 1.6 * Math.min(1, td / 4) : 1.6;
              s.heading = turnToward(s.heading, Math.atan2(tx / td + ax * apart, tz / td + az * apart), dt * 1.6);
            }
            s.speed += (speed * s.pace - s.speed) * Math.min(1, dt * 1.5);
            // Swimming strokes: the fore flippers row, slowly.
            s.gait += dt * (1.6 + 2.2 * s.speed);
            gaitAmp = s.trick === "jughandle" && s.state === "play" ? 0 : 0.45;
            const nx = s.x + Math.sin(s.heading) * s.speed * dt;
            const nz = s.z + Math.cos(s.heading) * s.speed * dt;
            // Stay in water deep enough to swim, off the rocks (a seal
            // somewhere shallower, after a short leap, may only go deeper).
            const there = levelAt(nx, nz);
            // (Going home it crosses the bar, back out of the water, in
            // anything over 0.3 m: the bed is the drawn one, sandbar and all.)
            const open = swimmable(nx, nz, there)
              || (s.state === "climb-swim" && there - surface(nx, nz) > 0.3 && shoreDistance(nx, nz) < 0)
              || (!swimmable(s.x, s.z, level) && seaway(nx, nz, there) > seaway(s.x, s.z, level));
            if (open) {
              s.x = nx;
              s.z = nz;
              s.stuck = Math.max(0, s.stuck - dt);
            } else {
              s.heading = turnToward(s.heading, s.heading + 1, dt * 2);
              s.speed *= Math.max(0, 1 - dt * 4);
              s.stuck += dt;
              if (s.stuck > 2.5 && s.state !== "climb-swim") {
                s.target = s.state === "play" ? playSpot() : sea(s, 7 + random() * 7);
                s.stuck = 0;
              } else if (s.stuck > 4 && s.state === "climb-swim") {
                // Shoal or stone in the way home: back out, and come in
                // again later from wherever it then is.
                s.state = "swim";
                s.target = sea(s, 5 + random() * 5);
                s.calm = 0;
                s.stuck = 0;
              }
            }
            // Height: a spring toward swimming depth; ballistic while a
            // porpoising arc is out of the water. Launched only from depth,
            // so a change of trick never cuts an arc short.
            if (s.state === "play" && s.trick === "porpoise" && !s.arc && Math.abs(s.sea.x + s.draft) < 0.08 && s.sea.v > -0.3) {
              s.arc = true;
              s.sea.v = 3.6;
            }
            // Now and then it rolls under for a few seconds and comes up
            // again (not while playing on its back or in the air).
            s.next -= dt;
            if (s.next < 0 && !s.arc && !(s.state === "play" && s.trick !== "swim")) {
              s.dive = 1.5 + random() * 2;
              s.next = 7 + random() * 10;
            }
            s.dive -= dt;
            const depth = s.dive > 0 ? -s.draft - 0.55 * s.size : -s.draft + 0.03 * s.size * Math.sin(clock * 1.3 + s.breath);
            if (s.arc) {
              s.sea.v -= 9.8 * dt;
              s.sea.x += s.sea.v * dt;
              if (s.sea.v < 0 && s.sea.x < -s.draft) {
                s.arc = false;
              }
            } else spring(s.sea, depth, s.dive > 0 ? 2.2 : 3.5, dt);
            // Never down through the bed or a ledge on a plunge: it brakes
            // (at 4 g at most) in time to stop over it.
            const bed = surface(s.x, s.z) + 0.02 - level; // (its belly on the sand in the shallows, not held 10 cm over it)
            const room = s.sea.x - bed;
            if (s.sea.v < 0 && room < (s.sea.v * s.sea.v) / 80 + 0.05) s.sea.v = Math.min(0, s.sea.v + 40 * dt);
            // (A step in the bed under it lifts it over a few frames.)
            if (s.sea.x < bed) {
              s.sea.x = Math.min(bed, s.sea.x + 1.5 * dt);
              s.sea.v = Math.max(0, s.sea.v);
            } else if (!s.arc && bed > -s.draft && s.sea.x > bed) {
              // Water shallower than it swims at: the belly follows the sand
              // down as the bed falls away (not held over it).
              s.sea.x = Math.max(bed, s.sea.x - 3 * dt);
              s.sea.v = Math.min(0, s.sea.v);
            }
            s.pitchTarget = clamp(-s.sea.v * 0.22, -0.7, 0.7);
            s.y = levelAt(s.x, s.z) + s.sea.x;
            s.waterline = level;
          }
        } else s.waterline = -1e4;
        if (s.state === "climb" && !moved) {
          moved = true;
          // Hauling out: swim in to the rock, then heave up it in lunges
          // with a pause between, and galumph to its spot. It goes on from
          // wherever it is, and its body rises onto a ledge before it moves
          // over it, so it never passes through the stone.
          s.climbT += dt;
          s.heave += dt * ((Math.PI * 2) / 1.2);
          const e = s.spot.exit;
          const tx = e.x - s.x;
          const tz = e.z - s.z;
          const td = Math.hypot(tx, tz);
          const level = levelAt(s.x, s.z);
          const afloat = level - s.draft > surface(s.x, s.z) - 0.02;
          const lunge = afloat ? 1 : Math.max(0, Math.sin(s.heave)) ** 1.5;
          s.heading = turnToward(s.heading, Math.atan2(tx, tz), dt * 2);
          s.speed += ((afloat ? 0.7 : 1.5 * lunge) - s.speed) * Math.min(1, dt * 10);
          const step = s.speed * dt * Math.min(1, td / 0.3);
          const rising = crawl(s, s.x + Math.sin(s.heading) * step, s.z + Math.cos(s.heading) * step, (afloat ? 1.2 : 2.2) * lunge, dt);
          s.y = s.foot;
          s.pitchTarget = rising ? -0.55 * Math.max(0.4, lunge) : -0.12 * lunge;
          lift = 0.4 + 0.3 * lunge;
          gaitAmp = lunge;
          s.gait += dt * 8 * lunge;
          s.waterline = afloat ? level : -1e4;
          if (td < 0.25) {
            s.state = "home";
            s.target = s.spot;
            s.waterline = -1e4;
          }
        }
        if (s.state === "home" && !moved) {
          moved = true;
          const tx = s.spot.x - s.x;
          const tz = s.spot.z - s.z;
          const td = Math.hypot(tx, tz);
          // On its spot it turns in place to the way that spot was fitted
          // for: lying down the way it came in, it lay across a neighbour.
          const there = td < 0.25;
          s.heading = turnToward(s.heading, there ? s.spot.heading : Math.atan2(tx, tz), dt * 3);
          s.speed += ((there ? 0 : 0.7 * Math.min(1, td / 0.6)) - s.speed) * Math.min(1, dt * 6);
          crawl(s, s.x + Math.sin(s.heading) * s.speed * dt, s.z + Math.cos(s.heading) * s.speed * dt, 1.2, dt);
          s.y = s.foot;
          s.gait += dt * 7;
          gaitAmp = 1;
          lift = 0.3;
          s.pitchTarget = 0;
          if (there && Math.abs(wrap(s.spot.heading - s.heading)) < 0.1) {
            // (a few cm onto the spot itself: the rest was fitted there)
            s.x = s.spot.x;
            s.z = s.spot.z;
            s.heading = s.spot.heading;
            s.state = "haul";
            s.act = "rest";
            s.actTimer = 3;
            s.speed = 0;
          }
        }
        if (s.state !== "swim" && s.state !== "play" && s.state !== "leap" && s.state !== "climb") s.pitchTarget = 0;
        if (s.state !== "play") s.sideRoll = 0;
        // Out of the water the coat dries over a few minutes.
        if (s.state === "haul" || s.state === "home") s.wet = Math.max(0, s.wet - dt / 240);
        s.headYaw += (yaw - s.headYaw) * Math.min(1, dt * 4);
        s.headPitch += (pitch - s.headPitch) * Math.min(1, dt * 4);
        s.lift += (lift - s.lift) * Math.min(1, dt * 3);
        s.bend += (bend - s.bend) * Math.min(1, dt * 2);
        s.fore += (fore - s.fore) * Math.min(1, dt * 3);
        s.scratch += (scratch - s.scratch) * Math.min(1, dt * 4);
        s.gaitAmp += (gaitAmp - s.gaitAmp) * Math.min(1, dt * 6);
        s.scull += (scull - s.scull) * Math.min(1, dt * 2);
        s.roll += (roll - s.roll) * Math.min(1, dt * (s.state === "play" ? 8 : 1.5));
        s.pitch += ((s.pitchTarget ?? 0) - s.pitch) * Math.min(1, dt * 5);
        // Body pitch on a sloping rock.
        // (eased, so a change of state never tips the body in a frame).
        let slope = 0;
        const lying = s.state === "haul";
        s.chestFit += ((lying ? s.rest.chest : 0) - s.chestFit) * Math.min(1, dt * 3);
        s.droop += ((lying ? s.rest.droop : 0) - s.droop) * Math.min(1, dt * 3);
        if (lying) slope = s.rest.pitch;
        else if (s.state === "home" || s.state === "gallop" || (s.state === "climb" && s.waterline < -1e3)) {
          const fx = Math.sin(s.heading) * 0.55;
          const fz = Math.cos(s.heading) * 0.55;
          // Flippers bridge a steep face rather than follow it: past about
          // 25 degrees the body tipped toward vertical at a rock's edge.
          slope = clamp(Math.atan2(surface(s.x - fx, s.z - fz) - surface(s.x + fx, s.z + fz), 1.1), -0.45, 0.45);
        }
        s.slope += (slope - s.slope) * Math.min(1, dt * 6);
        placeInstance(mesh, s.i, s.x, s.y, s.z, s.heading, clamp(s.pitch + s.slope, -1.3, 1.3), s.roll, s.size * grow);
        // The water: its wake, rings, entry spray, and the splash heard with them (animal-forms.js).
        const splashed = waterMark(wake, s, { x: s.x, z: s.z, y: s.y + 0.14 * s.size, heading: s.heading, level: levelAt(s.x, s.z), time, radius: 0.14 * s.size, length: 1.5 * s.size, bed: s.state === "gallop" || s.state === "home" || s.state === "climb" ? surface(s.x, s.z) : -Infinity, standing: s.state !== "swim" && s.state !== "play" && s.state !== "leap" && s.state !== "climb-swim", eye: eye ?? pose, spray, light });
        if (splashed) say("splash", s, dc, Math.min(1, splashed));
        bounds.add(s.x, s.y, s.z, 1.15 * s.size);
        attrs.pose.setXYZW(s.i, s.headYaw, s.headPitch, s.lift - s.chestFit, s.bend);
        attrs.pose2.setXYZW(s.i, s.fore, s.scratch, s.gait, s.gaitAmp);
        attrs.pose3.setXYZW(s.i, s.scull, s.breath, s.droop, 0);
        attrs.wet.setX(s.i, s.wet);
        attrs.waterline.setX(s.i, s.waterline);
        if (blobs && s.waterline < -1e3 && s.state !== "leap") blobs.add(s.x, s.y + 0.0, s.z, s.heading, 1.1 * s.size, 0.55 * s.size, 0.9);
        if (dc < bestD) {
          bestD = dc;
          best = s;
        }
      }
      bounds.end(eye);
      mesh.instanceMatrix.needsUpdate = true;
      for (const a of attrList) a.needsUpdate = true;
      if (!best) return null;
      interest.x = best.x;
      interest.y = best.y + 0.35 * best.size;
      interest.z = best.z;
      interest.near = bestD < 3;
      interest.d = bestD;
      return interest;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      mesh.dispose();
      group.remove(mesh);
    },
  };

  // Moves a seal over the rock and through the shallows toward (nx, nz).
  // What holds it up is the stone under it or the water it floats in; it
  // heaves itself up onto a ledge (at `rise` m/s) before it moves over it,
  // and comes down off one at a bounded rate, so it is never inside the
  // rock and never drops (QA-04: the walk home set the body on the rock
  // under it, 0.7 m up or down a ledge in a frame). Returns true while it
  // is rising.
  function crawl(s, nx, nz, rise, dt) {
    const support = Math.max(surface(nx, nz) - 0.02, levelAt(nx, nz) - s.draft);
    if (support > s.foot + 0.01) {
      s.foot = Math.min(support, s.foot + rise * dt);
      s.fall = 0;
      if (s.foot < support - 0.01) return true;
    } else {
      s.fall = Math.min(2.5, s.fall + 9.8 * dt);
      s.foot = Math.max(support, s.foot - s.fall * dt);
      if (s.foot <= support) s.fall = 0;
    }
    s.x = nx;
    s.z = nz;
    return false;
  }
  // A leap off the edge toward its water: velocity along its heading.
  function launch(s) {
    const out = s.spot.water;
    const reach = Math.hypot(out.x - s.x, out.z - s.z);
    const vy = 1.2;
    const drop = s.y - (levelAt(out.x, out.z) - 0.1);
    const flight = (vy + Math.sqrt(vy * vy + 19.6 * Math.max(0, drop))) / 9.8;
    const v = Math.min(3, reach / Math.max(0.3, flight));
    s.vx = Math.sin(s.heading) * v;
    s.vz = Math.cos(s.heading) * v;
    s.vy = vy;
  }
  // Whether that leap clears the rock all the way down into water deep
  // enough to plunge into (a ledge or the shallows would stop it dead):
  // once per leap, a few dozen samples.
  function clearLeap(s) {
    launch(s);
    let x = s.x, y = s.y, z = s.z, vy = s.vy;
    for (let k = 0; k < 60; k++) {
      const h = 1 / 30;
      vy -= 9.8 * h;
      x += s.vx * h;
      z += s.vz * h;
      y += vy * h;
      // (into water deep enough to take the plunge, not a shallow ledge)
      // A seal never flies over the cat: it goes down the rock instead.
      if (catAt && Math.hypot(x - catAt.x, z - catAt.z) < 1.2 && y > (catAt.y ?? 0) - 0.3) return false;
      if (y < levelAt(x, z) - 0.1) return swimmable(x, z, levelAt(x, z));
      if (y < surface(x, z) - 0.02) return false;
    }
    return false;
  }
  function sea(s, out) {
    return islandPoint(rockTheta + (random() - 0.5) * 0.5, -out);
  }
  function playSpot() {
    return islandPoint(rockTheta + (random() - 0.5) * 0.35, -(3.5 + random() * 9));
  }
}
