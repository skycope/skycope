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
    // c = 2 (size = 10 m, k = 6.2832, k^2 = 39.4784)
    {
      let r2 = exp(-39.478418 * filter_area);
      sea.variance += band * (1.0 - r2 * r2);
      if (r2 > 0.01) {
        let w = textureSampleLevel(waves2, filtering, p * (1.0 / 10.0), 0.0);
        sea.height += w.x * r2;
        wind_slope += w.yz * r2;
        compression += w.w * r2;
      }
    }
    // c = 3 (size = 2.5 m, k = 25.1327, k^2 = 631.6547)
    {
      let r3 = exp(-631.65468 * filter_area);
      sea.variance += band * (1.0 - r3 * r3);
      if (r3 > 0.01) {
        let w = textureSampleLevel(waves3, filtering, p * (1.0 / 2.5), 0.0);
        sea.height += w.x * r3;
        wind_slope += w.yz * r3;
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
  let strength = 0.2 + min(speed, 10.0) * 0.035;
  let size = cascade_size(3);
  var slope = vec2f(0.0);
  var resolved = 0.0;
  var scale = 7.3;
  var turn = mat2x2f(vec2f(0.6, 0.8), vec2f(-0.8, 0.6));
  for (var i = 0; i < select(1, 2, pixel < 0.012); i++) {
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
