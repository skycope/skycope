// Phase 2b compute cull (dispatched indirectly by cull-chunks):
// Evaluates per-instance frustum, exact instance-lod screen-size LOD + cross-fade
// windows, lens fade, and Hi-Z occlusion with storm-safe wind bounds, routing
// surviving instances into zero-discard opaque bins (front of slice) or
// active-fade dither / cutout bins (back of slice) with zero overflow possible.
import {
  FrameUniforms, SceneTables, CachedVertex, CacheRow, DeformState, CACHE_NONE, geo_vertex_count, WorkBlock, InstanceCull, SetInfo, SetLevel, GeoInfo,
  VisibleInstance, DrawIndirectArgs,
  FLAG_FOLIAGE, FLAG_CUTOUT,
  CULL_FRUSTUM, CULL_LOD, CULL_OCCLUSION, CULL_DITHER_SPLIT,
  STAT_INST_FRUSTUM, STAT_INST_LOD, STAT_INST_HIZ,
  STAT_INST_OPAQUE, STAT_INST_DITHER, STAT_INST_CUTOUT,
  STAT_TRIS_FRUSTUM, STAT_TRIS_LOD, STAT_TRIS_HIZ,
  STAT_TRIS_OPAQUE, STAT_TRIS_DITHER, STAT_TRIS_CUTOUT,
  STAT_CACHE_VERTS, STAT_CACHE_ROWS, STAT_CACHE_OVERFLOW_ROWS,
  wind_margin, frustum_sphere_visible, hiz_occluded, lod_level_start, lod_fade_width
} from "./common.wgsl";

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var<storage, read> workBlocks: array<WorkBlock>;
@group(0) @binding(2) var<storage, read> instances: array<InstanceCull>;
@group(0) @binding(3) var<uniform> tables: SceneTables;
@group(0) @binding(4) var<storage, read_write> deform: DeformState;
@group(0) @binding(5) var<storage, read_write> cacheRows: array<CacheRow>;
@group(0) @binding(6) var hizTex: texture_2d<f32>;
@group(0) @binding(7) var<storage, read_write> drawIndirect: array<DrawIndirectArgs>;
@group(0) @binding(8) var<storage, read_write> visible: array<VisibleInstance>;
@group(0) @binding(9) var<storage, read_write> stats: array<atomic<u32>, 24>;

// Workgroup-local stat accumulators cut global atomic contention 64x.
// Indices 0..11 map directly to STAT_INST_FRUSTUM (2) .. STAT_TRIS_CUTOUT (13).
var<workgroup> wgStats: array<atomic<u32>, 12>;

// Deform-cache reservation: each workgroup sums its rows' unique vertices,
// reserves them with one global atomic, and hands each row its range.
var<workgroup> wgVerts: atomic<u32>;
var<workgroup> wgRows: atomic<u32>;
var<workgroup> wgVertBase: u32;
var<workgroup> wgRowBase: u32;

@compute @workgroup_size(64)
fn cs_cull_instances(
  @builtin(workgroup_id) wgid: vec3u,
  @builtin(local_invocation_id) lid: vec3u,
) {
  if (lid.x < 12u) {
    atomicStore(&wgStats[lid.x], 0u);
  }
  if (lid.x == 0u) {
    atomicStore(&wgVerts, 0u);
    atomicStore(&wgRows, 0u);
  }
  workgroupBarrier();

  let block = workBlocks[wgid.x];
  var alive = lid.x < block.instCount;

  var instId = 0u;
  var inst: InstanceCull;
  var keptMask = 0u;
  var setId = 0u;
  var hBase = 0.0;
  var setInfo: SetInfo;
  var pos = vec3f(0.0);

  if (alive) {
    instId = block.startInst + lid.x;
    inst = instances[instId];
    keptMask = inst.packedMeta & 0xFFu;
    if (keptMask == 0u) {
      alive = false;
    } else {
      setId = (inst.packedMeta >> 8u) & 0xFFu;
      hBase = unpack2x16float(inst.packedMeta).y;
      setInfo = tables.sets[setId];
      pos = vec3f(inst.px, inst.py, inst.pz);
    }
  }

  let cullFlags = frame.switches.x;
  let doFrustum = (cullFlags & CULL_FRUSTUM) != 0u;
  let doLod = (cullFlags & CULL_LOD) != 0u;
  let doOcc = (cullFlags & CULL_OCCLUSION) != 0u;
  let doSplit = (cullFlags & CULL_DITHER_SPLIT) != 0u;

  var d = 0.0;
  var lensFade = 1.0;

  if (alive) {
    var maxExtent = 1.0;
    for (var l = 0u; l < setInfo.levelCount; l++) {
      if ((keptMask & (1u << l)) != 0u) {
        let lvl = tables.levels[setInfo.firstLevel + l];
        if (lvl.geoId != 0xFFFFFFFFu) {
          maxExtent = max(maxExtent, lvl.extentRatio);
        }
      }
    }
    let maxEffR = inst.radius * maxExtent;
    let wMargin = wind_margin(setInfo, hBase + maxEffR, maxEffR, frame.motionCurr, cullFlags);
    let boundR = maxEffR + wMargin;

    if (doFrustum && !frustum_sphere_visible(frame.frustumPlanes, pos, boundR)) {
      alive = false;
    } else {
      let lvl0 = tables.levels[setInfo.firstLevel];
      let lod0Tris = select(0u, tables.geos[lvl0.geoId].indexCount / 3u, lvl0.geoId != 0xFFFFFFFFu);
      atomicAdd(&wgStats[STAT_INST_FRUSTUM - 2u], 1u);
      atomicAdd(&wgStats[STAT_TRIS_FRUSTUM - 2u], lod0Tris);
    }
  }

  if (alive) {
    d = distance(pos, frame.eyeCoast.xyz);
    if ((setInfo.flags & FLAG_FOLIAGE) != 0u) {
      let glint = fract(sin(dot(pos.xz, vec2f(12.9898, 78.233))) * 43758.5453);
      let lensNear = smoothstep(0.085, 0.32, d);
      lensFade = clamp((lensNear - glint * 0.8) * 5.0, 0.0, 1.0);
      if (lensFade <= 0.0) {
        alive = false;
      }
    }
  }

  var activeCount = 0u;
  var activeLevels = vec2u(0u, 0u);
  var activeIn = vec2f(0.0, 0.0);
  var activeOut = vec2f(0.0, 0.0);
  var activeMaxExtent = 0.0;
  var activeTris = 0u;

  if (alive) {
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
      let tris = tables.geos[lvl.geoId].indexCount / 3u;
      activeTris += tris;
      activeMaxExtent = max(activeMaxExtent, lvl.extentRatio);
      if (activeCount == 0u) {
        activeLevels.x = l;
        activeIn.x = lodIn;
        activeOut.x = lodOut;
      } else if (activeCount == 1u) {
        activeLevels.y = l;
        activeIn.y = lodIn;
        activeOut.y = lodOut;
      }
      activeCount += 1u;
    }

    if (activeCount == 0u) {
      alive = false;
    } else {
      atomicAdd(&wgStats[STAT_INST_LOD - 2u], activeCount);
      atomicAdd(&wgStats[STAT_TRIS_LOD - 2u], activeTris);
    }
  }

  if (alive && doOcc) {
    let actR = inst.radius * activeMaxExtent;
    let actMargin = wind_margin(setInfo, hBase + actR, actR, frame.motionCurr, cullFlags);
    let r = actR + actMargin;
    if (hiz_occluded(hizTex, frame.viewProjUnjittered, frame.hizInfo, pos - vec3f(r), pos + vec3f(r))) {
      alive = false;
    }
  }

  var emitN = 0u;
  var rowSlots = vec2u(0u);
  var rowInst = vec2u(0u);
  var rowFade = vec2u(0u);
  var rowVerts = vec2u(0u);
  var myVertOff = 0u;
  var myRowOff = 0u;
  if (alive) {
    atomicAdd(&wgStats[STAT_INST_HIZ - 2u], activeCount);
    atomicAdd(&wgStats[STAT_TRIS_HIZ - 2u], activeTris);

    let isCutout = (setInfo.flags & FLAG_CUTOUT) != 0u;
    emitN = min(activeCount, 2u);
    for (var k = 0u; k < emitN; k++) {
      let l = select(activeLevels.x, activeLevels.y, k == 1u);
      let lodIn = select(activeIn.x, activeIn.y, k == 1u);
      let lodOut = select(activeOut.x, activeOut.y, k == 1u);
      let lvl = tables.levels[setInfo.firstLevel + l];
      let geo = tables.geos[lvl.geoId];
      let tris = geo.indexCount / 3u;
      let hi = lodIn * lensFade;
      let fading = (hi < 0.9999) || (lodOut > 0.0001);
      var slot = 0u;

      if (isCutout) {
        slot = geo.sliceStart + atomicAdd(&drawIndirect[geo.opaqueDrawIdx].vertexCount, geo.indexCount) / geo.indexCount;
        atomicAdd(&wgStats[STAT_INST_CUTOUT - 2u], 1u);
        atomicAdd(&wgStats[STAT_TRIS_CUTOUT - 2u], tris);
      } else if (!fading && doSplit) {
        slot = geo.sliceStart + atomicAdd(&drawIndirect[geo.opaqueDrawIdx].vertexCount, geo.indexCount) / geo.indexCount;
        atomicAdd(&wgStats[STAT_INST_OPAQUE - 2u], 1u);
        atomicAdd(&wgStats[STAT_TRIS_OPAQUE - 2u], tris);
      } else {
        slot = geo.sliceStart + geo.sliceCap - 1u - atomicAdd(&drawIndirect[geo.ditherDrawIdx].vertexCount, geo.indexCount) / geo.indexCount;
        atomicAdd(&wgStats[STAT_INST_DITHER - 2u], 1u);
        atomicAdd(&wgStats[STAT_TRIS_DITHER - 2u], tris);
      }
      let nv = geo_vertex_count(geo);
      let instAndLevel = (instId & 0xFFFFFFu) | ((l & 0xFFu) << 24u);
      let fadePacked = pack2x16unorm(vec2f(hi, lodOut));
      if (k == 0u) {
        rowSlots.x = slot; rowInst.x = instAndLevel; rowFade.x = fadePacked; rowVerts.x = nv;
      } else {
        rowSlots.y = slot; rowInst.y = instAndLevel; rowFade.y = fadePacked; rowVerts.y = nv;
      }
    }
    myVertOff = atomicAdd(&wgVerts, rowVerts.x + rowVerts.y);
    myRowOff = atomicAdd(&wgRows, emitN);
  }

  workgroupBarrier();
  if (lid.x == 0u) {
    let total = atomicLoad(&wgVerts);
    let rows = atomicLoad(&wgRows);
    var vb = CACHE_NONE;
    var rb = 0u;
    if (rows > 0u) {
      rb = atomicAdd(&deform.rowCursor, rows);
      vb = atomicAdd(&deform.vertCursor, total);
      if (vb + total > deform.vertCapacity) {
        vb = CACHE_NONE;
        atomicAdd(&stats[STAT_CACHE_OVERFLOW_ROWS], rows);
      } else {
        atomicAdd(&stats[STAT_CACHE_VERTS], total);
        atomicAdd(&stats[STAT_CACHE_ROWS], rows);
      }
      atomicMax(&deform.dispatchX, (rb + rows + 63u) / 64u);
    }
    wgVertBase = vb;
    wgRowBase = rb;
  }
  workgroupBarrier();
  let vertBase = wgVertBase;
  let rowBase = wgRowBase;
  for (var k = 0u; k < emitN; k++) {
    let slot = select(rowSlots.x, rowSlots.y, k == 1u);
    var cacheBase = CACHE_NONE;
    if (vertBase != CACHE_NONE) {
      cacheBase = vertBase + myVertOff + select(0u, rowVerts.x, k == 1u);
    }
    visible[slot] = VisibleInstance(
      select(rowInst.x, rowInst.y, k == 1u),
      select(rowFade.x, rowFade.y, k == 1u),
      cacheBase,
    );
    cacheRows[rowBase + myRowOff + k] = CacheRow(slot, cacheBase);
  }

  workgroupBarrier();
  if (lid.x < 12u) {
    let v = atomicLoad(&wgStats[lid.x]);
    if (v > 0u) {
      atomicAdd(&stats[lid.x + 2u], v);
    }
  }
}
