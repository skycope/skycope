// Specialized compute shading pass for Rock pixels (MAT_ROCK = 2).
// All inputs for full ROCK_COLOUR_GLSL (3D noise volume, world pos, anchorY,
// groundField contact/albedo, dPdx/dPdy, wetness) are already bound & decoded.
import {
  FrameUniforms, MeshVertex, GeoInfo, SetInfo, SetLevel,
  InstanceData, VisibleInstance, MAT_ROCK,
  SHADE_SUN, SHADE_SKY_SH, oct_decode, unpack_quat, quat_rotate
} from "./common.wgsl";
import {
  INV_PI, calc_barycentrics, eval_sky_sh, sample_shadow_hook,
  direct_specular, apply_fog, compute_motion, coast_to_world_dir
} from "./shade-common.wgsl";

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var visTex: texture_2d<u32>;
@group(0) @binding(2) var<storage, read> tileLists: array<u32>;
@group(0) @binding(3) var<storage, read> meshVertices: array<MeshVertex>;
@group(0) @binding(4) var<storage, read> meshIndices: array<u32>;
@group(0) @binding(5) var<storage, read> geos: array<GeoInfo>;
@group(0) @binding(6) var<storage, read> sets: array<SetInfo>;
@group(0) @binding(7) var<storage, read> levels: array<SetLevel>;
@group(0) @binding(8) var<storage, read> instances: array<InstanceData>;
@group(0) @binding(9) var<storage, read> visible: array<VisibleInstance>;
@group(0) @binding(10) var surfaceVolume: texture_3d<f32>;
@group(0) @binding(11) var tilingSampler: sampler;
@group(0) @binding(12) var shadowTex: texture_depth_2d;
@group(0) @binding(13) var shadowSampler: sampler_comparison;
@group(0) @binding(14) var hdrDst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(15) var motionDst: texture_storage_2d<rgba16float, write>;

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
  let setInfo = sets[setId];
  let lvl = levels[setInfo.firstLevel + lvlIdx];
  let geo = geos[lvl.geoId];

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
  let invSc = vec3f(1.0 / max(abs(sc.x), 1e-5), 1.0 / max(abs(sc.y), 1e-5), 1.0 / max(abs(sc.z), 1e-5));
  let ln = normalize(oct_decode(v0.normOct) * b.x + oct_decode(v1.normOct) * b.y + oct_decode(v2.normOct) * b.z);
  let nCoast = normalize(quat_rotate(q, ln * invSc));
  let nWorld = normalize(coast_to_world_dir(nCoast));

  let instRG = unpack2x16float(inst.colorRG);
  let instBS = unpack2x16float(inst.colorB_shade);
  let instCol = vec3f(instRG, instBS.x);
  let canopyShade = instBS.y;

  // Plain granite material with 1 3D-noise weathering fetch & toe contact shade.
  let q3 = posCoast * 0.81 + 7.3;
  let r3 = q3 - dot(q3, vec3f(0.6666667));
  let weather = textureSampleLevel(surfaceVolume, tilingSampler, (r3 + 0.5) / 64.0, 0.0).r;
  let rockAbove = posCoast.y - inst.anchorY;
  let contact = mix(0.32, 1.0, smoothstep(0.0, 0.34, rockAbove));
  let tide = 1.0 - smoothstep(0.06, 0.39, posCoast.y + (weather - 0.5) * 0.18);
  let rainFilm = max(tide, frame.hazeAway.w * (0.26 + 0.74 * max(nWorld.y, 0.0)));
  let hue = mix(vec3f(0.86, 0.90, 0.96), vec3f(1.08, 0.99, 0.86), weather);
  let albedo = instCol * hue * (0.85 + weather * 0.3) * (1.0 - rainFilm * 0.28);
  let rough = mix(setInfo.roughness, 0.22, rainFilm);

  let toEyeCoast = frame.eyeCoast.xyz - posCoast;
  let dist = max(length(toEyeCoast), 0.001);
  let vWorld = coast_to_world_dir(toEyeCoast / dist);
  let lWorld = frame.sunDir.xyz;
  let shadeFlags = frame.switches.y;

  let sh = sample_shadow_hook(shadowTex, shadowSampler, frame, posCoast, nCoast, canopyShade);
  let night = frame.sunColor.w;
  let skyVisible = (1.0 - canopyShade * (1.0 - 0.85 * night)) * contact;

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
    let fresnel = 0.04 + 0.45 * pow(1.0 - saturate(dot(nWorld, vWorld)), 5.0);
    color += albedo * skyIrr * INV_PI;
    color += reflIrr * fresnel * (1.0 - smoothstep(0.16, 0.72, rough));
    color += frame.canopyLight.rgb * vec3f(0.07, 0.10, 0.05) * albedo * (1.0 - skyVisible);
  }

  color = apply_fog(color, dist, -vWorld, frame);
  let mot = compute_motion(frame, posCoast, posCoast);

  textureStore(hdrDst, vec2i(px), vec4f(max(color, vec3f(0.0)), dist));
  textureStore(motionDst, vec2i(px), mot);
}
