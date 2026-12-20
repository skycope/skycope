// The cat in the joined frame: the live coat (src/cat-coat.js) ported from
// GLSL, drawn into the core's hdr, motion and depth before the sea (so the
// sea's shallow-water blend sees it as land, and the swimming cat is seen
// through the water as the land is).
//
// Entry points:
//   cs_bake     the coat colour per vertex (bakeShellColours, COAT_FILTERED)
//   vs_cast     depth of the coarse mesh into the cat's own sun map
//   vs_ground / fs_ground   the cat's shadow and contact on the ground
//               (cat-ground.js createContactShadow), multiplying the land
//   vs_ghost / fs_ghost     the see-through silhouette (ghostMaterial)
//   vs_body / fs_body       the coat (coatMaterial), per pixel or baked
//   vs_shell / fs_shell     the fur shells (coatMaterial shell: true)
//
// Space: positions are coast metres (the cat is built under an unmirrored
// group); lighting is in Three world space (coast_to_world_dir), as the
// core's shading. JS prepends the cat's constants (CAT_HEAD, CAT_HEAD_SCALE,
// CAT_MUZZLE, CAT_NOSE, CAT_NOSE_RADII, CAT_LOFT, BAKE_COUNT).
import { FrameUniforms, CULL_MOTION, SHADE_SHORE_BED } from "../../core/shaders/common.wgsl";
import { d_shore } from "../../core/shaders/surface-common.wgsl";
import {
  INV_PI, PbrIblResult, eval_pbr_ibl, eval_sky_sh, sample_shadow_hook, apply_fog,
  compute_motion, coast_to_world_dir, position_from_depth
} from "../../core/shaders/shade-common.wgsl";

struct CatVertex {
  pos: vec4f, normal: vec4f, skinIndex: vec4f, skinWeight: vec4f,
  coat: vec4f, region: vec4f, fur: vec4f, comb: vec4f,
}

struct CatU {
  face: vec4f,      // time, blink, pupil, eyeshine
  gaze: vec4f,      // gaze xy, jaw, wet
  wind: vec4f,      // xyz wind (cat body frame), w: ground y
  bounce: vec4f,    // rgb: light the ground returns, w: own shadow on
  shell: vec4f,     // shellCount, furLength, pixelAngle, soak
  water: vec4f,     // level, slope x, slope z, in water
  mode: vec4f,      // x: baked colours, y: ghost on, z: ghost level, w: shells drawn
  lamp: vec4f,      // boat lantern (unused yet)
  shadow: mat4x4f,  // catShadowMatrix (bias * proj * view), coast
  plot: vec4f,      // ground patch centre xz, size, cat scale
  body: vec4f,      // contact: x, z, heading, strength
  paws: array<vec4f, 4>,
  ground: vec4f,    // x: shadow span, y: sky luminance on level ground, z: sun luminance, w: forward push of faded shells
  eyeFwd: vec4f,    // camera forward (coast), w: 0
}

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var<uniform> cat: CatU;
@group(0) @binding(2) var<storage, read> verts: array<CatVertex>;
@group(0) @binding(3) var<storage, read> bones: array<mat4x4f>;
@group(0) @binding(4) var<storage, read> prevBones: array<mat4x4f>;
@group(0) @binding(5) var<storage, read> baked: array<vec4f>;
@group(0) @binding(6) var sunShadow: texture_depth_2d_array;
@group(0) @binding(7) var cmp: sampler_comparison;
@group(0) @binding(8) var catMap: texture_depth_2d;
@group(0) @binding(9) var visTex: texture_2d<u32>;
@group(0) @binding(10) var sceneDepth: texture_depth_2d;

// ---- small helpers ------------------------------------------------------
fn ss(a: f32, b: f32, x: f32) -> f32 {
  let t = clamp((x - a) / (b - a), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}
fn lin(c: vec3f) -> vec3f { return c * c * (c * 0.3 + 0.7); }
fn band(v: f32, width: f32) -> f32 { return 1.0 - ss(width * 0.5, width, abs(v)); }
fn c_hash(q: vec3f) -> f32 {
  var p = fract(q * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
fn c_noise(x: vec3f) -> f32 {
  let i = floor(x);
  var f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(c_hash(i), c_hash(i + vec3f(1, 0, 0)), f.x),
                 mix(c_hash(i + vec3f(0, 1, 0)), c_hash(i + vec3f(1, 1, 0)), f.x), f.y),
             mix(mix(c_hash(i + vec3f(0, 0, 1)), c_hash(i + vec3f(1, 0, 1)), f.x),
                 mix(c_hash(i + vec3f(0, 1, 1)), c_hash(i + vec3f(1, 1, 1)), f.x), f.y), f.z);
}
fn lum(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }

// ---- the coat's pattern (cat-coat.js PATTERN_GLSL coatAt) ----------------
// grain: how much of the colour is banded hair (not marks, white or leather).
struct Coat { colour: vec3f, dark: f32, pale: f32, pad: f32, nose: f32, mouth: f32, grain: f32 }

// The coat: a ticked (agouti) tabby, after the cat in reference photos
// 69-72. Every hair is banded (dark tip, ochre band, grey root), so the body
// reads as fine salt-and-pepper grain with no bold stripes; where the tips
// crowd (the back, the spine line) it darkens, where the bands show (lower
// flanks, legs) it warms. The bold marks are on the face (the M, the eye
// lines), the tail (rings to a black tip) and faint bars on the legs; white
// on the chin, muzzle and fore toes; ochre on the nose bridge.
// All in the bind pose (metres, +z forward, +y up, origin mid-back), so the
// coat rides the skin; CAT_COAT_SEED shifts every noise field.
const TIP = vec3f(0.06, 0.055, 0.05);
const BAND = vec3f(0.6, 0.5, 0.38);
const ROOT = vec3f(0.44, 0.43, 0.42);
const BUFF = vec3f(0.72, 0.65, 0.55);
const WHITE = vec3f(0.9, 0.88, 0.84);
const MARK = vec3f(0.085, 0.07, 0.058);

// A patch of ticked hair. tips: the share of dark tips, bands: of ochre
// bands, buff: how far the grey roots warm to buff. v: where along the hair
// this spot sees (0 tip side), around its patch's mean vm; vis: how much of
// the hair-scale grain one pixel resolves (0: only the patch's mean shows).
fn ticked(v: f32, vm: f32, tips: f32, bands: f32, buff: f32, vis: f32) -> vec3f {
  let shift = (vm - 0.5) * 1.2;
  let darkMean = clamp(tips - shift, 0.0, 1.0);
  let goldMean = clamp(bands + shift, 0.0, 1.0 - darkMean);
  let dark = mix(darkMean, 1.0 - ss(tips - 0.06, tips + 0.06, v), vis);
  let gold = mix(goldMean, ss(0.94 - bands, 1.06 - bands, v) * (1.0 - dark), vis);
  var col = mix(lin(ROOT), lin(BUFF), buff);
  return col * (1.0 - dark - gold) + lin(BAND) * gold + lin(TIP) * dark;
}

// footprint: length(fwidth(p)) from the caller; filtered: the bake's
// COAT_FILTERED (no hair-sized detail).
fn coat_at(p0: vec3f, region: vec4f, n: vec3f, flow: vec3f, nose0: f32, mouth: f32, footprint: f32, filtered: bool) -> Coat {
  var p = p0;
  var nose = nose0;
  let lie = normalize(flow + vec3f(1e-5));
  var hairVis = 0.0;
  var tuftVis = 0.0;
  if (!filtered) {
    hairVis = 1.0 - ss(0.0005, 0.0022, footprint);
    tuftVis = 1.0 - ss(0.0018, 0.0065, footprint);
  }
  // Noise space squashed along the lie: tufts and hairs are long and thin.
  let ps = p + CAT_COAT_SEED;
  let q = ps - lie * dot(ps, lie) * 0.72;
  var feather = 0.0;
  if (tuftVis > 0.0) {
    feather = (c_noise(q * 620.0) + c_noise(q * 620.0 + lie * 1.7)) * 0.5 - 0.5;
    p += lie * feather * 0.006 * tuftVis * (1.0 - clamp(nose, 0.0, 1.0));
  }
  // Where along the hair each spot shows: tufts parting (cm), single hairs
  // (sub-mm), and broad drifts of tip-heavy fur that still show at a distance.
  var vm = 0.5 + (c_noise(ps * vec3f(55.0, 55.0, 40.0)) - 0.5) * 0.5;
  if (!filtered) { vm += (c_noise(q * 190.0) - 0.5) * 1.05 * (1.0 - ss(0.003, 0.008, footprint)); }
  var v = vm + feather * 0.9 * tuftVis;
  var hair = 0.0;
  if (hairVis > 0.0) { hair = (c_noise(q * 1500.0) - 0.5) * 1.3 * hairVis; }
  v += hair;
  let vis = max(hairVis, tuftVis * 0.6);
  let head = region.x;
  let leg = region.y;
  let tail = region.z;
  let paw = region.w;
  let body = clamp(1.0 - head - leg - tail - paw, 0.0, 1.0);
  var tips = 0.42;
  var bands = 0.14;
  var buff = 0.0;
  var mark = 0.0;
  var white = 0.0;
  var pad = 0.0;
  let wob = (c_noise(ps * vec3f(12.0, 12.0, 30.0)) - 0.5) * 0.006;
  if (body > 0.01) {
    // Saddle: tips crowd along the back, thin out down the flanks.
    let up = ss(-0.1, 0.9, n.y);
    var bt = mix(0.42, 0.62, up);
    var bb = mix(0.16, 0.08, up);
    let belly = 1.0 - ss(-0.065, -0.03, p.y);
    bt *= 1.0 - belly * 0.85;
    bb = mix(bb, 0.3, belly);
    let throat = ss(0.12, 0.17, p.z) * (1.0 - ss(-0.03, 0.025, p.y)) * (1.0 - ss(0.008, 0.03, abs(p.x)));
    // Spine line: a dark seam of tips from the withers to the tail root.
    let spineW = mix(0.005, 0.0085, c_noise(ps * vec3f(30.0, 30.0, 9.0)));
    let spine = band(p.x + wob, spineW) * ss(0.7, 0.92, n.y) * ss(-0.19, -0.15, p.z) * (1.0 - ss(0.13, 0.17, p.z));
    // Ghost barring: shoulders and haunches only, barely there.
    let warp = (c_noise(ps * 22.0) - 0.5) * 1.6;
    let side = ss(0.25, 0.6, abs(n.x)) * (1.0 - belly);
    let shoulder = ss(0.06, 0.1, p.z) * (1.0 - ss(0.15, 0.18, p.z));
    let haunch = 1.0 - ss(-0.11, -0.07, p.z);
    let bars = band(fract(p.z * 46.0 - p.y * 10.0 + warp) - 0.5, 0.22) * (shoulder + haunch) * side
      * ss(0.35, 0.7, c_noise(ps * vec3f(30.0, 70.0, 30.0)));
    tips += (bt - 0.42) * body;
    bands += (bb - 0.14) * body;
    buff += max(belly * 0.75, throat * 0.6) * body;
    mark += max(spine * 0.85, bars * 0.2) * body;
    white += throat * 0.2 * body;
  }
  if (head > 0.01) {
    let h = (p - CAT_HEAD) / CAT_HEAD_SCALE;
    let ax = abs(h.x);
    let front = ss(0.0, 0.025, h.z);
    let crown = ss(0.012, 0.026, h.y);
    // The M and the fine lines running back over the crown.
    let m = band(fract(h.x * 84.0 + 0.5 + sin(h.y * 150.0) * 0.12 + (c_noise(h * 180.0) - 0.5) * 0.25) - 0.5, 0.2) * (1.0 - ss(0.018, 0.034, ax));
    var hd = m * crown * mix(0.5, 0.8, front) * ss(0.2, 0.55, c_noise(h * vec3f(60.0, 25.0, 60.0)) + 0.2);
    let eye = vec2f(ax - 0.028, h.y - 0.0062);
    let mascara = band(eye.y + eye.x * 0.25, 0.0026) * ss(-0.002, 0.003, eye.x) * (1.0 - ss(0.006, 0.026, eye.x)) * step(h.z, 0.036);
    let swirl = band(h.y + 0.012 + (ax - 0.03) * 0.55, 0.0032) * ss(0.022, 0.036, ax) * (1.0 - ss(0.0, 0.03, h.z + 0.012));
    hd = max(hd, max(mascara, swirl * 0.8));
    // Pale rims round the eyes, white muzzle, whisker pads and chin.
    let goggle = band(length(vec2f(ax - 0.018, (h.y - 0.0038) * 1.35)) - 0.0122, 0.0022) * front;
    let muzzle = (1.0 - ss(-0.028, -0.021, h.y)) * ss(0.024, 0.036, h.z - CAT_MUZZLE);
    // Only under the jaw: the throat behind it is buff, not a white bib.
    let chin = (1.0 - ss(-0.031, -0.025, h.y)) * ss(0.004, 0.02, h.z);
    let cheek = band(ax - 0.013 + (h.y + 0.004) * 0.28, 0.008) * front * (1.0 - ss(-0.016, 0.002, h.y));
    // Ochre nose bridge, narrow between the eyes, fading out under them
    // into the cheeks.
    let bridge = (1.0 - ss(0.003, 0.016, ax)) * ss(-0.016, -0.01, h.y) * (1.0 - ss(0.004, 0.016, h.y)) * ss(0.024, 0.036, h.z);
    let warm = (1.0 - ss(0.008, 0.034, length(vec2f(ax - 0.012, (h.y + 0.008) * 1.4)))) * front * 0.6;
    // Whisker spots on the pads.
    let padv = vec2f(ax - 0.004, h.y + 0.022);
    var spot = 1.0 - ss(0.00055, 0.0009, length(vec2f(fract((h.z - 0.03 - CAT_MUZZLE) * 360.0) - 0.5, fract(padv.y * 360.0 + 0.5) - 0.5) / 360.0));
    spot *= ss(0.0, 0.003, ax - 0.003) * ss(-0.028, -0.024, h.y) * (1.0 - ss(-0.021, -0.017, h.y)) * ss(0.034, 0.038, h.z - CAT_MUZZLE);
    hd = max(hd, spot * 0.6);
    // The lip line shows only at the front; along the sides the pads hide it.
    hd = max(hd, ss(0.55, 0.9, mouth) * 0.75 * (1.0 - ss(0.005, 0.012, ax)));
    let wh = max(muzzle, chin) * (1.0 - hd);
    // Short face fur shows its ochre bands more; the brow keeps dark tips.
    let ochre = max(bridge, warm);
    tips += (mix(0.4, 0.52, crown) * (1.0 - ochre * 0.5) - 0.42) * head;
    bands += (mix(0.12, 0.6, ochre) - 0.14) * head;
    let pads = (1.0 - ss(-0.024, -0.017, h.y)) * ss(0.028, 0.038, h.z - CAT_MUZZLE) * (1.0 - muzzle);
    buff += max(max(goggle * 0.5, cheek * 0.55), pads * 0.8) * head;
    mark += hd * head;
    white += wh * head;
  }
  if (leg > 0.01) {
    // Legs warm to ochre below; faint bars round the outside, pale inside.
    let low = 1.0 - ss(-0.15, -0.06, p.y);
    let inner = ss(0.2, 0.8, -n.x * sign(p.x));
    let warp = (c_noise(ps * 70.0) - 0.5) * 0.3;
    let bar = abs(fract(p.y * mix(34.0, 44.0, low) + p.z * 5.0 + warp) - 0.5) * 2.0;
    let width = mix(0.14, 0.24, c_noise(ps * vec3f(40.0, 90.0, 40.0)));
    let ld = (1.0 - ss(width * 0.4, width * 1.3, bar)) * ss(0.3, 0.6, c_noise(ps * vec3f(50.0, 20.0, 50.0)) + 0.2)
      * (1.0 - ss(-0.04, 0.02, p.y)) * (1.0 - inner * 0.8) * mix(0.42, 0.2, low);
    tips += (mix(0.4, 0.28, low) * (1.0 - inner * 0.5) - 0.42) * leg;
    bands += (mix(0.16, 0.26, low) - 0.14) * leg;
    buff += inner * 0.55 * leg;
    mark += ld * leg;
  }
  if (paw > 0.01) {
    let sole = (1.0 - ss(-0.85, -0.6, n.y)) * (1.0 - ss(-0.2015, -0.1985, p.y));
    pad = sole * paw;
    // White toes in front, cream behind.
    let fore = ss(-0.02, 0.02, p.z);
    tips += (0.15 - 0.42) * paw;
    bands += (0.2 - 0.14) * paw;
    buff += paw;
    white += mix(0.35, 0.95, fore) * paw;
  }
  if (tail > 0.01) {
    let s = clamp((-0.165 - p.z) / 0.3, 0.0, 1.0);
    let ring = abs(fract(s * (6.5 + s * 2.5) + c_noise(ps * 40.0) * 0.15) - 0.5) * 2.0;
    var td = 1.0 - ss(0.25, 0.62 + s * 0.12, ring);
    // Rings fade out at the root and wrap the tail only near the tip.
    td *= ss(0.08, 0.35, s) * mix(0.45, 0.95, s) * mix(ss(-0.6, 0.4, n.y), 1.0, ss(0.45, 0.8, s));
    let spine = ss(0.35, 0.85, n.y) * (1.0 - ss(0.5, 0.8, s)) * 0.6;
    td = max(max(td, spine), ss(0.86, 0.93, s));
    let under = 1.0 - ss(-0.9, -0.3, n.y);
    tips += (0.48 - 0.42) * tail;
    bands += (mix(0.12, 0.26, under) - 0.14) * tail;
    buff += under * 0.5 * tail;
    mark += td * tail;
  }
  tips = clamp(tips, 0.0, 0.9);
  bands = clamp(bands, 0.0, 0.9);
  buff = clamp(buff, 0.0, 1.0);
  mark = clamp(mark, 0.0, 1.0);
  white = clamp(white, 0.0, 1.0);
  var col = ticked(v, vm, tips, bands, buff, vis);
  // Marks are tip-dark hairs: the grain still shows through faintly.
  col = mix(col, lin(MARK) * (0.85 + v * 0.35), mark);
  col = mix(col, lin(WHITE) * (0.94 + v * 0.1), white * (1.0 - mark));
  col = mix(col, lin(vec3f(0.24, 0.15, 0.14)), pad);
  if (head >= 0.3) {
    let h = (p - CAT_HEAD) / CAT_HEAD_SCALE - CAT_NOSE;
    var hn = h / (CAT_NOSE_RADII + 0.15 * CAT_LOFT);
    hn.x *= 1.0 + (1.0 - ss(-0.9, 0.3, hn.y)) * 0.6;
    let rim = ss(1.22, 1.42, length(hn));
    let nostril = 1.0 - ss(0.0009, 0.0015, length(vec2f(abs(h.x) - 0.0026, (h.y + 0.0016) * 1.6)));
    // Brick-pink leather, outlined dark.
    var leather = mix(lin(vec3f(0.48, 0.35, 0.32)), lin(vec3f(0.12, 0.08, 0.07)), max(rim * 0.8, nostril));
    leather *= 0.9 + c_hash(floor(p * 4000.0)) * 0.2;
    let leatherMask = (1.0 - ss(1.35, 1.55, length(hn))) * ss(-0.001, 0.002, h.z) * step(0.3, head);
    col = mix(col, leather, leatherMask);
    let philtrum = band(h.x, 0.0007) * (1.0 - ss(-0.006, -0.004, h.y)) * ss(-0.0085, -0.0065, h.y) * step(0.3, head);
    col = mix(col, lin(vec3f(0.14, 0.1, 0.08)), philtrum * 0.8);
    nose = max(nose, leatherMask);
  }
  var c: Coat;
  c.colour = col;
  c.dark = max(mark, 1.0 - ss(tips - 0.1, tips + 0.1, v));
  c.pale = max(white, buff);
  c.pad = pad;
  c.grain = (1.0 - mark) * (1.0 - white) * (1.0 - pad) * (1.0 - nose);
  c.nose = nose;
  c.mouth = mouth;
  return c;
}

// ---- bake: one colour per vertex (bakeShellColours) ---------------------
@group(0) @binding(11) var<storage, read> bakeVerts: array<CatVertex>;
@group(0) @binding(12) var<storage, read_write> bakeOut: array<vec4f>;

@compute @workgroup_size(64)
fn cs_bake(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= arrayLength(&bakeVerts)) { return; }
  let v = bakeVerts[i];
  var colour: vec3f;
  var grain = 0.0;
  if (v.coat.w > 1.5) {
    colour = select(lin(vec3f(0.31, 0.275, 0.23)), lin(vec3f(0.85, 0.81, 0.74)), v.coat.z > 0.5);
    grain = select(1.0, 0.0, v.coat.z > 0.5);
  } else {
    let c = coat_at(v.coat.xyz, v.region, v.normal.xyz, v.comb.xyz, v.fur.w, v.fur.z, 1.0, true);
    colour = c.colour;
    grain = c.grain;
  }
  bakeOut[i] = vec4f(colour, grain);
}

// ---- skinning -----------------------------------------------------------
fn skin_matrix(v: CatVertex, now: bool) -> mat4x4f {
  let i = vec4u(v.skinIndex);
  let w = v.skinWeight;
  if (now) {
    return bones[i.x] * w.x + bones[i.y] * w.y + bones[i.z] * w.z + bones[i.w] * w.w;
  }
  return prevBones[i.x] * w.x + prevBones[i.y] * w.y + prevBones[i.z] * w.z + prevBones[i.w] * w.w;
}
fn m3(m: mat4x4f) -> mat3x3f { return mat3x3f(m[0].xyz, m[1].xyz, m[2].xyz); }

// Below the water (cat.water: level, in water in w) a body is seen where
// the surface bends its light: shallower than it is (water's index, 1.33)
// and swaying with the ripples over it, more the deeper it lies.
fn seen_through_water(p: vec3f) -> vec3f {
  let depth = cat.water.x - p.y;
  if (cat.water.w < 0.5 || depth <= 0.0) { return p; }
  let t = cat.face.x;
  let sway = vec2f(sin(t * 3.1 + p.x * 23.0 + p.z * 7.0), sin(t * 2.6 + p.z * 21.0 - p.x * 9.0)) * 0.22;
  return vec3f(p.x + sway.x * depth, cat.water.x - depth * 0.75, p.z + sway.y * depth);
}
// What the water between the eye and a submerged point takes out (m below
// the level): red first, a green-blue veil over the deeper body (photo 40).
fn under_water_tint(p: vec3f) -> vec3f {
  let depth = cat.water.x - p.y;
  if (cat.water.w < 0.5 || depth <= 0.0) { return vec3f(1.0); }
  return mix(vec3f(1.0), vec3f(0.5, 0.8, 0.78), 1.0 - exp(-depth * 9.0));
}

// Where the surface meets the fur: a thin bright line of sky caught in the
// meniscus, the soaked fur just under it darker; under water, the ripples
// overhead focus the sun into moving bright veins. rgb multiplies the
// colour; w is how much of the sky's light the meniscus adds.
fn waterline_light(p: vec3f) -> vec4f {
  let t = cat.face.x;
  // The surface is never flat against the body: small ripples lap at it.
  let lap = 0.003 * sin(p.x * 37.0 + p.z * 11.0 + t * 5.3) + 0.002 * sin(p.z * 41.0 - p.x * 17.0 - t * 4.1);
  let depth = cat.water.x + lap - p.y;
  if (cat.water.w < 0.5 || depth < -0.02) { return vec4f(1.0, 1.0, 1.0, 0.0); }
  let broken = 0.35 + 0.65 * smoothstep(-0.3, 0.8, sin(p.x * 53.0 - p.z * 29.0 + t * 2.3));
  let line = exp(-(depth / 0.0018) * (depth / 0.0018)) * broken;
  let soaked = smoothstep(-0.004, 0.006, depth) * (1.0 - smoothstep(0.03, 0.08, depth));
  let veins = abs(sin(p.x * 31.0 + t * 1.9 + sin(p.z * 23.0 - t * 1.3))) * abs(sin(p.z * 29.0 - t * 1.6 + sin(p.x * 19.0 + t)));
  let caustic = select(0.0, (1.0 - smoothstep(0.0, 0.25, veins)) * exp(-depth * 6.0), depth > 0.0);
  let mul = (1.0 - 0.35 * soaked) * (1.0 + 0.5 * caustic);
  return vec4f(vec3f(mul), line * 0.22);
}

// The wet line (VERTEX_PARS): fur below the soak height is wet.
fn vertex_wet(p: vec3f) -> f32 {
  let wet = cat.gaze.w;
  let soak = cat.shell.w;
  if (soak > -0.25 && wet < 1.0) {
    let soakLine = soak + 0.006 * sin(dot(p.xz, vec2f(310.0, 170.0))) + 0.004 * sin(dot(p.xz, vec2f(-97.0, 223.0)) + p.y * 150.0);
    return max(wet, 1.0 - ss(soakLine - 0.012, soakLine + 0.012, p.y));
  }
  return wet;
}

// The cat's own map: coast -> [0,1]^3 (bias * proj * view).
fn cat_map_coord(p: vec3f) -> vec3f {
  let c = cat.shadow * vec4f(p, 1.0);
  return c.xyz / c.w;
}
// catShadow(coord, bias): 4 taps 1.5 texels apart.
fn cat_shadow(c: vec3f, bias: f32) -> f32 {
  if (cat.bounce.w < 0.5) { return 1.0; }
  if (c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0) { return 1.0; }
  let texel = 1.0 / vec2f(textureDimensions(catMap));
  var lit = 0.0;
  for (var i = 0; i < 4; i++) {
    let o = vec2f(f32(i & 1) - 0.5, f32(i >> 1u) - 0.5) * texel * 1.5;
    let uv = vec2f(c.x, 1.0 - c.y) + vec2f(o.x, -o.y);
    lit += textureSampleCompareLevel(catMap, cmp, uv, c.z - bias);
  }
  return lit * 0.25;
}

// ---- own sun map: depth only -------------------------------------------
@vertex fn vs_cast(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  let v = verts[vi];
  let p = (skin_matrix(v, true) * vec4f(v.pos.xyz, 1.0)).xyz;
  let c = cat_map_coord(p);
  return vec4f(c.x * 2.0 - 1.0, c.y * 2.0 - 1.0, c.z, 1.0);
}

// ---- body ---------------------------------------------------------------
struct BodyOut {
  @builtin(position) clip: vec4f,
  @location(0) pos: vec3f,
  @location(1) prev: vec3f,
  @location(2) n: vec3f,
  @location(3) comb: vec3f,
  @location(4) coat: vec4f,
  @location(5) region: vec4f,
  @location(6) fur: vec4f,
  @location(7) bindNormal: vec3f,
  @location(8) combBind: vec3f,
  @location(9) wetGround: vec2f,
  @location(10) shadowCoord: vec3f,
  @location(11) bakedColour: vec4f, // rgb, w: grain
}

@vertex fn vs_body(@builtin(vertex_index) vi: u32) -> BodyOut {
  let v = verts[vi];
  let s = skin_matrix(v, true);
  let sp = skin_matrix(v, false);
  var o: BodyOut;
  o.pos = (s * vec4f(v.pos.xyz, 1.0)).xyz;
  o.prev = seen_through_water((sp * vec4f(v.pos.xyz, 1.0)).xyz);
  o.n = normalize(m3(s) * v.normal.xyz);
  o.comb = normalize(m3(s) * v.comb.xyz + vec3f(1e-6));
  o.coat = v.coat;
  o.region = v.region;
  o.fur = v.fur;
  o.bindNormal = v.normal.xyz;
  o.combBind = v.comb.xyz;
  o.wetGround = vec2f(vertex_wet(v.pos.xyz), o.pos.y - cat.wind.w);
  // A texel and a half out along the normal (cat-coat.js: shadow acne).
  o.shadowCoord = cat_map_coord(o.pos + o.n * 0.008);
  o.bakedColour = baked[vi];
  o.pos = seen_through_water(o.pos);
  o.clip = frame.viewProj * vec4f(o.pos, 1.0);
  return o;
}

// ghost: 0 where the cat is seen (the see-through silhouette is not drawn over it).
struct BodyPixel { @location(0) hdr: vec4f, @location(1) motion: vec4f, @location(2) ghost: vec4f }

fn ggx_spec(n: vec3f, v: vec3f, l: vec3f, rough: f32) -> f32 {
  let h = normalize(l + v);
  let a = rough * rough;
  let a2 = a * a;
  let nh = saturate(dot(n, h));
  let nl = saturate(dot(n, l));
  let nv = saturate(dot(n, v));
  let d = a2 / (3.14159265 * pow(nh * nh * (a2 - 1.0) + 1.0, 2.0));
  let gv = nl * sqrt(nv * nv * (1.0 - a2) + a2);
  let gl = nv * sqrt(nl * nl * (1.0 - a2) + a2);
  let vis = 0.5 / max(gv + gl, 1e-6);
  let f = 0.04 + 0.96 * pow(1.0 - saturate(dot(v, h)), 5.0);
  return f * vis * d;
}

@fragment fn fs_body(i: BodyOut, @builtin(front_facing) front: bool) -> BodyPixel {
  let wet = i.wetGround.x;
  let part = floor(i.coat.w + 0.5);
  var furSelfShadow = 1.0;
  var furT = vec3f(0.0, 1.0, 0.0);
  var furSheen = 1.0;
  var furGloss = 0.0;
  var furThin = 0.0;
  var furSoft = 1.0;
  var furIris = 0.0;
  var furRetro = 0.0;
  var furVelvet = 0.0;
  var furGrain = 0.0;
  var furTrans = vec3f(1.0, 0.45, 0.35);
  var eyeRough = 0.12;
  var furAO = i.fur.x;
  var coatColour: vec3f;
  let footprint = length(fwidth(i.coat.xyz));
  // (Derivatives first: the branches below are not uniform.)
  let eDir = normalize(i.coat.xyz);
  let q = eDir.xy - cat.gaze.xy * eDir.z;
  let ang = atan2(q.y, q.x + 1e-6);
  let arc = fwidth(ang);
  let side = select(1.0, -1.0, i.coat.w > 1.1);
  let aperture = vec2f(mix(0.075, 0.54, ss(0.18, 0.66, cat.face.z)), mix(0.46, 0.64, cat.face.z));
  let pupilDist = length(q / aperture);
  let pupilW = fwidth(pupilDist);
  let acrossBind = normalize(cross(i.combBind, i.bindNormal) + vec3f(1e-5));
  let phase = dot(i.coat.xyz, acrossBind) * 900.0;
  let phaseW = fwidth(phase);

  furSelfShadow = cat_shadow(i.shadowCoord, 0.0016);
  if (i.coat.w > 1.5) { furSelfShadow = mix(1.0, furSelfShadow, 0.45); }
  furSheen = 1.0 + wet * 1.2;
  if (part < 0.5) {
    var c: Coat;
    if (cat.mode.x > 0.5) {
      c.colour = i.bakedColour.rgb;
      c.grain = i.bakedColour.w;
      c.nose = ss(0.3, 0.7, i.fur.w);
      c.pad = 0.0;
    } else {
      c = coat_at(i.coat.xyz, i.region, normalize(i.bindNormal), i.combBind, i.fur.w, i.fur.z, footprint, false);
    }
    coatColour = c.colour;
    furGrain = c.grain;
    coatColour = mix(coatColour, lin(vec3f(0.36, 0.12, 0.13)), ss(0.3, 0.8, i.fur.z) * ss(0.0, 0.25, cat.gaze.z));
    furSheen *= 1.0 - c.nose - c.pad * 0.5;
    eyeRough = 0.45;
    furSoft = 1.0 - c.nose;
    furThin = 0.12;
    furVelvet = (1.0 - c.nose) * (1.0 - wet * 0.7);
  } else if (part < 1.5) {
    let e = eDir;
    let outer = e.x * side;
    let r = length(q);
    let iris = 1.0 - ss(0.9, 0.96, r);
    var fibre = 0.28;
    if (arc < 0.28) {
      let ray = q / max(r, 0.001);
      fibre += (c_noise(vec3f(ray * 7.0, r * 3.0)) - 0.5) * 0.34 * (1.0 - ss(0.06, 0.28, arc));
      fibre += (c_noise(vec3f(ray * 26.0, r * 2.5)) - 0.5) * 0.28 * (1.0 - ss(0.02, 0.09, arc));
    }
    var irisColour = mix(lin(vec3f(0.33, 0.33, 0.19)), lin(vec3f(0.5, 0.41, 0.23)), ss(0.2, 0.72, r));
    irisColour = mix(vec3f(dot(irisColour, vec3f(0.3, 0.55, 0.15))), irisColour, 0.72);
    irisColour *= 0.72 + fibre;
    irisColour *= 1.0 + band(r - 0.26, 0.09) * 0.15;
    irisColour *= 1.0 - ss(0.68, 0.92, r) * 0.85;
    let edge = clamp(pupilW * 0.5, 0.075, 1.0);
    let pupil = 1.0 - ss(1.0 - edge, 1.0 + edge, pupilDist);
    coatColour = mix(lin(vec3f(0.18, 0.14, 0.1)), irisColour, iris) * (1.0 - pupil * 0.98);
    furRetro = pupil * cat.face.w * 0.25;
    furGloss = 1.0;
    eyeRough = 0.1;
    furIris = iris * (1.0 - pupil);
    furAO = mix(0.5, 1.0, ss(0.2, 0.85, e.z));
    let upperRest = 0.52 + outer * 0.16 - outer * outer * 0.3;
    let lowerRest = -0.42 + outer * 0.14 + outer * outer * 0.3;
    let upper = mix(upperRest, lowerRest + 0.04, cat.face.y);
    let lower = mix(lowerRest, lowerRest + 0.1, cat.face.y);
    let lid = max(ss(upper - 0.03, upper + 0.03, e.y), 1.0 - ss(lower - 0.03, lower + 0.03, e.y));
    let rim = band(e.y - upper, 0.022) + band(e.y - lower, 0.02);
    // The skin lids hide all but a dark rim of this; a blink draws the
    // furred lid down over the globe.
    coatColour = mix(coatColour, mix(lin(vec3f(0.2, 0.17, 0.14)), lin(vec3f(0.5, 0.44, 0.36)), cat.face.y), lid);
    coatColour *= 1.0 - clamp(rim, 0.0, 1.0) * 0.8;
    furGloss *= 1.0 - lid;
    furIris *= 1.0 - lid;
    furRetro *= 1.0 - lid;
    let lidShade = 1.0 - ss(upper - 0.32, upper - 0.03, e.y);
    coatColour *= mix(0.84, 1.0, lidShade);
  } else {
    let u = i.coat.x;
    let vv = i.coat.y;
    let inner = step(0.5, i.coat.z) * (1.0 - ss(0.72, 0.92, abs(u)));
    let tick = c_noise(vec3f(u * 30.0, vv * 40.0, i.coat.z));
    var back = mix(lin(vec3f(0.25, 0.22, 0.185)), lin(vec3f(0.4, 0.36, 0.305)), tick);
    back *= 1.0 - ss(0.75, 1.0, vv) * 0.5;
    // Pink-grey skin; sparse pale hairs in strands from the base and the
    // inner edge; the rim is the back's dark fur turning over the edge.
    var skin = lin(vec3f(0.6, 0.48, 0.46)) * mix(0.75, 1.0, ss(0.0, 0.5, vv));
    let strand = ss(0.55, 0.8, c_noise(vec3f(u * 40.0, vv * 6.0, 1.0)));
    let tuft = max(ss(0.5, 0.85, abs(u)) * (1.0 - ss(0.3, 0.8, vv)), 1.0 - ss(0.05, 0.3, vv)) * strand;
    skin = mix(skin, lin(vec3f(0.78, 0.74, 0.67)), tuft * 0.8);
    skin = mix(skin, back * 0.8, ss(0.8, 0.95, abs(u)) + ss(0.88, 0.98, vv));
    coatColour = mix(back, skin, inner);
    furThin = mix(0.35, 1.1, inner) * (1.0 - vv * 0.3);
    furTrans = vec3f(1.0, 0.62, 0.52);
    furSheen = 1.0 - inner;
    furVelvet = 1.0 - inner;
    furAO *= mix(1.0, mix(0.45, 1.0, vv), inner);
  }
  if (part < 0.5 || part > 1.5) { coatColour *= 1.0 - wet * 0.45; }
  // BASE_COLOUR: roots in their own shade.
  if (part < 0.5) { coatColour *= 0.85; }
  let rough = mix(mix(0.85, 0.42, wet * step(part, 0.5)), eyeRough, furGloss);

  // Normal (Three world), two-sided as MeshStandard front faces only.
  var n = normalize(coast_to_world_dir(i.n));
  furT = normalize(coast_to_world_dir(i.comb));
  furT = normalize(furT - n * dot(furT, n) + vec3f(1e-5));
  if (i.coat.w < 0.5) {
    let clump = sin(phase) * (1.0 - ss(0.8, 2.5, phaseW));
    let across = normalize(cross(furT, n) + vec3f(1e-5));
    n = normalize(n + across * clump * mix(0.024, 0.10, wet) * min(i.fur.y, 1.0));
    furT = normalize(furT - n * dot(furT, n) + vec3f(1e-5));
  }
  let toEye = frame.eyeCoast.xyz - i.pos;
  let dist = max(length(toEye), 0.001);
  let V = coast_to_world_dir(toEye / dist);
  let L = frame.sunDir.xyz;
  let sunVis = sample_shadow_hook(sunShadow, cmp, frame, i.pos, i.n, 0.0);
  let litColor = frame.sunColor.rgb * sunVis * furSelfShadow;
  let diffuse = coatColour;

  var directDiffuse = vec3f(0.0);
  var directSpecular = vec3f(0.0);
  let nl = dot(n, L);
  let back = pow(saturate(dot(V, -L)), 3.0);
  directDiffuse += litColor * furTrans * back * furThin * diffuse * 1.3;
  if (furGloss > 0.5) {
    let irr = saturate(nl) * litColor;
    directDiffuse += irr * diffuse * INV_PI;
    directSpecular += irr * ggx_spec(n, V, L, max(rough, 0.0525));
    let caustic = furIris * ss(0.05, 0.4, nl) * (1.0 - ss(0.45, 0.9, nl));
    directDiffuse += litColor * diffuse * caustic * 0.12;
    directSpecular += litColor * vec3f(0.12, 0.22, 0.09) * furRetro * pow(max(dot(V, L), 0.0), 32.0);
  } else {
    let wrap = 0.45 * furSoft;
    let dif = clamp((nl + wrap) / ((1.0 + wrap) * (1.0 + wrap)), 0.0, 1.0);
    let scatter = vec3f(1.0, 0.75, 0.58) * max(0.0, dif - max(nl, 0.0)) * 0.6;
    directDiffuse += litColor * (vec3f(dif) + scatter) * diffuse * INV_PI;
    // Sun through the hair's pale bands: lit agouti fur glows ochre-gold
    // where the same fur in sky light alone reads grey-brown.
    directDiffuse += litColor * saturate(nl) * lin(BAND) * furGrain * 0.1 * INV_PI;
    let grazing = pow(1.0 - saturate(dot(n, V)), 4.0);
    directDiffuse += litColor * diffuse * grazing * (0.6 + 1.0 * back) * ss(-0.6, 0.25, nl) * 0.28 * furVelvet;
    let H = normalize(L + V);
    let t1 = normalize(furT + n * 0.15);
    let t2 = normalize(furT - n * 0.25);
    let th1 = dot(t1, H);
    let th2 = dot(t2, H);
    let s1 = pow(max(0.0, 1.0 - th1 * th1), 40.0);
    let s2 = pow(max(0.0, 1.0 - th2 * th2), 12.0);
    let sheen = (vec3f(s1) * 0.015 + diffuse * s2 * 0.08) * ss(0.0, 0.5, nl) * furSheen;
    directSpecular += litColor * sheen;
  }
  let ibl = eval_pbr_ibl(diffuse, n, V, rough, frame.skySH, true, true);
  var indirectDiffuse = ibl.diff;
  let indirectSpecular = ibl.spec;
  // lights_fragment_end: occlusion, the ground's light from below, rim.
  let groundAO = mix(0.72, 1.0, ss(0.0, 0.2, i.wetGround.y));
  // Sky light reaching into the coat is mostly lost among the dark tips
  // (the baked AO is only the body's own shape).
  indirectDiffuse *= furAO * groundAO * mix(1.0, 0.8, furVelvet);
  directDiffuse *= mix(1.0, furAO, 0.3);
  let downward = -n.y;
  let under = ss(-0.3, 0.7, downward) * (1.0 - 0.4 * ss(0.7, 1.0, downward));
  indirectDiffuse += cat.bounce.rgb * diffuse * under * furAO;
  let rim = pow(1.0 - saturate(dot(n, V)), 2.5) * (1.0 - furGloss);
  let grazingFlow = 1.0 - abs(dot(furT, V));
  let skyEdge = 0.5 + 0.5 * n.y;
  indirectDiffuse *= 1.0 + rim * (grazingFlow * 0.35 + skyEdge * 0.6) * (1.0 - wet * 0.55);

  let wl = waterline_light(i.pos);
  var colour = (directDiffuse + directSpecular + indirectDiffuse + indirectSpecular) * under_water_tint(i.pos) * wl.rgb;
  colour += eval_sky_sh(vec3f(0.0, 1.0, 0.0), frame.skySH) * wl.a;
  colour = apply_fog(colour, dist, -V, frame);
  let mot = compute_motion(frame, i.pos, i.prev);
  return BodyPixel(vec4f(max(colour, vec3f(0.0)), dist), mot, vec4f(0.0));
}

// ---- fur shells ---------------------------------------------------------
struct ShellOut {
  @builtin(position) clip: vec4f,
  @location(0) pos: vec3f,
  @location(1) n: vec3f,
  @location(2) coat: vec4f,
  @location(3) fur: vec4f,
  @location(4) combBind: vec3f,
  @location(5) colour: vec4f, // rgb, w: grain (Coat.grain)
  @location(6) shell: vec4f, // shell, shadow, fade, wet
}

@vertex fn vs_shell(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> ShellOut {
  let v = verts[vi];
  let s = skin_matrix(v, true);
  let wet = vertex_wet(v.pos.xyz);
  let shell = (f32(ii) + 1.0) / cat.shell.x;
  let furLength = cat.shell.y;
  let furLen = furLength * v.fur.y * (1.0 - wet * 0.45);
  var offset = v.normal.xyz * shell * furLen * (0.8 - wet * 0.3) + v.comb.xyz * shell * shell * furLen * 0.9;
  offset.y -= shell * shell * furLen * 0.25;
  let gust = 0.6 + 0.4 * sin(cat.face.x * 5.0 + dot(v.coat.xyz, vec3f(40.0, 25.0, 60.0))) * sin(cat.face.x * 1.7 + v.coat.z * 20.0);
  offset += cat.wind.xyz * shell * shell * furLength * v.fur.y * gust;
  var o: ShellOut;
  let base = (s * vec4f(v.pos.xyz, 1.0)).xyz;
  let nCoast = normalize(m3(s) * v.normal.xyz);
  let toEye = frame.eyeCoast.xyz - base;
  let viewDepth = max(dot(-toEye, cat.eyeFwd.xyz), 1e-3);
  let facing = abs(dot(nCoast, normalize(toEye)));
  let strandPixels = 0.00087 / (viewDepth * cat.shell.z);
  let inner = ii < 2u && strandPixels > 1.6;
  var offsetNow = m3(s) * offset;
  if (!(inner || v.coat.w > 0.5)) { offsetNow *= mix(1.35, 1.0, ss(0.06, 0.34, facing)); }
  let fade = select(1.0 - ss(0.2, 0.36, facing), 1.0, inner);
  var p = base + offsetNow;
  let sc = cat_map_coord(p + nCoast * 0.008);
  var shadow = 1.0;
  if (cat.bounce.w > 0.5 && sc.x > 0.0 && sc.x < 1.0 && sc.y > 0.0 && sc.y < 1.0) {
    shadow = textureSampleCompareLevel(catMap, cmp, vec2f(sc.x, 1.0 - sc.y), sc.z - 0.0024);
  }
  p = seen_through_water(p);
  o.pos = p;
  // Faded shells sink 2.4 cm behind the skin along the view (project_vertex).
  p += cat.eyeFwd.xyz * (1.0 - fade) * 0.024;
  o.clip = frame.viewProj * vec4f(p, 1.0);
  o.n = nCoast;
  o.coat = v.coat;
  o.fur = v.fur;
  o.combBind = v.comb.xyz;
  o.colour = baked[vi];
  o.shell = vec4f(shell, shadow, fade, wet);
  return o;
}

@fragment fn fs_shell(i: ShellOut) -> @location(0) vec4f {
  let shell = i.shell.x;
  let wet = i.shell.w;
  let shellPart = floor(i.coat.w + 0.5);
  let clumpScale = 1150.0;
  let sp = i.coat.xyz * clumpScale + select(vec3f(0.0), vec3f(0.0, 0.0, i.coat.z * 20.0), shellPart > 1.5);
  let footprint = length(fwidth(sp));
  let len = i.fur.y * (1.0 - wet * 0.3);
  if (len < 0.08 || (shellPart > 0.5 && shellPart < 1.5)) { discard; }
  let cell = floor(sp);
  var f = fract(sp) - 0.5;
  f -= (vec3f(c_hash(cell + 1.7), c_hash(cell + 3.1), c_hash(cell + 5.3)) - 0.5) * 0.5;
  let lie = normalize(i.combBind + vec3f(1e-5));
  f -= lie * dot(f, lie) * 0.8;
  let rnd = c_hash(cell);
  let strandLen = mix(0.5, 1.0, rnd) * min(1.0, len * 1.2);
  let radius = mix(0.55, 0.68, wet) * clamp(1.0 - shell / strandLen, 0.0, 1.0);
  let strand = (1.0 - ss(radius - 0.12, radius + 0.12, length(f))) * ss(0.0, 0.06, radius);
  var coverage = clamp(1.0 - shell / min(1.0, len * 1.2), 0.0, 1.0);
  coverage = coverage * coverage * 0.75;
  var alpha = mix(strand, coverage, ss(0.5, 1.4, footprint));
  alpha *= ss(0.05, 0.25, len) * i.shell.z;
  if (alpha < 0.03) { discard; }
  let shadow = i.shell.y;
  var colour = i.colour.rgb;
  // Agouti along each strand: grey root, an ochre band, a dark tip, with
  // the band and tip lengths varying strand to strand (the salt and pepper).
  let along = shell / strandLen;
  let tipLen = mix(0.18, 0.5, c_hash(cell + 7.7));
  let bandTop = 1.0 - tipLen;
  let tipM = ss(bandTop - 0.06, bandTop + 0.06, along);
  let bandM = ss(bandTop - mix(0.2, 0.35, c_hash(cell + 9.1)), bandTop - 0.08, along) * (1.0 - tipM);
  let banded = colour * (1.0 - tipM * 0.72) * mix(vec3f(1.0), vec3f(1.5, 1.22, 0.82), bandM);
  colour = mix(colour, banded, i.colour.w * (1.0 - ss(0.5, 1.4, footprint)));
  // Tufts (5 mm) of tip-heavy and band-heavy hair, where strands no longer resolve.
  let tq = (i.coat.xyz + CAT_COAT_SEED) - lie * dot(i.coat.xyz + CAT_COAT_SEED, lie) * 0.72;
  let tuft = c_noise(tq * 190.0) - 0.5;
  let tuftVis = i.colour.w * (1.0 - ss(6.0, 16.0, footprint)) * step(shellPart, 0.5);
  colour *= mix(vec3f(1.0), select(vec3f(1.0 + tuft * 0.8), vec3f(1.0 + tuft * 1.0, 1.0 + tuft * 0.75, 1.0 + tuft * 0.45), tuft > 0.0), tuftVis);
  colour *= mix(0.62, 0.97, shell);
  colour *= 1.0 - ss(0.7, 1.0, shell / strandLen) * 0.25;
  colour *= mix(1.0, shadow, 0.65) * (1.0 - wet * 0.45);
  let shellRim = mix(1.0, shadow, 0.5) * (1.0 - wet * 0.7) * (0.4 + 0.6 * shell);

  let n = normalize(coast_to_world_dir(i.n));
  let toEye = frame.eyeCoast.xyz - i.pos;
  let dist = max(length(toEye), 0.001);
  let V = coast_to_world_dir(toEye / dist);
  let L = frame.sunDir.xyz;
  let sunVis = sample_shadow_hook(sunShadow, cmp, frame, i.pos, i.n, 0.0);
  let sun = frame.sunColor.rgb * sunVis;
  // Lambert (RE_Direct_Shell), and the sky's irradiance.
  var c = sun * saturate(dot(n, L)) * colour * INV_PI;
  let back = pow(saturate(dot(V, -L)), 3.0);
  let edge = pow(1.0 - abs(dot(n, V)), 3.0);
  c += sun * colour * edge * (back * 1.6 + 0.1) * shellRim;
  c += eval_sky_sh(n, frame.skySH) * INV_PI * colour;
  c *= under_water_tint(i.pos);
  c = apply_fog(c, dist, -V, frame);
  return vec4f(max(c, vec3f(0.0)), alpha);
}

// ---- see-through silhouette --------------------------------------------
// The see-through silhouette's coverage, into its own mask: where the
// coarse mesh lies behind plants or ground, never through rock. Unjittered
// (the mask is shown after the resolve, untouched by its history). The
// body then clears the mask where the cat itself is seen; the colour goes
// on in display space after the tonemap, as the live game's does
// (actors-cat.js encodeGhost).
@vertex fn vs_ghost(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  let v = verts[vi];
  let p = (skin_matrix(v, true) * vec4f(v.pos.xyz, 1.0)).xyz;
  return frame.viewProjUnjittered * vec4f(p, 1.0);
}
@fragment fn fs_ghost(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let id = textureLoad(visTex, vec2i(pos.xy), 0).x;
  if ((id & 0x80000000u) == 0u && (id & 0x40000000u) != 0u) { discard; }
  return vec4f(1.0);
}
@vertex fn vs_ground(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(p[i], 0.0, 1.0);
}

const POISSON = array<vec2f, 12>(
  vec2f(-0.326, -0.406), vec2f(-0.840, -0.074), vec2f(-0.696, 0.457), vec2f(-0.203, 0.621),
  vec2f(0.962, -0.195), vec2f(0.473, -0.480), vec2f(0.519, 0.767), vec2f(0.185, -0.893),
  vec2f(0.507, 0.064), vec2f(0.896, 0.412), vec2f(-0.322, -0.933), vec2f(-0.792, -0.598));

fn ground_at(px: vec2i) -> vec3f {
  let d = textureLoad(sceneDepth, px, 0);
  return position_from_depth(frame, vec2u(px), d);
}

@fragment fn fs_ground(@builtin(position) fragPos: vec4f) -> @location(0) vec4f {
  let px = vec2i(fragPos.xy);
  let d = textureLoad(sceneDepth, px, 0);
  if (d <= 0.0) { discard; }
  let pos = position_from_depth(frame, vec2u(px), d);
  let patchUv = (pos.xz - cat.plot.xy) / cat.plot.z + 0.5;
  if (any(patchUv < vec2f(0.0)) || any(patchUv > vec2f(1.0))) { discard; }
  // The ground's normal from its neighbours' depths.
  let size = vec2i(textureDimensions(sceneDepth));
  let px1 = min(px + vec2i(1, 0), size - 1);
  let py1 = min(px + vec2i(0, 1), size - 1);
  let nCoast = normalize(cross(ground_at(py1) - pos, ground_at(px1) - pos));
  var nUp = nCoast;
  if (nUp.y < 0.0) { nUp = -nUp; }
  var poisson = POISSON;
  var shadow = 0.0;
  if (cat.bounce.w > 0.5) {
    let c = cat_map_coord(pos);
    if (c.x > 0.0 && c.x < 1.0 && c.y > 0.0 && c.y < 1.0 && c.z < 0.999) {
      let uv = vec2f(c.x, 1.0 - c.y);
      // Blockers: how far above the ground the cat is here.
      var found = 0.0;
      var blocker = 0.0;
      for (var k = 0; k < 12; k += 2) {
        let t = textureLoad(catMap, vec2i(clamp(uv + poisson[k] * 0.02, vec2f(0.0), vec2f(0.9999)) * vec2f(textureDimensions(catMap))), 0);
        if (t < c.z - 0.0008) { blocker += t; found += 1.0; }
      }
      if (found > 0.0) {
        blocker /= found;
        let gap = (c.z - blocker) * 10.0;
        let radius = clamp(gap * 0.018 / cat.ground.x, 0.004, 0.03);
        for (var k = 0; k < 12; k++) {
          // step(texel, ref): 1 where the cat is nearer the sun.
          shadow += 1.0 - textureSampleCompareLevel(catMap, cmp, uv + poisson[k] * radius, c.z - 0.0008);
        }
        shadow /= 12.0;
      }
      let m = min(c.xy, 1.0 - c.xy);
      let e = min(patchUv, 1.0 - patchUv);
      shadow *= ss(0.0, 0.08, min(m.x, m.y)) * ss(0.0, 0.12, min(e.x, e.y));
    }
  }
  // Contact occlusion: the body's and each paw's.
  let rel = pos.xz - cat.body.xy;
  let cs = cos(cat.body.z);
  let sn = sin(cat.body.z);
  let along = vec2f(rel.x * sn + rel.y * cs, rel.x * cs - rel.y * sn);
  let bodyR = along / (vec2f(0.2, 0.07) * cat.plot.w);
  let bodyAo = exp(-dot(bodyR, bodyR)) * cat.body.w;
  var paws = 0.0;
  let s2 = cat.plot.w * cat.plot.w;
  for (var k = 0; k < 4; k++) {
    let dp = pos.xz - cat.paws[k].xy;
    let d2 = dot(dp, dp);
    let touch = 1.0 - ss(0.0, 0.035 * cat.plot.w, cat.paws[k].z);
    paws += (exp(-d2 / (0.00012 * s2)) * 0.65 + exp(-d2 / (0.0006 * s2)) * 0.35) * touch;
  }
  let ao = clamp(bodyAo * 0.72 + paws * 0.85, 0.0, 0.92);
  // The share of the light here straight from the sun, as the land is lit.
  let nWorld = coast_to_world_dir(nUp);
  let flatLit = max(dot(nWorld, frame.sunDir.xyz), 0.0);
  let sunVis = sample_shadow_hook(sunShadow, cmp, frame, pos, nUp, 0.0);
  let sunPart = cat.ground.z * flatLit * sunVis;
  let direct = cat.bounce.w * sunPart / max(1e-4, sunPart + cat.ground.y);
  var lit = 1.0 - shadow * direct;
  lit *= 1.0 - ao * (1.0 - direct * 0.5);
  let tint = mix(vec3f(1.0), vec3f(0.94, 0.97, 1.06), shadow * direct);
  // Live multiplies its land layer, which fades into the sea over the swash
  // (-0.35..0.7 m inland): there the sea behind shows through unshaded.
  // Only the ground near the sea's level: not a boulder's top by the shore.
  var under = 0.0;
  if ((frame.switches.y & SHADE_SHORE_BED) != 0u && frame.terrainRect.z < 0.01) {
    under = (1.0 - ss(-0.35, 0.7, d_shore(pos.xz))) * (1.0 - ss(0.25, 0.6, pos.y));
  }
  // Photo 41: a swimmer/wader in clear shallows casts a soft shadow on the
  // sand below, attenuated smoothly before the land blend goes opaque at -0.12 m.
  var underwaterMul = vec3f(1.0);
  if (under > 0.01 && cat.eyeFwd.w > 0.01 && pos.y > -0.14) {
    let swimR = along / (vec2f(0.28, 0.13) * cat.plot.w);
    let swimAo = exp(-dot(swimR, swimR));
    let bedClear = ss(-0.14, -0.02, pos.y);
    let swimDrop = clamp(swimAo * 0.42 + shadow * direct * 0.35, 0.0, 0.52) * cat.eyeFwd.w * bedClear;
    underwaterMul = mix(vec3f(1.0), vec3f(0.86, 0.94, 1.0) * (1.0 - swimDrop), swimDrop);
  }
  return vec4f(mix(max(tint * lit, vec3f(0.0)), underwaterMul, under), 1.0);
}
