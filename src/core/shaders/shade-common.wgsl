// Shared deferred shading helpers: exact perspective-correct barycentrics and
// ray differentials, Three.js 9-coefficient sky SH irradiance, shadow-map hook,
// PBR-lite direct/indirect lighting, fog, and analytical motion vectors.
// Pure module: no @group/@binding declarations.
import {
  FrameUniforms,
  SHADE_SUN, SHADE_SKY_SH, SHADE_FOG, SHADE_SHADOW, CULL_MOTION
} from "./common.wgsl";

export const INV_PI: f32 = 0.31830988618;

export struct BaryResult {
  bary: vec3f,
  dbdx: vec3f,
  dbdy: vec3f,
}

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

  let dNdcDx = 2.0 * viewport.z;
  let dNdcDy = -2.0 * viewport.w;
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

// Shadow-map sampling hook (4-tap PCF ready for real sun shadow pass) plus
// classic's far-shadow canopy occlusion fallback (forest.js:686, 1826).
export fn sample_shadow_hook(
  shadowTex: texture_depth_2d,
  shadowSampler: sampler_comparison,
  frame: FrameUniforms,
  posCoast: vec3f,
  nCoast: vec3f,
  canopyShade: f32,
) -> f32 {
  let shadeFlags = frame.switches.y;
  let shadowFar = smoothstep(24.0, 30.0, length(posCoast - frame.shadowCenter.xyz));
  let farShade = 1.0 - canopyShade * 0.85 * shadowFar;

  if (frame.skyZenith.w < 0.5 || (shadeFlags & SHADE_SHADOW) == 0u) {
    return farShade;
  }

  let m = frame.sunViewProj * vec4f(posCoast + nCoast * 0.013, 1.0);
  let uv = m.xy * vec2f(0.5, -0.5) + 0.5;
  let border = max(abs(m.x), abs(m.y));
  let texel = 0.66 / vec2f(textureDimensions(shadowTex));
  let z = m.z - 0.00022;
  let s0 = textureSampleCompareLevel(shadowTex, shadowSampler, uv + texel, z);
  let s1 = textureSampleCompareLevel(shadowTex, shadowSampler, uv - texel, z);
  let s2 = textureSampleCompareLevel(shadowTex, shadowSampler, uv + vec2f(texel.x, -texel.y), z);
  let s3 = textureSampleCompareLevel(shadowTex, shadowSampler, uv + vec2f(-texel.x, texel.y), z);
  let pcf = 0.25 * (s0 + s1 + s2 + s3);
  let vis = select(mix(pcf, 1.0, smoothstep(0.8, 1.0, border)), 1.0, border >= 1.0);
  return vis * farShade;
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

// Aerial perspective haze matching FOG_GLSL in src/forest.js:854-868.
export fn apply_fog(color: vec3f, dist: f32, viewDirWorld: vec3f, frame: FrameUniforms) -> vec3f {
  if ((frame.switches.y & SHADE_FOG) == 0u) {
    return color;
  }
  let ext = frame.sunDir.w * dist;
  let fogFactor = 1.0 - exp(-ext * (ext + 0.23));
  let hazeSun = dot(viewDirWorld, frame.sunDir.xyz);
  let hazeColour = mix(
    frame.hazeAway.rgb,
    frame.hazeToward.rgb,
    pow(clamp(0.5 + 0.5 * hazeSun, 0.0, 1.0), 2.5),
  );
  return mix(color, hazeColour, fogFactor);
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
