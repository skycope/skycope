// The island's animals in the joined frame (src/joined/actors-fauna.js):
// gulls and cormorants, seals, penguins, whale, tortoise, oystercatchers,
// drawn into the core's hdr, motion and depth before the cat and the sea.
//
// Poses and paints are src/gpu-fauna.js's WGSL port of each animal's GLSL
// (appended by JS: fauna_pose, fauna_skin and the paints). Its value noise
// is live's own (animal-forms.js PAINT_GLSL vnoise), not the unified
// renderer's noise textures. Lighting is the game's MeshStandardMaterial
// (metalness 0) under the core's sun, sky light and sun shadow, with three's
// FogExp2 as those materials have it; birds take no sun shadow (live's
// flocks do not receive one).
//
// KIND (override): 20 penguin, 21 seal, 22 whale, 23 tortoise,
// 24 oystercatcher, 25 flock. One pipeline per kind.
import { FrameUniforms, SHADE_FOG } from "../../core/shaders/common.wgsl";
import { tonemap } from "../../shaders/tone.wgsl";
import {
  INV_PI, eval_pbr_ibl, sample_shadow_hook, compute_motion, coast_to_world_dir, position_from_depth, eval_sky_sh
} from "../../core/shaders/shade-common.wgsl";

@id(0) override KIND: f32 = 21.0;

struct FaunaU {
  clock: vec4f, // x: now, y: last frame, z: internal pixels per radian, w: far birds' least height (px)
  air: vec4f,   // rgb: clear air's extinction (1/m), for birds in the sky
}
// Matrix columns (xyz) with wet, waterline, kind, roughness in w; the
// game's pose attributes; misc.z: a flock's body height (rest, m).
struct FaunaInstance {
  c0: vec4f, c1: vec4f, c2: vec4f, c3: vec4f,
  pose: vec4f, pose2: vec4f, pose3: vec4f, misc: vec4f,
}
struct FaunaVertex { pos: vec4f, norm: vec4f, color: vec4f, part: vec4f, tags: vec4f }

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var<uniform> fu: FaunaU;
@group(0) @binding(2) var<storage, read> verts: array<FaunaVertex>;
@group(0) @binding(3) var<storage, read> now: array<FaunaInstance>;
@group(0) @binding(4) var<storage, read> before: array<FaunaInstance>;
@group(0) @binding(5) var sunShadow: texture_depth_2d_array;
@group(0) @binding(6) var cmp: sampler_comparison;

// gpu-fauna.js's functions, and the glue they read (Vertex, scene,
// Surface, Pixel, live's value noise), are appended by JS unrenamed
// (actors-fauna.js FAUNA_GLUE): fa_posed and fa_skin are their doors.

// ---- vertex ---------------------------------------------------------------
struct FaunaOut {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) prev: vec3f,
  @location(2) n: vec3f,
  @location(3) restP: vec3f,
  @location(4) restN: vec3f,
  @location(5) color: vec3f,
  @location(6) tags: vec4f,
  @location(7) @interpolate(flat) params: vec4f, // wet, waterline, roughness, -
  @location(8) fogDepth: f32, // view depth (three's vFogDepth)
}

fn fa_place(a: FaunaInstance, p: vec3f) -> vec3f {
  return a.c0.xyz * p.x + a.c1.xyz * p.y + a.c2.xyz * p.z + a.c3.xyz;
}

@vertex fn vs_fauna(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> FaunaOut {
  let v = verts[vi];
  let a = now[ii];
  let b = before[ii];
  var rest = v.pos;
  if (KIND == 25.0) {
    // A far bird keeps a least height on screen: its body thickens (the
    // rest shape, before the wing beat, so the beat keeps its sweep).
    let d = max(distance(frame.eyeCoast.xyz, a.c3.xyz), 1.0);
    let perMetre = length(a.c1.xyz) * fu.clock.z / d; // pixels a rest metre
    rest.y *= clamp(fu.clock.w / max(a.misc.z * perMetre, 1e-4), 1.0, 8.0);
    // The wings are flat cards: seen edge-on or from below at a shallow
    // angle they fall under a pixel and vanish. Leading edges rise and
    // trailing edges drop by half the least height (millimetres near).
    let t = 0.5 * fu.clock.w / max(perMetre, 1e-4);
    rest.y += t * select(sign(rest.z), 0.0, abs(rest.z) < 0.005);
  }
  let cur = fa_posed(KIND, rest, v.norm, v.part, a.pose, a.pose2, a.pose3, fu.clock.x);
  let old = fa_posed(KIND, rest, v.norm, v.part, b.pose, b.pose2, b.pose3, fu.clock.y);
  var o: FaunaOut;
  o.world = fa_place(a, cur.p);
  o.prev = fa_place(b, old.p);
  // three's instanced normal: divide by each column's squared scale.
  let sq = vec3f(dot(a.c0.xyz, a.c0.xyz), dot(a.c1.xyz, a.c1.xyz), dot(a.c2.xyz, a.c2.xyz));
  let nl = cur.n / max(sq, vec3f(1e-8));
  o.n = normalize(a.c0.xyz * nl.x + a.c1.xyz * nl.y + a.c2.xyz * nl.z);
  o.restP = v.pos.xyz;
  o.restN = v.norm.xyz;
  o.color = v.color.rgb;
  o.tags = v.tags;
  o.params = vec4f(a.c0.w, a.c1.w, a.c3.w, 0.0);
  o.clip = frame.viewProj * vec4f(o.world, 1.0);
  o.fogDepth = (frame.viewProjUnjittered * vec4f(o.world, 1.0)).w;
  return o;
}

// ---- fragment -------------------------------------------------------------
struct FaunaPixel { @location(0) hdr: vec4f, @location(1) motion: vec4f }

// three's BRDF_GGX (F0 0.04, F90 1).
fn fa_ggx(n: vec3f, v: vec3f, l: vec3f, rough: f32) -> f32 {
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

@fragment fn fs_fauna(i: FaunaOut) -> FaunaPixel {
  let wet = i.params.x;
  let waterline = i.params.y;
  // No cut at the waterline (live's animalMaterial cuts there): the sea
  // drawn over a body covers what is under water with its own swell and
  // colour, so the line is uneven and a swimmer goes soft and green below
  // (photo 33), a whale a dark blur (photo 44).
  let toEye = frame.eyeCoast.xyz - i.world;
  let dist = max(length(toEye), 0.001);
  let vc = toEye / dist;
  // Double-sided: the face toward the eye.
  var nc = normalize(i.n);
  if (dot(nc, vc) < 0.0) { nc = -nc; }
  let skin = fa_skin(KIND, i.world, vec4f(i.color, waterline), vec4f(i.restN, wet), i.tags, i.restP, nc, i.params.z);
  var albedo = skin.color;
  // Wet fur is darker (photo 33: a wet seal reads dark brown).
  if (KIND == 21.0) { albedo *= mix(1.0, 0.6, saturate(wet)); }
  var rough = clamp(skin.rough, 0.0525, 1.0);
  // A wet whale's back shines (photo 44): a sheen along the lit side.
  // Wet and near-black, the sky and a low sun caught along its upper
  // surfaces; paler scuffed patches (photos 44, 45).
  if (KIND == 22.0) {
    let scuff = smoothstep(0.6, 0.78, fa_vnoise(i.restP * vec3f(1.1, 1.6, 0.9))) * (0.5 + 0.5 * fa_vnoise(i.restP * 6.0));
    albedo = mix(albedo, max(albedo, vec3f(0.1, 0.105, 0.11)), scuff);
    rough = mix(0.12, 0.4, scuff);
  }
  // Wet feathers and fur: small sharp glints broken by the feather tracts
  // or along the fur's folds (photos 33, 41), not one plastic streak.
  if (KIND == 20.0 || KIND == 21.0) {
    let fq = select(i.restP * vec3f(140.0, 45.0, 130.0), i.restP * vec3f(18.0, 26.0, 55.0), KIND == 21.0);
    let broken = smoothstep(0.35, 0.72, fa_vnoise(fq));
    let smoothWet = select(rough, mix(rough, 0.2, saturate(wet)), KIND == 21.0);
    rough = mix(smoothWet, 0.62, broken * saturate(wet));
  }

  let V = coast_to_world_dir(vc);
  let N = coast_to_world_dir(nc);
  let L = frame.sunDir.xyz;
  var sunVis = 1.0;
  if (KIND != 25.0) { sunVis = sample_shadow_hook(sunShadow, cmp, frame, i.world, nc, 0.0); }
  let irr = frame.sunColor.rgb * sunVis * saturate(dot(N, L));
  let direct = irr * (albedo * INV_PI + vec3f(fa_ggx(N, V, L, rough)));
  let ibl = eval_pbr_ibl(albedo, N, V, rough, frame.skySH, true, true);
  var colour = direct + ibl.diff + ibl.spec;
  // three's FogExp2, as the game's MeshStandardMaterial has it (not the
  // land's curve): view depth, density squared, the haze's mean colour.
  let fd = frame.sunDir.w * i.fogDepth;
  let fogColour = 0.5 * (frame.hazeAway.rgb + frame.hazeToward.rgb);
  // Birds against the sky take the open air's thin haze instead (live's
  // far islands: archipelago.js extinction): the land's haze is a grade for
  // the island's own depth, and over a few hundred metres of sea air it
  // washed the cormorants out, where live and a photo show them dark.
  var fogMix = vec3f(1.0 - exp(-fd * fd));
  if (KIND == 25.0) { fogMix = 1.0 - exp(-fu.air.rgb * dist); }
  if ((frame.switches.y & SHADE_FOG) != 0u) { colour = mix(colour, fogColour, fogMix); }
  let mot = compute_motion(frame, i.world, i.prev);
  return FaunaPixel(vec4f(max(colour, vec3f(0.0)), dist), mot);
}

// ---- ground shadows ---------------------------------------------------------
// One small decal a ground animal, drawn before the animals over the land
// they stand on (the land's depth, sampled; nothing else is attached). Each
// multiplies the land's light by:
//  - a soft contact shadow under the body (animal-forms.js createBlobs:
//    0.55 at the middle), which fades with height off the blob's plane, so
//    it hugs a sloping rock instead of cutting into it as live's flat quad;
//  - the body's sun shadow, an ellipse cast away from the sun from the feet
//    to the shadow of the body's top: it takes away only the sun's share of
//    the light there, and nothing where the land is already in shade.

struct FaunaBlob {
  a: vec4f, // xyz: the feet (coast m), w: strength
  b: vec4f, // xy: heading (x, z), z: length, w: width
  c: vec4f, // x: height, y: body length, z: body width, w: 1 a swimmer, else minus the wetness of its rock
}
@group(0) @binding(7) var<storage, read> blobs: array<FaunaBlob>;
@group(0) @binding(8) var sceneDepth: texture_depth_2d;

struct BlobOut {
  @builtin(position) clip: vec4f,
  @location(0) @interpolate(flat) id: u32,
}

// The blob's sun offset: where the shadow of the body's middle falls.
fn blob_sun(k: FaunaBlob) -> vec2f {
  let L = vec3f(frame.sunDir.x, frame.sunDir.y, -frame.sunDir.z); // coast
  let o = -L.xz / max(L.y, 0.12) * k.c.x * 0.5;
  let n = length(o);
  return o * min(1.0, 3.0 * k.c.x / max(n, 1e-4));
}

@vertex fn vs_blob(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> BlobOut {
  let k = blobs[ii];
  let o = blob_sun(k);
  let r = max(0.65 * max(k.b.z, k.b.w), select(0.0, 0.7 * k.c.y, k.c.w < 0.0)) + 0.5 * length(o);
  let mid = k.a.xyz + vec3f(0.5 * o.x, 0.0, 0.5 * o.y);
  // A box round the blob and its cast shadow (36 corners of 12 triangles).
  let corner = array<u32, 36>(0u,2u,1u, 1u,2u,3u, 4u,5u,6u, 5u,7u,6u, 0u,1u,4u, 1u,5u,4u,
                              2u,6u,3u, 3u,6u,7u, 0u,4u,2u, 2u,4u,6u, 1u,3u,5u, 3u,7u,5u)[vi];
  let s = vec3f(f32(corner & 1u), f32((corner >> 1u) & 1u), f32((corner >> 2u) & 1u)) * 2.0 - 1.0;
  let lo = select(-0.7, -3.5, k.c.w > 0.5);
  let hi = max(k.c.x, 0.6);
  let p = vec3f(mid.x + s.x * r, k.a.y + mix(lo, hi, s.y * 0.5 + 0.5), mid.z + s.z * r);
  var o2: BlobOut;
  o2.clip = frame.viewProj * vec4f(p, 1.0);
  o2.id = ii;
  return o2;
}

@fragment fn fs_blob(i: BlobOut) -> @location(0) vec4f {
  let k = blobs[i.id];
  let px = vec2u(i.clip.xy);
  let d = textureLoad(sceneDepth, px, 0);
  let P = position_from_depth(frame, px, max(d, 1e-7));
  // The land's normal (from its depth), up.
  var N = normalize(cross(dpdy(P), dpdx(P)) + vec3f(0.0, 1e-6, 0.0));
  if (N.y < 0.0) { N = -N; }
  let q = P - k.a.xyz;
  let along = vec2f(k.b.x, k.b.y);
  let across = vec2f(along.y, -along.x);
  if (k.c.w > 0.5) {
    // A swimmer's shadow on the bed below (photo 41): where the sun's ray
    // from this point crosses the body's height, softer the deeper it is.
    if (d <= 0.0) { return vec4f(1.0); }
    let Lc = vec3f(frame.sunDir.x, frame.sunDir.y, -frame.sunDir.z);
    let s = -q.y / max(Lc.y, 0.15);
    if (s <= 0.05 || Lc.y <= 0.0) { return vec4f(1.0); }
    let x = q.xz + Lc.xz * s;
    let e = length(vec2f(dot(x, across) / (0.5 * k.c.z), dot(x, along) / (0.5 * k.c.y)));
    let soft = min(0.25 + 0.25 * s, 0.9);
    let shade = (1.0 - smoothstep(1.0 - soft, 1.0 + soft, e)) * (1.0 - smoothstep(2.0, 4.0, s)) * k.a.w;
    if (shade < 0.002) { return vec4f(1.0); }
    let Nw = coast_to_world_dir(N);
    let lit = max(dot(Nw, frame.sunDir.xyz), 0.0);
    let vis = sample_shadow_hook(sunShadow, cmp, frame, P, N, 0.0);
    let sunE = dot(frame.sunColor.rgb, vec3f(0.2126, 0.7152, 0.0722)) * lit * vis;
    let skyE = dot(eval_sky_sh(Nw, frame.skySH), vec3f(0.2126, 0.7152, 0.0722));
    let m = 1.0 - 0.85 * shade * sunE / max(sunE + skyE, 1e-4);
    return vec4f(m, m, m, 1.0);
  }
  // Contact: live's blob, on the land itself.
  let r = length(vec2f(dot(q.xz, across) / (0.5 * k.b.w), dot(q.xz, along) / (0.5 * k.b.z)));
  let near = 1.0 - smoothstep(0.04, 0.3, abs(q.y));
  let contact = 0.55 * k.a.w * (1.0 - smoothstep(0.15, 1.0, r)) * near;
  // Sun: an ellipse from the feet to the shadow of the top.
  let o = blob_sun(k);
  let n = max(length(o), 1e-4);
  let sdir = o / n;
  let sperp = vec2f(sdir.y, -sdir.x);
  // The body's own outline (not the contact blob's), as the boulders' are.
  let foot = 0.5 * (abs(dot(sdir, along)) * k.c.y + abs(dot(sdir, across)) * k.c.z);
  let side = 0.5 * (abs(dot(sperp, along)) * k.c.y + abs(dot(sperp, across)) * k.c.z);
  let w = q.xz - o;
  let e = length(vec2f(dot(w, sdir) / (n + foot), dot(w, sperp) / max(side, 0.02)));
  // Softer the farther the shadow falls from the body.
  let soft = mix(0.35, 0.15, saturate(n / max(k.c.x * 2.0, 0.1)));
  let sunCast = (1.0 - smoothstep(1.0 - soft, 1.0, e)) * (1.0 - smoothstep(0.1, k.c.x + 0.4, abs(q.y))) * k.a.w;
  // Wet rock round a hauled-out seal (photo 33): darker, with a ragged edge.
  var wet = 1.0;
  let damp = max(-k.c.w, 0.0);
  if (damp > 0.0) {
    let ew = length(vec2f(dot(q.xz, across) / (0.62 * k.c.z), dot(q.xz, along) / (0.56 * k.c.y)));
    let edge = ew + 0.24 * (fa_vnoise(P * 2.3) - 0.5) + 0.1 * (fa_vnoise(P * 7.9) - 0.5);
    wet = 1.0 - 0.3 * damp * (1.0 - smoothstep(0.78, 1.0, edge)) * (1.0 - smoothstep(0.08, 0.45, abs(q.y)));
  }
  if (d <= 0.0 || (contact < 0.002 && sunCast < 0.002 && wet > 0.998)) { return vec4f(1.0); }
  var m = (1.0 - contact) * wet;
  let Nw = coast_to_world_dir(N);
  let L = frame.sunDir.xyz;
  let lit = dot(Nw, L);
  if (sunCast >= 0.002 && lit > 0.0) {
    // The sun's share of the land's light here.
    let vis = sample_shadow_hook(sunShadow, cmp, frame, P, N, 0.0);
    let sunE = dot(frame.sunColor.rgb, vec3f(0.2126, 0.7152, 0.0722)) * lit * vis;
    let skyE = dot(eval_sky_sh(Nw, frame.skySH), vec3f(0.2126, 0.7152, 0.0722));
    // In the core all the sun's light goes, as in the boulders' shadows.
    m *= 1.0 - sunCast * sunE / max(sunE + skyE, 1e-4);
  }
  return vec4f(m, m, m, 1.0);
}

// ---- the water an animal marks (after the resolve, output pixels) ---------
// The whale's: a thin broken foam line where its back cuts the swell, torn
// churn round it and a trail that fades behind; when its flukes lift (rare,
// whale.js FLUKE_GAP), a low ring of churned foam under them and water
// pouring off their trailing edge in thin separate streams that break into
// drops (photos 44, 45). Drawn at output size, as the cat's splashes are,
// so a stream a few centimetres wide stays whole and does not smear.

struct WaterU {
  viewProj: mat4x4f, // unjittered, coast metres
  view: vec4f,       // output w, h; internal w, h
  params: vec4f,     // near, tone adapt, jitter u, jitter v
  light: vec4f,      // foam's light (rgb), time
  eye: vec4f,        // xyz: the eye (coast); w: the whale's instance
  pour: vec4f,       // x: the streams' flow 0…1, y: streams, z: level, w: focal (1/tan half fov)
}
struct WaterMark {
  a: vec4f, // x, z, level, kind (0: a body through the surface, 1: a ring)
  b: vec4f, // heading (x, z), half length, half width
  c: vec4f, // strength, speed, age (s), seed
}
@group(0) @binding(9) var<uniform> wu: WaterU;
@group(0) @binding(10) var<storage, read> marks: array<WaterMark>;
@group(0) @binding(11) var postDepth: texture_depth_2d;
@group(0) @binding(12) var<storage, read> whales: array<FaunaInstance>;
// The flukes' leading and trailing edges, a station per stream (whale.js flukeEdges).
@group(0) @binding(13) var<storage, read> flukeEdge: array<vec4f>;

fn wa_scene(px: vec2f) -> f32 {
  let uv = px / wu.view.xy + wu.params.zw;
  let dp = clamp(vec2i(uv * wu.view.zw), vec2i(0), vec2i(wu.view.zw) - 1);
  let d = textureLoad(postDepth, dp, 0);
  return select(1e9, wu.params.x / d, d > 0.0);
}

struct MarkOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) world: vec3f,
  @location(2) @interpolate(flat) id: u32,
  @location(3) depth: f32, // view depth (m)
}

@vertex fn vs_mark(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> MarkOut {
  let m = marks[ii];
  let c = vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2.0 - 1.0;
  var o: MarkOut;
  let hl = m.b.z;
  let hw = m.b.w;
  var uv: vec2f;
  if (m.a.w > 1.5) {
    // A swimmer: rings a metre round it, a small V behind.
    uv = vec2f(mix(-(hl + 1.8), hl + 1.2, c.x * 0.5 + 0.5), c.y * (hw + 1.4));
  } else if (m.a.w < 0.5) {
    // Ahead a little, behind far (the trail), wide enough for its spread.
    let back = hl + 10.0 + 8.0 * m.c.y;
    uv = vec2f(mix(-back, hl + 3.0, c.x * 0.5 + 0.5), c.y * (hw + 3.0 + 0.08 * back));
  } else {
    uv = c * (hw * 1.6 + 1.6); // (room for the slick)
  }
  let f = m.b.xy;
  let side = vec2f(f.y, -f.x);
  let xz = m.a.xy + f * uv.x + side * uv.y;
  o.world = vec3f(xz.x, m.a.z, xz.y);
  o.pos = wu.viewProj * vec4f(o.world, 1.0);
  o.depth = o.pos.w;
  o.uv = uv;
  o.id = ii;
  return o;
}

@fragment fn fs_mark(i: MarkOut) -> @location(0) vec4f {
  let m = marks[i.id];
  // Under the whale's back or behind a nearer crest: not seen.
  if (wa_scene(i.pos.xy) < i.depth - 0.25) { discard; }
  let t = wu.light.w;
  let seed = m.c.w * 17.0;
  let u = i.uv.x;
  let v = i.uv.y;
  let hl = m.b.z;
  let hw = m.b.w;
  var foam = 0.0;
  var slick = 0.0;
  if (m.a.w > 1.5) {
    // Ripples, not foam: thin bright lines of the sky's light, three rings
    // spreading from the body and fading, and a V behind while it swims.
    let e = length(vec2f(u / hl, v / hw));
    let beyond = max(e - 1.0, 0.0) * hw;
    var rip = 0.0;
    let ang = atan2(v, u);
    let ca = vec2f(cos(ang), sin(ang));
    for (var r = 0; r < 3; r++) {
      let cyc = t * 0.45 + f32(r) / 3.0 + m.c.w;
      let ph = fract(cyc);
      let born = floor(cyc);
      // Each ring its own: wobbled by the swell, torn into arcs, of uneven
      // strength, and gone within a metre or two.
      let R = 0.08 + ph * 0.9;
      let wob = (fa_vnoise(vec3f(ca * 1.8, born * 3.7 + m.c.w * 9.0)) - 0.5) * (0.06 + 0.25 * ph);
      // (short torn arcs, never a whole loop: photo 41's rings are scraps)
      let arcs = smoothstep(0.45, 0.72, fa_vnoise(vec3f(u * 4.5, v * 4.5, born * 5.3 + f32(r))));
      let strength = 0.3 + fa_hash31(vec3f(born, f32(r), m.c.w * 7.0));
      let width = 0.012 + 0.02 * ph;
      rip += exp(-pow((beyond + wob - R) / width, 2.0)) * (1.0 - ph) * (1.0 - ph) * arcs * strength;
    }
    // A bird idling in a raft barely stirs the water; a swimming one more.
    rip *= 0.35 + 0.65 * smoothstep(0.0, 0.4, m.c.y);
    let behind = -u - hl * 0.8;
    if (behind > 0.0 && m.c.y > 0.08) {
      let arm = abs(abs(v) - behind * 0.36);
      rip += exp(-pow(arm / 0.018, 2.0)) * exp(-behind / 0.5) * smoothstep(0.15, 0.6, m.c.y) * 0.8;
    }
    let a = clamp(rip * 0.3 * m.c.x, 0.0, 0.32);
    if (a < 0.01) { discard; }
    return vec4f(tonemap(wu.light.rgb * 1.1, wu.params.y, 1.0), a);
  }
  if (m.a.w < 0.5) {
    let e = length(vec2f(u / hl, v / hw));
    // The cut: a thin line at the body's edge, broken.
    let band = exp(-pow((e - 1.0) * hw / 0.07, 2.0));
    let broken = smoothstep(0.38, 0.62, fa_vnoise(vec3f(u * 2.2, v * 2.2, t * 0.7 + seed)));
    foam += band * broken * 0.7;
    // Torn churn just outside it, most where the swell breaks over the back.
    let near = smoothstep(0.92, 1.05, e) * (1.0 - smoothstep(1.1, 1.7, e));
    let lace = smoothstep(0.4, 0.65, fa_vnoise(vec3f(u * 5.0, v * 5.0, t * 0.9 + seed)));
    foam += near * smoothstep(0.62, 0.85, fa_vnoise(vec3f(u * 0.9, v * 1.1, t * 0.35 + seed))) * lace * 0.4;
    // The trail: streaks along its path, spreading and fading behind.
    let behind = -u - hl * 0.6;
    if (behind > 0.0) {
      let spread = hw * 0.8 + behind * 0.08;
      let lane = 1.0 - smoothstep(0.55, 1.0, abs(v) / spread);
      // Streaks along the path, torn into patches; thin and gone in ~15 m.
      let streak = smoothstep(0.6, 0.8, fa_vnoise(vec3f(u * 0.5 + t * 0.1, v * 3.2 / (1.0 + behind * 0.05), seed)));
      let torn = smoothstep(0.45, 0.7, fa_vnoise(vec3f(u * 2.1, v * 2.1, seed + 3.0)));
      foam += lane * streak * torn * exp(-behind / (3.0 + 3.0 * m.c.y)) * 0.35;
    }
  } else {
    // The flukes' footprint (photo 44): churn at first, then torn lace
    // spreading in a ring and stretched by the swell round a smooth slick;
    // gone in about ten seconds.
    let age = m.c.z;
    let wob = fa_vnoise(vec3f(u * 0.6, v * 0.6, seed)) - 0.5;
    let rr = length(vec2f(u, v)) + wob * 1.6;
    let R = hw * (0.75 + 0.2 * age);
    if (rr > R * 1.15 + 0.4) { discard; }
    let sw = vec2f(u * 0.7 + age * 0.06, v * 1.35);
    let n1 = fa_vnoise(vec3f(sw * 2.2, seed + age * 0.12));
    let lace = 1.0 - smoothstep(0.0, 0.1, abs(n1 - 0.5));
    let torn = smoothstep(0.32, 0.6, fa_vnoise(vec3f(sw * 0.9 + 3.0, seed + 1.0 + age * 0.05)));
    let band = smoothstep(R * 0.35, R * 0.7, rr) * (1.0 - smoothstep(R * 0.95, R * 1.15, rr));
    let early = 1.0 - smoothstep(0.5, 3.0, age);
    foam += lace * torn * (band + early * (1.0 - band) * 0.9) * (1.0 - smoothstep(5.0, 10.0, age)) * 0.95 + early * smoothstep(0.4, 0.7, n1) * (1.0 - smoothstep(R * 0.5, R * 0.9, rr)) * 0.5;
    slick = (1.0 - smoothstep(R * 0.35, R * 0.8, rr)) * smoothstep(1.0, 3.0, age) * (1.0 - smoothstep(9.0, 13.0, age)) * 0.15;
  }
  foam *= m.c.x;
  slick *= m.c.x;
  // Thin with distance, not denser (a foam line is a few pixels at most).
  let a = clamp(foam + slick, 0.0, 0.9);
  if (a < 0.01) { discard; }
  let n = fa_vnoise(vec3f(u * 6.0, v * 6.0, seed));
  let lit = mix(0.62, 0.82 + 0.18 * n, foam / max(foam + slick, 1e-4));
  return vec4f(tonemap(wu.light.rgb * lit, wu.params.y, 1.0), a);
}

struct PourOut {
  @builtin(position) pos: vec4f,
  @location(0) st: vec2f,      // down (0 the edge, 1 the water), along the edge (stations)
  @location(1) fall: f32,      // metres from the edge to the water
  @location(2) depth: f32,
}

// The lowest of a station's two edges, posed and placed (photo 45: the
// water leaves the lower outline of the raised flukes).
fn wa_station(k: u32, w: FaunaInstance) -> vec3f {
  let tag = vec4f(1.0, 0.0, 1.0, 0.0);
  let nrm = vec4f(0.0, 1.0, 0.0, 0.0);
  let a0 = fa_place(w, fa_posed(22.0, vec4f(flukeEdge[k * 2u].xyz, 1.0), nrm, tag, w.pose, w.pose2, w.pose3, wu.light.w).p);
  let a1 = fa_place(w, fa_posed(22.0, vec4f(flukeEdge[k * 2u + 1u].xyz, 1.0), nrm, tag, w.pose, w.pose2, w.pose3, wu.light.w).p);
  return select(a0, a1, a1.y < a0.y);
}

// One continuous curtain along each lobe's lower edge: a ribbon from
// station to station down to the water, its foot left behind a little as
// the tail moves on.
@vertex fn vs_pour(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> PourOut {
  var o: PourOut;
  o.pos = vec4f(0.0, 0.0, -2.0, 1.0);
  let half = u32(wu.pour.y) / 2u;
  if ((ii % half) == half - 1u) { return o; } // (no ribbon from one lobe's tip to the other's root)
  let w = whales[u32(wu.eye.w)];
  let c = vec2f(f32(vi & 1u), f32(vi >> 1u));
  let top = mix(wa_station(ii, w), wa_station(ii + 1u, w), c.x);
  let level = wu.pour.z;
  let fall = max(top.y - level, 0.0);
  let fwd = fa_place(w, vec3f(0.0, 0.0, 1.0)) - fa_place(w, vec3f(0.0));
  let lag = -normalize(vec2f(fwd.x, fwd.z) + vec2f(1e-4, 0.0)) * 0.12 * fall;
  let p = select(top, vec3f(top.x + lag.x, level, top.z + lag.y), c.y > 0.5);
  let clip = wu.viewProj * vec4f(p, 1.0);
  if (clip.w < 0.05) { return o; }
  o.pos = clip;
  o.st = vec2f(c.y, f32(ii) + c.x);
  o.fall = fall;
  o.depth = clip.w;
  return o;
}

@fragment fn fs_pour(i: PourOut) -> @location(0) vec4f {
  let y = i.st.x;
  let xs = i.st.y;
  let t = wu.light.w;
  let flow = wu.pour.x;
  if (i.fall < 0.04) { discard; }
  // The sheet hangs whole to an uneven length, longer while the flukes
  // stream; below its end it falls as drops.
  let nl = fa_vnoise(vec3f(xs * 0.35, t * 0.4, 1.0));
  let len = clamp(0.2 + flow * (0.5 + 0.7 * nl), 0.06, 1.0);
  let sheet = 1.0 - smoothstep(len - 0.1, len, y);
  // See-through and streaked, the streaks running down; a tear or two.
  let streak = fa_vnoise(vec3f(xs * 3.0, y * i.fall * 1.2 - t * 2.8, 3.0));
  let tear = smoothstep(0.12, 0.3, nl + (streak - 0.5) * 0.3);
  var a = sheet * (0.14 + 0.34 * streak * streak) * tear;
  // Drops below it, in loose columns at their own rhythm.
  let col = floor(xs * 3.0);
  let q = y * i.fall * 6.0 - t * 9.0 + fa_hash31(vec3f(col, 1.7, 0.0)) * 7.0;
  let bead = step(0.55, fa_hash31(vec3f(col, floor(q), 2.3)))
    * (1.0 - smoothstep(0.1, 0.35, abs(fract(q) - 0.5)))
    * (1.0 - smoothstep(0.15, 0.4, abs(fract(xs * 3.0) - 0.5)));
  a += (1.0 - sheet) * bead * 0.55;
  a *= min(1.0, flow * 1.8 + 0.2);
  if (a < 0.01 || wa_scene(i.pos.xy) < i.depth - 0.06) { discard; }
  // Grey-white: the sky through thin water, brighter in the streaks.
  return vec4f(tonemap(wu.light.rgb * (0.7 + 0.35 * streak), wu.params.y, 1.0), a);
}
