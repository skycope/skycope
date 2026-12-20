// The near-ground carpet (src/near-ground.js) on the GPU: the cell hash,
// the clump's records, and the clump's growth (RING_VERTEX_GLSL), shared by
// the placing pass, the visibility pass and the shading pass.
// Pure module: no @group/@binding here.
import { MotionState, CULL_WIND, FLAG_PLIANT } from "./common.wgsl";
import { wind_offset, cat_push_offset } from "./plant-motion.wgsl";

// 5 organs a clump, 3 triangles an organ, drawn non-indexed.
export const COVER_VERTS: u32 = 45u;
export const COVER_TRIS: u32 = 15u;
// Visibility ids: terrain space (bit 31) with bit 30 set; slot << 4 | tri.
export const COVER_VIS_TAG: u32 = 0xC0000000u;

export struct CoverUniforms {
  win: array<vec4f, 2>,     // the windows: centre x, z (coast), grow radius, cell
  org: array<vec4i, 2>,     // their first cell ix, iz, side n, first thread
  eye: vec4f,               // coast eye xyz; w: half the narrowest drawn width, per metre away
  grid: vec4f,              // the ground grid: origin x, z, cell, side n
  palette: array<vec4f, 13>, // LITTER x4, SPRIG x4, SHADE_HERB, FIG x2, GRASS, GRASS_FRESH (linear)
  params: vec4u,            // x: cells, y: clump capacity
}

// 48 bytes.
export struct CoverInstance {
  a: vec4f,          // x, y, z (coast, on the ground), yaw
  b: vec4f,          // kind (+ 8 in the coarse window), size, seed, canopy shade
  tintRG: u32,       // f16 r, g (linear)
  tintBGrow: u32,    // f16 b, grow (0..1 cover)
  slope: u32,        // ground slope x, z: two bytes, value * 64 + 128
  form: u32,         // COVER_FORM_*: what a grass or sprig clump grows as
}

export const COVER_FORM_PLAIN: u32 = 0u;
export const COVER_FORM_RESTIO: u32 = 1u;
export const COVER_FORM_SHRUBLET: u32 = 2u;

// ---- The live game's cell hash, exactly enough -----------------------------
// near-ground.js and terrain.js hash integer cells with
//   fract(sin(x * 127.1 + z * 311.7 + k * 74.7) * 43758.5453)
// in doubles. The argument is N / 10 for the integer N = 1271 x + 3117 z
// + 747 k, so the angle is reduced exactly in integers: N / (20 pi) as a
// fixed-point fraction of a turn (1 / (20 pi) to 96 bits), then sin from a
// quarter turn. What is left is f32 rounding of sin itself: the hash lands
// within about 0.003 of the game's, so the same clump stands in the same
// place (tests/core-cover.test.js measures it against Math.sin).
const R_HI: u32 = 68356527u;
const R_MID: u32 = 2395059130u;
const R_LO: u32 = 2790115480u;

fn mul_hi(a: u32, b: u32) -> u32 {
  let a0 = a & 0xFFFFu;
  let a1 = a >> 16u;
  let b0 = b & 0xFFFFu;
  let b1 = b >> 16u;
  let p00 = a0 * b0;
  let p01 = a0 * b1;
  let p10 = a1 * b0;
  let p11 = a1 * b1;
  let mid = (p00 >> 16u) + (p01 & 0xFFFFu) + (p10 & 0xFFFFu);
  return p11 + (p01 >> 16u) + (p10 >> 16u) + (mid >> 16u);
}

// sin(n / 10) for an integer n with |n| < 2^31.
fn sin_tenth(n: i32) -> f32 {
  let a = u32(abs(n));
  let midLo = a * R_MID;
  let s1 = midLo + mul_hi(a, R_LO);
  let carry = select(0u, 1u, s1 < midLo);
  // a / (20 pi) in turns, the fraction as 32 bits.
  let turn = a * R_HI + mul_hi(a, R_MID) + carry;
  var q = turn >> 30u;
  var f = i32(turn & 0x3FFFFFFFu);
  if (f >= 0x20000000) {
    f -= 0x40000000;
    q += 1u;
  }
  let x = f32(f) * 1.4629180792671596e-9; // (pi / 2) / 2^30
  let z = x * x;
  let s = ((-1.9515295891e-4 * z + 8.3321608736e-3) * z - 1.6666654611e-1) * z * x + x;
  let c = ((2.443315711809948e-5 * z - 1.388731625493765e-3) * z + 4.166664568298827e-2) * z * z - 0.5 * z + 1.0;
  let quad = q & 3u;
  var r = select(s, c, (quad & 1u) != 0u);
  r = select(r, -r, quad >= 2u);
  return select(r, -r, n < 0);
}

export fn cover_hash_n(n: i32) -> f32 {
  let s = sin_tenth(n);
  // s * 43758.5453 in parts whose fractions stay exact in f32.
  let sh = bitcast<f32>(bitcast<u32>(s) & 0xFFFF0000u);
  let sl = s - sh;
  return fract(fract(sh * 43758.0) + fract(sl * 43758.0) + fract(s * 0.5453));
}

// hash(x, z, k) of near-ground.js for integer cells.
export fn cover_hash(x: i32, z: i32, k: i32) -> f32 {
  return cover_hash_n(1271 * x + 3117 * z + 747 * k);
}

// smoothstep of terrain.js (either edge order).
export fn cover_ss(a: f32, b: f32, x: f32) -> f32 {
  let t = clamp((x - a) / (b - a), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

// noise2 of terrain.js.
export fn cover_noise2(x: f32, y: f32) -> f32 {
  let fxi = floor(x);
  let fyi = floor(y);
  let ix = i32(fxi);
  let iy = i32(fyi);
  let tx = x - fxi;
  let ty = y - fyi;
  let fx = tx * tx * (3.0 - 2.0 * tx);
  let fy = ty * ty * (3.0 - 2.0 * ty);
  let a = cover_hash(ix, iy, 0) * (1.0 - fx) + cover_hash(ix + 1, iy, 0) * fx;
  let b = cover_hash(ix, iy + 1, 0) * (1.0 - fx) + cover_hash(ix + 1, iy + 1, 0) * fx;
  return a * (1.0 - fy) + b * fy;
}

// shoreDistance of terrain.js: positive inland.
export fn cover_shore_distance(x: f32, z: f32) -> f32 {
  let dx = x - 58.0;
  let dz = z - 70.0;
  let r = max(sqrt(dx * dx + dz * dz), 0.001);
  let th = atan2(dz, dx);
  let radius = 62.0 + 14.0 * sin(2.0 * th + 0.8) + 7.0 * sin(3.0 * th + 2.1) + 3.5 * sin(7.0 * th + 4.5);
  return radius - r;
}

// ---- The clump (RING_VERTEX_GLSL) ------------------------------------------
export struct CoverVertex {
  pos: vec3f,      // at rest, coast
  normal: vec3f,
  tint: vec3f,
  wind: f32,       // share of the wind (ringWind)
  anchorY: f32,
}

fn blade_hash(n: f32) -> f32 {
  return fract(sin(n) * 43758.5453);
}

export fn cover_kind(inst: CoverInstance) -> f32 {
  return inst.b.x - select(0.0, 8.0, inst.b.x > 7.5);
}

// Vertex v (0..24) of the clump: organ v / 5, corner v % 5 (clumpGeometry).
// minHalf: the narrowest half-width drawn, per metre from the eye (0: as
// live); thin organs thicken with distance instead of breaking into dots.
export fn cover_vertex(inst: CoverInstance, v: u32, eye: vec3f, minHalf: f32) -> CoverVertex {
  let kind = cover_kind(inst);
  let base = inst.a.xz;
  let groundY = inst.a.y;
  let size = inst.b.y;
  let seed = inst.b.z;
  let organIdx = v / 5u;
  let corner = v % 5u;
  let fb = f32(organIdx);
  // clumpGeometry's organ constants.
  let bladeAz = fb * 2.39996 + 0.4 * sin(fb * 7.1);
  let lean = 0.12 + fract(fb * 0.618) * 0.5;
  let lenScale = 0.75 + fract(fb * 0.382 + 0.2) * 0.5;
  let rootR = 0.008 + fract(fb * 0.77) * 0.02;
  var t = select(select(0.55, 1.0, corner == 4u), 0.0, corner < 2u);
  let across = select(select(1.0, -1.0, corner == 0u || corner == 2u), 0.0, corner == 4u);

  let az = bladeAz + inst.a.w;
  let h = blade_hash(seed * 91.7 + bladeAz * 3.1);
  let up = vec3f(0.0, 1.0, 0.0);
  let out1 = vec3f(cos(az), 0.0, sin(az));
  let side = vec3f(-out1.z, 0.0, out1.x);
  let slope = (vec2f(f32(inst.slope & 255u), f32((inst.slope >> 8u) & 255u)) - 128.0) / 64.0;
  var root = vec3f(base.x, groundY, base.y) + out1 * rootR * size;
  let thin = minHalf * distance(vec3f(base.x, groundY, base.y), eye);

  var shadeT = -1.0;
  var stemTint = 0.0;
  var restioT = 0.0;
  var pos: vec3f;
  var normal: vec3f;
  var wind: f32;
  if (kind > 2.5) {
    // A fallen leaf, lying on the ground, dry and curled: edges up, the
    // tip lifted and turned. One in five is a twig instead (photos 08, 26).
    // Obovate, widest past the middle, 1.5-6 cm (milkwood and fynbos leaves):
    // wider or bigger ones read as flat paper triangles at cat height.
    let twig = h < 0.2;
    let len = (0.026 + h * 0.03) * size * lenScale * select(1.0, 3.2, twig);
    let lt = select(select(t, 0.62, t > 0.5 && t < 0.9), 0.04, t < 0.01);
    let width = len * select(0.19 + h * 0.09, 0.03, twig) * select(select(0.0, 1.0, t < 0.9), 0.3, t < 0.01);
    t = lt;
    let axis = vec3f(cos(az * 1.7 + h * 6.0), 0.0, sin(az * 1.7 + h * 6.0));
    let across3 = vec3f(-axis.z, 0.0, axis.x);
    let c = root + out1 * (0.02 + h * 0.05) * size;
    pos = c + axis * (t - 0.5) * len + across3 * across * width
      + up * (0.002 + across * across * width * select(0.55, 0.2, twig) + t * t * len * select(0.12, 0.03, twig))
      + across3 * (t * t * len * 0.18 * (h - 0.5));
    pos.y += dot(pos.xz - base, slope);
    normal = normalize(vec3f(-slope.x, 1.0, -slope.y) - across3 * across * 0.35);
    wind = 0.0;
  } else if (kind < 1.5 && inst.form == COVER_FORM_RESTIO) {
    // In restio patches the sprig is a tuft of five stiff culms, 18-45 cm,
    // fanning a little from one foot (photos 54, 64).
    root.y += dot(root.xz - base, slope) - 0.01;
    let culmH = (0.18 + 0.27 * h) * size * lenScale;
    let splay = 0.06 + lean * 0.3;
    let tip = root + out1 * (splay * culmH) + up * culmH;
    let bowV = out1 * (culmH * 0.06 * (h - 0.3));
    pos = mix(root, tip, t) + bowV * (4.0 * t * (1.0 - t)) + side * across * max((0.0016 + h * 0.001) * (1.0 - 0.5 * t), thin);
    let along = normalize(tip - root);
    normal = normalize(cross(along, side) + side * across * 0.32);
    shadeT = t;
    restioT = 1.0;
    wind = 0.6;
  } else if ((kind > 0.5 && kind < 1.5) || inst.form == COVER_FORM_SHRUBLET) {
    // A leafy sprig: a bowed stem, leaflets springing alternately from it.
    let organ = floor(bladeAz / 2.39996 + 0.5);
    let hs = blade_hash(seed * 91.7);
    let stemAz = inst.a.w + hs * 6.2832;
    let out0 = vec3f(cos(stemAz), 0.0, sin(stemAz));
    let side0 = vec3f(-out0.z, 0.0, out0.x);
    let stemH = (0.08 + hs * 0.07) * size;
    let stemBend = 0.15 + hs * 0.25;
    let foot = vec3f(base.x, groundY - 0.007, base.y);
    let node1 = foot + out0 * (stemBend * stemH * 0.3025) + up * (stemH * (0.55 - stemBend * 0.166375));
    let node2 = foot + out0 * (stemBend * stemH) + up * (stemH * (1.0 - stemBend * 0.55));
    if (organ < 0.5) {
      let mid = select(select(node2, node1, t < 0.8), foot, t < 0.3);
      pos = mid + side0 * across * max(0.0016 * size * (1.0 - 0.6 * t), thin);
      let along = normalize(select(node2 - node1, node1 - foot, t < 0.3));
      normal = normalize(cross(along, side0) + side0 * across * 0.32);
      shadeT = t * 0.6;
      stemTint = 1.0;
    } else {
      let s = 0.92 - 0.2 * (organ - 1.0);
      let at = select(mix(node1, node2, (s - 0.55) / 0.45), mix(foot, node1, s / 0.55), s < 0.55);
      let turn = select(-1.0, 1.0, (organ - 2.0 * floor(organ / 2.0)) > 0.5);
      let leafAz = stemAz + turn * (1.5708 + (h - 0.5) * 0.7) + organ * 0.35;
      let outL = vec3f(cos(leafAz), 0.0, sin(leafAz));
      let acrossL = vec3f(-outL.z, 0.0, outL.x);
      let len = (0.05 + h * 0.03) * size * (1.15 - 0.45 * s);
      let rise = 0.35 + h * 0.35;
      let dir = outL * cos(rise) + up * sin(rise);
      let width = len * (0.22 + h * 0.1) * select(select(0.0, 1.0, t < 0.9), 0.18, t < 0.01);
      pos = at + dir * (len * t) - up * (0.35 * len * t * t) + acrossL * across * max(width, thin);
      let along = normalize(dir - up * (0.7 * t));
      normal = normalize(cross(along, acrossL) + acrossL * across * 0.32);
      shadeT = 0.35 + 0.65 * t;
    }
    pos.y += dot(pos.xz - base, slope);
    wind = 0.5;
  } else {
    // A grass blade or a sour-fig finger, arching out under its own weight.
    root.y += dot(root.xz - base, slope) - 0.007;
    let isGrass = kind < 0.5;
    var height = select(0.06 + h * 0.05, 0.08 + h * 0.15, isGrass);
    height *= size * lenScale;
    let bend = select(0.55 + lean * 0.3, lean * 1.12, isGrass);
    var width = select(0.011 + h * 0.004, 0.005 + h * 0.004, isGrass);
    width *= select(0.38 + 2.5 * t * (1.0 - t), 1.0 - t * 0.65, isGrass);
    let twist = (h - 0.5) * 1.6 * t;
    let across3 = side * cos(twist) + out1 * sin(twist);
    pos = root + out1 * (bend * height * t * t) + up * (height * (t - bend * 0.55 * t * t))
      + across3 * across * max(width, thin);
    let along = normalize(out1 * (2.0 * bend * t) + up * (1.0 - bend * 1.1 * t));
    normal = normalize(cross(along, across3) + across3 * across * 0.32);
    wind = select(0.25, 1.0, isGrass);
  }

  // Colour along the organ: dark at the root, straw tips on some blades,
  // figs reddening at the tips, leaves mottled.
  let tintRG = unpack2x16float(inst.tintRG);
  let tintB = unpack2x16float(inst.tintBGrow).x;
  let k = 0.42 + 0.58 * smoothstep(0.0, 0.6, select(shadeT, t, shadeT < 0.0));
  var tint = vec3f(tintRG, tintB) * k * mix(vec3f(1.0), vec3f(0.85, 0.78, 0.6), stemTint);
  if (restioT > 0.5) {
    // Olive to bronze culms, tan sheaths and seed tips.
    tint = mix(tint * vec3f(0.85, 0.85, 0.55), vec3f(0.3, 0.24, 0.13) * k, smoothstep(0.75, 1.0, t) * (0.4 + 0.5 * h));
  } else if (kind < 0.5 && inst.form == COVER_FORM_PLAIN) {
    tint = mix(tint, vec3f(0.36, 0.3, 0.17) * k, step(0.62, h) * smoothstep(0.45, 1.0, t) * 0.8);
  } else if (kind > 1.5 && kind < 2.5) {
    tint = mix(tint, vec3f(0.2, 0.06, 0.04), smoothstep(0.6, 1.0, t) * 0.5);
  } else if (kind > 2.5) {
    // Dry leaves are dull grey-browns more than terracotta, a few weathered
    // to silver-grey or rotted dark; twigs bleached grey (photo 08), not black.
    let h2 = fract(h * 13.7);
    tint = mix(tint, vec3f(0.12, 0.1, 0.08), 0.35) * (0.62 + 0.5 * h);
    tint = mix(tint, vec3f(0.16, 0.15, 0.135), step(0.8, h2) * 0.7);
    tint = mix(tint, tint * 0.5, step(h2, 0.15));
    if (h < 0.2) { tint = mix(vec3f(0.1, 0.085, 0.07), vec3f(0.24, 0.22, 0.2), h2) * (0.75 + 0.5 * smoothstep(0.1, 0.7, t)); }
  }

  // Leaves on the ground are lit as the ground is, not as a tuft's root.
  let anchorY = select(groundY, groundY - 0.1, kind > 2.5);
  return CoverVertex(pos, normal, tint, wind, anchorY);
}

// Clump vertex of corner c (0..2) of triangle tri (0..14): clumpGeometry's
// index list, [0, 2, 1, 1, 2, 3, 2, 4, 3] per organ.
export fn cover_corner(tri: u32, c: u32) -> u32 {
  var order = array<u32, 9>(0u, 2u, 1u, 1u, 2u, 3u, 2u, 4u, 3u);
  return (tri / 3u) * 5u + order[(tri % 3u) * 3u + c];
}

// The clump in the wind and the cat's push: the wind scaled by the organ's
// share (near-ground.js), the push in full, as deform_instance_vertex.
export fn cover_deform(rest: vec3f, root: vec2f, anchorY: f32, wind: f32, motion: MotionState, cullFlags: u32) -> vec3f {
  let windOn = (cullFlags & CULL_WIND) != 0u && motion.windParams.w > 0.5;
  if (!windOn) {
    return rest;
  }
  var p = rest + wind_offset(rest, anchorY, FLAG_PLIANT, motion) * wind;
  p += cat_push_offset(p, root, anchorY, motion);
  return p;
}
