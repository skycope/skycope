import { COMPACT_SHADE, pixel_slot } from "./common.wgsl";

// The last compact group may have unused lanes. Give them a safe read
// and zero scale, which shade_pixel maps to the out-of-bounds edge.
export struct ShadeWork {
  slot: u32,
  scale: u32,
}

export fn shade_work(mat: u32, dims: vec2u, group: u32, lid: vec2u, flags: u32, count: u32) -> ShadeWork {
  let tiles = (dims + 7u) / 8u;
  let stride = tiles.x * tiles.y;
  if ((flags & COMPACT_SHADE) != 0u) {
    let rank = group * 64u + lid.y * 8u + lid.x;
    if (rank >= count) { return ShadeWork(0u, 0u); }
    return ShadeWork(pixel_slot(mat, rank, stride, dims), 1u);
  }
  return ShadeWork(mat * stride + group, 8u);
}

export fn shade_pixel(work: ShadeWork, packed: u32, lid: vec2u) -> vec2u {
  let p = vec2u(packed & 65535u, packed >> 16u);
  if (work.scale == 8u) { return p * 8u + lid; }
  return select(vec2u(0xffffffffu), p, work.scale == 1u);
}
