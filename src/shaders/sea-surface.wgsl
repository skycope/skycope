// Full-featured Wake / Contact sea pipeline (Bucket 3: ONLY triangles touching
// active boat/cat/animal wakes, or rock/all triangles when rockSplit/split is OFF).
// Zero triangles run this pipeline in open, storm, back, night, shore, or rocks!
// Stays strictly within default WebGPU 16 sampled textures per stage (Windows/Android).
// Also exports fs_main_tsr (HDR color + motion vector) for downstream TSR.
import { Atmosphere, view_ray } from "./view.wgsl";
import { SEA_TILE } from "./spectrum.wgsl";
import { tonemap, tone_adapt } from "./tone.wgsl";
import { equatorial_from_local, catalog_stars } from "./night.wgsl";
import { lightning_bolt } from "./phenomena.wgsl";
import { rock_sea, rock_hides, RockSea, RockHit, RockHits, ROCK_SUPPORT } from "./rocks.wgsl";
import { cat_near, cat_sea, movers_near, movers_sea, boat_hull, boat_sea_parts, hull_mirror, hull_radiance, hull_sunk, hull_shade, hull_dry, Hull } from "./wake.wgsl";
import { archipelago_sun } from "./archipelago.wgsl";
import { SeaPoint, tideglow, lamp_on_sea, waking_on_sea, wave_on_sea, wisp_on_sea, lantern_on_sea } from "./sea-magic.wgsl";
import {
  SeaMeshFrame, SeaVertex, Sea,
  PATCH_VERTS, ABSORPTION, SCATTERING, TAU,
  SHORE_INLAND_CUTOFF,
  SW_WAVES, SW_CAPILLARIES, SW_FOAM, SW_GLITTER, SW_ROCKS, SW_WAKES, SW_UPSAMPLE, SW_SPLIT, SW_MAGIC,
  SW_ROCK_TRANSPORT, SW_ROCK_SPLIT, SW_TRI_SPLIT, SW_LACE_TEX, sw_on, patch_tri_verts,
  VF_ROCK_COLLAR, VF_WAKE, VF_WAKE_HULL, VF_WAKE_TRAIL, VF_WAKE_CAT, VF_WAKE_MOVERS, VF_WAKE_MIRROR,
  shore_metrics, seabed_depth, sea_swash, sea_swash_line,
  sea_footprint, sea_wind_surface, sea_surf_breaker, sea_capillaries,
  sea_foam_cover_tex, sea_sun_path, ripple_light, clear_shelf, bed_absorption, shoal_onset, sand_bounce, rock_lace,
  sea_rock_lists, sea_local_slots, sea_rock_traces, sea_rock_sunk_trace, sea_rock_radiance, submerged_stone,
  sea_all_finite, sea_field, sea_value_noise, sea_hash22,
  sea_smooth_reflection,
  sea_near_caustics, sea_kelp_seen,
} from "./sea-common.wgsl";

@group(0) @binding(0) var<uniform> atmosphere: Atmosphere;
@group(0) @binding(1) var<uniform> seaFrame: SeaMeshFrame;
@group(0) @binding(2) var<storage, read> vertices: array<SeaVertex>;
@group(0) @binding(3) var<storage, read> vertexFlags: array<u32>;
@group(0) @binding(4) var filtering: sampler;
@group(0) @binding(5) var clampSampler: sampler;
@group(0) @binding(6) var cloudNoise: texture_3d<f32>;     // 1
@group(0) @binding(7) var skyTexture: texture_2d<f32>;     // 2
@group(0) @binding(8) var starCatalog: texture_2d<f32>;    // 3
@group(0) @binding(9) var waves0: texture_2d<f32>;         // 4
@group(0) @binding(10) var waves1: texture_2d<f32>;        // 5
@group(0) @binding(11) var waves2: texture_2d<f32>;        // 6
@group(0) @binding(12) var waves3: texture_2d<f32>;        // 7
@group(0) @binding(13) var foamLayer: texture_2d<f32>;     // 8
@group(0) @binding(14) var foamLaceTex: texture_2d<f32>;   // 9
@group(0) @binding(15) var shoreRocks: texture_2d<f32>;    // 10
@group(0) @binding(16) var shoreGrid: texture_2d<u32>;     // 11
@group(0) @binding(17) var catWake: texture_2d<f32>;       // 12
@group(0) @binding(18) var islandTable: texture_2d<f32>;   // 13
@group(0) @binding(19) var envReflTex: texture_2d<f32>;    // 14
@group(0) @binding(20) var bedTransTex: texture_2d<f32>;   // 15
@group(0) @binding(21) var rockShadowTex: texture_2d<f32>; // 16 (<= 16 WebGPU default limit!)

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) world_pos: vec3f,
  @location(1) clip_curr: vec4f,
  @location(2) clip_prev: vec4f,
  @location(3) swell_data: vec4f,
  @location(4) shore_meta: vec4f,
  // The wake parts any corner reaches (VF_WAKE_*; all when not split by triangle).
  @location(5) @interpolate(flat) wake_bits: u32,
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
  let f0 = vertexFlags[base + tv.x];
  let f1 = vertexFlags[base + tv.y];
  let f2 = vertexFlags[base + tv.z];
  let inland_all = max_off < SHORE_INLAND_CUTOFF - sv.shore_meta.y * 0.35 - 0.25;
  var drop_tri = inland_all;
  let flags = seaFrame.counts.z;
  var wake_bits = VF_WAKE_HULL | VF_WAKE_TRAIL | VF_WAKE_CAT | VF_WAKE_MOVERS | VF_WAKE_MIRROR;
  if (!drop_tri && sw_on(flags, SW_SPLIT) && sw_on(flags, SW_TRI_SPLIT)) {
    let f_or = f0 | f1 | f2;
    let want_wake = (f_or & VF_WAKE) != 0u;
    let want_rock_here = !sw_on(flags, SW_ROCK_SPLIT) && (f_or & VF_ROCK_COLLAR) != 0u;
    drop_tri = !(want_wake || want_rock_here);
    wake_bits = f_or;
  }
  if (drop_tri) {
    return VsOut(vec4f(0.0, 0.0, 0.0, 1.0), sv.world_disp.xyz, sv.clip_pos, sv.prev_clip, sv.swell_data, sv.shore_meta, 0u);
  }
  return VsOut(sv.clip_pos, sv.world_disp.xyz, sv.clip_pos, sv.prev_clip, sv.swell_data, sv.shore_meta, wake_bits);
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

fn surf_foam(p: vec2f, metrics: vec4f, sea: Sea, pixel: f32, rock: RockSea, use_lace_tex: bool) -> vec3f {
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
    let s = sea_swash(metrics.w, -metrics.x, time, atmosphere.swell, pixel);
    let rafts = smoothstep(0.35, 0.7, sea_value_noise(p * 0.8 + vec2f(time * 0.05, metrics.x * 2.2 - time * 0.1)));
    let near_front = 1.0 - smoothstep(0.08, 0.5, s.w);
    density = max(density, s.y * mix(rafts * 0.8, 1.0, near_front));
    bubbles = max(bubbles, s.y * 0.35);
    agitation = max(agitation, s.y * s.x * 0.8);
    line = sea_swash_line(metrics.w, -metrics.x, s, time, pixel);
    if (clear_shelf(seaFrame.counts.z)) {
      density = max(density, line);
      line *= 0.16 + 0.27 * rafts;
    }
  }
  let collar = rock.foam > density;
  density = max(density, rock.foam);
  bubbles = max(bubbles, rock.bubbles);
  agitation = max(agitation, rock.bubbles * 0.8);
  if (density < 0.01) { return vec3f(line * 0.95, bubbles, agitation); }
  let drift = sea.excursion * sin(sea.phase) * (1.0 - smoothstep(15.0, 24.0, offshore));
  let coords = select(p - metrics.yz * drift, rock.lace, collar);
  let froth = smoothstep(0.12, 1.0, rock.foam) * rock.bubbles * 0.62;
  // select evaluates both arguments. Skip the unused lace, including its
  // nine-cell Voronoi search, before entering the function.
  let lazy = (seaFrame.counts.z & 32768u) != 0u;
  var analytic = 0.0;
  var baked = 0.0;
  if (!lazy || !use_lace_tex) { analytic = foam_cover(coords, density, time, pixel); }
  if (!lazy || use_lace_tex) { baked = sea_foam_cover_tex(coords, density, time, pixel, foamLaceTex, filtering); }
  let cov = select(analytic, baked, use_lace_tex);
  return vec3f(max(cov, max(line, froth)) * 0.95, bubbles, agitation);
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

struct ShadeResult {
  color: vec3f,
  local: f32,
  uv: vec2f,
};

fn shade_sea_pixel(in: VsOut) -> ShadeResult {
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
  let uv_t = in.pos.xy / (seaFrame.transport_size.xy * 2.0);
  let flags = seaFrame.counts.z;
  let rocks_on = sw_on(flags, SW_ROCKS);
  let rock_transport_on = sw_on(flags, SW_ROCK_TRANSPORT) && sw_on(flags, SW_UPSAMPLE);

  var lists = vec4u(0u);
  if (metrics.x < ROCK_SUPPORT) {
    lists = sea_rock_lists(p.xz, shoreGrid, flags);
    let slots = lists.xy;
    if (slots.y != 0u && rock_hides(eye, direction, distance, slots, shoreGrid, shoreRocks)) {
      let sky_r = textureSampleLevel(skyTexture, clampSampler, uv, 0.0).rgb;
      return ShadeResult(sky_r, 1.0 - smoothstep(-0.18, 0.0, direction.y), uv);
    }
  }

  let forward_c = seaFrame.forward_aspect.xyz;
  let right_c = seaFrame.right_near.xyz;
  let up_c = seaFrame.up_resy.xyz;
  let res_y = seaFrame.up_resy.w;
  let footprint = sea_footprint(direction, distance, forward_c, right_c, up_c, res_y);
  let near_pixel = max(length(footprint[0]), length(footprint[1]));
  let offshore = max(0.0, metrics.x);
  let depth = seabed_depth(offshore, metrics.w);
  let speed = length(atmosphere.wind);

  var sea = sea_wind_surface(
    p.xz, depth, in.swell_data, in.shore_meta.w, footprint, speed, atmosphere.wind * atmosphere.time, 1.0,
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

  // ---- Sharp full-rate contacts: boulders, boat hull, cat & animal wakes ----
  var rock: RockSea;
  rock.edge = 99.0;
  var local_slope = vec2f(0.0);
  let slots = sea_local_slots(lists.z);
  if (rocks_on && metrics.x > -1.6 && metrics.x < ROCK_SUPPORT && slots.y != 0u) {
    rock = rock_sea(p.xz, near_pixel, atmosphere.time, speed, atmosphere.swell, slots, shoreGrid, shoreRocks);
    let calm_r = 1.0 - rock.shelter * 0.7;
    sea.slope = sea.slope * calm_r + rock.slope;
    local_slope += rock.slope;
    sea.height += rock.height;
    sea.variance = sea.variance * calm_r + rock.variance;
  }

  var stir = 0.0;
  var hull: Hull;
  hull.pose.w = -100.0;
  // How close this water lies under the hull's side (wake.wgsl: its
  // occlusion, uneven along the planking): the soft dark line at the wood.
  var bed_shade = 0.0;
  var hull_contact = 0.0;
  // The hull's water, shadow and sunk body reach here (else at most its mirror).
  let at_hull = (in.wake_bits & VF_WAKE_HULL) != 0u;
  if (sw_on(flags, SW_WAKES)) {
    let along_path = (in.wake_bits & VF_WAKE_TRAIL) != 0u;
    let boat_here = at_hull || along_path || (in.wake_bits & VF_WAKE_MIRROR) != 0u;
    if ((boat_here || (in.wake_bits & VF_WAKE_CAT) != 0u) && cat_near(p.xz, catWake)) {
      if (boat_here) { hull = boat_hull(p.xz, catWake); }
      if (hull.near > 0.0) {
        let boat = boat_sea_parts(p.xz, near_pixel, atmosphere.time, catWake, hull, at_hull, along_path);
        let terms = vec4f(boat.height, boat.slope, boat.variance) + vec4f(boat.foam, boat.bubbles, boat.occlusion, 0.0);
        if (sea_all_finite(terms)) {
          sea.height += boat.height;
          sea.slope += boat.slope;
          local_slope += boat.slope;
          sea.variance += boat.variance;
          if (boat.foam > rock.foam) { rock.foam = boat.foam; rock.lace = boat.lace; }
          rock.bubbles = max(rock.bubbles, boat.bubbles);
          rock.occlusion = max(rock.occlusion, boat.occlusion);
          hull_contact = boat.occlusion;
          rock.edge = min(rock.edge, boat.edge);
          if (MAGIC_AWAKE) { stir = clamp(max(boat.foam, boat.bubbles) + length(boat.slope) * 3.0, 0.0, 1.5); }
        } else {
          hull.pose.w = -100.0;
        }
        // Past the hull's reach and out of its mirror: no hull here.
        if ((in.wake_bits & (VF_WAKE_HULL | VF_WAKE_MIRROR)) == 0u) { hull.pose.w = -100.0; }
        // No sea inside the boat: only where it would stand above the
        // bottom boards (7 cm over the waterline). Lower, the boards hide it
        // anyway, and a hull lifting its bow keeps the sea under its keel.
        if (at_hull && p.y > hull.pose.w + 0.03 && hull_dry(p.xz, hull)) { discard; }
      }
      var cat: RockSea;
      cat.edge = 99.0;
      if ((in.wake_bits & VF_WAKE_CAT) != 0u) { cat = cat_sea(p.xz, near_pixel, atmosphere.time, catWake); }
      let terms = vec4f(cat.height, cat.slope, cat.variance) + vec4f(cat.foam, cat.bubbles, cat.occlusion, 0.0);
      if ((in.wake_bits & VF_WAKE_CAT) != 0u && sea_all_finite(terms)) {
        sea.height += cat.height;
        sea.slope += cat.slope;
        local_slope += cat.slope;
        sea.variance += cat.variance;
        if (cat.foam > rock.foam) { rock.foam = cat.foam; rock.lace = cat.lace; }
        rock.edge = min(rock.edge, cat.edge);
        rock.bubbles = max(rock.bubbles, cat.bubbles);
        if (clear_shelf(flags)) { bed_shade = max(bed_shade, cat.occlusion); }
        rock.occlusion = max(rock.occlusion, cat.occlusion);
        stir = max(stir, clamp(max(cat.foam, cat.bubbles) + length(cat.slope) * 3.0, 0.0, 1.5));
      }
    }
    if ((in.wake_bits & VF_WAKE_MOVERS) != 0u && movers_near(p.xz, catWake)) {
      let them = movers_sea(p.xz, near_pixel, atmosphere.time, catWake);
      let terms = vec4f(them.height, them.slope, them.variance) + vec4f(them.foam, them.bubbles, them.occlusion, them.shelter);
      if (sea_all_finite(terms)) {
        let still = 1.0 - them.shelter;
        sea.slope = sea.slope * still + them.slope;
        local_slope += them.slope;
        sea.variance = sea.variance * still + them.variance;
        sea.height += them.height;
        if (them.foam > rock.foam) { rock.foam = them.foam; rock.lace = them.lace; }
        rock.edge = min(rock.edge, them.edge);
        rock.bubbles = max(rock.bubbles, them.bubbles);
        if (clear_shelf(flags)) { bed_shade = max(bed_shade, them.occlusion); }
        rock.occlusion = max(rock.occlusion, them.occlusion);
        stir = max(stir, clamp(max(them.foam, them.bubbles) + length(them.slope) * 3.0, 0.0, 1.5));
      }
    }
  }

  if (abs(rock.edge) < 0.38 && near_pixel < 0.05) {
    let fizz = sea_field(p.xz * 24.0 + sea.slope * 1.6 + atmosphere.time * 0.38, cloudNoise, filtering);
    let fringe = exp(-abs(rock.edge + 0.044 * (fizz - 0.5)) * 13.0);
    rock.foam = clamp(rock.foam * (0.57 + 0.72 * fizz) + fringe * fizz * (0.22 + 0.33 * sea.breaking), 0.0, 1.0);
    rock.bubbles = max(rock.bubbles, fringe * (1.0 - fizz));
  }
  rock = rock_lace(rock, atmosphere.time, flags, cloudNoise, filtering);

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
  let slope_share = min(sea.variance, 0.003 + 0.00512 * max(speed, 2.0)) * 0.5;
  let facing = min(slope_share / elevation, sqrt(slope_share) * 0.8) * grazing;
  let toward = -direction.xz / max(length(direction.xz), 0.0001);
  let seen_normal = normalize(normal + vec3f(toward.x, 0.0, toward.y) * facing);
  let nv = clamp(dot(seen_normal, view), 0.01, 1.0);
  let reflected = reflect(direction, seen_normal);
  let fresnel = 0.02 + 0.98 * pow(1.0 - nv, 5.0);

  let foam = select(vec3f(0.0), surf_foam(p.xz, metrics, sea, near_pixel, rock, sw_on(flags, SW_LACE_TEX)), sw_on(flags, SW_FOAM));
  let cover = foam.x;

  // ---- Hardware valid-weighted bilinear transport join ----
  var reflection = skylight;
  var bed_colour = vec3f(0.0);
  var kelp = 0.0;
  var rock_shadow = 0.0;
  if (sw_on(flags, SW_UPSAMPLE)) {
    let env_s = textureSampleLevel(envReflTex, clampSampler, uv_t, 0.0);
    let bed_s = textureSampleLevel(bedTransTex, clampSampler, uv_t, 0.0);
    if (env_s.a > 0.01) {
      let inv_a = 1.0 / env_s.a;
      let env_w = sea_smooth_reflection(envReflTex, clampSampler, uv_t, seaFrame.transport_size.xy, env_s, distance);
      reflection = env_w.rgb / max(env_w.a, 1e-4);
      bed_colour = bed_s.rgb * inv_a;
      kelp = bed_s.a * inv_a;
    } else {
      reflection = textureSampleLevel(skyTexture, clampSampler, uv, 0.0).rgb;
    }
    if (rock_transport_on) {
      rock_shadow = textureSampleLevel(rockShadowTex, clampSampler, uv_t, 0.0).r;
    }
  } else {
    reflection = textureSampleLevel(skyTexture, clampSampler, uv, 0.0).rgb;
  }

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
        let bent_sky = textureSampleLevel(skyTexture, clampSampler, ruv, 0.0).rgb;
        reflection = mix(reflection, bent_sky, smoothstep(0.03, 0.14, sqrt(local_slope2)) * 0.55);
      }
    }
  }

  let near_rocks = rocks_on && lists.y != 0u;
  let refracted = refract(direction, normal, 0.7519);
  var sunk: RockHit;
  sunk.t = 1e6;
  var extra_shadow = 0.0;
  if (near_rocks) {
    if (rock_transport_on) {
      let below = select(lists.xy, sea_local_slots(lists.w), p.y <= 0.5 && refracted.y <= -0.6);
      if (below.y != 0u) { sunk = sea_rock_sunk_trace(p, refracted, below, shoreGrid, shoreRocks); }
    } else {
      let traced = sea_rock_traces(p, light, reflected, refracted, sqrt(max(sea.variance, 0.0)), lists.xy, shoreGrid, shoreRocks);
      if (traced.mirrored.cover > 0.0) {
        reflection = mix(reflection, sea_rock_radiance(traced.mirrored, light, direct * sun_up, skylight), traced.mirrored.cover);
      }
      rock_shadow = traced.shadow;
      extra_shadow = traced.shadow;
      sunk = traced.sunk;
    }
  }

  if (hull.pose.w > -50.0) {
    let mirrored = hull_mirror(p, reflected, hull);
    if (mirrored.x > 0.0) {
      reflection = mix(reflection, hull_radiance(mirrored, light, direct * sun_up, skylight), mirrored.x);
    }
  }

  let distant_light_seen = archipelago_sun(islandTable);
  let sun_seen = (1.0 - rock_shadow) * distant_light_seen;
  let sky_seen = 1.0 - rock.occlusion * 0.5;
  let caustic_clear = clamp(atmosphere.ocean.w * 1.4 - 0.4, 0.0, 1.0) * (1.0 - smoothstep(0.4, 0.9, atmosphere.weather.w));
  let luma = vec3f(0.2126, 0.7152, 0.0722);
  bed_colour *= sea_near_caustics(p, direction, normal, depth, distance, light, sea, near_pixel,
    caustic_clear, dot(direct, luma) * sun_up * sun_seen, dot(skylight, luma), flags, waves1, waves2, waves3, filtering);

  let down = max(-refracted.y, 0.05);
  let path = min(depth / down, 60.0);
  var column_path = path;

  let hull_below = at_hull && hull.pose.w > -50.0;
  if (foam.y > 0.01 || extra_shadow > 0.005 || rock.occlusion > 0.005 || hull_below) {
    let sun_down = refract(-light, vec3f(0.0, 1.0, 0.0), 0.7519);
    var h_shade = 1.0 - bed_shade;
    if (hull_below) {
      let bed = p.xz + refracted.xz * path;
      let bm = shore_metrics(bed);
      let bd = seabed_depth(max(0.0, bm.x), bm.w);
      h_shade *= hull_shade(bed, bd, -sun_down, hull);
    }
    let sun_rgb = direct * sun_up * max(light.y, 0.0) * 0.3183 * exp(-ABSORPTION * depth / max(-sun_down.y, 0.2)) * distant_light_seen;
    let sky_rgb = skylight * exp(-ABSORPTION * depth * 1.2);
    let sun_mul = (1.0 - foam.y * 0.5) * (1.0 - extra_shadow) * h_shade;
    bed_colour *= (sun_rgb * sun_mul + sky_rgb * sky_seen) / max(sun_rgb + sky_rgb, vec3f(1e-5));
  }

  if (near_rocks && sunk.cover > 0.0 && sunk.t < path) {
    let hit_depth = max(-sunk.y, 0.04);
    let sun_down = refract(-light, vec3f(0.0, 1.0, 0.0), 0.7519);
    let lit = direct * sun_up * sun_seen * max(dot(sunk.normal, light), 0.0) * 0.3183 * exp(-bed_absorption(flags) * hit_depth / max(-sun_down.y, 0.2))
      + skylight * sky_seen * (0.55 + 0.45 * sunk.normal.y) * exp(-bed_absorption(flags) * hit_depth * 1.2);
    let bounce = direct * sun_up * sun_seen * max(light.y, 0.0) * 0.3183 * exp(-bed_absorption(flags) * hit_depth * 2.0)
      * sand_bounce(sunk.normal, flags);
    let stone = submerged_stone(sunk, hit_depth, path, flags);
    bed_colour = mix(bed_colour, stone.rgb * (lit + bounce), stone.a);
    column_path = mix(path, sunk.t, stone.a);
  }

  if (hull_below) {
    let sunk_hull = hull_sunk(p, refracted, hull);
    if (sunk_hull.x > 0.0 && sunk_hull.y < column_path) {
      let lit = skylight * sky_seen * 0.3 * exp(-ABSORPTION * sunk_hull.z * 1.2) + direct * sun_up * sun_seen * 0.02;
      bed_colour = mix(bed_colour, vec3f(0.12, 0.035, 0.022) * lit, sunk_hull.x);
      column_path = mix(column_path, sunk_hull.y, sunk_hull.x);
    }
  }

  let column_t = exp(-(bed_absorption(flags) + SCATTERING) * column_path);
  let ambient_light = direct * sun_up * sun_seen * (0.4 + 0.6 * max(light.y, 0.0)) * 0.3183 + skylight * sky_seen;
  let backscatter = vec3f(0.0025, 0.0032, 0.0030);
  let inscatter_light = ambient_light * 0.33 * backscatter / (ABSORPTION + backscatter);
  var transmitted = bed_colour * column_t + inscatter_light * (1.0 - column_t);

  let turbid = (1.0 - smoothstep(0.4, 2.2, depth)) * 0.12;
  let milk = max(foam.y, turbid * sea.breaking);
  if (milk > 0.005) {
    transmitted = mix(transmitted, ambient_light * exp(-ABSORPTION * (1.2 + depth * 0.5)) * mix(vec3f(0.72), vec3f(0.78, 0.72, 0.56), turbid * 2.0), milk * 0.18);
  }
  if (kelp > 0.005) {
    let kelp_seen = sea_kelp_seen(direct * sun_up * max(normal.y * light.y, 0.0) * 0.3183 + skylight, kelp, flags);
    transmitted = mix(transmitted, kelp_seen.rgb, kelp_seen.a);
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
  let shoal = shoal_onset(depth, flags) * (1.0 - smoothstep(2.5, 9.0, depth));
  transmitted *= mix(vec3f(1.0), vec3f(0.68, 1.055, 1.1), shoal);

  var color = mix(transmitted, reflection, fresnel * (1.0 - kelp * 0.6));
  color *= 1.0 - 0.4 * hull_contact * sqrt(hull_contact);

  if (sw_on(flags, SW_GLITTER)) {
    let sun_disc = direct * sun_up * (1.0 - night * 0.2) * sun_seen;
    if (max(sun_disc.r, max(sun_disc.g, sun_disc.b)) > 0.00001) {
      let ripples = ripple_light(flags) && night < 0.5;
      let glitter = sea_sun_path(p.xz, view, light, normal, sea.variance, near_pixel,
        atmosphere.time, ripples, cloudNoise, filtering);
      color += sun_disc * glitter * 0.9 * (1.0 - cover);
    }
  }

  if (cover > 0.001) {
    let face = mix(max(light.y, 0.0), max(dot(normal, light), 0.0), 0.68);
    let exposed = clamp(0.65 + 0.22 * foam.z + 0.13 * cover, 0.0, 1.0);
    let foam_light = (direct * sun_up * sun_seen * face * 0.3183 + skylight * sky_seen) * exposed;
    let thin = cover * (1.0 - cover) * 4.0;
    color = mix(color, vec3f(0.9, 0.93, 0.95) * foam_light, cover);
    color += ambient_light * vec3f(0.05, 0.2, 0.18) * thin * 0.12;
  }

  if (sw_on(flags, SW_MAGIC)) {
    if (stir > 0.01 && atmosphere.scene > 0.7) {
      var flash = 0.0;
      if (ripple_light(flags)) {
        // Crossfade two stationary cell sizes. Using q / pixel here would
        // drag the entire pattern across the wake when the eye moves.
        let pixel = near_pixel * seaFrame.up_resy.w / seaFrame.transport_size.w;
        let coarse = smoothstep(0.005, 0.014, pixel);
        let drift = sea.slope * 0.6 + atmosphere.time * 0.45;
        if (coarse < 1.0) {
          let fine = sea_field(p.xz * 32.0 + drift, cloudNoise, filtering);
          flash = (1.0 - coarse) * smoothstep(0.63, 0.92, fine);
        }
        if (coarse > 0.0 && pixel < 0.05) {
          let wide = sea_field(p.xz * 9.7 + drift, cloudNoise, filtering);
          flash += coarse * smoothstep(0.67, 0.95, wide) * (1.0 - smoothstep(0.017, 0.05, pixel));
        }
      } else {
        let cells = sea_field(p.xz * 32.0 + sea.slope * 2.0 + atmosphere.time * 0.45, cloudNoise, filtering);
        flash = smoothstep(0.63, 0.92, cells) * (1.0 - smoothstep(0.012, 0.035, near_pixel));
      }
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
    if (MAGIC_AWAKE && (any(atmosphere.magic.xzw > vec3f(0.0)) || atmosphere.waking.z > 0.0 || atmosphere.wakingWave.z + atmosphere.wakingTint.w > 0.0 || atmosphere.wisp.w > 0.0 || atmosphere.lantern.w > 0.0)) {
      let point = SeaPoint(p, metrics, direction, normal, sea.phase, sea.breaking, sea.height, foam, rock.edge, stir, near_pixel, depth, fresnel);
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

  let air = 1.0 - exp(-distance * 0.00008);
  if (air > 0.005) {
    let sky = textureSampleLevel(skyTexture, clampSampler, uv, 0.0).rgb;
    color = mix(color, sky, air);
  }

  if ((MAGIC_AWAKE && atmosphere.magic.y > 0.0 && night > 0.01) || atmosphere.bolt.w > 0.0) {
    let ray_w = view_ray(uv, atmosphere.resolution, atmosphere.pointer, atmosphere.flight.w, atmosphere.pitch);
    if (MAGIC_AWAKE && atmosphere.magic.y > 0.0 && night > 0.01 && ray_w.y <= -0.001) {
      color += star_path(ray_w, night);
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

  let local = 1.0 - smoothstep(-0.18, 0.0, direction.y);
  return ShadeResult(color, local, uv);
}

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4f {
  let res = shade_sea_pixel(in);
  let night = smoothstep(1.0, 2.0, atmosphere.scene);
  let dither = (sea_hash22(floor(res.uv * atmosphere.resolution)).x - 0.5) / 255.0;
  return vec4f(tonemap(res.color, tone_adapt(night, atmosphere.weather.w), res.local) + dither, 1.0);
}

struct TsrOut {
  @location(0) color: vec4f,
  @location(1) motion: vec2f,
};

@fragment
fn fs_main_tsr(in: VsOut) -> TsrOut {
  let res = shade_sea_pixel(in);
  let curr_ndc = in.clip_curr.xy / max(in.clip_curr.w, 1e-5) - seaFrame.lean_jitter.zw;
  let prev_ndc = in.clip_prev.xy / max(in.clip_prev.w, 1e-5) - seaFrame.prev_lean_pad.zw;
  let curr_uv = vec2f(curr_ndc.x * 0.5 + 0.5, 0.5 - curr_ndc.y * 0.5);
  let prev_uv = vec2f(prev_ndc.x * 0.5 + 0.5, 0.5 - prev_ndc.y * 0.5);
  return TsrOut(vec4f(res.color, 1.0), curr_uv - prev_uv);
}
