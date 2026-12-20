// The owner's tuning knobs (?tune=1): one table of controls, the resolve
// uniform's tune block, and the CPU-side light scaling. Every default is
// neutral: the picture is then exactly the untuned one.

export const TUNE_CONTROLS = [
  { group: "Camera", id: "exposure", label: "Exposure (stops)", min: -2, max: 2, step: 0.05, def: 0 },
  { group: "Camera", id: "contrast", label: "Contrast", min: 0.6, max: 1.8, step: 0.01, def: 1 },
  { group: "Camera", id: "black", label: "Black point (minus lifts shadows)", min: -0.1, max: 0.15, step: 0.005, def: 0 },
  { group: "Camera", id: "white", label: "White point (lower = brighter highlights)", min: 0.7, max: 1.3, step: 0.01, def: 1 },
  { group: "Camera", id: "saturation", label: "Saturation", min: 0, max: 2, step: 0.02, def: 1 },
  { group: "Camera", id: "vibrance", label: "Vibrance (lifts dull colours)", min: -0.5, max: 1.5, step: 0.02, def: 0 },
  { group: "Camera", id: "warmth", label: "White balance (cool - warm)", min: -1, max: 1, step: 0.02, def: 0 },
  { group: "Camera", id: "tint", label: "Tint (green - magenta)", min: -1, max: 1, step: 0.02, def: 0 },
  { group: "Camera", id: "film", label: "Film curve (colour opens up)", type: "toggle", def: 1 },
  { group: "Camera", id: "autoExposure", label: "Auto exposure (meters the view; may flicker)", type: "toggle", def: 0 },
  { group: "Camera", id: "meterStrength", label: "Auto exposure strength", min: 0, max: 1, step: 0.05, def: 0.5 },
  { group: "Print", id: "curve", label: "Print contrast (S-curve, x)", min: 0, max: 2, step: 0.05, def: 1 },
  { group: "Print", id: "toe", label: "Shadow depth (curve toe, x)", min: 0, max: 5, step: 0.1, def: 1 },
  { group: "Print", id: "photoVib", label: "Print vibrance (x)", min: 0, max: 2.5, step: 0.05, def: 1 },
  { group: "Light", id: "sun", label: "Sun strength", min: 0, max: 3, step: 0.05, def: 1 },
  { group: "Light", id: "sunWarm", label: "Sun warmth (cool - warm)", min: -1, max: 1, step: 0.02, def: 0 },
  { group: "Light", id: "sky", label: "Sky and ambient fill", min: 0, max: 3, step: 0.05, def: 1 },
  { group: "Light", id: "skyWarm", label: "Ambient colour (cool - warm)", min: -1, max: 1, step: 0.02, def: 0 },
  { group: "Light", id: "skyGrey", label: "Ambient colour toward neutral", min: 0, max: 1, step: 0.02, def: 0 },
  { group: "Light", id: "sunLowGrey", label: "Low sun: red - gold - white", min: -1, max: 1, step: 0.02, def: 0 },
  { group: "Leaves", id: "canopy", label: "Sun through leaves (shade glow, x)", min: 0, max: 3, step: 0.05, def: 1 },
  { group: "Leaves", id: "leafGlow", label: "Backlit leaf glow (x)", min: 0, max: 3, step: 0.05, def: 1 },
  { group: "Air", id: "haze", label: "Haze amount", min: 0, max: 4, step: 0.05, def: 1 },
  { group: "Air", id: "hazeBlue", label: "Haze colour (white - blue)", min: -1, max: 1, step: 0.02, def: 0 },
  { group: "Air", id: "farBlue", label: "Far blue tint strength", min: 0, max: 3, step: 0.05, def: 1 },
];

export const TUNE_DEFAULTS = Object.fromEntries(TUNE_CONTROLS.map((c) => [c.id, c.def]));

export function changedTune(values) {
  return Object.fromEntries(Object.entries(values).filter(([k, v]) => TUNE_DEFAULTS[k] !== undefined && Math.abs(v - TUNE_DEFAULTS[k]) > 1e-9));
}

// Not in the resolve's tune block: film and the meter are resolve switches,
// the light terms go to the lighting (applyLightTune).
const OUTSIDE_BLOCK = new Set(["film", "autoExposure", "meterStrength", "sun", "sunWarm", "sky", "skyWarm", "skyGrey", "sunLowGrey", "canopy", "leafGlow", "haze", "hazeBlue", "farBlue"]);
export function tuneIsNeutral(values) {
  return TUNE_CONTROLS.every((c) => OUTSIDE_BLOCK.has(c.id) || Math.abs((values[c.id] ?? c.def) - c.def) < 1e-9);
}

// 16 floats: [on, curve, toe, vibrance] (print curve scales, tone.wgsl), [gain rgb, 0], [contrast, saturation, vibrance, 0], [black, white, 0, 0].
export function packTune(values, out = new Float32Array(16)) {
  out.fill(0);
  if (tuneIsNeutral(values)) return out;
  const v = { ...TUNE_DEFAULTS, ...values };
  const ev = 2 ** v.exposure;
  // Warm raises red and lowers blue; tint raises green against red and blue.
  const w = v.warmth * 0.25, t = v.tint * 0.2;
  out[0] = 1;
  out[1] = v.curve; out[2] = v.toe; out[3] = v.photoVib;
  out[4] = ev * (1 + w) * (1 + t * 0.5); out[5] = ev * (1 - t); out[6] = ev * (1 - w) * (1 + t * 0.5);
  out[8] = v.contrast; out[9] = v.saturation; out[10] = v.vibrance;
  out[12] = v.black; out[13] = v.white;
  return out;
}

const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const warmMul = (k) => [1 + 0.3 * k, 1 + 0.05 * k, 1 - 0.3 * k];
const towardGrey = (c, k) => { const y = lum(c); return c.map((v) => v + (y - v) * k); };

// A tuned copy of the frame's lighting, or the same object when nothing is moved.
export function applyLightTune(lighting, values) {
  const v = values;
  if (!v || (v.sun === 1 && v.sunWarm === 0 && v.sky === 1 && v.skyWarm === 0 && v.skyGrey === 0 && v.haze === 1 && v.hazeBlue === 0 && v.farBlue === 1
    && (v.sunLowGrey ?? 0) === 0 && (v.canopy ?? 1) === 1 && (v.leafGlow ?? 1) === 1)) return lighting;
  // Low sun only (as lighting.js SUN_LOW_GREY): minus puts back the model's red, plus greys it toward white.
  const sunY = lighting.sunWorld?.[1] ?? 1;
  const low = 1 - Math.min(1, Math.max(0, (sunY - 0.04) / 0.36));
  const lowK = (v.sunLowGrey ?? 0) * low * low * (3 - 2 * low);
  const sw = warmMul(v.sunWarm), aw = warmMul(v.skyWarm);
  const amb = (c) => towardGrey(c, v.skyGrey).map((x, i) => x * v.sky * aw[i]);
  const hazeCol = (c) => {
    const y = lum(c);
    const blue = [y * 0.8, y * 0.95, y * 1.4], white = [y, y, y];
    const target = v.hazeBlue >= 0 ? blue : white;
    const k = Math.abs(v.hazeBlue);
    return c.map((x, i) => x + (target[i] - x) * k);
  };
  return {
    ...lighting,
    sunColor: towardGrey(lighting.sunColor, lowK).map((x, i) => Math.max(0, x * v.sun * sw[i])),
    lightScale: [v.canopy ?? 1, v.leafGlow ?? 1, 0, 0],
    skySH: lighting.skySH.map(amb),
    canopyLight: amb(lighting.canopyLight),
    fogDensity: lighting.fogDensity * v.haze,
    hazeToward: hazeCol(lighting.hazeToward),
    hazeAway: hazeCol(lighting.hazeAway),
    skyZenith: lighting.skyZenith.map((x, i) => { const y = lum(lighting.skyZenith); return y + (x - y) * v.farBlue; }),
  };
}
