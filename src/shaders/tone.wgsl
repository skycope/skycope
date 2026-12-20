// The one tonemap, shared by both canvases: the WebGPU sky and sea
// (water.wgsl calls `tonemap`) and the Three.js land layer, whose GLSL
// CustomToneMapping is generated from the block between the `glsl` markers
// below (src/tone-glsl.js; tests/tone.test.js checks the translation). Edit
// it here only. Write it in the subset both languages share: typed `let` and
// `var`, float literals with a decimal point, no `select`.
//
// Khronos PBR Neutral: linear through the midtones (colours stay as the
// materials and light make them, shadows stay open and lifted by skylight,
// as in a photograph, not crushed by a filmic S-curve), with a smooth
// shoulder so the sun disc and glints roll off to white instead of clipping.
// Every blend before it happens in linear light.
//
// `adapt` (tone_adapt) is the eye's state. 0 to 1 is dark adaptation: by
// moonlight the rods take over, colour fades and what is left shifts toward
// blue-green (their 507 nm peak, the Purkinje shift). 0 to -1 is a camera's
// white balance under a full cloud deck: cool and neutral, with the greens
// rich (no sun to bleach them), instead of the warm albedos turning the
// whole land khaki.

// TONE_GAIN is the camera's exposure on the eye's metered light, set as a
// camera meters a sunny scene with deep shade in it: sunlit sand bright but
// below the shoulder, so it keeps its cream and its grain (photos 03, 11,
// 12), the shade left dark. At 1.85 sunlit sand sat in the shoulder, which
// greys what it compresses, and the whole frame read pale.
// glsl: begin
export const TONE_GAIN: f32 = 1.8;
const VIBRANCE: f32 = 0.14;
// A camera's colour channels each answer light on a steeper curve than its
// luminance does, so colour ratios open up in log space by this power;
// greys are unchanged and no channel is driven to zero.
const FILM_SAT: f32 = 1.5;
const OVERCAST_BALANCE: vec3f = vec3f(0.97, 1.0, 1.045);
const OVERCAST_VIBRANCE: f32 = 0.22;
fn tone_curve(hdr: vec3f, adapt: f32) -> vec3f {
  let rods: f32 = clamp(adapt, 0.0, 1.0);
  let overcast: f32 = clamp(-adapt, 0.0, 1.0);
  var color: vec3f = max(hdr * TONE_GAIN * mix(vec3f(1.0), OVERCAST_BALANCE, overcast), vec3f(0.0));
  // Bright things (the Moon's disc, glints) still reach the cones.
  let scotopic: f32 = dot(color, vec3f(0.06, 0.56, 0.38));
  // Warm light at night is lamp, lantern, window or wisp light: it keeps its
  // gold against the blue. Only bright warm light: a tabby coat or fallen
  // leaves under the moon are as dim as the sand round them, and go blue
  // with it instead of glowing orange.
  let warm: f32 = clamp((color.r - color.b) / max(color.r, 1e-4), 0.0, 1.0);
  // Flame light (a lantern's pool on timber, fur and sand) is far warmer
  // than anything the Moon or the stars light: hue (r - b) / r above ~0.75,
  // where a moonlit tabby sits near 0.5 and moonlit leaves are green. It is
  // seen in colour down to a far dimmer level (the cones' threshold is a
  // few hundredths of a candela, a lamp's pool metres out is well above
  // it). Without this the pool a metre from the boat's lantern went the
  // same blue-grey as the starlit sea round it, and the lantern read as a
  // point with no light. Red paint under starlight stays dark: its rod
  // signal is below the floor here.
  let flame: f32 = smoothstep(0.7, 0.88, warm) * smoothstep(0.004, 0.03, scotopic);
  let cones: f32 = max(smoothstep(0.18, 0.55, warm) * smoothstep(0.08, 0.3, scotopic), flame);
  color = mix(color, vec3f(0.72, 0.9, 1.35) * scotopic, rods * 0.6 * (1.0 - smoothstep(0.25, 1.5, scotopic)) * (1.0 - 0.9 * cones));
  let film_y: f32 = max(dot(color, vec3f(0.2126, 0.7152, 0.0722)), 0.000001);
  let film: vec3f = film_y * pow(max(color, vec3f(0.000001)) / film_y, vec3f(FILM_SAT));
  color = mix(color, film * film_y / max(dot(film, vec3f(0.2126, 0.7152, 0.0722)), 0.000001), 1.0 - rods);
  // The toe, half taken off each channel by the lowest one (Khronos) and
  // half on luminance, scaling the three alike. All by the lowest stripped
  // blue and doubled the colour of every shade (grey-green leaves lime,
  // shade teal: Opus H's silver bush, 18 Dec); all on luminance crushed
  // shaded greens to black. Greys are as before, as are the shoulder and
  // its join.
  let toe_low: f32 = min(min(color.r, min(color.g, color.b)), 0.1);
  let by_low: vec3f = color - toe_low * (0.8 - 4.0 * toe_low);
  let toe_y: f32 = dot(color, vec3f(0.2126, 0.7152, 0.0722));
  let toe: f32 = min(toe_y, 0.1);
  let by_y: vec3f = color * max(1.0 - toe * (0.8 - 4.0 * toe) / max(toe_y, 0.00001), 0.0);
  color = max(0.5 * (by_low + by_y), vec3f(0.0));
  let peak: f32 = max(color.r, max(color.g, color.b));
  if (peak >= 0.76) {
    let new_peak: f32 = 1.0 - 0.0576 / (peak - 0.52);
    color *= new_peak / peak;
    color = mix(color, vec3f(new_peak), 1.0 - 1.0 / (0.15 * (peak - new_peak) + 1.0));
  }
  // A camera's picture profile: vibrance lifts muted colours (sky, leaves,
  // sand) and leaves saturated ones be; more under cloud, where foliage is
  // at its richest. Off by moonlight.
  let luma: f32 = dot(color, vec3f(0.2126, 0.7152, 0.0722));
  let top: f32 = max(color.r, max(color.g, color.b));
  let chroma: f32 = (top - min(color.r, min(color.g, color.b))) / max(top, 1e-4);
  let vibrance: f32 = mix(VIBRANCE, OVERCAST_VIBRANCE, overcast);
  return max(vec3f(luma) + (color - luma) * (1.0 + vibrance * (1.0 - chroma) * (1.0 - rods)), vec3f(0.0));
}
// The picture's grade. Shade opens by a gain, not an added grey: the old
// additive lift (0.023, 0.032, 0.039 at its peak) was as large as a shaded
// leaf's own radiance, so every shadow went the same blue-grey and the
// woods read as one flat tone. A gain keeps each surface's hue: shaded
// leaves stay green, shaded sand stays warm, and black stays black. RICH is
// saturation proper (the vibrance above only lifts muted colours), eased
// off toward the highlights so foam, cloud and glints stay neutral.
// The grade's added saturation: was 0.54 and 0.26, which with the toe
// doubled every colour (frame chroma 0.64-0.70 against the photos'
// 0.36-0.54); the photos' greens, silvers and sand are quieter.
const GRADE_VIVID: f32 = 0.34;
const RICH: f32 = 0.2;
// How far the grade opens shade (a gain on dark tones). Photos keep a
// sunlit-to-shaded leaf at 2.5 to 5 stops; at 0.85 ours sat near 2.
const SHADE_GAIN: f32 = 0.35;
fn coastal_grade(c: vec3f, adapt: f32) -> vec3f {
  let y: f32 = dot(c,vec3f(0.2126,0.7152,0.0722));
  let peak: f32 = max(c.r,max(c.g,c.b));
  let floor_c: f32 = min(c.r,min(c.g,c.b));
  let daylight: f32 = 1.0-smoothstep(0.15,0.95,adapt);
  let shade: f32 = 1.0-smoothstep(0.0,0.26,y);
  let lift: f32 = shade*y/(y+0.052);
  let chroma: f32 = floor_c/max(peak,0.001);
  let bias: vec3f = c*lift*SHADE_GAIN;
  let contrast: f32 = 0.19*(y-0.27)*(1.0-y)*smoothstep(0.0,0.16,y);
  // Near-grey colours (silver leaves, granite) keep their grey: the boost
  // is for colours that already have some (photos 10, 08, 03).
  let neutral: f32 = smoothstep(0.62,0.9,chroma);
  let vivid: f32 = GRADE_VIVID*(chroma*(1.0-neutral)+0.15*(1.0-peak))+RICH*(1.0-smoothstep(0.7,1.0,peak))*(1.0-0.6*neutral);
  // A channel below luminance is pushed down in proportion to itself, so it
  // never reaches zero: pushed by (c - y) alone, a green's red and blue
  // (well under its luminance) hit zero and every leaf went to saturation
  // 1.0, lit and shaded (photos 0.3 to 0.6). Muted colours are as before.
  let push: vec3f = (c-vec3f(y))*vivid*c/max(max(c,vec3f(y)),vec3f(0.00001));
  return max(c+daylight*(bias+contrast+push),vec3f(0.0));
}
// glsl: end

// The eye's state from the scene's twilight (`night`, 0-1) and the total
// cloud cover (0-1). landscape.js sets the land's toneMappingExposure to
// 1 + toneAdapt(...) (tone-glsl.js), its twin: tests/tone.test.js checks
// they agree.
export fn tone_adapt(night: f32, cover: f32) -> f32 {
  return night - (1.0 - night) * smoothstep(0.55, 0.95, cover);
}

// A print's S-curve on luminance, in a square-root (near perceptual) space:
// darks deepen, lit surfaces open toward white, the midtone slope steepens
// by 1 + PHOTO_S / 2. The neutral curve above is linear through the
// midtones, so sun and shade sat close together in mid-grey (Sky: "washed
// out / uniform and flat"). PHOTO_SAT is vibrance: muted colours gain the
// most, already saturated ones (sunset-lit sand) little. The sky takes
// PHOTO_SKY of the curve so it stays blue instead of bleaching.
const PHOTO_S: f32 = 1.0;
const PHOTO_SAT: f32 = 1.35;
const PHOTO_SKY: f32 = 0.45;
const PHOTO_TOE: f32 = 0.2;
fn photo_curve(c: vec3f, amount: f32, adapt: f32, tune: vec3f) -> vec3f {
  let k = amount * (1.0 - smoothstep(0.15, 0.95, adapt));
  let y0 = max(dot(c, vec3f(0.2126, 0.7152, 0.0722)), 1e-6);
  let u = sqrt(y0);
  let s = clamp(u + PHOTO_S * tune.x * k * select(PHOTO_TOE * tune.y, 1.0, u > 0.5) * u * (1.0 - u) * (2.0 * u - 1.0), 0.0, 1.0);
  let y1 = s * s;
  let top = max(c.r, max(c.g, c.b));
  let chroma = (top - min(c.r, min(c.g, c.b))) / max(top, 1e-4);
  let sat = 1.0 + (PHOTO_SAT - 1.0) * tune.z * k * (1.0 - chroma);
  var o = vec3f(y1) + (c * (y1 / y0) - vec3f(y1)) * sat;
  let pk = max(o.r, max(o.g, o.b));
  if (pk > 1.0) {
    o = vec3f(y1) + (o - vec3f(y1)) * (1.0 - y1) / max(pk - y1, 1e-5);
  }
  return clamp(o, vec3f(0.0), vec3f(1.0));
}

// The sea and sky's final pass: tone curve, then sRGB encoding (three
// encodes the land layer itself).
export fn tonemap(hdr: vec3f, adapt: f32, proximity: f32) -> vec3f {
  return tonemap_tuned(hdr, adapt, proximity, vec3f(1.0));
}

// photo: the owner's scales on PHOTO_S, PHOTO_TOE, PHOTO_SAT (tune.wgsl tune_photo).
export fn tonemap_tuned(hdr: vec3f, adapt: f32, proximity: f32, photo: vec3f) -> vec3f {
  let base = tone_curve(hdr, adapt);
  // The sky and the far sea take the grade's saturation too (not its shade
  // gain or contrast, which belong to surfaces): left out, a rich land sat
  // under a paler sky than the one that lit it.
  let y = dot(base, vec3f(0.2126, 0.7152, 0.0722));
  let peak = max(base.r, max(base.g, base.b));
  let far = base + (base - y) * RICH * (1.0 - smoothstep(0.7, 1.0, peak)) * (1.0 - smoothstep(0.15, 0.95, adapt));
  let mapped = photo_curve(clamp(mix(far,coastal_grade(base,adapt),proximity), vec3f(0.0), vec3f(1.0)), mix(PHOTO_SKY, 1.0, proximity), adapt, photo);
  return select(1.055 * pow(mapped, vec3f(1.0 / 2.4)) - 0.055, mapped * 12.92, mapped <= vec3f(0.0031308));
}
