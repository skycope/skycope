// What the cat leaves behind in the joined frame (src/joined/cat-traces.js):
//   1. Paw prints in sand and wet-paw marks on rock (cat-ground.js createPawPrints):
//      deferred instanced decals before the resolve, multiplying linear hdr
//      inside a scissor, never darkening plants or the sea; plus the night
//      bioluminescent flash and land-magic glow (additive) when active.
//   2. Kicked-up sand grains (cat-ground.js createDust): sprites after the
//      resolve at output resolution, depth-tested against land, cat and sea.
//   3. Water splashes, drops and torn sheets (cat-ground.js createSpray):
//      streaked sprites after the resolve, tonemapped and depth-tested.
//   4. Whiskers (cat.js whiskers): anti-aliased 1-pixel output-resolution
//      segments after the resolve, tonemapped and depth-tested.
import { FrameUniforms, SHADE_SHORE_BED } from "../../core/shaders/common.wgsl";
import { d_shore, shore_along, eval_swash } from "../../core/shaders/surface-common.wgsl";
import { sample_shadow_hook, coast_to_world_dir, position_from_depth } from "../../core/shaders/shade-common.wgsl";
import { tonemap } from "../../shaders/tone.wgsl";
import { water_piece } from "./water-piece.wgsl";

// ===========================================================================
// 1. Paw prints (before resolve, into core hdrTex)
// ===========================================================================

struct PrintUniforms {
  timeNightSkyMagic: vec4f, // x: printTime, y: printNight, z: skyLum, w: magicLevel
  magicColourNight: vec4f,  // rgb: magic colour, w: magicNight
  sunAndPad: vec4f,         // x: sunLum, yzw: unused
}

struct PrintInstance {
  c0: vec4f,    // instanceMatrix col 0 (right * sx)
  c1: vec4f,    // instanceMatrix col 1 (up, unit normal)
  c2: vec4f,    // instanceMatrix col 2 (fwd * sz)
  c3: vec4f,    // instanceMatrix col 3 (origin)
  life: vec4f,  // born, strength, wetness, rock
  shape: vec4f, // side, front, softness, speed
}

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var<uniform> printU: PrintUniforms;
@group(0) @binding(2) var<storage, read> printInsts: array<PrintInstance>;
@group(0) @binding(3) var sunShadow: texture_depth_2d_array;
@group(0) @binding(4) var cmp: sampler_comparison;
@group(0) @binding(5) var visTex: texture_2d<u32>;
@group(0) @binding(6) var sceneDepth: texture_depth_2d;

struct PrintVsOut {
  @builtin(position) pos: vec4f,
  @location(0) @interpolate(flat) idx: u32,
  @location(1) @interpolate(flat) fade: f32,
  @location(2) @interpolate(flat) glow: f32,
  @location(3) @interpolate(flat) magic: f32,
  @location(4) @interpolate(flat) soft: f32,
  @location(5) @interpolate(flat) fill: f32,
}

fn ss(a: f32, b: f32, x: f32) -> f32 {
  let t = clamp((x - a) / (b - a), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

fn ellipse(q: vec2f, c: vec2f, r: vec2f) -> f32 {
  return length((q - c) / r);
}

fn pit(d: f32, edge: f32) -> f32 {
  return 1.0 - smoothstep(1.0 - edge, 1.0 + edge * 0.5, d);
}

fn print_hash(p: vec2f) -> f32 {
  return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453);
}

fn print_noise(p: vec2f) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(print_hash(i), print_hash(i + vec2f(1.0, 0.0)), f.x),
    mix(print_hash(i + vec2f(0.0, 1.0)), print_hash(i + vec2f(1.0, 1.0)), f.x),
    f.y,
  );
}

// cat-ground.js PRINT_HEIGHT: height at q (print space, y forward).
fn print_height(q: vec2f, shape: vec4f, seed: f32) -> f32 {
  var s = vec2f(q.x * shape.x, q.y);
  let soft = shape.z;
  let n = (print_noise(q * 7.0 + seed * 13.0) - 0.5) * 0.35 * soft;
  let edge = mix(0.12, 0.4, soft);
  let dig = shape.w;
  s.y -= 0.08 * dig * smoothstep(0.0, -0.8, s.y);
  let wide = mix(0.88, 1.0, shape.y);
  s.x /= wide;
  let padD = min(
    ellipse(s, vec2f(0.0, -0.3), vec2f(0.4, 0.28)),
    min(
      min(
        ellipse(s, vec2f(-0.24, -0.46), vec2f(0.17, 0.16)),
        ellipse(s, vec2f(0.0, -0.5), vec2f(0.17, 0.16)),
      ),
      ellipse(s, vec2f(0.24, -0.46), vec2f(0.17, 0.16)),
    ),
  );
  let t1 = ellipse(s, vec2f(-0.5, 0.14), vec2f(0.13, 0.155));
  let t2 = ellipse(s, vec2f(-0.18, 0.44), vec2f(0.13, 0.16));
  let t3 = ellipse(s, vec2f(0.18, 0.5), vec2f(0.13, 0.16));
  let t4 = ellipse(s, vec2f(0.5, 0.18), vec2f(0.13, 0.155));
  let toes = min(min(t1, t2), min(t3, t4));
  let d = min(padD, toes) + n;
  // Dry sand slides in round the paw: a broad soft dimple holds the pads.
  let dimple = pit(ellipse(s, vec2f(0.0, -0.05), vec2f(0.72, 0.82)) + n, 0.45) * soft * 0.6;
  let depth = max(pit(d, edge) * mix(1.0, 0.8, soft) + pit(toes + n, edge) * dig * 0.4, dimple);
  // A running or landing paw drags a short furrow back from the pad.
  let drag = pit(ellipse(s + vec2f(n * 0.3, 0.0), vec2f(0.0, -0.85), vec2f(0.3, 0.4)), edge) * smoothstep(0.4, 0.9, dig) * 0.55;
  var rim = smoothstep(1.0, 1.25, d) * (1.0 - smoothstep(1.25, 1.9, d));
  rim *= soft * 0.35 * (1.0 + dig * smoothstep(0.0, -1.0, q.y) * 2.0);
  return -max(depth, drag) + rim;
}

// Project the print's thin 3D bounding box to a tight screen-space NDC quad,
// guaranteeing each covered pixel is shaded at most once with no z-fighting.
fn print_screen_quad(p: PrintInstance, grow: f32, vid: u32) -> vec4f {
  let hx = 0.5 * grow;
  let hy = 0.035;
  let hz = 0.5 * grow;
  var minNdc = vec2f(1e9, 1e9);
  var maxNdc = vec2f(-1e9, -1e9);
  var front = 0u;
  var behind = false;
  for (var k = 0u; k < 8u; k++) {
    let sx = select(-hx, hx, (k & 1u) != 0u);
    let sy = select(-hy, hy, (k & 2u) != 0u);
    let sz = select(-hz, hz, (k & 4u) != 0u);
    let world = p.c3.xyz + p.c0.xyz * sx + p.c1.xyz * sy + p.c2.xyz * sz;
    let c = frame.viewProj * vec4f(world, 1.0);
    if (c.w <= 0.05) {
      behind = true;
    } else {
      let ndc = c.xy / c.w;
      minNdc = min(minNdc, ndc);
      maxNdc = max(maxNdc, ndc);
      front += 1u;
    }
  }
  if (front == 0u) { return vec4f(0.0, 0.0, -2.0, 1.0); }
  if (behind) {
    minNdc = vec2f(-1.0, -1.0);
    maxNdc = vec2f(1.0, 1.0);
  } else {
    // One internal pixel margin for jittered depth reconstruction.
    let pad = frame.viewport.zw * 2.0;
    minNdc = max(minNdc - pad, vec2f(-1.0));
    maxNdc = min(maxNdc + pad, vec2f(1.0));
    if (minNdc.x >= maxNdc.x || minNdc.y >= maxNdc.y) {
      return vec4f(0.0, 0.0, -2.0, 1.0);
    }
  }
  let x = select(minNdc.x, maxNdc.x, (vid & 2u) != 0u);
  let y = select(minNdc.y, maxNdc.y, (vid & 1u) != 0u);
  return vec4f(x, y, 0.0, 1.0);
}

@vertex
fn vs_print(@builtin(vertex_index) vid: u32, @builtin(instance_index) inst: u32) -> PrintVsOut {
  var o: PrintVsOut;
  o.pos = vec4f(0.0, 0.0, -2.0, 1.0);
  o.idx = inst;
  o.fade = 0.0;
  o.fill = 0.0;
  o.glow = 0.0;
  o.magic = 0.0;
  o.soft = 0.0;
  let p = printInsts[inst];
  let age = printU.timeNightSkyMagic.x - p.life.x;
  var span = mix(110.0, 50.0, p.life.z * (1.0 - p.life.w));
  if (p.life.w > 0.5) { span = 18.0; }
  var fade = p.life.y * smoothstep(0.0, 0.08, age) * (1.0 - smoothstep(span * 0.45, span, age));
  // In wet sand a print lasts until the next swash runs over it (live:
  // ten seconds whatever the sea did): gone under the film, and gone once
  // the water that covered it after it was made has drawn back.
  if (p.life.w < 0.5 && (frame.switches.y & SHADE_SHORE_BED) != 0u && frame.terrainRect.z < 0.01) {
    let at = p.c3.xz;
    let sw = eval_swash(shore_along(at), d_shore(at), frame.motionCurr.windParams.y, 0.0, frame.swell);
    let dryAge = -24.0 * log(max(sw.z, 1e-6));
    let washed = max(smoothstep(0.2, 0.7, sw.x), select(0.0, 1.0, sw.z > 0.02 && dryAge < age - 0.3));
    fade *= 1.0 - washed;
    o.fill = p.life.z * smoothstep(0.5, 12.0, age);
  }
  if (fade <= 0.001) { return o; }
  o.pos = print_screen_quad(p, 1.0, vid);
  o.fade = fade;
  o.soft = min(1.0, p.shape.z + smoothstep(0.0, span, age) * 0.5);
  return o;
}

@fragment
fn fs_print(i: PrintVsOut) -> @location(0) vec4f {
  let px = vec2i(i.pos.xy);
  let d = textureLoad(sceneDepth, px, 0);
  if (d <= 0.0) { discard; }
  let p = printInsts[i.idx];
  let vis = textureLoad(visTex, px, 0).r;
  let isTerrain = (vis & 0xC0000000u) == 0x80000000u;
  let isRock = (vis & 0x80000000u) == 0u && (vis & 0x40000000u) != 0u;
  if (p.life.w > 0.5) {
    if (!isRock && !isTerrain) { discard; }
  } else {
    if (!isTerrain) { discard; }
  }
  let pos = position_from_depth(frame, vec2u(px), d);
  let rel = pos - p.c3.xyz;
  let lx = dot(rel, p.c0.xyz) / max(dot(p.c0.xyz, p.c0.xyz), 1e-8);
  let ly = dot(rel, p.c1.xyz) / max(dot(p.c1.xyz, p.c1.xyz), 1e-8);
  let lz = dot(rel, p.c2.xyz) / max(dot(p.c2.xyz, p.c2.xyz), 1e-8);
  if (abs(lx) > 0.5 || abs(lz) > 0.5 || abs(ly) > 0.035) { discard; }
  let q = vec2f(lx * 2.0, lz * 2.0);
  let shape = vec4f(p.shape.x, p.shape.y, i.soft, p.shape.w);
  let seed = fract(p.life.x * 7.13);

  var m: vec3f;
  if (p.life.w > 0.5) {
    // Wet paws on rock: a dark stamp, no relief.
    let h = -print_height(q, shape, seed);
    let mark = smoothstep(0.2, 0.8, h) * i.fade;
    m = vec3f(1.0 - mark * 0.35);
  } else {
    let e = 0.06;
    let h0 = print_height(q, shape, seed);
    let hx = print_height(q + vec2f(e, 0.0), shape, seed);
    let hy = print_height(q + vec2f(0.0, e), shape, seed);
    let relief = mix(0.11, 0.12, shape.z) * i.fade;
    let grad = vec2f(hx - h0, hy - h0) / e * relief;
    let vT = normalize(coast_to_world_dir(p.c0.xyz));
    let vB = normalize(coast_to_world_dir(-p.c2.xyz));
    let vN = normalize(coast_to_world_dir(p.c1.xyz));
    let n = normalize(vN - vT * grad.x - vB * grad.y);
    let sunDir = frame.sunDir.xyz;
    let flatLit = max(dot(vN, sunDir), 0.0);
    let tilt = max(dot(n, sunDir), 0.0);
    let ao = 1.0 - clamp(-h0, 0.0, 1.0) * 0.45 * i.fade;
    let nCoast = normalize(p.c1.xyz);
    let sunVis = sample_shadow_hook(sunShadow, cmp, frame, pos, nCoast, 0.0);
    // A low sun throws the rim's shadow into the pit: step toward the sun
    // in print space and compare the rise with the sun's height.
    let sunT = vec2f(dot(sunDir, vT), dot(sunDir, vB));
    let sunLen = length(sunT);
    var rimShade = 0.0;
    if (sunLen > 0.05 && flatLit > 0.0) {
      let stepQ = 0.28;
      let hs = print_height(q + sunT / sunLen * stepQ, shape, seed);
      let rise = (hs - h0) / stepQ * relief;
      rimShade = smoothstep(0.0, 0.25, rise - flatLit / sunLen) * i.fade;
    }
    let sunPart = printU.sunAndPad.x * sunVis;
    let skyLum = printU.timeNightSkyMagic.z;
    let shade = (sunPart * tilt * (1.0 - rimShade) + skyLum * ao) / max(1e-4, sunPart * flatLit + skyLum);
    let bottom = clamp(-h0, 0.0, 1.0) * i.fade;
    // Compacted wet sand is darker, darker still as the water it draws up
    // fills the pit; pushed-up dry grains on the rim are paler.
    let wetTint = mix(vec3f(0.72, 0.72, 0.75), vec3f(0.55, 0.57, 0.62), i.fill);
    var tint = mix(vec3f(1.0), mix(vec3f(0.92, 0.91, 0.89), wetTint, p.life.z), bottom);
    tint *= 1.0 + max(h0, 0.0) * 0.35 * (1.0 - p.life.z) * i.fade;
    m = tint * shade;
  }

  // Live multiplies an sRGB-encoded RGBA8 target; convert to linear HDR factor.
  let linM = pow(clamp(m, vec3f(0.0), vec3f(1.0)), vec3f(2.2));
  // Never darken the seabed under the swash/sea (matches actor-cat.wgsl fs_ground).
  var under = 0.0;
  if ((frame.switches.y & SHADE_SHORE_BED) != 0u && frame.terrainRect.z < 0.01) {
    under = (1.0 - ss(-0.35, 0.7, d_shore(pos.xz))) * (1.0 - ss(0.25, 0.6, pos.y));
  }
  return vec4f(mix(linM, vec3f(1.0), under), 1.0);
}

@vertex
fn vs_print_glow(@builtin(vertex_index) vid: u32, @builtin(instance_index) inst: u32) -> PrintVsOut {
  var o: PrintVsOut;
  o.pos = vec4f(0.0, 0.0, -2.0, 1.0);
  o.idx = inst;
  o.fade = 0.0;
  o.glow = 0.0;
  o.magic = 0.0;
  o.soft = 0.0;
  let p = printInsts[inst];
  let age = printU.timeNightSkyMagic.x - p.life.x;
  let night = printU.timeNightSkyMagic.y;
  let magicLvl = printU.timeNightSkyMagic.w;
  let glow = night * p.life.z * (1.0 - p.life.w) * p.life.y
    * smoothstep(0.0, 0.05, age) * (exp(-age * 1.4) * 0.8 + exp(-age * 0.25) * 0.2);
  let magic = magicLvl * max(p.life.y, 0.6) * step(0.01, p.life.y)
    * smoothstep(0.0, 0.12, age) * (exp(-age * 0.9) * 0.75 + exp(-age * 0.22) * 0.25);
  if (glow <= 0.003 && magic <= 0.003) { return o; }
  let grow = select(1.0, 4.0, magic > 0.003);
  o.pos = print_screen_quad(p, grow, vid);
  o.glow = glow;
  o.magic = magic;
  o.soft = p.shape.z;
  return o;
}

@fragment
fn fs_print_glow(i: PrintVsOut) -> @location(0) vec4f {
  let px = vec2i(i.pos.xy);
  let d = textureLoad(sceneDepth, px, 0);
  if (d <= 0.0) { discard; }
  let p = printInsts[i.idx];
  let vis = textureLoad(visTex, px, 0).r;
  let isTerrain = (vis & 0xC0000000u) == 0x80000000u;
  let isRock = (vis & 0x80000000u) == 0u && (vis & 0x40000000u) != 0u;
  if (!isTerrain && !(p.life.w > 0.5 && isRock)) { discard; }
  let pos = position_from_depth(frame, vec2u(px), d);
  let rel = pos - p.c3.xyz;
  let lx = dot(rel, p.c0.xyz) / max(dot(p.c0.xyz, p.c0.xyz), 1e-8);
  let ly = dot(rel, p.c1.xyz) / max(dot(p.c1.xyz, p.c1.xyz), 1e-8);
  let lz = dot(rel, p.c2.xyz) / max(dot(p.c2.xyz, p.c2.xyz), 1e-8);
  let grow = select(1.0, 4.0, i.magic > 0.003);
  if (abs(lx) > 0.5 * grow || abs(lz) > 0.5 * grow || abs(ly) > 0.035) { discard; }
  let q = vec2f(lx * 2.0, lz * 2.0);
  let shape = vec4f(p.shape.x, p.shape.y, i.soft, p.shape.w);
  let seed = fract(p.life.x * 7.13);
  let h = clamp(-print_height(q, shape, seed), 0.0, 1.0);
  let sparks = step(0.93, print_hash(floor(q * 9.0) + floor(i.glow * 40.0)));
  var c = vec3f(0.05, 0.42, 0.95) * i.glow * (h * 0.25 + sparks * h * 0.8);
  if (i.magic > 0.0) {
    let r2 = dot(q, q) / 16.0;
    let pool = exp(-r2 * 9.0) * 0.35 + exp(-r2 * 30.0) * 0.4;
    let motes = step(0.965, print_hash(floor(q * 3.0) + seed * 17.0)) * exp(-r2 * 6.0);
    c += printU.magicColourNight.rgb * i.magic * (pool + h * 1.3 + motes * 0.9) * mix(0.35, 1.0, printU.magicColourNight.w);
  }
  var under = 0.0;
  if ((frame.switches.y & SHADE_SHORE_BED) != 0u && frame.terrainRect.z < 0.01) {
    under = (1.0 - ss(-0.35, 0.7, d_shore(pos.xz))) * (1.0 - ss(0.25, 0.6, pos.y));
  }
  // Convert display-space additive glow to linear HDR pre-TONE_GAIN (1.6).
  let hdr = pow(max(c, vec3f(0.0)), vec3f(2.2)) * (1.0 / 1.6) * (1.0 - under);
  if (max(hdr.r, max(hdr.g, hdr.b)) < 1e-4) { discard; }
  return vec4f(hdr, 1.0);
}

// ===========================================================================
// 2, 3, 4. Post-resolve pass (dust, water splashes, whiskers)
// ===========================================================================

struct PostUniforms {
  viewProj: mat4x4f,       // unjittered coast metres, infinite reverse Z
  headMatrix: mat4x4f,     // head bone matrixWorld (coast metres)
  dustLight: vec4f,        // rgb: dust light (display space), w: dustTime
  splashLight: vec4f,      // rgb: foam light (linear HDR), w: splashTime
  whiskerLight: vec4f,     // rgb: whisker light (linear HDR), w: dustScale
  view: vec4f,             // xy: output w/h, zw: internal w/h
  params: vec4f,           // x: splashScale, y: splashMax, z: near, w: adapt
  jitterNight: vec4f,      // xy: jitterUv, z: night, w: storm (0..1)
  sunDir: vec4f,           // xyz: coast-space sun dir, w: splashSheets switch
  eyePos: vec4f,           // xyz: camera eye (coast metres), w: splashDrops switch
}

// Drops: every particle is water with volume, lit as a little lens or an
// aerated clump, blurred over one exposure only (no strings, no crown walls).
fn splash_drops() -> bool { return postU.eyePos.w > 0.5; }
// Motion blur (s), and at most this many drop widths of streak: the eye
// follows a drop, so a fast one near the eye still reads as a drop.
const DROP_EXPOSURE: f32 = 0.012;
const DROP_STREAK: f32 = 2.5;

@group(0) @binding(8) var<uniform> postU: PostUniforms;
@group(0) @binding(9) var<storage, read> dustBuf: array<vec4f>;     // 3 vec4 per grain
@group(0) @binding(10) var<storage, read> splashBuf: array<vec4f>;   // 3 vec4 per drop/clump
@group(0) @binding(11) var<storage, read> whiskerBuf: array<vec4f>;  // 2 vec4 per segment
@group(0) @binding(12) var depthTex: texture_depth_2d;

struct SpriteOut {
  @builtin(position) pos: vec4f,
  @location(0) c: vec2f,
  @location(1) @interpolate(flat) streak: vec4f, // hs.xy, widthRatio, ageNorm
  @location(2) @interpolate(flat) look: vec4f,   // alpha, glint, clump, seed
  @location(3) depth: f32,                       // view distance (m)
  @location(4) @interpolate(flat) flight: vec4f, // flightDir.xy, backlit, storm
  @location(5) @interpolate(flat) crown: f32,     // water_piece lit.w (splash clumps)
}

fn scene_dist(fragPos: vec2f) -> f32 {
  let uv = fragPos / postU.view.xy + postU.jitterNight.xy;
  let dp = clamp(vec2i(uv * postU.view.zw), vec2i(0), vec2i(postU.view.zw) - 1);
  let d = textureLoad(depthTex, dp, 0);
  return select(1e9, postU.params.z / d, d > 0.0);
}

// ---- Kicked sand (cat-ground.js createDust, !WATER) ----------------------
@vertex
fn vs_dust(@builtin(vertex_index) vid: u32, @builtin(instance_index) inst: u32) -> SpriteOut {
  var o: SpriteOut;
  o.pos = vec4f(0.0, 0.0, -2.0, 1.0);
  o.c = vec2f(0.0);
  o.streak = vec4f(0.0, 0.0, 1.0, 0.0);
  o.look = vec4f(0.0);
  o.depth = 0.0;
  o.flight = vec4f(1.0, 0.0, 0.0, 0.0);
  let origin = dustBuf[inst * 3u].xyz;
  let velocity = dustBuf[inst * 3u + 1u].xyz;
  let birth = dustBuf[inst * 3u + 2u];
  let t = postU.dustLight.w - birth.x;
  let life = 0.55 + birth.y * 0.5;
  if (t <= 0.0 || t >= life) { return o; }
  let k = 3.0;
  let g = 4.0;
  let attenuation = exp(-k * t);
  let travel = (1.0 - attenuation) / k;
  var p = origin + velocity * travel;
  p.y -= g * (t - travel) / k;
  let alpha = (1.0 - t / life) * 0.8;
  let clip = postU.viewProj * vec4f(p, 1.0);
  if (clip.w <= 0.05) { return o; }
  let size = clamp(postU.whiskerLight.w * (0.0018 + birth.y * 0.0015) / clip.w, 1.0, 5.0);
  let corner = vec2f(f32((vid >> 1u) & 1u), f32(vid & 1u)) * 2.0 - 1.0;
  o.pos = vec4f(clip.xy + corner * (size / postU.view.xy) * clip.w, clip.z, clip.w);
  o.c = vec2f(corner.x, -corner.y);
  o.look = vec4f(alpha, 0.0, 0.0, birth.y);
  o.depth = clip.w;
  return o;
}

@fragment
fn fs_dust(i: SpriteOut) -> @location(0) vec4f {
  let r = dot(i.c, i.c);
  if (r >= 1.0) { discard; }
  let a = (1.0 - smoothstep(0.4, 1.0, r)) * i.look.x;
  if (a < 0.002) { discard; }
  if (i.depth > scene_dist(i.pos.xy) + 0.03) { discard; }
  let day = postU.dustLight.rgb * vec3f(0.62, 0.56, 0.44);
  // Keep daytime exact to live; dim cool under night so dust never glows in the dark.
  let colour = mix(day, day * vec3f(0.22, 0.27, 0.38), postU.jitterNight.z);
  return vec4f(colour, a);
}

// ---- Water splashes (cat-ground.js createSpray, WATER) -------------------
// A clear drop seen against the scene: a pale body that
// takes the water's colour, a bright Fresnel rim, the sun caught near its
// head, and its light focused through it when backlit. across: 0 on its
// axis, 1 at its edge; head: 1 at the drop's leading end. Linear HDR, alpha.
fn water_drop(across: f32, head: f32, glint: f32, backlit: f32, light: vec3f) -> vec4f {
  let nz = sqrt(max(1.0 - across * across, 0.0));
  let fresnel = 0.04 + 0.96 * pow(1.0 - nz, 5.0);
  var colour = light * mix(vec3f(0.62, 0.75, 0.8), vec3f(1.0), fresnel) * (0.75 + 0.25 * nz);
  // The sun's highlight (a hard little point) and the backlit focus.
  colour += light * (glint * 2.2 * head * smoothstep(0.55, 0.0, across) + backlit * 1.2 * head * nz * nz);
  let alpha = clamp(0.5 + 0.35 * fresnel + 0.3 * glint * head + 0.2 * backlit * head, 0.0, 0.92);
  return vec4f(colour, alpha);
}

// A clump of thrown water: a bigger drop whose outline wobbles as it
// flies (it is still pulling into round drops), glassy like the small
// ones, with a little air whitening the young, big ones. q: sprite coords
// (1 = its radius). look: alpha, glint, clump, seed. sun: backlit in z.
fn water_clump(q: vec2f, look: vec4f, sun: vec4f, ageNorm: f32, light: vec3f) -> vec4f {
  let seed = look.w;
  let ang = atan2(q.y, q.x);
  let wob = 1.0 + 0.13 * sin(3.0 * ang + seed * 20.0 + ageNorm * 9.0) + 0.07 * sin(5.0 * ang - seed * 13.0 - ageNorm * 14.0);
  let across = length(q) / (0.82 * wob);
  if (across >= 1.0) { return vec4f(0.0); }
  let lens = water_drop(across, 1.0 - smoothstep(0.0, 0.8, length(q - vec2f(sun.x, sun.y) * 0.3)), look.y, sun.z, light);
  let air = clamp(0.35 * look.z, 0.0, 0.35) * (1.0 - smoothstep(0.0, 0.4, ageNorm));
  let colour = mix(lens.rgb, light * 0.95, air * (1.0 - across * across));
  let edge = 1.0 - smoothstep(0.85, 1.0, across);
  // Thin in the middle, its rim thicker (a sheet pulling into a drop).
  return vec4f(colour, min(lens.a * mix(0.5, 1.0, across * across) + air * 0.4, 0.92) * edge);
}

// Clumps of thrown water (drops mode), or torn sheets and crown walls.
@vertex
fn vs_splash(@builtin(vertex_index) vid: u32, @builtin(instance_index) inst: u32) -> SpriteOut {
  var o: SpriteOut;
  o.pos = vec4f(0.0, 0.0, -2.0, 1.0);
  o.c = vec2f(0.0);
  o.streak = vec4f(0.0, 0.0, 1.0, 0.0);
  o.look = vec4f(0.0);
  o.depth = 0.0;
  o.flight = vec4f(0.0, -1.0, 0.0, 0.0);
  let origin = splashBuf[inst * 3u].xyz;
  let velocity = splashBuf[inst * 3u + 1u].xyz;
  let birth = splashBuf[inst * 3u + 2u];
  var size = birth.z;
  let clump = smoothstep(0.012, 0.045, size);
  // Drops and stringy clumps are vs_string's: here only the soft sheets.
  if (splash_is_string(birth.y, clump)) { return o; }
  let k = mix(0.45, 0.9, clump) + 3.5 * smoothstep(0.1, 0.2, size);
  let g = 9.8;
  let life = mix(1.0, 1.6, birth.y) * mix(1.0, 1.3, clump);
  let t = postU.splashLight.w - birth.x;
  if (t <= 0.0 || t >= life) { return o; }
  let ageNorm = clamp(t / life, 0.0, 1.0);
  let attenuation = exp(-k * t);
  let travel = (1.0 - attenuation) / k;
  var p = origin + velocity * travel;
  p.y -= g * (t - travel) / k;
  if (p.y <= birth.w) { return o; }
  size *= 1.0 + clump * t * select(select(2.2, 1.2, postU.sunDir.w > 0.5), 0.5, splash_drops());
  var alpha = mix(0.92, 0.9, clump) * (1.0 - smoothstep(life * mix(0.6, 0.28, clump), life, t));
  let flash = abs(fract(birth.y * 17.3 + t * 2.0) - 0.5);
  let glint = (1.0 - smoothstep(0.0, 0.17, flash)) * (1.0 - clump * 0.7);
  // With sheets on, a clump's first tenth of a second is a piece of the
  // crown standing on the water; then it tears into strings (water-piece.wgsl).
  let crownOn = postU.sunDir.w > 0.5 && clump > 0.2 && !splash_drops();
  let rip = smoothstep(0.06, 0.13, t);
  alpha *= select(smoothstep(0.0, 0.012 + 0.18 * size, p.y - birth.w), 1.0, crownOn && rip < 1.0);
  alpha *= 1.0 - 0.58 * smoothstep(0.09, 0.38, size);

  let clip = postU.viewProj * vec4f(p, 1.0);
  if (clip.w <= 0.05) { return o; }
  let maxPx = postU.params.y;
  var px = postU.params.x * size / max(clip.w, 0.05) * mix(1.0, select(1.0, 1.25, postU.sunDir.w > 0.5), clump);
  alpha *= clamp(px, 0.0, 1.0);
  px = min(px, maxPx);
  var vel = velocity * attenuation;
  vel.y -= g * travel;
  let exposure = select(mix(0.02, select(0.02, 0.05, postU.sunDir.w > 0.5), clump), DROP_EXPOSURE, splash_drops());
  let back = postU.viewProj * vec4f(p - vel * exposure, 1.0);
  let streak = (clip.xy / clip.w - back.xy / max(back.w, 1e-4)) * 0.5 * postU.view.xy;
  let streakLen = length(streak);
  var len = min(streakLen, maxPx - max(px, 1.0));
  if (splash_drops()) { len = min(len, DROP_STREAK * 0.5 * max(px, 1.0)); }
  // A torn sheet is never a round piece: it is drawn out along its flight
  // into a ribbon or string (2-4 times as long as wide, narrower as it tears).
  if (postU.sunDir.w > 0.5 && clump > 0.2 && !splash_drops()) {
    let draw = max(px, 1.0) * mix(0.9, 1.6, fract(birth.y * 7.13)) * smoothstep(0.2, 0.6, clump);
    px *= mix(1.0, mix(0.85, 0.55, ageNorm), smoothstep(0.2, 0.6, clump));
    len = max(len, min(draw, maxPx - max(px, 1.0)));
  }
  // The crown: the sprite spans from the water below the piece up to it.
  var mid = clip.xy / clip.w;
  var wallDir = vec2f(0.0);
  if (crownOn && rip < 1.0) {
    let bc = postU.viewProj * vec4f(p.x, birth.w, p.z, 1.0);
    if (bc.w > 0.05) {
      let bn = bc.xy / bc.w;
      let up = (clip.xy / clip.w - bn) * 0.5 * postU.view.xy;
      let ul = length(up);
      if (ul > 0.5) {
        mid = mix((clip.xy / clip.w + bn) * 0.5, mid, rip);
        wallDir = (up / ul) * vec2f(1.0, -1.0);
        px = mix(min(px * 1.6, maxPx * 0.5), px, rip);
        len = mix(min(ul, maxPx - max(px, 1.0)), len, rip);
      }
    }
  }
  let sprite = clamp(max(px, 1.0) + len, 1.0, maxPx);
  alpha *= mix(sqrt(max(px, 1.0) / (max(px, 1.0) + max(len, 0.0))), 1.0, max(0.35, clump * 0.75));
  if (alpha < 0.004) { return o; }

  // Stable screen-space flight axis (y down, matching sprite coords) so sheets
  // stay aligned with their trajectory even near the apex where speed dips.
  var fdir = vec2f(0.0, -1.0);
  if (streakLen > 0.3) {
    fdir = (streak / streakLen) * vec2f(1.0, -1.0);
  } else {
    let launchBack = postU.viewProj * vec4f(p - velocity * 0.02, 1.0);
    let ls = (clip.xy / clip.w - launchBack.xy / max(launchBack.w, 1e-4)) * 0.5 * postU.view.xy;
    let ll = length(ls);
    if (ll > 0.15) {
      fdir = (ls / ll) * vec2f(1.0, -1.0);
    } else {
      let ang = birth.y * 6.283185;
      fdir = vec2f(cos(ang), sin(ang));
    }
  }
  let toPart = normalize(p - postU.eyePos.xyz);
  let backlit = smoothstep(0.15, 0.92, dot(toPart, postU.sunDir.xyz)) * (1.0 - postU.jitterNight.z);

  let corner = vec2f(f32((vid >> 1u) & 1u), f32(vid & 1u)) * 2.0 - 1.0;
  o.pos = vec4f((mid + corner * (sprite / postU.view.xy)) * clip.w, clip.z, clip.w);
  o.c = vec2f(corner.x, -corner.y);
  let hsDir = select(fdir, (streak / max(streakLen, 1e-5)) * vec2f(1.0, -1.0), streakLen > 1e-4);
  o.streak = vec4f(hsDir * max(len, 0.0) / sprite, max(px, 1.0) / sprite, ageNorm);
  o.look = vec4f(alpha, glint, clump, birth.y);
  o.depth = clip.w;
  o.flight = vec4f(fdir, backlit, postU.jitterNight.w);
  if (splash_drops()) {
    // The sun's way across the sprite (y down) and how much it faces us.
    let sc = postU.viewProj * vec4f(p + postU.sunDir.xyz * 0.05, 1.0);
    var s2 = (sc.xy / max(sc.w, 1e-4) - clip.xy / clip.w) * vec2f(1.0, -1.0);
    s2 = select(vec2f(0.0, -1.0), s2 / max(length(s2), 1e-6), length(s2) > 1e-6);
    let facing = -dot(toPart, postU.sunDir.xyz);
    o.flight = vec4f(s2 * sqrt(max(1.0 - facing * facing, 0.0)), backlit, facing);
  }
  o.crown = select(0.0, 1.0 + rip, crownOn);
  if (dot(wallDir, wallDir) > 0.0) {
    let wd = mix(wallDir, hsDir, rip);
    o.streak = vec4f(wd / max(length(wd), 1e-5) * max(len, 0.0) / sprite, o.streak.zw);
  }
  return o;
}

@fragment
fn fs_splash(i: SpriteOut) -> @location(0) vec4f {
  let c = i.c;
  let hs = i.streak.xy;
  let h = clamp(dot(c + hs, hs) / max(dot(hs, hs) * 2.0, 1e-5), 0.0, 1.0);
  let q = (c + hs - 2.0 * hs * h) / i.streak.z;
  // Screen-space derivative before any discard (uniform control flow).
  let fw = clamp(max(length(dpdx(q)), length(dpdy(q))), 0.015, 0.32);
  let hl = length(hs);
  let sdir = select(i.flight.xy, hs / max(hl, 1e-5), hl > 1e-4);
  let sl = hl + i.streak.z;
  let sq = vec2f(dot(c, sdir) / sl, dot(c, vec2f(-sdir.y, sdir.x)) / i.streak.z);
  let fws = clamp(max(length(dpdx(sq)), length(dpdy(sq))), 0.01, 0.5);
  let r = dot(q, q);
  if (r >= 1.0 && (i.crown < 0.5 || i.crown > 1.99)) { discard; }
  let light = postU.splashLight.rgb;
  let clump = i.look.z;
  var piece: vec4f;
  // Once torn off the crown, a clump is a soft sheet of foamy water, not
  // the glyph-like ribbons water_piece draws for it (the strings are vs_string's).
  if (splash_drops()) {
    piece = water_clump(q, i.look, i.flight, i.streak.w, light);
  } else if (postU.sunDir.w > 0.5 && i.crown > 0.5 && i.crown < 1.99) {
    // Torn sheets, strings and lens drops (water-piece.wgsl; photos 35, 36, 38, 39).
    piece = water_piece(q, h, sq, i.flight.xy, fw, fws, vec4f(clump, i.look.w, i.streak.w, i.look.y), vec4f(i.flight.z, i.flight.w * 0.5, sl / i.streak.z, i.crown), light);
  } else {
    // The earlier look (switch off): a soft disc for a drop, lobes for a clump.
    let drop = (1.0 - smoothstep(0.55, 1.0, r)) * (0.75 + 0.25 * i.look.y);
    let o = vec2f(cos(i.look.w * 40.0), sin(i.look.w * 40.0)) * 0.35;
    var lobes = max(exp(-dot(q - o, q - o) * 2.6), max(exp(-dot(q + o * 0.8, q + o * 0.8) * 3.2), exp(-r * 1.7) * 0.9));
    lobes *= 1.0 - smoothstep(0.45, 1.0, r);
    piece = vec4f(light * mix(vec3f(0.9) + i.look.y, vec3f(0.82 + 0.18 * lobes), clump), mix(drop, lobes, clump) * select(1.0, 0.3, postU.sunDir.w > 0.5));
  }
  let a = piece.a * i.look.x;
  if (a < 0.004) { discard; }
  if (i.depth > scene_dist(i.pos.xy) + 0.03) { discard; }
  return vec4f(tonemap(piece.rgb, postU.params.w, 1.0), a);
}

// ---- Strings and drops ----------------------------------------------------
// Water thrown up does not fly as straight streaks: it is drawn out into
// strings that arc and fall, each ending in a round drop (photos 36, 39).
// Every small particle (and some torn clumps) is a ribbon along its own
// trajectory over the last tenth of a second or so, so gravity bends it;
// wide and bulbed at the head (the drop), thinning to a thread behind.
// Fewer than the particles thrown: about half the smallest drops are left
// out, the rest drawn thicker.
const STRING_SEGS = 7u;
fn splash_is_string(seed: f32, clump: f32) -> bool {
  if (splash_drops()) { return clump < 0.2; }
  return clump < 0.2 || fract(seed * 5.31) < 0.45;
}
fn splash_at(origin: vec3f, velocity: vec3f, k: f32, t: f32) -> vec3f {
  let att = exp(-k * t);
  let travel = (1.0 - att) / k;
  var p = origin + velocity * travel;
  p.y -= 9.8 * (t - travel) / k;
  return p;
}
fn string_point(origin: vec3f, velocity: vec3f, k: f32, t: f32, trail: f32, f: f32, speed: f32, bend: vec3f, kinks: f32, seed: f32, floorY: f32) -> vec3f {
  var p = splash_at(origin, velocity, k, t - f * trail);
  // A string is never straight: it bows and kinks across its flight.
  p += bend * (0.15 * speed * trail * sin(f * kinks + seed * 6.283) * smoothstep(0.05, 0.4, f));
  p.y = max(p.y, floorY);
  return p;
}
@vertex
fn vs_string(@builtin(vertex_index) vid: u32, @builtin(instance_index) inst: u32) -> SpriteOut {
  var o: SpriteOut;
  o.pos = vec4f(0.0, 0.0, -2.0, 1.0);
  o.c = vec2f(0.0);
  o.streak = vec4f(0.0, 0.0, 1.0, 0.0);
  o.look = vec4f(0.0);
  o.depth = 0.0;
  o.flight = vec4f(0.0, -1.0, 0.0, 0.0);
  o.crown = 0.0;
  let origin = splashBuf[inst * 3u].xyz;
  let velocity = splashBuf[inst * 3u + 1u].xyz;
  let birth = splashBuf[inst * 3u + 2u];
  let size = birth.z;
  let clump = smoothstep(0.012, 0.045, size);
  if (!splash_is_string(birth.y, clump) || postU.sunDir.w < 0.5) { return o; }
  if (clump < 0.2 && fract(birth.y * 13.7) < 0.7 && !splash_drops()) { return o; }
  let k = mix(0.45, 0.9, clump) + 3.5 * smoothstep(0.1, 0.2, size);
  let life = mix(1.0, 1.6, birth.y) * mix(1.0, 1.3, clump);
  let t = postU.splashLight.w - birth.x;
  if (t <= 0.0 || t >= life) { return o; }
  let head = splash_at(origin, velocity, k, t);
  if (head.y <= birth.w) { return o; }
  // A long ligament for a third of the drops and the torn clumps, a short
  // teardrop for the rest; the string shortens as it breaks up.
  let long = (clump > 0.2 || fract(birth.y * 3.71) < 0.25) && !splash_drops();
  let ageNorm = t / life;
  // At most a hand's length of string (it was half a metre at launch).
  let v0 = velocity * exp(-k * t) - vec3f(0.0, 9.8 * (1.0 - exp(-k * t)) / k, 0.0);
  let speed = max(length(v0), 0.2);
  let reach = select(0.025, mix(0.09, 0.2, fract(birth.y * 9.1)), long);
  var trail = min(t, min(select(0.03, 0.17, long) * (1.0 - 0.5 * ageNorm), reach / speed));
  if (splash_drops()) { trail = min(t, min(DROP_EXPOSURE, DROP_STREAK * size / speed)); }
  let j = vid / 2u;
  let side = f32(vid & 1u) * 2.0 - 1.0;
  // Along it: a round drop at the head (a short tip, its widest point, then
  // the neck), the thread behind. Fractions of its length and widths.
  var fs = array<f32, 8>(0.0, 0.025, 0.06, 0.13, 0.28, 0.48, 0.72, 1.0);
  var ws = array<f32, 8>(0.45, 1.0, 0.8, 0.5, 0.46, 0.42, 0.34, 0.12);
  let fj = fs[min(j, 7u)];
  // Bunched at the head, so its drop stays about as long as it is wide.
  // The bowed string at f (0 the head, 1 its tail), coast metres.
  let across = normalize(cross(v0, vec3f(0.0, 1.0, 0.0)) + vec3f(1e-4, 0.0, 0.0));
  let bend = (across * cos(birth.y * 11.0) + vec3f(0.0, 0.6, 0.0) * sin(birth.y * 11.0)) * select(1.0, 0.0, splash_drops());
  let kinks = mix(2.2, 4.0, fract(birth.y * 4.3));
  let p = string_point(origin, velocity, k, t, trail, fj, speed, bend, kinks, birth.y, birth.w);
  let clip = postU.viewProj * vec4f(p, 1.0);
  if (clip.w <= 0.05) { return o; }
  // Its direction on screen from its neighbours along the same bowed line
  // (from the unbowed flight it twisted into flat paper strips).
  let h = 0.5 / f32(STRING_SEGS);
  let pa = postU.viewProj * vec4f(string_point(origin, velocity, k, t, trail, max(fj - h, 0.0), speed, bend, kinks, birth.y, birth.w), 1.0);
  let pb = postU.viewProj * vec4f(string_point(origin, velocity, k, t, trail, min(fj + h, 1.0), speed, bend, kinks, birth.y, birth.w), 1.0);
  var tan = (pa.xy / max(pa.w, 1e-4) - pb.xy / max(pb.w, 1e-4)) * postU.view.xy;
  let tl = length(tan);
  tan = select(vec2f(0.0, 1.0), tan / max(tl, 1e-5), tl > 1e-4);
  let nrm = vec2f(-tan.y, tan.x);
  // Radius: the drop at the head, a thread behind it.
  // A short teardrop's thread is relatively fatter.
  let bulb = select(mix(ws[min(j, 7u)], 1.0, 0.35 * step(0.1, fj)), ws[min(j, 7u)], long);
  // A torn clump's string is a thick thread, not the whole clump.
  let r = 0.85 * min(size, 0.022) * bulb;
  // (vs_splash's scale: params.x * size / w is a sprite's full width.)
  let px = clamp(0.5 * postU.params.x * r / clip.w, 0.8, postU.params.y * 0.25);
  // Thinner than a pixel: fade, not widen.
  var alpha = 0.95 * (1.0 - smoothstep(life * mix(0.6, 0.3, clump), life, t));
  // Blurred over its exposure, a drop's light is spread along its streak.
  if (splash_drops()) { alpha *= sqrt(clamp(2.0 * r / max(speed * trail, 2.0 * r), 0.25, 1.0)); }
  alpha *= clamp(0.5 * postU.params.x * r / clip.w / 0.5, 0.25, 1.0);
  alpha *= smoothstep(0.0, 0.012 + 0.2 * size, head.y - birth.w);
  let off = nrm * side * (px + 0.6) * 2.0 / postU.view.xy;
  o.pos = vec4f((clip.xy / clip.w + off) * clip.w, clip.z, clip.w);
  o.c = vec2f(fj, side * (px + 0.6) / px);
  let flash = abs(fract(birth.y * 17.3 + t * 2.0) - 0.5);
  let glint = (1.0 - smoothstep(0.0, 0.17, flash)) * (1.0 - clump * 0.7);
  let toPart = normalize(head - postU.eyePos.xyz);
  let backlit = smoothstep(0.15, 0.92, dot(toPart, postU.sunDir.xyz)) * (1.0 - postU.jitterNight.z);
  o.look = vec4f(alpha, glint, clump, birth.y);
  o.depth = clip.w;
  o.flight = vec4f(tan, backlit, postU.jitterNight.w);
  return o;
}

@fragment
fn fs_string(i: SpriteOut) -> @location(0) vec4f {
  let across = abs(i.c.y);
  if (splash_drops()) {
    let edgeD = max(fwidth(i.c.y), 0.05);
    let cover = 1.0 - smoothstep(1.0 - edgeD, 1.0 + edgeD, across);
    let headD = 1.0 - smoothstep(0.0, 0.45, i.c.x);
    let lens = water_drop(across, headD, i.look.y, i.flight.z, postU.splashLight.rgb);
    let aD = cover * lens.a * i.look.x;
    if (aD < 0.004) { discard; }
    if (i.depth > scene_dist(i.pos.xy) + 0.03) { discard; }
    return vec4f(tonemap(lens.rgb, postU.params.w, 1.0), aD);
  }
  let edge = max(fwidth(i.c.y), 0.05);
  var a = (1.0 - smoothstep(1.0 - edge, 1.0 + edge, across)) * i.look.x * 0.8;
  // Glassy: a bright core, darker rim, brighter toward the head and against the sun.
  let core = 1.0 - smoothstep(0.0, 0.7, across);
  let headLit = 1.0 - smoothstep(0.0, 0.4, i.c.x);
  var colour = postU.splashLight.rgb * (0.7 + 0.3 * core + 0.25 * headLit + 0.6 * i.flight.z * core + 0.5 * i.look.y * headLit);
  a *= mix(0.85, 1.0, headLit);
  if (a < 0.004) { discard; }
  if (i.depth > scene_dist(i.pos.xy) + 0.03) { discard; }
  return vec4f(tonemap(colour, postU.params.w, 1.0), a);
}

// ---- Whiskers (cat.js whiskers, anti-aliased 1px output lines) -----------
@vertex
fn vs_whisker(@builtin(vertex_index) vid: u32, @builtin(instance_index) inst: u32) -> SpriteOut {
  var o: SpriteOut;
  o.pos = vec4f(0.0, 0.0, -2.0, 1.0);
  o.c = vec2f(0.0);
  o.streak = vec4f(0.0, 0.0, 1.0, 0.0);
  o.look = vec4f(0.0);
  o.depth = 0.0;
  o.flight = vec4f(1.0, 0.0, 0.0, 0.0);
  let aLocal = whiskerBuf[inst * 2u];
  let bLocal = whiskerBuf[inst * 2u + 1u];
  let aWorld = (postU.headMatrix * vec4f(aLocal.xyz, 1.0)).xyz;
  let bWorld = (postU.headMatrix * vec4f(bLocal.xyz, 1.0)).xyz;
  let ca = postU.viewProj * vec4f(aWorld, 1.0);
  let cb = postU.viewProj * vec4f(bWorld, 1.0);
  if (ca.w <= 0.05 || cb.w <= 0.05) { return o; }
  let px = postU.view.xy;
  let sa = (ca.xy / ca.w * 0.5 + 0.5) * px;
  let sb = (cb.xy / cb.w * 0.5 + 0.5) * px;
  let along = sb - sa;
  let len = length(along);
  if (len < 0.05) { return o; }
  let axis = along / len;
  let side = vec2f(-axis.y, axis.x);
  let corner = vec2f(f32((vid >> 1u) & 1u), f32(vid & 1u)) * 2.0 - 1.0;
  let t = corner.x * 0.5 + 0.5;
  // Half-pixel end cap so consecutive segments join cleanly; 2px tent = 1px integral.
  let at = mix(sa - axis * 0.5, sb + axis * 0.5, t) + side * corner.y;
  let clip = select(ca, cb, t > 0.5);
  o.pos = vec4f((at / px * 2.0 - 1.0) * clip.w, clip.z, clip.w);
  o.c = vec2f(0.0, corner.y);
  o.look = vec4f(mix(aLocal.w, bLocal.w, t), 0.0, 0.0, 0.0);
  o.depth = mix(ca.w, cb.w, t);
  return o;
}

@fragment
fn fs_whisker(i: SpriteOut) -> @location(0) vec4f {
  let a = i.look.x * max(0.0, 1.0 - abs(i.c.y));
  if (a < 0.002) { discard; }
  if (i.depth > scene_dist(i.pos.xy) + 0.015) { discard; }
  return vec4f(tonemap(postU.whiskerLight.rgb, postU.params.w, 1.0), a);
}
