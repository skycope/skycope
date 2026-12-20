// Full-resolution sky & background pass (Draw 2b in the final render pass).
// Draws 1 fullscreen triangle at Reversed-Z depth z = 0.0 with depthCompare = "equal"
// and depthWrite = false: Hardware Early-Z skips 100% of sea pixels drawn by
// sea-surface.wgsl. Lean shader with tiny register footprint (4 sampled textures).
import { Atmosphere, view_ray } from "./view.wgsl";
import { sun_radiance } from "./atmosphere.wgsl";
import { tonemap, tone_adapt } from "./tone.wgsl";
import { equatorial_from_local, catalog_stars, faint_stars, moon_disc } from "./night.wgsl";
import { lightning_bolt, meteor_light, satellite_light } from "./phenomena.wgsl";

@group(0) @binding(0) var<uniform> atmosphere: Atmosphere;
@group(0) @binding(1) var filtering: sampler;
@group(0) @binding(2) var skyTexture: texture_2d<f32>;
@group(0) @binding(3) var starCatalog: texture_2d<f32>;
@group(0) @binding(4) var worldLayer: texture_2d<f32>;
@group(0) @binding(5) var coverageLayer: texture_2d<f32>;

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
};

@vertex
fn vs_main(@builtin(vertex_index) vi: u32) -> VsOut {
  var corners = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  let ndc = corners[vi];
  let uv = vec2f(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
  // Reversed-Z cleared depth is 0.0: compare == 0.0 skips all drawn sea pixels.
  return VsOut(vec4f(ndc, 0.0, 1.0), uv);
}

fn hash2(p: vec2f) -> vec2f {
  var q = fract(vec3f(p.x, p.y, p.x) * vec3f(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
}

fn night_sky(ray: vec3f, night: f32, clear: f32, background: f32) -> vec3f {
  let pixel = 1.0 / (0.9 * min(atmosphere.resolution.y, 1300.0));
  let sidereal = atmosphere.celestial.x;
  let latitude = atmosphere.celestial.y;
  var light = vec3f(0.0);
  var moon_cover = 0.0;
  if (length(ray - atmosphere.moon) < 0.019 + pixel * 2.0) {
    let moonlight = sun_radiance(atmosphere.moon) * min(atmosphere.light.w, 0.95)
      * (1.0 + select(0.0, atmosphere.magic.y * 0.6 * (1.0 - night), MAGIC_AWAKE));
    let moon = moon_disc(ray, atmosphere.moon, atmosphere.sun, sidereal, latitude, pixel, 0.019, moonlight);
    light = moon.rgb * moon.a * clear;
    moon_cover = moon.a;
  }
  if (night > 0.001) {
    let eq = equatorial_from_local(ray, sidereal, latitude);
    let airmass = 1.0 / max(ray.y, 0.02);
    let extinction = exp(-0.28 * (airmass - 1.0)) * smoothstep(0.0, 0.05, ray.y);
    let lean = select(0.0, atmosphere.magic.y, MAGIC_AWAKE);
    var axis_u = vec3f(0.0);
    var axis_v = vec3f(0.0);
    if (lean > 0.0) {
      let heading = vec3f(sin(atmosphere.flight.w), 0.0, cos(atmosphere.flight.w));
      let right = vec3f(heading.z, 0.0, -heading.x);
      let forward = heading * cos(atmosphere.pitch) + vec3f(0.0, sin(atmosphere.pitch), 0.0);
      axis_u = equatorial_from_local(right, sidereal, latitude);
      axis_v = equatorial_from_local(cross(forward, right), sidereal, latitude);
    }
    let stars = catalog_stars(eq, starCatalog, pixel, atmosphere.time, airmass, background, lean, axis_u, axis_v)
      + faint_stars(eq, pixel, background) * (1.0 + lean * 0.2);
    light += stars * extinction * night * clear * (1.0 - moon_cover);
  }
  return light;
}

fn sky_events(ray: vec3f, clear: f32) -> vec3f {
  let pixel = 1.0 / (0.9 * min(atmosphere.resolution.y, 1300.0));
  var light = vec3f(0.0);
  if (atmosphere.bolt.w > 0.0) {
    let foot = normalize(vec3f(atmosphere.bolt.x, 0.0, atmosphere.bolt.z));
    let brightness = atmosphere.bolt.w * 60.0 * max(atmosphere.light.w, 0.6);
    if (ray.y >= 0.0) {
      light += lightning_bolt(ray, foot, atmosphere.bolt.y, atmosphere.optics.w, pixel) * brightness;
    }
  }
  if (ray.y > 0.0) {
    let airmass = 1.0 / max(ray.y, 0.02);
    let extinction = exp(-0.28 * (airmass - 1.0)) * smoothstep(0.0, 0.05, ray.y) * clear;
    if (atmosphere.meteor.w > 0.0 || atmosphere.trail.w > 0.0) {
      light += meteor_light(ray, atmosphere.meteor.xyz, atmosphere.meteor.w, atmosphere.trail.xyz, atmosphere.trail.w,
        atmosphere.streak.x, atmosphere.streak.y, pixel) * extinction;
    }
    if (atmosphere.satellite.w > 0.0) {
      light += satellite_light(ray, atmosphere.satellite.xyz, atmosphere.satellite.w, pixel) * extinction;
    }
  }
  return light;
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

@fragment
fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let ray = view_ray(uv, atmosphere.resolution, atmosphere.pointer, atmosphere.flight.w, atmosphere.pitch);
  let night = smoothstep(1.0, 2.0, atmosphere.scene);
  let light_sum = mix(atmosphere.sun, atmosphere.moon, night);
  let light = light_sum / max(length(light_sum), 0.00001);
  // The sampler repeats: half a texel in, or the top row of the picture blends in the bottom.
  let sky_half = 0.5 / vec2f(textureDimensions(skyTexture));
  let sky_sample = textureSampleLevel(skyTexture, filtering, clamp(uv, sky_half, 1.0 - sky_half), 0.0);
  let sky = sky_sample.rgb;

  let extent = textureDimensions(worldLayer);
  let unified = extent.x > 1u;
  var surface = vec4f(0.0);
  var coverage = 0.0;
  var mask = vec4f(0.0);
  if (unified) {
    let pixel = vec2i(min(vec2u(uv * vec2f(extent)), extent - 1u));
    mask = textureLoad(coverageLayer, pixel, 0);
    coverage = mask.r;
    if (coverage >= 0.02) {
      surface = textureLoad(worldLayer, pixel, 0) / max(coverage, 1.0 / 255.0);
      let height = atmosphere.flight.y + ray.y * surface.w;
      let contact = smoothstep(0.02, 0.19, height) * smoothstep(0.98, 1.0, coverage);
      if (contact > 0.0 && surface.w > 0.0 && surface.w < 10.0) {
        surface = vec4f(surface.rgb * mix(1.0, contact_light(pixel, surface.w, vec2i(extent)), contact), surface.w);
      }
    }
  }

  var color = select(sky, surface.rgb, surface.w > 0.0);
  let sun_distance = length(ray - atmosphere.sun);
  let edge = max(fwidth(sun_distance), 0.00001);
  let disc = 1.0 - smoothstep(0.006 - edge, 0.006 + edge, sun_distance);
  let horizon_edge = max(fwidth(ray.y), 0.00001);
  let above_sea = smoothstep(-horizon_edge * 0.5, horizon_edge * 0.5, ray.y);

  if (surface.w == 0.0) {
    var sun_colour = atmosphere.light.rgb * 60.0;
    if (atmosphere.optics.z > 0.0 && disc > 0.0) {
      let limb = smoothstep(0.0044, 0.0057, ray.y - atmosphere.sun.y);
      let sliver = 1.0 - smoothstep(0.0017, 0.0034, atmosphere.sun.y + 0.006);
      let green = vec3f(0.06, 1.0, 0.3) * 3.0;
      sun_colour = mix(sun_colour, green, atmosphere.optics.z * max(limb * 0.6 * sliver, sliver * sliver));
    }
    color = mix(color, sun_colour, disc * above_sea * sky_sample.a * (1.0 - night));
    color += atmosphere.light.rgb * exp(-sun_distance * 90.0) * 0.12 * above_sea * sky_sample.a * (1.0 - night);
    if (ray.y > -0.001) {
      color += night_sky(ray, night, sky_sample.a * above_sea, dot(sky, vec3f(0.2126, 0.7152, 0.0722)));
    }
    if (atmosphere.bolt.w > 0.0 || atmosphere.meteor.w > 0.0 || atmosphere.trail.w > 0.0 || atmosphere.satellite.w > 0.0) {
      color += sky_events(ray, sky_sample.a * above_sea);
    }
  }
  if (coverage > 0.0 && coverage < 1.0 && ray.y > 0.0) {
    color = mix(sky, color, coverage);
  }
  if (unified && atmosphere.wisp.w > 0.0) {
    let coast = vec3f((ray.x + ray.z) * 0.707107, ray.y, (ray.z - ray.x) * 0.707107);
    let offset = atmosphere.wisp.xyz - atmosphere.flight.xyz;
    let along = dot(coast, offset);
    if (along > 0.0 && (surface.w == 0.0 || along < surface.w)) {
      let r = length(offset - along * coast) / max(0.035, along * 0.004);
      color += atmosphere.wispColour.rgb * atmosphere.wisp.w * (5.0 * exp(-r * r) + 0.65 * exp(-0.55 * r));
    }
  }
  if (mask.a > 0.0) {
    let fill = atmosphere.ambient.rgb + atmosphere.light.rgb * max(light.y, 0.0) * 0.31831;
    color = color * (1.0 - mask.a) + fill * (mask.g * vec3f(0.84, 0.94, 1.0) + mask.b * vec3f(0.52, 0.37, 0.2));
  }
  color += max(0.0, mask.g + mask.b - mask.a - 0.004) * vec3f(1.8, 0.98, 0.19);

  let dither = (hash2(floor(uv * atmosphere.resolution)).x - 0.5) / 255.0;
  let local = mix(1.0 - smoothstep(-0.18, 0.0, ray.y), 1.0 - smoothstep(25.0, 120.0, surface.w), coverage);
  return vec4f(tonemap(color, tone_adapt(night, atmosphere.weather.w), local) + dither, 1.0);
}
