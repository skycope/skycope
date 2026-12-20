// Extracts the real island (terrain, all plants at every LOD, and rocks) from
// src/forest.js `createForest` and packs it once into compact GPU-ready typed
// arrays with zero runtime Three.js draw-loop overhead.
import * as THREE from "three";
import { createForest } from "../forest.js";
import { ISLAND, GROUND, shoreDistance } from "../terrain.js";
import { leafMipmaps } from "../gpu-plants.js";
import { packCoverField } from "./cover.js";
import { packProps } from "./props.js";
import { packIslands } from "./islands.js";
import { groundHeight } from "../terrain.js";
import { addLandFieldDomes } from "../land-field.js";

export const MAT_SKY = 0;
export const MAT_TERRAIN = 1;
export const MAT_ROCK = 2;
export const MAT_BARK = 3;
export const MAT_FOLIAGE = 4;

export const FLAG_SWAY = 1 << 0;
export const FLAG_PLIANT = 1 << 1;
export const FLAG_TAPER = 1 << 2;
export const FLAG_MASS = 1 << 3;
export const FLAG_FOLIAGE = 1 << 4;
export const FLAG_TRANSLUCENT = 1 << 5;
export const FLAG_CUTOUT = 1 << 6;
export const FLAG_ROCK = 1 << 7;
export const FLAG_DOUBLE_SIDED = 1 << 8;
const FLAG_CAST_SHADOW = 1 << 9;
const FLAG_GROW_SHADOW = 1 << 10;

export const GEO_FLAG_ROCK = 1 << 0;
export const GEO_FLAG_CUTOUT = 1 << 1;
export const GEO_FLAG_DOUBLE_SIDED = 1 << 2;
export const GEO_FLAG_HIGH_TRI = 1 << 3;
// A near-only level with a capped slice (a level's `cap`): culling keeps at
// most half the slice for each of its opaque and dither runs, the rest are
// not drawn at that level; shadows use the next level.
export const GEO_FLAG_CAPPED = 1 << 4;

// Strides in bytes (all 4-byte aligned, matching src/core/shaders/common.wgsl).
export const TERRAIN_VERTEX_BYTES = 36;
export const TERRAIN_CHUNK_BYTES = 32;
export const MESH_VERTEX_BYTES = 32;
export const GEO_INFO_BYTES = 32;
export const SET_INFO_BYTES = 32;
export const SET_LEVEL_BYTES = 16;
export const PLANT_CHUNK_BYTES = 48;
export const INSTANCE_CULL_BYTES = 24;
export const INSTANCE_DATA_BYTES = 56;
export const VISIBLE_INSTANCE_BYTES = 8;
// Geometry, set and level tables travel together in one uniform buffer
// (SceneTables in common.wgsl), which keeps every shader within WebGPU's
// default of 8 storage buffers per stage.
export const MAX_GEOS = 128;
export const MAX_SETS = 64;
export const MAX_LEVELS = 256;
export const SCENE_TABLES_BYTES = MAX_GEOS * 32 + MAX_SETS * 32 + MAX_LEVELS * 16 + MAX_GEOS * 32;

// Mirror of patchMaterial() options in src/forest.js for every addInstances set.
const MATERIAL_PROPS = {
  rock: { matKind: MAT_ROCK, flags: FLAG_ROCK, roughness: 0.92, flutter: 0, bent: 0, rooted: 0, sheen: 0.6 },
  wood: { matKind: MAT_BARK, flags: FLAG_SWAY | FLAG_TAPER, roughness: 1.0, flutter: 0, bent: 0, rooted: 0, sheen: 0.6 },
  shoots: { matKind: MAT_FOLIAGE, flags: FLAG_SWAY | FLAG_FOLIAGE | FLAG_TRANSLUCENT | FLAG_DOUBLE_SIDED, roughness: 0.6, flutter: 0.05, bent: 0.5, rooted: 0, sheen: 0.6 },
  blades: { matKind: MAT_FOLIAGE, flags: FLAG_SWAY | FLAG_PLIANT | FLAG_FOLIAGE | FLAG_TRANSLUCENT | FLAG_DOUBLE_SIDED, roughness: 0.62, flutter: 0.08, bent: 0.45, rooted: 0.25, sheen: 0.3 },
  turf: { matKind: MAT_FOLIAGE, flags: FLAG_SWAY | FLAG_PLIANT | FLAG_FOLIAGE | FLAG_TRANSLUCENT | FLAG_DOUBLE_SIDED, roughness: 0.7, flutter: 0.06, bent: 0.55, rooted: 0.12, sheen: 0.6 },
  shrubs: { matKind: MAT_FOLIAGE, flags: FLAG_SWAY | FLAG_MASS | FLAG_FOLIAGE | FLAG_TRANSLUCENT | FLAG_CUTOUT | FLAG_DOUBLE_SIDED, roughness: 0.71, flutter: 0.023, bent: 0.21, rooted: 0.19, sheen: 0.27 },
  succulents: { matKind: MAT_FOLIAGE, flags: FLAG_SWAY | FLAG_DOUBLE_SIDED, roughness: 0.5, flutter: 0, bent: 0, rooted: 0, sheen: 0.6 },
  flowers: { matKind: MAT_FOLIAGE, flags: FLAG_SWAY | FLAG_FOLIAGE | FLAG_TRANSLUCENT | FLAG_DOUBLE_SIDED, roughness: 0.5, flutter: 0.04, bent: 0.35, rooted: 0, sheen: 0.6 },
  florets: { matKind: MAT_FOLIAGE, flags: FLAG_SWAY | FLAG_FOLIAGE | FLAG_TRANSLUCENT | FLAG_DOUBLE_SIDED, roughness: 0.5, flutter: 0.023, bent: 0.21, rooted: 0.19, sheen: 0.3 },
  "ground-detail": { matKind: MAT_BARK, flags: 0, roughness: 0.95, flutter: 0, bent: 0, rooted: 0, sheen: 0.6 },
};

export function toF16(v) {
  if (!Number.isFinite(v)) return 0;
  return THREE.DataUtils.toHalfFloat(Math.max(-65504, Math.min(65504, v)));
}

export function fromF16(u) {
  return THREE.DataUtils.fromHalfFloat(u & 0xffff);
}

export function pack2x16float(a, b) {
  return ((toF16(a) & 0xffff) | ((toF16(b) & 0xffff) << 16)) >>> 0;
}

export function pack2x16snorm(a, b) {
  const s = (x) => Math.round(Math.max(-1, Math.min(1, x)) * 32767) & 0xffff;
  return (s(a) | (s(b) << 16)) >>> 0;
}

export function pack4x8unorm(a, b, c, d) {
  const u = (x) => Math.round(Math.max(0, Math.min(1, x)) * 255) & 0xff;
  return (u(a) | (u(b) << 8) | (u(c) << 16) | (u(d) << 24)) >>> 0;
}

export function octEncode(nx, ny, nz) {
  const l = Math.abs(nx) + Math.abs(ny) + Math.abs(nz);
  let ox = l > 1e-12 ? nx / l : 0;
  let oy = l > 1e-12 ? ny / l : 1;
  if (nz < 0) {
    const tx = (1 - Math.abs(oy)) * (ox >= 0 ? 1 : -1);
    const ty = (1 - Math.abs(ox)) * (oy >= 0 ? 1 : -1);
    ox = tx;
    oy = ty;
  }
  return pack2x16snorm(ox, oy);
}

export function octDecode(packed) {
  const lo = (packed << 16) >> 16;
  const hi = packed >> 16;
  const fx = Math.max(-1, lo / 32767);
  const fy = Math.max(-1, hi / 32767);
  let nx = fx;
  let ny = fy;
  const nz = 1 - Math.abs(fx) - Math.abs(fy);
  const t = Math.max(-nz, 0);
  nx += nx >= 0 ? -t : t;
  ny += ny >= 0 ? -t : t;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

function packTerrain(groundMesh, gridN = 6) {
  const g = groundMesh.geometry;
  const pos = g.attributes.position;
  const norm = g.attributes.normal;
  const col = g.attributes.color;
  const mask0 = g.attributes.groundMask;
  const mask1 = g.attributes.groundMask2;
  const shade = g.attributes.canopyShade;
  const vertCount = pos.count;

  const vertBuf = new ArrayBuffer(vertCount * TERRAIN_VERTEX_BYTES);
  const f32 = new Float32Array(vertBuf);
  const u32 = new Uint32Array(vertBuf);
  let gMinX = Infinity, gMaxX = -Infinity, gMinZ = Infinity, gMaxZ = -Infinity;

  for (let i = 0; i < vertCount; i++) {
    const o = i * 9;
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    if (x < gMinX) gMinX = x;
    if (x > gMaxX) gMaxX = x;
    if (z < gMinZ) gMinZ = z;
    if (z > gMaxZ) gMaxZ = z;
    f32[o] = x;
    f32[o + 1] = y;
    f32[o + 2] = z;
    f32[o + 3] = shoreDistance(x, z);
    u32[o + 4] = octEncode(norm.getX(i), norm.getY(i), norm.getZ(i));
    u32[o + 5] = pack2x16float(col.getX(i), col.getY(i));
    u32[o + 6] = pack2x16float(col.getZ(i), shade ? shade.getX(i) : 0);
    u32[o + 7] = pack4x8unorm(mask0.getX(i), mask0.getY(i), mask0.getZ(i), mask0.getW(i));
    u32[o + 8] = pack4x8unorm(mask1.getX(i), mask1.getY(i), mask1.getZ(i), 0);
  }

  // Bucket triangles into gridN × gridN spatial chunks for compute frustum culling.
  const srcIndex = g.index.array;
  const half = GROUND.size * 0.5;
  const x0 = ISLAND.x - half;
  const z0 = ISLAND.z - half;
  const cellSpan = GROUND.size / gridN;
  const buckets = Array.from({ length: gridN * gridN }, () => ({
    tris: [],
    minX: Infinity, minY: Infinity, minZ: Infinity,
    maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity,
  }));

  for (let t = 0; t < srcIndex.length; t += 3) {
    const a = srcIndex[t], b = srcIndex[t + 1], c = srcIndex[t + 2];
    const cx = (pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3;
    const cz = (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3;
    const gx = Math.max(0, Math.min(gridN - 1, Math.floor((cx - x0) / cellSpan)));
    const gz = Math.max(0, Math.min(gridN - 1, Math.floor((cz - z0) / cellSpan)));
    const bucket = buckets[gz * gridN + gx];
    bucket.tris.push(a, b, c);
    for (const idx of [a, b, c]) {
      const vx = pos.getX(idx), vy = pos.getY(idx), vz = pos.getZ(idx);
      if (vx < bucket.minX) bucket.minX = vx;
      if (vy < bucket.minY) bucket.minY = vy;
      if (vz < bucket.minZ) bucket.minZ = vz;
      if (vx > bucket.maxX) bucket.maxX = vx;
      if (vy > bucket.maxY) bucket.maxY = vy;
      if (vz > bucket.maxZ) bucket.maxZ = vz;
    }
  }

  const nonEmpty = buckets.filter((b) => b.tris.length > 0);
  const totalTris = srcIndex.length / 3;
  const indices = new Uint32Array(srcIndex.length);
  const chunkBuf = new ArrayBuffer(nonEmpty.length * TERRAIN_CHUNK_BYTES);
  const chunkF32 = new Float32Array(chunkBuf);
  const chunkU32 = new Uint32Array(chunkBuf);

  let triCursor = 0;
  for (let ci = 0; ci < nonEmpty.length; ci++) {
    const b = nonEmpty[ci];
    const triCount = b.tris.length / 3;
    indices.set(b.tris, triCursor * 3);
    const o = ci * 8;
    chunkF32[o] = b.minX;
    chunkF32[o + 1] = b.minY;
    chunkF32[o + 2] = b.minZ;
    chunkU32[o + 3] = triCursor;
    chunkF32[o + 4] = b.maxX;
    chunkF32[o + 5] = b.maxY;
    chunkF32[o + 6] = b.maxZ;
    chunkU32[o + 7] = triCount;
    triCursor += triCount;
  }

  const gridNVerts = Math.round(Math.sqrt(vertCount));
  const isRegularGrid = gridNVerts * gridNVerts === vertCount && gridNVerts >= 2;
  const gridSegs = isRegularGrid ? gridNVerts - 1 : 1;
  const spanX = Math.max(gMaxX - gMinX, 1e-3);
  const spanZ = Math.max(gMaxZ - gMinZ, 1e-3);

  return {
    vertices: new Uint8Array(vertBuf),
    vertexCount: vertCount,
    indices,
    triCount: totalTris,
    chunks: new Uint8Array(chunkBuf),
    chunkCount: nonEmpty.length,
    grid: {
      nx: gridNVerts,
      segments: gridSegs,
      x0: gMinX,
      z0: gMinZ,
      spanX,
      spanZ,
      regular: isRegularGrid,
    },
  };
}

function packGeometryPool(geos) {
  let totalVerts = 0;
  let totalIndices = 0;
  for (const entry of geos) {
    const g = entry.geometry;
    const p = g.attributes.position;
    const idxCount = g.index ? g.index.count : p.count;
    entry.baseVertex = totalVerts;
    entry.firstIndex = totalIndices;
    entry.indexCount = idxCount;
    entry.triCount = idxCount / 3;
    entry.vertexCount = p.count;
    totalVerts += p.count;
    totalIndices += idxCount;
  }

  const vertBuf = new ArrayBuffer(totalVerts * MESH_VERTEX_BYTES);
  const f32 = new Float32Array(vertBuf);
  const u32 = new Uint32Array(vertBuf);
  const indices = new Uint32Array(totalIndices);

  for (const entry of geos) {
    const g = entry.geometry;
    const a = g.attributes;
    const pos = a.position;
    const norm = a.normal;
    const col = a.color;
    const uv = a.leafProfile ?? a.uv;
    const fl = a.leafFlutter;
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    let flutter = 0, shear = 0;
    // 4: a pincushion head's painted shell (pincushion-forms.js; shade-foliage.wgsl style_streaks).
    // 8: a near shoot's leaves (plant-forms.js shootNearGeometry), each lit by its own face.
    const vFlags = (a.leafProfile ? 1 : 0) | (a.uv ? 2 : 0) | (a.styleStreaks ? 4 : 0) | (a.nearLeaves ? 8 : 0) | (a.grassBlades ? 16 : 0);

    for (let i = 0; i < pos.count; i++) {
      const o = (entry.baseVertex + i) * 8;
      f32[o] = pos.getX(i);
      f32[o + 1] = pos.getY(i);
      f32[o + 2] = pos.getZ(i);
      u32[o + 3] = octEncode(norm ? norm.getX(i) : 0, norm ? norm.getY(i) : 1, norm ? norm.getZ(i) : 0);
      u32[o + 4] = pack2x16float(col ? col.getX(i) : 1, col ? col.getY(i) : 1);
      u32[o + 5] = ((toF16(col ? col.getZ(i) : 1) & 0xffff) | ((vFlags & 0xffff) << 16)) >>> 0;
      u32[o + 6] = pack2x16float(uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0);
      u32[o + 7] = pack2x16float(fl ? fl.getX(i) : 0, fl ? fl.getY(i) : 0);
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], f32[o + k]);
        hi[k] = Math.max(hi[k], f32[o + k]);
      }
      // plant-motion: each crown coefficient is in [-0.5, 0.5].
      shear = Math.max(shear, 0.18 * Math.abs(f32[o + 1]) * (Math.abs(f32[o]) + Math.abs(f32[o + 2])));
      flutter = Math.max(flutter, Math.abs(fromF16(u32[o + 7] >>> 16)));
    }
    entry.bounds = [...lo, flutter, ...hi, shear];

    if (g.index) {
      const src = g.index.array;
      for (let i = 0; i < src.length; i++) indices[entry.firstIndex + i] = src[i];
    } else {
      for (let i = 0; i < pos.count; i++) indices[entry.firstIndex + i] = i;
    }
  }

  return {
    vertices: new Uint8Array(vertBuf),
    vertexCount: totalVerts,
    indices,
    indexCount: totalIndices,
  };
}

// Packs a Three.js `land` group populated by `createForest(land, seed)` into
// compact flat GPU buffers. Works in both browser and headless Node.
export function packForestScene(land, forest, seed, { props = null, islands = null } = {}) {
  const groundMesh = land.children.find((o) => o.isMesh && o.material?.name === "ground");
  if (!groundMesh) throw new Error("packForestScene: missing ground mesh");
  const terrain = packTerrain(groundMesh);

  const lodChunks = land.userData.lodChunks ?? [];
  // Discover unique sets (each addInstances call shares one `lod.levels` array).
  const setByLevels = new Map();
  const sets = [];
  const geoByKey = new Map();
  const geoList = [];

  // A slot draws at most 2^24 vertices (renderer.js): a set whose chunks
  // could put more on one level than that goes on in a further part, with
  // its own geometry entries and slots.
  const indexCount = (g) => (g.index ? g.index.count : g.attributes.position.count);
  const overflows = (setRec, chunk) => setRec.levels.some((lvl, l) => {
    const kept = lvl.keptTotal + chunk.keeps[l];
    return (lvl.cap ? Math.min(kept, lvl.cap) : kept) * indexCount(lvl.geometry) >= 1 << 24;
  });
  for (const chunk of lodChunks) {
    let setRec = setByLevels.get(chunk.levels);
    const part = setRec && overflows(setRec, chunk) ? setRec.part + 1 : setRec ? -1 : 0;
    if (part >= 0) {
      const firstMesh = chunk.meshes.find(Boolean);
      const matName = firstMesh?.material?.name ?? "wood";
      const setLabel = chunk.levels.set ?? matName;
      let props = MATERIAL_PROPS[matName] ?? MATERIAL_PROPS.wood;
      // litter-stones uses mineralMaterial (rock shading, non-occluder).
      if (setLabel.startsWith("litter-stones")) {
        props = { matKind: MAT_ROCK, flags: 0, roughness: 0.88, flutter: 0, bent: 0, rooted: 0, sheen: 0.6 };
      }
      const isRock = (props.flags & FLAG_ROCK) !== 0;
      const isCutout = (props.flags & FLAG_CUTOUT) !== 0;
      const isDoubleSided = (props.flags & FLAG_DOUBLE_SIDED) !== 0;

      // Level 0 unit radius (matches forest.js:2705) for exact per-radius flutter bound.
      const g0 = chunk.levels[0].geometry;
      if (!g0.boundingSphere) g0.computeBoundingSphere();
      const unitRadius = g0.boundingSphere.radius + g0.boundingSphere.center.length();

      const levelRecs = chunk.levels.map((lvl, l) => {
        const g = lvl.geometry;
        if (!g.boundingSphere) g.computeBoundingSphere();
        const b = g.boundingSphere;
        const extentRatio = (lvl.grow ?? 1) * Math.max(1, (b.radius + b.center.length()) / Math.max(unitRadius, 1e-4));
        const px = l === 0 || !(lvl.px > 0) || !Number.isFinite(lvl.px) ? 0 : lvl.px;
        return {
          px,
          grow: lvl.grow ?? 1,
          extentRatio,
          geometry: g,
          geoEntry: null,
          keptTotal: 0,
          cap: lvl.cap > 0 ? 2 * Math.ceil(lvl.cap / 2) : 0,
        };
      });

      setRec = {
        id: sets.length,
        name: setLabel,
        part,
        matName,
        matKind: props.matKind,
        flags: props.flags
          | (firstMesh?.castShadow || isRock || isCutout ? FLAG_CAST_SHADOW : 0)
          | (matName === "shoots" ? FLAG_GROW_SHADOW : 0),
        roughness: props.roughness,
        flutter: props.flutter,
        flutterPerRadius: (props.flutter * 2.0) / Math.max(unitRadius, 0.1),
        bent: props.bent,
        rooted: props.rooted,
        sheen: props.sheen,
        isRock,
        isCutout,
        isDoubleSided,
        unitRadius,
        levels: levelRecs,
        chunks: [],
      };
      setByLevels.set(chunk.levels, setRec);
      sets.push(setRec);
    }
    setRec.chunks.push(chunk);
    for (let l = 0; l < chunk.keeps.length; l++) {
      setRec.levels[l].keptTotal += chunk.keeps[l];
    }
  }

  // Register unique geometries that actually have kept instances across the island.
  for (const setRec of sets) {
    for (const lvl of setRec.levels) {
      if (lvl.keptTotal === 0) {
        lvl.geoEntry = null;
        continue;
      }
      const g = lvl.geometry;
      const triCount = (g.index ? g.index.count : g.attributes.position.count) / 3;
      const isHighTri = setRec.isRock || triCount > 512;
      const geoFlags =
        (setRec.isRock ? GEO_FLAG_ROCK : 0) |
        (setRec.isCutout ? GEO_FLAG_CUTOUT : 0) |
        (setRec.isDoubleSided ? GEO_FLAG_DOUBLE_SIDED : 0) |
        (isHighTri ? GEO_FLAG_HIGH_TRI : 0) |
        (lvl.cap ? GEO_FLAG_CAPPED : 0);

      // Deduplicate by (geometry object, geoFlags).
      let mapForGeo = geoByKey.get(g);
      if (!mapForGeo) {
        mapForGeo = new Map();
        geoByKey.set(g, mapForGeo);
      }
      const key = `${geoFlags}:${setRec.part}`;
      let entry = mapForGeo.get(key);
      if (!entry) {
        entry = {
          geometry: g,
          flags: geoFlags,
          isRock: setRec.isRock,
          isCutout: setRec.isCutout,
          isDoubleSided: setRec.isDoubleSided,
          isHighTri,
          sliceCap: 0,
          setNames: new Set(),
        };
        mapForGeo.set(key, entry);
        geoList.push(entry);
      }
      entry.sliceCap += lvl.cap ? Math.min(lvl.keptTotal, lvl.cap) : lvl.keptTotal;
      entry.setNames.add(setRec.name);
      lvl.geoEntry = entry;
    }
  }

  // Order geometries so ALL high-tri / rock geometries come FIRST (guaranteeing
  // their visible-instance slice indices stay < 262,144 for 18-bit rock/high-tri
  // visId encoding), then opaque single-sided, opaque double-sided, cutout.
  const orderKey = (e) => {
    if (e.isRock) return 0;
    if (e.isHighTri) return 1;
    if (e.isCutout) return 4;
    if (!e.isDoubleSided) return 2;
    return 3;
  };
  geoList.sort((a, b) => orderKey(a) - orderKey(b));
  geoList.forEach((e, i) => { e.geoId = i; });

  const meshPool = packGeometryPool(geoList);

  // Assign visible-instance slice ranges and drawIndirect slot indices.
  // DrawIndirect layout:
  //   [0 .. terrainChunks-1]                     : Phase 1 terrain chunks
  //   [terrainChunks .. +rockOpaque-1]           : Phase 1 rock opaque
  //   [... +plantOpaqueSingle]                   : Phase 2 opaque single-sided
  //   [... +plantOpaqueDouble]                   : Phase 2 opaque double-sided
  //   [... +plantCutout]                         : Phase 2 cutout shrubs
  //   [... +rockDither]                          : Phase 2 rock dither
  //   [... +plantDitherSingle]                   : Phase 2 dither single-sided
  //   [... +plantDitherDouble]                   : Phase 2 dither double-sided
  let sliceCursor = 0;
  let highTriSliceMax = 0;
  for (const e of geoList) {
    if (e.triCount > (e.isHighTri ? 4095 : 511)) {
      throw new Error(`Geometry ${[...e.setNames]} has ${e.triCount} tris, exceeding visId limit`);
    }
    e.sliceStart = sliceCursor;
    sliceCursor += e.sliceCap;
    if (e.isHighTri) highTriSliceMax = sliceCursor;
  }
  if (highTriSliceMax > 262143) throw new Error(`High-tri slice capacity ${highTriSliceMax} exceeds 18-bit limit`);
  if (sliceCursor > 2097150) throw new Error(`Total slice capacity ${sliceCursor} exceeds 21-bit limit`);

  const drawSlots = [];
  const pushDraw = (slot) => {
    const idx = drawSlots.length;
    drawSlots.push({ drawIdx: idx, ...slot });
    return idx;
  };

  // Phase 1 terrain chunks.
  const terrainChunkView = new Uint32Array(terrain.chunks.buffer);
  const terrainDrawStart = drawSlots.length;
  for (let ci = 0; ci < terrain.chunkCount; ci++) {
    const firstTri = terrainChunkView[ci * 8 + 3];
    const triCount = terrainChunkView[ci * 8 + 7];
    pushDraw({ kind: "terrain", phase: 1, geoId: 0xffffffff, sliceStart: 0, sliceEnd: 0, isDither: 0, firstTri, triCount, vertexCount: triCount * 3 });
  }
  const terrainDrawCount = drawSlots.length - terrainDrawStart;

  // Phase 1 rock opaque.
  const rockOpaqueStart = drawSlots.length;
  for (const e of geoList) {
    if (!e.isRock) continue;
    e.opaqueDrawIdx = pushDraw({
      kind: "rockOpaque", phase: 1, geoId: e.geoId,
      sliceStart: e.sliceStart, sliceEnd: e.sliceStart + e.sliceCap,
      isDither: 0, firstTri: 0, triCount: e.triCount, vertexCount: e.indexCount,
    });
  }
  const rockOpaqueCount = drawSlots.length - rockOpaqueStart;

  // Phase 2 plant opaque single-sided.
  const plantOpaqueSingleStart = drawSlots.length;
  for (const e of geoList) {
    if (e.isRock || e.isCutout || e.isDoubleSided) continue;
    e.opaqueDrawIdx = pushDraw({
      kind: "plantOpaqueSingle", phase: 2, geoId: e.geoId,
      sliceStart: e.sliceStart, sliceEnd: e.sliceStart + e.sliceCap,
      isDither: 0, firstTri: 0, triCount: e.triCount, vertexCount: e.indexCount,
    });
  }
  const plantOpaqueSingleCount = drawSlots.length - plantOpaqueSingleStart;

  // Phase 2 plant opaque double-sided.
  const plantOpaqueDoubleStart = drawSlots.length;
  for (const e of geoList) {
    if (e.isRock || e.isCutout || !e.isDoubleSided) continue;
    e.opaqueDrawIdx = pushDraw({
      kind: "plantOpaqueDouble", phase: 2, geoId: e.geoId,
      sliceStart: e.sliceStart, sliceEnd: e.sliceStart + e.sliceCap,
      isDither: 0, firstTri: 0, triCount: e.triCount, vertexCount: e.indexCount,
    });
  }
  const plantOpaqueDoubleCount = drawSlots.length - plantOpaqueDoubleStart;

  // Phase 2 cutout shrubs.
  const plantCutoutStart = drawSlots.length;
  for (const e of geoList) {
    if (!e.isCutout) continue;
    e.opaqueDrawIdx = pushDraw({
      kind: "plantCutout", phase: 2, geoId: e.geoId,
      sliceStart: e.sliceStart, sliceEnd: e.sliceStart + e.sliceCap,
      isDither: 0, firstTri: 0, triCount: e.triCount, vertexCount: e.indexCount,
    });
    e.ditherDrawIdx = 0xffffffff;
  }
  const plantCutoutCount = drawSlots.length - plantCutoutStart;

  // Phase 2 rock dither.
  const rockDitherStart = drawSlots.length;
  for (const e of geoList) {
    if (!e.isRock) continue;
    e.ditherDrawIdx = pushDraw({
      kind: "rockDither", phase: 2, geoId: e.geoId,
      sliceStart: e.sliceStart, sliceEnd: e.sliceStart + e.sliceCap,
      isDither: 1, firstTri: 0, triCount: e.triCount, vertexCount: e.indexCount,
    });
  }
  const rockDitherCount = drawSlots.length - rockDitherStart;

  // Phase 2 plant dither single-sided.
  const plantDitherSingleStart = drawSlots.length;
  for (const e of geoList) {
    if (e.isRock || e.isCutout || e.isDoubleSided) continue;
    e.ditherDrawIdx = pushDraw({
      kind: "plantDitherSingle", phase: 2, geoId: e.geoId,
      sliceStart: e.sliceStart, sliceEnd: e.sliceStart + e.sliceCap,
      isDither: 1, firstTri: 0, triCount: e.triCount, vertexCount: e.indexCount,
    });
  }
  const plantDitherSingleCount = drawSlots.length - plantDitherSingleStart;

  // Phase 2 plant dither double-sided.
  const plantDitherDoubleStart = drawSlots.length;
  for (const e of geoList) {
    if (e.isRock || e.isCutout || !e.isDoubleSided) continue;
    e.ditherDrawIdx = pushDraw({
      kind: "plantDitherDouble", phase: 2, geoId: e.geoId,
      sliceStart: e.sliceStart, sliceEnd: e.sliceStart + e.sliceCap,
      isDither: 1, firstTri: 0, triCount: e.triCount, vertexCount: e.indexCount,
    });
  }
  const plantDitherDoubleCount = drawSlots.length - plantDitherDoubleStart;

  // Pack GeoInfo table.
  const geoInfoBuf = new ArrayBuffer(geoList.length * GEO_INFO_BYTES);
  const geoU32 = new Uint32Array(geoInfoBuf);
  for (let i = 0; i < geoList.length; i++) {
    const e = geoList[i];
    const o = i * 8;
    geoU32[o] = e.firstIndex;
    geoU32[o + 1] = e.indexCount;
    geoU32[o + 2] = e.baseVertex;
    geoU32[o + 3] = e.sliceStart;
    geoU32[o + 4] = e.sliceCap;
    geoU32[o + 5] = e.opaqueDrawIdx;
    geoU32[o + 6] = e.ditherDrawIdx;
    geoU32[o + 7] = (e.flags | (e.vertexCount << 16)) >>> 0; // high 16 bits: unique vertex count
  }

  // Pack SetInfo and SetLevel tables.
  let totalLevels = 0;
  for (const s of sets) totalLevels += s.levels.length;
  const setInfoBuf = new ArrayBuffer(sets.length * SET_INFO_BYTES);
  const setU32 = new Uint32Array(setInfoBuf);
  const setF32 = new Float32Array(setInfoBuf);
  const setLevelBuf = new ArrayBuffer(totalLevels * SET_LEVEL_BYTES);
  const lvlU32 = new Uint32Array(setLevelBuf);
  const lvlF32 = new Float32Array(setLevelBuf);

  let lvlCursor = 0;
  for (let si = 0; si < sets.length; si++) {
    const s = sets[si];
    const o = si * 8;
    setU32[o] = lvlCursor;
    setU32[o + 1] = s.levels.length;
    setU32[o + 2] = s.matKind;
    setU32[o + 3] = s.flags;
    setF32[o + 4] = s.flutter;
    setF32[o + 5] = s.bent;
    setF32[o + 6] = s.roughness;
    // Pack flutterPerRadius (f16) + rooted/sheen? Keep exact: pack rooted & sheen in u32[7]
    // and compute flutterPerRadius from flutter/unitRadius or pack unitRadius in level 0?
    // Even cleaner: store rooted(u8), sheen(u8), invUnitRadius(f16)!
    const rootedByte = Math.round(Math.max(0, Math.min(1, s.rooted)) * 255) & 0xff;
    const sheenByte = Math.round(Math.max(0, Math.min(1, s.sheen)) * 255) & 0xff;
    const invUnitF16 = toF16(1.0 / Math.max(s.unitRadius, 0.1));
    setU32[o + 7] = (rootedByte | (sheenByte << 8) | ((invUnitF16 & 0xffff) << 16)) >>> 0;

    for (const lvl of s.levels) {
      const lo = lvlCursor * 4;
      lvlF32[lo] = lvl.px;
      lvlF32[lo + 1] = lvl.grow;
      lvlU32[lo + 2] = lvl.geoEntry ? lvl.geoEntry.geoId : 0xffffffff;
      lvlF32[lo + 3] = lvl.extentRatio;
      lvlCursor++;
    }
  }

  // Capped near-only levels: where each one's instances are, so the
  // renderer can pull the next level's start in to keep the nearest few in
  // view within the cap (renderer.js limitCappedLevels).
  const cappedLevels = [];
  for (const s of sets) {
    const first = setU32[s.id * 8];
    s.levels.forEach((lvl, l) => {
      if (!lvl.cap || !lvl.geoEntry || l + 1 >= s.levels.length) return;
      const n = s.chunks.reduce((sum, c) => sum + c.count, 0);
      const at = new Float32Array(n * 3), radius = new Float32Array(n), size = new Float32Array(n);
      let k = 0;
      for (const c of s.chunks) for (let i = 0; i < c.count; i++, k++) {
        at.set(c.positions.subarray(i * 3, i * 3 + 3), k * 3);
        radius[k] = c.radii[i];
        size[k] = c.sizes[i];
      }
      cappedLevels.push({ set: s.name, next: first + l + 1, px: s.levels[l + 1].px, geo: lvl.geoEntry, at, radius, size });
    });
  }

  if (geoList.length > MAX_GEOS || sets.length > MAX_SETS || totalLevels > MAX_LEVELS) {
    throw new Error(`Scene tables overflow: ${geoList.length} geos, ${sets.length} sets, ${totalLevels} levels`);
  }
  for (const e of geoList) if (e.vertexCount > 0xffff) throw new Error(`Geometry with ${e.vertexCount} vertices exceeds 16 bits`);
  const sceneTables = new Uint8Array(SCENE_TABLES_BYTES);
  sceneTables.set(new Uint8Array(geoInfoBuf), 0);
  sceneTables.set(new Uint8Array(setInfoBuf), MAX_GEOS * 32);
  sceneTables.set(new Uint8Array(setLevelBuf), MAX_GEOS * 32 + MAX_SETS * 32);

  const bounds = new Float32Array(sceneTables.buffer, SCENE_TABLES_BYTES - MAX_GEOS * 32);
  for (const e of geoList) bounds.set(e.bounds, e.geoId * 8);

  // Pack all source instances: rocks first [0 .. rockInstCount), then plants
  // grouped by spatial chunk [rockInstCount .. totalInstCount).
  let rockInstCount = 0;
  let plantInstCount = 0;
  let plantChunkCount = 0;
  for (const s of sets) {
    for (const c of s.chunks) {
      if (s.isRock) rockInstCount += c.count;
      else {
        plantInstCount += c.count;
        plantChunkCount++;
      }
    }
  }
  const totalInstCount = rockInstCount + plantInstCount;

  const cullBuf = new ArrayBuffer(totalInstCount * INSTANCE_CULL_BYTES);
  const cullF32 = new Float32Array(cullBuf);
  const cullU32 = new Uint32Array(cullBuf);

  const dataBuf = new ArrayBuffer(totalInstCount * INSTANCE_DATA_BYTES);
  const dataF32 = new Float32Array(dataBuf);
  const dataU32 = new Uint32Array(dataBuf);

  const chunkBuf = new ArrayBuffer(Math.max(1, plantChunkCount) * PLANT_CHUNK_BYTES);
  const pChunkF32 = new Float32Array(chunkBuf);
  const pChunkU32 = new Uint32Array(chunkBuf);

  const mat4 = new THREE.Matrix4();
  const posV = new THREE.Vector3();
  const quatV = new THREE.Quaternion();
  const scaleV = new THREE.Vector3();

  let instCursor = 0;
  let totalLod0Tris = 0;
  let rockLod0Tris = 0;
  let plantLod0Tris = 0;
  let totalBlocks = 0;

  function appendChunkInstances(setRec, chunk) {
    const startInst = instCursor;
    const matField = chunk.fields.find((f) => f.name === "matrix")?.data;
    const anchorField = chunk.fields.find((f) => f.name === "anchorHeight")?.data;
    const bendField = chunk.fields.find((f) => f.name === "bendNormal")?.data;
    const shadeField = chunk.fields.find((f) => f.name === "canopyShade")?.data;
    const colorField = chunk.fields.find((f) => f.name === "color")?.data;
    const taperField = chunk.fields.find((f) => f.name === "taper")?.data;
    // A grown shrub's shoot family + 1 (0: none), the flags word's top byte.
    const familyField = chunk.fields.find((f) => f.name === "shootFamily")?.data;
    const lod0TriCount = setRec.levels[0].geoEntry ? setRec.levels[0].geoEntry.triCount : 0;

    let maxExtent = 1.0;
    for (const lvl of setRec.levels) {
      if (lvl.geoEntry) maxExtent = Math.max(maxExtent, lvl.extentRatio);
    }

    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    let maxRadius = 0;
    let maxHAbove = 0;

    for (let i = 0; i < chunk.count; i++) {
      const id = instCursor++;
      mat4.fromArray(matField, i * 16);
      mat4.decompose(posV, quatV, scaleV);
      // Canonicalize quaternion hemisphere (qw >= 0) so snorm16 is smooth.
      if (quatV.w < 0) quatV.set(-quatV.x, -quatV.y, -quatV.z, -quatV.w);
      quatV.normalize();

      const px = chunk.positions[i * 3];
      const py = chunk.positions[i * 3 + 1];
      const pz = chunk.positions[i * 3 + 2];
      const r = chunk.radii[i];
      const sz = chunk.sizes[i];
      const kept = chunk.kept[i] & 0xff;
      const anchorY = anchorField ? anchorField[i] : py;
      const hBase = Math.max(0, py - anchorY);

      if (px < minX) minX = px;
      if (py < minY) minY = py;
      if (pz < minZ) minZ = pz;
      if (px > maxX) maxX = px;
      if (py > maxY) maxY = py;
      if (pz > maxZ) maxZ = pz;
      if (r > maxRadius) maxRadius = r;
      if (hBase + r * maxExtent > maxHAbove) maxHAbove = hBase + r * maxExtent;

      const co = id * 6;
      cullF32[co] = px;
      cullF32[co + 1] = py;
      cullF32[co + 2] = pz;
      cullF32[co + 3] = r;
      cullF32[co + 4] = sz;
      cullU32[co + 5] = (kept | ((setRec.id & 0xff) << 8) | ((toF16(hBase) & 0xffff) << 16)) >>> 0;

      const doff = id * 14;
      dataF32[doff] = posV.x;
      dataF32[doff + 1] = posV.y;
      dataF32[doff + 2] = posV.z;
      dataF32[doff + 3] = anchorY;
      dataF32[doff + 4] = scaleV.x;
      dataF32[doff + 5] = scaleV.y;
      dataF32[doff + 6] = scaleV.z;
      dataU32[doff + 7] = pack2x16snorm(quatV.x, quatV.y);
      dataU32[doff + 8] = pack2x16snorm(quatV.z, quatV.w);
      const cr = colorField ? colorField[i * 3] : 1;
      const cg = colorField ? colorField[i * 3 + 1] : 1;
      const cb = colorField ? colorField[i * 3 + 2] : 1;
      const cs = shadeField ? shadeField[i] : 0;
      dataU32[doff + 9] = pack2x16float(cr, cg);
      dataU32[doff + 10] = pack2x16float(cb, cs);
      const tap = taperField ? taperField[i] : 1;
      dataU32[doff + 11] = ((toF16(tap) & 0xffff) | ((setRec.id & 0xffff) << 16)) >>> 0;
      const bx = bendField ? bendField[i * 3] : 0;
      const by = bendField ? bendField[i * 3 + 1] : 1;
      const bz = bendField ? bendField[i * 3 + 2] : 0;
      dataU32[doff + 12] = octEncode(bx, by, bz);
      const fam = familyField ? familyField[i] & 0xff : 0;
      dataU32[doff + 13] = ((setRec.matKind & 0xff) | ((setRec.flags & 0xffff) << 8) | (fam << 24)) >>> 0;

      if (kept & 1) {
        totalLod0Tris += lod0TriCount;
        if (setRec.isRock) rockLod0Tris += lod0TriCount;
        else plantLod0Tris += lod0TriCount;
      }
    }

    return { startInst, count: chunk.count, minX, minY, minZ, maxX, maxY, maxZ, maxRadius, maxHAbove, maxExtent };
  }

  // First pass: all rocks.
  for (const s of sets) {
    if (!s.isRock) continue;
    for (const c of s.chunks) appendChunkInstances(s, c);
  }

  // Second pass: all plants grouped by chunk.
  let pChunkIdx = 0;
  for (const s of sets) {
    if (s.isRock) continue;
    for (const c of s.chunks) {
      const info = appendChunkInstances(s, c);
      const o = pChunkIdx * 12;
      pChunkF32[o] = info.minX;
      pChunkF32[o + 1] = info.minY;
      pChunkF32[o + 2] = info.minZ;
      pChunkF32[o + 3] = info.maxRadius;
      pChunkF32[o + 4] = info.maxX;
      pChunkF32[o + 5] = info.maxY;
      pChunkF32[o + 6] = info.maxZ;
      pChunkF32[o + 7] = info.maxHAbove;
      pChunkU32[o + 8] = info.startInst;
      pChunkU32[o + 9] = info.count;
      pChunkU32[o + 10] = s.id;
      pChunkF32[o + 11] = info.maxExtent;
      totalBlocks += Math.ceil(info.count / 64);
      pChunkIdx++;
    }
  }

  // Extract procedural textures already built by createForest.
  let shootTextureImage = null, shootData = null;
  land.traverse((o) => {
    if (o.material?.name === "shrubs" && o.material.map?.image) {
      shootTextureImage = o.material.map.image;
      shootData = o.material.map.userData?.shootData ?? null;
    }
  });
  const shared = land.userData.forestShared;
  // (Coverage-held mips for the grown shoots only: the old map as before.)
  const albedoMips = !shootTextureImage ? [] : shootData ? coverageMipmaps(leafMipmaps(shootTextureImage)) : leafMipmaps(shootTextureImage);
  const leafMips = shootData ? besideMipmaps(albedoMips, shootDataMipmaps(shootData, shootTextureImage)) : albedoMips;
  const surfaceField = shared?.surfaceField?.value?.image ?? null;
  const surfaceVolume = shared?.surfaceVolume?.value?.image ?? null;
  const groundFieldTex = shared?.groundField?.value?.image ?? null;
  const groundRect = shared?.groundRect?.value ? shared.groundRect.value.toArray() : [0, 0, 1, 1];

  return {
    seed,
    terrain,
    meshPool,
    sceneTables,
    geoInfos: new Uint8Array(geoInfoBuf),
    geoCount: geoList.length,
    geoList: geoList.map((e) => ({
      geoId: e.geoId,
      firstIndex: e.firstIndex,
      indexCount: e.indexCount,
      triCount: e.triCount,
      vertexCount: e.vertexCount,
      baseVertex: e.baseVertex,
      sliceStart: e.sliceStart,
      sliceCap: e.sliceCap,
      opaqueDrawIdx: e.opaqueDrawIdx,
      ditherDrawIdx: e.ditherDrawIdx,
      flags: e.flags,
      sets: [...e.setNames],
    })),
    setInfos: new Uint8Array(setInfoBuf),
    setCount: sets.length,
    setsMeta: sets.map((s) => ({
      id: s.id,
      name: s.name,
      // A split set's parts share its name; each holds the next chunkCount of its chunks.
      part: s.part,
      chunkCount: s.chunks.length,
      matName: s.matName,
      matKind: s.matKind,
      flags: s.flags,
      isRock: s.isRock,
      isCutout: s.isCutout,
      isDoubleSided: s.isDoubleSided,
      flutter: s.flutter,
      unitRadius: s.unitRadius,
      levels: s.levels.map((l) => ({ px: l.px, grow: l.grow, extentRatio: l.extentRatio, geoId: l.geoEntry ? l.geoEntry.geoId : -1, keptTotal: l.keptTotal })),
    })),
    setLevels: new Uint8Array(setLevelBuf),
    levelCount: totalLevels,
    // (Byte offset of level k's px in sceneTables: levelTableOffset + 16 k.)
    levelTableOffset: MAX_GEOS * 32 + MAX_SETS * 32,
    cappedLevels: cappedLevels.map(({ geo, ...c }) => ({ ...c, budget: Math.floor(geo.sliceCap / 2) })),
    plantChunks: new Uint8Array(chunkBuf),
    plantChunkCount,
    maxWorkBlocks: Math.max(1, totalBlocks),
    instanceCull: new Uint8Array(cullBuf),
    instanceData: new Uint8Array(dataBuf),
    rockInstCount,
    plantInstCount,
    totalInstCount,
    totalSliceCap: sliceCursor,
    drawSlots,
    drawRanges: {
      terrain: [terrainDrawStart, terrainDrawCount],
      rockOpaque: [rockOpaqueStart, rockOpaqueCount],
      plantOpaqueSingle: [plantOpaqueSingleStart, plantOpaqueSingleCount],
      plantOpaqueDouble: [plantOpaqueDoubleStart, plantOpaqueDoubleCount],
      plantCutout: [plantCutoutStart, plantCutoutCount],
      rockDither: [rockDitherStart, rockDitherCount],
      plantDitherSingle: [plantDitherSingleStart, plantDitherSingleCount],
      plantDitherDouble: [plantDitherDoubleStart, plantDitherDoubleCount],
    },
    counts: {
      terrainTriangles: terrain.triCount,
      rockInstances: rockInstCount,
      plantInstances: plantInstCount,
      totalInstances: totalInstCount,
      rockLod0Triangles: rockLod0Tris,
      plantLod0Triangles: plantLod0Tris,
      totalLod0Triangles: totalLod0Tris,
      totalSceneLod0Triangles: totalLod0Tris + terrain.triCount,
    },
    textures: {
      leafMips,
    // The shrubs' shoot data sits beside their albedo (u + 0.5).
    shootData: Boolean(shootData),
      surfaceField,
      surfaceVolume,
      groundField: groundFieldTex,
      groundRect,
    },
    swell: shared?.swell?.value ? shared.swell.value.toArray() : [0.06, 0.7, 0, 0.28],
    skyVisible: forest?.skyVisible ?? null,
    obstacles: forest.obstacles,
    rainCrowns: forest.habitat?.crowns ?? null, // rain: the crowns that shelter the floor (src/joined/rain.js)
    // For the sea in the joined frame: the boulders the forest actually
    // placed (after placeRocks) and the island's top surface, as the game
    // hands them to the water (landscape.js shoreRocks / landField).
    shoreRocks: forest.shoreRocks,
    landField: forest.landField,
    // The boulders that throw spray (surf.js createSurf sections), for the
    // joined frame's spray (src/joined/spray.js).
    surfRocks: (forest.surf?.sections ?? []).map(({ x, z, r, top, seaward, along, inland }) => ({ x, z, r, top, seaward: seaward.slice(), along, inland })),
    // The near-ground carpet's masks per ground vertex (src/core/cover.js).
    cover: forest.nearField ? { field: packCoverField(forest.nearField) } : null,
    // The landmarks' near geometry (src/core/props.js).
    props,
    // The distant archipelago (src/core/islands.js).
    islands,
  };
}

// Convenience entry: generates the real island for `seed`, packs into compact
// GPU arrays, and disposes the temporary Three.js geometries and materials.
// forms: the joined frame's plant-form switches, built into the island
// ({ milkwood, grownShoots, pincushions, nearShoots }: forest.js).
export function buildIslandCoreData(seed = 1847, { milkwood = false, grownShoots = false, pincushions = false, nearShoots = false, oldFar = false, noNearGrass = false } = {}) {
  const t0 = performance.now();
  const land = new THREE.Group();
  land.name = "land";
  const forest = createForest(land, seed, { milkwood, joinedForms: true, grownShoots: Boolean(grownShoots), pincushions: Boolean(pincushions), nearShoots: Boolean(nearShoots), oldFar: Boolean(oldFar), noNearGrass: Boolean(noNearGrass) });
  // The landmarks: built on this land, so they paint its ground (worn
  // pads, stains: places.js paintGround) before the terrain is packed.
  const props = packProps(seed, { groundHeight, land, forest, milkwood });
  // The sea's mirror of the island holds the boulders, landmark tops and
  // shrub crowns, not only the bare ground (landscape.js does the same).
  {
    const trunks = new Set(forest.obstacles.trunks.map((t) => `${t.x},${t.z}`));
    const shrubs = (forest.obstacles.canopies ?? []).filter((c) => !trunks.has(`${c.x},${c.z}`));
    addLandFieldDomes(forest.landField, [...forest.obstacles.domes, ...props.domes], { shrubs });
  }
  const tGen = performance.now();
  const packed = packForestScene(land, forest, seed, { props, islands: packIslands(seed) });
  const tPack = performance.now();

  // Dispose temporary Three.js buffers now that everything is packed.
  const disposedGeos = new Set();
  const disposedMats = new Set();
  land.traverse((o) => {
    if (o.geometry && !disposedGeos.has(o.geometry)) {
      disposedGeos.add(o.geometry);
      o.geometry.dispose();
    }
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) {
      if (!disposedMats.has(m)) {
        disposedMats.add(m);
        m.dispose();
      }
    }
  });
  land.clear();

  packed.buildTimingMs = {
    generateMs: tGen - t0,
    packMs: tPack - tGen,
    totalMs: tPack - t0,
  };
  return packed;
}

// Alpha-tested leaves thin out in averaged mips (a card of separate leaves
// at a quarter coverage falls under the 0.37 cut a few levels down and
// the bush goes to lace). Scale each level's alpha so the share of texels
// over the cut stays level 0's (Castaño, "Computing alpha mipmaps").
export function coverageMipmaps(levels, cut = 0.37 * 255) {
  const share = (img, s) => {
    let n = 0;
    for (let i = 3; i < img.data.length; i += 4) if (img.data[i] * s >= cut) n++;
    return n / (img.width * img.height);
  };
  const target = share(levels[0], 1);
  for (let l = 1; l < levels.length; l++) {
    const img = levels[l];
    let lo = 0.5, hi = 8;
    for (let it = 0; it < 14; it++) {
      const mid = (lo + hi) / 2;
      if (share(img, mid) < target) lo = mid; else hi = mid;
    }
    const s = hi;
    for (let i = 3; i < img.data.length; i += 4) img.data[i] = Math.min(255, Math.round(img.data[i] * s));
  }
  return levels;
}

// Shoot data mips (shrub-shoots.js): each texel averaged over the covered
// texels under it, as the albedo is: normal and depth in one pass,
// thinness in another.
function shootDataMipmaps(data, albedo) {
  const n = data.width * data.height;
  const a = { width: data.width, height: data.height, data: new Uint8Array(n * 4) };
  const b = { width: data.width, height: data.height, data: new Uint8Array(n * 4) };
  for (let i = 0; i < n; i++) {
    const o = i * 4, cover = albedo.data[o + 3];
    a.data[o] = data.data[o]; a.data[o + 1] = data.data[o + 1]; a.data[o + 2] = data.data[o + 2]; a.data[o + 3] = cover;
    b.data[o] = b.data[o + 1] = b.data[o + 2] = data.data[o + 3]; b.data[o + 3] = cover;
  }
  const ma = leafMipmaps(a), mb = leafMipmaps(b);
  return ma.map((img, l) => {
    const out = new Uint8Array(img.data.length);
    for (let o = 0; o < out.length; o += 4) {
      out[o] = img.data[o]; out[o + 1] = img.data[o + 1]; out[o + 2] = img.data[o + 2]; out[o + 3] = mb[l].data[o];
    }
    return { data: out, width: img.width, height: img.height };
  });
}

// Two square mip chains side by side, level by level (left, right).
function besideMipmaps(left, right) {
  // The chain stops where two halves no longer make the full texture's own
  // mip size (an atlas whose side is not a power of two).
  const W = left[0].width * 2, H = left[0].height;
  const fits = (l, k) => l.width * 2 === Math.max(1, W >> k) && l.height === Math.max(1, H >> k);
  const n = left.findIndex((l, k) => !fits(l, k));
  return left.slice(0, n < 0 ? left.length : n).map((l, k) => {
    const r = right[k], w = l.width, h = l.height, data = new Uint8Array(w * 2 * h * 4);
    for (let j = 0; j < h; j++) {
      data.set(l.data.subarray(j * w * 4, (j + 1) * w * 4), j * w * 8);
      data.set(r.data.subarray(j * w * 4, (j + 1) * w * 4), j * w * 8 + w * 4);
    }
    return { data, width: w * 2, height: h };
  });
}
