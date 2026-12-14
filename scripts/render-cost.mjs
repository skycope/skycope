// Deterministic target accounting. See docs/review/render-cost.md for scope.
// node scripts/render-cost.mjs [--json]
import { baseSettings, qualityLadder, renderSizes } from "../src/quality.js";
import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

// Fail loudly if key manually modelled settings change.
for (const [file, tokens] of Object.entries({
  "gpu-world.js": ['samples=light?1:4', 'view=color("rgba16float")', 'coverage=color("rgba8unorm")',
    'depth=create("depth32float",samples)', 'shadowSize=light?1024:2048', 'light?192:384'],
  "landscape.js": ['storage(gl.RGBA8)', 'storage(gl.DEPTH24_STENCIL8)'],
  "main.js": ['PHOTO_PIXELS=LIGHT?1200000:3600000', 'pingPong(gpu,512,512', 'colors:[cascade,cascade,cascade,cascade]'],
})) {
  const code = readFileSync(new URL("../src/" + file, import.meta.url), "utf8").replace(/\s/g, "");
  for (const token of tokens) assert.ok(code.includes(token), "Review target model for " + file + " " + token);
}

const area = ([w, h]) => w * h;
const rows = [];
for (const [device, width, height, dpr, light] of [
  ["1080p", 1920, 1080, 1, false], ["HiDPI", 1440, 900, 2, false],
  ["phone", 390, 844, 3, true], ["tablet", 1024, 768, 2, true],
]) {
  const scale = Math.min(2, Math.sqrt((light ? 1200000 : 3600000) / (width * height)));
  const still = [Math.round(width * scale), Math.round(height * scale)];
  for (const unified of [false, true]) {
    const ladder = qualityLadder(baseSettings({ light, dpr }), { refresh: 60, unified });
    for (const [mode, settings, photo] of [
      ["base", ladder[0], null], ["first", ladder[1], null], ["floor", ladder.at(-1), null], ["photo", ladder[0], still],
    ]) {
      const sizes = renderSizes({ width, height, dpr, light, unified, photo }, settings);
      const land = area(sizes.land), sea = area(sizes.sea);
      const samples = unified ? (light ? 1 : 4) : Math.max(1, settings.msaa);
      // Classic counts only explicitly allocated MSAA renderbuffers. Canvas excluded.
      const meshBytes = land * (unified ? 16 * samples + (samples > 1 ? 12 : 0) : settings.msaa * 8);
      const commonBytes = area(sizes.sky) * 32 + area(sizes.cloud) * 8 +
        256 * 128 * 8 + 128 ** 2 * 32 + 512 ** 2 * 16;
      const nativeShadowBytes = unified ? 4 * ((light ? 1024 : 2048) ** 2 + (light ? 192 : 384) ** 2) : null;
      rows.push({ device, width, height, dpr, light, path: unified ? "unified" : "classic", mode,
        sizes, samples, meshBytes, commonBytes, nativeShadowBytes,
        cloudStepCeiling: area(sizes.cloud) * settings.cloudSteps, seaPixels: sea,
        gridSamples: land * samples,
        hypotheticalSingleSampleSavingBytes: unified ? meshBytes - 16 * land : null,
        hypotheticalHalfLinearSeaPixelSaving: sea - Math.ceil(sizes.sea[0]/2) * Math.ceil(sizes.sea[1]/2),
      });
    }
  }
}

const mib = n => n === null ? "—" : (n / 2 ** 20).toFixed(1);
if (process.argv.includes("--json")) console.log(JSON.stringify(rows, null, 2));
else console.table(rows.map(r => ({
  device:r.device, path:r.path, mode:r.mode, land:r.sizes.land.join("×"), samples:r.samples,
  seaMP:(r.seaPixels / 1e6).toFixed(3), cloudMaxM:(r.cloudStepCeiling / 1e6).toFixed(2),
  meshMiB:mib(r.meshBytes), sharedMiB:mib(r.commonBytes), nativeShadowMiB:mib(r.nativeShadowBytes),
  hypothetical1xSaveMiB:mib(r.hypotheticalSingleSampleSavingBytes),
})));
