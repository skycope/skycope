// Specialized compute shading pass for Foliage (MAT_FOLIAGE = 4: shoots, blades,
// turf, reeds, fronds, needles, shrubs, succulents, flowers).
// Matches FOLIAGE_GLSL + SKY_SH_GLSL + occlusionGlsl(true) exact order:
// physical dielectric IBL, bent + unbent leaf normals, backlit translucency &
// forward scatter, skylight underside glow, rain beads, waxy cuticle sun
// sparkle + wake shimmer, rooted contact shade, canopy occlusion & crown fill.
import { shade_work, shade_pixel } from "./shade-work.wgsl";
import {
  FrameUniforms, SceneTables, MeshVertex, GeoInfo, SetInfo, SetLevel,
  InstanceData, VisibleInstance, MAT_FOLIAGE, shoot_family_uv,
  FLAG_TRANSLUCENT, FLAG_CUTOUT, CUTOUT_MIP,
  SHADE_SUN, SHADE_SKY_SH, SHADE_LEAF_TRANS, SHADE_CONTACT,
  SHADE_LEAF_SPARKLE, SHADE_PBR_IBL, SHADE_LEAF_LIGHT, SHADE_SHOOT_DATA, CULL_MOTION,
  CULL_WIND, FLAG_MASS, unpack_bary, oct_decode, unpack_quat, quat_rotate, set_rooted, set_sheen, set_inv_unit_radius
} from "./common.wgsl";
import { deform_instance_vertex, leaf_flips } from "./plant-motion.wgsl";
import {
  scaled_mip, INV_PI, calc_barycentrics, eval_pbr_ibl, sample_shadow_hook,
  direct_specular, apply_fog, sun_through_leaves, compute_motion, coast_to_world_dir,
  position_from_depth, wake_band_at, bounce_light, magic_light
} from "./shade-common.wgsl";
import {
  LeafSpot, leaf_spot_none, leaf_spot_profile, leaf_spot_cutout, leaf_edge_distance, leaf_felt, leaf_face,
  leaf_transmit, leaf_rim, leaf_felt_sheen, leaf_depth_filter,
  ShootLeaf, shoot_leaf, shoot_through
} from "./leaf-light.wgsl";

// Sun through a blade against the sun's light on its face: a thin green
// leaf passes about as much as it reflects, all of it yellow-green, and seen
// from the shaded side it is the brightest thing in a crown (photos 04, 28).
const LEAF_GLOW: f32 = 2.2;

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var visTex: texture_2d<u32>;
@group(0) @binding(2) var<storage, read> tileLists: array<u32>;
@group(0) @binding(22) var<storage, read> pixelCounts: array<u32, 7>;
@group(0) @binding(3) var<storage, read> meshVertices: array<MeshVertex>;
@group(0) @binding(4) var<storage, read> meshIndices: array<u32>;
@group(0) @binding(5) var<uniform> tables: SceneTables;
@group(0) @binding(8) var<storage, read> instances: array<InstanceData>;
@group(0) @binding(9) var<storage, read> visible: array<VisibleInstance>;
@group(0) @binding(10) var leafTex: texture_2d<f32>;
@group(0) @binding(11) var leafSampler: sampler;
@group(0) @binding(12) var shadowTex: texture_depth_2d_array;
@group(0) @binding(13) var shadowSampler: sampler_comparison;
@group(0) @binding(14) var hdrDst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(15) var motionDst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(16) var baryTex: texture_2d<u32>;
@group(0) @binding(17) var depthTex: texture_depth_2d;

// Bounced light (shade-common.wgsl bounce_light).
@group(0) @binding(30) var bounceVolume: texture_3d<f32>;
@group(0) @binding(31) var bounceSampler: sampler;

// How dark a bush's heart gets against its shell (0 = no crown shade).
const CROWN_AO = 0.6;

@compute @workgroup_size(8, 8)
fn cs_shade_foliage(
  @builtin(workgroup_id) wgid: vec3u,
  @builtin(local_invocation_id) lid: vec3u,
) {
  let dims = textureDimensions(visTex);
  let work = shade_work(MAT_FOLIAGE, dims, wgid.x, lid.xy, frame.switches.x, pixelCounts[MAT_FOLIAGE]);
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

  let packed = textureLoad(baryTex, vec2i(px), 0).r;
  let cutout = (setInfo.flags & FLAG_CUTOUT) != 0u;
  let fromVis = cutout && (frame.switches.y & CUTOUT_MIP) != 0u;
  var b = unpack_bary(packed);
  if (fromVis) {
    let xy = vec2f(vec2u(packed, packed >> 12u) & vec2u(4095u)) / 4095.0;
    b = vec3f(xy, max(1.0 - xy.x - xy.y, 0.0));
  }
  let posCoast = position_from_depth(frame, px, textureLoad(depthTex, vec2i(px), 0));
  let flip = leaf_flips(fl0, fl1, fl2, inst, setInfo, frame.motionCurr, frame.switches.x);
  var dbdx = vec3f(0.0);
  var dbdy = vec3f(0.0);
  if (cutout && !fromVis) {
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

  // Interpolate vertex colour (carries leaf vein & edge tone) * instance colour.
  let vc0 = vec3f(unpack2x16float(v0.colorRG), unpack2x16float(v0.colorB_flags).x);
  let vc1 = vec3f(unpack2x16float(v1.colorRG), unpack2x16float(v1.colorB_flags).x);
  let vc2 = vec3f(unpack2x16float(v2.colorRG), unpack2x16float(v2.colorB_flags).x);
  let vCol = vc0 * b.x + vc1 * b.y + vc2 * b.z;
  let instRG = unpack2x16float(inst.colorRG);
  let instBS = unpack2x16float(inst.colorB_shade);
  let instCol = vec3f(instRG, instBS.x);
  let canopyShade = instBS.y;

  var albedo = vCol * instCol;
  // A near shoot's leaves (plant-forms.js shootNearGeometry) always get
  // the light in a leaf: margin, midrib, veins, glow (photos 06, 08, 16).
  let nearLeaves = ((v0.colorB_flags >> 16u) & 8u) != 0u;
  let leafLight = (frame.switches.y & SHADE_LEAF_LIGHT) != 0u || nearLeaves;
  var texel = vec4f(1.0);

  // Mipmapped shootMap RGB from the raster footprint or the original ray differentials.
  let uv0 = unpack2x16float(v0.uvOrProfile);
  let uv1 = unpack2x16float(v1.uvOrProfile);
  let uv2 = unpack2x16float(v2.uvOrProfile);
  let uv = shoot_family_uv(uv0 * b.x + uv1 * b.y + uv2 * b.z, inst.flags);
  let dUVdx = uv0 * dbdx.x + uv1 * dbdx.y + uv2 * dbdx.z;
  let dUVdy = uv0 * dbdy.x + uv1 * dbdy.y + uv2 * dbdy.z;
  // Shrub shoots with shoot data: beside the albedo (u + 0.5).
  let shoot = cutout && (frame.switches.y & SHADE_SHOOT_DATA) != 0u;
  var shootTexel = vec4f(0.5, 0.5, 0.4, 0.7);
  if (fromVis) {
    let lod = scaled_mip(f32(packed >> 24u) / 32.0);
    texel = textureSampleLevel(leafTex, leafSampler, uv, lod);
    if (shoot) { shootTexel = textureSampleLevel(leafTex, leafSampler, uv + vec2f(0.5, 0.0), lod); }
    albedo *= texel.rgb;
  } else if (cutout) {
    texel = textureSampleGrad(leafTex, leafSampler, uv, dUVdx, dUVdy);
    if (shoot) { shootTexel = textureSampleGrad(leafTex, leafSampler, uv + vec2f(0.5, 0.0), dUVdx, dUVdy); }
    albedo *= texel.rgb;
  }
  // A grown shoot's own warm colours (coral tips, photo 08; worn tips,
  // 09) and its white buds (10) keep their hue under the bush's tint: the
  // tint gives them only its brightness there.
  if (shoot) {
    let own = max(smoothstep(0.03, 0.16, texel.r - texel.g), smoothstep(0.62, 0.8, min(texel.r, min(texel.g, texel.b))));
    let tintLuma = dot(instCol, vec3f(0.3, 0.55, 0.15));
    albedo = mix(albedo, vCol * texel.rgb * (tintLuma * 1.15), own);
  }

  // Gust underside flip lightening (forest.js:1988).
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

  // A pincushion head's shell, painted with its styles (pincushion-forms.js):
  // fine streaks base to tip, light shafts on dark gaps, each style ending
  // in a paler knob at its own height; plain toward the crown, where the
  // streaks crowd, and with distance, at their mean.
  if (((v0.colorB_flags >> 16u) & 4u) != 0u && uv0.x >= 0.0) {
    albedo *= style_streaks(uv, glint, dist);
  }

  // Unbent double-sided leaf normal (faces eye) for translucency & sparkle.
  var leafNWorld = normalize(coast_to_world_dir(rawNormCoast));
  if (dot(leafNWorld, vWorld) < 0.0) {
    leafNWorld = -leafNWorld;
  }
  // A shoot's leaf: its own facing, from the card's u and v directions.
  var leaf = ShootLeaf(leafNWorld, 0.0, 0.0);
  if (shoot) {
    let e1 = (lp1 - lp0) * sc;
    let e2 = (lp2 - lp0) * sc;
    let d1 = uv1 - uv0;
    let d2 = uv2 - uv0;
    let det = d1.x * d2.y - d2.x * d1.y;
    let tU = normalize((e1 * d2.y - e2 * d1.y) * det);
    let tV = normalize((e2 * d1.x - e1 * d2.x) * det);
    // In the instance's frame; the eye's side of the card from the
    // interpolated normal's (the vertex normals lean out of the card).
    let eyeLocal = quat_rotate(vec4f(-q.xyz, q.w), toEyeCoast);
    leaf = shoot_leaf(shootTexel, tU, tV, eyeLocal);
    leafNWorld = normalize(coast_to_world_dir(quat_rotate(q, leaf.n)));
    leaf.n = leafNWorld;
  }

  // Light in a leaf: where this pixel lies in its leaf, the blade cupped
  // across its midrib, the underside paler (leaf-light.wgsl).
  var spot = leaf_spot_none();
  var under = 0.0;
  var felt = 0.0;
  let hasProfile = ((v0.colorB_flags >> 16u) & 1u) != 0u;
  if (leafLight) {
    felt = leaf_felt(albedo);
    if (cutout) {
      spot = leaf_spot_cutout(texel);
    } else if (hasProfile) {
      // Upper face: away from the stored normal (plant-forms.js winding).
      let rawW = normalize(coast_to_world_dir(rawNormCoast));
      let stem = select(0.0, 1.0, uv.y < -0.5);
      under = select(0.0, 1.0, dot(rawW, vWorld) > 0.0) * (1.0 - stem);
      spot = LeafSpot(0.0, 0.0, 0.0, clamp(uv.y, 0.0, 1.0), stem, 1.0);
      // Margin, midrib and veins only where a triangle spans more than ten
      // pixels, easing in to fifteen: farther off they would hardly show.
      let e1 = (lp1 - lp0) * sc;
      let e2 = (lp2 - lp0) * sc;
      let e11 = dot(e1, e1);
      let e22 = dot(e2, e2);
      let pixel = dist * 1.1111 * frame.viewport.w;
      let span = min(e11, e22) / max(pixel * pixel, 1e-12);
      if (stem < 0.5 && span > 100.0) {
        // In leaf space: how far inside the outline, and how many
        // half-widths one pixel spans (a strip triangle's shorter side is
        // about one and a half half-widths).
        let edge = leaf_edge_distance(uv0, uv1, uv2, b);
        spot = leaf_spot_profile(uv, edge, 1.5 * inverseSqrt(span));
        let ease = smoothstep(100.0, 225.0, span);
        spot.margin *= ease;
        spot.rib *= ease;
        // Grass blades (flag 16): parallel veins, none across.
        spot.vein *= ease * select(1.0, 0.0, ((v0.colorB_flags >> 16u) & 16u) != 0u);
      }
    }
    albedo = leaf_face(albedo, spot, under);
  }

  // Bent crown shading normal (exact match to forest.js:2007-2012).
  var shadedNWorld = leafNWorld;
  if (setInfo.bent > 0.0) {
    let bendCoast = oct_decode(inst.bendOct);
    let bendWorld = normalize(coast_to_world_dir(bendCoast));
    let rawWorld = normalize(coast_to_world_dir(rawNormCoast));
    var outerLeaf = select(rawWorld, -rawWorld, dot(rawWorld, bendWorld) < 0.0);
    if (leafLight && spot.known > 0.5) {
      outerLeaf = select(leafNWorld, -leafNWorld, dot(leafNWorld, bendWorld) < 0.0);
    }
    // A shoot's leaf faces its own way, about the spray's outward lean.
    if (shoot) {
      outerLeaf = normalize(leaf.n + 0.8 * outerLeaf);
    }
    // Near the lens a drawn leaf turns its own face to the light, so a
    // shoot reads leaf by leaf (photo 06); farther off the crown's soft
    // volume takes over.
    let ownLeaf = select(1.0, smoothstep(1.5, 9.0, dist), nearLeaves && spot.known > 0.5);
    shadedNWorld = normalize(mix(outerLeaf, bendWorld, setInfo.bent * ownLeaf));
  }

  let shadeFlags = frame.switches.y;
  // Waxy upper faces near the lens (photos 09, 16): a tighter highlight.
  var rough = setInfo.roughness;
  // (Not grass blades: a tight highlight on a keeled blade a pixel or two
  // wide is a white sliver that flashes as it sways.)
  let grassBlade = ((v0.colorB_flags >> 16u) & 16u) != 0u;
  if (nearLeaves && !grassBlade && spot.known > 0.5 && under < 0.5) {
    rough = mix(0.36, rough, smoothstep(2.0, 10.0, dist));
  }
  let sh = sample_shadow_hook(shadowTex, shadowSampler, frame, posCoast, rawNormCoast, canopyShade);
  let night = frame.sunColor.w;
  let skyVisible = 1.0 - canopyShade * (1.0 - 0.85 * night);
  let sunIrr = select(vec3f(0.0), frame.sunColor.rgb * sun_through_leaves(frame, sh, canopyShade), (shadeFlags & SHADE_SUN) != 0u);

  var directDiff = vec3f(0.0);
  var directSpec = vec3f(0.0);
  var indirectDiff = vec3f(0.0);
  var indirectSpec = vec3f(0.0);

  if ((shadeFlags & SHADE_SUN) != 0u) {
    let ndl = max(dot(shadedNWorld, lWorld), 0.0);
    // Deep in a shoot the leaves before it shade it (finer than the map).
    directDiff = albedo * INV_PI * sunIrr * ndl * (1.0 - 0.6 * leaf.depth);
    directSpec = vec3f(direct_specular(shadedNWorld, vWorld, lWorld, rough)) * sunIrr * ndl;
  }

  if ((shadeFlags & SHADE_SKY_SH) != 0u) {
    let usePbr = (shadeFlags & SHADE_PBR_IBL) != 0u;
    let ibl = eval_pbr_ibl(albedo, shadedNWorld, vWorld, rough, frame.skySH, usePbr, false);
    indirectDiff = ibl.diff;
    indirectSpec = ibl.spec;
  }

  // Exact FOLIAGE_GLSL (forest.js:766-828) runs BEFORE occlusionGlsl(true)!
  let isTranslucent = (setInfo.flags & FLAG_TRANSLUCENT) != 0u;
  if (isTranslucent && (shadeFlags & SHADE_LEAF_TRANS) != 0u) {
    let behind = clamp(-dot(leafNWorld, lWorld), 0.0, 1.0);
    let facing = clamp(dot(leafNWorld, lWorld), 0.0, 1.0);
    let forward = pow(clamp(-dot(vWorld, lWorld), 0.0, 1.0), 6.0);
    var transmit = vec3f(0.0);

    directDiff *= 1.0 - behind * 0.74;
    if (shoot) {
      // Leaf by leaf: the sun through the outer leaves, olive-gold with a
      // pale rim; deep ones warm and dark, lit by light through others.
      let through = select(vec3f(0.0), frame.sunColor.rgb, (shadeFlags & SHADE_SUN) != 0u)
        * max(sh, 0.5 * (1.0 - leaf.depth) * (1.0 - 0.6 * canopyShade));
      directDiff += LEAF_GLOW * frame.light.y * shoot_through(albedo, leaf, through, behind, sqrt(forward) * forward);
      transmit = min(albedo * vec3f(1.2, 1.08, 0.6), vec3f(0.42)) * leaf.thin;
      // Deep in the shoot: dark warm gaps between the outer leaves (photo 10).
      let deep = smoothstep(0.1, 0.85, leaf.depth);
      indirectDiff *= mix(vec3f(1.12), vec3f(0.36, 0.31, 0.22), deep);
      directDiff *= 1.0 - 0.55 * deep;
    } else if (leafLight) {
      transmit = leaf_transmit(albedo, spot, felt) * mix(0.8, 1.0, glint) * (0.68 + 0.32 * behind);
      // Through a bush the sun also reaches leaves the shadow map calls
      // shaded, through the leaves before them: the outer ones most.
      let through = select(vec3f(0.0), frame.sunColor.rgb, (shadeFlags & SHADE_SUN) != 0u)
        * max(sh, 0.42 * saturate(flutter.y) * (1.0 - 0.6 * canopyShade));
      // Thin blades scatter forward: brightest with the sun just beyond.
      let glow = sqrt(forward) * forward;
      directDiff += LEAF_GLOW * frame.light.y * through * transmit * INV_PI * behind * (0.66 + glow * 1.6);
      if (spot.margin > 0.0) {
        directDiff += through * INV_PI * leaf_rim(transmit, albedo, spot, felt, behind, glow);
      }
      // Felt: matt, with a sheen of hairs toward the silhouette.
      if (felt > 0.0) {
        let ndv = dot(leafNWorld, vWorld);
        directDiff += sunIrr * INV_PI * leaf_felt_sheen(albedo, felt, ndv) * (0.3 + 0.7 * max(dot(shadedNWorld, lWorld), 0.0));
        indirectDiff += indirectDiff * leaf_felt_sheen(vec3f(1.0), felt, ndv);
        directSpec *= 1.0 - felt;
        indirectSpec *= 1.0 - 0.8 * felt;
      }
      // Stems and twigs: no light through them, a little darker.
      directDiff *= 1.0 - 0.25 * spot.stem;
      // Deep in the plant (near the foot of a spray, a shoot, a blade) the
      // sky comes through other leaves first: warmer, darker, never blue.
      indirectDiff *= leaf_depth_filter(transmit, 1.0 - saturate(flutter.y));
    } else {
      let green = smoothstep(0.0, 0.09, albedo.g - albedo.r);
      let thin = mix(0.66, 1.0, glint) * (0.68 + 0.32 * behind);
      let filterRGB = mix(vec3f(1.12, 0.94, 0.76), vec3f(1.05, 1.27, 0.48), green);
      transmit = min(albedo * filterRGB, vec3f(0.42)) * thin;
      directDiff += LEAF_GLOW * frame.light.y * sunIrr * transmit * INV_PI * behind * (0.72 + forward * 0.88);
    }

    let sheen = set_sheen(setInfo);
    let sheenK = sheen / 0.6;
    let beads = frame.hazeAway.w * (1.0 - canopyShade) * (0.35 + 0.65 * glint);
    indirectSpec *= sheenK * (1.0 + 0.65 * beads);
    indirectDiff *= 1.0 - 0.11 * beads;
    // Skylight underside green glow (forest.js:798-799).
    indirectDiff += (transmit / max(albedo, vec3f(0.001))) * indirectDiff * clamp(0.5 - 0.5 * leafNWorld.y, 0.0, 1.0) * 0.25;
    directSpec *= smoothstep(0.0, 0.25, facing) * smoothstep(0.0, 0.3, dot(leafNWorld, vWorld)) * sheenK;

    // Waxy cuticle leaf-by-leaf sun sparkle & wake shimmer (forest.js:811-820).
    // (Not on shoots: their leaves are lit one by one, sparkle and all,
    // from their own facing below; nor on grass blades.)
    if (!shoot && !grassBlade && (shadeFlags & SHADE_LEAF_SPARKLE) != 0u && (shadeFlags & SHADE_SUN) != 0u) {
      let sparkleRay = reflect(-lWorld, leafNWorld);
      let sparkle = pow(clamp(dot(sparkleRay, vWorld), 0.0, 1.0), 64.0) * facing;
      let pulse = abs(fract(glint * 9.173 + frame.motionCurr.windParams.y * 0.11) - 0.5);
      var gate = 1.0 - 0.8 * smoothstep(0.02, 0.15, pulse);
      let wk = wake_band_at(vec3f(posCoast.x, posCoast.y, -posCoast.z), frame.motionCurr);
      gate = max(gate, min(wk * 2.0, 1.0));
      directSpec += sunIrr * sparkle * gate * 0.2 * sheenK * (1.0 + 3.0 * wk) * (1.0 - felt);
    }

    // Rooted low-plant base shade (forest.js:821-827).
    if ((shadeFlags & SHADE_CONTACT) != 0u) {
      let rooted = set_rooted(setInfo);
      if (rooted > 0.0) {
        let vAbove = max(posCoast.y - inst.anchorY, 0.0);
        let rootShade = mix(0.4, 1.0, smoothstep(0.0, rooted, vAbove));
        indirectDiff *= rootShade;
        directDiff *= mix(0.6, 1.0, rootShade);
      }
    }
  }

  // Exact occlusionGlsl(true) (forest.js:683-698) AFTER FOLIAGE_GLSL:
  // sky visibility occlusion + crown interior transmitted green fill.
  if ((shadeFlags & SHADE_SKY_SH) != 0u) {
    var skyLit = skyVisible;
    var bounceFill = frame.canopyLight.rgb * vec3f(0.07, 0.17, 0.028) * canopyShade;
    if (frame.bounce.w > 0.0) {
      // Bounced light: the crown's own shade, green-gold from the leaves
      // round it, warm from the litter or bright from the sand below.
      let bl = bounce_light(bounceVolume, bounceSampler, frame, posCoast, max(posCoast.y - inst.anchorY, 0.0), shadedNWorld, 1.2);
      skyLit = mix(skyLit, max(bl.sky, 0.5 * skyLit), frame.bounce.w); // the volume sees the real cover; half the tuned canopy term is the floor
      bounceFill += (bl.fill * INV_PI - bounceFill) * frame.bounce.w; // the real surroundings replace the made-up fill
    }
    indirectDiff = max(indirectDiff * skyLit + bounceFill * albedo, vec3f(0.0));
    indirectSpec *= skyLit * skyLit;
  }

  // A bush's own leaves hide the sky from its inner and lower leaves, and
  // the sun too where the shadow map is too coarse to see it: dark inside,
  // bright at the shell. Ellipsoid in the mesh's units (origin at the foot,
  // unit radius from the origin).
  if ((setInfo.flags & FLAG_MASS) != 0u) {
    let rel = localPos * set_inv_unit_radius(setInfo);
    let e = length(vec3f(rel.x, (rel.y - 0.4) * 1.2, rel.z) / 0.62);
    let inner = 1.0 - smoothstep(0.3, 1.0, e);
    let ao = 1.0 - CROWN_AO * inner * inner * (3.0 - 2.0 * inner);
    indirectDiff *= ao;
    indirectSpec *= ao;
    directDiff *= mix(ao, 1.0, 0.6);
  }

  var color = directDiff + directSpec + indirectDiff + indirectSpec;
  if (frame.magic.on.x > 0.0) {
    color += magic_light(frame.magic, vec3f(posCoast.x, posCoast.y, -posCoast.z), shadedNWorld, vWorld, albedo, rough, dist, true, false, 0.85);
  }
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

// Streaks of a pincushion head's styles on its shell: u round the head,
// v from the crown (0) to the rim (1, teeth to 1.25). Returns the albedo
// factor (mean about 0.8).
fn style_streaks(uv: vec2f, seed: f32, dist: f32) -> vec3f {
  let a = uv.x * 48.0 + 0.5 * sin(uv.y * 5.0 + uv.x * 47.0) + 0.25 * sin(uv.y * 13.0 + uv.x * 211.0);
  let id = floor(a);
  let f = fract(a);
  let h = fract(sin(id * 12.9898 + seed * 61.0) * 43758.5453);
  let h2 = fract(h * 7.31 + 0.27);
  let width = 0.3 + 0.45 * h;
  var shaft = 1.0 - smoothstep(width * 0.5, width * 0.5 + 0.18, abs(f - 0.5));
  let end = 0.06 + 0.4 * h2;
  shaft *= smoothstep(end - 0.04, end + 0.02, uv.y);
  let knob = exp(-pow((uv.y - end) / 0.045, 2.0)) * (1.0 - smoothstep(0.3, 0.6, abs(f - 0.5)));
  let crown = smoothstep(0.03, 0.22, uv.y);
  let fade = (1.0 - smoothstep(3.0, 10.0, dist)) * crown;
  let v = mix(0.82, mix(0.55, 1.05, shaft) * (0.85 + 0.3 * h2) + 0.3 * knob, fade);
  return vec3f(v) + vec3f(0.06, 0.05, 0.03) * knob * fade;
}
