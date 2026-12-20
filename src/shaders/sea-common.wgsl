// Shared pure-WGSL library for the clipmap + frequency-decoupled sea.
// Zero @group/@binding declarations so it composes cleanly across compute and
// render entry shaders.
import { band_variance, cascade_size, SEA_TILE } from "./spectrum.wgsl";
import { RockSea, RockHit, RockHits } from "./rocks.wgsl";

// ---- Shoreline fade constants (keep easy to update with wet-sand work) ----
export const SHORE_INLAND_CUTOFF: f32 = -1.5;
export const SHORE_TRANSPORT_CUTOFF: f32 = -2.6;
export const SHORE_LAND_REFL_MIN: f32 = -0.35;
export const SHORE_LAND_REFL_MAX: f32 = 0.35;
export const UNIFIED_DEPTH_MARGIN: f32 = 0.14;

export const ABSORPTION: vec3f = vec3f(0.8, 0.085, 0.045);
export const SCATTERING: f32 = 0.018;
export const TAU: f32 = 6.283185;
export const PATCH_QUADS: u32 = 8u;
export const PATCH_VERTS_SIDE: u32 = 9u;
export const PATCH_VERTS: u32 = 81u;
export const SKIRT_RING: u32 = 9u;

export const STITCH_NEG_X: u32 = 1u;
export const STITCH_POS_X: u32 = 2u;
export const STITCH_NEG_Z: u32 = 4u;
export const STITCH_POS_Z: u32 = 8u;

// Feature switch bitmasks packed in SeaMeshFrame.counts.z (keep in step with sea-mesh-grid.js).
export const SW_TRANSPORT: u32 = 1u << 0u;
export const SW_WAVES: u32 = 1u << 1u;
export const SW_CAPILLARIES: u32 = 1u << 2u;
export const SW_FOAM: u32 = 1u << 3u;
export const SW_GLITTER: u32 = 1u << 4u;
export const SW_ROCKS: u32 = 1u << 5u;
export const SW_WAKES: u32 = 1u << 6u;
export const SW_UPSAMPLE: u32 = 1u << 7u;
export const SW_SPLIT: u32 = 1u << 8u;
export const SW_MAGIC: u32 = 1u << 9u;
export const SW_ROCK_TRANSPORT: u32 = 1u << 10u;
export const SW_ROCK_SPLIT: u32 = 1u << 11u;
export const SW_TRI_SPLIT: u32 = 1u << 12u;
export const SW_LACE_TEX: u32 = 1u << 13u;
export const SW_LAND_CULL: u32 = 1u << 14u;

// Per-vertex classification bits written by sea-displace.wgsl into vertexFlags[].
export const VF_INLAND: u32 = 1u << 0u;
export const VF_COAST: u32 = 1u << 1u;
export const VF_ROCK_COLLAR: u32 = 1u << 2u;
export const VF_WAKE: u32 = 1u << 3u;
// Which wake parts reach a vertex (sea-displace.wgsl vertex_wake_bits); the
// wake surface runs each part only on triangles with its bit.
export const VF_WAKE_HULL: u32 = 1u << 4u;
export const VF_WAKE_TRAIL: u32 = 1u << 5u;
export const VF_WAKE_CAT: u32 = 1u << 6u;
export const VF_WAKE_MOVERS: u32 = 1u << 7u;
// Only the hull's topsides in the mirror reach (not its water, shadow or sunk body).
export const VF_WAKE_MIRROR: u32 = 1u << 8u;

export fn sw_on(flags: u32, bit: u32) -> bool {
  return (flags & bit) != 0u;
}

// Non-indexed triangle vertex lookup matching buildPatchIndices() in sea-mesh-grid.js.
// Returns (i0, i1, i2, corner) in 0..80 so vs_main can inspect all 3 vertices of a
// triangle and collapse wholly-inland triangles cleanly to zero area before rasterization.
export fn patch_tri_verts(vid: u32) -> vec4u {
  let tri = vid / 3u;
  let corner = vid - tri * 3u;
  let quad = tri >> 1u;
  let half = tri & 1u;
  let iz = quad >> 3u;
  let ix = quad & 7u;
  let a = iz * 9u + ix;
  let b = a + 1u;
  let c = a + 9u;
  let d = a + 10u;
  let even = ((ix + iz) & 1u) == 0u;
  var i0: u32;
  var i1: u32;
  var i2: u32;
  if (even) {
    if (half == 0u) { i0 = a; i1 = c; i2 = d; }
    else            { i0 = a; i1 = d; i2 = b; }
  } else {
    if (half == 0u) { i0 = a; i1 = c; i2 = b; }
    else            { i0 = b; i1 = c; i2 = d; }
  }
  return vec4u(i0, i1, i2, corner);
}

// 48-byte patch descriptor uploaded each frame after CPU frustum + inland cull.
export struct SeaPatch {
  origin_cell: vec4f,
  skirt_edge: vec4f,
  flags: vec4u,
};

// 80-byte pre-displaced vertex shared by sea-transport and all 3 sea-surface buckets.
// Carries broad analytical swell slope/variance/height so fragment shaders skip
// all 6 analytical wave trains (~35 transcendentals + 12 hashes/px).
export struct SeaVertex {
  world_disp: vec4f, // xyz = coast-space world pos (m), w = displacement factor (0..1)
  clip_pos: vec4f,   // current-frame clip pos (Reversed-Z, optional TSR jitter)
  prev_clip: vec4f,  // previous-frame clip pos (TSR motion vectors)
  swell_data: vec4f, // xy = broad swell slope, z = broad swell variance, w = broad swell height
  shore_meta: vec4f, // x = signed offshore (m), y = cellSize (m), z = seabed depth (m), w = breaking swell cos
};

// 416-byte frame-constant uniform block (26 x vec4, 16-byte aligned).
export struct SeaMeshFrame {
  eye_time: vec4f,
  forward_aspect: vec4f,
  right_near: vec4f,
  up_resy: vec4f,
  lean_jitter: vec4f,
  prev_eye_dt: vec4f,
  prev_forward_aspect: vec4f,
  prev_right_pad: vec4f,
  prev_up_pad: vec4f,
  prev_lean_pad: vec4f,
  swell: vec4f,
  wind_seed_res: vec4f,
  shore_k: array<vec4f, 3>,
  shore_t: array<vec4f, 3>,
  ground_k: array<vec4f, 3>,
  ground_g: array<vec4f, 3>,
  counts: vec4u,
  transport_size: vec4f,
};

export struct Sea {
  height: f32,
  slope: vec2f,
  variance: f32,
  swell: f32,
  phase: f32,
  breaking: f32,
  excursion: f32,
};

export fn project_coast_point(
  p: vec3f,
  eye: vec3f,
  forward_c: vec3f,
  right_c: vec3f,
  up_c: vec3f,
  aspect: f32,
  z_near: f32,
  lean: vec2f,
  jitter_ndc: vec2f,
) -> vec4f {
  let rel = p - eye;
  let z_cam = dot(rel, forward_c);
  let x_cam = dot(rel, right_c);
  let y_cam = dot(rel, up_c);
  let cx = (1.8 / aspect) * x_cam - (2.0 * lean.x / aspect) * z_cam + jitter_ndc.x * z_cam;
  let cy = 1.8 * y_cam - (2.0 * lean.y) * z_cam + jitter_ndc.y * z_cam;
  return vec4f(cx, cy, z_near, z_cam);
}

export fn shore_metrics(p: vec2f) -> vec4f {
  let d = p - vec2f(58.0, 70.0);
  let r = max(length(d), 0.001);
  let theta = atan2(d.y, d.x);
  let radius = 62.0 + 14.0 * sin(2.0 * theta + 0.8)
    + 7.0 * sin(3.0 * theta + 2.1) + 3.5 * sin(7.0 * theta + 4.5);
  return vec4f(r - radius, d.x / r, d.y / r, theta * 62.0);
}

export fn seabed_depth(offshore: f32, along: f32) -> f32 {
  let rips = smoothstep(-0.3, 0.5, sin(along * 0.145161 + 0.7 * sin(along * 0.032258)));
  let x = (offshore - 11.0) / 2.6;
  let bar = 0.3 * exp(-x * x) * (0.3 + 0.7 * rips);
  return offshore * 0.06 + max(0.0, offshore - 13.0) * 0.16 + max(0.0, offshore - 30.0) * 0.3
    + max(0.0, offshore - 50.0) * 0.3 - bar;
}

export fn set_envelope(along: f32, time: f32) -> f32 {
  return 0.72 + 0.19 * sin(along * 0.032258 - time * 0.061 + 1.3)
    + 0.1 * sin(along * 0.016129 + time * 0.023)
    + 0.12 * sin(along * 0.112903 - time * 0.13 + 2.4);
}

export fn breaker_warp(psi: f32, beta: f32, q: f32) -> vec2f {
  let psi1 = psi - beta * cos(psi);
  let step1 = psi1 + q * sin(psi1);
  let theta = psi1 + q * sin(step1);
  let derivative = (1.0 + beta * sin(psi)) * (1.0 + q * cos(step1) * (1.0 + q * cos(psi1)));
  return vec2f(theta, derivative);
}

export fn sea_footprint(
  direction: vec3f,
  distance: f32,
  forward_c: vec3f,
  right_c: vec3f,
  up_c: vec3f,
  res_y: f32,
) -> mat2x2f {
  let pixel_angle = max(dot(direction, forward_c), 0.05) / (res_y * 0.9);
  let horizontal = right_c.xz * distance * pixel_angle;
  let vertical = (up_c.xz - direction.xz * up_c.y / min(direction.y, -0.0001)) * distance * pixel_angle;
  return mat2x2f(horizontal, vertical);
}

// Per-pixel wind-sea cascades ONLY: adds waves0..3 onto vertex-interpolated
// broad swells (`swell_data`). Zero analytical swell trig per pixel!
export fn sea_wind_surface(
  p: vec2f,
  depth: f32,
  swell_data: vec4f,
  swell_cos: f32,
  footprint_in: mat2x2f,
  speed: f32,
  wind_run: vec2f,
  filter_scale: f32,
  waves_on: bool,
  waves0: texture_2d<f32>,
  waves1: texture_2d<f32>,
  waves2: texture_2d<f32>,
  waves3: texture_2d<f32>,
  filtering: sampler,
) -> Sea {
  var sea: Sea;
  sea.slope = swell_data.xy;
  sea.variance = max(swell_data.z, 0.0);
  sea.height = swell_data.w;
  sea.swell = swell_cos;
  let f0 = footprint_in[0] * filter_scale;
  let f1 = footprint_in[1] * filter_scale;
  let filter_area = 0.12 * (dot(f0, f0) + dot(f1, f1));
  let felt = smoothstep(0.3, 3.5, depth);
  let band = band_variance(speed);
  var wind_slope = vec2f(0.0);
  var compression = 0.0;
  let weight = vec4f(felt, mix(0.35, 1.0, felt), 1.0, 1.0);
  if (waves_on) {
    // Unrolled 4 cascades (160, 40, 10, 2.5 m) with k^2*filter_area early-out.
    // c = 0 (size = 160 m, k = 0.3927, k^2 = 0.1542)
    {
      let r0 = exp(-0.154213 * filter_area);
      sea.variance += band * (1.0 - r0 * r0);
      if (r0 > 0.01 && weight.x > 0.0) {
        let w = textureSampleLevel(waves0, filtering, p * (1.0 / 160.0), 0.0);
        let g = r0 * weight.x;
        sea.height += w.x * g;
        wind_slope += w.yz * g;
        compression += w.w * g;
      }
    }
    // c = 1 (size = 40 m, k = 1.5708, k^2 = 2.4674)
    {
      let r1 = exp(-2.467401 * filter_area);
      sea.variance += band * (1.0 - r1 * r1);
      if (r1 > 0.01 && weight.y > 0.0) {
        let w = textureSampleLevel(waves1, filtering, p * (1.0 / 40.0), 0.0);
        let g = r1 * weight.y;
        sea.height += w.x * g;
        wind_slope += w.yz * g;
        compression += w.w * g;
      }
    }
    var short_at = p;
    var short_gain = 1.0;
    if (JOINED_WATER) {
      // Short waves wander with place and gusts: a field drifting downwind at
      // about a third of the wind bends their tiles by up to 0.5 m over ~14 m
      // (no 10 m or 2.5 m repeat) and sets cat's-paw patches of rougher water.
      let gust = sea_value_noise2(p * 0.071 - wind_run * 0.021);
      short_at = p + (gust - 0.5) * 1.1;
      short_gain = mix(0.4, 1.45, smoothstep(0.15, 0.85, gust.x * 0.65 + gust.y * 0.35));
    }
    // c = 2 (size = 10 m, k = 6.2832, k^2 = 39.4784)
    {
      let r2 = exp(-39.478418 * filter_area);
      sea.variance += band * (1.0 - r2 * r2);
      if (r2 > 0.01) {
        let w = textureSampleLevel(waves2, filtering, short_at * (1.0 / 10.0), 0.0);
        let g = r2 * mix(1.0, short_gain, 0.5);
        sea.height += w.x * g;
        wind_slope += w.yz * g;
        compression += w.w * g;
      }
    }
    // c = 3 (size = 2.5 m, k = 25.1327, k^2 = 631.6547)
    {
      let r3 = exp(-631.65468 * filter_area);
      sea.variance += band * (1.0 - r3 * r3);
      if (r3 > 0.01) {
        let w = textureSampleLevel(waves3, filtering, short_at * (1.0 / 2.5), 0.0);
        sea.height += w.x * r3 * short_gain;
        wind_slope += w.yz * r3 * short_gain;
      }
    }
    sea.slope += wind_slope / clamp(1.0 - compression * 0.9, 0.45, 1.6);
  } else {
    sea.variance += band * 4.0;
  }
  sea.variance += (0.003 + 0.00512 * max(speed, 2.0)) * 0.332;
  return sea;
}

// Lightweight breaking-train state (phase, breaking, excursion) ONLY evaluated
// on coastal pixels inside the surf zone (offshore < 28 m).
export fn sea_surf_breaker(
  metrics: vec4f,
  depth: f32,
  swell: vec4f,
  time: f32,
) -> vec3f {
  let offshore = max(0.0, metrics.x);
  if (offshore > 28.0) { return vec3f(0.0); }
  let along_coord = metrics.w;
  let shallows = exp(-offshore / 12.0);
  let refracted_distance = offshore + 9.0 * (1.0 - shallows);
  let shoal = clamp(pow(3.7 / max(depth, 0.08), 0.25), 1.0, 2.6);
  let cap = 0.39 * depth + 0.012;
  let k = 0.4;
  let along = swell.x / k;
  let across = sqrt(max(1.0 - along * along, 0.0));
  let grown = swell.w * set_envelope(along_coord, time) * shoal;
  let a = min(grown, cap);
  let breaking = smoothstep(0.75, 1.0, grown / cap);
  let psi = (-refracted_distance * across + along_coord * along) * k - swell.y * time + swell.z;
  let warp = breaker_warp(psi, 0.08 + 0.57 * breaking, 0.25 + 0.5 * breaking);
  let phase = warp.x - TAU * round(warp.x / TAU);
  let b = breaking * smoothstep(0.0, 0.05, grown);
  let excursion = min(a / (k * max(depth, 0.25)), 1.1);
  return vec3f(phase, b, excursion);
}

// Capillary ripples near the eye (matches ocean.wgsl:1388-1415).
export fn sea_capillaries(
  p: vec2f,
  pixel: f32,
  sea_in: Sea,
  wind: vec2f,
  time: f32,
  waves3: texture_2d<f32>,
  filtering: sampler,
) -> Sea {
  var sea = sea_in;
  let speed = length(wind);
  let downwind = select(vec2f(0.8, 0.6), wind / max(speed, 0.001), speed > 0.3);
  var strength = 0.2 + min(speed, 10.0) * 0.035;
  let size = cascade_size(3);
  var slope = vec2f(0.0);
  var resolved = 0.0;
  var scale = 7.3;
  var octaves = select(1, 2, pixel < 0.012);
  if (JOINED_WATER) {
    // Wind chop of 4-10 cm under the capillaries (photo 37): the 2.5 m
    // cascade's finest waves are too weak to break the near water into
    // facets, so it read as smooth swells.
    strength = 0.45 + min(speed, 10.0) * 0.07;
    scale = 1.85;
    octaves = select(2, 3, pixel < 0.012);
  }
  var turn = mat2x2f(vec2f(0.6, 0.8), vec2f(-0.8, 0.6));
  for (var i = 0; i < octaves; i++) {
    let k = TAU * 16.0 * scale / size;
    let keep = exp(-0.65 * (k * pixel) * (k * pixel));
    if (keep > 0.02) {
      let q = turn * (p + downwind * time * 0.06) * scale / size + f32(i) * 0.37;
      let w = textureSampleLevel(waves3, filtering, q, 0.0);
      slope += transpose(turn) * w.yz * strength * keep;
      resolved += keep * keep;
    }
    scale *= 2.35;
    turn = turn * mat2x2f(vec2f(0.28, 0.96), vec2f(-0.96, 0.28));
  }
  sea.slope += slope;
  sea.variance = max(sea.variance * (1.0 - 0.2 * resolved), sea.variance * 0.6);
  return sea;
}

// The reflection image is drawn at about a third of the shown rows: past the near
// water, four taps half a texel out rebuild it smoothly, where one bilinear tap
// shows its texels as steps along every reflected edge. Premultiplied by valid.
export fn sea_smooth_reflection(image: texture_2d<f32>, clamped: sampler, uv: vec2f, size: vec2f, one_tap: vec4f, distance: f32) -> vec4f {
  if (distance < 8.0) { return one_tap; }
  let h = 0.5 / size;
  let sum = textureSampleLevel(image, clamped, uv + vec2f(-h.x, -h.y), 0.0)
    + textureSampleLevel(image, clamped, uv + vec2f(h.x, -h.y), 0.0)
    + textureSampleLevel(image, clamped, uv + vec2f(-h.x, h.y), 0.0)
    + textureSampleLevel(image, clamped, uv + h, 0.0);
  return mix(one_tap, sum * 0.25, smoothstep(8.0, 16.0, distance));
}

export fn sea_mirror_lobe(variance: f32, rows: f32) -> f32 {
  let pixel_angle = 1.0 / (max(rows, 1.0) * 0.9);
  return sqrt(max(variance, 0.0) * 2.0 + pixel_angle * pixel_angle + 0.000036);
}

// Shared GGX + sub-pixel glints helpers.
export fn sea_smith(cosine: f32, a2: f32) -> f32 {
  return 2.0 * cosine / max(cosine + sqrt(a2 + (1.0 - a2) * cosine * cosine), 0.0001);
}

export fn sea_ggx(nh: f32, nv: f32, nl: f32, a2: f32) -> f32 {
  let d = nh * nh * (a2 - 1.0) + 1.0;
  let distribution = a2 / max(3.141593 * d * d, 0.000001);
  return distribution * sea_smith(nv, a2) * sea_smith(nl, a2) / (4.0 * nv);
}

export fn sea_fresnel_glint(nv: f32) -> f32 {
  return 0.02 + 0.98 * pow(1.0 - clamp(nv, 0.0, 1.0), 5.0);
}

export fn sea_glints(p: vec2f, ray: vec3f, light: vec3f, normal: vec3f, variance: f32, pixel: f32) -> f32 {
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

const JOINED_WATER: bool = false;

// xy holds the long list. zw hold offsets/counts for rock_sea and
// sea_rock_sunk_trace. Both fall back to xy outside their valid domain.
export fn sea_rock_lists(p: vec2f, grid: texture_2d<u32>, flags: u32) -> vec4u {
  let c = floor((p - vec2f(-42.0, -30.0)) * 0.5);
  if (any(c < vec2f(0.0)) || any(c >= vec2f(100.0))) { return vec4u(0u); }
  let lists = textureLoad(grid, vec2i(c), 0);
  if (JOINED_WATER && sw_on(flags, 1u << 17u)) {
    let base = i32(lists.z);
    let sub = vec2i(fract((p - vec2f(-42.0, -30.0)) * 0.5) * 4.0);
    let local = textureLoad(grid, vec2i(i32(c.x), base + i32(c.y) * 16 + sub.y * 4 + sub.x), 0);
    return vec4u(lists.xy, local.xy);
  }
  let full = (lists.x << 6u) | lists.y;
  return vec4u(lists.xy, full, full);
}

export fn sea_local_slots(word: u32) -> vec2u {
  return vec2u(word >> 6u, word & 63u);
}

export fn clear_shelf(flags: u32) -> bool {
  return JOINED_WATER && sw_on(flags, 1u << 21u);
}

// Red per metre nearer pure water's, so ankle-deep water over sand stays
// nearly colourless (photo 41); green and blue as ABSORPTION, which the
// inscatter terms assume.
export fn bed_absorption(flags: u32) -> vec3f {
  return select(ABSORPTION, vec3f(0.6, ABSORPTION.g, ABSORPTION.b), clear_shelf(flags));
}

// At a buried foot the return paths converge. Fade the material into
// the sand there so refracting a ray across the join cannot pop a pixel.
export fn submerged_stone(hit: RockHit, depth: f32, path: f32, flags: u32) -> vec4f {
  if (clear_shelf(flags)) {
    let granite = mix(hit.albedo * vec3f(0.79, 0.67, 0.48), vec3f(0.085, 0.096, 0.041), smoothstep(0.08, 0.76, depth));
    return vec4f(granite, hit.cover * smoothstep(0.0, 0.19, path - hit.t));
  }
  return vec4f(mix(hit.albedo * 0.68, vec3f(0.06, 0.075, 0.04), smoothstep(0.08, 0.85, depth)), hit.cover);
}

// Share of the sun on the sand that reaches a submerged rock face by
// bouncing off the bright bed: faces turned down or sideways see it.
export fn sand_bounce(normal: vec3f, flags: u32) -> f32 {
  return select(0.0, 0.12 + 0.33 * (1.0 - normal.y), clear_shelf(flags));
}

// Collar foam round a stone in the clear shallows: torn into lace with
// water showing through, drifting with it, and a thread a few cm wide
// left at the stone itself.
export fn rock_lace(input: RockSea, time: f32, flags: u32, noise: texture_3d<f32>, filtering: sampler) -> RockSea {
  var rock = input;
  if (clear_shelf(flags) && rock.foam > 0.01) {
    let holes = sea_field(rock.lace * 2.3 + vec2f(time * 0.11, -time * 0.07), noise, filtering);
    let thread = exp(-max(rock.edge, 0.0) / 0.045);
    let torn = smoothstep(0.45, 0.68, holes * 0.85 + thread * 0.4);
    rock.foam *= torn;
    rock.bubbles *= 0.3 + 0.7 * torn;
  }
  return rock;
}

// Where the turquoise shoal tint sets in: in the clear shallows ankle-deep
// water over sand stays nearly colourless (photo 41).
export fn shoal_onset(depth: f32, flags: u32) -> f32 {
  return select(smoothstep(0.08, 0.84, depth), smoothstep(0.3, 1.7, depth), clear_shelf(flags));
}

export fn beach_light(flags: u32) -> bool {
  return JOINED_WATER && sw_on(flags, 1u << 20u);
}

export fn ripple_light(flags: u32) -> bool {
  return JOINED_WATER && sw_on(flags, 1u << 16u);
}

export fn sea_sun_path(
  p: vec2f, view: vec3f, light: vec3f, normal: vec3f, variance: f32, near_pixel: f32,
  time: f32, ripples: bool, cloudNoise: texture_3d<f32>, filtering: sampler,
) -> f32 {
  let alpha = sqrt(0.002 + variance * 2.0);
  let half_sum = light + view;
  let half_vector = half_sum / max(length(half_sum), 0.00001);
  let nh = max(dot(normal, half_vector), 0.0);
  let nl = max(dot(normal, light), 0.0);
  let vh = clamp(dot(view, half_vector), 0.0, 1.0);
  let reflection_fresnel = 0.02 + 0.98 * pow(1.0 - vh, 5.0);
  let nv_lobe = clamp(dot(normal, view), 0.01, 1.0);
  let specular = sea_ggx(nh, nv_lobe, nl, alpha * alpha) * reflection_fresnel;
  if (ripples) {
    // Near water resolves its own waves, so only the unresolved rest widens
    // the lobe; that sharper lobe is then dealt out as separate sparkles of
    // fixed brightness whose share of the surface carries its mean, so the
    // path keeps water colour between them and only fills in at its core.
    // Soft ceiling on the merged mean so a wide lobe at grazing light stays
    // below a flat white sheet; the core still clips.
    let mean = specular * 0.68 / (1.0 + specular * 0.68 / 1.1);
    if (specular < 0.0003 || near_pixel >= 0.31) { return mean; }
    let a2_near = 0.0006 + variance * 0.55;
    let sharp = sea_ggx(nh, nv_lobe, nl, a2_near) * reflection_fresnel;
    let axis = light.xz / max(length(light.xz), 1e-4);
    let q = vec2f(dot(p, vec2f(axis.y, -axis.x)), dot(p, axis));
    let coarse = smoothstep(0.009, 0.027, near_pixel);
    var grain = 0.0;
    if (coarse < 1.0) {
      grain = (1.0 - coarse) * sea_field(q * vec2f(13.3, 31.7) + q.yx * vec2f(1.16, -0.52), cloudNoise, filtering);
    }
    if (coarse > 0.0) {
      grain += coarse * sea_field(q * vec2f(3.64, 7.92) + q.yx * vec2f(-0.61, 0.19), cloudNoise, filtering);
    }
    // Sparkle peak in glitter units. The field's upper tail is roughly
    // uniform, so its share above the edge tracks cover; at no cover the
    // edge sits above the field's top.
    let peak = 1.7;
    let cover = clamp(sharp * 0.68 / peak, 0.0, 1.0);
    let edge = 1.02 - 0.52 * sqrt(cover);
    let sparkle = smoothstep(edge, edge + 0.05, grain) * peak + sharp * 0.05;
    let resolved = 1.0 - smoothstep(0.042, 0.31, near_pixel);
    return mix(mean, sparkle, resolved);
  }
  let a2_tail = min(0.3, alpha * alpha * 9.0);
  let tail = sea_ggx(nh, nv_lobe, nl, a2_tail) * reflection_fresnel;
  var glitter = 0.0;
  if (specular + tail > 0.00015) {
    let glitter_patch = sea_field(p * vec2f(0.33, 0.11) + vec2f(time * 0.03, 0.0), cloudNoise, filtering) * 0.6
      + sea_field(p * vec2f(0.071, 0.052) - vec2f(time * 0.012, 0.0), cloudNoise, filtering) * 0.4;
    let patchy = glitter_patch * glitter_patch;
    glitter = specular * (0.12 + patchy * 2.2) + tail * 0.1 * patchy;
  }
  if (near_pixel < 0.14 && 1.0 - nh < 0.025 + 10.0 * variance) {
    glitter += sea_glints(p, -view, light, normal, variance, near_pixel) * sea_fresnel_glint(nv_lobe) / 0.9;
  }
  return glitter;
}

// Improved boulder traces:
//  - Clamped blur (<= 0.60 * RCORE) keeps the boulder reflection interior solid
//    blue-grey (no green forest bleed-through in back view) while feathering edges.
//  - Smooth waterline/ellipsoid transition prevents dark stepped shapes under boulders.
const RGRID_CELLS: u32 = 100u;
const RCORE: f32 = 0.93;
const RLIST_MAX: u32 = 48u;

fn r_words(slots: vec2u, s: u32, grid: texture_2d<u32>) -> vec4u {
  let texel = slots.x + (s >> 3u);
  return textureLoad(grid, vec2i(i32(texel % RGRID_CELLS), i32(texel / RGRID_CELLS)), 0);
}

fn r_index(words: vec4u, s: u32) -> i32 {
  return i32((words[(s & 7u) >> 1u] >> ((s & 1u) * 16u)) & 0xffffu);
}

fn r_grazes(origin: vec3f, ray: vec3f, sphere: vec4f) -> bool {
  let o = sphere.xyz - origin;
  let along = dot(o, ray);
  return along > -sphere.w && dot(o, o) - along * along < sphere.w * sphere.w;
}

fn r_waterline(rocks: texture_2d<f32>, n: i32, angle: f32) -> f32 {
  let f = fract(angle / TAU + 1.0) * 16.0;
  let i0 = i32(floor(f)) % 16;
  let i1 = (i0 + 1) % 16;
  let r0 = textureLoad(rocks, vec2i(4 + i0 / 4, n), 0)[i0 % 4];
  let r1 = textureLoad(rocks, vec2i(4 + i1 / 4, n), 0)[i1 % 4];
  let t = fract(f);
  return mix(r0, r1, t * t * (3.0 - 2.0 * t));
}

fn r_corestone(
  o: vec3f, d: vec3f, soft: f32, spread: f32, fade: f32,
  hit: ptr<function, RockHit>, m0: vec4f, m1: vec4f, m2: vec4f,
  albedo: vec3f, origin_y: f32, ray_y: f32,
) {
  let a = dot(d, d);
  let b = dot(o, d);
  let t_near = -b / max(a, 1e-6);
  if (t_near <= 0.0) { return; }
  let closest = sqrt(max(dot(o, o) - b * b / max(a, 1e-6), 0.0));
  // Clamp blur <= 0.60 * RCORE so boulder centers stay solid (no green forest bleed).
  let blur = min(soft + spread * t_near * sqrt(max(a, 1e-6)), RCORE * 0.60);
  let cover = (1.0 - smoothstep(RCORE - blur, RCORE + blur * 0.75, closest)) * fade;
  if (cover <= 0.0) { return; }
  let half_chord = sqrt(max(RCORE * RCORE - closest * closest, 0.0)) / sqrt(max(a, 1e-6));
  let t = max(t_near - half_chord, 0.0);
  (*hit).cover = max((*hit).cover, cover);
  if (t < (*hit).t) {
    (*hit).t = t;
    let local = normalize(o + d * t);
    (*hit).normal = normalize(m0.xyz * local.x + m1.xyz * local.y + m2.xyz * local.z);
    (*hit).albedo = albedo;
    (*hit).y = origin_y + ray_y * t;
  }
}

export fn sea_rock_traces(
  origin: vec3f, light: vec3f, reflected: vec3f, refracted: vec3f, roughness: f32,
  slots: vec2u, grid: texture_2d<u32>, rocks: texture_2d<f32>,
) -> RockHits {
  var hits: RockHits;
  var shadow: RockHit;
  hits.mirrored.t = 1e6;
  hits.sunk.t = 1e6;
  shadow.t = 1e6;
  let lifted = origin + vec3f(0.0, 0.02, 0.0);
  var words = vec4u(0u);
  for (var s = 0u; s < min(slots.y, RLIST_MAX); s++) {
    if ((s & 7u) == 0u) { words = r_words(slots, s, grid); }
    let n = r_index(words, s);
    let sphere = textureLoad(rocks, vec2i(9, n), 0);
    let to_sun = light.y > 0.0 && r_grazes(lifted, light, sphere);
    let to_sky = r_grazes(origin, reflected, sphere);
    let to_bed = r_grazes(origin, refracted, sphere);
    if (!(to_sun || to_sky || to_bed)) { continue; }
    let m0 = textureLoad(rocks, vec2i(0, n), 0);
    let m1 = textureLoad(rocks, vec2i(1, n), 0);
    let m2 = textureLoad(rocks, vec2i(2, n), 0);
    let colour = textureLoad(rocks, vec2i(8, n), 0);
    let away = length(origin.xz - sphere.xz);
    let fade = 1.0 - smoothstep(colour.w - 3.0, colour.w - 0.3, away);
    let o = vec3f(dot(m0.xyz, origin) + m0.w, dot(m1.xyz, origin) + m1.w, dot(m2.xyz, origin) + m2.w);
    if (to_sun) {
      let ol = o + vec3f(m0.y, m1.y, m2.y) * 0.02;
      r_corestone(ol, vec3f(dot(m0.xyz, light), dot(m1.xyz, light), dot(m2.xyz, light)), 0.08, 0.04, fade, &shadow, m0, m1, m2, colour.rgb, lifted.y, light.y);
    }
    if (to_sky) {
      let refl_soft = 0.05 + roughness * 0.14;
      let refl_spread = max(roughness * 0.30, 0.025);
      r_corestone(o, vec3f(dot(m0.xyz, reflected), dot(m1.xyz, reflected), dot(m2.xyz, reflected)), refl_soft, refl_spread, fade, &hits.mirrored, m0, m1, m2, colour.rgb, origin.y, reflected.y);
    }
    if (to_bed) {
      var own: RockHit;
      own.t = 1e6;
      r_corestone(o, vec3f(dot(m0.xyz, refracted), dot(m1.xyz, refracted), dot(m2.xyz, refracted)), 0.12, 0.04, fade, &own, m0, m1, m2, colour.rgb, origin.y, refracted.y);
      let info = textureLoad(rocks, vec2i(3, n), 0);
      if (info.z > 0.0) {
        let out_xz = origin.xz - info.xy;
        let reach = length(out_xz);
        if (reach < info.z + 0.5) {
          let contact = r_waterline(rocks, n, atan2(out_xz.y, out_xz.x));
          let within = 1.0 - smoothstep(-0.14, 0.14, reach - contact);
          let shallow = 1.0 - smoothstep(0.08, 0.45, origin.y - own.y);
          if (own.cover > 0.0) {
            own.cover = mix(own.cover, max(own.cover, within * fade * 0.85), shallow);
          } else if (within > 0.0) {
            own.cover = within * fade * 0.85;
            own.t = 0.08 + 0.22 * (1.0 - within);
            own.normal = normalize(vec3f(out_xz.x, 1.5 * max(reach, 0.05), out_xz.y));
            own.albedo = colour.rgb;
            own.y = origin.y - own.t * max(-refracted.y, 0.25);
          }
        }
      }
      if (own.cover > 0.0) {
        hits.sunk.cover = max(hits.sunk.cover, own.cover);
        if (own.t < hits.sunk.t) {
          hits.sunk.t = own.t;
          hits.sunk.normal = own.normal;
          hits.sunk.albedo = own.albedo;
          hits.sunk.y = own.y;
        }
      }
    }
  }
  hits.shadow = shadow.cover;
  return hits;
}

export fn sea_rock_radiance(hit: RockHit, light: vec3f, sun: vec3f, skylight: vec3f) -> vec3f {
  let wet = 1.0 - smoothstep(0.1, 0.7, hit.y);
  let albedo = hit.albedo * mix(0.85, 0.4, wet);
  return albedo * (sun * max(dot(hit.normal, light), 0.0) * 0.3183 + skylight * (0.5 + 0.5 * hit.normal.y));
}

// Lean 2-ray (sun shadow + sky reflection) boulder trace for 1/4-res sea-transport.wgsl.
// Skips to_sun at night and skips submerged waterline reads (sunk stays full-rate in ROCK).
export fn sea_rock_transport_traces(
  origin: vec3f, light: vec3f, sun_up: f32, reflected: vec3f, roughness: f32,
  slots: vec2u, grid: texture_2d<u32>, rocks: texture_2d<f32>,
) -> RockHits {
  var hits: RockHits;
  var shadow: RockHit;
  hits.mirrored.t = 1e6;
  hits.sunk.t = 1e6;
  shadow.t = 1e6;
  let lifted = origin + vec3f(0.0, 0.02, 0.0);
  let check_sun = sun_up > 0.0 && light.y > 0.0;
  var words = vec4u(0u);
  for (var s = 0u; s < min(slots.y, RLIST_MAX); s++) {
    if ((s & 7u) == 0u) { words = r_words(slots, s, grid); }
    let n = r_index(words, s);
    let sphere = textureLoad(rocks, vec2i(9, n), 0);
    let to_sun = check_sun && r_grazes(lifted, light, sphere);
    let to_sky = r_grazes(origin, reflected, sphere);
    if (!(to_sun || to_sky)) { continue; }
    let m0 = textureLoad(rocks, vec2i(0, n), 0);
    let m1 = textureLoad(rocks, vec2i(1, n), 0);
    let m2 = textureLoad(rocks, vec2i(2, n), 0);
    let colour = textureLoad(rocks, vec2i(8, n), 0);
    let away = length(origin.xz - sphere.xz);
    let fade = 1.0 - smoothstep(colour.w - 3.0, colour.w - 0.3, away);
    let o = vec3f(dot(m0.xyz, origin) + m0.w, dot(m1.xyz, origin) + m1.w, dot(m2.xyz, origin) + m2.w);
    if (to_sun) {
      let ol = o + vec3f(m0.y, m1.y, m2.y) * 0.02;
      r_corestone(ol, vec3f(dot(m0.xyz, light), dot(m1.xyz, light), dot(m2.xyz, light)), 0.08, 0.04, fade, &shadow, m0, m1, m2, colour.rgb, lifted.y, light.y);
    }
    if (to_sky) {
      let refl_soft = 0.05 + roughness * 0.14;
      let refl_spread = max(roughness * 0.30, 0.025);
      r_corestone(o, vec3f(dot(m0.xyz, reflected), dot(m1.xyz, reflected), dot(m2.xyz, reflected)), refl_soft, refl_spread, fade, &hits.mirrored, m0, m1, m2, colour.rgb, origin.y, reflected.y);
    }
  }
  hits.shadow = shadow.cover;
  return hits;
}

// Lean 1-ray submerged boulder foot trace for full-res ROCK/WAKE when rockTransport is ON.
export fn sea_rock_sunk_trace(
  origin: vec3f, refracted: vec3f,
  slots: vec2u, grid: texture_2d<u32>, rocks: texture_2d<f32>,
) -> RockHit {
  var sunk: RockHit;
  sunk.t = 1e6;
  var words = vec4u(0u);
  for (var s = 0u; s < min(slots.y, RLIST_MAX); s++) {
    if ((s & 7u) == 0u) { words = r_words(slots, s, grid); }
    let n = r_index(words, s);
    let sphere = textureLoad(rocks, vec2i(9, n), 0);
    if (!r_grazes(origin, refracted, sphere)) { continue; }
    let m0 = textureLoad(rocks, vec2i(0, n), 0);
    let m1 = textureLoad(rocks, vec2i(1, n), 0);
    let m2 = textureLoad(rocks, vec2i(2, n), 0);
    let colour = textureLoad(rocks, vec2i(8, n), 0);
    let away = length(origin.xz - sphere.xz);
    let fade = 1.0 - smoothstep(colour.w - 3.0, colour.w - 0.3, away);
    let o = vec3f(dot(m0.xyz, origin) + m0.w, dot(m1.xyz, origin) + m1.w, dot(m2.xyz, origin) + m2.w);
    var own: RockHit;
    own.t = 1e6;
    r_corestone(o, vec3f(dot(m0.xyz, refracted), dot(m1.xyz, refracted), dot(m2.xyz, refracted)), 0.12, 0.04, fade, &own, m0, m1, m2, colour.rgb, origin.y, refracted.y);
    let info = textureLoad(rocks, vec2i(3, n), 0);
    if (info.z > 0.0) {
      let out_xz = origin.xz - info.xy;
      let reach = length(out_xz);
      if (reach < info.z + 0.5) {
        let contact = r_waterline(rocks, n, atan2(out_xz.y, out_xz.x));
        let within = 1.0 - smoothstep(-0.14, 0.14, reach - contact);
        let shallow = 1.0 - smoothstep(0.08, 0.45, origin.y - own.y);
        if (own.cover > 0.0) {
          own.cover = mix(own.cover, max(own.cover, within * fade * 0.85), shallow);
        } else if (within > 0.0) {
          own.cover = within * fade * 0.85;
          own.t = 0.08 + 0.22 * (1.0 - within);
          own.normal = normalize(vec3f(out_xz.x, 1.5 * max(reach, 0.05), out_xz.y));
          own.albedo = colour.rgb;
          own.y = origin.y - own.t * max(-refracted.y, 0.25);
        }
      }
    }
    if (own.cover > 0.0) {
      sunk.cover = max(sunk.cover, own.cover);
      if (own.t < sunk.t) {
        sunk.t = own.t;
        sunk.normal = own.normal;
        sunk.albedo = own.albedo;
        sunk.y = own.y;
      }
    }
  }
  return sunk;
}

// Fast baked mipmapped procedural Voronoi foam lace (2 texture reads, zero Voronoi
// loop, zero 3D cloudNoise reads). Preserves fine torn strands near the lens and
// blends seamlessly to exact analytical coverage far away without shimmer.
export fn sea_foam_cover_tex(
  q_in: vec2f,
  density: f32,
  time: f32,
  pixel_in: f32,
  foamLaceTex: texture_2d<f32>,
  filtering: sampler,
) -> f32 {
  let mean = 0.18 * density * density;
  let distant = smoothstep(0.4, 1.2, pixel_in);
  if (pixel_in >= 1.2) { return mean; }
  let q = q_in * 1.6 + vec2f(time * 0.01, -time * 0.03);
  let pixel = pixel_in * 1.6;
  // Tap 1: low-frequency domain warp + organic clump density (incommensurate 24-unit tile).
  let warp_lod = clamp(log2(max(pixel * (256.0 / 24.0), 1.0)), 0.0, 5.0);
  let ws = textureSampleLevel(foamLaceTex, filtering, q * (1.0 / 24.0) + vec2f(time * 0.0012, 0.17), warp_lod);
  let clump = ws.b * 0.6 + ws.a * 0.4;
  // Early-out on open water between foam clumps before sampling the fine lace mip.
  let local_max = clamp(density * (0.08 + 2.0 * clump * clump) * 1.3, 0.0, 1.0);
  if (local_max < 0.08) { return mean * distant; }
  let warp = vec2f(ws.b - 0.5, ws.a - 0.5);
  let w = q + warp * 2.4;
  // Tap 2: mipmapped 16-cell Voronoi lace (R=gap/0.7, G=seed, B=fray, A=tear).
  let cells_per_pixel = pixel * 2.6;
  let lod = clamp(log2(max(cells_per_pixel * 16.0, 1.0)), 0.0, 4.0);
  let lace_uv = (w * 2.6 + vec2f(warp.y, -warp.x) * 1.1) * (1.0 / 16.0);
  let t = textureSampleLevel(foamLaceTex, filtering, lace_uv, lod);
  let fray = mix(t.b, 0.5, smoothstep(0.3, 0.8, pixel * 6.1));
  let tear = mix(t.a, 0.5, smoothstep(0.3, 0.8, pixel * 19.0));
  let local = clamp(density * (0.08 + 2.0 * clump * clump) * (0.7 + 0.6 * fray), 0.0, 1.0);
  if (local < 0.08) { return mean * distant; }
  let bead = smoothstep(0.15, 0.75, fray);
  let width = mix(0.025, 0.4, local * local * local) * (0.15 + 1.2 * bead);
  let closed = smoothstep(0.6, 1.0, local);
  let lace_mean = mix(min(width * (2.3 - 1.4 * width), 1.0), 1.0, closed * 0.9);
  var lace = lace_mean;
  if (cells_per_pixel <= 0.6) {
    let gap = t.r * 0.7 + (tear - 0.5) * 0.28 + (fray - 0.5) * 0.05;
    let seed = t.g;
    let cell_width = width * (0.6 + 0.8 * fract(seed * 13.7)) + clamp((closed - seed) * 3.0, 0.0, 1.0) * 1.2;
    let soft = 0.03 + cells_per_pixel * 1.1;
    let wall = (1.0 - smoothstep(cell_width - soft, cell_width + soft, gap)) * min(1.0, (cell_width + 0.006) / soft);
    lace = mix(wall, lace_mean, smoothstep(0.25, 0.6, cells_per_pixel));
  }
  let opacity = mix(0.45, 0.93, smoothstep(0.3, 0.95, local)) * (0.62 + 0.38 * tear);
  return mix(lace * opacity * smoothstep(0.08, 0.3, local), mean, distant);
}

export fn sea_all_finite(v: vec4f) -> bool {
  let e = bitcast<vec4u>(v) & vec4u(0x7f800000u);
  return all(e != vec4u(0x7f800000u));
}

export fn sea_field(p: vec2f, noise: texture_3d<f32>, filtering: sampler) -> f32 {
  let cell = floor(p);
  let f = fract(p);
  let blend = f * f * (3.0 - 2.0 * f);
  return textureSampleLevel(noise, filtering, vec3f((cell + blend + 0.5) / 64.0, 0.37), 0.0).r;
}

export fn sea_hash22(p: vec2f) -> vec2f {
  var q = fract(vec3f(p.x, p.y, p.x) * vec3f(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
}

export fn sea_value_noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = sea_hash22(i).x;
  let b = sea_hash22(i + vec2f(1.0, 0.0)).x;
  let c = sea_hash22(i + vec2f(0.0, 1.0)).x;
  let d = sea_hash22(i + vec2f(1.0, 1.0)).x;
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// Value noise of two independent channels from the same four lattice hashes.
export fn sea_value_noise2(p: vec2f) -> vec2f {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = sea_hash22(i);
  let b = sea_hash22(i + vec2f(1.0, 0.0));
  let c = sea_hash22(i + vec2f(0.0, 1.0));
  let d = sea_hash22(i + vec2f(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

export fn sea_caustics(bed: vec2f, depth: f32, sun_down: vec3f, sea: Sea, pixel: f32,
  waves1: texture_2d<f32>, waves2: texture_2d<f32>, waves3: texture_2d<f32>, filtering: sampler) -> vec3f {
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

// Share of the seabed whose caustics are drawn per shown pixel: the
// transport grid (about 2.8 shown pixels a texel) blurs the near net to a
// smear, so near the eye it leaves them out and the surface passes add them.
export fn sea_near_bed(distance: f32, flags: u32) -> f32 {
  return select(0.0, 1.0 - smoothstep(9.0, 14.0, distance), clear_shelf(flags));
}

// Per-pixel caustic gain for the transport's bed colour (1 = none). Only the
// sun's share of the bed light is focused. `clear`: the sky's clarity for
// caustics (0 overcast .. 1); `sun_luma`, `sky_luma`: direct sun (after any
// shade) and skylight at the surface.
export fn sea_near_caustics(
  p: vec3f, direction: vec3f, normal: vec3f, depth: f32, distance: f32, light: vec3f, sea: Sea, pixel: f32,
  clear: f32, sun_luma: f32, sky_luma: f32, flags: u32,
  waves1: texture_2d<f32>, waves2: texture_2d<f32>, waves3: texture_2d<f32>, filtering: sampler,
) -> vec3f {
  let near = sea_near_bed(distance, flags);
  let sharp = near * clear * smoothstep(0.08, 0.4, light.y) * smoothstep(0.05, 0.6, depth);
  if (sharp < 0.02 || sun_luma <= 0.0) { return vec3f(1.0); }
  let refracted = refract(direction, normal, 0.7519);
  let path = min(depth / max(-refracted.y, 0.05), 60.0);
  let bed = p.xz + refracted.xz * path;
  let sun_down = refract(-light, vec3f(0.0, 1.0, 0.0), 0.7519);
  let light_down = max(-sun_down.y, 0.2);
  let sun = sun_luma * max(light.y, 0.0) * 0.3183 * exp(-ABSORPTION.g * depth / light_down);
  let sky = sky_luma * exp(-ABSORPTION.g * depth * 1.2);
  // The sky's share is lit through the same lens of waves, only far softer:
  // weighting by the sun's share alone left the net too faint to read.
  let share = mix(sun / max(sun + sky, 1e-5), 1.0, 0.5);
  let focus = sea_caustics(bed, depth, sun_down, sea, pixel, waves1, waves2, waves3, filtering);
  return mix(vec3f(1.0), focus, sharp * share);
}

// Kelp seen from above (rgb, share of the water it replaces). In the joined
// water the fronds lie some 0.7 m under the surface: the water over them
// tints them and shows between them, so a bed reads as a dark soft patch in
// the turquoise rather than an olive film on the water.
export fn sea_kelp_seen(lit: vec3f, kelp: f32, flags: u32) -> vec4f {
  let frond = vec3f(0.06, 0.045, 0.014) * lit;
  if (!clear_shelf(flags)) { return vec4f(frond, kelp * 0.65); }
  return vec4f(frond * exp(-bed_absorption(flags) * 1.4), kelp * 0.5);
}

// Each run-up ends in its own tongues and lobes: the wave's count picks the
// phases, so no two waves stop on the same line. along in m.
export fn sea_swash_lobes(along: f32, wave: f32) -> f32 {
  let h = fract(wave * vec3f(0.618034, 0.754878, 0.569840)) * TAU;
  return 0.55 * sin(along * 0.83 + h.x)
    + 0.3 * sin(along * 2.1 + h.y + 1.7 * sin(along * 0.31 + h.z))
    + 0.15 * sin(along * 5.3 + h.z);
}

// The swash over the sand; eval_swash (src/core/shaders/surface-common.wgsl)
// is the same model for the ground: keep them equal.
export fn sea_swash(along: f32, inland: f32, time: f32, swell: vec4f, pixel: f32) -> vec4f {
  let psi = along * swell.x - swell.y * time + swell.z;
  let theta = breaker_warp(psi, 0.65, 0.75).x;
  let turns = -theta / TAU;
  let s = fract(turns);
  let cusps = 1.0 + 0.2 * cos(along * 0.693548 + 0.9 * sin(along * 0.048387));
  let base = (1.2 + swell.w * 6.0) * set_envelope(along, time) * cusps;
  let reach = base * (1.0 + 0.22 * sea_swash_lobes(along, floor(turns)));
  let u = s / 0.82;
  let rise = pow(min(u, 1.0), 0.65);
  let front = select(-0.6, -0.6 + (reach + 0.6) * sin(3.141593 * rise), u < 1.0);
  let film = 1.0 - smoothstep(front - 0.1 - pixel, front + 0.02 + pixel, inland);
  let edge = smoothstep(front - 0.5, front - 0.02, inland) * film;
  let backwash = smoothstep(0.4, 0.6, rise);
  // Foam rides the front; behind it the run-up leaves a thinning net,
  // gone a metre out from the shoreline where the breaker's foam takes over.
  let residue = smoothstep(-1.0, 0.0, inland);
  var foam = film * mix(max(edge * 0.95, (0.6 - 0.25 * rise) * residue),
    0.5 * (1.0 - min(u, 1.0)) * residue + edge * 0.25, backwash);
  let mark_distance = (inland - reach) / 0.09;
  let mark = exp(-mark_distance * mark_distance) * backwash * max(1.0 - u, 0.0) * 0.7;
  foam = max(foam, mark);
  let y = clamp((inland + 0.6) / (reach + 0.6), 0.0, 1.0);
  let exposed = pow(1.0 - asin(y) / 3.141593, 1.0 / 0.65);
  let period = TAU / max(swell.y, 0.001);
  let age = max(u - exposed + select(0.0, 1.0 / 0.82, u < exposed), 0.0) * 0.82 * period;
  // The sand stays wet up to the recent waves' highest reach, not this one's.
  let high = base * (1.12 + 0.12 * sea_swash_lobes(along, 0.37));
  let wet = max(film, exp(-age / 24.0) * (1.0 - smoothstep(high - 0.12, high + 0.12, inland)));
  return vec4f(film, foam, wet, max(front - inland, 0.0));
}

export fn sea_swash_line(along: f32, inland: f32, s: vec4f, time: f32, pixel: f32) -> f32 {
  if (s.x < 0.01 || s.w > 0.3) { return 0.0; }
  let width = 0.04 + 0.1 * s.y;
  let fine = mix(sea_value_noise(vec2f(along * 37.0, inland * 9.0 - time * 0.8) + 3.0), 0.5, smoothstep(0.01, 0.03, pixel));
  let scallop = sea_value_noise(vec2f(along * 3.1, inland * 1.3 - time * 0.4)) * 0.5
    + sea_value_noise(vec2f(along * 11.0, inland * 5.0) + 7.0) * 0.3 + fine * 0.2;
  let soft = max(pixel * 1.2, 0.006);
  let back = width * (0.35 + 1.1 * scallop);
  let body = 1.0 - smoothstep(back - soft, back + soft, s.w);
  let clots = mix(0.72 + 0.28 * fine, 1.0, 1.0 - smoothstep(0.0, 0.02 + pixel, s.w));
  // The front's foam gathers in clots with clear gaps, never one rope.
  let clump = sea_value_noise(vec2f(along * 1.3, time * 0.15) + 11.0) * 0.7 + sea_value_noise(vec2f(along * 4.7, inland * 2.0) + 5.0) * 0.3;
  return s.x * body * clots * smoothstep(0.1, 0.4, s.y + 0.2) * smoothstep(0.3, 0.62, clump);
}
