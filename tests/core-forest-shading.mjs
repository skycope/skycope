// Run through gpu.sh. With --time, alternate isolated core timestamp replays.
// Otherwise compare resolved joined images at matched clocks and jitter phases.
// --no-cat removes pose variation on both sides. --control compares off with off.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import * as vg from "vgpu/node";
import { createStarsNode, loadJoinedShaders } from "../src/joined/shaders-node.js";

const timing = process.argv.includes("--time");
const views = (process.argv.find((s, i) => i > 1 && !s.startsWith("--")) ?? "forest,storm,shore,boat,seaback,night").split(",");
const hook = registerHooks({
  load(url, context, next) {
    const result = next(url, context);
    if (timing && url.endsWith("/src/joined/frame.js")) {
      result.source = result.source.toString().replace("passTimers: false", "passTimers: true");
    }
    return result;
  },
});
const { createJoinedFrame } = await import("../src/joined/frame.js");
hook.deregister();
const { DEFAULT_SWITCHES } = await import("../src/core/renderer.js");
// --only=herbCache compares just that switch, holding the others at defaults.
const only = process.argv.find(s => s.startsWith("--only="))?.slice(7).split(",");
const keys = only ?? ["compactShade", "herbCache", "cutoutMip", "herbSearch"];
for (const k of keys) assert.ok(Object.hasOwn(DEFAULT_SWITCHES, k), "unknown switch " + k);
const off = Object.fromEntries(keys.map(k => [k, false]));
const on = only ? Object.fromEntries(keys.map(k => [k, true])) : {};
const gpu = await vg.init({ requiredFeatures: timing ? ["timestamp-query"] : [] });
const device = gpu.gpu;
const errors = [];
gpu.onError(e => errors.push(e.message));
const output = [1762, 1101];
const canvas = device.createTexture({ size: output, format: "bgra8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
const targetView = canvas.createView();
const stars = await createStarsNode(device);
const shaders = await loadJoinedShaders();
function makeFrame() {
  const jf = createJoinedFrame(vg, gpu, options);
  if (process.argv.includes("--no-cat")) jf.setPart("actors", false);
  return jf;
}
const options = { stars, shaders, output, pixelShare: 0.5 };
const bytesPerRow = Math.ceil(output[0] / 64) * 256;
const read = device.createBuffer({ size: bytesPerRow * output[1], usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
async function grab() {
  const enc = device.createCommandEncoder();
  enc.copyTextureToBuffer({ texture: canvas }, { buffer: read, bytesPerRow }, output);
  device.queue.submit([enc.finish()]);
  await read.mapAsync(GPUMapMode.READ);
  const image = new Uint8Array(read.getMappedRange()).slice();
  read.unmap();
  return image;
}
function compare(a, b, x0 = 0, y0 = 0, width = output[0], height = output[1]) {
  let se = 0, peak = 0, where, changed = 0;
  for (let y = y0; y < y0 + height; y++) for (let x = x0; x < x0 + width; x++) {
    const i = y * bytesPerRow + x * 4;
    const diff = (a[i] - b[i]) ** 2 + (a[i+1] - b[i+1]) ** 2 + (a[i+2] - b[i+2]) ** 2;
    if (diff > peak) { peak = diff; where = [x, y]; }
    if (diff) changed++;
    se += diff;
  }
  return { psnr: 10 * Math.log10(255 ** 2 * 3 * width * height / se), changed, where, peak: Math.sqrt(peak) };
}

async function time(jf) {
  jf.oneSubmit = false;
  const { core } = jf;
  const render = core.render;
  let args;
  core.render = opts => {
    args = { ...opts, afterShade: null };
    return render(opts);
  };
  for (const name of views) {
    jf.setView(name);
    for (let i = 0; i < 8; i++) jf.render(1/60, { targetView });
    await core.sync();
    const variants = [off, on];
    if (process.argv.includes("--split")) variants.push({ herbCache: false }, { compactShade: false });
    const samples = variants.map(() => []);
    for (let i = 0; i < 5; i++) {
      for (let j = 0; j < variants.length; j++) {
        const k = i % 2 ? variants.length - j - 1 : j;
        core.timer.clear();
        for (let f = 0; f < 6; f++) render({ ...args, switches: { ...args.switches, ...variants[k] } });
        await core.sync();
        if (i) samples[k].push(...core.timer.samples);
      }
    }
    const mean = (rows, key) => +(rows.reduce((s, r) => s + (r[key] ?? 0), 0) / rows.length).toFixed(3);
    console.log(name, "classify cache ground foliage cover bark shade island");
    for (const rows of samples) console.log(["classifyTiles","herbCache","shadeTerrain","shadeFoliage","shadeCover","shadeBark","shadeTotal","gpuTotal"].map(key => mean(rows, key)).join(" "));
  }
}

try {
  if (timing) {
    const jf = makeFrame();
    try { await time(jf); } finally { jf.dispose(); }
  } else {
    const a = makeFrame();
    const b = makeFrame();
    a.setCoreSwitches(off);
    b.setCoreSwitches(process.argv.includes("--control") ? off : on);
    let worst = Infinity;
    try {
      for (const name of views) for (const walk of [0, 1.4]) {
        for (const jf of [a, b]) { jf.setView(name); jf.walk = walk; }
        for (let i = 0; i < 32; i++) {
          a.render(1/60, { targetView });
          const ref = i >= 28 && await grab();
          b.render(1/60, { targetView });
          if (ref) {
            const actual = await grab();
            const delta = compare(ref, actual);
            // Moved pennywort at (11,680) still scored 60 dB over the full frame.
            if (name === "shore" && !walk && process.argv.includes("--no-cat") && keys.includes("herbCache")) {
              const crop = compare(ref, actual, 0, 616, 128, 128);
              assert.ok(crop.psnr >= 48, "shore pennywort crop PSNR " + crop.psnr);
            }
            console.log(name, walk, i, delta.psnr.toFixed(2), delta.changed, delta.where, delta.peak.toFixed(1));
            worst = Math.min(worst, delta.psnr);
          }
        }
      }
    } finally { a.dispose(); b.dispose(); }
    assert.ok(worst >= 48, 'worst PSNR ' + worst);
  }
  assert.deepEqual(errors, []);
} finally {
  read.destroy(); stars.dispose(); canvas.destroy(); gpu.dispose();
}
