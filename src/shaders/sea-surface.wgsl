// Full-resolution sea surface pass (Draw 2a in the final render pass).
// Renders the pre-displaced sea mesh with Reversed-Z depth write so sea-sky-bg
// (Draw 2b) is skipped by Hardware Early-Z on every drawn water pixel.
// Evaluates all high-frequency & contact-critical terms at full rate:
//   - wave normals, capillaries, GGX sun/moon glitter & sub-pixel glints
//   - rocks' feet (rock_sea + softened sea_rock_traces), hull mirror/sunk/shade,
//     cat/boat/animal wakes
//   - shore swash, swash line, foam lace, whitecap history
//   - bilateral upsample of 1/4-res envRefl & bedTrans (zero halo at rocks/hull/cat/shore)
//   - night glow, bioluminescence, star path, lightning sea reflection, awakened magic
//   - unified worldLayer/coverageLayer Beer-Lambert hook, tonemap + dither
// Also provides an optional TSR-ready HDR + motion-vector entry point (`fs_main_tsr`).
import { Atmosphere, view_ray } from "./view.wgsl";
import { SEA_TILE } from "./spectrum.wgsl";
import { tonemap, tone_adapt } from "./tone.wgsl";
import { equatorial_from_local, catalog_stars } from "./night.wgsl";
import { lightning_bolt } from "./phenomena.wgsl";
import { rock_slots, rock_sea, rock_hides, RockSea, RockHit, RockHits, ROCK_SUPPORT } from "./rocks.wgsl";
import { cat_near, cat_sea, movers_near, movers_sea, boat_hull, boat_sea, hull_mirror, hull_radiance, hull_sunk, hull_shade, Hull } from "./wake.wgsl";
import { archipelago_sun } from "./archipelago.wgsl";
import { SeaPoint, tideglow, lamp_on_sea, waking_on_sea, wave_on_sea, wisp_on_sea, lantern_on_sea } from "./sea-magic.wgsl";
import {
  SeaMeshFrame, SeaVertex, Sea,
  PATCH_VERTS, ABSORPTION, SCATTERING, TAU,
  SHORE_INLAND_CUTOFF, UNIFIED_DEPTH_MARGIN,
  shore_metrics, seabed_depth, set_envelope, breaker_warp,
  sea_footprint, sea_wave_surface, sea_capillaries, sea_rock_traces,
  sea_all_finite, sea_field, sea_value_noise, sea_hash22,
} from "./sea-common.wgsl";

@group(0) @binding(0) var<uniform> atmosphere: Atmosphere;
@group(0) @binding(1) var<uniform> seaFrame: SeaMeshFrame;
@group(0) @binding(2) var<storage, read> vertices: array<SeaVertex>;
@group(0) @binding(3) var filtering: sampler;
@group(0) @binding(4) var cloudNoise: texture_3d<f32>;
@group(0) @binding(5) var skyTexture: texture_2d<f32>;
@group(0) @binding(6) var starCatalog: texture_2d<f32>;
@group(0) @binding(7) var waves0: texture_2d<f32>;
@group(0) @binding(8) var waves1: texture_2d<f32>;
@group(0) @binding(9) var waves2: texture_2d<f32>;
@group(0) @binding(10) var waves3: texture_2d<f32>;
@group(0) @binding(11) var foamLayer: texture_2d<f32>;
@group(0) @binding(12) var shoreRocks: texture_2d<f32>;
@group(0) @binding(13) var shoreGrid: texture_2d<u32>;
@group(0) @binding(14) var catWake: texture_2d<f32>;
@group(0) @binding(15) var islandTable: texture_2d<f32>;
@group(0) @binding(16) var envReflTex: texture_2d<f32>;
@group(0) @binding(17) var bedTransTex: texture_2d<f32>;
@group(0) @binding(18) var worldLayer: texture_2d<f32>;
@group(0) @binding(19) var coverageLayer: texture_2d<f32>;

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) world_pos: vec3f,
  @location(1) clip_curr: vec4f,
  @location(2) clip_prev: vec4f,
};

@vertex
fn vs_main(@builtin(vertex_index) v: u32, @builtin(instance_index) inst: u32) -> VsOut {
  let sv = vertices[inst * PATCH_VERTS + v];
  return VsOut(sv.clip_pos, sv.world_disp.xyz, sv.clip_pos, sv.prev_clip);
}

fn smith(cosine: f32, a2: f32) -> f32 {
  return 2.0 * cosine / max(cosine + sqrt(a2 + (1.0 - a2) * cosine * cosine), 0.0001);
}

fn ggx(nh: f32, nv: f32, nl: f32, a2: f32) -> f32 {
  let d = nh * nh * (a2 - 1.0) + 1.0;
  let distribution = a2 / max(3.141593 * d * d, 0.000001);
  return distribution * smith(nv, a2) * smith(nl, a2) / (4.0 * nv);
}

fn fresnel_glint(nv: f32) -> f32 {
  return 0.02 + 0.98 * pow(1.0 - clamp(nv, 0.0, 1.0), 5.0);
}

fn glints(p: vec2f, ray: vec3f, light: vec3f, normal: vec3f, variance: f32, pixel: f32) -> f32 {
  let sigma = sqrt(max(variance, 0.0004));
  var total = 0.0;
  for (var layer = 0; layer < 2; layer++) {
    let weight = select(1.0 - smoothstep(0.008, 0.033, pixel),
      smoothstep(0.004, 0.024, pixel) * (1.0 - smoothstep(0.04, 0.14, pixel)), layer == 1);
    if (weight <= 0.0) { continue; }
    let q = p / select(0.042, 0.18, layer == 1) + f32(layer) * 17.3;
    let cell = floor(q);
    let local = fract(q) - 0.5;
    let r = sea_hash22(cell + f32(layer) * 41.0);
    let radius = sqrt(-2.0 * log(max(r.x, 0.0001))) * sigma * 1.2;
    let slope = vec2f(cos(r.y * TAU), sin(r.y * TAU)) * radius;
    let facet = normalize(normal + vec3f(-slope.x, 0.0, -slope.y));
    let mirror = dot(reflect(ray, facet), light);
    let hit = smoothstep(0.9993, 0.99992, mirror);
    let shape = 1.0 - smoothstep(0.1, 0.42, length(local));
    total += hit * shape * weight;
  }
  return total * 1150.0 / (1.0 + sigma * 40.0);
}

fn rock_radiance(hit: RockHit, light: vec3f, sun: vec3f, skylight: vec3f) -> vec3f {
  let wet = 1.0 - smoothstep(0.1, 0.7, hit.y);
  let albedo = hit.albedo * mix(0.85, 0.4, wet);
  return albedo * (sun * max(dot(hit.normal, light), 0.0) * 0.3183 + skylight * (0.5 + 0.5 * hit.normal.y));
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

fn surf_foam(p: vec2f, metrics: vec4f, sea: Sea, pixel: f32, rock: RockSea) -> vec3f {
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
    let whitecap = textureSampleLevel(foamLayer, filtering, p / SEA_TILE, 0.0).rgb;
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
  let collar = rock.foam > density;
  density = max(density, rock.foam);
  bubbles = max(bubbles, rock.bubbles);
  agitation = max(agitation, rock.bubbles * 0.8);
  if (density < 0.01) { return vec3f(line * 0.95, bubbles, agitation); }
  let drift = sea.excursion * sin(sea.phase) * (1.0 - smoothstep(15.0, 24.0, offshore));
  let coords = select(p - metrics.yz * drift, rock.lace, collar);
  let froth = smoothstep(0.12, 1.0, rock.foam) * rock.bubbles * 0.62;
  let coverage = max(foam_cover(coords, density, time, pixel), max(line, froth));
  return vec3f(coverage * 0.95, bubbles, agitation);
}

// 4-tap depth-aware valid-weighted bilateral upsample of 1/4-res transport targets.
struct UpsampledTransport {
  env_refl: vec3f,
  bed_lit: vec3f,
  kelp: f32,
};

fn upsample_transport(uv: vec2f, distance: f32, fallback_sky: vec3f) -> UpsampledTransport {
  let t_size = seaFrame.transport_size.xy;
  let max_c = vec2i(max(t_size - vec2f(1.0), vec2f(0.0)));
  let q = uv * t_size - 0.5;
  let base = vec2i(floor(q));
  let f = clamp(q - floor(q), vec2f(0.0), vec2f(1.0));
  let c0 = clamp(base, vec2i(0), max_c);
  let c1 = clamp(base + vec2i(1, 0), vec2i(0), max_c);
  let c2 = clamp(base + vec2i(0, 1), vec2i(0), max_c);
  let c3 = clamp(base + vec2i(1, 1), vec2i(0), max_c);

  let r0 = textureLoad(envReflTex, c0, 0);
  let r1 = textureLoad(envReflTex, c1, 0);
  let r2 = textureLoad(envReflTex, c2, 0);
  let r3 = textureLoad(envReflTex, c3, 0);
  let b0 = textureLoad(bedTransTex, c0, 0);
  let b1 = textureLoad(bedTransTex, c1, 0);
  let b2 = textureLoad(bedTransTex, c2, 0);
  let b3 = textureLoad(bedTransTex, c3, 0);

  let inv_sigma = 1.0 / max(distance * 0.22, 0.45);
  let d0 = (r0.a - distance) * inv_sigma;
  let d1 = (r1.a - distance) * inv_sigma;
  let d2 = (r2.a - distance) * inv_sigma;
  let d3 = (r3.a - distance) * inv_sigma;

  let w0 = (1.0 - f.x) * (1.0 - f.y) * select(0.0, exp(-d0 * d0), r0.a > 0.0);
  let w1 = f.x * (1.0 - f.y) * select(0.0, exp(-d1 * d1), r1.a > 0.0);
  let w2 = (1.0 - f.x) * f.y * select(0.0, exp(-d2 * d2), r2.a > 0.0);
  let w3 = f.x * f.y * select(0.0, exp(-d3 * d3), r3.a > 0.0);
  let w_sum = w0 + w1 + w2 + w3;

  if (w_sum > 1e-5) {
    let inv_w = 1.0 / w_sum;
    return UpsampledTransport(
      (r0.rgb * w0 + r1.rgb * w1 + r2.rgb * w2 + r3.rgb * w3) * inv_w,
      (b0.rgb * w0 + b1.rgb * w1 + b2.rgb * w2 + b3.rgb * w3) * inv_w,
      (b0.a * w0 + b1.a * w1 + b2.a * w2 + b3.a * w3) * inv_w,
    );
  }
  // Horizon top-row fallback: sample 1-2 rows below where 1/4-res sea is valid.
  let below1 = clamp(base + vec2i(0, 1), vec2i(0), max_c);
  let rb1 = textureLoad(envReflTex, below1, 0);
  if (rb1.a > 0.0) {
    let bb1 = textureLoad(bedTransTex, below1, 0);
    return UpsampledTransport(rb1.rgb, bb1.rgb, bb1.a);
  }
  let below2 = clamp(base + vec2i(0, 2), vec2i(0), max_c);
  let rb2 = textureLoad(envReflTex, below2, 0);
  if (rb2.a > 0.0) {
    let bb2 = textureLoad(bedTransTex, below2, 0);
    return UpsampledTransport(rb2.rgb, bb2.rgb, bb2.a);
  }
  return UpsampledTransport(fallback_sky, vec3f(0.0), 0.0);
}

fn star_path(ray: vec3f, night: f32) -> vec3f {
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

fn contact_light(pixel: vec2i, depth: f32, extent: vec2i) -> f32 {
  let span = clamp(0.08 * f32(extent.y) / depth, 2.0, 36.0);
  let taps = array<vec2f, 4>(vec2f(0.19, 0.08), vec2f(-0.15, 0.39), vec2f(0.58, -0.36), vec2f(0.55, 0.82));
  var occ = 0.0;
  let pairs = select(2, 4, depth < 4.0);
  for (var i = 0; i < pairs; i++) {
    let d = vec2i(round(taps[i] * span));
    let a = textureLoad(worldLayer, clamp(pixel + d, vec2i(0), extent - 1), 0).w;
    let b = textureLoad(worldLayer, clamp(pixel - d, vec2i(0), extent - 1), 0).w;
    let delta = vec2f(depth - a, depth - b);
    let weights = 1.0 - smoothstep(vec2f(0.08), vec2f(0.44), abs(delta));
    let angle = clamp(delta / (0.02 + f32(i) * 0.02), vec2f(-1), vec2f(1));
    occ += max(0.0, dot(weights, angle) - 0.08);
  }
  return 1.0 - min(0.24, occ * 0.296 / f32(pairs)) * (1.0 - smoothstep(6.0, 10.0, depth));
}

struct ShadeResult {
  color: vec3f,
  local: f32,
  uv: vec2f,
};

fn shade_sea_pixel(in: VsOut) -> ShadeResult {
  let uv = in.pos.xy / seaFrame.transport_size.zw;
  let eye = seaFrame.eye_time.xyz;
  let p = in.world_pos;
  let rel = p - eye;
  let distance = max(length(rel), 1e-4);
  let direction = rel / distance;
  if (direction.y >= -0.0001 || eye.y <= 0.2) { discard; }

  let metrics = shore_metrics(p.xz);
  if (metrics.x < SHORE_INLAND_CUTOFF) { discard; }

  let ray = view_ray(uv, atmosphere.resolution, atmosphere.pointer, atmosphere.flight.w, atmosphere.pitch);
  let extent = textureDimensions(worldLayer);
  let unified = extent.x > 1u;
  var surface = vec4f(0.0);
  var coverage = 0.0;
  var mask = vec4f(0.0);
  if (unified) {
    let px = vec2i(min(vec2u(uv * vec2f(extent)), extent - 1u));
    mask = textureLoad(coverageLayer, px, 0);
    coverage = mask.r;
    if (coverage >= 0.02) {
      surface = textureLoad(worldLayer, px, 0) / max(coverage, 1.0 / 255.0);
      let height = eye.y + ray.y * surface.w;
      if (height > 1.5 || surface.w < distance - UNIFIED_DEPTH_MARGIN / max(-direction.y, 0.18)) { discard; }
      let contact = smoothstep(0.02, 0.19, height) * smoothstep(0.98, 1.0, coverage);
      if (contact > 0.0 && surface.w > 0.0 && surface.w < 10.0) {
        surface = vec4f(surface.rgb * mix(1.0, contact_light(px, surface.w, vec2i(extent)), contact), surface.w);
      }
    }
  }

  // Classic boulder hiding: let sea-sky-bg paint behind shoreline boulders.
  var slots = vec2u(0u);
  if (metrics.x < ROCK_SUPPORT) {
    slots = rock_slots(p.xz, shoreGrid);
    if (!unified && slots.y != 0u && rock_hides(eye, direction, distance, slots, shoreGrid, shoreRocks)) { discard; }
  }

  let forward_c = seaFrame.forward_aspect.xyz;
  let right_c = seaFrame.right_near.xyz;
  let up_c = seaFrame.up_resy.xyz;
  let res_y = seaFrame.up_resy.w;
  let footprint = sea_footprint(direction, distance, forward_c, right_c, up_c, res_y);
  let near_pixel = max(length(footprint[0]), length(footprint[1]));

  // Single fast shading wave surface (precomputed wave trains + 4 cascades).
  var sea = sea_wave_surface(p.xz, metrics, footprint, seaFrame, 1.0, waves0, waves1, waves2, waves3, filtering);
  let undisturbed = sea.height;
  if (near_pixel < 0.03) {
    sea = sea_capillaries(p.xz, near_pixel, sea, atmosphere.wind, atmosphere.time, waves3, filtering);
  }

  // ---- Sharp full-rate contacts: boulders, boat hull, cat & animal wakes ----
  var rock: RockSea;
  rock.edge = 99.0;
  var local_slope = vec2f(0.0);
  if (metrics.x > -1.6 && metrics.x < ROCK_SUPPORT && slots.y != 0u) {
    rock = rock_sea(p.xz, near_pixel, atmosphere.time, length(atmosphere.wind), atmosphere.swell, slots, shoreGrid, shoreRocks);
    let calm_r = 1.0 - rock.shelter * 0.7;
    sea.slope = sea.slope * calm_r + rock.slope;
    local_slope += rock.slope;
    sea.height += rock.height;
    sea.variance = sea.variance * calm_r + rock.variance;
  }

  var stir = 0.0;
  var hull: Hull;
  hull.pose.w = -100.0;
  if (cat_near(p.xz, catWake)) {
    hull = boat_hull(p.xz, catWake);
    if (hull.near > 0.0) {
      let boat = boat_sea(p.xz, near_pixel, atmosphere.time, catWake, hull);
      let terms = vec4f(boat.height, boat.slope, boat.variance) + vec4f(boat.foam, boat.bubbles, boat.occlusion, 0.0);
      if (sea_all_finite(terms)) {
        sea.height += boat.height;
        sea.slope += boat.slope;
        local_slope += boat.slope;
        sea.variance += boat.variance;
        if (boat.foam > rock.foam) {
          rock.foam = boat.foam;
          rock.lace = boat.lace;
        }
        rock.bubbles = max(rock.bubbles, boat.bubbles);
        rock.occlusion = max(rock.occlusion, boat.occlusion);
        rock.edge = min(rock.edge, boat.edge);
        if (MAGIC_AWAKE) { stir = clamp(max(boat.foam, boat.bubbles) + length(boat.slope) * 3.0, 0.0, 1.5); }
      } else {
        hull.pose.w = -100.0;
      }
    }
    let cat = cat_sea(p.xz, near_pixel, atmosphere.time, catWake);
    let terms = vec4f(cat.height, cat.slope, cat.variance) + vec4f(cat.foam, cat.bubbles, cat.occlusion, 0.0);
    if (sea_all_finite(terms)) {
      sea.height += cat.height;
      sea.slope += cat.slope;
      local_slope += cat.slope;
      sea.variance += cat.variance;
      if (cat.foam > rock.foam) {
        rock.foam = cat.foam;
        rock.lace = cat.lace;
      }
      rock.edge = min(rock.edge, cat.edge);
      rock.bubbles = max(rock.bubbles, cat.bubbles);
      rock.occlusion = max(rock.occlusion, cat.occlusion);
      stir = max(stir, clamp(max(cat.foam, cat.bubbles) + length(cat.slope) * 3.0, 0.0, 1.5));
    }
  }
  if (movers_near(p.xz, catWake)) {
    let them = movers_sea(p.xz, near_pixel, atmosphere.time, catWake);
    let terms = vec4f(them.height, them.slope, them.variance) + vec4f(them.foam, them.bubbles, them.occlusion, them.shelter);
    if (sea_all_finite(terms)) {
      let still = 1.0 - them.shelter;
      sea.slope = sea.slope * still + them.slope;
      local_slope += them.slope;
      sea.variance = sea.variance * still + them.variance;
      sea.height += them.height;
      if (them.foam > rock.foam) {
        rock.foam = them.foam;
        rock.lace = them.lace;
      }
      rock.edge = min(rock.edge, them.edge);
      rock.bubbles = max(rock.bubbles, them.bubbles);
      rock.occlusion = max(rock.occlusion, them.occlusion);
      stir = max(stir, clamp(max(them.foam, them.bubbles) + length(them.slope) * 3.0, 0.0, 1.5));
    }
  }

  let rise = clamp(sea.height - undisturbed, -0.12, 0.12);
  let sub_path = surface.w - distance + rise / max(-direction.y, 0.18);
  let rim = clamp(near_pixel * 1.6, 0.006, 0.042);
  if (surface.w > 0.0 && sub_path < -rim) { discard; }

  if (abs(rock.edge) < 0.38 && near_pixel < 0.05) {
    let fizz = sea_field(p.xz * 24.0 + sea.slope * 1.6 + atmosphere.time * 0.38, cloudNoise, filtering);
    let fringe = exp(-abs(rock.edge + 0.044 * (fizz - 0.5)) * 13.0);
    rock.foam = clamp(rock.foam * (0.57 + 0.72 * fizz) + fringe * fizz * (0.22 + 0.33 * sea.breaking), 0.0, 1.0);
    rock.bubbles = max(rock.bubbles, fringe * (1.0 - fizz));
  }

  // ---- Lighting, Normals & Fresnel ----
  let night = smoothstep(1.0, 2.0, atmosphere.scene);
  let light_sum = mix(atmosphere.sun, atmosphere.moon, night);
  let sunlight_w = light_sum / max(length(light_sum), 0.00001);
  let r45 = vec3f(0.707107, 0.0, 0.707107);
  let f45 = vec3f(-0.707107, 0.0, 0.707107);
  let light = vec3f(dot(sunlight_w, r45), sunlight_w.y, dot(sunlight_w, f45));
  let sun_up = smoothstep(-0.02, 0.04, light.y);
  let direct = atmosphere.light.rgb * clamp(atmosphere.ocean.w, 0.0, 1.0);
  let skylight = atmosphere.ambient.rgb;

  let grazing = smoothstep(0.002, 0.04, -direction.y) * (0.55 + 0.45 * smoothstep(0.01, 0.09, -direction.y));
  let normal = normalize(vec3f(-sea.slope.x * grazing, 1.0, -sea.slope.y * grazing));
  let view = -direction;
  let elevation = max(-direction.y, 0.005);
  let slope_share = min(sea.variance, 0.003 + 0.00512 * max(length(atmosphere.wind), 2.0)) * 0.5;
  let facing = min(slope_share / elevation, sqrt(slope_share) * 0.8) * grazing;
  let toward = -direction.xz / max(length(direction.xz), 0.0001);
  let seen_normal = normalize(normal + vec3f(toward.x, 0.0, toward.y) * facing);
  let nv = clamp(dot(seen_normal, view), 0.01, 1.0);
  let reflected = reflect(direction, seen_normal);
  let fresnel = 0.02 + 0.98 * pow(1.0 - nv, 5.0);

  let offshore = max(0.0, metrics.x);
  let depth = seabed_depth(offshore, metrics.w);
  let sky_sample = textureSampleLevel(skyTexture, filtering, uv, 0.0);
  let sky = sky_sample.rgb;

  // ---- Crisp full-rate foam ----
  let foam = surf_foam(p.xz, metrics, sea, near_pixel, rock);
  let cover = foam.x;

  // ---- Crisp full-rate boulder traces (only near rocks) ----
  let near_rocks = slots.y != 0u;
  let refracted = refract(direction, normal, 0.7519);
  var traced: RockHits;
  if (near_rocks) {
    traced = sea_rock_traces(p, light, reflected, refracted, sqrt(max(sea.variance, 0.0)), slots, shoreGrid, shoreRocks);
  }
  let distant_light_seen = archipelago_sun(islandTable);
  let sun_seen = (1.0 - traced.shadow) * distant_light_seen;
  let sky_seen = 1.0 - rock.occlusion * 0.5;

  // ---- Bilateral upsample of 1/4-res continuous reflection & seabed ----
  let transport = upsample_transport(uv, distance, sky);
  var reflection = transport.env_refl;
  let kelp = transport.kelp;

  // Crisp wake/rock sky-bend perturbation on the tiny fraction of pixels with
  // strong local body/rock ripples, so wakes visibly bend clouds & sky.
  let local_slope2 = dot(local_slope, local_slope);
  if (local_slope2 > 0.0009 && cover < 0.95) {
    let rd = dot(reflected, forward_c);
    if (rd > 0.02) {
      let inv_aspect = 1.0 / max(seaFrame.forward_aspect.w, 1e-4);
      let lean = seaFrame.lean_jitter.xy;
      let ruv = vec2f(
        0.5 + (dot(reflected, right_c) * 0.9 / rd - lean.x) * inv_aspect,
        0.5 - dot(reflected, up_c) * 0.9 / rd + lean.y,
      );
      if (all(ruv > vec2f(0.01)) && all(ruv < vec2f(0.99))) {
        let bent_sky = textureSampleLevel(skyTexture, filtering, ruv, 0.0).rgb;
        let bend_w = smoothstep(0.03, 0.14, sqrt(local_slope2)) * 0.55;
        reflection = mix(reflection, bent_sky, bend_w);
      }
    }
  }

  // Full-rate rock & boat topside reflections on top of smooth envRefl -> zero halo!
  if (near_rocks && traced.mirrored.cover > 0.0) {
    reflection = mix(reflection, rock_radiance(traced.mirrored, light, direct * sun_up, skylight), traced.mirrored.cover);
  }
  if (hull.pose.w > -50.0) {
    let mirrored = hull_mirror(p, reflected, hull);
    if (mirrored.x > 0.0) {
      reflection = mix(reflection, hull_radiance(mirrored, light, direct * sun_up, skylight), mirrored.x);
    }
  }

  // ---- Full-rate water column absorption, submerged rocks/hull & crests ----
  let down = max(-refracted.y, 0.05);
  let path = min(depth / down, 60.0);
  var column_path = path;
  var bed_colour = transport.bed_lit;

  // Apply full-rate local foam/rock/hull shadows onto the upsampled seabed.
  if (foam.y > 0.01 || traced.shadow > 0.005 || rock.occlusion > 0.005 || hull.pose.w > -50.0) {
    var h_shade = 1.0;
    if (hull.pose.w > -50.0) {
      let bed = p.xz + refracted.xz * path;
      let bm = shore_metrics(bed);
      let bd = seabed_depth(max(0.0, bm.x), bm.w);
      let sun_down = refract(-light, vec3f(0.0, 1.0, 0.0), 0.7519);
      h_shade = hull_shade(bed, bd, -sun_down, hull);
    }
    let sun_irrad = dot(direct * sun_up * max(light.y, 0.0) * 0.3183 * distant_light_seen, vec3f(0.2126, 0.7152, 0.0722));
    let sky_irrad = dot(skylight, vec3f(0.2126, 0.7152, 0.0722));
    let sun_share = sun_irrad / max(sun_irrad + sky_irrad, 1e-5);
    let sun_mul = (1.0 - foam.y * 0.5) * (1.0 - traced.shadow) * h_shade;
    bed_colour *= mix(sky_seen, sun_mul, sun_share);
  }

  // Full-rate submerged boulders (smooth albedo & depth -> no dark stepped shapes).
  if (near_rocks && traced.sunk.cover > 0.0 && traced.sunk.t < path) {
    let sunk = traced.sunk;
    let hit_depth = max(-sunk.y, 0.04);
    let sun_down = refract(-light, vec3f(0.0, 1.0, 0.0), 0.7519);
    let lit = direct * sun_up * sun_seen * max(dot(sunk.normal, light), 0.0) * 0.3183 * exp(-ABSORPTION * hit_depth / max(-sun_down.y, 0.2))
      + skylight * sky_seen * (0.55 + 0.45 * sunk.normal.y) * exp(-ABSORPTION * hit_depth * 1.2);
    let albedo = mix(sunk.albedo * 0.68, vec3f(0.06, 0.075, 0.04), smoothstep(0.08, 0.85, hit_depth));
    bed_colour = mix(bed_colour, albedo * lit, sunk.cover);
    column_path = mix(path, sunk.t, sunk.cover);
  }

  // Full-rate submerged boat hull.
  if (hull.pose.w > -50.0) {
    let sunk_hull = hull_sunk(p, refracted, hull);
    if (sunk_hull.x > 0.0 && sunk_hull.y < column_path) {
      let lit = skylight * sky_seen * 0.3 * exp(-ABSORPTION * sunk_hull.z * 1.2) + direct * sun_up * sun_seen * 0.02;
      bed_colour = mix(bed_colour, vec3f(0.12, 0.035, 0.022) * lit, sunk_hull.x);
      column_path = mix(column_path, sunk_hull.y, sunk_hull.x);
    }
  }

  let column_t = exp(-(ABSORPTION + SCATTERING) * column_path);
  let ambient_light = direct * sun_up * sun_seen * (0.4 + 0.6 * max(light.y, 0.0)) * 0.3183 + skylight * sky_seen;
  let backscatter = vec3f(0.0025, 0.0032, 0.0030);
  let inscatter_light = ambient_light * 0.33 * backscatter / (ABSORPTION + backscatter);
  var transmitted = bed_colour * column_t + inscatter_light * (1.0 - column_t);

  let turbid = (1.0 - smoothstep(0.4, 2.2, depth)) * 0.12;
  let milk = max(foam.y, turbid * sea.breaking);
  transmitted = mix(transmitted, ambient_light * exp(-ABSORPTION * (1.2 + depth * 0.5)) * mix(vec3f(0.72), vec3f(0.78, 0.72, 0.56), turbid * 2.0), milk * 0.18);

  let kelp_colour = vec3f(0.06, 0.045, 0.014) * (direct * sun_up * max(normal.y * light.y, 0.0) * 0.3183 + skylight);
  transmitted = mix(transmitted, kelp_colour, kelp * 0.65);

  let backlit = pow(max(dot(-view.xz, light.xz) / max(length(light.xz), 0.001), 0.0), 2.0)
    * smoothstep(-0.02, 0.1, sea.height) * sun_up * (1.0 - smoothstep(0.1, 0.6, light.y))
    * (1.0 + sea.breaking * smoothstep(-0.2, 0.0, sea.phase) * (1.0 - smoothstep(0.1, 0.9, sea.phase)) * 3.0);
  let steep = smoothstep(0.08, 0.35, length(sea.slope));
  let crest_tint = mix(vec3f(0.06, 0.42, 0.34), vec3f(0.18, 0.46, 0.22), 1.0 - smoothstep(0.5, 3.0, depth));
  transmitted += crest_tint * direct * sun_seen * backlit * (0.03 + 0.09 * steep);

  let shoal = smoothstep(0.08, 0.84, depth) * (1.0 - smoothstep(2.5, 9.0, depth));
  transmitted *= mix(vec3f(1.0), vec3f(0.68, 1.055, 1.1), shoal);

  var color = mix(transmitted, reflection, fresnel * (1.0 - kelp * 0.6));

  // ---- Full-rate Sun / Moon GGX Glitter & Glints ----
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
    let specular = ggx(nh, nv_lobe, nl, alpha * alpha) * reflection_fresnel;
    let a2_tail = min(0.3, alpha * alpha * 9.0);
    let tail = ggx(nh, nv_lobe, nl, a2_tail) * reflection_fresnel;
    let glitter_patch = sea_field(p.xz * vec2f(0.33, 0.11) + vec2f(atmosphere.time * 0.03, 0.0), cloudNoise, filtering) * 0.6
      + sea_field(p.xz * vec2f(0.071, 0.052) - vec2f(atmosphere.time * 0.012, 0.0), cloudNoise, filtering) * 0.4;
    let patchy = glitter_patch * glitter_patch;
    var glitter = specular * (0.12 + patchy * 2.2) + tail * 0.1 * patchy;
    if (near_pixel < 0.14 && 1.0 - nh < 0.025 + 10.0 * sea.variance) {
      glitter += glints(p.xz, direction, light, normal, sea.variance, near_pixel) * fresnel_glint(nv_lobe) / 0.9;
    }
    color += sun_disc * glitter * 0.9 * (1.0 - cover);
  }

  // ---- Full-rate Foam Lighting ----
  if (cover > 0.001) {
    let face = mix(max(light.y, 0.0), max(dot(normal, light), 0.0), 0.68);
    let exposed = clamp(0.65 + 0.22 * foam.z + 0.13 * cover, 0.0, 1.0);
    let foam_light = (direct * sun_up * sun_seen * face * 0.3183 + skylight * sky_seen) * exposed;
    let thin = cover * (1.0 - cover) * 4.0;
    let foam_colour = vec3f(0.9, 0.93, 0.95) * foam_light;
    color = mix(color, foam_colour, cover);
    color += ambient_light * vec3f(0.05, 0.2, 0.18) * thin * 0.12;
  }

  // ---- Stirred Plankton & Night Bioluminescence ----
  if (stir > 0.01 && atmosphere.scene > 0.7) {
    let cells = sea_field(p.xz * 32.0 + sea.slope * 2.0 + atmosphere.time * 0.45, cloudNoise, filtering);
    let flash = smoothstep(0.63, 0.92, cells) * (1.0 - smoothstep(0.012, 0.035, near_pixel));
    color += mix(vec3f(0.005, 0.24, 0.44), vec3f(0.14, 0.94, 0.78), flash)
      * (0.36 + flash) * stir * stir * smoothstep(0.7, 1.65, atmosphere.scene);
  }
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

  // ---- Awakened Gifts (compiled out when MAGIC_AWAKE = false) ----
  if (MAGIC_AWAKE && (any(atmosphere.magic.xzw > vec3f(0.0)) || atmosphere.waking.z > 0.0 || atmosphere.wakingWave.z + atmosphere.wakingTint.w > 0.0 || atmosphere.wisp.w > 0.0 || atmosphere.lantern.w > 0.0)) {
    let point = SeaPoint(p, metrics, direction, normal, sea.phase, sea.breaking, sea.height, foam, rock.edge, stir, near_pixel, depth, fresnel);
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

  // ---- Aerial Perspective ----
  color = mix(color, sky, 1.0 - exp(-distance * 0.00008));

  // ---- Unified Submerged Beer-Lambert Blend ----
  if (surface.w > 0.0) {
    let incidence = clamp(-direction.y, 0.0, 1.0);
    let transmission = coverage * exp(-max(sub_path, 0.0) * vec3f(3.1, 1.05, 0.76))
      * (1.0 - 0.98 * pow(1.0 - incidence, 5.0)) * (1.0 - clamp(rock.foam, 0.0, 1.0));
    color = mix(surface.rgb, mix(color, surface.rgb, transmission), smoothstep(-rim, rim, sub_path));
  } else {
    // Star path & smeared lightning reflection on sea pixels.
    if (MAGIC_AWAKE && atmosphere.magic.y > 0.0 && night > 0.01 && ray.y <= -0.001) {
      color += star_path(ray, night);
    }
    if (atmosphere.bolt.w > 0.0 && ray.y < 0.0) {
      let pixel_ang = 1.0 / (0.9 * min(atmosphere.resolution.y, 1300.0));
      let foot = normalize(vec3f(atmosphere.bolt.x, 0.0, atmosphere.bolt.z));
      let brightness = atmosphere.bolt.w * 60.0 * max(atmosphere.light.w, 0.6);
      let mirror_r = vec3f(ray.x, -ray.y, ray.z);
      let rows = sea_hash22(vec2f(floor(-ray.y * atmosphere.resolution.y * 0.6), 7.0)).x;
      color += lightning_bolt(mirror_r, foot, atmosphere.bolt.y, atmosphere.optics.w, pixel_ang * 5.0) * brightness
        * 0.03 * (0.25 + rows * rows * 1.5);
    }
  }

  // Unified wisp & spray overlay.
  if (unified && atmosphere.wisp.w > 0.0) {
    let coast = vec3f((ray.x + ray.z) * 0.707107, ray.y, (ray.z - ray.x) * 0.707107);
    let offset = atmosphere.wisp.xyz - eye;
    let along = dot(coast, offset);
    if (along > 0.0 && (surface.w == 0.0 || along < surface.w)) {
      let r = length(offset - along * coast) / max(0.035, along * 0.004);
      color += atmosphere.wispColour.rgb * atmosphere.wisp.w * (5.0 * exp(-r * r) + 0.65 * exp(-0.55 * r));
    }
  }
  if (mask.a > 0.0) {
    let fill = skylight + atmosphere.light.rgb * max(sunlight_w.y, 0.0) * 0.31831;
    color = color * (1.0 - mask.a) + fill * (mask.g * vec3f(0.84, 0.94, 1.0) + mask.b * vec3f(0.52, 0.37, 0.2));
  }
  color += max(0.0, mask.g + mask.b - mask.a - 0.004) * vec3f(1.8, 0.98, 0.19);

  let local = mix(1.0 - smoothstep(-0.18, 0.0, ray.y), 1.0 - smoothstep(25.0, 120.0, surface.w), coverage);
  return ShadeResult(color, local, uv);
}

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4f {
  let res = shade_sea_pixel(in);
  let night = smoothstep(1.0, 2.0, atmosphere.scene);
  let dither = (sea_hash22(floor(res.uv * atmosphere.resolution)).x - 0.5) / 255.0;
  return vec4f(tonemap(res.color, tone_adapt(night, atmosphere.weather.w), res.local) + dither, 1.0);
}

// Optional TSR-ready entry point: outputs linear HDR radiance and exact
// screen-space motion vectors (UV delta: current_uv - prev_uv, unjittered).
struct TsrOut {
  @location(0) hdr: vec4f,
  @location(1) motion: vec2f,
};

@fragment
fn fs_main_tsr(in: VsOut) -> TsrOut {
  let res = shade_sea_pixel(in);
  let ndc_curr = in.clip_curr.xy / max(in.clip_curr.w, 1e-4) - seaFrame.lean_jitter.zw;
  let ndc_prev = in.clip_prev.xy / max(in.clip_prev.w, 1e-4) - seaFrame.prev_lean_pad.zw;
  let uv_curr = vec2f(ndc_curr.x * 0.5 + 0.5, 0.5 - ndc_curr.y * 0.5);
  let uv_prev = vec2f(ndc_prev.x * 0.5 + 0.5, 0.5 - ndc_prev.y * 0.5);
  return TsrOut(vec4f(res.color, 1.0), uv_curr - uv_prev);
}
