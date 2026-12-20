// The fisherman's boat in the joined frame (src/joined/actors-boat.js):
// live's clinker hull, oars, gear and hurricane lantern (boat-forms.js),
// drawn into the core's hdr, motion and depth before the cat and the sea.
//
// The paint is live's boatMaterial (boat.js): vertex colours with grain
// along the planks, blotches, paint worn to grey timber near the gunwale
// and the waterline, a weed tide line, soaked timber below it and a crust
// of salt above; varnish sheen low down. Lighting as the animals'
// (actor-fauna.wgsl): the core's sun, sun shadow, sky light and fog.
//
// The sea is drawn after, over whatever of the outside is under water, so
// no hole is cut here (live's boatHole); the sea itself leaves the inside of
// the hull dry (wake.wgsl hull_dry).
import { FrameUniforms, SHADE_FOG } from "../../core/shaders/common.wgsl";
import {
  INV_PI, eval_pbr_ibl, sample_shadow_hook, compute_motion, coast_to_world_dir
} from "../../core/shaders/shade-common.wgsl";

struct BoatU {
  hull: mat4x4f,     // boat frame to coast metres, this frame
  hullPrev: mat4x4f,
  lamp: mat4x4f,     // the lantern's swinging pivot to coast metres
  lampPrev: mat4x4f,
  misc: vec4f,       // x: lantern glass glow (linear), y: fade of lantern and pole (0..1), z: way on (0..1)
  // The sea under the hull (boat.js BOAT_WATER): nine heights on the
  // dynamics' WATER_GRID round the hull, row by row, Lagrange-quadratic.
  water0: vec4f, water1: vec4f, water2: vec4f,
  waterPose: vec4f,  // x, z, sin and cos of the heading (coast)
  waterGrid: vec4f,  // x: grid half-length along, y: across; z: 1 when known
  // The painter (boat.js painterMesh): stem ring a (w: its sag), the post's
  // ring or the anchor b, and the sea's height at eleven points along it.
  ropeA: vec4f, ropeB: vec4f,
  ropeW0: vec4f, ropeW1: vec4f, ropeW2: vec4f,
}
struct BoatVertex { pos: vec4f, norm: vec4f, color: vec4f }

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var<uniform> bu: BoatU;
@group(0) @binding(2) var<storage, read> verts: array<BoatVertex>;
@group(0) @binding(3) var sunShadow: texture_depth_2d_array;
@group(0) @binding(4) var cmp: sampler_comparison;

struct BoatOut {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) prev: vec3f,
  @location(2) n: vec3f,
  @location(3) local: vec3f,
  @location(4) color: vec3f,
  @location(5) @interpolate(flat) tags: vec4f, // x: skin (1 out, 0 in, -1 pole, 2 post), y: piece (0 hull, 1 lamp, 2 glass, 3 the cove's post, 4 the painter)
  @location(6) fogDepth: f32,
}

@vertex fn vs_boat(@builtin(vertex_index) vi: u32) -> BoatOut {
  let v = verts[vi];
  let piece = v.norm.w;
  var m = bu.hull;
  var mp = bu.hullPrev;
  if (piece > 0.5) { m = bu.lamp; mp = bu.lampPrev; }
  // The cove's post is packed in coast metres.
  if (piece > 2.5) { m = mat4x4f(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1); mp = m; }
  let p = vec4f(v.pos.xyz, 1.0);
  var o: BoatOut;
  o.world = (m * p).xyz;
  o.prev = (mp * p).xyz;
  o.n = normalize((m * vec4f(v.norm.xyz, 0.0)).xyz);
  o.local = v.pos.xyz;
  o.color = v.color.rgb;
  o.tags = vec4f(v.pos.w, piece, 0.0, 0.0);
  o.clip = frame.viewProj * vec4f(o.world, 1.0);
  o.fogDepth = (frame.viewProjUnjittered * vec4f(o.world, 1.0)).w;
  return o;
}

// The painter: a 4-sided tube of 20 segments along a sagging line
// (boat.js ROPE_VERTEX), 480 vertices, no buffer.
const ROPE_SEGMENTS = 20u;
const ROPE_SIDES = 4u;
fn rope_at(t: f32) -> vec3f {
  var p = mix(bu.ropeA.xyz, bu.ropeB.xyz, t);
  p.y -= bu.ropeA.w * 4.0 * t * (1.0 - t);
  return p;
}
fn rope_water(i: u32) -> f32 {
  var w = array<f32, 12>(bu.ropeW0.x, bu.ropeW0.y, bu.ropeW0.z, bu.ropeW0.w, bu.ropeW1.x, bu.ropeW1.y, bu.ropeW1.z, bu.ropeW1.w, bu.ropeW2.x, bu.ropeW2.y, bu.ropeW2.z, bu.ropeW2.w);
  return w[min(i, 11u)];
}
@vertex fn vs_rope(@builtin(vertex_index) vi: u32) -> BoatOut {
  var ds = array<u32, 6>(0u, 1u, 0u, 0u, 1u, 1u);
  var dj = array<u32, 6>(0u, 0u, 1u, 1u, 0u, 1u);
  let quad = vi / 6u;
  let k = vi % 6u;
  let t = f32(quad / ROPE_SIDES + ds[k]) / f32(ROPE_SEGMENTS);
  let ang = f32(quad % ROPE_SIDES + dj[k]) / f32(ROPE_SIDES) * 6.2831853;
  let c = rope_at(t);
  let tg = normalize(rope_at(min(t + 0.02, 1.0)) - rope_at(max(t - 0.02, 0.0)) + vec3f(0.0, 1e-5, 0.0));
  let sd = normalize(cross(tg, vec3f(0.0, 1.0, 0.0)) + vec3f(1e-4, 0.0, 0.0));
  let up = cross(sd, tg);
  let n = sd * cos(ang) + up * sin(ang);
  let f = t * 10.0;
  let i = u32(min(floor(f), 9.0));
  let sea = mix(rope_water(i), rope_water(i + 1u), f - f32(i));
  var o: BoatOut;
  o.world = c + n * 0.011;
  o.prev = o.world;
  o.n = n;
  // local: along the line, height over the sea (its wet end), round it.
  o.local = vec3f(t * 3.0, c.y - sea, ang * 0.02);
  o.color = vec3f(0.32, 0.26, 0.17);
  o.tags = vec4f(1.0, 4.0, 0.0, 0.0);
  o.clip = frame.viewProj * vec4f(o.world, 1.0);
  o.fogDepth = (frame.viewProjUnjittered * vec4f(o.world, 1.0)).w;
  return o;
}

// live's BOAT_NOISE
fn b_hash3(q: vec3f) -> f32 {
  var p = fract(q * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
fn b_noise3(p: vec3f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(b_hash3(i), b_hash3(i + vec3f(1, 0, 0)), u.x), mix(b_hash3(i + vec3f(0, 1, 0)), b_hash3(i + vec3f(1, 1, 0)), u.x), u.y),
    mix(mix(b_hash3(i + vec3f(0, 0, 1)), b_hash3(i + vec3f(1, 0, 1)), u.x), mix(b_hash3(i + vec3f(0, 1, 1)), b_hash3(i + vec3f(1, 1, 1)), u.x), u.y),
    u.z);
}
fn b_octave(p: vec3f, k: f32, px: f32) -> f32 {
  return mix(b_noise3(p * k), 0.5, smoothstep(0.3, 0.6, px * k));
}

fn b_weights(t0: f32) -> vec3f {
  let t = clamp(t0, -1.0, 1.0);
  return vec3f(0.5 * t * (t - 1.0), 1.0 - t * t, 0.5 * t * (t + 1.0));
}
// The sea's height (coast y) at a coast point near the hull.
fn b_sea(w: vec3f) -> f32 {
  let d = w.xz - bu.waterPose.xy;
  let uv = vec2f(d.x * bu.waterPose.z + d.y * bu.waterPose.w, d.x * bu.waterPose.w - d.y * bu.waterPose.z);
  let a = b_weights(uv.x / bu.waterGrid.x);
  let b = b_weights(uv.y / bu.waterGrid.y);
  return a.x * dot(vec3f(bu.water0.x, bu.water0.y, bu.water0.z), b)
       + a.y * dot(vec3f(bu.water0.w, bu.water1.x, bu.water1.y), b)
       + a.z * dot(vec3f(bu.water1.z, bu.water1.w, bu.water2.x), b);
}

// three's BRDF_GGX (F0 0.04, F90 1).
fn b_ggx(n: vec3f, v: vec3f, l: vec3f, rough: f32) -> f32 {
  let alpha = rough * rough;
  let h = normalize(l + v);
  let dnl = saturate(dot(n, l));
  let dnv = saturate(dot(n, v));
  let dnh = saturate(dot(n, h));
  let dvh = saturate(dot(v, h));
  let fresnel = exp2((-5.55473 * dvh - 6.98316) * dvh);
  let F = 0.04 * (1.0 - fresnel) + fresnel;
  let a2 = alpha * alpha;
  let gv = dnl * sqrt(a2 + (1.0 - a2) * dnv * dnv);
  let gl = dnv * sqrt(a2 + (1.0 - a2) * dnl * dnl);
  let V = 0.5 / max(gv + gl, 1e-6);
  let denom = dnh * dnh * (a2 - 1.0) + 1.0;
  let D = INV_PI * a2 / (denom * denom);
  return F * V * D;
}

struct BoatPixel { @location(0) hdr: vec4f, @location(1) motion: vec4f }

@fragment fn fs_boat(i: BoatOut) -> BoatPixel {
  let skin = i.tags.x;
  let piece = i.tags.y;
  let toEye = frame.eyeCoast.xyz - i.world;
  let dist = max(length(toEye), 0.001);
  // Never a wall of timber in the lens: whatever is right at the camera,
  // and the lantern and its pole when they hide the cat, dissolve (an
  // ordered dither, so it stays opaque and sorted).
  let px = max(fwidth(i.local.x), max(fwidth(i.local.y), fwidth(i.local.z)));
  let near = 1.0 - smoothstep(0.08, 0.3, dist);
  let fade = max(near, select(0.0, bu.misc.y, skin < -0.5 || (piece > 0.5 && piece < 2.5)));
  let cell = (vec2f(floor(i.clip.xy)) % vec2f(4.0));
  let bayer = ((cell.x * 2.0 + cell.y * 3.0 + floor(cell.x * 0.5) * 5.0) % 8.0) / 8.0 + 0.0625;
  if (fade > bayer) { discard; }

  let vc = toEye / dist;
  var nc = normalize(i.n);
  if (dot(nc, vc) < 0.0) { nc = -nc; }
  let p = i.local;
  var albedo = i.color;
  var rough = 0.72;
  var glow = vec3f(0.0);
  if (piece < 0.5) {
    // Grain runs along the boat (planks, gunwale, thwarts' length across).
    let grain = b_octave(p * vec3f(26.0, 26.0, 1.6), 1.0, px * 26.0);
    let fine = b_octave(p * vec3f(90.0, 90.0, 5.0), 1.0, px * 90.0);
    let blotch = b_octave(p, 3.1, px) * 0.6 + b_octave(p, 9.0, px) * 0.4;
    let top = max(albedo.r, max(albedo.g, albedo.b));
    let painted = smoothstep(0.15, 0.4, (top - min(albedo.r, min(albedo.g, albedo.b))) / max(top, 1e-3));
    // Bare and varnished wood shows its grain; paint only a little.
    albedo *= 0.86 + (grain - 0.5) * mix(0.42, 0.1, painted) + (fine - 0.5) * 0.1 + (blotch - 0.5) * 0.14;
    // Paint worn back to grey timber near the gunwale and the waterline.
    let edge = smoothstep(0.3, 0.48, p.y) + (1.0 - smoothstep(-0.02, 0.12, p.y)) * 0.7;
    let wear = smoothstep(0.78, 0.86, blotch + (grain - 0.5) * 0.3 + edge * 0.1) * painted;
    albedo = mix(albedo, vec3f(0.16, 0.14, 0.11) * (0.8 + grain * 0.4), wear * 0.7);
    // A green-brown tide line of weed at the boot-top.
    let tide = exp(-pow((p.y + 0.035) / 0.02, 2.0)) * smoothstep(0.4, 0.7, blotch);
    let outside = clamp(skin, 0.0, 1.0);
    albedo = mix(albedo, vec3f(0.08, 0.1, 0.04), tide * 0.6 * outside);
    // Soaked timber below the line, a dry crust of salt just above it.
    let soaked = 1.0 - smoothstep(0.0, 0.07 + (blotch - 0.5) * 0.04, p.y);
    albedo = mix(albedo, albedo * vec3f(0.62, 0.68, 0.6), soaked * outside);
    let salt = smoothstep(0.06, 0.1, p.y) * (1.0 - smoothstep(0.12, 0.24, p.y)) * smoothstep(0.45, 0.75, fine * 0.5 + blotch * 0.7);
    albedo = mix(albedo, vec3f(0.62, 0.62, 0.58), salt * 0.22 * outside);
    // Varnish and fresh paint have a sheen low down.
    rough = mix(rough, 0.38, (1.0 - smoothstep(-0.05, 0.2, p.y)) * min(skin, 1.0) * step(0.0, skin));
    if (bu.waterGrid.z > 0.5 && skin > 0.5) {
      // Wet just above the water it rides in, unevenly where it laps;
      // under it the planking goes dark and green, so the sea drawn over
      // it reads as water round a hull, not a cut-out.
      // The bow wave rides up the stem past the grid's ends (wake.wgsl's
      // meniscus and fold): up to 10 cm more water at the cutwater.
      let above = i.world.y - b_sea(i.world) - 0.1 * smoothstep(0.7, 1.0, p.z / 2.3) * bu.misc.z;
      let lapH = 0.03 + 0.05 * blotch + 0.03 * b_noise3(vec3f(p.z * 4.0, 0.0, 0.0));
      let wet = 1.0 - smoothstep(0.0, lapH, above);
      albedo *= 1.0 - 0.45 * wet;
      rough = mix(rough, 0.12, 1.0 - smoothstep(0.0, lapH * 0.5, above));
      // Below it the planking takes the water's own teal within a hand's
      // depth (the sea's transmission adds little over so short a path), so
      // the forefoot and the keel band never read as a hard dark sliver
      // under the bow foam.
      // (Below the design waterline counts too: past the water grid's ends
      // the grid's sea is the ends' sea, under the stem's raised bow wave.)
      let under = max(smoothstep(0.0, -0.1, above), smoothstep(-0.03, -0.12, p.y));
      albedo = mix(albedo, vec3f(0.03, 0.12, 0.11) + albedo * 0.12, under * 0.9);
      rough = mix(rough, 0.55, under);
    }
  } else if (piece > 3.5) {
    // The painter: wet and dark where it has been in the water.
    albedo *= 1.0 - 0.45 * (1.0 - smoothstep(0.0, 0.25, p.y));
    rough = 0.9;
  } else if (piece > 1.5 && piece < 2.5) {
    // The lantern's globe: old glass round an oil flame, amber, never white.
    albedo = vec3f(0.02);
    rough = 0.15;
    glow = vec3f(1.0, 0.5, 0.16) * bu.misc.x;
  }

  let V = coast_to_world_dir(vc);
  let N = coast_to_world_dir(nc);
  let L = frame.sunDir.xyz;
  let sunVis = sample_shadow_hook(sunShadow, cmp, frame, i.world, nc, 0.0);
  let irr = frame.sunColor.rgb * sunVis * saturate(dot(N, L));
  let direct = irr * (albedo * INV_PI + vec3f(b_ggx(N, V, L, rough)));
  let ibl = eval_pbr_ibl(albedo, N, V, rough, frame.skySH, true, true);
  // The inside sits in its own shade: the topsides hide half the sky from
  // the bilge and the lower frames (live has three's shadow maps for it).
  let deep = select(1.0, mix(0.55, 1.0, smoothstep(0.05, 0.45, p.y)), skin > -0.5 && skin < 0.5 && piece < 0.5);
  var colour = (direct + ibl.diff + ibl.spec) * deep + glow;
  let fd = frame.sunDir.w * i.fogDepth;
  let fogColour = 0.5 * (frame.hazeAway.rgb + frame.hazeToward.rgb);
  if ((frame.switches.y & SHADE_FOG) != 0u) { colour = mix(colour, fogColour, vec3f(1.0 - exp(-fd * fd))); }
  let mot = compute_motion(frame, i.world, i.prev);
  return BoatPixel(vec4f(max(colour, vec3f(0.0)), dist), mot);
}
