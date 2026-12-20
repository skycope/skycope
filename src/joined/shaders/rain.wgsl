// Rain over the resolved output (src/joined/rain.js), as the live game
// draws it (precipitation.js, three's classic path): each drop a one-pixel
// line from where it is to where it was a shutter ago, a flat pale blue in
// display space, faint at the head and fainter at the tail, gone by 9 m;
// each splash a small ring that opens and fades.
struct Rain {
  view_proj: mat4x4f,     // coast metres, unjittered, infinite reverse Z
  origin: vec4f,          // eye x, y, z; clock (s)
  drift: vec4f,           // wind drift x, z; drops; streak opacity
  wind: vec4f,            // wind x, z; shutter from the rate; splash brightness
  size: vec4f,            // output w, h; drawn w, h
  misc: vec4f,            // near; splash slots; splash pixel scale
};

@group(0) @binding(0) var<uniform> R: Rain;
@group(0) @binding(1) var<storage, read> traits: array<vec4f>;   // 2 per drop
@group(0) @binding(2) var<storage, read> columns: array<vec4f>;  // 3 per 1 m column
@group(0) @binding(3) var<storage, read> splashes: array<vec4f>; // x, y, z, born
@group(0) @binding(5) var depthTex: texture_depth_2d;

const GRID: i32 = 32;

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) local: vec2f,                     // splash: -1..1; streak: x unused, y across (px)
  @location(1) alpha: f32,                       // streak: along its length
  @location(2) @interpolate(flat) look: vec4f,   // kind (0 streak, 1 splash), age, distance (m), -
}

fn wrap(v: f32, r: f32) -> f32 { return v - r * floor(v / r); }

fn slot(cx: i32, cz: i32) -> i32 { return ((cz & (GRID - 1)) * GRID + (cx & (GRID - 1))) * 3; }

fn ground_at(x: f32, z: f32) -> f32 {
  let cx = i32(floor(x));
  let cz = i32(floor(z));
  let f = vec2f(x - floor(x), z - floor(z));
  let g00 = columns[slot(cx, cz)].x;
  let g10 = columns[slot(cx + 1, cz)].x;
  let g01 = columns[slot(cx, cz + 1)].x;
  let g11 = columns[slot(cx + 1, cz + 1)].x;
  return mix(mix(g00, g10, f.x), mix(g01, g11, f.x), f.y);
}

// Transmission through the covers above y (rain.js columnTransmission).
fn shelter(x: f32, z: f32, y: f32) -> f32 {
  let s = slot(i32(floor(x)), i32(floor(z)));
  let tops = columns[s + 1];
  let cum = columns[s + 2];
  var t = 1.0;
  if (y < tops.x) { t = cum.x; }
  if (y < tops.y) { t = cum.y; }
  if (y < tops.z) { t = cum.z; }
  if (y < tops.w) { t = cum.w; }
  return t;
}

// precipitation.js vertex alpha: away from the lens, gone by 9 m.
fn fade(clip: vec4f, p: vec3f) -> f32 {
  return smoothstep(0.18, 0.85, clip.w) * (1.0 - smoothstep(4.0, 9.0, length(p - R.origin.xyz)));
}

@vertex
fn vs_rain(@builtin(vertex_index) vid: u32, @builtin(instance_index) inst: u32) -> VsOut {
  var o: VsOut;
  o.pos = vec4f(0.0, 0.0, -2.0, 1.0);
  o.local = vec2f(0.0);
  o.alpha = 0.0;
  o.look = vec4f(0.0);
  let drops = u32(R.drift.z);
  let px = R.size.xy;
  let corner = vec2f(f32((vid >> 1u) & 1u), f32(vid & 1u)) * 2.0 - 1.0;
  if (inst < drops) {
    // precipitation.js update: the box round the eye, wrapped.
    let a = traits[inst * 2u];
    let t4 = traits[inst * 2u + 1u].x;
    let fall = a.w;
    let eye = R.origin.xyz;
    let x = eye.x - 9.0 + wrap(a.x * 18.0 + R.drift.x - eye.x + 9.0, 18.0);
    let z = eye.z - 9.0 + wrap(a.z * 18.0 + R.drift.y - eye.z + 9.0, 18.0);
    let y = eye.y - 2.0 + wrap(a.y * 13.0 - R.origin.w * fall - eye.y + 2.0, 13.0);
    let d = vec3f(x, y, z) - eye;
    if (dot(d, d) > 81.0) { return o; }
    if (y <= max(0.0, ground_at(x, z)) + 0.01 || t4 >= shelter(x, z, y)) { return o; }
    let shutter = 0.009 + 0.008 * t4 + R.wind.z;
    let head = vec3f(x, y, z);
    let tail = vec3f(x - R.wind.x * shutter * 0.45, y + fall * shutter, z - R.wind.y * shutter * 0.45);
    let ch = R.view_proj * vec4f(head, 1.0);
    let ct = R.view_proj * vec4f(tail, 1.0);
    if (ch.w < 0.1 || ct.w < 0.1) { return o; }
    let aHead = fade(ch, head);
    let aTail = fade(ct, tail) * 0.08;
    if (aHead + aTail < 0.004) { return o; }
    // A one-pixel line: a quad a pixel past each end, a tent two pixels
    // across (its integral one pixel, as the line's coverage).
    let sh = (ch.xy / ch.w * 0.5 + 0.5) * px;
    let st = (ct.xy / ct.w * 0.5 + 0.5) * px;
    let along = sh - st;
    let len = length(along);
    let axis = select(vec2f(0.0, 1.0), along / len, len > 1e-4);
    let side = vec2f(-axis.y, axis.x);
    let t = corner.x * 0.5 + 0.5;          // 0 tail, 1 head
    let at = mix(st - axis, sh + axis, t) + side * corner.y;
    let clip = select(ct, ch, t > 0.5);
    o.pos = vec4f((at / px * 2.0 - 1.0) * clip.w, clip.z, clip.w);
    o.local = vec2f(0.0, corner.y);
    o.alpha = mix(aTail, aHead, t) * R.drift.w;
    o.look = vec4f(0.0, 0.0, ch.w, 0.0);
    return o;
  }
  // A splash on open ground (precipitation.js createImpacts).
  let k = inst - drops;
  if (k >= u32(R.misc.y)) { return o; }
  let s = splashes[k];
  let age = (R.origin.w - s.w) / 0.45;
  if (age < 0.0 || age >= 1.0) { return o; }
  let c = R.view_proj * vec4f(s.x, s.y + 0.012, s.z, 1.0);
  if (c.w < 0.05) { return o; }
  let size = clamp((0.015 + age * 0.08) * R.misc.z / max(1.0, c.w), 1.0, 9.0); // gl_PointSize
  o.pos = vec4f(c.xy + corner * size / px * c.w, c.z, c.w);
  o.local = corner;
  o.look = vec4f(1.0, age, c.w, 0.0);
  return o;
}

@fragment
fn fs_rain(i: VsOut) -> @location(0) vec4f {
  var colour: vec3f;
  var a: f32;
  var slack = 0.0;
  if (i.look.x < 0.5) {
    colour = vec3f(0.73, 0.81, 0.85);
    a = i.alpha * max(0.0, 1.0 - abs(i.local.y));
  } else {
    let r = length(i.local);
    a = (1.0 - smoothstep(0.7, 1.0, r)) * smoothstep(0.45, 0.65, r) * (1.0 - i.look.y) * 0.25;
    colour = vec3f(0.55, 0.64, 0.67) * R.wind.w;
    slack = 0.03 + 0.02 * i.look.z; // it lies on the ground it lights
  }
  if (a < 0.002) { discard; }
  // The land's (and sea's) depth under it, at the drawn size.
  let p = vec2i(min(i.pos.xy * R.size.zw / R.size.xy, R.size.zw - 1.0));
  let depth = textureLoad(depthTex, p, 0);
  let scene = select(1e9, R.misc.x / depth, depth > 0.0);
  if (i.look.z > scene + slack) { discard; }
  return vec4f(colour, a);
}
