// Lean Open-Sea surface pipeline (Bucket 0: offshore > 28 m, outside wake circles).
// ZERO discard -> 100% Hardware Early-Z on Apple M4 TBDR (including against landDepth)!
// ZERO rocks, wakes, swash, or analytical swell trig (broad swells come from SeaVertex).
// Uses baked mipmapped procedural Voronoi lace (foamLaceTex, 2 reads, read ONLY where
// whitecap > 0.01) and 1-tap valid-weighted hardware bilinear transport join.
// Sampled textures: 12 (<= 16 WebGPU default limit).
import { Atmosphere, view_ray } from "./view.wgsl";
import { SEA_TILE } from "./spectrum.wgsl";
import { tonemap, tone_adapt } from "./tone.wgsl";
import { equatorial_from_local, catalog_stars } from "./night.wgsl";
import { lightning_bolt } from "./phenomena.wgsl";
import { archipelago_sun } from "./archipelago.wgsl";
import { SeaPoint, tideglow, lamp_on_sea, waking_on_sea, wave_on_sea, wisp_on_sea, lantern_on_sea } from "./sea-magic.wgsl";
import {
  SeaMeshFrame, SeaVertex,
  PATCH_VERTS, ABSORPTION, SCATTERING, SHORE_INLAND_CUTOFF,
  SW_WAVES, SW_CAPILLARIES, SW_FOAM, SW_GLITTER, SW_UPSAMPLE, SW_MAGIC, SW_LACE_TEX, SW_TRI_SPLIT, sw_on,
  VF_INLAND, VF_COAST, VF_ROCK_COLLAR, VF_WAKE, patch_tri_verts,
  sea_footprint, sea_wind_surface, sea_capillaries, sea_foam_cover_tex,
  sea_sun_path, ripple_light, clear_shelf, bed_absorption, shoal_onset,
  sea_field, sea_value_noise, sea_hash22,
  sea_smooth_reflection,
  sea_near_caustics, sea_kelp_seen,
} from "./sea-common.wgsl";

@group(0) @binding(0) var<uniform> atmosphere: Atmosphere;
@group(0) @binding(1) var<uniform> seaFrame: SeaMeshFrame;
@group(0) @binding(2) var<storage, read> vertices: array<SeaVertex>;
@group(0) @binding(3) var<storage, read> vertexFlags: array<u32>;
@group(0) @binding(4) var filtering: sampler;
@group(0) @binding(5) var clampSampler: sampler;
@group(0) @binding(6) var cloudNoise: texture_3d<f32>;
@group(0) @binding(7) var skyTexture: texture_2d<f32>;
@group(0) @binding(8) var starCatalog: texture_2d<f32>;
@group(0) @binding(9) var waves0: texture_2d<f32>;
@group(0) @binding(10) var waves1: texture_2d<f32>;
@group(0) @binding(11) var waves2: texture_2d<f32>;
@group(0) @binding(12) var waves3: texture_2d<f32>;
@group(0) @binding(13) var foamLayer: texture_2d<f32>;
@group(0) @binding(14) var foamLaceTex: texture_2d<f32>;
@group(0) @binding(15) var islandTable: texture_2d<f32>;
@group(0) @binding(16) var envReflTex: texture_2d<f32>;
@group(0) @binding(17) var bedTransTex: texture_2d<f32>;

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) world_pos: vec3f,
  @location(1) swell_data: vec4f,
  @location(2) shore_meta: vec4f,
};

// Fast indexed entry (81 verts/patch) for pure-OPEN patches.
@vertex
fn vs_main(@builtin(vertex_index) v: u32, @builtin(instance_index) inst: u32) -> VsOut {
  let sv = vertices[inst * PATCH_VERTS + v];
  return VsOut(sv.clip_pos, sv.world_disp.xyz, sv.swell_data, sv.shore_meta);
}

// Non-indexed entry (384 verts/patch) for open-water triangles inside mixed coastal patches
// when triSplit is ON (handles !has_wake && !has_rock && !has_coast with zero overdraw).
@vertex
fn vs_main_mixed(@builtin(vertex_index) vid: u32, @builtin(instance_index) inst: u32) -> VsOut {
  let tv = patch_tri_verts(vid);
  let base = inst * PATCH_VERTS;
  let own_i = select(select(tv.x, tv.y, tv.w == 1u), tv.z, tv.w == 2u);
  let sv = vertices[base + own_i];
  let f0 = vertexFlags[base + tv.x];
  let f1 = vertexFlags[base + tv.y];
  let f2 = vertexFlags[base + tv.z];
  let f_or = f0 | f1 | f2;
  let max_off = max(
    max(vertices[base + tv.x].shore_meta.x, vertices[base + tv.y].shore_meta.x),
    vertices[base + tv.z].shore_meta.x,
  );
  let inland_all = max_off < SHORE_INLAND_CUTOFF - sv.shore_meta.y * 0.35 - 0.25;
  let not_open = (f_or & (VF_WAKE | VF_ROCK_COLLAR | VF_COAST | VF_INLAND)) != 0u;
  if (inland_all || not_open || !sw_on(seaFrame.counts.z, SW_TRI_SPLIT)) {
    return VsOut(vec4f(0.0, 0.0, 0.0, 1.0), sv.world_disp.xyz, sv.swell_data, sv.shore_meta);
  }
  return VsOut(sv.clip_pos, sv.world_disp.xyz, sv.swell_data, sv.shore_meta);
}

fn star_path_open(ray: vec3f, night: f32) -> vec3f {
  let calm = 1.0 - smoothstep(3.0, 9.0, length(atmosphere.wind));
  if (calm <= 0.0) { return vec3f(0.0); }
  let pixel = 1.0 / (0.9 * min(atmosphere.resolution.y, 1300.0));
  let rows = floor(-ray.y * atmosphere.resolution.y * 0.45);
  let h = sea_hash22(vec2f(rows, floor(atmosphere.time * 3.0 + rows * 0.13)));
  let tilt = (h.x - 0.5) * (0.004 + 0.06 * -ray.y);
  let c = cos(tilt);
  let s = sin(tilt);
  let mirror = normalize(vec3f(ray.x * c - ray.z * s, -ray.y, ray.x * s + ray.z * c));
  let eq = equatorial_from_local(mirror, atmosphere.celestial.x, atmosphere.celestial.y);
  let airmass = 1.0 / max(mirror.y, 0.02);
  let extinction = exp(-0.28 * (airmass - 1.0)) * smoothstep(0.0, 0.05, mirror.y);
  let stars = catalog_stars(eq, starCatalog, pixel * 2.0, atmosphere.time, airmass, 0.0, 0.0, vec3f(0.0), vec3f(0.0));
  let fresnel = 0.02 + 0.98 * pow(1.0 - min(-ray.y * 1.2, 1.0), 5.0);
  return stars * extinction * fresnel * (0.4 + 2.2 * h.y * h.y) * night * calm * atmosphere.magic.y * 1.5;
}

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4f {
  let uv = in.pos.xy / seaFrame.transport_size.zw;
  let uv_t = in.pos.xy / (seaFrame.transport_size.xy * 2.0);
  let eye = seaFrame.eye_time.xyz;
  let p = in.world_pos;
  let rel = p - eye;
  let distance = max(length(rel), 1e-4);
  let direction = rel / distance;
  let flags = seaFrame.counts.z;

  // Horizon line match (no discard -> clamp gracefully to sky above horizon).
  if (direction.y >= -0.0001) {
    let sky_h = textureSampleLevel(skyTexture, clampSampler, uv, 0.0).rgb;
    let night_h = smoothstep(1.0, 2.0, atmosphere.scene);
    let dither_h = (sea_hash22(floor(uv * atmosphere.resolution)).x - 0.5) / 255.0;
    return vec4f(tonemap(sky_h, tone_adapt(night_h, atmosphere.weather.w), 0.0) + dither_h, 1.0);
  }

  let offshore = max(in.shore_meta.x, 22.0);
  let depth = max(in.shore_meta.z, 2.5);
  let footprint = sea_footprint(
    direction, distance,
    seaFrame.forward_aspect.xyz, seaFrame.right_near.xyz, seaFrame.up_resy.xyz, seaFrame.up_resy.w,
  );
  let near_pixel = max(length(footprint[0]), length(footprint[1]));
  let speed = length(atmosphere.wind);

  // Vertex-interpolated broad swells + per-pixel wind cascades ONLY.
  var sea = sea_wind_surface(
    p.xz, depth, in.swell_data, in.shore_meta.w, footprint, speed, atmosphere.wind * atmosphere.time, 1.0,
    sw_on(flags, SW_WAVES),
    waves0, waves1, waves2, waves3, filtering,
  );
  if (sw_on(flags, SW_CAPILLARIES) && near_pixel < 0.03) {
    sea = sea_capillaries(p.xz, near_pixel, sea, atmosphere.wind, atmosphere.time, waves3, filtering);
  }

  let night = smoothstep(1.0, 2.0, atmosphere.scene);
  let light_sum = mix(atmosphere.sun, atmosphere.moon, night);
  let sunlight_w = light_sum / max(length(light_sum), 0.00001);
  let r45 = vec3f(0.707107, 0.0, 0.707107);
  let f45 = vec3f(-0.707107, 0.0, 0.707107);
  let light = vec3f(dot(sunlight_w, r45), sunlight_w.y, dot(sunlight_w, f45));
  let sun_up = smoothstep(-0.02, 0.04, light.y);
  let direct = atmosphere.light.rgb * clamp(atmosphere.ocean.w, 0.0, 1.0);
  let skylight = atmosphere.ambient.rgb;
  let sun_seen = archipelago_sun(islandTable);

  let grazing = smoothstep(0.002, 0.04, -direction.y) * (0.55 + 0.45 * smoothstep(0.01, 0.09, -direction.y));
  let normal = normalize(vec3f(-sea.slope.x * grazing, 1.0, -sea.slope.y * grazing));
  let view = -direction;
  let elevation = max(-direction.y, 0.005);
  let slope_share = min(sea.variance, 0.003 + 0.00512 * max(speed, 2.0)) * 0.5;
  let facing = min(slope_share / elevation, sqrt(slope_share) * 0.8) * grazing;
  let toward = -direction.xz / max(length(direction.xz), 0.0001);
  let seen_normal = normalize(normal + vec3f(toward.x, 0.0, toward.y) * facing);
  let nv = clamp(dot(seen_normal, view), 0.01, 1.0);
  let fresnel = 0.02 + 0.98 * pow(1.0 - nv, 5.0);

  // ---- 1-tap hardware valid-weighted bilinear reflection join ----
  var reflection = skylight;
  var bed_lit = vec3f(0.0);
  var kelp = 0.0;
  if (sw_on(flags, SW_UPSAMPLE)) {
    let env_s = textureSampleLevel(envReflTex, clampSampler, uv_t, 0.0);
    if (env_s.a > 0.01) {
      let inv_a = 1.0 / env_s.a;
      let env_w = sea_smooth_reflection(envReflTex, clampSampler, uv_t, seaFrame.transport_size.xy, env_s, distance);
      reflection = env_w.rgb / max(env_w.a, 1e-4);
      if (offshore < 55.0) {
        let bed_s = textureSampleLevel(bedTransTex, clampSampler, uv_t, 0.0);
        bed_lit = bed_s.rgb * inv_a;
        kelp = bed_s.a * inv_a;
      }
    } else {
      let uv_b = vec2f(uv_t.x, min(uv_t.y + 1.5 / seaFrame.transport_size.y, 0.999));
      let env_b = textureSampleLevel(envReflTex, clampSampler, uv_b, 0.0);
      reflection = select(textureSampleLevel(skyTexture, clampSampler, uv, 0.0).rgb, env_b.rgb / max(env_b.a, 1e-4), env_b.a > 0.01);
    }
  } else {
    reflection = textureSampleLevel(skyTexture, clampSampler, uv, 0.0).rgb;
  }

  if (offshore < 55.0) {
    let caustic_clear = clamp(atmosphere.ocean.w * 1.4 - 0.4, 0.0, 1.0) * (1.0 - smoothstep(0.4, 0.9, atmosphere.weather.w));
    let luma = vec3f(0.2126, 0.7152, 0.0722);
    bed_lit *= sea_near_caustics(p, direction, normal, depth, distance, light, sea, near_pixel,
      caustic_clear, dot(direct, luma) * sun_up * sun_seen, dot(skylight, luma), flags, waves1, waves2, waves3, filtering);
  }

  // ---- Open-sea whitecap foam: 1-tap early-out + baked mipmapped Voronoi lace ----
  var cover = 0.0;
  var bubbles = 0.0;
  var agitation = 0.0;
  if (sw_on(flags, SW_FOAM) && (speed > 3.5 || atmosphere.ocean.y > 0.0)) {
    let whitecap = textureSampleLevel(foamLayer, filtering, p.xz * (1.0 / SEA_TILE), 0.0).rgb;
    if (whitecap.x > 0.01 || whitecap.y > 0.01) {
      let density = min(whitecap.x * 1.15, 1.0);
      bubbles = whitecap.y * 0.8;
      agitation = whitecap.y * exp(-whitecap.z / 3.0) * 0.5;
      if (density > 0.01) {
        if (sw_on(flags, SW_LACE_TEX)) {
          cover = sea_foam_cover_tex(p.xz, density, atmosphere.time, near_pixel, foamLaceTex, filtering) * 0.95;
        } else {
          let mean = 0.18 * density * density;
          let distant = smoothstep(0.4, 1.2, near_pixel);
          if (near_pixel >= 1.2) {
            cover = mean * 0.95;
          } else {
            let q = p.xz * 1.6 + vec2f(atmosphere.time * 0.01, -atmosphere.time * 0.03);
            let clump = sea_field(q * 0.5 + vec2f(atmosphere.time * 0.02, 0.0), cloudNoise, filtering) * 0.65
              + sea_field(q * 1.9 + 5.0, cloudNoise, filtering) * 0.35;
            let local = clamp(density * (0.1 + 1.9 * clump * clump), 0.0, 1.0);
            let opacity = mix(0.45, 0.92, smoothstep(0.3, 0.95, local));
            cover = mix(local * opacity * smoothstep(0.08, 0.3, local), mean, distant) * 0.95;
          }
        }
      }
    }
  }

  // ---- Deep-water column & inscatter ----
  let ambient_light = direct * sun_up * sun_seen * (0.4 + 0.6 * max(light.y, 0.0)) * 0.3183 + skylight;
  let backscatter = vec3f(0.0025, 0.0032, 0.0030);
  let inscatter_light = ambient_light * 0.33 * backscatter / (ABSORPTION + backscatter);
  var transmitted = inscatter_light;
  if (offshore < 55.0) {
    let refracted = refract(direction, normal, 0.7519);
    let path = min(depth / max(-refracted.y, 0.05), 60.0);
    let column_t = exp(-(bed_absorption(flags) + SCATTERING) * path);
    transmitted = bed_lit * column_t + inscatter_light * (1.0 - column_t);
    if (kelp > 0.005) {
      let kelp_seen = sea_kelp_seen(direct * sun_up * max(normal.y * light.y, 0.0) * 0.3183 + skylight, kelp, flags);
      transmitted = mix(transmitted, kelp_seen.rgb, kelp_seen.a);
    }
    let shoal = shoal_onset(depth, flags) * (1.0 - smoothstep(2.5, 9.0, depth));
    transmitted *= mix(vec3f(1.0), vec3f(0.68, 1.055, 1.1), shoal);
  }
  if (bubbles > 0.01) {
    transmitted = mix(transmitted, ambient_light * exp(-ABSORPTION * (1.2 + depth * 0.5)) * 0.72, bubbles * 0.18);
  }
  if (sea.height > -0.02 && sun_up > 0.01) {
    let backlit = pow(max(dot(-view.xz, light.xz) / max(length(light.xz), 0.001), 0.0), 2.0)
      * smoothstep(-0.02, 0.1, sea.height) * sun_up * (1.0 - smoothstep(0.1, 0.6, light.y));
    if (backlit > 0.001) {
      let steep = smoothstep(0.08, 0.35, length(sea.slope));
      transmitted += vec3f(0.06, 0.42, 0.34) * direct * sun_seen * backlit * (0.03 + 0.09 * steep);
    }
  }

  var color = mix(transmitted, reflection, fresnel * (1.0 - kelp * 0.6));

  // ---- Sun / Moon GGX Glitter ----
  if (sw_on(flags, SW_GLITTER)) {
    let sun_disc = direct * sun_up * (1.0 - night * 0.2) * sun_seen;
    if (max(sun_disc.r, max(sun_disc.g, sun_disc.b)) > 0.00001) {
      let ripples = ripple_light(flags) && night < 0.5;
      let glitter = sea_sun_path(p.xz, view, light, normal, sea.variance, near_pixel,
        atmosphere.time, ripples, cloudNoise, filtering);
      color += sun_disc * glitter * 0.9 * (1.0 - cover);
    }
  }

  // ---- Foam lighting ----
  if (cover > 0.001) {
    let face = mix(max(light.y, 0.0), max(dot(normal, light), 0.0), 0.68);
    let exposed = clamp(0.65 + 0.22 * agitation + 0.13 * cover, 0.0, 1.0);
    let foam_light = (direct * sun_up * sun_seen * face * 0.3183 + skylight) * exposed;
    let thin = cover * (1.0 - cover) * 4.0;
    color = mix(color, vec3f(0.9, 0.93, 0.95) * foam_light, cover);
    color += ambient_light * vec3f(0.05, 0.2, 0.18) * thin * 0.12;
  }

  // ---- Night bioluminescence & awakened magic ----
  if (sw_on(flags, SW_MAGIC)) {
    if (night > 0.01 && agitation > 0.01) {
      let bloom = smoothstep(0.25, 0.7, sea_value_noise(p.xz * 0.018 + vec2f(atmosphere.time * 0.003, 3.7)));
      let glow = agitation * bloom * night;
      let body = glow * (0.1 + 0.9 * cover) + glow * bubbles * 0.3;
      color += vec3f(0.05, 0.42, 0.95) * (body * 0.16);
    }
    if (MAGIC_AWAKE && (any(atmosphere.magic.xzw > vec3f(0.0)) || atmosphere.waking.z > 0.0 || atmosphere.wakingWave.z + atmosphere.wakingTint.w > 0.0 || atmosphere.wisp.w > 0.0 || atmosphere.lantern.w > 0.0)) {
      let d_i = p.xz - vec2f(58.0, 70.0);
      let r_i = max(length(d_i), 1.0);
      let m_approx = vec4f(offshore, d_i / r_i, atan2(d_i.y, d_i.x) * 62.0);
      let point = SeaPoint(p, m_approx, direction, normal, 0.0, 0.0, sea.height, vec3f(cover, bubbles, agitation), 99.0, 0.0, near_pixel, depth, fresnel);
      let day_luma = dot(ambient_light, vec3f(0.2126, 0.7152, 0.0722));
      if (atmosphere.magic.x > 0.0) {
        color += tideglow(point, atmosphere.magic.x, night, atmosphere.time, atmosphere.rain, day_luma);
      }
      if (atmosphere.magic.z > 0.0 && atmosphere.lamp.y > 0.0) {
        color += lamp_on_sea(point, atmosphere.lamp, atmosphere.magic.z, night);
      }
      let sky_day = clamp(dot(skylight, vec3f(0.2126, 0.7152, 0.0722)) * 2.5, 0.0, 1.0);
      if (atmosphere.waking.z > 0.0) { color += waking_on_sea(point, atmosphere.waking, atmosphere.wakingLight, atmosphere.time, sky_day); }
      if (atmosphere.wakingWave.z + atmosphere.wakingTint.w > 0.0) {
        color += wave_on_sea(point, vec3f(atmosphere.waking.x, atmosphere.wakingLight.w, atmosphere.waking.y), atmosphere.wakingWave, atmosphere.wakingTint, atmosphere.time, sky_day);
      }
      if (atmosphere.wisp.w > 0.0) { color += wisp_on_sea(point, atmosphere.wisp, atmosphere.wispColour.rgb); }
      if (atmosphere.lantern.w > 0.0) { color += lantern_on_sea(point, atmosphere.lantern, night); }
    }
  }

  // ---- Aerial perspective (skip skyTexture read close to camera!) ----
  let air = 1.0 - exp(-distance * 0.00008);
  if (air > 0.005) {
    let sky = textureSampleLevel(skyTexture, clampSampler, uv, 0.0).rgb;
    color = mix(color, sky, air);
  }

  // ---- Night star path & lightning reflection (only when active) ----
  if ((MAGIC_AWAKE && atmosphere.magic.y > 0.0 && night > 0.01) || atmosphere.bolt.w > 0.0) {
    let ray_w = view_ray(uv, atmosphere.resolution, atmosphere.pointer, atmosphere.flight.w, atmosphere.pitch);
    if (MAGIC_AWAKE && atmosphere.magic.y > 0.0 && night > 0.01 && ray_w.y <= -0.001) {
      color += star_path_open(ray_w, night);
    }
    if (atmosphere.bolt.w > 0.0 && ray_w.y < 0.0) {
      let foot = normalize(vec3f(atmosphere.bolt.x, 0.0, atmosphere.bolt.z));
      let brightness = atmosphere.bolt.w * 60.0 * max(atmosphere.light.w, 0.6);
      let pixel_ang = 1.0 / (0.9 * min(atmosphere.resolution.y, 1300.0));
      let mirror_b = vec3f(ray_w.x, -ray_w.y, ray_w.z);
      let rows = sea_hash22(vec2f(floor(-ray_w.y * atmosphere.resolution.y * 0.6), 7.0)).x;
      color += lightning_bolt(mirror_b, foot, atmosphere.bolt.y, atmosphere.optics.w, pixel_ang * 5.0) * brightness
        * 0.03 * (0.25 + rows * rows * 1.5);
    }
  }

  let dither = (sea_hash22(floor(uv * atmosphere.resolution)).x - 0.5) / 255.0;
  let local = 1.0 - smoothstep(-0.18, 0.0, direction.y);
  return vec4f(tonemap(color, tone_adapt(night, atmosphere.weather.w), local) + dither, 1.0);
}
