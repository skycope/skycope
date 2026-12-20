// Bounced light: how much sky each point sees and the light the island
// throws back onto it (from sand, litter, leaves, rock and sea), worked out
// once per island for a dozen sun positions and only looked up per pixel
// (shade-common.wgsl bounce_light). docs/review/perf/bounced-light.md.
//
// Probes sit over a grid of columns (the terrain's own rect, coast space)
// at 8 heights above the ground, finer near it. For each probe:
//   V      cosine-weighted share of the upper hemisphere that is open sky
//   up     light from what blocks the sky (leaves, rock), on an up-facing plane
//   down   light from below (ground, sea, low plants, rock), on a down-facing plane
// up and down are each stored as two transfers: one to multiply by the sun's
// colour (per sun key: which surfaces it lights moves with the sun) and one
// by the sky's irradiance on open ground. All are fractions (albedo times
// how lit the hit surface is), so no probe can gain energy.
//
// Pure: no DOM, no GPU. Runs in a worker (bounce-worker.js) and in tests.

// More bounces than the probes' one (shade-common.wgsl BOUNCE_GAIN).
export const BOUNCE_GAIN = 1.6;
export const BOUNCE_LAYERS = 8;
export const BOUNCE_TOP = 14; // m above the ground of the top layer
// Sun keys: minutes on the core's reference day (lighting.js), denser at
// low sun where shadows sweep fastest.
export const BOUNCE_KEY_MINUTES = [345, 380, 430, 520, 630, 750, 870, 980, 1070, 1120, 1160, 1185];

// Leaves seen from below or the side: reflected and let through, green-gold
// (transmission is strongest in the yellow-greens), with what the leaves of
// a crown pass between themselves, and the bright sunlit tops a cell
// averages away, folded in: one bounce of real leaf (0.1, 0.14, 0.04) left
// the shade under crowns a quarter to a third darker than today's.
const LEAF = [0.27, 0.36, 0.09];
// How much of the sun on a leaf's cell lights a leaf in it: leaves face
// every way, but the lit ones glow through to the shaded side.
const LEAF_SUN = 0.7;
const ROCK = [0.34, 0.31, 0.27]; // pale weathered granite
const BARK = [0.12, 0.09, 0.07];
const SEA_DEEP = [0.025, 0.045, 0.05];
const SEA_SHALLOW = [0.09, 0.14, 0.12];

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

export function layerHeight(i, layers = BOUNCE_LAYERS, top = BOUNCE_TOP) {
  const u = i / (layers - 1);
  return top * u * u;
}

// Fractional layer index for a height above the ground (the shader's own).
export function layerCoord(h, layers = BOUNCE_LAYERS, top = BOUNCE_TOP) {
  return Math.sqrt(clamp(h / top, 0, 1)) * (layers - 1);
}

// Fixed cosine-weighted directions about +y (golden-angle spiral): every
// probe uses the same set, so neighbours agree and nothing speckles.
export function hemisphereDirections(n, twist = 0) {
  const out = new Float32Array(n * 3);
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const r = Math.sqrt((i + 0.5) / n);
    const phi = i * golden + twist;
    out[i * 3] = r * Math.cos(phi);
    out[i * 3 + 1] = Math.sqrt(Math.max(0, 1 - r * r));
    out[i * 3 + 2] = r * Math.sin(phi);
  }
  return out;
}

// input:
//   grid    { nx, nz, x0, z0, cell }          columns, coast space
//   ground  Float32Array(nx*nz)               ground height at column centres (may be under the sea)
//   albedo  Float32Array(nx*nz*3)             linear ground albedo
//   leaves  Float32Array(n*5)                 x, y, z, radius, leaf area (m²)
//   wood    Float32Array(n*4) (optional)      x, y, z, radius of trunk and branch parts
//   rocks   Float32Array(n*6)                 x, y, z, semi-axes x, y, z
//   keys    Float32Array(K*3)                 light directions, coast space, unit
//   options { sea = 0, upRays = 32, gatherRays = 16, leafScale = 1, maxDist = 60, progress }
// returns { nx, nz, layers, top, K, V, S, keyData, staticData, ... }
export function buildBounce(input) {
  const { grid, ground, albedo, leaves, wood = null, rocks, keys } = input;
  const opt = input.options ?? {};
  const SEA = opt.sea ?? 0;
  const L = opt.layers ?? BOUNCE_LAYERS;
  const TOP = opt.top ?? BOUNCE_TOP;
  const upRays = opt.upRays ?? 32;
  const gatherRays = opt.gatherRays ?? 16;
  const maxDist = opt.maxDist ?? 60;
  const leafScale = opt.leafScale ?? 0.16; // calibrated: open crowns, the sky glowing through (photos 27, 28); the floor under dense crowns sees ~0.6 of the sky
  const progress = opt.progress ?? null;
  const { nx, nz, x0, z0, cell } = grid;
  const K = keys.length / 3;
  const cols = nx * nz;
  const P = cols * L;
  const t0 = Date.now();

  // ---- surfaces: the ground, or the sea's top where the ground is under it.
  const surf = new Float32Array(cols);
  let groundMax = SEA;
  for (let i = 0; i < cols; i++) {
    surf[i] = Math.max(ground[i], SEA);
    if (surf[i] > groundMax) groundMax = surf[i];
  }
  const surfAt = (x, z) => {
    const fx = (x - x0) / cell - 0.5;
    const fz = (z - z0) / cell - 0.5;
    if (fx < -0.5 || fz < -0.5 || fx > nx - 0.5 || fz > nz - 0.5) return SEA;
    const ix = clamp(Math.floor(fx), 0, nx - 2);
    const iz = clamp(Math.floor(fz), 0, nz - 2);
    const tx = clamp(fx - ix, 0, 1);
    const tz = clamp(fz - iz, 0, 1);
    const i = iz * nx + ix;
    const a = surf[i] + (surf[i + 1] - surf[i]) * tx;
    const b = surf[i + nx] + (surf[i + nx + 1] - surf[i + nx]) * tx;
    return a + (b - a) * tz;
  };

  // ---- the medium: leaf extinction and rock in cells as wide as the columns.
  const dy = cell;
  const yMin = SEA - 1;
  const yMax = groundMax + TOP + 2;
  const ny = Math.max(1, Math.ceil((yMax - yMin) / dy));
  const cellVol = cell * cell * dy;
  const sigma = new Float32Array(cols * ny); // leaves (and bark), 1/m
  const woodShare = new Float32Array(cols * ny); // of sigma, from bark
  const rockOcc = new Float32Array(cols * ny); // 0..1 of the cell inside rock
  const splat = (x, y, z, s, wood) => {
    // Trilinear splat of an extinction amount s (m² of projected area).
    const fx = (x - x0) / cell - 0.5;
    const fy = (y - yMin) / dy - 0.5;
    const fz = (z - z0) / cell - 0.5;
    const ix = Math.floor(fx), iy = Math.floor(fy), iz = Math.floor(fz);
    const tx = fx - ix, ty = fy - iy, tz = fz - iz;
    for (let c = 0; c < 8; c++) {
      const jx = ix + (c & 1), jy = iy + ((c >> 1) & 1), jz = iz + ((c >> 2) & 1);
      if (jx < 0 || jy < 0 || jz < 0 || jx >= nx || jy >= ny || jz >= nz) continue;
      const w = ((c & 1) ? tx : 1 - tx) * (((c >> 1) & 1) ? ty : 1 - ty) * (((c >> 2) & 1) ? tz : 1 - tz);
      const k = (jy * nz + jz) * nx + jx;
      const add = (s * w) / cellVol;
      sigma[k] += add;
      if (wood) woodShare[k] += add;
    }
  };
  // Random leaf orientation projects half the leaf area along any ray.
  for (let i = 0; i < leaves.length; i += 5) {
    const r = leaves[i + 3];
    const area = leaves[i + 4] * 0.5 * leafScale;
    if (r > cell * 0.6) {
      // A big mass: spread over its volume, so it is not one dark knot.
      const n = 4;
      for (let a = 0; a < n; a++) {
        const ang = (a / n) * Math.PI * 2 + i;
        splat(leaves[i] + Math.cos(ang) * r * 0.5, leaves[i + 1], leaves[i + 2] + Math.sin(ang) * r * 0.5, area / n, false);
      }
    } else splat(leaves[i], leaves[i + 1], leaves[i + 2], area, false);
  }
  if (wood) for (let i = 0; i < wood.length; i += 4) splat(wood[i], wood[i + 1], wood[i + 2], wood[i + 3] * wood[i + 3] * (opt.woodScale ?? 0.4), true);
  for (let k = 0; k < sigma.length; k++) woodShare[k] = sigma[k] > 0 ? woodShare[k] / sigma[k] : 0;
  for (let i = 0; i < rocks.length; i += 6) {
    const [rx, ry, rz, ax, ay, az] = [rocks[i], rocks[i + 1], rocks[i + 2], rocks[i + 3], rocks[i + 4], rocks[i + 5]];
    const jx0 = Math.max(0, Math.floor((rx - ax - x0) / cell)), jx1 = Math.min(nx - 1, Math.floor((rx + ax - x0) / cell));
    const jz0 = Math.max(0, Math.floor((rz - az - z0) / cell)), jz1 = Math.min(nz - 1, Math.floor((rz + az - z0) / cell));
    const jy0 = Math.max(0, Math.floor((ry - ay - yMin) / dy)), jy1 = Math.min(ny - 1, Math.floor((ry + ay - yMin) / dy));
    for (let jy = jy0; jy <= jy1; jy++) for (let jz = jz0; jz <= jz1; jz++) for (let jx = jx0; jx <= jx1; jx++) {
      let inside = 0;
      for (let s = 0; s < 27; s++) {
        const px = x0 + (jx + ((s % 3) + 0.5) / 3) * cell;
        const py = yMin + (jy + ((((s / 3) | 0) % 3) + 0.5) / 3) * dy;
        const pz = z0 + (jz + (((s / 9) | 0) + 0.5) / 3) * cell;
        const q = ((px - rx) / ax) ** 2 + ((py - ry) / ay) ** 2 + ((pz - rz) / az) ** 2;
        if (q <= 1) inside++;
      }
      const k = (jy * nz + jz) * nx + jx;
      rockOcc[k] = Math.max(rockOcc[k], inside / 27);
    }
  }
  const ROCK_SIGMA = 8; // per metre at full occupancy: opaque within a cell
  const selfSkip = opt.selfSkip ?? cell * 0.5;

  // ---- probes
  const probeY = new Float32Array(P);
  for (let l = 0; l < L; l++) {
    const h = l === 0 ? 0.15 : layerHeight(l, L, TOP);
    for (let i = 0; i < cols; i++) probeY[l * cols + i] = surf[i] + h;
  }
  const colX = (ix) => x0 + (ix + 0.5) * cell;
  const colZ = (iz) => z0 + (iz + 0.5) * cell;

  // Hit records of the last march (gather mode).
  const MAXH = 96;
  const hType = new Uint8Array(MAXH); // 0 leaf/bark mix, 1 rock, 2 ground, 3 sea
  const hX = new Float32Array(MAXH), hY = new Float32Array(MAXH), hZ = new Float32Array(MAXH);
  const hW = new Float32Array(MAXH), hWood = new Float32Array(MAXH);
  let hN = 0;

  // March from (px, py, pz) along d. Returns the transmittance that escapes
  // to the sky (0 if the ray ends on a surface). record: keep hits.
  function march(px, py, pz, dx, dy_, dz, record) {
    hN = 0;
    let T = 1;
    let t = 0.04;
    // A probe inside a rock starts from the rock's edge (rays go out).
    let inRock = true;
    for (let guard = 0; guard < 400; guard++) {
      const step = 0.22 + 0.07 * t;
      const tm = t + step * 0.5;
      const x = px + dx * tm, y = py + dy_ * tm, z = pz + dz * tm;
      if (y > yMax && dy_ >= 0) return T;
      const s = surfAt(x, z);
      if (y < s) {
        if (record && hN < MAXH) {
          const fx = clamp(Math.floor((x - x0) / cell), 0, nx - 1);
          const fz = clamp(Math.floor((z - z0) / cell), 0, nz - 1);
          const water = (x < x0 || z < z0 || x > x0 + nx * cell || z > z0 + nz * cell) || ground[fz * nx + fx] < SEA;
          hType[hN] = water ? 3 : 2; hX[hN] = x; hY[hN] = s; hZ[hN] = z; hW[hN] = T; hWood[hN] = 0; hN++;
        }
        return 0;
      }
      if (tm > maxDist) return T; // far enough: what lies beyond is the open sky's
      const ix = Math.floor((x - x0) / cell), iz = Math.floor((z - z0) / cell), iy = Math.floor((y - yMin) / dy);
      if (ix >= 0 && iz >= 0 && iy >= 0 && ix < nx && iz < nz && iy < ny) {
        const k = (iy * nz + iz) * nx + ix;
        const occ = rockOcc[k];
        if (occ < 0.5) inRock = false;
        const sr = inRock ? 0 : occ * ROCK_SIGMA;
        // Leaves and bark in the probe's own cell are mostly the part being
        // shaded (a leaf's own crown edge, a trunk's own wood): skip them
        // for the first half cell, so nothing shades itself.
        const sl = tm < selfSkip ? 0 : sigma[k];
        const ext = sl + sr;
        if (ext > 0) {
          const a = T * (1 - Math.exp(-ext * step));
          if (record && a > 2e-3 && hN < MAXH) {
            // One record per step, typed by its larger share.
            const rockShare = sr / ext;
            if (rockShare > 0.5) {
              hType[hN] = 1;
              // The rock's face toward the probe: back off half a cell.
              hX[hN] = x - dx * cell * 0.5; hY[hN] = y - dy_ * cell * 0.5; hZ[hN] = z - dz * cell * 0.5;
            } else {
              hType[hN] = 0; hX[hN] = x; hY[hN] = y; hZ[hN] = z;
            }
            hW[hN] = a; hWood[hN] = woodShare[k]; hN++;
          }
          T -= a;
          if (T < 0.01) {
            if (record && hN > 0) hW[hN - 1] += T;
            return 0;
          }
        }
      } else inRock = false;
      t += step;
    }
    return T;
  }

  // Nearest probe of a point (column, layer by its height over the surface).
  function probeOf(x, y, z) {
    const ix = clamp(Math.floor((x - x0) / cell), 0, nx - 1);
    const iz = clamp(Math.floor((z - z0) / cell), 0, nz - 1);
    const c = iz * nx + ix;
    const l = clamp(Math.round(layerCoord(y - surf[c], L, TOP)), 0, L - 1);
    return l * cols + c;
  }

  // ---- 1. sun transmittance per key at every probe.
  const S = new Float32Array(P * K);
  for (let p = 0; p < P; p++) {
    const c = p % cols;
    const px = colX(c % nx), pz = colZ((c / nx) | 0), py = probeY[p];
    for (let k = 0; k < K; k++) {
      const lx = keys[k * 3], ly = keys[k * 3 + 1], lz = keys[k * 3 + 2];
      S[p * K + k] = ly <= 0.005 ? 0 : march(px, py, pz, lx, ly, lz, false);
    }
    if (progress && (p & 4095) === 0) progress(0.3 * (p / P));
  }

  // ---- 2. sky visibility.
  const upDirs = hemisphereDirections(upRays);
  const V = new Float32Array(P);
  for (let p = 0; p < P; p++) {
    const c = p % cols;
    const px = colX(c % nx), pz = colZ((c / nx) | 0), py = probeY[p];
    let v = 0;
    for (let r = 0; r < upRays; r++) v += march(px, py, pz, upDirs[r * 3], upDirs[r * 3 + 1], upDirs[r * 3 + 2], false);
    V[p] = v / upRays;
    if (progress && (p & 4095) === 0) progress(0.3 + 0.2 * (p / P));
  }

  // ---- 3. gather: what the up and down rays end on, lit by sun and sky.
  // A twist off the visibility set, so the gather sees other directions.
  const gDirs = hemisphereDirections(gatherRays, 1.3);
  const keyData = new Uint32Array(P * K * 2);
  const staticData = new Uint32Array(P * 2);
  const upSun = new Float64Array(K * 3), downSun = new Float64Array(K * 3);
  const upSky = new Float64Array(3), downSky = new Float64Array(3);
  const ground3 = new Float32Array(3);
  // Output floats (tests read these).
  const upSunF = opt.keepFloats ? new Float32Array(P * K * 3) : null;
  const downSunF = opt.keepFloats ? new Float32Array(P * K * 3) : null;
  const upSkyF = opt.keepFloats ? new Float32Array(P * 3) : null;
  const downSkyF = opt.keepFloats ? new Float32Array(P * 3) : null;
  const seaF = new Float32Array(P);

  // Ground normal at a column from the surface's slope.
  const groundNormal = (c, out) => {
    const ix = c % nx, iz = (c / nx) | 0;
    const hx = (surf[iz * nx + Math.min(nx - 1, ix + 1)] - surf[iz * nx + Math.max(0, ix - 1)]) / (2 * cell);
    const hz = (surf[Math.min(nz - 1, iz + 1) * nx + ix] - surf[Math.max(0, iz - 1) * nx + ix]) / (2 * cell);
    const len = Math.hypot(hx, 1, hz);
    out[0] = -hx / len; out[1] = 1 / len; out[2] = -hz / len;
  };
  const gN = new Float32Array(3);

  function gatherRay(px, py, pz, dx, dy_, dz, sun, sky, w) {
    march(px, py, pz, dx, dy_, dz, true);
    let seaW = 0;
    for (let h = 0; h < hN; h++) {
      const a = hW[h] * w;
      const type = hType[h];
      const p = probeOf(hX[h], hY[h], hZ[h]);
      const c = p % cols;
      let cr, cg, cb, nxv = 0, nyv = 1, nzv = 0, sunK = 1;
      if (type === 2) {
        cr = albedo[c * 3]; cg = albedo[c * 3 + 1]; cb = albedo[c * 3 + 2];
        groundNormal(c, gN); nxv = gN[0]; nyv = gN[1]; nzv = gN[2];
      } else if (type === 3) {
        const depth = clamp((SEA - ground[c]) / 3, 0, 1);
        cr = SEA_SHALLOW[0] + (SEA_DEEP[0] - SEA_SHALLOW[0]) * depth;
        cg = SEA_SHALLOW[1] + (SEA_DEEP[1] - SEA_SHALLOW[1]) * depth;
        cb = SEA_SHALLOW[2] + (SEA_DEEP[2] - SEA_SHALLOW[2]) * depth;
        seaW += a;
      } else if (type === 1) {
        cr = ROCK[0]; cg = ROCK[1]; cb = ROCK[2];
        nxv = -dx; nyv = -dy_; nzv = -dz; // the face toward the probe
      } else {
        const wd = hWood[h];
        cr = LEAF[0] + (BARK[0] - LEAF[0]) * wd; cg = LEAF[1] + (BARK[1] - LEAF[1]) * wd; cb = LEAF[2] + (BARK[2] - LEAF[2]) * wd;
        sunK = LEAF_SUN;
      }
      const vis = V[p];
      sky[0] += a * cr * vis * (type === 1 ? 0.7 : 1);
      sky[1] += a * cg * vis * (type === 1 ? 0.7 : 1);
      sky[2] += a * cb * vis * (type === 1 ? 0.7 : 1);
      for (let k = 0; k < K; k++) {
        const s = S[p * K + k];
        if (s <= 0) continue;
        const cos = type === 0 ? sunK : Math.max(0, nxv * keys[k * 3] + nyv * keys[k * 3 + 1] + nzv * keys[k * 3 + 2]);
        const e = a * s * cos;
        sun[k * 3] += e * cr; sun[k * 3 + 1] += e * cg; sun[k * 3 + 2] += e * cb;
      }
    }
    return seaW;
  }

  const pack = (r, g, b, a) =>
    ((Math.round(clamp(r, 0, 1) * 255)) | (Math.round(clamp(g, 0, 1) * 255) << 8) |
      (Math.round(clamp(b, 0, 1) * 255) << 16) | (Math.round(clamp(a, 0, 1) * 255) << 24)) >>> 0;

  const w = 1 / gatherRays;
  for (let p = 0; p < P; p++) {
    const c = p % cols;
    const px = colX(c % nx), pz = colZ((c / nx) | 0), py = probeY[p];
    upSun.fill(0); downSun.fill(0); upSky.fill(0); downSky.fill(0);
    let sea = 0;
    for (let r = 0; r < gatherRays; r++) {
      const dx = gDirs[r * 3], dyv = gDirs[r * 3 + 1], dz = gDirs[r * 3 + 2];
      gatherRay(px, py, pz, dx, dyv, dz, upSun, upSky, w);
      sea += gatherRay(px, py, pz, dx, -dyv, dz, downSun, downSky, w);
    }
    for (let k = 0; k < K; k++) {
      const o = (p * K + k) * 2;
      keyData[o] = pack(upSun[k * 3], upSun[k * 3 + 1], upSun[k * 3 + 2], 0);
      keyData[o + 1] = pack(downSun[k * 3], downSun[k * 3 + 1], downSun[k * 3 + 2], 0);
      if (upSunF) for (let ch = 0; ch < 3; ch++) { upSunF[(p * K + k) * 3 + ch] = upSun[k * 3 + ch]; downSunF[(p * K + k) * 3 + ch] = downSun[k * 3 + ch]; }
    }
    staticData[p * 2] = pack(upSky[0], upSky[1], upSky[2], V[p]);
    staticData[p * 2 + 1] = pack(downSky[0], downSky[1], downSky[2], sea);
    if (upSkyF) for (let ch = 0; ch < 3; ch++) { upSkyF[p * 3 + ch] = upSky[ch]; downSkyF[p * 3 + ch] = downSky[ch]; }
    seaF[p] = sea;
    if (progress && (p & 2047) === 0) progress(0.5 + 0.5 * (p / P));
  }

  return {
    nx, nz, layers: L, top: TOP, K, cols, probes: P,
    keys: Float32Array.from(keys),
    V, S, sea: seaF,
    keyData, staticData,
    upSun: upSunF, downSun: downSunF, upSky: upSkyF, downSky: downSkyF,
    medium: opt.keepFloats ? { sigma, rockOcc, ny, yMin, dy } : null,
    ms: Date.now() - t0,
  };
}

// Where the light's direction sits on the keys' path: two keys and the
// weight of the second. Continuous along the path; off it (the moon) the
// nearest point is used.
export function keyBlend(keys, dir) {
  const K = keys.length / 3;
  if (K === 1) return [0, 0, 0];
  let best = [0, 1, 0], bestD = Infinity;
  for (let k = 0; k < K - 1; k++) {
    const ax = keys[k * 3], ay = keys[k * 3 + 1], az = keys[k * 3 + 2];
    const bx = keys[k * 3 + 3] - ax, by = keys[k * 3 + 4] - ay, bz = keys[k * 3 + 5] - az;
    const len2 = bx * bx + by * by + bz * bz || 1;
    const t = clamp(((dir[0] - ax) * bx + (dir[1] - ay) * by + (dir[2] - az) * bz) / len2, 0, 1);
    const d = (dir[0] - ax - bx * t) ** 2 + (dir[1] - ay - by * t) ** 2 + (dir[2] - az - bz * t) ** 2;
    if (d < bestD) { bestD = d; best = [k, k + 1, t]; }
  }
  return best;
}

// The update pass's sums for one probe on the CPU (tests): up and down
// irradiance (rgb) and V, for a sun colour, the sky's irradiance on open
// ground, and a light direction.
export function probeLight(b, p, sunColor, skyUp, dir) {
  const [k0, k1, t] = keyBlend(b.keys, dir);
  const up = [0, 0, 0], down = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const us = b.upSun[(p * b.K + k0) * 3 + c] * (1 - t) + b.upSun[(p * b.K + k1) * 3 + c] * t;
    const ds = b.downSun[(p * b.K + k0) * 3 + c] * (1 - t) + b.downSun[(p * b.K + k1) * 3 + c] * t;
    up[c] = us * sunColor[c] + b.upSky[p * 3 + c] * skyUp[c];
    down[c] = ds * sunColor[c] + b.downSky[p * 3 + c] * skyUp[c];
  }
  return { up, down, V: b.V[p] };
}

// The per-pixel sum (shade-common.wgsl bounce_mix), without the night lift:
// irradiance on a surface of normal y ny, given the sky's own irradiance
// on it (E_sh) and the global model's ground light G.
export function bounceIrradiance(E_sh, up, down, V, G, ny) {
  const out = [0, 0, 0];
  // A sideways face has lost the sky behind it by its turn already: only
  // V^((1 + n_y)/2) of V's shade is news to it (shade-common.wgsl bounce_mix).
  const Vt = Math.pow(Math.max(V, 1e-4), 0.5 + 0.5 * Math.max(-1, Math.min(1, ny)));
  for (let c = 0; c < 3; c++) {
    out[c] = Math.max(0, Vt * E_sh[c] + (up[c] * (0.5 + 0.5 * ny) + down[c] * (0.5 - 0.5 * ny)) * BOUNCE_GAIN - Vt * G[c] * (0.5 - 0.5 * ny));
  }
  return out;
}

// Trilinear lookup of a probe field as the GPU does it (texel centres at
// column centres and layers; clamp at the edges): for continuity tests.
export function sampleField(field, b, grid, x, z, h) {
  const { nx, nz, layers: L } = b;
  const fx = clamp((x - grid.x0) / grid.cell - 0.5, 0, nx - 1);
  const fz = clamp((z - grid.z0) / grid.cell - 0.5, 0, nz - 1);
  const fl = layerCoord(h, L, b.top);
  const ix = Math.min(Math.floor(fx), nx - 2), iz = Math.min(Math.floor(fz), nz - 2), il = Math.min(Math.floor(fl), L - 2);
  const tx = fx - ix, tz = fz - iz, tl = fl - il;
  let v = 0;
  for (let c = 0; c < 8; c++) {
    const jx = ix + (c & 1), jz = iz + ((c >> 1) & 1), jl = il + ((c >> 2) & 1);
    const w = ((c & 1) ? tx : 1 - tx) * (((c >> 1) & 1) ? tz : 1 - tz) * (((c >> 2) & 1) ? tl : 1 - tl);
    v += w * field[(jl * nz + jz) * nx + jx];
  }
  return v;
}

// Parts that do not shade anything below a few centimetres (lawns, herbs,
// flowers) or are not leaves (ground litter) stay out of the medium.
const LOW_PARTS = /^(turf|blades|reeds|fronds|daisy|bell|litter)/;
const WOOD_PARTS = /^(wood|twigs)/;

// The build's input from the packed island (pack.js buildIslandCoreData).
// albedo: optional { data: Uint8Array rgba (sqrt-albedo, as groundColor
// stores it), size } read back from the baked ground; otherwise the
// terrain's vertex colours.
export function bounceInputsFromPacked(packed, { nx = 128, albedo = null, keys } = {}) {
  const g = packed.terrain.grid;
  const span = Math.max(g.spanX, g.spanZ);
  const cell = span / nx;
  const nz = nx;
  const tv = new Float32Array(packed.terrain.vertices.buffer, packed.terrain.vertices.byteOffset, packed.terrain.vertexCount * 9);
  const tu = new Uint32Array(packed.terrain.vertices.buffer, packed.terrain.vertices.byteOffset, packed.terrain.vertexCount * 9);
  const nv = g.segments + 1;
  const hgrid = new Float32Array(nv * nv);
  const cgrid = new Float32Array(nv * nv * 3);
  const f16 = (u) => {
    const s = u & 0x8000 ? -1 : 1, e = (u >> 10) & 0x1f, m = u & 0x3ff;
    return e === 0 ? s * m * 2 ** -24 : e === 31 ? 0 : s * (1 + m / 1024) * 2 ** (e - 15);
  };
  for (let v = 0; v < packed.terrain.vertexCount; v++) {
    const i = Math.round(((tv[v * 9] - g.x0) / g.spanX) * g.segments);
    const j = Math.round(((tv[v * 9 + 2] - g.z0) / g.spanZ) * g.segments);
    if (i < 0 || j < 0 || i >= nv || j >= nv) continue;
    hgrid[j * nv + i] = tv[v * 9 + 1];
    cgrid[(j * nv + i) * 3] = f16(tu[v * 9 + 5] & 0xffff);
    cgrid[(j * nv + i) * 3 + 1] = f16(tu[v * 9 + 5] >>> 16);
    cgrid[(j * nv + i) * 3 + 2] = f16(tu[v * 9 + 6] & 0xffff);
  }
  const ground = new Float32Array(nx * nz);
  const alb = new Float32Array(nx * nz * 3);
  for (let iz = 0; iz < nz; iz++) for (let ix = 0; ix < nx; ix++) {
    const x = (ix + 0.5) * cell, z = (iz + 0.5) * cell;
    const fi = Math.min(nv - 1.001, (x / g.spanX) * g.segments), fj = Math.min(nv - 1.001, (z / g.spanZ) * g.segments);
    const i = Math.floor(fi), j = Math.floor(fj), ti = fi - i, tj = fj - j;
    const at = (a, k) => a[k];
    const k00 = j * nv + i, k10 = k00 + 1, k01 = k00 + nv, k11 = k01 + 1;
    ground[iz * nx + ix] = (at(hgrid, k00) * (1 - ti) + at(hgrid, k10) * ti) * (1 - tj) + (at(hgrid, k01) * (1 - ti) + at(hgrid, k11) * ti) * tj;
    for (let c = 0; c < 3; c++) {
      if (albedo) {
        // Average the readback texels this column covers (sqrt-encoded).
        const s = albedo.size / nx;
        let sum = 0, n = 0;
        for (let b = 0; b < Math.max(1, s); b++) for (let a = 0; a < Math.max(1, s); a++) {
          const px = Math.min(albedo.size - 1, Math.floor(ix * s + a)), pz = Math.min(albedo.size - 1, Math.floor(iz * s + b));
          const q = albedo.data[(pz * albedo.size + px) * 4 + c] / 255;
          sum += q * q; n++;
        }
        alb[(iz * nx + ix) * 3 + c] = sum / n;
      } else {
        const col = (cgrid[k00 * 3 + c] * (1 - ti) + cgrid[k10 * 3 + c] * ti) * (1 - tj) + (cgrid[k01 * 3 + c] * (1 - ti) + cgrid[k11 * 3 + c] * ti) * tj;
        alb[(iz * nx + ix) * 3 + c] = Math.max(0, Math.min(1, col));
      }
    }
  }

  const cullF = new Float32Array(packed.instanceCull.buffer, packed.instanceCull.byteOffset, packed.totalInstCount * 6);
  const cullU = new Uint32Array(packed.instanceCull.buffer, packed.instanceCull.byteOffset, packed.totalInstCount * 6);
  const dataF = new Float32Array(packed.instanceData.buffer, packed.instanceData.byteOffset, packed.totalInstCount * 14);
  const kind = packed.setsMeta.map((s) => (s.isRock ? "rock" : s.matKind === 4 && !LOW_PARTS.test(s.name) ? "leaf" : s.matKind === 3 && WOOD_PARTS.test(s.name) ? "wood" : null));
  const unit = packed.setsMeta.map((s) => s.unitRadius ?? 1);
  const leaves = [], wood = [], rocks = [];
  for (let i = 0; i < packed.totalInstCount; i++) {
    const set = (cullU[i * 6 + 5] >>> 8) & 0xff;
    const k = kind[set];
    if (!k) continue;
    const x = cullF[i * 6], y = cullF[i * 6 + 1], z = cullF[i * 6 + 2], r = cullF[i * 6 + 3];
    if (k === "leaf") leaves.push(x, y, z, r, Math.PI * r * r * 0.6);
    else if (k === "wood") wood.push(x, y, z, Math.min(r, 0.6) * 0.35);
    else {
      const o = i * 14;
      const u = unit[set] * 0.85;
      const sxz = (Math.abs(dataF[o + 4]) + Math.abs(dataF[o + 6])) * 0.5 * u;
      rocks.push(dataF[o], dataF[o + 1], dataF[o + 2], sxz, Math.abs(dataF[o + 5]) * u, sxz);
    }
  }
  // The landmarks' leaves and limbs (the old milkwood's dome, props.js): each
  // triangle's area at its middle. Their walls and stones are not counted.
  if (packed.props?.vertices && packed.props.indices) {
    const pv = new Float32Array(packed.props.vertices.buffer, packed.props.vertices.byteOffset, packed.props.vertices.length);
    const pu = packed.props.vertices;
    const idx = packed.props.indices;
    const W = 6; // PROP_VERTEX_WORDS
    for (let t = 0; t + 2 < idx.length; t += 3) {
      const a = idx[t] * W, b = idx[t + 1] * W, c = idx[t + 2] * W;
      const mat = pu[a + 4] >>> 24;
      if (mat !== 8 && mat !== 9 && mat !== 5) continue; // foliage, lichen, bark
      const ux = pv[b] - pv[a], uy = pv[b + 1] - pv[a + 1], uz = pv[b + 2] - pv[a + 2];
      const vx = pv[c] - pv[a], vy = pv[c + 1] - pv[a + 1], vz = pv[c + 2] - pv[a + 2];
      const area = 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
      const x = (pv[a] + pv[b] + pv[c]) / 3, y = (pv[a + 1] + pv[b + 1] + pv[c + 1]) / 3, z = (pv[a + 2] + pv[b + 2] + pv[c + 2]) / 3;
      if (mat === 5) wood.push(x, y, z, Math.sqrt(area / 1.2));
      else leaves.push(x, y, z, 0.1, area);
    }
  }
  return {
    grid: { nx, nz, x0: g.x0, z0: g.z0, cell },
    ground, albedo: alb,
    leaves: Float32Array.from(leaves), wood: Float32Array.from(wood), rocks: Float32Array.from(rocks),
    keys: Float32Array.from(keys),
  };
}

// Sun keys in coast space from a lighting function (lighting.js
// evaluateLighting: sunWorld is Three world, coast is z mirrored).
export function bounceKeys(evaluate) {
  const out = [];
  for (const minutes of BOUNCE_KEY_MINUTES) {
    const s = evaluate({ minutes, weatherName: "clear" }).sunWorld;
    out.push(s[0], s[1], -s[2]);
  }
  return Float32Array.from(out);
}
