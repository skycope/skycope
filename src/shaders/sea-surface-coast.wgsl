// Lean Coastal sea pipeline (Bucket 1: offshore <= 22 m, NO boulders & NO wakes).
// Eliminates rocks.wgsl and wake.wgsl register pressure from rock-free beach/shelf water.
// Clips wholly-inland sub-patch triangles in vs_main before rasterization, uses
// vertex-interpolated broad swells + 1-2 tap hardware bilinear transport join.
import { Atmosphere, view_ray } from "./view.wgsl";
import { SEA_TILE } from "./spectrum.wgsl";
import { tonemap, tone_adapt } from "./tone.wgsl";
import { equatorial_from_local, catalog_stars } from "./night.wgsl";
import { lightning_bolt } from "./phenomena.wgsl";
import { archipelago_sun } from "./archipelago.wgsl";
import { SeaPoint, tideglow, lamp_on_sea, waking_on_sea, wave_on_sea, wisp_on_sea, lantern_on_sea } from "./sea-magic.wgsl";
import {
  SeaMeshFrame, SeaVertex, Sea,
  PATCH_VERTS, ABSORPTION, SCATTERING, TAU,
  SHORE_INLAND_CUTOFF,
  SW_WAVES, SW_CAPILLARIES, SW_FOAM, SW_GLITTER, SW_UPSAMPLE, SW_MAGIC, sw_on, patch_tri_verts,
  shore_metrics, seabed_depth, set_envelope, breaker_warp,
  sea_footprint, sea_wind_surface, sea_surf_breaker, sea_capillaries,
  sea_ggx, sea_fresnel_glint, sea_glints,
  sea_field, sea_value_noise, sea_hash22,
} from "./sea-common.wgsl";

@group(0) @binding(0) var<uniform> atmosphere: Atmosphere;
@group(0) @binding(1) var<uniform> seaFrame: SeaMeshFrame;
@group(0) @binding(2) var<storage, read> vertices: array<SeaVertex>;
@group(0) @binding(3) var filtering: sampler;
@group(0) @binding(4) var clampSampler: sampler;
@group(0) @binding(5) var cloudNoise: texture_3d<f32>;
@group(0) @binding(6) var skyTexture: texture_2d<f32>;
@group(0) @binding(7) var starCatalog: texture_2d<f32>;
@group(0) @binding(8) var waves0: texture_2d<f32>;
@group(0) @binding(9) var waves1: texture_2d<f32>;
@group(0) @binding(10) var waves2: texture_2d<f32>;
@group(0) @binding(11) var waves3: texture_2d<f32>;
@group(0) @binding(12) var foamLayer: texture_2d<f32>;
@group(0) @binding(13) var islandTable: texture_2d<f32>;
@group(0) @binding(14) var envReflTex: texture_2d<f32>;
@group(0) @binding(15) var bedTransTex: texture_2d<f32>;

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) world_pos: vec3f,
  @location(1) swell_data: vec4f,
  @location(2) shore_meta: vec4f,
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
  // Collapse triangles wholly inland of SHORE_INLAND_CUTOFF to zero area before rasterization!
  if (max_off < SHORE_INLAND_CUTOFF - sv.shore_meta.y * 0.35 - 0.25) {
    return VsOut(vec4f(0.0, 0.0, 0.0, 1.0), sv.world_disp.xyz, sv.swell_data, sv.shore_meta);
  }
  return VsOut(sv.clip_pos, sv.world_disp.xyz, sv.swell_data, sv.shore_meta);
}

fn swash(along: f32, inland: f32, time: f32, swell: vec4f, pixel: f32) -> vec4f {
  let psi = along * swell.x - swell.y * time + swell.z;
  let theta = breaker_warp(psi, 0.65, 0.75).x;
  let s = fract(-theta / TAU);
  let cusps = 1.0 + 0.2 * cos(along * 0.693548 + 0.9 * sin(along * 0.048387));
  let reach = (1.2 + swell.w * 6.0) * set_envelope(along, time) * cusps;
  let u = s / 0.82;
  let rise = pow(min(u, 1.0), 0.65);
  let front = select(-0.6, -0.6 + (reach + 0.6) * sin(3.141593 * rise), u < 1.0);
  let film = 1.0 - smoothstep(front - 0.1 - pixel, front + 0.02 + pixel, inland);
  let edge = smoothstep(front - 0.5, front - 0.02, inland) * film;
  let backwash = smoothstep(0.4, 0.6, rise);
  var foam = film * mix(max(edge * 0.95, 0.6 - 0.25 * rise), 0.5 * (1.0 - min(u, 1.0)) + edge * 0.25, backwash);
  let mark_distance = (inland - reach) / 0.09;
  let mark = exp(-mark_distance * mark_distance) * backwash * max(1.0 - u, 0.0) * 0.7;
  foam = max(foam, mark);
  let y = clamp((inland + 0.6) / (reach + 0.6), 0.0, 1.0);
  let exposed = pow(1.0 - asin(y) / 3.141593, 1.0 / 0.65);
  let period = TAU / max(swell.y, 0.001);
  let age = max(u - exposed + select(0.0, 1.0 / 0.82, u < exposed), 0.0) * 0.82 * period;
  let wet = max(film, exp(-age / 24.0) * (1.0 - smoothstep(reach - 0.12, reach + 0.12, inland)));
  return vec4f(film, foam, wet, max(front - inland, 0.0));
}

fn swash_line(along: f32, inland: f32, s: vec4f, time: f32, pixel: f32) -> f32 {
  if (s.x < 0.01 || s.w > 0.3) { return 0.0; }
  let width = 0.04 + 0.1 * s.y;
  let fine = mix(sea_value_noise(vec2f(along * 37.0, inland * 9.0 - time * 0.8) + 3.0), 0.5, smoothstep(0.01, 0.03, pixel));
  let scallop = sea_value_noise(vec2f(along * 3.1, inland * 1.3 - time * 0.4)) * 0.5
    + sea_value_noise(vec2f(along * 11.0, inland * 5.0) + 7.0) * 0.3 + fine * 0.2;
  let soft = max(pixel * 1.2, 0.006);
  let back = width * (0.35 + 1.1 * scallop);
  let body = 1.0 - smoothstep(back - soft, back + soft, s.w);
  let clots = mix(0.72 + 0.28 * fine, 1.0, 1.0 - smoothstep(0.0, 0.02 + pixel, s.w));
  return s.x * body * clots * smoothstep(0.1, 0.4, s.y + 0.2);
}

fn foam_lace(q: vec2f, local: f32, cells_per_pixel: f32, fray: f32, tear: f32) -> f32 {
  let bead = smoothstep(0.15, 0.75, fray);
  let width = mix(0.025, 0.4, local * local * local) * (0.15 + 1.2 * bead);
  let closed = smoothstep(0.6, 1.0, local);
  let mean = mix(min(width * (2.3 - 1.4 * width), 1.0), 1.0, closed * 0.9);
  if (cells_per_pixel > 0.6) { return mean; }
  let base = floor(q);
  var nearest = 8.0;
  var second = 8.0;
  var seed = 0.0;
  for (var j = -1; j <= 1; j++) {
    for (var i = -1; i <= 1; i++) {
      let cell = base + vec2f(f32(i), f32(j));
      let h = sea_hash22(cell);
      let point = cell + 0.2 + h * 0.6 - q;
      let d = dot(point, point);
      second = min(second, max(d, nearest));
      if (d < nearest) { nearest = d; seed = h.x; }
    }
  }
  let gap = sqrt(second) - sqrt(nearest) + (tear - 0.5) * 0.28 + (fray - 0.5) * 0.05;
  let cell_width = width * (0.6 + 0.8 * fract(seed * 13.7)) + clamp((closed - seed) * 3.0, 0.0, 1.0) * 1.2;
  let soft = 0.03 + cells_per_pixel * 1.1;
  let wall = (1.0 - smoothstep(cell_width - soft, cell_width + soft, gap)) * min(1.0, (cell_width + 0.006) / soft);
  return mix(wall, mean, smoothstep(0.25, 0.6, cells_per_pixel));
}

fn foam_cover(q_in: vec2f, density: f32, time: f32, pixel_in: f32) -> f32 {
  let mean = 0.18 * density * density;
  let distant = smoothstep(0.4, 1.2, pixel_in);
  if (pixel_in >= 1.2) { return mean; }
  let q = q_in * 1.6 + vec2f(time * 0.01, -time * 0.03);
  let pixel = pixel_in * 1.6;
  let warp = vec2f(sea_field(q * 0.25 + 3.1, cloudNoise, filtering), sea_field(q * 0.25 + 17.7, cloudNoise, filtering)) - 0.5;
  let w = q + warp * 2.4;
  let clump = sea_field(w * 0.5 + vec2f(time * 0.02, 0.0), cloudNoise, filtering) * 0.6
    + sea_field(w * 1.7 + 5.0, cloudNoise, filtering) * 0.4;
  var fray = 0.5;
  var tear = 0.5;
  if (pixel * 6.1 < 0.8) {
    fray = mix(sea_field(w * 6.1 + 2.2, cloudNoise, filtering), 0.5, smoothstep(0.3, 0.8, pixel * 6.1));
    if (pixel * 19.0 < 0.8) { tear = mix(sea_field(w * 19.0 + 4.4, cloudNoise, filtering), 0.5, smoothstep(0.3, 0.8, pixel * 19.0)); }
  }
  let local = clamp(density * (0.08 + 2.0 * clump * clump) * (0.7 + 0.6 * fray), 0.0, 1.0);
  if (local < 0.08) { return mean * distant; }
  var bend = vec2f(0.0);
  if (pixel * 2.6 < 0.8) {
    bend = vec2f(sea_field(w * 2.3 + 1.3, cloudNoise, filtering), sea_field(w * 2.3 + 8.9, cloudNoise, filtering)) - 0.5;
  }
  let lace = foam_lace(w * 2.6 + bend * 1.1, local, pixel * 2.6, fray, tear);
  let opacity = mix(0.45, 0.93, smoothstep(0.3, 0.95, local)) * (0.62 + 0.38 * tear);
  return mix(lace * opacity * smoothstep(0.08, 0.3, local), mean, distant);
}

fn surf_foam_coast(p: vec2f, metrics: vec4f, sea: Sea, pixel: f32) -> vec3f {
  let offshore = max(0.0, metrics.x);
  let time = atmosphere.time;
  var density = 0.0;
  var bubbles = 0.0;
  var agitation = 0.0;
  if (sea.breaking > 0.01) {
    let theta = sea.phase;
    let developed = sea.breaking * sea.breaking;
    let roller = smoothstep(-0.35, 0.02, theta) * (1.0 - smoothstep(0.05, 0.2 + 0.9 * developed, theta));
    let omega = max(atmosphere.swell.y, 0.001);
    let period = TAU / omega;
    let age = select(TAU - theta, -theta, theta <= 0.0) / omega;
    let tau = period * 0.55;
    let residue = exp(-age / tau) / (1.0 - exp(-period / tau));
    let sections = sea_field(p * 0.21 + vec2f(-time * 0.09, metrics.x * 0.12 + 5.3), cloudNoise, filtering);
    let broken = smoothstep(0.1, 0.6, sea.breaking + (sections - 0.5) * 0.9 * (1.0 - developed));
    let lip = exp(-theta * theta * 300.0) * smoothstep(0.35, 0.8, sea.breaking) * (1.0 - broken) * 0.8;
    let patches = 1.5 * smoothstep(0.22, 0.78, sea_field(p * 0.035 + vec2f(time * 0.004, metrics.x * 0.14), cloudNoise, filtering));
    density = max(broken * max(roller * (0.7 + 0.6 * patches), min(residue * patches * 0.6, 0.7)), lip);
    bubbles = broken * max(roller * 0.9, exp(-age / (period * 0.18)) * 0.35);
    agitation = broken * max(roller, exp(-age / (period * 0.12)) * 0.6);
  }
  let wind = length(atmosphere.wind);
  if (offshore > 6.0 && (wind > 3.5 || atmosphere.ocean.y > 0.0)) {
    let whitecap = textureSampleLevel(foamLayer, filtering, p * (1.0 / SEA_TILE), 0.0).rgb;
    let exposed = smoothstep(6.0, 20.0, offshore);
    density = max(density, min(whitecap.x * exposed * 1.15, 1.0));
    bubbles = max(bubbles, whitecap.y * exposed * 0.8);
    agitation = max(agitation, whitecap.y * exposed * exp(-whitecap.z / 3.0) * 0.5);
  }
  var line = 0.0;
  if (metrics.x < 2.5) {
    let s = swash(metrics.w, -metrics.x, time, atmosphere.swell, pixel);
    let rafts = smoothstep(0.35, 0.7, sea_value_noise(p * 0.8 + vec2f(time * 0.05, metrics.x * 2.2 - time * 0.1)));
    let near_front = 1.0 - smoothstep(0.08, 0.5, s.w);
    density = max(density, s.y * mix(rafts * 0.8, 1.0, near_front));
    bubbles = max(bubbles, s.y * 0.35);
    agitation = max(agitation, s.y * s.x * 0.8);
    line = swash_line(metrics.w, -metrics.x, s, time, pixel);
  }
  if (density < 0.01) { return vec3f(line * 0.95, bubbles, agitation); }
  let drift = sea.excursion * sin(sea.phase) * (1.0 - smoothstep(15.0, 24.0, offshore));
  let coords = p - metrics.yz * drift;
  let coverage = max(foam_cover(coords, density, time, pixel), line);
  return vec3f(coverage * 0.95, bubbles, agitation);
}

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4f {
  // Ultra-cheap early exit for inland pixels!
  if (in.shore_meta.x < SHORE_INLAND_CUTOFF - 0.15) { discard; }
  let p = in.world_pos;
  let metrics = shore_metrics(p.xz);
  if (metrics.x < SHORE_INLAND_CUTOFF) { discard; }

  let eye = seaFrame.eye_time.xyz;
  let rel = p - eye;
  let distance = max(length(rel), 1e-4);
  let direction = rel / distance;
  if (direction.y >= -0.0001 || eye.y <= 0.2) { discard; }

  let uv = in.pos.xy / seaFrame.transport_size.zw;
  let flags = seaFrame.counts.z;
  let offshore = max(0.0, metrics.x);
  let depth = seabed_depth(offshore, metrics.w);
  let footprint = sea_footprint(
    direction, distance,
    seaFrame.forward_aspect.xyz, seaFrame.right_near.xyz, seaFrame.up_resy.xyz, seaFrame.up_resy.w,
  );
  let near_pixel = max(length(footprint[0]), length(footprint[1]));
  let speed = length(atmosphere.wind);

  var sea = sea_wind_surface(
    p.xz, depth, in.swell_data, in.shore_meta.w, footprint, speed, 1.0,
    sw_on(flags, SW_WAVES),
    waves0, waves1, waves2, waves3, filtering,
  );
  let brk = sea_surf_breaker(metrics, depth, atmosphere.swell, atmosphere.time);
  sea.phase = brk.x;
  sea.breaking = brk.y;
  sea.excursion = brk.z;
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

  let foam = select(vec3f(0.0), surf_foam_coast(p.xz, metrics, sea, near_pixel), sw_on(flags, SW_FOAM));
  let cover = foam.x;

  // ---- 2-tap hardware valid-weighted bilinear transport join ----
  var reflection = skylight;
  var bed_colour = vec3f(0.0);
  var kelp = 0.0;
  if (sw_on(flags, SW_UPSAMPLE)) {
    let env_s = textureSampleLevel(envReflTex, clampSampler, uv, 0.0);
    let bed_s = textureSampleLevel(bedTransTex, clampSampler, uv, 0.0);
    if (env_s.a > 0.01) {
      let inv_a = 1.0 / env_s.a;
      reflection = env_s.rgb * inv_a;
      bed_colour = bed_s.rgb * inv_a;
      kelp = bed_s.a * inv_a;
    } else {
      reflection = textureSampleLevel(skyTexture, clampSampler, uv, 0.0).rgb;
    }
  } else {
    reflection = textureSampleLevel(skyTexture, clampSampler, uv, 0.0).rgb;
  }

  if (foam.y > 0.01) {
    let sun_irrad = dot(direct * sun_up * max(light.y, 0.0) * 0.3183 * sun_seen, vec3f(0.2126, 0.7152, 0.0722));
    let sky_irrad = dot(skylight, vec3f(0.2126, 0.7152, 0.0722));
    let sun_share = sun_irrad / max(sun_irrad + sky_irrad, 1e-5);
    bed_colour *= mix(1.0, 1.0 - foam.y * 0.5, sun_share);
  }

  let refracted = refract(direction, normal, 0.7519);
  let path = min(depth / max(-refracted.y, 0.05), 60.0);
  let column_t = exp(-(ABSORPTION + SCATTERING) * path);
  let ambient_light = direct * sun_up * sun_seen * (0.4 + 0.6 * max(light.y, 0.0)) * 0.3183 + skylight;
  let backscatter = vec3f(0.0025, 0.0032, 0.0030);
  let inscatter_light = ambient_light * 0.33 * backscatter / (ABSORPTION + backscatter);
  var transmitted = bed_colour * column_t + inscatter_light * (1.0 - column_t);

  let turbid = (1.0 - smoothstep(0.4, 2.2, depth)) * 0.12;
  let milk = max(foam.y, turbid * sea.breaking);
  if (milk > 0.005) {
    transmitted = mix(transmitted, ambient_light * exp(-ABSORPTION * (1.2 + depth * 0.5)) * mix(vec3f(0.72), vec3f(0.78, 0.72, 0.56), turbid * 2.0), milk * 0.18);
  }
  if (kelp > 0.005) {
    let kelp_colour = vec3f(0.06, 0.045, 0.014) * (direct * sun_up * max(normal.y * light.y, 0.0) * 0.3183 + skylight);
    transmitted = mix(transmitted, kelp_colour, kelp * 0.65);
  }
  if (sea.height > -0.02 && sun_up > 0.01) {
    let backlit = pow(max(dot(-view.xz, light.xz) / max(length(light.xz), 0.001), 0.0), 2.0)
      * smoothstep(-0.02, 0.1, sea.height) * sun_up * (1.0 - smoothstep(0.1, 0.6, light.y))
      * (1.0 + sea.breaking * smoothstep(-0.2, 0.0, sea.phase) * (1.0 - smoothstep(0.1, 0.9, sea.phase)) * 3.0);
    if (backlit > 0.001) {
      let steep = smoothstep(0.08, 0.35, length(sea.slope));
      let crest_tint = mix(vec3f(0.06, 0.42, 0.34), vec3f(0.18, 0.46, 0.22), 1.0 - smoothstep(0.5, 3.0, depth));
      transmitted += crest_tint * direct * sun_seen * backlit * (0.03 + 0.09 * steep);
    }
  }
  let shoal = smoothstep(0.08, 0.84, depth) * (1.0 - smoothstep(2.5, 9.0, depth));
  transmitted *= mix(vec3f(1.0), vec3f(0.68, 1.055, 1.1), shoal);

  var color = mix(transmitted, reflection, fresnel * (1.0 - kelp * 0.6));

  if (sw_on(flags, SW_GLITTER)) {
    let sun_disc = direct * sun_up * (1.0 - night * 0.2) * sun_seen;
    if (max(sun_disc.r, max(sun_disc.g, sun_disc.b)) > 0.00001) {
      let alpha = sqrt(0.002 + sea.variance * 2.0);
      let half_sum = light + view;
      let half_vector = half_sum / max(length(half_sum), 0.00001);
      let nh = max(dot(normal, half_vector), 0.0);
      let nl = max(dot(normal, light), 0.0);
      let vh = clamp(dot(view, half_vector), 0.0, 1.0);
      let reflection_fresnel = 0.02 + 0.98 * pow(1.0 - vh, 5.0);
      let nv_lobe = clamp(dot(normal, view), 0.01, 1.0);
      let specular = sea_ggx(nh, nv_lobe, nl, alpha * alpha) * reflection_fresnel;
      let a2_tail = min(0.3, alpha * alpha * 9.0);
      let tail = sea_ggx(nh, nv_lobe, nl, a2_tail) * reflection_fresnel;
      var glitter = 0.0;
      if (specular + tail > 0.0005) {
        let glitter_patch = sea_field(p.xz * vec2f(0.33, 0.11) + vec2f(atmosphere.time * 0.03, 0.0), cloudNoise, filtering) * 0.6
          + sea_field(p.xz * vec2f(0.071, 0.052) - vec2f(atmosphere.time * 0.012, 0.0), cloudNoise, filtering) * 0.4;
        let patchy = glitter_patch * glitter_patch;
        glitter = specular * (0.12 + patchy * 2.2) + tail * 0.1 * patchy;
      }
      if (near_pixel < 0.14 && 1.0 - nh < 0.025 + 10.0 * sea.variance) {
        glitter += sea_glints(p.xz, direction, light, normal, sea.variance, near_pixel) * sea_fresnel_glint(nv_lobe) / 0.9;
      }
      color += sun_disc * glitter * 0.9 * (1.0 - cover);
    }
  }

  if (cover > 0.001) {
    let face = mix(max(light.y, 0.0), max(dot(normal, light), 0.0), 0.68);
    let exposed = clamp(0.65 + 0.22 * foam.z + 0.13 * cover, 0.0, 1.0);
    let foam_light = (direct * sun_up * sun_seen * face * 0.3183 + skylight) * exposed;
    let thin = cover * (1.0 - cover) * 4.0;
    color = mix(color, vec3f(0.9, 0.93, 0.95) * foam_light, cover);
    color += ambient_light * vec3f(0.05, 0.2, 0.18) * thin * 0.12;
  }

  if (sw_on(flags, SW_MAGIC)) {
    if (night > 0.01 && foam.z > 0.01) {
      let bloom = smoothstep(0.25, 0.7, sea_value_noise(p.xz * 0.018 + vec2f(atmosphere.time * 0.003, 3.7)));
      let glow = foam.z * bloom * night;
      let body = glow * (0.1 + 0.9 * cover) + glow * foam.y * 0.3;
      var sparks = 0.0;
      if (near_pixel < 0.06) {
        let q = p.xz * 22.0;
        let cell = floor(q);
        let h = sea_hash22(cell + floor(atmosphere.time * 6.0 + sea_hash22(cell).x * 6.0));
        let spot = 1.0 - smoothstep(0.08, 0.3, length(fract(q) - 0.2 - h * 0.6));
        sparks = step(0.95, h.y) * spot * (0.3 + 0.7 * fract(h.x * 37.1)) * glow * (1.0 - smoothstep(0.02, 0.06, near_pixel));
      }
      color += vec3f(0.05, 0.42, 0.95) * (body * 0.16 + sparks * 1.2);
    }
    if (MAGIC_AWAKE && (any(atmosphere.magic.xzw > vec3f(0.0)) || atmosphere.waking.z > 0.0 || atmosphere.wakingWave.z + atmosphere.wakingTint.w > 0.0 || atmosphere.wisp.w > 0.0 || atmosphere.lantern.w > 0.0)) {
      let point = SeaPoint(p, metrics, direction, normal, sea.phase, sea.breaking, sea.height, foam, 99.0, 0.0, near_pixel, depth, fresnel);
      if (atmosphere.magic.x > 0.0) {
        color += tideglow(point, atmosphere.magic.x, night, atmosphere.time, atmosphere.rain,
          dot(ambient_light, vec3f(0.2126, 0.7152, 0.0722)));
      }
      if (atmosphere.magic.z > 0.0 && atmosphere.lamp.y > 0.0) {
        color += lamp_on_sea(point, atmosphere.lamp, atmosphere.magic.z, night);
      }
      if (atmosphere.waking.z > 0.0) {
        color += waking_on_sea(point, atmosphere.waking, atmosphere.wakingLight, atmosphere.time,
          clamp(dot(skylight, vec3f(0.2126, 0.7152, 0.0722)) * 2.5, 0.0, 1.0));
      }
      if (atmosphere.wakingWave.z + atmosphere.wakingTint.w > 0.0) {
        color += wave_on_sea(point, vec3f(atmosphere.waking.x, atmosphere.wakingLight.w, atmosphere.waking.y), atmosphere.wakingWave,
          atmosphere.wakingTint, atmosphere.time, clamp(dot(skylight, vec3f(0.2126, 0.7152, 0.0722)) * 2.5, 0.0, 1.0));
      }
      if (atmosphere.wisp.w > 0.0) {
        color += wisp_on_sea(point, atmosphere.wisp, atmosphere.wispColour.rgb);
      }
      if (atmosphere.lantern.w > 0.0) {
        color += lantern_on_sea(point, atmosphere.lantern, night);
      }
    }
  }

  let air = 1.0 - exp(-distance * 0.00008);
  if (air > 0.005) {
    color = mix(color, textureSampleLevel(skyTexture, clampSampler, uv, 0.0).rgb, air);
  }
  if (atmosphere.bolt.w > 0.0 && direction.y < 0.0) {
    let ray = view_ray(uv, atmosphere.resolution, atmosphere.pointer, atmosphere.flight.w, atmosphere.pitch);
    let pixel_ang = 1.0 / (0.9 * min(atmosphere.resolution.y, 1300.0));
    let foot = normalize(vec3f(atmosphere.bolt.x, 0.0, atmosphere.bolt.z));
    let brightness = atmosphere.bolt.w * 60.0 * max(atmosphere.light.w, 0.6);
    let mirror_r = vec3f(ray.x, -ray.y, ray.z);
    let rows = sea_hash22(vec2f(floor(-ray.y * atmosphere.resolution.y * 0.6), 7.0)).x;
    color += lightning_bolt(mirror_r, foot, atmosphere.bolt.y, atmosphere.optics.w, pixel_ang * 5.0) * brightness
      * 0.03 * (0.25 + rows * rows * 1.5);
  }

  let dither = (sea_hash22(floor(uv * atmosphere.resolution)).x - 0.5) / 255.0;
  let local = 1.0 - smoothstep(-0.18, 0.0, direction.y);
  return vec4f(tonemap(color, tone_adapt(night, atmosphere.weather.w), local) + dither, 1.0);
}
