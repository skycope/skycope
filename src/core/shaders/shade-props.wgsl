// Shading pass for the landmarks (MAT_PROPS = 6): the triangle's corners
// from the static list (src/core/props.js), then place-kit.js's materials
// (limewash, rubble, corrugated iron, timber, rust, bark, soil, glass,
// leaves, lichen, netting) with the kit's weathering (rain runs, salt, rust
// weep), their feet grounded (groundingAO), lit as the ground is lit and
// receiving the sun's shadow. Noise is the tiling 3D field, octaves fading
// to their mean below two pixels, as the kit's pOctave.
import {
  FrameUniforms, MAT_PROPS,
  SHADE_SUN, SHADE_SKY_SH, SHADE_LEAF_TRANS, SHADE_CONTACT, SHADE_NORMALS, SHADE_PBR_IBL,
  SHADE_WOOD_BARK, SHADE_WOOD_LIGHT,
  oct_decode
} from "./common.wgsl";
import {
  INV_PI, calc_barycentrics, eval_pbr_ibl, sample_shadow_hook,
  direct_specular, apply_fog, compute_motion, coast_to_world_dir, bounce_light, magic_light
} from "./shade-common.wgsl";
import { d_hash3, d_noise3, d_noise_fade3, perturb_normal_grad } from "./surface-common.wgsl";
import { PropVertex, PROP_VIS_TAG, PROP_TRI_MASK, prop_pos } from "./props-common.wgsl";

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var visTex: texture_2d<u32>;
@group(0) @binding(2) var<storage, read> tileLists: array<u32>;
@group(0) @binding(3) var<storage, read> vertices: array<PropVertex>;
@group(0) @binding(4) var<storage, read> indices: array<u32>;
@group(0) @binding(5) var shadowTex: texture_depth_2d_array;
@group(0) @binding(6) var shadowSampler: sampler_comparison;
@group(0) @binding(7) var hdrDst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(8) var motionDst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(9) var groundColorTex: texture_2d<f32>;
@group(0) @binding(10) var groundMipSampler: sampler;
// rgba16float: ground height, landmark contact, albedo luma, sandy.
@group(0) @binding(11) var groundField: texture_2d<f32>;
@group(0) @binding(12) var surfaceVolume: texture_3d<f32>;
@group(0) @binding(13) var barkVolTex: texture_3d<f32>;
@group(0) @binding(14) var tilingSampler: sampler;
@group(0) @binding(15) var volMipSampler: sampler;

// Bounced light (shade-common.wgsl bounce_light).
@group(0) @binding(30) var bounceVolume: texture_3d<f32>;
@group(0) @binding(31) var bounceSampler: sampler;

const M_LIMEWASH: u32 = 0u;
const M_RUBBLE: u32 = 1u;
const M_IRON: u32 = 2u;
const M_TIMBER: u32 = 3u;
const M_RUST: u32 = 4u;
const M_BARK: u32 = 5u;
const M_SOIL: u32 = 6u;
const M_GLOW: u32 = 7u;
const M_FOLIAGE: u32 = 8u;
const M_LICHEN: u32 = 9u;
const M_NET: u32 = 10u;

// The kit's pNoise3 (place-kit.js NOISE_GLSL): value noise on pHash3.
fn p_noise3(p: vec3f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(d_hash3(i), d_hash3(i + vec3f(1.0, 0.0, 0.0)), u.x), mix(d_hash3(i + vec3f(0.0, 1.0, 0.0)), d_hash3(i + vec3f(1.0, 1.0, 0.0)), u.x), u.y),
    mix(mix(d_hash3(i + vec3f(0.0, 0.0, 1.0)), d_hash3(i + vec3f(1.0, 0.0, 1.0)), u.x), mix(d_hash3(i + vec3f(0.0, 1.0, 1.0)), d_hash3(i + vec3f(1.0, 1.0, 1.0)), u.x), u.y),
    u.z,
  );
}

// pOctave: one octave, its mean once finer than ~2 pixels.
fn oct(p: vec3f, k: f32, px: f32) -> f32 {
  let fade = smoothstep(0.2, 0.5, px * k);
  if (fade >= 1.0) {
    return 0.5;
  }
  return mix(p_noise3(p * k), 0.5, fade);
}

fn luma(c: vec3f) -> f32 {
  return dot(c, vec3f(0.3, 0.59, 0.11));
}

fn saturation(c: vec3f) -> f32 {
  let top = max(c.r, max(c.g, c.b));
  return (top - min(c.r, min(c.g, c.b))) / max(top, 1e-3);
}

// WEATHER_GLSL placeWeathering: rain runs, sea salt low on the seaward
// faces, rust weeping below iron fixtures.
fn weathering(albedoIn: vec3f, p: vec3f, n: vec3f, px: f32, above: f32, bright: f32, weep: f32) -> vec3f {
  var albedo = albedoIn;
  let vertical = 1.0 - abs(n.y);
  if (vertical < 0.05) {
    return albedo;
  }
  let runs = oct(vec3f(p.x * 3.0, p.y * 0.22, p.z * 3.0), 1.0, px * 3.0);
  albedo *= 1.0 - vertical * smoothstep(0.55, 0.85, runs) * mix(0.08, 0.2, bright);
  let seaDir = normalize(p.xz - vec2f(58.0, 70.0) + 1e-4);
  let seaSide = smoothstep(-0.05, 0.6, dot(n.xz, seaDir)) * vertical;
  if (seaSide > 0.01 && above < 1.6) {
    let salt = seaSide * (1.0 - smoothstep(0.3, 1.6, above)) * (0.55 + 0.45 * oct(p, 2.7, px));
    albedo = mix(albedo, vec3f(luma(albedo)) * vec3f(0.98, 0.99, 1.0) + 0.035, salt * 0.5);
  }
  if (weep > 0.01) {
    let streak = smoothstep(0.52, 0.82, oct(vec3f(p.x * 11.0, p.y * 0.3, p.z * 11.0), 1.0, px * 11.0));
    albedo = mix(albedo, albedo * vec3f(0.7, 0.5, 0.33), weep * streak * vertical * 0.75);
  }
  return albedo;
}

@compute @workgroup_size(8, 8)
fn cs_shade_props(
  @builtin(workgroup_id) wgid: vec3u,
  @builtin(local_invocation_id) lid: vec3u,
) {
  let dims = textureDimensions(visTex);
  let tilesX = (dims.x + 7u) / 8u;
  let tilesY = (dims.y + 7u) / 8u;
  let packedTile = tileLists[MAT_PROPS * tilesX * tilesY + wgid.x];
  let px = vec2u((packedTile & 0xFFFFu) * 8u + lid.x, (packedTile >> 16u) * 8u + lid.y);
  if (px.x >= dims.x || px.y >= dims.y) {
    return;
  }
  let vis = textureLoad(visTex, vec2i(px), 0).r;
  if ((vis & PROP_VIS_TAG) != PROP_VIS_TAG) {
    return;
  }
  let tri = vis & PROP_TRI_MASK;
  let v0 = vertices[indices[tri * 3u]];
  let v1 = vertices[indices[tri * 3u + 1u]];
  let v2 = vertices[indices[tri * 3u + 2u]];
  let p0 = prop_pos(v0);
  let p1 = prop_pos(v1);
  let p2 = prop_pos(v2);
  let br = calc_barycentrics(frame.viewProj * vec4f(p0, 1.0), frame.viewProj * vec4f(p1, 1.0), frame.viewProj * vec4f(p2, 1.0), px, frame.viewport);
  let b = br.bary;
  let pos = p0 * b.x + p1 * b.y + p2 * b.z;
  let dPdx = p0 * br.dbdx.x + p1 * br.dbdx.y + p2 * br.dbdx.z;
  let dPdy = p0 * br.dbdy.x + p1 * br.dbdy.y + p2 * br.dbdy.z;
  let foot = abs(dPdx) + abs(dPdy);
  let pxm = max(foot.x, max(foot.y, foot.z));

  let c0 = unpack4x8unorm(v0.colour);
  let mat = u32(round(c0.a * 255.0));
  let s0 = c0.rgb;
  let s1 = unpack4x8unorm(v1.colour).rgb;
  let s2 = unpack4x8unorm(v2.colour).rgb;
  let sq = s0 * b.x + s1 * b.y + s2 * b.z;
  var albedo = sq * sq;
  let e = unpack4x8unorm(v0.extra) * b.x + unpack4x8unorm(v1.extra) * b.y + unpack4x8unorm(v2.extra) * b.z;
  let weep = e.x;
  let canopyShade = e.y;
  // GROUNDING_FETCH_GLSL: height above the ground under this point.
  let gField = textureSampleLevel(groundField, groundMipSampler, (pos.xz - frame.groundRect.xy) * frame.groundRect.zw, 0.0);
  let above = pos.y - gField.r;
  var nCoast = normalize(oct_decode(v0.normOct) * b.x + oct_decode(v1.normOct) * b.y + oct_decode(v2.normOct) * b.z);

  let toEye = frame.eyeCoast.xyz - pos;
  let dist = max(length(toEye), 0.001);
  let vWorld = coast_to_world_dir(toEye / dist);
  let twoSided = mat == M_FOLIAGE || mat == M_LICHEN || mat == M_NET;
  if (twoSided && dot(coast_to_world_dir(nCoast), vWorld) < 0.0) {
    nCoast = -nCoast;
  }
  let n = nCoast;
  let vertical = 1.0 - abs(n.y);
  let shadeFlags = frame.switches.y;

  var rough = 0.9;
  var translucent = false;
  switch (mat) {
    case 0u: { // limewash
      rough = 0.86;
      let bright = smoothstep(0.3, 0.6, max(albedo.r, max(albedo.g, albedo.b)));
      let patchy = oct(pos, 0.9, pxm) * 0.6 + oct(pos, 3.1, pxm) * 0.4;
      let grain = oct(pos, 41.0, pxm);
      albedo *= 1.0 - bright * (smoothstep(0.55, 0.8, patchy) * 0.1 + (grain - 0.5) * 0.06);
      if (bright > 0.01) {
        let drift = oct(pos * vec3f(0.35, 0.18, 0.35), 1.0, pxm);
        albedo *= mix(vec3f(1.0), mix(vec3f(0.9, 0.92, 0.95), vec3f(1.02, 0.97, 0.88), drift), bright);
        let flake = smoothstep(0.74, 0.8, patchy + (grain - 0.5) * 0.3);
        albedo = mix(albedo, vec3f(0.46, 0.43, 0.38), flake * 0.55 * bright);
        albedo *= mix(1.0, 0.9, bright);
      }
      let sat = saturation(albedo);
      albedo = mix(albedo, vec3f(luma(albedo)) * vec3f(1.04, 1.0, 0.95), sat * 0.32);
      albedo *= 1.0 - smoothstep(0.45, 0.85, patchy) * 0.2 * sat;
      albedo = weathering(albedo, pos, n, pxm, above, bright, weep);
      let damp = (1.0 - smoothstep(0.05, 0.5 + patchy * 0.4, above)) * vertical;
      albedo = mix(albedo, albedo * vec3f(0.58, 0.62, 0.48), damp * 0.6);
    }
    case 2u: { // iron
      rough = 0.62;
      let galv = 1.0 - smoothstep(0.15, 0.35, saturation(albedo));
      let blotch = oct(pos, 1.4, pxm) * 0.6 + oct(pos, 4.3, pxm) * 0.4;
      let across = select(vec3f(0.0, 1.0, 0.0), normalize(cross(vec3f(0.0, 1.0, 0.0), n) + 1e-4), n.y > 0.3);
      let phase = dot(pos, across) * 82.7;
      let ribFade = 1.0 - smoothstep(0.3, 0.6, pxm * 13.0);
      let trough = smoothstep(0.2, 1.0, -sin(phase)) * ribFade;
      albedo = mix(albedo, vec3f(luma(albedo)) * vec3f(1.06, 0.98, 0.92), (1.0 - galv) * 0.25);
      albedo *= 0.85 + blotch * 0.3;
      albedo = mix(albedo, vec3f(0.42, 0.43, 0.42), galv * smoothstep(0.6, 0.8, blotch) * 0.4);
      let runs = oct(vec3f(pos.x * 6.0, pos.y * 0.5, pos.z * 6.0), 1.0, pxm * 6.0);
      let rustK = clamp(smoothstep(0.55, 0.85, runs) * (0.4 + trough * 0.6) + smoothstep(0.72, 0.85, blotch) * 0.6, 0.0, 1.0);
      albedo = mix(albedo, vec3f(0.19, 0.085, 0.04) * (0.8 + blotch * 0.4), rustK * mix(0.55, 0.35, galv));
      albedo = weathering(albedo, pos, n, pxm, above, 0.0, weep);
      rough = mix(rough, 0.5, galv);
      if ((shadeFlags & SHADE_NORMALS) != 0u && ribFade > 0.0) {
        nCoast = normalize(nCoast + across * cos(phase) * 0.55 * ribFade);
      }
    }
    case 3u: { // timber
      rough = 0.9;
      let stretch = select(vec3f(9.0, 0.7, 9.0), vec3f(9.0, 1.0, 0.6), abs(n.y) > 0.7);
      let grain = oct(pos * stretch, 6.0, pxm * 6.0 * 9.0);
      let checks = smoothstep(0.82, 0.9, oct(pos * stretch, 14.0, pxm * 14.0 * 9.0));
      let blotch = oct(pos, 1.3, pxm) * 0.6 + oct(pos, 4.0, pxm) * 0.4;
      let painted = smoothstep(0.18, 0.4, saturation(albedo));
      albedo *= 0.82 + grain * mix(0.36, 0.12, painted) - checks * 0.3 + (blotch - 0.5) * 0.2;
      albedo = mix(albedo, vec3f(luma(albedo)) * vec3f(1.05, 1.0, 0.94), painted * 0.3);
      let flake = smoothstep(0.7, 0.76, blotch + (grain - 0.5) * 0.2) * painted;
      albedo = mix(albedo, vec3f(0.2, 0.18, 0.16) * (0.8 + grain * 0.4), flake * 0.8);
      let dryWood = (1.0 - painted) * smoothstep(0.15, 0.6, pos.y + (blotch - 0.5) * 0.3);
      albedo = mix(albedo, vec3f(0.36, 0.35, 0.32) * (0.72 + grain * 0.4 + (blotch - 0.5) * 0.3), dryWood * 0.75);
      let y = pos.y + (blotch - 0.5) * 0.3;
      let marine = (1.0 - smoothstep(0.35, 0.9, y)) * (1.0 - painted);
      if (marine > 0.01) {
        albedo = mix(albedo, albedo * vec3f(0.8, 0.82, 0.74), marine);
        let weed = smoothstep(0.45, 0.7, blotch) * (1.0 - smoothstep(0.0, 0.5, y)) * marine;
        albedo = mix(albedo, vec3f(0.07, 0.11, 0.03), weed * 0.85);
        let mussels = smoothstep(0.6, 0.72, oct(pos, 9.0, pxm)) * (1.0 - smoothstep(0.05, 0.35, y)) * marine;
        albedo = mix(albedo, vec3f(0.02, 0.02, 0.025), mussels * 0.9);
      }
      albedo = weathering(albedo, pos, n, pxm, above, 0.3, weep);
    }
    case 4u: { // rust
      rough = 0.92;
      let coarse = oct(pos, 1.7, pxm) * 0.55 + oct(pos, 5.3, pxm) * 0.45;
      let fine = oct(pos, 23.0, pxm);
      let pits = smoothstep(0.66, 0.74, oct(pos, 47.0, pxm));
      albedo *= 0.7 + coarse * 0.45 + (fine - 0.5) * 0.3 - pits * 0.25;
      let bloom = smoothstep(0.6, 0.72, oct(pos, 3.1, pxm) + (fine - 0.5) * 0.2);
      let warm = step(albedo.b * 1.4, albedo.r);
      albedo = mix(albedo, vec3f(0.24, 0.1, 0.035), bloom * 0.45 * warm);
      albedo = weathering(albedo, pos, n, pxm, above, 0.0, weep);
    }
    case 5u: { // bark
      rough = 0.93;
      if ((shadeFlags & SHADE_WOOD_BARK) != 0u) {
        // Milkwood bark (photos 26-30): weathered grey-brown, finely furrowed,
        // thin broken dull-olive moss on upper faces and hollows with bark showing
        // through, and small soft-edged pale grey & mustard lichen spots denser on one side.
        let vLuma = luma(albedo);
        let wornHint = smoothstep(0.14, 0.23, vLuma) * smoothstep(0.42, 0.72, n.y);
        let twigMask = clamp(smoothstep(0.052, 0.082, vLuma) + (1.0 - smoothstep(1.8, 3.2, above)), 0.0, 1.0);
        let barkP = vec3f(pos.x, pos.y, -pos.z);
        let barkPx = dist / max(frame.viewport.y * 0.9, 1.0);
        let volDim = f32(textureDimensions(barkVolTex).x);
        let lod = max(log2(max(barkPx * volDim, 1.0)), 0.0);
        let barkBroad = d_noise3(surfaceVolume, tilingSampler, barkP * vec3f(3.2, 1.3, 3.2) + 9.0);
        let warp = vec3f((barkBroad - 0.5) * 0.04, (barkBroad - 0.5) * 0.02, (barkBroad - 0.5) * 0.04);
        let barkQ = barkP * vec3f(1.85, 0.72, 1.85) + warp;
        let bv = textureSampleLevel(barkVolTex, volMipSampler, barkQ, lod);
        let furrowFine = d_noise_fade3(surfaceVolume, tilingSampler, barkP * vec3f(22.0, 4.2, 22.0) + 13.0, smoothstep(0.2, 0.5, barkPx * 22.0));
        let plates = saturate(bv.r * 0.78 + furrowFine * 0.28);
        let crack = saturate(bv.g * 0.72 + smoothstep(0.58, 0.22, furrowFine) * 0.42);
        let fissure = clamp(0.38 + (plates - crack) * 0.26, 0.0, 1.0);
        albedo *= 0.68 + plates * 0.46;
        albedo = mix(albedo, albedo * vec3f(0.46, 0.43, 0.39), crack * 0.72);
        let avg = dot(albedo, vec3f(0.33));
        albedo = mix(albedo, vec3f(avg) * vec3f(1.03, 1.01, 0.97), 0.18 + plates * 0.24);

        var moss = 0.0;
        if (twigMask > 0.01) {
          let nearRoot = 1.0 - smoothstep(0.15, 1.35, above);
          let mossPatch = d_noise3(surfaceVolume, tilingSampler, barkP * vec3f(2.8, 1.6, 2.8) + 3.0);
          let mossFine = d_noise_fade3(surfaceVolume, tilingSampler, barkP * vec3f(16.0, 11.0, 16.0) + 29.0, smoothstep(0.2, 0.5, barkPx * 16.0));
          let mossBreak = smoothstep(0.38, 0.74, mossPatch * 0.54 + mossFine * 0.46);
          let mossUp = smoothstep(0.36, 0.82, n.y + (barkBroad - 0.5) * 0.36);
          let mossHollow = crack * smoothstep(-0.05, 0.48, n.y) * (0.40 + 0.55 * nearRoot);
          moss = max(mossUp * 0.88, mossHollow * 0.75) * mossBreak * (0.55 + crack * 0.55) * (1.0 - wornHint * 0.92) * twigMask;
          let mossCol = mix(vec3f(0.052, 0.064, 0.028), vec3f(0.088, 0.102, 0.040), mossFine * 0.6 + plates * 0.4) * (0.76 + fissure * 0.42);
          albedo = mix(albedo, mossCol, clamp(moss, 0.0, 1.0) * 0.62);

          let lichenSide = smoothstep(-0.35, 0.75, dot(n.xz, vec2f(-0.72, 0.69)));
          let colony = smoothstep(0.20, 0.74, 1.0 - mossPatch) * (0.22 + 0.78 * lichenSide);
          if (colony > 0.04) {
            let spotGrey = mossFine * 0.68 + furrowFine * 0.32;
            let greyLichen = smoothstep(0.54, 0.77, spotGrey) * colony * (1.0 - moss * 0.70) * (1.0 - crack * 0.70) * (1.0 - wornHint * 0.85) * twigMask;
            albedo = mix(albedo, vec3f(0.24, 0.245, 0.22) * (0.84 + fissure * 0.30), greyLichen * 0.54);

            let spotMustard = d_noise_fade3(surfaceVolume, tilingSampler, barkP * vec3f(21.0, 16.0, 21.0) + 43.0, smoothstep(0.2, 0.5, barkPx * 21.0));
            let mustardLichen = smoothstep(0.62, 0.82, spotMustard) * colony * (1.0 - moss * 0.80) * (1.0 - crack * 0.70) * (1.0 - wornHint * 0.85) * twigMask;
            albedo = mix(albedo, vec3f(0.24, 0.19, 0.062) * (0.84 + fissure * 0.28), mustardLichen * 0.50);
          }
        }

        if ((shadeFlags & SHADE_NORMALS) != 0u) {
          let gradCoast = vec3f((bv.b - 0.5) * 0.26, 0.0, -(bv.a - 0.5) * 0.26);
          nCoast = perturb_normal_grad(nCoast, gradCoast, 3.4 * (1.0 - moss * 0.16));
        }
      } else {
        let coarse = oct(pos, 1.7, pxm) * 0.55 + oct(pos, 5.3, pxm) * 0.45;
        let fine = oct(pos, 23.0, pxm);
        let ridge = 1.0 - abs(oct(vec3f(pos.x * 7.0, pos.y * 1.6, pos.z * 7.0), 1.0, pxm * 7.0) * 2.0 - 1.0);
        albedo *= 0.62 + coarse * 0.5 + (fine - 0.5) * 0.3 + ridge * 0.22;
        let crust = smoothstep(0.62, 0.7, oct(pos, 6.1, pxm) + (fine - 0.5) * 0.15);
        albedo = mix(albedo, vec3f(0.42, 0.44, 0.38), crust * 0.3);
      }
    }
    case 6u: { // soil
      // The ground it was dug from (the baked ground map), trodden gritty.
      rough = 0.97;
      let gUv = (pos.xz - frame.terrainRect.xy) * frame.terrainRect.zw;
      let gc = textureSampleLevel(groundColorTex, groundMipSampler, gUv, 2.0).rgb;
      let grit = oct(pos, 37.0, pxm) * 0.5 + oct(pos, 9.0, pxm) * 0.5;
      let stones = smoothstep(0.7, 0.78, oct(pos, 13.0, pxm));
      albedo = gc * gc * albedo * (0.86 + grit * 0.22);
      albedo = mix(albedo, vec3f(0.2, 0.19, 0.17), stones * 0.5);
    }
    case 1u: { // rubble
      // Granite blocks in the rocks' own colouring (live's ROCK_COLOUR_GLSL,
      // as the places' rubble wears it): weathering tone, warm iron stain,
      // rain runs and patina darkening the steep faces. Same four octaves
      // as the brief stand-in it replaces (setting 23: the cottage's footing
      // was pale cool grey where live's is dark and warm).
      rough = 0.92;
      let up = max(n.y, 0.0);
      let tone = oct(pos, 1.9, pxm);
      let fine = oct(pos, 13.0, pxm);
      albedo *= 0.66 + tone * 0.6 + (fine - 0.5) * 0.24;
      albedo *= mix(vec3f(0.93, 0.96, 1.02), vec3f(1.1, 1.0, 0.86), smoothstep(0.3, 0.75, fine));
      albedo = mix(albedo, albedo * vec3f(1.3, 0.98, 0.72), smoothstep(0.55, 0.8, tone) * 0.45);
      let runs = smoothstep(0.42, 0.78, oct(pos * vec3f(1.0, 0.08, 1.0), 3.4, pxm)) * (1.0 - smoothstep(0.25, 0.75, up));
      albedo = mix(albedo, albedo * vec3f(0.48, 0.47, 0.45), runs * 0.75);
      albedo *= mix(0.72, 1.0, smoothstep(0.0, 0.5, up + tone * 0.3));
      let lichen = smoothstep(0.66, 0.74, oct(pos, 3.7, pxm)) * smoothstep(0.2, 0.8, n.y + 0.4);
      albedo = mix(albedo, vec3f(0.36, 0.36, 0.3), lichen * 0.45);
    }
    case 7u: { // glow
      // Unlit glass by day (the lamps wake with the lighthouse's gift).
      albedo = vec3f(0.025, 0.028, 0.03);
      rough = 0.12;
    }
    case 8u: { // foliage
      rough = 0.55;
      translucent = true;
    }
    case 9u: { // lichen
      rough = 0.9;
      translucent = true;
    }
    default: {
      rough = 0.8;
    }
  }

  // GROUNDING_SURFACE_GLSL: sand drifted against the foot, dust above it,
  // the foot in the ground's shade, pale ground's bounce on the sides.
  let grounded = mat <= M_BARK;
  var groundingAO = 1.0;
  var groundingBounce = 1.0;
  if (grounded && above < 0.45 + 0.2) {
    let gFine = oct(pos, 9.0, pxm);
    let gBroad = p_noise3(pos * vec3f(1.6, 0.7, 1.6) + 3.0);
    let gAlbedo = mix(vec3f(1.347, 0.935, 0.623), vec3f(1.126, 0.992, 0.714), gField.a) * gField.b;
    let gTop = 0.005 + 0.09 * gBroad * gBroad + (gFine - 0.5) * 0.05;
    let gDrift = (1.0 - smoothstep(gTop - 0.025, gTop + 0.006, above)) * 0.85;
    let gDust = (1.0 - smoothstep(0.0, 0.22 + 0.2 * gBroad, above)) * 0.3;
    albedo = mix(albedo, mix(albedo, gAlbedo, 0.6), gDust);
    albedo = mix(albedo, gAlbedo * (0.7 + 0.35 * gFine), gDrift);
    rough = mix(rough, 0.95, gDrift);
    if ((shadeFlags & SHADE_CONTACT) != 0u) {
      groundingAO = mix(1.0, mix(0.5, 1.0, smoothstep(0.0, 0.45, above)), 1.0 - 0.8 * max(n.y, 0.0));
      groundingAO = mix(groundingAO, max(groundingAO, 0.85), gDrift);
    }
  }
  if (grounded) {
    groundingBounce = 1.0 + (clamp(gField.b / 0.2, 0.4, 3.0) - 1.0) * 0.6 * (0.5 - 0.5 * n.y);
  }

  let nWorld = normalize(coast_to_world_dir(nCoast));
  let lWorld = frame.sunDir.xyz;
  let sh = sample_shadow_hook(shadowTex, shadowSampler, frame, pos, nCoast, canopyShade);
  let night = frame.sunColor.w;
  let skyVisible = 1.0 - canopyShade * (1.0 - 0.85 * night);
  let sunIrr = select(vec3f(0.0), frame.sunColor.rgb * sh, (shadeFlags & SHADE_SUN) != 0u);

  var directDiff = vec3f(0.0);
  var directSpec = vec3f(0.0);
  var indirectDiff = vec3f(0.0);
  var indirectSpec = vec3f(0.0);
  if ((shadeFlags & SHADE_SUN) != 0u) {
    let ndl = max(dot(nWorld, lWorld), 0.0);
    directDiff = albedo * INV_PI * sunIrr * ndl;
    directSpec = vec3f(direct_specular(nWorld, vWorld, lWorld, rough)) * sunIrr * ndl;
    if (translucent && (shadeFlags & SHADE_LEAF_TRANS) != 0u) {
      let behind = clamp(-dot(nWorld, lWorld), 0.0, 1.0);
      let forward = pow(clamp(-dot(vWorld, lWorld), 0.0, 1.0), 6.0);
      let transmit = min(albedo * vec3f(1.05, 1.27, 0.48), vec3f(0.42)) * 0.8;
      directDiff += sunIrr * transmit * INV_PI * behind * (0.72 + forward * 0.88);
    }
  }
  if ((shadeFlags & SHADE_SKY_SH) != 0u) {
    let ibl = eval_pbr_ibl(albedo, nWorld, vWorld, rough, frame.skySH, (shadeFlags & SHADE_PBR_IBL) != 0u, false);
    indirectDiff = ibl.diff;
    indirectSpec = ibl.spec;
  }

  var skyLit = skyVisible;
  var undersideK = groundingBounce;
  var bounceFill = frame.canopyLight.rgb * vec3f(0.07, 0.10, 0.05) * (1.0 - skyVisible);
  if ((shadeFlags & SHADE_WOOD_LIGHT) != 0u && mat == M_BARK) {
    let upH = 0.5 + 0.5 * nWorld.y;
    let roofGlow = vec3f(0.095, 0.145, 0.055) + vec3f(0.032, 0.052, 0.072);
    let floorBounce = vec3f(0.115, 0.078, 0.055);
    bounceFill = frame.canopyLight.rgb * mix(floorBounce, roofGlow, upH) * (0.24 + 0.76 * (1.0 - skyVisible));
  } else if ((shadeFlags & SHADE_WOOD_LIGHT) != 0u && mat == M_FOLIAGE) {
    // Glowing roof leaves seen from under the milkwood dome (photos 29-30).
    let under = clamp(0.5 - 0.5 * nWorld.y, 0.0, 1.0);
    bounceFill = frame.canopyLight.rgb * vec3f(0.13, 0.21, 0.045) * (0.30 + 0.70 * under) * (0.35 + 0.65 * canopyShade);
  }
  if (frame.bounce.w > 0.0) {
    let bl = bounce_light(bounceVolume, bounceSampler, frame, pos, max(above, 0.0), nWorld, 0.4);
    skyLit = mix(skyLit, max(bl.sky, 0.5 * skyLit), frame.bounce.w); // the volume sees the real cover; half the tuned canopy term is the floor
    undersideK = mix(undersideK, 1.0, frame.bounce.w);
    bounceFill += (bl.fill * INV_PI * groundingAO - bounceFill) * frame.bounce.w; // the real surroundings replace the made-up fill
  }
  indirectDiff *= groundingAO * undersideK * skyLit;
  indirectSpec *= groundingAO * skyLit * skyLit;
  if ((shadeFlags & SHADE_SKY_SH) != 0u) {
    indirectDiff = max(indirectDiff + bounceFill * albedo, vec3f(0.0));
  }

  var color = directDiff + directSpec + indirectDiff + indirectSpec;
  if (frame.magic.on.x > 0.0) {
    color += magic_light(frame.magic, vec3f(pos.x, pos.y, -pos.z), nWorld, vWorld, albedo, rough, dist, false, false, 0.85);
    // Lamp glass lit from inside: the home lantern's own globe, the rest with the lighthouse.
    if (mat == 7u) {
      let toHome = vec3f(pos.x, pos.y, -pos.z) - frame.magic.home.xyz;
      let facing = 0.45 + 0.55 * clamp(dot(nWorld, vWorld), 0.0, 1.0);
      color += select(frame.magic.glass.rgb, vec3f(1.0, 0.55, 0.2) * frame.magic.home.w, dot(toHome, toHome) < 0.16) * facing;
    }
  }
  color = apply_fog(color, dist, -vWorld, frame);
  textureStore(hdrDst, vec2i(px), vec4f(max(color, vec3f(0.0)), dist));
  textureStore(motionDst, vec2i(px), compute_motion(frame, pos, pos));
}
