// Pennywort is fixed in world space. Only the acceptance threshold and
// sample position vary by pixel. Store the other terms at full precision.
import { d_hash } from "./surface-common.wgsl";

export struct HerbCell {
  offset: vec2f,
  threshold: f32,
  squash: f32,
  axis: vec2f,
  radius: f32,
}

// Same 32-byte stride for both cache modes.
export struct CachedHerb {
  offset: vec2f,
  threshold: f32,
  shape: vec4f, // ellipse matrix, or axis.xy, squash, radius for the reference search
}

export const HERB_SEARCH: u32 = 524288u;
export const HERB_SIDE: u32 = 384u;
export const HERB_CACHE: u32 = 65536u;

export fn herb_origin(eye: vec2f) -> vec2f {
  return floor(eye) * 30.0 - f32(HERB_SIDE / 2u);
}

// Value noise over the integer cell grid, `scale` cells a step (hash only:
// the bake has no noise texture).
fn herb_field(id: vec2f, scale: f32, salt: f32) -> f32 {
  let g = id / scale;
  let i = floor(g);
  let f = g - i;
  let u = f * f * (3.0 - 2.0 * f);
  let a = d_hash(i + salt);
  let b = d_hash(i + vec2f(1.0, 0.0) + salt);
  let c = d_hash(i + vec2f(0.0, 1.0) + salt);
  let d = d_hash(i + vec2f(1.0, 1.0) + salt);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// One leaf per 3.3 cm cell, made once per cell (bake-herbs.wgsl caches it).
// Organic, not a carpet of like pills (reference photos 05 and 26): the
// plants spread in patches about a foot across with ragged edges and bare
// sand between, leaves larger and overlapping in a patch's heart, small and
// sparse at its rim, every leaf turned its own way, some standing edge-on.
// The leaf's outline (oval, pointed, kidney, three-part) is drawn in
// shade-terrain.wgsl from the same hash.
export fn herb_cell(id: vec2f) -> HerbCell {
  let clump = herb_field(id, 9.0, 13.1) * 0.7 + herb_field(id, 3.2, 27.7) * 0.3;
  let heart = smoothstep(0.35, 0.75, clump);
  // Accepted where threshold <= the ground's density: low in a patch's
  // heart, high (bare) between patches.
  let threshold = clamp(d_hash(id + 0.7) * 0.5 + (1.0 - clump) * 0.75 - 0.2, 0.0, 1.0);
  let a = d_hash(id + 5.2) * 6.2832;
  let size = d_hash(id + 1.9);
  let edgeOn = step(0.9, d_hash(id + 12.7));
  return HerbCell(
    0.7 * vec2f(d_hash(id + 3.3), d_hash(id + 8.7)),
    threshold, mix(0.45 + 0.55 * d_hash(id + 7.4), 0.16, edgeOn),
    vec2f(cos(a), sin(a)), mix(0.3, 0.6, size * size) + heart * (0.15 + 0.4 * d_hash(id + 4.6)),
  );
}
