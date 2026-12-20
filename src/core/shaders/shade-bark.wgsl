// Specialized compute shading pass for Bark / Wood / Ground-detail sticks
// (MAT_BARK = 3). Evaluates rest-pose 3D bark coordinates (continuous across
// stem segments, never swimming in wind), reads baked 3D barkVolume plates,
// cracks & normals with explicit mip level, adds moss, crustose lichen, foot
// darkening, rain damp, physical dielectric IBL, and exact motion vectors.
import { shade_work, shade_pixel } from "./shade-work.wgsl";
import {
  FrameUniforms, SceneTables, MeshVertex, GeoInfo, SetInfo, SetLevel,
  InstanceData, VisibleInstance, MAT_BARK, FLAG_TAPER,
  SHADE_SUN, SHADE_SKY_SH, SHADE_BARK_SURF, SHADE_CONTACT, SHADE_NORMALS,
  SHADE_PBR_IBL, SHADE_WOOD_BARK, SHADE_WOOD_LIGHT, CULL_MOTION,
  unpack_bary, oct_decode, unpack_quat, quat_rotate
} from "./common.wgsl";
import { deform_instance_vertex } from "./plant-motion.wgsl";
import {
  INV_PI, eval_pbr_ibl, sample_shadow_hook,
  direct_specular, apply_fog, sun_through_leaves, compute_motion, coast_to_world_dir, position_from_depth, bounce_light, magic_light
} from "./shade-common.wgsl";
import { d_noise3, d_noise_fade3, perturb_normal_grad } from "./surface-common.wgsl";

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var visTex: texture_2d<u32>;
@group(0) @binding(2) var<storage, read> tileLists: array<u32>;
@group(0) @binding(22) var<storage, read> pixelCounts: array<u32, 7>;
@group(0) @binding(3) var<storage, read> meshVertices: array<MeshVertex>;
@group(0) @binding(4) var<storage, read> meshIndices: array<u32>;
@group(0) @binding(5) var<uniform> tables: SceneTables;
@group(0) @binding(8) var<storage, read> instances: array<InstanceData>;
@group(0) @binding(9) var<storage, read> visible: array<VisibleInstance>;
@group(0) @binding(10) var shadowTex: texture_depth_2d_array;
@group(0) @binding(11) var shadowSampler: sampler_comparison;
@group(0) @binding(12) var hdrDst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(13) var motionDst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(16) var baryTex: texture_2d<u32>;
@group(0) @binding(17) var depthTex: texture_depth_2d;
@group(0) @binding(18) var surfaceVolume: texture_3d<f32>;
@group(0) @binding(19) var barkVolTex: texture_3d<f32>;
@group(0) @binding(20) var tilingSampler: sampler;
@group(0) @binding(21) var volMipSampler: sampler;

// Bounced light (shade-common.wgsl bounce_light).
@group(0) @binding(30) var bounceVolume: texture_3d<f32>;
@group(0) @binding(31) var bounceSampler: sampler;

@compute @workgroup_size(8, 8)
fn cs_shade_bark(
  @builtin(workgroup_id) wgid: vec3u,
  @builtin(local_invocation_id) lid: vec3u,
) {
  let dims = textureDimensions(visTex);
  let work = shade_work(MAT_BARK, dims, wgid.x, lid.xy, frame.switches.x, pixelCounts[MAT_BARK]);
  let px = shade_pixel(work, tileLists[work.slot], lid.xy);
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
  if ((inst.flags & 0xFFu) != MAT_BARK) {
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

  let lp0 = vec3f(v0.px, v0.py, v0.pz);
  let lp1 = vec3f(v1.px, v1.py, v1.pz);
  let lp2 = vec3f(v2.px, v2.py, v2.pz);
  let ln0 = oct_decode(v0.normOct);
  let ln1 = oct_decode(v1.normOct);
  let ln2 = oct_decode(v2.normOct);

  let b = unpack_bary(textureLoad(baryTex, vec2i(px), 0).r);
  let posCoast = position_from_depth(frame, px, textureLoad(depthTex, vec2i(px), 0));

  let localPos = lp0 * b.x + lp1 * b.y + lp2 * b.z;
  let localNorm = normalize(ln0 * b.x + ln1 * b.y + ln2 * b.z);

  let q = unpack_quat(inst.qx_qy, inst.qz_qw);
  let sc = vec3f(inst.sx, inst.sy, inst.sz) * lvl.grow;
  let invSc = vec3f(1.0 / max(abs(sc.x), 1e-5), 1.0 / max(abs(sc.y), 1e-5), 1.0 / max(abs(sc.z), 1e-5));
  var nCoast = normalize(quat_rotate(q, localNorm * invSc));

  let instRG = unpack2x16float(inst.colorRG);
  let instBS = unpack2x16float(inst.colorB_shade);
  let instCol = vec3f(instRG, instBS.x);
  let canopyShade = instBS.y;

  let toEyeCoast = frame.eyeCoast.xyz - posCoast;
  let dist = max(length(toEyeCoast), 0.001);
  let vWorld = coast_to_world_dir(toEyeCoast / dist);
  let lWorld = frame.sunDir.xyz;
  let shadeFlags = frame.switches.y;

  var albedo = instCol;
  var rough = 0.92;

  if ((shadeFlags & SHADE_BARK_SURF) != 0u) {
    // Rest-pose Three world position (before wind), so bark never swims in wind (forest.js:1553-1559).
    // The taper is applied to the corners, as the vertex stage does, and then
    // interpolated: evaluated per pixel it differs from the drawn surface by
    // centimetres near each end, and the bark broke at every segment joint.
    var tPos = localPos;
    if ((setInfo.flags & FLAG_TAPER) != 0u) {
      let taper = unpack2x16float(inst.taper_setId).x;
      let taperPast = 0.7 * abs(inst.sx) / max(abs(inst.sy), 1e-5);
      let tK = clamp((vec3f(lp0.y, lp1.y, lp2.y) + 0.5 - taperPast) / max(1.0 - 2.0 * taperPast, 1e-4), vec3f(0.0), vec3f(1.0));
      let narrow = mix(vec3f(1.0), vec3f(taper), tK) * b;
      tPos.x = dot(vec3f(lp0.x, lp1.x, lp2.x), narrow);
      tPos.z = dot(vec3f(lp0.z, lp1.z, lp2.z), narrow);
    }
    let restCoast = vec3f(inst.px, inst.py, inst.pz) + quat_rotate(q, tPos * sc);
    let barkP = vec3f(restCoast.x, restCoast.y, -restCoast.z);
    let barkPx = dist / max(frame.viewport.y * 0.9, 1.0);
    let volDim = f32(textureDimensions(barkVolTex).x);
    let lod = max(log2(max(barkPx * volDim, 1.0)), 0.0);

    if ((shadeFlags & SHADE_WOOD_BARK) != 0u) {
      // Milkwood bark (photos 26-30): weathered grey-brown, finely furrowed,
      // thin broken dull-olive moss on upper faces and hollows with bark showing
      // through, and small soft-edged pale grey & mustard lichen spots denser on one side.
      let barkBroad = d_noise3(surfaceVolume, tilingSampler, barkP * vec3f(3.6, 1.3, 3.6) + 9.0);
      let warp = vec3f((barkBroad - 0.5) * 0.04, (barkBroad - 0.5) * 0.02, (barkBroad - 0.5) * 0.04);
      let barkQ = barkP * vec3f(1.95, 0.72, 1.95) + warp;
      let bv = textureSampleLevel(barkVolTex, volMipSampler, barkQ, lod);
      let furrowFine = d_noise_fade3(surfaceVolume, tilingSampler, barkP * vec3f(24.0, 4.2, 24.0) + 13.0, smoothstep(0.2, 0.5, barkPx * 24.0));
      var plates = saturate(bv.r * 0.78 + furrowFine * 0.28);
      var crack = saturate(bv.g * 0.72 + smoothstep(0.58, 0.22, furrowFine) * 0.42);
      let gradCoast = vec3f((bv.b - 0.5) * 0.26, 0.0, -(bv.a - 0.5) * 0.26);

      if (barkPx < 0.004) {
        let fine = d_noise_fade3(surfaceVolume, tilingSampler, barkQ * 131.0 + 7.0, smoothstep(0.2, 0.5, barkPx * 131.0));
        let dF = (fine - 0.5) * 0.16;
        plates = saturate(plates + dF * 1.8);
        crack = saturate(crack - dF * 2.2);
      }

      let fissure = clamp(0.38 + (plates - crack) * 0.26, 0.0, 1.0);
      // Weathered grey-brown ridges with dark umber-grey furrows (never black-red).
      albedo *= 0.68 + plates * 0.46;
      albedo = mix(albedo, albedo * vec3f(0.46, 0.43, 0.39), crack * 0.72);
      let avg = dot(albedo, vec3f(0.33));
      albedo = mix(albedo, vec3f(avg) * vec3f(1.03, 1.01, 0.97), 0.18 + plates * 0.24);

      // Gate moss & lichen to thick trunks and limbs so fine overhead twigs stay dark
      // and skip all moss/lichen texture fetches.
      let limbThick = smoothstep(0.018, 0.055, abs(inst.sx));
      var moss = 0.0;
      if (limbThick > 0.01) {
        let vAboveBark = max(posCoast.y - inst.anchorY, 0.0);
        let nearRoot = 1.0 - smoothstep(0.15, 1.35, vAboveBark);
        let mossPatch = d_noise3(surfaceVolume, tilingSampler, barkP * vec3f(3.0, 1.7, 3.0) + 3.0);
        let mossFine = d_noise_fade3(surfaceVolume, tilingSampler, barkP * vec3f(17.0, 12.0, 17.0) + 29.0, smoothstep(0.2, 0.5, barkPx * 17.0));
        let mossBreak = smoothstep(0.38, 0.74, mossPatch * 0.54 + mossFine * 0.46);
        let mossUp = smoothstep(0.36, 0.82, nCoast.y + (barkBroad - 0.5) * 0.36);
        let mossHollow = crack * smoothstep(-0.05, 0.48, nCoast.y) * (0.40 + 0.55 * nearRoot);
        moss = max(mossUp * 0.88, mossHollow * 0.75) * mossBreak * (0.55 + crack * 0.55) * limbThick;
        let mossCol = mix(vec3f(0.050, 0.060, 0.028), vec3f(0.080, 0.092, 0.038), mossFine * 0.6 + plates * 0.4) * (0.76 + fissure * 0.42);
        albedo = mix(albedo, mossCol, clamp(moss, 0.0, 1.0) * 0.56);

        // Small soft-edged pale grey and mustard crustose lichen spots, denser on one side (photos 26-30).
        let lichenSide = smoothstep(-0.35, 0.75, dot(nCoast.xz, vec2f(-0.72, 0.69)));
        let colony = smoothstep(0.20, 0.76, 1.0 - mossPatch) * (0.18 + 0.82 * lichenSide);
        if (colony > 0.04) {
          let spotGrey = mossFine * 0.68 + furrowFine * 0.32;
          let greyLichen = smoothstep(0.56, 0.79, spotGrey) * colony * (1.0 - moss * 0.70) * (1.0 - crack * 0.70) * limbThick;
          albedo = mix(albedo, vec3f(0.22, 0.225, 0.205) * (0.84 + fissure * 0.30), greyLichen * 0.48);

          let spotMustard = d_noise_fade3(surfaceVolume, tilingSampler, barkP * vec3f(22.0, 17.0, 22.0) + 43.0, smoothstep(0.2, 0.5, barkPx * 22.0));
          let mustardLichen = smoothstep(0.64, 0.84, spotMustard) * colony * (1.0 - moss * 0.80) * (1.0 - crack * 0.70) * limbThick;
          albedo = mix(albedo, vec3f(0.22, 0.175, 0.060) * (0.84 + fissure * 0.28), mustardLichen * 0.44);
        }
      }

      if ((shadeFlags & SHADE_NORMALS) != 0u) {
        nCoast = perturb_normal_grad(nCoast, gradCoast, 3.4 * (1.0 - moss * 0.16));
      }
    } else {
      // Uprightness of this stem segment (forest.js:1920, 1563).
      let barkAxis = quat_rotate(q, vec3f(0.0, 1.0, 0.0));
      let barkUpright = smoothstep(0.45, 0.8, abs(barkAxis.y));
      let barkBroad = d_noise3(surfaceVolume, tilingSampler, barkP * vec3f(4.0, 1.2, 4.0) + 9.0);
      // Two fixed grains, long plates on upright stems and even ones on lying limbs,
      // mixed by uprightness. A grain scaled by uprightness moves the pattern by
      // metres of height times the change at every bend: a seam at each segment.
      let warp = vec3f((barkBroad - 0.5) * 0.045, 0.0, (barkBroad - 0.5) * 0.045);
      let barkLong = barkP * vec3f(1.0, 0.3, 1.0) + warp;
      let barkEven = barkP + warp;
      let barkQ = select(barkEven, barkLong, barkUpright > 0.5);

      // Sample baked 1 m tiling 3D barkVolume (plates, cracks, horizontal fissure normals).
      var bv = textureSampleLevel(barkVolTex, volMipSampler, barkQ, lod);
      if (barkUpright > 0.0 && barkUpright < 1.0) {
        let other = textureSampleLevel(barkVolTex, volMipSampler, select(barkLong, barkEven, barkUpright > 0.5), lod);
        bv = mix(other, bv, max(barkUpright, 1.0 - barkUpright));
      }
      var plates = bv.r;
      var crack = bv.g;
      var gradCoast = vec3f((bv.b - 0.5) * 0.25, 0.0, -(bv.a - 0.5) * 0.25);

      // Paw-distance 8 mm fine grain (forest.js:1574).
      if (barkPx < 0.004) {
        let fine = d_noise_fade3(surfaceVolume, tilingSampler, barkQ * 131.0 + 7.0, smoothstep(0.2, 0.5, barkPx * 131.0));
        let dF = (fine - 0.5) * 0.15;
        plates = saturate(plates + dF * 2.0);
        crack = saturate(crack - dF * 2.5);
      }

      let fissure = clamp(0.34 + (plates - crack) * 0.26, 0.0, 1.0);
      albedo *= 0.62 + plates * 0.5;
      albedo = mix(albedo, albedo * 0.4, crack * 0.75);
      // Weathered plate faces go slightly grey (1580).
      let avg = dot(albedo, vec3f(0.33));
      albedo = mix(albedo, vec3f(avg), plates * 0.12);

      // Moss on upper damp side of leaning limbs and shaded trunks (1584-1586).
      let moss = smoothstep(0.25, 0.8, mix(nCoast.y, 0.08, barkUpright) + (barkBroad - 0.5) * 0.9)
        * smoothstep(0.35, 0.65, d_noise3(surfaceVolume, tilingSampler, barkP * vec3f(1.5, 0.5, 1.5) + 3.0));
      albedo = mix(albedo, vec3f(0.06, 0.09, 0.03) * (0.7 + fissure * 0.6), moss * 0.55);

      // Crustose lichen patches (1589-1592).
      let lichenPatch = d_noise3(surfaceVolume, tilingSampler, barkP * vec3f(7.0, 2.2, 7.0) + 5.0) * 0.7
        + d_noise_fade3(surfaceVolume, tilingSampler, barkP * vec3f(30.0, 9.0, 30.0), smoothstep(0.2, 0.5, barkPx * 30.0)) * 0.3;
      let barkLichen = smoothstep(0.55, 0.64, lichenPatch) * (1.0 - moss) * (1.0 - crack * 0.7);
      albedo = mix(albedo, vec3f(0.13, 0.14, 0.11) * (0.85 + fissure * 0.3), barkLichen * 0.55);

      if ((shadeFlags & SHADE_NORMALS) != 0u) {
        nCoast = perturb_normal_grad(nCoast, gradCoast, 3.0);
      }
    }
  } else {
    rough = setInfo.roughness;
  }

  // Trunk foot darkening where bark meets soil/moss (forest.js:2080-2081).
  if ((shadeFlags & SHADE_CONTACT) != 0u) {
    let vAbove = max(posCoast.y - inst.anchorY, 0.0);
    let foot = 1.0 - smoothstep(0.0, 0.9, vAbove);
    albedo = mix(albedo, albedo * vec3f(0.42, 0.45, 0.30), foot);
  }

  // Rain damp & gloss (forest.js:1962-1963).
  let rainExposure = clamp(1.0 - canopyShade * 1.15, 0.08, 1.0);
  let rainDamp = frame.hazeToward.w * rainExposure;
  albedo *= 1.0 - rainDamp * 0.2;
  rough = mix(rough, 0.65, frame.hazeAway.w * rainExposure);

  let nWorld = normalize(coast_to_world_dir(nCoast));
  let sh = sample_shadow_hook(shadowTex, shadowSampler, frame, posCoast, nCoast, canopyShade);
  let night = frame.sunColor.w;
  let skyVisible = 1.0 - canopyShade * (1.0 - 0.85 * night);

  var color = vec3f(0.0);
  if ((shadeFlags & SHADE_SUN) != 0u) {
    let ndl = max(dot(nWorld, lWorld), 0.0);
    let sunIrr = frame.sunColor.rgb * sun_through_leaves(frame, sh, canopyShade);
    let spec = direct_specular(nWorld, vWorld, lWorld, rough);
    color += (albedo * INV_PI + vec3f(spec)) * sunIrr * ndl;
  }
  if ((shadeFlags & SHADE_SKY_SH) != 0u) {
    let usePbr = (shadeFlags & SHADE_PBR_IBL) != 0u;
    let ibl = eval_pbr_ibl(albedo, nWorld, vWorld, rough, frame.skySH, usePbr, false);
    var skyLit = skyVisible;
    var bounceFill = frame.canopyLight.rgb * vec3f(0.07, 0.10, 0.05) * (1.0 - skyVisible);
    if ((shadeFlags & SHADE_WOOD_LIGHT) != 0u) {
      // 2-hemisphere forest bounce: glowing yellow-green canopy roof + cool sky above,
      // warm pink-brown leaf-litter floor bounce below (deep readable trunks, never black).
      let upH = 0.5 + 0.5 * nWorld.y;
      let roofGlow = vec3f(0.095, 0.145, 0.055) + vec3f(0.032, 0.052, 0.072);
      let floorBounce = vec3f(0.115, 0.078, 0.055);
      bounceFill = frame.canopyLight.rgb * mix(floorBounce, roofGlow, upH) * (0.22 + 0.78 * (1.0 - skyVisible));
    }
    if (frame.bounce.w > 0.0) {
      let bl = bounce_light(bounceVolume, bounceSampler, frame, posCoast, max(posCoast.y - inst.anchorY, 0.0), nWorld, 0.6);
      skyLit = mix(skyLit, max(bl.sky, 0.5 * skyLit), frame.bounce.w); // the volume sees the real cover; half the tuned canopy term is the floor
      bounceFill += (bl.fill * INV_PI - bounceFill) * frame.bounce.w; // the real surroundings replace the made-up fill
    }
    color += max(ibl.diff * skyLit + bounceFill * albedo, vec3f(0.0));
    color += ibl.spec * (skyLit * skyLit);
  }

  if (frame.magic.on.x > 0.0) {
    color += magic_light(frame.magic, vec3f(posCoast.x, posCoast.y, -posCoast.z), nWorld, vWorld, albedo, rough, dist, false, false, 0.85);
  }
  color = apply_fog(color, dist, -vWorld, frame);

  // Last frame's position of this point, evaluated once per pixel.
  var posPrev = posCoast;
  if ((frame.switches.x & CULL_MOTION) != 0u) {
    posPrev = deform_instance_vertex(localPos, localNorm, vec2f(0.0), inst, setInfo, lvl.grow, frame.motionPrev, frame.switches.x).pos;
  }
  let mot = compute_motion(frame, posCoast, posPrev);

  textureStore(hdrDst, vec2i(px), vec4f(max(color, vec3f(0.0)), dist));
  textureStore(motionDst, vec2i(px), mot);
}
