// Standalone Skycope atmosphere, sun, 9-coefficient sky SH, haze and wind
// evaluator for src/core/, matching src/landscape.js (updateDirection,
// updateLighting, buildEnvironment) and src/forest.js (updateWind).
import * as THREE from "three";
import { dateAtCapeMinutes, skyAt } from "../astronomy.js";
import { presetWeather } from "../weather-panel.js";
import { lightingAt, horizonRadiance, skyDomeRatio, skyDomeMean, EYE } from "../sunlight.js";
import { swellUniform } from "../swell.js";
import { toneAdapt } from "../tone-glsl.js";

export function shelterFromOpen(open) {
  return Math.min(1, Math.max(0, (1 - open) / 0.7));
}

const NIGHT_LAND = { key: 0.25, moon: 0.3, fill: 6.2 };
const MOON_KEY = [0.62, 0.74, 1.0];
const ENVIRONMENT = { chroma: 0.5, lowChroma: 1.35, violet: 0.15, hide: 0.6, lowHide: 0.25, sunHide: 0.05 };
const TWILIGHT_TINT = [0.797, 1.036, 1.245];
// The blue hour's lift of the land's sky fill (x at half night) and how far
// it leans to TWILIGHT_TINT (1: fully).
const BLUE_HOUR = { lift: 1.0, cool: 1.0 };

const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

function smoothstep(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// Compute the exact 9 spherical-harmonic coefficients of the Skycope sky dome
// in Three.js world space (identical to src/landscape.js buildEnvironment).
// envOut (optional, width × width/2 × 4 floats, rows from the nadir up):
// the environment's radiance itself, as landscape.js buildEnvironment
// writes it, for what mirrors it sharply (the swash film).
export function computeSkySH(domeRatio, skyUnit, bounceUnit, uniform, sunDirection, night, cover, width = 64, envOut = null) {
  const height = width / 2;
  const rows = width / 4;
  const cell = ((Math.PI * 2) / width) * (Math.PI / height);
  const [sx, sy, sz] = sunDirection;
  const low = (1 - smoothstep(0.17, 0.42, sy)) * (1 - night);
  const twilight = smoothstep(0.01, 0.08, -sy) * (1 - night);
  const chroma = (ENVIRONMENT.chroma + (ENVIRONMENT.lowChroma - ENVIRONMENT.chroma) * low) * (1 - 0.3 * twilight);
  const blueHour = TWILIGHT_TINT.map((t) => 1 + (t - 1) * twilight);
  const sunX = (sx + sz) * Math.SQRT1_2;
  const sunZ = (sx - sz) * Math.SQRT1_2;
  const sunFlat = Math.hypot(sunX, sunZ) || 1;

  const sh = new THREE.SphericalHarmonics3();
  const shBasis = new Array(9).fill(0);
  const shDirection = new THREE.Vector3();
  const rgb = [0, 0, 0];

  for (let j = 0; j < height; j++) {
    const elevation = ((j + 0.5) / height - 0.5) * Math.PI;
    const up = Math.sin(elevation);
    const cie = (1 + 2 * Math.max(up, 0)) / 3 / (7 / 9);
    const skyRow = Math.min(rows - 1, Math.max(0, j - rows));
    const ground = smoothstep(0.0, 0.12, -up);
    const hideRow = up > 0 ? 1 - smoothstep(0, 0.34, up) : 0;
    const across = Math.cos(elevation);
    for (let i = 0; i < width; i++) {
      const k = (skyRow * width + i) * 3;
      const phi = ((i + 0.5) / width - 0.5) * Math.PI * 2;
      shDirection.set(Math.cos(phi) * across, up, Math.sin(phi) * across);
      THREE.SphericalHarmonics3.getBasisAt(shDirection, shBasis);
      const sunward = smoothstep(0, 0.6, (Math.cos(phi) * sunX + Math.sin(phi) * sunZ) / sunFlat);
      const lowHide = ENVIRONMENT.lowHide + (ENVIRONMENT.sunHide - ENVIRONMENT.lowHide) * sunward;
      const hide = hideRow * (ENVIRONMENT.hide + (lowHide - ENVIRONMENT.hide) * low);
      for (let c = 0; c < 3; c++) {
        const clearRatio = domeRatio[k + c] / (1 + Math.max(domeRatio[k + c] - 1, 0) * cover * 0.6);
        const sky1 = skyUnit[c] * (clearRatio * (1 - uniform) + cie * uniform);
        const seen = sky1 + (bounceUnit[c] * 1.2 - sky1) * hide;
        rgb[c] = seen + (bounceUnit[c] - seen) * ground;
      }
      for (let c = 0; c < 3; c++) rgb[c] *= blueHour[c];
      const luma = rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
      const lean = Math.max(rgb[2] - luma, 0) * ENVIRONMENT.violet * low * (1 - 0.6 * twilight);
      rgb[0] += lean;
      rgb[1] -= (lean * 0.2126) / 0.7152;
      for (let c = 0; c < 3; c++) {
        const radiance = Math.max(0, luma + (rgb[c] - luma) * chroma);
        if (envOut) envOut[(j * width + i) * 4 + c] = radiance;
        const weight = radiance * cell * across;
        for (let b = 0; b < 9; b++) {
          sh.coefficients[b].setComponent(c, sh.coefficients[b].getComponent(c) + shBasis[b] * weight);
        }
      }
    }
  }
  return sh;
}

// Reference JS evaluator for Three.js shGetIrradianceAt(normal, sh) — mirrors
// the exact constants in src/core/shaders/shade-common.wgsl.
export function evalSkySH(normal, coeffs) {
  const [x, y, z] = normal;
  let r = 0, g = 0, b = 0;
  const add = (i, w) => {
    r += coeffs[i][0] * w;
    g += coeffs[i][1] * w;
    b += coeffs[i][2] * w;
  };
  // Band 0: PI * 0.282095 = 0.886227
  add(0, 0.886227);
  // Band 1: (2*PI/3) * 0.488603 = 1.023328
  add(1, 1.023328 * y);
  add(2, 1.023328 * z);
  add(3, 1.023328 * x);
  // Band 2: (PI/4) * Y_2m
  add(4, 0.858086 * x * y);
  add(5, 0.858086 * y * z);
  add(6, 0.743125 * z * z - 0.247708);
  add(7, 0.858086 * x * z);
  add(8, 0.429043 * (x * x - y * y));
  return [Math.max(0, r), Math.max(0, g), Math.max(0, b)];
}

const lightingCache = new Map();
// The sky's environment and its harmonics at unit exposure, per hour and
// weather: 2.7 ms to sum. The cover over the cat only changes the exposure,
// which scales them, so walking in and out of the trees reuses them.
const skyUnitCache = new Map();
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 1e-6 * Math.max(Math.abs(v), 1e-3));

// Computes full Skycope lighting state for a given Cape Town minute-of-day and
// weather preset ("clear" | "storm" | "overcast" | ...). Cached by key.
// Clear-day balance: the sky's light lower against the sun. Noon sun to
// open sky was 4.2 : 1 here; a clear day is 6 to 8 : 1, which is what
// gives plants and ground their lit and shaded sides (Sky's live/current
// pair, 18 Dec). Luminance only: the hue is left to the white balance.
const DAY_SKY_SCALE = 0.32;
// Shade is lit by more than the blue dome: trees, rock and ground round it
// grey its light. Without this, open shade (blue/green 1.5) and the forest
// floor (0.88 over the frame, photos 28-29 about 0.62) came out blue.
const SKY_FILL_GREY = 0.15;
// White balance, as a camera in daylight sets it: a grey card under the
// noon sun and sky comes out grey, so open shade (sky alone) reads slightly
// blue and low sun stays golden (eased out below 30 degrees and under
// cloud). Without it the sun came out yellow (blue/green 0.82), and the
// grade's saturation turned every grey-green leaf and the sand lime and
// orange (Opus H's silver bush, 18 Dec).
const WHITE_BALANCE_SUN = [0.12, 0.5];
// How far that correction goes at a low sun (none by high day, where the
// camera is on its daylight preset so the sun reads warm against blue
// shade): a full correction made noon neutral and grey; none at sunset
// left sand and rock red-orange instead of gold.
const WHITE_BALANCE_LOW = 0.55;
const SUN_LOW_GREY = 0.45;
// The sky model's ground: what lies below every point, before the bounced
// light knows better. Was 20% grey-brown; open ground here is mostly plants
// and shade over soil, nearer 14%, and the side light it gave flattened
// every plant. The bounced light puts the bright sand back where it is.
const GROUND_BOUNCE = [0.15, 0.14, 0.115];
// The joined frame's eye opens further under trees than the live game's
// (+0.85 EV under a closed canopy against +0.5): photo 29's wood floor and
// trunks sit at value 0.33 median, ours sat at 0.20. world.js passes the
// same eye, so the sky and sea seen through the leaves open with the land.
export const JOINED_EYE = { ...EYE, shelter: 0.8 };
// The eye adapts to the land it looks at, not only to the sky: under cloud,
// at dawn and dusk the land's light falls 1 to 2 EV below a clear noon's
// (after the global exposure) and every plant went near black while the sky
// held. The land's light is opened by LAND_EYE.share of that loss, at most
// LAND_EYE.most EV, none by night (the night has its own dark-adapted eye).
// The sky, the sea and the haze keep the global exposure, so far land fades
// into a sky of its own brightness. ref: the exposed land illuminance
// (luminance; see landY) of a clear noon.
const LAND_EYE = { ref: 3.0, share: 0.8, most: 1.2 };

export function evaluateLighting({ minutes = 750, weatherName = "clear", shelter = 0, seed = 1847 } = {}) {
  const cacheKey = `${minutes}:${weatherName}:${shelter.toFixed(2)}:${seed}`;
  if (lightingCache.has(cacheKey)) return lightingCache.get(cacheKey);

  // Use a fixed Cape summer reference date so benchmarks are reproducible across runs.
  const refDate = new Date("2026-12-16T10:00:00Z");
  const date = dateAtCapeMinutes(minutes, refDate);
  const celestial = skyAt(date);
  const weather = presetWeather(weatherName) ?? presetWeather("clear");
  const cover = weather.cover;
  const rain = weather.rain;
  const lighting = lightingAt(celestial, weather, shelter, JOINED_EYE);
  const night = smoothstep(1, 2, celestial.scene);

  // Sun direction in Three.js world space (exact match to landscape.js:816-823).
  const moon = celestial.moon.slice();
  if (moon[1] < 0.42) moon[1] = 0.42 + (moon[1] - 0.42) * 0.15;
  const moonLen = Math.hypot(moon[0], moon[1], moon[2]) || 1;
  const dir = [
    celestial.sun[0] + (moon[0] / moonLen - celestial.sun[0]) * night,
    celestial.sun[1] + (moon[1] / moonLen - celestial.sun[1]) * night,
    celestial.sun[2] + (moon[2] / moonLen - celestial.sun[2]) * night,
  ];
  const dLen = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  const dx = dir[0] / dLen, dy = dir[1] / dLen, dz = dir[2] / dLen;
  const localX = (dx + dz) * Math.SQRT1_2;
  const localZ = (-dx + dz) * Math.SQRT1_2;
  const swLen = Math.hypot(localX, dy, -localZ) || 1;
  const sunWorld = [localX / swLen, dy / swLen, -localZ / swLen];

  // Cloud beam transmission matching landscape.js:478 (0 under a closed deck).
  const beamFloor = 0.07 * (1 - smoothstep(0.6, 0.95, cover));
  const beam = beamFloor + (1 - beamFloor) * (1 - smoothstep(0.35, 0.95, cover));
  const [dr, dg, db] = lighting.direct;
  const peak = Math.max(dr, dg, db, 1e-6);
  let sunRgb = [dr / peak, dg / peak, db / peak];
  let sunIntensity = peak * beam;
  const moonUp = smoothstep(-0.02, 0.15, celestial.moon[1]);
  const moonLit = 0.5 - 0.5 * Math.cos((celestial.moonPhase ?? 0.5) * Math.PI * 2);
  const nightKey = night * (NIGHT_LAND.key + NIGHT_LAND.moon * moonUp * moonLit) * (1 - 0.6 * cover);
  if (nightKey > sunIntensity) {
    const k = sunIntensity / nightKey;
    sunRgb = sunRgb.map((v, i) => v * k + MOON_KEY[i] * (1 - k));
    sunIntensity = nightKey;
  }
  // Warm sun, cool open shade (photos 03, 29): by clear day the eye sees the
  // sun a little warmer and the sky's light in shade a little bluer than a
  // flat white balance gives; luminance kept, faded out by cloud and night.
  const balance = (1 - night) * (1 - smoothstep(0.35, 0.9, cover));
  let sunColor = sunRgb.map((v) => v * sunIntensity);

  const exposure = Math.max(lighting.exposure, 1e-6);
  const nightFill = 1 + night * NIGHT_LAND.fill;
  const uniform = Math.max(night, cover * 0.72);
  const deckSky = 1 + cover * 0.45 + 0.5 * smoothstep(0.6, 0.95, cover);
  const unitKey = `${minutes}:${weatherName}:${seed}`;
  let unit = skyUnitCache.get(unitKey);
  const domeRatio = unit?.domeRatio ?? skyDomeRatio(celestial.sun, 64);
  const domeMean = skyDomeMean(domeRatio, 64, 0);
  const sky = lighting.sky.map((v, i) => v * (domeMean[i] * (1 - uniform) + uniform) * deckSky);
  const skyY = 0.2126 * lighting.sky[0] + 0.7152 * lighting.sky[1] + 0.0722 * lighting.sky[2];
  const skyUnit = lighting.sky.map((v) => ((v + (skyY - v) * SKY_FILL_GREY * balance) * deckSky * (1 + (DAY_SKY_SCALE - 1) * balance)) / exposure);
  const bounceUnit = lighting.direct.map(
    (v, i) => ((v * Math.max(sunWorld[1], 0) * beam / Math.PI + sky[i]) * GROUND_BOUNCE[i]) / exposure,
  );
  if (!unit || !near(skyUnit, unit.skyUnit) || !near(bounceUnit, unit.bounceUnit)) {
    const env = new Float32Array(64 * 32 * 4);
    const sh = computeSkySH(domeRatio, skyUnit, bounceUnit, uniform, celestial.sun, night, cover, 64, env);
    unit = { domeRatio, skyUnit, bounceUnit, sh, env };
    if (skyUnitCache.size > 64) skyUnitCache.clear();
    skyUnitCache.set(unitKey, unit);
  }
  const { sh, env } = unit;
  const shScale = exposure * nightFill;
  // Blue hour (low-light.md step 3; photos 15 and 23): after sunset the
  // whole sky still lights the land, cool and even, so near things read and
  // nothing goes black. Live's fill drops between the sun's and the night's;
  // here it is lifted and cooled there, most at half night, none by day or
  // at full night. Once a frame: the SH and the film map carry it.
  const blueHour = 4 * night * (1 - night) * BLUE_HOUR.lift;
  const shTint = TWILIGHT_TINT.map((t) => 1 + blueHour * (1 + (t - 1) * BLUE_HOUR.cool));
  let skySH = sh.coefficients.map((c) => [c.x * shScale * shTint[0], c.y * shScale * shTint[1], c.z * shScale * shTint[2]]);
  const wbOn = balance * WHITE_BALANCE_LOW * (1 - smoothstep(WHITE_BALANCE_SUN[0], WHITE_BALANCE_SUN[1], celestial.sun[1]));
  const card = evalSkySH([0, 1, 0], skySH).map((e, i) => (sunColor[i] * Math.max(sunWorld[1], 0) + e) / Math.PI);
  const cardY = 0.2126 * card[0] + 0.7152 * card[1] + 0.0722 * card[2];
  const wb = card.map((c) => 1 + (cardY / Math.max(c, 1e-6) - 1) * wbOn);
  sunColor = sunColor.map((v, i) => v * wb[i]);
  // A low sun's light is less saturated to the eye and the camera than the
  // atmosphere model's transmittance: chroma pulled toward its luminance,
  // so lit faces go gold and the sky keeps the colour.
  const sunLow = balance * (1 - smoothstep(0.04, 0.4, celestial.sun[1]));
  const sunY = lum(sunColor);
  sunColor = sunColor.map((v) => v + (sunY - v) * SUN_LOW_GREY * sunLow);
  skySH = skySH.map((c) => c.map((v, i) => v * wb[i]));
  // Measured in the open (shelter 0): the shelter's own opening is the eye's.
  const open = shelter > 0 ? evaluateLighting({ minutes, weatherName, shelter: 0, seed }) : null;
  // A low sun is metered on the faces turned to it as much as on the flat:
  // the eye meets lit trunks, bushes and rock faces (golden hour stays as it was).
  const sunUp = Math.max(sunWorld[1], 0);
  const sunTerm = sunUp > 0 ? Math.max(sunUp, 0.5 * (sunUp + Math.sqrt(1 - sunUp * sunUp))) : 0;
  const landY = open ? open.landY : lum(sunColor) * sunTerm + lum(evalSkySH([0, 1, 0], skySH));
  const landEV = Math.min(LAND_EYE.most, LAND_EYE.share * Math.max(0, Math.log2(LAND_EYE.ref / Math.max(landY, 1e-6)))) * (1 - night);
  const landGain = 2 ** landEV;
  sunColor = sunColor.map((v) => v * landGain);
  skySH = skySH.map((c) => c.map((v) => v * landGain));
  // The environment map at the SH's scale, as half floats (64 × 32 rgba).
  const filmEnv = new Uint16Array(64 * 32 * 4);
  for (let i = 0; i < env.length; i++) filmEnv[i] = (i & 3) === 3 ? 0x3c00 : THREE.DataUtils.toHalfFloat(Math.min(env[i] * shScale * shTint[i & 3] * wb[i & 3] * landGain, 65000));

  // The foam's and the spray's light (landscape.js foamLight).
  const foamLight = lighting.direct.map((v, i) => ((v * Math.max(sunWorld[1], 0) * beam) / Math.PI + sky[i] * 1.1) * wb[i]);
  const skyMeanY = 0.2126 * sky[0] + 0.7152 * sky[1] + 0.0722 * sky[2];
  const canopyLight = lighting.direct.map(
    (v, i) => ((v * (0.35 + 0.65 * Math.max(sunWorld[1], 0)) * beam) / Math.PI + (sky[i] + (skyMeanY - sky[i]) * SKY_FILL_GREY * balance) * shTint[i]) * wb[i] * landGain,
  );

  // Horizon haze toward and away from sun (exact match to landscape.js:430-435, 965-974).
  const towardRaw = Math.hypot(celestial.sun[0], celestial.sun[2]) > 1e-4
    ? [celestial.sun[0], 0, celestial.sun[2]]
    : [1, 0, 0];
  const tNorm = Math.hypot(towardRaw[0], towardRaw[2]);
  const hTowardUnit = horizonRadiance(celestial, [towardRaw[0] / tNorm, 0, towardRaw[2] / tNorm], 1);
  const hAwayUnit = horizonRadiance(celestial, [-towardRaw[0] / tNorm, 0, -towardRaw[2] / tNorm], 1);
  const deck = smoothstep(0.55, 1, cover);
  const domeLuma = lighting.sky[0] * 0.2126 + lighting.sky[1] * 0.7152 + lighting.sky[2] * 0.0722;
  const deckLuma = domeLuma * (2.2 - 0.8 * smoothstep(0.3, 8, rain));
  const mapHaze = (h) => h.map((v, i) => {
    const c = v * exposure * lighting.gloom;
    return c + (deckLuma * [0.95, 0.975, 1][i] - c) * deck;
  });
  const hazeToward = mapHaze(hTowardUnit);
  const hazeAway = mapHaze(hAwayUnit);

  const dusk = (1 - smoothstep(0.02, 0.25, celestial.sun[1])) * (1 - night);
  const fogDensity = (0.0024 + 0.0022 * smoothstep(0.35, 1, cover) + 0.0015 * dusk + Math.min(rain, 6) * 0.0005) * (1 - 0.35 * night)
    // Under the trees the air near the eye gets little sky to scatter: a
    // full clear-day veil there turned near trunks milky (Sky, 18 Dec).
    * (1 - 0.65 * shelter);

  // Sky zenith/horizon linear HDR colours for the sky-coloured clear behind the island.
  const skyZenith = lighting.sky.map((v) => v * (1 + cover * 0.3));
  const skyHorizon = hazeAway.map((v, i) => (v + hazeToward[i]) * 0.5);

  // Wind speed & direction (exact match to forest.js:365-372).
  const wind = weather.wind;
  const windSpeed = Math.hypot(wind[0], wind[1]);
  const breezeStrength = Math.min(1.5, 0.15 + windSpeed / 8);
  const breezeDir = windSpeed > 0.5 ? [wind[0] / windSpeed, wind[1] / windSpeed] : [0.9, -0.436];

  const result = {
    minutes,
    weatherName,
    cover,
    rain,
    night,
    exposure,
    whiteBalance: wb,
    landY,
    landGain,
    toneAdapt: toneAdapt(night, cover),
    sunWorld,
    sunColor,
    skySH,
    filmEnv,
    canopyLight,
    foamLight,
    hazeToward,
    hazeAway,
    fogDensity,
    skyZenith,
    skyHorizon,
    wind,
    windSpeed,
    breezeStrength,
    breezeDir,
    rainWetness: rain > 0 ? Math.min(1, 0.35 + rain * 0.08) : 0,
    rainFilm: rain > 0 ? Math.min(1, 0.2 + rain * 0.09) : 0,
    swell: swellUniform(seed, wind),
  };
  if (lightingCache.size > 256) lightingCache.clear();
  lightingCache.set(cacheKey, result);
  return result;
}
