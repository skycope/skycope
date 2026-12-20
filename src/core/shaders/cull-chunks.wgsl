// Phase 2a compute cull: frustum + Hi-Z culls plant chunks with storm-safe wind
// padding, emitting 64-instance WorkBlocks and writing indirect dispatch counts
// so culled chunks never launch per-instance threads.
import {
  FrameUniforms, SceneTables, PlantChunk, SetInfo, WorkBlock,
  CULL_FRUSTUM, CULL_OCCLUSION, CULL_TIGHT_PLANTS,
  STAT_CHUNKS_FRUSTUM, STAT_CHUNKS_HIZ, STAT_CHUNK_HIZ_CULLED_INST,
  wind_margin, frustum_aabb_visible, hiz_occluded
} from "./common.wgsl";

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var<storage, read> chunks: array<PlantChunk>;
@group(0) @binding(2) var<uniform> tables: SceneTables;
@group(0) @binding(3) var hizTex: texture_2d<f32>;
@group(0) @binding(4) var<storage, read_write> workBlocks: array<WorkBlock>;
@group(0) @binding(5) var<storage, read_write> chunkDispatch: array<atomic<u32>, 3>;
@group(0) @binding(6) var<storage, read_write> stats: array<atomic<u32>, 24>;

@compute @workgroup_size(64)
fn cs_cull_chunks(@builtin(global_invocation_id) gid: vec3u) {
  let cid = gid.x;
  if (cid >= frame.counts.z) {
    return;
  }
  let ch = chunks[cid];
  let setInfo = tables.sets[ch.setId];
  let cullFlags = frame.switches.x;
  let doFrustum = (cullFlags & CULL_FRUSTUM) != 0u;
  let doOcc = (cullFlags & CULL_OCCLUSION) != 0u;

  let effR = ch.maxRadius * ch.maxExtent;
  let pad = effR + wind_margin(setInfo, ch.maxHAbove, effR, frame.motionCurr, cullFlags);
  let bmin = vec3f(ch.minX, ch.minY, ch.minZ) - vec3f(pad);
  let bmax = vec3f(ch.maxX, ch.maxY, ch.maxZ) + vec3f(pad);

  if (doFrustum && !frustum_aabb_visible(frame.frustumPlanes, bmin, bmax)) {
    return;
  }
  atomicAdd(&stats[STAT_CHUNKS_FRUSTUM], 1u);

  var vp = frame.viewProjUnjittered;
  if ((cullFlags & CULL_TIGHT_PLANTS) != 0u) { vp = frame.viewProj; }
  if (doOcc && hiz_occluded(hizTex, vp, frame.hizInfo, bmin, bmax, false)) {
    atomicAdd(&stats[STAT_CHUNK_HIZ_CULLED_INST], ch.instCount);
    return;
  }
  atomicAdd(&stats[STAT_CHUNKS_HIZ], 1u);

  let blocks = (ch.instCount + 63u) / 64u;
  let base = atomicAdd(&chunkDispatch[0], blocks);
  for (var b = 0u; b < blocks; b++) {
    let start = ch.firstInst + b * 64u;
    let rem = min(64u, ch.instCount - b * 64u);
    workBlocks[base + b] = WorkBlock(start, rem);
  }
}
