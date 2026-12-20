// Fynbos forms beyond the leafy mass (the joined frame, forest.js), from
// the reference photos:
//
//  - everlasting cushions (photos 11, 47, 50): a low felted dune cushion
//    covered in white everlasting heads, buds and dark old heads, with
//    dead patches where they thin;
//  - twig sprays (photo 05): a fine, forking, grey-brown twig bush over a
//    small leafy heart, each twig ending in a small grey woolly head;
//  - felted buds (photo 10): woolly white bud heads held just above a
//    silver felted shrub's crown.
//
// Florets and buds are built in the shrub mass's own unit space
// (plant-forms.js shrubMassGeometry: a dome of radius 0.9 whose top is at
// 1.08 - 0.73 r²), so an instance takes the mass's own transform. Each
// set comes in a few variants grown from different seeds, and every bush
// turns and scales its own, so no two read alike. Vertex colour carries the
// organ's colour; the instance colour only tints it a little.
import * as THREE from "three";
import { seededRandom } from "./random.js";
import { mesher, tube } from "./plant-forms.js";

const V = (x, y, z) => new THREE.Vector3(x, y, z);
// (Vertex colours are linear; the colours here are written in sRGB.)
const lin = (c) => c.map((x) => Math.pow(Math.max(0, x), 2.2));

// A point on the mass's leafy skin along `dir` from its heart, a little
// inside the cards' reach (pincushion-forms.js pincushionBushes).
function skin(dir) {
  const o = V(0, 0.35, 0);
  let lo = 0, hi = 2;
  for (let k = 0; k < 16; k++) {
    const mid = (lo + hi) / 2, p = o.clone().addScaledVector(dir, mid), r = Math.hypot(p.x, p.z);
    if (r > 0.9 || p.y > 1.08 - 0.73 * r * r) hi = mid; else lo = mid;
  }
  const p = o.addScaledVector(dir, lo);
  return V(p.x * 0.86, p.y * 0.97, p.z * 0.86);
}

// A woolly ball: a ring of `sides` round its waist, a crown raised along
// `n` and a foot below; pale on top, shaded at the waist, dark underneath,
// so it reads round with no hard outline.
function ball(m, p, n, r, rise, colour, sides, spin) {
  const [u, v] = across(n);
  const waist = lin(colour.map((x) => x * 0.68));
  const ring = [];
  for (let k = 0; k < sides; k++) {
    const a = spin + (k / sides) * Math.PI * 2;
    const rr = r * (0.85 + 0.3 * ((k * 7 + 3) % 5) / 4);
    ring.push(m.vertex(p.clone().addScaledVector(u, Math.cos(a) * rr).addScaledVector(v, Math.sin(a) * rr), waist, spin, 0.6));
  }
  const top = m.vertex(p.clone().addScaledVector(n, rise), lin(colour), spin, 1);
  const foot = m.vertex(p.clone().addScaledVector(n, -rise * 0.5), lin(colour.map((x) => x * 0.35)), spin, 0.4);
  for (let k = 0; k < sides; k++) {
    m.tri(ring[k], ring[(k + 1) % sides], top);
    m.tri(ring[(k + 1) % sides], ring[k], foot);
  }
}

// The plane across a direction: two unit vectors square to `n` and each other.
function across(n) {
  const u = Math.abs(n.y) < 0.9 ? V(0, 1, 0).cross(n).normalize() : V(1, 0, 0).cross(n).normalize();
  return [u, n.clone().cross(u)];
}

// A soft dome: a cone whose rim is in shadow, so it reads as a lit bump
// with no hard outline (a uniformly pale facet read as a paper chip).
function dome(m, p, n, r, rise, colour, sides, spin, rimShade = 0.45, hinge = 0.5) {
  const [u, v] = across(n);
  const rimColour = lin(colour.map((x, k) => x * rimShade * [1, 0.97, 0.9][k]));
  const rim = [];
  for (let k = 0; k < sides; k++) {
    const a = spin + (k / sides) * Math.PI * 2;
    const rr = r * (0.82 + 0.36 * ((k * 7 + 3) % 5) / 4);
    rim.push(m.vertex(p.clone().addScaledVector(u, Math.cos(a) * rr).addScaledVector(v, Math.sin(a) * rr), rimColour, spin, hinge * 0.6));
  }
  const top = m.vertex(p.clone().addScaledVector(n, rise), lin(colour), spin, hinge);
  for (let k = 0; k < sides; k++) m.tri(rim[k], rim[(k + 1) % sides], top);
}

// An everlasting head (reference photos 47 and 50): a dense rosette of
// papery bracts, white at the tip and grey in the folds, round a crimson
// eye with a paler heart. A cupped disc carries the rosette's body and a
// whorl of short pointed bracts makes its serrated rim, so the head reads
// as one solid white form: lone bract slivers, thinner than a pixel a few
// metres off, flashed as the camera moved. A bud is a closed whorl; an
// old head a dull dark woolly knot. `detail` 3: rim bracts, an upright
// inner cup and a stalk on the skirt; 2: fewer, wider rim bracts.
const BRACT_TIP = [0.8, 0.8, 0.76];
const BRACT_FOOT = [0.66, 0.66, 0.62];
const CRIMSON = [0.44, 0.07, 0.13];
const HEART = [0.78, 0.76, 0.72];
// An old head's knot, dark at the foot, dull grey-brown at the tips.
const OLD_HEAD = [[0.14, 0.12, 0.1], [0.34, 0.31, 0.27]];
const FELT_SCALE = [[0.36, 0.4, 0.34], [0.62, 0.66, 0.58]];
function everlasting(m, h, random, detail) {
  const [u, v] = across(h.n);
  const { p, n, r } = h;
  const tint = (c, k) => lin(c.map((x, i) => Math.min(1, x * (h.colour[i] / 0.8) * k)));
  const out = (a) => u.clone().multiplyScalar(Math.cos(a)).addScaledVector(v, Math.sin(a));
  // A point on the head: `rr` out at angle `a`, `up` along the axis.
  const at = (a, rr, up) => p.clone().addScaledVector(out(a), rr).addScaledVector(n, up);
  // `count` bracts with feet on a ring of radius `foot` raised `lift`,
  // each opening `open` radians off the axis; `overlap` 1: feet just touch.
  const whorl = (count, open, length, foot, lift, phase, overlap, [footColour, tipColour] = [BRACT_FOOT, BRACT_TIP]) => {
    const half = (Math.PI / count) * overlap;
    for (let k = 0; k < count; k++) {
      const a = h.spin + phase + (k / count) * Math.PI * 2 + (random() - 0.5) * (2.2 / count);
      const o = open + (random() - 0.5) * 0.3, len = length * (0.6 + 0.75 * random() ** 1.5);
      const shade = 0.84 + 0.26 * random();
      const tip = at(a, foot + Math.sin(o) * len, lift + Math.cos(o) * len);
      m.tri(m.vertex(at(a - half, foot, lift), tint(footColour, shade), h.spin, 0.3),
        m.vertex(at(a + half, foot, lift), tint(footColour, shade), h.spin, 0.3),
        m.vertex(tip, tint(tipColour, shade), h.spin, 0.6));
    }
  };
  if (h.kind === "dead") {
    whorl(detail === 3 ? 6 : 4, 0.35, r * 0.55, r * 0.16, -r * 0.2, 0, 1.4, OLD_HEAD);
    return;
  }
  if (h.kind === "bud" && h.woolly) {
    // A fat woolly bud (photo 10): grey-green outer scales cupping tiers
    // of white ones that close to a point.
    if (detail === 3) whorl(6, 1.0, r * 0.6, r * 0.3, -r * 0.35, 0, 1.5, FELT_SCALE);
    whorl(detail === 3 ? 7 : 5, 0.55, r * 0.85, r * 0.3, -r * 0.3, 0.4, 1.5);
    whorl(detail === 3 ? 6 : 4, 0.2, r * 0.8, r * 0.2, r * 0.05, 0.9, 1.4);
    return;
  }
  if (h.kind === "bud") {
    whorl(detail === 3 ? 6 : 4, 0.24, r * 0.8, r * 0.17, -r * 0.1, 0, 1.3);
    return;
  }
  // The body: a cup whose rim is lifted by how closed the head is. The
  // crimson eye and the white body have separate rings, so the crimson
  // ends sharply instead of smearing pink across the body; up close a
  // small white heart stands in the eye.
  const rim = 6, reach = r * 0.62, lift = r * 0.32 * Math.cos(h.open);
  const ring = (k, rr, up) => at(h.spin + (k / rim) * Math.PI * 2, rr, up);
  const centre = m.vertex(at(0, 0, r * 0.05), lin(CRIMSON), h.spin, 0.4);
  const eye = Array.from({ length: rim }, (_, k) => m.vertex(ring(k, r * 0.3, r * 0.06), lin(CRIMSON), h.spin, 0.4));
  const under = Array.from({ length: rim }, (_, k) => m.vertex(ring(k, r * 0.3, r * 0.06), tint(BRACT_TIP, 0.8), h.spin, 0.4));
  const lip = Array.from({ length: rim }, (_, k) => m.vertex(ring(k + 0.5, reach, lift), tint(BRACT_TIP, 0.95), h.spin, 0.5));
  for (let k = 0; k < rim; k++) {
    m.tri(centre, eye[k], eye[(k + 1) % rim]);
    m.tri(under[k], lip[k], under[(k + 1) % rim]);
  }
  if (detail === 3) {
    const top = m.vertex(at(0, 0, r * 0.1), lin(HEART), h.spin, 0.4);
    const foot = Array.from({ length: 5 }, (_, k) => m.vertex(at(h.spin + k * 1.2566 + random() * 0.4, r * (0.1 + 0.04 * random()), r * 0.07), lin(HEART.map((x) => x * 0.85)), h.spin, 0.4));
    for (let k = 0; k < 5; k++) m.tri(top, foot[k], foot[(k + 1) % 5]);
    // The rim's fringe, and an upright inner cup round the eye.
    whorl(13, h.open, r * 0.4, reach * 0.85, lift * 0.85, 0.2, 2.0);
    whorl(6, h.open * 0.4, r * 0.3, r * 0.34, r * 0.05, 0.5, 1.25);
  } else whorl(8, h.open, r * 0.5, reach * 0.8, lift * 0.85, 0.2, 1.8);
  // Stalks show only on the skirt, where the cushion is seen from the side.
  if (detail === 3 && h.stalk) {
    const felt = lin([0.4, 0.44, 0.37]);
    tube(m, h.stalkFoot, p.clone().addScaledVector(n, -r * 0.1), r * 0.09, r * 0.07, felt, felt, { sides: 3, phase: h.spin, hinge0: 0.1, hinge1: 0.3 });
  }
}

// The heads of one cushion, the same at every detail: buds, half-open
// shuttlecocks (photo 91), open rosettes (94) and black old heads mixed,
// each tilted toward the sky its own way on a stalk just clear of the
// leaves; one or two dead patches where they thin and go grey-brown.
function cushionHeads(seed) {
  const random = seededRandom(seed * 4099 + 17);
  const dead = Array.from({ length: 1 + Math.floor(random() * 2) }, () => {
    const a = random() * Math.PI * 2, y = 0.2 + random() * 0.6;
    return { d: V(Math.cos(a) * Math.sqrt(1 - y * y), y, Math.sin(a) * Math.sqrt(1 - y * y)), r: 0.35 + random() * 0.3 };
  });
  const heads = [];
  // Whole heads' triangles (everlasting at detail 3), kept under the 4095 a
  // geometry may hold (core/pack.js visId).
  let tris = 0;
  for (let i = 0; i < 170 && tris < 3950; i++) {
    // Over the dome down to its skirt, a little denser on top.
    const y = 0.25 + Math.pow(random(), 0.7) * 0.75;
    const a = random() * Math.PI * 2;
    const c = Math.sqrt(Math.max(0, 1 - Math.min(1, y) ** 2));
    const dir = V(Math.cos(a) * c, y, Math.sin(a) * c).normalize();
    let deadness = 0;
    for (const d of dead) deadness = Math.max(deadness, 1 - dir.distanceTo(d.d) / d.r);
    const skip = deadness > 0 && random() < deadness * 0.6;
    const stalkFoot = skin(dir).addScaledVector(dir, -0.04);
    const p = skin(dir).addScaledVector(dir, 0.005 + 0.025 * random()).add(V(0, 0.01 + 0.03 * random(), 0));
    const n = dir.clone().multiplyScalar(0.6).add(V((random() - 0.5) * 0.7, 1, (random() - 0.5) * 0.7)).normalize();
    const age = random();
    const kind = age < 0.1 || deadness > 0.5 ? "dead" : age < 0.3 ? "bud" : "open";
    const colour = [0.8 - 0.25 * deadness, 0.8 - 0.27 * deadness, 0.78 - 0.04 * random() - 0.3 * deadness];
    const r = (0.045 + 0.03 * random()) * (kind === "bud" ? 0.6 : 1);
    const stalk = y < 0.5;
    if (!skip) tris += (kind === "open" ? 38 : 6) + (stalk ? 6 : 0);
    heads.push({
      skip, p, n, r, colour, stalkFoot, kind, stalk,
      // From shuttlecock (photo 91) to flat rosette (94), radians off the axis.
      open: 0.55 + random() * 0.75, spin: random() * 6.3, share: random(),
    });
  }
  return heads.filter((h) => !h.skip);
}

// `detail` 3: whole heads; 2: one whorl and the eye; 1: a soft dome for a
// head a few pixels wide, two in three grown to cover the rest; 0: one in
// three, grown. Every level shares the heads, so a change shows no jump.
// A cushion's instance is about half as tall as it is wide
// (vegetation.js SPECIES.cushion): each head is built twice as tall about
// its own foot so it stands round, not squashed.
const UNSQUASH = 2;
export function cushionFlorets(seed = 1, detail = 3) {
  const random = seededRandom(seed * 613 + 3);
  const m = mesher();
  for (const h of cushionHeads(seed)) {
    const from = m.positions.length;
    if (detail >= 2) everlasting(m, h, random, detail);
    else {
      const share = detail === 1 ? 2 / 3 : 1 / 3;
      if (h.share > share) continue;
      const grow = 1 / Math.sqrt(share);
      dome(m, h.p, h.n, h.r * 0.75 * grow, h.r * 0.5 * grow, h.kind === "dead" ? OLD_HEAD[1] : h.colour, 3, h.spin, 0.6);
    }
    for (let i = from + 1; i < m.positions.length; i += 3) m.positions[i] = h.p.y + (m.positions[i] - h.p.y) * UNSQUASH;
  }
  return m.finish();
}

// Woolly white bud heads held just above a felted crown (photo 10), on
// the upper half, in small groups of two to four on pale felted stalks.
// `detail` 1: tiered buds; 0: one closed whorl each, no stalks.
export function feltedBuds(seed = 1, detail = 1) {
  const random = seededRandom(seed * 3571 + 5);
  const m = mesher();
  for (let g = 0; g < 10; g++) {
    const y = 0.45 + random() * 0.5;
    const a = random() * Math.PI * 2;
    const c = Math.sqrt(1 - y * y);
    const dir = V(Math.cos(a) * c, y, Math.sin(a) * c);
    const base = skin(dir);
    const stem = lin([0.62, 0.64, 0.58]);
    const tip = base.clone().addScaledVector(dir, 0.03).add(V(0, 0.03 + random() * 0.03, 0));
    if (detail) tube(m, base, tip, 0.008, 0.006, stem, stem, { sides: 3, hinge0: 0.3, hinge1: 0.8, phase: random() });
    const count = 1 + Math.floor(random() * 3);
    for (let k = 0; k < count; k++) {
      const off = V(random() - 0.5, random() * 0.4, random() - 0.5).multiplyScalar(0.05);
      const w = 0.78 + 0.08 * random();
      everlasting(m, {
        p: tip.clone().add(off), n: dir.clone().add(V((random() - 0.5) * 0.5, 1.2, (random() - 0.5) * 0.5)).normalize(),
        r: 0.026 + 0.012 * random(), colour: [w, w, w * 0.96], spin: random() * 6.3, kind: "bud", woolly: true,
      }, random, detail ? 3 : 2);
    }
  }
  return m.finish();
}

// A fine twig bush (photo 05): stems leaning out from the foot, forking
// two or three times into finer twigs, each ending in a small grey woolly
// head. Unit size: about 1 tall and 1 across (the instance takes the
// bush's spread and height). `detail` 0: fewer stems and forks.
export function twigSpray(seed = 1, detail = 1) {
  const random = seededRandom(seed * 7717 + 29);
  const m = mesher();
  // Many fine dark stems (photo 05 reads as a grey-brown haze of twigs).
  const stems = detail ? 9 : 6;
  const depth = detail ? 3 : 2;
  const bark = [0.26, 0.22, 0.19], pale = [0.38, 0.35, 0.32];
  const tipHead = (p, n) => {
    // Small, dull grey woolly heads, not flowers.
    const g = 0.46 + 0.08 * random();
    const r = 0.012 + 0.008 * random();
    const side = n.clone().add(V(random() - 0.5, random() - 0.5, random() - 0.5)).normalize();
    ball(m, p, side, r, r * 1.1, [g, g * 0.98, g * 0.92], 3, random() * 6.3);
  };
  const grow = (from, dir, length, r, level, phase) => {
    // Bowed a little, the far end dipping.
    const to = from.clone().addScaledVector(dir, length).add(V(0, -0.04 * length * level, 0));
    const c0 = bark.map((x, k) => x + (pale[k] - x) * (level / depth) * 0.6);
    tube(m, from, to, r, r * 0.65, lin(c0), lin(c0), { sides: 3, phase, hinge0: level * 0.25, hinge1: (level + 1) * 0.25 });
    if (level >= depth) {
      tipHead(to, dir);
      return;
    }
    const kids = level === 0 ? 2 + Math.floor(random() * 2) : 2 + (random() < 0.4 ? 1 : 0);
    for (let k = 0; k < kids; k++) {
      const spread = 0.35 + random() * 0.4;
      const turn = V(random() - 0.5, random() * 0.6, random() - 0.5).multiplyScalar(spread * 2);
      const d = dir.clone().add(turn).normalize();
      if (d.y < 0.1) d.y = 0.1 + random() * 0.2;
      grow(to, d.normalize(), length * (0.55 + random() * 0.2), r * 0.62, level + 1, phase + k * 0.3);
    }
    // Some stems carry a head at the fork as well.
    if (random() < 0.3) tipHead(to, dir);
  };
  for (let s = 0; s < stems; s++) {
    const a = s * 2.39996 + random() * 0.6;
    const lean = 0.25 + random() * 0.55;
    const dir = V(Math.cos(a) * lean, 1, Math.sin(a) * lean).normalize();
    grow(V(Math.cos(a) * 0.04, -0.03, Math.sin(a) * 0.04), dir, 0.34 + random() * 0.14, 0.009, 0, random());
  }
  return m.finish();
}

// The instances for every mass that carries one of these forms
// (vegetation.js growMass `form`). Each list's index is the variant.
export const FYNBOS_VARIANTS = 3;
export function fynbosForms(masses, seed = 1) {
  const random = seededRandom(seed * 131 + 7);
  const sets = { florets: [], buds: [], twigs: [] };
  for (const k of Object.keys(sets)) for (let v = 0; v < FYNBOS_VARIANTS; v++) sets[k].push([]);
  for (const mass of masses) {
    if (!mass.form) continue;
    const variant = Math.floor(random() * FYNBOS_VARIANTS);
    const tint = 0.92 + random() * 0.16;
    const color = new THREE.Color(tint, tint, tint * (0.97 + random() * 0.06));
    if (mass.form === "cushion" || mass.form === "felted") {
      // The mass's own transform, turned its own way about its axis.
      const turn = new THREE.Quaternion().setFromEuler(mass.rotation)
        .multiply(new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), random() * Math.PI * 2));
      (mass.form === "cushion" ? sets.florets : sets.buds)[variant].push({
        position: mass.position.clone(), scale: mass.scale.clone(),
        rotation: new THREE.Euler().setFromQuaternion(turn), color,
      });
    } else if (mass.form === "twiggy") {
      const s = mass.twig;
      sets.twigs[variant].push({
        position: mass.position.clone(), scale: V(s.spread, s.height, s.spread),
        rotation: new THREE.Euler(mass.rotation.x * 0.5, random() * Math.PI * 2, mass.rotation.z * 0.5), color,
      });
    }
  }
  return sets;
}
