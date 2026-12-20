// Specialized compute shading pass for Terrain pixels (MAT_TERRAIN = 1).
// Reads baked world-space groundColor (albedo+rough), groundMeta (macro
// normals+cover+rim) and conditional groundScrub (far fynbos), then applies
// live near-eye 1mm-1cm micro-detail, shoreline swash, FILM_HORIZON_GLSL,
// SAND_GLINT_GLSL, rain pooling, groundContact, physical dielectric IBL, and fog.
import { HerbCell, CachedHerb, HERB_SEARCH, HERB_SIDE, HERB_CACHE, herb_origin, herb_cell } from "./herbs.wgsl";
import { shade_work, shade_pixel } from "./shade-work.wgsl";
import {
  FrameUniforms, TerrainVertex, MAT_TERRAIN,
  SHADE_SUN, SHADE_SKY_SH, SHADE_GROUND_SURF, SHADE_GROUND_MICRO,
  SHADE_GROUND_SCRUB, SHADE_GROUND_SWASH, SHADE_CONTACT, SHADE_NORMALS,
  SHADE_PBR_IBL, SHADE_GROUND_MID, SHADE_SHORE_LACE, SHADE_FILM_SKY, SHADE_SHORE_BED,
  SHADE_WOOD_FLOOR, SHADE_WOOD_LIGHT, oct_decode
} from "./common.wgsl";
import { gust_at } from "./plant-motion.wgsl";
import {
  INV_PI, calc_barycentrics, eval_pbr_ibl, sample_shadow_hook,
  direct_specular, apply_fog, sun_through_leaves, compute_motion, coast_to_world_dir, wake_band_at, bounce_ground, magic_light
} from "./shade-common.wgsl";
import {
  d_hash, d_noise, d_noise_fade, d_shore, shore_along, perturb_normal_grad,
  eval_swash, swash_value, swash_foam, swash_lace, swash_bubbles, breaker_theta
} from "./surface-common.wgsl";

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var visTex: texture_2d<u32>;
@group(0) @binding(2) var<storage, read> tileLists: array<u32>;
@group(0) @binding(22) var<storage, read> pixelCounts: array<u32, 7>;
@group(0) @binding(3) var<storage, read> terrainVertices: array<TerrainVertex>;
@group(0) @binding(4) var<storage, read> terrainIndices: array<u32>;
@group(0) @binding(5) var surfaceField: texture_2d<f32>;
@group(0) @binding(6) var tilingSampler: sampler;
@group(0) @binding(7) var shadowTex: texture_depth_2d_array;
@group(0) @binding(8) var shadowSampler: sampler_comparison;
@group(0) @binding(9) var hdrDst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(10) var motionDst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(11) var groundField: texture_2d<f32>;
@group(0) @binding(12) var groundColorTex: texture_2d<f32>;
@group(0) @binding(13) var groundMetaTex: texture_2d<f32>;
@group(0) @binding(14) var groundScrubTex: texture_2d<f32>;
@group(0) @binding(15) var groundMipSampler: sampler;
// The mid-distance octaves on a 4 m tile (bake-ground-detail.wgsl).
@group(0) @binding(16) var groundDetailTex: texture_2d<f32>;
@group(0) @binding(17) var detailSampler: sampler;
@group(0) @binding(18) var scrubReliefTex: texture_2d<f32>;
// The sky's environment map (lighting.js filmEnv: 64 × 32 equirect, rows
// from the nadir up, at the SH's scale), for the swash film's mirror.
@group(0) @binding(19) var filmEnvTex: texture_2d<f32>;
// Seamless 2.5 m milkwood forest-floor dry leaf-litter & twig carpet (bake-ground-detail.wgsl).
@group(0) @binding(20) var forestFloorTex: texture_2d<f32>;

// Bounced light on the ground (shade-common.wgsl bounce_ground).
@group(0) @binding(30) var bounceGround: texture_2d<f32>;
@group(0) @binding(31) var bounceSampler: sampler;

// The environment in a direction, as live's map gives it at the film's
// roughness (its texels are ~6 degrees: about PMREM's own blur there).
fn film_env(r: vec3f) -> vec3f {
  let u = atan2(r.z, r.x) * 0.159155 + 0.5;
  let v = asin(clamp(r.y, -1.0, 1.0)) * 0.31831 + 0.5;
  return textureSampleLevel(filmEnvTex, tilingSampler, vec2f(u, v), 0.0).rgb;
}

@group(0) @binding(23) var<storage, read> herbs: array<CachedHerb>;

struct HerbHit {
  distance: f32,
  offset: vec2f,
  local: vec2f,
  row0: vec2f,
  row1: vec2f,
}

// Keep all lanes together through the nine candidates, including misses;
// only the winner's index is carried, and its frame read again after.
fn nearest_herb(cell: vec2i, hf: vec2f, density: f32) -> HerbHit {
  var best = 81.0;
  var bestK = 4u;
  let start = u32(cell.y - 1) * HERB_SIDE + u32(cell.x - 1);
  for (var k = 0u; k < 9u; k++) {
    let leaf = herbs[start + (k / 3u) * HERB_SIDE + k % 3u];
    let c = vec2f(f32(k % 3u), f32(k / 3u)) - 0.85 + leaf.offset - hf;
    let L = vec2f(dot(leaf.shape.xy, c), dot(leaf.shape.zw, c));
    let d2 = dot(L, L);
    let take = (leaf.threshold <= density) & (d2 < best);
    best = select(best, d2, take);
    bestK = select(bestK, k, take);
  }
  let leaf = herbs[start + (bestK / 3u) * HERB_SIDE + bestK % 3u];
  let o = vec2f(f32(bestK % 3u), f32(bestK / 3u)) - 1.0;
  let c = o + 0.15 + leaf.offset - hf;
  let L = vec2f(dot(leaf.shape.xy, c), dot(leaf.shape.zw, c));
  return HerbHit(sqrt(max(best, 0.0)), o, L, leaf.shape.xy, leaf.shape.zw);
}

// The sea's own foam over the swash (ocean.wgsl foam_cover, on the swash's
// noise): unlike the sand's foam, sparse foam keeps only flecks and threads
// (nothing below 0.08, fading in to 0.3), and its mean stands in once the
// pixel is wider than the lace.
fn shore_lace_cover(qIn: vec2f, density: f32, time: f32, pixelIn: f32) -> f32 {
  let mean = 0.18 * density * density;
  let distant = smoothstep(0.4, 1.2, pixelIn);
  if (pixelIn >= 1.2 || density < 0.03) { return mean; }
  let q = qIn * 1.6 + vec2f(time * 0.01, -time * 0.03);
  let pixel = pixelIn * 1.6;
  let w = q + (vec2f(swash_value(q * 0.25 + 3.1), swash_value(q * 0.25 + 17.7)) - 0.5) * 2.4;
  let clump = swash_value(w * 0.5 + vec2f(time * 0.02, 0.0)) * 0.6 + swash_value(w * 1.7 + 5.0) * 0.4;
  var fray = 0.5;
  var tear = 0.5;
  if (pixel * 6.1 < 0.8) {
    fray = mix(swash_value(w * 6.1 + 2.2), 0.5, smoothstep(0.3, 0.8, pixel * 6.1));
    if (pixel * 19.0 < 0.8) { tear = mix(swash_value(w * 19.0 + 4.4), 0.5, smoothstep(0.3, 0.8, pixel * 19.0)); }
  }
  let local = clamp(density * (0.08 + 2.0 * clump * clump) * (0.7 + 0.6 * fray), 0.0, 1.0);
  if (local < 0.08) { return mean * distant; }
  var bend = vec2f(0.0);
  if (pixel * 2.6 < 0.8) { bend = vec2f(swash_value(w * 2.3 + 1.3), swash_value(w * 2.3 + 8.9)) - 0.5; }
  let lace = swash_lace(w * 2.6 + bend * 1.1, local, pixel * 2.6, fray, tear);
  let opacity = mix(0.45, 0.93, smoothstep(0.3, 0.95, local)) * (0.62 + 0.38 * tear);
  return mix(lace * opacity * smoothstep(0.08, 0.3, local), mean, distant);
}


@compute @workgroup_size(8, 8)
fn cs_shade_terrain(
  @builtin(workgroup_id) wgid: vec3u,
  @builtin(local_invocation_id) lid: vec3u,
) {
  let dims = textureDimensions(visTex);
  let work = shade_work(MAT_TERRAIN, dims, wgid.x, lid.xy, frame.switches.x, pixelCounts[MAT_TERRAIN]);
  let px = shade_pixel(work, tileLists[work.slot], lid.xy);
  if (px.x >= dims.x || px.y >= dims.y) {
    return;
  }
  let vis = textureLoad(visTex, vec2i(px), 0).r;
  // Terrain only: bit 30 marks a near-ground clump (shade-cover.wgsl).
  if ((vis & 0xC0000000u) != 0x80000000u) {
    return;
  }

  let triId = vis & 0x7FFFFFFFu;
  let i0 = terrainIndices[triId * 3u];
  let i1 = terrainIndices[triId * 3u + 1u];
  let i2 = terrainIndices[triId * 3u + 2u];
  let v0 = terrainVertices[i0];
  let v1 = terrainVertices[i1];
  let v2 = terrainVertices[i2];

  let p0 = vec3f(v0.px, v0.py, v0.pz);
  let p1 = vec3f(v1.px, v1.py, v1.pz);
  let p2 = vec3f(v2.px, v2.py, v2.pz);

  let c0 = frame.viewProj * vec4f(p0, 1.0);
  let c1 = frame.viewProj * vec4f(p1, 1.0);
  let c2 = frame.viewProj * vec4f(p2, 1.0);
  let br = calc_barycentrics(c0, c1, c2, px, frame.viewport);
  let b = br.bary;

  let posCoast = p0 * b.x + p1 * b.y + p2 * b.z;
  let coast = posCoast.xz;
  let dPdx = p0 * br.dbdx.x + p1 * br.dbdx.y + p2 * br.dbdx.z;
  let dPdy = p0 * br.dbdy.x + p1 * br.dbdy.y + p2 * br.dbdy.z;
  let pxFoot = max(abs(dPdx.x) + abs(dPdy.x), abs(dPdx.z) + abs(dPdy.z));
  let pixel = length(vec2f(abs(dPdx.x) + abs(dPdy.x), abs(dPdx.z) + abs(dPdy.z)));

  let n0 = oct_decode(v0.normOct);
  let n1 = oct_decode(v1.normOct);
  let n2 = oct_decode(v2.normOct);
  var nCoast = normalize(n0 * b.x + n1 * b.y + n2 * b.z);

  let rg0 = unpack2x16float(v0.colorRG);
  let rg1 = unpack2x16float(v1.colorRG);
  let rg2 = unpack2x16float(v2.colorRG);
  let bs0 = unpack2x16float(v0.colorB_shade);
  let bs1 = unpack2x16float(v1.colorB_shade);
  let bs2 = unpack2x16float(v2.colorB_shade);
  let baseCol = vec3f(rg0, bs0.x) * b.x + vec3f(rg1, bs1.x) * b.y + vec3f(rg2, bs2.x) * b.z;
  let canopyShade = bs0.y * b.x + bs1.y * b.y + bs2.y * b.z;

  let mask0 = unpack4x8unorm(v0.mask0) * b.x + unpack4x8unorm(v1.mask0) * b.y + unpack4x8unorm(v2.mask0) * b.z;
  let mask1 = unpack4x8unorm(v0.mask1) * b.x + unpack4x8unorm(v1.mask1) * b.y + unpack4x8unorm(v2.mask1) * b.z;
  let interpInland = v0.inland * b.x + v1.inland * b.y + v2.inland * b.z;
  // Use analytical d_shore on the real island (span >= 100 m), interpolated inland on synthetic grids.
  let inland = select(interpInland, d_shore(coast), frame.terrainRect.z < 0.01);

  let toEyeCoast = frame.eyeCoast.xyz - posCoast;
  let dist = max(length(toEyeCoast), 0.001);
  let vWorld = coast_to_world_dir(toEyeCoast / dist);
  let lWorld = frame.sunDir.xyz;
  let shadeFlags = frame.switches.y;

  let mottled = mask0.x;
  let rocky = mask0.y;
  let litter = mask0.z;
  let grassy = mask0.w;
  let scrub = mask1.x;
  let sourfig = mask1.y;
  let drainage = mask1.z;

  var albedo = baseCol;
  var rough = 0.95;
  var lowCover = 0.0;
  var herbCoverAll = 0.0;
  var sandGlint = 0.0;
  var swashFilm = 0.0;
  var swashCover = 0.0;
  var swashGlow = 0.0;
  var underSea = 0.0; // the band where live's ground fades into the sea (swash)
  var groundContact = 0.0;

  if ((shadeFlags & SHADE_GROUND_SURF) != 0u) {
    // 1. Sample baked world-space groundColor & groundMeta with exact ray differentials.
    let gUv = (coast - frame.terrainRect.xy) * frame.terrainRect.zw;
    let dUVdx = dPdx.xz * frame.terrainRect.zw;
    let dUVdy = dPdy.xz * frame.terrainRect.zw;
    let gc = textureSampleGrad(groundColorTex, groundMipSampler, gUv, dUVdx, dUVdy);
    let gm = textureSampleGrad(groundMetaTex, groundMipSampler, gUv, dUVdx, dUVdy);
    albedo = gc.rgb * gc.rgb;
    rough = gc.a;
    var gradXZ = (gm.rg - 0.5) * 0.5;
    lowCover = gm.b;
    let rimDark = gm.a;

    let wet = 1.0 - smoothstep(0.1, 1.6, inland + (mottled - 0.5) * 0.8);

    // Contact shade round landmarks' feet and roots (reused below for lighting).
    if ((shadeFlags & SHADE_CONTACT) != 0u) {
      let gfUv = (coast - frame.groundRect.xy) * frame.groundRect.zw;
      groundContact = textureSampleLevel(groundField, groundMipSampler, gfUv, 0.0).g;
    }

    // 1b. Milkwood forest-floor dry leaf-litter & twig carpet (photos 26-28):
    // single mipmapped anisotropic sample of the 2.5 m forestFloorTex tile laid
    // BEFORE near-eye micro-detail. Gathers thickly in hollows (drainage) and
    // against roots/bole (groundContact), thins organically in wind-swept patches,
    // and gives way to grass at the glade's rim.
    let woodFloorOn = (shadeFlags & SHADE_WOOD_FLOOR) != 0u;
    var woodFloorCover = 0.0;
    if (woodFloorOn && rocky < 0.95) {
      let forestLitter = clamp(max(litter, canopyShade * smoothstep(5.5, 11.0, inland) * 0.85), 0.0, 1.0)
        * (1.0 - rocky) * (1.0 - sourfig * 0.85);
      if (forestLitter > 0.04) {
        let fl = textureSampleGrad(forestFloorTex, detailSampler, coast * 0.4, dPdx.xz * 0.4, dPdy.xz * 0.4);
        let drift = d_noise(surfaceField, tilingSampler, coast * 0.17 + 11.3);
        let patchBreak = d_noise(surfaceField, tilingSampler, coast * 0.44 + 3.7) * 0.56 + drift * 0.44;
        let tintDrift = mix(vec3f(0.84, 0.78, 0.76), vec3f(1.16, 1.02, 0.90), drift);
        let floorCol = fl.rgb * fl.rgb * tintDrift * (0.82 + 0.34 * mottled);
        let rootGather = groundContact * 0.62 + smoothstep(0.60, 0.86, canopyShade) * 0.24;
        let hollowGather = drainage * 0.48;
        let rimGrass = grassy * (0.90 - 0.35 * smoothstep(0.45, 0.82, canopyShade));
        let accum = clamp(forestLitter * (0.42 + 0.78 * patchBreak) + hollowGather * forestLitter + rootGather * 0.68 - rimGrass * 0.78, 0.0, 1.0);
        woodFloorCover = smoothstep(0.20, 0.84, accum);
        albedo = mix(albedo, floorCol, woodFloorCover * 0.90);
        albedo *= 1.0 + (fl.a - 0.55) * 0.24 * woodFloorCover;
        rough = mix(rough, 0.94, woodFloorCover * 0.8);
        // Moss in the damp deep shade, cushions of it in hollows and against
        // roots (photos 25, 28, 31); the litter thins to bare dark soil
        // where water runs.
        let damp = clamp(drainage * 0.8 + groundContact * 0.5, 0.0, 1.0) * smoothstep(0.45, 0.85, canopyShade);
        let mossN = d_noise(surfaceField, tilingSampler, coast * 1.3 + 61.0) * 0.65 + d_noise(surfaceField, tilingSampler, coast * 4.1 + 7.0) * 0.35;
        let moss = smoothstep(0.62, 0.78, mossN + damp * 0.35) * forestLitter;
        if (moss > 0.01) {
          let mossCol = mix(vec3f(0.035, 0.06, 0.018), vec3f(0.08, 0.11, 0.03), smoothstep(0.55, 0.9, mossN));
          albedo = mix(albedo, mossCol, moss * 0.85);
          rough = mix(rough, 0.9, moss);
        }
        let rill = smoothstep(0.7, 0.95, drainage + (patchBreak - 0.5) * 0.4) * forestLitter * (1.0 - moss);
        albedo = mix(albedo, albedo * vec3f(0.62, 0.58, 0.56), rill * 0.6);
      }
    }

    // 2. Near-eye 1 mm – 1 cm live micro-detail (skipped past ~10 m).
    if ((shadeFlags & SHADE_GROUND_MICRO) != 0u && pxFoot < 0.04) {
      let grain = d_noise_fade(surfaceField, tilingSampler, coast * 38.0, smoothstep(0.2, 0.5, pxFoot * 38.0)) * 0.6
        + d_noise_fade(surfaceField, tilingSampler, coast * 90.0, smoothstep(0.2, 0.5, pxFoot * 90.0)) * 0.4;
      let gAmp = mix(0.48, 0.14, wet);
      let gBase = 0.69 + 0.5 * gAmp + (mottled - 0.5) * 0.35;
      albedo *= clamp((gBase + (grain - 0.5) * gAmp) / max(gBase, 0.15), 0.35, 1.75);

      // Dry sand (photos 11, 42): wind ripples in fields that come and go,
      // flattened on steep faces, near the strand and in the lee of plants;
      // dark heavy mineral grains settle in the troughs, which is what shows
      // ripples under a high sun. Wind streaks run along the wind, damp
      // patches lie low near the strand, and old soft prints pock the sand.
      let sandK = smoothstep(0.9, 2.2, inland) * (1.0 - smoothstep(9.0, 16.0, inland))
        * (1.0 - rocky) * (1.0 - grassy * 0.9) * (1.0 - litter) * (1.0 - lowCover * 0.8);
      if (sandK > 0.01) {
        // The wind meanders over tens of metres.
        let veer = 0.55 * sin(coast.x * 0.09 + 1.4 * sin(coast.y * 0.06 + 0.7)) + 0.25 * sin(coast.y * 0.13 - coast.x * 0.05);
        let wd = vec2f(cos(1.05 + veer), sin(1.05 + veer));
        let wp = vec2f(-wd.y, wd.x);
        let along = dot(coast, wd);
        let across = dot(coast, wp);
        // Wind streaks: long along the wind, narrow across it; the heavy
        // dark grains lie in the darker ones.
        let streak = d_noise(surfaceField, tilingSampler, vec2f(along * 0.4, across * 1.8) + 17.0);
        let mineral = smoothstep(0.25, 0.7, 1.0 - streak);
        let farFade = 1.0 - smoothstep(0.024, 0.04, pxFoot);
        // Old prints, wind-softened: shallow bowls 5-9 cm, about one per
        // 0.6 m cell where they occur, in trails that come and go. They
        // break the ripples they land on.
        let pFade = 1.0 - smoothstep(0.006, 0.016, pxFoot);
        var trail = 0.0;
        if (pFade > 0.01) {
          trail = smoothstep(0.45, 0.7, d_noise(surfaceField, tilingSampler, coast * 0.3 + 53.0));
        }
        var bowl = 0.0;
        if (pFade * trail * sandK > 0.01) {
          let pg = coast * 1.7;
          let pid = floor(pg);
          if (d_hash(pid + 3.3) < 0.55) {
            let pc = 0.3 + 0.4 * vec2f(d_hash(pid + 7.1), d_hash(pid + 1.9));
            let pr = 0.09 + 0.06 * d_hash(pid + 5.7);
            let pd = (fract(pg) - pc) / vec2f(pr, pr * 0.7);
            let pl = length(pd);
            bowl = (1.0 - smoothstep(0.55, 1.15, pl)) * pFade * trail;
            // Down the bowl's wall toward its centre, a raised lip just outside.
            let wall = smoothstep(0.35, 0.9, pl) * (1.0 - smoothstep(0.9, 1.2, pl)) - smoothstep(1.0, 1.15, pl) * (1.0 - smoothstep(1.15, 1.4, pl)) * 0.6;
            gradXZ += pd / max(pl, 1e-3) * (wall * 0.18 * pFade * trail * sandK * (1.0 - wet));
            albedo *= 1.0 - bowl * 0.05 * sandK;
          }
        }
        let slopeK = 1.0 - nCoast.y;
        let ripN = d_noise(surfaceField, tilingSampler, coast * 0.45 + 4.0);
        let ripField = smoothstep(0.38, 0.68, ripN) * (0.35 + 0.65 * smoothstep(0.38, 0.9, ripN)) * sandK
          * smoothstep(1.6, 4.0, inland) * (1.0 - smoothstep(0.12, 0.3, slopeK))
          * (1.0 - groundContact * 0.85) * (1.0 - bowl);
        // Ripples fade to their mean as a pixel nears a quarter wavelength.
        let ripFade = 1.0 - smoothstep(0.008, 0.022, pxFoot);
        var trough = 0.3;
        if (ripFade * ripField > 0.01) {
          // Patches 30 cm across, each with its own heading (+-12 degrees),
          // spacing (6.5-10 cm) and phase, blended at constant variance:
          // where neighbours disagree, crests bend, fork and end.
          let warp = d_noise(surfaceField, tilingSampler, vec2f(across * 1.2, along * 0.4) + 2.0) * 7.0;
          let rg = coast * 3.3 - 0.5;
          let ri = floor(rg);
          let rf = rg - ri;
          let rw = rf * rf * (3.0 - 2.0 * rf);
          var hSum = 0.0;
          var gSum = vec2f(0.0);
          var wSq = 0.0;
          for (var j = 0u; j < 4u; j++) {
            let o = vec2f(f32(j & 1u), f32(j >> 1u));
            let cid = ri + o;
            let wgt = mix(1.0 - rw.x, rw.x, o.x) * mix(1.0 - rw.y, rw.y, o.y);
            let d = normalize(wd + wp * ((d_hash(cid + 0.5) - 0.5) * 0.42));
            let k = 6.283 / (0.065 + 0.035 * d_hash(cid + 3.1));
            let ph = dot(coast - (cid + 0.5) / 3.3, d) * k + warp + d_hash(cid + 7.3) * 6.283;
            let sn = sin(ph);
            let cs = cos(ph);
            // sin(ph) + 0.28 sin(2 ph) and its derivative.
            hSum += wgt * sn * (1.0 + 0.56 * cs);
            gSum += d * (wgt * k * (cs + 0.56 * (cs * cs - sn * sn)));
            wSq += wgt * wgt;
          }
          let inv = inverseSqrt(wSq);
          let h1 = hSum * inv;
          trough = mix(0.3, smoothstep(0.1, -0.9, h1), ripFade);
          // 4 mm high.
          gradXZ += gSum * (inv * 0.004 * ripField * ripFade * (1.0 - wet));
          albedo *= 1.0 + smoothstep(0.4, 1.1, h1) * 0.05 * ripField * ripFade;
        }
        // Toward the micro range's end these go too, gently, not at a line.
        albedo *= 1.0 - trough * mineral * ripField * 0.3 * (1.0 - wet * 0.7) * farFade;
        albedo *= 1.0 + (streak - 0.5) * 0.2 * sandK * farFade;
        if (inland < 5.5) {
          let damp = smoothstep(0.55, 0.78, d_noise(surfaceField, tilingSampler, coast * 0.22 + 41.0))
            * (1.0 - smoothstep(2.5, 5.5, inland)) * sandK * farFade;
          albedo *= mix(vec3f(1.0), vec3f(0.8, 0.8, 0.84), damp);
        }
      }

      // Coarse granitic sand up close: biotite, quartz/shell grit, pink feldspar (970-982).
      let grainNear = (1.0 - smoothstep(0.0025, 0.006, pxFoot)) * (1.0 - rocky);
      if (grainNear > 0.01) {
        let darkGrain = smoothstep(0.8, 0.9, d_noise(surfaceField, tilingSampler, coast * 210.0 + 3.0));
        let paleGrain = smoothstep(0.8, 0.88, d_noise(surfaceField, tilingSampler, coast * 170.0 + 11.0));
        let pinkGrain = smoothstep(0.82, 0.9, d_noise(surfaceField, tilingSampler, coast * 150.0 + 23.0));
        albedo = mix(albedo, albedo * 0.35, darkGrain * grainNear * 0.8);
        let beachGrain = (1.0 - smoothstep(4.0, 10.0, inland)) * (1.0 - litter) * (1.0 - grassy * 0.8);
        let paleK = mix(0.12, 0.6, beachGrain);
        let paleCol = mix(mix(vec3f(0.8, 0.78, 0.74), albedo * 1.6, 1.0 - beachGrain), albedo, wet * 0.6);
        albedo = mix(albedo, paleCol, paleGrain * grainNear * paleK);
        albedo = mix(albedo, albedo * vec3f(1.25, 0.95, 0.88), pinkGrain * grainNear * 0.6 * beachGrain);
      }

      // Fynbos floor between the bushes (photos 08, 53): pale quartz grit and
      // gravel, and dead twigs drifted against the bushes' feet.
      // Not under trees, which have their own floor. Stones and twigs each
      // sit inside their own cell (no neighbour search) in two offset,
      // turned layers, which hides the cell edges.
      let scrubFloor = max(scrub, smoothstep(10.0, 18.0, inland) * (1.0 - grassy * 0.6))
        * (1.0 - rocky) * (1.0 - woodFloorCover) * (1.0 - sandK) * (1.0 - lowCover * 0.7)
        * (1.0 - smoothstep(0.3, 0.6, canopyShade));
      let sFade = 1.0 - smoothstep(0.008, 0.02, pxFoot);
      if (scrubFloor > 0.02) {
        // Fades out before the micro range ends so it never stops at a line.
        let mFade = 1.0 - smoothstep(0.026, 0.04, pxFoot);
        let sunC = vec2f(-lWorld.x, lWorld.z);
        let bare = scrubFloor * (1.0 - grassy * 0.7);
        // The grit's colour: the soil bleached toward pale grey-beige.
        let gritCol = mix(vec3f(0.19, 0.17, 0.14), vec3f(0.29, 0.27, 0.23), mottled);
        albedo = mix(albedo, gritCol * (0.85 + 0.3 * mottled), bare * 0.42 * mFade);
        var stoneMean = 0.0;
        var stemMean = 0.0;
        for (var layer = 0; layer < 2; layer++) {
          let fl = f32(layer);
          let rot = mat2x2f(vec2f(0.8, 0.6 * (1.0 - 2.0 * fl)), vec2f(-0.6 * (1.0 - 2.0 * fl), 0.8));
          // Gravel: 4-7 cm cells, a stone in about half where the soil is bare.
          let gg = rot * coast * (17.0 + fl * 7.0) + fl * 0.37;
          let gid = floor(gg);
          let gFade = sFade * (1.0 - smoothstep(0.12, 0.3, pxFoot * (17.0 + fl * 7.0)));
          let stoneP = bare * (0.12 + 0.38 * smoothstep(0.3, 0.8, d_noise(surfaceField, tilingSampler, coast * 0.6 + fl * 13.0)));
          stoneMean += stoneP * 0.13 * (1.0 - gFade);
          if (gFade > 0.01 && d_hash(gid + 4.1 + fl * 19.0) < stoneP) {
            let sc = 0.5 + 0.18 * (vec2f(d_hash(gid + 2.3), d_hash(gid + 8.7)) - 0.5);
            let sz = d_hash(gid + 6.1);
            let sr = 0.1 + 0.26 * sz * sz;
            let sa = d_hash(gid + 9.4) * 6.283;
            let sd0 = fract(gg) - sc;
            let sdr = vec2f(sd0.x * cos(sa) - sd0.y * sin(sa), sd0.x * sin(sa) + sd0.y * cos(sa)) / vec2f(sr, sr * (0.6 + 0.3 * d_hash(gid + 1.2)));
            // Angular: a rounded square more than a disc.
            let sl = pow(pow(abs(sdr.x), 3.0) + pow(abs(sdr.y), 3.0), 1.0 / 3.0);
            let inStone = (1.0 - smoothstep(0.82, 1.0, sl)) * gFade;
            let tone = d_hash(gid + 3.7);
            var stoneCol = mix(vec3f(0.15, 0.14, 0.12), vec3f(0.31, 0.29, 0.26), tone);
            stoneCol = mix(stoneCol, vec3f(0.22, 0.13, 0.08), step(0.85, tone));
            // Half sunk in grit: dusted toward the soil at the rim.
            stoneCol = mix(stoneCol, albedo, smoothstep(0.45, 0.95, sl) * 0.6);
            // A dark rim where it sits in the grit, and its shadow down-sun.
            let shadowD = length((sd0 - sunC * sr * 0.35) / vec2f(sr * 1.1));
            albedo *= 1.0 - (1.0 - smoothstep(0.6, 1.1, shadowD)) * (1.0 - inStone) * 0.4 * gFade;
            albedo = mix(albedo, stoneCol * (0.8 + 0.4 * d_hash(gid + 0.7)), inStone);
            gradXZ += transpose(rot) * (sd0 / max(length(sd0), 1e-3)) * (inStone * 0.6 * sl);
          }
          // Dead twigs (photo 08): a drift heaped against the bushes' feet and
          // thinning to strays in the open, 9-14 cm cells, one twig each.
          // Mostly weathered toward the soil, a few bleached; curved, kinked,
          // and part buried in grit.
          let tg = rot * coast * (7.0 + fl * 2.5) + vec2f(0.21, 0.63) * fl;
          let tid = floor(tg);
          let stemP = scrubFloor * (0.05 + 0.85 * smoothstep(0.08, 0.55, groundContact))
            * (0.45 + 0.55 * d_noise(surfaceField, tilingSampler, coast * 0.9 + fl * 5.0));
          // 1.5-3.5 mm wide; gone once a pixel spans one.
          let pxT = pxFoot * (7.0 + fl * 2.5);
          let tFade = sFade * (1.0 - smoothstep(0.01, 0.025, pxT));
          stemMean += stemP * 0.1 * (1.0 - tFade);
          if (tFade > 0.01 && d_hash(tid + 7.7 + fl * 11.0) < stemP) {
            // Along the slope's fall line or the wind more often than across.
            let ang = 1.05 + (d_hash(tid + 1.3) - 0.5) * 2.6;
            let dirT = vec2f(cos(ang), sin(ang));
            let lenH = d_hash(tid + 5.5);
            let half = 0.12 + 0.26 * lenH * lenH;
            let tc = 0.5 + 0.08 * (vec2f(d_hash(tid + 2.2), d_hash(tid + 3.3)) - 0.5);
            let rel = fract(tg) - tc;
            let along = clamp(dot(rel, dirT), -half, half);
            let u = along / half;
            let bend = d_hash(tid + 4.4) - 0.5;
            // A bow plus a kink at a random point along it.
            let kinkAt = d_hash(tid + 9.9) - 0.5;
            let bow = (1.0 - u * u) * 0.22 * bend * half + abs(u - kinkAt) * 0.08 * half * sign(bend);
            let off = rel - dirT * along - vec2f(-dirT.y, dirT.x) * bow;
            let dS = length(off);
            let w = (0.012 + 0.014 * d_hash(tid + 6.6)) * (1.0 - 0.4 * (u + 1.0) * 0.5);
            // Sunk under grit along stretches of its length.
            let buried = smoothstep(0.55, 0.8, sin(u * (3.0 + 5.0 * d_hash(tid + 0.3)) + d_hash(tid + 1.7) * 6.283) * 0.5 + 0.5) * step(0.5, d_hash(tid + 2.9));
            let onStem = (1.0 - smoothstep(w * 0.55, w, dS)) * tFade * (1.0 - buried);
            let underStem = (1.0 - smoothstep(w, w * 2.4, length(off + sunC * w * 1.2))) * tFade * (1.0 - buried);
            albedo *= 1.0 - underStem * (1.0 - onStem) * 0.3;
            let tone = d_hash(tid + 8.8);
            let weathered = albedo * mix(0.55, 0.95, tone) * vec3f(1.0, 0.97, 0.92);
            let bleached = vec3f(0.23, 0.215, 0.195);
            var stemCol = mix(weathered, bleached, step(0.78, tone) * 0.8);
            let seg = u * 2.0 + 2.0;
            stemCol *= 0.85 + 0.3 * mix(d_hash(tid + floor(seg)), d_hash(tid + floor(seg) + 1.0), smoothstep(0.0, 1.0, fract(seg)));
            albedo = mix(albedo, stemCol, onStem * 0.85);
            gradXZ -= transpose(rot) * (off / max(dS, 1e-4)) * (onStem * 0.5 * dS / w);
          }
        }
        // Past where they resolve, their mean: lighter grit, a darker cast.
        albedo = mix(albedo, vec3f(0.24, 0.22, 0.2), stoneMean * mFade);
        albedo = mix(albedo, albedo * vec3f(0.72, 0.7, 0.66), stemMean * mFade);
      }

      // Soil speckles: pale pebbles, dark crumbs, leaf bits (1008-1018).
      let soilZone = smoothstep(4.0, 9.0, inland) * (1.0 - rocky);
      let speckFade = 1.0 - smoothstep(0.004, 0.01, pxFoot);
      if (soilZone * speckFade > 0.01) {
        let pebble = smoothstep(0.84, 0.9, d_noise(surfaceField, tilingSampler, coast * 34.0 + 7.0)) * 0.7;
        let crumb = smoothstep(0.76, 0.84, d_noise(surfaceField, tilingSampler, coast * 41.0 - 5.0));
        let rotC = mat2x2f(vec2f(0.8, 0.6), vec2f(-0.6, 0.8)) * coast;
        let leafBit = smoothstep(0.8, 0.88, d_noise(surfaceField, tilingSampler, rotC * 17.0 + 13.0)) * (0.3 + litter);
        let k = soilZone * speckFade;
        albedo = mix(albedo, albedo * vec3f(1.3, 1.28, 1.25), pebble * k * 0.5 * (1.0 - woodFloorCover * 0.8));
        albedo = mix(albedo, albedo * 0.45, crumb * k * 0.6);
        albedo = mix(albedo, vec3f(0.3, 0.2, 0.11), leafBit * k * 0.7);
      }

      // Grass sward wind-combed strokes (1028-1033).
      if (grassy > 0.02 && pxFoot < 0.005) {
        let bDir = frame.motionCurr.windDir.xy;
        let windCoord = vec2f(dot(coast, bDir), dot(coast, vec2f(-bDir.y, bDir.x)));
        let strokes = d_noise_fade(surfaceField, tilingSampler, windCoord * vec2f(55.0, 110.0), smoothstep(0.2, 0.5, pxFoot * 110.0));
        let gCov = smoothstep(0.1, 0.6, grassy);
        albedo *= 1.0 + gCov * (strokes - 0.5) * 0.3;
        let sFade = 1.0 - smoothstep(0.2, 0.5, pxFoot * 110.0);
        if (sFade > 0.01) {
          let e = max(pxFoot * 110.0, 0.12);
          let wc = windCoord * vec2f(55.0, 110.0);
          let w0 = d_noise(surfaceField, tilingSampler, wc);
          let su = (d_noise(surfaceField, tilingSampler, wc + vec2f(e, 0.0)) - w0) * 55.0 / e;
          let sv = (d_noise(surfaceField, tilingSampler, wc + vec2f(0.0, e)) - w0) * 110.0 / e;
          // A fifth of live's height (sward * 0.02), on real sward only: live takes the slope from
          // screen-space height differences, which average it over the pixel;
          // this analytic one, over a 9 mm stroke, tilted the ground near the
          // lens by up to 45 degrees and combed it into sideways streaks that
          // smeared everything on it (leaves and litter alike: kept off them).
          gradXZ += (bDir * su + vec2f(-bDir.y, bDir.x) * sv) * (0.002 * gCov * gCov * sFade * (1.0 - lowCover));
        }
      }

      // Sour fig crisp magenta blooms up close (1149-1153).
      if (sourfig > 0.02 && pxFoot < 0.02 && lowCover > 0.2) {
        let fg = coast * 6.0;
        let fid = floor(fg);
        let bloom = step(0.92, d_hash(fid + 17.0))
          * (1.0 - smoothstep(0.03, 0.05, length(fract(fg) - 0.3 - 0.4 * vec2f(d_hash(fid + 2.0), d_hash(fid + 5.0)))));
        let bFade = 1.0 - smoothstep(0.006, 0.02, pxFoot);
        albedo = mix(albedo, vec3f(0.5, 0.05, 0.28), bloom * bFade * lowCover);
      }

      // Shade floor individual 2-5 cm pennywort leaves (1170-1206).
      // With SHADE_WOOD_FLOOR on, green herbs stay sparse at the edges of dry
      // milkwood litter (photos 26, 28), skipping the 9-tap search inside the
      // deep dry-leaf core (paying for the forestFloorTex mid-distance tile).
      let hFade = smoothstep(0.25, 0.6, pxFoot * 30.0);
      if (litter > 0.02 && hFade < 1.0 && rocky < 0.95) {
        let edgeHerb = select(
          1.0,
          (1.0 - smoothstep(0.42, 0.82, woodFloorCover)) * 0.80,
          woodFloorOn,
        );
        let floorGreen = litter * edgeHerb * smoothstep(0.3, 0.6, d_noise(surfaceField, tilingSampler, coast * 0.85 + 5.0) * 0.7 + mottled * 0.3 + litter * 0.15);
        let mat = smoothstep(0.05, 0.4, floorGreen) * (1.0 - rocky);
        let density = mat * (0.35 + 0.5 * smoothstep(0.2, 0.8, floorGreen + (d_noise(surfaceField, tilingSampler, coast * 3.1 + 2.0) - 0.5) * 0.6));
        if (density > 0.01) {
          let hg = coast * 30.0;
          let hcell = floor(hg);
          let hf = fract(hg);
          let cell = vec2i(hcell - herb_origin(frame.eyeCoast.xz));
          let cached = (shadeFlags & HERB_CACHE) != 0u && all(cell >= vec2i(1)) && all(cell < vec2i(i32(HERB_SIDE) - 1));
          // Where the mat is lush (the forest floors) the patches close up
          // and the leaves broaden: only thin ground goes ragged and bare.
          let lush = smoothstep(0.55, 0.85, density);
          let accept = density + 0.5 * lush;
          var hd = 9.0;
          var hid = vec2f(0.0);
          var L = vec2f(0.0);
          var row0 = vec2f(0.0);
          var row1 = vec2f(0.0);
          if (cached && (shadeFlags & HERB_SEARCH) != 0u) {
            let hit = nearest_herb(cell, hf, accept);
            hd = hit.distance;
            // The faded mat still uses tone on a miss. Match the zero seed below.
            hid = select(vec2f(0.0), hcell + hit.offset, hd < 9.0);
            L = hit.local;
            row0 = hit.row0;
            row1 = hit.row1;
          } else {
            for (var j = -1; j <= 1; j++) {
              for (var i = -1; i <= 1; i++) {
                let o = vec2f(f32(i), f32(j));
                let id = hcell + o;
                var leaf: HerbCell;
                if (cached) {
                  let v = herbs[u32(cell.y + j) * HERB_SIDE + u32(cell.x + i)];
                  leaf = HerbCell(v.offset, v.threshold, v.shape.z, v.shape.xy, v.shape.w);
                  if (leaf.threshold > accept) { continue; }
                } else {
                  leaf = herb_cell(id);
                  if (leaf.threshold > accept) { continue; }
                }
                let c = o + 0.15 + leaf.offset - hf;
                let ca = leaf.axis.x;
                let sa = leaf.axis.y;
                var r = vec2f(ca * c.x - sa * c.y, sa * c.x + ca * c.y);
                let sq = leaf.squash;
                r.y /= sq;
                let rad = leaf.radius;
                let d = length(r) / rad;
                if (d < hd) {
                  hd = d;
                  hid = id;
                  // The leaf's frame: L = R*c, R's rows as the cache keeps them.
                  row0 = vec2f(ca, -sa) / rad;
                  row1 = vec2f(sa, ca) / (rad * sq);
                  L = vec2f(r.x, r.y / sq) / rad;
                }
              }
            }
          }
          // The nearest leaf's own outline, once per pixel (its frame again
          // from the cell hash): oval, pointed, kidney with a notch and a
          // scalloped rim (pennywort), or three-part; some half buried.
          // L is the pixel in the leaf's own frame (unit radius). The outline
          // is drawn there: a plain oval; a spear narrowing to its tip; a
          // round pennywort with a notch at the stalk and a scalloped rim;
          // or three leaflets (the angle's cosine and its triple and
          // ninefold, by Chebyshev: no trig). Some lie half buried.
          let broad = 1.0 / (1.0 + 0.3 * lush);
          L *= broad;
          hd *= broad;
          let cs = L.x * inverseSqrt(max(dot(L, L), 1e-8));
          let c3 = cs * (4.0 * cs * cs - 3.0);
          let c9 = c3 * (4.0 * c3 * c3 - 3.0);
          let kind = d_hash(hid + 11.3);
          var notch = 0.0;
          if (kind < 0.3) { hd = length(vec2f(L.x, L.y / max(1.0 - 0.75 * max(L.x, 0.0), 0.05))); }
          else if (kind < 0.55) {
            hd = hd / (1.0 + 0.05 * c9);
            notch = 1.0 - smoothstep(0.0, 0.06, abs(L.y) + L.x * 0.45);
          }
          else if (kind < 0.72) { hd = hd / (0.42 + 0.62 * smoothstep(-0.3, 0.85, c3)); }
          var leafIn = (1.0 - smoothstep(0.8, 1.0, hd)) * (1.0 - notch);
          let cut = d_hash(hid + 15.1);
          if (cut < 0.15) { leafIn *= smoothstep(-0.06, 0.06, L.x - (cut * 4.0 - 0.3)); }
          let tone = d_hash(hid + 6.1);
          // Dull greens, grey-greens and dry straw and brown; rust only now
          // and then (photo 05).
          var leafC = vec3f(0.075, 0.058, 0.04);
          if (tone < 0.34) { leafC = vec3f(0.05, 0.062, 0.03); }
          else if (tone < 0.62) { leafC = vec3f(0.062, 0.074, 0.034); }
          else if (tone < 0.8) { leafC = vec3f(0.07, 0.074, 0.04); }
          else if (tone < 0.89) { leafC = vec3f(0.085, 0.077, 0.05); }
          else if (tone < 0.97) { leafC = vec3f(0.075, 0.06, 0.042); }
          else { leafC = vec3f(0.09, 0.052, 0.034); }
          // Folded at the midrib: one half a little lighter, a pale vein.
          let fold = 1.0 + 0.06 * sign(L.y) * (d_hash(hid + 9.9) - 0.5) * 2.0;
          let vein = 1.0 + 0.18 * (1.0 - smoothstep(0.0, 0.07, abs(L.y))) * step(-0.85, L.x) * step(kind, 0.55);
          leafC *= (mix(0.76, 0.84, lush) + 0.38 * d_hash(hid + 2.4)) * (1.06 - hd * hd * 0.22) * fold * vein;
          // A leaf is there or not: where the mat thins it goes, not fades.
          // (Fading its fill with the mat left the folded rim and contact
          // ring as an empty glass oval on bare sand.)
          let present = smoothstep(0.12, 0.4, mat);
          let k = (1.0 - hFade) * present;
          // groundColor holds the mat's mean (density * 0.55 of herb green,
          // bake-ground.wgsl): take it out, so the litter shows between the
          // leaves as in the game, then lay the leaves (fading to that mean).
          let herbMean = vec3f(0.062, 0.078, 0.036);
          let baked = density * 0.55 * mat * (1.0 - woodFloorCover * 0.92);
          var under = max(albedo - herbMean * baked, vec3f(0.0)) / (1.0 - baked);
          under *= 1.0 - (1.0 - smoothstep(1.0, 1.5, hd)) * (1.0 - leafIn) * mix(0.55, 0.25, lush) * k;
          let herbC = mix(herbMean, leafC, 1.0 - hFade) * (0.85 + grain * 0.3);
          let herbCover = mix(density * 0.55 * mat, leafIn * present, 1.0 - hFade);
          albedo = mix(under, herbC, herbCover);
          lowCover = max(lowCover, leafIn * k * 0.4);
          // Not live's dome (it shaded each leaf as a pebble): a leaf folded
          // along its midrib, the halves falling away from the ridge, the
          // rim cupped up a little. Leaf-space slope, then Rᵀ into the ground.
          // As the sun sinks the leaves lie flatter: their sun-side halves took
          // a low sun at three times the sand's light (setting 8 at 19:00).
          let lieFlat = mix(0.25, 1.0, smoothstep(0.08, 0.4, frame.sunDir.y));
          let ridge = L.y / (abs(L.y) + 0.06);
          let g = vec2f(-0.35 * L.x, -0.75 * ridge) + L * (0.9 * smoothstep(0.65, 1.0, hd));
          gradXZ += (row0 * g.x + row1 * g.y) * (leafIn * k * 0.21 * lieFlat);
          herbCoverAll = herbCover;
        }
      }

      // Cat-scale clutter: beach pebbles/shells & forest fallen leaves/twigs (1213-1284).
      let nearDetail = 1.0 - smoothstep(0.006, 0.014, pxFoot);
      if (nearDetail > 0.01) {
        let sandy = smoothstep(0.35, 0.9, inland) * (1.0 - smoothstep(6.0, 9.5, inland)) * (1.0 - rocky);
        if (sandy > 0.01) {
          // The last high tide's line (photo 42): worn shells, mussel halves,
          // grit and a pebble or two gathered unevenly along the strandline
          // (3.4-5.8 m up the sand), thick in some stretches, empty in
          // others; a few strays elsewhere; now and then a starfish.
          let g = coast * 9.0;
          let id = floor(g);
          let f = fract(g);
          // The same line and stretches as the far strandline (step 2b).
          let line = inland - (4.6 + (d_noise(surfaceField, tilingSampler, coast * 0.22) - 0.5) * 2.4);
          let stretch = smoothstep(0.25, 0.55, d_noise(surfaceField, tilingSampler, coast * 0.35 + 21.0));
          let gather = exp(-line * line * 1.2) * stretch;
          let sunC = vec2f(-lWorld.x, lWorld.z);
          // (Strays only near the line: up the dune among the grass a lone
          // cup-up shell read as an empty glass disc.)
          let strays = 0.02 * (1.0 - smoothstep(5.2, 6.4, inland));
          if (d_hash(id + 3.7) < strays + 0.45 * gather) {
            let kind = d_hash(id + 4.4);
            let c = 0.3 + 0.4 * vec2f(d_hash(id + 1.3), d_hash(id + 7.9));
            let ang = d_hash(id + 5.1) * 6.283;
            let ca = cos(ang);
            let sa = sin(ang);
            let tone = d_hash(id + 8.8);
            var sz = 0.12 + pow(d_hash(id + 9.2), 2.0) * 0.2;
            if (kind < 0.4) { sz = 0.24 + 0.14 * d_hash(id + 9.2); }
            let df = f - c;
            let q = vec2f(ca * df.x - sa * df.y, sa * df.x + ca * df.y) / sz;
            var e = q;
            var col = vec3f(0.5, 0.48, 0.44);
            var lift = 0.2;
            var shine = 0.0;
            var cut = 1.0;
            if (kind < 0.4) {
              // Mussel half (photo 42): a pointed teardrop, a little bent,
              // growth lines round the beak; skin blue-black with a purple
              // sheen, or lying cup-up, pale nacre inside a dark rim.
              let b = vec2f(q.x, q.y + 0.18 * q.x * q.x);
              e = vec2f(b.x, b.y * 2.1 / max(1.0 - 0.7 * max(-b.x, 0.0), 0.15));
              let growth = 0.85 + 0.15 * sin(length(b - vec2f(-1.0, 0.0)) * 26.0);
              if (d_hash(id + 2.2) < 0.35) {
                // Nacre: blue-white to violet, with a broad blue-black lip.
                col = mix(vec3f(0.66, 0.68, 0.74), vec3f(0.34, 0.3, 0.42), smoothstep(0.15, 0.75, length(e)));
                col = mix(col, vec3f(0.05, 0.045, 0.07), smoothstep(0.68, 0.82, length(e)));
                lift = -0.15;
              } else {
                col = mix(vec3f(0.03, 0.035, 0.055), vec3f(0.08, 0.05, 0.09), smoothstep(-0.6, 0.6, b.y * 2.0 + tone - 0.5)) * growth;
                col = mix(col, vec3f(0.3, 0.27, 0.32), smoothstep(-0.55, -0.95, b.x) * 0.6);
                lift = 0.3;
              }
              shine = 1.0;
            } else if (kind < 0.7) {
              // Broken fan shell (cockle, scallop): ribs from the hinge, a
              // ragged break across the far side, cream to pink.
              let h = q + vec2f(0.9, 0.0);
              let a = atan2(h.y, h.x);
              let ribs = 0.8 + 0.2 * sin(a * 22.0);
              let outer = 0.9 + 0.1 * sin(a * 7.0 + tone * 6.0);
              e = vec2f(length(h) / (1.8 * outer), 0.0);
              cut = smoothstep(0.08, 0.0, abs(a) - (0.45 + 0.7 * d_hash(id + 15.7)));
              cut *= smoothstep(-0.06, 0.06, (0.3 + 0.5 * d_hash(id + 2.2)) - dot(q, normalize(vec2f(0.6, tone - 0.5))) * 0.5);
              col = mix(vec3f(0.84, 0.79, 0.7), vec3f(0.8, 0.58, 0.5), tone) * ribs * (0.8 + 0.2 * smoothstep(0.0, 1.0, length(h)));
              lift = 0.12;
              shine = 0.5;
            } else if (kind < 0.85) {
              // Limpet: an oval cone, pale rays on grey-brown, rings.
              e = vec2f(q.x, q.y * 1.25);
              let r = length(e);
              let rays = smoothstep(0.3, 0.9, sin(atan2(e.y, e.x) * 13.0) * 0.5 + 0.5);
              col = mix(vec3f(0.3, 0.27, 0.22), vec3f(0.7, 0.66, 0.58), rays * 0.6) * (0.85 + 0.15 * sin(r * 20.0));
              lift = 0.45;
            } else {
              // Pebble.
              e = vec2f(q.x, q.y * 1.3);
              col = select(mix(vec3f(0.3, 0.22, 0.15), vec3f(0.46, 0.36, 0.25), tone), mix(vec3f(0.22, 0.21, 0.2), vec3f(0.4, 0.38, 0.35), tone), kind < 0.93);
            }
            let d = length(e);
            // Half sunk: some lie with a part under the sand.
            let sunk = d_hash(id + 16.3);
            let buried = select(1.0, smoothstep(-0.08, 0.08, q.x - (sunk * 3.0 - 0.6)), sunk < 0.25);
            let cov = (1.0 - smoothstep(0.85, 1.0, d)) * cut * buried * sandy * nearDetail * (1.0 - lowCover);
            // A soft contact shadow, longer on the side away from the sun.
            let away = max(dot(df, sunC) * 4.0 / sz, 0.0);
            let edge = 1.0 - smoothstep(0.38, 0.5, max(abs(f.x - 0.5), abs(f.y - 0.5)));
            // (Hidden under cover, the find casts nothing either: its ring
            // alone read as an empty glass oval in the grass.)
            albedo *= 1.0 - (1.0 - smoothstep(1.0, 1.5 + away * 0.3, d)) * step(0.85, d) * cut * edge * 0.4 * sandy * nearDetail * (1.0 - lowCover);
            albedo = mix(albedo, col, cov);
            rough = mix(rough, 0.35, cov * shine * 0.12);
            gradXZ -= df / max(d * sz, 1e-4) * (cov * lift * d / sqrt(max(1.0 - d * d, 0.12)));
          }
          // Now and then a starfish (photo 42): its own 33 cm cells, so it can
          // be 18-22 cm across. Fat arms tapering from a broad middle, bent
          // and unequal; brick red, pale warts; lying proud, a soft shadow.
          let sg = coast * 3.0;
          let sid = floor(sg);
          if (d_hash(sid + 41.3) < 0.05 * gather) {
            let sdf = fract(sg) - 0.5;
            let sAng = d_hash(sid + 5.9) * 6.283;
            let sc = cos(sAng);
            let ss = sin(sAng);
            let ssz = 0.3 + 0.07 * d_hash(sid + 2.7);
            var sq = vec2f(sc * sdf.x - ss * sdf.y, ss * sdf.x + sc * sdf.y) / ssz;
            let sr = length(sq);
            sq += (d_hash(sid + 7.1) - 0.5) * 0.5 * sr * vec2f(-sq.y, sq.x);
            // Five arms at uneven angles (the angle read through a squashed,
            // sheared frame), unequal lengths, blunt rounded tips.
            let sw = vec2f(sq.x + sq.y * (d_hash(sid + 6.6) - 0.5) * 0.45, sq.y * (0.8 + 0.4 * d_hash(sid + 9.4)));
            let scs = sw.x * inverseSqrt(max(dot(sw, sw), 1e-8));
            let c5 = scs * (16.0 * scs * scs * scs * scs - 20.0 * scs * scs + 5.0);
            let uneven = 1.0 + 0.22 * dot(sq * inverseSqrt(max(dot(sq, sq), 1e-8)), vec2f(d_hash(sid + 3.3), d_hash(sid + 8.1)) * 2.0 - 1.0);
            let arms = (0.4 + 0.6 * smoothstep(-0.95, 0.9, c5)) * uneven;
            let sd = sr / arms;
            let sAway = max(dot(sdf, sunC) * 3.0 / ssz, 0.0);
            let sEdge = 1.0 - smoothstep(0.4, 0.5, max(abs(sdf.x), abs(sdf.y)));
            albedo *= 1.0 - (1.0 - smoothstep(0.9, 1.3 + sAway * 0.35, sd)) * step(0.9, sd) * sEdge * 0.5 * sandy * nearDetail * (1.0 - lowCover);
            let sCov = (1.0 - smoothstep(0.86, 1.0, sd)) * sandy * nearDetail * (1.0 - lowCover);
            if (sCov > 0.0) {
              // Pale warts a few mm across, raised; their mean far off.
              let wFade = smoothstep(0.002, 0.006, pxFoot);
              let wn = mix(d_noise(surfaceField, tilingSampler, sg * 110.0), 0.5, wFade);
              let wart = smoothstep(0.55, 0.75, wn);
              var sCol = mix(vec3f(0.36, 0.06, 0.025), vec3f(0.5, 0.11, 0.04), smoothstep(0.9, 0.3, sd));
              sCol = mix(sCol, vec3f(0.7, 0.4, 0.26), wart * 0.45 + wFade * 0.08);
              albedo = mix(albedo, sCol, sCov);
              gradXZ -= sdf / max(sd * ssz, 1e-4) * (sCov * 0.35 * sd / sqrt(max(1.0 - sd * sd, 0.15)));
            }
          }
        }
        let forestLitterNear = select(
          litter,
          clamp(max(litter * 1.2, canopyShade * smoothstep(5.5, 11.0, inland) * 0.95), 0.0, 1.0),
          woodFloorOn,
        );
        let floorMix = max(forestLitterNear, smoothstep(9.0, 15.0, inland) * 0.35) * (1.0 - rocky)
          * (1.0 - grassy * select(0.6, 0.35, woodFloorOn)) * (1.0 - lowCover) * nearDetail;
        if (floorMix > 0.02) {
          // A leaf stays inside its 10 cm cell: one cut by the cell's edge
          // shows a straight side and reads as a paper triangle.
          let g = coast * 10.0;
          let id = floor(g);
          let f = fract(g);
          // Out of the litter, leaves lie mostly under the bushes.
          if (d_hash(id + 8.1) < select(0.6 * (0.15 + 0.85 * max(forestLitterNear, groundContact)), 0.86, woodFloorOn)) {
            let c = 0.36 + 0.28 * vec2f(d_hash(id + 2.9), d_hash(id + 6.3));
            let ang = d_hash(id + 1.7) * 6.283;
            let ca = cos(ang);
            let sa = sin(ang);
            let df = f - c;
            let q = vec2f(ca * df.x - sa * df.y, sa * df.x + ca * df.y);
            let len = 0.13 + d_hash(id + 3.3) * 0.14;
            let halfW = len * 0.42 * (1.0 - pow(abs(q.x) / len, 2.0));
            let leaf = (1.0 - smoothstep(halfW * 0.8, halfW, abs(q.y))) * step(abs(q.x), len) * floorMix;
            let vein = 1.0 - smoothstep(0.0, 0.012, abs(q.y)) * 0.25;
            let hTone = d_hash(id + 4.8);
            var leafCol = mix(
              mix(vec3f(0.1, 0.078, 0.055), vec3f(0.18, 0.16, 0.125), hTone),
              vec3f(0.11, 0.14, 0.07),
              step(0.92, d_hash(id + 9.9)),
            );
            if (woodFloorOn) {
              // Pink-brown to warm cinnamon-rust small dry leaves (photos 26-28).
              leafCol = mix(
                mix(vec3f(0.155, 0.088, 0.066), vec3f(0.255, 0.128, 0.074), hTone),
                vec3f(0.27, 0.20, 0.148),
                step(0.74, d_hash(id + 9.9)),
              );
            }
            albedo = mix(albedo, leafCol * vein * (0.8 + grain * 0.3), leaf * 0.9);
            if (abs(q.x) < len) {
              let band = max(halfW * 0.2, pxFoot * 10.0);
              let t = clamp((abs(q.y) - halfW + band) / band, 0.0, 1.0);
              gradXZ -= vec2f(sa, ca) * (sign(q.y) * 6.0 * t * (1.0 - t) / band * 0.026 * floorMix);
            }
          }
          let t = coast * 4.0;
          let tid = floor(t);
          let tf = fract(t) - 0.5;
          // Out in the scrub the twig drift above takes over.
          if (d_hash(tid + 12.3) < select(0.45, 0.64, woodFloorOn) * smoothstep(0.1, 0.4, forestLitterNear)) {
            let ang = d_hash(tid + 4.1) * 3.1416;
            let axis = vec2f(cos(ang), sin(ang));
            let along = clamp(dot(tf, axis), -0.38, 0.38);
            let nearest = axis * along + vec2f(-axis.y, axis.x) * along * along * 0.4;
            let width = 0.016 + d_hash(tid + 7.7) * 0.02;
            let dTwig = length(tf - nearest);
            let twig = (1.0 - smoothstep(width * 0.6, width, dTwig)) * floorMix;
            albedo = mix(albedo * (1.0 - (1.0 - smoothstep(width, width * 2.5, dTwig)) * 0.25 * floorMix), select(vec3f(0.2, 0.13, 0.08), vec3f(0.14, 0.092, 0.064), woodFloorOn), twig);
            let band = max(width * 0.4, pxFoot * 4.0);
            let tt = clamp((dTwig - width + band) / band, 0.0, 1.0);
            gradXZ -= (tf - nearest) / max(dTwig, 1e-4) * (6.0 * tt * (1.0 - tt) / band * 0.024 * floorMix);
          }
        }
      }

      // Grain bump: 4 mm of the 38 and 90 a metre octaves, each to its fade.
      if ((shadeFlags & SHADE_NORMALS) != 0u && pxFoot < 0.0132) {
        let f38 = 1.0 - smoothstep(0.2, 0.5, pxFoot * 38.0);
        let f90 = 1.0 - smoothstep(0.2, 0.5, pxFoot * 90.0);
        let eps = max(pxFoot, 0.003);
        let g0 = d_noise(surfaceField, tilingSampler, coast * 38.0);
        let gx = d_noise(surfaceField, tilingSampler, (coast + vec2f(eps, 0.0)) * 38.0);
        let gz = d_noise(surfaceField, tilingSampler, (coast + vec2f(0.0, eps)) * 38.0);
        gradXZ += vec2f(gx - g0, gz - g0) * (0.0024 * f38 / eps);
        if (f90 > 0.01) {
          let h0 = d_noise(surfaceField, tilingSampler, coast * 90.0);
          let hx = d_noise(surfaceField, tilingSampler, (coast + vec2f(eps, 0.0)) * 90.0);
          let hz = d_noise(surfaceField, tilingSampler, (coast + vec2f(0.0, eps)) * 90.0);
          gradXZ += vec2f(hx - h0, hz - h0) * (0.0016 * f90 / eps);
        }
      }

      sandGlint = (1.0 - smoothstep(0.003, 0.008, pxFoot)) * (1.0 - rocky) * (1.0 - litter) * smoothstep(0.3, 1.0, inland)
        * (1.0 - max(herbCoverAll, smoothstep(0.02, 0.2, sourfig) * lowCover)) * (1.0 - woodFloorCover);
    }

    // 2b. Mid-distance octaves the 9 cm map cannot hold (GROUND_COLOUR_GLSL's
    // strata, sour fig fingers, scrub speck, strandline bits), from a tiling
    // tile whose mips are the live fade to the mean: sharp from the eye to
    // where a pixel spans them, then their mean, filtered, never sparkling.
    var midSpeck = 0.5;
    if ((shadeFlags & SHADE_GROUND_MID) != 0u) {
      let figK = smoothstep(0.02, 0.2, sourfig) * lowCover;
      let inWrack = inland > 2.65 && inland < 6.55;
      if (rocky > 0.01 || figK > 0.01 || scrub > 0.02 || inWrack) {
        let mid = textureSampleGrad(groundDetailTex, detailSampler, coast * 0.25, dPdx.xz * 0.25, dPdy.xz * 0.25);
        // Granite strata: the (5, 15) octave of the granite's light-dark mix.
        albedo = max(albedo + rocky * vec3f(0.18, 0.17, 0.15) * 0.4 * (mid.r - 0.5), vec3f(0.0));
        // Sour fig: fig *= 0.35 + fingers * 1.1, baked at the mean (0.9).
        albedo *= mix(1.0, (0.35 + 1.1 * mid.g) / 0.9, figK);
        midSpeck = mid.b;
        if (inWrack) {
          let strand = inland - (4.6 + (d_noise(surfaceField, tilingSampler, coast * 0.22) - 0.5) * 2.4);
          let wrack = exp(-strand * strand * 9.0) * smoothstep(0.4, 0.62, d_noise(surfaceField, tilingSampler, coast * 0.35 + 21.0));
          // Baked with the bits at their mean (0.31); the tile holds bits - 0.31.
          albedo += (vec3f(0.13, 0.1, 0.06) - albedo) * (wrack * (mid.a - 0.5) * 0.52);
        }
      }
    }

    // 3. Travelling wind gust sheen on grass & far scrub.
    var vGroundGust = 0.55;
    let bStr = frame.motionCurr.windParams.x * frame.motionCurr.windParams.w;
    if ((grassy > 0.02 || scrub > 0.02) && bStr > 0.001) {
      vGroundGust = gust_at(coast, frame.motionCurr);
      if (grassy > 0.02) {
        albedo *= 1.0 + smoothstep(0.1, 0.6, grassy) * 0.25 * (vGroundGust - 0.55) * bStr;
      }
    }

    // 4. Far painted fynbos/strandveld scrub from baked groundScrub (only > 5.5 m).
    if ((shadeFlags & SHADE_GROUND_SCRUB) != 0u && scrub > 0.02 && dist > 5.5) {
      let coverNear = smoothstep(5.5, 11.0, dist);
      let gs = textureSampleGrad(groundScrubTex, groundMipSampler, gUv, dUVdx, dUVdy);
      let bushCover = gs.a * coverNear;
      var bushCol = gs.rgb * gs.rgb;
      bushCol *= 1.0 + (vGroundGust - 0.55) * 0.3 * bStr;
      // The speck's finer octaves (c2, c3, sprigs): bush *= 0.5 + speck.
      bushCol *= 1.0 + 0.64 * (midSpeck - 0.5);
      albedo *= mix(1.0, rimDark, coverNear * (1.0 - bushCover));
      // Each bush stands up: its dome takes the sun on one side, and it
      // throws a shadow down-sun (the body read a step up-sun of here).
      let relief = textureSampleGrad(scrubReliefTex, groundMipSampler, gUv, dUVdx, dUVdy);
      gradXZ += (relief.rg - 0.5) * 2.0 * smoothstep(0.35, 0.9, bushCover);
      let sunUp = lWorld.y;
      if (sunUp > 0.05) {
        let up = vec2f(lWorld.x, -lWorld.z) * (0.36 * 0.825 / max(sunUp, 0.3));
        let body = textureSampleGrad(scrubReliefTex, groundMipSampler, gUv + up * frame.terrainRect.zw, dUVdx, dUVdy).b;
        albedo *= 1.0 - 0.4 * body * (1.0 - bushCover) * smoothstep(0.05, 0.25, sunUp) * coverNear;
      }
      albedo = mix(albedo, bushCol, bushCover);
      rough = mix(rough, 0.8, bushCover);
      lowCover = max(lowCover, bushCover);
      sandGlint *= 1.0 - bushCover;
    }
    sandGlint *= 1.0 - lowCover;

    // 5. Shoreline swash (film, foam lace, bubbles, glassy wet sand — only inland < 4.5 m).
    if ((shadeFlags & SHADE_GROUND_SWASH) != 0u && inland < 4.5) {
      let along = shore_along(coast);
      let bTime = frame.motionCurr.windParams.y;
      var sw = eval_swash(along, inland, bTime, pixel, frame.swell);
      // Behind a retreating wave the sand dries unevenly: the crests of its
      // lumps first, the hollows holding their water and shine longer.
      sw.z = max(sw.x, pow(max(sw.z, 1e-5), mix(0.5, 2.4, mottled)));
      swashFilm = sw.x;
      // The sea over the sand. Live's ground thins into the sea over
      // -0.35..0.7 m inland (forest.js `fade`), so there the water's own
      // film shows, mirroring, with the breaker's residue lace on it
      // (ocean.wgsl surf_foam at the waterline, fully broken). The joined
      // sea's land blend keeps thin water nearly clear, foam and all, so
      // the ground draws that film and lace itself.
      var shoreLace = 0.0;
      var seaShows = 0.0;
      // (The real island's shore only: synthetic grids carry no coastline.)
      let shoreBed = (shadeFlags & SHADE_SHORE_BED) != 0u && frame.terrainRect.z < 0.01;
      if (((shadeFlags & SHADE_SHORE_LACE) != 0u || shoreBed) && inland < 0.75) {
        let edgeN = inland + (mottled - 0.5) * 0.7 + (d_noise(surfaceField, tilingSampler, coast * 4.0) - 0.5) * 0.3;
        seaShows = 1.0 - smoothstep(-0.35, 0.7, edgeN);
      }
      if (shoreBed) {
        underSea = seaShows;
        swashFilm = max(swashFilm, seaShows);
      }
      if ((shadeFlags & SHADE_SHORE_LACE) != 0u && seaShows > 0.002) {
        {
          let theta = breaker_theta(along * frame.swell.x - frame.swell.y * bTime + frame.swell.z, 0.65, 0.75);
          let phase = theta - 6.283185 * round(theta / 6.283185);
          let omega = max(frame.swell.y, 0.001);
          let age = select(6.283185 - phase, -phase, phase <= 0.0) / omega;
          // exp(-age / tau) / (1 - exp(-period / tau)), tau = 0.55 period.
          let residue = exp(-age * omega / (6.283185 * 0.55)) * 1.1937;
          let patches = 1.5 * smoothstep(0.22, 0.78, d_noise(surfaceField, tilingSampler, coast * 0.035 + vec2f(bTime * 0.004, 0.0)));
          // Lace, never a sheet: over the swash live shows thin lace and the
          // front's line all through the uprush (setting 23 sampled every
          // 0.17 s). The roller carries the lace over the crest, where the
          // residue drops, in the residue's own patches: uniform, it laid a
          // solid raft across the band.
          let roller = smoothstep(-0.35, 0.02, phase) * (1.0 - smoothstep(0.05, 1.1, phase));
          // The uprush's own foam (ocean.wgsl s.y * mix(rafts * 0.8, 1, front))
          // stays: under the same cap it reads as lace, as live's does.
          let rafts = smoothstep(0.35, 0.7, swash_value(coast * 0.8 + vec2f(bTime * 0.05, -inland * 2.2 - bTime * 0.1)));
          let uprush = sw.y * mix(rafts * 0.8, 1.0, 1.0 - smoothstep(0.08, 0.5, sw.w));
          let density = min(max(max(residue, roller) * patches * 0.6, uprush), 0.7);
          // The lace sloshes with the bore (sea_surf_breaker's excursion).
          let radial = normalize(coast - vec2f(58.0, 70.0));
          let coords = coast - radial * (0.43 * sin(phase));
          shoreLace = shore_lace_cover(coords, density, bTime, pixel) * 0.95 * seaShows;
          swashFilm = max(swashFilm, seaShows);
        }
      }
      // Lace stranded on the sand the film has just left: a few seconds,
      // while the sand is freshly drained (sw.z, the wet, falls with age).
      let stranded = smoothstep(0.86, 0.98, sw.z) * (1.0 - sw.x) * 0.8;
      if (max(sw.y, stranded) > 0.002) {
        // The front's rim: 8-30 cm of thick bubbly foam, scalloped, its
        // width changing along the front.
        let rimWide = 0.6 + 0.8 * swash_value(vec2f(along * 3.0, bTime * 0.3) + 21.0);
        let foamLead = exp(-sw.w * 7.0 / rimWide) * sw.x;
        let foamRafts = smoothstep(
          0.32, 0.72,
          swash_value(vec2f(along * 0.32, inland * 0.55) + vec2f(bTime * 0.04, 0.0)) * 0.7
            + swash_value(vec2f(along * 1.1, inland * 1.6) + 9.0) * 0.3,
        );
        let foamStreaks = swash_value(vec2f(along * 5.0, inland * 0.45 - bTime * 0.25) + 3.0);
        let foamDensity = max(sw.y, stranded) * mix((0.15 + 1.05 * foamRafts) * (0.45 + 0.8 * foamStreaks), 0.95, foamLead);
        // Cells of ~17 cm (photo 18's net), not the ~35 cm of the sea's lace.
        swashCover = swash_foam(vec2f(along * 0.7, inland) * 2.0, foamDensity, bTime, pixel * 2.0);
      }
      let bubbles = swash_bubbles(coast, bTime, pixel, smoothstep(0.04, 0.35, sw.y + sw.x * 0.12));
      // Wet sand: darker and more saturated than dry (water in the pores),
      // the same rule as the bed at the sea's edge (sea-transport shelf_floor).
      albedo = mix(albedo, pow(max(albedo, vec3f(1e-4)), vec3f(1.35)) * 0.9, sw.z);
      albedo *= mix(vec3f(1.0), vec3f(0.9, 0.98, 1.0), swashFilm * smoothstep(0.0, 0.8, sw.w));
      // Under the sea's edge live shows the ocean's own bed (ocean.wgsl
      // seabed): pale quartz sand washed of the beach's dark minerals, in
      // shore-parallel ripples, never the wet band's brown. The ground
      // melts into it across the band, as live's ground fades out there.
      if (underSea > 0.002) {
        let rippleWarp = d_noise(surfaceField, tilingSampler, coast * 0.35) * 3.0;
        let ripples = 0.5 + 0.5 * sin(-inland * 5.5 + rippleWarp + along * (9.0 / 62.0));
        let bed = mix(vec3f(0.45, 0.4, 0.29), vec3f(0.57, 0.51, 0.38), d_noise(surfaceField, tilingSampler, coast * 0.9)) * (0.82 + ripples * 0.22);
        // Seen through the sea's film: live's band, measured in 10 cm steps
        // over seven moments of setting 23 (fitted where the joined sea has
        // drained from the band, so the ground alone shows).
        albedo = mix(albedo, bed * vec3f(0.64, 0.70, 0.79), underSea);
      }
      swashCover = max(swashCover, bubbles.x);
      // Where the sea shows through (live's ground fades there), the sand's
      // own foam and bubble rings give way to the sea's lace.
      swashCover = swashCover * (1.0 - seaShows) + shoreLace;
      // (No separate front line on the sand: the lace's own rim is the edge.)
      if (frame.sunColor.w > 0.01) {
        let bloom = smoothstep(0.25, 0.7, d_noise(surfaceField, tilingSampler, coast * 0.018 + vec2f(bTime * 0.003, 3.7)));
        swashGlow = sw.y * sw.x * bloom * frame.sunColor.w * (0.1 + 0.9 * swashCover);
      }
      albedo = mix(albedo, vec3f(0.8, 0.82, 0.83), swashCover);
      gradXZ *= 1.0 - swashFilm * 0.9;
      // The film's own wavelets, a few millimetres high (forest.js nearFilm):
      // they break its mirror into moving sparkles, where a pixel resolves them.
      // Live fades them over 1-4 cm pixels, at its 2880 x 1800: here a
      // pixel is ~2.3 times wider, and the cells (11 x 17 cm) still take two
      // or more of them out to 9 cm (with filmSky; it mirrors them).
      // The steep wavelets only where the view looks toward the low sun:
      // there they break its path into spangles (setting 01 at dawn).
      // Elsewhere they swung the mirror across the horizon's warm band and
      // drew hard blue and gold streaks (setting 23 at dusk); there the
      // film is live's, gentle and smooth (reference photo 19).
      let lookH = -vWorld.xz * inverseSqrt(max(dot(vWorld.xz, vWorld.xz), 1e-6));
      let sunH = lWorld.xz * inverseSqrt(max(dot(lWorld.xz, lWorld.xz), 1e-6));
      let towardSun = select(0.0, smoothstep(0.35, 0.85, dot(lookH, sunH)) * smoothstep(-0.02, 0.05, lWorld.y),
        (shadeFlags & SHADE_FILM_SKY) != 0u);
      let filmFade = mix(vec2f(0.01, 0.04), vec2f(0.03, 0.09), towardSun);
      let nearFilm = swashFilm * (1.0 - smoothstep(filmFade.x, filmFade.y, pixel));
      if (nearFilm > 0.0 && (shadeFlags & SHADE_NORMALS) != 0u) {
        let dc = coast - vec2f(58.0, 70.0);
        let r2 = max(dot(dc, dc), 1.0);
        let dAlong = vec2f(-dc.y, dc.x) * (62.0 / r2);
        let dInland = -dc * inverseSqrt(r2);
        let q = vec2f(along * 6.0, inland * 9.0 + bTime * 1.3);
        let e = 0.05;
        let w0 = d_noise(surfaceField, tilingSampler, q);
        let wu = (d_noise(surfaceField, tilingSampler, q + vec2f(e, 0.0)) - w0) / e;
        let wv = (d_noise(surfaceField, tilingSampler, q + vec2f(0.0, e)) - w0) / e;
        let filmSky = (shadeFlags & SHADE_FILM_SKY) != 0u;
        gradXZ += (dAlong * (6.0 * wu) + dInland * (9.0 * wv)) * (mix(0.0025, 0.0075, towardSun) * nearFilm);
        // With the sharp mirror: the slopes live's film shows (spangles a
        // few centimetres long all the way to the feet), from wavelets the
        // half pixels resolve: the sand's grain under live's film is finer
        // than they reach. A second octave, three times finer.
        let fineFilm = swashFilm * (1.0 - smoothstep(0.012, 0.03, pixel)) * towardSun;
        if (filmSky && fineFilm > 0.0) {
          let q2 = vec2f(along * 19.0, inland * 27.0 - bTime * 2.1) + 41.0;
          let f0 = d_noise(surfaceField, tilingSampler, q2);
          let fu = (d_noise(surfaceField, tilingSampler, q2 + vec2f(e, 0.0)) - f0) / e;
          let fv = (d_noise(surfaceField, tilingSampler, q2 + vec2f(0.0, e)) - f0) / e;
          gradXZ += (dAlong * (19.0 * fu) + dInland * (27.0 * fv)) * (0.0025 * fineFilm);
        }
      }
      // Sand drained a wave or two ago keeps a skin of water and mirrors the
      // sky at grazing angles; it goes matte as it dries.
      let glassy = smoothstep(0.45, 0.9, sw.z);
      rough = mix(rough, 0.25, sw.z);
      rough = mix(rough, 0.08, glassy);
      rough = mix(rough, 0.04, swashFilm * (1.0 - swashCover));
      rough = mix(rough, 0.7, swashCover);
      rough = mix(rough, 0.02, bubbles.y);
    }

    // 6. Rain damp & pooling (forest.js:1944-1953, zero cost in clear weather).
    let rainWetness = frame.hazeToward.w;
    let rainFilm = frame.hazeAway.w;
    if (rainWetness > 0.001 || rainFilm > 0.001) {
      let rainExposure = clamp(1.0 - canopyShade * 1.15, 0.08, 1.0);
      let rainDamp = rainWetness * rainExposure;
      let rainBare = (1.0 - max(lowCover, grassy) * 0.78) * (1.0 - max(wet, swashFilm));
      let pooling = smoothstep(0.32, 0.82, drainage + (0.5 - mottled) * 0.6);
      let film = rainFilm * rainExposure * rainBare;
      albedo *= 1.0 - rainDamp * (0.14 + 0.19 * pooling) * rainBare;
      rough = mix(rough, min(rough, mix(0.56, 0.16, pooling)), film);
    }

    if ((shadeFlags & SHADE_NORMALS) != 0u) {
      nCoast = perturb_normal_grad(nCoast, vec3f(gradXZ.x, 0.0, gradXZ.y), 1.4);
    }
  } else {
    // Plain stand-in ground (for timing comparisons when groundSurface = false).
    let relief = textureSampleLevel(surfaceField, tilingSampler, (coast * 0.78 + 8.2 + 0.5) / 256.0, 0.0).r;
    albedo = baseCol * (0.94 + (mottled - 0.5) * 0.24 + (relief - 0.5) * 0.14);
    let grassK = max(grassy, max(scrub * 0.7, sourfig));
    let dampShore = 1.0 - smoothstep(0.2, 2.8, inland);
    let rainWet = frame.hazeToward.w * (1.0 - grassK * 0.65);
    albedo = mix(albedo, vec3f(0.22, 0.20, 0.18), rocky * 0.45);
    albedo *= 1.0 - max(dampShore * 0.25, rainWet * (0.14 + drainage * 0.18));
    rough = mix(mix(0.92, 0.55, rainWet), 0.28, dampShore * (1.0 - smoothstep(0.02, 0.2, pxFoot)));
    if ((shadeFlags & SHADE_CONTACT) != 0u) {
      let gfUv = (coast - frame.groundRect.xy) * frame.groundRect.zw;
      groundContact = textureSampleLevel(groundField, groundMipSampler, gfUv, 0.0).g;
    }
  }

  let nWorld = normalize(coast_to_world_dir(nCoast));
  // (Under the sea's edge the ground's own shadow fades with the ground, as
  // live's does: its water lights its bed without the shadow map.)
  let sh = mix(sample_shadow_hook(shadowTex, shadowSampler, frame, posCoast, nCoast, canopyShade), 1.0, underSea);
  let night = frame.sunColor.w;
  let skyVisible = 1.0 - canopyShade * (1.0 - 0.85 * night);
  // By night the key is the land's own light (lighting.js nightKey): live's
  // sea, which shows under the sea's edge, is lit without it. Glinting off
  // the film there it was a field of bright specks (setting 22).
  let sunIrr = select(vec3f(0.0), frame.sunColor.rgb * sun_through_leaves(frame, sh, canopyShade) * (1.0 - underSea * night), (shadeFlags & SHADE_SUN) != 0u);

  var directDiff = vec3f(0.0);
  var directSpec = vec3f(0.0);
  var indirectDiff = vec3f(0.0);
  var indirectSpec = vec3f(0.0);

  if ((shadeFlags & SHADE_SUN) != 0u) {
    let ndl = max(dot(nWorld, lWorld), 0.0);
    directDiff = albedo * INV_PI * sunIrr * ndl;
    // By night the key stands for the sky's bright side (lighting.js
    // nightKey), a broad source: no pin-sharp glints off the wet film.
    directSpec = vec3f(direct_specular(nWorld, vWorld, lWorld, max(rough, 0.35 * night))) * sunIrr * ndl;
  }

  if ((shadeFlags & SHADE_SKY_SH) != 0u) {
    let usePbr = (shadeFlags & SHADE_PBR_IBL) != 0u;
    var ibl = eval_pbr_ibl(albedo, nWorld, vWorld, rough, frame.skySH, usePbr, true);
    // FILM_HORIZON_GLSL (forest.js:725-744): glossy wet sand / swash mirrors drawn horizon hue.
    if ((shadeFlags & SHADE_GROUND_SWASH) != 0u && rough < 0.3) {
      let filmGloss = 1.0 - smoothstep(0.08, 0.3, rough);
      let mirrorUp = ibl.reflDir.y;
      let horizon = mix(
        frame.hazeAway.rgb,
        frame.hazeToward.rgb,
        pow(clamp(0.5 + 0.5 * dot(ibl.reflDir, lWorld), 0.0, 1.0), 2.5),
      );
      // Live's ground mirrors its environment map, sharp at the film's
      // roughness: the low sun's blaze toward it, the island's bounce in
      // the lowest 20 degrees, the blue above. The film's wavelets swing
      // its mirror across that band, so it breaks into gold spangles and
      // dark troughs (setting 01 at dawn: luma p10 89, p95 135, p99 159
      // over the film; the SH alone, too blurred to vary: 97, 118, 126).
      // The map itself, the same the SH is summed from, stands in; the
      // horizon's hue then goes on as live's FILM_HORIZON does.
      var seen = ibl.reflRad;
      if ((shadeFlags & SHADE_FILM_SKY) != 0u) {
        seen = mix(seen, film_env(ibl.reflDir), filmGloss);
      }
      let lumaW = vec3f(0.2126, 0.7152, 0.0722);
      let drawn = horizon * (dot(seen, lumaW) / max(dot(horizon, lumaW), 1e-6));
      let k = 0.6 * filmGloss * (1.0 - smoothstep(0.08, 0.35, mirrorUp));
      let adj = mix(seen, drawn, k);
      ibl.spec *= adj / max(ibl.reflRad, vec3f(1e-5));
    }
    indirectDiff = ibl.diff;
    indirectSpec = ibl.spec;
  }

  // SAND_GLINT_GLSL (forest.js:846-866): lowCover foliage tint + quartz sand glints.
  if ((shadeFlags & SHADE_GROUND_SURF) != 0u) {
    indirectSpec *= 1.0 - lowCover * 0.5;
    directSpec *= 1.0 - lowCover * 0.5;
    directDiff += sunIrr * albedo * vec3f(0.2, 0.3, 0.08) * lowCover * INV_PI;
    if (sandGlint > 0.01 && (shadeFlags & SHADE_SUN) != 0u) {
      let wk = wake_band_at(vec3f(posCoast.x, posCoast.y, -posCoast.z), frame.motionCurr);
      // A grain's glint is a point: drawn only where its 3.8 mm cell spans
      // a few pixels, as a soft disc at least a pixel wide whose light is
      // spread over it, so it neither aliases nor crawls as the eye moves;
      // and mostly looking toward the sun, where real sand sparkles.
      let cellUV = coast * 260.0;
      let pxCells = pxFoot * 260.0;
      let nearGrain = 1.0 - smoothstep(0.32, 0.55, pxCells);
      let away = -vWorld.xz;
      let sunward = smoothstep(-0.1, 0.7, dot(away, lWorld.xz) * inverseSqrt(max(1e-6, dot(away, away) * dot(lWorld.xz, lWorld.xz))));
      let glintCell = floor(cellUV);
      if (nearGrain * sunward > 0.01 && d_hash(glintCell + 0.37) < 0.05 + 0.25 * wk) {
        let tilt = vec3f(d_hash(glintCell + 1.1), d_hash(glintCell + 2.3), d_hash(glintCell + 3.7)) - 0.5;
        let facet = normalize(nWorld + tilt * 0.9);
        let mirror = dot(reflect(-lWorld, facet), vWorld);
        let centre = glintCell + 0.3 + 0.4 * vec2f(d_hash(glintCell + 4.1), d_hash(glintCell + 5.3));
        let radius = max(0.12, 0.7 * pxCells);
        let disc = (1.0 - smoothstep(0.25 * radius, radius, length(cellUV - centre))) * (0.12 / radius);
        let flash = smoothstep(0.985, 0.998, mirror) * disc * nearGrain * sunward * sandGlint * (1.0 - swashFilm) * (1.0 - swashCover) * (1.0 + 4.0 * wk) * (1.0 - lowCover);
        directSpec += sunIrr * flash * 3.0;
      }
    }
  }

  // Landmark contact occlusion & canopy occlusion (forest.js:1974-1975, 683-707).
  let contactK = 1.0 - 0.55 * groundContact;
  if ((shadeFlags & SHADE_WOOD_LIGHT) != 0u && canopyShade > 0.08 && night < 0.5) {
    // Warm dappled sun patches in cool blue-green forest shade (photos 27, 29, 30):
    // sunlit ovals warm up while shaded floor keeps cool sky tint + readable roof bounce.
    let canK = smoothstep(0.08, 0.58, canopyShade) * (1.0 - night * 2.0);
    let patchWarm = smoothstep(0.10, 0.88, sh) * canK;
    directDiff *= mix(vec3f(1.0), vec3f(1.22, 1.06, 0.84), patchWarm);
    let shadeCool = (1.0 - sh * 0.74) * canK;
    // Milder since the white balance (lighting.js): the sky's light is bluer
    // against a neutral sun already.
    indirectDiff *= mix(vec3f(1.0), vec3f(0.92, 0.99, 1.07), shadeCool);
  }
  var skyLit = skyVisible;
  var bounceFill = frame.canopyLight.rgb * vec3f(0.07, 0.10, 0.05) * (1.0 - skyVisible);
  if ((shadeFlags & SHADE_WOOD_LIGHT) != 0u) {
    // Glowing yellow-green roof bounce + cool sky leak: deep shade stays readable, never black.
    let canopyBounce = vec3f(0.088, 0.135, 0.055) + vec3f(0.024, 0.040, 0.056);
    bounceFill = frame.canopyLight.rgb * canopyBounce * contactK * (1.0 - skyVisible);
  }
  if (frame.bounce.w > 0.0) {
    // Bounced light: the sky this spot sees, and the light off what is round it.
    let bl = bounce_ground(bounceGround, bounceSampler, frame, posCoast, nWorld);
    skyLit = mix(skyLit, max(bl.sky, 0.5 * skyLit), frame.bounce.w); // the volume sees the real cover; half the tuned canopy term is the floor
    bounceFill += (bl.fill * INV_PI - bounceFill) * frame.bounce.w; // the real surroundings replace the made-up fill
  }
  indirectDiff = indirectDiff * contactK * skyLit;
  indirectSpec = indirectSpec * contactK * (skyLit * skyLit);
  if ((shadeFlags & SHADE_SKY_SH) != 0u) {
    indirectDiff = max(indirectDiff + bounceFill * albedo, vec3f(0.0));
  }

  var color = directDiff + directSpec + indirectDiff + indirectSpec + vec3f(0.05, 0.42, 0.95) * swashGlow * 0.12;
  if (frame.magic.on.x > 0.0) {
    color += magic_light(frame.magic, vec3f(posCoast.x, posCoast.y, -posCoast.z), nWorld, vWorld, albedo, rough, dist, false, true, 0.85);
  }
  color = apply_fog(color, dist, -vWorld, frame);

  let mot = compute_motion(frame, posCoast, posCoast);

  textureStore(hdrDst, vec2i(px), vec4f(max(color, vec3f(0.0)), dist));
  textureStore(motionDst, vec2i(px), mot);
}
