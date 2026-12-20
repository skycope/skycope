// Do plants stand on the ground as drawn? CPU only (no GPU).
//   node scripts/hw/joined-roots.mjs [seed]
// For every instance in the core's packing: its base (origin y, and its
// anchor height) against the terrain mesh height under it (the triangles the
// core draws, interpolated), per set: median, 99th percentile and maximum of
// the gap (positive: floating above the drawn ground). Also each set's
// rooted flag (the contact shade's switch).
import { buildIslandCoreData, INSTANCE_DATA_BYTES, SET_INFO_BYTES } from "../../src/core/pack.js";
import { surfaceOf } from "../../src/walker.js";

const seed = Number(process.argv[2]) || 1847;
const packed = buildIslandCoreData(seed);
const tv = new Float32Array(packed.terrain.vertices.buffer, packed.terrain.vertices.byteOffset, packed.terrain.vertices.byteLength / 4);
const ti = new Uint32Array(packed.terrain.indices.buffer, packed.terrain.indices.byteOffset, packed.terrain.indices.byteLength / 4);
const VS = 9; // 36-byte terrain vertex
const nTri = ti.length / 3;

// Bin triangles on a 1 m grid by their xz bounds.
let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
for (let v = 0; v < tv.length; v += VS) {
  minX = Math.min(minX, tv[v]); maxX = Math.max(maxX, tv[v]);
  minZ = Math.min(minZ, tv[v + 2]); maxZ = Math.max(maxZ, tv[v + 2]);
}
const CELL = 1;
const gw = Math.ceil((maxX - minX) / CELL) + 1;
const gh = Math.ceil((maxZ - minZ) / CELL) + 1;
const bins = new Map();
for (let t = 0; t < nTri; t++) {
  const a = ti[t * 3] * VS, b = ti[t * 3 + 1] * VS, c = ti[t * 3 + 2] * VS;
  const x0 = Math.floor((Math.min(tv[a], tv[b], tv[c]) - minX) / CELL), x1 = Math.floor((Math.max(tv[a], tv[b], tv[c]) - minX) / CELL);
  const z0 = Math.floor((Math.min(tv[a + 2], tv[b + 2], tv[c + 2]) - minZ) / CELL), z1 = Math.floor((Math.max(tv[a + 2], tv[b + 2], tv[c + 2]) - minZ) / CELL);
  for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
    const k = z * gw + x;
    let list = bins.get(k);
    if (!list) bins.set(k, (list = []));
    list.push(t);
  }
}
function meshHeight(x, z) {
  const list = bins.get(Math.floor((z - minZ) / CELL) * gw + Math.floor((x - minX) / CELL));
  if (!list) return null;
  for (const t of list) {
    const a = ti[t * 3] * VS, b = ti[t * 3 + 1] * VS, c = ti[t * 3 + 2] * VS;
    const ax = tv[a], az = tv[a + 2], bx = tv[b], bz = tv[b + 2], cx = tv[c], cz = tv[c + 2];
    const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(det) < 1e-12) continue;
    const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / det;
    const l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / det;
    const l3 = 1 - l1 - l2;
    if (l1 >= -1e-5 && l2 >= -1e-5 && l3 >= -1e-5) return l1 * tv[a + 1] + l2 * tv[b + 1] + l3 * tv[c + 1];
  }
  return null;
}

const f32 = new Float32Array(packed.instanceData.buffer, packed.instanceData.byteOffset, packed.instanceData.byteLength / 4);
const u32 = new Uint32Array(packed.instanceData.buffer, packed.instanceData.byteOffset, packed.instanceData.byteLength / 4);
const setU8 = packed.setInfos;
const setU32 = new Uint32Array(setU8.buffer, setU8.byteOffset, setU8.byteLength / 4);
const W = INSTANCE_DATA_BYTES / 4;
const per = new Map();
// Each set's level-0 geometry: lowest vertex y (model space).
const mv = new Float32Array(packed.meshPool.vertices.buffer, packed.meshPool.vertices.byteOffset, packed.meshPool.vertices.byteLength / 4);
const gi = new Uint32Array(packed.geoInfos.buffer, packed.geoInfos.byteOffset, packed.geoInfos.byteLength / 4);
const minYBySet = new Map();
for (const meta of packed.setsMeta) {
  const g = meta.levels[0]?.geoId;
  if (g === undefined || g < 0) continue;
  const base = gi[g * 8 + 2], count = gi[g * 8 + 7] >>> 16;
  let lo = Infinity;
  for (let v = 0; v < count; v++) lo = Math.min(lo, mv[(base + v) * 8 + 1]);
  minYBySet.set(meta.id, lo);
}
// The walkable surface (ground or boulder tops): plants may grow on boulders.
const surface = surfaceOf(packed.obstacles);
for (let i = 0; i < packed.totalInstCount; i++) {
  const o = i * W;
  const setId = u32[o + 11] >>> 16;
  const h = meshHeight(f32[o], f32[o + 2]);
  if (h === null) continue;
  let rec = per.get(setId);
  if (!rec) per.set(setId, (rec = { origin: [], anchor: [], foot: [], footFloat: 0, onRock: 0, floating: 0 }));
  const foot = f32[o + 1] + (minYBySet.get(setId) ?? 0) * f32[o + 5] - h;
  rec.foot.push(foot);
  if (foot > 0.05 && Math.abs(f32[o + 1] + (minYBySet.get(setId) ?? 0) * f32[o + 5] - surface(f32[o], f32[o + 2])) > 0.05) rec.footFloat++;
  rec.origin.push(f32[o + 1] - h);
  const gap = f32[o + 3] - h;
  rec.anchor.push(gap);
  if (gap > 0.05) {
    // Above the drawn ground: on a boulder top (fine) or floating?
    const top = surface(f32[o], f32[o + 2]);
    if (Math.abs(f32[o + 3] - top) < 0.05) rec.onRock++;
    else {
      rec.floating++;
      if (!rec.samples) rec.samples = [];
      if (rec.samples.length < 3) rec.samples.push({ x: +f32[o].toFixed(2), z: +f32[o + 2].toFixed(2), anchor: +f32[o + 3].toFixed(3), mesh: +h.toFixed(3), walk: +top.toFixed(3) });
    }
  }
}
// --widths: per set (level 0), the share of triangle area thinner than one
// drawn pixel at 2, 5 and 15 m, at 0.5 and 0.25 of the pixels (output 1101
// high, 58.1 degree lens). Width = 2 * area / longest edge, scaled by the
// set's median instance scale.
if (process.argv.includes("--widths")) {
  const mi = new Uint32Array(packed.meshPool.indices.buffer, packed.meshPool.indices.byteOffset, packed.meshPool.indices.byteLength / 4);
  const scales = new Map();
  for (let i = 0; i < packed.totalInstCount; i++) {
    const o = i * W, id = u32[o + 11] >>> 16;
    if (!scales.has(id)) scales.set(id, []);
    scales.get(id).push(Math.max(f32[o + 4], f32[o + 6]));
  }
  const focal = (share) => (1101 * Math.sqrt(share)) / (2 * Math.tan((58.1 * Math.PI) / 360));
  for (const meta of packed.setsMeta) {
    const g = meta.levels[0]?.geoId;
    if (g === undefined || g < 0 || meta.isRock) continue;
    const first = gi[g * 8], count = gi[g * 8 + 1], base = gi[g * 8 + 2];
    const sc = (scales.get(meta.id) ?? [1]).sort((a, b) => a - b);
    const s = sc[sc.length >> 1];
    const tris = [];
    for (let t = 0; t < count; t += 3) {
      const P = [0, 1, 2].map((k) => { const v = (base + mi[first + t + k]) * 8; return [mv[v] * s, mv[v + 1] * s, mv[v + 2] * s]; });
      const e = [[0, 1], [1, 2], [2, 0]].map(([a, b]) => Math.hypot(P[a][0] - P[b][0], P[a][1] - P[b][1], P[a][2] - P[b][2]));
      const ab = P[1].map((v, k) => v - P[0][k]), ac = P[2].map((v, k) => v - P[0][k]);
      const cr = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
      const area = 0.5 * Math.hypot(...cr);
      tris.push({ area, width: (2 * area) / Math.max(...e, 1e-9) });
    }
    const total = tris.reduce((a, t) => a + t.area, 0) || 1;
    const share = (px) => tris.filter((t) => t.width < px).reduce((a, t) => a + t.area, 0) / total;
    const cells = [];
    for (const sh of [0.5, 0.25]) for (const d of [2, 5, 15]) cells.push(`${sh}@${d}m ${(100 * share(d / focal(sh))).toFixed(0)}%`);
    console.log(`WIDTH ${meta.name} (scale ${s.toFixed(2)}): ${cells.join("  ")}`);
  }
  process.exit(0);
}
const q = (a, p) => { const s = Float64Array.from(a).sort(); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const rows = [];
for (const meta of packed.setsMeta) {
  const rec = per.get(meta.id);
  if (!rec) continue;
  const rooted = setU32[(meta.id * SET_INFO_BYTES) / 4 + 7] & 0xff;
  rows.push({
    set: meta.name, n: rec.origin.length, rooted,
    originP50: +q(rec.origin, 0.5).toFixed(3), originP99: +q(rec.origin, 0.99).toFixed(3), originMax: +q(rec.origin, 1).toFixed(3),
    anchorP50: +q(rec.anchor, 0.5).toFixed(3), anchorP99: +q(rec.anchor, 0.99).toFixed(3), anchorMax: +q(rec.anchor, 1).toFixed(3),
    over5cmOnRock: rec.onRock, over5cmFloating: rec.floating,
    footP50: +q(rec.foot, 0.5).toFixed(3), footP99: +q(rec.foot, 0.99).toFixed(3), footMax: +q(rec.foot, 1).toFixed(3), footFloat: rec.footFloat,
  });
}
rows.sort((a, b) => b.footP99 - a.footP99);
for (const r of rows) console.log(`${r.set} n ${r.n} | foot p50 ${r.footP50} p99 ${r.footP99} max ${r.footMax} floating>5cm ${r.footFloat} | anchor p99 ${r.anchorP99}`);
for (const meta of packed.setsMeta) {
  const rec = per.get(meta.id);
  if (rec?.samples) console.log(`FLOAT ${meta.name}`, JSON.stringify(rec.samples));
}
