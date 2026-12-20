// Classifies every 8x8 screen tile by which of the 7 material classes appear
// in the visibility buffer, appending packed tile coords into per-material
// lists and incrementing each material's indirect compute dispatch count.
import {
  VisibleInstance, InstanceData, FrameUniforms, COMPACT_SHADE, pixel_slot, MAT_BARK, MAT_FOLIAGE,
  MAT_SKY, MAT_TERRAIN, MAT_COVER, MAT_PROPS
} from "./common.wgsl";

@group(0) @binding(0) var visTex: texture_2d<u32>;
@group(0) @binding(1) var<storage, read> visible: array<VisibleInstance>;
@group(0) @binding(2) var<storage, read> instances: array<InstanceData>;
@group(0) @binding(3) var<storage, read_write> shadeDispatch: array<atomic<u32>, 21>;
// Flat buffer of 7 contiguous material tile lists: mat m at offset m * tileStride.
@group(0) @binding(4) var<storage, read_write> tileLists: array<u32>;

@group(0) @binding(5) var<storage, read_write> pixelCounts: array<atomic<u32>, 7>;
@group(0) @binding(6) var<uniform> frame: FrameUniforms;

@group(0) @binding(7) var<storage, read_write> stats: array<atomic<u32>, 24>;

var<workgroup> counts: array<atomic<u32>, 7>;
var<workgroup> base: array<u32, 7>;

fn compact(mat: u32) -> bool {
  return (frame.switches.x & COMPACT_SHADE) != 0u &&
    (mat == MAT_TERRAIN || mat == MAT_BARK || mat == MAT_FOLIAGE || mat == MAT_COVER);
}

@compute @workgroup_size(8, 8)
fn cs_classify_tiles(
  @builtin(workgroup_id) wgid: vec3u,
  @builtin(local_invocation_id) lid: vec3u,
  @builtin(global_invocation_id) gid: vec3u,
) {
  let lane = lid.x + 8u * lid.y;
  var matKind = MAT_SKY;
  var rank = 0u;
  let dims = textureDimensions(visTex);
  if (gid.x < dims.x && gid.y < dims.y) {
    let vis = textureLoad(visTex, vec2i(gid.xy), 0).r;
    if (vis != 0u) {
      if ((vis & 0x80000000u) != 0u) {
        // Bit 30: a near-ground clump; bits 30 and 29: a landmark.
        matKind = select(MAT_TERRAIN, select(MAT_COVER, MAT_PROPS, (vis & 0x20000000u) != 0u), (vis & 0x40000000u) != 0u);
      } else if ((vis & 0x40000000u) != 0u) {
        let visSlot = (vis >> 12u) & 0x3FFFFu;
        let instId = visible[visSlot].instAndLevel & 0xFFFFFFu;
        matKind = instances[instId].flags & 0xFFu;
      } else {
        let visSlot = ((vis >> 9u) & 0x1FFFFFu) - 1u;
        let instId = visible[visSlot].instAndLevel & 0xFFFFFFu;
        matKind = instances[instId].flags & 0xFFu;
      }
    }
    matKind = min(matKind, 6u);
    rank = atomicAdd(&counts[matKind], 1u);
  }

  workgroupBarrier();
  let stride = ((dims.x + 7u) / 8u) * ((dims.y + 7u) / 8u);
  // One reservation per material present, not per pixel. Each reservation
  // contributes the number of new 64-lane groups it crosses, including
  // the first partial group. This telescopes to ceil(total pixels / 64).
  if (lane < 7u) {
    let n = atomicLoad(&counts[lane]);
    if (n != 0u) {
      if (compact(lane)) {
        // Keep readStats tile coverage independent of dispatch packing.
        atomicAdd(&stats[18u + lane], 1u);
        let start = atomicAdd(&pixelCounts[lane], n);
        base[lane] = start;
        if ((start + n + 63u) / 64u != (start + 63u) / 64u) {
          atomicAdd(&shadeDispatch[lane * 3u], 1u);
        }
      } else {
        let slot = atomicAdd(&shadeDispatch[lane * 3u], 1u);
        tileLists[lane * stride + slot] = (wgid.y << 16u) | wgid.x;
      }
    }
  }
  workgroupBarrier();
  if (compact(matKind)) {
    let slot = pixel_slot(matKind, base[matKind] + rank, stride, dims);
    tileLists[slot] = (gid.y << 16u) | gid.x;
  }
}
