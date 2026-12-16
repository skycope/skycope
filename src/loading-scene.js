// Living loading veil scene: real Cape sky over a trochoidal Atlantic swell,
// the approaching wisp with physical wave reflections and milestone wave-rings,
// and a premultiplied-alpha tide-aperture reveal into the live world.
// All motion is a closed-form function of wall time (stall-proof).
import { DRIFT, HALF, LAMPS, STAGES, TABLE_W, driftAfter, horizonAt } from "./loading-sky.js";

export const LENS = 0.9;
export const WISP_CAM_H = 2.15;
export const REVEAL_SECONDS = 1.55;
export const FRAME_MS = 30; // <= 30 fps without 60/120 Hz vblank drop to 20 fps

const HOP = 0.55;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export function createProgressClock(startMs = 0) {
  let stage = null, fromP = 0.04, targetP = 0.04, driftTo = 0.085, driftSec = DRIFT.start, at = startMs;
  const reached = new Array(LAMPS.length).fill(-1);
  const progressAt = (now) => {
    const dt = Math.max(0, (now - at) * 0.001);
    const base = fromP + (targetP - fromP) * smooth(0, HOP, dt);
    return dt <= HOP || driftTo <= targetP ? base : targetP + (driftTo - targetP) * (1 - Math.exp(-(dt - HOP) / Math.max(0.8, driftSec * 0.48)));
  };
  const mark = (name, now) => {
    const next = STAGES[name];
    if (next == null || next <= targetP) return [];
    fromP = Math.max(progressAt(now), fromP); targetP = next; stage = name; at = now;
    const d = driftAfter(name);
    driftTo = d ? d.to : Math.min(1.06, next + 0.06);
    driftSec = d ? d.seconds : DRIFT.ready;
    const lit = [];
    for (let i = 0; i < LAMPS.length; i++) if (reached[i] < 0 && STAGES[LAMPS[i]] <= next + 1e-6) { reached[i] = now; lit.push(i); }
    return lit;
  };
  const dipAt = (now) => {
    let best = 0;
    for (let i = 0; i < reached.length; i++) {
      const dt = reached[i] < 0 ? -1 : (now - reached[i]) * 0.001;
      if (dt > 0 && dt <= 1.15) {
        const u = dt / 0.72;
        best = Math.max(best, u * Math.exp(1 - u * 2.8) * 2.8 * (1 - smooth(0.68, 1.15, dt)));
      }
    }
    return clamp(best, 0, 1);
  };
  return { mark, progressAt, dipAt, milestoneTimes: () => reached, stage: () => stage };
}

export const wispDepthAt = (p) => 40 * Math.pow(5.6 / 40, clamp(p, 0, 1.08));

export function wispLocalAt(progress, time, dip = 0) {
  const p = clamp(progress, 0, 1.08), z = wispDepthAt(p), hover = 0.38 + 0.055 * Math.sin(time * 1.15);
  return [(Math.sin(p * Math.PI * 1.45 - 0.55) * 0.072 + Math.sin(time * 0.52) * 0.016) * z, hover - dip * (hover - 0.08), z];
}

export function localToWorld(v, [x, y, z]) {
  const s = Math.sin(v.azimuth), c = Math.cos(v.azimuth);
  return [c * x + s * z, y, -s * x + c * z];
}

export function projectWorld(v, [e, y, n], aspect) {
  const s = Math.sin(v.azimuth), c = Math.cos(v.azimuth), cp = Math.cos(v.pitch), sp = Math.sin(v.pitch);
  const r = c * e - s * n, f = s * e + c * n, dy = y - WISP_CAM_H, d = f * cp + dy * sp;
  if (d < 0.2) return null;
  return [0.5 + (r * LENS) / (d * Math.max(aspect, 0.1)), 0.5 - ((dy * cp - f * sp) * LENS) / d, clamp(0.011 + 0.056 / Math.max(d, 3), 0.011, 0.021)];
}

export const projectLocal = (v, loc, aspect) => projectWorld(v, localToWorld(v, loc), aspect);

export function screenToSeaWorld(v, [u, vy], aspect, y = 0.25) {
  const s = Math.sin(v.azimuth), c = Math.cos(v.azimuth), cp = Math.cos(v.pitch), sp = Math.sin(v.pitch);
  const sx = (u - 0.5) * Math.max(aspect, 0.1), sy = 0.5 - vy;
  const t = (WISP_CAM_H - y) / Math.max(-(sp * LENS + cp * sy), 0.04);
  const lx = sx * t, lz = Math.min((cp * LENS - sp * sy) * t, 45);
  return [c * lx + s * lz, y, -s * lx + c * lz];
}

export const VERTEX_SHADER = `#version 300 es
in vec2 corner;
void main() { gl_Position = vec4(corner, 0.0, 1.0); }`;

export function fragmentShader(toneGlsl) {
  return `#version 300 es
precision highp float;
uniform sampler2D uTableA, uTableB;
uniform float uReveal;
uniform vec2 uRes, uWind;
uniform vec4 uCam, uEnv, uMoon, uW, uWisp, uTrack;
uniform vec4 uRings[5];
uniform vec3 uSun, uDisc, uGlow, uDir, uBody, uSkyH, uWS;
uniform vec3 uWakes[5];
out vec4 fragColor;
const float TAU = 6.2831853, HPI = 1.5707963, CH = ${WISP_CAM_H.toFixed(2)};
const vec3 GOLD = vec3(1.0, 0.80, 0.46);
const vec4 WV[6] = vec4[6](vec4(0.32,0.947,0.34,0.155),vec4(-0.51,0.86,0.54,0.105),vec4(0.78,0.626,0.91,0.064),vec4(-0.85,0.527,1.66,0.034),vec4(0.24,-0.971,3.05,0.017),vec4(-0.62,-0.785,5.6,0.008));
const vec3 WP[6] = vec3[6](vec3(0.96,0.0,1.1),vec3(1.24,1.3,1.0),vec3(1.62,2.7,0.85),vec3(2.18,4.1,0.0),vec3(2.95,0.8,0.0),vec3(3.95,5.2,0.0));
${toneGlsl}
float spow(float x, float p) { return pow(max(x, 1e-4), p); }
float h2(vec2 p) { p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), u.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), u.x), u.y); }
vec3 lk(sampler2D t, vec3 d, float r0) { return texture(t, vec2(fract(atan(d.x, d.z) / TAU), (r0 + 0.5 + sqrt(min(abs(asin(clamp(d.y, -1.0, 1.0))), HPI) / HPI) * ${HALF - 1}.0) / ${HALF * 2}.0)).rgb; }
vec3 skyD(vec3 d) { vec3 b = lk(uTableB, d, 0.0); return uEnv.y >= 0.999 ? b : mix(lk(uTableA, d, 0.0), b, uEnv.y); }
vec3 seaD(vec3 d) { vec3 b = lk(uTableB, d, ${HALF}.0); return uEnv.y >= 0.999 ? b : mix(lk(uTableA, d, ${HALF}.0), b, uEnv.y); }
vec3 enc(vec3 c) { c = clamp(c, 0.0, 1.0); return mix(1.055 * pow(max(c, vec3(1e-6)), vec3(1.0 / 2.4)) - 0.055, c * 12.92, step(c, vec3(0.0031308))); }
vec3 waves(vec2 p, float fp, float t, float ss) {
  vec2 q = p, g = vec2(0.0); float h = 0.0, f2 = fp * fp;
  for (int i = 0; i < 6; i++) {
    vec2 d = WV[i].xy; float k = WV[i].z, a = WV[i].w * (i >= 3 ? ss : 1.0) / (1.0 + (i >= 3 ? 0.58 : 0.5) * k * k * f2);
    float ph = dot(q, d) * k - t * WP[i].x + WP[i].y, c = cos(ph), e = exp(sin(ph) - 1.0);
    h += a * (e - 0.46); g += d * (a * k * e * c);
    if (WP[i].z > 0.0) q -= d * (c * a * WP[i].z);
  }
  return vec3(g, h);
}
vec3 wispGlow(vec2 uv, float asp, float t) {
  vec3 c = vec3(0.0); float nt = uW.w, wv = 1.0 - smoothstep(0.04, 0.48, uReveal);
  if (wv > 0.005) for (int i = 0; i < 5; i++) {
    vec3 ws = uWakes[i];
    if (ws.z > 0.005) {
      vec2 dw = (uv - ws.xy) * vec2(asp, 1.0); float s = 0.0062 + 0.0011 * float(i), r2 = dot(dw, dw) / (s * s);
      if (r2 < 9.0) c += (mix(GOLD, vec3(1.0, 0.96, 0.88), 0.48) * exp(-r2 * 14.0) * 0.78 + GOLD * (1.0 / (1.0 + r2 * 5.0) - 0.021) * max(0.0, 1.0 - r2 * 0.11) * 0.22) * ws.z * wv * mix(0.68, 1.15, nt);
    }
  }
  float vis = 1.0 - smoothstep(0.54, 0.96, uReveal);
  if (vis > 0.005 && uWS.z > 0.0005) {
    vec2 p0 = uWS.xy, dv = (uv - p0) * vec2(asp, 1.0), sg = (uTrack.xy - p0) * vec2(asp, 1.0);
    float sc = uWS.z, r2 = dot(dv, dv) / (sc * sc), r = sqrt(r2), sl2 = dot(sg, sg);
    if (sl2 > 1e-7) {
      float ts = clamp(dot(dv, sg) / sl2, 0.0, 1.0), wr = sc * (0.28 * (1.0 - 0.65 * ts));
      vec2 pr = dv - sg * ts;
      c += GOLD * exp(-dot(pr, pr) / max(wr * wr, 1e-7)) * spow(1.0 - ts, 1.5) * smoothstep(0.0, 0.12, ts) * mix(0.28, 0.65, nt) * vis;
    }
    if (r < 4.5) {
      float ang = atan(dv.y, dv.x + 1e-6) + t * 0.16;
      float gl = spow(abs(cos(ang * 2.0)), 72.0) * exp(-r * 2.4) * smoothstep(2.2, 0.0, r);
      float hl = (1.0 / (1.0 + r2 * 14.0) - 1.0 / 285.0) * smoothstep(4.5, 0.0, r);
      vec3 hc = mix(GOLD, vec3(1.0), 0.62);
      c += (hc * exp(-r2 * 34.0) * mix(1.35, 3.2, nt) + GOLD * exp(-r2 * 8.0) * mix(0.75, 1.35, nt) + GOLD * hl * mix(0.24, 0.56, nt) + hc * gl * mix(0.18, 0.85, nt)) * (0.94 + 0.06 * sin(t * 2.1)) * (1.0 + uWisp.w * 0.45) * vis;
    }
  }
  return c;
}
void main() {
  vec2 uv = vec2(gl_FragCoord.x / uRes.x, 1.0 - gl_FragCoord.y / uRes.y);
  float asp = uRes.x / max(uRes.y, 1.0), t = uEnv.x, edge = 1.0 / (${LENS.toFixed(1)} * max(uRes.y, 1.0)), wH = 0.0;
  vec2 scr = (vec2(uv.x, 1.0 - uv.y) - 0.5) * vec2(asp, 1.0);
  vec3 hd = vec3(sin(uCam.x), 0.0, cos(uCam.x)), rt = vec3(hd.z, 0.0, -hd.x), fw = hd * cos(uCam.y) + vec3(0.0, sin(uCam.y), 0.0);
  vec3 ray = normalize(fw * ${LENS.toFixed(1)} + rt * scr.x + cross(fw, rt) * scr.y), sc = vec3(0.0);
  float ab = clamp(gl_FragCoord.y - (1.0 - uCam.z) * uRes.y + 0.5, 0.0, 1.0);
  if (ab > 0.001) {
    vec3 sky = skyD(ray);
    if (uW.x > 0.1) {
      vec2 cp = ray.xz / (max(ray.y, 0.0) + 0.16), dr = uWind * t * 0.008;
      float cl = (vn(cp * 0.55 + dr) * 0.56 + vn(cp * 1.25 - dr * 1.4 + vec2(4.7, 2.3)) * 0.30 + vn(cp * 2.6 + dr * 2.1 + vec2(9.1, 6.4)) * 0.14) * 2.0 - 1.0;
      float am = smoothstep(0.012, 0.17, ray.y), cm = smoothstep(0.10, 0.65, uW.x);
      sky *= max(0.72, 1.0 + cl * mix(0.09, 0.15, cm) * (1.0 - uW.w * 0.35) * am);
      sky += uDir * max(cl, 0.0) * spow(max(dot(ray, uSun), 0.0), 5.0) * (1.0 - uW.w) * smoothstep(-0.08, 0.15, uSun.y) * cm * am * 0.045;
    }
    float dS = length(ray - uSun);
    sky += uGlow * exp(-dS * 90.0);
    sky = mix(sky, uDisc, (1.0 - smoothstep(0.006 - edge, 0.006 + edge, dS)) * step(1e-6, dot(uDisc, uDisc)));
    if (uMoon.w > 0.01) {
      float dM = length(ray - uMoon.xyz), rM = 0.0052, md = 1.0 - smoothstep(rM - edge, rM + edge, dM);
      if (md > 0.001) {
        vec3 mR = normalize(cross(vec3(0.0, 1.0, 0.0), uMoon.xyz) + vec3(1e-5, 0.0, 0.0)), mU = cross(uMoon.xyz, mR);
        vec2 mL = vec2(dot(ray - uMoon.xyz, mR), dot(ray - uMoon.xyz, mU)) / rM;
        vec3 mN = normalize(mR * mL.x + mU * mL.y - uMoon.xyz * sqrt(max(0.0, 1.0 - dot(mL, mL))));
        sky = mix(sky, vec3(0.95, 0.98, 1.06) * (0.04 + 1.35 * smoothstep(-0.08, 0.25, dot(mN, uSun))) * uMoon.w, md);
      }
      sky += vec3(0.06, 0.09, 0.14) * exp(-dM * 42.0) * uMoon.w;
    }
    if (uW.w > 0.35 && uW.x < 0.78 && ray.y > 0.03) {
      vec2 sp2 = ray.xz / (ray.y + 0.35) * 115.0, cl = floor(sp2); float h1 = h2(cl);
      if (h1 > 0.955) {
        float h = h2(cl + 37.1), sd = length(fract(sp2) - 0.5 - (vec2(h, h2(cl + 91.7)) - 0.5) * 0.58);
        float vs = smoothstep(0.35, 0.85, uW.w) * (1.0 - smoothstep(0.15, 0.75, uW.x)) * smoothstep(0.03, 0.22, ray.y);
        sky += mix(vec3(0.78, 0.86, 1.0), vec3(1.0, 0.92, 0.78), h) * exp(-sd * sd * 95.0) * spow((h1 - 0.955) / 0.045, 2.2) * (0.86 + 0.14 * sin(t * (1.2 + h * 2.4) + h1 * 40.0)) * vs * 0.55;
      }
    }
    sc += sky * ab;
  }
  if (ab < 0.999) {
    float ny = max(-ray.y, 0.0015), dist = CH / ny, fp = dist / (${LENS.toFixed(1)} * max(uRes.y, 1.0) * ny);
    vec2 seaP = ray.xz * dist;
    vec3 w = waves(seaP, fp, t, mix(0.78, 1.35, clamp(uW.x * 0.65 + uW.z * 0.06, 0.0, 1.0)));
    vec2 gr = w.xy; wH = w.z;
    if (uW.y > 0.05 && dist < 26.0) {
      float rs = smoothstep(0.05, 3.0, uW.y) * smoothstep(26.0, 5.0, dist) / (1.0 + 1.5 * fp);
      for (int l = 0; l < 2; l++) {
        float fl = float(l); vec2 rp = seaP * (l == 0 ? 0.95 : 1.35) + vec2(fl * 13.7, fl * 7.3), cl = floor(rp);
        vec2 dp = fract(rp) - vec2(0.22 + 0.56 * h2(cl + fl * 29.0), 0.22 + 0.56 * h2(cl + 19.3 + fl * 41.0));
        float d = length(dp), ag = fract(t * (0.72 + 0.25 * fl) + h2(cl + 53.7 + fl * 17.0)), dr = d - ag * 0.42;
        gr += (dp / max(d, 0.005)) * (sin(dr * 36.0) * exp(-dr * dr * 110.0) * (1.0 - ag) * smoothstep(0.0, 0.08, ag) * 0.16 * rs);
      }
    }
    float rc = 0.0, wp = 0.0, aaR = 1.0 / (1.0 + 1.6 * fp * fp), rm = 1.0 - smoothstep(0.10, 0.60, uReveal);
    for (int i = 0; i < 5; i++) {
      float ag = uRings[i].z;
      if (ag >= 0.0) {
        vec2 dp = seaP - uRings[i].xy; float d = length(dp), dr = d - (0.28 + ag * 3.1);
        float ev = exp(-dr * dr * 0.85) * exp(-ag * 0.26) * smoothstep(0.0, 0.14, ag) * aaR;
        gr += (dp / max(d, 0.02)) * (-sin(dr * 3.8) * ev * 0.26);
        rc += exp(-dr * dr * 2.2) * exp(-ag * 0.42) * smoothstep(0.0, 0.10, ag) * aaR;
        wp += exp(-d * d * 1.6) * (0.78 + 0.22 * sin(t * 1.8 + float(i) * 1.9)) * smoothstep(0.0, 0.4, ag) * rm;
      }
    }
    float hf = smoothstep(0.0015, 0.022, ny);
    vec3 N = normalize(vec3(-gr.x * hf, 1.0, -gr.y * hf)), R = reflect(ray, N); R.y = max(R.y, 0.0025);
    float fr = (0.02 + 0.98 * spow(1.0 - clamp(dot(N, -ray), 0.0, 1.0), 5.0)) * 0.62;
    vec3 wt = uBody + vec3(0.004, 0.024, 0.026) * max(0.0, wH + 0.06) * (1.0 - uW.x * 0.72) * (1.0 - uW.w) * max(uSun.y, 0.0);
    vec3 sea = mix(seaD(ray), mix(wt, skyD(normalize(R)), fr), smoothstep(0.0015, 0.032, ny));
    float sg = (1.0 - uEnv.w) * (1.0 - uW.w) * smoothstep(-0.02, 0.03, uSun.y);
    if (sg > 0.005) { float nh = max(dot(N, normalize(uSun - ray)), 0.0); sea += uDir * (spow(nh, 320.0) * 1.9 + spow(nh, 44.0) * 0.14) * sg * hf; }
    if (uMoon.w > 0.01) { float nh = max(dot(N, normalize(uMoon.xyz - ray)), 0.0); sea += vec3(0.75, 0.88, 1.05) * (spow(nh, 220.0) * 0.75 + spow(nh, 28.0) * 0.09) * uMoon.w * hf; }
    vec3 Lv = uWisp.xyz - vec3(seaP.x, wH, seaP.y); float Ld = length(Lv), nhW = max(dot(N, normalize(Lv / max(Ld, 0.02) - ray)), 0.0);
    float wPow = mix(1.05, 1.95, uW.w) * (1.0 + uWisp.w * 0.65) * (1.0 - smoothstep(0.18, 0.65, uReveal));
    sea += GOLD * ((spow(nhW, 130.0) * 1.45 + spow(nhW, 16.0) * 0.20) / (1.0 + Ld * 0.18 + Ld * Ld * 0.014) + exp(-Ld * Ld * 0.26) * 0.08) * wPow * hf;
    sea += mix(uSkyH, GOLD, 0.72) * rc * mix(0.28, 0.55, uW.w) * rm + GOLD * wp * mix(0.10, 0.24, uW.w);
    sc += sea * (1.0 - ab);
  }
  vec3 wHdr = wispGlow(uv, asp, t); float vA = 1.0;
  if (uReveal > 0.0005) {
    vec2 anc = mix(uWS.xy, uTrack.zw, smoothstep(0.0, 0.35, uReveal)), dv = (uv - anc) * vec2(asp, 1.0);
    float ang = atan(dv.y, dv.x + 1e-6), pr = smoothstep(0.02, 0.88, uReveal);
    float od = length(dv) - (wH * 0.095 + sin(ang * 3.0 + t * 0.7) * 0.012 + cos(ang * 5.0 - t * 0.5) * 0.007) * (1.0 - ab);
    float fr = mix(-0.20, max(asp, 1.0) * 1.08 + 0.82, spow(pr, 1.32)), bd = 0.16 + 0.14 * pr;
    float sA = smoothstep(fr - bd, fr + bd * 0.45, od) * (1.0 - smoothstep(0.80, 0.98, uReveal));
    vA = mix(sA, mix(1.0 - smoothstep(0.06, 0.76, uReveal), sA, 0.32) * (1.0 - smoothstep(0.74, 0.94, uReveal)), ab);
    float ed = (od - fr) / max(bd * 0.44, 0.02);
    sc += mix(uSkyH, GOLD, 0.38) * exp(-ed * ed) * (1.0 - ab) * smoothstep(0.05, 0.20, uReveal) * (1.0 - smoothstep(0.72, 0.94, uReveal)) * mix(0.20, 0.34, uW.w);
  }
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

const lerp = (a, b, t) => a + (b - a) * t;
const lerp3 = (a, b, t, o) => ((o[0] = a[0] + (b[0] - a[0]) * t), (o[1] = a[1] + (b[1] - a[1]) * t), (o[2] = a[2] + (b[2] - a[2]) * t), o);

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
  gl.enableVertexAttribArray(cLoc);
  gl.vertexAttribPointer(cLoc, 2, gl.FLOAT, false, 0, 0);
  const locs = new Map();
  const loc = (n) => (locs.has(n) ? locs.get(n) : locs.set(n, gl.getUniformLocation(prog, n)).get(n));
  const tex = [0, 1].map((u) => {
    const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  });
  gl.uniform1i(loc("uTableA"), 0);
  gl.uniform1i(loc("uTableB"), 1);
  const shown = [null, null], s3 = new Float32Array(3), rings = new Float32Array(20), wakes = new Float32Array(15);
  const upload = (slot, table) => {
    gl.activeTexture(gl.TEXTURE0 + slot); gl.bindTexture(gl.TEXTURE_2D, tex[slot]);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, TABLE_W, HALF * 2, 0, gl.RGBA, gl.HALF_FLOAT, table.half);
    shown[slot] = table;
  };
  const u3m = (n, k, fb, a, b, t) => gl.uniform3fv(loc(n), lerp3(a[k] ?? fb, b[k] ?? fb, t, s3));
  return {
    set(table, fade = false) { if (!fade || !shown[0]) upload(0, table); upload(1, table); },
    settle() { if (shown[1] && shown[1] !== shown[0]) upload(0, shown[1]); },
    draw(view, width, height, blend = 1, st = null) {
      const a = shown[0] ?? shown[1], b = shown[1] ?? shown[0];
      if (!a || !b) return;
      if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
      gl.viewport(0, 0, width, height);
      gl.uniform1f(loc("uReveal"), st?.reveal ?? 0);
      gl.uniform2f(loc("uRes"), width, height);
      gl.uniform4f(loc("uCam"), view.azimuth, view.pitch, horizonAt(view), 0);
      gl.uniform4f(loc("uEnv"), st?.time ?? 0, blend, lerp(a.adapt, b.adapt, blend), lerp(a.hidden ?? 0, b.hidden ?? 0, blend));
      gl.uniform3fv(loc("uSun"), b.sun);
      const m = b.moon ?? [0, -1, 0], w = st?.weather, wind = w?.wind ?? [2.5, 1.5];
      gl.uniform4f(loc("uMoon"), m[0], m[1], m[2], lerp(a.moonClear ?? 0, b.moonClear ?? 0, blend));
      gl.uniform4f(loc("uW"), lerp(a.cover ?? 0, b.cover ?? 0, blend), w?.rain ?? 0, Math.hypot(wind[0], wind[1]), lerp(a.night ?? 0, b.night ?? 0, blend));
      gl.uniform2f(loc("uWind"), wind[0], wind[1]);
      u3m("uDisc", "disc", b.disc, a, b, blend); u3m("uGlow", "glow", b.glow, a, b, blend);
      u3m("uDir", "direct", b.glow, a, b, blend); u3m("uBody", "waterBody", [0.01, 0.02, 0.03], a, b, blend);
      u3m("uSkyH", "skyLight", [0.3, 0.35, 0.4], a, b, blend);
      const wp = st?.wispPos ?? [0, 0.38, 30], ws = st?.wispScreen ?? [0.5, 0.45, 0], wP = st?.wispPrev ?? ws, wT = st?.wispTarget ?? ws;
      gl.uniform4f(loc("uWisp"), wp[0], wp[1], wp[2], st?.wispDip ?? 0);
      gl.uniform3f(loc("uWS"), ws[0], ws[1], ws[2]);
      gl.uniform4f(loc("uTrack"), wP[0], wP[1], wT[0], wT[1]);
      rings.fill(-1);
      if (st?.rings) for (let i = 0; i < 5; i++) if (st.rings[i]) rings.set([st.rings[i][0], st.rings[i][1], st.rings[i][2], 0], i * 4);
      gl.uniform4fv(loc("uRings[0]"), rings);
      wakes.fill(0);
      if (st?.wakes) for (let i = 0; i < 5; i++) if (st.wakes[i]) wakes.set(st.wakes[i], i * 3);
      gl.uniform3fv(loc("uWakes[0]"), wakes);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose() { gl.getExtension("WEBGL_lose_context")?.loseContext(); },
  };
}
