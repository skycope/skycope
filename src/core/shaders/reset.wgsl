// Resets all per-frame GPU indirect draw arguments, compute indirect dispatch
// counters, and culling statistics on the GPU (zero CPU clears per frame).
import { FrameUniforms, DrawIndirectArgs, DrawSlotMeta, DeformState } from "./common.wgsl";

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var<storage, read> drawMeta: array<DrawSlotMeta>;
@group(0) @binding(2) var<storage, read_write> drawIndirect: array<DrawIndirectArgs>;
@group(0) @binding(3) var<storage, read_write> chunkDispatch: array<atomic<u32>, 3>;
@group(0) @binding(4) var<storage, read_write> shadeDispatch: array<atomic<u32>, 15>; // 5 materials x 3
@group(0) @binding(5) var<storage, read_write> stats: array<atomic<u32>, 24>;
@group(0) @binding(6) var<storage, read_write> deform: DeformState;

@compute @workgroup_size(64)
fn cs_reset(@builtin(global_invocation_id) gid: vec3u) {
  let idx = gid.x;
  if (idx < frame.counts.w) {
    // Terrain chunks keep their vertex count and are switched on by instance
    // count; instance rows start empty and grow by vertex count.
    let isTerrain = drawMeta[idx].geoId == 0xFFFFFFFFu;
    atomicStore(&drawIndirect[idx].vertexCount, select(0u, drawMeta[idx].vertexCount, isTerrain));
    atomicStore(&drawIndirect[idx].instanceCount, select(1u, 0u, isTerrain));
    drawIndirect[idx].firstVertex = 0u;
    drawIndirect[idx].firstInstance = 0u;
  }
  if (idx == 0u) {
    atomicStore(&deform.dispatchX, 0u);
    deform.dispatchY = 1u;
    deform.dispatchZ = 1u;
    atomicStore(&deform.vertCursor, 0u);
    atomicStore(&deform.rowCursor, 0u);
    atomicStore(&chunkDispatch[0], 0u);
    atomicStore(&chunkDispatch[1], 1u);
    atomicStore(&chunkDispatch[2], 1u);
    for (var m = 0u; m < 5u; m++) {
      atomicStore(&shadeDispatch[m * 3u], 0u);
      atomicStore(&shadeDispatch[m * 3u + 1u], 1u);
      atomicStore(&shadeDispatch[m * 3u + 2u], 1u);
    }
    for (var s = 0u; s < 24u; s++) {
      atomicStore(&stats[s], 0u);
    }
  }
}
