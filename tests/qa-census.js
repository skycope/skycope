// The QA census: every kind of thing the game creates, and the class-wide
// rules each kind must keep (scripts/qa-scan.mjs prints it; the
// tests/qa-*.test.js files assert it).
//
// The point is that nobody has to remember to test a new object. Classes are
// discovered from the built scene (tests/qa-world.js): every drawable must
// be claimed by an entry in CLASSES, and one that is not fails the census
// until it is given a row saying what it is, how big its real counterpart
// is and what it stands on. The rules then run on all of them.
//
// Every check returns findings: { rule, class, seed, severity, message, at? }
// severity: 3 a player sees it at once, 2 seen on a close look, 1 cosmetic.
import * as THREE from 'three';
import { groundHeight, terrainHeight, shoreDistance } from '../src/terrain.js';
import { WORLD_SCALE } from '../src/animal-forms.js';
import { CAT_SCALE, STAND_HEIGHT } from '../src/cat-rig.js';
import { fadeWidth, levelStart } from '../src/instance-lod.js';
import { drawables, pieces, floating, underGap, materialKey } from './qa-parts.js';
import { rockHang, rockBuried } from './grounding.js';

// ---------------------------------------------------------------------------
// The table of real things. Sizes in metres, masses in kilograms, of the
// living animal (or the real object); `measure` says which built dimension
// to hold against `size`: 'height' (standing, y), 'length' (z), 'span' (x).
// `medium`: what holds it up ('ground', 'ground+sea', 'sea', 'air',
// 'ground+air'). `plump`: how much larger than its mass in water the body
// may look (feathers and fur add volume; a sculpt that is all blend adds
// more than that, and reads as a toy).
export const REAL = {
  cat: { name: 'domestic cat', measure: 'shoulder', size: [0.23, 0.27], mass: [3.6, 5.5], plump: [1, 1.6], medium: 'ground+sea' },
  penguin: { name: 'African penguin (standing)', measure: 'height', size: [0.45, 0.6], mass: [2.2, 3.7], plump: [1.1, 2.2], medium: 'ground+sea' },
  seal: { name: 'Cape fur seal', measure: 'length', size: [1.2, 2.3], mass: [40, 300], plump: [0.9, 1.5], medium: 'ground+sea' },
  whale: { name: 'southern right whale', measure: 'length', size: [13, 17], mass: [35000, 80000], plump: [0.9, 1.6], medium: 'sea' },
  tortoise: { name: 'angulate tortoise (head to tail)', measure: 'length', size: [0.17, 0.31], mass: [0.7, 2.1], plump: [1, 2], medium: 'ground' },
  oystercatcher: { name: 'African oystercatcher', measure: 'length', size: [0.42, 0.5], mass: [0.58, 0.8], plump: [1.1, 2.6], medium: 'ground+air' },
  'standing-gull': { name: 'kelp gull (standing)', measure: 'length', size: [0.54, 0.65], mass: [0.9, 1.35], plump: [1.1, 2.6], medium: 'ground+air' },
  'flock-13': { name: 'kelp gull (soaring)', measure: 'span', size: [1.25, 1.42], mass: null, medium: 'air' },
  'flock-20': { name: 'Cape cormorant (flying)', measure: 'span', size: [0.95, 1.1], mass: null, medium: 'air' },
  dolphin: { name: 'dusky / common dolphin', measure: 'length', size: [1.7, 2.5], mass: [70, 150], plump: [0.9, 1.6], medium: 'sea' },
  butterfly: { name: 'cabbage white / painted lady', measure: 'span', size: [0.045, 0.07], mass: null, medium: 'air' },
  crab: { name: 'ghost crab (legs out)', measure: 'span', size: [0.06, 0.12], mass: null, medium: 'ground' },
  klipfish: { name: 'klipfish', measure: 'length', size: [0.06, 0.2], mass: null, medium: 'pool' },
  jelly: { name: 'compass / box jelly', measure: 'span', size: [0.08, 0.45], mass: null, medium: 'sea' },
};

// Every drawable in the scene, by its label (mesh.name, else the material's
// name or program key): what census class it belongs to. `animal` rows are
// sized against REAL; `asset` rows go through the floating-parts rule under
// their owner; `fx` rows are effects with no body (light, spray, shadow).
// A label matching nothing is a finding: the thing was added without QA.
export const CLASSES = [
  // Animals (instanced bodies).
  { match: /^animal-penguin$/, class: 'penguin', kind: 'animal', real: 'penguin' },
  { match: /^animal-seal$/, class: 'seal', kind: 'animal', real: 'seal' },
  { match: /^animal-whale$/, class: 'whale', kind: 'animal', real: 'whale', scale: 1 },
  { match: /^animal-tortoise$/, class: 'tortoise', kind: 'animal', real: 'tortoise' },
  { match: /^animal-oystercatcher$/, class: 'oystercatcher', kind: 'animal', real: 'oystercatcher' },
  { match: /^standing-gull$/, class: 'standing-gull', kind: 'animal', real: 'standing-gull' },
  { match: /^flock-13$/, class: 'gull-flock', kind: 'animal', real: 'flock-13' },
  { match: /^flock-20$/, class: 'cormorant-flock', kind: 'animal', real: 'flock-20' },
  { match: /^dolphin$/, class: 'dolphin', kind: 'animal', real: 'dolphin', indexed: false }, // (instances are whichever members are surfacing)
  { match: /^butterfly$/, class: 'butterfly', kind: 'animal', real: 'butterfly' },
  { match: /^crab$/, class: 'crab', kind: 'animal', real: 'crab' },
  { match: /^klipfish$/, class: 'klipfish', kind: 'animal', real: 'klipfish' },
  { match: /^jelly/, class: 'jelly', kind: 'animal', real: 'jelly' },
  { match: /^cat-coat/, class: 'cat', kind: 'animal', real: 'cat' },
  // Vegetation and ground (instance-lod chunks; forest.js addInstances).
  { match: /^(rock|wood|shoots|blades|turf|reeds|fronds|needles|shrubs|succulents|flowers|ground-detail)$/, class: 'vegetation', kind: 'chunk' },
  { match: /^(ground|near-ground)$/, class: 'terrain', kind: 'terrain' },
  // Landmarks and props (place-kit materials), the boat and the lantern.
  { match: /^places-/, class: 'place', kind: 'asset' },
  { match: /^boat-/, class: 'boat', kind: 'asset' },
  // Effects: no body to ground or size.
  { match: /^(animal-blobs|animal-spray|cat-contact-shadow|cat-paw-prints)$/, class: 'fx', kind: 'fx' },
  { match: /^fx:/, class: 'fx', kind: 'fx' },
];

export function classify(label) {
  return CLASSES.find((c) => c.match.test(label)) ?? null;
}

// Labels for the drawables that carry no name of their own: told apart by
// what they are attached to. (A new unnamed mesh lands in 'unnamed:…' and
// fails the coverage rule.)
export function labelOf(o, world) {
  if (o.name) return o.name;
  const key = materialKey(o.material);
  if (key && !/^(Mesh|Shader|Line|Points)/.test(key) && key !== 'none') return key;
  for (let p = o; p; p = p.parent) {
    if (p === world.wisp?.mesh || p.name === 'wisp') return 'fx:wisp';
    if (p === world.jellies?.mesh) return 'jelly';
    if (p === world.cat?.root) return o.isSkinnedMesh ? 'cat-coat-pass' : 'fx:cat';
    if (p === world.boat?.group) return 'boat-part';
    if (p === world.places?.group) return o.isInstancedMesh ? 'places-instanced' : 'fx:place-light';
    if (p.name === 'home-lantern') return 'places-home';
  }
  if (o.isPoints) return 'fx:points';
  if (o.isLine) return 'fx:line';
  if (o.isInstancedMesh && o.material?.clippingPlanes?.length) return 'dolphin';
  if (o.material?.transparent || o.material?.blending === THREE.AdditiveBlending) return 'fx:glow';
  return `unnamed:${o.type}:${o.material?.type}`;
}

// rule: coverage. Every drawable is claimed by a class.
export function coverage(world) {
  const seen = new Map();
  world.scene.traverse((o) => {
    if (!o.isMesh && !o.isPoints && !o.isLine) return;
    const label = labelOf(o, world);
    const entry = seen.get(label) ?? { label, count: 0, class: classify(label) };
    entry.count++;
    seen.set(label, entry);
  });
  const rows = [...seen.values()];
  const findings = rows.filter((r) => !r.class).map((r) => ({
    rule: 'coverage', class: r.label, seed: world.seed, severity: 2,
    message: `${r.count} drawable(s) labelled "${r.label}" belong to no census class: name the mesh and add a CLASSES row (tests/qa-census.js)`,
  }));
  return { rows, findings };
}

// ---------------------------------------------------------------------------
// rule: scale. Each animal's built size and volume against the real animal
// and against the cat. The island is drawn WORLD_SCALE× life, so `life` is
// what the built animal would measure in the real world.
const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _v = new THREE.Vector3();

export function meshVolume(geometry) {
  const p = geometry.attributes.position, idx = geometry.index;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const n = idx ? idx.count : p.count;
  let v = 0;
  for (let i = 0; i + 2 < n; i += 3) {
    a.fromBufferAttribute(p, idx ? idx.getX(i) : i);
    b.fromBufferAttribute(p, idx ? idx.getX(i + 1) : i + 1);
    c.fromBufferAttribute(p, idx ? idx.getX(i + 2) : i + 2);
    v += a.dot(b.cross(c)) / 6;
  }
  return Math.abs(v);
}

// Instanced animals in the scene: [{ label, class, mesh }].
export function animalMeshes(world) {
  const out = [];
  world.scene.traverse((o) => {
    if (!o.isInstancedMesh && !o.isSkinnedMesh) return;
    const label = labelOf(o, world);
    const c = classify(label);
    if (c?.kind === 'animal' && !out.some((e) => e.class === c.class)) out.push({ label, ...c, mesh: o });
  });
  return out;
}

// `seen`: the largest instance scale each class was drawn at ({ class: [x,
// y, z] }, from the mover census's tracker: an animal far from the cat is
// not placed at all, and one coming into view is still growing in).
export function scaleTable(world, seen = {}) {
  const rows = [];
  for (const a of animalMeshes(world)) {
    const real = REAL[a.real];
    const g = a.mesh.geometry;
    g.computeBoundingBox();
    const size = g.boundingBox.getSize(new THREE.Vector3());
    // Instance scales (x: girth, y: height, z: length).
    const scales = [];
    if (seen[a.class]?.[1] > 0.05) scales.push(seen[a.class]);
    else if (a.mesh.isInstancedMesh) {
      for (let i = 0; i < a.mesh.count; i++) {
        a.mesh.getMatrixAt(i, _m);
        _m.decompose(_p, _q, _s);
        if (_s.y > 0.05) scales.push([_s.x, _s.y, _s.z]);
      }
    } else scales.push([CAT_SCALE, CAT_SCALE, CAT_SCALE]);
    if (!scales.length) scales.push([1, 1, 1]);
    const mean = [0, 1, 2].map((k) => scales.reduce((t, s) => t + s[k], 0) / scales.length);
    const world_ = { span: size.x * mean[0], height: size.y * mean[1], length: size.z * mean[2] };
    // The cat's shoulder: the top of its back standing (the body frame's
    // origin is STAND_HEIGHT up; the scapula 0.05 above it).
    if (a.class === 'cat') world_.shoulder = (STAND_HEIGHT + 0.05) * CAT_SCALE;
    const drawn = a.scale ?? WORLD_SCALE; // (the whale is drawn life size: it is never near)
    const built = world_[real.measure];
    const life = built / drawn;
    const litres = meshVolume(g) * mean[0] * mean[1] * mean[2] / drawn ** 3 * 1000;
    const mid = (real.size[0] + real.size[1]) / 2;
    rows.push({
      class: a.class, real: real.name, measure: real.measure, count: scales.length,
      built: +built.toFixed(3), life: +life.toFixed(3), realRange: real.size, ratio: +(life / mid).toFixed(2),
      litres: +litres.toFixed(2), realMass: real.mass, plump: real.mass ? +(litres / ((real.mass[0] + real.mass[1]) / 2)).toFixed(2) : null,
      world: world_, drawn,
    });
  }
  const cat = rows.find((r) => r.class === 'cat');
  const realCat = REAL.cat;
  const findings = [];
  for (const r of rows) {
    const real = REAL[r.class === 'gull-flock' ? 'flock-13' : r.class === 'cormorant-flock' ? 'flock-20' : r.class];
    // Against the cat: how many cat-shoulders it measures, built and real.
    if (cat) {
      r.vsCat = +(r.built / cat.built).toFixed(2);
      r.vsCatReal = [+(real.size[0] / realCat.size[1]).toFixed(2), +(real.size[1] / realCat.size[0]).toFixed(2)];
      if (r.litres && cat.litres && real.mass) {
        r.massVsCat = +(r.litres / cat.litres).toFixed(2);
        r.massVsCatReal = [+(real.mass[0] / realCat.mass[1]).toFixed(2), +(real.mass[1] / realCat.mass[0]).toFixed(2)];
      }
    }
    const slack = 0.1;
    if (r.life < real.size[0] * (1 - slack) || r.life > real.size[1] * (1 + slack))
      findings.push({ rule: 'scale', class: r.class, seed: world.seed, severity: real.medium === 'air' ? 1 : 2, message: `${r.class} ${real.measure} is ${r.life.toFixed(2)} m at life size (${r.built.toFixed(2)} m drawn); a real ${real.name} is ${real.size[0]}–${real.size[1]} m` });
    if (real.mass && real.plump) {
      const lo = real.mass[0] * real.plump[0], hi = real.mass[1] * real.plump[1];
      if (r.litres > hi * 1.1)
        findings.push({ rule: 'bulk', class: r.class, seed: world.seed, severity: r.litres > hi * 1.5 ? 3 : 2, message: `${r.class} body is ${r.litres.toFixed(1)} litres at life size; a real ${real.name} weighs ${real.mass[0]}–${real.mass[1]} kg (looks at most ~${hi.toFixed(1)} l with fur or feathers): ${(r.litres / hi).toFixed(1)}× too bulky, so it reads ${Math.cbrt(r.litres / hi).toFixed(2)}× too big in every direction` });
      else if (r.litres < lo * 0.9)
        findings.push({ rule: 'bulk', class: r.class, seed: world.seed, severity: 1, message: `${r.class} body is ${r.litres.toFixed(1)} litres at life size; a real ${real.name} weighs ${real.mass[0]}–${real.mass[1]} kg: thin (${(r.litres / lo).toFixed(2)}× the least it should displace)` });
    }
  }
  return { rows, findings };
}

// ---------------------------------------------------------------------------
// rule: grounding (placed things). Rocks, every vegetation class, trunks.

// The lod chunks by class: label → { instances: [{ x, y, z, anchor, radius,
// matrix (offset into chunk field) }], levels }.
export function chunkClasses(world) {
  const out = new Map();
  for (const chunk of world.land.userData.lodChunks ?? []) {
    const mesh = chunk.meshes.find(Boolean);
    const label = mesh?.name ?? 'unnamed-chunk';
    let c = out.get(label);
    if (!c) { c = { label, chunks: [], count: 0, levels: chunk.levels }; out.set(label, c); }
    c.chunks.push(chunk);
    c.count += chunk.count;
  }
  return out;
}

// Wood (trunks, boughs, twigs) as segments, in a hash for "is this leaf
// attached to anything".
// Each segment keeps its chunk and index there, so a level's `kept` bits
// can say whether it is drawn; `distance(x, y, z, ok)` counts only the
// segments `ok(segment)` allows.
function woodIndex(world) {
  const cell = 1;
  const grid = new Map();
  const segments = [];
  const wood = chunkClasses(world).get('wood');
  const a = new THREE.Vector3(), b = new THREE.Vector3(), m = new THREE.Matrix4(), s = new THREE.Vector3();
  for (const chunk of wood?.chunks ?? []) {
    const matrix = chunk.fields.find((f) => f.name === 'matrix').data;
    for (let i = 0; i < chunk.count; i++) {
      m.fromArray(matrix, i * 16);
      a.set(0, -0.5, 0).applyMatrix4(m);
      b.set(0, 0.5, 0).applyMatrix4(m);
      s.setFromMatrixScale(m);
      const seg = { ax: a.x, ay: a.y, az: a.z, bx: b.x, by: b.y, bz: b.z, r: Math.max(s.x, s.z), chunk, i, n: segments.length };
      segments.push(seg);
      const x0 = Math.floor((Math.min(a.x, b.x) - seg.r - 0.5) / cell), x1 = Math.floor((Math.max(a.x, b.x) + seg.r + 0.5) / cell);
      const z0 = Math.floor((Math.min(a.z, b.z) - seg.r - 0.5) / cell), z1 = Math.floor((Math.max(a.z, b.z) + seg.r + 0.5) / cell);
      for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
        const k = x * 4096 + z;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(seg);
      }
    }
  }
  const distance = (x, y, z, ok = null) => {
    const list = grid.get(Math.floor(x / cell) * 4096 + Math.floor(z / cell));
    if (!list) return Infinity;
    let best = Infinity;
    for (const g of list) {
      if (ok && !ok(g)) continue;
      const dx = g.bx - g.ax, dy = g.by - g.ay, dz = g.bz - g.az;
      const l2 = dx * dx + dy * dy + dz * dz || 1e-9;
      const t = Math.min(1, Math.max(0, ((x - g.ax) * dx + (y - g.ay) * dy + (z - g.az) * dz) / l2));
      const d = Math.hypot(x - g.ax - dx * t, y - g.ay - dy * t, z - g.az - dz * t) - g.r;
      if (d < best) best = d;
    }
    return best;
  };
  return { segments, distance };
}

// Every other plant as a sphere (its lod radius), for "does this flower
// head sit on a plant".
function plantIndex(world, except) {
  const grid = new Map();
  for (const c of chunkClasses(world).values()) {
    if (except.includes(c.label)) continue;
    for (const chunk of c.chunks)
      for (let i = 0; i < chunk.count; i++) {
        const x = chunk.positions[i * 3], y = chunk.positions[i * 3 + 1], z = chunk.positions[i * 3 + 2], r = chunk.radii[i];
        for (let gx = Math.floor((x - r) / 2); gx <= Math.floor((x + r) / 2); gx++)
          for (let gz = Math.floor((z - r) / 2); gz <= Math.floor((z + r) / 2); gz++) {
            const k = gx * 4096 + gz;
            if (!grid.has(k)) grid.set(k, []);
            grid.get(k).push(x, y, z, r);
          }
      }
  }
  return (x, y, z) => {
    const list = grid.get(Math.floor(x / 2) * 4096 + Math.floor(z / 2));
    if (!list) return Infinity;
    let best = Infinity;
    for (let i = 0; i < list.length; i += 4) {
      const d = Math.hypot(x - list[i], y - list[i + 1], z - list[i + 2]) - list[i + 3];
      if (d < best) best = d;
    }
    return best;
  };
}

// Each vegetation instance must reach the ground, a rock top, a piece of
// wood or (flower heads) another plant, at some vertex of its form; and the
// wood itself must chain down to the ground. Returns per-class rows and the
// worst offenders with coordinates.
export function vegetationGrounding(world, { tolerance = 0.12 } = {}) {
  const wood = woodIndex(world);
  const plants = plantIndex(world, ['flowers', 'wood', 'rock', 'ground-detail']);
  const surface = world.surface;
  const rows = [], findings = [];
  const m = new THREE.Matrix4();
  // Wood: flood up from the segments that reach the ground.
  {
    const segs = wood.segments;
    const rooted = rootWood(woodGraph(segs, surface, tolerance));
    let loose = 0, worst = { gap: 0 };
    segs.forEach((g, i) => {
      if (rooted[i]) return;
      loose++;
      const length = Math.hypot(g.bx - g.ax, g.by - g.ay, g.bz - g.az);
      if (length > worst.gap) worst = { gap: length, x: g.ax, y: g.ay, z: g.az };
    });
    rows.push({ class: 'wood', count: segs.length, floating: loose, worstGap: +worst.gap.toFixed(2), at: worst.x === undefined ? null : [+worst.x.toFixed(1), +worst.y.toFixed(1), +worst.z.toFixed(1)], buried: 0, deepest: 0 });
    if (loose) findings.push({ rule: 'grounding', class: 'wood', seed: world.seed, severity: loose > segs.length * 0.01 ? 3 : 2, message: `${loose} of ${segs.length} wood pieces (trunks, boughs, twigs, roots) join nothing that reaches the ground (the longest ${worst.gap.toFixed(2)} m)`, at: [worst.x, worst.y, worst.z] });
  }
  for (const c of chunkClasses(world).values()) {
    if (c.label === 'rock' || c.label === 'wood') continue; // (rocks: rockHang; wood: above)
    const g = c.levels[0].geometry;
    g.computeBoundingBox();
    const bb = g.boundingBox;
    const pos = g.attributes.position;
    const probes = [];
    const stride = Math.max(1, Math.floor(pos.count / 28));
    for (let i = 0; i < pos.count; i += stride) probes.push([pos.getX(i), pos.getY(i), pos.getZ(i)]);
    probes.push([0, bb.min.y, 0], [0, 0, 0]);
    const onPlants = c.label === 'flowers';
    // Leafy shoots grow from wood (vegetation.js colonizeCrown): held to
    // their petiole, not to the 12 cm any other plant is allowed.
    const petioles = c.label === 'shoots';
    let floatingN = 0, buriedN = 0, worst = { gap: 0 }, deepest = { gap: 0 }, petioleN = 0, petiole = { gap: 0 };
    for (const chunk of c.chunks) {
      const matrix = chunk.fields.find((f) => f.name === 'matrix').data;
      for (let i = 0; i < chunk.count; i++) {
        m.fromArray(matrix, i * 16);
        let gap = Infinity, top = -Infinity;
        for (const p of probes) {
          _v.set(p[0], p[1], p[2]).applyMatrix4(m);
          const up = _v.y - surface(_v.x, _v.z);
          if (up > top) top = up;
          if (gap <= 0) continue;
          gap = Math.min(gap, Math.max(0, up), Math.max(0, wood.distance(_v.x, _v.y, _v.z)));
          if (onPlants && gap > 0) gap = Math.min(gap, Math.max(0, plants(_v.x, _v.y, _v.z)));
        }
        const at = () => ({ x: chunk.positions[i * 3], y: chunk.positions[i * 3 + 1], z: chunk.positions[i * 3 + 2] });
        if (gap > tolerance) { floatingN++; if (gap > worst.gap) worst = { gap, ...at() }; }
        if (petioles) {
          const off = wood.distance(chunk.positions[i * 3], chunk.positions[i * 3 + 1], chunk.positions[i * 3 + 2]);
          if (off > PETIOLE) { petioleN++; if (off > petiole.gap) petiole = { gap: off, ...at() }; }
        }
        // The whole instance under the surface: every vertex below it.
        if (top < -0.02) { buriedN++; if (-top > deepest.gap) deepest = { gap: -top, ...at() }; }
      }
    }
    rows.push({ class: c.label, count: c.count, floating: floatingN, worstGap: +worst.gap.toFixed(2), at: worst.x === undefined ? null : [+worst.x.toFixed(1), +worst.y.toFixed(1), +worst.z.toFixed(1)], buried: buriedN, deepest: +deepest.gap.toFixed(2), buriedAt: deepest.x === undefined ? null : [+deepest.x.toFixed(1), +deepest.z.toFixed(1)], ...(petioles ? { offWood: petioleN } : {}) });
    if (petioleN)
      findings.push({ rule: 'grounding', class: 'shoots:petiole', seed: world.seed, severity: petiole.gap > tolerance ? 3 : 2, message: `${petioleN} of ${c.count} leaf shoots do not grow from wood: the petiole is off the twig (worst ${(petiole.gap * 100).toFixed(1)} cm clear)`, at: [petiole.x, petiole.y, petiole.z] });
    if (floatingN)
      findings.push({ rule: 'grounding', class: c.label, seed: world.seed, severity: worst.gap > 0.4 ? 3 : 2, message: `${floatingN} of ${c.count} ${c.label} instances touch neither ground, rock, wood${onPlants ? ' nor plant' : ''} at any vertex (worst ${worst.gap.toFixed(2)} m clear)`, at: [worst.x, worst.y, worst.z] });
    if (buriedN)
      findings.push({ rule: 'buried', class: c.label, seed: world.seed, severity: 1, message: `${buriedN} of ${c.count} ${c.label} instances lie wholly under a walkable surface (deepest ${deepest.gap.toFixed(2)} m): swallowed by a rock or a landmark's tile`, at: [deepest.x, 0, deepest.z] });
  }
  return { rows, findings };
}

// The wood as a graph: which segments touch (either one's end within the
// thinner one's radius plus `tolerance` of the other's axis), and which
// stand on the ground. Built once; `rootWood` floods it.
function woodGraph(segs, surface, tolerance) {
  const reach = (g, x, y, z) => {
    const dx = g.bx - g.ax, dy = g.by - g.ay, dz = g.bz - g.az;
    const l2 = dx * dx + dy * dy + dz * dz || 1e-9;
    const t = Math.min(1, Math.max(0, ((x - g.ax) * dx + (y - g.ay) * dy + (z - g.az) * dz) / l2));
    return Math.hypot(x - g.ax - dx * t, y - g.ay - dy * t, z - g.az - dz * t) - g.r;
  };
  const cell = new Map();
  segs.forEach((g, i) => {
    for (const [x, z] of [[g.ax, g.az], [g.bx, g.bz], [(g.ax + g.bx) / 2, (g.az + g.bz) / 2]]) {
      const k = Math.floor(x) * 4096 + Math.floor(z);
      if (!cell.has(k)) cell.set(k, new Set());
      cell.get(k).add(i);
    }
  });
  const adjacent = segs.map((g, i) => {
    const near = new Set();
    for (const [x, z] of [[g.ax, g.az], [g.bx, g.bz], [(g.ax + g.bx) / 2, (g.az + g.bz) / 2]])
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (const j of cell.get((Math.floor(x) + dx) * 4096 + Math.floor(z) + dz) ?? []) if (j !== i) near.add(j);
    const out = [];
    for (const j of near) {
      const h = segs[j];
      const d = Math.min(reach(g, h.ax, h.ay, h.az), reach(g, h.bx, h.by, h.bz), reach(h, g.ax, g.ay, g.az), reach(h, g.bx, g.by, g.bz));
      if (d < Math.min(g.r, h.r) + tolerance) out.push(j);
    }
    return out;
  });
  // (Either end may find the other: joined both ways.)
  const both = segs.map(() => []);
  adjacent.forEach((list, i) => { for (const j of list) { both[i].push(j); both[j].push(i); } });
  const grounded = new Uint8Array(segs.length);
  segs.forEach((g, i) => { if (Math.min(g.ay - surface(g.ax, g.az), g.by - surface(g.bx, g.bz)) < g.r + tolerance) grounded[i] = 1; });
  return { adjacent: both, grounded };
}

// Which wood segments chain down to the ground (1 rooted, 0 not), flooding
// only through the segments `include` marks (all when null).
function rootWood(graph, include = null) {
  const n = graph.grounded.length;
  const rooted = new Uint8Array(n);
  const queue = [];
  for (let i = 0; i < n; i++) if (graph.grounded[i] && (!include || include[i])) { rooted[i] = 1; queue.push(i); }
  while (queue.length) {
    const i = queue.pop();
    for (const j of graph.adjacent[i]) {
      if (rooted[j] || (include && !include[j])) continue;
      rooted[j] = 1;
      queue.push(j);
    }
  }
  return rooted;
}

// A leafy shoot's petiole (its instance origin) must lie in wood: no
// tolerance beyond the rounding of a float32 instance matrix.
export const PETIOLE = 0.005;

// The level an lod chunk draws for an instance `d` metres from the eye
// (LOD bias 1), and whether instance i is drawn there.
const levelAt = (chunk, d) => { let l = 0; for (let k = 1; k < chunk.levels.length; k++) if (chunk.levels[k].start <= d) l = k; return l; };
const drawnAt = (chunk, i, d) => ((chunk.kept[i] >> levelAt(chunk, d)) & 1) === 1;
// How wide a piece of wood of radius r is on the 1080 px screen at d.
const pixelsAcross = (r, d) => (d > 0 ? (2 * r / d) * VIEW.height * VIEW.focal : Infinity);

// rule: anchoring, at every level of detail. At each distance where a
// level of wood or of leafy shoots begins, take what is drawn there: every
// drawn piece of wood must chain to the ground through drawn wood, and
// every drawn shoot's petiole must lie in drawn wood that does. Wood a
// level leaves out but that would be under `pixel` wide there counts as
// drawn (leaving it out changes no pixel: the twig under a shoot at 40 m is
// half a pixel wide, and so is the gap it leaves). What fails is a twig or
// a shoot drawn on wood the eye could see, but which is not there.
export function lodAnchoring(world, { pixel = 1, tolerance = 0.12 } = {}) {
  const wood = woodIndex(world);
  const segs = wood.segments;
  const graph = woodGraph(segs, world.surface, tolerance);
  const shoots = chunkClasses(world).get('shoots');
  const starts = new Set([0]);
  for (const c of [chunkClasses(world).get('wood'), shoots]) for (const chunk of c?.chunks ?? []) for (const level of chunk.levels) starts.add(level.start);
  const rows = [], findings = [];
  const worst = { wood: null, shoots: null };
  for (const d of [...starts].sort((a, b) => a - b)) {
    const include = new Uint8Array(segs.length);
    let woodDrawn = 0;
    segs.forEach((g, n) => {
      const drawn = drawnAt(g.chunk, g.i, d);
      if (drawn) woodDrawn++;
      if (drawn || pixelsAcross(g.r, d) < pixel) include[n] = 1;
    });
    const rooted = rootWood(graph, include);
    let woodLoose = 0, thickest = 0, woodAt = null;
    segs.forEach((g, n) => {
      if (rooted[n] || !drawnAt(g.chunk, g.i, d)) return;
      woodLoose++;
      if (g.r > thickest) { thickest = g.r; woodAt = [g.ax, g.ay, g.az]; }
    });
    let shootsDrawn = 0, shootsLoose = 0, gap = 0, shootAt = null;
    for (const chunk of shoots?.chunks ?? [])
      for (let i = 0; i < chunk.count; i++) {
        if (!drawnAt(chunk, i, d)) continue;
        shootsDrawn++;
        const x = chunk.positions[i * 3], y = chunk.positions[i * 3 + 1], z = chunk.positions[i * 3 + 2];
        const off = wood.distance(x, y, z, (g) => rooted[g.n] === 1);
        if (off > PETIOLE) { shootsLoose++; if (off > gap) { gap = off; shootAt = [x, y, z]; } }
      }
    rows.push({ distance: d, woodDrawn, woodLoose, thickestLoose: +thickest.toFixed(3), shootsDrawn, shootsLoose, worstGap: Number.isFinite(gap) ? +gap.toFixed(2) : 'no wood' });
    if (woodLoose && (!worst.wood || thickest > worst.wood.thickest)) worst.wood = { d, n: woodLoose, of: woodDrawn, thickest, at: woodAt };
    if (shootsLoose && (!worst.shoots || shootsLoose > worst.shoots.n)) worst.shoots = { d, n: shootsLoose, of: shootsDrawn, gap, at: shootAt };
  }
  if (worst.wood) {
    const w = worst.wood;
    findings.push({ rule: 'anchoring', class: 'wood', seed: world.seed, severity: 2, message: `from ${w.d} m, ${w.n} of ${w.of} drawn wood pieces hang from wood the level leaves out though it would be ${pixelsAcross(w.thickest, w.d).toFixed(1)} px wide (thickest loose ${(w.thickest * 200).toFixed(1)} cm across)`, at: w.at });
  }
  if (worst.shoots) {
    const s = worst.shoots;
    findings.push({ rule: 'anchoring', class: 'shoots', seed: world.seed, severity: 2, message: `from ${s.d} m, ${s.n} of ${s.of} drawn leaf shoots grow from no drawn wood that reaches the ground (worst ${Number.isFinite(s.gap) ? `${(s.gap * 100).toFixed(0)} cm` : 'far'} from any)`, at: s.at });
  }
  return { rows, findings };
}

export function rockGrounding(world) {
  const rocks = world.forest.rocks;
  let floatingN = 0, buriedN = 0, worst = { hang: 0 };
  for (const r of rocks) {
    const hang = rockHang(r);
    if (hang > 0.12) { floatingN++; if (hang > worst.hang) worst = { hang, x: r.position.x, y: r.position.y, z: r.position.z }; }
    if (rockBuried(r) > 0.95) buriedN++;
  }
  const findings = [];
  if (floatingN) findings.push({ rule: 'grounding', class: 'rock', seed: world.seed, severity: 3, message: `${floatingN} of ${rocks.length} rocks hang above the ground (worst ${worst.hang.toFixed(2)} m)`, at: [worst.x, worst.y, worst.z] });
  if (buriedN) findings.push({ rule: 'buried', class: 'rock', seed: world.seed, severity: 1, message: `${buriedN} of ${rocks.length} rocks are swallowed by the ground` });
  return { rows: [{ class: 'rock', count: rocks.length, floating: floatingN, worstGap: +worst.hang.toFixed(2), buried: buriedN }], findings };
}

// ---------------------------------------------------------------------------
// rule: parts. No piece of an asset hangs in the air; no base hovers on a
// slope. Runs on every landmark, the home lantern and the boat.
// Pieces that are light or water, not matter (they may float): by material.
const IMMATERIAL = /glow|water|halo|beam|flame|light/i;
export function assetRoots(world) {
  const lods = world.places.group.children.filter((c) => c.isLOD);
  const out = lods.map((lod, i) => ({ id: world.places.layout[i].id, kind: world.places.layout[i].kind, root: lod.children[0], place: world.places.layout[i] }));
  out.push({ id: 'home-lantern', kind: 'home', root: world.home.lod.near, place: world.home.site });
  if (world.boat?.group) out.push({ id: 'boat-afloat', kind: 'boat', root: world.boat.group, place: world.boatPlace, own: true });
  return out;
}

export function assetParts(world, { tolerance = 0.06 } = {}) {
  const rows = [], findings = [];
  world.land.updateMatrixWorld(true);
  for (const asset of assetRoots(world)) {
    const hidden = [];
    // (The boat's own group is hidden until launched: measure it anyway.)
    asset.root.traverse((o) => { if (!o.visible) { hidden.push(o); } });
    const list = drawables(asset.root, { skip: (o) => IMMATERIAL.test(materialKey(o.material)) || o.material?.transparent === true && o.material?.depthWrite === false });
    if (!list.length) continue;
    const ps = pieces(list);
    // The boat afloat is its own space (it sits on water): the hull is the body.
    const f = floating(ps, { ground: asset.own ? null : world.surface, tolerance });
    // (Leaf clumps are held to the same rule as any part: they grow from
    // the bark, place-milkwood.js. They were let off up to 15 cm.)
    const real = f.groups.filter((g) => g.size > 0.04);
    const u = asset.own ? { columns: 0, hanging: 0, worst: { gap: 0, x: 0, z: 0 }, share: 0 } : underGap(ps, groundHeight);
    rows.push({ asset: asset.id, pieces: ps.length, detached: real.length, largest: real[0] ? +real[0].size.toFixed(2) : 0, baseColumns: u.columns, hanging: u.hanging, hangShare: +u.share.toFixed(2), worstHang: +u.worst.gap.toFixed(2), groups: real.slice(0, 12) });
    for (const g of real.slice(0, 6)) {
      const centre = [0, 1, 2].map((a) => (g.min[a] + g.max[a]) / 2);
      findings.push({
        rule: 'parts', class: asset.id, seed: world.seed, severity: g.gap <= 0.051 ? 1 : g.size > 0.5 ? 3 : g.size > 0.15 ? 2 : 1,
        message: `${asset.id}: a ${g.size.toFixed(2)} m part (${g.pieces} piece(s), ${g.labels.join('+')}) touches nothing: ${Number.isFinite(g.gap) ? `${(g.gap * 100).toFixed(0)} cm` : 'over 60 cm'} from the rest${Number.isFinite(g.above) ? `, ${g.above.toFixed(2)} m above the ground` : ''}`,
        at: centre,
      });
    }
    if (real.length > 6) findings.push({ rule: 'parts', class: asset.id, seed: world.seed, severity: 1, message: `${asset.id}: ${real.length - 6} more detached parts (largest of them ${real[6].size.toFixed(2)} m)` });
    if (u.hanging > 8 && u.share > 0.12)
      findings.push({ rule: 'under-gap', class: asset.id, seed: world.seed, severity: 1, message: `${asset.id}: ${(u.share * 100).toFixed(0)}% of its base outline (${u.hanging} of ${u.columns} columns) hangs above the terrain, worst ${u.worst.gap.toFixed(2)} m (a candidate: an overhang reads the same; look at the sheet)`, at: [u.worst.x, 0, u.worst.z] });
  }
  return { rows, findings };
}

// The same rule on a geometry in its own space (a plant form, an animal's
// body in its rest pose): everything must touch the largest piece, or the
// ground plane y = 0 when `stands`.
export function formParts(label, geometry, { stands = false, tolerance = 0.02, voxel = 0.012 } = {}) {
  const ps = pieces([{ geometry, matrix: new THREE.Matrix4(), label }], { voxel });
  const f = floating(ps, { ground: stands ? () => 0 : null, tolerance, voxel });
  return { label, pieces: ps.length, detached: f.groups.length, groups: f.groups };
}

// ---------------------------------------------------------------------------
// rule: pop-in. Nothing may appear or vanish while it is bigger than about
// a pixel or two on screen (the reference view: 1080 px tall, the game's
// 58° lens; instance-lod.js). For every instance set (one forest.js
// addInstances call) and every level that drops instances, each dropped
// instance's size on screen where it drops: its own `size` where the set
// follows each instance's (wood: its thickness), else its bounding radius
// at the set's shared start. The 99th percentile of the dropped must be
// under DROP_PX; under THIN_PX where the level is thinning that pays the
// area back (the survivors' share times their growth in area covers at
// least 90% of what the level before covered). Rows give every level: where
// it begins for the median instance, its pixels, what it drops, whether it
// changes geometry, and how long its dissolve lasts at a run.
export const VIEW = { height: 1080, run: 3.4 * 1.6 };
export const DROP_PX = 2, THIN_PX = 5;
export function popIn(world) {
  const rows = [], findings = [];
  const sets = new Map();
  for (const chunk of world.land.userData.lodChunks ?? []) {
    let s = sets.get(chunk.levels);
    if (!s) sets.set(chunk.levels, (s = { label: (chunk.levels.set ?? chunk.meshes.find(Boolean)?.name ?? 'unnamed').replace(/#\d+$/, ''), chunks: [] }));
    s.chunks.push(chunk);
  }
  // Several sets may share a name (rock variants): report each name once,
  // its worst level.
  const worst = new Map();
  for (const { label, chunks } of sets.values()) {
    const levels = chunks[0].levels;
    const own = levels.sizing === 'own';
    const sizes = [];
    for (const chunk of chunks) for (let i = 0; i < chunk.count; i++) sizes.push(chunk.sizes[i]);
    sizes.sort((a, b) => a - b);
    const median = sizes[Math.floor(sizes.length / 2)] ?? 0;
    for (let l = 1; l < levels.length; l++) {
      let kept0 = 0, kept1 = 0;
      const seen = [];
      for (const chunk of chunks) for (let i = 0; i < chunk.count; i++) {
        const before = chunk.kept[i] & (1 << (l - 1)), after = chunk.kept[i] & (1 << l);
        if (before) kept0++;
        if (after) kept1++;
        if (before && !after) seen.push(own ? levels[l].px : levels[l].px * chunk.radii[i] / chunk.sizes[i]);
      }
      seen.sort((a, b) => a - b);
      const dropped = kept0 ? 1 - kept1 / kept0 : 0;
      const ends = kept1 === 0;
      const g0 = levels[l - 1].grow ?? 1, g1 = levels[l].grow ?? 1;
      const repaid = !ends && (kept1 / Math.max(1, kept0)) * g1 * g1 >= 0.9 * g0 * g0;
      const px = seen.length ? seen[Math.min(seen.length - 1, Math.floor(seen.length * 0.99))] : 0;
      const start = levelStart(levels, l, median);
      const band = fadeWidth(start);
      const row = { class: label, level: l, px: +levels[l].px.toFixed(1), start: +start.toFixed(1), grow: +g1.toFixed(2), dropped: +dropped.toFixed(2), ends, repaid, droppedPx: +px.toFixed(1), fadeMetres: +band.toFixed(1), fadeSeconds: +(band / VIEW.run).toFixed(2), swaps: levels[l].geometry !== levels[l - 1].geometry };
      rows.push(row);
      const limit = repaid ? THIN_PX : DROP_PX;
      if (dropped > 0.01 && px > limit && px > (worst.get(label)?.px ?? 0))
        worst.set(label, { px, finding: { rule: 'pop-in', class: label, seed: world.seed, severity: px > 20 ? 3 : px > 8 ? 2 : 1, message: `${label}: ${(dropped * 100).toFixed(0)}% of instances ${ends ? 'end' : repaid ? 'are thinned (the rest grow to cover)' : 'are dropped'} below ${levels[l].px} px (from ${start.toFixed(0)} m for the median one), the largest of them ${px.toFixed(1)} px across, over the ${limit} px the rule allows` } });
    }
  }
  for (const { finding } of worst.values()) findings.push(finding);
  return { rows, findings };
}

export { terrainHeight, shoreDistance };

// ---------------------------------------------------------------------------
// rule: seam. Where one wood segment continues another (a trunk is a stack
// of tapered cylinders), the surface must carry across the join: the same
// radius, and the same bark. The bark is drawn in "trunk space" (forest.js
// patchMaterial, vBark): the segment's own circle scaled by its base radius,
// and the distance along its own axis. This evaluates that space on both
// sides of every join and reports the step: in radius (a visible ledge),
// along the trunk (the pattern slips) and round it (the pattern jumps
// sideways). Steps are given in metres and in cycles of the bark's
// coarsest fissure (24 per metre round, 3.2 per metre along).
export function barkSeams(world, { minRadius = 0.07, cycles = 0.25 } = {}) {
  const segs = [];
  const m = new THREE.Matrix4(), a = new THREE.Vector3(), b = new THREE.Vector3(), x = new THREE.Vector3(), y = new THREE.Vector3(), z = new THREE.Vector3();
  for (const chunk of chunkClasses(world).get('wood')?.chunks ?? []) {
    const matrix = chunk.fields.find((f) => f.name === 'matrix').data;
    const taper = chunk.fields.find((f) => f.name === 'taper')?.data;
    const anchor = chunk.fields.find((f) => f.name === 'anchorHeight')?.data;
    for (let i = 0; i < chunk.count; i++) {
      m.fromArray(matrix, i * 16);
      m.extractBasis(x, y, z);
      const r = x.length();
      if (r < minRadius) continue;
      a.set(0, -0.5, 0).applyMatrix4(m);
      b.set(0, 0.5, 0).applyMatrix4(m);
      segs.push({ base: a.toArray(), top: b.toArray(), r, taper: taper ? taper[i] : 1, axis: y.clone().normalize().toArray(), u: x.clone().normalize().toArray(), w: z.clone().normalize().toArray(), anchor: anchor ? anchor[i] : 0 });
    }
  }
  // Joins: a segment whose base sits on another's top, running on the same way.
  const cell = new Map();
  const key = (p) => `${Math.round(p[0] * 4)},${Math.round(p[1] * 4)},${Math.round(p[2] * 4)}`;
  segs.forEach((s, i) => {
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const k = `${Math.round(s.top[0] * 4) + dx},${Math.round(s.top[1] * 4) + dy},${Math.round(s.top[2] * 4) + dz}`;
      if (!cell.has(k)) cell.set(k, []);
      cell.get(k).push(i);
    }
  });
  const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  let joins = 0, ledges = 0, slips = 0, turns = 0;
  const worst = { ledge: 0, slip: 0, round: 0 };
  let worstAt = null;
  for (const B of segs) {
    let best = null;
    for (const i of cell.get(key(B.base)) ?? []) {
      const A = segs[i];
      if (A === B) continue;
      const d = Math.hypot(A.top[0] - B.base[0], A.top[1] - B.base[1], A.top[2] - B.base[2]);
      if (d > 0.1 + 0.5 * B.r || dot(A.axis, B.axis) < 0.8 || B.r > A.r * 1.15) continue;
      if (!best || d < best.d) best = { A, d };
    }
    if (!best) continue;
    const A = best.A;
    joins++;
    // Radius: A's top (its base radius narrowed by its taper) against B's base.
    const ledge = Math.abs(A.r * A.taper - B.r);
    // Along: vBark.z = dot(world, axis) + anchorHeight * 7.31, at the join.
    const slip = Math.abs((dot(B.base, A.axis) + A.anchor * 7.31) - (dot(B.base, B.axis) + B.anchor * 7.31));
    // Round: vBark.xy = the unit circle in the segment's own frame times its
    // BASE radius (the taper is not in it), at four points of the ring.
    let round = 0;
    for (let k = 0; k < 4; k++) {
      const t = (k / 4) * Math.PI * 2;
      // The same world direction from the axis, in each segment's frame.
      const dir = [A.u[0] * Math.cos(t) + A.w[0] * Math.sin(t), A.u[1] * Math.cos(t) + A.w[1] * Math.sin(t), A.u[2] * Math.cos(t) + A.w[2] * Math.sin(t)];
      const inA = [Math.cos(t) * A.r, Math.sin(t) * A.r];
      const inB = [dot(dir, B.u) * B.r, dot(dir, B.w) * B.r];
      round = Math.max(round, Math.hypot(inA[0] - inB[0], inA[1] - inB[1]));
    }
    // (A ledge only where one segment simply carries on: a fork is thinner by right.)
    const isLedge = dot(A.axis, B.axis) > 0.97 && best.d < 0.03 + 0.1 * B.r && ledge > 0.1 * B.r && ledge > 0.008;
    const isSlip = slip * 3.2 > cycles;
    const isTurn = round * 24 > cycles;
    if (isLedge) ledges++;
    if (isSlip) slips++;
    if (isTurn) turns++;
    if (ledge > worst.ledge) worst.ledge = ledge;
    if (round > worst.round) worst.round = round;
    if (slip > worst.slip) { worst.slip = slip; worstAt = B.base; }
  }
  const row = { segments: segs.length, joins, ledges, slips, turns, slipShare: +(slips / Math.max(1, joins)).toFixed(2), turnShare: +(turns / Math.max(1, joins)).toFixed(2), worstLedge: +worst.ledge.toFixed(3), worstSlip: +worst.slip.toFixed(2), worstRound: +worst.round.toFixed(3) };
  const findings = [];
  const F = (cls, severity, message) => findings.push({ rule: 'seam', class: cls, seed: world.seed, severity, message, at: worstAt });
  if (slips > joins * 0.02) F('bark-along', slips > joins * 0.2 ? 3 : 2, `the bark pattern slips along the trunk at ${slips} of ${joins} segment joins (${(row.slipShare * 100).toFixed(0)}%), by up to ${worst.slip.toFixed(1)} m of pattern: each segment measures "along" on its own axis from the world origin, so any bend restarts the bark`);
  if (turns > joins * 0.02) F('bark-round', turns > joins * 0.2 ? 3 : 2, `the bark pattern jumps round the trunk at ${turns} of ${joins} joins (${(row.turnShare * 100).toFixed(0)}%), by up to ${(worst.round * 100).toFixed(1)} cm: each segment scales its circle by its own base radius and its own roll, and the taper is left out`);
  if (ledges > joins * 0.02) F('radius', 2, `${ledges} of ${joins} joins step in radius (up to ${(worst.ledge * 1000).toFixed(0)} mm): a ledge round the trunk`);
  return { rows: [row], findings };
}
