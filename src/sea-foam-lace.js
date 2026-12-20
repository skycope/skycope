// Procedural seamless tileable Voronoi foam-lace texture with coverage-preserving
// mip chain (256x256 rgba8unorm, 9 mips, ~341 KiB VRAM).
// Replaces per-pixel 3x3 Voronoi (18 hashes + 9 sqrts) + 7 3D cloudNoise reads
// with 2 mipmapped 2D texture reads across OPEN, COAST, ROCK, and WAKE shaders.
//
// Channels:
//   R: normalized Voronoi cell-wall distance clamp((d2 - d1) / 0.7, 0, 1)
//      (mips 1..3 use coverage-preserving blend 0.65*avg + 0.35*min so thin
//      foam strands keep their weight until analytical mean coverage takes over)
//   G: per-cell random seed in [0, 1] (varies strand thickness & closes cells)
//   B: seamless multi-octave clump/warp noise in [0, 1]
//   A: seamless high-frequency fray/tear noise in [0, 1]

export const FOAM_LACE_SIZE = 256;
export const FOAM_LACE_CELLS = 16; // 16x16 periodic Voronoi cells = 16 texels/cell

function hash2(ix, iy) {
  let x = (ix * 0.1031) % 1; if (x < 0) x += 1;
  let y = (iy * 0.1030) % 1; if (y < 0) y += 1;
  let z = (ix * 0.0973) % 1; if (z < 0) z += 1;
  const d = x * (y + 33.33) + y * (z + 33.33) + z * (x + 33.33);
  x += d; y += d; z += d;
  const hx = ((x + y) * z) % 1;
  const hy = ((x + z) * y) % 1;
  return [hx < 0 ? hx + 1 : hx, hy < 0 ? hy + 1 : hy];
}

function tileNoise(u, v, period, seedOff) {
  const px = u * period;
  const py = v * period;
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const fx = px - ix;
  const fy = py - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const wrap = (k) => ((k % period) + period) % period;
  const x0 = wrap(ix), x1 = wrap(ix + 1);
  const y0 = wrap(iy), y1 = wrap(iy + 1);
  const a = hash2(x0 + seedOff, y0 + seedOff * 1.7)[0];
  const b = hash2(x1 + seedOff, y0 + seedOff * 1.7)[0];
  const c = hash2(x0 + seedOff, y1 + seedOff * 1.7)[0];
  const d = hash2(x1 + seedOff, y1 + seedOff * 1.7)[0];
  return (a * (1 - ux) + b * ux) * (1 - uy) + (c * (1 - ux) + d * ux) * uy;
}

// Generate base + all mip levels in pure JS (CPU ~5 ms once at startup).
export function createFoamLaceMips(size = FOAM_LACE_SIZE, cells = FOAM_LACE_CELLS) {
  const siteX = new Float32Array(cells * cells);
  const siteY = new Float32Array(cells * cells);
  const siteSeed = new Float32Array(cells * cells);
  for (let cy = 0; cy < cells; cy++) {
    for (let cx = 0; cx < cells; cx++) {
      const [hx, hy] = hash2(cx + 13, cy + 37);
      const idx = cy * cells + cx;
      siteX[idx] = cx + 0.2 + hx * 0.6;
      siteY[idx] = cy + 0.2 + hy * 0.6;
      siteSeed[idx] = hx;
    }
  }

  const base = new Uint8Array(size * size * 4);
  const invSize = 1 / size;
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) * invSize;
    const qy = v * cells;
    const by = Math.floor(qy);
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) * invSize;
      const qx = u * cells;
      const bx = Math.floor(qx);

      let nearest = 8.0;
      let second = 8.0;
      let seed = 0.0;
      for (let dj = -1; dj <= 1; dj++) {
        const cy = by + dj;
        const wy = ((cy % cells) + cells) % cells;
        const shiftY = cy - wy;
        for (let di = -1; di <= 1; di++) {
          const cx = bx + di;
          const wx = ((cx % cells) + cells) % cells;
          const shiftX = cx - wx;
          const sIdx = wy * cells + wx;
          const dx = siteX[sIdx] + shiftX - qx;
          const dy = siteY[sIdx] + shiftY - qy;
          const d2 = dx * dx + dy * dy;
          if (d2 < nearest) {
            second = nearest;
            nearest = d2;
            seed = siteSeed[sIdx];
          } else if (d2 < second) {
            second = d2;
          }
        }
      }
      const gap = Math.sqrt(second) - Math.sqrt(nearest);
      const gapNorm = Math.max(0, Math.min(1, gap / 0.7));

      // Seamless clump / warp field (B) and fine fray / tear field (A).
      const clump = tileNoise(u, v, 4, 11) * 0.55
        + tileNoise(u, v, 8, 29) * 0.30
        + tileNoise(u, v, 16, 53) * 0.15;
      const fray = tileNoise(u, v, 32, 71) * 0.55
        + tileNoise(u, v, 64, 107) * 0.45;

      const o = (y * size + x) * 4;
      base[o + 0] = Math.round(gapNorm * 255);
      base[o + 1] = Math.round(Math.max(0, Math.min(1, seed)) * 255);
      base[o + 2] = Math.round(Math.max(0, Math.min(1, clump)) * 255);
      base[o + 3] = Math.round(Math.max(0, Math.min(1, fray)) * 255);
    }
  }

  const mips = [{ width: size, height: size, data: base }];
  let prev = base;
  let w = size;
  let h = size;
  let level = 1;
  while (w > 1 || h > 1) {
    const nw = Math.max(1, w >> 1);
    const nh = Math.max(1, h >> 1);
    const next = new Uint8Array(nw * nh * 4);
    // Preserve thin Voronoi walls across mips 1..3 so mid-range foam lace
    // retains its coverage without thinning out before analytical mean fade.
    const minWeight = level <= 3 ? 0.35 : 0.0;
    for (let y = 0; y < nh; y++) {
      const y0 = y * 2;
      const y1 = Math.min(h - 1, y0 + 1);
      for (let x = 0; x < nw; x++) {
        const x0 = x * 2;
        const x1 = Math.min(w - 1, x0 + 1);
        const o00 = (y0 * w + x0) * 4;
        const o10 = (y0 * w + x1) * 4;
        const o01 = (y1 * w + x0) * 4;
        const o11 = (y1 * w + x1) * 4;
        const d = (y * nw + x) * 4;
        const rAvg = (prev[o00] + prev[o10] + prev[o01] + prev[o11]) * 0.25;
        const rMin = Math.min(prev[o00], prev[o10], prev[o01], prev[o11]);
        next[d + 0] = Math.round(rAvg * (1 - minWeight) + rMin * minWeight);
        next[d + 1] = Math.round((prev[o00 + 1] + prev[o10 + 1] + prev[o01 + 1] + prev[o11 + 1]) * 0.25);
        next[d + 2] = Math.round((prev[o00 + 2] + prev[o10 + 2] + prev[o01 + 2] + prev[o11 + 2]) * 0.25);
        next[d + 3] = Math.round((prev[o00 + 3] + prev[o10 + 3] + prev[o01 + 3] + prev[o11 + 3]) * 0.25);
      }
    }
    mips.push({ width: nw, height: nh, data: next });
    prev = next;
    w = nw;
    h = nh;
    level++;
  }
  return mips;
}

export function createFoamLaceTexture(device, size = FOAM_LACE_SIZE) {
  const mips = createFoamLaceMips(size, FOAM_LACE_CELLS);
  const texture = device.createTexture({
    label: "skycope-sea-foam-lace",
    size: [size, size],
    mipLevelCount: mips.length,
    format: "rgba8unorm",
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  let bytes = 0;
  for (let i = 0; i < mips.length; i++) {
    const m = mips[i];
    device.queue.writeTexture(
      { texture, mipLevel: i },
      m.data,
      { bytesPerRow: m.width * 4 },
      [m.width, m.height],
    );
    bytes += m.data.byteLength;
  }
  return { texture, view: texture.createView(), size, mipLevelCount: mips.length, bytes };
}
