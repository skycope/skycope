// The joined frame's shared conventions, without a GPU:
//  - one world point lands on the same pixel and depth through the core's
//    matrix and the sea's projection (same camera, jitter, infinite reverse Z)
//  - the sea shader rewrite leaves one fragment entry, fs_main, with HDR and
//    motion outputs, for every surface shader and the sky background
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { resolveShader, reflectSource } from "@vgpu/wgsl/runtime";
import { buildCameraMatrices, HALTON_16 } from "../src/core/cameras.js";
import { projectCoastPoint } from "../src/sea-mesh-grid.js";
import { createViews, VIEW_ORDER } from "../src/joined/views.js";
import { joinSeaShader, joinSeaShaders } from "../src/joined/sea-adapter.js";

const W = 1246, H = 779;

function project(m, p) {
  const x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12];
  const y = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13];
  const z = m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14];
  const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
  return [x / w, y / w, z / w, w];
}

test("a world point lands on the same pixel and depth for land and sea", () => {
  const views = createViews(null);
  let checked = 0;
  for (const name of VIEW_ORDER) {
    const cam = views[name];
    for (const jitterPx of [[0, 0], HALTON_16[3], HALTON_16[11]]) {
      const mats = buildCameraMatrices(cam, W, H, jitterPx);
      const jitterNdc = [(2 * jitterPx[0]) / W, (-2 * jitterPx[1]) / H];
      const seaCam = { eye: cam.eye, azimuth: cam.azimuth, pitch: cam.pitch, pointer: [0.5, 0.5] };
      for (let k = 0; k < 40; k++) {
        // Points ahead of the eye, 1 m to 3 km, spread across the view.
        const d = 1 + (k * k * 7) % 3000;
        const h = cam.azimuth + Math.PI / 4 + ((k % 9) - 4) * 0.09;
        const p = [cam.eye[0] + Math.sin(h) * d, -1 + (k % 5), cam.eye[2] + Math.cos(h) * d];
        const core = project(mats.viewProj, p);
        if (core[3] <= 0.05) continue;
        const s = projectCoastPoint(p, seaCam, [W, H], jitterNdc);
        const sea = [s[0] / s[3], s[1] / s[3], s[2] / s[3]];
        if (Math.abs(core[0]) > 1 || Math.abs(core[1]) > 1) continue;
        const px = (a, b) => Math.abs(a - b) * W * 0.5;
        assert.ok(px(core[0], sea[0]) < 1e-3, `${name}: x differs by ${px(core[0], sea[0])} px at ${d} m`);
        assert.ok(px(core[1], sea[1]) < 1e-3, `${name}: y differs by ${px(core[1], sea[1])} px at ${d} m`);
        assert.ok(Math.abs(core[2] - sea[2]) <= 1e-6 * Math.max(1, sea[2] * 1e3), `${name}: depth ${core[2]} vs ${sea[2]}`);
        checked++;
      }
    }
  }
  assert.ok(checked > 300, `only ${checked} points checked`);
});

test("the sea shader rewrite leaves fs_main with HDR and motion in every surface", async () => {
  const at = (f) => fileURLToPath(new URL(`../src/shaders/${f}.wgsl`, import.meta.url));
  for (const [f, kind] of [
    ["sea-surface-open", "surface"], ["sea-surface-coast", "surface"], ["sea-surface-rock", "surface"],
    ["sea-surface", "surface"], ["sea-sky-bg", "skyBg"],
  ]) {
    const { wgsl } = await resolveShader({ entry: at(f), validate: "off" });
    const out = joinSeaShader(wgsl, kind);
    const reflected = reflectSource(out);
    if (kind === "surface") {
      assert.match(wgsl, /JOINED_WATER: bool = false/);
      assert.match(out, /JOINED_WATER: bool = true/);
      // vgpu falls back to all filtering pairs if a texture argument is
      // ambiguous. That would require float32-filterable for this load-only map.
      const island = reflected.bindings.find((b) => b.name === "islandTable");
      const fs = reflected.entryPoints.find((e) => e.name === "fs_main");
      assert.ok(!fs.samplingPairs.some((pair) => pair.texture.binding === island.binding), f);
    }
    const frags = reflected.entryPoints.filter((e) => e.stage === "fragment").map((e) => e.name);
    assert.deepEqual(frags, ["fs_main"], `${f}: fragment entries ${frags}`);
    assert.match(out, /@location\(1\) motion: vec4f/, `${f}: no motion output`);
    assert.match(out, /fn \w*tonemap_ldr_unused\(/, `${f}: tonemap not swapped`);
    // The land's boulders hide water by depth: no analytic boulder may paint sky.
    assert.doesNotMatch(out, /(?<!fn )\b\w+__rock_hides\(/, `${f}: rock_hides still called`);
  }
});

test("joined sea keeps core binding limits with land and leaves live switches folded off", async () => {
  const sources = {};
  for (const name of ["transport", "surfaceOpen", "surfaceCoast", "surfaceRock", "surface", "skyBg"]) {
    const file = name.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
    const entry = fileURLToPath(new URL(`../src/shaders/sea-${file}.wgsl`, import.meta.url));
    const { wgsl, diagnostics } = await resolveShader({ entry, validate: "off" });
    assert.deepEqual(diagnostics, []);
    sources[name] = wgsl;
  }
  const joined = joinSeaShaders(sources, { landBlend: true });
  for (const [name, src] of Object.entries(joined)) {
    if (name !== "skyBg") {
      assert.match(sources[name], /JOINED_WATER: bool = false/);
      assert.match(src, /JOINED_WATER: bool = true/);
    }
    const { bindings } = reflectSource(src);
    assert.ok(bindings.filter((b) => b.kind === "texture").length <= 16, name);
    assert.ok(bindings.filter((b) => b.addressSpace === "storage").length <= 8, name);
  }
});
