// Quarter-resolution sea transport pass (ceil(W/2) x ceil(H/2), 2 x rgba16float + r8unorm + depth32float).
// Uses vertex-interpolated broad swells + wind cascades, skips behind-land pixels via
// optional landDepthTex, and evaluates soft boulder reflections + shadows at 1/4 res
// (4x fewer pixels than full-res) while keeping sharp waterline lapping/sunk full-rate.
import { Atmosphere } from "./view.wgsl";
import { cascade_size } from "./spectrum.wgsl";
import { lut_uv, overcast_sky } from "./skyview.wgsl";
import { archipelago_sun, archipelago_radiance } from "./archipelago.wgsl";
import { rock_slots, RockHits, ROCK_SUPPORT } from "./rocks.wgsl";
import {
  SeaMeshFrame, SeaVertex, Sea,
  PATCH_VERTS, ABSORPTION, SCATTERING,
  SHORE_TRANSPORT_CUTOFF, SHORE_LAND_REFL_MIN, SHORE_LAND_REFL_MAX,
  SW_WAVES, SW_ROCKS, SW_ROCK_TRANSPORT, SW_LAND_CULL, ripple_light, clear_shelf, bed_absorption, beach_light, sw_on, patch_tri_verts,
  shore_metrics, seabed_depth, sea_footprint, sea_wind_surface,
  sea_mirror_lobe, sea_rock_transport_traces, sea_rock_radiance, sea_field, sea_hash22,
  sea_caustics, sea_near_bed,
} from "./sea-common.wgsl";

@group(0) @binding(0) var<uniform> atmosphere: Atmosphere;
@group(0) @binding(1) var<uniform> seaFrame: SeaMeshFrame;
@group(0) @binding(2) var<storage, read> vertices: array<SeaVertex>;
@group(0) @binding(4) var filtering: sampler;
@group(0) @binding(5) var cloudNoise: texture_3d<f32>;
@group(0) @binding(6) var skyTexture: texture_2d<f32>;
@group(0) @binding(7) var waves0: texture_2d<f32>;
@group(0) @binding(8) var waves1: texture_2d<f32>;
@group(0) @binding(9) var waves2: texture_2d<f32>;
@group(0) @binding(10) var waves3: texture_2d<f32>;
@group(0) @binding(11) var skyTable: texture_2d<f32>;
@group(0) @binding(12) var landField: texture_2d<f32>;
@group(0) @binding(13) var islandTable: texture_2d<f32>;
@group(0) @binding(14) var shoreRocks: texture_2d<f32>;
@group(0) @binding(15) var shoreGrid: texture_2d<u32>;
@group(0) @binding(16) var landDepthTex: texture_depth_2d;

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) world_pos: vec3f,
  @location(1) swell_data: vec4f,
  @location(2) shore_meta: vec4f,
};

struct TransportOut {
  @location(0) env_refl: vec4f,
  @location(1) bed_trans: vec4f,
  @location(2) rock_shadow: f32,
};

@vertex
fn vs_main(@builtin(vertex_index) vid: u32, @builtin(instance_index) inst: u32) -> VsOut {
  let tv = patch_tri_verts(vid);
  let base = inst * PATCH_VERTS;
  let own_i = select(select(tv.x, tv.y, tv.w == 1u), tv.z, tv.w == 2u);
  let sv = vertices[base + own_i];
  let max_off = max(
    max(vertices[base + tv.x].shore_meta.x, vertices[base + tv.y].shore_meta.x),
    vertices[base + tv.z].shore_meta.x,
  );
  // Collapse wholly-inland or land-occluded triangles to zero area (100% watertight).
  if (max_off < SHORE_TRANSPORT_CUTOFF - sv.shore_meta.y * 0.35 - 0.25) {
    return VsOut(vec4f(0.0, 0.0, 0.0, 1.0), sv.world_disp.xyz, sv.swell_data, sv.shore_meta);
  }
  return VsOut(sv.clip_pos, sv.world_disp.xyz, sv.swell_data, sv.shore_meta);
}

const LAND_ORIGIN: vec2f = vec2f(-42.0, -30.0);
const LAND_SPAN: f32 = 200.0;
const LAND_TEXELS: f32 = 256.0;
const LAND_COARSE: f32 = 32.0;
const LAND_TOP: f32 = 23.0;
const SAND_TINT: vec3f = vec3f(1.171, 0.975, 0.74);
const KELP_BED_MEAN: f32 = 0.3;
const KELP_STRAND_MEAN: f32 = 0.3;
const LEAF_TINT: vec3f = vec3f(0.56, 1.21, 0.31);

fn land_sample(q: vec2f) -> vec4f {
  let uv = clamp((q - LAND_ORIGIN) / LAND_SPAN, vec2f(0.5 / LAND_TEXELS), vec2f(1.0 - 0.5 / LAND_TEXELS));
  return textureSampleLevel(landField, filtering, uv, 0.0);
}

fn land_reflection(p: vec3f, dir: vec3f, sigma: f32, light: vec3f, sun: vec3f, skylight: vec3f) -> vec4f {
  let centre = vec2f(58.0, 70.0);
  let flat_len = max(length(dir.xz), 1e-4);
  let flat = dir.xz / flat_len;
  let to_centre = centre - p.xz;
  let along = dot(to_centre, flat);
  let miss = length(to_centre - flat * along);
  if (miss > 90.0) { return vec4f(0.0); }
  let half_chord = sqrt(max(90.0 * 90.0 - miss * miss, 0.0));
  let t_enter = max((along - half_chord) / flat_len, 0.05);
  let t_exit = min(min((along + half_chord) / flat_len, (LAND_TOP - p.y) / max(dir.y, 1e-4)), 220.0);
  if (t_enter >= t_exit) { return vec4f(0.0); }
  var t = t_enter;
  var previous = t;
  // The closest pass over the land in lobe widths, and where: a ray that misses
  // takes its cover and its colour there, so the skyline's edge is as soft as
  // the lobe and not a step per texel (the far grid: far-sea-grid.md).
  var near = 1e9;
  var near_t = t_enter;
  var hit = false;
  var last_gap = 0.0;
  var risen = false;
  for (var i = 0; i < 16; i++) {
    if (t > t_exit) { break; }
    let q = p + dir * t;
    let cuv = (q.xz - LAND_ORIGIN) / LAND_SPAN;
    if (any(cuv < vec2f(0.0)) || any(cuv >= vec2f(1.0))) { break; }
    let cell = floor(cuv * LAND_COARSE);
    let coarse = textureLoad(landField, vec2i(cell), 3).r;
    if (q.y > coarse + 0.3) {
      let lo = LAND_ORIGIN + cell * (LAND_SPAN / LAND_COARSE);
      let bound = select(lo, lo + LAND_SPAN / LAND_COARSE, dir.xz > vec2f(0.0));
      let exits = select((bound - q.xz) / dir.xz, vec2f(1e9), abs(dir.xz) < vec2f(1e-5));
      let wide = 0.12 + t * sigma;
      if (q.y - coarse < wide) {
        let top = land_sample(q.xz).r;
        let ratio = (q.y - top) / wide;
        if (top > 0.0 && ratio < near) { near = ratio; near_t = t; }
      }
      let clear = textureLoad(landField, vec2i(cuv * LAND_TEXELS), 0).a - 0.6;
      previous = t;
      last_gap = q.y - coarse;
      risen = true;
      t += max(max(min(exits.x, exits.y), 0.0) + 0.05, clear / flat_len);
      continue;
    }
    let s = land_sample(q.xz);
    let gap = q.y - s.r;
    if (gap < 0.0 && !risen) {
      previous = t;
      t += max(0.4, t * 0.08);
      continue;
    }
    if (gap < 0.0) {
      let mid = mix(previous, t, clamp(last_gap / max(last_gap - gap, 1e-4), 0.0, 1.0));
      let m = p + dir * mid;
      let mid_gap = m.y - land_sample(m.xz).r;
      t = select(mix(mid, t, clamp(mid_gap / max(mid_gap - gap, 1e-4), 0.0, 1.0)),
        mix(previous, mid, clamp(last_gap / max(last_gap - mid_gap, 1e-4), 0.0, 1.0)), mid_gap < 0.0);
      hit = true;
      break;
    }
    last_gap = gap;
    risen = true;
    let ratio = gap / (0.12 + t * sigma);
    if (s.r > 0.0 && ratio < near) { near = ratio; near_t = t; }
    previous = t;
    t += max(clamp(max(gap * 0.8, t * 0.08), 0.4, 6.0), (s.a - 0.6) / flat_len);
  }
  var cover = 0.0;
  if (hit) {
    cover = 1.0;
  } else {
    cover = 1.0 - smoothstep(0.0, 1.0, near);
    if (cover <= 0.0) { return vec4f(0.0); }
    t = near_t;
  }
  let q = p + dir * t;
  let here = land_sample(q.xz);
  if (here.r < -0.5) { return vec4f(0.0); }
  let e = 0.9;
  let hx = land_sample(q.xz + vec2f(e, 0.0)).r - here.r;
  let hz = land_sample(q.xz + vec2f(0.0, e)).r - here.r;
  let normal = normalize(vec3f(-hx, e, -hz));
  let albedo = mix(SAND_TINT, LEAF_TINT, here.g) * here.b;
  let leafy = smoothstep(0.4, 0.8, here.g);
  let wrap = mix(max(dot(normal, light), 0.0), clamp((dot(normal, light) + 0.3) / 1.3, 0.0, 1.0) * 0.75, leafy);
  var radiance = albedo * (sun * wrap * 0.3183 + skylight * (0.55 + 0.45 * normal.y));
  let air = 1.0 - exp(-t * 0.0028);
  radiance = mix(radiance, skylight * 1.1, air * 0.5);
  return vec4f(radiance, cover);
}

// Stones about a metre or two across, clustered by `broad` (the field at
// p * 0.083, which barely moves over a stone and so is shared by neighbours).
fn reef_ridge(p: vec2f, broad: f32, fine: f32) -> f32 {
  return broad * 0.32 + sea_field(p * 0.72 + 5.9, cloudNoise, filtering) * 0.58 + fine * 0.1;
}

// Bed at the refracted bed point (photos 03, 41, 20): rgb albedo, a = the
// share of direct sun the bed's own relief lets in. `width`: metres one
// transport texel covers; detail under it fades to its mean so it cannot
// shimmer as the refracted point wobbles. `sun`: unit xz toward the sun.
fn shelf_floor(p: vec2f, metrics: vec4f, depth: f32, width: f32, sun: vec2f) -> vec4f {
  let mid = sea_field(p * 0.37 + 2.3, cloudNoise, filtering);
  let fine = sea_field(p * 1.9 - 4.1, cloudNoise, filtering);
  let broad = sea_field(p * 0.083 + 7.0, cloudNoise, filtering);
  let ridge = reef_ridge(p, broad, fine);
  // Stones: rims hard in the shallows, softer with depth and texel size.
  // Water between the eye and the bed blurs edges more the deeper they lie.
  let rim = 0.012 + depth * 0.02 + min(width, 2.0) * 0.05;
  let floor_at = 0.6;
  let stone = smoothstep(floor_at - rim, floor_at + rim, ridge) * smoothstep(0.12, 0.7, depth);
  // Height above the stone's foot, rounded; one step toward the sun gives
  // its lit and shaded flanks and the shadow it throws on the sand behind.
  let reach = 0.22;
  let h = sqrt(clamp((ridge - floor_at) / 0.09, 0.0, 1.0));
  var sun_share = 1.0;
  // Fades out as a texel grows wider than the step: it cannot show flanks.
  let relief = 1.0 - smoothstep(reach * 0.5, reach, width);
  if (ridge > floor_at - 0.1 && depth > 0.12 && relief > 0.0) {
    let toward = reef_ridge(p + sun * reach, broad, fine);
    let h_sun = sqrt(clamp((toward - floor_at) / 0.09, 0.0, 1.0));
    let facing = clamp(0.85 + 3.5 * (h - h_sun), 0.1, 2.0);
    let thrown = smoothstep(floor_at - rim, floor_at + rim, toward) * smoothstep(0.12, 0.7, depth) * (1.0 - stone);
    sun_share = mix(1.0, mix(1.0 - 0.7 * thrown, facing, stone), relief);
  }
  // Weed in ragged beds (fine noise eats their edges), not one smear.
  let weed = smoothstep(0.64 - rim * 1.5, 0.64 + rim * 1.5, mid * 0.6 + fine * 0.4)
    * smoothstep(0.7, 2.2, depth) * (1.0 - stone);

  // Sand: ripple patches at two headings and spacings, smooth flats between,
  // none in the scour round a stone's foot, where coarse grit lies darker.
  let scour = smoothstep(floor_at - 0.09, floor_at - rim, ridge) * smoothstep(0.12, 0.7, depth) * (1.0 - stone);
  var ripple = 0.0;
  let ripple_fade = (1.0 - smoothstep(0.025, 0.07, width)) * (1.0 - scour);
  if (ripple_fade > 0.0) {
    let bend = sea_field(p * 0.9 + 11.0, cloudNoise, filtering);
    let along = 0.5 + 0.5 * sin(metrics.x * 30.0 + metrics.w * 2.1 + bend * 17.0 + fine * 6.0);
    let slant = 0.5 + 0.5 * sin(dot(p, vec2f(19.0, 31.0)) + bend * 13.0 + mid * 9.0);
    let which = smoothstep(0.35, 0.65, mid * 0.8 + fine * 0.4 - 0.1);
    let zone = smoothstep(0.38, 0.62, bend * 0.65 + fine * 0.35);
    ripple = (mix(along * along * along, slant * slant * slant, which) - 0.31) * zone * ripple_fade;
  }
  // Shells and pebbles: one per jittered 0.4 m cell at most, sparse in patches.
  var grit = 0.0;
  if (width < 0.04) {
    let cell = floor(p * 2.5);
    let r = sea_hash22(cell);
    let spot = length(fract(p * 2.5) - 0.2 - r * 0.6) / (0.05 + 0.08 * r.y);
    let keep = step(1.0 - 0.18 * fine - 0.25 * scour, r.x);
    grit = keep * (1.0 - smoothstep(0.6, 1.0, spot)) * (1.0 - smoothstep(0.02, 0.04, width)) * (r.y * 2.0 - 0.8);
  }
  // At the waterline the bed is the beach's own sand, wet: darker and more
  // saturated than dry (material-palette sand, linear, raised to 1.35 x 0.9;
  // the bright bed here drew a pale band, paler than the dry beach). Out on
  // the shelf the sorted pale quartz turns turquoise under clear water.
  let sand = mix(vec3f(0.456, 0.356, 0.245), vec3f(0.54, 0.51, 0.43), smoothstep(0.3, 2.5, depth))
    * (0.9 + 0.2 * mid + 0.3 * ripple - 0.12 * scour) * (1.0 + 0.35 * grit);
  // Granite under water: ochre where it rises toward the light, kelp-brown
  // on the flanks and foot.
  let ochre = vec3f(0.38, 0.26, 0.11) * (0.8 + 0.4 * fine);
  let kelp = vec3f(0.075, 0.06, 0.03) * (0.8 + 0.4 * mid);
  let granite = mix(kelp, ochre, (0.3 + 0.7 * h) * (0.6 + 0.4 * fine));
  let olive = vec3f(0.05, 0.065, 0.03) * (0.7 + 0.6 * fine);
  return vec4f(mix(mix(sand, granite, stone), olive, weed), sun_share);
}

fn seabed(p: vec2f, metrics: vec4f, offshore: f32, time: f32) -> vec3f {
  let along = metrics.w;
  let ripple_warp = sea_field(p * 0.35, cloudNoise, filtering) * 3.0;
  let ripples = 0.5 + 0.5 * sin(metrics.x * 5.5 + ripple_warp + along * (9.0 / 62.0));
  var sand = mix(vec3f(0.45, 0.4, 0.29), vec3f(0.57, 0.51, 0.38), sea_field(p * 0.9, cloudNoise, filtering));
  sand *= 0.82 + ripples * 0.22;
  var colour = sand;
  var reef = 0.0;
  if (offshore > 3.0) {
    reef = smoothstep(0.6, 0.68, sea_field(p * 0.09 + 7.0, cloudNoise, filtering) * 0.62
        + sea_field(p * 0.37, cloudNoise, filtering) * 0.28
        + sea_field(p * 1.6, cloudNoise, filtering) * 0.1)
      * smoothstep(3.0, 10.0, offshore);
    if (offshore > 5.0 && offshore < 45.0) {
      let grass = smoothstep(0.55, 0.66, sea_field(p * 0.16 - 3.0, cloudNoise, filtering))
        * smoothstep(5.0, 12.0, offshore) * (1.0 - smoothstep(30.0, 45.0, offshore));
      if (grass > 0.0) {
        let blades = 0.6 + 0.4 * sea_field(p * vec2f(6.0, 1.3) + time * vec2f(0.15, 0.0), cloudNoise, filtering);
        colour = mix(sand, vec3f(0.05, 0.1, 0.03) * blades, grass);
      }
    }
    if (reef > 0.0) {
      let rock = mix(vec3f(0.07, 0.075, 0.055), vec3f(0.2, 0.19, 0.12), sea_field(p * 2.1, cloudNoise, filtering));
      colour = mix(colour, rock, reef);
    }
  }
  let cell = floor(p * 2.0);
  let spot = sea_hash22(cell);
  let round_spot = 1.0 - smoothstep(0.08, 0.2, length(fract(p * 2.0) - 0.3 - spot * 0.4));
  colour *= 1.0 - round_spot * select(0.0, 0.25, spot.x > 0.93) * (1.0 - reef);
  return colour;
}

// `width`: the ground one texel covers (m, its long side). Strands and then whole
// beds fade to their mean as they fall under it; sampled raw, far kelp is dark
// dashes under the horizon that flicker as the waves move.
fn kelp_canopy(p: vec2f, offshore: f32, time: f32, width: f32) -> f32 {
  let band = smoothstep(14.0, 20.0, offshore) * (1.0 - smoothstep(38.0, 55.0, offshore));
  if (band <= 0.0) { return 0.0; }
  let beds = mix(smoothstep(0.52, 0.64, sea_field(p * 0.045 + 31.0, cloudNoise, filtering)), KELP_BED_MEAN, smoothstep(4.0, 14.0, width));
  if (beds <= 0.0) { return 0.0; }
  let far = smoothstep(0.25, 1.2, width);
  if (far >= 1.0) { return band * beds * KELP_STRAND_MEAN; }
  let sway = sin(time * 0.35 + p.x * 0.05) * 0.6;
  let strands = sea_field(vec2f(p.x * 0.9 + sway, p.y * 0.25) + 11.0, cloudNoise, filtering) * 0.65
    + sea_field(p * 1.7 + sway, cloudNoise, filtering) * 0.35;
  return band * beds * mix(smoothstep(0.52, 0.7, strands), KELP_STRAND_MEAN, far);
}

fn seabed_shadows(p: vec2f, metrics: vec4f, time: f32, width: f32) -> f32 {
  let offshore = max(0.0, metrics.x);
  let kelp = kelp_canopy(p + vec2f(1.5, 0.8), offshore, time, width);
  let t = time * 0.05;
  let centre = vec2f(58.0, 70.0) + vec2f(cos(t), sin(t)) * (78.0 + 6.0 * sin(t * 3.1));
  let school = 1.0 - smoothstep(2.0, 6.0, length(p - centre));
  if (school <= 0.0) { return 1.0 - kelp * 0.6; }
  let heading = vec2f(-sin(t), cos(t));
  let side = vec2f(heading.y, -heading.x);
  let q = vec2f(dot(p, heading), dot(p, side)) * vec2f(1.6, 3.2) + vec2f(time * 0.8, 0.0);
  let jitter = sea_hash22(floor(q)) - 0.5;
  let body = length((fract(q) - 0.5 - jitter * 0.4) * vec2f(1.0, 2.4));
  let fish = (1.0 - smoothstep(0.12, 0.2, body)) * step(0.45, sea_hash22(floor(q) + 3.0).x) * school;
  return (1.0 - kelp * 0.6) * (1.0 - fish * 0.5);
}

@fragment
fn fs_main(in: VsOut) -> TransportOut {
  let eye = seaFrame.eye_time.xyz;
  let p = in.world_pos;
  let rel = p - eye;
  let distance = max(length(rel), 1e-4);
  let direction = rel / distance;
  if (direction.y >= -0.0001) { discard; }

  let signed_off = in.shore_meta.x;
  if (signed_off < SHORE_TRANSPORT_CUTOFF) { discard; }

  let flags = seaFrame.counts.z;
  // Skip 1/4-res transport pixel whenever all 4 covered full-res landDepth pixels
  // are strictly closer (larger in Reversed-Z) than this sea surface!
  if (sw_on(flags, SW_LAND_CULL)) {
    let ld_dim = textureDimensions(landDepthTex);
    if (ld_dim.x > 1u) {
      let max_px = vec2i(ld_dim) - vec2i(1);
      let base_px = vec2i(in.pos.xy) * 2;
      let d00 = textureLoad(landDepthTex, min(base_px, max_px), 0);
      let d10 = textureLoad(landDepthTex, min(base_px + vec2i(1, 0), max_px), 0);
      let d01 = textureLoad(landDepthTex, min(base_px + vec2i(0, 1), max_px), 0);
      let d11 = textureLoad(landDepthTex, min(base_px + vec2i(1, 1), max_px), 0);
      if (in.pos.z < min(min(d00, d10), min(d01, d11))) { discard; }
    }
  }

  let forward_c = seaFrame.forward_aspect.xyz;
  let right_c = seaFrame.right_near.xyz;
  let up_c = seaFrame.up_resy.xyz;
  let res_y = seaFrame.up_resy.w;
  let footprint = sea_footprint(direction, distance, forward_c, right_c, up_c, res_y);
  let pixel = max(length(footprint[0]), length(footprint[1]));

  let speed = length(atmosphere.wind);
  let depth = max(in.shore_meta.z, 0.0);
  // Waves are filtered for this pass's own texels (about 2.8 shown pixels at half the
  // pixels): finer ones alias into a grid in the far reflections (far-sea-grid.md).
  let texel_scale = res_y / max(seaFrame.transport_size.y, 1.0);
  let sea = sea_wind_surface(
    p.xz, depth, in.swell_data, in.shore_meta.w, footprint, speed, atmosphere.wind * atmosphere.time, texel_scale,
    sw_on(seaFrame.counts.z, SW_WAVES),
    waves0, waves1, waves2, waves3, filtering,
  );

  let night = smoothstep(1.0, 2.0, atmosphere.scene);
  let light_sum = mix(atmosphere.sun, atmosphere.moon, night);
  let sunlight_w = light_sum / max(length(light_sum), 0.00001);
  let r45 = vec3f(0.707107, 0.0, 0.707107);
  let f45 = vec3f(-0.707107, 0.0, 0.707107);
  let light = vec3f(dot(sunlight_w, r45), sunlight_w.y, dot(sunlight_w, f45));
  let sun_up = smoothstep(-0.02, 0.04, light.y);
  let direct = atmosphere.light.rgb * clamp(atmosphere.ocean.w, 0.0, 1.0);
  let skylight = atmosphere.ambient.rgb;
  let exposure = atmosphere.light.w;
  let overcast = atmosphere.weather.w;
  let rain = atmosphere.rain;

  let grazing = smoothstep(0.002, 0.04, -direction.y) * (0.55 + 0.45 * smoothstep(0.01, 0.09, -direction.y));
  let normal = normalize(vec3f(-sea.slope.x * grazing, 1.0, -sea.slope.y * grazing));
  let view = -direction;
  let elevation = max(-direction.y, 0.005);
  let slope_share = min(sea.variance, 0.003 + 0.00512 * max(speed, 2.0)) * 0.5;
  let facing = min(slope_share / elevation, sqrt(slope_share) * 0.8) * grazing;
  let toward = -direction.xz / max(length(direction.xz), 0.0001);
  let seen_normal = normalize(normal + vec3f(toward.x, 0.0, toward.y) * facing);
  let nv = clamp(dot(seen_normal, view), 0.01, 1.0);
  let reflected = reflect(direction, seen_normal);
  let fresnel = 0.02 + 0.98 * pow(1.0 - nv, 5.0);

  // ---- Sky & Cloud Reflection (integrate-dec16 rim match, clamped ABOVE horizon) ----
  let inv_aspect = 1.0 / max(seaFrame.forward_aspect.w, 1e-4);
  let reflected_depth = dot(reflected, forward_c);
  let lean = seaFrame.lean_jitter.xy;
  let reflected_uv = vec2f(
    0.5 + (dot(reflected, right_c) * 0.9 / max(reflected_depth, 0.01) - lean.x) * inv_aspect,
    0.5 - dot(reflected, up_c) * 0.9 / max(reflected_depth, 0.01) + lean.y,
  );
  let on_screen = reflected_depth > 0.0 && all(reflected_uv > vec2f(0.0)) && all(reflected_uv < vec2f(1.0));
  let edge = min(min(reflected_uv.x, reflected_uv.y), min(1.0 - reflected_uv.x, 1.0 - reflected_uv.y));
  let seen = select(0.0, smoothstep(0.0, 0.08, edge), on_screen);

  var reflection = vec3f(0.0);
  if (seen < 1.0) {
    let world = normalize(vec3f(0.707107 * (reflected.x - reflected.z), max(reflected.y, 0.01), 0.707107 * (reflected.x + reflected.z)));
    let table = textureSampleLevel(skyTable, filtering, lut_uv(world), 0.0).rgb * exposure
      + vec3f(0.004, 0.007, 0.014) * night;
    let clear = overcast_sky(table, overcast, rain);
    let grey = dot(clear, vec3f(0.2126, 0.7152, 0.0722));
    reflection = mix(clear, vec3f(grey) * vec3f(0.95, 0.98, 1.02), overcast * 0.5);
    if (reflected_depth > 0.05) {
      // Exact match to merged ocean.wgsl:347-358 rim-ratio off-screen sky match.
      let rim = clamp(reflected_uv, vec2f(0.04, 0.02), vec2f(0.96, 0.98));
      let soft = vec2f(0.03, 0.012);
      let drawn = (textureSampleLevel(skyTexture, filtering, rim + soft * vec2f(0.0, 1.0), 0.0).rgb
        + textureSampleLevel(skyTexture, filtering, rim + soft * vec2f(1.0, -0.6), 0.0).rgb
        + textureSampleLevel(skyTexture, filtering, rim - soft * vec2f(1.0, 0.6), 0.0).rgb) * 0.33333;
      let at_rim = normalize(forward_c * 0.9 + right_c * ((rim.x - 0.5) / inv_aspect + lean.x) + up_c * (0.5 - rim.y + lean.y));
      let rim_world = normalize(vec3f(0.707107 * (at_rim.x - at_rim.z), max(at_rim.y, 0.01), 0.707107 * (at_rim.x + at_rim.z)));
      let rim_table = overcast_sky(textureSampleLevel(skyTable, filtering, lut_uv(rim_world), 0.0).rgb * exposure
        + vec3f(0.004, 0.007, 0.014) * night, overcast, rain);
      reflection *= clamp(drawn / max(rim_table, vec3f(1e-5)), vec3f(0.3), vec3f(1.6));
    }
  }
  if (seen > 0.0) {
    let spread = 0.008 + sqrt(max(sea.variance, 0.0)) * 0.12 + 0.012 * (1.0 - smoothstep(0.004, 0.04, pixel));
    let blur = vec2f(spread * inv_aspect, spread * 2.2);
    let lo = vec2f(0.001);
    let hi = vec2f(0.999);
    let blurred = (textureSampleLevel(skyTexture, filtering, clamp(reflected_uv + blur * vec2f(0.0, -0.75), lo, hi), 0.0).rgb
      + textureSampleLevel(skyTexture, filtering, clamp(reflected_uv + blur * vec2f(0.65, 0.375), lo, hi), 0.0).rgb
      + textureSampleLevel(skyTexture, filtering, clamp(reflected_uv + blur * vec2f(-0.65, 0.375), lo, hi), 0.0).rgb) * 0.33333;
    reflection = mix(reflection, blurred, seen);
  }
  {
    let low = 1.0 - smoothstep(0.0, 0.2, reflected.y);
    let lum = dot(reflection, vec3f(0.2126, 0.7152, 0.0722));
    let cap = dot(skylight, vec3f(0.2126, 0.7152, 0.0722)) * 1.6 + 1e-5;
    let squeezed = select(1.0, (cap + (lum - cap) * 0.35) / max(lum, 1e-5), lum > cap);
    reflection *= mix(1.0, squeezed, low);
  }

  // A low sky fills a broad band of near-horizontal facets. Sample the
  // actual horizon colour before island, land and boulder occlusion.
  if (ripple_light(seaFrame.counts.z) && light.y < 0.32 && night < 0.5) {
    let dusk = (1.0 - smoothstep(0.06, 0.32, light.y)) * (1.0 - overcast) * (1.0 - night);
    let sky_ray = normalize(vec3f(0.707107 * (reflected.x - reflected.z), 0.042,
      0.707107 * (reflected.x + reflected.z)));
    let gold = textureSampleLevel(skyTable, filtering, lut_uv(sky_ray), 0.0).rgb * exposure;
    let sheet = 1.0 - smoothstep(0.03, 0.33, abs(reflected.y));
    reflection = mix(reflection, gold, dusk * sheet * 0.68);
  }

  let lobe = sea_mirror_lobe(sea.variance, res_y);
  let islands = archipelago_radiance(p, reflected, islandTable, lobe, light, direct * sun_up, skylight, reflection);
  reflection = mix(reflection, islands.rgb, islands.a);

  let mirror = normalize(vec3f(reflected.x, max(reflected.y, 0.002), reflected.z));
  // At a low eye, many ripple faces reflect into the next wave.
  // Clamping all those rays to the same horizon paints solid sand.
  // Fade through the grazing lobe and skip fully masked marches.
  var horizon = 1.0;
  if (beach_light(flags)) {
    let width = clamp(lobe, 0.035, 0.125);
    horizon = mix(smoothstep(-width, width, reflected.y), 1.0, smoothstep(6.0, 16.0, distance));
  }
  if (horizon > 0.0 && atmosphere.ocean.z > 0.5 && mirror.y < 0.6 && fresnel > 0.025 && signed_off < 100.0 && signed_off > SHORE_LAND_REFL_MIN) {
    let land = land_reflection(p, mirror, lobe, light, direct * sun_up, skylight);
    if (land.a > 0.0) {
      let visibility = (1.0 - smoothstep(0.48, 0.6, mirror.y))
        * (1.0 - smoothstep(75.0, 100.0, signed_off))
        * smoothstep(SHORE_LAND_REFL_MIN, SHORE_LAND_REFL_MAX, signed_off);
      reflection = mix(reflection, land.rgb, land.a * horizon * visibility * smoothstep(0.025, 0.045, fresnel));
    }
  }

  // ---- Soft Boulder Reflections & Shadows at 1/4-res (4x fewer pixels than full-res) ----
  var rock_shadow = 0.0;
  if (sw_on(flags, SW_ROCK_TRANSPORT) && sw_on(flags, SW_ROCKS) && signed_off < ROCK_SUPPORT) {
    let slots = rock_slots(p.xz, shoreGrid);
    if (slots.y != 0u) {
      let traced = sea_rock_transport_traces(
        p, light, sun_up, reflected, sqrt(max(sea.variance, 0.0)),
        slots, shoreGrid, shoreRocks,
      );
      if (traced.mirrored.cover > 0.0) {
        reflection = mix(reflection, sea_rock_radiance(traced.mirrored, light, direct * sun_up, skylight), traced.mirrored.cover);
      }
      rock_shadow = traced.shadow;
    }
  }

  // ---- Seabed, Caustics, Seabed Shadows & Kelp ----
  let offshore = max(0.0, signed_off);
  let refracted = refract(direction, normal, 0.7519);
  let down = max(-refracted.y, 0.05);
  let path = min(depth / down, 60.0);
  let absorption = bed_absorption(flags);
  let column = exp(-(absorption + SCATTERING) * path);
  let bed_seen = column.b * exp(-absorption.b * depth * 1.2);
  let time = seaFrame.eye_time.w;

  var bed_lit = vec3f(0.0);
  if (bed_seen > 0.005) {
    let distant_light_seen = archipelago_sun(islandTable);
    let bed = p.xz + refracted.xz * path;
    let bed_metrics = shore_metrics(bed);
    let bed_depth = seabed_depth(max(0.0, bed_metrics.x), bed_metrics.w);
    let sun_down = refract(-light, vec3f(0.0, 1.0, 0.0), 0.7519);
    let light_down = max(-sun_down.y, 0.2);
    var sun_bed = vec3f(0.0);
    // In the clear shallows the water scatters sun into a stone's shadow and
    // the lit sand round it bounces more: it reads as grey sand, not ink.
    let shade = rock_shadow * select(1.0, 0.62, clear_shelf(flags));
    if (sun_up > 0.0 && shade < 0.995) {
      let sharp = clamp(atmosphere.ocean.w * 1.4 - 0.4, 0.0, 1.0) * smoothstep(0.08, 0.4, light.y)
        * (1.0 - smoothstep(0.4, 0.9, overcast)) * smoothstep(0.05, 0.6, bed_depth);
      var focus = vec3f(1.0);
      if (sharp > 0.02) {
        focus = mix(vec3f(1.0), sea_caustics(bed, bed_depth, sun_down, sea, pixel, waves1, waves2, waves3, filtering), sharp * (1.0 - sea_near_bed(distance, flags)));
      }
      sun_bed = direct * sun_up * max(light.y, 0.0) * 0.3183 * exp(-absorption * bed_depth / light_down)
        * focus * distant_light_seen * (1.0 - shade);
    }
    var albedo: vec3f;
    if (clear_shelf(flags)) {
      let sun_xz = light.xz / max(length(light.xz), 1e-4);
      let shelf = shelf_floor(bed, bed_metrics, bed_depth, pixel * texel_scale, sun_xz);
      albedo = shelf.rgb;
      sun_bed *= shelf.a;
    } else {
      albedo = seabed(bed, bed_metrics, offshore, time);
    }
    let bed_light = (sun_bed + skylight * exp(-absorption * bed_depth * 1.2)) * seabed_shadows(bed, bed_metrics, time, pixel * texel_scale);
    bed_lit = albedo * bed_light * smoothstep(0.005, 0.015, bed_seen);
  }
  let kelp = kelp_canopy(p.xz, offshore, time, pixel * texel_scale);

  // Store valid = 1.0 in env_refl.a (cleared 0.0) for 1-tap hardware bilinear join.
  return TransportOut(
    vec4f(reflection, 1.0),
    vec4f(bed_lit, kelp),
    rock_shadow,
  );
}
