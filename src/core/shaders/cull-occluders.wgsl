// Phase 1 compute cull: frustum-culls terrain chunks and frustum+LOD culls all
// rocks. Fully opaque rocks go into Phase 1 (populating the Hi-Z depth pyramid
// alongside terrain); rocks currently inside a cross-fade band go to Phase 2
// dither bins so they never punch holes in the Hi-Z occluder depth buffer.
import {
  FrameUniforms, SceneTables, CachedVertex, CacheRow, DeformState, CACHE_NONE, geo_vertex_count, TerrainChunk, InstanceCull, SetInfo, SetLevel, GeoInfo,
  VisibleInstance, DrawIndirectArgs,
  CULL_FRUSTUM, CULL_LOD, CULL_DITHER_SPLIT,
  STAT_TERRAIN_CHUNKS_VIS, STAT_TERRAIN_TRIS_VIS,
  STAT_INST_FRUSTUM, STAT_INST_LOD, STAT_INST_HIZ,
  STAT_INST_OPAQUE, STAT_INST_DITHER,
  STAT_TRIS_FRUSTUM, STAT_TRIS_LOD, STAT_TRIS_HIZ,
  STAT_TRIS_OPAQUE, STAT_TRIS_DITHER,
  STAT_ROCK_INST_VIS, STAT_ROCK_TRIS_VIS,
  frustum_aabb_visible, frustum_sphere_visible, lod_level_start, lod_fade_width
} from "./common.wgsl";

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var<storage, read> terrainChunks: array<TerrainChunk>;
@group(0) @binding(2) var<storage, read> instances: array<InstanceCull>;
@group(0) @binding(3) var<uniform> tables: SceneTables;
@group(0) @binding(6) var<storage, read_write> drawIndirect: array<DrawIndirectArgs>;
@group(0) @binding(7) var<storage, read_write> visible: array<VisibleInstance>;
@group(0) @binding(8) var<storage, read_write> stats: array<atomic<u32>, 24>;

@compute @workgroup_size(64)
fn cs_cull_occluders(@builtin(global_invocation_id) gid: vec3u) {
  let idx = gid.x;
  let terrainCount = frame.counts.x;
  let rockCount = frame.counts.y;
  let cullFlags = frame.switches.x;
  let doFrustum = (cullFlags & CULL_FRUSTUM) != 0u;
  let doLod = (cullFlags & CULL_LOD) != 0u;
  let doSplit = (cullFlags & CULL_DITHER_SPLIT) != 0u;

  // First range: terrain chunks [0 .. terrainCount).
  if (idx < terrainCount) {
    let ch = terrainChunks[idx];
    let vis = !doFrustum || frustum_aabb_visible(
      frame.frustumPlanes,
      vec3f(ch.minX, ch.minY, ch.minZ),
      vec3f(ch.maxX, ch.maxY, ch.maxZ),
    );
    if (vis) {
      atomicStore(&drawIndirect[idx].instanceCount, 1u);
      atomicAdd(&stats[STAT_TERRAIN_CHUNKS_VIS], 1u);
      atomicAdd(&stats[STAT_TERRAIN_TRIS_VIS], ch.triCount);
    }
    return;
  }

  // Second range: rocks [0 .. rockCount) mapped from gid.x - terrainCount.
  let instId = idx - terrainCount;
  if (instId >= rockCount) {
    return;
  }

  let inst = instances[instId];
  let keptMask = inst.packedMeta & 0xFFu;
  let setId = (inst.packedMeta >> 8u) & 0xFFu;
  let setInfo = tables.sets[setId];
  let pos = vec3f(inst.px, inst.py, inst.pz);

  // Conservative rock radius (rocks do not sway in wind).
  let lvl0 = tables.levels[setInfo.firstLevel];
  let lod0Tris = select(0u, tables.geos[lvl0.geoId].indexCount / 3u, lvl0.geoId != 0xFFFFFFFFu);

  if (doFrustum && !frustum_sphere_visible(frame.frustumPlanes, pos, inst.radius * 1.05)) {
    return;
  }
  atomicAdd(&stats[STAT_INST_FRUSTUM], 1u);
  atomicAdd(&stats[STAT_TRIS_FRUSTUM], lod0Tris);

  let d = distance(pos, frame.eyeCoast.xyz);
  let dEdge = d - inst.radius;
  let lodScale = frame.eyeCoast.w;
  let refFocal = frame.skyHorizon.w;

  for (var l = 0u; l < setInfo.levelCount; l++) {
    if ((keptMask & (1u << l)) == 0u) {
      continue;
    }
    if (!doLod && l > 0u) {
      break;
    }
    let lvl = tables.levels[setInfo.firstLevel + l];
    if (lvl.geoId == 0xFFFFFFFFu) {
      continue;
    }

    var lodIn = 1.0;
    var lodOut = 0.0;
    if (doLod) {
      if (l > 0u) {
        let start = lod_level_start(lvl.px, inst.size, lodScale, refFocal);
        let inW = lod_fade_width(start);
        lodIn = clamp((dEdge - (start - inW)) / max(inW, 1e-3), 0.0, 1.0);
      }
      if (l + 1u < setInfo.levelCount) {
        let nextLvl = tables.levels[setInfo.firstLevel + l + 1u];
        let nextStart = lod_level_start(nextLvl.px, inst.size, lodScale, refFocal);
        let outW = lod_fade_width(nextStart);
        lodOut = clamp((dEdge - (nextStart - outW)) / max(outW, 1e-3), 0.0, 1.0);
      }
    }
    if (lodIn <= lodOut) {
      continue;
    }

    let geo = tables.geos[lvl.geoId];
    let tris = geo.indexCount / 3u;
    atomicAdd(&stats[STAT_INST_LOD], 1u);
    atomicAdd(&stats[STAT_TRIS_LOD], tris);
    atomicAdd(&stats[STAT_INST_HIZ], 1u);
    atomicAdd(&stats[STAT_TRIS_HIZ], tris);
    atomicAdd(&stats[STAT_ROCK_INST_VIS], 1u);
    atomicAdd(&stats[STAT_ROCK_TRIS_VIS], tris);

    let fading = (lodIn < 0.9999) || (lodOut > 0.0001);
    let useDither = fading || !doSplit;
    if (!useDither) {
      let slot = atomicAdd(&drawIndirect[geo.opaqueDrawIdx].vertexCount, geo.indexCount) / geo.indexCount;
      visible[geo.sliceStart + slot] = VisibleInstance(
        (instId & 0xFFFFFFu) | ((l & 0xFFu) << 24u),
        pack2x16unorm(vec2f(1.0, 0.0)),
        CACHE_NONE,
      );
      atomicAdd(&stats[STAT_INST_OPAQUE], 1u);
      atomicAdd(&stats[STAT_TRIS_OPAQUE], tris);
    } else {
      let slot = atomicAdd(&drawIndirect[geo.ditherDrawIdx].vertexCount, geo.indexCount) / geo.indexCount;
      visible[geo.sliceStart + geo.sliceCap - 1u - slot] = VisibleInstance(
        (instId & 0xFFFFFFu) | ((l & 0xFFu) << 24u),
        pack2x16unorm(vec2f(lodIn, lodOut)),
        CACHE_NONE,
      );
      atomicAdd(&stats[STAT_INST_DITHER], 1u);
      atomicAdd(&stats[STAT_TRIS_DITHER], tris);
    }
  }
}
