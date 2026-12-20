// Small lights over the finished picture (after the resolve, at output size,
// outside its history so a moving point never smears): live's fireflies
// (src/fireflies.js), the day's motes (src/motes.js), the wisp (src/wisp.js: halo, core, ribbon, embers,
// the kindled point) and the home lantern's halo. Additive in display
// space through the wisp's own tone curve; hidden behind the land by its
// depth, softly, so a glow meets the ground without a hard cut.
// Positions coast metres; viewProj as cat-traces.js traceViewProj.

struct GlowU {
  viewProj: mat4x4f,
  view: vec4f,       // xy: output w/h, zw: internal w/h
  params: vec4f,     // x: near, y: time (s), z: night 0..1, w: px per metre at 1 m
  jitter: vec4f,     // xy: jitter in uv, zw: unused
  fly: vec4f,        // x: level, y: call, z: sleep, w: gather
  escort: vec4f,     // swarm centre xyz, w: spread
  trail: vec4f,      // xy: lag (x, z metres), z: scatter
  home: vec4f,       // crown foot x, ground y, z; w: radius
  roam: vec4f,       // eye xyz, w: crown height above its ground
  born: vec4f,       // the hollow xyz, w: seconds since the fireflies woke (99: none)
  groundBox: vec4f,  // x0, z0, span, cells a side
  core: vec4f,       // the wisp xyz, w: glow (0: hidden)
  colour: vec4f,     // rgb: its colour, w: streak (falling)
  kindle: vec4f,     // the kindled point xyz, w: its light
  kindleColour: vec4f, // rgb, w: woken gifts in the palette
  lantern: vec4f,    // home lantern globe xyz, w: halo strength
  trailPts: array<vec4f, 14>, // the wisp's trail, head first; w: fade
  palette: array<vec4f, 6>,
  drift: vec4f,      // the motes' cloud: wind drift xyz (m)
  sunDir: vec4f,     // xyz: toward the sun (coast)
  sunLight: vec4f,   // rgb: the sun's light on them (0 by night)
  wave: vec4f,       // a waking's wave: radius, tail, presence
  waveSource: vec4f, // xyz
  waveLight: vec4f,  // rgb: its light on the embers it lifts
}

@group(0) @binding(0) var<uniform> g: GlowU;
@group(0) @binding(1) var<storage, read> flies: array<vec4f>;   // 2 a fly: tr (phase, reach, height, size), kind (kind, blink)
@group(0) @binding(2) var<storage, read> ground: array<f32>;    // heights over the island (boulders included)
@group(0) @binding(3) var depthTex: texture_depth_2d;

const TRAIL: u32 = 14u;

struct Out {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) @interpolate(flat) look: vec4f, // x: bright, y: kind, z: along, w: soft (m)
  @location(2) @interpolate(flat) tint: vec4f, // rgb, w: far (the wisp as a star)
  @location(3) depth: f32,
}

fn hidden() -> Out {
  var o: Out;
  o.pos = vec4f(0.0, 0.0, -2.0, 1.0);
  o.uv = vec2f(0.0);
  o.look = vec4f(0.0);
  o.tint = vec4f(0.0);
  o.depth = 0.0;
  return o;
}

fn ground_at(p: vec3f) -> f32 {
  let n = g.groundBox.w;
  let f = clamp((p.xz - g.groundBox.xy) / g.groundBox.z, vec2f(0.0), vec2f(1.0)) * (n - 1.0);
  let i = vec2u(min(floor(f), vec2f(n - 2.0)));
  let t = f - vec2f(i);
  let w = u32(n);
  let a = ground[i.y * w + i.x];
  let b = ground[i.y * w + i.x + 1u];
  let c = ground[(i.y + 1u) * w + i.x];
  let d = ground[(i.y + 1u) * w + i.x + 1u];
  return mix(mix(a, b, t.x), mix(c, d, t.x), t.y);
}

fn scene_dist(fragPos: vec2f) -> f32 {
  let uv = fragPos / g.view.xy + g.jitter.xy;
  let dp = clamp(vec2i(uv * g.view.zw), vec2i(0), vec2i(g.view.zw) - 1);
  let d = textureLoad(depthTex, dp, 0);
  return select(1e9, g.params.x / d, d > 0.0);
}

// A quad of `px` pixels a side round clip position `clip`.
fn quad(clip: vec4f, corner: vec2f, px: f32) -> vec4f {
  return vec4f(clip.xy + corner * (px / g.view.xy) * clip.w, clip.z, clip.w);
}

fn corner_of(vid: u32) -> vec2f {
  return vec2f(f32((vid >> 1u) & 1u), f32(vid & 1u)) * 2.0 - 1.0;
}

// The land's tone curve without its night shift toward blue: a light looked
// at directly is seen in colour (wisp.js wispTone).
fn glow_tone(c0: vec3f) -> vec3f {
  var c = max(c0 * 1.35, vec3f(0.0));
  let low = min(c.r, min(c.g, c.b));
  let toe = min(low, 0.1);
  c -= toe * (0.8 - 4.0 * toe);
  let peak = max(c.r, max(c.g, c.b));
  if (peak >= 0.76) {
    let np = 1.0 - 0.0576 / (peak - 0.52);
    c *= np / peak;
    c = mix(c, vec3f(np), 1.0 - 1.0 / (0.15 * (peak - np) + 1.0));
  }
  return c;
}

fn srgb(c: vec3f) -> vec3f {
  let x = clamp(c, vec3f(0.0), vec3f(1.0));
  return select(1.055 * pow(x, vec3f(1.0 / 2.4)) - 0.055, x * 12.92, x <= vec3f(0.0031308));
}

// Additive: the scene under it is already display-encoded, so add the
// encoded light (a glow is light on top, not a mix).
fn emit(c: vec3f, fragPos: vec2f, depth: f32, soft: f32) -> vec4f {
  let behind = depth - scene_dist(fragPos);
  let k = 1.0 - smoothstep(-soft, soft * 0.25, behind);
  if (k <= 0.0) { discard; }
  return vec4f(srgb(glow_tone(c)) * k, 0.0);
}

// ---- Fireflies --------------------------------------------------------------
@vertex
fn vs_fly(@builtin(vertex_index) vid: u32, @builtin(instance_index) inst: u32) -> Out {
  let tr = flies[inst * 2u];
  let kind = flies[inst * 2u + 1u];
  let a = tr.x;
  let r = tr.y;
  let h = tr.z;
  let t = g.params.y;
  let night = g.params.z;
  let sleep = g.fly.z;
  let call = g.fly.y;
  var p: vec3f;
  var glow: f32;
  var present = 1.0;
  if (kind.x < 0.5) {
    // Escort: slow orbits round the cat, streaming behind it when it runs.
    let dir = select(-1.0, 1.0, fract(a * 13.7) > 0.5);
    let ang = a * 6.2832 + t * (0.22 + 0.38 * r) * dir;
    let rad = g.escort.w * (0.3 + r * 1.1) * (1.0 - 0.75 * sleep) * (1.0 - 0.35 * call);
    var off = vec3f(cos(ang) * rad, 0.0, sin(ang) * rad);
    off.y = mix((h * 1.4 - 0.25) + sin(t * 0.9 + a * 31.0) * 0.18, 0.02 + h * 0.12, sleep);
    off.x -= g.trail.x * (0.1 + r * r * 1.3);
    off.z -= g.trail.y * (0.1 + r * r * 1.3);
    off += vec3f(sin(t * 1.3 + a * 50.0), sin(t * 1.1 + h * 40.0) * 0.6, cos(t * 1.7 + r * 60.0)) * (0.12 + g.trail.z * 1.4 * r);
    p = g.escort.xyz + off;
    let blink = pow(max(0.0, sin(t * (0.9 + r * 0.7) + kind.y * 6.2832)), 6.0);
    glow = mix(0.22 + 0.78 * blink, 0.55 + 0.25 * sin(t * 0.4 + a * 9.0), sleep);
    // Only some near at once: a few while the cat goes, more as it stops.
    let share = mix(0.12, 0.38, g.fly.w);
    present = 1.0 - smoothstep(share - 0.06, share, kind.y);
  } else if (kind.x < 1.5) {
    // Home: under the milkwood's dome and over its outer leaves, breathing.
    let th = a * 6.2832 + t * 0.025 * (r - 0.5);
    let span = g.roam.w;
    if (fract(a * 3.7) < 0.6) {
      let rr = g.home.w * (0.12 + 0.72 * sqrt(r));
      p = g.home.xyz + vec3f(cos(th) * rr, 1.0 + h * span * 0.32, sin(th) * rr);
    } else {
      let el = mix(0.0, 1.3, h * h);
      let rr = g.home.w * 1.04;
      p = g.home.xyz + vec3f(cos(th) * cos(el) * rr, span * (0.3 + sin(el) * 0.72), sin(th) * cos(el) * rr);
    }
    p += vec3f(sin(t * 0.31 + a * 20.0), sin(t * 0.23 + h * 30.0) * 0.5, cos(t * 0.27 + r * 25.0)) * 0.35;
    glow = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(t * 0.55 + kind.y * 6.2832), 2.0);
  } else {
    // Roam: a 36 m box wrapped round the eye, a little above the ground.
    let size = 36.0;
    let base = vec3f(a, 0.0, r) * size + vec3f(sin(t * 0.05 + h * 9.0), 0.0, cos(t * 0.04 + a * 7.0)) * 4.0;
    let lo = g.roam.xyz - size * 0.5;
    p = lo + ((base - lo) - size * floor((base - lo) / size));
    p.y = 0.25 + h * h * 3.2 + sin(t * 0.6 + a * 40.0) * 0.25;
    let e = abs(p.xz - g.roam.xz) / (size * 0.5);
    present = 1.0 - smoothstep(0.75, 1.0, max(e.x, e.y));
    let blink = pow(max(0.0, sin(t * (0.7 + r * 0.5) + kind.y * 6.2832)), 10.0);
    glow = 0.1 + 0.9 * blink;
  }
  // Waking: out of the hollow one after another, then off to where they live.
  if (g.born.w < 20.0) {
    let order = select(select(0.3 + 0.5 * a, 0.5 * a, kind.x < 1.5), 0.6 + 0.4 * a, kind.x < 0.5);
    let k = smoothstep(0.0, 1.0, clamp((g.born.w - 1.5 - order * 5.0) / 2.5, 0.0, 1.0));
    p = mix(g.born.xyz + vec3f(sin(a * 40.0), h, cos(r * 40.0)) * 0.15, p, k);
    glow *= mix(1.6, 1.0, k) * smoothstep(1.2, 1.5, g.born.w - order * 5.0 + k * 9.0);
  }
  glow = mix(glow, 1.4, call * select(0.6, 1.0, kind.x < 0.5));
  // Never in the ground: at least a hand above it.
  let gr = ground_at(p);
  if (kind.x > 1.5) { p.y += gr; }
  p.y = max(p.y, gr + 0.12);

  let clip = g.viewProj * vec4f(p, 1.0);
  if (clip.w <= 0.05) { return hidden(); }
  let depth = clip.w;
  let lantern = select(0.0, step(0.55, tr.w), kind.x > 0.5 && kind.x < 1.5);
  let px = tr.w * mix(0.1, 0.13, lantern) * g.params.w / depth;
  // A point with a small halo, never a large soft disc.
  let size = clamp(px, 2.0, 12.0);
  let tiny = clamp(px / 2.0, 0.15, 1.0);
  let near = smoothstep(0.8, 2.6, depth) * (1.0 - smoothstep(14.0, 20.0, px) * 0.5);
  let tone = fract(a * 5.3 + r);
  var fly = mix(mix(vec3f(1.0, 0.8, 0.38), vec3f(0.86, 0.95, 0.42), tone), vec3f(1.0, 0.68, 0.3), step(0.82, fract(r * 7.7)));
  fly = mix(fly, vec3f(1.0, 0.66, 0.3), lantern);
  let down = mix(vec3f(1.0, 0.93, 0.78), vec3f(1.0, 0.82, 0.55), r);
  let colony = select(select(0.8, 0.45, kind.x > 1.5), 1.1, kind.x > 0.5 && kind.x < 1.5);
  let bright = glow * g.fly.x * present * near * tiny * mix(0.5, 1.35, night) * colony;
  if (bright < 0.002) { return hidden(); }
  var o: Out;
  let corner = corner_of(vid);
  o.pos = quad(clip, corner, size);
  o.uv = corner;
  o.look = vec4f(bright, 0.0, 0.0, 0.15);
  o.tint = vec4f(mix(down, fly, night), mix(0.55, 1.0, night));
  o.depth = depth;
  return o;
}

@fragment
fn fs_fly(i: Out) -> @location(0) vec4f {
  let r2 = dot(i.uv, i.uv);
  if (r2 >= 1.0) { discard; }
  // A hot core and a soft halo with a long tail (the eye's own bloom).
  let core = exp(-r2 * 34.0) * 1.6;
  let soft = i.tint.w;
  let halo = exp(-r2 * 6.0) * 0.32 * soft + exp(-r2 * 2.2) * 0.08 * soft;
  let c = (i.tint.rgb * (core + halo) + vec3f(1.0, 0.95, 0.75) * core * 0.15) * i.look.x * (1.0 - smoothstep(0.7, 1.0, r2));
  return emit(c, i.pos.xy, i.depth, i.look.w);
}

// ---- The wisp: quads (kindle, halo, embers, core) and its ribbon ------------
fn px_per_metre(depth: f32) -> f32 { return g.params.w / max(depth, 0.05); }
fn lens(depth: f32) -> f32 { return smoothstep(1.5, 2.5, depth); }

// The warm it is seen in, after dark touched with its own colour.
fn lamp_tint() -> vec3f { return mix(vec3f(1.0, 0.8, 0.46), g.colour.rgb, 0.35 * g.params.z); }
fn gifts(t: f32) -> vec3f {
  let n = g.kindleColour.w;
  if (n < 0.5) { return g.colour.rgb; }
  let x = fract(t) * n;
  let a = u32(x);
  let b = u32(x + 1.0) % u32(n);
  return mix(g.palette[a].rgb, g.palette[b].rgb, smoothstep(0.0, 1.0, fract(x)));
}

// inst: 0 kindle, 1 halo, 2..7 embers, 8 core, 9 the home lantern's halo.
@vertex
fn vs_wisp(@builtin(vertex_index) vid: u32, @builtin(instance_index) inst: u32) -> Out {
  let night = g.params.z;
  let t = g.params.y;
  let w = g.core.w;
  var centre = g.core.xyz;
  var size = 0.0;
  var minPx = 0.0;
  var maxPx = 1e4;
  var bright = 0.0;
  var along = 0.0;
  var far = 0.0;
  var kind = 0.0;
  var tint = lamp_tint();
  if (inst == 0u) {
    kind = 3.0;
    centre = g.kindle.xyz;
    size = (0.06 + 0.08 * g.kindle.w) * 4.0;
    minPx = 12.0;
    bright = g.kindle.w;
    tint = g.kindleColour.rgb;
  } else if (inst == 1u) {
    kind = 0.0;
    size = mix(0.12, 1.1, night) * clamp(w, 0.0, 2.0);
    minPx = mix(10.0, 40.0, night) * clamp(w, 0.0, 1.0);
    maxPx = mix(84.0, 336.0, night);
    bright = w;
    tint = mix(lamp_tint(), gifts(t * 0.05), 0.35 * night);
  } else if (inst < 8u) {
    // Embers slip off the trail and drift up, turning, as they fade.
    kind = 5.0;
    let j = f32(inst - 2u);
    let life = 1.6 + 0.6 * fract(j * 0.618);
    let age = fract(t / life + j * 0.381);
    let k = min(u32(age * f32(TRAIL) * 0.45), TRAIL - 1u);
    let src = g.trailPts[k];
    let seed = j * 2.399;
    centre = src.xyz + vec3f(cos(seed + t * 0.6) * 0.18, 0.12 + age * 0.45, sin(seed + t * 0.6) * 0.18) * age;
    size = 0.016 * (1.0 - age * 0.5);
    minPx = 2.6;
    bright = w * sin(age * 3.14159) * max(src.w, 0.45);
    along = fract(j * 0.27 + t * 0.05);
    tint = mix(mix(lamp_tint(), gifts(along), 0.4 * night), vec3f(1.0), 0.45);
  } else if (inst == 8u) {
    kind = 1.0;
    size = 0.2 * (0.8 + 0.2 * min(w, 1.8));
    minPx = 20.0 * clamp(w * 1.5, 0.0, 1.0);
    maxPx = 28.0;
    bright = w;
  } else {
    // The home lantern's halo: lit air round the globe.
    kind = 0.0;
    centre = g.lantern.xyz;
    size = 1.3;
    minPx = 6.0;
    bright = g.lantern.w;
    tint = vec3f(1.0, 0.55, 0.2);
  }
  if (bright <= 0.001) { return hidden(); }
  let clip0 = g.viewProj * vec4f(centre, 1.0);
  if (clip0.w <= 0.05) { return hidden(); }
  let depth = clip0.w;
  if (inst == 8u) {
    // Far off (the star hanging over the sea before it falls) it is a star.
    far = smoothstep(25.0, 60.0, depth);
    minPx = mix(minPx, 46.0 * clamp(w * 1.5, 0.0, 1.0), far);
    maxPx = mix(maxPx, 46.0, far);
  }
  let ppm = px_per_metre(depth);
  let px = clamp(size * ppm, minPx, maxPx);
  if (inst != 9u) { bright *= lens(depth); }
  var o: Out;
  let corner = corner_of(vid);
  o.pos = quad(clip0, corner, px);
  o.uv = corner;
  // (Soft against the land by its own size: the ground does not cut it.)
  o.look = vec4f(bright, kind, along, max(0.6 * px / ppm, 0.1));
  o.tint = vec4f(tint, far);
  o.depth = depth;
  return o;
}

@vertex
fn vs_ribbon(@builtin(vertex_index) vid: u32) -> Out {
  let i = vid >> 1u;
  let side = select(-1.0, 1.0, (vid & 1u) == 1u);
  let a = g.trailPts[i];
  let prev = g.viewProj * vec4f(g.trailPts[max(i, 1u) - 1u].xyz, 1.0);
  let next = g.viewProj * vec4f(g.trailPts[min(i + 1u, TRAIL - 1u)].xyz, 1.0);
  let here = g.viewProj * vec4f(a.xyz, 1.0);
  if (here.w <= 0.05 || g.core.w <= 0.001) { return hidden(); }
  let tv = (next.xy / max(next.w, 0.05) - prev.xy / max(prev.w, 0.05)) * g.view.xy;
  let n = select(vec2f(0.0, 1.0), normalize(vec2f(-tv.y, tv.x)), length(tv) > 1e-6);
  let f = 1.0 - f32(i) / f32(TRAIL - 1u);
  let ppm = px_per_metre(here.w);
  let streak = g.colour.w;
  let width = max(0.034 * pow(f, 1.6) * (0.6 + 0.4 * min(g.core.w, 1.5)), (0.4 + 2.2 * f * f) * (1.0 + 1.5 * streak) / ppm);
  var o: Out;
  o.pos = vec4f(here.xy + n * side * width * ppm / g.view.xy * 2.0 * here.w, here.z, here.w);
  o.uv = vec2f(side, 0.0);
  let along = 1.0 - f;
  let night = g.params.z;
  let tint = mix(lamp_tint(), gifts(along * 0.9 - g.params.y * 0.12), 0.4 * night * smoothstep(0.0, 0.25, along));
  o.look = vec4f(a.w * f * min(g.core.w, 1.4) * lens(here.w) * (1.0 + 9.0 * streak), 2.0, along, 0.3);
  o.tint = vec4f(tint, 0.0);
  o.depth = here.w;
  return o;
}

@fragment
fn fs_wisp(i: Out) -> @location(0) vec4f {
  let r2 = dot(i.uv, i.uv);
  let kind = i.look.y;
  let night = g.params.z;
  let t = g.params.y;
  var c = vec3f(0.0);
  if (kind < 0.5) {
    if (r2 > 1.0) { discard; }
    let gl = (1.0 / (1.0 + r2 * 22.0) - 1.0 / 23.0) * (1.0 - r2);
    c = i.tint.rgb * gl * i.look.x * mix(0.3, 0.6, night);
  } else if (kind < 1.5) {
    if (r2 > 1.0) { discard; }
    let tint = i.tint.rgb;
    let hot = mix(tint, vec3f(1.0), 0.55) * exp(-r2 * 34.0);
    let body = exp(-r2 * 9.0);
    let a = atan2(i.uv.y, i.uv.x) + t * 0.15;
    let r = sqrt(r2);
    let glint = pow(abs(cos(a * 2.0)), 80.0) * exp(-r * 4.0) * (1.0 - r) * night;
    c = (hot * mix(0.9, 3.4, night) + tint * body * 1.1 + mix(tint, vec3f(1.0), 0.6) * glint * 0.9) * i.look.x;
    let far = i.tint.w;
    if (far > 0.0) {
      let q = abs(i.uv);
      let rays = (exp(-q.x * 60.0 - q.y * 5.0) + exp(-q.y * 60.0 - q.x * 5.0)) * (1.0 - r);
      let star = exp(-r2 * 220.0) * 2.4 + exp(-r2 * 30.0) * 0.22;
      let fc = (mix(tint, vec3f(1.0), 0.7) * star + mix(tint, vec3f(1.0), 0.35) * rays * 0.75)
        * min(i.look.x, 1.3) * (0.88 + 0.12 * sin(t * 2.1)) * mix(1.0, 3.4, night);
      c = mix(c, fc, far);
    }
  } else if (kind < 2.5) {
    let across = exp(-i.uv.x * i.uv.x * 3.0);
    let fade = pow(1.0 - i.look.z, 1.4);
    c = i.tint.rgb * across * fade * i.look.x * mix(0.3, 1.0, night);
  } else if (kind < 3.5) {
    if (r2 > 1.0) { discard; }
    let hot = exp(-r2 * 40.0);
    let halo = (1.0 / (1.0 + r2 * 22.0) - 1.0 / 23.0) * (1.0 - r2);
    c = (mix(i.tint.rgb, vec3f(1.0), 0.6) * hot * 3.0 + i.tint.rgb * halo * mix(0.25, 0.6, night)) * i.look.x;
  } else {
    if (r2 > 1.0) { discard; }
    c = i.tint.rgb * exp(-r2 * 5.0) * i.look.x * 1.4;
  }
  // The night scene is dim: the wisp is a lantern in it, not a floodlight.
  c *= mix(1.0, 0.09, night);
  return emit(c, i.pos.xy, i.depth, i.look.w);
}

// ---- Motes: pollen, seed fluff and dust, lit from behind by the sun ----------
const MOTE_BOX: vec3f = vec3f(14.0, 4.9, 14.0);

fn mote_hash(n: f32) -> f32 { return fract(sin(n * 127.1) * 43758.5453); }

@vertex
fn vs_mote(@builtin(vertex_index) vid: u32, @builtin(instance_index) inst: u32) -> Out {
  // Each mote's place in the box, size and eddy phase, from its index.
  let fi = f32(inst);
  let home = vec3f(mote_hash(fi + 0.1), mote_hash(fi + 7.3), mote_hash(fi + 13.9)) * MOTE_BOX;
  let sz = 0.4 + pow(mote_hash(fi + 21.7), 3.0) * 1.6;
  let ph = mote_hash(fi + 31.1) * 100.0;
  let t = g.params.y;
  let wander = vec3f(sin(t * 0.37 + ph), sin(t * 0.53 + ph * 1.7) * 0.6, cos(t * 0.29 + ph * 0.8)) * 0.6;
  var p = home + g.drift.xyz + wander;
  let origin = g.roam.xyz - vec3f(MOTE_BOX.x * 0.5, 0.6, MOTE_BOX.z * 0.5);
  p = origin + ((p - origin) - MOTE_BOX * floor((p - origin) / MOTE_BOX));
  // A waking's wave lifts a third of those just behind its front as embers.
  var ember = 0.0;
  if (g.wave.z > 0.0 && fract(ph * 0.37) < 0.35) {
    let k = (g.wave.x - length(p.xz - g.waveSource.xz)) / g.wave.y;
    if (k > 0.0 && k < 3.0) {
      p.y += (1.0 - exp(-k * 1.2)) * (0.6 + fract(ph * 1.3) * 0.8);
      ember = sin(3.14159 * k / 3.0) * g.wave.z;
    }
  }
  let clip = g.viewProj * vec4f(p, 1.0);
  if (clip.w <= 0.05) { return hidden(); }
  let toMote = p - g.roam.xyz;
  let dist = length(toMote);
  // Forward scattering: a bright cone round the sun, a faint rest.
  let cosine = max(dot(toMote / max(dist, 1e-3), g.sunDir.xyz), 0.0);
  let phase = pow(cosine, 10.0) * 6.0 + pow(cosine, 2.0) * 0.35 + 0.04;
  let fade = smoothstep(0.4, 1.4, dist) * (1.0 - smoothstep(6.0, 7.0, dist));
  // Sub-pixel: about 1.5 px, the rest of their size in brightness.
  let size = sz * 0.004 * g.params.w / dist;
  let px = max(clamp(size, 1.0, 2.5), 2.0 + 1.5 * ember);
  let bright = phase * fade * sz * max(size / px, 0.15) * (0.75 + 0.25 * sin(t * 3.1 + ph * 5.0));
  let c = g.sunLight.rgb * bright * 0.04 + g.waveLight.rgb * ember;
  if (max(c.r, max(c.g, c.b)) < 0.002) { return hidden(); }
  var o: Out;
  let corner = corner_of(vid);
  o.pos = quad(clip, corner, px);
  o.uv = corner;
  o.look = vec4f(1.0, 6.0, 0.0, 0.05);
  o.tint = vec4f(c, 0.0);
  o.depth = clip.w;
  return o;
}

@fragment
fn fs_mote(i: Out) -> @location(0) vec4f {
  let disc = 1.0 - smoothstep(0.4, 1.0, length(i.uv));
  if (disc <= 0.0) { discard; }
  return emit(i.tint.rgb * disc, i.pos.xy, i.depth, i.look.w);
}
