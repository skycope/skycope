// Deforms every unique vertex of every visible cached row once per frame,
// for this frame and the last, so the visibility pass and the shading passes
// read positions instead of evaluating wind, push and wake per corner and per
// pixel. One workgroup takes 64 consecutive rows of the row list, sums their
// vertex counts in workgroup memory, and walks the vertices with all lanes.
import {
  FrameUniforms, SceneTables, MeshVertex, InstanceData, VisibleInstance,
  CachedVertex, CacheRow, DeformCounts, CACHE_NONE, CULL_MOTION,
  oct_decode, geo_vertex_count
} from "./common.wgsl";
import { deform_instance_vertex } from "./plant-motion.wgsl";

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var<uniform> tables: SceneTables;
@group(0) @binding(2) var<storage, read> meshVertices: array<MeshVertex>;
@group(0) @binding(3) var<storage, read> instances: array<InstanceData>;
@group(0) @binding(4) var<storage, read> visible: array<VisibleInstance>;
@group(0) @binding(5) var<storage, read> cacheRows: array<CacheRow>;
@group(0) @binding(6) var<storage, read> deform: DeformCounts;
@group(0) @binding(7) var<storage, read_write> cache: array<CachedVertex>;

var<workgroup> rowStart: array<u32, 65>;
var<workgroup> rowSlot: array<u32, 64>;
var<workgroup> rowBase: array<u32, 64>;

@compute @workgroup_size(64)
fn cs_deform(
  @builtin(workgroup_id) wgid: vec3u,
  @builtin(local_invocation_id) lid: vec3u,
) {
  let rowCount = min(deform.rowCursor, arrayLength(&cacheRows));
  let r = wgid.x * 64u + lid.x;
  var nv = 0u;
  var slot = 0u;
  var base = CACHE_NONE;
  if (r < rowCount) {
    let row = cacheRows[r];
    slot = row.visSlot;
    base = row.cacheBase;
    if (base != CACHE_NONE) {
      let rec = visible[slot];
      let inst = instances[rec.instAndLevel & 0xFFFFFFu];
      let setInfo = tables.sets[(inst.taper_setId >> 16u) & 0xFFFFu];
      let lvl = tables.levels[setInfo.firstLevel + ((rec.instAndLevel >> 24u) & 0xFFu)];
      nv = geo_vertex_count(tables.geos[lvl.geoId]);
    }
  }
  rowStart[lid.x + 1u] = nv;
  rowSlot[lid.x] = slot;
  rowBase[lid.x] = base;
  workgroupBarrier();
  if (lid.x == 0u) {
    rowStart[0] = 0u;
    for (var i = 1u; i <= 64u; i++) {
      rowStart[i] += rowStart[i - 1u];
    }
  }
  workgroupBarrier();
  let total = workgroupUniformLoad(&rowStart[64]);
  let cullFlags = frame.switches.x;
  let wantPrev = (cullFlags & CULL_MOTION) != 0u;

  for (var v = lid.x; v < total; v += 64u) {
    // Row holding vertex v: the last row whose start is <= v.
    var lo = 0u;
    var hi = 64u;
    while (hi - lo > 1u) {
      let mid = (lo + hi) / 2u;
      if (rowStart[mid] <= v) { lo = mid; } else { hi = mid; }
    }
    let local = v - rowStart[lo];
    let rec = visible[rowSlot[lo]];
    let inst = instances[rec.instAndLevel & 0xFFFFFFu];
    let setInfo = tables.sets[(inst.taper_setId >> 16u) & 0xFFFFu];
    let lvl = tables.levels[setInfo.firstLevel + ((rec.instAndLevel >> 24u) & 0xFFu)];
    let geo = tables.geos[lvl.geoId];
    let mv = meshVertices[geo.baseVertex + local];
    let localPos = vec3f(mv.px, mv.py, mv.pz);
    let localNorm = oct_decode(mv.normOct);
    let leafFlutter = unpack2x16float(mv.flutter);
    let now = deform_instance_vertex(localPos, localNorm, leafFlutter, inst, setInfo, lvl.grow, frame.motionCurr, cullFlags);
    var before = now.pos;
    if (wantPrev) {
      before = deform_instance_vertex(localPos, localNorm, leafFlutter, inst, setInfo, lvl.grow, frame.motionPrev, cullFlags).pos;
    }
    cache[rowBase[lo] + local] = CachedVertex(vec4f(now.pos, now.flip), vec4f(before, 0.0));
  }
}
