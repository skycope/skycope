// Classifies every 8x8 screen tile by which of the 5 material classes appear
// in the visibility buffer, appending packed tile coords into per-material
// lists and incrementing each material's indirect compute dispatch count.
import {
  VisibleInstance, InstanceData,
  MAT_SKY, MAT_TERRAIN
} from "./common.wgsl";

@group(0) @binding(0) var visTex: texture_2d<u32>;
@group(0) @binding(1) var<storage, read> visible: array<VisibleInstance>;
@group(0) @binding(2) var<storage, read> instances: array<InstanceData>;
@group(0) @binding(3) var<storage, read_write> shadeDispatch: array<atomic<u32>, 15>;
// Flat buffer of 5 contiguous material tile lists: mat m at offset m * tileStride.
@group(0) @binding(4) var<storage, read_write> tileLists: array<u32>;

var<workgroup> tileMask: atomic<u32>;

@compute @workgroup_size(8, 8)
fn cs_classify_tiles(
  @builtin(workgroup_id) wgid: vec3u,
  @builtin(local_invocation_id) lid: vec3u,
  @builtin(global_invocation_id) gid: vec3u,
) {
  if (lid.x == 0u && lid.y == 0u) {
    atomicStore(&tileMask, 0u);
  }
  workgroupBarrier();

  let dims = textureDimensions(visTex);
  if (gid.x < dims.x && gid.y < dims.y) {
    let vis = textureLoad(visTex, vec2i(gid.xy), 0).r;
    var matKind = MAT_SKY;
    if (vis != 0u) {
      if ((vis & 0x80000000u) != 0u) {
        matKind = MAT_TERRAIN;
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
    atomicOr(&tileMask, 1u << min(matKind, 4u));
  }

  workgroupBarrier();

  if (lid.x == 0u && lid.y == 0u) {
    let mask = atomicLoad(&tileMask);
    let tilesX = (dims.x + 7u) / 8u;
    let tilesY = (dims.y + 7u) / 8u;
    let tileStride = tilesX * tilesY;
    let packedTile = (wgid.y << 16u) | (wgid.x & 0xFFFFu);
    for (var m = 0u; m < 5u; m++) {
      if ((mask & (1u << m)) != 0u) {
        let slot = atomicAdd(&shadeDispatch[m * 3u], 1u);
        tileLists[m * tileStride + slot] = packedTile;
      }
    }
  }
}
