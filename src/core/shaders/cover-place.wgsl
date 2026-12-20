// Places the near-ground carpet each frame: one thread per cell of the two
// windows round the cat, nearCell (src/near-ground.js) on the ground's own
// masks, then the window's faded rim and the eye's fade; every clump that
// shows and is in the frustum is appended for the visibility pass.
import { FrameUniforms, TerrainVertex, SHADE_WOOD_FLOOR, frustum_sphere_visible } from "./common.wgsl";
import {
  CoverUniforms, CoverInstance, COVER_VERTS, COVER_FORM_PLAIN, COVER_FORM_RESTIO, COVER_FORM_SHRUBLET,
  cover_hash, cover_noise2, cover_ss, cover_shore_distance
} from "./cover-common.wgsl";

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var<uniform> cover: CoverUniforms;
// Per ground vertex, 6 u32: unorm16 (rocky, litter), (grass, scrub),
// (sourfig, shade), (moss, tufted); f16 (tint r, g), (tint b, has tint).
@group(0) @binding(2) var<storage, read> field: array<u32>;
@group(0) @binding(3) var<storage, read> terrain: array<TerrainVertex>;
@group(0) @binding(4) var<storage, read_write> clumps: array<CoverInstance>;
@group(0) @binding(5) var<storage, read_write> args: array<atomic<u32>, 4>;

struct Masks {
  rocky: f32,
  litter: f32,
  grass: f32,
  scrub: f32,
  sourfig: f32,
  shade: f32,
  moss: f32,
}

struct Plane {
  height: f32,
  slope: vec2f,
}

// field.plane of forest.js: the actual triangle under the point.
fn ground_plane(x: f32, z: f32) -> Plane {
  let n = i32(cover.grid.w);
  let cell = cover.grid.z;
  let u = clamp((x - cover.grid.x) / cell, 0.0, f32(n) - 1.001);
  let v = clamp((z - cover.grid.y) / cell, 0.0, f32(n) - 1.001);
  let i = i32(floor(u));
  let j = i32(floor(v));
  let fu = u - f32(i);
  let fv = v - f32(j);
  let k = j * n + i;
  let upper = fu + fv > 1.0;
  let base = select(k, k + n + 1, upper);
  let sgn = select(1, -1, upper);
  let h = terrain[u32(base)].py;
  let sx = (terrain[u32(base + sgn)].py - h) * f32(sgn) / cell;
  let sz = (terrain[u32(base + n * sgn)].py - h) * f32(sgn) / cell;
  let off = select(0.0, 1.0, upper);
  return Plane(h + cell * ((fu - off) * sx + (fv - off) * sz), vec2f(sx, sz));
}

fn mask_word(k: u32, word: u32) -> vec2f {
  return unpack2x16unorm(field[k * 6u + word]);
}

fn mask_bilinear(k: u32, n: u32, word: u32, w: vec4f) -> vec2f {
  return mask_word(k, word) * w.x + mask_word(k + 1u, word) * w.y
    + mask_word(k + n, word) * w.z + mask_word(k + n + 1u, word) * w.w;
}

// field.sample of forest.js: bilinear on the ground grid.
fn sample_masks(x: f32, z: f32) -> Masks {
  let n = i32(cover.grid.w);
  let cell = cover.grid.z;
  let u = clamp((x - cover.grid.x) / cell, 0.0, f32(n) - 1.001);
  let v = clamp((z - cover.grid.y) / cell, 0.0, f32(n) - 1.001);
  let i = i32(floor(u));
  let j = i32(floor(v));
  let fu = u - f32(i);
  let fv = v - f32(j);
  let k = u32(j * n + i);
  let w = vec4f((1.0 - fu) * (1.0 - fv), fu * (1.0 - fv), (1.0 - fu) * fv, fu * fv);
  let s0 = mask_bilinear(k, u32(n), 0u, w);
  let s1 = mask_bilinear(k, u32(n), 1u, w);
  let s2 = mask_bilinear(k, u32(n), 2u, w);
  let s3 = mask_bilinear(k, u32(n), 3u, w);
  return Masks(s0.x, s0.y, s1.x, s1.y, s2.x, s2.y, s3.x);
}

struct Tuft {
  tufted: f32,
  tint: vec3f,
  has: bool,
}

// The cover field of forest.js (coverFor): nearest ground vertex.
fn tuft_at(x: f32, z: f32) -> Tuft {
  let n = i32(cover.grid.w);
  let i = i32(floor((x - cover.grid.x) / cover.grid.z + 0.5));
  let j = i32(floor((z - cover.grid.y) / cover.grid.z + 0.5));
  if (i < 0 || j < 0 || i >= n || j >= n) {
    return Tuft(0.0, vec3f(0.0), false);
  }
  let o = u32(j * n + i) * 6u;
  let rg = unpack2x16float(field[o + 4u]);
  let bh = unpack2x16float(field[o + 5u]);
  return Tuft(unpack2x16unorm(field[o + 3u]).y, vec3f(rg, bh.x), bh.y > 0.5);
}

fn floor_div(a: i32, b: i32) -> i32 {
  return i32(floor(f32(a) / f32(b)));
}

fn slope_byte(v: f32) -> u32 {
  return u32(clamp(floor(v * 64.0 + 0.5) + 128.0, 0.0, 255.0));
}

@compute @workgroup_size(64)
fn cs_cover_place(@builtin(global_invocation_id) gid: vec3u) {
  let id = gid.x;
  if (id >= cover.params.x) {
    return;
  }
  let layer = select(0u, 1u, id >= u32(cover.org[1].w));
  let org = cover.org[layer];
  let win = cover.win[layer];
  let local = id - u32(org.w);
  let n = u32(org.z);
  let ix = org.x + i32(local % n);
  let iz = org.y + i32(local / n);
  let cell = win.w;
  let L = i32(layer) * 7;

  // nearCell: a jittered spot in the cell.
  let x = (f32(ix) + 0.15 + cover_hash(ix, iz, 1 + L) * 0.7) * cell;
  let z = (f32(iz) + 0.15 + cover_hash(ix, iz, 2 + L) * 0.7) * cell;
  let inland = cover_shore_distance(x, z);
  if (inland < 4.5) {
    return;
  }
  // shoreClear(x, z, inland, 4.5, 6.5): nothing within the swash's reach.
  let clear = cover_ss(4.5, 6.5, inland) * cover_ss(0.35, 0.59, ground_plane(x, z).height);
  if (cover_hash(ix, iz, 13 + L) >= clear) {
    return;
  }
  let m = sample_masks(x, z);
  if (m.rocky > 0.45) {
    return;
  }
  let clumpField = cover_noise2(x * 1.7 + 31.7, z * 1.7 - 12.1) * 0.65 + cover_noise2(x * 4.1 - 5.3, z * 4.1 + 8.8) * 0.35;
  let clumped = max(cover_ss(0.34, 0.6, clumpField), cover_ss(0.45, 0.85, m.grass + m.moss * 0.5));
  let dune = (1.0 - cover_ss(2.5, 8.0, inland)) * cover_ss(1.6, 2.8, inland);
  let sandy = 1.0 - cover_ss(4.0, 9.0, inland);
  let tuft = tuft_at(x, z);
  let woodFloor = (frame.switches.y & SHADE_WOOD_FLOOR) != 0u;
  let litterAccum = m.litter * (0.45 + 0.70 * clumpField) * cover_ss(0.24, 0.72, m.shade);
  let deepLitter = select(0.0, cover_ss(0.34, 0.80, litterAccum), woodFloor);
  let rimGrassKeep = 1.0 - cover_ss(0.10, 0.36, m.grass);
  let grass = min(1.0, m.grass * 1.8 + m.moss * 1.2) * clumped
    * (1.0 - sandy * (1.0 - cover_ss(0.55, 0.72, clumpField) * cover_ss(0.3, 0.8, tuft.tufted)))
    * (1.0 - deepLitter * 0.62 * rimGrassKeep);
  let sprig = (m.scrub * 0.85 * clumped + m.litter * select(0.7, 0.38, woodFloor) * max(0.35, clumped)) * (1.0 - deepLitter * 0.55);
  let fig = m.sourfig * cover_ss(0.32, 0.68, clumpField);
  // Off the wood floor the weight stays nearCell's (src/near-ground.js).
  // Off the wood floor fallen leaves gather in drifts (nearCell's drift).
  let drift = cover_ss(0.2, 0.55, m.litter + (clumpField - 0.5) * 0.5);
  let litterW = m.litter * select((1.0 - m.grass * 0.5) * 0.6 * drift, (1.0 - m.grass * 0.65) * (0.75 + 0.95 * clumpField), woodFloor);
  let total = grass + sprig + fig + litterW;
  if (cover_hash(ix, iz, 3 + L) >= min(1.0, total) * (1.0 - m.rocky)) {
    return;
  }
  let pick = cover_hash(ix, iz, 4 + L) * total;
  let kind = select(select(select(3.0, 2.0, pick < grass + sprig + fig), 1.0, pick < grass + sprig), 0.0, pick < grass);

  // Grass is drawn toward the nearest tussock's heart.
  var px = x;
  var pz = z;
  var heart = 0.0;
  var tussock = 0.0;
  if (kind < 0.5) {
    let T = 0.5;
    let tx = i32(floor(x / T));
    let tz = i32(floor(z / T));
    let cx = (f32(tx) + 0.3 + cover_hash(tx, tz, 21) * 0.4) * T;
    let cz = (f32(tz) + 0.3 + cover_hash(tx, tz, 22) * 0.4) * T;
    let pull = 0.6 - 0.48 * cover_ss(0.25, 0.85, m.grass);
    px = x + (cx - x) * pull;
    pz = z + (cz - z) * pull;
    heart = 1.0 - min(1.0, length(vec2f(px - cx, pz - cz)) / (T * 0.45));
    tussock = cover_hash(tx, tz, 23);
  }
  let seed = cover_hash(ix, iz, 6 + i32(layer));

  // Out in the fynbos, past the dunes and out of the trees' shade, whole
  // stands of grass and sprig clumps grow instead as restio tufts, and
  // grass as leafy shrublets (photos 08, 53, 54), so the open ground is not
  // a lawn. Grass decides per tussock, so a tussock is all one form.
  var form = COVER_FORM_PLAIN;
  if (kind < 1.5) {
    let fynbos = cover_ss(9.0, 14.0, inland) * (1.0 - cover_ss(0.25, 0.5, m.shade)) * (1.0 - deepLitter);
    let stand = cover_noise2(x * 0.7 + 41.3, z * 0.7 - 17.9);
    let who = select(cover_hash(ix, iz, 24), cover_hash(i32(floor(px / 0.5)), i32(floor(pz / 0.5)), 24), kind < 0.5);
    if (who < fynbos * cover_ss(0.3, 0.6, stand) * 0.75) {
      form = COVER_FORM_RESTIO;
    } else if (who > 1.0 - fynbos * cover_ss(0.3, 0.6, 1.0 - stand) * 0.45) {
      form = select(COVER_FORM_PLAIN, COVER_FORM_SHRUBLET, kind < 0.5);
    }
  }

  // The window's faded rim and the eye's fade (RING_VERTEX_GLSL).
  let start = select(0.26, 0.53, layer == 1u) + 0.22 * seed;
  var grow = 1.0 - smoothstep(start, 1.0, distance(vec2f(px, pz), win.xy) / win.z);
  grow *= 1.0 - smoothstep(8.5, 13.0, distance(vec2f(px, pz), cover.eye.xz));
  if (grow <= 0.0) {
    return;
  }
  let soil = ground_plane(px, pz);
  if (!frustum_sphere_visible(frame.frustumPlanes, vec3f(px, soil.height + 0.25, pz), 0.75)) {
    return;
  }

  let v = 0.8 + cover_hash(ix, iz, 8) * 0.4;
  let h9 = cover_hash(ix, iz, 9);
  var c: vec3f;
  var size: f32;
  let straw = cover.palette[1].rgb;
  if (form == COVER_FORM_SHRUBLET) {
    c = cover.palette[4u + min(u32(cover_hash(ix, iz, 10) * 4.0), 3u)].rgb * (v * 0.9);
    size = (0.6 + h9 * 0.6) * (0.6 + clumped * 0.4);
  } else if (kind < 0.5) {
    c = select(cover.palette[11].rgb, tuft.tint, tuft.has);
    c = mix(c, straw, dune * 0.6) * (v * 0.9);
    if (tussock < 0.22) {
      c = mix(c, straw, 0.55);
    } else if (tussock > 0.78) {
      c = mix(c * 1.18, cover.palette[12].rgb, 0.25);
    }
    size = (0.75 + h9 * 0.6) * (0.6 + min(1.0, m.grass + m.moss * 0.5) * 0.4) * (0.6 + clumped * 0.4) * (0.75 + heart * 0.6);
  } else if (kind < 1.5) {
    c = cover.palette[4u + min(u32(cover_hash(ix, iz, 10) * 4.0), 3u)].rgb * (v * 0.9);
    let shaded = cover_ss(0.25, 0.7, m.shade) * cover_ss(0.05, 0.4, m.litter);
    c = mix(c, cover.palette[8].rgb, shaded * 0.6);
    size = (0.6 + h9 * 0.6) * (0.6 + clumped * 0.4) * (1.0 - shaded * 0.2);
  } else if (kind < 2.5) {
    let f = cover_hash(floor_div(ix, 6), floor_div(iz, 6), 11);
    c = mix(cover.palette[9].rgb, cover.palette[10].rgb, f * f) * v;
    size = 0.7 + h9 * 0.5;
  } else {
    let pale = cover_hash(ix, iz, 12);
    if (woodFloor) {
      // Small dry milkwood leaves in pink-brown, cinnamon-rust and pale rose-tan (photos 26-28).
      let tone = cover_hash(ix, iz, 10);
      var lc = mix(vec3f(0.16, 0.092, 0.068), vec3f(0.24, 0.122, 0.070), tone);
      lc = mix(lc, vec3f(0.27, 0.195, 0.145), pale * pale * 0.55);
      c = lc * (v * 0.92);
      size = 0.68 + h9 * 0.52;
    } else {
      c = mix(cover.palette[min(u32(cover_hash(ix, iz, 10) * 4.0), 3u)].rgb, straw, pale * pale * pale * 0.4) * (v * 0.75);
      size = 0.7 + h9 * 0.6;
    }
  }
  c = min(c, vec3f(1.0));

  let slot = atomicAdd(&args[0], COVER_VERTS) / COVER_VERTS;
  if (slot >= cover.params.y) {
    return;
  }
  var rec: CoverInstance;
  rec.a = vec4f(px, soil.height, pz, cover_hash(ix, iz, 5) * 6.283185307179586);
  rec.b = vec4f(kind + f32(layer) * 8.0, size, seed, m.shade);
  rec.tintRG = pack2x16float(c.rg);
  rec.tintBGrow = pack2x16float(vec2f(c.b, min(grow, 1.0)));
  rec.slope = slope_byte(soil.slope.x) | (slope_byte(soil.slope.y) << 8u);
  rec.form = form;
  clumps[slot] = rec;
}
