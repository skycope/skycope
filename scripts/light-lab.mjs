// Run from repo root with dependencies installed and git history available.
// Compare the actual CPU meters. The fog and coverage probes below are
// analytical shader mirrors, not GPU measurements. See docs/review/light-lab.md.
import { execFileSync } from "node:child_process";
import { skyAt } from "../src/astronomy.js";
import { presetWeather } from "../src/weather-panel.js";
import { lightingAt } from "../src/sunlight.js";

const baseline = execFileSync("git", ["cat-file", "blob", "1dcb6e6d1e7e47862a899d8e6a16e3618787fd81"]);
const { lightingAt: original } = await import("data:text/javascript;base64," + baseline.toString("base64"));
const y = ([r, g, b]) => 0.2126*r + 0.7152*g + 0.0722*b;
function smooth(a, b, x) {
  const t = Math.min(1, Math.max(0, (x-a)/(b-a)));
  return t*t*(3-2*t);
}
const at = minute => skyAt(new Date(Date.parse("2026-11-15T00:00:00+02:00") + minute * 60000));
let sunset = 12*60;
while (sunset < 1440 && at(sunset).sun[1] > 0) sunset++;
if (sunset === 1440) throw Error("No sunset found");

// landscape.js, forest.js and gpu-world-shader.js. Centre ray, green
// channel. Isolate the additive air term by assuming a black target.
function air({cover, rain}, night, sunY, metres) {
  const dusk = (1-smooth(0.02, 0.25, sunY)) * (1-night);
  const density = (0.0042+0.0058*smooth(0.35,1,cover)+0.0025*dusk+Math.min(rain,6)*0.0007)*(1-0.35*night);
  const veil = (1-0.6*smooth(0.5,1,cover))*(1-0.3*Math.min(1,rain/4));
  const d = metres*density;
  const h = Math.max(0, metres-2)*density;
  const gpu = 1-Math.exp(-h*(0.24+0.88*h));
  return { classic: 1-Math.exp(-d*(d+0.23)), native: gpu*veil, separateLocalHaze: gpu };
}
const round = x => +x.toFixed(5);
const rows = [];
for (const minute of [720, sunset, 1380]) {
  for (const preset of ["clear", "storm"]) {
    const sky = at(minute), weather = presetWeather(preset);
    const a = original(sky,weather), b = lightingAt(sky,weather);
    const fog = air(weather,b.night,sky.sun[1],100);
    rows.push({
      minute, preset, sunY: round(sky.sun[1]), baseY: round(y(a.sky)), currentY: round(y(b.sky)),
      stops: round(Math.log2(b.exposure/a.exposure)),
      blueRed: round(b.sky[2]/b.sky[0]), classic100: round(fog.classic),
      native100: round(fog.native), candidate100: round(fog.separateLocalHaze),
    });
  }
}
console.table(rows);
// lod_mask uses [ceil(lo*N-noise), ceil(hi*N-noise)). Average over
// stratified noise, assuming two complementary levels and identical cutouts.
function coverage(edge, relative) {
  let covered = 0;
  const n = 4, count = 1024;
  for (let i=0; i<count; i++) {
    const threshold = x => Math.ceil(x*n-(i+0.5)/count);
    for (const [lo,hi] of [[0,0.5],[0.5,1]]) {
      const upper = relative ? lo+(hi-lo)*edge : hi*edge;
      covered += Math.max(0, threshold(upper)-threshold(lo));
    }
  }
  return covered/(n*count);
}
console.table([0.25,0.5,0.75,1].map(edge => ({
  edge, midpoint: coverage(edge,false), intervalScaled: coverage(edge,true)
})));
