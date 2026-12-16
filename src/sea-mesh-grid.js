// Concentric world-snapped sea clipmap, tight 5x5 inland & frustum patch culling,
// 3-bucket pipeline classification (OPEN / COAST / CONTACT), frame-constant
// wave-train packing, feature switches, and plain-JS reference evaluators.
// Pure JS: zero DOM, zero WebGPU.
import { ISLAND, shoreDistance } from "./terrain.js";

export const PATCH_QUADS = 8;
export const PATCH_VERTS_SIDE = PATCH_QUADS + 1; // 9
export const PATCH_VERTS = PATCH_VERTS_SIDE * PATCH_VERTS_SIDE; // 81
export const PATCH_INDICES = PATCH_QUADS * PATCH_QUADS * 6; // 384
export const RING_PATCHES_SIDE = 8; // 8x8 patches = 64x64 quads per ring
export const BASE_CELL = 0.125; // Ring 0 spacing in metres (< 0.7 cm error even on breaking lip)
export const RING_COUNT = 9; // dx = 0.125 .. 32 m (outer border >= 512 m)
export const SKIRT_RING = RING_COUNT;
export const MAX_PATCHES = 512; // 64 + 8*48 + 32 skirt = 480 max (padded to 512)
export const Z_NEAR = 0.05;
export const SHORE_INLAND_CUTOFF = -1.5;
export const SHORE_TRANSPORT_CUTOFF = -2.6;
export const ROCK_SUPPORT = 22.0;
export const OPEN_OFFSHORE_MIN = 28.0;

// Horizon skirt radial scale factors from Ring 8 perimeter (H = 1024 m) to ~266 km.
// Keep identical to SKIRT_SCALES in src/shaders/sea-displace.wgsl.
export const SKIRT_SCALES = [1.0, 1.25, 1.75, 3.0, 6.5, 16.0, 45.0, 120.0, 260.0];

// Stitch mask bits on a patch's outer ring border:
export const STITCH_NEG_X = 1;
export const STITCH_POS_X = 2;
export const STITCH_NEG_Z = 4;
export const STITCH_POS_Z = 8;

// Feature switches packed into SeaMeshFrame.counts.z for per-feature GPU ablation.
export const SEA_SWITCH_BITS = {
  transport: 1 << 0,
  waves: 1 << 1,
  capillaries: 1 << 2,
  foam: 1 << 3,
  glitter: 1 << 4,
  rocks: 1 << 5,
  wakes: 1 << 6,
  upsample: 1 << 7,
  split: 1 << 8,
  magic: 1 << 9,
};
export const SEA_SWITCH_NAMES = Object.keys(SEA_SWITCH_BITS);
export const DEFAULT_SEA_SWITCHES = Object.fromEntries(SEA_SWITCH_NAMES.map((k) => [k, true]));

export function packSwitchMask(switches = DEFAULT_SEA_SWITCHES) {
  let mask = 0;
  for (const [k, bit] of Object.entries(SEA_SWITCH_BITS)) {
    if (switches[k] !== false) mask |= bit;
  }
  return mask >>> 0;
}

const TAU = Math.PI * 2;
const INV_SQRT2 = 0.707107; // matches ocean.wgsl 0.707107

// Shore rock grid constants (src/rocks.js SHORE_GRID).
const RGRID_X0 = -42;
const RGRID_Z0 = -30;
const RGRID_CELL = 2;
const RGRID_CELLS = 100;

// Build a 101x101 summed-area table of non-empty rock cells from shoreRockData()
// so checking whether any patch AABB overlaps a shore boulder is O(1) (4 reads).
export function buildRockOccupancy(shoreData) {
  const n = RGRID_CELLS;
  const sat = new Uint16Array((n + 1) * (n + 1));
  if (!shoreData?.grid) return sat;
  const grid = shoreData.grid;
  for (let j = 0; j < n; j++) {
    let rowSum = 0;
    for (let i = 0; i < n; i++) {
      const count = grid[(j * n + i) * 4 + 1];
      rowSum += count > 0 ? 1 : 0;
      sat[(j + 1) * (n + 1) + (i + 1)] = sat[j * (n + 1) + (i + 1)] + rowSum;
    }
  }
  return sat;
}

export function aabbHasRocks(sat, minX, minZ, maxX, maxZ) {
  if (!sat) return false;
  const n = RGRID_CELLS;
  const i0 = Math.max(0, Math.floor((minX - RGRID_X0) / RGRID_CELL));
  const j0 = Math.max(0, Math.floor((minZ - RGRID_Z0) / RGRID_CELL));
  const i1 = Math.min(n - 1, Math.floor((maxX - RGRID_X0) / RGRID_CELL));
  const j1 = Math.min(n - 1, Math.floor((maxZ - RGRID_Z0) / RGRID_CELL));
  if (i0 > i1 || j0 > j1) return false;
  const s = n + 1;
  const sum = sat[(j1 + 1) * s + (i1 + 1)] - sat[j0 * s + (i1 + 1)] - sat[(j1 + 1) * s + i0] + sat[j0 * s + i0];
  return sum > 0;
}

// Extract active wake bounding circles ([x, z, r]) from a packed WAKE Float32Array.
// Texel 2: cat+boat combined bound; Texel 52: boat bound; Texel 64: movers bound.
export function extractWakeCircles(wakeFloat32) {
  if (!wakeFloat32 || wakeFloat32.length < 65 * 4) return [];
  const out = [];
  for (const texel of [2, 52, 64]) {
    const o = texel * 4;
    const r = wakeFloat32[o + 2];
    if (r > 0) out.push([wakeFloat32[o], wakeFloat32[o + 1], r + 0.5]);
  }
  return out;
}

function aabbIntersectsCircles(circles, minX, minZ, maxX, maxZ) {
  for (let i = 0; i < circles.length; i++) {
    const [cx, cz, r] = circles[i];
    const qx = Math.max(minX, Math.min(cx, maxX)) - cx;
    const qz = Math.max(minZ, Math.min(cz, maxZ)) - cz;
    if (qx * qx + qz * qz <= r * r) return true;
  }
  return false;
}

// Alternating-diagonal (diamond) 8x8 quad index buffer.
export function buildPatchIndices() {
  const out = new Uint16Array(PATCH_INDICES);
  let o = 0;
  const v = (ix, iz) => iz * PATCH_VERTS_SIDE + ix;
  for (let iz = 0; iz < PATCH_QUADS; iz++) {
    for (let ix = 0; ix < PATCH_QUADS; ix++) {
      const a = v(ix, iz);
      const b = v(ix + 1, iz);
      const c = v(ix, iz + 1);
      const d = v(ix + 1, iz + 1);
      if (((ix + iz) & 1) === 0) {
        out[o++] = a; out[o++] = c; out[o++] = d;
        out[o++] = a; out[o++] = d; out[o++] = b;
      } else {
        out[o++] = a; out[o++] = c; out[o++] = b;
        out[o++] = b; out[o++] = c; out[o++] = d;
      }
    }
  }
  return out;
}

// Camera basis in coast-local coordinates (matching ocean.wgsl coast_forward).
export function coastBasis(azimuth, pitch) {
  const sa = Math.sin(azimuth);
  const ca = Math.cos(azimuth);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const hx = (sa + ca) * INV_SQRT2;
  const hz = (ca - sa) * INV_SQRT2;
  const fx = hx * cp;
  const fy = sp;
  const fz = hz * cp;
  const rLen = Math.hypot(fz, fx) || 1;
  const rx = fz / rLen;
  const ry = 0;
  const rz = -fx / rLen;
  const ux = fy * rz - fz * ry;
  const uy = fz * rx - fx * rz;
  const uz = fx * ry - fy * rx;
  return { forward: [fx, fy, fz], right: [rx, ry, rz], up: [ux, uy, uz] };
}

// Exact coast-space point projection to WebGPU clip space (Reversed-Z infinite far).
export function projectCoastPoint(p, camera, resolution, jitterNdc = [0, 0]) {
  const { forward, right, up } = coastBasis(camera.azimuth, camera.pitch);
  const aspect = resolution[0] / Math.max(resolution[1], 1);
  const leanX = ((camera.pointer?.[0] ?? 0.5) - 0.5) * 0.014;
  const leanY = ((camera.pointer?.[1] ?? 0.5) - 0.5) * 0.009;
  const dx = p[0] - camera.eye[0];
  const dy = p[1] - camera.eye[1];
  const dz = p[2] - camera.eye[2];
  const zCam = dx * forward[0] + dy * forward[1] + dz * forward[2];
  const xCam = dx * right[0] + dy * right[1] + dz * right[2];
  const yCam = dx * up[0] + dy * up[1] + dz * up[2];
  const cx = (1.8 / aspect) * xCam - (2 * leanX / aspect) * zCam + jitterNdc[0] * zCam;
  const cy = 1.8 * yCam - 2 * leanY * zCam + jitterNdc[1] * zCam;
  return [cx, cy, Z_NEAR, zCam];
}

function frustumPlanes(camera, resolution) {
  const { forward, right, up } = coastBasis(camera.azimuth, camera.pitch);
  const aspect = resolution[0] / Math.max(resolution[1], 1);
  const leanX = ((camera.pointer?.[0] ?? 0.5) - 0.5) * 0.014;
  const leanY = ((camera.pointer?.[1] ?? 0.5) - 0.5) * 0.009;
  const sx = 1.8 / aspect;
  const bx = (2 * leanX) / aspect;
  const sy = 1.8;
  const by = 2 * leanY;
  const pad = 1.04;
  return [
    { n: forward, d: -Z_NEAR * 0.5 },
    { n: [sx * right[0] + (pad - bx) * forward[0], sx * right[1] + (pad - bx) * forward[1], sx * right[2] + (pad - bx) * forward[2]], d: 0 },
    { n: [-sx * right[0] + (pad + bx) * forward[0], -sx * right[1] + (pad + bx) * forward[1], -sx * right[2] + (pad + bx) * forward[2]], d: 0 },
    { n: [sy * up[0] + (pad - by) * forward[0], sy * up[1] + (pad - by) * forward[1], sy * up[2] + (pad - by) * forward[2]], d: 0 },
    { n: [-sy * up[0] + (pad + by) * forward[0], -sy * up[1] + (pad + by) * forward[1], -sy * up[2] + (pad + by) * forward[2]], d: 0 },
  ];
}

function aabbVisible(planes, eye, minX, minY, minZ, maxX, maxY, maxZ) {
  for (let i = 0; i < planes.length; i++) {
    const { n, d } = planes[i];
    const px = (n[0] >= 0 ? maxX : minX) - eye[0];
    const py = (n[1] >= 0 ? maxY : minY) - eye[1];
    const pz = (n[2] >= 0 ? maxZ : minZ) - eye[2];
    if (n[0] * px + n[1] * py + n[2] * pz + d < 0) return false;
  }
  return true;
}

// Accurate 5x5 sub-grid offshore range [minOffshore, maxOffshore] for a patch.
// Positive offshore is out at sea; negative is inland.
function patchOffshoreRange(minX, minZ, maxX, maxZ) {
  const cx = 0.5 * (minX + maxX);
  const cz = 0.5 * (minZ + maxZ);
  const halfDiag = 0.5 * Math.hypot(maxX - minX, maxZ - minZ);
  const distCentre = Math.hypot(cx - ISLAND.x, cz - ISLAND.z);
  // Fast path outside the island's outer rock/coast radius (max shoreRadius < 87 m).
  if (distCentre - halfDiag > 87 + OPEN_OFFSHORE_MIN + 4) {
    const minOff = distCentre - halfDiag - 87;
    return { minOff, maxOff: distCentre + halfDiag - 38, whollyInland: false };
  }
  // Sample 5x5 grid across the patch (25 cheap analytic shoreDistance calls).
  let minOff = Infinity;
  let maxOff = -Infinity;
  const spanX = maxX - minX;
  const spanZ = maxZ - minZ;
  for (let j = 0; j < 5; j++) {
    const z = minZ + (j * 0.25) * spanZ;
    for (let i = 0; i < 5; i++) {
      const x = minX + (i * 0.25) * spanX;
      const off = -shoreDistance(x, z);
      if (off < minOff) minOff = off;
      if (off > maxOff) maxOff = off;
    }
  }
  // Sub-sample cell step is span / 4; safe curvature margin for lobe harmonics
  // between 5x5 sample points is 0.45 * subStep.
  const subStep = Math.max(spanX, spanZ) * 0.25;
  const margin = 0.45 * subStep + 0.35;
  return {
    minOff: minOff - margin,
    maxOff: maxOff + margin,
    // Wholly inland beyond the 1/4-res transport margin (-2.6 m).
    whollyInland: maxOff + margin < SHORE_TRANSPORT_CUTOFF,
  };
}

// Build visible patches sorted into 3 contiguous pipeline buckets:
//   [0 .. openCount)                -> OPEN    (sea-surface-open.wgsl: offshore > 22 m, no wakes, zero discard)
//   [openCount .. +coastCount)      -> COAST   (sea-surface-coast.wgsl: shallow/swash, no boulders/wakes)
//   [open+coast .. +contactCount)   -> CONTACT (sea-surface.wgsl: overlaps boulders, wakes, or unified mode)
export function buildSeaPatches(camera, resolution, {
  cull = true,
  rockSat = null,
  wakeCircles = null,
  unified = false,
  splitPipelines = true,
  outBuffer = null,
} = {}) {
  const eye = camera.eye;
  const buf = outBuffer ?? new ArrayBuffer(MAX_PATCHES * 48);
  const f32 = new Float32Array(buf);
  const u32 = new Uint32Array(buf);
  const openList = [];
  const coastList = [];
  const contactList = [];

  if (eye[1] <= 0.2 && cull) {
    return {
      count: 0, openCount: 0, coastCount: 0, contactCount: 0,
      openFirst: 0, coastFirst: 0, contactFirst: 0,
      patches: [], buffer: buf,
    };
  }

  const planes = cull ? frustumPlanes(camera, resolution) : null;
  const waveY = 1.4;
  const wakes = wakeCircles && wakeCircles.length ? wakeCircles : null;

  let ringLastMinX = 0, ringLastMaxX = 0, ringLastMinZ = 0, ringLastMaxZ = 0;
  const kx = new Int32Array(RING_COUNT);
  const kz = new Int32Array(RING_COUNT);
  for (let l = 0; l < RING_COUNT; l++) {
    const dx = BASE_CELL * (1 << l);
    const S = 16 * dx;
    kx[l] = Math.floor(eye[0] / S);
    kz[l] = Math.floor(eye[2] / S);
  }

  const classify = (item, minX, minZ, maxX, maxZ, minOff) => {
    if (!splitPipelines || unified) {
      contactList.push(item);
      return;
    }
    const touchesWake = wakes ? aabbIntersectsCircles(wakes, minX, minZ, maxX, maxZ) : false;
    if (touchesWake) {
      contactList.push(item);
      return;
    }
    if (minOff > OPEN_OFFSHORE_MIN) {
      openList.push(item);
      return;
    }
    const touchesRock = rockSat ? aabbHasRocks(rockSat, minX, minZ, maxX, maxZ) : true;
    if (touchesRock) contactList.push(item);
    else coastList.push(item);
  };

  for (let l = 0; l < RING_COUNT; l++) {
    const dx = BASE_CELL * (1 << l);
    const patchSpan = PATCH_QUADS * dx;
    const S = 2 * patchSpan;
    const minX = (kx[l] - 1) * S;
    const minZ = (kz[l] - 1) * S;
    if (l === RING_COUNT - 1) {
      ringLastMinX = minX;
      ringLastMaxX = minX + RING_PATCHES_SIDE * patchSpan;
      ringLastMinZ = minZ;
      ringLastMaxZ = minZ + RING_PATCHES_SIDE * patchSpan;
    }

    let holeX0 = -1, holeX1 = -1, holeZ0 = -1, holeZ1 = -1;
    if (l > 0) {
      const remX = kx[l - 1] - 2 * kx[l];
      const remZ = kz[l - 1] - 2 * kz[l];
      holeX0 = 1 + remX; holeX1 = holeX0 + 4;
      holeZ0 = 1 + remZ; holeZ1 = holeZ0 + 4;
    }

    const stitchOuter = l < RING_COUNT - 1;
    for (let pz = 0; pz < RING_PATCHES_SIDE; pz++) {
      for (let px = 0; px < RING_PATCHES_SIDE; px++) {
        if (l > 0 && px >= holeX0 && px < holeX1 && pz >= holeZ0 && pz < holeZ1) continue;
        const x0 = minX + px * patchSpan;
        const z0 = minZ + pz * patchSpan;
        const x1 = x0 + patchSpan;
        const z1 = z0 + patchSpan;
        if (cull && !aabbVisible(planes, eye, x0, -waveY, z0, x1, waveY, z1)) continue;
        const offRange = patchOffshoreRange(x0, z0, x1, z1);
        if (cull && offRange.whollyInland) continue;
        const minOff = offRange.minOff;
        let stitchMask = 0;
        if (stitchOuter) {
          if (px === 0) stitchMask |= STITCH_NEG_X;
          if (px === RING_PATCHES_SIDE - 1) stitchMask |= STITCH_POS_X;
          if (pz === 0) stitchMask |= STITCH_NEG_Z;
          if (pz === RING_PATCHES_SIDE - 1) stitchMask |= STITCH_POS_Z;
        }
        const item = { ox: x0, oz: z0, cellOrH: dx, b0x: 0, b0z: 0, b1x: 0, b1z: 0, stitchMask, ringIndex: l, skirtSide: 0, skirtSeg: 0 };
        classify(item, x0, z0, x1, z1, minOff);
      }
    }
  }

  // Horizon skirt: 32 patches >= 512 m from camera (always strictly OPEN unless !split/unified).
  const cx = 0.5 * (ringLastMinX + ringLastMaxX);
  const cz = 0.5 * (ringLastMinZ + ringLastMaxZ);
  const H = 0.5 * (ringLastMaxX - ringLastMinX);
  const farScale = SKIRT_SCALES[SKIRT_SCALES.length - 1];
  const segSpan = (ringLastMaxX - ringLastMinX) / RING_PATCHES_SIDE;

  for (let side = 0; side < 4; side++) {
    for (let seg = 0; seg < RING_PATCHES_SIDE; seg++) {
      let b0x, b0z, b1x, b1z;
      if (side === 0) {
        b0x = ringLastMaxX - seg * segSpan; b0z = ringLastMinZ;
        b1x = b0x - segSpan; b1z = ringLastMinZ;
      } else if (side === 1) {
        b0x = ringLastMinX + seg * segSpan; b0z = ringLastMaxZ;
        b1x = b0x + segSpan; b1z = ringLastMaxZ;
      } else if (side === 2) {
        b0x = ringLastMinX; b0z = ringLastMinZ + seg * segSpan;
        b1x = ringLastMinX; b1z = b0z + segSpan;
      } else {
        b0x = ringLastMaxX; b0z = ringLastMaxZ - seg * segSpan;
        b1x = ringLastMaxX; b1z = b0z - segSpan;
      }
      if (cull) {
        const f0x = cx + (b0x - cx) * farScale, f0z = cz + (b0z - cz) * farScale;
        const f1x = cx + (b1x - cx) * farScale, f1z = cz + (b1z - cz) * farScale;
        const mnX = Math.min(b0x, b1x, f0x, f1x), mxX = Math.max(b0x, b1x, f0x, f1x);
        const mnZ = Math.min(b0z, b1z, f0z, f1z), mxZ = Math.max(b0z, b1z, f0z, f1z);
        if (!aabbVisible(planes, eye, mnX, -0.5, mnZ, mxX, 0.5, mxZ)) continue;
      }
      const item = { ox: cx, oz: cz, cellOrH: H, b0x, b0z, b1x, b1z, stitchMask: 0, ringIndex: SKIRT_RING, skirtSide: side, skirtSeg: seg };
      if (!splitPipelines || unified) contactList.push(item);
      else openList.push(item);
    }
  }

  // Pack contiguous [OPEN | COAST | CONTACT] into the GPU buffer.
  const patches = [];
  let count = 0;
  const writeList = (list) => {
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const o = count * 12;
      f32[o + 0] = p.ox;
      f32[o + 1] = p.oz;
      f32[o + 2] = p.cellOrH;
      f32[o + 3] = 0;
      f32[o + 4] = p.b0x;
      f32[o + 5] = p.b0z;
      f32[o + 6] = p.b1x;
      f32[o + 7] = p.b1z;
      u32[o + 8] = p.stitchMask;
      u32[o + 9] = p.ringIndex;
      u32[o + 10] = p.skirtSide;
      u32[o + 11] = p.skirtSeg;
      patches.push(p);
      count++;
    }
  };
  const openFirst = 0;
  writeList(openList);
  const coastFirst = count;
  writeList(coastList);
  const contactFirst = count;
  writeList(contactList);

  return {
    count,
    openCount: openList.length,
    coastCount: coastList.length,
    contactCount: contactList.length,
    openFirst,
    coastFirst,
    contactFirst,
    patches,
    buffer: buf,
  };
}

export function patchVertexXZ(patch, ix, iz) {
  if (patch.ringIndex === SKIRT_RING) {
    const t = ix / PATCH_QUADS;
    const bx = patch.b0x + (patch.b1x - patch.b0x) * t;
    const bz = patch.b0z + (patch.b1z - patch.b0z) * t;
    const s = SKIRT_SCALES[iz];
    return [patch.ox + (bx - patch.ox) * s, patch.oz + (bz - patch.oz) * s];
  }
  let sx = ix;
  let sz = iz;
  const m = patch.stitchMask;
  if (((m & STITCH_NEG_Z) && iz === 0) || ((m & STITCH_POS_Z) && iz === PATCH_QUADS)) sx = sx & ~1;
  if (((m & STITCH_NEG_X) && ix === 0) || ((m & STITCH_POS_X) && ix === PATCH_QUADS)) sz = sz & ~1;
  return [patch.ox + sx * patch.cellOrH, patch.oz + sz * patch.cellOrH];
}

export function wavePhase(seed, index) {
  const bits = Math.imul((Math.floor(seed * 65536) + index) >>> 0, 0x9e3779b9) >>> 0;
  return (Math.imul(bits ^ (bits >>> 16), 0x85ebca6b) >>> 8) / 16777216;
}

export function packSeaFrame({
  uniforms,
  prevCamera = null,
  jitterPx = [0, 0],
  prevJitterPx = [0, 0],
  patchCount = 0,
  transportSize = [1, 1],
  fullSize = [1, 1],
  flags = packSwitchMask(DEFAULT_SEA_SWITCHES),
  out = null,
}) {
  const buf = out ?? new ArrayBuffer(26 * 16);
  const f32 = new Float32Array(buf);
  const u32 = new Uint32Array(buf);

  const eye = [uniforms.flight[0], uniforms.flight[1], uniforms.flight[2]];
  const azimuth = uniforms.flight[3];
  const pitch = uniforms.pitch;
  const pointer = uniforms.pointer ?? [0.5, 0.5];
  const res = uniforms.resolution ?? fullSize;
  const aspect = res[0] / Math.max(res[1], 1);
  const basis = coastBasis(azimuth, pitch);
  const leanX = (pointer[0] - 0.5) * 0.014;
  const leanY = (pointer[1] - 0.5) * 0.009;
  const jitterNdcX = (2 * jitterPx[0]) / Math.max(res[0], 1);
  const jitterNdcY = (-2 * jitterPx[1]) / Math.max(res[1], 1);

  const prev = prevCamera ?? { eye, azimuth, pitch, pointer, time: uniforms.time };
  const prevBasis = coastBasis(prev.azimuth, prev.pitch);
  const prevLeanX = ((prev.pointer?.[0] ?? 0.5) - 0.5) * 0.014;
  const prevLeanY = ((prev.pointer?.[1] ?? 0.5) - 0.5) * 0.009;
  const prevJitterNdcX = (2 * prevJitterPx[0]) / Math.max(res[0], 1);
  const prevJitterNdcY = (-2 * prevJitterPx[1]) / Math.max(res[1], 1);

  const time = uniforms.time;
  const wind = uniforms.wind ?? [0, 0];
  const speed = Math.hypot(wind[0], wind[1]);
  const seed = uniforms.seed;
  const swell = uniforms.swell ?? [0, 1, 0, 0.28];

  f32[0] = eye[0]; f32[1] = eye[1]; f32[2] = eye[2]; f32[3] = time;
  f32[4] = basis.forward[0]; f32[5] = basis.forward[1]; f32[6] = basis.forward[2]; f32[7] = aspect;
  f32[8] = basis.right[0]; f32[9] = basis.right[1]; f32[10] = basis.right[2]; f32[11] = Z_NEAR;
  f32[12] = basis.up[0]; f32[13] = basis.up[1]; f32[14] = basis.up[2]; f32[15] = res[1];
  f32[16] = leanX; f32[17] = leanY; f32[18] = jitterNdcX; f32[19] = jitterNdcY;
  f32[20] = prev.eye[0]; f32[21] = prev.eye[1]; f32[22] = prev.eye[2]; f32[23] = prev.time ?? time;
  f32[24] = prevBasis.forward[0]; f32[25] = prevBasis.forward[1]; f32[26] = prevBasis.forward[2]; f32[27] = aspect;
  f32[28] = prevBasis.right[0]; f32[29] = prevBasis.right[1]; f32[30] = prevBasis.right[2]; f32[31] = 0;
  f32[32] = prevBasis.up[0]; f32[33] = prevBasis.up[1]; f32[34] = prevBasis.up[2]; f32[35] = 0;
  f32[36] = prevLeanX; f32[37] = prevLeanY; f32[38] = prevJitterNdcX; f32[39] = prevJitterNdcY;
  f32[40] = swell[0]; f32[41] = swell[1]; f32[42] = swell[2]; f32[43] = swell[3];
  f32[44] = wind[0]; f32[45] = wind[1]; f32[46] = seed; f32[47] = res[0];

  const wax = wind[0] + 0.01;
  const waz = wind[1] + 0.01;
  const windTurn = (waz / Math.max(Math.hypot(wax, waz), 1e-5)) * 0.18;
  let ks = 0.4;
  let amp = 0.06 + Math.min(speed * 0.003, 0.03);
  for (let i = 1; i <= 3; i++) {
    const random = wavePhase(seed, i);
    ks *= 1.24;
    amp *= 0.72;
    const kk = ks * (1 + random * 0.05);
    const along = Math.round((Math.sin(i * 2.39996 + seed * TAU) * 0.6 + windTurn) * kk * 62) / (62 * kk);
    const across = Math.sqrt(Math.max(1 - along * along, 0));
    const travel = 0.22 * Math.sqrt(9.81 * kk) * time - random * TAU;
    const kBase = (12 + (i - 1)) * 4;
    const tBase = (15 + (i - 1)) * 4;
    f32[kBase + 0] = kk; f32[kBase + 1] = along; f32[kBase + 2] = across; f32[kBase + 3] = amp;
    f32[tBase + 0] = travel; f32[tBase + 1] = 1 / (1 + i * 0.3); f32[tBase + 2] = 0; f32[tBase + 3] = 0;
  }

  const windAngle = Math.atan2(waz, wax);
  let f = 0.3;
  let gAmp = 0.08 + Math.min(speed * 0.003, 0.03);
  for (let j = 0; j < 3; j++) {
    const jitter = wavePhase(seed, j + 4);
    const spread = (fract(j * 0.618034 + seed * 3.7) - 0.5) * 2.2;
    const angle = windAngle + spread * (0.35 + 0.35 * jitter);
    const kxG = Math.cos(angle) * f;
    const kzG = Math.sin(angle) * f;
    const phaseOff = -time * 0.22 * Math.sqrt(9.81 * f) + jitter * TAU;
    const groupScale = 0.011 + jitter * 0.008;
    const shiftX = j * 7.31 - kxG * time * 0.05;
    const shiftZ = j * 3.17 - kzG * time * 0.05;
    const kBase = (18 + j) * 4;
    const gBase = (21 + j) * 4;
    f32[kBase + 0] = kxG; f32[kBase + 1] = kzG; f32[kBase + 2] = f; f32[kBase + 3] = gAmp;
    f32[gBase + 0] = phaseOff; f32[gBase + 1] = groupScale; f32[gBase + 2] = shiftX; f32[gBase + 3] = shiftZ;
    f *= 1.3 + jitter * 0.16;
    gAmp *= 0.72;
  }

  u32[24 * 4 + 0] = patchCount >>> 0;
  u32[24 * 4 + 1] = (patchCount * PATCH_VERTS) >>> 0;
  u32[24 * 4 + 2] = flags >>> 0;
  u32[24 * 4 + 3] = 0;

  f32[25 * 4 + 0] = transportSize[0];
  f32[25 * 4 + 1] = transportSize[1];
  f32[25 * 4 + 2] = fullSize[0];
  f32[25 * 4 + 3] = fullSize[1];

  return buf;
}

export function seaFrameToObject(buf) {
  const f = new Float32Array(buf);
  const u = new Uint32Array(buf);
  const v4 = (i) => [f[i * 4], f[i * 4 + 1], f[i * 4 + 2], f[i * 4 + 3]];
  return {
    eye_time: v4(0),
    forward_aspect: v4(1),
    right_near: v4(2),
    up_resy: v4(3),
    lean_jitter: v4(4),
    prev_eye_dt: v4(5),
    prev_forward_aspect: v4(6),
    prev_right_pad: v4(7),
    prev_up_pad: v4(8),
    prev_lean_pad: v4(9),
    swell: v4(10),
    wind_seed_res: v4(11),
    shore_k: [v4(12), v4(13), v4(14)],
    shore_t: [v4(15), v4(16), v4(17)],
    ground_k: [v4(18), v4(19), v4(20)],
    ground_g: [v4(21), v4(22), v4(23)],
    counts: [u[24 * 4], u[24 * 4 + 1], u[24 * 4 + 2], u[24 * 4 + 3]],
    transport_size: v4(25),
  };
}

// Plain JS reference of sea-displace.wgsl geometric wave displacement for tests.
export function referenceDisplaceVertex(worldXZ, frameBuf, modesData) {
  const f32 = new Float32Array(frameBuf);
  const eye = [f32[0], f32[1], f32[2]];
  const time = f32[3];
  const forward = [f32[4], f32[5], f32[6]];
  const right = [f32[8], f32[9], f32[10]];
  const up = [f32[12], f32[13], f32[14]];
  const resY = f32[15];
  const swell = [f32[40], f32[41], f32[42], f32[43]];

  const rx = worldXZ[0] - eye[0];
  const ry = -eye[1];
  const rz = worldXZ[1] - eye[2];
  const dist = Math.hypot(rx, ry, rz) || 1e-4;
  const dirX = rx / dist, dirY = ry / dist, dirZ = rz / dist;
  const displacement = smoothstep(0.10, 0.28, -dirY);
  if (displacement <= 0) return { y: 0, displacement: 0 };

  const pixelAngle = Math.max(dirX * forward[0] + dirY * forward[1] + dirZ * forward[2], 0.05) / (resY * 0.9);
  const h0x = right[0] * dist * pixelAngle;
  const h0z = right[2] * dist * pixelAngle;
  const v0x = (up[0] - dirX * (up[1] / Math.min(dirY, -1e-4))) * dist * pixelAngle;
  const v0z = (up[2] - dirZ * (up[1] / Math.min(dirY, -1e-4))) * dist * pixelAngle;

  const dxI = worldXZ[0] - ISLAND.x;
  const dzI = worldXZ[1] - ISLAND.z;
  const rI = Math.max(Math.hypot(dxI, dzI), 0.001);
  const theta = Math.atan2(dzI, dxI);
  const radius = 62 + 14 * Math.sin(2 * theta + 0.8) + 7 * Math.sin(3 * theta + 2.1) + 3.5 * Math.sin(7 * theta + 4.5);
  const offshore = Math.max(0, rI - radius);
  const alongCoord = theta * 62;

  const rips = smoothstep(-0.3, 0.5, Math.sin(alongCoord * 0.145161 + 0.7 * Math.sin(alongCoord * 0.032258)));
  const bx = (offshore - 11) / 2.6;
  const bar = 0.3 * Math.exp(-bx * bx) * (0.3 + 0.7 * rips);
  const depth = offshore * 0.06 + Math.max(0, offshore - 13) * 0.16 + Math.max(0, offshore - 30) * 0.3 + Math.max(0, offshore - 50) * 0.3 - bar;

  const invR = 1 / Math.max(Math.hypot(dxI, dzI), 1);
  const dr = 28 * Math.cos(2 * theta + 0.8) + 21 * Math.cos(3 * theta + 2.1) + 24.5 * Math.cos(7 * theta + 4.5);
  const radX = dxI / rI, radZ = dzI / rI;
  const angX = -radZ * invR, angZ = radX * invR;
  const tanX = angX * 62, tanZ = angZ * 62;
  const shallows = Math.exp(-offshore / 12);
  const refracted = offshore + 9 * (1 - shallows);
  const dgX = (radX - angX * dr) * (1 + 0.75 * shallows);
  const dgZ = (radZ - angZ * dr) * (1 + 0.75 * shallows);
  const shoal = clamp(Math.pow(3.7 / Math.max(depth, 0.08), 0.25), 1, 2.6);
  const cap = 0.39 * depth + 0.012;
  const openSea = smoothstep(8, 70, offshore);
  const shoreWeight = 1 - openSea * 0.65;

  let h = 0;
  {
    const k = 0.4;
    const along = swell[0] / k;
    const across = Math.sqrt(Math.max(1 - along * along, 0));
    const env = 0.72 + 0.19 * Math.sin(alongCoord * 0.032258 - time * 0.061 + 1.3) + 0.1 * Math.sin(alongCoord * 0.016129 + time * 0.023) + 0.12 * Math.sin(alongCoord * 0.112903 - time * 0.13 + 2.4);
    const grown = swell[3] * env * shoal;
    const a = Math.min(grown, cap);
    const breaking = smoothstep(0.75, 1, grown / cap);
    const psi = (-refracted * across + alongCoord * along) * k - swell[1] * time + swell[2];
    const beta = 0.08 + 0.57 * breaking;
    const q = 0.25 + 0.5 * breaking;
    const psi1 = psi - beta * Math.cos(psi);
    const step1 = psi1 + q * Math.sin(psi1);
    const warpX = psi1 + q * Math.sin(step1);
    const gx = (-dgX * across + tanX * along) * k;
    const gz = (-dgZ * across + tanZ * along) * k;
    const proj = Math.max(Math.abs(gx * h0x + gz * h0z), Math.abs(gx * v0x + gz * v0z)) * (1 + breaking);
    const retained = Math.exp(-0.65 * proj * proj) * shoreWeight;
    h += a * Math.cos(warpX) * retained;
  }

  for (let idx = 0; idx < 2; idx++) {
    const kBase = (12 + idx) * 4;
    const tBase = (15 + idx) * 4;
    const kk = f32[kBase + 0], along = f32[kBase + 1], across = f32[kBase + 2], amp = f32[kBase + 3];
    const travel = f32[tBase + 0];
    const a = Math.min(amp * shoal, cap);
    const phase = (-refracted * across + alongCoord * along) * kk - travel;
    const gx = (-dgX * across + tanX * along) * kk;
    const gz = (-dgZ * across + tanZ * along) * kk;
    const proj = Math.max(Math.abs(gx * h0x + gz * h0z), Math.abs(gx * v0x + gz * v0z));
    const retained = Math.exp(-0.65 * proj * proj) * shoreWeight;
    const c = Math.cos(phase);
    h += (c + 0.18 * (c * c - 0.5)) * a * retained;
  }

  if (openSea > 0.001) {
    for (let j = 0; j < 3; j++) {
      const kBase = (18 + j) * 4;
      const gBase = (21 + j) * 4;
      const kxG = f32[kBase + 0], kzG = f32[kBase + 1], ampBase = f32[kBase + 3];
      const phaseOff = f32[gBase + 0], groupScale = f32[gBase + 1], shiftX = f32[gBase + 2], shiftZ = f32[gBase + 3];
      const phase = kxG * worldXZ[0] + kzG * worldXZ[1] + phaseOff;
      const proj = Math.max(Math.abs(kxG * h0x + kzG * h0z), Math.abs(kxG * v0x + kzG * v0z));
      const retained = Math.exp(-0.65 * proj * proj);
      const group = 0.35 + 1.1 * smoothstep(0.2, 0.8, valueNoise(worldXZ[0] * groupScale + shiftX, worldXZ[1] * groupScale + shiftZ));
      const s = Math.sin(phase);
      h += (s + 0.18 * (s * s - 0.5)) * (ampBase * openSea) * group * retained;
    }
  }

  const felt = smoothstep(0.3, 3.5, depth);
  if (felt > 0 && modesData) {
    const xx = h0x * h0x + h0z * h0z;
    const yy = v0x * v0x + v0z * v0z;
    const filterArea = 0.65 * Math.max(xx, yy);
    const k0 = (TAU * 10) / 160;
    const gain = felt * Math.exp(-k0 * k0 * filterArea);
    let sum = 0;
    for (let m = 0; m < 32; m++) {
      const o = m * 4;
      sum += modesData[o + 2] * Math.cos(modesData[o] * worldXZ[0] + modesData[o + 1] * worldXZ[1] + modesData[o + 3]);
    }
    h += sum * gain;
  }

  return { y: h * displacement, displacement };
}

function fract(v) { return v - Math.floor(v); }
function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
function smoothstep(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
function hash22x(px, py) {
  let qx = fract(px * 0.1031), qy = fract(py * 0.103), qz = fract(px * 0.0973);
  const d = qx * (qy + 33.33) + qy * (qz + 33.33) + qz * (qx + 33.33);
  qx += d; qy += d; qz += d;
  return fract((qx + qy) * qz);
}
function valueNoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
  const a = hash22x(ix, iz), b = hash22x(ix + 1, iz), c = hash22x(ix, iz + 1), d = hash22x(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}
