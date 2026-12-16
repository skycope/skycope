// Shared structs, constants, packing helpers, frustum & Hi-Z culling, and LOD
// math for the GPU-driven island core. Pure module: no @group/@binding here.

export const MAT_SKY: u32 = 0u;
export const MAT_TERRAIN: u32 = 1u;
export const MAT_ROCK: u32 = 2u;
export const MAT_BARK: u32 = 3u;
export const MAT_FOLIAGE: u32 = 4u;

export const FLAG_SWAY: u32 = 1u;
export const FLAG_PLIANT: u32 = 2u;
export const FLAG_TAPER: u32 = 4u;
export const FLAG_MASS: u32 = 8u;
export const FLAG_FOLIAGE: u32 = 16u;
export const FLAG_TRANSLUCENT: u32 = 32u;
export const FLAG_CUTOUT: u32 = 64u;
export const FLAG_ROCK: u32 = 128u;
export const FLAG_DOUBLE_SIDED: u32 = 256u;

export const GEO_FLAG_ROCK: u32 = 1u;
export const GEO_FLAG_CUTOUT: u32 = 2u;
export const GEO_FLAG_DOUBLE_SIDED: u32 = 4u;
export const GEO_FLAG_HIGH_TRI: u32 = 8u;

export const CULL_FRUSTUM: u32 = 1u;
export const CULL_LOD: u32 = 2u;
export const CULL_OCCLUSION: u32 = 4u;
export const CULL_WIND: u32 = 8u;
export const CULL_DITHER_SPLIT: u32 = 16u;
export const CULL_MOTION: u32 = 32u;

export const SHADE_SUN: u32 = 1u;
export const SHADE_SKY_SH: u32 = 2u;
export const SHADE_LEAF_TRANS: u32 = 4u;
export const SHADE_FOG: u32 = 8u;
export const SHADE_SHADOW: u32 = 16u;

export struct MotionState {
  windParams: vec4f,   // x: breezeStrength, y: breezeTime, z: gustTravel, w: windOn (0|1)
  windDir: vec4f,      // xy: breezeDir (coast xz)
  catPush: vec4f,      // xy: cat coast xz, z: reach (0.4), w: strength
  pushBounds: vec4f,   // xy: min xz, zw: max xz
  catTrail0: vec4f,
  catTrail1: vec4f,
  catTrail2: vec4f,
  wakeSource: vec4f,   // xyz: Three world wake source, w: core radius
  wakeFront: vec4f,    // x: radius, y: halfWidth, z: front strength, w: lingering
  wakeWave: vec4f,     // x: radius, y: halfWidth, z: tail, w: strength
  wakeEcho: vec4f,     // x: radius, y: halfWidth, z: strength, w: presence
}

export struct FrameUniforms {
  viewProj: mat4x4f,
  viewProjUnjittered: mat4x4f,
  prevViewProjUnjittered: mat4x4f,
  invViewProjUnjittered: mat4x4f,
  sunViewProj: mat4x4f,
  frustumPlanes: array<vec4f, 6>,
  skySH: array<vec4f, 9>,
  eyeCoast: vec4f,     // xyz: coast eye, w: lodScale
  viewport: vec4f,     // xy: width/height, zw: 1/width, 1/height
  hizInfo: vec4f,      // xy: hizW/hizH, z: maxMip, w: nearPlane
  jitter: vec4f,       // xy: curr NDC jitter, zw: prev NDC jitter
  sunDir: vec4f,       // xyz: Three world sun dir, w: fogDensity
  sunColor: vec4f,     // rgb: direct sun radiance, w: night
  canopyLight: vec4f,  // rgb: canopy fill light, w: toneAdapt
  hazeToward: vec4f,   // rgb: haze toward sun, w: rainWetness
  hazeAway: vec4f,     // rgb: haze away from sun, w: rainFilm
  skyZenith: vec4f,    // rgb: zenith linear HDR, w: shadowEnabled
  skyHorizon: vec4f,   // rgb: horizon linear HDR, w: referenceFocal
  shadowCenter: vec4f, // xyz: shadow anchor coast, w: shadowRadius
  switches: vec4u,     // x: cullFlags, y: shadeFlags, z: debugMode, w: frameIndex
  counts: vec4u,       // x: terrainChunks, y: rockInsts, z: plantChunks, w: drawSlots
  motionCurr: MotionState,
  motionPrev: MotionState,
}

// 36 bytes, scalar fields -> 4-byte alignment
export struct TerrainVertex {
  px: f32,
  py: f32,
  pz: f32,
  inland: f32,
  normOct: u32,
  colorRG: u32,
  colorB_shade: u32,
  mask0: u32,
  mask1: u32,
}

// 32 bytes
export struct TerrainChunk {
  minX: f32,
  minY: f32,
  minZ: f32,
  firstTri: u32,
  maxX: f32,
  maxY: f32,
  maxZ: f32,
  triCount: u32,
}

// 32 bytes
export struct MeshVertex {
  px: f32,
  py: f32,
  pz: f32,
  normOct: u32,
  colorRG: u32,
  colorB_flags: u32,
  uvOrProfile: u32,
  flutter: u32,
}

// 32 bytes
export struct GeoInfo {
  firstIndex: u32,
  indexCount: u32,
  baseVertex: u32,
  sliceStart: u32,
  sliceCap: u32,
  opaqueDrawIdx: u32,
  ditherDrawIdx: u32,
  flags: u32,
}

// 32 bytes
export struct SetInfo {
  firstLevel: u32,
  levelCount: u32,
  matKind: u32,
  flags: u32,
  flutter: f32,
  bent: f32,
  roughness: f32,
  rootedSheenInvUnit: u32, // low8: rooted, mid8: sheen, hi16: f16(1/unitRadius)
}

// 16 bytes
export struct SetLevel {
  px: f32,
  grow: f32,
  geoId: u32,
  extentRatio: f32,
}

// 48 bytes
export struct PlantChunk {
  minX: f32,
  minY: f32,
  minZ: f32,
  maxRadius: f32,
  maxX: f32,
  maxY: f32,
  maxZ: f32,
  maxHAbove: f32,
  firstInst: u32,
  instCount: u32,
  setId: u32,
  maxExtent: f32,
}

// 24 bytes
export struct InstanceCull {
  px: f32,
  py: f32,
  pz: f32,
  radius: f32,
  size: f32,
  packedMeta: u32, // 0..7: keptMask, 8..15: setId, 16..31: f16(hBase)
}

// 56 bytes
export struct InstanceData {
  px: f32,
  py: f32,
  pz: f32,
  anchorY: f32,
  sx: f32,
  sy: f32,
  sz: f32,
  qx_qy: u32,
  qz_qw: u32,
  colorRG: u32,
  colorB_shade: u32,
  taper_setId: u32,
  bendOct: u32,
  flags: u32,
}

// 12 bytes
export struct VisibleInstance {
  instAndLevel: u32, // 0..23: instanceId, 24..31: levelIdx
  fadePacked: u32,   // pack2x16unorm(vec2f(lodIn * lensFade, lodOut))
  cacheBase: u32,    // first entry of this row's deformed vertices, or CACHE_NONE
}

// Rows the deform cache does not hold (rocks, overflow) are deformed where
// they are used, as before.
export const CACHE_NONE: u32 = 0xFFFFFFFFu;

// One deformed vertex of a visible row: this frame's coast position and leaf
// flip, and last frame's position for motion vectors. Written once per frame
// by deform.wgsl, read by the visibility pass and the shading passes.
export struct CachedVertex {
  curr: vec4f, // xyz: coast position now, w: gust underside flip
  prev: vec4f, // xyz: coast position last frame
}

// The deform pass walks this list: one entry per visible cached row.
export struct CacheRow {
  visSlot: u32,
  cacheBase: u32,
}

// x: dispatch workgroups (rows / 64), y, z: 1, w: unused; then the vertex and
// row cursors the cull pass reserves from.
export struct DeformState {
  dispatchX: atomic<u32>,
  dispatchY: u32,
  dispatchZ: u32,
  pad: u32,
  vertCursor: atomic<u32>,
  rowCursor: atomic<u32>,
  vertCapacity: u32,
  rowCapacity: u32,
}

// The same words read without atomics (the deform pass binds them read-only,
// alongside their use as its indirect dispatch arguments).
export struct DeformCounts {
  dispatchX: u32,
  dispatchY: u32,
  dispatchZ: u32,
  pad: u32,
  vertCursor: u32,
  rowCursor: u32,
  vertCapacity: u32,
  rowCapacity: u32,
}

// Small static tables, read everywhere, kept in one uniform buffer so each
// stage stays within 8 storage buffers. Sizes match MAX_* in pack.js.
export struct SceneTables {
  geos: array<GeoInfo, 128>,
  sets: array<SetInfo, 64>,
  levels: array<SetLevel, 256>,
}

export fn geo_vertex_count(g: GeoInfo) -> u32 {
  return g.flags >> 16u;
}

// 16 bytes — matches WebGPU drawIndirect buffer layout
// Instanced rows are flattened into one long non-instanced draw: vertexCount
// grows by the geometry's index count per visible row and instanceCount
// stays 1, so vertices of neighbouring rows share SIMD groups.
export struct DrawIndirectArgs {
  vertexCount: atomic<u32>,
  instanceCount: atomic<u32>,
  firstVertex: u32,
  firstInstance: u32,
}

// 16 bytes — static metadata per draw slot
export struct DrawSlotMeta {
  vertexCount: u32,
  geoId: u32,
  sliceStart: u32,
  sliceEnd: u32,
}

// 32 bytes — per-bin dynamic uniform (aligned to 256 B slots in buffer)
export struct DrawBinUniform {
  geoId: u32,
  sliceBase: u32,
  sliceEnd: u32,
  isDither: u32,
  firstTri: u32,
  triCount: u32,
  indexCount: u32,
  pad: u32,
}

// 8 bytes — 64-instance workgroup block emitted by cull_chunks
export struct WorkBlock {
  startInst: u32,
  instCount: u32,
}

// Stat slot indices inside stats: array<atomic<u32>, 24>
export const STAT_CHUNKS_FRUSTUM: u32 = 0u;
export const STAT_CHUNKS_HIZ: u32 = 1u;
export const STAT_INST_FRUSTUM: u32 = 2u;
export const STAT_INST_LOD: u32 = 3u;
export const STAT_INST_HIZ: u32 = 4u;
export const STAT_INST_OPAQUE: u32 = 5u;
export const STAT_INST_DITHER: u32 = 6u;
export const STAT_INST_CUTOUT: u32 = 7u;
export const STAT_TRIS_FRUSTUM: u32 = 8u;
export const STAT_TRIS_LOD: u32 = 9u;
export const STAT_TRIS_HIZ: u32 = 10u;
export const STAT_TRIS_OPAQUE: u32 = 11u;
export const STAT_TRIS_DITHER: u32 = 12u;
export const STAT_TRIS_CUTOUT: u32 = 13u;
export const STAT_TERRAIN_CHUNKS_VIS: u32 = 14u;
export const STAT_TERRAIN_TRIS_VIS: u32 = 15u;
export const STAT_ROCK_INST_VIS: u32 = 16u;
export const STAT_ROCK_TRIS_VIS: u32 = 17u;
export const STAT_CHUNK_HIZ_CULLED_INST: u32 = 18u;
export const STAT_CACHE_VERTS: u32 = 19u;
export const STAT_CACHE_ROWS: u32 = 20u;
export const STAT_CACHE_OVERFLOW_ROWS: u32 = 21u;

export fn oct_decode(packed: u32) -> vec3f {
  let f = unpack2x16snorm(packed);
  var n = vec3f(f.x, f.y, 1.0 - abs(f.x) - abs(f.y));
  let t = max(-n.z, 0.0);
  n.x += select(t, -t, n.x >= 0.0);
  n.y += select(t, -t, n.y >= 0.0);
  return normalize(n);
}

export fn unpack_quat(qx_qy: u32, qz_qw: u32) -> vec4f {
  let a = unpack2x16snorm(qx_qy);
  let b = unpack2x16snorm(qz_qw);
  let q = vec4f(a.x, a.y, b.x, b.y);
  return q * inverseSqrt(max(dot(q, q), 1e-12));
}

export fn quat_rotate(q: vec4f, v: vec3f) -> vec3f {
  let t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}

export fn set_inv_unit_radius(s: SetInfo) -> f32 {
  return unpack2x16float(s.rootedSheenInvUnit).y;
}

export fn set_rooted(s: SetInfo) -> f32 {
  return f32(s.rootedSheenInvUnit & 255u) / 255.0;
}

export fn set_sheen(s: SetInfo) -> f32 {
  return f32((s.rootedSheenInvUnit >> 8u) & 255u) / 255.0;
}

// Conservative storm-safe displacement bound (metres) for a swaying plant.
// Strictly encloses WIND_GLSL + PLIANT + flutter + PUSH_GLSL + wake bow + MASS shear.
export fn wind_margin(s: SetInfo, hMax: f32, effRadius: f32, motion: MotionState, cullFlags: u32) -> f32 {
  if ((s.flags & FLAG_SWAY) == 0u) {
    return 0.0;
  }
  let windOn = motion.windParams.w > 0.5 && (cullFlags & CULL_WIND) != 0u;
  let bStr = select(0.0, motion.windParams.x, windOn);
  // In WIND_GLSL: |lean| <= 0.12 + 0.02 * h, |bob| <= 0.10 (both soft-capped by tanh).
  let isActive = select(0.0, 1.0, bStr > 0.001);
  let leanMax = (0.12 + 0.02 * hMax + 0.10) * isActive;
  // Pliant grass/fronds/reeds rotate length h (fades out above h = 2.6 m).
  let pliantMax = select(0.0, min(hMax, 2.6) * isActive, (s.flags & FLAG_PLIANT) != 0u);
  // Per-leaf flutter: leafAmp = flutter * (0.2 + bStr), leafFlutter.y <= 2.0, scaled by maxScale.
  let invUnit = set_inv_unit_radius(s);
  let flutterMax = s.flutter * (0.2 + bStr) * 2.0 * effRadius * invUnit * isActive;
  // MASS crown shear: transformed.y *= 1 + crown * 0.36 -> up to 0.36 * effRadius.
  let massMax = select(0.0, effRadius * 0.4, (s.flags & FLAG_MASS) != 0u);
  // Cat push (max ~0.25 m for low foliage) + wake bow (max ~0.12 m when active).
  let pushMax = select(0.0, 0.25, (s.flags & FLAG_FOLIAGE) != 0u && hMax < 2.0 && motion.catPush.w > 0.001);
  let wakeMax = select(0.0, 0.12, (motion.wakeFront.z + motion.wakeEcho.w) > 0.0);
  return leanMax + pliantMax + flutterMax + massMax + pushMax + wakeMax + 0.05;
}

export fn frustum_sphere_visible(planes: array<vec4f, 6>, center: vec3f, radius: f32) -> bool {
  for (var i = 0u; i < 6u; i++) {
    let p = planes[i];
    if (dot(p.xyz, center) + p.w < -radius) {
      return false;
    }
  }
  return true;
}

export fn frustum_aabb_visible(planes: array<vec4f, 6>, bmin: vec3f, bmax: vec3f) -> bool {
  for (var i = 0u; i < 6u; i++) {
    let p = planes[i];
    let v = vec3f(
      select(bmin.x, bmax.x, p.x >= 0.0),
      select(bmin.y, bmax.y, p.y >= 0.0),
      select(bmin.z, bmax.z, p.z >= 0.0),
    );
    if (dot(p.xyz, v) + p.w < 0.0) {
      return false;
    }
  }
  return true;
}

// Conservative Reverse-Z Hi-Z occlusion test against a coast-space AABB [bmin, bmax].
export fn hiz_occluded(
  hizTex: texture_2d<f32>,
  vp: mat4x4f,
  hizInfo: vec4f,
  bmin: vec3f,
  bmax: vec3f,
) -> bool {
  var uMin = 1.0;
  var vMin = 1.0;
  var uMax = 0.0;
  var vMax = 0.0;
  var maxZ = 0.0;
  let nearPlane = hizInfo.w;

  for (var i = 0u; i < 8u; i++) {
    let p = vec3f(
      select(bmin.x, bmax.x, (i & 1u) != 0u),
      select(bmin.y, bmax.y, (i & 2u) != 0u),
      select(bmin.z, bmax.z, (i & 4u) != 0u),
    );
    let clip = vp * vec4f(p, 1.0);
    if (clip.w <= nearPlane) {
      return false;
    }
    let invW = 1.0 / clip.w;
    let u = clip.x * invW * 0.5 + 0.5;
    let v = 0.5 - clip.y * invW * 0.5;
    uMin = min(uMin, u);
    vMin = min(vMin, v);
    uMax = max(uMax, u);
    vMax = max(vMax, v);
    maxZ = max(maxZ, clip.z * invW);
  }

  uMin = clamp(uMin, 0.0, 1.0);
  vMin = clamp(vMin, 0.0, 1.0);
  uMax = clamp(uMax, 0.0, 1.0);
  vMax = clamp(vMax, 0.0, 1.0);
  if (uMax <= uMin || vMax <= vMin) {
    return false;
  }

  let maxMip = i32(hizInfo.z);
  let spanX = (uMax - uMin) * hizInfo.x;
  let spanY = (vMax - vMin) * hizInfo.y;
  var mip = clamp(i32(ceil(log2(max(max(spanX, spanY), 1.0)))), 0, maxMip);

  var dims = textureDimensions(hizTex, mip);
  var x0 = clamp(i32(floor(uMin * f32(dims.x))), 0, i32(dims.x) - 1);
  var x1 = clamp(i32(floor(uMax * f32(dims.x))), 0, i32(dims.x) - 1);
  var y0 = clamp(i32(floor(vMin * f32(dims.y))), 0, i32(dims.y) - 1);
  var y1 = clamp(i32(floor(vMax * f32(dims.y))), 0, i32(dims.y) - 1);
  if ((x1 - x0 > 1 || y1 - y0 > 1) && mip < maxMip) {
    mip += 1;
    dims = textureDimensions(hizTex, mip);
    x0 = clamp(i32(floor(uMin * f32(dims.x))), 0, i32(dims.x) - 1);
    x1 = clamp(i32(floor(uMax * f32(dims.x))), 0, i32(dims.x) - 1);
    y0 = clamp(i32(floor(vMin * f32(dims.y))), 0, i32(dims.y) - 1);
    y1 = clamp(i32(floor(vMax * f32(dims.y))), 0, i32(dims.y) - 1);
  }

  let d00 = textureLoad(hizTex, vec2i(x0, y0), mip).r;
  let d10 = textureLoad(hizTex, vec2i(x1, y0), mip).r;
  let d01 = textureLoad(hizTex, vec2i(x0, y1), mip).r;
  let d11 = textureLoad(hizTex, vec2i(x1, y1), mip).r;
  let hizMin = min(min(d00, d10), min(d01, d11));

  return maxZ < hizMin - 1e-5;
}

// Exact match to src/instance-lod.js: levelStart & fadeWidth.
export fn lod_level_start(pxThreshold: f32, size: f32, lodScale: f32, refFocal: f32) -> f32 {
  if (pxThreshold <= 0.0) {
    return 0.0;
  }
  return (2.0 * size * refFocal * lodScale) / pxThreshold;
}

export fn lod_fade_width(start: f32) -> f32 {
  return max(1.0, start * 0.125);
}

// 4x4 ordered Bayer threshold (0..1), exact match to LOD_BAYER_GLSL in instance-lod.js.
export fn lod_bayer(fragCoord: vec2f) -> f32 {
  let q = vec2u(u32(fragCoord.x) & 3u, u32(fragCoord.y) & 3u);
  let idx = q.x + q.y * 4u;
  var m = array<f32, 16>(
    0.0, 8.0, 2.0, 10.0,
    12.0, 4.0, 14.0, 6.0,
    3.0, 11.0, 1.0, 9.0,
    15.0, 7.0, 13.0, 5.0
  );
  return (m[idx] + 0.5) / 16.0;
}

// Visibility buffer ID packing (32-bit r32uint):
//   0                                    : Sky
//   bit 31 == 1                          : Terrain (bits 0..30 = global terrain triId)
//   bit 31 == 0, bit 30 == 1             : High-tri / rock (bits 0..11 = triId, bits 12..29 = visSlot)
//   bit 31 == 0, bit 30 == 0, vis != 0   : Plant (bits 0..8 = triId, bits 9..29 = visSlot + 1)
export fn encode_vis_terrain(triId: u32) -> u32 {
  return 0x80000000u | (triId & 0x7FFFFFFFu);
}

export fn encode_vis_high_tri(visSlot: u32, triId: u32) -> u32 {
  return 0x40000000u | ((visSlot & 0x3FFFFu) << 12u) | (triId & 0xFFFu);
}

export fn encode_vis_plant(visSlot: u32, triId: u32) -> u32 {
  return (((visSlot + 1u) & 0x1FFFFFu) << 9u) | (triId & 0x1FFu);
}
