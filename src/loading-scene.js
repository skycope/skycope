// Living veil scene: Cape sky over an organic short-crested Atlantic swell with
// gust-modulated wind chop, non-periodic foreground ripples, crest-riding wisp,
// thin milestone ripples, and a receding shore-wash reveal. Zero imports.

export const LENS = 0.9, WISP_CAM_H = 2.15, REVEAL_SECONDS = 0.78, FRAME_MS = 15, STILL_TIME = 2.4;
const HALF = 32, TABLE_W = 128, HOP = 0.5;
const DEFAULT_STAGES = { start: 0.1, gpu: 0.2, island: 0.36, world: 0.7, shaders: 0.86, ready: 1 };
const DEFAULT_LAMPS = ["gpu", "island", "world", "shaders", "ready"];
const DEFAULT_DRIFT = { start: 6, gpu: 5, island: 16, world: 7, shaders: 26, ready: 9 };

// 6 short-crested wave trains centered on the onshore Cape swell (-0.999, -0.043)
// with weaker oblique trains balanced left/right to avoid any cross-hatch or left/right lean.
// [dx, dz, k, amp, speed, phase]
export const WAVE_TRAINS = [
  [-0.999, -0.043, 0.31, 0.135, 0.92, 0.0],
  [-0.895, -0.446, 0.57, 0.074, 1.25, 1.7],
  [-0.909,  0.416, 0.96, 0.044, 1.62, 3.3],
  [-0.637, -0.771, 1.85, 0.020, 2.25, 4.9],
  [-0.649,  0.761, 3.45, 0.010, 3.08, 1.1],
  [-0.994, -0.108, 6.80, 0.0055, 4.32, 2.6],
];

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const fract = (x) => x - Math.floor(x);
const ease = (t) => t * t * (3 - 2 * t);
const smooth = (a, b, x) => ease(clamp((x - a) / (b - a), 0, 1));
const lerp = (a, b, t) => a + (b - a) * t;
const horizonAt = (v) => 0.5 + LENS * Math.tan(v.pitch);
const trig = (v) => [Math.sin(v.azimuth), Math.cos(v.azimuth), Math.sin(v.pitch), Math.cos(v.pitch)];

function h2(px, py) {
  let x = fract(px * 443.897), y = fract(py * 441.423);
  const d = x * (y + 19.19) + y * (x + 19.19);
  x += d; y += d;
  return fract((x + y) * x);
}

// Smooth 2D value noise + analytical gradient: [val, d/dx, d/dy] (exact JS twin of GLSL n2g).
function n2g(px, py) {
  const ix = Math.floor(px), iy = Math.floor(py), fx = px - ix, fy = py - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const dux = 6 * fx * (1 - fx), duy = 6 * fy * (1 - fy);
  const a = h2(ix, iy), b = h2(ix + 1, iy), c = h2(ix, iy + 1), d = h2(ix + 1, iy + 1);
  return [a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy, dux * (b - a + (a - b - c + d) * uy), duy * (c - a + (a - b - c + d) * ux)];
}

export const swellBuildAt = (t) => lerp(0.80, 1.12, smooth(0, 10, t)) * (1 + 0.07 * Math.sin(t * 0.42));

export function seaStateFor(weather) {
  const cover = weather?.cover ?? 0, rain = weather?.rain ?? 0, wind = weather?.wind ?? [2.5, 1.5];
  return lerp(0.92, 1.48, clamp(cover * 0.55 + rain * 0.14 + Math.hypot(wind[0], wind[1]) * 0.05, 0, 1));
}

// Exact JS twin of GLSL waves(): returns [dh/dx, dh/dz, height] at world (east, north).
export function sampleOcean(px, pz, fp, t, ss = 1, build = 1) {
  const f2 = fp * fp;
  const nw1 = n2g(px * 0.14 + t * 0.05, pz * 0.14 - t * 0.04);
  const nw2 = n2g(px * 0.52 - t * 0.12 + nw1[1] * 0.6, pz * 0.52 + t * 0.09 + nw1[2] * 0.6);
  const gust = lerp(0.30, 1.55, smooth(0.18, 0.88, nw2[0]));
  const calm = lerp(0.48, 1.32, nw1[0]);
  let qx = px, qz = pz, gx = 0, gz = 0, h = 0;
  for (let i = 0; i < 6; i++) {
    const [dx, dz, k, amp, spd, ph0] = WAVE_TRAINS[i];
    const isShort = i >= 3;
    // Along-crest group envelope: crests swell, curve, fade after ~2-3 wavelengths and restart.
    const across = -dz * px + dx * pz;
    const grp = 0.38 + 0.62 * Math.sin(across * k * 0.28 + nw1[0] * 5.2 + i * 2.1);
    const patch = (isShort ? gust : calm) * grp;
    const ai = amp * build * patch * (isShort ? ss : 1) / (1 + (isShort ? 0.62 : 0.50) * k * k * f2);
    const warp = isShort ? (nw2[0] - 0.5) * 4.4 + (nw1[0] - 0.5) * 2.4 : (nw1[0] - 0.5) * 2.8;
    const ph = (qx * dx + qz * dz) * k - t * spd + ph0 + warp;
    const c = Math.cos(ph), e = Math.exp(Math.sin(ph) - 1);
    h += ai * (e - 0.46);
    gx += dx * (ai * k * e * c);
    gz += dz * (ai * k * e * c);
    if (i < 2) { qx -= dx * (c * ai * 0.85); qz -= dz * (c * ai * 0.85); }
  }
  // Fine non-periodic isotropic capillary ripples near the lens, strictly band-limited with distance.
  const r1 = n2g(px * 2.3 + t * 0.85 + nw2[0] * 1.6, pz * 2.3 - t * 0.62 + nw1[0] * 1.1);
  const r2 = n2g((px * 0.72 + pz * 0.69) * 5.8 - t * 1.45, (-px * 0.69 + pz * 0.72) * 5.8 + t * 1.15);
  const aa1 = ss * build * gust * 0.125 / (1 + 4.8 * f2);
  const aa2 = ss * build * gust * 0.095 / (1 + 30 * f2);
  gx += r1[1] * aa1 + (r2[1] * 0.72 - r2[2] * 0.69) * aa2;
  gz += r1[2] * aa1 + (r2[1] * 0.69 + r2[2] * 0.72) * aa2;
  h += (r1[0] - 0.5) * aa1 * 0.18 + (r2[0] - 0.5) * aa2 * 0.08;
  return [gx, gz, h];
}

// Highest wave surface within 0.5 m of the wisp and along the line toward the viewer.
export function wispCrestHeight(view, east, north, t, weather, build) {
  const ss = seaStateFor(weather), [s, c] = trig(view);
  let peak = -1e9;
  const offsets = [[0, 0], [0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5], [-s * 0.5, -c * 0.5], [-s * 1.2, -c * 1.2]];
  for (const [de, dn] of offsets) peak = Math.max(peak, sampleOcean(east + de, north + dn, 0.04, t, ss, build)[2]);
  return peak;
}

export function createProgressClock(startMs = 0, stages = DEFAULT_STAGES, lamps = DEFAULT_LAMPS, drift = DEFAULT_DRIFT) {
  const names = Object.keys(stages);
  let stage = null, fromP = 0.04, targetP = 0.04, driftTo = 0.085, driftSec = drift.start ?? 6, at = startMs;
  const reached = new Array(lamps.length).fill(-1);
  const progressAt = (now) => {
    const dt = Math.max(0, (now - at) * 0.001), base = fromP + (targetP - fromP) * smooth(0, HOP, dt);
    return dt <= HOP || driftTo <= targetP ? base : targetP + (driftTo - targetP) * (1 - Math.exp(-(dt - HOP) / Math.max(0.8, driftSec * 0.48)));
  };
  const mark = (name, now) => {
    const next = stages[name];
    if (next == null || next <= targetP) return [];
    fromP = Math.max(progressAt(now), fromP); targetP = next; stage = name; at = now;
    const k = names.indexOf(name), nxt = k >= 0 && k + 1 < names.length ? stages[names[k + 1]] : next + 0.1;
    driftTo = k >= 0 ? next + (nxt - next) * 0.85 : Math.min(1.06, next + 0.06);
    driftSec = drift[name] ?? 9;
    const lit = [];
    for (let i = 0; i < lamps.length; i++) if (reached[i] < 0 && stages[lamps[i]] <= next + 1e-6) { reached[i] = now; lit.push(i); }
    return lit;
  };
  const dipAt = (now) => {
    let best = 0;
    for (let i = 0; i < reached.length; i++) {
      const dt = reached[i] < 0 ? -1 : (now - reached[i]) * 0.001;
      if (dt > 0 && dt <= 1) { const u = dt / 0.65; best = Math.max(best, u * Math.exp(1 - u * 2.8) * 2.8 * (1 - smooth(0.6, 1, dt))); }
    }
    return clamp(best, 0, 1);
  };
  return { mark, progressAt, dipAt, milestoneTimes: () => reached, stage: () => stage };
}

export const wispDepthAt = (p) => 40 * Math.pow(5.6 / 40, clamp(p, 0, 1.08));
export function wispLocalAt(p, t, dip = 0) {
  const cp = clamp(p, 0, 1.08), z = wispDepthAt(cp), hv = 0.28 + 0.04 * Math.sin(t * 1.15);
  return [(Math.sin(cp * Math.PI * 1.45 - 0.55) * 0.072 + Math.sin(t * 0.52) * 0.015) * z, lerp(hv, 0.16, dip), z];
}
export function localToWorld(v, [x, y, z]) { const [s, c] = trig(v); return [c * x + s * z, y, -s * x + c * z]; }

// World wisp position riding >= 0.16 m above the highest local crest & sightline water.
export function wispWorldAt(view, p, t, dip = 0, weather = null) {
  const loc = wispLocalAt(p, t, dip), world = localToWorld(view, loc);
  const crest = wispCrestHeight(view, world[0], world[2], t, weather, swellBuildAt(t));
  return [world[0], crest + loc[1], world[2]];
}

export function projectWorld(v, [e, y, n], asp) {
  const [s, c, sp, cp] = trig(v), r = c * e - s * n, f = s * e + c * n, dy = y - WISP_CAM_H, d = f * cp + dy * sp;
  return d < 0.2 ? null : [0.5 + (r * LENS) / (d * Math.max(asp, 0.1)), 0.5 - ((dy * cp - f * sp) * LENS) / d, clamp(0.0085 + 0.036 / Math.max(d, 3), 0.0085, 0.015)];
}
export const projectLocal = (v, loc, asp) => projectWorld(v, localToWorld(v, loc), asp);
export function screenToSeaWorld(v, [u, vy], asp, y = 0.25) {
  const [s, c, sp, cp] = trig(v), sx = (u - 0.5) * Math.max(asp, 0.1), sy = 0.5 - vy;
  const t = (WISP_CAM_H - y) / Math.max(-(sp * LENS + cp * sy), 0.04), lx = sx * t, lz = Math.min((cp * LENS - sp * sy) * t, 45);
  return [c * lx + s * lz, y, -s * lx + c * lz];
}

export const VERTEX_SHADER = `#version 300 es
in vec2 corner;
void main() { gl_Position = vec4(corner, 0.0, 1.0); }`;

export function fragmentShader(toneGlsl) {
  const f4 = (n) => Number(n).toFixed(4);
  const wv = WAVE_TRAINS.map(([dx, dz, k, a]) => `vec4(${f4(dx)},${f4(dz)},${f4(k)},${f4(a)})`).join(",");
  const wp = WAVE_TRAINS.map(([, , , , s, p]) => `vec2(${f4(s)},${f4(p)})`).join(",");
  return `#version 300 es
precision highp float;
uniform sampler2D uTableA, uTableB;
uniform float uReveal;
uniform vec2 uRes, uTarget;
uniform vec4 uCam, uEnv, uMoon, uW, uWisp;
uniform vec4 uRings[5];
uniform vec3 uSun, uWS;
uniform vec3 uC[4];
out vec4 fragColor;
const float TAU = 6.2831853, HPI = 1.5707963, CH = ${WISP_CAM_H.toFixed(2)};
const vec3 GOLD = vec3(1.0, 0.80, 0.46);
const vec4 WV[6] = vec4[6](${wv});
const vec2 WP[6] = vec2[6](${wp});
${toneGlsl}
float spow(float x, float p) { return pow(max(x, 1e-4), p); }
float h2(vec2 p) { p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
vec3 n2g(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f), du = 6.0 * f * (1.0 - f);
  float a = h2(i), b = h2(i + vec2(1.0, 0.0)), c = h2(i + vec2(0.0, 1.0)), d = h2(i + vec2(1.0, 1.0));
  return vec3(a + (b - a) * u.x + (c - a) * u.y + (a - b - c + d) * u.x * u.y, du.x * (b - a + (a - b - c + d) * u.y), du.y * (c - a + (a - b - c + d) * u.x));
}
vec3 tbl(sampler2D t, vec3 d, float r0) { return texture(t, vec2(fract(atan(d.x, d.z) / TAU), (r0 + 0.5 + sqrt(min(abs(asin(clamp(d.y, -1.0, 1.0))), HPI) / HPI) * ${HALF - 1}.0) / ${HALF * 2}.0)).rgb; }
vec3 lut(vec3 d, float r0) { vec3 b = tbl(uTableB, d, r0); return uEnv.y >= 0.999 ? b : mix(tbl(uTableA, d, r0), b, uEnv.y); }
vec3 enc(vec3 c) { c = clamp(c, 0.0, 1.0); return mix(1.055 * pow(max(c, vec3(1e-6)), vec3(1.0 / 2.4)) - 0.055, c * 12.92, step(c, vec3(0.0031308))); }
vec3 waves(vec2 p, float fp, float t, float ss, float build) {
  float f2 = fp * fp;
  vec3 nw1 = n2g(p * 0.14 + vec2(t * 0.05, -t * 0.04));
  vec3 nw2 = n2g(p * 0.52 + vec2(-t * 0.12, t * 0.09) + nw1.yz * 0.6);
  float gust = mix(0.30, 1.55, smoothstep(0.18, 0.88, nw2.x)), calm = mix(0.48, 1.32, nw1.x);
  vec2 q = p, g = vec2(0.0); float h = 0.0;
  for (int i = 0; i < 6; i++) {
    vec2 d = WV[i].xy; float k = WV[i].z; bool sh = i >= 3;
    float grp = 0.38 + 0.62 * sin(dot(p, vec2(-d.y, d.x)) * k * 0.28 + nw1.x * 5.2 + float(i) * 2.1);
    float ai = WV[i].w * build * grp * (sh ? gust * ss : calm) / (1.0 + (sh ? 0.62 : 0.50) * k * k * f2);
    float warp = sh ? (nw2.x - 0.5) * 4.4 + (nw1.x - 0.5) * 2.4 : (nw1.x - 0.5) * 2.8;
    float ph = dot(q, d) * k - t * WP[i].x + WP[i].y + warp, c = cos(ph), e = exp(sin(ph) - 1.0);
    h += ai * (e - 0.46); g += d * (ai * k * e * c);
    if (i < 2) q -= d * (c * ai * 0.85);
  }
  vec3 r1 = n2g(p * 2.3 + vec2(t * 0.85 + nw2.x * 1.6, -t * 0.62 + nw1.x * 1.1));
  vec3 r2 = n2g(mat2(0.72, -0.69, 0.69, 0.72) * p * 5.8 + vec2(-t * 1.45, t * 1.15));
  float aa1 = ss * build * gust * 0.125 / (1.0 + 4.8 * f2), aa2 = ss * build * gust * 0.095 / (1.0 + 30.0 * f2);
  g += r1.yz * aa1 + (mat2(0.72, 0.69, -0.69, 0.72) * r2.yz) * aa2;
  h += (r1.x - 0.5) * aa1 * 0.18 + (r2.x - 0.5) * aa2 * 0.08;
  return vec3(g, h);
}
vec3 wispGlow(vec2 uv, float asp, float t, float wake) {
  float vis = 1.0 - smoothstep(0.45, 0.92, uReveal);
  if (vis <= 0.005 || uWS.z <= 0.0005) return vec3(0.0);
  vec2 dv = (uv - uWS.xy) * vec2(asp, 1.0); float sc = uWS.z, r2 = dot(dv, dv) / (sc * sc), r = sqrt(r2);
  if (r >= 4.0) return vec3(0.0);
  float nt = uW.w, ang = atan(dv.y, dv.x + 1e-6) + t * 0.16;
  float gl = spow(abs(cos(ang * 2.0)), 88.0) * exp(-r * 2.8) * smoothstep(2.0, 0.0, r);
  float hl = (1.0 / (1.0 + r2 * 18.0) - 1.0 / 289.0) * smoothstep(4.0, 0.0, r);
  vec3 hc = mix(GOLD, vec3(1.0), 0.72);
  return (hc * exp(-r2 * 34.0) * mix(2.2, 2.9, nt) + GOLD * hl * mix(0.26, 0.44, nt) + hc * gl * mix(0.18, 0.62, nt)) * (0.96 + 0.04 * sin(t * 2.1)) * (1.0 + uWisp.w * 0.45) * wake * vis;
}
void main() {
  vec2 uv = vec2(gl_FragCoord.x / uRes.x, 1.0 - gl_FragCoord.y / uRes.y);
  float asp = uRes.x / max(uRes.y, 1.0), t = uEnv.x, edge = 1.0 / (${LENS.toFixed(1)} * max(uRes.y, 1.0));
  vec2 scr = (vec2(uv.x, 1.0 - uv.y) - 0.5) * vec2(asp, 1.0);
  vec3 hd = vec3(sin(uCam.x), 0.0, cos(uCam.x)), rt = vec3(hd.z, 0.0, -hd.x), fw = hd * cos(uCam.y) + vec3(0.0, sin(uCam.y), 0.0);
  vec3 ray = normalize(fw * ${LENS.toFixed(1)} + rt * scr.x + cross(fw, rt) * scr.y), sc = vec3(0.0);
  float ab = clamp(gl_FragCoord.y - (1.0 - uCam.z) * uRes.y + 0.5, 0.0, 1.0);
  float awake = smoothstep(0.0, 10.0, t), swellBuild = mix(0.80, 1.12, awake) * (1.0 + 0.07 * sin(t * 0.42)), lightBuild = mix(0.76, 1.24, awake);
  float skyA = uReveal > 0.0005 ? (1.0 - smoothstep(0.02, 0.48, uReveal)) : 1.0, seaA = 1.0;
  if (ab > 0.001) {
    vec3 sky = lut(ray, 0.0); float dS = length(ray - uSun);
    sky += uC[1] * exp(-dS * 90.0);
    sky = mix(sky, uC[0], (1.0 - smoothstep(0.006 - edge, 0.006 + edge, dS)) * step(1e-6, dot(uC[0], uC[0])));
    sc += sky * ab;
  }
  if (ab < 0.999) {
    float ny = max(-ray.y, 0.0015), dist = CH / ny, fp = dist / (${LENS.toFixed(1)} * max(uRes.y, 1.0) * ny);
    vec2 seaP = ray.xz * dist;
    vec3 w = waves(seaP, fp, t, mix(0.92, 1.48, clamp(uW.x * 0.55 + uW.y * 0.14 + uW.z * 0.05, 0.0, 1.0)), swellBuild);
    vec2 gr = w.xy; float wH = w.z;
    float rRim = 0.0, aaR = 1.0 / (1.0 + 1.4 * fp * fp), rW = clamp(0.11 + 0.014 * dist, 0.12, 0.48), rM = 1.0 - smoothstep(0.05, 0.55, uReveal);
    for (int i = 0; i < 5; i++) {
      float ag = uRings[i].z;
      if (ag >= 0.0) {
        vec2 dp = seaP - uRings[i].xy; float d = length(dp), drN = (d - (0.20 + ag * 2.3)) / rW;
        if (abs(drN) < 2.5) {
          float fd = exp(-ag * 0.52) * smoothstep(0.0, 0.12, ag) * smoothstep(4.5 + 0.25 * dist, 1.2, d) * aaR, wv = sin(drN * 5.2);
          gr += (dp / max(d, 0.02)) * (-wv * exp(-drN * drN * 1.4) * fd * 0.25);
          rRim += exp(-drN * drN * 7.0) * max(0.0, -wv) * fd;
        }
      }
    }
    float hf = smoothstep(0.0015, 0.022, ny);
    vec3 N = normalize(vec3(-gr.x * hf, 1.0, -gr.y * hf)), R = reflect(ray, N); R.y = max(R.y, 0.0025);
    float fr = (0.02 + 0.98 * spow(1.0 - clamp(dot(N, -ray), 0.0, 1.0), 5.0)) * 0.62;
    vec3 wt = uC[3] + vec3(0.004, 0.024, 0.026) * max(0.0, wH + 0.06) * (1.0 - uW.x * 0.72) * (1.0 - uW.w) * max(uSun.y, 0.0);
    vec3 sea = mix(lut(ray, ${HALF}.0), mix(wt, lut(normalize(R), 0.0), fr), smoothstep(0.0015, 0.032, ny));
    float sg = (1.0 - uEnv.w) * (1.0 - uW.w) * smoothstep(-0.02, 0.03, uSun.y), nhS = max(dot(N, normalize(uSun - ray)), 0.0);
    if (sg > 0.005) sea += uC[2] * (spow(nhS, 420.0) * 2.5 + spow(nhS, 90.0) * 0.10) * sg * hf;
    if (uMoon.w > 0.01) { float nh = max(dot(N, normalize(uMoon.xyz - ray)), 0.0); sea += vec3(0.74, 0.88, 1.06) * (spow(nh, 420.0) * 1.35 + spow(nh, 110.0) * 0.055) * uMoon.w * hf; }
    vec3 Lv = uWisp.xyz - vec3(seaP.x, wH, seaP.y); float Ld = length(Lv), nhW = max(dot(N, normalize(Lv / max(Ld, 0.02) - ray)), 0.0);
    float wP = mix(0.95, 1.30, uW.w) * lightBuild * (1.0 + uWisp.w * 0.42) * (1.0 - smoothstep(0.15, 0.65, uReveal));
    float keel = exp(-Ld * Ld * 3.6) * (0.28 + 0.72 * spow(nhW, 18.0)) * 0.36;
    sea += GOLD * ((spow(nhW, 420.0) * 3.1 + spow(nhW, 115.0) * 0.14) / (1.0 + Ld * 0.30 + Ld * Ld * 0.028) + keel) * wP * hf;
    if (rRim > 0.001) sea += mix(lut(normalize(vec3(ray.x, 0.04, ray.z)), 0.0), GOLD, 0.60) * rRim * mix(0.06, 0.10, uW.w) * rM;
    if (uReveal > 0.0005) {
      vec2 anc = mix(uWS.xy, uTarget, smoothstep(0.0, 0.38, uReveal)), dv = uv - anc;
      float pr = smoothstep(0.0, 0.92, uReveal);
      vec2 sheet = vec2(dv.x * asp * 0.44, dv.y > 0.0 ? dv.y * 0.56 : dv.y * 1.35);
      float sc1 = sin(seaP.x * 1.05 + seaP.y * 0.65 + t * 1.3) + 0.55 * sin(seaP.x * 2.7 - seaP.y * 1.9 - t * 1.8) + 0.28 * sin(seaP.x * 6.2 + seaP.y * 4.8 + t * 2.5);
      float od = length(sheet) - (sc1 * 0.020 + wH * 0.055) * smoothstep(0.0, 0.14, uReveal);
      float wet = 0.055 + 0.030 * pr, fr = mix(-wet * 1.15, max(asp, 1.0) * 0.68 + 0.78, spow(pr, 1.18));
      float horJoin = smoothstep(0.012, 0.085, ny);
      seaA = mix(min(smoothstep(fr, fr + wet, od) * (1.0 - smoothstep(0.84, 0.98, uReveal)), skyA), smoothstep(fr, fr + wet, od) * (1.0 - smoothstep(0.84, 0.98, uReveal)), horJoin);
      float laceN = 0.5 + 0.35 * sin(seaP.x * 3.9 + seaP.y * 2.7 + 0.6) + 0.32 * sin(seaP.x * 9.3 - seaP.y * 7.1 + t * 0.9) + 0.22 * sin(seaP.x * 19.0 + seaP.y * 14.5);
      float dL = (od - fr - 0.007) / 0.0065, lace = smoothstep(0.58, 0.96, laceN) * exp(-dL * dL);
      float edgeVis = horJoin * smoothstep(0.03, 0.14, uReveal) * (1.0 - smoothstep(0.75, 0.95, uReveal));
      sea += (uC[2] * spow(nhS, 6.0) * sg * 0.75 + GOLD * spow(nhW, 10.0) / (1.0 + Ld * 0.22) * mix(0.45, 0.95, uW.w) + lut(normalize(vec3(ray.x, 0.05, ray.z)), 0.0) * 0.22 * (1.0 - uW.w * 0.6)) * lace * edgeVis;
    }
    sc += sea * (1.0 - ab);
  }
  vec3 wHdr = wispGlow(uv, asp, t, mix(0.88, 1.12, awake));
  float vA = mix(seaA, skyA, ab);
  vec3 full = enc(tone_curve(sc + wHdr, uEnv.z));
  float dith = (h2(gl_FragCoord.xy) - h2(gl_FragCoord.xy + 71.3)) / 255.0;
  if (uReveal <= 0.0005) fragColor = vec4(clamp(full + dith, 0.0, 1.0), 1.0);
  else {
    vec3 ws = enc(tone_curve(wHdr, uEnv.z));
    float wA = clamp(max(ws.r, max(ws.g, ws.b)), 0.0, 1.0), oA = clamp(vA + wA * (1.0 - vA), 0.0, 1.0);
    fragColor = vec4(clamp(full * vA + ws * (1.0 - vA) + dith * oA, vec3(0.0), vec3(oA)), oA);
  }
}`;
}

export const packTable = (t) => ({
  half: t.half, sun: t.sun, moon: t.moon, moonClear: t.moonClear, adapt: t.adapt, hidden: t.hidden, cover: t.cover, night: t.night,
  c: [t.disc, t.glow, t.direct ?? t.glow, t.waterBody ?? [0.01, 0.02, 0.03]],
});

export function createScenePainter(canvas, toneGlsl) {
  const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: "low-power" });
  if (!gl) return null;
  const compile = (type, src) => {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERTEX_SHADER));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fragmentShader(toneGlsl)));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const cLoc = gl.getAttribLocation(prog, "corner");
  gl.enableVertexAttribArray(cLoc); gl.vertexAttribPointer(cLoc, 2, gl.FLOAT, false, 0, 0);
  const locs = new Map(), loc = (n) => (locs.has(n) ? locs.get(n) : locs.set(n, gl.getUniformLocation(prog, n)).get(n));
  const tex = [0, 1].map((u) => {
    const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, t);
    for (const [p, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, p, v);
    return t;
  });
  gl.uniform1i(loc("uTableA"), 0); gl.uniform1i(loc("uTableB"), 1);
  const shown = [null, null], cBuf = new Float32Array(12), rings = new Float32Array(20);
  const upload = (slot, raw) => {
    const t = raw.c ? raw : packTable(raw);
    gl.activeTexture(gl.TEXTURE0 + slot); gl.bindTexture(gl.TEXTURE_2D, tex[slot]);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, TABLE_W, HALF * 2, 0, gl.RGBA, gl.HALF_FLOAT, t.half);
    shown[slot] = t;
  };
  return {
    set(t, fade = false) { if (!fade || !shown[0]) upload(0, t); upload(1, t); },
    settle() { if (shown[1] && shown[1] !== shown[0]) upload(0, shown[1]); },
    draw(view, width, height, blend = 1, st = null) {
      const a = shown[0] ?? shown[1], b = shown[1] ?? shown[0];
      if (!a || !b) return;
      if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
      const mixK = (k) => lerp(a[k] ?? 0, b[k] ?? 0, blend);
      const m = b.moon ?? [0, -1, 0], w = st?.weather, wind = w?.wind ?? [2.5, 1.5];
      const wp = st?.wispPos ?? [0, 0.36, 30], ws = st?.wispScreen ?? [0.5, 0.45, 0], wT = st?.wispTarget ?? ws;
      gl.viewport(0, 0, width, height);
      gl.uniform1f(loc("uReveal"), st?.reveal ?? 0);
      gl.uniform2f(loc("uRes"), width, height);
      gl.uniform4f(loc("uCam"), view.azimuth, view.pitch, horizonAt(view), 0);
      gl.uniform4f(loc("uEnv"), st?.time ?? 0, blend, mixK("adapt"), mixK("hidden"));
      gl.uniform3fv(loc("uSun"), b.sun);
      gl.uniform4f(loc("uMoon"), m[0], m[1], m[2], mixK("moonClear"));
      gl.uniform4f(loc("uW"), mixK("cover"), w?.rain ?? 0, Math.hypot(wind[0], wind[1]), mixK("night"));
      for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) cBuf[i * 3 + j] = lerp(a.c[i][j], b.c[i][j], blend);
      gl.uniform3fv(loc("uC[0]"), cBuf);
      gl.uniform4f(loc("uWisp"), wp[0], wp[1], wp[2], st?.wispDip ?? 0);
      gl.uniform3f(loc("uWS"), ws[0], ws[1], ws[2]);
      gl.uniform2f(loc("uTarget"), wT[0], wT[1]);
      rings.fill(-1);
      if (st?.rings) for (let i = 0; i < 5; i++) if (st.rings[i]) rings.set([st.rings[i][0], st.rings[i][1], st.rings[i][2], 0], i * 4);
      gl.uniform4fv(loc("uRings[0]"), rings);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose() { gl.getExtension("WEBGL_lose_context")?.loseContext(); },
  };
}

export function createSceneLoop({ painter, startAt, reduced = false, raf, cancelRaf, now, view, weather = null, width = 1440, height = 900, stages = DEFAULT_STAGES, lamps = DEFAULT_LAMPS, drift = DEFAULT_DRIFT }) {
  const clock = createProgressClock(startAt, stages, lamps, drift), ringWorld = new Array(lamps.length).fill(null);
  let curView = { azimuth: view.azimuth, pitch: view.pitch }, curWeather = weather;
  let w = width, h = height, progress = 0.04, frameId = 0, lastDraw = -1e9, force = true, fadeFrom = -1, tween = null, leaveState = null, alive = true;
  const aspect = () => w / Math.max(1, h);
  const blendAt = (t) => (fadeFrom < 0 ? 1 : t - fadeFrom >= 1000 ? ((fadeFrom = -1), painter.settle(), 1) : ease((t - fadeFrom) / 1000));
  const frameAt = (t, calm = false) => {
    const asp = aspect(), el = calm ? 0 : reduced ? STILL_TIME : Math.max(0, (t - startAt) * 0.001);
    const p = calm ? 0.04 : reduced ? progress : clock.progressAt(t), dip = calm || reduced ? 0 : clock.dipAt(t);
    let wispPos = wispWorldAt(curView, p, el, dip, curWeather), wispScreen = projectWorld(curView, wispPos, asp) ?? [0.5, 0.45, 0.011];
    let wispTarget = [wispScreen[0], wispScreen[1]], reveal = 0;
    if (leaveState && !calm && !reduced) {
      reveal = clamp((t - leaveState.start) / (REVEAL_SECONDS * 1000), 0, 1);
      const g = ease(clamp(reveal / 0.54, 0, 1)), [u0, v0, s0] = leaveState.fromScreen, [ut, vt] = leaveState.target;
      wispScreen = [lerp(u0, ut, g), lerp(v0, vt, g) - Math.sin(g * Math.PI) * 0.014, lerp(s0, 0.0135, g)];
      wispTarget = [ut, vt];
      wispPos = leaveState.fromWorld.map((v0w, j) => lerp(v0w, leaveState.targetWorld[j], g));
    }
    const times = clock.milestoneTimes(), rings = new Array(lamps.length).fill(null);
    if (!calm && !reduced) for (let i = 0; i < lamps.length; i++) if (times[i] >= 0 && ringWorld[i]) rings[i] = [ringWorld[i][0], ringWorld[i][1], Math.max(0, (t - times[i]) * 0.001)];
    return { time: el, reveal, weather: curWeather, wispPos, wispScreen, wispTarget, wispDip: dip, rings };
  };
  const draw = (t = now(), calm = false) => { if (alive) { painter.draw(curView, w, h, calm ? 1 : blendAt(t), frameAt(t, calm)); lastDraw = t; force = false; } };
  const schedule = () => { if (alive && !reduced && !frameId) frameId = raf(tick); };
  const tick = () => {
    frameId = 0;
    if (!alive) return;
    const t = now();
    if (tween) {
      const u = Math.min(1, (t - tween.start) / (tween.seconds * 1000)), k = ease(u);
      curView = { azimuth: lerp(tween.from.azimuth, tween.to.azimuth, k), pitch: lerp(tween.from.pitch, tween.to.pitch, k) };
      if (u >= 1) tween = null;
    }
    if (force || t - lastDraw >= FRAME_MS) draw(t);
    if (!reduced) schedule();
  };
  return {
    setTable(table, fade, nextW, t = now()) { curWeather = nextW; painter.set(table, fade && !reduced); if (fade && !reduced) fadeFrom = t; force = true; if (!fade || reduced) draw(t); schedule(); },
    milestone(name, at = now()) {
      const lit = clock.mark(name, at), nextP = stages[name] ?? progress, changed = nextP > progress;
      if (changed) progress = nextP;
      const el = reduced ? STILL_TIME : Math.max(0, (at - startAt) * 0.001);
      for (const idx of lit) { const pos = localToWorld(curView, wispLocalAt(stages[lamps[idx]] ?? progress, el, 0)); ringWorld[idx] = [pos[0], pos[2]]; }
      if (reduced) { if (changed) draw(at); } else if (lit.length) { force = true; schedule(); }
    },
    setView(next, seconds, at = now()) {
      if (Math.abs(next.pitch - curView.pitch) < 1e-4 && Math.abs(next.azimuth - curView.azimuth) < 1e-4) return;
      if (reduced || seconds <= 0) { curView = { azimuth: next.azimuth, pitch: next.pitch }; tween = null; draw(at); return; }
      tween = { from: { ...curView }, to: { azimuth: next.azimuth, pitch: next.pitch }, start: at, seconds };
      force = true; schedule();
    },
    resize(nw, nh, at = now()) { w = nw; h = nh; force = true; draw(at); },
    leave(target, at = now()) {
      if (reduced) return;
      const cur = frameAt(at);
      leaveState = { start: at, fromScreen: cur.wispScreen, fromWorld: cur.wispPos, target, targetWorld: screenToSeaWorld(curView, target, aspect(), 0.25) };
      force = true; draw(at); schedule();
    },
    stop() { if (!alive) return; alive = false; if (frameId) { cancelRaf(frameId); frameId = 0; } painter.dispose(); },
  };
}
