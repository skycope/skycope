// Specialized compute shading pass for Bark / Wood / Ground-detail sticks
// (MAT_BARK = 3). Evaluates current & previous wind displacement for exact
// motion vectors and carries all bark inputs (vAbove, radius, canopyShade, SH).
import {
  FrameUniforms, SceneTables, CachedVertex, CacheRow, DeformState, CACHE_NONE, geo_vertex_count, MeshVertex, GeoInfo, SetInfo, SetLevel,
  InstanceData, VisibleInstance, MAT_BARK,
  SHADE_SUN, SHADE_SKY_SH, CULL_MOTION,
  oct_decode, unpack_quat, quat_rotate
} from "./common.wgsl";
import { deform_instance_vertex } from "./plant-motion.wgsl";
import {
  INV_PI, calc_barycentrics, eval_sky_sh, sample_shadow_hook,
  direct_specular, apply_fog, compute_motion, coast_to_world_dir
} from "./shade-common.wgsl";

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var visTex: texture_2d<u32>;
@group(0) @binding(2) var<storage, read> tileLists: array<u32>;
@group(0) @binding(3) var<storage, read> meshVertices: array<MeshVertex>;
@group(0) @binding(4) var<storage, read> meshIndices: array<u32>;
@group(0) @binding(5) var<uniform> tables: SceneTables;
@group(0) @binding(6) var<storage, read> cache: array<CachedVertex>;
@group(0) @binding(8) var<storage, read> instances: array<InstanceData>;
@group(0) @binding(9) var<storage, read> visible: array<VisibleInstance>;
@group(0) @binding(10) var shadowTex: texture_depth_2d;
@group(0) @binding(11) var shadowSampler: sampler_comparison;
@group(0) @binding(12) var hdrDst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(13) var motionDst: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8)
fn cs_shade_bark(
  @builtin(workgroup_id) wgid: vec3u,
  @builtin(local_invocation_id) lid: vec3u,
) {
  let dims = textureDimensions(visTex);
  let tilesX = (dims.x + 7u) / 8u;
  let tilesY = (dims.y + 7u) / 8u;
  let packedTile = tileLists[MAT_BARK * tilesX * tilesY + wgid.x];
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

  // Deformed corners: read from the per-frame cache, or deformed here.
  let cached = visRec.cacheBase != CACHE_NONE;
  var p0: vec3f; var p1: vec3f; var p2: vec3f;
  var q0: vec3f; var q1: vec3f; var q2: vec3f;
  if (cached) {
    let e0 = cache[visRec.cacheBase + i0];
    let e1 = cache[visRec.cacheBase + i1];
    let e2 = cache[visRec.cacheBase + i2];
    p0 = e0.curr.xyz; p1 = e1.curr.xyz; p2 = e2.curr.xyz;
    q0 = e0.prev.xyz; q1 = e1.prev.xyz; q2 = e2.prev.xyz;
  } else {
    p0 = deform_instance_vertex(lp0, ln0, vec2f(0.0), inst, setInfo, lvl.grow, frame.motionCurr, frame.switches.x).pos;
    p1 = deform_instance_vertex(lp1, ln1, vec2f(0.0), inst, setInfo, lvl.grow, frame.motionCurr, frame.switches.x).pos;
    p2 = deform_instance_vertex(lp2, ln2, vec2f(0.0), inst, setInfo, lvl.grow, frame.motionCurr, frame.switches.x).pos;
  }

  let c0 = frame.viewProj * vec4f(p0, 1.0);
  let c1 = frame.viewProj * vec4f(p1, 1.0);
  let c2 = frame.viewProj * vec4f(p2, 1.0);
  let br = calc_barycentrics(c0, c1, c2, px, frame.viewport);
  let b = br.bary;

  let posCoast = p0 * b.x + p1 * b.y + p2 * b.z;
  let localPos = lp0 * b.x + lp1 * b.y + lp2 * b.z;
  let localNorm = normalize(ln0 * b.x + ln1 * b.y + ln2 * b.z);

  let q = unpack_quat(inst.qx_qy, inst.qz_qw);
  let sc = vec3f(inst.sx, inst.sy, inst.sz) * lvl.grow;
  let invSc = vec3f(1.0 / max(abs(sc.x), 1e-5), 1.0 / max(abs(sc.y), 1e-5), 1.0 / max(abs(sc.z), 1e-5));
  let nCoast = normalize(quat_rotate(q, localNorm * invSc));
  let nWorld = normalize(coast_to_world_dir(nCoast));

  let instRG = unpack2x16float(inst.colorRG);
  let instBS = unpack2x16float(inst.colorB_shade);
  let instCol = vec3f(instRG, instBS.x);
  let canopyShade = instBS.y;

  // Plain bark material with foot darkening (forest.js:2049-2050) + rain damp.
  let vAbove = max(posCoast.y - inst.anchorY, 0.0);
  let foot = 1.0 - smoothstep(0.0, 0.9, vAbove);
  var albedo = mix(instCol, instCol * vec3f(0.42, 0.45, 0.30), foot);
  let rainDamp = frame.hazeToward.w * clamp(1.0 - canopyShade * 1.15, 0.08, 1.0);
  albedo *= 1.0 - rainDamp * 0.2;
  let rough = mix(setInfo.roughness, 0.65, frame.hazeAway.w * clamp(1.0 - canopyShade * 1.15, 0.08, 1.0));

  let toEyeCoast = frame.eyeCoast.xyz - posCoast;
  let dist = max(length(toEyeCoast), 0.001);
  let vWorld = coast_to_world_dir(toEyeCoast / dist);
  let lWorld = frame.sunDir.xyz;
  let shadeFlags = frame.switches.y;

  let sh = sample_shadow_hook(shadowTex, shadowSampler, frame, posCoast, nCoast, canopyShade);
  let night = frame.sunColor.w;
  let skyVisible = 1.0 - canopyShade * (1.0 - 0.85 * night);

  var color = vec3f(0.0);
  if ((shadeFlags & SHADE_SUN) != 0u) {
    let ndl = max(dot(nWorld, lWorld), 0.0);
    let sunIrr = frame.sunColor.rgb * sh;
    let spec = direct_specular(nWorld, vWorld, lWorld, rough);
    color += (albedo * INV_PI + vec3f(spec)) * sunIrr * ndl;
  }
  if ((shadeFlags & SHADE_SKY_SH) != 0u) {
    let skyIrr = eval_sky_sh(nWorld, frame.skySH) * skyVisible;
    let reflIrr = eval_sky_sh(reflect(-vWorld, nWorld), frame.skySH) * INV_PI * (skyVisible * skyVisible);
    let fresnel = 0.04 + 0.16 * pow(1.0 - saturate(dot(nWorld, vWorld)), 5.0);
    color += albedo * skyIrr * INV_PI;
    color += reflIrr * fresnel * (1.0 - rough * 0.8);
    color += frame.canopyLight.rgb * vec3f(0.07, 0.10, 0.05) * albedo * (1.0 - skyVisible);
  }

  color = apply_fog(color, dist, -vWorld, frame);

  // Previous-frame world position evaluated once per winning pixel.
  var posPrev = posCoast;
  if ((frame.switches.x & CULL_MOTION) != 0u) {
    if (cached) {
      posPrev = q0 * b.x + q1 * b.y + q2 * b.z;
    } else {
      posPrev = deform_instance_vertex(localPos, localNorm, vec2f(0.0), inst, setInfo, lvl.grow, frame.motionPrev, frame.switches.x).pos;
    }
  }
  let mot = compute_motion(frame, posCoast, posPrev);

  textureStore(hdrDst, vec2i(px), vec4f(max(color, vec3f(0.0)), dist));
  textureStore(motionDst, vec2i(px), mot);
}
