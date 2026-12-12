// Vegetation level of detail by instance (forest.js addInstances). No
// three.js here, so it is tested on its own (tests/instance-lod.test.js).
//
// Each set of instances (shoots, tufts, fronds, rocks...) has levels, nearest
// first: `{ start, grow }`, where `start` is how far (metres, from the eye to
// the instance's nearest extent) the level begins and `grow` scales the
// instance to cover the same area with fewer, larger parts. An instance can
// be left out of a level (`kept` bit clear), so far levels keep a subset.
//
// Ground chunks still group instances for culling and draw calls, but the
// level is chosen per instance, by its own distance.
//
// Levels dissolve on complementary pixels over a band before each
// boundary. The vertex shader evaluates coverage from the live eye, so
// packing can run ahead by the distance the eye may move before repacking.

// The fade band before a level's start: a tenth of the distance, 1–4 m.
// (Both levels are drawn across it: wider costs triangles.)
export function fadeWidth(start) {
  return Math.min(4, Math.max(1, start * 0.1));
}

// The margin every level's window is packed with: more than the eye may
// move before a per-instance chunk is re-packed (packUrgency, 60% of it).
// Instances in the margins are drawn at nothing: a wider one costs vertices,
// a narrower one re-packs more often.
export function packMargin(near) {
  return 0.45 + 0.02 * near;
}

// The level an instance this far away draws at (the finest one it is
// fully in). `bias` (≤ 1) pulls every level in (the render budget's knob,
// quality.js lodBias).
export function levelAt(distance, levels, bias = 1) {
  let level = 0;
  for (let i = 1; i < levels.length; i++) {
    if (distance >= levels[i].start * bias) level = i;
    else break;
  }
  return level;
}

// One chunk's instances, as flat arrays. `fields` are the per-instance
// attributes to copy ({ name, size, data }); the one named "matrix" (16
// floats, column-major) is scaled by each level's `grow`.
export function createLodChunk({ positions, radii, kept, fields, levels }) {
  const count = radii.length;
  let maxRadius = 0;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) {
    maxRadius = Math.max(maxRadius, radii[i]);
    for (let a = 0; a < 3; a++) {
      min[a] = Math.min(min[a], positions[i * 3 + a]);
      max[a] = Math.max(max[a], positions[i * 3 + a]);
    }
  }
  const capacity = levels.map((_, level) => {
    let n = 0;
    for (let i = 0; i < count; i++) if (kept[i] & (1 << level)) n++;
    return n;
  });
  return {
    count, positions, radii, kept, fields, levels, capacity, maxRadius, min, max,
    // Half-open ranges of rows that actually changed in each live buffer.
    dirtyFrom: new Uint32Array(levels.length), dirtyTo: new Uint32Array(levels.length),
    // What is packed: never (-2), a whole-chunk level (≥ 0) or per instance
    // (-1), from which eye and bias.
    state: -2, eye: [0, 0, 0], bias: 1,
  };
}

// Nearest and farthest the chunk's instances can be (their extents
// included), into `out` (no allocation: it runs per chunk per frame).
const RANGE = [0, 0];
export function chunkRange(chunk, eye, out = RANGE) {
  let near = 0, far = 0;
  for (let a = 0; a < 3; a++) {
    const lo = chunk.min[a] - chunk.maxRadius, hi = chunk.max[a] + chunk.maxRadius;
    const d = eye[a] < lo ? lo - eye[a] : eye[a] > hi ? eye[a] - hi : 0;
    near += d * d;
    const f = Math.max(Math.abs(eye[a] - chunk.min[a]), Math.abs(eye[a] - chunk.max[a]));
    far += f * f;
  }
  out[0] = Math.sqrt(near);
  out[1] = Math.sqrt(far);
  return out;
}

// The level the whole chunk draws at when every instance is well inside
// it (in no fade band, by more than the eye can move before the chunk is
// checked again), else -1 (choose per instance).
export function chunkLevel(chunk, eye, bias = 1) {
  const range = chunkRange(chunk, eye);
  const near = range[0], far = range[1];
  const levels = chunk.levels;
  const level = levelAt(near, levels, bias);
  const m = packMargin(near);
  if (level > 0 && near < levels[level].start * bias + m) return -1;
  const next = levels[level + 1];
  if (!next) return level;
  const boundary = next.start * bias;
  return far < boundary - fadeWidth(boundary) - m ? level : -1;
}

// The whole-chunk level for the eye and, if given, a second eye (the
// shadow pass's, held through a sliced refresh): -1 unless both agree.
function wholeLevel(chunk, eye, bias, eye2) {
  const level = chunkLevel(chunk, eye, bias);
  if (level < 0 || !eye2) return level;
  return chunkLevel(chunk, eye2, bias) === level ? level : -1;
}

// How urgently the chunk needs packing again for this eye and bias: 0 not
// due; from 0.6, the share of its packing margin the eye has used up (at 1
// an instance could be drawn at a level it was not packed into). One never
// packed is 1, and so is a whole chunk that has come within its margin of a
// band (a fast eye may already be past the margin). A bias step is 0.7: until packed,
// the chunk keeps the old boundaries, which is still a consistent picture.
// `eye2`: a second eye the packing must also serve (see packChunk). A
// chunk not re-packed while it is held already serves it: it was packed
// within its margin of where the eye was when the hold began.
export function packUrgency(chunk, eye, bias, eye2 = null, lead = 0) {
  if (chunk.state === -2) return 1;
  if (chunk.bias !== bias) return 0.7;
  const level = wholeLevel(chunk, eye, bias, eye2);
  if (level >= 0) return level !== chunk.state ? 1 : 0;
  if (chunk.state !== -1) return 1;
  // Per instance: again once the eye has moved part of the margin the
  // windows were packed with.
  const m = chunk.margin;
  const dx = eye[0] - chunk.eye[0], dy = eye[1] - chunk.eye[1], dz = eye[2] - chunk.eye[2];
  // (`lead`: how far the eye moved last frame, so a fast eye is packed a
  // frame before it would outrun the margin, not a frame after.)
  const used = (Math.sqrt(dx * dx + dy * dy + dz * dz) + lead) / m;
  return used > 0.6 ? used : 0;
}

// Does the chunk need packing again for this eye and bias?
export function packDue(chunk, eye, bias, eye2 = null) {
  return packUrgency(chunk, eye, bias, eye2) > 0;
}

// Writes each level's instances into `outputs[level]` (an object of
// Float32Arrays by field name, plus `fade`, 4 per instance) and returns how
// many each level draws (`chunk.counts`, reused).
//
// `fade` per instance, in centre distance from the eye: the band over which
// it grows in (start, width: negative grows from nothing, positive from 90%),
// and the band over which it shrinks away (end, width; end 0: never). A mesh
// without the attribute reads (0, 0, 0, 1): full size.
//
// `eye2`, if given, is a second eye whose levels must be packed too: the
// shadow pass's eye, held fixed through a sliced shadow refresh, so every
// instance the shadow map needs stays in the same level's mesh (so in the
// same slice) from the first slice to the last, whatever the camera does.
export function packChunk(chunk, eye, bias = 1, eye2 = null) {
  const { count, positions, radii, kept, fields, levels } = chunk;
  const outputs = chunk.outputs;
  const whole = wholeLevel(chunk, eye, bias, eye2);
  const L = levels.length;
  const counts = (chunk.counts ??= new Array(L));
  counts.fill(0);
  const range = chunkRange(chunk, eye);
  let near = range[0], far = range[1];
  if (eye2) {
    chunkRange(chunk, eye2);
    near = Math.min(near, range[0]);
    far = Math.max(far, range[1]);
  }
  const m = chunk.margin = packMargin(near);
  const { dirtyFrom, dirtyTo } = chunk;
  dirtyFrom.fill(count);
  dirtyTo.fill(0);
  // Per level: its window (instance distance, margin included), its band
  // edges and growth, and where each field goes. (It runs for thousands of
  // instances a frame: no per-instance lookups by name.)
  const plan = (chunk.plan ??= makePlan(chunk));
  const { from, to, inAt, inWidth, outAt, outWidth, rows } = plan;
  let first = L, last = -1;
  for (let l = 0; l < L; l++) {
    const start = levels[l].start * bias, width = fadeWidth(start);
    from[l] = l > 0 ? start - width - m : -Infinity;
    inAt[l] = l > 0 ? start - width : 0;
    inWidth[l] = l > 0 ? width : 0;
    if (l + 1 < L) {
      const next = levels[l + 1].start * bias;
      to[l] = next + m;
      outAt[l] = next;
      outWidth[l] = fadeWidth(next);
    } else {
      to[l] = Infinity;
      outAt[l] = 0;
      outWidth[l] = 1;
    }
    if (whole >= 0) { from[l] = l === whole ? -Infinity : Infinity; to[l] = l === whole ? Infinity : -Infinity; }
    // The bounds include all possible instance distances, even through
    // a held shadow refresh. Distant chunks often have no survivors.
    if (chunk.capacity[l] && near <= to[l] && far >= from[l]) {
      first = Math.min(first, l);
      last = l;
    }
  }
  const { matrixData, otherData, otherSize, otherOut } = plan;
  const F = otherData.length;
  const e2 = !!eye2 && whole < 0;
  // A bias change moves the fade windows even when membership is unchanged.
  // Invalidate dormant slots too, since they can be reused after a turn.
  if (chunk.bias !== bias) for (const row of rows) row.fill(0);
  const end = first <= last ? count : 0;
  for (let i = 0; i < end; i++) {
    let d = 0, d2 = 0;
    if (whole < 0) {
      const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
      d = Math.sqrt((x - eye[0]) ** 2 + (y - eye[1]) ** 2 + (z - eye[2]) ** 2) - radii[i];
      if (e2) d2 = Math.sqrt((x - eye2[0]) ** 2 + (y - eye2[1]) ** 2 + (z - eye2[2]) ** 2) - radii[i];
    }
    const keep = kept[i], r = radii[i];
    for (let level = first; level <= last; level++) {
      // Its window: from the start of the band into it to the end of the
      // band out of it, with the margin (for either eye).
      if (!(keep & (1 << level))) continue;
      if ((d < from[level] || d > to[level]) && (!e2 || d2 < from[level] || d2 > to[level])) continue;
      const out = outputs[level];
      const k = counts[level]++;
      // Static instance data. The source row uniquely identifies the
      // output for a given bias, even when two shoots share a position.
      if (rows[level][k] === i + 1) continue;
      rows[level][k] = i + 1;
      if (k < dirtyFrom[level]) dirtyFrom[level] = k;
      dirtyTo[level] = k + 1;
      if (matrixData) {
        const g = levels[level].grow, t = out.matrix, s = i * 16, o = k * 16;
        t[o] = matrixData[s] * g; t[o + 1] = matrixData[s + 1] * g; t[o + 2] = matrixData[s + 2] * g; t[o + 3] = matrixData[s + 3];
        t[o + 4] = matrixData[s + 4] * g; t[o + 5] = matrixData[s + 5] * g; t[o + 6] = matrixData[s + 6] * g; t[o + 7] = matrixData[s + 7];
        t[o + 8] = matrixData[s + 8] * g; t[o + 9] = matrixData[s + 9] * g; t[o + 10] = matrixData[s + 10] * g; t[o + 11] = matrixData[s + 11];
        t[o + 12] = matrixData[s + 12]; t[o + 13] = matrixData[s + 13]; t[o + 14] = matrixData[s + 14]; t[o + 15] = matrixData[s + 15];
      }
      const targets = otherOut[level];
      for (let f = 0; f < F; f++) {
        const size = otherSize[f], data = otherData[f], target = targets[f];
        for (let c = 0; c < size; c++) target[k * size + c] = data[i * size + c];
      }
      const fade = out.fade;
      if (level > 0) {
        // In over the band before this level's start: from 90% where the
        // finer level drew it too, from nothing where it did not.
        fade[k * 4] = inAt[level] + r;
        fade[k * 4 + 1] = keep & (1 << (level - 1)) ? inWidth[level] : -inWidth[level];
      } else {
        fade[k * 4] = 0;
        fade[k * 4 + 1] = 0;
      }
      fade[k * 4 + 2] = level + 1 < L ? outAt[level] + r : 0;
      fade[k * 4 + 3] = outWidth[level];
    }
  }
  chunk.state = whole;
  chunk.eye[0] = eye[0];
  chunk.eye[1] = eye[1];
  chunk.eye[2] = eye[2];
  chunk.bias = bias;
  return counts;
}

// What packChunk needs per chunk that does not change: scratch per level,
// and each field's source and per-level target, the matrix apart.
function makePlan(chunk) {
  const L = chunk.levels.length;
  const others = chunk.fields.filter((f) => f.name !== "matrix");
  return {
    rows: chunk.capacity.map(n => chunk.count < 65536 ? new Uint16Array(n) : new Uint32Array(n)),
    from: new Float64Array(L), to: new Float64Array(L),
    inAt: new Float64Array(L), inWidth: new Float64Array(L), outAt: new Float64Array(L), outWidth: new Float64Array(L),
    matrixData: chunk.fields.find((f) => f.name === "matrix")?.data ?? null,
    otherData: others.map((f) => f.data),
    otherSize: others.map((f) => f.size),
    otherOut: chunk.outputs.map((out) => out && others.map((f) => out[f.name])),
  };
}

// The cover window an instance is drawn with at centre distance `d`
// (mirrors LOD_FADE_GLSL in forest.js): [in, out]. A pixel is drawn where
// its screen-door threshold (LOD_BAYER_GLSL) is below `in` and at or above
// `out`. Nothing ever changes size or shape: the owner saw plants and grass
// visibly morph as the camera came closer when levels cross-faded by scale.
// Over a band the finer level's `out` and the coarser level's `in` ramp
// together, so at every pixel exactly one of the two is drawn.
export function fadeWindow(fade, d) {
  const ramp = (t) => Math.min(1, Math.max(0, t));
  const tin = fade[1] === 0 ? 1 : ramp((d - fade[0]) / Math.max(Math.abs(fade[1]), 1e-3));
  const tout = fade[2] > 0 ? ramp((d - (fade[2] - fade[3])) / Math.max(fade[3], 1e-3)) : 0;
  return [tin, tout];
}

// The share of an instance's pixels drawn at `d` (used by tests).
export function fadeScale(fade, d) {
  const [tin, tout] = fadeWindow(fade, d);
  return Math.max(0, tin - tout);
}

// A 4×4 ordered (Bayer) threshold per screen pixel, 0–1, stable on screen.
export const LOD_BAYER_GLSL = /* glsl */ `
float lodBayer( vec2 frag ) {
  ivec2 q = ivec2( mod( frag, 4.0 ) );
  const float m[16] = float[16]( 0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0 );
  return ( m[ q.x + q.y * 4 ] + 0.5 ) / 16.0;
}
`;

// The bias the packer follows toward the render budget's: in small steps a
// few frames apart, so a budget change moves every boundary by a few
// percent at a time (each step a slight shift inside the fade bands)
// instead of moving them all at once.
export function easeBias(current, target) {
  if (current === undefined || Math.abs(target - current) <= 0.02) return target;
  return current + Math.sign(target - current) * 0.02;
}
