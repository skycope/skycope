import * as THREE from "three";
import { seededRandom } from "./random.js";

// Unit plant organs, built once and instanced thousands of times (forest.js).
// Each is grown the way the organ grows, not modelled as a shape: blades
// arch from a crown, pinnae shorten along a rachis, succulent leaves keel and
// recurve, needles spiral up a shoot. Vertex colour carries the organ's own
// gradients (a dark sheath, a dry tip, a pale bract base) and multiplies the
// instance colour; `leafFlutter` (phase, hinge weight) lets every blade or
// leaflet flutter on its own stalk.

const GOLDEN_ANGLE = 2.39996;

export function mesher() {
  const positions = [];
  const colours = [];
  const flutter = [];
  const indices = [];
  return {
    positions,
    colours,
    flutter,
    indices,
    vertex(p, colour, phase = 0, hinge = 0) {
      positions.push(p.x, p.y, p.z);
      colours.push(colour[0], colour[1], colour[2]);
      flutter.push(phase, hinge);
      return positions.length / 3 - 1;
    },
    tri(a, b, c) {
      indices.push(a, b, c);
    },
    finish() {
      return finish(positions, indices, colours, flutter);
    },
  };
}

// An open tapered tube of `sides` faces from `a` to `b`, radius `r0` to
// `r1` (0: it closes to a point at `b`): a twig, culm, rachis or stalk drawn
// by construction, so every organ on it has something to grow from. Its
// colour runs from `c0` to `c1`; it flutters with its organs from `hinge0`
// to `hinge1`. `roll` turns the section about the axis.
// `cap` closes the base (where it sits in its host's wood, so the
// attachment point is on the drawn form).
export function tube(m, a, b, r0, r1, c0, c1, { sides = 3, phase = 0, hinge0 = 0, hinge1 = 0, roll = 0, cap = false } = {}) {
  const axis = b.clone().sub(a).normalize();
  const u = Math.abs(axis.y) < 0.9 ? new THREE.Vector3(0, 1, 0).cross(axis).normalize() : new THREE.Vector3(1, 0, 0).cross(axis).normalize();
  const v = axis.clone().cross(u);
  const ring = (centre, r, colour, hinge) => Array.from({ length: sides }, (_, k) => {
    const angle = roll + (k / sides) * Math.PI * 2;
    return m.vertex(centre.clone().addScaledVector(u, Math.cos(angle) * r).addScaledVector(v, Math.sin(angle) * r), colour, phase, hinge);
  });
  const lower = ring(a, r0, c0, hinge0);
  if (cap) for (let k = 1; k + 1 < sides; k++) m.tri(lower[0], lower[k + 1], lower[k]);
  if (r1 > 0) {
    const upper = ring(b, r1, c1, hinge1);
    for (let k = 0; k < sides; k++) {
      const k1 = (k + 1) % sides;
      m.tri(lower[k], lower[k1], upper[k]);
      m.tri(lower[k1], upper[k1], upper[k]);
    }
    return upper;
  }
  const tip = m.vertex(b, c1, phase, hinge1);
  for (let k = 0; k < sides; k++) m.tri(lower[k], lower[(k + 1) % sides], tip);
  return [tip];
}

export function finish(positions, indices, colours = null, flutter = null) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  if (colours) geometry.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
  if (flutter) geometry.setAttribute("leafFlutter", new THREE.Float32BufferAttribute(flutter, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

// A grass tuft grown from one crown. Tillers rise close together; the inner
// ones stand, the outer ones arch out and over under their own weight, and
// each twists a little. Blades are 4–7 mm wide at cat scale, sheathed dark
// at the base, green through the middle, and a third dry to straw at the
// tip. Some tufts carry flowering culms: a straight stem with a nodding
// panicle of spikelets. `levels` rows per blade.
export function tuftGeometry(blades = 24, levels = 3, heads = 0) {
  const m = mesher();
  const random = seededRandom(11);
  const widen = Math.sqrt(24 / blades);
  const v = new THREE.Vector3();
  for (let b = 0; b < blades; b++) {
    const azimuth = b * GOLDEN_ANGLE + random() * 0.5;
    // A progressive radial sequence: even the first five tillers
    // include both upright and arching blades. Their tips stay put as
    // the outer LODs drop neighbours instead of restyling the whole tuft.
    const outer = (0.1 + b * 0.41421356237) % 1;
    const lean = 0.05 + Math.pow(outer, 1.3) * 0.75 + random() * 0.15;
    const height = (0.45 + random() * 0.6) * (1 - outer * 0.3);
    const width = (0.009 + random() * 0.006) * widen;
    const twist = (random() - 0.5) * 1.8;
    // Some blades going to straw at the tip (fewer and softer than before:
    // a tuft of mostly-straw blades read as a patchy yellow thatch).
    const dry = random() < 0.2 ? 0.4 + random() * 0.35 : 0;
    const phase = random();
    const out = new THREE.Vector3(Math.cos(azimuth), 0, Math.sin(azimuth));
    const across = new THREE.Vector3(-out.z, 0, out.x);
    const base = out.clone().multiplyScalar(0.01 + outer * 0.05);
    const at = (t) =>
      v.copy(base).addScaledVector(out, lean * height * t * t).setY(height * (t - lean * 0.55 * t * t)).clone();
    const colour = (t) => {
      const k = 0.3 + 0.52 * Math.min(1, t * 1.7);
      const straw = dry * Math.max(0, (t - 0.5) / 0.5);
      return [k * (1 + straw * 1.0), k * (1 + straw * 0.4), k * (1 - straw * 0.2)];
    };
    const first = [];
    for (let i = 0; i < levels; i++) {
      const t = i / levels;
      const p = at(t);
      const a = across.clone().multiplyScalar(Math.cos(twist * t)).addScaledVector(out, Math.sin(twist * t));
      const w = width * (1 - t * 0.7);
      first.push(
        m.vertex(p.clone().addScaledVector(a, -w), colour(t), phase, t * t),
        m.vertex(p.clone().addScaledVector(a, w), colour(t), phase, t * t),
      );
    }
    const tip = m.vertex(at(1), colour(1), phase, 1);
    for (let i = 0; i < levels - 1; i++) {
      const [a, b1, c, d] = [first[i * 2], first[i * 2 + 1], first[i * 2 + 2], first[i * 2 + 3]];
      m.tri(a, c, b1);
      m.tri(b1, c, d);
    }
    m.tri(first[(levels - 1) * 2], tip, first[(levels - 1) * 2 + 1]);
  }
  for (let h = 0; h < heads; h++) {
    // A flowering culm: straight, a little taller than the leaves, with a
    // loose panicle of straw spikelets nodding from its top.
    const azimuth = h * 2.1 + random();
    const lean = 0.08 + random() * 0.12;
    const top = new THREE.Vector3(Math.cos(azimuth) * lean, 1.2 + random() * 0.35, Math.sin(azimuth) * lean);
    const across = new THREE.Vector3(-Math.sin(azimuth), 0, Math.cos(azimuth)).multiplyScalar(0.005);
    const stem = [0.62, 0.6, 0.45];
    const phase = random();
    // A strip, not a needle: a culm tapering to a point vanishes below the
    // spikelets and leaves the panicle hanging in the air.
    const a = m.vertex(across.clone().negate(), stem, phase, 0);
    const b1 = m.vertex(across.clone(), stem, phase, 0);
    const t1 = m.vertex(top.clone().addScaledVector(across, -0.6), stem, phase, 1);
    const t2 = m.vertex(top.clone().addScaledVector(across, 0.6), stem, phase, 1);
    m.tri(a, t1, b1);
    m.tri(b1, t1, t2);
    for (let s = 0; s < 9; s++) {
      // Spikelets on fine branches down the top of the culm, nodding.
      const angle = azimuth + s * GOLDEN_ANGLE;
      const at = top.clone().lerp(new THREE.Vector3(0, 0, 0), s * 0.022);
      const hang = new THREE.Vector3(Math.cos(angle) * 0.022, -0.03 - random() * 0.03, Math.sin(angle) * 0.022);
      const start = at;
      const side = new THREE.Vector3(-Math.sin(angle), 0, Math.cos(angle)).multiplyScalar(0.0035);
      const straw = [0.95, 0.85, 0.55];
      const p0 = m.vertex(start.clone().sub(side), straw, phase, 1 - s * 0.022);
      const p1 = m.vertex(start.clone().add(side), straw, phase, 1 - s * 0.022);
      const p2 = m.vertex(at.clone().add(hang), straw, phase, 1);
      m.tri(p0, p2, p1);
    }
  }
  return m.finish();
}

// The tuft within a few metres (photos 10, 25, 32): each blade folded at a
// keel, so one half catches the sun and the other lies in its own shade,
// curving smoothly and tapering to a fine tip; a pale sheath at the foot,
// green above, and on some a straw or rust tip; a few dead grey blades
// lying out; seed heads on some culms. The bases close into a tight crown
// with a dark sheath ring sunk a little into the soil (Opus D: the tuft
// roots into a clump). Same unit size as tuftGeometry.
export function tuftNearGeometry(seed = 5, blades = 26) {
  const random = seededRandom(seed * 131 + 7);
  const rnd = (a, b) => a + (b - a) * random();
  const positions = [], colours = [], indices = [], flutter = [], profile = [];
  const vertex = (p, c, phase, hinge, across, along) => {
    positions.push(p.x, p.y, p.z); colours.push(c[0], c[1], c[2]); flutter.push(phase, hinge);
    profile.push(across, along);
    return positions.length / 3 - 1;
  };
  const SHEATH = [0.66, 0.6, 0.42], DEAD = [0.62, 0.58, 0.5], STRAW = [0.86, 0.74, 0.46], RUST = [0.62, 0.36, 0.2];
  const ROWS = 7;
  for (let b = 0; b < blades; b++) {
    const outer = (0.1 + b * 0.41421356237) % 1;
    const az = b * GOLDEN_ANGLE + rnd(-0.3, 0.3);
    const dead = random() < 0.1;
    const lean = dead ? rnd(0.75, 1.0) : 0.05 + Math.pow(outer, 1.3) * 0.7 + rnd(0, 0.15);
    const height = (dead ? rnd(0.35, 0.6) : rnd(0.5, 1.05)) * (1 - outer * 0.3);
    const width = rnd(0.008, 0.014);
    const keel = rnd(0.35, 0.7);           // fold depth, in half-widths
    const twist = rnd(-1.2, 1.2);
    const tip = dead ? 0 : random() < 0.28 ? rnd(0.35, 0.8) : 0;
    const tipColour = random() < 0.4 ? RUST : STRAW;
    const green = [0.42 * rnd(0.85, 1.1), 0.56 * rnd(0.9, 1.08), 0.3 * rnd(0.8, 1.15)];
    const phase = random();
    const out = new THREE.Vector3(Math.cos(az), 0, Math.sin(az));
    const across0 = new THREE.Vector3(-out.z, 0, out.x);
    const base = out.clone().multiplyScalar(0.004 + outer * 0.012).setY(-0.05);
    const at = (t) => base.clone().addScaledVector(out, lean * height * t * t).setY(-0.05 + (height + 0.05) * (t - lean * 0.55 * t * t));
    const colour = (t) => {
      const c = dead ? DEAD : green;
      const sheath = 1 - Math.min(1, t / 0.12);
      const dry = tip * Math.max(0, (t - (1 - tip)) / Math.max(tip, 1e-3));
      return [0, 1, 2].map((i) => {
        let x = c[i] + (SHEATH[i] - c[i]) * sheath;
        x += (tipColour[i] - x) * Math.min(1, dry * 1.2);
        return x * (0.62 + 0.38 * Math.min(1, t * 3));
      });
    };
    const rows = [];
    for (let i = 0; i < ROWS; i++) {
      const t = i / ROWS;
      const p = at(t), q = at(Math.min(1, t + 0.02));
      const dir = q.clone().sub(p).normalize();
      const a = across0.clone().applyAxisAngle(dir, twist * t);
      const n = new THREE.Vector3().crossVectors(dir, a).normalize();
      // Long taper: full width low down, narrowing smoothly to a fine tip.
      const w = width * Math.pow(1 - t, 0.75) * (t < 0.1 ? 0.6 + 4 * t : 1);
      const c = colour(t), rib = c.map((x) => x * 1.1);
      rows.push(
        vertex(p.clone().addScaledVector(a, -w).addScaledVector(n, keel * w), c, phase, t * t, -1, t),
        vertex(p, rib, phase, t * t, 0, t),
        vertex(p.clone().addScaledVector(a, w).addScaledVector(n, keel * w), c, phase, t * t, 1, t),
      );
    }
    const end = vertex(at(1), colour(1), phase, 1, 0, 1);
    for (let i = 0; i < ROWS - 1; i++) {
      const r = i * 3, nx = r + 3;
      for (let k = 0; k < 2; k++) indices.push(rows[r + k], rows[nx + k], rows[r + k + 1], rows[r + k + 1], rows[nx + k], rows[nx + k + 1]);
    }
    const l = (ROWS - 1) * 3;
    indices.push(rows[l], end, rows[l + 1], rows[l + 1], end, rows[l + 2]);
  }
  // Seed heads on some tufts: a culm and a loose nodding panicle of a few
  // spikelets, each wide enough to hold a pixel where the near form is
  // drawn (a few millimetres: wider reads as flat triangles in the air).
  // Lit as stems (profile y -1): no lit margin or rim, which made hair-thin
  // spikelets flash white.
  const heads = random() < 0.6 ? 1 + Math.floor(rnd(0, 3)) : 0;
  for (let h = 0; h < heads; h++) {
    const az = h * 2.1 + rnd(0, 1);
    const top = new THREE.Vector3(Math.cos(az) * rnd(0.06, 0.2), rnd(1.15, 1.5), Math.sin(az) * rnd(0.06, 0.2));
    const side = new THREE.Vector3(-Math.sin(az), 0, Math.cos(az)).multiplyScalar(0.007);
    const phase = random(), stem = [0.56, 0.52, 0.38];
    const a = vertex(side.clone().negate().setY(-0.03), stem, phase, 0, 0, -1), c = vertex(side.clone().setY(-0.03), stem, phase, 0, 0, -1);
    const t1 = vertex(top.clone().addScaledVector(side, -0.45), [0.66, 0.58, 0.4], phase, 1, 0, -1);
    const t2 = vertex(top.clone().addScaledVector(side, 0.45), [0.66, 0.58, 0.4], phase, 1, 0, -1);
    indices.push(a, t1, c, c, t1, t2);
    for (let k = 0; k < 7; k++) {
      const ang = az + k * GOLDEN_ANGLE;
      const p = top.clone().lerp(new THREE.Vector3(0, 0, 0), k * 0.03);
      const hang = new THREE.Vector3(Math.cos(ang) * rnd(0.012, 0.026), -rnd(0.03, 0.055), Math.sin(ang) * rnd(0.012, 0.026));
      const sd = new THREE.Vector3(-Math.sin(ang), 0, Math.cos(ang)).multiplyScalar(0.006);
      const straw = [0.7 * rnd(0.9, 1.05), 0.6, 0.4];
      indices.push(vertex(p.clone().sub(sd), straw, phase, 1, 0, -1), vertex(p.clone().add(hang), straw, phase, 1, 0, -1), vertex(p.clone().add(sd), straw, phase, 1, 0, -1));
    }
  }
  const geometry = finish(positions, indices, colours, flutter);
  geometry.setAttribute("leafProfile", new THREE.Float32BufferAttribute(profile, 2));
  // Lit blade by blade like the near shoots (shade-foliage.wgsl, flag 8),
  // with parallel veins (flag 16: no side veins).
  geometry.setAttribute("nearLeaves", new THREE.Float32BufferAttribute(new Float32Array(positions.length / 3), 1));
  geometry.setAttribute("grassBlades", new THREE.Float32BufferAttribute(new Float32Array(positions.length / 3), 1));
  return geometry;
}

// Restio (Cape reed): a dense clump of fine, leafless culms. The centre
// culms stand straight, the outer ones lean and bow outward; each is a
// three-sided stem (it reads round, not as a flat ribbon) with a dark
// sheathed base, grey-green length and a tan tip, and a third carry a brown
// spikelet cluster hugging the stem below the tip: a spindle swelling of the
// culm itself (the old ones were loose brown rhombi on the straight line
// from base to tip, beside the bowed culm). Far off, each culm is one flat
// triangle from the soil to the same tip.
export function reedGeometry(culms = 18, detail = 1) {
  const m = mesher();
  const organIds = [];
  for (let c = 0; c < culms; c++) {
    // Each culm owns its random stream: removing spikelet detail never
    // changes the next culm, so the far clump retains the same architecture.
    const random = seededRandom(23 ^ Math.imul(c + 1, 0x9e3779b1));
    organIds.push(`reed:${c}`);
    const azimuth = random() * Math.PI * 2;
    const lean = Math.sqrt(random()) * 0.38;
    const length = (0.6 + random() * 0.4) * (1 - lean * 0.45);
    const dir = new THREE.Vector3(Math.cos(azimuth) * Math.sin(lean), Math.cos(lean), Math.sin(azimuth) * Math.sin(lean));
    const side = new THREE.Vector3(-Math.sin(azimuth), 0, Math.cos(azimuth)).multiplyScalar(0.0055);
    const base = new THREE.Vector3(Math.cos(azimuth), 0, Math.sin(azimuth)).multiplyScalar(0.03 * random());
    const phase = random();
    const sheath = [0.42, 0.32, 0.22];
    const culm = [0.85, 0.9, 0.8];
    const tan = [1.3, 1.05, 0.7];
    const brown = [0.7, 0.45, 0.27];
    // Slender stems arch outward near the tip. Keep their tips identical
    // to the simple far version, where the bow is subpixel.
    const mid = base.clone().addScaledVector(dir, length * 0.5);
    mid.x -= dir.x * length * 0.14;
    mid.z -= dir.z * length * 0.14;
    const tip = base.clone().addScaledVector(dir, length);
    const budded = random() < 0.35;
    if (detail) {
      const roll = azimuth;
      const o = { phase, roll };
      // Sunk a little: the clump's base is in the soil, not on it.
      const foot = base.clone().setY(-0.01);
      tube(m, foot, mid, 0.0055, 0.0034, sheath, culm, { ...o, hinge1: 0.25 });
      if (budded) {
        // The spikelets: a spindle of brown scales round the top of the culm.
        const swell = mid.clone().lerp(tip, 0.72);
        tube(m, mid, swell, 0.0034, 0.0085, culm, brown, { ...o, hinge0: 0.25, hinge1: 0.8 });
        tube(m, swell, tip, 0.0085, 0, brown, tan, { ...o, hinge0: 0.8, hinge1: 1 });
      } else tube(m, mid, tip, 0.0034, 0, culm, tan, { ...o, hinge0: 0.25, hinge1: 1 });
    } else {
      const a = m.vertex(base.clone().addScaledVector(side, -1.6), sheath, phase, 0);
      const b = m.vertex(base.clone().addScaledVector(side, 1.6), sheath, phase, 0);
      const t = m.vertex(tip, culm, phase, 1);
      m.tri(a, t, b);
    }
  }
  const geometry = m.finish();
  geometry.userData.organIds = organIds;
  return geometry;
}

// A pinnate frond, unit length, rising from the origin along +z and arching
// over under its own weight. Paired pinnae stand out from the rachis in a
// shallow V, longest a third of the way up and shortening to the tip (the
// lanceolate outline of a fern frond); near pinnae are lobed into pinnules,
// the youngest near the tip are yellower. `detail` 2: lobed pinnae; 1: leaf
// cards; 0: one triangle per pinna. Palms use it stretched sideways.
export function frondGeometry(pairs = 16, detail = 2) {
  const m = mesher();
  const random = seededRandom(31);
  const rachis = (t) => new THREE.Vector3(0, 0.62 * Math.sin(2.0 * t) - 0.34 * t * t, t * 0.8);
  const tangent = (t) => rachis(t + 0.01).sub(rachis(t - 0.01)).normalize();
  const up = new THREE.Vector3(0, 1, 0);
  // The rachis: a thin tapering ribbon.
  const rows = detail ? 6 : 3;
  const stalk = [0.62, 0.55, 0.38];
  let previous = null;
  for (let i = 0; i <= rows; i++) {
    const t = i / rows;
    const p = rachis(t);
    const w = 0.011 * (1 - t * 0.8);
    const pair = [m.vertex(p.clone().setX(-w), stalk, 0, t * 0.3), m.vertex(p.clone().setX(w), stalk, 0, t * 0.3)];
    if (previous) {
      m.tri(previous[0], pair[0], previous[1]);
      m.tri(previous[1], pair[0], pair[1]);
    }
    previous = pair;
  }
  // On the drawn ribbon (straight between its rows), not on the ideal curve
  // it approximates: pinnae sprang from the curve, up to a centimetre off
  // the ribbon.
  const drawn = (t) => {
    const k = Math.min(rows - 1, Math.floor(t * rows));
    return rachis(k / rows).lerp(rachis((k + 1) / rows), t * rows - k);
  };
  for (let i = 0; i < pairs; i++) {
    const t = 0.1 + 0.88 * (i + 0.5) / pairs;
    const base = drawn(t);
    const along = tangent(t);
    const length = 0.3 * Math.sin(Math.PI * Math.pow(t, 0.72)) * (0.9 + random() * 0.2);
    const young = Math.max(0, (t - 0.72) / 0.28);
    for (const sign of [-1, 1]) {
      const dir = new THREE.Vector3(sign, 0, 0)
        .addScaledVector(along, 0.5)
        .addScaledVector(up, -0.12 - 0.22 * t)
        .normalize();
      // Pinna plane: its own direction and the frond's surface across it.
      const face = new THREE.Vector3().crossVectors(along, dir).multiplyScalar(sign).normalize();
      const side = new THREE.Vector3().crossVectors(face, dir).normalize();
      const phase = random();
      const colour = (s) => {
        const k = 0.7 + 0.3 * s;
        return [k * (1 + young * 0.25), k * (1 + young * 0.1), k * (1 - young * 0.3)];
      };
      const hinge = (s) => s * (0.4 + 0.6 * t);
      const point = (s, across) => base.clone().addScaledVector(dir, length * s).addScaledVector(side, across).addScaledVector(face, -0.06 * length * s * s);
      if (detail === 2) {
        // Three lobes a side: the pinna's pinnules.
        const mid = [0, 0.33, 0.66, 1].map((s) => m.vertex(point(s, 0), colour(s), phase, hinge(s)));
        for (let k = 0; k < 3; k++) {
          const s = 0.2 + k * 0.3;
          const w = 0.3 * length * (1 - s * 0.65);
          const l = m.vertex(point(s + 0.06, -w), colour(s), phase, hinge(s));
          const r = m.vertex(point(s + 0.06, w), colour(s), phase, hinge(s));
          m.tri(mid[k], l, mid[k + 1]);
          m.tri(mid[k], mid[k + 1], r);
        }
      } else if (detail === 1) {
        const w = 0.22 * length;
        const b = m.vertex(point(0, 0), colour(0), phase, 0);
        const l = m.vertex(point(0.4, -w), colour(0.4), phase, hinge(0.4));
        const r = m.vertex(point(0.4, w), colour(0.4), phase, hinge(0.4));
        const tip = m.vertex(point(1, 0), colour(1), phase, hinge(1));
        m.tri(b, l, r);
        m.tri(l, tip, r);
      } else {
        // (Its foot on the rachis: it started a tenth of its length off it.)
        const w = 0.2 * length;
        const l = m.vertex(point(0, -w * 0.5), colour(0.1), phase, 0);
        const r = m.vertex(point(0, w * 0.5), colour(0.1), phase, 0);
        const tip = m.vertex(point(1, 0), colour(1), phase, hinge(1));
        m.tri(l, tip, r);
      }
    }
  }
  return m.finish();
}

// A succulent (aloe) leaf, unit length along +y, its upper face toward +z:
// thick at the base and tapering to a point, the upper face channelled and
// the underside keeled, recurving away from the face toward the tip. The
// toothed margins and the tip flush red-brown; the base is paler where the
// leaf was shaded by its neighbours.
export function succulentGeometry(detail = 1) {
  const m = mesher();
  const rows = detail ? [0, 0.18, 0.4, 0.62, 0.82] : [0, 0.4, 0.75];
  const ring = [];
  for (const t of rows) {
    const width = 0.11 * (t < 0.15 ? 0.8 + (t / 0.15) * 0.2 : Math.pow((1 - t) / 0.85, 0.9));
    const thick = 0.07 * Math.pow(1 - t, 0.7) + 0.008;
    const bow = -0.32 * t * t;
    const base = 0.85 + 0.25 * Math.min(1, t * 2);
    const flush = Math.max(0, (t - 0.65) / 0.35);
    const face = [base * (1 + flush * 0.25), base * (1 - flush * 0.1), base * (1 - flush * 0.25)];
    const margin = [base * 1.05, base * 0.72, base * 0.55];
    const under = [base * 1.05, base * 1.08, base * 1.02];
    ring.push([
      m.vertex(new THREE.Vector3(-width, t, bow), margin),
      m.vertex(new THREE.Vector3(0, t, bow - thick * 0.25), face),
      m.vertex(new THREE.Vector3(width, t, bow), margin),
      m.vertex(new THREE.Vector3(0, t, bow - thick), under),
    ]);
  }
  const tip = m.vertex(new THREE.Vector3(0, 1, -0.32), [1.15, 0.7, 0.55]);
  // The base, closed where the leaf leaves the crown (its origin is on the
  // drawn form; the open section hung 15 mm from it). Its own vertices, so
  // the leaf's shading keeps its normals.
  const pale = [0.8, 0.8, 0.7];
  const [bl, , br, bk] = ring[0].map((i) => new THREE.Vector3().fromArray(m.positions, i * 3));
  m.tri(m.vertex(bl, pale), m.vertex(bk, pale), m.vertex(br, pale));
  for (let i = 0; i < ring.length - 1; i++) {
    const [L, U, R, K] = ring[i];
    const [L1, U1, R1, K1] = ring[i + 1];
    m.tri(L, U, L1);
    m.tri(U, U1, L1);
    m.tri(U, R, U1);
    m.tri(R, R1, U1);
    m.tri(L, L1, K);
    m.tri(K, L1, K1);
    m.tri(K, K1, R);
    m.tri(R, K1, R1);
  }
  const [L, U, R, K] = ring[ring.length - 1];
  m.tri(L, U, tip);
  m.tri(U, R, tip);
  m.tri(L, tip, K);
  m.tri(K, tip, R);
  return m.finish();
}

// A pinnate shoot in local coordinates. The opacity is shared by the colour
// and depth passes so the same gaps admit sun and show through to the sky.
// Bake once, in linear space. Every leaf has two flanks and a lighter rib.
export function shootMap() {
  const n = 256, pixels = new Uint8Array(n * n * 4), random = seededRandom(763);
  function stroke(x, y, dx, dy, width, tint, stem = false) {
    const len = Math.hypot(dx, dy);
    const start = Math.max(0, Math.floor(Math.min(y, y + dy) - width));
    const end = Math.min(n, Math.ceil(Math.max(y, y + dy) + width));
    const left = Math.max(0, Math.floor(Math.min(x, x + dx) - width));
    const right = Math.min(n, Math.ceil(Math.max(x, x + dx) + width));
    for (let j = start; j < end; j++) for (let i = left; i < right; i++) {
      const f = ((i - x) * dx + (j - y) * dy) / (len * len);
      if (f < 0 || f > 1) continue;
      const bend = stem ? 0 : Math.sin(f*Math.PI)*width*0.27*Math.sin(x*3+y);
      const side = ((i - x) * dy - (j - y) * dx) / len - bend;
      const r = width * (stem ? 1 - f * .65 : Math.sqrt(f * (1 - f)) * 2);
      const coverage = Math.min(1, r + 0.5 - Math.abs(side));
      if (coverage <= 0) continue;
      const k = (j * n + i) * 4;
      const l = tint * (.68 + f * .32) * (Math.abs(side) < .8 ? 1.22 : side < 0 ? .81 : 1);
      pixels[k] = Math.min(255, l * (stem ? 1.23 : .95 + .11 * f));
      pixels[k + 1] = Math.min(255, l);
      pixels[k + 2] = Math.min(255, l * (stem ? .72 : .9));
      pixels[k + 3] = Math.max(pixels[k+3],Math.round(coverage*255));
    }
  }
  stroke(128, 0, 0, 253, 6, 148, true);
  for (let j = 0; j < 17; j++) {
    const y = 20 + j * 11.5;
    const sign = j % 2 ? 1 : -1;
    const dx = sign * (62 + random() * 22) * (1 - (j / 18) ** 3);
    const dy = 32 + random() * 15;
    stroke(128, y, dx, dy, 3, 171, true);
    for (let i = 0; i < 9; i++) {
      const t = .12 + i * .102, side = i % 2 ? 1 : -1;
      const reach = .6 + .4 * random();
      stroke(128 + dx * t, y + dy * t, sign * (27 + side * 15) * reach,
        (12 - side * 23) * reach, 4 + random() * 3, 148 + random() * 96);
    }
  }
  // Dilate colour under the transparent border for bilinear filtering.
  for (let k = 0; k < pixels.length; k += 4) if (!pixels[k + 3]) pixels.fill(155, k, k + 3);
  const texture = new THREE.DataTexture(pixels, n, n);
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

// Eleven persistent stems, forking into finer shoots near the eye. Each
// spray folds about its midrib and then bends along the growth axis.
// Farther out, fewer and wider fronds occupy the same crown.
// `atlas` (the joined frame's grown shoots, shrub-shoots.js): each card
// takes one of the atlas's four shoots, mirrored or not, so the sprays of
// one bush differ; the wood at the foot samples that shoot's main stem.
export function shrubMassGeometry(detail = 3, { atlas = null } = {}) {
  const m = mesher(), uv = [], normals = [];
  const pick = seededRandom(9001);
  const forks = [1, 2, 3, 4][detail];
  const steps = [1, 1, 2, 2][detail];
  const folded = detail >= 2;
  const up = new THREE.Vector3(0, 1, 0);
  let tile = 0, mirror = false;
  const add = (p, n, u, v, colour, phase, hinge) => {
    normals.push(n);
    if (atlas) {
      const uu = mirror ? 1 - u : u;
      // (The albedo is the texture's left half: its shoot data the right.)
      // (Rows are shoot families: the cards name the first, the bush's
      // own family moves them down: common.wgsl shoot_family_uv.)
      uv.push(((tile & 1) + 0.004 + 0.992 * uu) / 4, (0.002 + 0.99 * v) / 4);
    } else uv.push(u, v);
    return m.vertex(p, colour, phase, hinge);
  };
  for (let j = 0; j < 11; j++) {
    const random = seededRandom(67 + 541 * j);
    const angle = j * GOLDEN_ANGLE + random() * .33;
    const out = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
    const across = new THREE.Vector3(-out.z, 0, out.x);
    const radius = .08 + Math.sqrt(j / 10) * .78;
    const height = (1.08 - radius ** 2 * .73) * (.86 + .19 * random());
    const crown = out.clone().multiplyScalar(radius).setY(height);
    const foot = out.clone().multiplyScalar(.12 * radius).setY(-.10);
    const joint = foot.clone().lerp(crown, .35);
    const phase = random();
    const outer = out.clone().multiplyScalar(radius).addScaledVector(up, height).normalize();
    // (Drawn the same at every detail: the card's shoot from its stem.)
    const tiles = atlas ? [pick(), pick(), pick(), pick()].map((x) => Math.floor(x * 2)) : [0, 0, 0, 0];
    const mirrors = atlas ? [pick(), pick(), pick(), pick()].map((x) => x < 0.5) : [false, false, false, false];
    if (detail) {
      const wood = [.59, .42, .27];
      // The wood samples a stem: the old map's middle, or the main stem's
      // foot in the first card's shoot.
      tile = tiles[0]; mirror = false;
      const wu = atlas ? (mirrors[0] ? 1 - atlas.wood[tiles[0]] : atlas.wood[tiles[0]]) : .5, wv = atlas ? .03 : .1, wv2 = atlas ? .06 : .3;
      const l = add(foot.clone().addScaledVector(across, -.024), outer, wu, wv, wood, phase, 0);
      const r = add(foot.clone().addScaledVector(across, .024), outer, wu, wv, wood, phase, 0);
      const a = add(joint.clone().addScaledVector(across, -.014), outer, wu, wv2, wood, phase, 0);
      const b = add(joint.clone().addScaledVector(across, .014), outer, wu, wv2, wood, phase, 0);
      m.tri(l, a, r); m.tri(r, a, b);
    }
    for (let f = 0; f < forks; f++) {
      tile = tiles[f]; mirror = mirrors[f];
      const root = detail ? joint : foot;
      const tip = crown.clone();
      if (f) tip.addScaledVector(across, (f === 1 ? 1 : f === 2 ? -1 : .22) * (.19 + random() * .17))
        .addScaledVector(out, f === 3 ? -.26 : .035).addScaledVector(up, f === 3 ? .04 : -.12);
      const axis = tip.clone().sub(root).normalize();
      const side = across.clone().applyAxisAngle(axis, (f ? f * 1.29 : 0) + random() * .48 - .24);
      const width = [.54, .34, .24, .205][detail] * (.88 + random() * .25);
      const hue = random() * .26 - .09;
      const segments = detail === 2 && f === 2 ? 1 : steps;
      let prev;
      for (let t = 0; t <= segments; t++) {
        const v = t / segments, row = [];
        const spine = root.clone().lerp(tip, v).addScaledVector(up, .08 * Math.sin(Math.PI * v));
        const rolled = side.clone().applyAxisAngle(axis, (phase-.5)*v*.85);
        for (let k = -1; k <= 1; k += folded ? 1 : 2) {
          const p = spine.clone().addScaledVector(rolled, width * k * (.78 + .22 * Math.sin(Math.PI*v)))
            .addScaledVector(outer, -Math.abs(k) * width * .27 * v);
          const normal = outer.clone().addScaledVector(rolled, k * .39).addScaledVector(up, .25 * v).normalize();
          const b = (.74 + .99 * v) * (.86 + .24 * height);
          row.push(add(p, normal, .5 + .5 * k, v, [b * (1 + hue), b, b * (1 - hue)], phase + f * .21, v * v));
        }
        if (prev) for (let i = 1; i < row.length; i++) {
          m.tri(prev[i-1], row[i-1], prev[i]); m.tri(prev[i], row[i-1], row[i]);
        }
        prev = row;
      }
    }
  }
  const g = m.finish();
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  normals.forEach((n, i) => g.attributes.normal.setXYZ(i, n.x, n.y, n.z));
  return g;
}

// A heath shoot (erica, fine-leaved fynbos): needle leaves in a tight spiral
// up a short twig, splayed at the base and hugging it toward the tip. The
// twig is drawn (a three-sided taper from the attachment, where the shoot
// sits on its wood, to a point past the last needle) and every needle
// springs from it. Far off (10 needles) the twig is one sliver; farthest
// (4) the needles fan from the attachment itself.
export function needleGeometry(count = 26) {
  const m = mesher();
  const random = seededRandom(41);
  const enlarge = Math.sqrt(26 / count);
  const bark = [0.62, 0.5, 0.36], green = [0.8, 0.85, 0.6];
  const top = new THREE.Vector3(0, 0.8, 0);
  const fan = count < 8;
  if (count >= 20) tube(m, new THREE.Vector3(0, 0, 0), top, 0.018, 0, bark, green, { hinge1: 0.5, cap: true });
  else if (!fan) {
    const w = 0.014 * enlarge;
    m.tri(m.vertex(new THREE.Vector3(-w, 0, 0), bark), m.vertex(top, green, 0, 0.5), m.vertex(new THREE.Vector3(w, 0, 0), bark));
  }
  for (let i = 0; i < count; i++) {
    const t = (i + 0.5) / count;
    const azimuth = i * GOLDEN_ANGLE;
    const tilt = 1.0 - t * 0.65 + (random() - 0.5) * 0.2;
    const dir = new THREE.Vector3(Math.sin(tilt) * Math.cos(azimuth), Math.cos(tilt), Math.sin(tilt) * Math.sin(azimuth));
    const side = new THREE.Vector3(-Math.sin(azimuth), 0, Math.cos(azimuth)).multiplyScalar(0.02 * enlarge);
    // On the twig's axis (inside it): the needle grows out of the bark.
    const on = new THREE.Vector3(0, 0.05 + t * 0.7, 0);
    const length = 0.26 * (1 - t * 0.4) * enlarge;
    const tip = on.clone().addScaledVector(dir, length);
    const base = fan ? new THREE.Vector3(0, 0, 0) : on;
    const phase = random();
    const shade = 0.75 + t * 0.3;
    const a = m.vertex(base.clone().sub(side), [shade * 0.85, shade * 0.85, shade * 0.85], phase, 0);
    const b = m.vertex(base.clone().add(side), [shade * 0.85, shade * 0.85, shade * 0.85], phase, 0);
    const c = m.vertex(tip, [shade * (1 + t * 0.15), shade, shade * (1 - t * 0.2)], phase, 0.5);
    m.tri(a, c, b);
  }
  return m.finish();
}

// A pincushion (Leucospermum) head: a small dome bristling with long styles
// that curve up and in, each ending in a knobbed yellow tip.
export function pincushionGeometry(styles = 36, detail = 1) {
  const m = mesher();
  const random = seededRandom(53);
  const dome = new THREE.SphereGeometry(0.28, detail ? 8 : 5, detail ? 4 : 3, 0, Math.PI * 2, 0, Math.PI / 2);
  const dp = dome.attributes.position;
  const offset = [];
  for (let i = 0; i < dp.count; i++) offset.push(m.vertex(new THREE.Vector3(dp.getX(i), dp.getY(i) * 0.8, dp.getZ(i)), [0.7, 0.45, 0.35]));
  for (let i = 0; i < dome.index.count; i += 3)
    m.tri(offset[dome.index.getX(i)], offset[dome.index.getX(i + 1)], offset[dome.index.getX(i + 2)]);
  dome.dispose();
  // The receptacle: one triangle across the dome's foot, round the origin
  // where the head sits on its stem (the dome was open underneath).
  const segments = detail ? 8 : 5;
  const foot = (k) => { const a = (k / segments) * Math.PI * 2; return m.vertex(new THREE.Vector3(Math.cos(a) * 0.28, 0, -Math.sin(a) * 0.28), [0.5, 0.42, 0.3]); };
  m.tri(foot(0), foot(detail ? 5 : 3), foot(detail ? 3 : 2));
  for (let s = 0; s < styles; s++) {
    const azimuth = s * GOLDEN_ANGLE;
    const polar = Math.acos(1 - (s + 0.5) / styles * 1.15);
    const out = new THREE.Vector3(Math.sin(polar) * Math.cos(azimuth), Math.cos(polar), Math.sin(polar) * Math.sin(azimuth));
    // On the dome (squashed as it is), a little inside it: rooted in the head.
    const base = out.clone().multiplyScalar(detail ? 0.26 : 0.17).multiply(new THREE.Vector3(1, 0.8, 1));
    base.y = Math.max(base.y, 0.01);
    const length = 0.75 + random() * 0.2;
    // Styles curve upward and inward, like the fingers of a cupped hand.
    const tip = base.clone().addScaledVector(out, length * 0.8).add(new THREE.Vector3(-out.x * 0.25, 0.35, -out.z * 0.25).multiplyScalar(length));
    const side = new THREE.Vector3(-out.z, 0, out.x).normalize().multiplyScalar(0.018);
    const phase = random();
    const a = m.vertex(base.clone().sub(side), [1, 0.9, 0.85], phase, 0);
    const b = m.vertex(base.clone().add(side), [1, 0.9, 0.85], phase, 0);
    const t = m.vertex(tip, [1.05, 1.0, 0.9], phase, 0.4);
    m.tri(a, t, b);
    if (detail) {
      const knob = [1.5, 1.35, 0.5];
      const k0 = m.vertex(tip.clone().addScaledVector(side, -1.6), knob, phase, 0.4);
      const k1 = m.vertex(tip.clone().add(new THREE.Vector3(0, 0.07, 0)), knob, phase, 0.4);
      const k2 = m.vertex(tip.clone().addScaledVector(side, 1.6), knob, phase, 0.4);
      m.tri(k0, k1, k2);
    }
  }
  return m.finish();
}

// A king protea head: three rows of pointed, cupped bracts rising from a
// cup around a domed, silky centre; pale at the base, deepening to the
// instance's rose or cream at the tips.
export function proteaGeometry(detail = 1) {
  const m = mesher();
  const rowsSpec = detail
    ? [{ count: 13, tilt: 0.9, length: 0.9 }, { count: 11, tilt: 0.55, length: 1.0 }, { count: 9, tilt: 0.28, length: 0.85 }]
    : [{ count: 9, tilt: 0.75, length: 0.95 }, { count: 7, tilt: 0.35, length: 0.9 }];
  rowsSpec.forEach(({ count, tilt, length }, row) => {
    for (let i = 0; i < count; i++) {
      const a = ((i + row * 0.5) / count) * Math.PI * 2;
      const out = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      const across = new THREE.Vector3(-out.z, 0, out.x);
      const dir = out.clone().multiplyScalar(Math.sin(tilt)).add(new THREE.Vector3(0, Math.cos(tilt), 0));
      const w = (Math.PI * 0.62) / count;
      const base = out.clone().multiplyScalar(0.22 + row * 0.02);
      const cupOut = out.clone().multiplyScalar(0.05);
      const pale = [1, 0.97, 0.9];
      const mid = [0.95, 0.85, 0.85];
      const deep = [0.85, 0.7, 0.75];
      const b0 = m.vertex(base.clone().addScaledVector(across, -w * 0.6), pale);
      const b1 = m.vertex(base.clone().addScaledVector(across, w * 0.6), pale);
      const midPoint = base.clone().addScaledVector(dir, length * 0.55).add(cupOut);
      const m0 = m.vertex(midPoint.clone().addScaledVector(across, -w * 1.5), mid);
      const m1 = m.vertex(midPoint.clone().addScaledVector(across, w * 1.5), mid);
      const tip = m.vertex(base.clone().addScaledVector(dir, length).addScaledVector(out, -0.04), deep);
      m.tri(b0, m0, b1);
      m.tri(b1, m0, m1);
      m.tri(m0, tip, m1);
    }
  });
  const dome = new THREE.SphereGeometry(0.34, detail ? 9 : 6, detail ? 5 : 3, 0, Math.PI * 2, 0, Math.PI / 2);
  const dp = dome.attributes.position;
  const offset = [];
  for (let i = 0; i < dp.count; i++) {
    const y = dp.getY(i);
    // Silky white-tipped florets over a rosy base.
    offset.push(m.vertex(new THREE.Vector3(dp.getX(i), y * 1.25 + 0.04, dp.getZ(i)), y > 0.25 ? [1.15, 1.12, 1.05] : [0.95, 0.8, 0.8]));
  }
  for (let i = 0; i < dome.index.count; i += 3)
    m.tri(offset[dome.index.getX(i)], offset[dome.index.getX(i + 1)], offset[dome.index.getX(i + 2)]);
  dome.dispose();
  // The receptacle: a shallow cone from the origin, where the head sits on
  // its stem, to the dome's foot (the head was open underneath).
  const stem = m.vertex(new THREE.Vector3(0, 0, 0), [0.6, 0.55, 0.45]);
  const rim = [0, 1, 2].map((k) => { const a = (k / 3) * Math.PI * 2; return m.vertex(new THREE.Vector3(Math.cos(a) * 0.34, 0.04, Math.sin(a) * 0.34), [0.8, 0.7, 0.65]); });
  for (let k = 0; k < (detail ? 3 : 1); k++) m.tri(stem, rim[(k + 1) % 3], rim[k]);
  return m.finish();
}

// A daisy: a ring of slender ray petals, slightly cupped, around a raised
// dark disc, on a green receptacle that narrows to the stalk's tip at the
// origin (where the instance sits). Each petal springs from the disc's
// rim (they hung 2 mm below it, and nothing joined the head to its stalk).
// Twelve petals: 45 triangles (were 48); six (squared-off rays, one face
// of the cup): 19 (were 24).
export function daisyGeometry(petals = 12) {
  const m = mesher();
  const disc = [0.26, 0.17, 0.07];
  const rim = (i) => {
    const a = (i / petals) * Math.PI * 2;
    return new THREE.Vector3(Math.cos(a) * 0.22, 0.14, Math.sin(a) * 0.22);
  };
  const centre = m.vertex(new THREE.Vector3(0, 0.24, 0), disc);
  const ring = [];
  for (let i = 0; i < petals; i++) ring.push(m.vertex(rim(i), disc));
  // (Six facets carry the disc's cone; the petals hide its rim.)
  const near = petals > 8;
  const facet = near ? 2 : 1;
  for (let i = 0; i < petals; i += facet) m.tri(centre, ring[(i + facet) % petals], ring[i]);
  // The receptacle: a green cup from the stalk's tip to the rim (far off,
  // one face of it).
  const green = [0.42, 0.5, 0.3], stalkTip = m.vertex(new THREE.Vector3(0, 0, 0), [0.36, 0.42, 0.26]);
  const cup = [0, 1, 2].map((k) => m.vertex(rim(Math.round((k * petals) / 3)), green));
  for (let k = 0; k < (near ? 3 : 1); k++) m.tri(stalkTip, cup[k], cup[(k + 1) % 3]);
  for (let i = 0; i < petals; i++) {
    const a = ((i + 0.5) / petals) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    // (Fewer petals, each wider: the same white.)
    const w = 0.12 * Math.min(2, 12 / petals);
    const phase = i / petals;
    const base = [0.75, 0.72, 0.6];
    const p0 = m.vertex(rim(i + 1), base, phase, 0);
    const p1 = m.vertex(rim(i), base, phase, 0);
    if (!near) {
      // Far off, a squared-off ray (as ray florets are, toothed at the
      // tip) reaching most of the way: two triangles.
      const q2 = m.vertex(new THREE.Vector3(c * 0.9 - s * w * 1.1, 0.14, s * 0.9 + c * w * 1.1), [0.98, 0.98, 0.98], phase, 0.9);
      const q3 = m.vertex(new THREE.Vector3(c * 0.9 + s * w * 1.1, 0.14, s * 0.9 - c * w * 1.1), [0.98, 0.98, 0.98], phase, 0.9);
      m.tri(p0, q2, p1);
      m.tri(p1, q2, q3);
      continue;
    }
    const p2 = m.vertex(new THREE.Vector3(c * 0.72 - s * w * 1.3, 0.17, s * 0.72 + c * w * 1.3), [1, 1, 1], phase, 0.6);
    const p3 = m.vertex(new THREE.Vector3(c * 0.72 + s * w * 1.3, 0.17, s * 0.72 - c * w * 1.3), [1, 1, 1], phase, 0.6);
    const p4 = m.vertex(new THREE.Vector3(c * 1.0, 0.1, s * 1.0), [0.95, 0.95, 0.95], phase, 1);
    m.tri(p0, p2, p1);
    m.tri(p1, p2, p3);
    m.tri(p2, p4, p3);
  }
  return m.finish();
}

// A leafy shoot, grown the way a real one is: a short twig carrying leaves
// in a golden-angle (2/5) spiral. Leaves near the base are mature and splay
// wide; toward the tip they are younger, smaller and yellower and hug the
// bud. Each leaf is folded along its midrib (a shallow V catches light on
// one half and shade on the other), droops under its own weight and curls
// a little sideways, and no two share proportions. `detail` 1 is a 6-triangle
// folded leaf on a drawn twig (a three-sided taper from the petiole, where
// the shoot sits on its wood: nine leaves and the twig are the old ten
// leaves' sixty triangles); 0 is a 2-triangle card, fewer and larger, for
// distance, each drawn from the petiole itself (no twig to hang it on), its
// narrow foot standing in for the stalk.
export function shootGeometry(leafCount = 14, detail = 1) {
  const out = mesher();
  const origin = new THREE.Vector3(0, 0, 0);
  if (detail) tube(out, origin, new THREE.Vector3(0, 0.74, 0), 0.02, 0, [0.6, 0.55, 0.36], [0.95, 1, 0.7], { cap: true, hinge1: 0.4 });
  // Where each vertex lies in its leaf (leafProfile): across the blade
  // (-1 to 1, 0 on the midrib) and along it (0 at the petiole, 1 at the
  // tip). The twig is marked along = -1. The joined frame lights the margin,
  // midrib and veins from it (shaders/leaf-light.wgsl); live ignores it.
  out.profile = [];
  while (out.profile.length < out.positions.length / 3 * 2) out.profile.push(0, -1);
  const random = seededRandom(7);
  const dir = new THREE.Vector3();
  const side = new THREE.Vector3();
  const lift = new THREE.Vector3();
  // Fewer far leaves stand in for more near ones, so each covers more.
  const enlarge = Math.sqrt(14 / leafCount) * (detail ? 1 : 0.92);
  for (let i = 0; i < leafCount; i++) {
    const t = (i + 0.5) / leafCount;
    const azimuth = i * 2.39996 + (random() - 0.5) * 0.5;
    const tilt = 1.3 - t * 0.75 + (random() - 0.5) * 0.3;
    dir.set(Math.sin(tilt) * Math.cos(azimuth), Math.cos(tilt), Math.sin(tilt) * Math.sin(azimuth));
    side.set(-Math.sin(azimuth), 0, Math.cos(azimuth));
    // The upper face: up and out from the twig.
    lift.crossVectors(side, dir).normalize();
    const grown = (0.5 + 0.5 * Math.sin(Math.PI * Math.min(1, 0.25 + t * 0.9))) * (0.85 + random() * 0.3);
    const length = 0.36 * grown * enlarge;
    smallLeaf(out, {
      // On the twig's axis: the petiole grows out of it.
      base: new THREE.Vector3(0, 0.06 + t * 0.62, 0),
      stalk: detail ? null : origin,
      dir: dir.clone(),
      side: side.clone(),
      lift: lift.clone(),
      length,
      width: length * (0.34 + random() * 0.14),
      widest: 0.38 + random() * 0.2,
      droop: 0.1 + random() * 0.2 + (1 - t) * 0.1,
      curl: (random() - 0.5) * 0.3,
      fold: 0.12 + random() * 0.1,
      detail,
      // Mature leaves sit in the shoot's own shade; young ones are yellower.
      shade: (0.82 + random() * 0.3) * (0.82 + t * 0.18),
      hue: (t - 0.55) * 0.14 + (random() - 0.5) * 0.06,
      // A few leaves on every shoot are going over: a dry, ochre tip.
      dry: random() < 0.09,
      phase: random(),
      reach: 0.5 + t * 0.5,
    });
  }
  const geometry = finish(out.positions, out.indices, out.colours, out.flutter);
  geometry.setAttribute("leafProfile", new THREE.Float32BufferAttribute(out.profile, 2));
  return geometry;
}

// A shoot as it is a metre or two from the lens (photos 06, 08): a twig
// forking into two or three side twigs, each ending in a whorl of small oval
// leaves; the newest in the middle of a whorl smallest, palest and most
// upright, the outer ones spreading. Every leaf folded at its midrib, cupped,
// curled and twisted its own way, its outline a smooth oval in five rows; a
// few worn at the tip or nicked at the edge, none perfect. The same leafProfile
// as shootGeometry, so the joined frame draws margin, midrib and veins on it.
// Covers about the area of shootGeometry(9, 1), which it stands in for.
export function shootNearGeometry(seed = 7) {
  const out = mesher();
  out.profile = [];
  const stems = () => { while (out.profile.length < out.positions.length / 3 * 2) out.profile.push(0, -1); };
  const random = seededRandom(seed * 131 + 17);
  const rnd = (a, b) => a + (b - a) * random();
  const WOOD = [0.5, 0.42, 0.3], WOOD_YOUNG = [0.78, 0.8, 0.52];
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  // The main twig, bowed a little.
  const tip = V(rnd(-0.06, 0.06), 0.74, rnd(-0.06, 0.06));
  const mid = V(rnd(-0.05, 0.05), 0.4, rnd(-0.05, 0.05));
  tube(out, V(0, 0, 0), mid, 0.02, 0.014, WOOD, WOOD, { cap: true, hinge1: 0.2 });
  tube(out, mid, tip, 0.014, 0.007, WOOD, WOOD_YOUNG, { hinge0: 0.2, hinge1: 0.45 });
  stems();
  const ends = [{ at: tip, dir: tip.clone().sub(mid).normalize(), size: 1 }];
  const forks = 3 + (random() < 0.5 ? 1 : 0);
  for (let f = 0; f < forks; f++) {
    const t = rnd(0.3, 0.62);
    const from = V(0, 0, 0).lerp(mid, Math.min(1, t / 0.54)).lerp(tip, Math.max(0, (t - 0.54) / 0.46));
    const az = f * 2.4 + rnd(-0.4, 0.4), out1 = V(Math.cos(az), 0, Math.sin(az));
    const dir = out1.multiplyScalar(rnd(0.55, 0.85)).add(V(0, 1, 0)).normalize();
    const len = rnd(0.2, 0.32);
    const end = from.clone().addScaledVector(dir, len);
    tube(out, from, end, 0.009, 0.005, WOOD, WOOD_YOUNG, { hinge0: 0.15, hinge1: 0.45 });
    stems();
    ends.push({ at: end, dir, size: rnd(0.78, 0.95) });
  }
  // A few single leaves up the main twig, in a spiral.
  for (let i = 0; i < 3; i++) {
    const t = 0.22 + i * 0.16 + rnd(-0.03, 0.03);
    const base = V(0, 0, 0).lerp(mid, Math.min(1, t / 0.54)).lerp(tip, Math.max(0, (t - 0.54) / 0.46));
    const az = i * 2.39996 + rnd(-0.4, 0.4);
    nearLeaf(out, base, V(0, 1, 0), az, rnd(1.05, 1.3), rnd(0.13, 0.16), 0.1, random);
  }
  // The whorls.
  for (const { at, dir, size } of ends) {
    const n = 5 + Math.floor(rnd(0, 3));
    const start = rnd(0, 6.28);
    for (let k = 0; k < n; k++) {
      const young = k / (n - 1);                 // 0 outer (oldest) to 1 innermost
      const az = start + k * 2.39996 + rnd(-0.25, 0.25);
      const tilt = (1.4 - 0.95 * young) * rnd(0.85, 1.1);
      const len = size * (0.17 - 0.07 * young) * rnd(0.85, 1.12);
      nearLeaf(out, at.clone().addScaledVector(dir, -0.012 * (1 - young)), dir, az, tilt, len, young, random);
    }
  }
  const geometry = finish(out.positions, out.indices, out.colours, out.flutter);
  geometry.setAttribute("leafProfile", new THREE.Float32BufferAttribute(out.profile, 2));
  // (Marks the near leaves: each lit by its own face, waxy; pack.js flag 8.)
  geometry.setAttribute("nearLeaves", new THREE.Float32BufferAttribute(new Float32Array(out.positions.length / 3), 1));
  return geometry;
}

// One small oval leaf for shootNearGeometry: from `base`, `tilt` radians off
// the twig's `axis` at azimuth `az`, `length` long; `young` 0 to 1.
function nearLeaf(out, base, axis, az, tilt, length, young, random) {
  const rnd = (a, b) => a + (b - a) * random();
  const ax = axis.clone().normalize();
  const ref = Math.abs(ax.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const u = ref.clone().cross(ax).normalize(), w = ax.clone().cross(u);
  const radial = u.clone().multiplyScalar(Math.cos(az)).addScaledVector(w, Math.sin(az));
  const dir = ax.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(radial, Math.sin(tilt)).normalize();
  const side = ax.clone().cross(radial).normalize();
  // Turned a little about its own midrib.
  const roll = rnd(-0.35, 0.35);
  const lift = side.clone().cross(dir).normalize();
  const sideR = side.clone().multiplyScalar(Math.cos(roll)).addScaledVector(lift, Math.sin(roll));
  const liftR = sideR.clone().cross(dir).normalize();
  const width = length * rnd(0.4, 0.54);
  const widest = rnd(0.5, 0.64);                 // obovate: widest past the middle
  const fold = rnd(0.16, 0.3), cup = rnd(-0.05, 0.12), droop = rnd(0.05, 0.22) * (1 - young * 0.6);
  const curl = rnd(-0.18, 0.18), twist = rnd(-0.5, 0.5);
  const hw = (t) => {
    if (t <= 0) return 0;
    const s = t < widest ? Math.sin((t / widest) * Math.PI * 0.5) : Math.pow(Math.cos(((t - widest) / (1 - widest)) * Math.PI * 0.5), 0.7);
    return Math.pow(Math.max(0, s), 0.8);
  };
  // Imperfections: a worn, browned tip or a nick out of one edge.
  const worn = random() < 0.14, nickAt = random() < 0.16 ? rnd(0.35, 0.8) : -1, nickSide = random() < 0.5 ? -1 : 1;
  const shade = rnd(0.82, 1.08) * (0.86 + 0.14 * young);
  const hue = (young - 0.4) * 0.22 + rnd(-0.04, 0.04);
  const phase = random();
  const point = (t, across) => {
    let h = hw(t);
    if (nickAt > 0 && Math.sign(across) === nickSide && Math.abs(t - nickAt) < 0.09) h *= 0.55 + 0.45 * Math.abs(t - nickAt) / 0.09;
    const tw = twist * t * t;
    const s = sideR.clone().multiplyScalar(Math.cos(tw)).addScaledVector(liftR, Math.sin(tw));
    const l = liftR.clone().multiplyScalar(Math.cos(tw)).addScaledVector(sideR, -Math.sin(tw));
    return base.clone()
      .addScaledVector(dir, length * t)
      .addScaledVector(l, -droop * length * t * t + fold * width * Math.abs(across) * h + cup * width * across * across * h)
      .addScaledVector(s, across * width * h + curl * length * t * t);
  };
  const { positions, colours, indices, flutter, profile } = out;
  const first = positions.length / 3;
  const push = (t, across, rib) => {
    const p = point(t, across);
    positions.push(p.x, p.y, p.z);
    profile.push(across * hw(t), t);
    const k = shade * (0.74 + 0.26 * Math.min(1, t * 2.2)) * rib;
    const sere = worn ? Math.max(0, t - 0.7) / 0.3 : 0;
    colours.push(k * (1 + hue * 0.8) * (1 + sere * 0.5), k * (1 + hue * 0.25) * (1 + sere * 0.05), k * (1 - hue * 0.9) * (1 - sere * 0.45));
    flutter.push(phase, t * (0.6 + 0.4 * young));
  };
  const rows = [0.12, 0.3, 0.5, 0.7, 0.88];
  push(0, 0, 1.06);
  for (const t of rows) { push(t, -1, 0.95); push(t, 0, 1.06); push(t, 1, 1.0); }
  push(1, 0, 1.08);
  // Base fan, row strips, tip fan.
  indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  for (let r = 0; r < rows.length - 1; r++) {
    const a = first + 1 + r * 3, b = a + 3;
    indices.push(a, b, a + 1, a + 1, b, b + 1, a + 1, b + 1, a + 2, a + 2, b + 1, b + 2);
  }
  const last = first + 1 + (rows.length - 1) * 3, end = first + 1 + rows.length * 3;
  indices.push(last, end, last + 1, last + 1, end, last + 2);
}

function smallLeaf(out, { base, dir, side, lift, length, width, widest, droop, curl, fold, detail, shade, hue, dry = false, phase, reach, stalk = null }) {
  const { positions, colours, indices, flutter, profile } = out;
  const first = positions.length / 3;
  const halfWidthAt = (t) => t < widest
    ? Math.sin((t / widest) * Math.PI * 0.5)
    : Math.pow(Math.cos(((t - widest) / (1 - widest)) * Math.PI * 0.5), 0.8);
  const point = (t, across) => {
    const halfWidth = halfWidthAt(t);
    return base
      .clone()
      .addScaledVector(dir, length * t)
      // Droop, and the fold: the blade halves rise from the midrib.
      .addScaledVector(lift, -droop * length * t * t + fold * width * Math.abs(across))
      .addScaledVector(side, across * width * halfWidth + curl * length * t * t);
  };
  // `rib`: the midrib (base, middle and tip) is paler than the blade's
  // edges, so each leaf reads as a leaf, not a flat card.
  const push = (p, t, rib = 1, across = 0) => {
    positions.push(p.x, p.y, p.z);
    // In leaf space: across in widths from the midrib, so the midline is
    // straight in every triangle (it zigzagged in ±1 across the strips).
    profile?.push(across * halfWidthAt(Math.min(1, Math.max(0, t))), t);
    const k = shade * (0.72 + 0.28 * Math.min(1, t * 2.2)) * rib;
    const sere = dry ? Math.max(0, t - 0.55) / 0.45 : 0;
    colours.push(k * (1 + hue * 0.8) * (1 + sere * 0.6), k * (1 + hue * 0.2) * (1 + sere * 0.15), k * (1 - hue * 0.9) * (1 - sere * 0.4));
    // Flutter hinges at the petiole; leaves near the twig's tip swing more.
    flutter.push(phase, t * reach);
  };
  if (detail === 0) {
    push(stalk ?? point(0, 0), 0, 1.08);
    push(point(0.45, -1), 0.45, 0.9, -1);
    push(point(0.45, 1), 0.45, 0.9, 1);
    push(point(1, 0), 1, 1.06);
    // Split along the midrib, base to tip, so it shades as a line.
    indices.push(first, first + 1, first + 3, first, first + 3, first + 2);
    return;
  }
  // Spend the same six triangles on three pairs of curved shoulders.
  // Offset the two sides slightly so the leaf twists toward its tip.
  push(point(0,0),0,1.07);
  for(const t of [0.185, widest, 0.82]){
    const twist = 0.028*Math.sin(phase*6.28+t*3);
    push(point(t-twist,-1), t, 0.95, -1);
    push(point(t+twist, 1), t, 1.04, 1);
  }
  push(point(1,0),1,1.1);
  for (const k of [0,1,2, 1,3,2, 2,3,4, 3,5,4, 4,5,6, 5,7,6]) indices.push(first+k);
}

// One leaf (or petal, bract or style) from `base` along `dir`, bowed along
// `lift` and spread along `side`. The outline is a smooth ovate curve with a
// rounded tip; `detail` 0 is a 4-triangle rounded card for distance, 1 adds a
// raised midrib, 2 is the full cupped blade.
function blade(out, {
  base,
  dir,
  side,
  lift,
  length,
  width,
  droop = 0.1,
  widest = 0.4,
  blunt = 0.7,
  curl = 0,
  cup = 0.14,
  detail = 2,
  shade = 1,
  hue = 0,
  colour = null,
}) {
  const { positions, colours, indices, profile } = out;
  const first = positions.length / 3;
  // Half-width at t: zero at base and tip, peak at `widest`; `blunt` rounds
  // the tip (1 = elliptic, lower = more pointed).
  const halfWidth = (t) => {
    const s = t < widest ? t / widest : 1 - (t - widest) / (1 - widest);
    const shape = t < widest ? Math.sin((s * Math.PI) / 2) : Math.pow(Math.sin((s * Math.PI) / 2), blunt);
    return width * Math.pow(Math.max(0, shape), 0.85);
  };
  const point = (t, across) => {
    const bow = -droop * length * t * t;
    // Cupped: edges curl up toward `lift` and the midrib is the low line.
    const dish = cup * width * across * across;
    return base
      .clone()
      .addScaledVector(dir, length * t)
      .addScaledVector(lift, bow + dish)
      .addScaledVector(side, across * halfWidth(t) + curl * length * t * t);
  };
  const tint = colour ?? [1, 1, 1];
  const push = (p, t, across = 0) => {
    positions.push(p.x, p.y, p.z);
    profile?.push(across * halfWidth(t) / width, t);
    // The base sits in the shoot's shade. Hue shifts swing a leaf toward
    // yellow (young, positive) or blue-green (old, negative).
    const k = shade * (0.78 + 0.22 * Math.min(1, t * 2));
    colours.push(
      tint[0] * k * (1 + hue * 0.7),
      tint[1] * k,
      tint[2] * k * (1 - hue * 0.7),
    );
  };
  const rows = detail === 0 ? [0.3, 0.68] : detail === 1 ? [0.22, 0.5, 0.78] : [0.12, 0.3, 0.5, 0.7, 0.87];
  const midrib = detail > 0;
  push(point(0, 0), 0);
  for (const t of rows) {
    push(point(t, -1), t, -1);
    if (midrib) push(point(t, 0), t);
    push(point(t, 1), t, 1);
  }
  push(point(1, 0), 1);
  const stride = midrib ? 3 : 2;
  const tip = first + 1 + rows.length * stride;
  const row = (i, k) => first + 1 + i * stride + k;
  const right = stride - 1;
  // Base fan, bands, tip fan.
  if (midrib) indices.push(first, row(0, 0), row(0, 1), first, row(0, 1), row(0, 2));
  else indices.push(first, row(0, 0), row(0, 1));
  for (let i = 0; i < rows.length - 1; i++)
    for (let k = 0; k < right; k++)
      indices.push(row(i, k), row(i + 1, k), row(i, k + 1), row(i, k + 1), row(i + 1, k), row(i + 1, k + 1));
  const last = rows.length - 1;
  if (midrib) indices.push(row(last, 0), tip, row(last, 1), row(last, 1), tip, row(last, 2));
  else indices.push(row(last, 0), tip, row(last, 1));
}

// A unit leaf from y = -1 (attachment) to 1 (tip) for ferns, palms, aloes and
// grasses: the same rounded, cupped outline as the shoot leaves.
export function leafGeometry(detail = 2) {
  const out = { positions: [], colours: [], indices: [], profile: [] };
  blade(out, {
    base: new THREE.Vector3(0, -1, 0),
    dir: new THREE.Vector3(0, 1, 0),
    side: new THREE.Vector3(1, 0, 0),
    lift: new THREE.Vector3(0, 0, 1),
    length: 2,
    width: 0.3,
    droop: 0.1,
    widest: 0.38,
    blunt: 0.6,
    cup: 0.3,
    detail,
  });
  // Hinged at the attachment (y = -1), swinging most at the tip.
  const flutter = [];
  for (let i = 1; i < out.positions.length; i += 3) flutter.push(0, (out.positions[i] + 1) / 2);
  const geometry = finish(out.positions, out.indices, out.colours, flutter);
  geometry.setAttribute("leafProfile", new THREE.Float32BufferAttribute(out.profile, 2));
  return geometry;
}

// ---- Flower heads. Unit size, facing +y; instances scale, orient and tint.

// An aloe candle on its peduncle. The stalk rises SPIKE_STALK units from
// its foot, where it stands on the rosette's crown, to the raceme, which
// goes on up as a drawn rachis (one three-sided taper, the stalk's, to a
// point above the last bud) with drooping tubular florets spiralling round
// it. Stalk and candle are one form, so the candle is never drawn without
// its stalk (a peduncle in the wood set went at 16 m, the candle at 200 m).
// The origin is the stalk's middle (the foot is at -SPIKE_STALK / 2), so
// the form's bound is no larger than it must be. Each floret is a slim
// three-sided tube from its pedicel on the rachis's axis out and down to an
// open mouth, so it reads round from every side. Open flowers below are
// paler and yellower, with a pale lip; tight buds at the tip are deep red
// and stand closer. Vertex colour carries that gradient; the instance
// tints it. 30 florets, stalk and rachis: 100 triangles (the old 44 kites
// round no stem were 88). Far off (9) stalk and rachis are one sliver: 28.
export const SPIKE_STALK = 6.6;
export function spikeGeometry(florets = 30) {
  const m = mesher();
  const low = -SPIKE_STALK / 2;
  const foot = new THREE.Vector3(0, low, 0);
  const start = new THREE.Vector3(0, low + SPIKE_STALK, 0);
  const top = new THREE.Vector3(0, low + SPIKE_STALK + 1.58, 0);
  const stalk = [0.42, 0.46, 0.3], rachis = [0.55, 0.42, 0.3];
  const near = florets > 12;
  if (near) {
    tube(m, foot, start, 0.08, 0.035, stalk, rachis, { cap: true });
    tube(m, start, top, 0.035, 0, rachis, rachis);
  } else m.tri(m.vertex(new THREE.Vector3(-0.07, low, 0), stalk), m.vertex(top, rachis), m.vertex(new THREE.Vector3(0.07, low, 0), stalk));
  // Fewer far florets, each a little fuller, cover the same candle.
  const fuller = near ? 1 : 1.35;
  const axis = new THREE.Vector3();
  const u = new THREE.Vector3();
  const v = new THREE.Vector3();
  for (let i = 0; i < florets; i++) {
    const t = i / (florets - 1);
    const azimuth = i * GOLDEN_ANGLE;
    const open = 1 - t;
    const out = new THREE.Vector3(Math.cos(azimuth), 0, Math.sin(azimuth));
    const reach = (0.1 + open * 0.12) * fuller;
    const droop = (0.05 + open * 0.3) * fuller;
    // The pedicel leaves the rachis on its axis (inside the drawn stem).
    const base = new THREE.Vector3(0, low + SPIKE_STALK + 0.04 + t * 1.46, 0);
    const mouth = base.clone().addScaledVector(out, reach).add(new THREE.Vector3(0, -droop, 0));
    axis.subVectors(mouth, base).normalize();
    u.crossVectors(axis, out).normalize();
    v.crossVectors(axis, u);
    const w = 0.048 * (0.55 + open * 0.6) * fuller;
    const c = [1.0 - t * 0.25, 0.95 - t * 0.6, 0.6 - t * 0.45];
    const lip = [c[0] * 1.08, c[1] * (1.05 + open * 0.15), c[2] * 1.05];
    const apex = m.vertex(base, [c[0] * 0.7, c[1] * 0.7, c[2] * 0.7], 0, 0);
    const ring = [0, 1, 2].map((k) => {
      const a = azimuth + (k / 3) * Math.PI * 2;
      return m.vertex(mouth.clone().addScaledVector(u, Math.cos(a) * w).addScaledVector(v, Math.sin(a) * w), lip, 0, 1);
    });
    for (let k = 0; k < 3; k++) m.tri(apex, ring[k], ring[(k + 1) % 3]);
  }
  return m.finish();
}

// Petal geometries without their own gradient get white vertex colour, so
// one vertex-coloured material serves every flower.
export function white(geometry) {
  if (!geometry.attributes.color)
    geometry.setAttribute(
      "color",
      new THREE.Float32BufferAttribute(new Float32Array(geometry.attributes.position.count * 3).fill(1), 3),
    );
  return geometry;
}

// An erica bell: a small urn hanging from its pedicel. The origin is where
// the pedicel leaves the sprig (the instance sits there, on the twig); the
// bell hangs along +y: a closed rounded top, a three-sided body widening to
// a flared mouth turned a sixth from the shoulders (it reads round), deep
// at the top and pale at the lip. Ten triangles (the old gem was fifteen,
// set at the bell's middle, beside nothing).
export function bellGeometry() {
  const m = mesher();
  const pedicel = [0.55, 0.62, 0.45], deep = [0.78, 0.7, 0.78], lip = [1.12, 1.08, 1.08];
  // The pedicel: a sliver from the twig into the bell's crown.
  m.tri(m.vertex(new THREE.Vector3(-0.05, 0, 0), pedicel), m.vertex(new THREE.Vector3(0.05, 0, 0), pedicel), m.vertex(new THREE.Vector3(0, 0.3, 0), deep));
  const top = m.vertex(new THREE.Vector3(0, 0.3, 0), deep, 0.3, 0.2);
  const ring = (r, y, turn, c, hinge) => Array.from({ length: 3 }, (_, k) => {
    const a = turn + (k / 3) * Math.PI * 2;
    return m.vertex(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r), c, 0.3, hinge);
  });
  const shoulder = ring(0.36, 0.5, 0, [0.9, 0.85, 0.9], 0.4);
  const mouth = ring(0.4, 1.15, Math.PI / 3, lip, 1);
  for (let k = 0; k < 3; k++) {
    const k1 = (k + 1) % 3;
    m.tri(top, shoulder[k1], shoulder[k]);
    m.tri(shoulder[k], shoulder[k1], mouth[k]);
    m.tri(shoulder[k1], mouth[k1], mouth[k]);
  }
  return m.finish();
}

// Where the shrub's stems end (shrubMassGeometry), in its unit space: the
// midline of each stem's leading spray a little short of its tip, on the
// drawn card of the nearest level. Flowers hang from these.
export function shrubTips() {
  const up = new THREE.Vector3(0, 1, 0);
  return Array.from({ length: 11 }, (_, j) => {
    const random = seededRandom(67 + 541 * j);
    const angle = j * GOLDEN_ANGLE + random() * .33;
    const out = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
    const radius = .08 + Math.sqrt(j / 10) * .78;
    const height = (1.08 - radius ** 2 * .73) * (.86 + .19 * random());
    const crown = out.clone().multiplyScalar(radius).setY(height);
    const foot = out.clone().multiplyScalar(.12 * radius).setY(-.10);
    const joint = foot.clone().lerp(crown, .35);
    // (The near spray is two segments, its midline straight between them.)
    const spine = (v) => joint.clone().lerp(crown, v).addScaledVector(up, .08 * Math.sin(Math.PI * v));
    return spine(0.5).lerp(spine(1), 0.7);
  });
}
