import {
  FrameUniforms, SceneTables, TerrainChunk, InstanceCull, DrawSlotMeta,
  CULL_LOD, FLAG_CAST_SHADOW, frustum_aabb_visible, frustum_sphere_visible,
  lod_level_start, lod_fade_width, wind_margin, shadow_grow, GEO_FLAG_CAPPED
} from "./common.wgsl";

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var<storage, read> terrain: array<TerrainChunk>;
@group(0) @binding(2) var<storage, read> instances: array<InstanceCull>;
@group(0) @binding(3) var<uniform> tables: SceneTables;
@group(0) @binding(4) var<storage, read_write> counts: array<atomic<u32>>;
@group(0) @binding(5) var<storage, read_write> rows: array<u32>;
@group(0) @binding(6) var<storage, read> slots: array<DrawSlotMeta>;
@group(0) @binding(7) var<storage, read_write> draws: array<vec4u>;

@compute @workgroup_size(64)
fn cs_cull_shadow(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i < frame.counts.x) {
    let ch = terrain[i];
    if (frustum_aabb_visible(frame.frustumPlanes,
        vec3f(ch.minX, ch.minY, ch.minZ), vec3f(ch.maxX, ch.maxY, ch.maxZ))) {
      atomicStore(&counts[i], ch.triCount);
    }
    return;
  }
  let id = i - frame.counts.x;
  if (id >= arrayLength(&instances)) { return; }
  let inst = instances[id];
  let setInfo = tables.sets[(inst.packedMeta >> 8u) & 255u];
  if ((setInfo.flags & FLAG_CAST_SHADOW) == 0u) { return; }

  // Choose the stronger of the eye's two levels. Keep a lone fading
  // level until it disappears, even when the next level thins this row.
  let p = vec3f(inst.px, inst.py, inst.pz);
  let edge = distance(p, frame.eyeCoast.xyz) - inst.radius;
  var level = 0u;
  if ((frame.switches.x & CULL_LOD) != 0u) {
    var best = 0.0;
    var fadeIn = 1.0;
    for (var l = 0u; l < setInfo.levelCount; l++) {
      var fadeOut = 0.0;
      if (l + 1u < setInfo.levelCount) {
        let next = tables.levels[setInfo.firstLevel + l + 1u];
        let start = lod_level_start(next.px, inst.size, frame.eyeCoast.w, frame.skyHorizon.w);
        let width = lod_fade_width(start);
        fadeOut = saturate((edge - (start - width)) / width);
      }
      if ((inst.packedMeta & (1u << l)) != 0u && fadeIn - fadeOut > best) {
        level = l;
        best = fadeIn - fadeOut;
      }
      if (fadeOut == 0.0) { break; }
      fadeIn = fadeOut;
    }
    if (best == 0.0) { return; }
  }
  var lvl = tables.levels[setInfo.firstLevel + level];
  // A capped near-only level casts with the next level's shape.
  if (lvl.geoId != 0xffffffffu && (tables.geos[lvl.geoId].flags & GEO_FLAG_CAPPED) != 0u && level + 1u < setInfo.levelCount) {
    level += 1u;
    lvl = tables.levels[setInfo.firstLevel + level];
  }
  if (lvl.geoId == 0xffffffffu || (inst.packedMeta & (1u << level)) == 0u) { return; }
  let r = inst.radius * lvl.extentRatio * shadow_grow(setInfo.flags);
  let h = unpack2x16float(inst.packedMeta).y + r;
  let pad = wind_margin(setInfo, h, r, frame.motionCurr, frame.switches.x);
  if (!frustum_sphere_visible(frame.frustumPlanes, p, r + pad)) { return; }
  let geo = tables.geos[lvl.geoId];
  let slot = atomicAdd(&counts[geo.opaqueDrawIdx], 1u);
  rows[geo.sliceStart + slot] = id | (level << 24u);
}

// Bundle zero draws everything. Split every run by row (terrain by
// triangle) so even a single very heavy geometry spans all slices.
@compute @workgroup_size(64)
fn cs_split_shadow(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  let stride = frame.counts.w;
  if (i >= stride) { return; }
  let n = atomicLoad(&counts[i]);
  let step = select(slots[i].vertexCount, 3u, i < frame.counts.x);
  draws[i] = vec4u(n * step, 1u, i << 24u, 0u); // slot in the top 8 bits
  let slices = arrayLength(&draws) / stride - 1u;
  // Half shares for the first (culling) and last (two-map PCF) frames.
  let shares = 2u * (slices - 1u);
  var first = 0u;
  for (var s = 1u; s <= slices; s++) {
    let weight = min(2u * s - 1u, shares);
    let end = (n * weight + i % shares) / shares;
    draws[s * stride + i] = vec4u((end - first) * step, 1u, (i << 24u) | (first * step), 0u);
    first = end;
  }
}
