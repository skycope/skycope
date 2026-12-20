// Specialized compute shading pass for Rock pixels (MAT_ROCK = 2).
// Reads baked 3D granite weathering (rockAlbedo) and 3D bump gradients
// (rockNormal) with explicit mip level, plus groundField height & bounce,
// then evaluates orientation-dependent streaks/patina/crust/skirt, shore
// zonation (lichen, Xanthoria, Verrucaria, barnacles, algae, swash), rain
// drainage, near-eye crystal grain/seams, and physical dielectric IBL.
import {
  FrameUniforms, SceneTables, MeshVertex, GeoInfo, SetInfo, SetLevel,
  InstanceData, VisibleInstance, MAT_ROCK,
  SHADE_SUN, SHADE_SKY_SH, SHADE_ROCK_SURF, SHADE_CONTACT, SHADE_NORMALS,
  SHADE_PBR_IBL, oct_decode, unpack_quat, quat_rotate
} from "./common.wgsl";
import {
  INV_PI, calc_barycentrics, eval_pbr_ibl, sample_shadow_hook,
  direct_specular, apply_fog, compute_motion, coast_to_world_dir, bounce_light, magic_light
} from "./shade-common.wgsl";
import {
  TURN3, d_noise3, rock_grain, d_shore, shore_along, swash_phase, perturb_normal_grad
} from "./surface-common.wgsl";

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var visTex: texture_2d<u32>;
@group(0) @binding(2) var<storage, read> tileLists: array<u32>;
@group(0) @binding(3) var<storage, read> meshVertices: array<MeshVertex>;
@group(0) @binding(4) var<storage, read> meshIndices: array<u32>;
@group(0) @binding(5) var<uniform> tables: SceneTables;
@group(0) @binding(8) var<storage, read> instances: array<InstanceData>;
@group(0) @binding(9) var<storage, read> visible: array<VisibleInstance>;
@group(0) @binding(10) var surfaceVolume: texture_3d<f32>;
@group(0) @binding(11) var tilingSampler: sampler;
@group(0) @binding(12) var shadowTex: texture_depth_2d_array;
@group(0) @binding(13) var shadowSampler: sampler_comparison;
@group(0) @binding(14) var hdrDst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(15) var motionDst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(16) var groundField: texture_2d<f32>;
@group(0) @binding(17) var rockAlbedoTex: texture_3d<f32>;
@group(0) @binding(18) var rockNormalTex: texture_3d<f32>;
@group(0) @binding(19) var volMipSampler: sampler;
@group(0) @binding(20) var groundMipSampler: sampler;

// Bounced light (shade-common.wgsl bounce_light).
@group(0) @binding(30) var bounceVolume: texture_3d<f32>;
@group(0) @binding(31) var bounceSampler: sampler;

// The near relief's height (0..1), as forest.js ROCK_COLOUR_GLSL builds it.
fn relief_height(q: vec3f) -> f32 {
  return d_noise3(surfaceVolume, tilingSampler, q * 9.0 + 2.0) * 0.6
    + d_noise3(surfaceVolume, tilingSampler, TURN3 * q * 19.0) * 0.4;
}

@compute @workgroup_size(8, 8)
fn cs_shade_rock(
  @builtin(workgroup_id) wgid: vec3u,
  @builtin(local_invocation_id) lid: vec3u,
) {
  let dims = textureDimensions(visTex);
  let tilesX = (dims.x + 7u) / 8u;
  let tilesY = (dims.y + 7u) / 8u;
  let packedTile = tileLists[MAT_ROCK * tilesX * tilesY + wgid.x];
  let px = vec2u((packedTile & 0xFFFFu) * 8u + lid.x, (packedTile >> 16u) * 8u + lid.y);
  if (px.x >= dims.x || px.y >= dims.y) {
    return;
  }
  let vis = textureLoad(visTex, vec2i(px), 0).r;
  if (vis == 0u || (vis & 0x80000000u) != 0u) {
    return;
  }

  let isHigh = (vis & 0x40000000u) != 0u;
  let visSlot = select(((vis >> 9u) & 0x1FFFFFu) - 1u, (vis >> 12u) & 0x3FFFFu, isHigh);
  let triId = select(vis & 0x1FFu, vis & 0xFFFu, isHigh);

  let visRec = visible[visSlot];
  let instId = visRec.instAndLevel & 0xFFFFFFu;
  let inst = instances[instId];
  if ((inst.flags & 0xFFu) != MAT_ROCK) {
    return;
  }

  let lvlIdx = (visRec.instAndLevel >> 24u) & 0xFFu;
  let setId = (inst.taper_setId >> 16u) & 0xFFFFu;
  let setInfo = tables.sets[setId];
  let lvl = tables.levels[setInfo.firstLevel + lvlIdx];
  let geo = tables.geos[lvl.geoId];

  let i0 = meshIndices[geo.firstIndex + triId * 3u];
  let i1 = meshIndices[geo.firstIndex + triId * 3u + 1u];
  let i2 = meshIndices[geo.firstIndex + triId * 3u + 2u];
  let v0 = meshVertices[geo.baseVertex + i0];
  let v1 = meshVertices[geo.baseVertex + i1];
  let v2 = meshVertices[geo.baseVertex + i2];

  let q = unpack_quat(inst.qx_qy, inst.qz_qw);
  let sc = vec3f(inst.sx, inst.sy, inst.sz) * lvl.grow;
  let tr = vec3f(inst.px, inst.py, inst.pz);

  let w0 = tr + quat_rotate(q, vec3f(v0.px, v0.py, v0.pz) * sc);
  let w1 = tr + quat_rotate(q, vec3f(v1.px, v1.py, v1.pz) * sc);
  let w2 = tr + quat_rotate(q, vec3f(v2.px, v2.py, v2.pz) * sc);

  let c0 = frame.viewProj * vec4f(w0, 1.0);
  let c1 = frame.viewProj * vec4f(w1, 1.0);
  let c2 = frame.viewProj * vec4f(w2, 1.0);
  let br = calc_barycentrics(c0, c1, c2, px, frame.viewport);
  let b = br.bary;

  let posCoast = w0 * b.x + w1 * b.y + w2 * b.z;
  let dPdx = w0 * br.dbdx.x + w1 * br.dbdx.y + w2 * br.dbdx.z;
  let dPdy = w0 * br.dbdy.x + w1 * br.dbdy.y + w2 * br.dbdy.z;
  let fpx = abs(dPdx) + abs(dPdy);
  let footprint = max(max(fpx.x, fpx.y), fpx.z);

  let invSc = vec3f(1.0 / max(abs(sc.x), 1e-5), 1.0 / max(abs(sc.y), 1e-5), 1.0 / max(abs(sc.z), 1e-5));
  let ln = normalize(oct_decode(v0.normOct) * b.x + oct_decode(v1.normOct) * b.y + oct_decode(v2.normOct) * b.z);
  var nCoast = normalize(quat_rotate(q, ln * invSc));
  let up = max(nCoast.y, 0.0);

  let instRG = unpack2x16float(inst.colorRG);
  let instBS = unpack2x16float(inst.colorB_shade);
  let instCol = vec3f(instRG, instBS.x);
  let canopyShade = instBS.y;

  let shadeFlags = frame.switches.y;

  // True height above sand (groundField.r) vs rock-on-rock anchor (forest.js:2034-2042).
  let gf = textureSampleLevel(groundField, groundMipSampler, (posCoast.xz - frame.groundRect.xy) * frame.groundRect.zw, 0.0);
  let gfCentre = textureSampleLevel(groundField, groundMipSampler, (tr.xz - frame.groundRect.xy) * frame.groundRect.zw, 0.0);
  let rockFoot = select(gf.r, inst.anchorY, inst.anchorY > gfCentre.r + 0.08);
  let vRockAbove = posCoast.y - rockFoot;

  var albedo = instCol;
  var rough = setInfo.roughness;

  if ((shadeFlags & SHADE_ROCK_SURF) != 0u) {
    let qPos = posCoast;
    let coast = qPos.xz;
    let rockInland = d_shore(coast);

    // 1. Sample baked 8 m tiling 3D granite weathering & 3D bump gradients.
    let volDim = f32(textureDimensions(rockAlbedoTex).x);
    let lod = max(log2(max(footprint * (volDim / 8.0), 1.0)), 0.0);
    let uv3 = qPos * 0.125;
    let ra = textureSampleLevel(rockAlbedoTex, volMipSampler, uv3, lod);
    let rn = textureSampleLevel(rockNormalTex, volMipSampler, uv3, lod);
    let weatherRGB = ra.rgb * ra.rgb * 2.0;
    let dripBase = ra.a;
    var grad3 = (rn.rgb - 0.5) * (1.0 / 3.0);
    let rosette = rn.a;

    albedo = instCol * weatherRGB;

    // Flank dark water streaks & rain runs (forest.js:1412-1414, 1428-1430).
    let drip = dripBase * (1.0 - smoothstep(0.35, 0.8, up));
    albedo = mix(albedo, albedo * vec3f(0.6, 0.6, 0.6), drip * 0.5);
    let runs = smoothstep(0.15, 0.8, dripBase) * (1.0 - smoothstep(0.25, 0.75, up));
    albedo = mix(albedo, albedo * vec3f(0.48, 0.47, 0.45), runs * 0.75);

    // Underside patina (1416).
    albedo *= mix(0.72, 1.0, smoothstep(0.0, 0.5, up + rosette * 0.3));

    // Upper face pale crustose lichen speckle (1433-1434).
    if (up > 0.3 && footprint < 0.04) {
      let crustFade = smoothstep(0.2, 0.5, footprint * 12.0);
      let crustN = select(0.5, mix(d_noise3(surfaceVolume, tilingSampler, qPos * 12.0 + 31.0), 0.5, crustFade), crustFade < 1.0);
      let crust = smoothstep(0.66, 0.72, crustN);
      albedo = mix(albedo, albedo * vec3f(1.25, 1.25, 1.18), crust * 0.5 * smoothstep(0.3, 0.7, up));
    }

    // Damp foot skirt on beach boulders, fading inland (1435-1441).
    if ((shadeFlags & SHADE_CONTACT) != 0u) {
      var skirt = 1.0 - smoothstep(0.04, 0.5 + (rosette - 0.5) * 0.4, vRockAbove);
      skirt *= 1.0 - 0.75 * smoothstep(6.0, 14.0, rockInland);
      albedo = mix(albedo, albedo * vec3f(0.6, 0.62, 0.56), skirt * 0.75);
    }

    // Near-eye relief, joint cracks/seams & porphyritic granite crystals (1402-1479).
    var relief = 0.5;
    if (footprint < 0.02) {
      relief = mix(
        d_noise3(surfaceVolume, tilingSampler, qPos * 9.0 + 2.0) * 0.6
          + d_noise3(surfaceVolume, tilingSampler, TURN3 * qPos * 19.0) * 0.4,
        0.5,
        smoothstep(0.2, 0.5, footprint * 19.0),
      );
      albedo *= 1.0 + (relief - 0.5) * 0.12;
      // The pitted relief in the normal too (live: detailHeight += relief *
      // 0.022, bumped at 2.2; forest.js:1541). The baked 64^3 gradient volume
      // (12.5 cm texels) cannot hold it. Central differences, 8 mm apart.
      let reliefFade = 1.0 - smoothstep(0.2, 0.5, footprint * 19.0);
      if (reliefFade > 0.0) {
        let e = 0.008;
        let rh = vec3f(
          relief_height(qPos + vec3f(e, 0.0, 0.0)) - relief_height(qPos - vec3f(e, 0.0, 0.0)),
          relief_height(qPos + vec3f(0.0, e, 0.0)) - relief_height(qPos - vec3f(0.0, e, 0.0)),
          relief_height(qPos + vec3f(0.0, 0.0, e)) - relief_height(qPos - vec3f(0.0, 0.0, e)),
        ) / (2.0 * e);
        grad3 += rh * 0.022 * reliefFade;
      }
    }

    // Joint cracks (forest.js:1443-1455), on live's own mid and macro noise
    // (the baked rosette is another pattern: it broke the joints elsewhere,
    // and most boulders lost theirs), and cut into the normal as live's
    // detailHeight -= seam * 0.006 does. mid moves the plane by at most
    // 0.07, so the noise is read only in a band around each joint.
    var seam = 0.0;
    if (footprint < 0.04) {
      let faultN = vec3f(0.58, 0.83, -0.29);
      let base = dot(qPos, faultN) + (relief - 0.5) * 0.027;
      let crackWidth = 0.007 + 0.011 * relief;
      let w = crackWidth + footprint;
      if (abs(fract(base + 0.5) - 0.5) < 0.07 + w) {
        let mid = d_noise3(surfaceVolume, tilingSampler, qPos * 2.1 + 5.0) * 0.6
          + d_noise3(surfaceVolume, tilingSampler, TURN3 * qPos * 4.3 + 3.3) * 0.4;
        let macroN = d_noise3(surfaceVolume, tilingSampler, qPos * 0.45) * 0.65
          + d_noise3(surfaceVolume, tilingSampler, TURN3 * qPos * 0.93 + 1.7) * 0.35;
        let f = fract(base + (mid - 0.5) * 0.14 + 0.5) - 0.5;
        let t = min(abs(f) / w, 1.0);
        let gate = crackWidth / w
          * smoothstep(0.27, 0.54, mid + (relief - 0.5) * 0.35)
          * (1.0 - smoothstep(0.015, 0.04, footprint))
          * smoothstep(0.28, 0.56, macroN);
        seam = (1.0 - t * t * (3.0 - 2.0 * t)) * gate;
        grad3 += faultN * (sign(f) * 0.036 * t * (1.0 - t) / w * gate);
      }
      albedo *= 1.0 - seam * 0.46;
    }

    let grainFade = 1.0 - smoothstep(0.006, 0.018, footprint);
    if (grainFade > 0.01) {
      let g1 = d_noise3(surfaceVolume, tilingSampler, qPos * 38.0);
      let g2 = d_noise3(surfaceVolume, tilingSampler, TURN3 * qPos * 38.0 + 1.3);
      let f2 = 0.5 + (g1 + g2 - 1.0) * 0.85;
      let feldspar = smoothstep(0.55, 0.85, f2) * grainFade;
      let quartz = rock_grain(TURN3 * qPos * 70.0, 2.7, 0.3, 0.6, footprint * 70.0) * grainFade;
      let biotite = rock_grain(qPos * 120.0, 5.3, 0.2, 0.45, footprint * 120.0) * grainFade;
      albedo = mix(albedo, albedo * vec3f(1.09, 1.07, 1.04), feldspar);
      albedo = mix(albedo, albedo * vec3f(0.8, 0.82, 0.86), quartz);
      albedo *= 1.0 - biotite * 0.6;
    }
    albedo *= mix(1.03, 1.0, grainFade);

    // Shore zonation (1483-1543): lichen, Xanthoria, splash, barnacles, algae, swash.
    let seaReach = 1.0 - smoothstep(1.2, 4.5, rockInland + (rosette - 0.5) * 0.8);
    let y = qPos.y + (rosette - 0.5) * 0.25 + (1.0 - seaReach) * 1.8;

    let lichenZone = smoothstep(0.9, 1.6, y) * smoothstep(0.3, 0.8, up);
    var lichen = 0.0;
    var orange = 0.0;
    var fray = 0.5;
    if (lichenZone > 0.01) {
      let frayFade = smoothstep(0.2, 0.5, footprint * 17.0);
      fray = select(0.5, mix(d_noise3(surfaceVolume, tilingSampler, qPos * 17.0), 0.5, frayFade), frayFade < 1.0);
      lichen = smoothstep(0.57, 0.66, rosette + (fray - 0.5) * 0.16) * lichenZone;
      let colonies = smoothstep(0.45, 0.75, rosette) * lichenZone;
      let l1Fade = smoothstep(0.2, 0.5, footprint * 5.0);
      let l2Fade = smoothstep(0.2, 0.5, footprint * 11.0);
      let l1 = select(0.5, mix(d_noise3(surfaceVolume, tilingSampler, qPos * 5.0 + 7.0), 0.5, l1Fade), l1Fade < 1.0);
      let l2 = select(0.5, mix(d_noise3(surfaceVolume, tilingSampler, TURN3 * qPos * 11.0 + 2.0), 0.5, l2Fade), l2Fade < 1.0);
      let lobes = l1 * 0.6 + l2 * 0.28 + (fray - 0.5) * 0.24;
      let margin = 0.03 + footprint * 2.0;
      orange = smoothstep(0.72 - colonies * 0.12, 0.72 - colonies * 0.12 + margin, lobes + 0.12) * colonies;
      orange *= 0.55 + 0.45 * smoothstep(0.35, 0.65, fray);
    }
    albedo = mix(albedo, vec3f(0.38, 0.4, 0.33) * (0.8 + rosette * 0.4), lichen * 0.28);
    albedo = mix(albedo, vec3f(0.5, 0.31, 0.1) * (0.85 + fray * 0.3), orange * 0.55);

    // The tide mark (photos 31, 42, 58, 59), by height above the sea, not on
    // the rock: a dark olive-grey crust fading out up a ragged line 0.2-0.9 m
    // up every rock the sea reaches, patchy where the stone stands proud,
    // honeycombed near the lens (ridged noise: walls round pits), and olive
    // weed hanging in tongues from the waterline. Granite shows through it:
    // a near-black, hard-topped band read as a painted stripe.
    let tideY = posCoast.y + (rosette - 0.5) * 0.45 + (relief - 0.5) * 0.2;
    let crustBand = seaReach * (1.0 - smoothstep(0.2, 0.75, tideY)) * (0.55 + 0.45 * smoothstep(0.3, 0.7, rosette - relief * 0.4 + 0.2));
    if (crustBand > 0.01) {
      var crust = vec3f(0.085, 0.082, 0.068);
      if (footprint < 0.03) {
        let ridge = 1.0 - abs(2.0 * d_noise3(surfaceVolume, tilingSampler, qPos * 26.0 + 5.0) - 1.0);
        let walls = smoothstep(0.7, 0.92, ridge) * (1.0 - smoothstep(0.012, 0.03, footprint));
        crust = mix(vec3f(0.06, 0.058, 0.05), vec3f(0.17, 0.15, 0.115), walls);
      }
      albedo = mix(albedo, crust, crustBand * (0.5 + 0.25 * rosette));
      let weed = seaReach * (1.0 - smoothstep(0.2, 0.4, tideY + (relief - 0.5) * 0.3)) * smoothstep(0.3, 0.5, rosette + relief * 0.3);
      albedo = mix(albedo, vec3f(0.07, 0.075, 0.025) * (0.7 + rosette * 0.6), weed * 0.85);
    }

    var barnacles = 0.0;
    var sheet = 0.0;
    var damp = 0.0;
    if (y < 1.4) {
      let barnacleZone = smoothstep(0.0, 0.12, y) * (1.0 - smoothstep(0.35, 0.6, y));
      if (barnacleZone > 0.01 && footprint < 0.02) {
        barnacles = smoothstep(0.58, 0.8, d_noise3(surfaceVolume, tilingSampler, qPos * 55.0))
          * smoothstep(0.35, 0.6, d_noise3(surfaceVolume, tilingSampler, qPos * 4.0 + 1.0))
          * barnacleZone * (1.0 - smoothstep(0.005, 0.015, footprint));
      }
      albedo = mix(albedo, vec3f(0.46, 0.44, 0.4), barnacleZone * 0.25);
      albedo = mix(albedo, vec3f(0.62, 0.6, 0.55), barnacles * 0.35);

      // Live swash run-up on shore rocks (1526-1540).
      let surgeS = fract(-swash_phase(shore_along(coast), frame.motionCurr.windParams.y, frame.swell) / 6.283185) / 0.82;
      let surgeRise = select(0.0, sin(3.141593 * pow(surgeS, 0.65)), surgeS < 1.0);
      let runup = min(0.12 + (0.22 + frame.swell.w * 1.2) * (surgeRise * surgeRise), 0.6);
      sheet = 1.0 - smoothstep(runup - 0.15, runup + 0.05, y + (relief - 0.5) * 0.1);
      let hollow = 1.0 - smoothstep(0.32, 0.58, rosette * 0.55 + relief * 0.45);
      var streak = 0.0;
      if (y < runup + 0.1) {
        streak = smoothstep(0.5, 0.8, d_noise3(surfaceVolume, tilingSampler, vec3f(qPos.x * 5.6 + qPos.z * 4.2, qPos.y * 0.7, qPos.z * 5.6 - qPos.x * 4.2) + 4.0)) * (1.0 - up);
      }
      sheet *= mix(1.0, max(hollow, streak), smoothstep(0.08, 0.3, y));
      damp = 1.0 - smoothstep(0.2, min(0.55 + frame.swell.w * 1.2, 0.95), y + (rosette - 0.5) * 0.2);
      albedo *= mix(1.0, 0.8, damp * (1.0 - sheet));
      albedo *= mix(1.0, 0.65, sheet);
    }

    rough = mix(mix(mix(0.82, 0.95, max(barnacles, lichen)), 0.55, damp), 0.32, sheet);

    // Rain drainage & film (forest.js:1954-1960).
    let rainWetness = frame.hazeToward.w;
    let rainFilm = frame.hazeAway.w;
    if (rainWetness > 0.001 || rainFilm > 0.001) {
      let rainExposure = clamp(1.0 - canopyShade * 1.15, 0.08, 1.0);
      let rainDamp = rainWetness * rainExposure;
      let hollowR = 1.0 - smoothstep(0.32, 0.58, rosette * 0.55 + relief * 0.45);
      let drainage = max(drip, up * (0.35 + hollowR * 0.65));
      let film = rainFilm * rainExposure * (0.25 + 0.75 * drainage);
      albedo *= 1.0 - rainDamp * (0.1 + 0.22 * drainage) * (1.0 - sheet);
      rough = mix(rough, min(rough, 0.19 + 0.16 * lichen), film);
    }

    if ((shadeFlags & SHADE_NORMALS) != 0u) {
      nCoast = perturb_normal_grad(nCoast, grad3, 2.2 * (1.0 - sheet * 0.3));
    }
  } else {
    // Plain stand-in rock (for timing comparisons when rockSurface = false).
    let q3 = posCoast * 0.81 + 7.3;
    let r3 = q3 - dot(q3, vec3f(0.6666667));
    let weather = textureSampleLevel(surfaceVolume, tilingSampler, (r3 + 0.5) / 64.0, 0.0).r;
    let tide = 1.0 - smoothstep(0.06, 0.39, posCoast.y + (weather - 0.5) * 0.18);
    let rainFilm = max(tide, frame.hazeAway.w * (0.26 + 0.74 * up));
    let hue = mix(vec3f(0.86, 0.90, 0.96), vec3f(1.08, 0.99, 0.86), weather);
    albedo = instCol * hue * (0.85 + weather * 0.3) * (1.0 - rainFilm * 0.28);
    rough = mix(setInfo.roughness, 0.22, rainFilm);
  }

  let nWorld = normalize(coast_to_world_dir(nCoast));
  let toEyeCoast = frame.eyeCoast.xyz - posCoast;
  let dist = max(length(toEyeCoast), 0.001);
  let vWorld = coast_to_world_dir(toEyeCoast / dist);
  let lWorld = frame.sunDir.xyz;

  // Rock foot contact AO & sand/soil ground bounce (forest.js:2057-2068).
  var contact = 1.0;
  var rockBounce = 1.0;
  var underK = 1.0;
  if ((shadeFlags & SHADE_CONTACT) != 0u) {
    contact = mix(0.27, 1.0, smoothstep(0.0, 0.34, vRockAbove));
    let rockDown = 0.5 - 0.5 * nWorld.y;
    // A boulder's lower flank sees the sand in its own shadow, not the
    // sunlit sand a 1.5 m bounce cell averages: dark toward the foot, over
    // a height in proportion to the rock.
    underK = mix(1.0, mix(0.18, 1.0, smoothstep(0.0, 0.6 * max(sc.y, 0.4), vRockAbove)), rockDown);
    rockBounce = 1.0 + (clamp(gf.b / 0.2, 0.4, 3.0) - 1.0) * 0.6 * rockDown * (1.0 - smoothstep(1.5, 4.0, vRockAbove));
  }

  let sh = sample_shadow_hook(shadowTex, shadowSampler, frame, posCoast, nCoast, canopyShade);
  let night = frame.sunColor.w;
  // Separate skyVisible from contact so open-beach boulders do NOT get green canopy fill!
  let skyVisible = 1.0 - canopyShade * (1.0 - 0.85 * night);

  var color = vec3f(0.0);
  if ((shadeFlags & SHADE_SUN) != 0u) {
    let ndl = max(dot(nWorld, lWorld), 0.0);
    let sunIrr = frame.sunColor.rgb * sh;
    let spec = direct_specular(nWorld, vWorld, lWorld, rough);
    color += (albedo * INV_PI + vec3f(spec)) * sunIrr * ndl;
  }
  if ((shadeFlags & SHADE_SKY_SH) != 0u) {
    let usePbr = (shadeFlags & SHADE_PBR_IBL) != 0u;
    let ibl = eval_pbr_ibl(albedo, nWorld, vWorld, rough, frame.skySH, usePbr, true);
    var skyLit = skyVisible;
    var undersideK = rockBounce;
    var bounceFill = frame.canopyLight.rgb * vec3f(0.07, 0.10, 0.05) * (1.0 - skyVisible);
    if (frame.bounce.w > 0.0) {
      // Bounced light: lit sand and the sea under the overhangs, warm rock
      // opposite, in place of the ground's brightness under the rock.
      let bl = bounce_light(bounceVolume, bounceSampler, frame, posCoast, max(vRockAbove, 0.0), nWorld, 0.75);
      skyLit = mix(skyLit, max(bl.sky, 0.5 * skyLit), frame.bounce.w); // the volume sees the real cover; half the tuned canopy term is the floor
      undersideK = mix(undersideK, 1.0, frame.bounce.w);
      bounceFill += (bl.fill * INV_PI * contact - bounceFill) * frame.bounce.w; // the real surroundings replace the made-up fill
    }
    color += max(ibl.diff * contact * undersideK * skyLit + bounceFill * albedo, vec3f(0.0)) * underK;
    color += ibl.spec * contact * (skyLit * skyLit);
  }

  if (frame.magic.on.x > 0.0) {
    color += magic_light(frame.magic, vec3f(posCoast.x, posCoast.y, -posCoast.z), nWorld, vWorld, albedo, rough, dist, false, false, 0.85);
  }
  color = apply_fog(color, dist, -vWorld, frame);

  let mot = compute_motion(frame, posCoast, posCoast);

  textureStore(hdrDst, vec2i(px), vec4f(max(color, vec3f(0.0)), dist));
  textureStore(motionDst, vec2i(px), mot);
}
