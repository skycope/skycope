import { Atmosphere, view_ray } from "./view.wgsl";
import { ocean_view, OceanSettings, shore_metrics } from "./ocean.wgsl";
import { sun_radiance } from "./atmosphere.wgsl";
import { tonemap, tone_adapt } from "./tone.wgsl";
import { equatorial_from_local, catalog_stars, faint_stars, moon_disc } from "./night.wgsl";
import { lightning_bolt, meteor_light, satellite_light } from "./phenomena.wgsl";

@group(0) @binding(0) var<uniform> atmosphere: Atmosphere;
@group(0) @binding(1) var cloudNoise: texture_3d<f32>;
@group(0) @binding(2) var filtering: sampler;
@group(0) @binding(3) var skyTexture: texture_2d<f32>;
@group(0) @binding(4) var starCatalog: texture_2d<f32>;
// The wind-sea cascades (waves.wgsl) and the whitecap history (foam.wgsl).
@group(0) @binding(5) var waves0: texture_2d<f32>;
@group(0) @binding(6) var waves1: texture_2d<f32>;
@group(0) @binding(7) var waves2: texture_2d<f32>;
@group(0) @binding(8) var waves3: texture_2d<f32>;
@group(0) @binding(9) var foamLayer: texture_2d<f32>;
// The boulders at the waterline and their lookup grid (src/rocks.js).
@group(0) @binding(10) var shoreRocks: texture_2d<f32>;
@group(0) @binding(11) var shoreGrid: texture_2d<u32>;
// The sky-view table (sky-table.wgsl), for reflections of sky off screen.
@group(0) @binding(12) var skyTable: texture_2d<f32>;
// The island's height and albedo (src/land-field.js), for its reflection.
@group(0) @binding(13) var landField: texture_2d<f32>;
// The cat's wake, collar and splashes (src/wake.js).
@group(0) @binding(14) var catWake: texture_2d<f32>;
// The distant islands' skylines (src/archipelago.js, archipelago.wgsl).
@group(0) @binding(15) var islandTable: texture_2d<f32>;

@group(0) @binding(16) var worldLayer: texture_2d<f32>;

@group(0) @binding(17) var coverageLayer: texture_2d<f32>;

@fragment
fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let ray = view_ray(uv, atmosphere.resolution, atmosphere.pointer, atmosphere.flight.w, atmosphere.pitch);
  let night = smoothstep(1.0, 2.0, atmosphere.scene);
  let light_sum = mix(atmosphere.sun, atmosphere.moon, night);
  let light = light_sum / max(length(light_sum), 0.00001);
  let sky_sample = textureSampleLevel(skyTexture, filtering, uv, 0.0);
  let sky = sky_sample.rgb;
  // Derivatives must precede divergent exits. The first pass writes
  // linear radiance and validity. The second only trusts four valid taps.
  let sun_distance = length(ray - atmosphere.sun);
  let edge = max(fwidth(sun_distance), 0.00001);
  let horizon_edge = max(fwidth(ray.y), 0.00001);
  let coarse = atmosphere.temporal.w == 1.0;
  let resolve = atmosphere.temporal.w == 2.0;
  if (coarse) {
    let eye = atmosphere.flight.xyz;
    if (ray.y >= -0.004 || eye.y < 0.21) { return vec4f(0.0); }
    let distance = -eye.y / ray.y;
    if (distance < 7.0) { return vec4f(0.0); }
    let p = eye.xz + vec2f(ray.x + ray.z, ray.z - ray.x) * (0.707107 * distance);
    let bound = textureLoad(catWake, vec2i(2, 0), 0);
    if ((bound.z > 0.0 && length(p-bound.xy) < bound.z + 1.0) || shore_metrics(p).x < 7.0) {
      return vec4f(0.0);
    }
  }
  let settings = OceanSettings(atmosphere.time, atmosphere.scene, atmosphere.wind,
    atmosphere.weather.w, atmosphere.resolution * select(1.0, 0.5, coarse), atmosphere.seed,
    atmosphere.flight.xyz, atmosphere.flight.w, atmosphere.pitch,
    atmosphere.light.rgb, atmosphere.ambient.rgb, atmosphere.swell, atmosphere.light.w, atmosphere.rain,
    atmosphere.ocean.y, atmosphere.ocean.z, atmosphere.ocean.w, atmosphere.pointer,
    // sea-sky-magic: the awakened gifts (view.wgsl).
    atmosphere.magic, atmosphere.waking, atmosphere.wakingLight, atmosphere.lamp, atmosphere.wisp, atmosphere.wispColour,
    // boat: the lantern.
    atmosphere.lantern,
    // waking: the wave.
    atmosphere.wakingWave, atmosphere.wakingTint);
  let extent = textureDimensions(worldLayer);
  let pixel = vec2i(min(vec2u(uv * vec2f(extent)), extent - 1u));
  // Unpremultiply both radiance and distance at multisampled silhouettes.
  var mask = vec4f(0.0);
  var far = vec4f(0.0);
  if (resolve) {
    let pad = vec2f(0.5) / vec2f(textureDimensions(coverageLayer));
    far = textureSampleLevel(coverageLayer, filtering, clamp(uv, pad, 1.0 - pad), 0.0);
  } else if (!coarse) {
    mask = textureLoad(coverageLayer, pixel, 0);
  }
  let coverage = mask.r;
  var surface = textureLoad(worldLayer, pixel, 0) / max(coverage, 1.0/255.0);
  if (coverage < 0.02) { surface = vec4f(0.0); }
  // A fading seabed has coverage-weighted neighbours that mimic occluders.
  let height = atmosphere.flight.y + ray.y * surface.w;
  let contact = smoothstep(0.02, 0.19, height) * smoothstep(0.98, 1.0, coverage);
  if (contact > 0.0 && surface.w > 0.0 && surface.w < 10.0) {
    surface = vec4f(surface.rgb * mix(1.0, contact_light(pixel, surface.w, vec2i(extent)), contact), surface.w);
  }
  var color = far.rgb;
  if (far.a < 0.9999) {
    color = ocean_view(ray, light, sky, settings, cloudNoise, filtering, skyTexture,
    waves0, waves1, waves2, waves3, foamLayer, shoreRocks, shoreGrid, skyTable, landField, catWake, islandTable, surface, coverage, extent.x > 1u);
  }
  if (coarse) { return vec4f(color, 1.0); }
  // The direct disc is composited through cloud transmission. Water uses its
  // integrated BRDF instead of reflecting a low-resolution disc a second time.
  let disc = 1.0 - smoothstep(0.006 - edge, 0.006 + edge, sun_distance);
  // Clip each point of the disc against the actual sea horizon, not its centre.
  let above_sea = smoothstep(-horizon_edge * 0.5, horizon_edge * 0.5, ray.y);
  if (surface.w == 0.0) {
    // The disc is the sun's true radiance through the air and clouds; the
    // filmic shoulder turns it white-hot at noon and deep orange at sunset.
    var sun_colour = atmosphere.light.rgb * 60.0;
    // sky-events: the green flash. Air is a weak prism: low on the horizon
    // it lifts the sun's green image a little above its red one, so the
    // upper limb wears a green rim and the last sliver over a clean sea
    // horizon turns green before it goes (scaled with the enlarged disc).
    if (atmosphere.optics.z > 0.0 && disc > 0.0) {
      let limb = smoothstep(0.0044, 0.0057, ray.y - atmosphere.sun.y);
      // The last ~10 s: only the green image is left above the sea.
      let sliver = 1.0 - smoothstep(0.0017, 0.0034, atmosphere.sun.y + 0.006);
      // Faint beside the full disc: a green that the tonemap keeps green.
      let green = vec3f(0.06, 1.0, 0.3) * 3.0;
      sun_colour = mix(sun_colour, green, atmosphere.optics.z * max(limb * 0.6 * sliver, sliver * sliver));
    }
    color = mix(color, sun_colour, disc * above_sea * sky_sample.a * (1.0 - night));
    // A soft aureole around the disc: forward scattering in hazy coastal air.
    color += atmosphere.light.rgb * exp(-sun_distance * 90.0) * 0.12 * above_sea * sky_sample.a * (1.0 - night);
    if (ray.y > -0.001) {
      color += night_sky(ray, night, sky_sample.a * above_sea, dot(sky, vec3f(0.2126, 0.7152, 0.0722)));
    } else if (MAGIC_AWAKE && atmosphere.magic.y > 0.0 && night > 0.01) {
      // sea-sky-magic: the stars gift on a calm night: bright stars mirrored
      // in the sea as a broken path, each row of swell tilting them aside.
      color += star_path(ray, night, sky_sample.a);
    }
    // sky-events: sharp transient lights, each skipped unless it is happening.
    if (atmosphere.bolt.w > 0.0 || atmosphere.meteor.w > 0.0 || atmosphere.trail.w > 0.0 || atmosphere.satellite.w > 0.0) {
      color += sky_events(ray, sky_sample.a * above_sea);
    }
  }
  if (coverage > 0.0 && coverage < 1.0 && ray.y > 0.0) {
    color = mix(sky, color, coverage);
  }
  if (extent.x > 1u && atmosphere.wisp.w > 0.0) {
    let coast = vec3f((ray.x + ray.z) * 0.707107, ray.y, (ray.z - ray.x) * 0.707107);
    let offset = atmosphere.wisp.xyz - atmosphere.flight.xyz;
    let along = dot(coast, offset);
    if (along > 0.0 && (surface.w == 0.0 || along < surface.w)) {
      let r = length(offset - along * coast) / max(0.035, along * 0.004);
      color += atmosphere.wispColour.rgb * atmosphere.wisp.w * (5.0 * exp(-r*r) + 0.65 * exp(-0.55*r));
    }
  }
  if (mask.a > 0.0) {
    let fill = atmosphere.ambient.rgb + atmosphere.light.rgb * max(light.y, 0.0) * 0.31831;
    color = color * (1.0-mask.a) + fill * (mask.g*vec3f(0.84,0.94,1.0) + mask.b*vec3f(0.52,0.37,0.2));
  }
  // Spray and dust carry one unit of colour per unit of opacity.
  // Any excess is additive pollen or firelight from the same batch.
  color += max(0.0,mask.g+mask.b-mask.a-0.004)*vec3f(1.8,0.98,0.19);
  // One-level dither against banding in the sky gradients.
  let dither = (hash2(floor(uv * atmosphere.resolution)).x - 0.5) / 255.0;
  let local = mix(1.0-smoothstep(-0.18,0.0,ray.y),1.0-smoothstep(25.0,120.0,surface.w),coverage);
  return vec4f(tonemap(color, tone_adapt(night, atmosphere.weather.w), local) + dither, 1.0);
}

// The Moon and stars need full-resolution pixels: the cloud pass is
// upscaled, which smeared them. One pixel's angle sets their sharpness;
// on dense displays it stays a CSS-pixel-ish size so stars don't vanish.
fn night_sky(ray: vec3f, night: f32, clear: f32, background: f32) -> vec3f {
  let pixel = 1.0 / (0.9 * min(atmosphere.resolution.y, 1300.0));
  let sidereal = atmosphere.celestial.x;
  let latitude = atmosphere.celestial.y;
  // Sunlight reaching the Moon, reddened on its way down to us; the
  // exposure is capped so the disc keeps its maria at night instead of
  // burning to white, and it shows pale by day as the real Moon does. The
  // disc is drawn about four times its true 0.26° radius, like the sun,
  // so its face reads.
  var light = vec3f(0.0);
  var moon_cover = 0.0;
  if (length(ray - atmosphere.moon) < 0.019 + pixel * 2.0) {
    // sea-sky-magic: the stars gift makes the day moon a little more present.
    let moonlight = sun_radiance(atmosphere.moon) * min(atmosphere.light.w, 0.95) * (1.0 + select(0.0, atmosphere.magic.y * 0.6 * (1.0 - night), MAGIC_AWAKE));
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

// sea-sky-magic: the star path. A calm sea mirrors the brightest stars,
// broken by the swell into short wavering dashes, row by row.
fn star_path(ray: vec3f, night: f32, clear: f32) -> vec3f {
  let calm = 1.0 - smoothstep(3.0, 9.0, length(atmosphere.wind));
  if (calm <= 0.0) { return vec3f(0.0); }
  let pixel = 1.0 / (0.9 * min(atmosphere.resolution.y, 1300.0));
  let rows = floor(-ray.y * atmosphere.resolution.y * 0.45);
  let h = hash2(vec2f(rows, floor(atmosphere.time * 3.0 + rows * 0.13)));
  // Each row of swell tilts the mirror a little sideways.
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

// sky-events: a lightning bolt (and its smeared reflection in the sea),
// meteors and satellites, at full resolution like the stars.
fn sky_events(ray: vec3f, clear: f32) -> vec3f {
  let pixel = 1.0 / (0.9 * min(atmosphere.resolution.y, 1300.0));
  var light = vec3f(0.0);
  if (atmosphere.bolt.w > 0.0) {
    let foot = normalize(vec3f(atmosphere.bolt.x, 0.0, atmosphere.bolt.z));
    // The channel outshines everything: far past white whatever the exposure.
    let brightness = atmosphere.bolt.w * 60.0 * max(atmosphere.light.w, 0.6);
    if (ray.y >= 0.0) {
      light += lightning_bolt(ray, foot, atmosphere.bolt.y, atmosphere.optics.w, pixel) * brightness;
    } else {
      // The sea's slopes smear its mirror image into a broken, wavering
      // column of glints.
      let mirror = vec3f(ray.x, -ray.y, ray.z);
      let rows = hash2(vec2f(floor(-ray.y * atmosphere.resolution.y * 0.6), 7.0)).x;
      light += lightning_bolt(mirror, foot, atmosphere.bolt.y, atmosphere.optics.w, pixel * 5.0) * brightness
        * 0.03 * (0.25 + rows * rows * 1.5);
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

fn hash2(p: vec2f) -> vec2f {
  var q = fract(vec3f(p.x, p.y, p.x) * vec3f(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
}

// Paired taps cancel the depth gradient of a plane. Only concave
// neighbourhoods darken, fading to zero at large depth discontinuities.
fn contact_light(pixel: vec2i, depth: f32, extent: vec2i) -> f32 {
  let span = clamp(0.08 * f32(extent.y) / depth, 2.0, 36.0);
  let taps = array<vec2f,4>(vec2f(0.19,0.08),vec2f(-0.15,0.39),vec2f(0.58,-0.36),vec2f(0.55,0.82));
  var occ = 0.0;
  let pairs = select(2,4,depth < 4.0);
  for (var i = 0; i < pairs; i++) {
    let d = vec2i(round(taps[i] * span));
    let a = textureLoad(worldLayer, clamp(pixel+d,vec2i(0),extent-1), 0).w;
    let b = textureLoad(worldLayer, clamp(pixel-d,vec2i(0),extent-1), 0).w;
    let delta = vec2f(depth-a, depth-b);
    let weights = 1.0-smoothstep(vec2f(0.08),vec2f(0.44),abs(delta));
    let angle = clamp(delta / (0.02 + f32(i)*0.02), vec2f(-1), vec2f(1));
    occ += max(0.0, dot(weights,angle)-0.08);
  }
  return 1.0-min(0.24,occ*0.296/f32(pairs))*(1.0-smoothstep(6.0,10.0,depth));
}
