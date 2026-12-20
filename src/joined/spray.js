// Spray where the sea meets a boulder (live: src/surf.js createSurf, drawn
// by cat-ground.js createSpray as point sprites). Each rock that straddles
// the waterline takes every broken swell on its seaward face and throws it
// up in torn water sheets, curving ligaments and crisp drops — never soft
// round puffs (refs 35, 36, 39). Restrained on calm days; big backlit
// glassy-green bursting fans only in storms (ref 35). Between swells, wind
// chop slaps the face deterministically on the same clock (surf.js slap).
//
// Drawn in the sea's pass (the core's hdr, its depth: land and sea), after
// the sky background, depth-tested, writing neither depth, the hdr's alpha
// (distance) nor motion. Lit by the foam's light (landscape.js foamLight)
// with sun backlighting. Records swell hits and chop slaps into the shared
// wave-hit list (src/wave-hits.js) on the exact same wave clock.
import { buildCameraMatrices } from "../core/cameras.js";

const MAX_ROCKS = 32;
// Bands per swell hit at gl = 1:
//   0: front torn sheets/strings (220)
//   1: front fine glassy drops   (460)
//   2: flank torn sheets/strings (110)
//   3: flank fine glassy drops   (230)
//   4: storm-only backlit green-fan burst sheets (36 * storm, 0 on calm days)
// Band 5: chop slap between swells (up to 48 slots per rock: 34 drops + 14 small strings)
const SWELL_PREFIX = [0, 220, 680, 790, 1020];
const SWELL_COUNTS = [220, 460, 110, 230, 36];
const SWELL_SLOTS = 1056;
const SLAP_SLOTS = 48;
const HEADER = 9; // vec4s
const STRIDE = 4; // vec4s per rock
const MOST = 3.5; // max gl per rock

export const SPRAY_SHADER = /* wgsl */ `
@group(0) @binding(0) var<storage, read> spray: array<vec4f>;

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) c: vec2f,
  @location(1) @interpolate(flat) streak: vec4f, // hs.xy, widthRatio, ageNorm
  @location(2) @interpolate(flat) look: vec4f,   // alpha, glint, clump, seed
  @location(3) @interpolate(flat) flight: vec4f, // flightDir.xy, backlit, stormFan
}

fn hash_u(a: u32) -> u32 {
  var x = a;
  x ^= x >> 16u; x *= 0x7feb352du;
  x ^= x >> 15u; x *= 0x846ca68bu;
  x ^= x >> 16u;
  return x;
}
fn rnd(base: u32, salt: u32) -> f32 {
  return f32(hash_u(base ^ (salt * 0x9e3779b9u)) >> 8u) / 16777216.0;
}

fn s_hash(p: vec2f) -> f32 {
  return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453);
}

fn s_noise(p: vec2f) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(s_hash(i), s_hash(i + vec2f(1.0, 0.0)), f.x),
    mix(s_hash(i + vec2f(0.0, 1.0)), s_hash(i + vec2f(1.0, 1.0)), f.x),
    f.y,
  );
}

@vertex
fn vs_main(@builtin(vertex_index) vid: u32, @builtin(instance_index) inst: u32) -> VsOut {
  var o: VsOut;
  o.pos = vec4f(0.0, 0.0, -2.0, 1.0);
  o.c = vec2f(0.0);
  o.streak = vec4f(0.0, 0.0, 1.0, 0.0);
  o.look = vec4f(0.0);
  o.flight = vec4f(0.0, -1.0, 0.0, 0.0);
  let viewProj = mat4x4f(spray[0], spray[1], spray[2], spray[3]);
  let rocks = u32(spray[4].x);
  let night = spray[4].z;
  let time = spray[4].w;
  let view = spray[5];        // viewport w, h, pixel scale, max sprite (px)
  let sunStorm = spray[7];    // xyz: coast sunDir, w: storm (0..1)
  let eyeFlags = spray[8];    // xyz: eye coast pos, w: sheetsOn
  let storm = sunStorm.w;

  // Locate the rock this instance belongs to.
  var rock = 0u;
  for (var n = 1u; n < rocks; n++) {
    if (f32(inst) >= spray[${HEADER}u + n * ${STRIDE}u + 3u].x) { rock = n; }
  }
  let r0 = spray[${HEADER}u + rock * ${STRIDE}u];      // x, z, radius, top
  let r1 = spray[${HEADER}u + rock * ${STRIDE}u + 1u]; // seaward x, z, hit time, strength
  let r2 = spray[${HEADER}u + rock * ${STRIDE}u + 2u]; // lod, level, id, wave
  let r3 = spray[${HEADER}u + rock * ${STRIDE}u + 3u]; // first slot, swell gl, slapTime, slapStrength
  let k = inst - u32(r3.x);
  let gl = r3.y;
  let swellTotal = u32(ceil(${SWELL_SLOTS}.0 * gl));
  let lod = r2.x;
  let level = r2.y;
  let seaward = r1.xy;
  let face = atan2(seaward.y, seaward.x);

  var origin = vec3f(0.0);
  var velocity = vec3f(0.0);
  var size = 0.01;
  var birth = 0.0;
  var seed = 0.0;
  var floorY = level - 0.02;
  var fadeSlot = 1.0;
  var isStormFan = 0.0;

  if (k < swellTotal) {
    // Swell impact bands (0..4).
    var b = 0u;
    let pref = array<f32, 5>(0.0, 220.0, 680.0, 790.0, 1020.0);
    for (var n = 1u; n < 5u; n++) {
      if (f32(k) >= ceil(pref[n] * gl)) { b = n; }
    }
    let i = k - u32(ceil(pref[b] * gl));
    let strength = r1.w;
    // Band 4 (backlit bursting fan, ref 35) only appears in storms (storm > 0.15).
    let stormGate = select(1.0, smoothstep(0.15, 0.75, storm), b == 4u);
    let count = array<f32, 5>(220.0, 460.0, 110.0, 230.0, 36.0)[b] * gl * stormGate;
    if (f32(i) >= count) { return o; }
    fadeSlot = clamp(count - f32(i), 0.0, 1.0);
    isStormFan = select(0.0, stormGate, b == 4u);

    // Restrained on calm days, strong and tall in storms.
    let sizeLo = array<f32, 5>(0.055, 0.005, 0.045, 0.005, 0.20)[b];
    let sizeHi = array<f32, 5>(0.18, 0.019, 0.14, 0.017, 0.44)[b];
    let upLo = array<f32, 5>(1.0 + 2.4 * strength, 1.0 + 2.2 * strength, 0.5 + 0.4 * strength, 0.5 + 0.4 * strength, 1.4 + 1.2 * strength)[b];
    let upHi = array<f32, 5>(1.7 + 3.4 * strength, 1.9 + 3.8 * strength, 0.9 + 1.7 * strength, 1.0 + 1.9 * strength, 2.6 + 2.6 * strength)[b];
    let outLo = array<f32, 5>(0.25, 0.28, 0.45, 0.45, 0.15)[b];
    let outHi = array<f32, 5>(0.65 + 0.85 * strength, 1.0 + 1.25 * strength, 1.15 + 0.95 * strength, 1.35 + 1.15 * strength, 0.65 + 0.5 * strength)[b];
    let arc = array<f32, 5>(1.0, 1.0, 0.7, 0.7, 0.85)[b];
    let flank = b == 2u || b == 3u;
    let delay = array<f32, 5>(0.24, 0.28, 0.34, 0.34, 0.36)[b] * 0.52;

    let packets = ceil(10.0 + 16.0 * r0.z);
    let pk = f32(i) - packets * floor(f32(i) / packets);
    let hitSeed = hash_u((bitcast<u32>(i32(r2.w)) * 2654435761u) ^ (u32(r2.z) * 40503u + b * 7919u));
    let packet = hash_u(hitSeed ^ (u32(pk) * 9176u + 1u));
    let base = hash_u(hitSeed ^ (k * 2246822519u + 3u));
    let lodGrow = inverseSqrt(max(lod, 0.2));
    let u = 2.0 * (pk + rnd(packet, 1u)) / packets - 1.0;
    let angle = select(u * arc, sign(u) * (1.12 + abs(u) * arc), flank);
    let a = face + angle;
    let n = vec2f(cos(a), sin(a));
    let deflect = select(0.42, 0.85, flank);
    let crest = 1.0 - 0.42 * u * u;
    let arrival = min(0.32, r0.z * (1.0 - cos(angle)) / 3.2);
    let spill = r0.w - level < upHi * upHi * 0.036;
    let inward = select(0.25, 0.92, spill);
    let dir = n * deflect - seaward * inward;
    let spread = select(0.55, 0.34, flank);
    let a2 = atan2(dir.y, dir.x) + (rnd(base, 2u) * 2.0 - 1.0) * spread;
    let cs = vec2f(cos(a2), sin(a2));
    let disc = min(0.12, 0.02 + r0.z / packets) * sqrt(rnd(base, 3u));
    let speed = mix(outLo, outHi, rnd(base, 4u));
    let up = mix(upLo, upHi, rnd(base, 5u)) * crest;
    size = exp(mix(log(sizeLo), log(sizeHi), rnd(base, 6u))) * lodGrow;
    birth = r1.z + arrival + rnd(base, 7u) * delay;
    seed = rnd(base, 8u);
    origin = vec3f(r0.x + n.x * r0.z + cs.x * disc, level + 0.004, r0.y + n.y * r0.z + cs.y * disc);
    velocity = vec3f(cs.x * speed, up, cs.y * speed);
  } else {
    // Band 5: Chop slap between swells (surf.js slap).
    let slapStr = r3.w;
    if (slapStr <= 0.01) { return o; }
    let si = k - swellTotal;
    let slapCount = ${SLAP_SLOTS}.0 * slapStr * lod;
    if (f32(si) >= slapCount) { return o; }
    fadeSlot = clamp(slapCount - f32(si), 0.0, 1.0);
    let slapSeed = hash_u((u32(r2.z) * 65537u) ^ (u32(max(r3.z, 0.0) * 10.0) * 2654435761u));
    let base = hash_u(slapSeed ^ (si * 2246822519u + 7u));
    let isSheet = si >= u32(slapCount * 0.72);
    let slapAng = face + (rnd(slapSeed, 1u) * 2.0 - 1.0) * 1.3;
    let n = vec2f(cos(slapAng), sin(slapAng));
    let a2 = slapAng + (rnd(base, 2u) * 2.0 - 1.0) * select(0.85, 0.65, isSheet);
    let cs = vec2f(cos(a2), sin(a2));
    let disc = 0.08 * sqrt(rnd(base, 3u));
    let speed = select(mix(0.12, 0.65, rnd(base, 4u)), mix(0.06, 0.42, rnd(base, 4u)), isSheet);
    let up = select(mix(0.55, 1.25 + slapStr * 0.95, rnd(base, 5u)), mix(0.45, 0.95 + slapStr * 0.75, rnd(base, 5u)), isSheet);
    let lodGrow = inverseSqrt(max(lod, 0.25));
    size = select(exp(mix(log(0.005), log(0.017), rnd(base, 6u))), exp(mix(log(0.028), log(0.075), rnd(base, 6u))), isSheet) * lodGrow;
    birth = r3.z + rnd(base, 7u) * 0.08;
    seed = rnd(base, 8u);
    origin = vec3f(r0.x + n.x * r0.z + cs.x * disc, level + 0.004, r0.y + n.y * r0.z + cs.y * disc);
    velocity = vec3f(cs.x * speed, up, cs.y * speed);
  }

  // Ballistic flight + air drag.
  let clump = smoothstep(0.012, 0.045, size);
  let kd = mix(0.45, 0.9, clump) + 3.2 * smoothstep(0.1, 0.22, size);
  let grav = 9.8;
  let life = mix(0.95, 1.55, seed) * mix(1.0, 1.28, clump);
  let t = time - birth;
  if (t <= 0.0 || t >= life) { return o; }
  let ageNorm = clamp(t / life, 0.0, 1.0);
  let att = exp(-kd * t);
  let travel = (1.0 - att) / kd;
  var p = origin + velocity * travel;
  p.y -= grav * (t - travel) / kd;
  if (p.y <= floorY) { return o; }
  size *= 1.0 + clump * t * select(2.1, 1.2, eyeFlags.w > 0.5);
  var alpha = mix(0.92, 0.88, clump) * (1.0 - smoothstep(life * mix(0.6, 0.28, clump), life, t));
  let flash = abs(fract(seed * 17.3 + t * 2.0) - 0.5);
  let glint = (1.0 - smoothstep(0.0, 0.17, flash)) * (1.0 - clump * 0.65);
  alpha *= smoothstep(0.0, 0.012 + 0.18 * size, p.y - floorY);
  alpha *= 1.0 - 0.58 * smoothstep(0.09, 0.40, size);
  alpha *= fadeSlot;

  let clip = viewProj * vec4f(p, 1.0);
  if (clip.w <= 0.05) { return o; }
  var px = view.z * size / clip.w * mix(1.0, select(1.0, 1.25, eyeFlags.w > 0.5), clump);
  alpha *= clamp(px * spray[6].w, 0.0, 1.0);
  px = min(px, view.w);
  var vel = velocity * att;
  vel.y -= grav * travel;
  let back = viewProj * vec4f(p - vel * mix(0.02, select(0.02, 0.05, eyeFlags.w > 0.5), clump), 1.0);
  let streak = (clip.xy / clip.w - back.xy / max(back.w, 1e-4)) * 0.5 * view.xy;
  let streakLen = length(streak);
  var len = min(streakLen, view.w - max(px, 1.0));
  // A torn sheet is never a round piece: it is drawn out along its flight
  // into a ribbon or string (2-4 times as long as wide, narrower as it tears).
  if (eyeFlags.w > 0.5 && clump > 0.2) {
    let draw = max(px, 1.0) * mix(1.4, 3.2, fract(seed * 7.13)) * smoothstep(0.2, 0.6, clump);
    px *= mix(1.0, mix(0.85, 0.55, ageNorm), smoothstep(0.2, 0.6, clump));
    len = max(len, min(draw, view.w - max(px, 1.0)));
  }
  let sprite = clamp(max(px, 1.0) + len, 1.0, view.w);
  alpha *= mix(sqrt(max(px, 1.0) / (max(px, 1.0) + max(len, 0.0))), 1.0, max(0.35, clump * 0.75));
  if (alpha < 0.004) { return o; }

  var fdir = vec2f(0.0, -1.0);
  if (streakLen > 0.3) {
    fdir = (streak / streakLen) * vec2f(1.0, -1.0);
  } else {
    let launchBack = viewProj * vec4f(p - velocity * 0.02, 1.0);
    let ls = (clip.xy / clip.w - launchBack.xy / max(launchBack.w, 1e-4)) * 0.5 * view.xy;
    let ll = length(ls);
    if (ll > 0.15) {
      fdir = (ls / ll) * vec2f(1.0, -1.0);
    } else {
      let ang = seed * 6.283185;
      fdir = vec2f(cos(ang), sin(ang));
    }
  }
  let toPart = normalize(p - eyeFlags.xyz);
  let backlit = smoothstep(0.15, 0.92, dot(toPart, sunStorm.xyz)) * (1.0 - night);

  let corner = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0))[vid];
  o.pos = vec4f(clip.xy + corner * (sprite / view.xy) * clip.w, clip.z, clip.w);
  o.c = vec2f(corner.x, -corner.y);
  let hsDir = select(fdir, (streak / max(streakLen, 1e-5)) * vec2f(1.0, -1.0), streakLen > 1e-4);
  o.streak = vec4f(hsDir * max(len, 0.0) / sprite, max(px, 1.0) / sprite, ageNorm);
  o.look = vec4f(alpha, glint, clump, seed);
  o.flight = vec4f(fdir, backlit, max(isStormFan, storm * 0.45));
  return o;
}

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4f {
  let c = in.c;
  let hs = in.streak.xy;
  let h = clamp(dot(c + hs, hs) / max(dot(hs, hs) * 2.0, 1e-5), 0.0, 1.0);
  let q = (c + hs - 2.0 * hs * h) / in.streak.z;
  // Derivative in uniform control flow before discard: no half-pixel shimmer.
  let fw = clamp(max(length(dpdx(q)), length(dpdy(q))), 0.015, 0.32);
  let hl = length(hs);
  let sdir = select(in.flight.xy, hs / max(hl, 1e-5), hl > 1e-4);
  let sl = hl + in.streak.z;
  let sq = vec2f(dot(c, sdir) / sl, dot(c, vec2f(-sdir.y, sdir.x)) / in.streak.z);
  let fws = clamp(max(length(dpdx(sq)), length(dpdy(sq))), 0.01, 0.5);
  let r = dot(q, q);
  if (r >= 1.0) { discard; }
  let light = spray[6].rgb;
  let clump = in.look.z;
  var piece: vec4f;
  if (spray[8].w > 0.5) {
    // Torn sheets, strings and lens drops (water-piece.wgsl; photos 35, 36, 38, 39).
    piece = water_piece(q, h, sq, in.flight.xy, fw, fws, vec4f(clump, in.look.w, in.streak.w, in.look.y), vec4f(in.flight.z, in.flight.w, sl / in.streak.z, 0.0), light);
  } else {
    // The earlier look (switch off): a soft disc for a drop, lobes for a clump.
    let drop = (1.0 - smoothstep(0.55, 1.0, r)) * (0.75 + 0.25 * in.look.y);
    let o = vec2f(cos(in.look.w * 40.0), sin(in.look.w * 40.0)) * 0.35;
    var lobes = max(exp(-dot(q - o, q - o) * 2.6), max(exp(-dot(q + o * 0.8, q + o * 0.8) * 3.2), exp(-r * 1.7) * 0.9));
    lobes *= 1.0 - smoothstep(0.45, 1.0, r);
    piece = vec4f(light * mix(vec3f(0.9) + in.look.y, vec3f(0.82 + 0.18 * lobes), clump), mix(drop, lobes, clump));
  }
  let a = piece.a * in.look.x;
  if (a < 0.004) { discard; }
  return vec4f(piece.rgb, a);
}

// A copy of src/joined/shaders/water-piece.wgsl (tests check they match).
// wp-begin
fn wp_hash(p: vec2f) -> f32 {
  return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453);
}

fn wp_noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let s = f * f * (3.0 - 2.0 * f);
  let a = wp_hash(i);
  let b = wp_hash(i + vec2f(1.0, 0.0));
  let c = wp_hash(i + vec2f(0.0, 1.0));
  let d = wp_hash(i + vec2f(1.0, 1.0));
  return mix(mix(a, b, s.x), mix(c, d, s.x), s.y);
}

fn water_piece(q: vec2f, h: f32, s: vec2f, fdir: vec2f, fw: f32, fws: f32, piece: vec4f, lit: vec4f, light0: vec3f) -> vec4f {
  // The foam's light carries the sky's blue in full; foam on the sea sees
  // less of the sky and reads near white. Water in the air matches it.
  let light = mix(light0, vec3f(dot(light0, vec3f(0.2126, 0.7152, 0.0722))), 0.5);
  let sheetness = piece.x;
  let seed = piece.y;
  let age = piece.z;
  let glint = piece.w;
  let backlit = lit.x;
  let fan = lit.y;
  let aspect = clamp(lit.z, 1.0, 6.0);
  let u = dot(q, fdir);
  let v = dot(q, vec2f(-fdir.y, fdir.x));
  let s1 = seed * 37.0 + 1.3;
  // Never let the sprite's own round edge show.
  let quad = 1.0 - smoothstep(0.82, 1.0, length(q));

  // ---- A drop: a small lens, mixed sizes, thinner toward its tail.
  let dropSize = mix(0.38, 1.0, pow(wp_hash(vec2f(s1, 3.7)), 1.7));
  let taper = mix(0.6, 1.0, h);
  let rd = length(vec2f(u * 0.94, v * 1.06)) / (dropSize * taper * 0.8);
  let daa = clamp(fw * 1.4 / dropSize, 0.03, 0.5);
  let dropBody = 1.0 - smoothstep(1.0 - daa, 1.0, rd);
  let lens = smoothstep(0.3, 1.0, rd);
  // In front light: sky in the lens, brightest at the rim. Against the sun:
  // a dark bead with a bright sun-side edge (photo 36).
  let dropFront = vec3f(0.86, 0.885, 0.9) * (0.7 + 0.45 * lens);
  let dropBack = mix(vec3f(0.07, 0.085, 0.1), vec3f(1.5, 1.25, 0.9), lens * lens * smoothstep(0.0, 0.6, v + 0.3));
  let spot = 1.0 - smoothstep(0.0, 0.42, length(vec2f(u, v) / (dropSize * 0.8) - vec2f(0.25, 0.3)));
  let dropCol = mix(dropFront, dropBack, backlit) + glint * spot * vec3f(2.2);
  let dropA = dropBody * mix(0.7, 0.9, backlit) * quad;

  // ---- A torn sheet, laid along its whole streak (s: x along the flight
  // over the streak's length, y across in units of its width): a ribbon,
  // thick at the head and thinning to a tail, bent, perforated as it ages,
  // with thin rolled rims round the holes and drops flung off its front.
  let tear = smoothstep(0.04, 0.8, age);
  let su = s.x;
  let sv = s.y;
  let bend = (wp_hash(vec2f(s1, 1.7)) - 0.5) * 0.9;
  let w1 = wp_noise(vec2f(su * 1.8 * aspect + s1, sv * 1.8 - s1)) - 0.5;
  let w2 = wp_noise(vec2f(su * 1.8 * aspect - s1 * 0.7, sv * 1.8 + 11.0)) - 0.5;
  let ue = su + w1 * 0.3 / aspect + 0.04;
  let ve = sv + bend * (su * su - 0.3) + w2 * 0.45;
  let head = mix(0.5, 1.0, smoothstep(-0.9, 0.5, ue));
  let across = mix(0.78, 0.42, tear) * head * (0.75 + 0.45 * wp_hash(vec2f(s1, 9.1)));
  let envR = (ue * ue) / 0.8 + (ve * ve) / (across * across);
  let margin = 1.0 - envR;
  let aa = clamp(fws * 1.4, 0.02, 0.18);
  let inside = smoothstep(-aa, aa * 2.0, margin);
  // Holes, round in the picture whatever the streak's length; they open
  // from the torn edge inward as the piece ages.
  let hp = vec2f(ue * aspect, ve);
  let n = wp_noise(vec2f(hp.x * 1.9 + s1 * 1.3, hp.y * 1.9 - s1)) * 0.62 + wp_noise(vec2f(hp.x * 4.3 - s1, hp.y * 4.3 + s1 * 0.5)) * 0.38;
  let th = mix(0.16, 0.56, tear) + (1.0 - smoothstep(0.0, 0.5, margin)) * 0.16;
  let film = smoothstep(th - aa, th + aa, n);
  // The thin rolled rim round each hole; the leading edge rolls up too.
  let rim = (1.0 - smoothstep(0.0, 0.07 + aa, n - th)) + (1.0 - smoothstep(0.0, 0.3, margin)) * smoothstep(0.1, 0.8, ue) * 0.6;
  let rimW = clamp(rim, 0.0, 1.0) * film;
  // Aerated white only in the thick young middle.
  let foam = (1.0 - tear) * smoothstep(0.15, 0.6, margin) * smoothstep(0.45, 0.8, wp_noise(vec2f(hp.x * 2.6 + 5.0, hp.y * 2.6 + s1)));
  // Drops flung off past the front and sides.
  let gp = vec2f(hp.x * 2.8 + s1, hp.y * 2.8 - s1 * 0.5);
  let cid = floor(gp);
  let jit = vec2f(wp_hash(cid + s1), wp_hash(cid - s1)) - 0.5;
  let dr = (0.05 + 0.16 * pow(wp_hash(cid * 1.7 + s1), 2.5)) * (0.7 + 0.3 * tear);
  let flung = (1.0 - smoothstep(dr - aa, dr + aa, length(fract(gp) - 0.5 - jit * 0.5)))
    * step(0.7 - 0.25 * tear, wp_hash(cid * 2.3 + s1))
    * (1.0 - inside) * smoothstep(-0.9, -0.1, margin) * smoothstep(-0.2, 0.5, ue);
  // Thin water: clear, faintly tinted; a low sun shines through it (photo 35),
  // while the thick rims, strings and drops stand dark against it (photo 36).
  let glass = mix(vec3f(0.85, 0.87, 0.87), vec3f(0.74, 0.8, 0.77), fan);
  let white = vec3f(0.96, 0.965, 0.97);
  let filmCol = mix(mix(glass, white, 0.5), vec3f(1.3, 1.12, 0.82), backlit * 0.6);
  let thick = mix(white, vec3f(0.07, 0.07, 0.08), backlit * 0.85);
  let solid = clamp(rimW * 0.9 + foam, 0.0, 1.0);
  var sheetCol = mix(filmCol, thick, solid) + rimW * glint * vec3f(1.4);
  let flungCol = mix(white * 0.95, vec3f(0.1, 0.1, 0.11), backlit * 0.8);
  sheetCol = mix(sheetCol, flungCol, clamp(flung, 0.0, 1.0));
  var sheetA = (inside * film * (mix(0.3, 0.14, tear) * mix(1.0, 0.7, backlit) + rimW * 0.55 + foam * 0.45) + flung * 0.85) * quad;

  // ---- Strings: one to three curving ligaments along the flight, thick
  // and thin in beads, breaking into drops from the tail as the piece ages.
  // Some pieces are strings from the start; every sheet ends as strings.
  let stringy = clamp(smoothstep(0.4, 0.7, wp_hash(vec2f(s1, 2.9))) + smoothstep(0.35, 0.95, tear), 0.0, 1.0);
  var strA = 0.0;
  for (var j = 0; j < 3; j++) {
    let fj = f32(j);
    let hj = wp_hash(vec2f(s1 + fj * 7.7, 4.4));
    if (j > 0 && hj < 0.45) { continue; }
    let centre = (hj - 0.5) * 0.9 + (wp_hash(vec2f(s1, fj + 6.1)) - 0.5) * 1.6 * (su * su - 0.25)
      + (wp_noise(vec2f(su * aspect * 0.55 + s1 + fj * 3.0, fj)) - 0.5) * 0.3;
    let bead = wp_noise(vec2f(su * aspect * 3.2 + s1 * 2.0 + fj * 5.0, fj * 2.0));
    let wj = (0.07 + 0.1 * hj) * mix(0.45, 1.0, smoothstep(-0.9, 0.4, su)) * (0.55 + 0.9 * bead) * mix(1.0, 0.75, tear);
    let ends = 1.0 - smoothstep(0.62 + 0.25 * hj, 0.95, abs(su + 0.05));
    let gaps = smoothstep(tear * 0.75 - 0.04, tear * 0.75 + 0.04, bead + 0.15 * (su + 1.0) - 0.1);
    let saa = clamp(fws * 1.2, 0.015, 0.2);
    strA = max(strA, (1.0 - smoothstep(wj - saa, wj + saa, abs(sv - centre))) * ends * gaps);
  }
  let strCol = mix(white, vec3f(0.06, 0.06, 0.07), backlit * 0.88) + glint * vec3f(1.2);
  sheetCol = mix(sheetCol, strCol, stringy * strA);
  sheetA = mix(sheetA, strA * mix(0.88, 0.96, backlit) * quad, stringy);

  // ---- The cat's splash (photos 36, 39): for its first tenth of a second a
  // clump is a piece of one low crown, a wall standing on the water (su -1 at
  // the water, +1 at its top) as wide as its neighbours so the pieces join,
  // whole at the foot and torn along its upper edge into fingers; after that
  // it is only strings and drops. No outline, no floating pane.
  let crown = lit.w;
  if (crown > 0.5) {
    let rip = clamp(crown - 1.0, 0.0, 1.0);
    let fingers = smoothstep(0.35, 0.85, wp_noise(vec2f(sv * 2.6 + s1, s1 * 0.3)));
    let topEdge = mix(0.1, 0.95, fingers) - rip * 0.6 + (wp_noise(vec2f(sv * 9.0 - s1, 3.0)) - 0.5) * 0.18;
    let widthAt = mix(1.0, 0.75, smoothstep(-1.0, 1.0, su));
    let caa = clamp(fws * 1.4, 0.02, 0.2);
    let inWall = (1.0 - smoothstep(topEdge - caa, topEdge + caa, su))
      * (1.0 - smoothstep(widthAt - 0.3, widthAt, abs(sv)))
      * smoothstep(-1.0, -0.8, su);
    // Holes open only high up, near the torn edge.
    let hn = wp_noise(vec2f(sv * 3.4 + s1 * 1.3, su * 2.4 * aspect - s1));
    let holes = smoothstep(0.0, 0.5, su - topEdge + 0.75) * mix(0.3, 0.75, rip);
    let wall = inWall * smoothstep(holes - caa, holes + caa, hn);
    // The rolled rim just under the torn edge: white in front light, dark
    // against the sun; the thin wall below it glassy, lit through by a low sun.
    let rimC = (1.0 - smoothstep(0.0, 0.22, topEdge - su)) * wall;
    let wallCol = mix(mix(glass, white, 0.6), vec3f(1.3, 1.12, 0.82), backlit * 0.6);
    let cCol = mix(wallCol, thick, rimC * 0.9) + rimC * glint * vec3f(1.2);
    let cA = wall * (mix(0.42, 0.3, rip) * mix(1.0, 0.75, backlit) + rimC * 0.45);
    // Strings only once torn: no film between them.
    let sA = strA * mix(0.88, 0.96, backlit);
    let tearing = smoothstep(0.0, 1.0, rip);
    return vec4f(light * mix(cCol, strCol, tearing), mix(cA * (1.0 - tearing), sA, tearing));
  }

  let k = smoothstep(0.15, 0.45, sheetness);
  let a = mix(dropA, sheetA, k);
  let col = mix(dropCol, sheetCol, k);
  return vec4f(light * col, a);
}
// wp-end
`;

const fract = (v) => v - Math.floor(v);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const breakerTheta = (psi, beta, q) => { const p1 = psi - beta * Math.cos(psi); const th = p1 + q * Math.sin(p1); return p1 + q * Math.sin(th); };
const envelope = (along, time) => 0.72 + 0.19 * Math.sin(along * 0.032258 - time * 0.061 + 1.3) + 0.1 * Math.sin(along * 0.016129 + time * 0.023) + 0.12 * Math.sin(along * 0.112903 - time * 0.13 + 2.4);
const hash = (a, b) => fract(Math.sin(a * 12.9898 + b * 78.233) * 43758.5453);

// Deterministic swell-hit time & wave number for a boulder on the shared swell clock.
export function rockSwellHit(rock, time, swell) {
  const psiNow = rock.along * swell[0] - swell[1] * time + swell[2];
  const cycle = -breakerTheta(psiNow, 0.65, 0.75) + 0.4;
  const wave = Math.floor(cycle / 6.283185);
  const goal = 0.4 - 6.283185 * wave;
  let psi = goal;
  for (let i = 0; i < 8; i++) {
    const p1 = psi - 0.65 * Math.cos(psi);
    const th = p1 + 0.75 * Math.sin(p1);
    const f = p1 + 0.75 * Math.sin(th) - goal;
    const d = (1 + 0.65 * Math.sin(psi)) * (1 + 0.75 * Math.cos(th) * (1 + 0.75 * Math.cos(p1)));
    psi -= f / Math.max(d, 0.05);
  }
  return { wave, time: (rock.along * swell[0] + swell[2] - psi) / swell[1] };
}

// Deterministic chop slap between swells for a waterline boulder (surf.js slap).
export function rockChopSlap(rock, time, windSpeed) {
  const chop = smooth(1.8, 12, windSpeed);
  if (chop <= 0.02 || rock.inland >= rock.r) return null;
  const period = (1.15 + 1.15 * hash(rock.id, 19.3)) / (0.65 + 0.65 * chop);
  const idx = Math.floor((time + rock.phase) / period);
  const slapTime = idx * period - rock.phase;
  const age = time - slapTime;
  if (age < 0 || age >= 1.5) return null;
  const k = 0.35 + 0.65 * hash(idx, rock.phase + 3.1);
  return { idx, time: slapTime, strength: chop * k };
}

// sections: surf.js createSurf().sections ({ x, z, r, top, seaward, along, inland }).
export function createSpray(vg, gpu, { sections = [], output, inner }) {
  const rocks = sections.slice(0, 64).map((s, id) => ({ ...s, id, phase: hash(id, 7.1) * 6.28 }));
  const buf = vg.storage(gpu, (HEADER + MAX_ROCKS * STRIDE) * 16, "read");
  const data = new Float32Array((HEADER + MAX_ROCKS * STRIDE) * 4);
  const draw = vg.draw(gpu, {
    label: "joined-surf-spray",
    shader: SPRAY_SHADER,
    vertices: 6,
    depth: { write: false, compare: "greater" },
    cull: "none",
    colors: [
      { blend: { color: { src: "src-alpha", dst: "one-minus-src-alpha" }, alpha: { src: "zero", dst: "one" } } },
      { writeMask: [] },
    ],
    set: { spray: buf },
  });
  let active = 0;
  let activeSlaps = 0;
  let instances = 0;
  const state = {
    sheets: true,
    slaps: true,
  };
  const list = [];

  return {
    state,
    get active() { return active; },
    get activeSlaps() { return activeSlaps; },
    get instances() { return instances; },
    // camera: the core's camera; size: the core's [w, h]; jitterPx: this
    // frame's; light: the foam's light; swell: the sea's; wind: [wx, wz];
    // sunDir: coast-space unit sun vector; night: 0..1; waveHits: shared hit list.
    update({ camera, size, outHeight = size[1], jitterPx, time, light, swell, wind = [3.5, 0], sunDir = [0.4, 0.8, -0.4], night = 0, waveHits = null }) {
      const eye = camera.eye;
      const windSpeed = Math.hypot(wind[0], wind[1]);
      // Restrained on calm days (clear = 3.5 m/s -> ~0.46), strong in storms (15 m/s -> 1.35).
      const storm = smooth(7, 14, windSpeed);
      const weatherGain = 0.42 + 0.93 * clamp((windSpeed - 3.0) / 11.0, 0, 1);
      list.length = 0;
      let slapRocks = 0;

      for (const rock of rocks) {
        const dx = rock.x - eye[0], dz = rock.z - eye[2];
        const d2 = dx * dx + dz * dz;
        if (d2 > 3600) continue;
        const far = Math.sqrt(d2);
        const hit = rockSwellHit(rock, time, swell);
        const hitAge = time - hit.time;
        const env = envelope(rock.along, hit.time);
        const reach = (1.2 + swell[3] * 6) * env;
        const exposure = 1 - smooth(-1.5, reach, rock.inland - rock.r);
        if (exposure <= 0) continue;

        const swellOn = hitAge >= 0 && hitAge < 2.7;
        const sizeK = Math.pow(hash(hit.wave, rock.phase), 1.3);
        const strength = swellOn ? exposure * (0.35 + 0.65 * sizeK) * weatherGain * env : 0;

        const slap = state.slaps ? rockChopSlap(rock, time, windSpeed) : null;
        const slapStr = slap ? exposure * slap.strength * (0.4 + 0.6 * storm) : 0;
        const slapOn = slapStr > 0.03;

        if (!swellOn && !slapOn) continue;
        const lod = clamp(12 / far, 0.2, 1);
        const level = swell[3] * env * 0.5;
        if (slapOn) slapRocks++;

        if (waveHits) {
          if (swellOn && hitAge < 0.45 && strength > 0.08) {
            waveHits.record({
              kind: "rock-swell",
              x: rock.x + rock.seaward[0] * rock.r,
              y: level,
              z: rock.z + rock.seaward[1] * rock.r,
              time: hit.time,
              strength,
              dx: -rock.seaward[0],
              dz: -rock.seaward[1],
              radius: rock.r,
              sourceId: rock.id,
              key: `rs:${rock.id}:${hit.wave}`,
            });
          }
          if (slapOn && time - slap.time < 0.35 && slapStr > 0.06) {
            waveHits.record({
              kind: "rock-slap",
              x: rock.x + rock.seaward[0] * rock.r,
              y: level,
              z: rock.z + rock.seaward[1] * rock.r,
              time: slap.time,
              strength: slapStr * 0.45,
              dx: rock.seaward[0],
              dz: rock.seaward[1],
              radius: Math.min(0.45, rock.r * 0.5),
              sourceId: rock.id,
              key: `rl:${rock.id}:${slap.idx}`,
            });
          }
        }

        list.push({ rock, hit, strength, lod, level, slapTime: slapOn ? slap.time : -1e4, slapStr: slapOn ? slapStr : 0 });
        if (list.length >= MAX_ROCKS) break;
      }

      active = list.length;
      activeSlaps = slapRocks;
      instances = 0;
      if (!active) return;

      const m = buildCameraMatrices(camera, size[0], size[1], jitterPx);
      data.set(m.viewProj, 0);
      data.set([active, slapRocks, night, time], 16);
      const scale = size[1] / (2 * Math.tan((m.fovDeg * Math.PI) / 360));
      data.set([size[0], size[1], scale, Math.max(8, (96 * size[1]) / 1101)], 20);
      data.set([light[0], light[1], light[2], outHeight / size[1]], 24);
      data.set([sunDir[0], sunDir[1], sunDir[2], storm], 28);
      data.set([eye[0], eye[1], eye[2], state.sheets ? 1 : 0], 32);

      instances = 0;
      for (let n = 0; n < list.length; n++) {
        const e = list[n];
        const gl = e.strength > 0 ? Math.min(MOST, (0.35 + e.rock.r) * e.strength * e.lod) : 0;
        const swellCount = gl > 0 ? Math.ceil(SWELL_SLOTS * gl) : 0;
        const slapCount = e.slapStr > 0 ? Math.ceil(SLAP_SLOTS * e.slapStr * e.lod) : 0;
        const o = (HEADER + n * STRIDE) * 4;
        data[o] = e.rock.x;
        data[o + 1] = e.rock.z;
        data[o + 2] = e.rock.r;
        data[o + 3] = e.rock.top;
        data[o + 4] = e.rock.seaward[0];
        data[o + 5] = e.rock.seaward[1];
        data[o + 6] = e.hit.time;
        data[o + 7] = e.strength;
        data[o + 8] = e.lod;
        data[o + 9] = e.level;
        data[o + 10] = e.rock.id;
        data[o + 11] = e.hit.wave;
        data[o + 12] = instances;
        data[o + 13] = gl;
        data[o + 14] = e.slapTime;
        data[o + 15] = e.slapStr;
        instances += swellCount + slapCount;
      }
      buf.write(data, 0);
    },
    draw(pass) {
      if (instances) pass.draw(draw, { instances });
    },
  };
}
