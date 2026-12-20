// Phase 2b compute cull (dispatched indirectly by cull-chunks):
// Evaluates per-instance frustum, exact instance-lod screen-size LOD + cross-fade
// windows, lens fade, and Hi-Z occlusion with storm-safe wind bounds, routing
// surviving instances into zero-discard opaque bins (front of slice) or
// active-fade dither / cutout bins (back of slice) with zero overflow possible.
import {
  FrameUniforms, SceneTables, WorkBlock, InstanceCull, SetInfo, SetLevel, GeoInfo,
  VisibleInstance, DrawIndirectArgs, GEO_FLAG_CAPPED,
  InstanceData, unpack_quat, quat_rotate, CULL_WIND, CULL_TIGHT_PLANTS, CULL_LENS_FADE,
  FLAG_FOLIAGE, FLAG_CUTOUT, FLAG_SWAY, FLAG_PLIANT, FLAG_TAPER, FLAG_MASS,
  CULL_FRUSTUM, CULL_LOD, CULL_OCCLUSION, CULL_DITHER_SPLIT,
  STAT_INST_FRUSTUM, STAT_INST_LOD, STAT_INST_HIZ,
  STAT_INST_OPAQUE, STAT_INST_DITHER, STAT_INST_CUTOUT,
  STAT_TRIS_FRUSTUM, STAT_TRIS_LOD, STAT_TRIS_HIZ,
  STAT_TRIS_OPAQUE, STAT_TRIS_DITHER, STAT_TRIS_CUTOUT,
  wind_margin, frustum_sphere_visible, hiz_occluded, lod_level_start, lod_fade_width
} from "./common.wgsl";

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var<storage, read> workBlocks: array<WorkBlock>;
@group(0) @binding(2) var<storage, read> instances: array<InstanceCull>;
@group(0) @binding(3) var<uniform> tables: SceneTables;
@group(0) @binding(4) var<storage, read> transforms: array<InstanceData>;
@group(0) @binding(6) var hizTex: texture_2d<f32>;
@group(0) @binding(7) var<storage, read_write> drawIndirect: array<DrawIndirectArgs>;
@group(0) @binding(8) var<storage, read_write> visible: array<VisibleInstance>;
@group(0) @binding(9) var<storage, read_write> stats: array<atomic<u32>, 24>;

// Workgroup-local stat accumulators cut global atomic contention 64x.
// Indices 0..11 map directly to STAT_INST_FRUSTUM (2) .. STAT_TRIS_CUTOUT (13).
var<workgroup> wgStats: array<atomic<u32>, 12>;

// Enclose both sides of a fade. Use the same packed TRS as the vertex
// shader and rotate the three half axes to get world-axis extents.
fn plant_hidden(id: u32, s: SetInfo, levels: vec2u, count: u32) -> bool {
  let inst = transforms[id];
  let root = vec3f(inst.px, inst.py, inst.pz);
  let motion = frame.motionCurr;
  let wind = (frame.switches.x & CULL_WIND) != 0u && motion.windParams.w > 0.5;
  let strength = abs(motion.windParams.x);
  var lo = vec3f(1e30);
  var hi = vec3f(-1e30);
  for (var k = 0u; k < min(count, 2u); k++) {
    let level = tables.levels[s.firstLevel + levels[k]];
    if (level.grow < 0.0) { return false; }
    let box = tables.bounds[level.geoId];
    let flutter = select(0.0, box.low.w * s.flutter * (0.2 + strength), wind);
    let shear = select(0.0, box.high.w, (s.flags & FLAG_MASS) != 0u);
    let pad = vec3f(flutter) + vec3f(0, shear, 0);
    lo = min(lo, (box.low.xyz - pad) * level.grow);
    hi = max(hi, (box.high.xyz + pad) * level.grow);
  }
  if ((s.flags & FLAG_TAPER) != 0u) {
    let taper = unpack2x16float(inst.taper_setId).x;
    let radial = max(abs(lo.xz), abs(hi.xz)) * max(1.0, abs(taper));
    lo = vec3f(-radial.x, lo.y, -radial.y);
    hi = vec3f(radial.x, hi.y, radial.y);
  }
  let q = unpack_quat(inst.qx_qy, inst.qz_qw);
  let scale = vec3f(inst.sx, inst.sy, inst.sz);
  let center = root + quat_rotate(q, scale * ((lo + hi) * 0.5));
  let halfSize = abs(scale) * ((hi - lo) * 0.5);
  let radius = abs(quat_rotate(q, vec3f(halfSize.x, 0, 0)))
             + abs(quat_rotate(q, vec3f(0, halfSize.y, 0)))
             + abs(quat_rotate(q, vec3f(0, 0, halfSize.z))) + vec3f(0.005);
  var bmin = center - radius;
  var bmax = center + radius;
  if (wind && (s.flags & FLAG_SWAY) != 0u) {
    // Leave exceptional motion alone. Joined normally has neither.
    if (motion.wakeFront.z + motion.wakeEcho.w > 0.0 ||
        (all(root.xz >= motion.pushBounds.xy) && all(root.xz <= motion.pushBounds.zw))) {
      return false;
    }
    // wind_offset: gust <= 1.4, amp <= 4.03 * strength. Bound both
    // the raw lean and bob and their tanh caps. Pliant blades only lower.
    let h = max(bmax.y - inst.anchorY, 0.0);
    let lean = min(0.121 + 0.02 * h, 0.057 * h * h * strength);
    let bob = min(0.101, 0.082 * h * strength);
    let blade = select(0.0, min(h, 2.6), (s.flags & FLAG_PLIANT) != 0u);
    let bend = blade * min(1.01, 1.5 * strength);
    let side = abs(motion.windDir.xy) * (lean + bob + bend);
    let pad = vec3f(side.x, bob * 0.25, side.y);
    bmin -= pad + vec3f(0, blade, 0);
    bmax += pad;
  }
  return hiz_occluded(hizTex, frame.viewProj, frame.hizInfo, bmin, bmax, true);
}

@compute @workgroup_size(64)
fn cs_cull_instances(
  @builtin(workgroup_id) wgid: vec3u,
  @builtin(local_invocation_id) lid: vec3u,
) {
  if (lid.x < 12u) {
    atomicStore(&wgStats[lid.x], 0u);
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

  if (alive && doOcc && (cullFlags & CULL_TIGHT_PLANTS) != 0u) {
    alive = !plant_hidden(instId, setInfo, activeLevels, activeCount);
  } else if (alive && doOcc) {
    let actR = inst.radius * activeMaxExtent;
    let actMargin = wind_margin(setInfo, hBase + actR, actR, frame.motionCurr, cullFlags);
    let r = actR + actMargin;
    if (hiz_occluded(hizTex, frame.viewProjUnjittered, frame.hizInfo, pos - vec3f(r), pos + vec3f(r), false)) {
      alive = false;
    }
  }

  if (alive) {
    atomicAdd(&wgStats[STAT_INST_HIZ - 2u], activeCount);
    atomicAdd(&wgStats[STAT_TRIS_HIZ - 2u], activeTris);

    let isCutout = (setInfo.flags & FLAG_CUTOUT) != 0u;
    let emitN = min(activeCount, 2u);
    for (var k = 0u; k < emitN; k++) {
      let l = select(activeLevels.x, activeLevels.y, k == 1u);
      let lodIn = select(activeIn.x, activeIn.y, k == 1u);
      let lodOut = select(activeOut.x, activeOut.y, k == 1u);
      let lvl = tables.levels[setInfo.firstLevel + l];
      let geo = tables.geos[lvl.geoId];
      let tris = geo.indexCount / 3u;
      let hi = lodIn * lensFade;
      let nearLens = (cullFlags & CULL_LENS_FADE) != 0u && (setInfo.flags & FLAG_FOLIAGE) != 0u && d < inst.radius * activeMaxExtent + 0.7;
      let fading = (hi < 0.9999) || (lodOut > 0.0001) || nearLens;
      let packed = VisibleInstance(
        (instId & 0xFFFFFFu) | ((l & 0xFFu) << 24u),
        pack2x16unorm(vec2f(hi, lodOut)),
      );

      // Each draw is one long non-instanced run of rows: a row's slot is its
      // place in the run, found by growing the vertex count.
      // A capped near-only level: each run takes at most half its slice;
      // past that the row is given back and not drawn at this level.
      let half = select(0xFFFFFFFFu, geo.sliceCap / 2u, (geo.flags & GEO_FLAG_CAPPED) != 0u);
      if (isCutout) {
        let slot = atomicAdd(&drawIndirect[geo.opaqueDrawIdx].vertexCount, geo.indexCount) / geo.indexCount;
        if (slot >= half) { atomicSub(&drawIndirect[geo.opaqueDrawIdx].vertexCount, geo.indexCount); continue; }
        visible[geo.sliceStart + slot] = packed;
        atomicAdd(&wgStats[STAT_INST_CUTOUT - 2u], 1u);
        atomicAdd(&wgStats[STAT_TRIS_CUTOUT - 2u], tris);
      } else if (!fading && doSplit) {
        let slot = atomicAdd(&drawIndirect[geo.opaqueDrawIdx].vertexCount, geo.indexCount) / geo.indexCount;
        if (slot >= half) { atomicSub(&drawIndirect[geo.opaqueDrawIdx].vertexCount, geo.indexCount); continue; }
        visible[geo.sliceStart + slot] = packed;
        atomicAdd(&wgStats[STAT_INST_OPAQUE - 2u], 1u);
        atomicAdd(&wgStats[STAT_TRIS_OPAQUE - 2u], tris);
      } else {
        let slot = atomicAdd(&drawIndirect[geo.ditherDrawIdx].vertexCount, geo.indexCount) / geo.indexCount;
        if (slot >= half) { atomicSub(&drawIndirect[geo.ditherDrawIdx].vertexCount, geo.indexCount); continue; }
        visible[geo.sliceStart + geo.sliceCap - 1u - slot] = packed;
        atomicAdd(&wgStats[STAT_INST_DITHER - 2u], 1u);
        atomicAdd(&wgStats[STAT_TRIS_DITHER - 2u], tris);
      }
    }
  }

  workgroupBarrier();
  if (lid.x < 12u) {
    let v = atomicLoad(&wgStats[lid.x]);
    if (v > 0u) {
      atomicAdd(&stats[lid.x + 2u], v);
    }
  }
}
