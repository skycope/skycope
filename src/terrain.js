// Shared world layout in metres: x right, y up, z toward the horizon from the
// home view. The land is an island: a closed shore curve whose radius varies
// around the centre. One signed shore distance drives terrain height, wave
// refraction, foam and vegetation, so they always agree.
// The ocean shader repeats these formulas: change and test both together.
export const ISLAND = { x: 58, z: 70 };

export function shoreRadius(theta) {
  return (
    62 +
    14 * Math.sin(2 * theta + 0.8) +
    7 * Math.sin(3 * theta + 2.1) +
    3.5 * Math.sin(7 * theta + 4.5)
  );
}

// Positive inland, negative out at sea.
export function shoreDistance(x, z) {
  const dx = x - ISLAND.x;
  const dz = z - ISLAND.z;
  const r = Math.sqrt(dx * dx + dz * dz) || 0.001;
  return shoreRadius(Math.atan2(dz, dx)) - r;
}

// Position a point a given distance inland from the shore at angle theta.
export function islandPoint(theta, inland) {
  const r = Math.max(0, shoreRadius(theta) - inland);
  return {
    x: ISLAND.x + Math.cos(theta) * r,
    z: ISLAND.z + Math.sin(theta) * r,
  };
}

export function terrainHeight(x, z) {
  const inland = shoreDistance(x, z);
  if (inland <= 0) return inland * 0.15;
  const beach = Math.min(inland, 5) * 0.075;
  const rise = smoothstep(4, 28, inland);
  const hills =
    4 + noise2(x * 0.033, z * 0.026) * 9 + noise2(x * 0.08, z * 0.07) * 1.2;
  // Broad hummocks and shallow scours have real silhouette and paw contact.
  // Keep the swash/beach slope unchanged; the 0.5 m mesh resolves these
  // metre-scale features, and groundHeight samples the same triangles.
  const relief = smoothstep(5, 10, inland) * (
    (noise2(x * 0.48, z * 0.43) - 0.5) * 0.25 +
    (noise2(x * 0.21 + 17, z * 0.3 - 4) - 0.5) * 0.16
  );
  return beach + rise * hills + relief;
}

export function noise2(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smoothstep(0, 1, x - ix);
  const fy = smoothstep(0, 1, y - iy);
  const a = hash(ix, iy) * (1 - fx) + hash(ix + 1, iy) * fx;
  const b = hash(ix, iy + 1) * (1 - fx) + hash(ix + 1, iy + 1) * fx;
  return a * (1 - fy) + b * fy;
}

function hash(x, y) {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

export function smoothstep(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// The ground mesh (forest.js) samples terrainHeight on this grid. Anything
// that stands on the ground (the cat, its paw prints) uses groundHeight: the
// mesh's own piecewise-linear surface, so feet neither float nor sink.
export const GROUND = { size: 190, segments: 380 };

export function groundHeight(x, z) {
  const cell = GROUND.size / GROUND.segments;
  const u = (x - ISLAND.x + GROUND.size / 2) / cell;
  const v = (z - ISLAND.z + GROUND.size / 2) / cell;
  const i = Math.floor(u);
  const j = Math.floor(v);
  const fu = u - i;
  const fv = v - j;
  const x0 = ISLAND.x - GROUND.size / 2 + i * cell;
  const z0 = ISLAND.z - GROUND.size / 2 + j * cell;
  // PlaneGeometry splits each cell along the (0,1)-(1,0) diagonal.
  const h01 = vertexHeight(i, j + 1, x0, z0 + cell);
  const h10 = vertexHeight(i + 1, j, x0 + cell, z0);
  if (fu + fv <= 1) {
    const h00 = vertexHeight(i, j, x0, z0);
    return h00 + fu * (h10 - h00) + fv * (h01 - h00);
  }
  const h11 = vertexHeight(i + 1, j + 1, x0 + cell, z0 + cell);
  return h11 + (1 - fu) * (h01 - h11) + (1 - fv) * (h10 - h11);
}

// perf: the ground mesh's vertex heights, computed once each on first use
// (groundHeight runs many times a frame: the cat, the camera, every animal
// and critter). The same terrainHeight at the same vertex, so the same
// value; off the grid it is computed every time.
const VERTICES = GROUND.segments + 1;
let vertexCache = null;
function vertexHeight(i, j, x, z) {
  if (i < 0 || j < 0 || i >= VERTICES || j >= VERTICES) return terrainHeight(x, z);
  vertexCache ??= new Float64Array(VERTICES * VERTICES).fill(NaN);
  const k = j * VERTICES + i;
  let h = vertexCache[k];
  if (h !== h) {
    // One position per vertex, however the cell that asks rounds it.
    const cell = GROUND.size / GROUND.segments;
    h = vertexCache[k] = terrainHeight(ISLAND.x - GROUND.size / 2 + i * cell, ISLAND.z - GROUND.size / 2 + j * cell);
  }
  return h;
}

// perf: an upper bound on groundHeight near (x, z): the highest mesh vertex
// of the 4 x 4-cell block (2 m) holding the point, each block worked out on
// first use. groundHeight interpolates within one cell's triangle, whose
// vertices all lie in that block, so it never exceeds this (to rounding).
// Off the mesh: Infinity (no bound).
const CEIL_BLOCK = 4;
const CEIL_BLOCKS = Math.ceil(GROUND.segments / CEIL_BLOCK);
let ceilCache = null;
export function groundCeiling(x, z) {
  const cell = GROUND.size / GROUND.segments;
  const i = Math.floor((x - ISLAND.x + GROUND.size / 2) / cell);
  const j = Math.floor((z - ISLAND.z + GROUND.size / 2) / cell);
  if (!(i >= 0 && j >= 0 && i < GROUND.segments && j < GROUND.segments)) return Infinity;
  const bi = (i / CEIL_BLOCK) | 0, bj = (j / CEIL_BLOCK) | 0;
  ceilCache ??= new Float64Array(CEIL_BLOCKS * CEIL_BLOCKS).fill(NaN);
  const k = bj * CEIL_BLOCKS + bi;
  let h = ceilCache[k];
  if (h !== h) {
    h = -Infinity;
    const x0 = ISLAND.x - GROUND.size / 2, z0 = ISLAND.z - GROUND.size / 2;
    for (let vj = bj * CEIL_BLOCK; vj <= Math.min(VERTICES - 1, bj * CEIL_BLOCK + CEIL_BLOCK); vj++)
      for (let vi = bi * CEIL_BLOCK; vi <= Math.min(VERTICES - 1, bi * CEIL_BLOCK + CEIL_BLOCK); vi++)
        h = Math.max(h, vertexHeight(vi, vj, x0 + vi * cell, z0 + vj * cell));
    ceilCache[k] = h;
  }
  return h;
}

// Shared by the walker, the lantern and the procedural layout. Keep the
// first camera sweep clear even when a seed puts an outcrop on this beach.
export const HOME_THETA = Math.atan2(-ISLAND.z, 6 - ISLAND.x);
export const HOME_START = {
  ...islandPoint(HOME_THETA, 3.2),
  heading: HOME_THETA + Math.PI / 2 + 0.35,
};
