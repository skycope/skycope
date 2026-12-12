import { HEAD, HEAD_SCALE, TAIL_ROOT, TAIL_LENGTH } from "./cat-rig.js";
import { NOSE, NOSE_RADII, LOFT } from "./cat-body.js";

// One vec4 alongside the bind position. Each eye and ear is a separate
// surface, so tags are constant across its triangles. On the continuous
// skin retain the region weights and field occlusion instead of baking
// stripes into coarse triangles. The paw pads are baked into the sole AO.
export function catVertex(geometry, i, out, offset) {
  const { coat, region, furInfo, normal, position } = geometry.attributes;
  const tag = coat.getW(i);
  if (tag > 0.5) {
    out[offset] = coat.getX(i);
    out[offset + 1] = coat.getY(i);
    out[offset + 2] = coat.getZ(i);
    out[offset + 3] = tag;
    return;
  }
  const paw = region.getW(i);
  const pad = paw * Math.max(0, -normal.getY(i) - 0.55) * Math.min(1, Math.max(0, (-position.getY(i) - 0.197) * 240));
  out[offset] = region.getX(i);
  out[offset + 1] = region.getY(i) + paw;
  out[offset + 2] = region.getZ(i);
  out[offset + 3] = -furInfo.getX(i) * (1 - 1.8 * pad) * (1 - 0.65 * furInfo.getZ(i));
}

export function catFace(uniforms, out, offset = 0) {
  const gaze = uniforms.catGaze.value;
  out[offset] = uniforms.catBlink.value;
  out[offset + 1] = uniforms.catPupil.value;
  out[offset + 2] = gaze.x;
  out[offset + 3] = gaze.y;
}

const vector = (v) => 'vec3f(' + v.map(x => x.toFixed(6)).join(', ') + ')';

export const catShader = /* wgsl */ `
fn cat_band(x: f32, width: f32) -> f32 {
  return 1.0 - smoothstep(width * 0.32, width, abs(x));
}

// Continuous lattice in the bind pose. Stretch along the back for ticking,
// across the flank for broken stripes and up the ear for furnishings.
fn cat_noise(p: vec2f) -> f32 {
  let q = floor(p);
  let t = fract(p);
  let f = t * t * (3.0 - 2.0 * t);
  let keys = dot(q, vec2f(1.0, 113.0)) + vec4f(0.0, 1.0, 113.0, 114.0);
  let h = fract(keys * 0.1031);
  let samples = fract(h * (h + 33.33) * (h + h));
  let rows = mix(samples.xz, samples.yw, f.x);
  return mix(rows.x, rows.y, f.y);
}

fn cat_eye(c: vec4f, face: vec4f) -> vec3f {
  let e = normalize(c.xyz);
  let outer = select(e.x, -e.x, c.w > 1.1);
  let q = e.xy - face.zw * e.z;
  let r = length(q);
  let ray = q / max(r, 0.001);
  let aperture = vec2f(mix(0.075, 0.54, smoothstep(0.18, 0.66, face.y)), mix(0.46, 0.64, face.y));
  let pupil = 1.0 - smoothstep(0.83, 1.17, length(q / aperture));
  let fibres = cat_noise(ray * (9.0 + r * 1.5));
  let amber = mix(vec3f(0.205, 0.183, 0.074), vec3f(0.313, 0.177, 0.055), smoothstep(0.2, 0.72, r));
  let iris = amber * (0.78 + 0.44 * fibres) * (1.0 - 0.91 * smoothstep(0.67, 0.92, r));
  let low = -0.6 + outer * (0.08 + 0.3 * outer);
  let upper = mix(0.68 + outer * (0.1 - 0.3 * outer), low + 0.03, face.x);
  let lower = low + 0.1 * face.x;
  let margin = min(upper - e.y, e.y - lower);
  let shade = mix(0.68, 1.0, smoothstep(0.0, 0.38, upper - e.y));
  let eye = mix(iris * shade, vec3f(0.004, 0.004, 0.003), pupil);
  let lid = vec3f(0.055, 0.034, 0.021) * (1.0 - 0.87 * cat_band(margin, 0.08));
  return mix(lid, eye, smoothstep(0.0, 0.045, margin));
}

fn cat_head(p: vec3f, agouti: vec3f, stripe: vec3f, cream: vec3f) -> vec3f {
  let h = (p - ${vector(HEAD)}) / ${HEAD_SCALE};
  let x = abs(h.x);
  let front = smoothstep(0.0, 0.025, h.z);
  let forehead = cat_band(fract(x * 82.0 + 0.5 + 0.13 * sin(h.y * 150.0)) - 0.5, 0.24)
    * smoothstep(0.012, 0.032, h.y) * (1.0 - smoothstep(0.018, 0.035, x));
  let mascara = cat_band(h.y - 0.004 + (x - 0.026) * 0.32, 0.004)
    * smoothstep(0.022, 0.03, x);
  let cheek = cat_band(h.y + 0.012 + (x - 0.03) * 0.55, 0.004)
    * smoothstep(0.021, 0.033, x);
  let ring = cat_band(length(vec2f(x - 0.018, (h.y - 0.006) * 1.3)) - 0.0118, 0.0035);
  let muzzle = smoothstep(0.027, 0.042, h.z) * (1.0 - smoothstep(-0.023, -0.012, h.y));
  let chin = 1.0 - smoothstep(-0.031, -0.021, h.y);
  let pale = max(max(muzzle, chin), ring * front * 0.5);
  let dark = max(forehead * 0.8, max(mascara, cheek * 0.86) * smoothstep(-0.023, 0.002, h.z));
  let hair = mix(mix(agouti, cream, pale), stripe, dark);
  let n = h - ${vector(NOSE)};
  let scaled = n / ${vector(NOSE_RADII.map(v => v + LOFT * 0.15))};
  let taper = 1.6 - 0.6 * smoothstep(-0.9, 0.3, scaled.y);
  let d = length(scaled * vec3f(taper, 1.0, 1.0));
  let nostril = cat_band(length(vec2f(x - 0.0026, (n.y + 0.0016) * 1.6)), 0.0016);
  let nose = mix(vec3f(0.35, 0.18, 0.14), stripe, max(smoothstep(1.0, 1.33, d), nostril));
  let mask = (1.0 - smoothstep(1.35, 1.55, d)) * smoothstep(-0.001, 0.002, n.z);
  return mix(hair, nose, mask);
}

// 'local' is the original, unscaled bind position. Nothing is sampled
// from screen coordinates, so the markings travel with the skinned mesh.
fn cat_face(coat: vec4f, local: vec3f, wet: f32, face: vec4f) -> vec3f {
  let damp = 1.0 - 0.45 * clamp(wet, 0.0, 1.0);
  if (coat.w > 1.5) {
    let u = abs(coat.x);
    let v = coat.y;
    let tuft = cat_noise(coat.xy * vec2f(19.0, 6.0));
    let edge = max(smoothstep(0.45, 0.9, u), 1.0 - smoothstep(0.08, 0.38, v));
    let lining = mix(vec3f(0.54, 0.30, 0.25), vec3f(0.72, 0.63, 0.51), edge * tuft);
    let back = vec3f(0.113, 0.073, 0.041) * (0.76 + tuft * 0.48) * (1.0 - 0.53 * smoothstep(0.72, 1.0, v));
    let inner = coat.z * (1.0 - smoothstep(0.71, 0.96, u));
    return mix(back, lining * (0.38 + 0.56 * v), inner) * damp;
  }
  if (coat.w > 0.5) {
    return cat_eye(coat, face);
  }

  let x = local.x;
  let y = local.y;
  let z = local.z;
  let trunk = clamp(1.0 - dot(coat.xyz, vec3f(1.0)), 0.0, 1.0);
  let flank = 1.0 - smoothstep(-0.04, 0.04, y);
  let tick = cat_noise(vec2f(x + y, z) * vec2f(215.0, 82.0));
  let agouti = mix(vec3f(0.189, 0.138, 0.091), vec3f(0.286, 0.184, 0.102), flank * trunk);
  let cream = vec3f(0.698, 0.565, 0.365);
  let stripe = vec3f(0.028, 0.016, 0.009);
  var pigment = vec3f(0.0);
  if (trunk > 0.0) {
    let warp = cat_noise(vec2f(x + y, z) * 19.0) - 0.5;
    let dash = cat_noise(vec2f(y + x * 0.3, z) * vec2f(65.0, 44.0));
    let wave = z * 30.2 + (y - 0.07) * 5.1 + warp * 0.42 + (tick - 0.5) * 0.12;
    let mackerel = cat_band(fract(wave) - 0.5, 0.205 + dash * 0.09) * (0.29 + 0.71 * smoothstep(0.19, 0.52, dash));
    let saddle = smoothstep(0.03, 0.065, y);
    let line = abs(x + 0.008 * warp);
    let dorsal = max(cat_band(line, 0.005), 0.68 * cat_band(line - 0.012, 0.003));
    let belly = 1.0 - smoothstep(-0.06, -0.028, y);
    let bib = smoothstep(0.10, 0.16, z) * flank * cat_band(x, 0.03);
    let dark = max(dorsal * saddle, mackerel * (1.0 - 0.65 * saddle));
    let base = mix(agouti * (1.0 - 0.19 * saddle), stripe, dark);
    pigment += trunk * mix(base, cream, max(belly * 0.84, bib * 0.65));
  }
  if (coat.y > 0.0) {
    let boots = smoothstep(-0.185, -0.14, y);
    let bars = cat_band(fract(y * 38.0 + z * 5.0 + tick * 0.18) - 0.5, 0.167);
    pigment += coat.y * mix(mix(agouti, cream, 0.18 * (1.0 - boots)), stripe, bars * boots * 0.56);
  }
  if (coat.z > 0.0) {
    let t = clamp((${TAIL_ROOT[2]} - z) / ${TAIL_LENGTH}, 0.0, 1.0);
    let ring = cat_band(fract(t * (7.5 + 2.0 * t) + tick * 0.1) - 0.5, 0.28 + t * 0.08);
    pigment += coat.z * mix(agouti, stripe, max(ring * 0.9, smoothstep(0.86, 0.92, t)));
  }
  if (coat.x > 0.0) {
    pigment += coat.x * cat_head(local, agouti, stripe, cream);
  }
  return pigment * (-coat.w * damp * (0.91 + tick * 0.18));
}

fn cat_color(coat: vec4f, local: vec3f, wet: f32) -> vec3f {
  return cat_face(coat, local, wet, vec4f(0.0, 0.2, 0.0, 0.0));
}
`;
