import * as THREE from "three";
import { groundHeight } from "./terrain.js";
import { capsule, roof } from "./blockers.js";
import { heightTile, timberTile } from "./place-kit.js";
import { seededRandom } from "./random.js";
import { part, merge, sweep, smooth01, srgb, hsl, staticMesh, prop, crossfade } from "./place-kit.js";

// One ancient white milkwood (Sideroxylon inerme), the kind that is a
// landmark in its own right on the Cape coast: low and immensely wide, a
// short fluted bole splitting into a few massive, twisting limbs that run
// out nearly level, sag under their own weight until their elbows rest on
// the ground, and turn up again; a dense dome of small, dark, leathery
// leaves over a hollow you can walk into; and old man's beard (Usnea)
// hanging in grey-green tresses from the shaded limbs.
//
// Local frame: x, z relative to the trunk; y absolute.

const BARK = srgb("#5d5850");
const BARK_DARK = srgb("#433f39");
// Downwind (vegetation.js PREVAILING): the side a coastal crown leans to.
const LEE = new THREE.Vector3(0.9, 0, -0.436);

export function buildMilkwood(p, materials, { light = false, seed = 1, milkwood = false } = {}) {
  const random = seededRandom((seed ^ 0x6d1c0) >>> 0 || 1);
  // Separate RNG for milkwood-only additions so the 6 main limbs and side
  // branches keep their exact live placement and never swing across camera 35.
  const extraRand = seededRandom(((seed ^ 0x6d1c0) ^ 0x9e3779b9) >>> 0 || 1);
  const ground = (x, z) => groundHeight(p.x + x, p.z + z);
  const g0 = ground(0, 0);
  const limbs = []; // { points, radii, depth }
  const spots = []; // twig ends and outer shoots, where leaves gather: { limb, k }
  const beards = []; // where lichen hangs
  // solid: the bole's core stops the cat; its buttress roots (out to 1.6 m,
  // past the old 1.15 m circle the cat walked through) are a surface.
  const trunks = [{ x: p.x, z: p.z, r: 0.95 }];

  // The bole: a short, buttressed column (fluted by the limbs it carries).
  const boleTop = g0 + 1.7;
  // Grows a limb by stepping a direction that sags with length, wanders
  // (gnarl), and bounces off the ground where an elbow comes to rest.
  const grow = (start, dir, length, r0, depth, { droop, gnarl, step, rise = 0, rng = random }) => {
    const points = [start.clone()];
    const radii = [r0];
    const d = dir.clone().normalize();
    const p0 = start.clone();
    const n = Math.max(2, Math.round(length / step));
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      d.y -= droop * smooth01(0.15, 0.6, t) * step;
      d.y += rise * step;
      d.x += (rng() - 0.5) * gnarl;
      d.y += (rng() - 0.5) * gnarl * 0.6;
      d.z += (rng() - 0.5) * gnarl;
      d.normalize();
      p0.addScaledVector(d, step);
      const floor = ground(p0.x, p0.z) + 0.18 + r0 * 0.6;
      if (p0.y < floor) {
        // An elbow on the ground: the limb rests, then turns up again.
        // (A resting limb stops the cat by its body capsule below, which a
        // jump clears; a trunk here was a wall of no height.)
        p0.y = floor;
        d.y = Math.abs(d.y) * 0.4 + 0.35;
        d.normalize();
      }
      points.push(p0.clone());
      radii.push(Math.max(0.025, r0 * Math.pow(1 - t * 0.92, 0.85)));
    }
    const limb = { points, radii, depth };
    limbs.push(limb);
    return limb;
  };
  const spot = (limb, k) => spots.push({ limb, k });

  const main = light ? 5 : 6;
  let ramp = null; // the limb a cat walks up
  const azimuth0 = random() * Math.PI * 2;
  for (let i = 0; i < (milkwood ? 0 : main); i++) {
    const az = azimuth0 + (i / main) * Math.PI * 2 + (random() - 0.5) * 0.5;
    const el = 0.3 + random() * 0.3;
    const base = new THREE.Vector3(Math.cos(az) * 0.35, boleTop - 0.4 - random() * 0.5, Math.sin(az) * 0.35);
    const dir = new THREE.Vector3(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
    const length = 9 + random() * 3.5;
    const limb = grow(base, dir, length, 0.42 + random() * 0.1, 0, { droop: 0.15, gnarl: 0.24, step: 0.5 });
    // The first limb comes down to the ground as a ramp: an even slope from
    // the fork to an elbow sunk in the leaf litter 4.5 m out, which a cat
    // walks up to sit in the fork.
    if (i === 0) {
      const e = limb.points.findIndex((q) => Math.hypot(q.x, q.z) >= 4.5);
      if (e > 2) {
        const q = limb.points[e];
        const yE = ground(q.x, q.z) + limb.radii[e] * 0.45;
        const y0 = limb.points[0].y;
        for (let k = 1; k <= e; k++) limb.points[k].y = y0 + (yE - y0) * (k / e);
        // Past the elbow it rises again from there, as it grew.
        const lift = limb.points[e + 1] ? limb.points[e + 1].y - yE : 0;
        for (let k = e + 1; k < limb.points.length; k++) limb.points[k].y = Math.max(limb.points[k].y - Math.max(0, lift - 0.25), ground(limb.points[k].x, limb.points[k].z) + limb.radii[k] * 0.6);
        ramp = { limb: limbs[limbs.length - 1], end: e, start: 1 };
      }
    }
    // Side branches: alternate, reaching up and out toward the light.
    let along = 1.0 + random() * 0.5;
    let side = random() < 0.5 ? -1 : 1;
    const total = limb.points.length;
    while (along < length - 0.6) {
      const k = Math.min(total - 2, Math.round((along / length) * (total - 1)));
      const at = limb.points[k];
      const parentDir = limb.points[k + 1].clone().sub(at).normalize();
      const turn = side * (0.7 + random() * 0.6);
      const c = Math.cos(turn), s = Math.sin(turn);
      const dir2 = new THREE.Vector3(parentDir.x * c - parentDir.z * s, 0, parentDir.x * s + parentDir.z * c);
      dir2.y = 0.55 + random() * 0.7;
      const len2 = (2.6 + random() * 2.6) * (1 - (along / length) * 0.4);
      const r2 = Math.min(limb.radii[k] * 0.62, 0.2);
      const branch = grow(at.clone(), dir2, len2, r2, 1, { droop: 0.05, gnarl: 0.3, step: 0.42, rise: 0.02 });
      // Twigs off each branch, and the leaves at their ends.
      const twigs = 3 + Math.floor(random() * 3);
      for (let j = 0; j < twigs; j++) {
        const kk = Math.min(branch.points.length - 2, 1 + Math.floor(random() * (branch.points.length - 1)));
        const from = branch.points[kk];
        const bd = branch.points[kk + 1].clone().sub(from).normalize();
        const tw = new THREE.Vector3(bd.x + (random() - 0.5) * 1.4, bd.y + 0.3 + random() * 0.5, bd.z + (random() - 0.5) * 1.4);
        const twig = grow(from.clone(), tw, 0.9 + random() * 1.1, Math.min(branch.radii[kk] * 0.6, 0.05), 2, { droop: 0.02, gnarl: 0.35, step: 0.35 });
        spot(twig, twig.points.length - 1);
        if (!milkwood) spot(twig, Math.max(0, twig.points.length - 3));
        // Milkwood branch net (photos 25, 27): fork fine upper twiglets on
        // extraRand (preserving live limb RNG) high in the dome so looking up
        // reveals a dark filigree net without drooping into camera corridors.
        if (milkwood && !light && twig.points.length >= 3) {
          const mid = Math.floor(twig.points.length * 0.5);
          const f0 = twig.points[mid];
          if (f0.y > ground(f0.x, f0.z) + 2.6 && extraRand() < 0.65) {
            const fd = twig.points[mid + 1].clone().sub(f0).normalize();
            const ft = new THREE.Vector3(fd.x + (extraRand() - 0.5) * 1.4, Math.max(0.28, fd.y + 0.22 + extraRand() * 0.45), fd.z + (extraRand() - 0.5) * 1.4);
            const sub = grow(f0.clone(), ft, 0.5 + extraRand() * 0.55, Math.min(twig.radii[mid] * 0.62, 0.024), 2, { droop: 0.01, gnarl: 0.42, step: 0.28, rng: extraRand });
            spot(sub, sub.points.length - 1);
          }
        }
      }
      spot(branch, branch.points.length - 1);
      // In milkwood mode, keep leaves as a shell on the outside so the inner
      // vaulted dome shows the dark branch net instead of leaf clutter.
      const branchStart = Math.floor(branch.points.length * (milkwood ? 0.72 : 0.4));
      for (let m = branchStart; m < branch.points.length; m += 2) spot(branch, m);
      // Lichen hangs from the undersides of the inner branches.
      for (let m = 0; m < branch.points.length - 1; m++) if (random() < 0.5) beards.push({ at: branch.points[m], r: branch.radii[m] });
      along += 0.55 + random() * 0.5;
      side = -side;
    }
    // Leaves along the limb's outer reach only (outermost 25% in milkwood mode).
    for (let m = Math.floor(total * (milkwood ? 0.76 : 0.5)); m < total; m++) spot(limb, m);
    for (let m = 2; m < total * 0.7; m++) if (random() < 0.6) beards.push({ at: limb.points[m], r: limb.radii[m] });
  }
  // The joined island's milkwood (photos 25-28): limbs that wriggle out from
  // the bole at uneven angles, some sweeping low to rest an elbow on the
  // litter and turn up, others climbing; each forks again and again, finer
  // each time and never the same way twice, into a net of twigs that carry
  // a thin shell of small leaves on the outside of the dome. No beards: the
  // moss is on the bark (shade-props), not hanging ribbons.
  if (milkwood) {
    const rng = extraRand;
    const TAU = Math.PI * 2;
    // A limb's axis: the direction turns by a smooth curvature that changes
    // along it (two wavelengths of wander per limb, its own phases), sags
    // with reach, lifts at the tip toward the light and bounces off the
    // ground. Forks are taken as it grows: at each, the limb kinks away
    // from the child it gives off (sympodial), so no axis runs on straight.
    const wriggle = (start, dir, length, r0, r1, depth, o) => {
      const points = [start.clone()];
      const radii = [r0];
      const forks = [];
      const d = dir.clone().normalize();
      const p0 = start.clone();
      const step = o.step;
      const n = Math.max(2, Math.round(length / step));
      const f1 = (0.5 + rng() * 0.6) * TAU / Math.max(2, length), f2 = (1.6 + rng() * 1.4) * TAU / Math.max(2, length);
      const ph = [rng() * TAU, rng() * TAU, rng() * TAU, rng() * TAU];
      let nextFork = length * (o.firstFork + rng() * 0.12);
      let lastSide = rng() < 0.5 ? -1 : 1;
      // Each fork takes its share of the wood (pipe model): the limb runs on thinner.
      let thin = 1;
      const up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion(), side = new THREE.Vector3();
      for (let i = 1; i <= n; i++) {
        const t = i / n, s = t * length;
        const yaw = o.wig * (Math.sin(f1 * s + ph[0]) + 0.55 * Math.sin(f2 * s + ph[1]));
        const pitch = o.wig * 0.55 * (Math.sin(f1 * 1.3 * s + ph[2]) + 0.4 * Math.sin(f2 * 0.8 * s + ph[3]));
        d.applyQuaternion(q.setFromAxisAngle(up, yaw * step));
        side.crossVectors(d, up);
        if (side.lengthSq() > 1e-6) d.applyQuaternion(q.setFromAxisAngle(side.normalize(), pitch * step));
        d.y -= o.droop * smooth01(0.1, 0.7, t) * step;
        d.y += o.rise * smooth01(0.55, 1, t) * step;
        // A low, wide tree: growth that climbs past the dome's height bends over.
        d.y -= 2.2 * smooth01(g0 + 5, g0 + 7.2, p0.y) * step;
        // Twigs reach for the light: none crawls along the litter.
        if (depth >= 2) d.y += 1.6 * (1 - smooth01(ground(p0.x, p0.z) + 1.2, ground(p0.x, p0.z) + 2.4, p0.y)) * step;
        d.normalize();
        p0.addScaledVector(d, step);
        const r = (r0 + (r1 - r0) * Math.pow(t, 0.8)) * thin;
        const floor = ground(p0.x, p0.z) + 0.14 + r * 0.7;
        if (p0.y < floor) {
          p0.y = floor;
          d.y = Math.abs(d.y) * 0.4 + 0.3;
          d.normalize();
        }
        points.push(p0.clone());
        radii.push(r);
        const lowFork = p0.y < ground(p0.x, p0.z) + 1.3 && rng() < 0.7;
        if (s >= nextFork && lowFork) nextFork = s + o.gap(r) * 0.5;
        if (s >= nextFork && i < n - 1 && depth < o.maxDepth) {
          // Mostly alternate sides, sometimes not; a wide spread of angles.
          const sideSign = rng() < 0.72 ? -lastSide : lastSide;
          lastSide = sideSign;
          const angle = sideSign * (0.4 + rng() * 0.6);
          // Out from the parent's heading (any way, if the parent stands
          // upright), rising a little: never straight up.
          const hx = d.x, hz = d.z, hl = Math.hypot(hx, hz);
          const ha = hl > 0.3 ? Math.atan2(hz, hx) : rng() * TAU;
          const ca = ha + angle;
          const cy = Math.min(0.75, Math.max(-0.3, d.y * 0.5 + o.childLift + (rng() - 0.45) * 0.4));
          const cdir = new THREE.Vector3(Math.cos(ca), cy, Math.sin(ca));
          const share = 0.42 + rng() * 0.22;
          forks.push({ k: i, dir: cdir.normalize(), share, left: length - s });
          thin *= Math.sqrt(1 - share * share * 0.55);
          // The parent turns away from the child it gave off.
          d.applyQuaternion(q.setFromAxisAngle(up, -angle * (0.25 + rng() * 0.2)));
          nextFork = s + o.gap(r) * (0.7 + rng() * 0.6);
        }
      }
      const limb = { points, radii, depth };
      limbs.push(limb);
      return { limb, forks };
    };
    // Per depth: how a limb of that order grows.
    const ORDERS = [
      { step: 0.42, wig: 0.36, droop: 0.16, rise: 0.06, childLift: 0.22, firstFork: 0.16, gap: (r) => 0.8 + r * 2.2 },
      { step: 0.34, wig: 0.62, droop: 0.1, rise: 0.04, childLift: 0.14, firstFork: 0.16, gap: (r) => 0.42 + r * 3.5 },
      { step: 0.28, wig: 0.95, droop: 0.06, rise: 0.05, childLift: 0.1, firstFork: 0.22, gap: () => 0.26 },
      { step: 0.22, wig: 1.2, droop: 0.04, rise: 0.06, childLift: 0.1, firstFork: 1, gap: () => 9 },
    ];
    const MAX_DEPTH = light ? 2 : 3;
    for (const o of ORDERS) o.maxDepth = MAX_DEPTH;
    const shellAt = (pt) => pt.y > ground(pt.x, pt.z) + 2.4;
    const children = (parent, forks, depth) => {
      for (const f of forks) {
        const at = parent.points[f.k];
        const r = parent.radii[f.k] * f.share;
        const len = depth === 1 ? Math.min(7, (1.6 + f.left * 0.5 + rng() * 2.4) * (0.85 + 0.3 * Math.max(0, f.dir.x * LEE.x + f.dir.z * LEE.z)))
          : depth === 2 ? 1.1 + rng() * 1.3
          : 0.45 + rng() * 0.55;
        const rEnd = depth >= MAX_DEPTH ? 0.012 : Math.max(0.018, r * 0.32);
        // (Set back into the parent's wood: no end cap shows at the fork.)
        const from = at.clone().addScaledVector(f.dir, -parent.radii[f.k] * 0.5);
        const { limb, forks: sub } = wriggle(from, f.dir, len, r, rEnd, depth, ORDERS[depth]);
        if (depth >= 2) {
          // Leaves on the outer twigs: their ends and last few points.
          const last = limb.points.length - 1;
          for (let m = depth === MAX_DEPTH ? 1 : Math.ceil(last * 0.5); m <= last; m++) if (shellAt(limb.points[m])) spot(limb, m);
        }
        if (depth < MAX_DEPTH) children(limb, sub, depth + 1);
      }
    };
    // Uneven gaps round the bole: a crowd of limbs one way, a gap another.
    const gaps = Array.from({ length: main }, () => 0.45 + rng());
    const gapSum = gaps.reduce((a, b) => a + b, 0);
    // The first limb is live's, on live's own random stream, so the ramp a
    // cat walks up and the seat in the fork are where they always were.
    const mains = [];
    {
      const az0 = azimuth0 + (random() - 0.5) * 0.5;
      const el = 0.3 + random() * 0.3;
      const base = new THREE.Vector3(Math.cos(az0) * 0.35, boleTop - 0.4 - random() * 0.5, Math.sin(az0) * 0.35);
      const dir = new THREE.Vector3(Math.cos(az0) * Math.cos(el), Math.sin(el), Math.sin(az0) * Math.cos(el));
      const length = 9 + random() * 3.5;
      mains.push({ limb: grow(base, dir, length, 0.42 + random() * 0.1, 0, { droop: 0.15, gnarl: 0.24, step: 0.5 }), forks: [], az: az0 });
    }
    let az = mains[0].az;
    for (let i = 1; i < main; i++) {
      az += (gaps[i] / gapSum) * TAU;
      // Every other limb or so sweeps out low (photo 25); the rest climb;
      // one may have broken short long ago. The lee side reaches furthest
      // (the crown is wind-shaped, lopsided away from the sea wind).
      const lee = Math.cos(az) * LEE.x + Math.sin(az) * LEE.z;
      const low = rng() < 0.45;
      const broken = !low && rng() < 0.3;
      // Each limb leaves the bole rising (the bole's crown closes over in
      // their flares) and bends out under its own weight.
      const el = low ? 0.4 + rng() * 0.2 : 0.6 + rng() * 0.3;
      const base = new THREE.Vector3(Math.cos(az) * 0.3, boleTop - 0.15 - rng() * 0.45, Math.sin(az) * 0.3);
      const dir = new THREE.Vector3(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
      const length = (broken ? 2.2 + rng() * 2 : low ? 9.5 + rng() * 4 : 6 + rng() * 4) * (0.88 + 0.24 * (lee * 0.5 + 0.5));
      const r0 = (broken ? 0.3 : low ? 0.34 : 0.22) + rng() * 0.2;
      const o = { ...ORDERS[0], droop: low ? 0.34 : 0.17, rise: low ? 0.07 : 0.03 };
      const m = wriggle(base, dir, length, r0, broken ? r0 * 0.7 : r0 * 0.3, 0, o);
      // A broken limb sends up only a few water shoots from near its end.
      if (broken) m.forks = m.forks.slice(-2).map((f) => ({ ...f, share: f.share * 0.5 }));
      mains.push(m);
    }
    // A leader from the bole's heart, leaning to the lee and arching over:
    // the bole's crown is closed in wood, never a cap among the limbs.
    {
      const dir = new THREE.Vector3(LEE.x * 0.35 + (rng() - 0.5) * 0.3, 1, LEE.z * 0.35 + (rng() - 0.5) * 0.3);
      mains.push(wriggle(new THREE.Vector3(0, boleTop - 0.7, 0), dir, 4 + rng() * 1.5, 0.42, 0.14, 0, { ...ORDERS[0], droop: 0.3, rise: 0.02 }));
    }
    // The first limb comes down to the ground as a ramp: an even slope from
    // the fork to an elbow sunk in the leaf litter 4.5 m out, which a cat
    // walks up to sit in the fork (before its branches grow from it).
    {
      const limb = mains[0].limb;
      const e = limb.points.findIndex((q) => Math.hypot(q.x, q.z) >= 4.5);
      if (e > 2) {
        const q = limb.points[e];
        const yE = ground(q.x, q.z) + limb.radii[e] * 0.45;
        const y0 = limb.points[0].y;
        for (let k = 1; k <= e; k++) limb.points[k].y = y0 + (yE - y0) * (k / e);
        const lift = limb.points[e + 1] ? limb.points[e + 1].y - yE : 0;
        for (let k = e + 1; k < limb.points.length; k++) limb.points[k].y = Math.max(limb.points[k].y - Math.max(0, lift - 0.25), ground(limb.points[k].x, limb.points[k].z) + limb.radii[k] * 0.6);
        ramp = { limb, end: e, start: 1 };
      }
      // Its branches, past the walked stretch: forks at uneven spacing,
      // each its own way out and a little up.
      const from = ramp ? e + 2 : 2;
      let side = rng() < 0.5 ? -1 : 1;
      for (let k = from; k < limb.points.length - 2; k += 2 + Math.floor(rng() * 2)) {
        const d = limb.points[k + 1].clone().sub(limb.points[k]);
        const ha = Math.atan2(d.z, d.x) + side * (0.5 + rng() * 0.6);
        side = rng() < 0.75 ? -side : side;
        mains[0].forks.push({ k, dir: new THREE.Vector3(Math.cos(ha), 0.25 + rng() * 0.35, Math.sin(ha)).normalize(), share: 0.45 + rng() * 0.2, left: (limb.points.length - 1 - k) * 0.5 });
      }
    }
    for (const m of mains) {
      const last = m.limb.points.length - 1;
      if (shellAt(m.limb.points[last])) spot(m.limb, last);
      children(m.limb, m.forks, 1);
    }
    // The leaves are a shell over the dome, down its sides: few inside it,
    // where the twigs are in the crown's own shade (photos 26, 27). The
    // dome's reach is taken per sector (the crown is lopsided).
    let crest = -Infinity;
    const SECT = 12, reach = new Float32Array(SECT);
    const sector = (q) => Math.floor(((Math.atan2(q.z, q.x) / TAU) + 1) * SECT) % SECT;
    for (const s of spots) {
      const q = s.limb.points[s.k];
      crest = Math.max(crest, q.y);
      reach[sector(q)] = Math.max(reach[sector(q)], Math.hypot(q.x, q.z));
    }
    const base0 = g0 + 1.2;
    const kept = spots.filter((s) => {
      const q = s.limb.points[s.k];
      const r = Math.max(2, reach[sector(q)]);
      const rho = Math.hypot(Math.hypot(q.x, q.z) / r, (q.y - base0) / Math.max(1, crest - base0));
      return rho > 0.72 || rng() < 0.15;
    });
    spots.length = 0;
    spots.push(...kept);
  }

  // ---- Wood --------------------------------------------------------------
  const anchor = (q) => ground(q.x, q.z);
  const BARK_RICH = srgb("#6d655a");
  const BARK_HOLLOW = srgb("#413b34");
  const BARK_TWIG = srgb("#4a443c");
  const barkColour = milkwood
    ? (q, n, out) => {
        // Weathered grey-brown milkwood bark (photos 27-28), darker in low
        // hollows/folds; broken olive moss is shaded per-pixel in shade-props.
        const low = 1 - smooth01(anchor(q), anchor(q) + 1.4, q.y);
        const hollow = Math.max(0, -n.y * 0.32) + low * 0.34;
        out.copy(BARK_RICH).lerp(BARK_HOLLOW, Math.min(0.62, hollow));
      }
    : (q, n, out) => {
        // Darker, mossier low down and in the forks.
        out.copy(BARK).lerp(BARK_DARK, 1 - smooth01(anchor(q), anchor(q) + 1.5, q.y));
      };
  const twigColour = milkwood ? BARK_TWIG : barkColour;
  // Inside the dome little sky reaches the wood.
  const barkShade = (q) => 0.55 * (1 - smooth01(9, 12, Math.hypot(q.x, q.z)));
  const woodNear = [];
  const woodFar = [];
  // The bole: a fluted lathe, flared at the foot into buttress roots.
  const boleY = (t) => g0 - 0.4 + t * (boleTop - g0 + 0.6);
  {
    const rings = milkwood ? 12 : 9, radial = milkwood ? (light ? 14 : 18) : (light ? 12 : 15);
    const positions = [];
    const index = [];
    for (let j = 0; j <= rings; j++) {
      const t = j / rings;
      const y = boleY(t);
      for (let i = 0; i < radial; i++) {
        const a = (i / radial) * Math.PI * 2;
        const r = milkwood ? milkwoodBoleRadius(t, a) : boleRadius(t, a);
        positions.push(Math.cos(a) * r, y, Math.sin(a) * r);
      }
    }
    for (let j = 0; j < rings; j++)
      for (let i = 0; i < radial; i++) {
        const a = j * radial + i, b = j * radial + ((i + 1) % radial), c = a + radial, d = b + radial;
        index.push(a, c, b, b, c, d);
      }
    const bole = new THREE.BufferGeometry();
    bole.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    bole.setIndex(index);
    bole.computeVertexNormals();
    // Bake dark crevice AO into hollows on the fluted bole (photo 28).
    const boleColour = milkwood
      ? (q, n, out) => {
          barkColour(q, n, out);
          const r = Math.hypot(q.x, q.z);
          const t = Math.max(0, Math.min(1, (q.y - (g0 - 0.4)) / (boleTop - g0 + 0.6)));
          const groove = Math.max(0, (0.95 + (1 - smooth01(0, 0.3, t)) * 0.55 - r) * 1.4);
          out.lerp(BARK_HOLLOW, Math.min(0.65, groove));
        }
      : barkColour;
    woodNear.push(part(bole.clone(), { colour: boleColour, shade: 0.45, anchor }));
    woodFar.push(part(bole, { colour: boleColour, shade: 0.45, anchor }));
  }
  // The ramp limb's back is worn pale where paws go (its hint).
  const wornColour = (q, n, out) => { barkColour(q, n, out); if (n.y > 0.55) out.lerp(srgb("#8f897d"), smooth01(0.55, 0.9, n.y) * 0.7); };
  for (let li = 0; li < limbs.length; li++) {
    const limb = limbs[li];
    const isRamp = limb === ramp?.limb;
    const radialNear = milkwood
      ? (limb.depth === 0 ? 9 : limb.depth === 1 ? 5 : 3)
      : (limb.depth === 0 ? 7 : limb.depth === 1 ? 5 : 3);
    // In milkwood mode, smoothly flare limb roots into their parent (zero hard
    // seams) and sculpt organic fluting & knots along thick main boughs (photo 28).
    let pts = limb.points;
    let rads = limb.radii;
    let profile = null;
    if (milkwood && limb.depth < 2 && pts.length >= 3) {
      rads = rads.slice();
      const flare = limb.depth === 0 ? 1.34 : 1.24;
      rads[0] *= flare;
      rads[1] *= 1 + (flare - 1) * 0.35;
      if (limb.depth === 0) {
        // Embed ring 0 slightly inside the bole core so the limb emerges seamlessly.
        pts = pts.slice();
        const dir0 = pts[1].clone().sub(pts[0]).normalize();
        pts[0] = pts[0].clone().addScaledVector(dir0, -0.22);
        const phase = li * 1.73;
        const amp = isRamp ? 0.05 : 0.13; // keep ramp limb smooth on top for cat paws
        profile = (t, a) => {
          const env = smooth01(0.0, 0.12, t) * (1 - smooth01(0.75, 1.0, t) * 0.6);
          return 1 + env * (amp * Math.sin(a * 3 + t * 9.0 + phase) + amp * 0.55 * Math.cos(a * 2 - t * 14.0 + phase * 1.9));
        };
      }
    }
    const col = isRamp ? wornColour : limb.depth === 2 ? twigColour : barkColour;
    woodNear.push(part(sweep(pts, rads, radialNear, { profile }), { colour: col, shade: barkShade, anchor }));
    // The far level draws every limb on fewer points, the twigs too (as a
    // straight three-sided stick): the far leaves grow from them, so none
    // hangs where a twig wider than a pixel was left out.
    const last = limb.points.length - 1;
    limb.far = limb.depth < 2 ? limb.points.map((_, k) => k).filter((k) => k % 2 === 0 || k === last) : [0, last];
    woodFar.push(part(sweep(limb.far.map((k) => limb.points[k]), limb.far.map((k) => limb.radii[k]), limb.depth === 0 ? 6 : limb.depth === 1 ? 4 : 3), { colour: col, shade: barkShade, anchor }));
  }

  // ---- Leaves --------------------------------------------------------------
  // Each clump grows from the bark of the limb it belongs to: its petiole at
  // the point of the drawn wood nearest where its leaves are, on the side
  // facing them, the shoot pointing out to them. (They were scattered up
  // to 0.6 m round a point of the limb, and clumps 0.85 m across hung 20 to
  // 30 cm clear of any bough.) The far level anchors each again on its own
  // coarser wood.
  const nearest = (limb, idx, q) => {
    let best = null, bestD = Infinity;
    const a = new THREE.Vector3(), d = new THREE.Vector3(), p = new THREE.Vector3();
    for (let j = 0; j + 1 < idx.length; j++) {
      a.copy(limb.points[idx[j]]);
      d.copy(limb.points[idx[j + 1]]).sub(a);
      const t = THREE.MathUtils.clamp(q.clone().sub(a).dot(d) / (d.lengthSq() || 1e-9), 0, 1);
      p.copy(a).addScaledVector(d, t);
      const dist = p.distanceTo(q);
      if (dist < bestD) { bestD = dist; best = { at: p.clone(), r: limb.radii[idx[j]] + (limb.radii[idx[j + 1]] - limb.radii[idx[j]]) * t }; }
    }
    return best;
  };
  const UP = new THREE.Vector3(0, 1, 0);
  const grown = (limb, idx, leaves) => {
    const { at, r } = nearest(limb, idx, leaves);
    const toward = leaves.clone().sub(at);
    const side = toward.lengthSq() > 1e-6 ? toward.clone().normalize() : UP.clone();
    const origin = at.addScaledVector(side, r * 0.6);
    const aim = side.clone().addScaledVector(UP, 0.6).normalize();
    return { origin, aim };
  };
  const clumps = [];
  // Fewer, fuller shoots (178k triangles near became under 60k).
  const per = light ? 2 : milkwood ? 5 : 3;
  let top = g0;
  for (const s of spots) top = Math.max(top, s.limb.points[s.k].y);
  const centre = new THREE.Vector3(0, g0 + (top - g0) * 0.35, 0);
  for (const s of spots)
    for (let k = 0; k < per; k++) {
      // Where the clump's leaves are (q: the middle of its mass).
      const spread = milkwood ? 0.75 : 1.1;
      // (The joined milkwood: each shoot at its own place along the twig,
      // half a step either side of the spot, so they line the twig rather
      // than heaping where the spot's nearest wood is.)
      const pts = s.limb.points;
      const along = milkwood ? (random() - 0.5) * 2 : 0;
      const k2 = Math.max(0, Math.min(pts.length - 1, s.k + Math.sign(along)));
      const q = milkwood
        ? pts[s.k].clone().lerp(pts[k2], Math.abs(along)).add(new THREE.Vector3((random() - 0.5) * 0.3, random() * 0.2, (random() - 0.5) * 0.3))
        : pts[s.k].clone().add(new THREE.Vector3((random() - 0.5) * spread, (random() - 0.2) * 0.7, (random() - 0.5) * spread));
      const minClear = milkwood ? (Math.hypot(q.x, q.z) < 9.5 ? 2.35 : 1.75) : 0.6;
      if (q.y < ground(q.x, q.z) + minClear) continue;
      const all = s.limb.points.map((_, j) => j);
      const near = grown(s.limb, all, q);
      // The leaves' middle, a third of the way up the shoot.
      q.copy(near.origin).addScaledVector(near.aim, 0.4);
      clumps.push(Object.assign(q, { near, far: grown(s.limb, s.limb.far, q), fresh: milkwood && s.limb.depth >= 2 && s.k >= s.limb.points.length - 2 && random() < 0.6 }));
    }
  // A ceiling on the crown: the shoots spread evenly over a few more than
  // 2,500, whatever the limbs grew (the near level stays under 60k).
  const cap = light ? 1500 : (milkwood ? 4200 : 2550);
  if (clumps.length > cap) { const step = clumps.length / cap; const kept = Array.from({ length: cap }, (_, i) => clumps[Math.floor(i * step)]); clumps.length = 0; clumps.push(...kept); }
  // Shade within the dome: deep inside and low, little sky.
  let maxReach = 0;
  for (const q of clumps) maxReach = Math.max(maxReach, Math.hypot(q.x, q.z));
  const leafColour = new THREE.Color();
  const toInstances = (list, level, grow = 1) => list.map((q, i) => {
    const out = q.clone().sub(centre).normalize();
    const { origin, aim } = q[level];
    const reach = Math.hypot(q.x, q.z) / maxReach;
    const height = (q.y - g0) / Math.max(1, top - g0);
    const exposure = Math.min(1, reach * 0.7 + height * 0.5);
    const variation = Math.sin(i * 12.9898) * 43758.5453 % 1;
    leafColour.copy(hsl(0.25 + Math.abs(variation) * 0.04, 0.42 + exposure * 0.08, 0.14 + exposure * 0.05 + Math.abs(variation) * 0.03));
    // Fresh growth at the outermost tips: paler and yellower than the old
    // dark leaves (the joined milkwood).
    if (milkwood && q.fresh) leafColour.lerp(hsl(0.22, 0.42, 0.21), 0.25 + Math.abs(variation) * 0.3);
    // The shoot's axis along its aim, turned about it by its own variation.
    const turn = new THREE.Quaternion().setFromUnitVectors(UP, aim).multiply(new THREE.Quaternion().setFromAxisAngle(UP, Math.atan2(out.x, out.z) + variation * 2));
    // (The joined milkwood: many small shoots, leaves 6-8 cm, a thin shell.)
    // (The joined milkwood: many shoots of mixed size, a dense shell.)
    const mixed = milkwood ? Math.abs(Math.sin(i * 78.233) * 12543.17 % 1) : 0;
    // Outer and upper shoots are fuller sprays (what a distant eye sees of
    // the dome); those low and inside, round the cat, stay small.
    const size = (milkwood ? (0.5 + exposure * 0.42) * (0.85 + mixed * mixed * 0.5) : 1.1 + Math.abs(variation) * 0.3) * grow;
    return {
      // (Set back along its aim by the height of the first leaf pair, 0.05
      // in the shoot's own units, so that pair springs from the bark.)
      position: origin.clone().addScaledVector(aim, -0.05 * size),
      scale: new THREE.Vector3(1, 1, 1).multiplyScalar(size),
      rotation: new THREE.Euler().setFromQuaternion(turn),
      color: leafColour.clone(),
      ground: q.y - 1.0,
      bend: out,
      shade: Math.min(0.85, 0.75 * (1 - exposure) + 0.1),
    };
  });
  const near = toInstances(clumps, "near");
  const far = toInstances(clumps.filter((_, i) => i % 3 === 0), "far", 1.7);
  const leafNear = instanced(milkwoodShootGeometry(7, 1), materials.foliage, near, true);
  const leafFar = instanced(milkwoodShootGeometry(3, 0), materials.foliage, far, true);

  // ---- Old man's beard -------------------------------------------------------
  const strands = [];
  for (const b of beards) {
    const count = 1 + Math.floor(random() * 3);
    for (let k = 0; k < count; k++) {
      // solid: short, fine and lichen-grey-green (long pale strips read as
      // flat untextured quads hanging from the tree).
      const len = 0.15 + random() ** 1.5 * 0.35;
      strands.push({
        position: b.at.clone().add(new THREE.Vector3((random() - 0.5) * 0.3, -b.r * 0.8, (random() - 0.5) * 0.3)),
        scale: new THREE.Vector3(0.6 + random() * 0.6, len, 1),
        rotation: new THREE.Euler(0, random() * Math.PI, 0),
        color: hsl(0.2 + random() * 0.05, 0.12 + random() * 0.06, 0.34 + random() * 0.1),
      });
    }
  }
  const beardMesh = instanced(beardGeometry(), materials.lichen, strands.slice(0, light ? 150 : 260), false);

  const rootTile = heightTile(p.x, p.z, 2.4, 0.08, (x, z) => {
    const lx = x - p.x, lz = z - p.z;
    const r = Math.hypot(lx, lz), a = Math.atan2(lz, lx);
    // The bole narrows upward: the highest ring still reaching out to r.
    let top = -Infinity;
    for (let k = 0; k <= 40; k++) if (boleRadius(k / 40, a) >= r) top = boleY(k / 40);
    // Low root flanks are a step to stand on; higher up the bole is a wall
    // (standing there put the cat's back inside the lowest limbs).
    const g = ground(lx, lz);
    if (top <= g + 0.02) return -Infinity;
    return top - g < 0.4 ? top : g + 3;
  });
  // solid: the camera keeps out of the limbs (capsules, a couple of metres
  // each; the cat ducks under them or meets them where they rest low) and
  // out of the leafy crown (a coarse roof: per metre cell, solid between
  // the lowest and highest leaf clump over it), so it stays under the dome
  // with the cat or outside it, never in the leaves.
  const blockers = [];
  const at = (q) => ({ x: p.x + q.x, y: q.y, z: p.z + q.z });
  for (const limb of limbs) {
    if (limb.depth > 1) continue;
    const every = limb.depth === 0 ? 4 : 6;
    for (let k = 0; k + 1 < limb.points.length; k += every) {
      const e = Math.min(limb.points.length - 1, k + every);
      // (The ramp is walked on: its tile carries the cat, not its body.)
      const onRamp = limb === ramp?.limb;
      // Nor are the limbs' roots in the fork: the bole stops the cat there,
      // and a body round each root caught a cat stepping off the ramp.
      const inFork = k === 0;
      blockers.push(capsule(at(limb.points[k]), at(limb.points[e]), Math.max(0.08, (limb.radii[k] + limb.radii[e]) / 2), { body: limb.depth === 0 && !onRamp && !inFork }));
    }
  }
  blockers.push(capsule(at(new THREE.Vector3(0, g0 - 0.5, 0)), at(new THREE.Vector3(0, boleTop, 0)), 1.0, { body: false }));
  {
    const cell = 1;
    const n = Math.ceil((maxReach + 1.5) * 2 / cell);
    const x0 = -n * cell / 2, z0 = -n * cell / 2;
    const under = new Float32Array(n * n).fill(Infinity);
    const over = new Float32Array(n * n).fill(-Infinity);
    for (const q of clumps)
      for (let i = Math.floor((q.x - 0.6 - x0) / cell); i <= Math.floor((q.x + 0.6 - x0) / cell); i++)
        for (let j = Math.floor((q.z - 0.6 - z0) / cell); j <= Math.floor((q.z + 0.6 - z0) / cell); j++) {
          if (i < 0 || j < 0 || i >= n || j >= n) continue;
          under[j * n + i] = Math.min(under[j * n + i], q.y - 0.7);
          over[j * n + i] = Math.max(over[j * n + i], q.y + 0.7);
        }
    blockers.push(roof(p.x + x0, p.z + z0, cell, n, under, over));
  }

  // The ramp to walk up, and the seat at its top by the fork.
  const rampTiles = [];
  let perch = null;
  if (ramp) {

    // The whole limb, out past the elbow and up again (as one surface it
    // cannot be walked under; low past the elbow it is stepped over).
    const pts = ramp.limb.points.slice(ramp.start).map((q) => ({ x: p.x + q.x, y: q.y, z: p.z + q.z }));
    const r = ramp.limb.radii.slice(0, ramp.end + 1).reduce((a, b) => a + b, 0) / (ramp.end + 1);
    rampTiles.push(timberTile(pts, r));
    // The seat: just clear of the bole, where the limb leaves the fork.
    const k = Math.max(1, ramp.limb.points.findIndex((q) => Math.hypot(q.x, q.z) >= 1.3));
    const q = ramp.limb.points[k];
    const d = ramp.limb.points[0].clone().sub(q);
    perch = { x: p.x + q.x, y: q.y + ramp.limb.radii[k], z: p.z + q.z, facing: Math.atan2(-d.x, -d.z) };
  }
  const nearGroup = new THREE.Group();
  nearGroup.add(staticMesh(merge(woodNear), materials.bark), leafNear, beardMesh);
  const farGroup = new THREE.Group();
  farGroup.add(staticMesh(merge(woodFar), materials.bark), leafFar);
  // Near to far at 34 m, dithered across 8 m (a hard swap changed 2% of
  // the picture in one frame).
  const levels = crossfade(nearGroup, farGroup, { at: 34, band: 8 });
  levels.update(0);
  return prop({
    lod: { near: levels.group },
    levels,
    update({ eye }) {
      if (eye) levels.update(Math.hypot(eye[0] - p.x, eye[1] - (g0 + 4), eye[2] - p.z));
    },
    surfaces: { trunks, tiles: [rootTile, ...rampTiles], solids: blockers },
    affordances: perch ? [{ id: "milkwood-fork", kind: "perch", ...perch, r: 0.5, hint: "bark worn pale along the top of one low limb" }] : [],
    covers: [{ kind: "crown", x: p.x, z: p.z, r: maxReach * 0.8, y: g0 + 2.5 }],
    crown: { radius: maxReach, top, ground: g0 }, // land-magic: the fireflies' home
  });
}

// An instanced set (one draw), with the per-instance attributes the forest's
// foliage shading reads: anchor height, bent normal, sky occlusion.
function instanced(geometry, material, list, cast) {
  const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, list.length));
  mesh.count = list.length;
  const o = new THREE.Object3D();
  const anchors = new Float32Array(list.length);
  const bends = new Float32Array(list.length * 3);
  const shades = new Float32Array(list.length);
  list.forEach((it, i) => {
    o.position.copy(it.position);
    o.scale.copy(it.scale);
    o.rotation.copy(it.rotation);
    o.updateMatrix();
    mesh.setMatrixAt(i, o.matrix);
    mesh.setColorAt(i, it.color);
    anchors[i] = it.ground ?? it.position.y;
    const b = it.bend ?? new THREE.Vector3(0, 1, 0);
    bends.set([b.x, b.y, b.z], i * 3);
    shades[i] = it.shade ?? 0;
  });
  geometry.setAttribute("anchorHeight", new THREE.InstancedBufferAttribute(anchors, 1));
  geometry.setAttribute("bendNormal", new THREE.InstancedBufferAttribute(bends, 3));
  geometry.setAttribute("canopyShade", new THREE.InstancedBufferAttribute(shades, 1));
  mesh.castShadow = cast;
  mesh.receiveShadow = true;
  mesh.computeBoundingSphere();
  mesh.matrixAutoUpdate = false;
  return mesh;
}

// A milkwood shoot: small, oval, leathery leaves in opposite pairs, each
// pair turned a quarter from the last, on a drawn twiglet (a sliver from
// the origin, set back in the bark, to a point past the last pair), so
// every leaf springs from wood. Each leaf is two triangles folded on its
// midrib (the side points sit below the base-tip line) and curving down at
// the tip. Seven leaves and the twiglet: 15 triangles (the old fourteen
// hung round no stem; 2,550 shoots keep the near crown under 40k).
// `detail` 0: three broad cards on the same sliver, for distance (7).
export function milkwoodShootGeometry(leaves = 8, detail = 1) {
  const positions = [];
  const colours = [];
  const flutter = [];
  const index = [];
  const random = seededRandom(31);
  const base = new THREE.Color();
  const pairs = Math.ceil(leaves / 2);
  const top = (pairs - 1) * 0.09 + 0.11;
  const vertex = (x, y, z, c, phase, hinge) => {
    positions.push(x, y, z);
    colours.push(c[0], c[1], c[2]);
    flutter.push(phase, hinge);
    return positions.length / 3 - 1;
  };
  // The twiglet.
  const bark = [0.62, 0.55, 0.42], young = [0.8, 0.85, 0.6];
  index.push(vertex(-0.025, 0, 0, bark, 0, 0), vertex(0, top, 0, young, 0, 0.3), vertex(0.025, 0, 0, bark, 0, 0));
  for (let i = 0; i < leaves; i++) {
    const pair = Math.floor(i / 2);
    const side = i % 2 ? 1 : -1;
    const az = pair * Math.PI / 2 + (side > 0 ? Math.PI : 0) + (random() - 0.5) * 0.4;
    const y = pair * 0.09 + 0.05;
    const length = (detail ? 0.34 : 0.62) * (1 - pair * 0.08) * (0.85 + random() * 0.3);
    const width = length * (detail ? 0.5 : 0.75);
    const tilt = 0.5 + random() * 0.4; // up from horizontal
    const dx = Math.cos(az), dz = Math.sin(az);
    const px = -dz, pz = dx;
    // On the twiglet's axis: the petiole leaves the wood.
    const along = (t, lift) => [dx * length * t * Math.cos(tilt * (1 - t * 0.8)), y + length * t * Math.sin(tilt) * (1 - t * 0.7) + lift, dz * length * t * Math.cos(tilt * (1 - t * 0.8))];
    const tone = 0.85 + random() * 0.3 + pair * 0.05;
    base.setRGB(tone, tone * (1.02 + pair * 0.015), tone * 0.95);
    const c = [base.r, base.g, base.b], rib = [base.r * 1.08, base.g * 1.1, base.b * 1.02];
    const phase = i / leaves;
    const fold = width * 0.18;
    const [ax, ay, az2] = along(0, 0);
    const [mx, my, mz] = along(0.45, fold);
    const [tx, ty, tz] = along(1, -length * 0.08);
    const o = vertex(ax, ay, az2, rib, phase, 0);
    const l = vertex(mx + px * width / 2, my - fold, mz + pz * width / 2, c, phase, 0.7);
    const r = vertex(mx - px * width / 2, my - fold, mz - pz * width / 2, c, phase, 0.7);
    const t = vertex(tx, ty, tz, rib, phase, 1);
    index.push(o, l, t, o, t, r);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
  g.setAttribute("leafFlutter", new THREE.Float32BufferAttribute(flutter, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

// A tress of Usnea: two crossed, tapering ribbons hanging from y = 0 to
// y = −1 (scaled per instance), a little kinked.
function beardGeometry() {
  const positions = [];
  const colours = [];
  const index = [];
  for (let r = 0; r < 2; r++) {
    const a = r * Math.PI / 2;
    const ax = Math.cos(a), az = Math.sin(a);
    const o = positions.length / 3;
    const n = 4;
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      const w = 0.028 * (1 - t * 0.7);
      const kink = Math.sin(t * 7 + r) * 0.03;
      positions.push(-ax * w + kink, -t, -az * w, ax * w + kink, -t, az * w);
      const shade = 0.85 + t * 0.2;
      colours.push(shade, shade, shade, shade, shade, shade);
      if (k < n) index.push(o + k * 2, o + k * 2 + 2, o + k * 2 + 1, o + k * 2 + 1, o + k * 2 + 2, o + k * 2 + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

// The bole's radius at height fraction t (0 foot … 1 crown) and angle a:
// fluted, flared at the foot into buttress roots, closing over at the crown
// where the limbs take its girth.
function boleRadius(t, a) {
  const flute = 1 + 0.16 * Math.sin(a * 5 + t * 1.5) * (1 - t * 0.5) + 0.35 * Math.pow(Math.max(0, Math.sin(a * 5 + 0.7)), 4) * (1 - smooth01(0, 0.35, t));
  return (0.95 + (1 - smooth01(0, 0.3, t)) * 0.55 - t * 0.15) * flute * (1 - smooth01(0.75, 1, t) * 0.75);
}

// Sculpted ancient milkwood bole (photo 28): irregular asymmetric folds,
// hollows, burls and buttress roots (non-periodic), within rootTile's envelope.
function milkwoodBoleRadius(t, a) {
  const base = boleRadius(t, a);
  const fold = (0.11 * Math.sin(a * 5 - t * 2.3 + 0.6) + 0.07 * Math.cos(a * 3 + t * 3.9 - 1.1)) * (1 - t * 0.35);
  const hollowA = Math.pow(Math.max(0, Math.sin(a * 2 + t * 1.4 + 0.9)), 3);
  const hollowB = Math.pow(Math.max(0, Math.cos(a * 3 - t * 2.1 - 0.4)), 4);
  const hollow = -(0.14 * hollowA + 0.10 * hollowB) * smooth01(0.14, 0.42, t) * (1 - smooth01(0.72, 0.95, t));
  const burl = 0.07 * Math.sin(a * 4 + t * 7.3 + Math.sin(a * 2) * 0.9) * Math.sin(t * Math.PI);
  return base * (1 + fold + hollow + burl);
}
