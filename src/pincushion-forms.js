// Pincushion heads (Leucospermum, Sky's photos 15 and 43), grown by rule.
//
// A head is a small woolly receptacle ringed by grey-green bracts, from
// which the flowers open from the outside in: each flower is a slender
// perianth tube that splits, releasing a long style that springs outward,
// then curves up and in toward the head's crown like the fingers of a
// cupped hand, ending in a thickened knob (the pollen presenter). Styles
// differ in length and curve; neighbours cross; the youngest, at the
// crown, are still short and hooked inside their tubes. An old head goes
// ragged and duller: styles droop, some are gone.
//
// Each head is grown from its own seed with its own openness and age, so
// no two match. Unit size: the head about 1 across when open, its foot at
// the origin facing +y. Vertex colours: style (base cream-yellow to its
// colour at the tip), knob (paler, yellow), bracts (grey-green): the
// instance colour (the species' head colour) tints the styles and knobs.
import * as THREE from "three";
import { seededRandom } from "./random.js";
import { mesher } from "./plant-forms.js";

const GOLDEN = Math.PI * (3 - Math.sqrt(5));
const V = (x, y, z) => new THREE.Vector3(x, y, z);

// Colours of a head, by its seed and age (photo 43): a pale pink-cream
// core, styles from cream to salmon or coral pink, darker coral knobs;
// old heads duller and browner. Plain sRGB; the instance colour (white
// by default) can tint it further.
const CREAM = [0.95, 0.8, 0.7], SALMON = [0.92, 0.44, 0.24], CORAL_PINK = [0.88, 0.36, 0.27];
const BROWN = [0.5, 0.34, 0.26], LEAF = [0.36, 0.44, 0.3], LEAF_PALE = [0.55, 0.6, 0.42];
const mixc = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
// (Vertex colours are linear: the palette above is sRGB.)
const lin = (c) => c.map((x) => Math.pow(x, 2.2));

// open: share of the flowers released (0 a bud, 1 full); age: 0 fresh, 1
// past its best; detail: 2 near, 1 mid, 0 far; ruff: the whorl of leaves
// on the shoot just under the head.
//
// The head's dome is a shell painted with its styles: the shell carries
// uv (u round the head, v from the crown to the rim) and the attribute
// `styleStreaks`, and the joined frame's foliage shading draws fine
// streaks on it base to tip, light shafts on dark gaps, paler knobs
// (shade-foliage.wgsl). Its rim is ragged teeth so the outline is fuzzy;
// a few real styles break the outline. Everything else has uv -1.
// Old heads droop: their styles' tips fall away from the crown.
function droopAngle(age, random) {
  return age > 0.4 ? (age - 0.4) * random() * 0.9 : 0;
}

export function pincushionHead({ seed = 1, open = 0.8, age = 0.2, detail = 2, ruff = true } = {}) {
  const m = mesher(), random = seededRandom(seed * 977 + 31), uv = [];
  const rnd = (a, b) => a + (b - a) * random();
  const vert = (p, c, phase = 0, hinge = 0, u = -1, v = -1) => { uv.push(u, v); return m.vertex(p, lin(c), phase, hinge); };
  const lean = V(rnd(-0.15, 0.15), 0, rnd(-0.15, 0.15));
  const dull = Math.max(0, age - 0.35) * 1.1;
  const tipC = mixc(mixc(SALMON, CORAL_PINK, random()), BROWN, dull * 0.7);
  const coreC = mixc(mixc(CREAM, tipC, 0.3), BROWN, dull * 0.5);
  const knobC = mixc(tipC, CREAM, 0.25);
  const leafC = mixc(LEAF, LEAF_PALE, rnd(0, 0.4));
  const CENTRE = 0.34, size = 0.75 + 0.25 * Math.min(1, open * 1.4);
  const SHELL = 0.42 * size, DOME = 0.47 * size;
  // The hidden body, half the head's width, deep in the styles' shade.
  if (detail === 2) {
    const ring = 6, rows = 2, idx = [], body = 0.22 * size;
    for (let r = 0; r <= rows; r++) {
      const row = [], polar = 2.2 * (1 - r / rows);
      for (let k = 0; k < (r === rows ? 1 : ring); k++) {
        const a = (k / ring) * Math.PI * 2;
        row.push(vert(V(Math.sin(polar) * Math.cos(a) * body, CENTRE + Math.cos(polar) * body, Math.sin(polar) * Math.sin(a) * body), tipC.map((x) => x * 0.45)));
      }
      idx.push(row);
    }
    for (let r = 0; r < rows; r++) for (let k = 0; k < ring; k++) {
      const a = idx[r], b = idx[r + 1], k1 = (k + 1) % ring;
      if (b.length === 1) m.tri(a[k], b[0], a[k1]); else { m.tri(a[k], b[k], a[k1]); m.tri(a[k1], b[k], b[k1]); }
    }
  }
  // The painted shell: crown to a little below the waist, a little
  // lumpy, flattened on top, leaning; its rim ragged teeth.
  {
    const ring = [5, 8, 12][detail], rows = [1, 2, 3][detail], rim = [1.5, 1.95, 1.95][detail];
    const lump = Array.from({ length: ring }, () => rnd(0.9, 1.06));
    const idx = [];
    for (let r = 0; r <= rows; r++) {
      const row = [], v = r / rows, polar = rim * v;
      for (let k = 0; k <= ring; k++) {                 // (seam vertex doubled for u)
        const a = (k / ring) * Math.PI * 2, kk = k % ring;
        const rr = SHELL * (r === 0 ? 1 : lump[kk]) * (1 + lean.dot(V(Math.cos(a), 0, Math.sin(a))) * 0.4);
        const c = mixc(coreC, tipC, Math.min(1, 0.35 + v));
        row.push(vert(V(Math.sin(polar) * Math.cos(a) * rr, CENTRE + Math.cos(polar) * rr * 0.86, Math.sin(polar) * Math.sin(a) * rr), c, 0, 0.3 * v, k / ring, v));
      }
      idx.push(row);
    }
    for (let r = 0; r < rows; r++) for (let k = 0; k < ring; k++) {
      const a = idx[r], b = idx[r + 1];
      m.tri(a[k], b[k], a[k + 1]); m.tri(a[k + 1], b[k], b[k + 1]);
    }
    // Fins over the dome, one or two a cell: styles standing out of the
    // painted surface, so the outline is fuzzy, not a sphere.
    const fins = [0, 1, 2][detail];
    for (let r = 1; r < rows; r++) for (let k = 0; k < ring; k++) for (let n = 0; n < fins; n++) {
      const v = (r + rnd(0.1, 0.9)) / rows, polar = rim * v, a = ((k + rnd(0, 1)) / ring) * Math.PI * 2;
      const rr = SHELL * lump[k] * 0.97;
      const at = (pl, R, az) => V(Math.sin(pl) * Math.cos(az) * R, CENTRE + Math.cos(pl) * R * 0.86, Math.sin(pl) * Math.sin(az) * R);
      const dp = 0.16 / rows * rim, da = rnd(-0.04, 0.04);
      const out = rr * rnd(1.14, 1.3), up = polar * rnd(0.82, 0.92);
      const f0 = vert(at(polar + dp, rr, a), tipC, 0, 0.3, a / (Math.PI * 2), v + 0.05);
      const f1 = vert(at(polar - dp, rr, a + da), tipC, 0, 0.3, a / (Math.PI * 2) + 0.004, v - 0.05);
      const f2 = vert(at(up, out, a + da * 0.5), knobC, 0, 0.5, a / (Math.PI * 2) + 0.002, v - 0.12);
      m.tri(f0, f2, f1);
    }
    // Teeth: two or three per segment hanging from the rim, each its own
    // length, so the outline breaks up into styles.
    const last = idx[rows], teeth = [0, 2, 3][detail];
    for (let k = 0; k < ring; k++) for (let t = 0; t < teeth; t++) {
      const f0 = t / teeth, f1 = (t + 1) / teeth, fm = (f0 + f1) / 2;
      const a = ((k + fm) / ring) * Math.PI * 2, polar = rim + rnd(0.2, 0.55);
      const rr = SHELL * rnd(0.95, 1.12);
      // Rim points by interpolating the two rim vertices of this segment.
      const pa = V(m.positions[last[k] * 3], m.positions[last[k] * 3 + 1], m.positions[last[k] * 3 + 2]);
      const pb = V(m.positions[last[k + 1] * 3], m.positions[last[k + 1] * 3 + 1], m.positions[last[k + 1] * 3 + 2]);
      const ia = vert(pa.clone().lerp(pb, f0), tipC, 0, 0.3, (k + f0) / ring, 1);
      const ib = vert(pa.clone().lerp(pb, f1), tipC, 0, 0.3, (k + f1) / ring, 1);
      const tip = V(Math.sin(polar) * Math.cos(a) * rr, CENTRE + Math.cos(polar) * rr * 0.86, Math.sin(polar) * Math.sin(a) * rr);
      const it = vert(tip, tipC, 0, 0.4, (k + fm) / ring, 1.25);
      m.tri(ia, it, ib);
    }
  }
  // Real styles, only to break the outline: from inside the shell out and
  // up to the dome, thin, paler at the knob.
  const count = [0, 6, 18][detail];
  for (let s = 0; s < count; s++) {
    const t = (s + 0.5) / count;
    const azimuth = s * GOLDEN + rnd(-0.3, 0.3);
    const polar = Math.acos(1 - (1 - t) * 1.6);
    const ring = 1 - t;
    if (ring < 1 - open + rnd(-0.12, 0.12)) continue;
    if (age > 0.3 && random() < (age - 0.3) * 0.5) continue;
    const out = V(Math.sin(polar) * Math.cos(azimuth), Math.cos(polar), Math.sin(polar) * Math.sin(azimuth));
    const base = out.clone().multiplyScalar(SHELL * 0.7).add(V(0, CENTRE, 0));
    const reach = rnd(0.95, 1.08) * (1 + lean.dot(out) * 0.5);
    const tipPolar = Math.min(polar * rnd(0.62, 0.8), 1.6) + droopAngle(age, random);
    const tipAz = azimuth + rnd(-0.12, 0.12);
    const tipR = DOME * reach;
    const tip = V(Math.sin(tipPolar) * Math.cos(tipAz) * tipR, CENTRE + Math.cos(tipPolar) * 0.86 * tipR, Math.sin(tipPolar) * Math.sin(tipAz) * tipR);
    const mid = base.clone().lerp(tip, 0.45).addScaledVector(out, 0.05 * rnd(0.5, 1.5));
    const side = V(-out.z, 0, out.x);
    if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
    side.normalize();
    const w = [0, 0.02, 0.012][detail], phase = random();
    const a0 = vert(base.clone().addScaledVector(side, -w), tipC, phase, 0);
    const a1 = vert(base.clone().addScaledVector(side, w), tipC, phase, 0);
    const b0 = vert(mid.clone().addScaledVector(side, -w * 0.8), tipC, phase, 0.3);
    const b1 = vert(mid.clone().addScaledVector(side, w * 0.8), tipC, phase, 0.3);
    const k = vert(tip, knobC, phase, 0.6);
    m.tri(a0, b0, a1); m.tri(a1, b0, b1); m.tri(b0, k, b1);
  }
  // The ruff: the shoot's last leaves, small and cupped up round the
  // head's foot, each tilted its own way.
  if (ruff && detail) {
    const n = [0, 4, 6][detail] + Math.floor(rnd(0, 2));
    const start = rnd(0, Math.PI * 2);
    for (let i = 0; i < n; i++) {
      const a = start + (i / n) * Math.PI * 2 + rnd(-0.35, 0.35);
      const out = V(Math.cos(a), 0, Math.sin(a)), side = V(-out.z, 0, out.x);
      const len = rnd(0.2, 0.32), wid = len * rnd(0.36, 0.46);
      const rise = rnd(0.55, 1.1);
      const base = out.clone().multiplyScalar(0.06).add(V(0, CENTRE - SHELL * 0.78 - rnd(0, 0.05), 0));
      const dir = out.clone().multiplyScalar(Math.cos(rise)).add(V(0, Math.sin(rise), 0));
      const tip = base.clone().addScaledVector(dir, len);
      const mid = base.clone().addScaledVector(dir, len * 0.6).addScaledVector(out, len * 0.06);
      const c = mixc(leafC, LEAF_PALE, rnd(0, 0.3)), cTip = mixc(c, [0.7, 0.42, 0.3], rnd(0, 0.3));
      const p = random();
      const b = vert(base, c, p, 0), l = vert(mid.clone().addScaledVector(side, -wid * 0.5), c, p, 0.3);
      const r = vert(mid.clone().addScaledVector(side, wid * 0.5), c, p, 0.3), t = vert(tip, cTip, p, 0.5);
      m.tri(b, l, r); m.tri(l, t, r);
    }
  }
  const g = m.finish();
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("styleStreaks", new THREE.Float32BufferAttribute(new Float32Array(uv.length / 2), 1));
  return g;
}

// Inside a pincushion cushion: a lobed leafy mound that fills the foot
// and the heart of the shrub mass (plant-forms.js shrubMassGeometry, whose
// leafy skin is y = 1.08 - 0.73 r^2 out to r 0.86), so no stems or sky
// show through (photo 43: dense to the ground, dark inside). Drawn with
// the shrubs' own material: uv over one shoot tile of the atlas (`atlas`
// true: the grown shoot atlas's tile 0; else the whole shootMap), so it
// reads as packed leaves, darker deep in.
export function pincushionCore(detail = 1, { atlas = false } = {}) {
  const m = mesher(), random = seededRandom(4243), uv = [];
  const ring = [7, 11][detail], rows = [2, 3][detail], idx = [];
  const U = atlas ? (u) => 0.01 + 0.23 * u : (u) => 0.05 + 0.9 * u;
  const W = atlas ? (v) => 0.01 + 0.48 * v : (v) => 0.05 + 0.9 * v;
  for (let r = 0; r <= rows; r++) {
    const row = [], v = r / rows;
    const rr = 0.7 * Math.sqrt(1 - v * v * 0.97);
    for (let k = 0; k <= (r === rows ? 0 : ring); k++) {
      const a = (k / ring) * Math.PI * 2, lump = r === rows || k === ring ? 1 : 0.88 + 0.18 * random();
      const y = -0.1 + v * 0.92;
      const shade = 0.3 + 0.35 * v;
      uv.push(U(r === rows ? 0.5 : k / ring), W(1 - v));
      row.push(m.vertex(V(Math.cos(a) * rr * lump, y, Math.sin(a) * rr * lump), [shade, shade * 1.05, shade * 0.9], random(), 0.2 * v));
    }
    idx.push(row);
  }
  for (let r = 0; r < rows; r++) for (let k = 0; k < ring; k++) {
    const a = idx[r], b = idx[r + 1];
    if (b.length === 1) m.tri(a[k], b[0], a[k + 1]); else { m.tri(a[k], b[k], a[k + 1]); m.tri(a[k + 1], b[k], b[k + 1]); }
  }
  const g = m.finish();
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

// Where a cushion shrub carries its heads (photo 43): at shoot tips in
// its leafy skin, in drifts with bare stretches between, fewer on the
// crown (young leafy shoots) and none in the shaded skirt; at uneven
// depths, some half tucked among the leaves; each its own size,
// openness and age, a few still buds and a few spent. `skin(dir)` gives
// the point of the shrub's leafy surface in a direction from its middle
// (default a mound `width` across and `height` tall); `sun` is the
// horizontal direction of most light. Returns { p, n, size, seed, open,
// age } per head, n the way the head faces (out and up).
export function pincushionPlaces({ seed = 1, width = 1.4, height = 1.1, density = 1, sun = [0, 0, 1], skin = null } = {}) {
  const random = seededRandom(seed * 131 + 7);
  const rnd = (a, b) => a + (b - a) * random();
  skin ??= (dir) => V(dir.x * width * 0.5, Math.max(0.05, height * (0.3 + 0.7 * dir.y)), dir.z * width * 0.5);
  const heads = [];
  const sizeMean = 0.16 * rnd(0.9, 1.1) * (width / 1.4) ** 0.3;
  const target = Math.round(density * 0.5 * (Math.PI * width * width * 0.6) / (sizeMean * sizeMean));
  const sunDir = V(sun[0], 0, sun[2]).normalize();
  // Drifts: a few broad waves over the skin, heads only where they crest.
  const waves = [0, 1, 2].map(() => {
    const d = V(rnd(-1, 1), rnd(-0.5, 0.5), rnd(-1, 1)).normalize();
    return [d, rnd(2.2, 3.6), rnd(0, 6.3)];
  });
  const drift = (dir) => waves.reduce((sum, [d, k, ph]) => sum + Math.cos(dir.dot(d) * k + ph), 0) / 3;
  const top = skin(V(0, 1, 0)).y;
  const place = (dir, size) => {
    const p = skin(dir);
    // How near the crown: 1 on top, 0 at the waist.
    const cosPolar = Math.max(dir.y, (p.y / top - 0.5) * 2);
    if (cosPolar > 0.4 && random() < (cosPolar - 0.4) * 3) return false;
    if (heads.some((h) => h.p.distanceTo(p) < (h.size + size) * 0.62)) return false;
    // Outward, turned up toward the light; a little off at random.
    const n = V(dir.x * 0.85 + rnd(-0.25, 0.25), 0.5 + 0.5 * Math.max(0, cosPolar), dir.z * 0.85 + rnd(-0.25, 0.25)).normalize();
    // Most stand clear of the leaves on their shoot, some sit deep among
    // them; those on the crown deeper still, so none rides the skyline.
    p.addScaledVector(n, size * (rnd(-0.45, 0.3) - Math.max(0, cosPolar - 0.55) * 0.9));
    const kind = random();
    const open = kind < 0.12 ? rnd(0.05, 0.3) : rnd(0.55, 1);
    const age = kind > 0.86 ? rnd(0.6, 0.95) : rnd(0, 0.45);
    heads.push({ p, n, size: size * (open < 0.35 ? 0.7 : 1), seed: Math.floor(random() * 1e6), open, age });
    return true;
  };
  for (let tries = 0; tries < target * 20 && heads.length < target; tries++) {
    // Uniform over the upper skin, down to a little below the waist.
    const az = rnd(0, Math.PI * 2), cosPolar = rnd(-0.2, 1);
    const sinPolar = Math.sqrt(1 - cosPolar * cosPolar);
    const dir = V(sinPolar * Math.cos(az), cosPolar, sinPolar * Math.sin(az));
    const crown = (skin(dir).y / top - 0.5) * 2;
    const light = 0.6 + 0.3 * (dir.x * sunDir.x + dir.z * sunDir.z) - Math.max(0, Math.max(cosPolar, crown) - 0.55) * 1.4;
    if (random() > light || drift(dir) < rnd(-0.2, 0.35)) continue;
    const size = sizeMean * rnd(0.8, 1.2);
    if (!place(dir, size)) continue;
    // A neighbour or two from the same branch.
    const more = Math.floor(rnd(0, 2.6));
    const side = V(-dir.z, 0, dir.x);
    if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
    side.normalize();
    const up = dir.clone().cross(side);
    for (let k = 0; k < more; k++) {
      const a = rnd(0, Math.PI * 2), off = size * rnd(1.1, 1.8) / (width * 0.5);
      const d2 = dir.clone().addScaledVector(side, Math.cos(a) * off).addScaledVector(up, Math.sin(a) * off).normalize();
      if (d2.y > -0.2) place(d2, size * rnd(0.8, 1.1));
    }
  }
  return heads;
}

// Which cushion shrubs are pincushions, and their heads and dark cores, as
// instance lists for forest.js. Pincushions grow in drifts on the open
// slopes: broad live cushions where a slow field over the island crests,
// a few in each drift left without flowers. Heads come in three kinds
// (buds, fresh, old), each its own geometry; every head its own place,
// size, roll and tint. `masses` are vegetation.js's shrub masses (unit
// skin y = 1.08 - 0.73 r^2, scaled, turned, set at position).
export function pincushionBushes(masses, seed = 1) {
  const random = seededRandom(seed * 7919 + 101);
  const ph = [random() * 6.3, random() * 6.3, random() * 6.3];
  const heads = { bud: [], fresh: [], old: [] }, cores = [];
  const up = V(0, 1, 0);
  let bushes = 0;
  for (const mass of masses) {
    const { x, z } = mass.position;
    const spread = Math.max(mass.scale.x, mass.scale.z);
    const field = Math.sin(x * 0.043 + ph[0]) * Math.sin(z * 0.051 + ph[1]) + 0.5 * Math.sin((x - z) * 0.087 + ph[2]);
    const pick = random();
    if (mass.materialClass !== "live" || spread < 0.5 || field < 0.62 || pick > 0.8) continue;
    bushes++;
    const turn = new THREE.Quaternion().setFromEuler(mass.rotation);
    const { x: sx, y: sy, z: sz } = mass.scale;
    cores.push({ position: mass.position.clone(), scale: mass.scale.clone(), rotation: mass.rotation.clone(), color: mass.color.clone() });
    // The leafy skin, a little inside the cards' reach.
    const skin = (dir) => {
      const o = V(0, 0.35, 0);
      let lo = 0, hi = 2;
      for (let k = 0; k < 18; k++) {
        const mid = (lo + hi) / 2, p = o.clone().addScaledVector(dir, mid), r = Math.hypot(p.x, p.z);
        if (r > 0.9 || p.y > 1.08 - 0.73 * r * r) hi = mid; else lo = mid;
      }
      const p = o.addScaledVector(dir, lo);
      return V(p.x * sx * 0.82, p.y * sy * 0.96, p.z * sz * 0.82);
    };
    const list = pincushionPlaces({ seed: Math.floor(pick * 1e6) + bushes, width: 1.72 * 0.82 * (sx + sz) / 2, height: 1.08 * sy, skin, sun: [0, 0, -1] });
    for (const h of list) {
      const n = h.n.clone().applyQuaternion(turn);
      const align = new THREE.Quaternion().setFromUnitVectors(up, n);
      const roll = new THREE.Quaternion().setFromAxisAngle(n, random() * Math.PI * 2);
      const s = h.size / 0.9;
      const warm = random();
      const color = new THREE.Color(1, 0.93 + 0.1 * warm, 0.9 + 0.12 * random());
      if (h.age > 0.6) color.multiply(new THREE.Color(0.88, 0.8, 0.72));
      const kind = h.open < 0.35 ? "bud" : h.age > 0.6 ? "old" : "fresh";
      heads[kind].push({
        position: h.p.clone().applyQuaternion(turn).add(mass.position),
        scale: V(s, s, s),
        rotation: new THREE.Euler().setFromQuaternion(roll.multiply(align)),
        color,
      });
    }
  }
  return { heads, cores, bushes };
}
