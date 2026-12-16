// Specialized compute shading pass for Foliage (MAT_FOLIAGE = 4: shoots, blades,
// turf, reeds, fronds, needles, shrubs, succulents, flowers).
// Each winning pixel is shaded ONCE with sun, shadow hook, 9-coeff sky SH,
// bent + unbent leaf normals, exact leaf transmission (FOLIAGE_GLSL), rooted
// shade, fog, and analytical previous-frame position for motion vectors.
// Triangle position comes from the visibility pass (barycentrics + depth).
import {
  FrameUniforms, SceneTables, MeshVertex, GeoInfo, SetInfo, SetLevel,
  InstanceData, VisibleInstance, MAT_FOLIAGE,
  FLAG_TRANSLUCENT, FLAG_CUTOUT,
  SHADE_SUN, SHADE_SKY_SH, SHADE_LEAF_TRANS, CULL_MOTION,
  CULL_WIND, unpack_bary, oct_decode, unpack_quat, quat_rotate, set_rooted, set_sheen
} from "./common.wgsl";
import { deform_instance_vertex, leaf_flip } from "./plant-motion.wgsl";
import {
  INV_PI, calc_barycentrics, eval_sky_sh, sample_shadow_hook,
  direct_specular, apply_fog, compute_motion, coast_to_world_dir, position_from_depth
} from "./shade-common.wgsl";

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var visTex: texture_2d<u32>;
@group(0) @binding(2) var<storage, read> tileLists: array<u32>;
@group(0) @binding(3) var<storage, read> meshVertices: array<MeshVertex>;
@group(0) @binding(4) var<storage, read> meshIndices: array<u32>;
@group(0) @binding(5) var<uniform> tables: SceneTables;
@group(0) @binding(8) var<storage, read> instances: array<InstanceData>;
@group(0) @binding(9) var<storage, read> visible: array<VisibleInstance>;
@group(0) @binding(10) var leafTex: texture_2d<f32>;
@group(0) @binding(11) var leafSampler: sampler;
@group(0) @binding(12) var shadowTex: texture_depth_2d;
@group(0) @binding(13) var shadowSampler: sampler_comparison;
@group(0) @binding(14) var hdrDst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(15) var motionDst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(16) var baryTex: texture_2d<u32>;
@group(0) @binding(17) var depthTex: texture_depth_2d;

@compute @workgroup_size(8, 8)
fn cs_shade_foliage(
  @builtin(workgroup_id) wgid: vec3u,
  @builtin(local_invocation_id) lid: vec3u,
) {
  let dims = textureDimensions(visTex);
  let tilesX = (dims.x + 7u) / 8u;
  let tilesY = (dims.y + 7u) / 8u;
  let packedTile = tileLists[MAT_FOLIAGE * tilesX * tilesY + wgid.x];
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
  if ((inst.flags & 0xFFu) != MAT_FOLIAGE) {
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
  let fl0 = unpack2x16float(v0.flutter);
  let fl1 = unpack2x16float(v1.flutter);
  let fl2 = unpack2x16float(v2.flutter);

  // Where this pixel lies on its triangle: the barycentrics the visibility
  // pass wrote, with the position from depth. No wind is evaluated for the
  // current frame here; the corners' leaf flip is a few sines.
  let b = unpack_bary(textureLoad(baryTex, vec2i(px), 0).r);
  let posCoast = position_from_depth(frame, px, textureLoad(depthTex, vec2i(px), 0));
  let flip = vec3f(
    leaf_flip(fl0, inst, setInfo, frame.motionCurr, frame.switches.x),
    leaf_flip(fl1, inst, setInfo, frame.motionCurr, frame.switches.x),
    leaf_flip(fl2, inst, setInfo, frame.motionCurr, frame.switches.x),
  );
  var dbdx = vec3f(0.0);
  var dbdy = vec3f(0.0);
  if ((setInfo.flags & FLAG_CUTOUT) != 0u) {
    // Texture gradients for cutout leaves from the corners without wind:
    // the wind moves a leaf a few centimetres, which barely changes its
    // footprint and so the mip level.
    let still = frame.switches.x & ~CULL_WIND;
    let c0 = frame.viewProj * vec4f(deform_instance_vertex(lp0, ln0, fl0, inst, setInfo, lvl.grow, frame.motionCurr, still).pos, 1.0);
    let c1 = frame.viewProj * vec4f(deform_instance_vertex(lp1, ln1, fl1, inst, setInfo, lvl.grow, frame.motionCurr, still).pos, 1.0);
    let c2 = frame.viewProj * vec4f(deform_instance_vertex(lp2, ln2, fl2, inst, setInfo, lvl.grow, frame.motionCurr, still).pos, 1.0);
    let br = calc_barycentrics(c0, c1, c2, px, frame.viewport);
    dbdx = br.dbdx;
    dbdy = br.dbdy;
  }

  let localPos = lp0 * b.x + lp1 * b.y + lp2 * b.z;
  let localNorm = normalize(ln0 * b.x + ln1 * b.y + ln2 * b.z);
  let flutter = fl0 * b.x + fl1 * b.y + fl2 * b.z;
  let vFlip = dot(flip, b);
  let glint = fract(sin(dot(vec2f(inst.px, inst.pz), vec2f(12.9898, 78.233))) * 43758.5453);

  // Interpolate vertex colour * instance colour.
  let vc0 = vec3f(unpack2x16float(v0.colorRG), unpack2x16float(v0.colorB_flags).x);
  let vc1 = vec3f(unpack2x16float(v1.colorRG), unpack2x16float(v1.colorB_flags).x);
  let vc2 = vec3f(unpack2x16float(v2.colorRG), unpack2x16float(v2.colorB_flags).x);
  let vCol = vc0 * b.x + vc1 * b.y + vc2 * b.z;
  let instRG = unpack2x16float(inst.colorRG);
  let instBS = unpack2x16float(inst.colorB_shade);
  let instCol = vec3f(instRG, instBS.x);
  let canopyShade = instBS.y;

  var albedo = vCol * instCol;

  // Mipmapped shootMap RGB for cutout shrubs using exact ray-differential dUV.
  let uv0 = unpack2x16float(v0.uvOrProfile);
  let uv1 = unpack2x16float(v1.uvOrProfile);
  let uv2 = unpack2x16float(v2.uvOrProfile);
  let uv = uv0 * b.x + uv1 * b.y + uv2 * b.z;
  let dUVdx = uv0 * dbdx.x + uv1 * dbdx.y + uv2 * dbdx.z;
  let dUVdy = uv0 * dbdy.x + uv1 * dbdy.y + uv2 * dbdy.z;
  // Unconditional textureSampleGrad keeps derivative control flow valid across lanes.
  let leafTexel = textureSampleGrad(leafTex, leafSampler, uv, dUVdx, dUVdy);
  if ((setInfo.flags & FLAG_CUTOUT) != 0u) {
    albedo *= leafTexel.rgb;
  }

  // Gust underside flip lightening (forest.js:1957).
  if (vFlip > 0.0) {
    let luma = dot(albedo, vec3f(0.3, 0.55, 0.15));
    let pale = mix(albedo, vec3f(luma), 0.3) * vec3f(1.3, 1.3, 1.38);
    albedo = mix(albedo, pale, vFlip * 0.55);
  }

  let q = unpack_quat(inst.qx_qy, inst.qz_qw);
  let sc = vec3f(inst.sx, inst.sy, inst.sz) * lvl.grow;
  let invSc = vec3f(1.0 / max(abs(sc.x), 1e-5), 1.0 / max(abs(sc.y), 1e-5), 1.0 / max(abs(sc.z), 1e-5));
  let rawNormCoast = normalize(quat_rotate(q, localNorm * invSc));

  let toEyeCoast = frame.eyeCoast.xyz - posCoast;
  let dist = max(length(toEyeCoast), 0.001);
  let vWorld = coast_to_world_dir(toEyeCoast / dist);
  let lWorld = frame.sunDir.xyz;

  // Unbent double-sided leaf normal (faces eye) for translucency & sparkle.
  var leafNWorld = normalize(coast_to_world_dir(rawNormCoast));
  if (dot(leafNWorld, vWorld) < 0.0) {
    leafNWorld = -leafNWorld;
  }

  // Bent crown shading normal (exact match to forest.js:1976-1981).
  var shadedNWorld = leafNWorld;
  if (setInfo.bent > 0.0) {
    let bendCoast = oct_decode(inst.bendOct);
    let bendWorld = normalize(coast_to_world_dir(bendCoast));
    let rawWorld = normalize(coast_to_world_dir(rawNormCoast));
    let outerLeaf = select(rawWorld, -rawWorld, dot(rawWorld, bendWorld) < 0.0);
    shadedNWorld = normalize(mix(outerLeaf, bendWorld, setInfo.bent));
  }

  let shadeFlags = frame.switches.y;
  let sh = sample_shadow_hook(shadowTex, shadowSampler, frame, posCoast, rawNormCoast, canopyShade);
  let night = frame.sunColor.w;
  let skyVisible = 1.0 - canopyShade * (1.0 - 0.85 * night);
  let sunIrr = select(vec3f(0.0), frame.sunColor.rgb * sh, (shadeFlags & SHADE_SUN) != 0u);

  var directDiff = vec3f(0.0);
  var directSpec = vec3f(0.0);
  var indirectDiff = vec3f(0.0);
  var indirectSpec = vec3f(0.0);

  if ((shadeFlags & SHADE_SUN) != 0u) {
    let ndl = max(dot(shadedNWorld, lWorld), 0.0);
    directDiff = albedo * INV_PI * sunIrr * ndl;
    directSpec = vec3f(direct_specular(shadedNWorld, vWorld, lWorld, setInfo.roughness)) * sunIrr * ndl;
  }

  if ((shadeFlags & SHADE_SKY_SH) != 0u) {
    let skyIrr = eval_sky_sh(shadedNWorld, frame.skySH);
    let reflIrr = eval_sky_sh(reflect(-vWorld, shadedNWorld), frame.skySH) * INV_PI;
    let fresnel = 0.04 + 0.24 * pow(1.0 - saturate(dot(shadedNWorld, vWorld)), 5.0);
    indirectDiff = albedo * skyIrr * INV_PI * skyVisible;
    indirectSpec = reflIrr * fresnel * (1.0 - setInfo.roughness * 0.7) * (skyVisible * skyVisible);
    // Crown interior transmitted green fill (forest.js:697-698).
    indirectDiff += frame.canopyLight.rgb * vec3f(0.07, 0.17, 0.028) * albedo * canopyShade;
  }

  // Exact leaf translucency & sheen gating (FOLIAGE_GLSL, forest.js:739-797).
  let isTranslucent = (setInfo.flags & FLAG_TRANSLUCENT) != 0u;
  if (isTranslucent && (shadeFlags & SHADE_LEAF_TRANS) != 0u) {
    let behind = clamp(-dot(leafNWorld, lWorld), 0.0, 1.0);
    let facing = clamp(dot(leafNWorld, lWorld), 0.0, 1.0);
    let forward = pow(clamp(-dot(vWorld, lWorld), 0.0, 1.0), 6.0);
    let green = smoothstep(0.0, 0.09, albedo.g - albedo.r);
    let thin = mix(0.66, 1.0, glint) * (0.68 + 0.32 * behind);
    let filterRGB = mix(vec3f(1.12, 0.94, 0.76), vec3f(1.05, 1.27, 0.48), green);
    let transmit = min(albedo * filterRGB, vec3f(0.42)) * thin;

    directDiff *= 1.0 - behind * 0.74;
    directDiff += sunIrr * transmit * INV_PI * behind * (0.72 + forward * 0.88);

    let sheen = set_sheen(setInfo);
    let sheenK = sheen / 0.6;
    let beads = frame.hazeAway.w * (1.0 - canopyShade) * (0.35 + 0.65 * glint);
    indirectSpec *= sheenK * (1.0 + 0.65 * beads);
    indirectDiff *= 1.0 - 0.11 * beads;
    // Skylight underside green glow.
    indirectDiff += (transmit / max(albedo, vec3f(0.001))) * indirectDiff * clamp(0.5 - 0.5 * leafNWorld.y, 0.0, 1.0) * 0.25;
    directSpec *= smoothstep(0.0, 0.25, facing) * smoothstep(0.0, 0.3, dot(leafNWorld, vWorld)) * sheenK;

    let rooted = set_rooted(setInfo);
    if (rooted > 0.0) {
      let vAbove = max(posCoast.y - inst.anchorY, 0.0);
      let rootShade = mix(0.4, 1.0, smoothstep(0.0, rooted, vAbove));
      indirectDiff *= rootShade;
      directDiff *= mix(0.6, 1.0, rootShade);
    }
  }

  var color = directDiff + directSpec + indirectDiff + indirectSpec;
  color = apply_fog(color, dist, -vWorld, frame);


  // Last frame's position of this point, evaluated once per pixel.
  var posPrev = posCoast;
  if ((frame.switches.x & CULL_MOTION) != 0u) {
    posPrev = deform_instance_vertex(localPos, localNorm, flutter, inst, setInfo, lvl.grow, frame.motionPrev, frame.switches.x).pos;
  }
  let mot = compute_motion(frame, posCoast, posPrev);

  textureStore(hdrDst, vec2i(px), vec4f(max(color, vec3f(0.0)), dist));
  textureStore(motionDst, vec2i(px), mot);
}
