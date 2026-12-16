// Standalone Skycope atmosphere, sun, 9-coefficient sky SH, haze and wind
// evaluator for src/core/, matching src/landscape.js (updateDirection,
// updateLighting, buildEnvironment) and src/forest.js (updateWind).
import * as THREE from "three";
import { dateAtCapeMinutes, skyAt } from "../astronomy.js";
import { presetWeather } from "../weather-panel.js";
import { lightingAt, horizonRadiance, skyDomeRatio, skyDomeMean } from "../sunlight.js";
import { toneAdapt } from "../tone-glsl.js";

const NIGHT_LAND = { key: 0.25, moon: 0.3, fill: 4.5 };
const MOON_KEY = [0.62, 0.74, 1.0];
const ENVIRONMENT = { chroma: 0.5, lowChroma: 1.35, violet: 0.15, hide: 0.6, lowHide: 0.25, sunHide: 0.05 };
const TWILIGHT_TINT = [0.797, 1.036, 1.245];

function smoothstep(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// Compute the exact 9 spherical-harmonic coefficients of the Skycope sky dome
// in Three.js world space (identical to src/landscape.js buildEnvironment).
export function computeSkySH(domeRatio, skyUnit, bounceUnit, uniform, sunDirection, night, cover, width = 64) {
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

// Computes full Skycope lighting state for a given Cape Town minute-of-day and
// weather preset ("clear" | "storm" | "overcast" | ...). Cached by key.
export function evaluateLighting({ minutes = 750, weatherName = "clear", shelter = 0 } = {}) {
  const cacheKey = `${minutes}:${weatherName}:${shelter.toFixed(2)}`;
  if (lightingCache.has(cacheKey)) return lightingCache.get(cacheKey);

  // Use a fixed Cape summer reference date so benchmarks are reproducible across runs.
  const refDate = new Date("2026-12-16T10:00:00Z");
  const date = dateAtCapeMinutes(minutes, refDate);
  const celestial = skyAt(date);
  const weather = presetWeather(weatherName) ?? presetWeather("clear");
  const cover = weather.cover;
  const rain = weather.rain;
  const lighting = lightingAt(celestial, weather, shelter);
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

  // Cloud beam transmission approximation matching clear / storm presets.
  const beam = 1 - smoothstep(0.35, 0.95, cover) * 0.96;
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
  const sunColor = sunRgb.map((v) => v * sunIntensity);

  const exposure = Math.max(lighting.exposure, 1e-6);
  const nightFill = 1 + night * NIGHT_LAND.fill;
  const uniform = Math.max(night, cover * 0.72);
  const deckSky = 1 + cover * 0.45 + 0.5 * smoothstep(0.6, 0.95, cover);
  const domeRatio = skyDomeRatio(celestial.sun, 64);
  const domeMean = skyDomeMean(domeRatio, 64, uniform);
  const sky = lighting.sky.map((v, i) => v * (domeMean[i] * (1 - uniform) + uniform) * deckSky);
  const skyUnit = lighting.sky.map((v) => (v * deckSky) / exposure);
  const bounceUnit = lighting.direct.map(
    (v, i) => ((v * Math.max(sunWorld[1], 0) * beam / Math.PI + sky[i]) * [0.21, 0.2, 0.165][i]) / exposure,
  );
  const sh = computeSkySH(domeRatio, skyUnit, bounceUnit, uniform, celestial.sun, night, cover, 64);
  const shScale = exposure * nightFill;
  const skySH = sh.coefficients.map((c) => [c.x * shScale, c.y * shScale, c.z * shScale]);

  const canopyLight = lighting.direct.map(
    (v, i) => (v * (0.35 + 0.65 * Math.max(sunWorld[1], 0)) * beam) / Math.PI + sky[i],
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
  const fogDensity = (0.0024 + 0.0022 * smoothstep(0.35, 1, cover) + 0.0015 * dusk + Math.min(rain, 6) * 0.0005) * (1 - 0.35 * night);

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
    toneAdapt: toneAdapt(night, cover),
    sunWorld,
    sunColor,
    skySH,
    canopyLight,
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
  };
  lightingCache.set(cacheKey, result);
  return result;
}
