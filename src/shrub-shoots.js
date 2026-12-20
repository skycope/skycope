// The joined frame's shrub shoots (Sky's photos 06, 08, 16, 43), grown, not
// placed. Each shoot starts as a few stems of different vigour from the
// card's foot; every step a stem leans toward the light, away from its
// neighbours and by chance; buds break into side twigs where there is room
// and choose their way among a few tries by light and crowding; twigs stop
// at different lengths. Leaves crowd the last few centimetres of each twig
// in a loose rosette, from bud at the tip to full a few nodes down, each
// turned, tilted, folded and curled its own way; lower down the twig is
// mostly bare. A few leaves are yellowed, worn at the tip, chewed or gone.
//
// The shoots are drawn in 3D, looked at face-on through the card and
// rasterised with depth: leaves turn face on, edge on and foreshortened by
// themselves, and those behind the stems are darker (inside the bush). A
// midrib and a pale margin are baked in. Four different shoots fill a 2x2
// atlas; shrubMassGeometry gives each card one of them, mirrored or not.
//
// Layout of a tile: u across the card, v from its foot (row 0) to its tip;
// linear values, tinted by the vertex and instance colours. The atlas's
// mean colour is held to the old shootMap's, so a bush keeps its colour at
// distance. Live keeps shootMap (forest.js `joinedForms`).
import * as THREE from "three";
import { seededRandom } from "./random.js";

// A card is about 0.75 as wide as it is long at the nearest detail
// (shrubMassGeometry, a bush's spread about 1.2 its height), but most are
// seen at a slant, folded and rolled: drawn on a card 0.5 wide, a leaf
// reads as an oval on average instead of a streak.
export const SHOOT_CARD_ASPECT = 0.5;
// The old shootMap's mean covered colour (linear 0-255).
const MEAN_GROWN = [150, 152, 138];

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => mul(a, 1 / Math.max(1e-9, Math.hypot(a[0], a[1], a[2])));
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// Rotate v about unit axis k by angle a (Rodrigues).
function rotate(v, k, a) {
  const c = Math.cos(a), s = Math.sin(a);
  return add(add(mul(v, c), mul(cross(k, v), s)), mul(k, dot(k, v) * (1 - c)));
}
function perpendicular(d) {
  const p = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  return norm(cross(d, p));
}

// ---------------------------------------------------------------- growth
// Shoot space: x across the card (-ASPECT/2 .. ASPECT/2), y up from the
// card's foot (0) to its tip (1), z toward the eye.
// Four families, a row of the atlas each, in two variants (columns); a
// bush draws all its cards from one family (forest.js, the instance's
// shoot family): it reads as one kind of plant.
export const FAMILIES = ["whorls", "coral", "silver", "cushion"];
const W06 = { stems: 5, leaf: 0.1, width: 0.52, obovate: 0.35, point: 0.15, rosette: 0.26, branch: 0.16, lean: 0.25, up: 0.14, angle: 1.0, low: 0.16, buds: 0.6 };
// Photo 08 (and 09 close): 6-10 upright stems a bush, packed with oval
// leaves spiralling up them, hugging the stem; over the top fifth the
// leaves turn yellow then coral; pale stems show between; waxy leaves,
// nicked and worn.
const C08 = { stems: 3, leaf: 0.09, width: 0.52, obovate: 0.12, point: 0.25, rosette: 0.8, branch: 0.02, lean: 0.05, up: 0.6, angle: 0.42, dense: 1.05, low: 0.04, buds: 0, coral: 1, base: [146, 158, 140], wood: [184, 164, 128], chew: 0.22, worn: 0.28 };
// Photo 10: silver, felted, matt, small narrow leaves, tight white bud
// heads at the tips.
const S10 = { stems: 3, leaf: 0.15, width: 0.56, obovate: 0.3, point: 0.15, rosette: 0.34, branch: 0.12, lean: 0.25, up: 0.2, angle: 0.75, dense: 1.5, low: 0.06, buds: 1.0, bud: [232, 230, 218], budSize: 3.4, base: [124, 136, 122], wood: [70, 60, 50] };
const STYLES = [
  // Photo 06: rounded obovate leaves in whorls at the twig ends, newest
  // smallest and palest, a bushy spray.
  { ...W06, seed: 11 },
  { ...W06, stems: 5, branch: 0.2, seed: 71 },
  { ...C08, seed: 23 },
  { ...C08, stems: 4, lean: 0.08, seed: 29 },
  { ...S10, seed: 41 },
  { ...S10, stems: 4, branch: 0.26, seed: 47 },
  // Photo 16/43: a dense cushion shoot, small leaves, many short twigs.
  { stems: 4, leaf: 0.09, width: 0.46, obovate: 0.25, point: 0.3, rosette: 0.22, branch: 0.24, lean: 0.3, up: 0.12, angle: 0.9, low: 0.22, buds: 0.35, seed: 37 },
  // Lopsided: one long leaning stem with a straggler sticking out.
  { stems: 3, leaf: 0.105, width: 0.42, obovate: 0.2, point: 0.35, rosette: 0.3, branch: 0.14, lean: 0.35, up: 0.11, angle: 0.85, low: 0.16, buds: 0.3, seed: 53, straggler: true },
];

function growShoot(style) {
  const random = seededRandom(style.seed * 7919 + 13);
  const rnd = (a, b) => a + (b - a) * random();
  const half = SHOOT_CARD_ASPECT / 2;
  const twigs = [];            // { points: [[x,y,z]], radius0, radius1, depth }
  const crowd = [];            // points for crowding
  const crowdAt = (p, r = 0.07) => {
    let c = 0;
    for (const q of crowd) {
      const d2 = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
      if (d2 < 9 * r * r) c += Math.exp(-d2 / (r * r));
    }
    return c;
  };
  // Score a direction from p: toward light (up and out), away from the
  // crowd, inside the card, plus chance.
  const score = (p, d, reach) => {
    const q = add(p, mul(d, reach));
    let s = d[1] * 1.1 + 0.35 * Math.abs(d[0]) - 0.45 * crowdAt(q) + rnd(-0.45, 0.45);
    const over = Math.max(0, Math.abs(q[0]) - half * 0.86) + Math.max(0, q[1] - 0.97) + Math.max(0, Math.abs(q[2]) - 0.35);
    return s - 30 * over - (q[1] < 0.05 ? 5 : 0);
  };
  const pending = [];
  // Stems from the foot: different vigour (length), lean and age.
  for (let i = 0; i < style.stems; i++) {
    const side = (i / Math.max(1, style.stems - 1) - 0.5) * 2;
    const lean = side * style.lean * rnd(0.4, 1.1) + rnd(-0.1, 0.1);
    const dir = norm([lean, 1, rnd(-0.35, 0.35)]);
    const vigour = i === 0 ? rnd(0.95, 1.05) : rnd(0.55, 1.0);
    pending.push({ p: [side * 0.07 + rnd(-0.02, 0.02), rnd(0, 0.02), rnd(-0.03, 0.03)], d: dir, length: vigour * 1.08, radius: rnd(0.0062, 0.0085) * (0.7 + 0.3 * vigour), depth: 0 });
  }
  if (style.straggler) pending.push({ p: [0.01, 0.05, 0.0], d: norm([0.75, 1, -0.1]), length: 1.1, radius: 0.007, depth: 1 });
  const step = 0.018;
  while (pending.length) {
    const tw = pending.shift();
    let { p, d } = tw;
    const points = [p];
    let s = 0;
    // Curvature has memory: a stem bends one way for a while.
    let bend = norm([rnd(-1, 1), rnd(-0.2, 0.2), rnd(-1, 1)]);
    while (s < tw.length) {
      if (random() < 0.12) bend = norm(add(bend, [rnd(-1, 1), 0, rnd(-1, 1)]));
      let nd = add(d, add(mul([0, 1, 0], style.up * (0.6 + 0.8 * (1 - d[1]))), mul(bend, 0.06)));
      // Away from the crowd ahead and from the card's sides.
      const ahead = add(p, mul(d, 0.05));
      const gx = crowdAt(add(ahead, [0.02, 0, 0])) - crowdAt(add(ahead, [-0.02, 0, 0]));
      const gz = crowdAt(add(ahead, [0, 0, 0.02])) - crowdAt(add(ahead, [0, 0, -0.02]));
      nd = add(nd, [-0.12 * gx, 0, -0.12 * gz]);
      if (Math.abs(ahead[0]) > half * 0.78) { nd[0] -= Math.sign(ahead[0]) * 0.2; nd[1] += 0.15; }
      if (Math.abs(ahead[2]) > 0.3) nd[2] -= Math.sign(ahead[2]) * 0.2;
      d = norm(nd);
      const np = add(p, mul(d, step));
      if (np[1] > 0.985 || Math.abs(np[0]) > half * 0.97) break;
      p = np; points.push(p); s += step;
      crowd.push(p);
      // A bud breaks where it has room: more often higher up and on
      // younger wood; it tries a few ways and takes the best.
      const frac = s / tw.length;
      // Low down, short leafy side shoots close the shrub into a cushion
      // (photo 43): no long bare stems.
      if (tw.depth < 3 && p[1] < 0.5 && p[1] > 0.04 && random() < (style.low ?? 0)) {
        const axis = rotate(perpendicular(d), d, rnd(0, Math.PI * 2));
        let best = null, bestScore = -1e9;
        for (let k = 0; k < 5; k++) {
          const cand = norm(rotate(d, rotate(perpendicular(d), d, rnd(0, Math.PI * 2)), rnd(0.5, 1.1)));
          const sc = score(p, cand, 0.08);
          if (sc > bestScore) { bestScore = sc; best = cand; }
        }
        if (bestScore > -2) pending.push({ p, d: best, length: rnd(0.07, 0.2), radius: tw.radius * 0.5, depth: 3 });
      } else if (tw.depth < 3 && frac > 0.22 && frac < 0.9 && random() < style.branch * (tw.depth ? 0.8 : 1) * (0.4 + p[1])) {
        let best = null, bestScore = -1e9;
        const reach = (tw.length - s) * 0.5;
        for (let k = 0; k < 7; k++) {
          const axis = rotate(perpendicular(d), d, rnd(0, Math.PI * 2));
          const cand = norm(rotate(d, axis, rnd(0.45, 1.0)));
          const sc = score(p, cand, Math.max(0.06, reach));
          if (sc > bestScore) { bestScore = sc; best = cand; }
        }
        const len = (tw.length - s) * rnd(0.35, 0.8);
        if (len > 0.07 && bestScore > -2) pending.push({ p, d: best, length: len, radius: tw.radius * rnd(0.55, 0.75), depth: tw.depth + 1 });
      }
    }
    if (points.length > 2) twigs.push({ points, radius0: tw.radius, depth: tw.depth });
  }

  // Leaves: crowded toward each twig's end, sparse and old lower down.
  const leaves = [];
  for (const tw of twigs) {
    const pts = tw.points, n = pts.length;
    const lengthAll = (n - 1) * step;
    // A cluster of round, pale buds at some tips (photo 06).
    if (random() < (style.buds ?? 0)) {
      const tip = pts[n - 1], T = norm(sub(pts[n - 1], pts[Math.max(0, n - 3)]));
      const count = 3 + Math.floor(random() * 4);
      for (let b = 0; b < count; b++) {
        const R = rotate(perpendicular(T), T, rnd(0, Math.PI * 2));
        leaves.push({
          at: add(tip, mul(T, rnd(-0.008, 0.004))), T, R, theta: rnd(0.2, 0.9), size: rnd(0.014, 0.024) * (style.budSize ?? 1), young: 1, node: 0, budRGB: style.bud ?? null, coral: 0, baseRGB: null,
          twist: rnd(-1, 1), curl: 0, fold: 0.3, width: 0.95, obovate: 0.5, point: 0, tone: rnd(1.0, 1.1),
          yellow: 0, worn: 0, chew: null, old: 0, bud: 1, rim: rnd(0.2, 0.6),
        });
      }
    }
    const leafy = Math.min(lengthAll * 0.85, style.rosette * rnd(0.6, 1.3));
    let az = rnd(0, Math.PI * 2);
    // Nodes from the tip down: closer at the tip.
    let fromTip = 0.004, node = 0;
    while (fromTip < lengthAll - 0.03) {
      const inRosette = fromTip < leafy;
      const k = Math.min(n - 2, Math.max(0, Math.round((lengthAll - fromTip) / step)));
      const at = pts[k], T = norm(sub(pts[Math.min(n - 1, k + 1)], pts[Math.max(0, k - 1)]));
      az += 2.39996 + rnd(-0.35, 0.35);
      const spacing = (inRosette ? 0.006 + 0.022 * (fromTip / Math.max(leafy, 1e-3)) : rnd(0.025, 0.05)) * (style.dense ?? 1);
      fromTip += spacing * rnd(0.75, 1.25);
      // Lower down most leaves have fallen.
      if (!inRosette && random() < 0.5) { node++; continue; }
      if (random() < 0.07) { node++; continue; }   // gone
      const R = rotate(perpendicular(T), T, az);
      // Insertion angle: hugging the stem at the tip, open lower down.
      const open = inRosette ? smooth(0, leafy * 0.8, fromTip) : 1;
      const theta = 0.12 + open * rnd(0.55, 1.05) * style.angle + rnd(-0.12, 0.12);
      const size = style.leaf * Math.min(1, 0.14 + 0.2 * node) * rnd(0.78, 1.15) * (inRosette ? 1 : rnd(0.85, 1.05));
      const young = 1 - Math.min(1, node / 6);
      leaves.push({
        at, T, R, theta, size, young, node,
        twist: rnd(-0.35, 0.35), curl: rnd(-0.4, 0.25), fold: rnd(0, 0.4),
        width: style.width * rnd(0.85, 1.15), obovate: style.obovate, point: style.point,
        tone: rnd(0.86, 1.12),
        yellow: !inRosette && random() < 0.35 ? rnd(0.4, 1) : random() < 0.04 ? rnd(0.5, 1) : 0,
        worn: random() < (style.worn ?? 0.12) ? rnd(0.3, 1) : 0,
        chew: random() < (style.chew ?? 0.08) ? [rnd(0.35, 0.8), random() < 0.5 ? -1 : 1, rnd(0.1, 0.2)] : null,
        // Photo 08: over the top fifth, through yellow to coral.
        coral: style.coral ? smooth(0.68, 0.93, at[1] + rnd(-0.05, 0.05)) : 0,
        baseRGB: style.base ?? null,
        old: inRosette ? 0 : 1,
        // How thin and bright its margin is: leaf by leaf.
        rim: rnd(0.2, 1),
      });
      node++;
    }
  }
  return { twigs, leaves, style };
}

// ---------------------------------------------------------------- drawing
// Triangles carry per-vertex [x, y, z, a, b, shade]: (a, b) are leaf
// space (across -1..1, along 0..1) or for wood (across, woodiness).
function buildTriangles(shoot) {
  const tris = [];   // { v: [v0, v1, v2], kind, leaf }
  const light = norm([-0.35, 0.8, 0.55]);
  for (const tw of shoot.twigs) {
    const pts = tw.points, n = pts.length;
    for (let i = 0; i < n - 1; i++) {
      const p0 = pts[i], p1 = pts[i + 1];
      const r0 = tw.radius0 * (1 - 0.8 * i / n), r1 = tw.radius0 * (1 - 0.8 * (i + 1) / n);
      const d = norm(sub(p1, p0));
      // A ribbon facing the eye (z), as wide as the twig.
      const side = norm([-d[1], d[0], 0]);
      const wood0 = Math.min(1, tw.radius0 / 0.008) * (1 - i / n), wood1 = Math.min(1, tw.radius0 / 0.008) * (1 - (i + 1) / n);
      const shade = 0.8 + 0.2 * d[1];
      const a = [...add(p0, mul(side, -r0)), -1, wood0, shade];
      const b = [...add(p0, mul(side, r0)), 1, wood0, shade];
      const c = [...add(p1, mul(side, -r1)), -1, wood1, shade];
      const e = [...add(p1, mul(side, r1)), 1, wood1, shade];
      // Round caps: overlap the next segment a little.
      tris.push({ v: [a, b, c], kind: 0, twig: tw, side }, { v: [b, e, c], kind: 0, twig: tw, side });
    }
  }
  for (const lf of shoot.leaves) {
    const { at, T, R } = lf;
    // Leaf direction: from the stem by the insertion angle.
    let D = norm(add(mul(T, Math.cos(lf.theta)), mul(R, Math.sin(lf.theta))));
    // Blade side: around the stem, twisted about the leaf's own axis.
    let B = norm(cross(T, R));
    B = rotate(B, D, lf.twist);
    let N = norm(cross(B, D));
    const rows = 7, len = lf.size;
    const spine = [], sides = [], normals = [];
    let p = add(at, mul(D, len * 0.05));
    const curlAxis = B;
    for (let r = 0; r <= rows; r++) {
      const t = r / rows;
      spine.push(p); sides.push(B); normals.push(N);
      // Curl: the blade bends about its side axis along its length.
      const dir = rotate(D, curlAxis, lf.curl * t);
      p = add(p, mul(dir, len / rows));
      if (r === rows) break;
    }
    const half = (t) => {
      // Elliptic to obovate, blunt or pointed at the tip, narrow foot.
      const s = Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(t, 1 - 0.35 * lf.obovate))), 0.75 - 0.35 * lf.point);
      return 0.5 * lf.width * len * s * (t < 0.1 ? 0.4 + 6 * t : 1);
    };
    // Visible face: the underside is paler and greyer.
    for (let r = 0; r < rows; r++) {
      const ta = r / rows, tb = (r + 1) / rows;
      const row = (t, i) => {
        const w = half(t);
        const fold = lf.fold * w;
        const shade = lf.shadeN;
        const mid = [...spine[i], 0, t, 0];
        const left = [...add(add(spine[i], mul(sides[i], -w)), mul(normals[i], fold)), -1, t, 0];
        const right = [...add(add(spine[i], mul(sides[i], w)), mul(normals[i], fold)), 1, t, 0];
        return [left, mid, right];
      };
      const A = row(ta, r), C = row(tb, r + 1);
      tris.push({ v: [A[0], A[1], C[0]], kind: 1, leaf: lf, n: norm(cross(sub(A[1], A[0]), sub(C[0], A[0]))) });
      tris.push({ v: [A[1], C[1], C[0]], kind: 1, leaf: lf, n: norm(cross(sub(C[1], A[1]), sub(C[0], A[1]))) });
      tris.push({ v: [A[1], A[2], C[1]], kind: 1, leaf: lf, n: norm(cross(sub(A[2], A[1]), sub(C[1], A[1]))) });
      tris.push({ v: [A[2], C[2], C[1]], kind: 1, leaf: lf, n: norm(cross(sub(C[2], A[2]), sub(C[1], A[2]))) });
    }
    lf.N = N;
  }
  for (const t of tris) if (t.kind === 1) {
    const n = t.n[2] < 0 ? mul(t.n, -1) : t.n;
    t.under = dot(t.n, t.leaf.N) * (t.n[2] < 0 ? -1 : 1) < 0;
    t.shade = 0.6 + 0.55 * Math.max(0, dot(n, light)) + 0.1 * (n[1] > 0 ? n[1] : 0);
    t.edgeOn = 1 - Math.abs(t.n[2]);
    t.base = leafBase(t.leaf, t.under);
  }
  return tris;
}

// Olive to grey-green, not lime; young tips paler, not yellow.
const LEAF = [160, 164, 126], WOOD = [128, 112, 94], YOUNG = [204, 206, 160], YELLOW = [190, 176, 112], WORN = [140, 104, 80];
// A leaf's own colour, before its texel's place on it: worked out once.
const CORAL_MID = [214, 186, 92], CORAL = [222, 104, 76];
function leafBase(lf, under) {
  const c = [0, 0, 0];
  const own = lf.baseRGB ?? LEAF;
  if (lf.budRGB) return lf.budRGB.slice();
  for (let i = 0; i < 3; i++) {
    let x = own[i] * lf.tone * (1 - lf.old * 0.1);
    x += (YOUNG[i] - x) * lf.young * 0.85;
    x += (YELLOW[i] - x) * lf.yellow * 0.6;
    if (lf.coral) {
      const k = lf.coral;
      x += (CORAL_MID[i] - x) * Math.min(1, k * 2) * 0.8;
      x += (CORAL[i] - x) * Math.max(0, k * 2 - 1) * 0.85;
    }
    c[i] = x;
  }
  // Undersides darker and greyer (photo 10): leaves separate from what lies behind.
  if (under) { const g = (c[0] + c[1] + c[2]) / 3; for (let i = 0; i < 3; i++) c[i] = c[i] * 0.5 + g * 0.14; }
  return c;
}
const MARGIN = [240, 236, 170], MARGIN_K = [0.4, 0.34, 0.12];
function leafColour(t, a, b, z, out) {
  const lf = t.leaf, base = t.base;
  // Worn, red-brown tip on a few.
  const wornT = lf.worn ? lf.worn * smooth(0.65, 0.95, b) * 0.8 : 0;
  const across = Math.abs(a);
  // A lighter midrib and a pale, yellowish margin.
  const rib = 1 + 0.28 * (1 - smooth(0.03, 0.1, across)) * (1 - 0.5 * lf.young);
  const margin = across > 0.7 ? smooth(0.7, 0.95, across) * (1 - smooth(0.93, 1, b)) : 0;
  // (Albedo only: light, facing and depth are the shading's, from the
  // shoot data.)
  // Side veins, six a side, angled to the tip (photos 04, 29): a little
  // paler on the face, and they hold back the light through the blade.
  const vk = (b * 6.5 - 0.55 * across) % 1;
  const vein = lf.bud ? 0 : smooth(0.82, 0.96, Math.abs(vk - 0.5) * 2) * smooth(0.1, 0.22, across) * (1 - smooth(0.75, 0.92, across)) * smooth(0.06, 0.16, b);
  for (let i = 0; i < 3; i++) {
    let x = base[i] + (WORN[i] - base[i]) * wornT;
    x *= rib * (1 + 0.06 * vein);
    x += margin * MARGIN_K[i] * (MARGIN[i] - x);
    out[i] = x;
  }
  // How thin: light through it, the margin most, the midrib least.
  return 0.72 + 0.1 * lf.young - 0.32 * (1 - smooth(0.04, 0.14, across)) - 0.16 * vein + 0.28 * margin * (0.35 + 0.65 * lf.rim);
}
let woodRGB = WOOD;   // (the shoot being drawn: its style's wood)
function woodColour(t, a, b, z, out) {
  const w = smooth(0.15, 0.6, Math.min(1, b));
  for (let i = 0; i < 3; i++) out[i] = (LEAF[i] + (woodRGB[i] - LEAF[i]) * w) * 0.85;
  return 0;
}

// Rasterise one shoot into a tile (size px, supersampled ss x ss).
function drawShoot(shoot, size, ss) {
  const S = size * ss, W = SHOOT_CARD_ASPECT;
  woodRGB = shoot.style.wood ?? WOOD;
  // Deferred: the depth test keeps, per sample, the nearest triangle and
  // its leaf-space (a, b); colour is worked out once per visible sample.
  const zbuf = new Float32Array(S * S).fill(-1e9);
  const ids = new Int32Array(S * S).fill(-1);
  const ab = new Float32Array(S * S * 2);
  // A leaf that would be cut by the card's edge is not grown there.
  const outside = new Set();
  const all = buildTriangles(shoot);
  for (const t of all) if (t.kind === 1) for (const v of t.v) if (Math.abs(v[0]) > W * 0.49 || v[1] > 0.995 || v[1] < 0.003) outside.add(t.leaf);
  const tris = all.filter((t) => t.kind !== 1 || !outside.has(t.leaf));
  const X = (x) => (x / W + 0.5) * S, Y = (y) => y * S;
  tris.forEach((t, id) => {
    const [v0, v1, v2] = t.v;
    const x0 = X(v0[0]), y0 = Y(v0[1]), x1 = X(v1[0]), y1 = Y(v1[1]), x2 = X(v2[0]), y2 = Y(v2[1]);
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (Math.abs(area) < 1e-9) return;
    const inv = 1 / area;
    const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2))), maxX = Math.min(S - 1, Math.ceil(Math.max(x0, x1, x2)));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2))), maxY = Math.min(S - 1, Math.ceil(Math.max(y0, y1, y2)));
    const chew = t.kind === 1 ? t.leaf.chew : null;
    for (let j = minY; j <= maxY; j++) {
      const py = j + 0.5;
      for (let i = minX; i <= maxX; i++) {
        const px = i + 0.5;
        const w0 = ((x1 - px) * (y2 - py) - (x2 - px) * (y1 - py)) * inv;
        if (w0 < 0) continue;
        const w1 = ((x2 - px) * (y0 - py) - (x0 - px) * (y2 - py)) * inv;
        const w2 = 1 - w0 - w1;
        if (w1 < 0 || w2 < 0) continue;
        const z = w0 * v0[2] + w1 * v1[2] + w2 * v2[2];
        const o = j * S + i;
        if (z <= zbuf[o]) continue;
        const a = w0 * v0[3] + w1 * v1[3] + w2 * v2[3], b = w0 * v0[4] + w1 * v1[4] + w2 * v2[4];
        if (chew && Math.hypot((a - chew[1] * 1.05) * 0.5, b - chew[0]) < chew[2]) continue;
        zbuf[o] = z; ids[o] = id; ab[o * 2] = a; ab[o * 2 + 1] = b;
      }
    }
  });
  // Resolve: shade each visible sample; contact shade where a nearer
  // surface lies just beside it (at the final texel's scale).
  const out = new Float32Array(size * size * 4);
  // data: the visible face's normal across (u) and along (v) the card,
  // how deep in the shoot (0 out in the light, 1 deep inside) and how
  // thin (light through it).
  const data = new Float32Array(size * size * 4);
  const reach = Math.max(1, ss);
  const c = [0, 0, 0];
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    let r = 0, g = 0, b = 0, n = 0, nx = 0, ny = 0, dp = 0, th = 0;
    for (let sj = 0; sj < ss; sj++) for (let si = 0; si < ss; si++) {
      const x = i * ss + si, y = j * ss + sj, o = y * S + x;
      const id = ids[o];
      if (id < 0) continue;
      const t = tris[id], z = zbuf[o];
      const thin = t.kind === 1 ? leafColour(t, ab[o * 2], ab[o * 2 + 1], z, c) : woodColour(t, ab[o * 2], ab[o * 2 + 1], z, c);
      if (t.kind === 1) {
        const fn = t.n[2] < 0 ? -1 : 1;
        nx += t.n[0] * fn; ny += t.n[1] * fn;
      } else {
        const aa = ab[o * 2] * 0.75;
        nx += t.side[0] * aa; ny += t.side[1] * aa;
      }
      th += thin;
      let occl = 0;
      if (x >= 2 * reach && y >= 2 * reach && x < S - 2 * reach && y < S - 2 * reach) {
        const d = 2 * reach;
        if (zbuf[o + d] > z + 0.012) occl++;
        if (zbuf[o - d] > z + 0.012) occl++;
        if (zbuf[o + d * S] > z + 0.012) occl++;
        if (zbuf[o - d * S] > z + 0.012) occl++;
      }
      dp += Math.min(1, 0.65 * (1 - smooth(-0.3, 0.12, z)) + 0.12 * occl + 0.15 * (1 - y / S));
      r += c[0]; g += c[1]; b += c[2]; n++;
    }
    const o = (j * size + i) * 4;
    if (n) {
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n;
      data[o] = nx / n; data[o + 1] = ny / n; data[o + 2] = dp / n; data[o + 3] = th / n;
    } else { data[o + 2] = 0.4; data[o + 3] = 0.7; }
    out[o + 3] = n / (ss * ss);
  }
  return { out, data };
}

// Growth is the same every time (seeded): grown once per style.
const grownCache = new Map();
function grown(style) {
  if (!grownCache.has(style)) grownCache.set(style, growShoot(style));
  return grownCache.get(style);
}

// Where each shoot's thickest stem stands at its foot (u across the tile,
// at v about .03 to .06), for the wood strip at a bush's foot.
export function shrubShootWood() {
  return STYLES.map((style) => {
    const { twigs } = grown(style);
    const main = twigs.filter((t) => t.depth === 0).sort((a, b) => b.radius0 - a.radius0)[0];
    const p = main.points.find((q) => q[1] > 0.045) ?? main.points[0];
    return p[0] / SHOOT_CARD_ASPECT + 0.5;
  });
}

// The four shoots, each tile `size` texels, as float RGBA (alpha 0-1).
export function shrubShootTiles(size = 384, ss = 2) {
  return STYLES.map((style) => drawShoot(grown(style), size, ss));
}

// The atlas texture: 2x2 tiles of `size` (tile k at column k & 1, row k >> 1).
// The atlas: 2x2 tiles of `size` (tile k at column k & 1, row k >> 1) of
// albedo, as a texture; its shoot data (same layout) in
// texture.userData.shootData, rgba8: normal across and along the card
// (0.5 + 0.5 n), depth, thinness. pack.js puts the data beside the albedo
// in one texture (u + 0.5), so the shading reads it with no new binding.
export function shrubShootAtlas(size = 384) {
  const tiles = shrubShootTiles(size);
  const cols = 2, rows = STYLES.length / 2;
  const w = size * cols, h = size * rows;
  const pixels = new Uint8Array(w * h * 4), info = new Uint8Array(w * h * 4);
  // Mean albedo held near the old map's, a little greyer.
  const sum = [0, 0, 0]; let cover = 0;
  for (const { out: t } of tiles) for (let o = 0; o < t.length; o += 4) { cover += t[o + 3]; for (let c = 0; c < 3; c++) sum[c] += t[o + c] * t[o + 3]; }
  const gain = sum.map((x, c) => MEAN_GROWN[c] / (x / cover));
  const byte = (x) => Math.max(0, Math.min(255, Math.round(x * 255)));
  // Every family's tile has stem at the foot where the first family's main
  // stem stands: the cards' wood strip samples it there (plant-forms.js).
  const woodU = shrubShootWood();
  tiles.forEach(({ out: t, data }, k) => {
    const ox = (k & 1) * size, oy = (k >> 1) * size;
    const wu = woodU[k & 1] * size;
    const wood = STYLES[k].wood ?? WOOD;
    for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
      const s = (j * size + i) * 4, d = ((oy + j) * w + ox + i) * 4;
      let a = t[s + 3];
      const strip = j < size * 0.08 && Math.abs(i + 0.5 - wu) < size * 0.012 && a < 0.6;
      if (strip) {
        for (let c = 0; c < 3; c++) pixels[d + c] = Math.min(255, Math.round(wood[c] * 0.85 * gain[c]));
        a = 1;
        info[d] = 128; info[d + 1] = 128; info[d + 2] = byte(0.85); info[d + 3] = 0;
      } else {
        for (let c = 0; c < 3; c++) pixels[d + c] = a > 0 ? Math.min(255, Math.round(t[s + c] * gain[c])) : Math.round(MEAN_GROWN[c]);
        info[d] = byte(0.5 + 0.5 * data[s]); info[d + 1] = byte(0.5 + 0.5 * data[s + 1]);
        info[d + 2] = byte(data[s + 2]); info[d + 3] = byte(data[s + 3]);
      }
      pixels[d + 3] = Math.round(a * 255);
    }
  });
  const texture = new THREE.DataTexture(pixels, w, h);
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  texture.userData.shootData = { data: info, width: w, height: h };
  return texture;
}
