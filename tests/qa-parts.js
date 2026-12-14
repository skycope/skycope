// Floating parts, for any built asset (tests/qa-census.js): split an
// asset's triangles into connected pieces, voxelise each, and find the
// pieces that touch neither the ground nor (through any chain of touching
// pieces) something that does. Also the under-gap: where a grounded piece's
// base hangs above the terrain on a slope, checked over its whole footprint
// rather than at its centre.
//
// It knows nothing about what the asset is: a landmark, the boat, a plant
// form or an animal's body go through the same rule, so a new asset is
// covered the day it is added to the census.
import * as THREE from 'three';

export const VOXEL = 0.05;
const OFFSET = 4096, SPAN = 8192;
const keyOf = (ix, iy, iz) => (ix + OFFSET) + (iy + OFFSET) * SPAN + (iz + OFFSET) * SPAN * SPAN;

const _v = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _m = new THREE.Matrix4();

// Every drawable under `root` as { geometry, matrix (to root's parent
// space), label }: instanced meshes give one entry per instance.
export function drawables(root, { skip = () => false } = {}) {
  root.updateMatrixWorld(true);
  const out = [];
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry?.attributes?.position || skip(o)) return;
    const label = o.name || o.material?.name || materialKey(o.material);
    if (o.isInstancedMesh) {
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, _m);
        out.push({ geometry: o.geometry, matrix: new THREE.Matrix4().multiplyMatrices(o.matrixWorld, _m), label, mesh: o });
      }
    } else out.push({ geometry: o.geometry, matrix: o.matrixWorld.clone(), label, mesh: o });
  });
  return out;
}

export function materialKey(material) {
  if (!material) return 'none';
  if (material.name) return material.name;
  try {
    const k = material.customProgramCacheKey?.();
    if (k && !String(k).startsWith('onBeforeCompile')) return String(k);
  } catch { /* not keyed */ }
  return material.type;
}

// pieces: [{ id, label, voxels: Map key → [x, y, z] (lowest sample in the
// voxel), min, max, triangles }]. One piece per connected set of triangles
// (vertices welded at 1 mm) of each drawable.
export function pieces(list, { voxel = VOXEL } = {}) {
  const out = [];
  for (const d of list) {
    const pos = d.geometry.attributes.position;
    const index = d.geometry.index;
    const n = pos.count;
    // Weld.
    const weld = new Map();
    const of = new Int32Array(n);
    const world = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      _v.fromBufferAttribute(pos, i).applyMatrix4(d.matrix);
      world[i * 3] = _v.x; world[i * 3 + 1] = _v.y; world[i * 3 + 2] = _v.z;
      const k = `${Math.round(_v.x * 1000)},${Math.round(_v.y * 1000)},${Math.round(_v.z * 1000)}`;
      let w = weld.get(k);
      if (w === undefined) { w = i; weld.set(k, i); }
      of[i] = w;
    }
    const parent = new Int32Array(n);
    for (let i = 0; i < n; i++) parent[i] = i;
    const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    const tri = index ? index.count / 3 : n / 3;
    const at = (t, k) => of[index ? index.getX(t * 3 + k) : t * 3 + k];
    for (let t = 0; t < tri; t++) {
      const a = find(at(t, 0)), b = find(at(t, 1)), c = find(at(t, 2));
      if (a !== b) parent[b] = a;
      const a2 = find(a), c2 = find(c);
      if (a2 !== c2) parent[c2] = a2;
    }
    const byRoot = new Map();
    for (let t = 0; t < tri; t++) {
      const r = find(at(t, 0));
      let p = byRoot.get(r);
      if (!p) {
        p = { id: out.length, label: d.label, mesh: d.mesh, voxels: new Map(), min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity], triangles: 0 };
        byRoot.set(r, p);
        out.push(p);
      }
      p.triangles++;
      const ia = at(t, 0) * 3, ib = at(t, 1) * 3, ic = at(t, 2) * 3;
      _a.set(world[ia], world[ia + 1], world[ia + 2]);
      _b.set(world[ib], world[ib + 1], world[ib + 2]);
      _c.set(world[ic], world[ic + 1], world[ic + 2]);
      // Sample the triangle no coarser than half a voxel.
      const longest = Math.max(_a.distanceTo(_b), _b.distanceTo(_c), _c.distanceTo(_a));
      const steps = Math.min(400, Math.max(1, Math.ceil(longest / (voxel * 0.5))));
      for (let i = 0; i <= steps; i++)
        for (let j = 0; j <= steps - i; j++) {
          const u = i / steps, w = j / steps, q = 1 - u - w;
          const x = _a.x * q + _b.x * u + _c.x * w, y = _a.y * q + _b.y * u + _c.y * w, z = _a.z * q + _b.z * u + _c.z * w;
          // (Nudged off the lattice: a face lying exactly on a voxel boundary would
          // otherwise split between two columns by rounding.)
          const key = keyOf(Math.floor(x / voxel + 0.137), Math.floor(y / voxel + 0.137), Math.floor(z / voxel + 0.137));
          const had = p.voxels.get(key);
          if (!had) p.voxels.set(key, [x, y, z]);
          else if (y < had[1]) { had[0] = x; had[1] = y; had[2] = z; }
          if (x < p.min[0]) p.min[0] = x; if (y < p.min[1]) p.min[1] = y; if (z < p.min[2]) p.min[2] = z;
          if (x > p.max[0]) p.max[0] = x; if (y > p.max[1]) p.max[1] = y; if (z > p.max[2]) p.max[2] = z;
        }
    }
  }
  return out;
}

// Which pieces hang in the air. `ground(x, z)` is the support surface
// (null: only "touches the largest piece" counts, for a form in its own
// space). reach: how many voxels apart two pieces may be and still touch
// (1 = neighbouring voxels, a gap under ~5 cm). `anchored(piece)` marks
// pieces that are supported by definition (a hanging lantern's wire end).
// Returns { groups: [{ pieces, labels, triangles, min, max, size, above,
// gap }], grounded, total }, groups sorted worst (largest) first.
export function floating(all, { ground = null, tolerance = 0.06, reach = 1, voxel = VOXEL, anchored = null } = {}) {
  const owner = new Map();
  const parent = all.map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  for (let i = 0; i < all.length; i++)
    for (const key of all[i].voxels.keys()) {
      const had = owner.get(key);
      if (had === undefined) owner.set(key, i);
      else if (find(had) !== find(i)) parent[find(i)] = find(had);
    }
  const offsets = [];
  for (let dx = -reach; dx <= reach; dx++) for (let dy = -reach; dy <= reach; dy++) for (let dz = -reach; dz <= reach; dz++)
    if (dx || dy || dz) offsets.push(dx + dy * SPAN + dz * SPAN * SPAN);
  for (const [key, i] of owner) {
    for (const o of offsets) {
      const j = owner.get(key + o);
      if (j !== undefined && find(j) !== find(i)) parent[find(j)] = find(i);
    }
  }
  // Supported roots.
  const supported = new Set();
  if (ground) {
    for (let i = 0; i < all.length; i++) {
      const r = find(i);
      if (supported.has(r)) continue;
      if (anchored?.(all[i])) { supported.add(r); continue; }
      for (const p of all[i].voxels.values()) if (p[1] <= ground(p[0], p[2]) + tolerance) { supported.add(r); break; }
    }
  } else {
    // In its own space: the piece with the most voxels is the body.
    const weight = new Map();
    for (let i = 0; i < all.length; i++) weight.set(find(i), (weight.get(find(i)) ?? 0) + all[i].voxels.size);
    let best = -1, bestN = -1;
    for (const [r, n] of weight) if (n > bestN) { best = r; bestN = n; }
    supported.add(best);
  }
  const groups = new Map();
  for (let i = 0; i < all.length; i++) {
    const r = find(i);
    if (supported.has(r)) continue;
    let g = groups.get(r);
    if (!g) { g = { pieces: 0, labels: new Set(), triangles: 0, min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity], above: Infinity, members: [] }; groups.set(r, g); }
    g.pieces++;
    g.labels.add(all[i].label);
    g.triangles += all[i].triangles;
    g.members.push(i);
    for (let a = 0; a < 3; a++) { g.min[a] = Math.min(g.min[a], all[i].min[a]); g.max[a] = Math.max(g.max[a], all[i].max[a]); }
    if (ground) for (const p of all[i].voxels.values()) g.above = Math.min(g.above, p[1] - ground(p[0], p[2]));
  }
  // The gap to the nearest supported voxel, searched out to 0.6 m.
  const supportedVoxel = (key) => { const j = owner.get(key); return j !== undefined && supported.has(find(j)); };
  const rings = Math.ceil(0.6 / voxel);
  const out = [];
  for (const g of groups.values()) {
    let gap = Infinity;
    search: for (let r = reach + 1; r <= rings; r++) {
      for (const i of g.members) {
        let seen = 0;
        for (const key of all[i].voxels.keys()) {
          if (seen++ % 3) continue; // (a third of the voxels is plenty)
          for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) for (let dz = -r; dz <= r; dz++) {
            if (Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) !== r) continue;
            if (supportedVoxel(key + dx + dy * SPAN + dz * SPAN * SPAN)) { gap = (r - 1) * voxel; break search; }
          }
        }
        if (r > 4 && g.members.length > 40) break; // (a swarm of small pieces: one member's answer will do)
      }
    }
    const size = Math.max(g.max[0] - g.min[0], g.max[1] - g.min[1], g.max[2] - g.min[2]);
    out.push({ pieces: g.pieces, labels: [...g.labels], triangles: g.triangles, min: g.min, max: g.max, size, above: g.above, gap });
  }
  out.sort((a, b) => b.size - a.size);
  return { groups: out, total: all.length, supported: supported.size };
}

// The under-gap of what stands on the ground: for each (x, z) column of the
// asset's footprint, its lowest voxel; where that is near the ground (it is
// part of the base, not an eave or a bough) yet above it, the base hangs.
// Returns { columns, hanging, worst: { gap, x, z }, area } (area m²).
export function underGap(all, ground, { voxel = VOXEL, tolerance = 0.07, base = 0.45 } = {}) {
  const lowest = new Map();
  for (const p of all)
    for (const [key, s] of p.voxels) {
      const column = key % SPAN + Math.floor(key / (SPAN * SPAN)) * SPAN;
      const had = lowest.get(column);
      if (!had || s[1] < had[1]) lowest.set(column, s);
    }
  let columns = 0, hanging = 0;
  const worst = { gap: 0, x: 0, z: 0 };
  for (const [column, s] of lowest) {
    const gap = s[1] - ground(s[0], s[2]);
    if (gap > base) continue;
    // Only the outline: a column with an empty neighbour (the gap shows
    // from outside; a hollow under a hull does not).
    if (lowest.has(column + 1) && lowest.has(column - 1) && lowest.has(column + SPAN) && lowest.has(column - SPAN)) continue;
    columns++;
    if (gap > tolerance) {
      hanging++;
      if (gap > worst.gap) { worst.gap = gap; worst.x = s[0]; worst.z = s[2]; }
    }
  }
  return { columns, hanging, worst, share: columns ? hanging / columns : 0 };
}
