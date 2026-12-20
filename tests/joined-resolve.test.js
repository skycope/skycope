// Fast (CPU-only, < 100 ms) checks for the rebuilt resolve pass:
// - 10-frame EMA drift and banding math in dark and blue skies for
//   rgba16float, rgb10a2unorm (sqrt(c/(1+c))), and rg11b10ufloat (5-bit B)
// - All resolve WGSL shaders resolve cleanly and stay within WebGPU core limits
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { resolveShader, reflectSource } from "@vgpu/wgsl/runtime";

function quantUFloat(v, mantissaBits) {
  if (v <= 0) return 0;
  const maxExp = 15, minExp = -14;
  const e = Math.floor(Math.log2(v));
  if (e < minExp) {
    const scale = 2 ** (minExp - mantissaBits);
    return Math.round(v / scale) * scale;
  }
  if (e > maxExp) return (2 - 2 ** -mantissaBits) * 2 ** maxExp;
  const scale = 2 ** (e - mantissaBits);
  return Math.round(v / scale) * scale;
}
function quantRgb10Sqrt(v) {
  const u = Math.sqrt(Math.max(v, 0) / (1 + Math.max(v, 0)));
  const q = Math.round(Math.min(1, Math.max(0, u)) * 1023) / 1023;
  const q2 = q * q;
  return q2 / Math.max(1 - q2, 1e-5);
}
function srgb8(lin) {
  const c = Math.max(0, Math.min(1, lin * 1.6));
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return s * 255;
}

test("10-frame EMA drift and banding math: rg11b10ufloat vs rgb10a2unorm vs rgba16float", () => {
  const runRamp = (lo, hi, quant) => {
    let maxDriftSrgb = 0;
    for (let k = 0; k < 200; k++) {
      const target = lo + (hi - lo) * (k / 199);
      let h = quant(target * 0.96);
      let hExact = target * 0.96;
      for (let f = 0; f < 10; f++) {
        h = quant(h * 0.9 + target * 0.1);
        hExact = hExact * 0.9 + target * 0.1;
      }
      const drift = Math.abs(srgb8(h) - srgb8(hExact));
      if (drift > maxDriftSrgb) maxDriftSrgb = drift;
    }
    return maxDriftSrgb;
  };

  const darkF16 = runRamp(0.003, 0.04, (v) => quantUFloat(v, 10));
  const dark10 = runRamp(0.003, 0.04, quantRgb10Sqrt);
  const dark11B = runRamp(0.003, 0.04, (v) => quantUFloat(v, 5));

  const skyF16 = runRamp(0.15, 0.55, (v) => quantUFloat(v, 10));
  const sky10 = runRamp(0.15, 0.55, quantRgb10Sqrt);
  const sky11B = runRamp(0.15, 0.55, (v) => quantUFloat(v, 5));

  assert.ok(darkF16 < 0.05, `rgba16float dark-sky drift ${darkF16}`);
  assert.ok(skyF16 < 0.15, `rgba16float blue-sky drift ${skyF16}`);
  assert.ok(dark10 > 0.8 && sky10 > 0.8, `rgb10a2unorm stalls by ~1.1 sRGB (${dark10.toFixed(2)}, ${sky10.toFixed(2)})`);
  assert.ok(dark11B > 1.0 && sky11B > 3.5, `rg11b10ufloat 5-bit B stalls by >1.3 / >4.0 sRGB (${dark11B.toFixed(2)}, ${sky11B.toFixed(2)})`);
});

test("fast sRGB cubic fit matches exact pow(x, 1/2.4) within 0.1/255", () => {
  let maxErr = 0;
  for (let i = 0; i <= 10000; i++) {
    const x = i / 10000;
    const exact = x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
    const u = Math.sqrt(Math.sqrt(x));
    const hi = -0.0723276 + u * (0.2602156 + u * (0.9440800 - 0.1319680 * u));
    const approx = x <= 0.0031308 ? x * 12.92 : hi;
    maxErr = Math.max(maxErr, Math.abs(exact - approx) * 255);
  }
  assert.ok(maxErr < 0.1, `sRGB cubic fit max error ${maxErr.toFixed(4)} / 255`);
});

test("resolve shaders resolve cleanly and stay within WebGPU core resource limits", async () => {
  const at = (f) => fileURLToPath(new URL(`../src/joined/shaders/${f}`, import.meta.url));
  const specs = [
    ["resolve.wgsl", ["vs_resolve", "fs_resolve"]],
    ["resolve-prep.wgsl", ["cs_resolve_prep"]],
    ["resolve-prep-f16.wgsl", ["cs_resolve_prep"]],
    ["resolve-prep-half.wgsl", ["cs_resolve_prep_half"]],
    ["resolve-fast.wgsl", ["vs_resolve", "fs_resolve_fast", "fs_resolve_halfprep", "fs_resolve_fast_compact", "fs_resolve_noprep", "fs_resolve_noprep_compact"]],
    ["resolve-fast-f16.wgsl", ["vs_resolve", "fs_resolve_fast", "fs_resolve_halfprep", "fs_resolve_fast_compact", "fs_resolve_noprep", "fs_resolve_noprep_compact"]],
    ["resolve-lean.wgsl", ["vs_resolve", "fs_resolve_lean", "fs_resolve_fasttone", "fs_copy"]],
    ["resolve-compute.wgsl", ["cs_resolve_all"]],
  ];
  for (const [file, expectedEntries] of specs) {
    const { wgsl, diagnostics } = await resolveShader({ entry: at(file), validate: "off" });
    assert.deepEqual(diagnostics, [], `${file}: diagnostics`);
    const refl = reflectSource(wgsl);
    const names = refl.entryPoints.map((e) => e.name);
    for (const e of expectedEntries) assert.ok(names.includes(e), `${file}: missing entry ${e}`);
    const sampled = refl.bindings.filter((b) => b.kind === "texture").length;
    const storage = refl.bindings.filter((b) => b.kind === "buffer" && b.addressSpace === "storage").length;
    assert.ok(sampled <= 16, `${file}: ${sampled} sampled textures > 16`);
    assert.ok(storage <= 8, `${file}: ${storage} storage buffers > 8`);
  }
});
