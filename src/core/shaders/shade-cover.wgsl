// Shading pass for the near-ground carpet (MAT_COVER = 5): the clump's three
// corners grown again from its record, then lit as the game lights it, with
// forest.js's foliage patch at near-ground.js's settings (bent 0.55 toward
// the sky, pliant, rooted 0.06, sheen 0.3, roughness 0.7, translucent),
// receiving the sun's shadow. The same order as shade-foliage.wgsl.
import { shade_work, shade_pixel } from "./shade-work.wgsl";
import {
  FrameUniforms, MAT_COVER, CULL_MOTION,
  SHADE_SUN, SHADE_SKY_SH, SHADE_LEAF_TRANS, SHADE_CONTACT,
  SHADE_LEAF_SPARKLE, SHADE_PBR_IBL, SHADE_WOOD_LIGHT, unpack_bary
} from "./common.wgsl";
import {
  INV_PI, eval_pbr_ibl, sample_shadow_hook, direct_specular, apply_fog, sun_through_leaves,
  compute_motion, coast_to_world_dir, position_from_depth, wake_band_at, bounce_ground, magic_light
} from "./shade-common.wgsl";
import { CoverUniforms, CoverInstance, cover_vertex, cover_corner, cover_deform } from "./cover-common.wgsl";

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var visTex: texture_2d<u32>;
@group(0) @binding(2) var<storage, read> tileLists: array<u32>;
@group(0) @binding(22) var<storage, read> pixelCounts: array<u32, 7>;
@group(0) @binding(3) var<storage, read> clumps: array<CoverInstance>;
@group(0) @binding(4) var<uniform> cover: CoverUniforms;
@group(0) @binding(5) var shadowTex: texture_depth_2d_array;
@group(0) @binding(6) var shadowSampler: sampler_comparison;
@group(0) @binding(7) var hdrDst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(8) var motionDst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(9) var baryTex: texture_2d<u32>;
@group(0) @binding(10) var depthTex: texture_depth_2d;

// Bounced light on the ground (shade-common.wgsl bounce_ground).
@group(0) @binding(30) var bounceGround: texture_2d<f32>;
@group(0) @binding(31) var bounceSampler: sampler;

const ROUGHNESS: f32 = 0.7;
const BENT: f32 = 0.55;
const ROOTED: f32 = 0.06;
const SHEEN: f32 = 0.3;

@compute @workgroup_size(8, 8)
fn cs_shade_cover(
  @builtin(workgroup_id) wgid: vec3u,
  @builtin(local_invocation_id) lid: vec3u,
) {
  let dims = textureDimensions(visTex);
  let work = shade_work(MAT_COVER, dims, wgid.x, lid.xy, frame.switches.x, pixelCounts[MAT_COVER]);
  let px = shade_pixel(work, tileLists[work.slot], lid.xy);
  if (px.x >= dims.x || px.y >= dims.y) {
    return;
  }
  let vis = textureLoad(visTex, vec2i(px), 0).r;
  if ((vis & 0xE0000000u) != 0xC0000000u) {
    return;
  }
  let slot = (vis >> 4u) & 0x1FFFFFFu;
  let tri = vis & 15u;
  let inst = clumps[slot];

  let eye = cover.eye.xyz;
  let c0 = cover_vertex(inst, cover_corner(tri, 0u), eye, cover.eye.w);
  let c1 = cover_vertex(inst, cover_corner(tri, 1u), eye, cover.eye.w);
  let c2 = cover_vertex(inst, cover_corner(tri, 2u), eye, cover.eye.w);
  let b = unpack_bary(textureLoad(baryTex, vec2i(px), 0).r);
  let rest = c0.pos * b.x + c1.pos * b.y + c2.pos * b.z;
  let rawNormCoast = normalize(c0.normal * b.x + c1.normal * b.y + c2.normal * b.z);
  let albedo = max(c0.tint * b.x + c1.tint * b.y + c2.tint * b.z, vec3f(0.0));
  let posCoast = position_from_depth(frame, px, textureLoad(depthTex, vec2i(px), 0));
  let canopyShade = inst.b.w;
  let glint = fract(sin(dot(inst.a.xz, vec2f(12.9898, 78.233))) * 43758.5453);

  let toEyeCoast = frame.eyeCoast.xyz - posCoast;
  let dist = max(length(toEyeCoast), 0.001);
  let vWorld = coast_to_world_dir(toEyeCoast / dist);
  let lWorld = frame.sunDir.xyz;

  // Two-sided: the leaf faces the eye.
  var leafNWorld = normalize(coast_to_world_dir(rawNormCoast));
  if (dot(leafNWorld, vWorld) < 0.0) {
    leafNWorld = -leafNWorld;
  }
  // Bent toward the sky (bendNormal = up, near-ground.js).
  let rawWorld = normalize(coast_to_world_dir(rawNormCoast));
  let outerLeaf = select(rawWorld, -rawWorld, rawWorld.y < 0.0);
  let shadedNWorld = normalize(mix(outerLeaf, vec3f(0.0, 1.0, 0.0), BENT));

  let shadeFlags = frame.switches.y;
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
    directDiff = albedo * INV_PI * sunIrr * ndl;
    directSpec = vec3f(direct_specular(shadedNWorld, vWorld, lWorld, ROUGHNESS)) * sunIrr * ndl;
  }
  if ((shadeFlags & SHADE_SKY_SH) != 0u) {
    let ibl = eval_pbr_ibl(albedo, shadedNWorld, vWorld, ROUGHNESS, frame.skySH, (shadeFlags & SHADE_PBR_IBL) != 0u, false);
    indirectDiff = ibl.diff;
    indirectSpec = ibl.spec;
  }

  // FOLIAGE_GLSL (forest.js), before the occlusion.
  if ((shadeFlags & SHADE_LEAF_TRANS) != 0u) {
    let behind = clamp(-dot(leafNWorld, lWorld), 0.0, 1.0);
    let facing = clamp(dot(leafNWorld, lWorld), 0.0, 1.0);
    let forward = pow(clamp(-dot(vWorld, lWorld), 0.0, 1.0), 6.0);
    let green = smoothstep(0.0, 0.09, albedo.g - albedo.r);
    let thin = mix(0.66, 1.0, glint) * (0.68 + 0.32 * behind);
    let filterRGB = mix(vec3f(1.12, 0.94, 0.76), vec3f(1.05, 1.27, 0.48), green);
    let transmit = min(albedo * filterRGB, vec3f(0.42)) * thin;
    directDiff *= 1.0 - behind * 0.74;
    directDiff += sunIrr * transmit * INV_PI * behind * (0.72 + forward * 0.88);

    let sheenK = SHEEN / 0.6;
    let beads = frame.hazeAway.w * (1.0 - canopyShade) * (0.35 + 0.65 * glint);
    indirectSpec *= sheenK * (1.0 + 0.65 * beads);
    indirectDiff *= 1.0 - 0.11 * beads;
    indirectDiff += (transmit / max(albedo, vec3f(0.001))) * indirectDiff * clamp(0.5 - 0.5 * leafNWorld.y, 0.0, 1.0) * 0.25;
    directSpec *= smoothstep(0.0, 0.25, facing) * smoothstep(0.0, 0.3, dot(leafNWorld, vWorld)) * sheenK;

    if ((shadeFlags & SHADE_LEAF_SPARKLE) != 0u && (shadeFlags & SHADE_SUN) != 0u) {
      let sparkleRay = reflect(-lWorld, leafNWorld);
      let sparkle = pow(clamp(dot(sparkleRay, vWorld), 0.0, 1.0), 64.0) * facing;
      let pulse = abs(fract(glint * 9.173 + frame.motionCurr.windParams.y * 0.11) - 0.5);
      var gate = 1.0 - 0.8 * smoothstep(0.02, 0.15, pulse);
      let wk = wake_band_at(vec3f(posCoast.x, posCoast.y, -posCoast.z), frame.motionCurr);
      gate = max(gate, min(wk * 2.0, 1.0));
      directSpec += sunIrr * sparkle * gate * 0.2 * sheenK * (1.0 + 3.0 * wk);
    }

    // The tuft's root in its own shade.
    if ((shadeFlags & SHADE_CONTACT) != 0u) {
      let vAbove = max(posCoast.y - c0.anchorY, 0.0);
      let rootShade = mix(0.4, 1.0, smoothstep(0.0, ROOTED, vAbove));
      indirectDiff *= rootShade;
      directDiff *= mix(0.6, 1.0, rootShade);
    }
  }

  // occlusionGlsl(true): sky visibility and the crowns' green fill.
  if ((shadeFlags & SHADE_WOOD_LIGHT) != 0u && canopyShade > 0.08 && night < 0.5) {
    let canK = smoothstep(0.08, 0.58, canopyShade) * (1.0 - night * 2.0);
    directDiff *= mix(vec3f(1.0), vec3f(1.16, 1.04, 0.85), smoothstep(0.12, 0.85, sh) * canK);
    indirectDiff *= mix(vec3f(1.0), vec3f(0.84, 0.97, 1.16), (1.0 - sh * 0.72) * canK);
  }
  if ((shadeFlags & SHADE_SKY_SH) != 0u) {
    var skyLit = skyVisible;
    var bounceFill = frame.canopyLight.rgb * select(vec3f(0.07, 0.17, 0.028), vec3f(0.095, 0.16, 0.055), (shadeFlags & SHADE_WOOD_LIGHT) != 0u) * canopyShade;
    if (frame.bounce.w > 0.0) {
      let bl = bounce_ground(bounceGround, bounceSampler, frame, posCoast, shadedNWorld);
      skyLit = mix(skyLit, max(bl.sky, 0.5 * skyLit), frame.bounce.w); // the volume sees the real cover; half the tuned canopy term is the floor
      bounceFill += (bl.fill * INV_PI - bounceFill) * frame.bounce.w; // the real surroundings replace the made-up fill
    }
    indirectDiff = max(indirectDiff * skyLit + bounceFill * albedo, vec3f(0.0));
    indirectSpec *= skyLit * skyLit;
  }

  var color = directDiff + directSpec + indirectDiff + indirectSpec;
  if (frame.magic.on.x > 0.0) {
    color += magic_light(frame.magic, vec3f(posCoast.x, posCoast.y, -posCoast.z), shadedNWorld, vWorld, albedo, 0.7, dist, true, true, 0.85);
  }
  color = apply_fog(color, dist, -vWorld, frame);

  var posPrev = posCoast;
  if ((frame.switches.x & CULL_MOTION) != 0u) {
    let wind = c0.wind;
    posPrev = cover_deform(rest, inst.a.xz, c0.anchorY, wind, frame.motionPrev, frame.switches.x);
  }
  let mot = compute_motion(frame, posCoast, posPrev);

  textureStore(hdrDst, vec2i(px), vec4f(max(color, vec3f(0.0)), dist));
  textureStore(motionDst, vec2i(px), mot);
}
