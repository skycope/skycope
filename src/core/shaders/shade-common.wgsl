// Shared deferred shading helpers: exact perspective-correct barycentrics and
// ray differentials, Three.js 9-coefficient sky SH irradiance, shadow-map hook,
// PBR-lite direct/indirect lighting, fog, and analytical motion vectors.
// Pure module: no @group/@binding declarations.
import {
  FrameUniforms, MotionState, MagicLight,
  SHADE_SUN, SHADE_SKY_SH, SHADE_FOG, SHADE_SHADOW, SHADE_PBR_IBL, SHADE_WOOD_LIGHT, CULL_MOTION
} from "./common.wgsl";

export const INV_PI: f32 = 0.31830988618;

export struct BaryResult {
  bary: vec3f,
  dbdx: vec3f,
  dbdy: vec3f,
}

// Screen derivatives per pixel shown, not per pixel drawn: the joined frame
// draws fewer pixels than it shows and sets this to internal / output width
// (src/core/renderer.js), so mips and detail fades keep the output's
// sharpness. 1 everywhere else.
@id(7301) override DERIV_SCALE: f32 = 1.0;

export fn scaled_mip(lod: f32) -> f32 { return lod + log2(DERIV_SCALE); }

// Perspective-correct barycentrics and screen-space partial derivatives for
// a triangle whose 3 clip-space vertices are c0, c1, c2 at pixel center px.
export fn calc_barycentrics(
  c0: vec4f,
  c1: vec4f,
  c2: vec4f,
  px: vec2u,
  viewport: vec4f,
) -> BaryResult {
  let invW = vec3f(
    1.0 / select(c0.w, 1e-6, abs(c0.w) < 1e-6),
    1.0 / select(c1.w, 1e-6, abs(c1.w) < 1e-6),
    1.0 / select(c2.w, 1e-6, abs(c2.w) < 1e-6),
  );
  let p0 = c0.xy * invW.x;
  let p1 = c1.xy * invW.y;
  let p2 = c2.xy * invW.z;

  let ndc = vec2f(
    (f32(px.x) + 0.5) * viewport.z * 2.0 - 1.0,
    1.0 - (f32(px.y) + 0.5) * viewport.w * 2.0,
  );

  let det = (p1.x - p0.x) * (p2.y - p0.y) - (p2.x - p0.x) * (p1.y - p0.y);
  if (abs(det) < 1e-12) {
    return BaryResult(vec3f(0.3333333), vec3f(0.0), vec3f(0.0));
  }
  let invDet = 1.0 / det;
  let d0 = vec2f(p1.y - p2.y, p2.x - p1.x) * invDet;
  let d1 = vec2f(p2.y - p0.y, p0.x - p2.x) * invDet;
  let d2 = -(d0 + d1);

  let s0 = dot(d0, ndc - p1);
  let s1 = dot(d1, ndc - p2);
  let s2 = 1.0 - s0 - s1;
  let s = vec3f(s0, s1, s2);

  let dNdcDx = 2.0 * viewport.z * DERIV_SCALE;
  let dNdcDy = -2.0 * viewport.w * DERIV_SCALE;
  let dsDx = vec3f(d0.x, d1.x, d2.x) * dNdcDx;
  let dsDy = vec3f(d0.y, d1.y, d2.y) * dNdcDy;

  let wSum = dot(s, invW);
  let invWSum = select(1.0 / wSum, 1.0, abs(wSum) < 1e-12);
  let bary = s * invW * invWSum;
  let dwDx = dot(dsDx, invW);
  let dwDy = dot(dsDy, invW);
  let dbdx = (dsDx * invW - bary * dwDx) * invWSum;
  let dbdy = (dsDy * invW - bary * dwDy) * invWSum;

  return BaryResult(bary, dbdx, dbdy);
}

// Exact Three.js shGetIrradianceAt(normalWorld, skySH) (band 0..2).
export fn eval_sky_sh(n: vec3f, sh: array<vec4f, 9>) -> vec3f {
  let x = n.x;
  let y = n.y;
  let z = n.z;
  var r = sh[0].rgb * 0.886227;
  r += sh[1].rgb * (1.023328 * y);
  r += sh[2].rgb * (1.023328 * z);
  r += sh[3].rgb * (1.023328 * x);
  r += sh[4].rgb * (0.858086 * x * y);
  r += sh[5].rgb * (0.858086 * y * z);
  r += sh[6].rgb * (0.743125 * z * z - 0.247708);
  r += sh[7].rgb * (0.858086 * x * z);
  r += sh[8].rgb * (0.429043 * (x * x - y * y));
  return max(r, vec3f(0.0));
}

fn shadow_visibility(
  tex: texture_depth_2d_array, cmp: sampler_comparison, layer: i32,
  matrix: mat4x4f, pos: vec3f, normal: vec3f, farShade: f32, softScale: f32,
) -> f32 {
  // Face the normal bias toward this map's frozen light, even on backlit leaves.
  let away = vec3f(matrix[0].z, matrix[1].z, matrix[2].z);
  let bias = select(0.02, -0.02, dot(normal, away) > 0.0);
  let m = matrix * vec4f(pos + normal * bias, 1.0);
  let border = max(abs(m.x), abs(m.y));
  if (border >= 1.0 || m.z < 0.0 || m.z > 1.0) { return farShade; }
  let uv = m.xy * vec2f(0.5, -0.5) + 0.5;
  let z = m.z - 0.0003;
  // Fixed rotated square; under canopy (softScale > 1) widens smoothly within
  // the 2x2 hardware-PCF overlap (~2.6 texel radius) so sun gaps project as
  // soft-edged stretched ovals along the sun direction without 4-dot ghosting
  // or extra texture fetches (photo 29).
  let invDim = 1.0 / vec2f(textureDimensions(tex));
  let a = vec2f(1.5, 0.5) * softScale * invDim;
  let b = vec2f(-0.5, 1.5) * softScale * invDim;
  var pcf = 0.25 * (
    textureSampleCompareLevel(tex, cmp, uv + a, layer, z) +
    textureSampleCompareLevel(tex, cmp, uv - a, layer, z) +
    textureSampleCompareLevel(tex, cmp, uv + b, layer, z) +
    textureSampleCompareLevel(tex, cmp, uv - b, layer, z));
  if (softScale > 1.05) {
    pcf = mix(pcf, smoothstep(0.05, 0.95, pcf), clamp((softScale - 1.0) * 0.45, 0.0, 0.35));
  }
  return mix(pcf, 1.0, smoothstep(0.8, 1.0, border)) * farShade;
}

export fn sample_shadow_hook(
  shadowTex: texture_depth_2d_array,
  shadowSampler: sampler_comparison,
  frame: FrameUniforms,
  posCoast: vec3f,
  nCoast: vec3f,
  canopyShade: f32,
) -> f32 {
  let farShade = 1.0 - canopyShade * 0.85 * smoothstep(24.0, 30.0, distance(posCoast, frame.shadowCenter.xyz));
  if ((frame.switches.y & SHADE_SHADOW) == 0u) { return farShade; }

  let softScale = select(
    1.0,
    mix(1.0, 1.92, smoothstep(0.12, 0.58, canopyShade)),
    (frame.switches.y & SHADE_WOOD_LIGHT) != 0u,
  );
  let layer = i32(frame.shadowCenter.w);
  let vis = shadow_visibility(shadowTex, shadowSampler, layer, frame.sunViewProj, posCoast, nCoast, farShade, softScale);
  let old = frame.oldShadowCenter;
  if (old.w >= 1.0) { return vis; }
  let oldFar = 1.0 - canopyShade * 0.85 * smoothstep(24.0, 30.0, distance(posCoast, old.xyz));
  let prev = shadow_visibility(shadowTex, shadowSampler, 1 - layer, frame.oldSunViewProj, posCoast, nCoast, oldFar, softScale);
  return mix(prev, vis, old.w);
}

// Metalness-0 GGX/Blinn direct specular (matching foliage16.md recommendation).
export fn direct_specular(n: vec3f, v: vec3f, l: vec3f, roughness: f32) -> f32 {
  let ndl = max(dot(n, l), 0.0);
  if (ndl <= 0.0) {
    return 0.0;
  }
  let h = normalize(v + l);
  let r = clamp(roughness, 0.13, 1.0);
  let r2 = r * r;
  let gloss = 2.0 / (r2 * r2);
  let f = 0.04 + 0.28 * pow(1.0 - saturate(dot(n, v)), 5.0);
  return f * pow(saturate(dot(n, h)), gloss) * (gloss + 2.0) * 0.125;
}

// Sun through leaves: under a crown the shadow map counts every leaf as
// opaque, but one blade passes a fifth to a quarter of the sun, yellow-green
// (photos 27-29: luminous green shade, never black). Scales the sun where
// the map says shadow, as far as the place has canopy over it.
const CANOPY_T: vec3f = vec3f(0.17, 0.21, 0.05);
export fn sun_through_leaves(frame: FrameUniforms, sh: f32, canopyShade: f32) -> vec3f {
  return vec3f(sh) + (1.0 - sh) * CANOPY_T * frame.light.x * smoothstep(0.05, 0.45, canopyShade);
}

// Aerial perspective haze (the sea has its own in src/shaders).
export fn apply_fog(color: vec3f, dist: f32, viewDirWorld: vec3f, frame: FrameUniforms) -> vec3f {
  if ((frame.switches.y & SHADE_FOG) == 0u) {
    return color;
  }
  // Aerial perspective (photos 03, 10, 99): air takes contrast and colour
  // from far things, never sharpness and never from things near the eye.
  // Clear day: none inside 25 m, ~4% at 100 m, ~11% at 200 m, ~30% at
  // 400 m. Weather (density over 0.0024, a clear day) thickens it faster
  // than linearly and pulls the clear zone in, so mist reads in layers.
  let thick = frame.sunDir.w / 0.0024;
  // The haze lies low: a ray climbing out of it (scale height 60 m) gathers less.
  let k = viewDirWorld.y * dist / 60.0;
  let layer = clamp(select((1.0 - exp(-k)) / k, 1.0, abs(k) < 1e-3), 0.25, 1.5);
  let d = max(dist - 25.0 / (thick * thick), 0.0) * pow(thick, 1.6) * layer;
  let fogFactor = 1.0 - exp(-(d / 2500.0) - (d / 800.0) * (d / 800.0));
  let hazeColour = mix(
    frame.hazeAway.rgb,
    frame.hazeToward.rgb,
    pow(clamp(0.5 + 0.5 * dot(viewDirWorld, frame.sunDir.xyz), 0.0, 1.0), 2.5),
  );
  // Thin air scatters mostly blue (the zenith's hue at the haze's
  // brightness); only thick haze takes the horizon's own colour.
  let zen = frame.skyZenith.rgb;
  let hazeY = dot(hazeColour, vec3f(0.2126, 0.7152, 0.0722));
  let thin = zen * (hazeY / max(dot(zen, vec3f(0.2126, 0.7152, 0.0722)), 1e-5));
  return mix(color, mix(thin, hazeColour, sqrt(fogFactor)), fogFactor);
}

// Analytical screen-space motion vector + depth velocity + world displacement
// from current and previous coast-space positions (unjittered, TSR-ready).
export fn compute_motion(frame: FrameUniforms, posCurr: vec3f, posPrev: vec3f) -> vec4f {
  if ((frame.switches.x & CULL_MOTION) == 0u) {
    return vec4f(0.0);
  }
  let cCurr = frame.viewProjUnjittered * vec4f(posCurr, 1.0);
  let cPrev = frame.prevViewProjUnjittered * vec4f(posPrev, 1.0);
  let invCurr = 1.0 / select(cCurr.w, 1e-6, abs(cCurr.w) < 1e-6);
  let invPrev = 1.0 / select(cPrev.w, 1e-6, abs(cPrev.w) < 1e-6);
  let ndcCurr = cCurr.xyz * invCurr;
  let ndcPrev = cPrev.xyz * invPrev;
  let uvCurr = vec2f(ndcCurr.x * 0.5 + 0.5, 0.5 - ndcCurr.y * 0.5);
  let uvPrev = vec2f(ndcPrev.x * 0.5 + 0.5, 0.5 - ndcPrev.y * 0.5);
  return vec4f(uvPrev - uvCurr, ndcPrev.z - ndcCurr.z, length(posCurr - posPrev));
}

// Coast position of the surface seen at pixel px, from its depth. The depth
// was drawn with this frame's jittered projection, so the jitter comes off
// before the unjittered inverse is applied.
export fn position_from_depth(frame: FrameUniforms, px: vec2u, depth: f32) -> vec3f {
  let ndc = vec2f(
    (f32(px.x) + 0.5) * frame.viewport.z * 2.0 - 1.0,
    1.0 - (f32(px.y) + 0.5) * frame.viewport.w * 2.0,
  ) - frame.jitter.xy;
  let h = frame.invViewProjUnjittered * vec4f(ndc, depth, 1.0);
  return h.xyz / h.w;
}

// Transform coast-space vector to Three.js world space (mirrors Z).
export fn coast_to_world_dir(v: vec3f) -> vec3f {
  return vec3f(v.x, v.y, -v.z);
}

// Karis/Lazarov GGX DFG approximation for dielectric IBL (matches Three.js
// MeshStandardMaterial RE_IndirectSpecular_Physical multiscattering).
export fn dfg_approx(roughness: f32, dotNV: f32) -> vec2f {
  let c0 = vec4f(-1.0, -0.0275, -0.572, 0.022);
  let c1 = vec4f(1.0, 0.0425, 1.04, -0.04);
  let r = roughness * c0 + c1;
  let a004 = min(r.x * r.x, exp2(-9.28 * dotNV)) * r.x + r.y;
  return max(vec2f(-1.04, 1.04) * a004 + r.zw, vec2f(0.0));
}

export struct PbrIblResult {
  diff: vec3f,
  spec: vec3f,
  reflDir: vec3f,
  reflRad: vec3f,
}

// Physical dielectric (metalness = 0, F0 = 0.04, F90 = 1.0) indirect diffuse
// and specular matching Three.js MeshStandardMaterial (RE_IndirectSpecular_Physical
// + getIBLRadiance roughness-bent reflection vector). Does NOT apply skyVisible
// or canopy fill so callers can order foliage/ground/rock contact hooks exactly
// as src/forest.js does.
export fn eval_pbr_ibl(
  albedo: vec3f,
  nWorld: vec3f,
  vWorld: vec3f,
  roughness: f32,
  sh: array<vec4f, 9>,
  usePbr: bool,
  bendReflect: bool,
) -> PbrIblResult {
  let rough = clamp(roughness, 0.0525, 1.0);
  let dotNV = saturate(dot(nWorld, vWorld));
  let rawRefl = reflect(-vWorld, nWorld);
  let r2 = rough * rough;
  let r4 = r2 * r2;
  let reflDir = select(rawRefl, normalize(mix(rawRefl, nWorld, r4)), bendReflect && usePbr);

  let skyIrr = eval_sky_sh(nWorld, sh);
  let cosIrr = skyIrr * INV_PI;
  let reflRad = eval_sky_sh(reflDir, sh) * INV_PI;

  if (!usePbr) {
    let fresnel = 0.04 + 0.35 * pow(1.0 - dotNV, 5.0);
    return PbrIblResult(albedo * cosIrr, reflRad * fresnel * (1.0 - rough * 0.85), reflDir, reflRad);
  }

  let fab = dfg_approx(rough, dotNV);
  let F0 = 0.04;
  let FssEss = F0 * fab.x + fab.y;
  let Ess = fab.x + fab.y;
  let Ems = max(1.0 - Ess, 0.0);
  let Favg = F0 + (1.0 - F0) * 0.047619;
  let FmsEms = (FssEss * Favg / max(1.0 - Ems * Favg, 1e-4)) * Ems;
  let totalScat = saturate(FssEss + FmsEms);
  let diff = albedo * (1.0 - totalScat) * cosIrr;
  let spec = reflRad * FssEss + cosIrr * FmsEms;
  return PbrIblResult(diff, spec, reflDir, reflRad);
}

// Exact match to wakeBandAt in src/land-magic.js (used by FOLIAGE_GLSL & SAND_GLINT_GLSL).
export fn wake_band_at(posWorld: vec3f, m: MotionState) -> f32 {
  if (m.wakeFront.z + m.wakeEcho.w <= 0.0) {
    return 0.0;
  }
  let d = length(posWorld.xz - m.wakeSource.xz);
  var w = 0.0;
  if (m.wakeFront.z > 0.0 && m.wakeFront.y > 0.0) {
    let f = (d - m.wakeFront.x) / m.wakeFront.y;
    w += exp(-f * f) * m.wakeFront.z;
  }
  if (m.wakeEcho.w > 0.0 && m.wakeEcho.y > 0.0) {
    let e = (d - m.wakeEcho.x) / m.wakeEcho.y;
    w += exp(-e * e) * m.wakeEcho.z * 0.5;
  }
  return clamp(w, 0.0, 1.0);
}

// Bounced light (src/core/bounce.js, docs/review/perf/bounced-light.md):
// the sky a point sees and the light the island throws onto it, built with
// the island over probes 0 to 14 m above the ground, blended for the hour
// (bounce-update.wgsl) and read here. The volume holds two halves: up
// (rgb: light from leaves and rock overhead, a: sky visibility) in layers
// 0..7, down (rgb: light from below, a: sea share) in 8..15. frame.bounce:
// rgb the sky model's own ground light (its SH seen facing down), w the
// fade in (0: today's canopy terms, read nothing).
export const BOUNCE_LAYERS: f32 = 8.0;
export const BOUNCE_TOP: f32 = 14.0;

const BOUNCE_GAIN = 1.6;

export struct Bounce {
  fill: vec3f, // irradiance from leaves, rock and ground (not the sky)
  sky: f32,    // the share of the sky's own light that arrives
}

fn bounce_mix(up: vec4f, down: vec3f, frame: FrameUniforms, ny: f32) -> Bounce {
  // By night occlusion eases as today's does (skyVisible), so nothing is black.
  let ease = 1.0 - 0.85 * frame.sunColor.w;
  // V is what an upward face sees. A face turned sideways has already lost
  // the sky behind it by its turn (the sky model counts that), so only part
  // of the shade in V is news to it: V^((1 + n_y)/2). Shut in, V = 0, it
  // stays dark whichever way it faces.
  let tilted = pow(max(up.a, 1e-4), 0.5 + 0.5 * clamp(ny, -1.0, 1.0));
  let sky = 1.0 - (1.0 - tilted) * ease;
  // E(n) = V E_sh(n) + up (1 + n_y)/2 + (down - V G)(1 - n_y)/2: the sky
  // model's made-up ground swapped for what lies below this point.
  // The probes hold one bounce; light goes on bouncing between sand and
  // rock, leaf and leaf: 1 / (1 - albedo) more, ~1.6 for this island's mix.
  let fill = (up.rgb * ease * (0.5 + 0.5 * ny) + down * (0.5 - 0.5 * ny)) * BOUNCE_GAIN - sky * frame.bounce.rgb * (0.5 - 0.5 * ny);
  return Bounce(fill, sky);
}

// A point hAbove metres over the ground, normal nWorld (Three world).
// reach: metres to step out along the normal before looking up. A leaf on a
// crown's sunny side faces out of it and lights from outside, not from the
// crown's dark middle that a 1.5 m cell averages it into.
export fn bounce_light(vol: texture_3d<f32>, smp: sampler, frame: FrameUniforms, posCoast: vec3f, hAbove: f32, nWorld: vec3f, reach: f32) -> Bounce {
  let at = posCoast.xz + vec2f(nWorld.x, -nWorld.z) * reach;
  let uv = (at - frame.terrainRect.xy) * frame.terrainRect.zw;
  let layer = sqrt(clamp((hAbove + nWorld.y * reach) / BOUNCE_TOP, 0.0, 1.0)) * (BOUNCE_LAYERS - 1.0);
  let up = textureSampleLevel(vol, smp, vec3f(uv, (layer + 0.5) / (2.0 * BOUNCE_LAYERS)), 0.0);
  let down = textureSampleLevel(vol, smp, vec3f(uv, (layer + BOUNCE_LAYERS + 0.5) / (2.0 * BOUNCE_LAYERS)), 0.0);
  return bounce_mix(up, down.rgb, frame, nWorld.y);
}

// On the ground (terrain, the carpet): the ground layer only, one read.
// Facing up, the light from below barely counts: the sky model's stays.
export fn bounce_ground(tex: texture_2d<f32>, smp: sampler, frame: FrameUniforms, posCoast: vec3f, nWorld: vec3f) -> Bounce {
  let uv = (posCoast.xz - frame.terrainRect.xy) * frame.terrainRect.zw;
  let up = textureSampleLevel(tex, smp, uv, 0.0);
  return bounce_mix(up, up.a * frame.bounce.rgb, frame, nWorld.y);
}

// ---- The gifts' light (src/land-magic.js's MAGIC_LIGHT_GLSL) ------------
// Point glows, the lighthouse beams, starlight, and while a gift wakes its
// kindled light and the wave crossing the island. Shadowless but for the
// cat's on the ground (catShadow). thin: leaves and grass (no rim from
// edge-on cards; gloss softened). Returns light to add: (diffuse light x
// albedo) + glints. Positions Three world.
fn magic_hash(p0: vec3f) -> f32 {
  var p = fract(p0 * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

// Rare round points a pixel or two wide that twinkle as the eye moves; they
// fade where a cell is smaller than about a pixel (foot: metres a pixel spans).
fn magic_sparkle(t: f32, world: vec3f, view: vec3f, scale: f32, rare: f32, foot: f32) -> f32 {
  let gp = world * scale;
  let h = magic_hash(floor(gp));
  if (h < rare) { return 0.0; }
  let spot = 1.0 - smoothstep(0.12, 0.3, length(fract(gp) - 0.5));
  let small = 1.0 - smoothstep(0.6, 2.0, scale * foot);
  return step(rare, h) * spot * small * (0.5 + 0.5 * sin(h * 40.0 + t * (1.5 + 3.0 * h) + dot(view, vec3f(30.0))));
}

fn magic_cat_shade(m: MagicLight, world: vec3f) -> f32 {
  var shade = 0.0;
  let pl = m.wakeSource.xyz - world;
  let pl2 = max(dot(pl, pl), 1e-4);
  for (var i = 0u; i < 2u; i++) {
    let pc = m.wakeCat[i].xyz - world;
    let t = clamp(dot(pc, pl) / pl2, 0.0, 1.0);
    let miss = length(pc - pl * t);
    let along = t * sqrt(pl2);
    shade = max(shade, (1.0 - smoothstep(0.17, 0.3 + along * 0.06, miss)) * smoothstep(0.05, 0.3, along));
  }
  return 1.0 - shade * m.wakeCat[0].w * 0.85;
}

// wrapK: how far the kindled light wraps round (0.85 the land, 0.7 the coats).
export fn magic_light(m: MagicLight, world: vec3f, n: vec3f, view: vec3f, albedo: vec3f, rough: f32, dist: f32, thin: bool, catShadow: bool, wrapK: f32) -> vec3f {
  let t = m.on.y;
  let foot = dist * m.on.z;
  var light = vec3f(0.0);
  for (var i = 0u; i < 4u; i++) {
    let c = m.glowColour[i];
    if (c.r + c.g + c.b <= 0.0) { continue; }
    let d = m.glow[i].xyz - world;
    let r = m.glow[i].w;
    let c2 = c.w * c.w;
    let d2 = dot(d, d) + 1e-4;
    // Inverse square with a soft core, windowed out by four radii.
    let fall = c2 / (d2 + c2) * (1.0 - smoothstep(r, r * 4.0, sqrt(d2)));
    // Wrapped: leaves and grass are thin, light gets round them.
    let wrap = clamp(dot(n, d) * inverseSqrt(d2) * 0.6 + 0.4, 0.0, 1.0);
    light += c.rgb * (fall * wrap);
  }
  if (m.lamp.w > 0.0) {
    // Two cones turning about the lamp; only what stands near the beam's
    // height takes its light.
    let toP = world - m.lamp.xyz;
    let hd = length(toP.xz);
    let hdir = toP.xz / max(hd, 1e-3);
    let along = dot(hdir, m.beam.xy);
    let across = sqrt(max(1.0 - along * along, 0.0)) * hd;
    let width = 0.7 + hd * 0.085;
    let drop = toP.y + hd * 0.06;
    let cone = exp(-across * across / (width * width)) * exp(-drop * drop / (width * width * 14.0));
    let reach = smoothstep(4.0, 14.0, hd) * exp(-hd / m.beam.z);
    let face = clamp(dot(n, -toP) * inverseSqrt(dot(toP, toP) + 1e-4) * 0.7 + 0.3, 0.0, 1.0);
    light += vec3f(1.0, 0.72, 0.4) * (m.lamp.w * cone * reach * face);
  }
  var wake = vec3f(0.0);
  var spec = vec3f(0.0);
  var sheenReach = 1.0;
  if (m.wakeFront.x > 0.0) {
    let wd = m.wakeSource.xyz - world;
    let d2 = dot(wd, wd);
    let d = sqrt(d2);
    if (d < m.wakeFront.x + 3.0 * m.wakeFront.y) {
      let wl = wd / max(d, 1e-3);
      let a2 = m.wakeSource.w * m.wakeSource.w;
      let fall = a2 / (d2 + a2);
      let reached = 1.0 - smoothstep(m.wakeFront.x - m.wakeFront.y, m.wakeFront.x, d);
      let ndl = dot(n, wl);
      let lam = clamp(mix(ndl, n.y, m.wakeTint.w) * wrapK + (1.0 - wrapK), 0.0, 1.0);
      let ripple = 1.0 + m.wakeColour.w * sin(dot(world.xz, vec2f(5.1, 3.7)) + t * 2.3) * sin(dot(world.xz, vec2f(-2.9, 4.6)) - t * 1.7);
      let win = 1.0 - smoothstep(m.wakeShape.x * 0.45, m.wakeShape.x, d);
      var body = fall * lam * reached * ripple * win;
      if (catShadow && m.wakeCat[0].w > 0.0) { body *= magic_cat_shade(m, world); }
      wake = m.wakeColour.rgb * body;
      if (m.wakeTint.w > 0.5) { sheenReach = reached; }
      let fb = (d - m.wakeFront.x) / m.wakeFront.y;
      let band = exp(-fb * fb) * m.wakeFront.z;
      let lit = sqrt(fall) * reached * win;
      if (lit > 0.004) {
      let edge = select(pow(1.0 - abs(dot(n, view)), 3.0), 0.0, thin);
      let against = clamp(dot(-view, wl) * 0.5 + 0.5, 0.0, 1.0);
      let wh = normalize(wl + view);
      let gloss = pow(clamp(dot(n, wh), 0.0, 1.0), mix(180.0, 10.0, rough)) * (1.0 - rough) * step(0.0, ndl);
      spec = m.wakeColour.rgb * lit * (edge * against * 0.35 * mix(vec3f(1.0), albedo * 4.0, 0.7) + gloss * 2.0);
      spec += m.wakeTint.rgb * band * (edge * against * 0.5 * min(albedo * 2.5, vec3f(1.0)) + gloss * 1.2 * smoothstep(0.6, 0.35, rough) + magic_sparkle(t, world, view, 55.0, 0.97, foot) * 3.0);
      spec += m.wakeTint.rgb * m.wakeFront.w * lit * magic_sparkle(t, world, view, 55.0, 0.988, foot) * 2.5;
      spec = min(spec, vec3f(0.6));
      }
    }
  }
  if (m.wakeWave.w + m.wakeEcho.z > 0.0) {
    let vd = m.wakeSource.xyz - world;
    // Across the ground, not through the air (a source high on the
    // lighthouse would ring its foot in glare).
    let vdist = length(vd.xz);
    let wf = vdist - m.wakeWave.x;
    let ef = vdist - m.wakeEcho.x;
    let inWave = m.wakeWave.w > 0.0 && wf < 3.0 * m.wakeWave.y && wf > -2.5 * m.wakeWave.z;
    let inEcho = m.wakeEcho.z > 0.0 && abs(ef) < 3.0 * m.wakeEcho.y;
    if (inWave || inEcho) {
      let vl = vd / max(vdist, 1e-3);
      let vv = normalize(vl + vec3f(0.0, 0.4, 0.0));
      let face = clamp(dot(n, vv) * wrapK + (1.0 - wrapK) * 0.5, 0.0, 1.0);
      let facing = clamp(dot(n, vl), 0.0, 1.0);
      let vEdge = select(pow(1.0 - abs(dot(n, view)), 3.0) * (0.3 + 0.7 * facing), 0.0, thin);
      var vGloss = pow(clamp(dot(n, normalize(vv + view)), 0.0, 1.0), mix(160.0, 12.0, rough)) * smoothstep(0.7, 0.3, rough);
      if (thin) { vGloss *= 0.3; }
      let alb = min(albedo * 2.5, vec3f(1.0));
      if (inWave) {
        let crest = exp(-wf * wf / (m.wakeWave.y * m.wakeWave.y));
        let tail = select(0.0, exp(wf / m.wakeWave.z), wf < 0.0);
        let ahead = select(0.0, crest, wf > 0.0);
        let hue = 0.55 + 0.45 * cos(6.2832 * (wf / (m.wakeWave.y * 3.0) + vec3f(0.0, 0.33, 0.67)));
        let tint = mix(m.wakeTint.rgb, hue * max(m.wakeTint.r, max(m.wakeTint.g, m.wakeTint.b)), 0.2 * ahead);
        // Slow cells of light in the tail, fixed in space (< 0.4 Hz).
        var sn = 0.5;
        if (crest > 0.01 || tail > 0.15) {
          let sq = world.xz * 0.6 + vec2f(t * 0.15, 0.0);
          let si = floor(sq);
          var sf = fract(sq);
          sf = sf * sf * (3.0 - 2.0 * sf);
          sn = mix(mix(magic_hash(vec3f(si, 1.0)), magic_hash(vec3f(si + vec2f(1.0, 0.0), 1.0)), sf.x),
                   mix(magic_hash(vec3f(si + vec2f(0.0, 1.0), 1.0)), magic_hash(vec3f(si + 1.0, 1.0)), sf.x), sf.y);
        }
        let shimmer = smoothstep(0.25, 0.85, sn);
        let glow = crest * (0.7 + 0.5 * sn) + tail * 0.07 * shimmer;
        // Evened over albedo, so the front reads as one light on sand and leaf.
        let even = 1.0 / (0.4 + 2.0 * dot(albedo, vec3f(0.2126, 0.7152, 0.0722)));
        let nearEye = mix(0.35, 1.0, smoothstep(3.0, 16.0, dist));
        wake += tint * m.wakeWave.w * glow * face * even * nearEye;
        spec += tint * m.wakeWave.w * (
          crest * (vEdge * 0.7 * alb + vGloss * 1.4 + magic_sparkle(t, world, view, 40.0, 0.95, foot) * 2.0)
          + tail * (magic_sparkle(t, world, view, 40.0, 0.93, foot) * 1.6 * tail + vGloss * 0.4));
      }
      if (inEcho) {
        let back = exp(-ef * ef / (m.wakeEcho.y * m.wakeEcho.y));
        wake += m.wakeTint.rgb * m.wakeEcho.z * back * face * 0.5;
        spec += m.wakeTint.rgb * m.wakeEcho.z * back * (magic_sparkle(t, world, view, 40.0, 0.94, foot) * 2.0 + vGloss);
      }
      spec = min(spec, vec3f(1.2));
    }
  }
  var sheen = vec3f(0.0);
  if (m.sheen.w > 0.0 || m.sheen.r > 0.0) {
    let rim = pow(1.0 - clamp(dot(n, view), 0.0, 1.0), 3.0);
    let skyward = clamp(n.y * 0.5 + 0.5, 0.0, 1.0);
    let dp = world * 70.0;
    let cell = floor(dp);
    let spot = 1.0 - smoothstep(0.12, 0.3, length(fract(dp) - 0.5));
    let small = 1.0 - smoothstep(0.6, 2.0, 70.0 * foot);
    let dew = step(0.993, magic_hash(cell)) * spot * small * smoothstep(0.55, 0.85, n.y)
      * (0.5 + 0.5 * sin(magic_hash(cell + 3.1) * 40.0 + t * 2.0 + dot(view, vec3f(30.0))));
    sheen = (m.sheen.rgb * (skyward * (0.25 + rim * 0.9)) + m.sheen.rgb * dew * m.sheen.w * 2.5) * sheenReach;
  }
  return (light + wake) * albedo + light * 0.035 + sheen + spec;
}
