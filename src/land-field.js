import { MATERIAL_LINEAR } from "./material-palette.js";
import { terrainHeight, shoreDistance, ISLAND } from "./terrain.js";

// The island as the sea sees it in reflection: a 256² height field over a
// 200 m square round the island (coast metres), holding the top of the land
// (terrain, or the foliage above it) and that top's albedo. The water pass
// ray-marches reflected rays through it, so trees, dunes and the beach
// mirror in the water near the shore; the sky pass alone knows nothing of
// the land. Built once from the same seeded shoots the mesh layer draws.
// Texels hold (height in metres, −1 at sea; tint 0 sand … 1 leaf; albedo
// luminance; horizontal distance to the nearest land, metres). The last
// lets a ray over open water leap to the shore in one read.
// Keep LAND_FIELD, SAND_TINT and LEAF_TINT in step with ocean.wgsl.
export const LAND_FIELD = { size: 256, span: 200, x0: ISLAND.x - 100, z0: ISLAND.z - 100 };
// How far out (m) the field keeps the beach's own slope under the water.
// Two texels at least, so the bilinear waterline never meets the −1 m sea.
export const SHELF = 1.5;

// Shared linear material reflectances; lighting is evaluated by the water pass.
const { sand: SAND, wetSand: WET_SAND, dune: DUNE, moss: MOSS } = MATERIAL_LINEAR;
// grade: the forest floor at measured reflectance (dry leaf litter over
// sandy soil ~11%, organic topsoil ~6.5%, red/blue ~2), shared by the
// ground mesh (forest.js), its grounding drift and this field.
export const FLOOR_LINEAR = Object.freeze({ litter: [0.147, 0.102, 0.068], humus: [0.087, 0.061, 0.045] });
const LITTER = FLOOR_LINEAR.litter;

// Albedo is stored as luminance and a tint between two chromaticities (each
// normalised to unit luminance), which covers sand, litter, moss and leaves.
const LUMA = [0.2126, 0.7152, 0.0722];
const luma = (c) => c[0] * LUMA[0] + c[1] * LUMA[1] + c[2] * LUMA[2];
export const SAND_TINT = [1.125, 0.992, 0.714];
export const LEAF_TINT = [0.56, 1.21, 0.31];
const TINT_AXIS = SAND_TINT.map((v, i) => LEAF_TINT[i] - v);
const TINT_NORM = TINT_AXIS.reduce((a, v) => a + v * v, 0);
export function tintOf(rgb) {
  const l = Math.max(luma(rgb), 1e-5);
  let t = 0;
  for (let i = 0; i < 3; i++) t += (rgb[i] / l - SAND_TINT[i]) * TINT_AXIS[i];
  return [Math.min(1, Math.max(0, t / TINT_NORM)), l];
}
function encode(data, k, rgb) {
  const [t, l] = tintOf(rgb);
  data[k + 1] = t;
  data[k + 2] = l;
}

const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const lerp3 = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

// `shoots`: the foliage clusters (and other leafy parts), each with
// position, scale, colour and sky occlusion. Returns RGBA float data:
// height in metres (−1 at sea), then albedo.
export function landFieldData(shoots) {
  const { size, span, x0, z0 } = LAND_FIELD;
  const cell = span / size;
  const data = new Float32Array(size * size * 4);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = x0 + (i + 0.5) * cell;
      const z = z0 + (j + 0.5) * cell;
      const inland = shoreDistance(x, z);
      const k = (j * size + i) * 4;
      // The beach runs on under the water at its own slope for a metre and
      // a half (to 0.22 m deep), so the field's waterline is the terrain's,
      // interpolated, wherever the sea stands within that. It was a flat
      // 0 m shelf to 0.3 m out and then a 1 m cliff on the texel grid
      // (0.78 m): sea points under that shelf mirrored the beach at full
      // cover, in steps along the texels, right where the ground fades
      // into the sea (feedback 2026-12-16-shore-edge.png).
      if (inland < -SHELF) {
        data[k] = -1;
        continue;
      }
      let colour = lerp3(WET_SAND, SAND, smooth(-0.2, 2, inland));
      colour = lerp3(colour, DUNE, smooth(2.5, 6.5, inland) * 0.7);
      colour = lerp3(colour, LITTER, smooth(5.5, 11, inland));
      colour = lerp3(colour, MOSS, smooth(9, 17, inland) * 0.6);
      data[k] = terrainHeight(x, z);
      encode(data, k, colour);
    }
  }
  // Splat each shoot as a small dome: the crown's outer surface is what a
  // reflected ray meets. Store material albedo: receiver lighting and sky
  // visibility belong to the water shader, not this reflectance field.
  for (const s of shoots) {
    const [tint, lum] = s.color ? tintOf([s.color.r, s.color.g, s.color.b]) : [1, 0.06];
    splatDome(data, s.position.x, s.position.z, s.position.y + s.scale.y * 0.35,
      Math.max(cell * 0.75, Math.max(s.scale.x, s.scale.z) * 0.55), tint, lum);
  }
  landFieldDistance(data);
  return data;
}

// A crown as a low dome (height top at the middle, half its radius lower
// at the rim), kept wherever it stands above what is there.
function splatDome(data, x, z, top, r, tint, lum) {
  const { size, span, x0, z0 } = LAND_FIELD;
  const cell = span / size;
  const ci = (x - x0) / cell - 0.5;
  const cj = (z - z0) / cell - 0.5;
  const reach = Math.ceil(r / cell);
  for (let dj = -reach; dj <= reach; dj++) {
    for (let di = -reach; di <= reach; di++) {
      const i = Math.round(ci) + di;
      const j = Math.round(cj) + dj;
      if (i < 0 || j < 0 || i >= size || j >= size) continue;
      const dx = (i - ci) * cell;
      const dz = (j - cj) * cell;
      const d2 = (dx * dx + dz * dz) / (r * r);
      if (d2 >= 1) continue;
      const h = top - r * 0.5 * d2;
      const k = (j * size + i) * 4;
      if (h <= data[k]) continue;
      data[k] = h;
      data[k + 1] = tint;
      data[k + 2] = lum;
    }
  }
}

// The fourth channel: horizontal distance to the nearest land texel, in
// metres (two-pass chamfer, 1 and √2 steps, capped at 60).
function landFieldDistance(data) {
  const { size, span } = LAND_FIELD;
  const cell = span / size;
  const far = 1e6;
  const d = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) d[i] = data[i * 4] > -0.5 ? 0 : far;
  const pass = (j0, j1, dj, i0, i1, di) => {
    for (let j = j0; j !== j1; j += dj)
      for (let i = i0; i !== i1; i += di) {
        const k = j * size + i;
        let v = d[k];
        const pi = i - di;
        const pj = j - dj;
        if (pi >= 0 && pi < size) v = Math.min(v, d[k - di] + 1);
        if (pj >= 0 && pj < size) {
          v = Math.min(v, d[k - dj * size] + 1);
          if (pi >= 0 && pi < size) v = Math.min(v, d[k - dj * size - di] + Math.SQRT2);
          const ni = i + di;
          if (ni >= 0 && ni < size) v = Math.min(v, d[k - dj * size + di] + Math.SQRT2);
        }
        d[k] = v;
      }
  };
  pass(0, size, 1, 0, size, 1);
  pass(size - 1, -1, -1, size - 1, -1, -1);
  for (let i = 0; i < size * size; i++) data[i * 4 + 3] = Math.min(d[i] * cell, 60);
}

// Weathered granite, linear: the mean of the boulders' own colours
// (rocks.js, HSL 0.08–0.10, 6% saturation, 27–39% lightness).
export const GRANITE_LINEAR = [0.105, 0.095, 0.083];

// Boulders, landmark tops and shrubs raised into the field: `domes` are the
// walker's (forest.js rockSurfaces, places), each a height grid of its
// mesh's top. The sea then mirrors a boulder like the hill, whole and from
// any distance, instead of only the few metres round its waterline the
// rock lists reach (a tall boulder's top mirrors 10–15 m in front of it
// seen from a swimmer). Each texel takes the highest of four points across
// it. Rebuilds the distance channel: a rock standing in the sea is land.
export function addLandFieldDomes(data, domes, { shrubs = [], colour = GRANITE_LINEAR, leaf = MATERIAL_LINEAR.leaf } = {}) {
  const { size, span, x0, z0 } = LAND_FIELD;
  const cell = span / size;
  // Shrub crowns (the walker's canopies that are not trees: the fynbos
  // over the hill). Without them the hillside mirrored as bare litter,
  // brown where the land layer shows green.
  const [leafTint, leafLum] = tintOf(leaf);
  for (const c of shrubs) splatDome(data, c.x, c.z, c.y + c.r * 0.7, Math.max(cell * 0.75, c.r), leafTint, leafLum);
  const [tint, lum] = tintOf(colour);
  for (const d of domes) {
    if (!d.heights || !d.nx) continue;
    const x1 = d.x0 + (d.nx - 1) * d.cell, z1 = d.z0 + (d.nz - 1) * d.cell;
    const i0 = Math.max(0, Math.floor((d.x0 - x0) / cell)), i1 = Math.min(size - 1, Math.floor((x1 - x0) / cell));
    const j0 = Math.max(0, Math.floor((d.z0 - z0) / cell)), j1 = Math.min(size - 1, Math.floor((z1 - z0) / cell));
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        let top = -Infinity;
        for (const [u, v] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
          const gi = Math.round((x0 + (i + u) * cell - d.x0) / d.cell);
          const gj = Math.round((z0 + (j + v) * cell - d.z0) / d.cell);
          if (gi < 0 || gj < 0 || gi >= d.nx || gj >= d.nz) continue;
          top = Math.max(top, d.heights[gj * d.nx + gi]);
        }
        const k = (j * size + i) * 4;
        if (!(top > data[k] + 0.02)) continue;
        data[k] = Math.min(top, 22.5);
        data[k + 1] = tint;
        data[k + 2] = lum;
      }
  }
  landFieldDistance(data);
  return data;
}

// Coarser levels for the texture's mip chain: the tallest thing in each
// cell (so a ray above it can cross the whole cell in one step), the
// nearest land, and mean tint and albedo. Returns [level 1, 2, 3].
export function landFieldLevels(data, levels = 3) {
  const out = [];
  let src = data;
  let size = LAND_FIELD.size;
  for (let l = 0; l < levels; l++) {
    const half = size / 2;
    const dst = new Float32Array(half * half * 4);
    for (let j = 0; j < half; j++)
      for (let i = 0; i < half; i++) {
        const o = (j * half + i) * 4;
        let top = -Infinity;
        let near = Infinity;
        let tint = 0;
        let lum = 0;
        for (const [di, dj] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
          const k = ((j * 2 + dj) * size + i * 2 + di) * 4;
          top = Math.max(top, src[k]);
          near = Math.min(near, src[k + 3]);
          tint += src[k + 1] * src[k + 2] / 4;
          lum += src[k + 2] / 4;
        }
        dst[o] = top;
        dst[o + 1] = lum > 1e-8 ? tint / lum : 0;
        dst[o + 2] = lum;
        dst[o + 3] = near;
      }
    out.push(dst);
    src = dst;
    size = half;
  }
  return out;
}
