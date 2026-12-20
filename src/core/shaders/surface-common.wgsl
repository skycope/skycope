// Shared procedural surface helpers: exact WGSL twins of DETAIL_GLSL,
// SURFACE_VOLUME_GLSL, SWASH_GLSL (src/surf.js), and GROUNDING_* (src/forest.js).
// Pure module: no @group/@binding declarations.

export const TURN3: mat3x3f = mat3x3f(
  vec3f(0.0, 0.8, 0.6),
  vec3f(-0.8, 0.36, -0.48),
  vec3f(-0.6, -0.48, 0.64),
);

export fn d_hash(p: vec2f) -> f32 {
  var q = fract(vec3f(p.x, p.y, p.x) * 0.1031);
  q += vec3f(dot(q, q.yzx + 33.33));
  return fract((q.x + q.y) * q.z);
}

export fn d_hash3(pIn: vec3f) -> f32 {
  var p = fract(pIn * 0.1031);
  p += vec3f(dot(p, p.zyx + 31.32));
  return fract((p.x + p.y) * p.z);
}

export fn d_noise(tex: texture_2d<f32>, samp: sampler, p: vec2f) -> f32 {
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return textureSampleLevel(tex, samp, (floor(p) + u + 0.5) / 256.0, 0.0).r;
}

export fn d_noise_fade(tex: texture_2d<f32>, samp: sampler, p: vec2f, fade: f32) -> f32 {
  if (fade >= 1.0) {
    return 0.5;
  }
  return mix(d_noise(tex, samp, p), 0.5, fade);
}

export fn d_noise3(tex: texture_3d<f32>, samp: sampler, p: vec3f) -> f32 {
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return textureSampleLevel(tex, samp, (floor(p) + u + 0.5) / 64.0, 0.0).r;
}

export fn d_noise_fade3(tex: texture_3d<f32>, samp: sampler, p: vec3f, fade: f32) -> f32 {
  if (fade >= 1.0) {
    return 0.5;
  }
  return mix(d_noise3(tex, samp, p), 0.5, fade);
}

// One rounded crystal grain per unit cell (DETAIL_GLSL rockGrain, forest.js:1628).
export fn rock_grain(p: vec3f, seed: f32, radiusIn: f32, keep: f32, cycles: f32) -> f32 {
  let mean = keep * 3.0 * radiusIn * radiusIn;
  if (cycles >= 0.6) {
    return mean;
  }
  let cell = floor(p);
  let at = vec3f(
    d_hash3(cell + seed),
    d_hash3(cell + seed + 7.1),
    d_hash3(cell + seed + 3.3),
  ) - 0.5;
  let d = length(fract(p) - 0.5 - at * 0.4);
  let radius = radiusIn * (0.45 + 1.1 * d_hash3(cell + seed + 5.7) * d_hash3(cell + seed + 9.1) * 2.0);
  let aa = 0.04 + cycles * 1.5;
  let on = step(d_hash3(cell + seed + 1.9), keep);
  return mix(on * (1.0 - smoothstep(radius - aa, radius + aa, d)), mean, smoothstep(0.25, 0.6, cycles));
}

// Signed shore distance, matching terrain.js / DETAIL_GLSL (positive inland).
export fn d_shore(p: vec2f) -> f32 {
  let d = p - vec2f(58.0, 70.0);
  let t = atan2(d.y, d.x);
  return 62.0 + 14.0 * sin(2.0 * t + 0.8) + 7.0 * sin(3.0 * t + 2.1) + 3.5 * sin(7.0 * t + 4.5) - length(d);
}

export fn shore_along(p: vec2f) -> f32 {
  let d = p - vec2f(58.0, 70.0);
  return atan2(d.y, d.x) * 62.0;
}

// Project a 3D height gradient onto the surface tangent plane and perturb normal.
export fn perturb_normal_grad(n: vec3f, grad3: vec3f, scale: f32) -> vec3f {
  let gradSurf = grad3 - n * dot(grad3, n);
  return normalize(n - gradSurf * scale);
}

// ---- SWASH_GLSL exact port (src/surf.js) ------------------------------------

export fn swash_envelope(along: f32, time: f32) -> f32 {
  return 0.72
    + 0.19 * sin(along * 0.032258 - time * 0.061 + 1.3)
    + 0.1 * sin(along * 0.016129 + time * 0.023)
    + 0.12 * sin(along * 0.112903 - time * 0.13 + 2.4);
}

export fn breaker_theta(psi: f32, beta: f32, q: f32) -> f32 {
  let psi1 = psi - beta * cos(psi);
  let theta = psi1 + q * sin(psi1);
  return psi1 + q * sin(theta);
}

export fn swash_phase(along: f32, time: f32, swell: vec4f) -> f32 {
  return breaker_theta(along * swell.x - swell.y * time + swell.z, 0.65, 0.75);
}

// Each run-up ends in its own tongues and lobes: the wave's count picks the
// phases, so no two waves stop on the same line. along in m.
export fn swash_lobes(along: f32, wave: f32) -> f32 {
  let h = fract(wave * vec3f(0.618034, 0.754878, 0.569840)) * 6.283185;
  return 0.55 * sin(along * 0.83 + h.x)
    + 0.3 * sin(along * 2.1 + h.y + 1.7 * sin(along * 0.31 + h.z))
    + 0.15 * sin(along * 5.3 + h.z);
}

// sea_swash (src/shaders/sea-common.wgsl) is the same model: keep them equal.
export fn eval_swash(along: f32, inland: f32, time: f32, pixel: f32, swell: vec4f) -> vec4f {
  let turns = -swash_phase(along, time, swell) / 6.283185;
  let s = fract(turns);
  let cusps = 1.0 + 0.2 * cos(along * 0.693548 + 0.9 * sin(along * 0.048387));
  let base = (1.2 + swell.w * 6.0) * swash_envelope(along, time) * cusps;
  let reach = base * (1.0 + 0.22 * swash_lobes(along, floor(turns)));
  let u = s / 0.82;
  let rise = pow(min(u, 1.0), 0.65);
  let front = select(-0.6, -0.6 + (reach + 0.6) * sin(3.141593 * rise), u < 1.0);
  let film = 1.0 - smoothstep(front - 0.1 - pixel, front + 0.02 + pixel, inland);
  let edge = smoothstep(front - 0.5, front - 0.02, inland) * film;
  let backwash = smoothstep(0.4, 0.6, rise);
  // Foam rides the front; behind it the run-up leaves a thinning net,
  // gone a metre out from the shoreline where the breaker's foam takes over.
  let residue = smoothstep(-1.0, 0.0, inland);
  var foam = film * mix(max(edge * 0.95, (0.6 - 0.25 * rise) * residue),
    0.5 * (1.0 - min(u, 1.0)) * residue + edge * 0.25, backwash);
  let markDist = (inland - reach) / 0.09;
  let mark = exp(-markDist * markDist) * backwash * max(1.0 - u, 0.0) * 0.7;
  foam = max(foam, mark);
  let y = clamp((inland + 0.6) / (reach + 0.6), 0.0, 1.0);
  let exposed = pow(1.0 - asin(y) / 3.141593, 1.0 / 0.65);
  let period = 6.283185 / max(swell.y, 0.001);
  let age = max(u - exposed + select(0.0, 1.0 / 0.82, u < exposed), 0.0) * 0.82 * period;
  // The sand stays wet up to the recent waves' highest reach, not this one's.
  let high = base * (1.12 + 0.12 * swash_lobes(along, 0.37));
  let wet = max(film, exp(-age / 24.0) * (1.0 - smoothstep(high - 0.12, high + 0.12, inland)));
  return vec4f(film, foam, wet, max(front - inland, 0.0));
}

export fn swash_hash(p: vec2f) -> vec2f {
  var q = fract(vec3f(p.x, p.y, p.x) * vec3f(0.1031, 0.1030, 0.0973));
  q += vec3f(dot(q, q.yzx + 33.33));
  return fract((q.xx + q.yz) * q.zy);
}

export fn swash_value(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(swash_hash(i).x, swash_hash(i + vec2f(1.0, 0.0)).x, u.x),
    mix(swash_hash(i + vec2f(0.0, 1.0)).x, swash_hash(i + vec2f(1.0, 1.0)).x, u.x),
    u.y,
  );
}

export fn swash_lace(q: vec2f, local: f32, cellsPerPixel: f32, fray: f32, tear: f32) -> f32 {
  let bead = smoothstep(0.15, 0.75, fray);
  let width = mix(0.025, 0.4, local * local * local) * (0.15 + 1.2 * bead);
  let closed = smoothstep(0.6, 1.0, local);
  let mean = mix(min(width * (2.3 - 1.4 * width), 1.0), 1.0, closed * 0.9);
  if (cellsPerPixel > 0.6) {
    return mean;
  }
  let base = floor(q);
  var nearest = 8.0;
  var second = 8.0;
  var seed = 0.0;
  for (var j = -1; j <= 1; j++) {
    for (var i = -1; i <= 1; i++) {
      let cell = base + vec2f(f32(i), f32(j));
      let h = swash_hash(cell);
      let d = cell + 0.2 + h * 0.6 - q;
      let r = dot(d, d);
      second = min(second, max(r, nearest));
      if (r < nearest) {
        nearest = r;
        seed = h.x;
      }
    }
  }
  let gap = sqrt(second) - sqrt(nearest) + (tear - 0.5) * 0.28 + (fray - 0.5) * 0.05;
  let cellWidth = width * (0.6 + 0.8 * fract(seed * 13.7)) + clamp((closed - seed) * 3.0, 0.0, 1.0) * 1.2;
  let soft = 0.03 + cellsPerPixel * 1.1;
  let wall = (1.0 - smoothstep(cellWidth - soft, cellWidth + soft, gap)) * min(1.0, (cellWidth + 0.006) / soft);
  return mix(wall, mean, smoothstep(0.25, 0.6, cellsPerPixel));
}

export fn swash_foam(qIn: vec2f, density: f32, time: f32, pixelIn: f32) -> f32 {
  if (density < 0.007) {
    return 0.0;
  }
  let q = qIn * 1.6 + vec2f(time * 0.01, -time * 0.03);
  let pixel = pixelIn * 1.6;
  let w = q + (vec2f(swash_value(q * 0.25 + 3.1), swash_value(q * 0.25 + 17.7)) - 0.5) * 2.4;
  let clump = swash_value(w * 0.5 + vec2f(time * 0.02, 0.0)) * 0.6 + swash_value(w * 1.7 + 5.0) * 0.4;
  var fray = 0.5;
  var tear = 0.5;
  if (pixel * 6.1 < 0.8) {
    fray = mix(swash_value(w * 6.1 + 2.2), 0.5, smoothstep(0.3, 0.8, pixel * 6.1));
    if (pixel * 19.0 < 0.8) {
      tear = mix(swash_value(w * 19.0 + 4.4), 0.5, smoothstep(0.3, 0.8, pixel * 19.0));
    }
  }
  let local = clamp(density * (0.08 + 2.0 * clump * clump) * (0.7 + 0.6 * fray), 0.0, 1.0);
  if (local < 0.02) {
    return 0.0;
  }
  var bend = vec2f(0.0);
  if (pixel * 2.6 < 0.8) {
    bend = vec2f(swash_value(w * 2.3 + 1.3), swash_value(w * 2.3 + 8.9)) - 0.5;
  }
  let lace = swash_lace(w * 2.6 + bend * 1.1, local, pixel * 2.6, fray, tear);
  let opacity = mix(0.45, 0.93, smoothstep(0.3, 0.95, local)) * (0.62 + 0.38 * tear);
  return lace * opacity * smoothstep(0.02, 0.12, local);
}

export fn swash_bubbles(p: vec2f, time: f32, pixel: f32, gate: f32) -> vec2f {
  var result = vec2f(0.0);
  if (gate <= 0.0) {
    return result;
  }
  var scale = 34.0;
  var turn = mat2x2f(vec2f(0.8, -0.6), vec2f(0.6, 0.8));
  for (var layer = 0; layer < 2; layer++) {
    if (pixel * scale > 1.0) {
      break;
    }
    let fl = f32(layer);
    let clump = swash_value(p * (2.3 + fl) + fl * 5.1);
    let share = gate * (0.04 + 0.5 * clump * clump * clump);
    let q = turn * p * scale + fl * 17.0;
    let base = floor(q - 0.5);
    for (var j = 0; j < 2; j++) {
      for (var i = 0; i < 2; i++) {
        let cell = base + vec2f(f32(i), f32(j));
        let h = swash_hash(cell + fl * 31.0);
        let k = swash_hash(cell * 1.7 + 11.0 + fl);
        let life = fract(h.y * 7.0 + time * (0.12 + 0.3 * h.x));
        if (k.x > share || life > 0.75) {
          continue;
        }
        let r = (0.08 + 0.42 * pow(k.y, 4.0)) * (1.0 - 0.3 * life);
        let footprint = pixel * scale / (2.0 * r);
        if (footprint > 0.8) {
          continue;
        }
        let d = q - (cell + 0.5 + (h - 0.5) * 0.9);
        let dist = length(d);
        let hollow = smoothstep(0.28, 0.45, r);
        let rim = smoothstep(r * 0.6 * hollow, r * 0.9 * hollow + 0.001, dist) * (1.0 - smoothstep(r, r * 1.12, dist));
        let glint = 1.0 - smoothstep(0.0, r * 0.22, length(d + r * vec2f(0.35, -0.35)));
        let resolved = 1.0 - smoothstep(0.35, 0.8, footprint);
        result += vec2f(rim * mix(0.6, 0.85, hollow), glint) * resolved;
      }
    }
    scale *= 1.93;
    turn = turn * mat2x2f(vec2f(0.28, -0.96), vec2f(0.96, 0.28));
  }
  return min(result, vec2f(1.0));
}

// ---- GROUNDING_* exact port (src/forest.js:1669-1721) -----------------------

export const SOIL_TINT: vec3f = vec3f(1.347, 0.935, 0.623);
export const SAND_GROUND_TINT: vec3f = vec3f(1.125, 0.992, 0.714);

export struct GroundingOut {
  albedo: vec3f,
  roughness: f32,
  ao: f32,
  bounce: f32,
}

export fn eval_grounding(
  albedoIn: vec3f,
  roughIn: f32,
  posWorld: vec3f,
  nWorld: vec3f,
  gField: vec4f,
  pxFootprint: f32,
  breezeTime: f32,
  withSea: bool,
  volTex: texture_3d<f32>,
  volSamp: sampler,
) -> GroundingOut {
  let groundingH = posWorld.y - gField.r;
  let gPx = max(pxFootprint, 1e-4);
  let gFine = mix(d_noise3(volTex, volSamp, posWorld * 9.0), 0.5, smoothstep(0.25, 0.6, gPx * 9.0));
  let gBroad = d_noise3(volTex, volSamp, posWorld * vec3f(1.6, 0.7, 1.6) + 3.0);
  let gAlbedo = mix(SOIL_TINT, SAND_GROUND_TINT, gField.a) * gField.b;
  let gTop = 0.005 + 0.09 * gBroad * gBroad + (gFine - 0.5) * 0.05;
  let gDrift = (1.0 - smoothstep(gTop - 0.025, gTop + 0.006, groundingH)) * 0.85;
  let gDust = (1.0 - smoothstep(0.0, 0.22 + 0.2 * gBroad, groundingH)) * 0.3;
  var albedo = mix(albedoIn, mix(albedoIn, gAlbedo, 0.6), gDust);
  albedo = mix(albedo, gAlbedo * (0.7 + 0.35 * gFine), gDrift);
  var rough = mix(roughIn, 0.95, gDrift);
  var ao = mix(1.0, mix(0.5, 1.0, smoothstep(0.0, 0.45, groundingH)), 1.0 - 0.8 * max(nWorld.y, 0.0));
  ao = mix(ao, max(ao, 0.85), gDrift);
  let bounce = 1.0 + (clamp(gField.b / 0.2, 0.4, 3.0) - 1.0) * 0.6 * (0.5 - 0.5 * nWorld.y);
  if (withSea) {
    let gSea = posWorld.y + (gBroad - 0.5) * 0.2;
    let gWet = (1.0 - smoothstep(0.15, 0.45, gSea)) * (1.0 - gDrift);
    let gWeed = smoothstep(0.55, 0.7, gBroad + (gFine - 0.5) * 0.3) * (1.0 - smoothstep(0.05, 0.35, gSea)) * gWet;
    albedo *= mix(1.0, 0.62, gWet);
    albedo = mix(albedo, vec3f(0.05, 0.08, 0.03), gWeed * 0.55);
    rough = mix(rough, 0.42, gWet * (1.0 - gWeed * 0.5));
    let gLine = abs(posWorld.y - 0.07 - 0.03 * sin(breezeTime * 1.1 + posWorld.x * 0.9 - posWorld.z * 0.7));
    let gLace = (1.0 - smoothstep(0.012, 0.045, gLine)) * smoothstep(0.35, 0.6, gFine) * (1.0 - smoothstep(-0.05, 0.1, gField.r));
    albedo = mix(albedo, vec3f(0.78, 0.8, 0.8), gLace * 0.85);
    rough = mix(rough, 0.7, gLace);
  }
  return GroundingOut(albedo, rough, ao, bounce);
}
