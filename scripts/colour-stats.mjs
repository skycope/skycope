// Measures colour-route stills (scripts/colour-route.mjs): for the whole
// frame and for fixed patches of each locked view, luminance percentiles
// (sRGB-encoded, 0-255), Oklab lightness and chroma, hue, and how much clips.
//   node scripts/colour-stats.mjs <dir> [<dir2>]   (two dirs: before → after)
//     [--lights a,b] [--views a,b] [--json]
// Patches are pixel rectangles [x, y, w, h] in the 1280×800 still, chosen by
// eye on seed 1847; they hold only while the route's cameras stay locked.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";

const PATCHES = {
  shade: { cat: [600, 420, 110, 60], foliage: [760, 60, 160, 90], "ground-shade": [60, 660, 200, 80], grass: [900, 560, 200, 80], sky: [1040, 60, 120, 60] },
  granite: { rock: [700, 400, 110, 70], "rock-shade": [1060, 560, 80, 50], shallows: [300, 420, 200, 50], "deep-sea": [300, 310, 300, 20], sand: [200, 640, 160, 60], sky: [200, 110, 300, 60], foliage: [840, 80, 120, 60] },
  interior: { trunk: [150, 300, 60, 200], "trunk-b": [900, 340, 60, 200], floor: [420, 640, 200, 60], crowns: [420, 120, 200, 80], sky: [560, 40, 60, 30] },
  isles: { sand: [800, 660, 250, 80], shallows: [200, 300, 300, 30], "deep-sea": [200, 215, 300, 12], horizon: [200, 180, 300, 8], isle: [560, 150, 60, 20], sky: [200, 60, 400, 60] },
  hilltop: { canopy: [200, 380, 300, 60], "far-canopy": [500, 300, 300, 30], grass: [300, 620, 300, 80], sky: [400, 60, 400, 60] },
  cat: { cat: [560, 380, 160, 90] },
  "cat-back": { cat: [560, 380, 160, 90] },
};

const argv = process.argv.slice(2);
const opt = { _: [] };
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith("--")) opt[argv[i].slice(2)] = argv[i + 1] === undefined || argv[i + 1].startsWith("--") ? true : argv[++i];
  else opt._.push(argv[i]);
}
const LIGHTS = (opt.lights ?? "clear-noon,overcast-noon,storm-noon,clear-gold,clear-dusk,clear-night").split(",");
const VIEWS = (opt.views ?? "shade,granite,interior,isles,hilltop").split(",");

const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
function oklab(r, g, b) {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function measure(png, [x0, y0, w, h]) {
  const ys = [];
  let n = 0, clip = 0, black = 0;
  const sum = [0, 0, 0], lab = [0, 0, 0];
  let chroma = 0;
  for (let y = y0; y < y0 + h; y++)
    for (let x = x0; x < x0 + w; x++) {
      const k = (y * png.width + x) * 4;
      const r = png.data[k], g = png.data[k + 1], b = png.data[k + 2];
      const Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      ys.push(Y);
      if (Math.max(r, g, b) >= 253) clip++;
      if (Y < 10) black++;
      sum[0] += r; sum[1] += g; sum[2] += b;
      const o = oklab(lin(r), lin(g), lin(b));
      lab[0] += o[0]; lab[1] += o[1]; lab[2] += o[2];
      chroma += Math.hypot(o[1], o[2]);
      n++;
    }
  ys.sort((a, b) => a - b);
  const p = (f) => Math.round(ys[Math.min(n - 1, Math.floor(n * f))]);
  return {
    rgb: sum.map((v) => Math.round(v / n)),
    p5: p(0.05), p50: p(0.5), p95: p(0.95),
    L: +(lab[0] / n).toFixed(3),
    C: +(chroma / n).toFixed(3),
    hue: Math.round((Math.atan2(lab[2] / n, lab[1] / n) * 180) / Math.PI),
    clip: +((clip / n) * 100).toFixed(2),
    black: +((black / n) * 100).toFixed(1),
  };
}
function stats(dir) {
  const out = {};
  for (const light of LIGHTS)
    for (const view of VIEWS) {
      const file = join(dir, `${light}-${view}.png`);
      if (!existsSync(file)) continue;
      const png = PNG.sync.read(readFileSync(file));
      // The frame without the header's text and the corner buttons.
      const row = { frame: measure(png, [0, 40, png.width, png.height - 100]) };
      for (const [name, rect] of Object.entries(PATCHES[view] ?? {})) row[name] = measure(png, rect);
      out[`${light}/${view}`] = row;
    }
  return out;
}
const a = stats(opt._[0]);
const b = opt._[1] ? stats(opt._[1]) : null;
if (opt.json) console.log(JSON.stringify(b ? { before: a, after: b } : a));
else {
  const cell = (m) => `rgb ${m.rgb.join(",").padEnd(11)} Y ${String(m.p5).padStart(3)}/${String(m.p50).padStart(3)}/${String(m.p95).padStart(3)} L ${m.L.toFixed(3)} C ${m.C.toFixed(3)} h ${String(m.hue).padStart(4)} clip ${m.clip}% black ${m.black}%`;
  for (const [key, row] of Object.entries(a)) {
    console.log(key);
    for (const [name, m] of Object.entries(row)) {
      console.log(`  ${name.padEnd(13)} ${cell(m)}`);
      if (b?.[key]?.[name]) console.log(`  ${"→".padEnd(13)} ${cell(b[key][name])}`);
    }
  }
}
