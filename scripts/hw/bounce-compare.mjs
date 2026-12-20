// Off/on pairs of the bounced light: numbers for the shade and a sheet
// beside a reference photo.
//   node scripts/hw/bounce-compare.mjs <off.png> <on.png> [photo.png] [--out sheet.jpg] [--crop x,y,w,h]
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { PNG } from "pngjs";
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const [offF, onF, photo] = args.filter((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1].startsWith("--")));
const off = PNG.sync.read(readFileSync(offF)), on = PNG.sync.read(readFileSync(onF));
const crop = opt("crop", null)?.split(",").map(Number) ?? [0, 0, off.width, off.height];
const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const lum = (d, i) => 0.2126 * lin(d[i]) + 0.7152 * lin(d[i + 1]) + 0.0722 * lin(d[i + 2]);
const lumsOff = [];
for (let y = crop[1]; y < crop[1] + crop[3]; y++) for (let x = crop[0]; x < crop[0] + crop[2]; x++) lumsOff.push(lum(off.data, (y * off.width + x) * 4));
const sorted = lumsOff.slice().sort((a, b) => a - b);
const p30 = sorted[Math.floor(sorted.length * 0.3)], p70 = sorted[Math.floor(sorted.length * 0.7)];
function stats(img, sel) {
  let n = 0, L = 0, r = 0, g = 0, b = 0;
  let k = 0;
  for (let y = crop[1]; y < crop[1] + crop[3]; y++) for (let x = crop[0]; x < crop[0] + crop[2]; x++, k++) {
    if (!sel(lumsOff[k])) continue;
    const i = (y * img.width + x) * 4;
    n++; L += lum(img.data, i); r += lin(img.data[i]); g += lin(img.data[i + 1]); b += lin(img.data[i + 2]);
  }
  return { L: L / n, rb: r / b, gb: g / b, n };
}
const fmt = (s) => `luma ${s.L.toFixed(4)} r/b ${s.rb.toFixed(2)} g/b ${s.gb.toFixed(2)}`;
for (const [name, sel] of [["all", () => true], ["shade (darkest 30% off)", (l) => l <= p30], ["lit (brightest 30% off)", (l) => l >= p70]]) {
  const a = stats(off, sel), b = stats(on, sel);
  console.log(`${name.padEnd(26)} off ${fmt(a)} | on ${fmt(b)} | on/off ${(b.L / a.L).toFixed(3)}`);
}
const out = opt("out", null);
if (out) {
  const h = 540;
  const inputs = ["-i", offF, "-i", onF];
  let filter = `[0]crop=${crop[2]}:${crop[3]}:${crop[0]}:${crop[1]},scale=-2:${h}[a];[1]crop=${crop[2]}:${crop[3]}:${crop[0]}:${crop[1]},scale=-2:${h}[b]`;
  if (photo) { inputs.push("-i", photo); filter += `;[2]scale=-2:${h}[c];[a][b][c]hstack=3`; } else filter += ";[a][b]hstack=2";
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", ...inputs, "-filter_complex", filter, "-q:v", "3", out]);
  console.log(out);
}
