import { HEAD, HEAD_SCALE, TAIL_ROOT, TAIL_LENGTH } from "./cat-rig.js";
import { NOSE, NOSE_RADII, LOFT, MUZZLE } from "./cat-body.js";

// One vec4 alongside the bind position. Each eye and ear is a separate
// surface, so tags are constant across its triangles. On the continuous
// skin retain the region weights and field occlusion instead of baking
// stripes into coarse triangles. The paw pads are baked into the sole AO.
export function catVertex(geometry, i, out, offset, vertex) {
  const { coat, region, furInfo, normal, position } = geometry.attributes;
  // Octahedral encoding in the unused fourth position and normal lanes.
  // Decode *before* interpolation to keep the seam off the groom.
  const comb = geometry.attributes.comb;
  const x = comb.getX(i), y = comb.getY(i), z = comb.getZ(i);
  const sum = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
  out[vertex + 3] = z < 0 ? (1 - Math.abs(y) / sum) * (x < 0 ? -1 : 1) : x / sum;
  out[vertex + 7] = z < 0 ? (1 - Math.abs(x) / sum) * (y < 0 ? -1 : 1) : y / sum;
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
fn cat_groom(encoded: vec2f) -> vec3f {
  let z = 1.0 - abs(encoded.x) - abs(encoded.y);
  let fold = select(vec2f(-1.0), vec2f(1.0), encoded >= vec2f(0.0));
  return normalize(vec3f(encoded + fold * min(z, 0.0), z));
}

// Mark only the fur that reached the water. An uneven meniscus follows
// the cat back onto land until the simulation dries its coat.
fn cat_damp(local: vec3f, rain: f32) -> f32 {
  let soak = scene.glow.w;
  if (soak < -0.25) { return saturate(rain); }
  let line = soak + 0.006 * sin(dot(local.xz, vec2f(310,170)))
    + 0.004 * sin(dot(local, vec3f(-97,150,223)));
  return max(saturate(rain), 1.0 - smoothstep(line - 0.012, line + 0.012, local.y));
}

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

// Trilinear noise prevents a projection seam where flank meets spine.
// Averaging along the bind-pose comb gives broken, tapered hairs, with
// both frequencies filtered out before they can shimmer in motion.
fn cat_fibre(p: vec3f) -> f32 {
  let z = floor(p.z);
  let t = fract(p.z);
  let offset = vec2f(23, 7);
  let q = p.xy + z * offset;
  return mix(cat_noise(q), cat_noise(q + offset), t*t*(3.0-2.0*t));
}
fn cat_strands(p: vec3f, axis: vec3f) -> f32 {
  return 0.25 * (cat_fibre(p-axis) + cat_fibre(p+axis)) + 0.5 * cat_fibre(p) - 0.5;
}

fn cat_lids(e: vec3f, tag: f32, blink: f32) -> vec2f {
  let outer = select(e.x, -e.x, tag > 1.1);
  let low = -0.6 + outer * (0.08 + 0.3 * outer);
  let upper = mix(0.68 + outer * (0.1 - 0.3 * outer), low + 0.03, blink);
  return vec2f(upper - e.y, e.y - low - 0.1 * blink);
}

fn cat_eye(c: vec4f, face: vec4f) -> vec3f {
  let e = normalize(c.xyz);
  let q = e.xy - face.zw * e.z;
  let r = length(q);
  let ray = q / max(r, 0.001);
  let aperture = vec2f(mix(0.075, 0.54, smoothstep(0.18, 0.66, face.y)), mix(0.46, 0.64, face.y));
  let d = length(q / aperture);
  let edge = clamp(fwidth(d) * 0.5, 0.065, 1.0);
  let pupil = 1.0 - smoothstep(1.0 - edge, 1.0 + edge, d);
  let span = length(fwidth(ray));
  let fibres = (cat_noise(ray * (9.0 + r * 1.5)) - 0.5) * (1.0 - smoothstep(0.05,0.34,span));
  let fine = (cat_noise(ray * 24.0 + r * 2.5) - 0.5) * (1.0 - smoothstep(0.018,0.1,span));
  let amber = mix(vec3f(0.183, 0.213, 0.074), vec3f(0.362, 0.194, 0.052), smoothstep(0.2, 0.72, r));
  let iris = amber * (1.0 + 0.56 * fibres + 0.4 * fine + 0.22 * cat_band(d-1.22,0.2))
    * (1.0 - 0.91 * smoothstep(0.67, 0.92, r));
  let lids = cat_lids(e, c.w, face.x);
  let margin = min(lids.x, lids.y);
  let shade = mix(0.62, 1.0, smoothstep(0.0, 0.38, lids.x));
  let eye = mix(iris * shade, vec3f(0.004, 0.004, 0.003), pupil);
  let lid = vec3f(0.055, 0.034, 0.021) * (1.0 - 0.87 * cat_band(margin, 0.08));
  return mix(lid, eye, smoothstep(0.0, 0.045, margin));
}

fn cat_head(p: vec3f, agouti: vec3f, stripe: vec3f, cream: vec3f) -> vec3f {
  let h = (p - ${vector(HEAD)}) / ${HEAD_SCALE};
  let x = abs(h.x);
  let front = smoothstep(0.0, 0.025, h.z);
  let forehead = cat_band(fract(x * 82.0 + 0.5 + 0.13 * sin(h.y * 150.0)) - 0.5, 0.24)
    * smoothstep(0.008, 0.026, h.y) * (1.0 - smoothstep(0.018, 0.035, x));
  let mascara = cat_band(h.y - 0.004 + (x - 0.026) * 0.32, 0.004)
    * smoothstep(0.022, 0.03, x);
  let cheek = cat_band(h.y + 0.012 + (x - 0.03) * 0.55, 0.004)
    * smoothstep(0.021, 0.033, x);
  let ring = cat_band(length(vec2f(x - 0.018, (h.y - 0.0038) * 1.35)) - 0.0122, 0.0035);
  let muzzle = smoothstep(0.027, 0.042, h.z) * (1.0 - smoothstep(-0.027, -0.016, h.y));
  let chin = (1.0 - smoothstep(-0.035, -0.026, h.y)) * smoothstep(0.004, 0.02, h.z);
  let tear = cat_band(x - 0.014 + h.y * 0.28, 0.009) * front * (1.0 - smoothstep(-0.012, 0.005, h.y));
  let pale = max(max(muzzle, chin), max(tear*0.62, ring * front * 0.55));
  let dark = max(forehead * 0.8, max(mascara, cheek * 0.86) * smoothstep(-0.023, 0.002, h.z));
  let pad = vec2f(h.z - 0.03 - ${MUZZLE}, h.y + 0.022);
  let pore = length(fract(pad * 360.0 + vec2f(0, 0.5)) - 0.5);
  let dots = (1.0 - smoothstep(0.13, 0.32, pore)) * (1.0 - smoothstep(0.0007, 0.002, length(fwidth(pad))));
  let whiskers = dots * smoothstep(0.003, 0.006, x) * cat_band(h.y+0.022,0.005) * smoothstep(0.04,0.044,h.z);
  let hair = mix(mix(agouti, cream, pale), stripe, max(dark, whiskers * 0.85));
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
fn cat_face(coat: vec4f, local: vec3f, wet: f32, face: vec4f, comb: vec3f) -> vec3f {
  let moisture = cat_damp(local, wet);
  let damp = 1.0 - 0.43 * moisture;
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

  let footprint = max(length(dpdx(local)), length(dpdy(local)));
  let clumps = 1.0 - smoothstep(0.002, 0.006, footprint);
  let fine = 1.0 - smoothstep(0.0006, 0.0021, footprint);
  var tufts = 0.0;
  var hairs = 0.0;
  if (clumps > 0.0) {
    tufts = cat_strands(local * 312.0, comb * 1.13) * clumps;
    if (fine > 0.0) {
      hairs = cat_strands(local * 945.0 + 3.0, comb) * fine * (1.0-moisture*0.7);
    }
  }
  let p = local + comb * (tufts * 0.006 + hairs * 0.002) * (1.0-coat.x);
  let x = p.x;
  let y = p.y;
  let z = p.z;
  let trunk = clamp(1.0 - dot(coat.xyz, vec3f(1.0)), 0.0, 1.0);
  let flank = 1.0 - smoothstep(-0.04, 0.04, y);
  let tick = saturate(0.5 + 0.44 * (cat_fibre(local * 102.0) - 0.5) + tufts * 0.88 + hairs * 0.63);
  let agouti = mix(vec3f(0.227, 0.151, 0.086), vec3f(0.36, 0.193, 0.089), flank * trunk);
  let cream = vec3f(0.698, 0.565, 0.365);
  let stripe = vec3f(0.03, 0.017, 0.011) * (0.65 + 0.7*tick);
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
    let haunch = 1.0 - smoothstep(-0.13,-0.085,z);
    let bars = cat_band(fract(y*34.0 + z*14.0 + warp*0.24) - 0.5,0.24) * smoothstep(-0.07,-0.02,y);
    let collar = cat_band(fract((z - y*0.7)*36.0 + warp*0.2) - 0.5,0.145)
      * smoothstep(0.12,0.17,z) * (1.0 - smoothstep(0.0,0.06,y));
    let markings = mix(mackerel, bars * 0.76, haunch) * (1.0 - 0.65*saddle);
    let dark = max(dorsal*saddle, max(markings, collar*0.65)) * (1.0 - smoothstep(0.59,0.91,tick)*0.35);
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
  return pigment * (-coat.w * damp * (0.74 + tick * 0.52));
}

// All light terms are scene radiance. In particular, the eye has no
// emissive texture. It reflects the sky and the actual direction of the sun.
fn cat_lighting(coat: vec4f, groom: vec3f, albedo: vec3f, n: vec3f, v: vec3f,
                l: vec3f, sun: vec3f, indirect: vec3f, sky: vec3f, wet: f32,
                face: vec4f, local: vec3f) -> vec3f {
  let nl = dot(n,l);
  let nv = saturate(dot(n,v));
  let h = normalize(v + l + vec3f(1e-6));
  let nh = saturate(dot(n,h));
  if (coat.w > 0.5 && coat.w < 1.5) {
    let lids = cat_lids(normalize(coat.xyz),coat.w,face.x);
    let visible = smoothstep(0.0,0.06,min(lids.x,lids.y));
    let gloss = visible * (0.23 + 0.77*smoothstep(0.0,0.34,lids.x));
    let reflection = reflect(-v,n);
    let fresnel = 0.045 + 0.44*pow(1.0-nv,5.0);
    let dome = sky * (0.18 + 1.35*smoothstep(-0.12,0.10,reflection.y));
    let light = max(0.0,nl) * (1.0 + 0.38*visible*(1.0-smoothstep(0.4,0.95,nl)));
    let glint = sun * (2.4*pow(nh,212.0) + 0.14*pow(nh,28.0));
    let tears = cat_band(lids.y-0.065,0.052);
    return albedo * (indirect + sun*light) + gloss * (glint + dome*fresnel*(1.0+tears));
  }

  let moisture = cat_damp(local,wet);
  let ear = coat.w > 1.5;
  let nose = ((local - ${vector(HEAD)}) / ${HEAD_SCALE} - ${vector(NOSE)}) / ${vector(NOSE_RADII)};
  let leather = 1.0 - smoothstep(1.08,1.54,length(nose));
  let tangent = normalize(groom - n*dot(groom,n) + vec3f(1e-6));
  // Two shifted fibre lobes. The lower, coloured lobe comes from the
  // pigment inside a hair. Water broadens clumps and sharpens reflections.
  let primary = dot(tangent,h)*0.988 + 0.154*nh;
  let secondary = dot(tangent,h)*0.97 - 0.24*nh;
  let tips = pow(saturate(1.0-primary*primary), 39.0 + 35.0*moisture);
  let roots = pow(saturate(1.0-secondary*secondary), 12.0);
  let sheen = (vec3f(0.026 + 0.035*moisture)*tips + albedo*roots*0.23) * smoothstep(0.0,0.48,nl);
  let rim = pow(1.0-nv,3.0);
  let back = pow(saturate(dot(v,-l)),3.0);
  let wrap = 0.33 * (1.0-leather);
  let diffuse = saturate((nl+wrap)/((1.0+wrap)*(1.0+0.46*wrap)));
  let scatter = max(0.0,diffuse-max(nl,0.0)) * vec3f(0.76,0.43,0.18);
  let velvet = rim * (1.0 - 0.64*moisture) * (1.0 - leather);
  let fringe = (albedo + vec3f(0.06,0.043,0.025)) * velvet;
  var radiance = albedo * (indirect + sun*(vec3f(diffuse)+scatter));
  radiance += fringe * (sky*1.12 + sun*(0.34+1.24*back)*smoothstep(-0.73,0.26,nl));
  radiance += sun * mix(sheen, vec3f(pow(nh,65.0)*0.12), leather);
  if (ear) {
    let thin = (0.45 + 0.55*coat.y) * smoothstep(0.05,0.72,-nl);
    radiance += sun * vec3f(0.32,0.084,0.043) * thin * (0.31+0.69*back);
  }
  return radiance;
}
`;
