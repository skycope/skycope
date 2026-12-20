// The distant archipelago (src/archipelago.js): four or five seeded islands
// 1-6 km out, drawn forward after the land's shading into the core's hdr,
// motion and depth (src/core/islands.js), so the sea and the sky background
// keep to the pixels they leave. Port of archipelago.js FRAGMENT, lit by
// the frame's own sun, sky SH and haze. Coast space throughout.
import { FrameUniforms } from "./common.wgsl";
import { INV_PI, eval_sky_sh, compute_motion, coast_to_world_dir } from "./shade-common.wgsl";

struct IslandUniforms {
  islands: array<vec4f, 5>, // height, salt, asymmetry, distance
  extinction: vec4f,        // rgb per metre, w: pixel angle (rad)
}

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var<uniform> isles: IslandUniforms;

struct IslandIn {
  @location(0) pos: vec3f,
  @location(1) normal: vec3f,
  @location(2) island: vec3f, // u, v, biome + id * 4 + 0.5
}

struct IslandOut {
  @builtin(position) clip: vec4f,
  @location(0) pos: vec3f,
  @location(1) normal: vec3f,
  @location(2) island: vec3f,
}

struct IslandTargets {
  @location(0) hdr: vec4f,
  @location(1) motion: vec4f,
}

@vertex
fn vs_islands(v: IslandIn) -> IslandOut {
  var o: IslandOut;
  o.clip = frame.viewProj * vec4f(v.pos, 1.0);
  o.pos = v.pos;
  o.normal = v.normal;
  o.island = v.island;
  return o;
}

fn hash21(p: vec2f) -> f32 {
  var q = fract(vec3f(p.x, p.y, p.x) * 0.1031);
  q += vec3f(dot(q, q.yzx + 33.33));
  return fract((q.x + q.y) * q.z);
}

fn vnoise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2f(1.0, 0.0)), w.x), mix(hash21(i + vec2f(0.0, 1.0)), hash21(i + vec2f(1.0, 1.0)), w.x), w.y);
}

@fragment
fn fs_islands(in: IslandOut) -> IslandTargets {
  let height = in.pos.y;
  // The shoreline: the sea shows where the interpolated surface dips under it.
  if (height < 0.0) { discard; }
  let code = i32(in.island.z);
  let id = code / 4;
  let biome = code - id * 4;
  let info = isles.islands[min(id, 4)];
  let peak = info.x;
  let salt = info.y;
  let toEye = frame.eyeCoast.xyz - in.pos;
  let distance = length(toEye);
  let view = toEye / distance;
  // One pixel's footprint, in metres: detail finer than ~3 px fades out.
  let footprint = distance * isles.extinction.w;
  // Three's world xz (z mirrored), so the pattern lies as live's does.
  let p = vec2f(in.pos.x, -in.pos.z) + salt * 1.37;
  let elevation = height / max(peak, 1.0);
  var n = normalize(in.normal);
  let slope = 1.0 - n.y;

  let crownFade = 1.0 - smoothstep(3.0, 7.0, footprint);
  let clumps = vnoise(p / 38.0);
  let crowns = mix(0.5, vnoise(p / 11.0), crownFade);
  let e = 4.0;
  let grad = vec2f(
    vnoise((p + vec2f(e, 0.0)) / 11.0) - vnoise((p - vec2f(e, 0.0)) / 11.0),
    vnoise((p + vec2f(0.0, e)) / 11.0) - vnoise((p - vec2f(0.0, e)) / 11.0),
  ) * crownFade;

  var albedo: vec3f;
  var bump = 0.0;
  var rough = 1.0;
  if (biome == 0) {
    albedo = mix(vec3f(0.022, 0.048, 0.022), vec3f(0.05, 0.085, 0.035), clumps * 0.6 + crowns * 0.4);
    albedo = mix(albedo, vec3f(0.2, 0.19, 0.16), smoothstep(0.62, 0.8, slope + clumps * 0.2) * 0.7);
    bump = 1.6;
  } else if (biome == 1) {
    albedo = mix(vec3f(0.075, 0.085, 0.055), vec3f(0.13, 0.13, 0.085), clumps);
    albedo = mix(albedo, vec3f(0.34, 0.31, 0.25), smoothstep(0.55, 0.75, clumps + slope * 0.6 - crowns * 0.2) * 0.8);
    albedo *= 0.85 + 0.3 * crowns;
    bump = 0.8;
  } else if (biome == 2) {
    let streak = vnoise(vec2f(p.x / 7.0, p.y / 7.0) + vec2f(0.0, height / 5.0));
    albedo = mix(vec3f(0.2, 0.19, 0.17), vec3f(0.36, 0.33, 0.29), clumps * 0.6 + streak * 0.4 * crownFade + 0.2 * (1.0 - crownFade));
    albedo = mix(albedo, vec3f(0.06, 0.08, 0.045), (1.0 - smoothstep(0.12, 0.35, slope)) * smoothstep(0.4, 0.7, clumps) * 0.8);
    bump = 0.6;
    rough = 0.8;
  } else {
    albedo = mix(vec3f(0.46, 0.4, 0.3), vec3f(0.56, 0.49, 0.37), crowns);
    albedo = mix(albedo, vec3f(0.1, 0.12, 0.07), smoothstep(0.35, 0.6, elevation) * smoothstep(0.45, 0.7, clumps) * 0.7);
    bump = 0.3;
  }
  // A bare band at every shore, then a thin line of surf at the waterline.
  let band = 1.0 - smoothstep(1.5, 4.0 + clumps * 4.0, height);
  albedo = mix(albedo, select(vec3f(0.13, 0.12, 0.105), vec3f(0.34, 0.3, 0.23), biome == 3), band);
  let surf = (1.0 - smoothstep(0.1, 0.5 + clumps * 0.6, height)) * (1.0 - smoothstep(1.0, 4.0, footprint) * 0.6);
  albedo = mix(albedo, vec3f(0.6, 0.63, 0.65), surf);

  // The crowns' bump, in Three's world (live's normal and grad lie there).
  var nw = coast_to_world_dir(n);
  nw = normalize(nw + vec3f(-grad.x, 0.0, -grad.y) * bump);
  let sunW = frame.sunDir.xyz;
  var sun = max(dot(nw, sunW), 0.0);
  sun *= mix(1.0, 0.55 + 0.45 * crowns, select(0.4, 1.0, biome == 0));
  // Sky and bounce: the frame's SH (sky above, ground bounce below),
  // without the land's night fill (core/lighting.js NIGHT_LAND.fill 4.5):
  // live lights the islands with the plain sky, near black by night.
  let nightFill = 1.0 + 4.5 * frame.sunColor.w;
  let light = frame.sunColor.rgb * sun * INV_PI * rough + eval_sky_sh(nw, frame.skySH) * (INV_PI / nightFill);
  var colour = albedo * light;

  // Aerial perspective: the horizon haze along this line of sight.
  let transmit = exp(-distance * isles.extinction.xyz);
  let viewW = coast_to_world_dir(view);
  let level = normalize(vec3f(-viewW.x, 0.0, -viewW.z));
  let sunFlat = normalize(vec3f(sunW.x, 0.0, sunW.z) + 1e-5);
  let haze = mix(frame.hazeAway.rgb, frame.hazeToward.rgb, pow(clamp(0.5 + 0.5 * dot(level, sunFlat), 0.0, 1.0), 2.5));
  let luma = dot(colour, vec3f(0.2126, 0.7152, 0.0722));
  colour = mix(colour, vec3f(luma), (1.0 - transmit.g) * 0.4);
  colour = colour * transmit + haze * (1.0 - transmit);

  var out: IslandTargets;
  out.hdr = vec4f(max(colour, vec3f(0.0)), distance);
  out.motion = compute_motion(frame, in.pos, in.pos);
  return out;
}
