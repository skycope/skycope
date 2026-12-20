// CPU twin of src/shaders/atmosphere.wgsl. It evaluates the same Rayleigh /
// Mie / ozone model once per frame, so exposure, sun colour and skylight are
// uniforms rather than per-pixel work, and the Three.js lights and fog match
// the sky the WebGPU pass draws. Change both files together.
const EARTH_RADIUS = 6360000;
const ATMOSPHERE_RADIUS = 6420000;
const RAYLEIGH = [5.802e-6, 13.558e-6, 33.1e-6];
const RAYLEIGH_HEIGHT = 8000;
// Marine aerosol, Ångström exponent ~0.7: keep equal to atmosphere.wgsl.
const MIE = [3.1e-6, 3.6e-6, 4.2e-6];
const MIE_HEIGHT = 1200;
const OZONE = [0.65e-6, 1.881e-6, 0.085e-6];
const SUN_INTENSITY = 20;
const VIEW_HEIGHT = 30;
// Unexposed ground illuminance (luminance) under a 40° sun; see lightingAt.
const GROUND_REFERENCE = 14.5;
// How much of the light a cloud deck takes the exposure gives back (0-1).
const WEATHER_METER = 0.62;
// The most the exposure opens under a closed canopy (+0.5 EV).
const SHELTER_OPEN = 0.42;
// How far the eye adapts (lightingAt's `eye`): meter is the exponent on the
// ground's lost illuminance and meterCap its most, cap the most exposure
// before deep twilight, weather and shelter as
// WEATHER_METER and SHELTER_OPEN. These are the live game's.
export const EYE = { cap: 1, meter: 0.4, meterCap: 1.6, weather: WEATHER_METER, shelter: SHELTER_OPEN };

function atmosphereExit(h, mu) {
  const r = EARTH_RADIUS + h;
  const b = r * mu;
  const c = r * r - ATMOSPHERE_RADIUS * ATMOSPHERE_RADIUS;
  return -b + Math.sqrt(Math.max(b * b - c, 0));
}

function densities(h) {
  return [
    Math.exp(-h / RAYLEIGH_HEIGHT),
    Math.exp(-h / MIE_HEIGHT),
    Math.max(0, 1 - Math.abs(h - 25000) / 15000),
  ];
}

function extinction(d) {
  return [0, 1, 2].map((c) =>
    Math.exp(-(RAYLEIGH[c] * d[0] + MIE[c] * 1.11 * d[1] + OZONE[c] * d[2])),
  );
}

function smoothstep(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function transmittance(h, mu) {
  const r = EARTH_RADIUS + h;
  const horizonMu = -Math.sqrt(
    Math.max(0, 1 - (EARTH_RADIUS / r) * (EARTH_RADIUS / r)),
  );
  const top = atmosphereExit(h, mu);
  const depth = [0, 0, 0];
  const steps = 6;
  for (let i = 0; i < steps; i++) {
    const a = i / steps;
    const b = (i + 1) / steps;
    const t = (top * (a * a + b * b)) / 2;
    const dt = top * (b * b - a * a);
    const height = Math.sqrt(r * r + t * t + 2 * r * t * mu) - EARTH_RADIUS;
    const d = densities(Math.max(height, 0));
    for (let c = 0; c < 3; c++) depth[c] += d[c] * dt;
  }
  const occlusion = smoothstep(horizonMu - 0.01, horizonMu + 0.004, mu);
  return extinction(depth).map((v) => v * occlusion);
}

export function sunRadiance(sun) {
  return transmittance(VIEW_HEIGHT, sun[1]).map((v) => v * SUN_INTENSITY);
}

// Single scattering plus the same cheap multiple-scattering fill as the shader.
export function skyRadiance(view, sun, samples = 12) {
  const len = Math.hypot(view[0], Math.max(view[1], 0.0015), view[2]);
  const ray = [view[0] / len, Math.max(view[1], 0.0015) / len, view[2] / len];
  const mu = ray[0] * sun[0] + ray[1] * sun[1] + ray[2] * sun[2];
  const path = atmosphereExit(VIEW_HEIGHT, ray[1]);
  const r = EARTH_RADIUS + VIEW_HEIGHT;
  const rayleigh = [0, 0, 0];
  const mie = [0, 0, 0];
  const multiple = [0, 0, 0];
  const depth = [0, 0, 0];
  for (let i = 0; i < samples; i++) {
    const a = i / samples;
    const b = (i + 1) / samples;
    const t = (path * (a * a + b * b)) / 2;
    const dt = path * (b * b - a * a);
    const p = [ray[0] * t, r + ray[1] * t, ray[2] * t];
    const radius = Math.hypot(p[0], p[1], p[2]);
    const height = radius - EARTH_RADIUS;
    const d = densities(Math.max(height, 0));
    // Exact in-segment integration, as in atmosphere.wgsl.
    const ex = extinction(depth);
    for (let c = 0; c < 3; c++) depth[c] += d[c] * dt;
    const sunMu = (p[0] * sun[0] + p[1] * sun[1] + p[2] * sun[2]) / radius;
    const tr = transmittance(height, sunMu);
    const lifted = transmittance(height, sunMu + 0.06);
    for (let c = 0; c < 3; c++) {
      const tau = (RAYLEIGH[c] * d[0] + MIE[c] * 1.11 * d[1] + OZONE[c] * d[2]) * dt;
      const within = tau < 1e-4 ? 1 : (1 - Math.exp(-tau)) / tau;
      const light = tr[c] * ex[c] * within;
      rayleigh[c] += light * d[0] * dt;
      mie[c] += light * d[1] * dt;
      multiple[c] += lifted[c] * ex[c] * within * (d[0] * RAYLEIGH[c] + d[1] * MIE[c]) * dt;
    }
  }
  const g = 0.8;
  const rPhase = 0.0596831 * (1 + mu * mu);
  const mPhase =
    (0.1193662 * (1 - g * g) * (1 + mu * mu)) /
    ((2 + g * g) * Math.pow(Math.max(1 + g * g - 2 * g * mu, 0.0001), 1.5));
  return [0, 1, 2].map(
    (c) =>
      (rayleigh[c] * RAYLEIGH[c] * rPhase + mie[c] * MIE[c] * mPhase) *
        SUN_INTENSITY +
      multiple[c] * SUN_INTENSITY * 0.3,
  );
}

const luminance = (c) => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;

// Moonlight is sunlight at a tiny fraction of its intensity, too dim for
// colour vision: the eye sees only its luminance, cool-tinted (the Purkinje
// shift). Keep MOON_TINT equal to the one in sky.wgsl.
const MOON_TINT = [0.9, 1.01, 1.19];
const scotopic = (c) => MOON_TINT.map((t) => t * luminance(c));

// Moonlight: sunlight scaled by phase, lifted so a moonlit scene is readable.
function moonScale(moon, phase) {
  const lit = 0.5 - 0.5 * Math.cos(phase * Math.PI * 2);
  return 0.003 * lit * smoothstep(-0.02, 0.05, moon[1]);
}

// Everything the renderers need about light this frame, in exposed linear units.
// Weather shapes the skylight: a cloud deck turns the blue zenith into grey
// diffuse light, and rain thickens it into gloom. The direct sun stays
// unattenuated here (clouds' sunlit sides need it); each surface applies the
// cloud cover to its own direct term.
export function lightingAt(celestial, weather = null, shelter = 0, eye = EYE) {
  const night = smoothstep(1, 2, celestial.scene);
  const zenith = skyRadiance([0, 1, 0], celestial.sun, 5);
  // Adapt like an eye: hold the zenith steady through the golden hour, then
  // let the sky genuinely darken through civil twilight into night.
  const target =
    0.13 *
    (1 - 0.85 * smoothstep(0, -0.105, celestial.sun[1])) *
    (1 - 0.8 * smoothstep(-0.08, -0.2, celestial.sun[1]));
  // Dark adaptation is limited: deep twilight gets darker, not re-amplified.
  const cap = eye.cap + (8 - eye.cap) * smoothstep(-0.05, -0.21, celestial.sun[1]);
  const sun = sunRadiance(celestial.sun);
  // The eye meters the scene, not just the sky: as the sun lowers, the land
  // it lights horizontally dims far faster than the zenith, and the land
  // went murky while the sky held. Partly adapt to the ground's
  // illuminance (sun plus ~π × zenith for the dome) relative to a 40° sun,
  // capped, and hand over to the twilight curve once the sun has set.
  const ground =
    luminance(sun) * Math.max(celestial.sun[1], 0) + Math.PI * 1.9 * luminance(zenith);
  // grade: the hand-over runs on to the sun 9° down, and the cap is a
  // little higher. Handed over by 4°, the exposure fell to 0.59 in the
  // heart of dusk (sun 4° down) before the dark adaptation climbs from 6°,
  // and the land went muddy just when the blue hour should open it; now
  // 0.72-0.87 through dusk and 0.79 at sunset (was 0.70), day unchanged.
  const meter = Math.min(
    eye.meterCap,
    Math.pow(Math.max(1, GROUND_REFERENCE / Math.max(ground, 1e-6)), eye.meter),
  );
  const adapt = 1 + (meter - 1) * smoothstep(-0.16, 0.03, celestial.sun[1]);
  const cover = weather?.cover ?? 0;
  const rain = weather?.rain ?? 0;
  const gloom = 1 - 0.45 * smoothstep(0.3, 8, rain) - 0.12 * smoothstep(0.6, 1, cover);
  // Meter the land under cloud, as a camera does. A deck removes the direct
  // beam, and the ground under it receives a fifth of a clear noon's light.
  // Exposed for the zenith alone, the sky held a mid grey and the land sat
  // two stops under it: near-black woods under a dull sky. A photograph of
  // an overcast beach is exposed for the beach, and its sky goes pale and
  // bright. Recover most of the lost illuminance (not all: a storm stays
  // darker than a clear day), by the weather's cover, never by the passing
  // beam, so broken cloud cannot pump the exposure.
  const daylight = smoothstep(-0.06, 0.16, celestial.sun[1]);
  const deck = smoothstep(0.35, 0.9, cover);
  const skyShare = Math.PI * 1.9 * luminance(zenith);
  const clearGround = luminance(sun) * Math.max(celestial.sun[1], 0) + skyShare;
  const cloudGround = luminance(sun) * Math.max(celestial.sun[1], 0) * (1 - deck) + skyShare * (1 + cover * 0.45) * gloom;
  const weatherGain = Math.pow(Math.max(1, clearGround / Math.max(cloudGround, 1e-6)), eye.weather * daylight);
  // The eye opens under trees. `shelter` (0 open ground … 1 under dense
  // crowns, where the viewer stands; main.js eases it over seconds) gives
  // back up to SHELTER_OPEN of exposure by day, so a wood's interior is
  // seen as someone standing in it sees it, not as a beach camera does.
  const shelterGain = 1 + eye.shelter * Math.min(1, Math.max(0, shelter)) * daylight;
  const exposure = Math.min(cap, Math.max(0.08, (target / Math.max(luminance(zenith), 1e-6)) * adapt * weatherGain * shelterGain));
  const moonK = moonScale(celestial.moon, celestial.moonPhase);
  // Moonlit surfaces a little brighter than the sky ratio alone: the eye
  // adapts to the lit sand, and a full moon throws real shadows.
  const moon = scotopic(sunRadiance(celestial.moon)).map((v) => v * moonK * 0.95);
  const direct = sun.map((v, c) => (v + (moon[c] - v) * night) * exposure);
  const moonSky = scotopic(skyRadiance([0, 1, 0], celestial.moon, 4));
  // Airglow and starlight: the sky pass draws the dome at its floor
  // (0.004, 0.007, 0.014); the land takes 2.5× — the whole dome's worth,
  // seen by a fully dark-adapted eye — so a moonless beach still reads as
  // pale sand and dark scrub under a blue night, not black.
  const sky = zenith.map(
    (v, c) => (v + moonSky[c] * moonK * 0.6) * exposure + [0.01, 0.0175, 0.035][c] * night,
  );
  const grey = luminance(sky);
  const overcastSky = sky.map(
    (v, c) => (v + (grey * [0.96, 0.99, 1.05][c] - v) * Math.min(1, cover * 0.85)) * gloom,
  );
  return { exposure, direct, sky: overcastSky, night, gloom, cover };
}

// Horizon colour toward a heading, for fog and distant haze on the land layer.
export function horizonRadiance(celestial, direction, exposure) {
  const h = skyRadiance([direction[0], 0.02, direction[2]], celestial.sun, 8);
  return h.map((v) => v * exposure);
}

// The upper sky dome relative to the zenith radiance, per channel, on an
// equirectangular grid in the Three.js world frame (the land layer's frame:
// x = coast x, z = −coast y, see landscape.js). `width` columns and
// `width / 4` rows cover the sky from the horizon to the zenith, so the land
// layer can light itself from the whole sky (sun side warm, anti-sun blue),
// not one average colour. Exposure cancels: it is only recomputed when the
// sun moves. Returns a Float32Array of rows × width × 3.
export function skyDomeRatio(sun, width = 64) {
  const rows = width / 4;
  const zenith = skyRadiance([0, 1, 0], sun, 5);
  const out = new Float32Array(rows * width * 3);
  for (let j = 0; j < rows; j++) {
    // Rows from the horizon up, at texel centres of a width × width/2 map.
    const elevation = ((j + 0.5) / (rows * 2)) * Math.PI;
    const y = Math.sin(elevation);
    const across = Math.cos(elevation);
    for (let i = 0; i < width; i++) {
      // three's equirect: u = atan(z, x) / 2π + 0.5.
      const phi = ((i + 0.5) / width - 0.5) * Math.PI * 2;
      const wx = Math.cos(phi) * across;
      const wz = Math.sin(phi) * across;
      // World → celestial (east, up, north): the inverse of landscape.js's
      // updateDirection rotation.
      const localZ = -wz;
      const view = [(wx - localZ) * Math.SQRT1_2, y, (wx + localZ) * Math.SQRT1_2];
      const radiance = skyRadiance(view, sun, 5);
      const k = (j * width + i) * 3;
      // Capped as a whole, not per channel: a per-channel cap bleached the
      // red glow round a low sun to grey.
      const ratio = [0, 1, 2].map((c) => radiance[c] / Math.max(zenith[c], 1e-9));
      const cap = Math.min(1, 12 / Math.max(...ratio));
      for (let c = 0; c < 3; c++) out[k + c] = ratio[c] * cap;
    }
  }
  return out;
}

// Cosine and solid-angle weights for an equirectangular upper hemisphere.
// Returns radiance-equivalent irradiance (E / pi), as used by the mesh and
// water Lambertian terms. CIE overcast is normalized to unit E / pi.
export function skyDomeMean(dome, width, uniform = 0) {
  if (!dome) return [1, 1, 1];
  const rows = width / 4;
  const mean = [0, 0, 0];
  let total = 0;
  for (let j = 0; j < rows; j++) {
    const elevation = ((j + 0.5) / (rows * 2)) * Math.PI;
    const weight = Math.sin(elevation) * Math.cos(elevation);
    for (let i = 0; i < width; i++) {
      const k = (j * width + i) * 3;
      for (let c = 0; c < 3; c++) mean[c] += weight * dome[k + c];
      total += weight;
    }
  }
  return mean.map((v) => (v / total) * (1 - uniform) + uniform);
}

// Cache only incident light in unexposed units. Camera position and shadow
// anchors cannot alter the sky dome; quantization bounds weather rebuilds.
export function skyEnvironmentKey(domeKey, uniform, sky, bounce) {
  return `${domeKey}:${uniform.toFixed(2)}:${[...sky, ...bounce].map((v) => v.toPrecision(3)).join()}`;
}
