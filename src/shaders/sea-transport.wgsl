// Quarter-resolution sea transport pass (ceil(W/2) x ceil(H/2), 2 x rgba16float + depth32float).
// Uses vertex-interpolated broad swells + wind cascades (~35 fewer transcendentals/px).
// Writes premultiplied valid weight 1.0 in envRefl.a (cleared 0.0) so full-res
// shaders perform exact valid-weighted bilinear upsampling in 1 hardware texture read!
// Fixes storm left-third brown tint by clamping rim.y strictly above the horizon.
import { Atmosphere } from "./view.wgsl";
import { cascade_size } from "./spectrum.wgsl";
import { lut_uv, overcast_sky } from "./skyview.wgsl";
import { archipelago_sun, archipelago_radiance } from "./archipelago.wgsl";
import {
  SeaMeshFrame, SeaVertex, Sea,
  PATCH_VERTS, ABSORPTION, SCATTERING,
  SHORE_TRANSPORT_CUTOFF, SHORE_LAND_REFL_MIN, SHORE_LAND_REFL_MAX,
  SW_WAVES, sw_on, patch_tri_verts,
  shore_metrics, seabed_depth, sea_footprint, sea_wind_surface,
  sea_mirror_lobe, sea_field, sea_hash22,
} from "./sea-common.wgsl";

@group(0) @binding(0) var<uniform> atmosphere: Atmosphere;
@group(0) @binding(1) var<uniform> seaFrame: SeaMeshFrame;
@group(0) @binding(2) var<storage, read> vertices: array<SeaVertex>;
@group(0) @binding(3) var filtering: sampler;
@group(0) @binding(4) var cloudNoise: texture_3d<f32>;
@group(0) @binding(5) var skyTexture: texture_2d<f32>;
@group(0) @binding(6) var waves0: texture_2d<f32>;
@group(0) @binding(7) var waves1: texture_2d<f32>;
@group(0) @binding(8) var waves2: texture_2d<f32>;
@group(0) @binding(9) var waves3: texture_2d<f32>;
@group(0) @binding(10) var skyTable: texture_2d<f32>;
@group(0) @binding(11) var landField: texture_2d<f32>;
@group(0) @binding(12) var islandTable: texture_2d<f32>;

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) world_pos: vec3f,
  @location(1) swell_data: vec4f,
  @location(2) shore_meta: vec4f,
};

struct TransportOut {
  @location(0) env_refl: vec4f,
  @location(1) bed_trans: vec4f,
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
  // Collapse triangles wholly inland of transport cutoff to zero area (100% watertight).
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
const SAND_TINT: vec3f = vec3f(1.125, 0.992, 0.714);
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
  var near = 1e9;
  var hit = false;
  var last_gap = 0.0;
  var risen = false;
  let soft_sigma = max(sigma, 0.018);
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
    if (s.r > 0.0) { near = min(near, gap / (0.16 + t * soft_sigma)); }
    previous = t;
    t += max(clamp(max(gap * 0.8, t * 0.08), 0.4, 6.0), (s.a - 0.6) / flat_len);
  }
  var cover = 0.0;
  if (hit) {
    cover = 1.0;
  } else {
    cover = 1.0 - smoothstep(0.0, 1.0, near);
    if (cover <= 0.0) { return vec4f(0.0); }
    t = previous;
  }
  let q = p + dir * t;
  let here = land_sample(q.xz);
  if (here.r < -0.5) { return vec4f(0.0); }
  let beach_feather = smoothstep(-0.02, 0.14 + t * soft_sigma * 0.45, here.r);
  cover *= mix(beach_feather, 1.0, smoothstep(0.25, 0.75, here.g));
  if (cover <= 0.001) { return vec4f(0.0); }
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

fn caustics(bed: vec2f, depth: f32, sun_down: vec3f, sea: Sea, pixel: f32) -> vec3f {
  let entry = bed - sun_down.xz / max(-sun_down.y, 0.2) * depth + vec2f(sea.height * 1.8, (sea.swell - sea.height) * 2.4);
  let turned = mat2x2f(vec2f(0.799, 0.602), vec2f(-0.602, 0.799)) * entry * 1.31 + vec2f(1.7, 3.1);
  let fine_x = pixel * 18.0;
  let fine = exp(-fine_x * fine_x);
  var ripples = 0.0;
  if (fine > 0.002) {
    ripples = (textureSampleLevel(waves3, filtering, entry / cascade_size(3), 0.0).w
      + textureSampleLevel(waves3, filtering, turned / cascade_size(3), 0.0).w) * 0.707 * 12.0 * fine;
  }
  let curvature = ripples
    + textureSampleLevel(waves2, filtering, entry / cascade_size(2), 0.0).w * 5.03
    + textureSampleLevel(waves1, filtering, entry / cascade_size(1), 0.0).w * 1.26
    - sea.swell * 0.16;
  let focus = depth * 0.248 * 1.35 * curvature;
  let x = 1.0 - focus * vec3f(0.986, 1.0, 1.016);
  let blur = 0.2 + depth * 0.03 + pixel * 2.5;
  let irradiance = min(1.0 / sqrt(x * x + blur * blur), vec3f(7.0));
  return irradiance / (1.0 + 0.35 * smoothstep(0.2, 1.2, depth * 0.33 * abs(curvature)));
}

fn kelp_canopy(p: vec2f, offshore: f32, time: f32) -> f32 {
  let band = smoothstep(14.0, 20.0, offshore) * (1.0 - smoothstep(38.0, 55.0, offshore));
  if (band <= 0.0) { return 0.0; }
  let beds = smoothstep(0.52, 0.64, sea_field(p * 0.045 + 31.0, cloudNoise, filtering));
  if (beds <= 0.0) { return 0.0; }
  let sway = sin(time * 0.35 + p.x * 0.05) * 0.6;
  let strands = sea_field(vec2f(p.x * 0.9 + sway, p.y * 0.25) + 11.0, cloudNoise, filtering) * 0.65
    + sea_field(p * 1.7 + sway, cloudNoise, filtering) * 0.35;
  return band * beds * smoothstep(0.52, 0.7, strands);
}

fn seabed_shadows(p: vec2f, metrics: vec4f, time: f32) -> f32 {
  let offshore = max(0.0, metrics.x);
  let kelp = kelp_canopy(p + vec2f(1.5, 0.8), offshore, time);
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

  let forward_c = seaFrame.forward_aspect.xyz;
  let right_c = seaFrame.right_near.xyz;
  let up_c = seaFrame.up_resy.xyz;
  let res_y = seaFrame.up_resy.w;
  let footprint = sea_footprint(direction, distance, forward_c, right_c, up_c, res_y);
  let pixel = max(length(footprint[0]), length(footprint[1]));

  let speed = length(atmosphere.wind);
  let depth = max(in.shore_meta.z, 0.0);
  // filter_scale = 1.15 keeps seabed caustic streak alignment & crisp tree reflections.
  let sea = sea_wind_surface(
    p.xz, depth, in.swell_data, in.shore_meta.w, footprint, speed, 1.15,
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
      // Never sample skyTexture below the horizon (where clouds are not drawn,
      // which caused a warm brown tint on the left third of storm views).
      let horizon_y = 0.5 + lean.y + 0.9 * forward_c.y / max(up_c.y, 0.05);
      let max_rim_y = clamp(horizon_y - 0.03, 0.05, 0.95);
      let rim = vec2f(clamp(reflected_uv.x, 0.04, 0.96), clamp(reflected_uv.y, 0.02, max_rim_y));
      let soft = vec2f(0.03, 0.012);
      let drawn = (textureSampleLevel(skyTexture, filtering, vec2f(rim.x, min(rim.y + soft.y, max_rim_y)), 0.0).rgb
        + textureSampleLevel(skyTexture, filtering, rim + soft * vec2f(1.0, -0.6), 0.0).rgb
        + textureSampleLevel(skyTexture, filtering, rim - soft * vec2f(1.0, 0.6), 0.0).rgb) * 0.33333;
      let at_rim = normalize(forward_c * 0.9 + right_c * ((rim.x - 0.5) / inv_aspect + lean.x) + up_c * (0.5 - rim.y + lean.y));
      let rim_world = normalize(vec3f(0.707107 * (at_rim.x - at_rim.z), max(at_rim.y, 0.01), 0.707107 * (at_rim.x + at_rim.z)));
      let rim_table = overcast_sky(textureSampleLevel(skyTable, filtering, lut_uv(rim_world), 0.0).rgb * exposure
        + vec3f(0.004, 0.007, 0.014) * night, overcast, rain);
      let rgb_ratio = clamp(drawn / max(rim_table, vec3f(1e-5)), vec3f(0.3), vec3f(1.6));
      // Under full overcast/storm, match luminance ratio so cool cloud grey never shifts brown.
      let lum_ratio = clamp(dot(drawn, vec3f(0.2126, 0.7152, 0.0722)) / max(dot(rim_table, vec3f(0.2126, 0.7152, 0.0722)), 1e-5), 0.3, 1.3);
      reflection *= mix(rgb_ratio, vec3f(lum_ratio), smoothstep(0.7, 0.98, overcast));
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

  let lobe = sea_mirror_lobe(sea.variance, res_y);
  let islands = archipelago_radiance(p, reflected, islandTable, lobe, light, direct * sun_up, skylight, reflection);
  reflection = mix(reflection, islands.rgb, islands.a);

  let mirror = normalize(vec3f(reflected.x, max(reflected.y, 0.002), reflected.z));
  if (atmosphere.ocean.z > 0.5 && mirror.y < 0.6 && fresnel > 0.025 && signed_off < 100.0 && signed_off > SHORE_LAND_REFL_MIN) {
    let land = land_reflection(p, mirror, lobe, light, direct * sun_up, skylight);
    if (land.a > 0.0) {
      let visibility = (1.0 - smoothstep(0.48, 0.6, mirror.y))
        * (1.0 - smoothstep(75.0, 100.0, signed_off))
        * smoothstep(SHORE_LAND_REFL_MIN, SHORE_LAND_REFL_MAX, signed_off);
      reflection = mix(reflection, land.rgb, land.a * visibility * smoothstep(0.025, 0.045, fresnel));
    }
  }

  // ---- Seabed, Caustics, Seabed Shadows & Kelp ----
  let offshore = max(0.0, signed_off);
  let refracted = refract(direction, normal, 0.7519);
  let down = max(-refracted.y, 0.05);
  let path = min(depth / down, 60.0);
  let column = exp(-(ABSORPTION + SCATTERING) * path);
  let bed_seen = column.b * exp(-ABSORPTION.b * depth * 1.2);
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
    if (sun_up > 0.0) {
      let sharp = clamp(atmosphere.ocean.w * 1.4 - 0.4, 0.0, 1.0) * smoothstep(0.08, 0.4, light.y)
        * (1.0 - smoothstep(0.4, 0.9, overcast)) * smoothstep(0.05, 0.6, bed_depth);
      var focus = vec3f(1.0);
      if (sharp > 0.02) {
        focus = mix(vec3f(1.0), caustics(bed, bed_depth, sun_down, sea, pixel), sharp);
      }
      sun_bed = direct * sun_up * max(light.y, 0.0) * 0.3183 * exp(-ABSORPTION * bed_depth / light_down)
        * focus * distant_light_seen;
    }
    let bed_light = (sun_bed + skylight * exp(-ABSORPTION * bed_depth * 1.2)) * seabed_shadows(bed, bed_metrics, time);
    bed_lit = seabed(bed, bed_metrics, offshore, time) * bed_light * smoothstep(0.005, 0.015, bed_seen);
  }
  let kelp = kelp_canopy(p.xz, offshore, time);

  // Store valid = 1.0 in env_refl.a (cleared 0.0) for 1-tap hardware bilinear join.
  return TransportOut(
    vec4f(reflection, 1.0),
    vec4f(bed_lit, kelp),
  );
}
