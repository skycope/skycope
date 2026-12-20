// A/B/C: is a sea artefact in the join, in the new sea, or in today's sea?
//   C  today's sea (water.wgsl, the live game's), same camera, instant and
//      inputs, into an LDR target, as sea.html's "classic" mode draws it
//   A  the sea's own path: unmodified shaders, tone-mapped inside the sea,
//      into an LDR target, no land, no resolve (as sea.html draws it)
//   B  the joined path: same camera, same instant, land on or off, resolve
//      with no history (one frame), tone-mapped once in the resolve
//   nice -n 10 node scripts/hw/joined-sea-ab.mjs --view seaback --out <dir>
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, unlinkSync } from "node:fs";
import * as vg from "vgpu/node";
import { createJoinedFrame } from "../../src/joined/frame.js";
import { loadJoinedShaders, createStarsNode } from "../../src/joined/shaders-node.js";
import { createSeaMesh } from "../../src/sea-mesh.js";
import { magicVariant } from "../../src/sea-sky-magic.js";
import { resolveShader } from "@vgpu/wgsl/runtime";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const view = opt("view", "seaback");
const out = opt("out", ".");
const W = 1246, H = 779; // the joined frame's half-pixel image, here at share 1
mkdirSync(out, { recursive: true });

const gpu = await vg.init();
const device = gpu.gpu;
const errors = [];
gpu.onError((e) => errors.push(String(e?.message ?? e)));
const shaders = await loadJoinedShaders();
const stars = await createStarsNode(device);
const jf = createJoinedFrame(vg, gpu, { shaders, stars, output: [W, H], pixelShare: 1 });
const TU = globalThis.GPUTextureUsage;
const canvas = device.createTexture({ size: [W, H], format: "bgra8unorm", usage: TU.RENDER_ATTACHMENT | TU.COPY_SRC });
const row = Math.ceil((W * 4) / 256) * 256;
const readBuf = device.createBuffer({ size: row * H, usage: globalThis.GPUBufferUsage.MAP_READ | globalThis.GPUBufferUsage.COPY_DST });

async function save(texture, file, fmt) {
  const e = device.createCommandEncoder();
  e.copyTextureToBuffer({ texture }, { buffer: readBuf, bytesPerRow: row }, [W, H]);
  device.queue.submit([e.finish()]);
  await readBuf.mapAsync(1);
  const m = new Uint8Array(readBuf.getMappedRange());
  const o = Buffer.alloc(W * H * 4);
  for (let y = 0; y < H; y++) o.set(m.subarray(y * row, y * row + W * 4), y * W * 4);
  readBuf.unmap();
  writeFileSync(`${file}.raw`, o);
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", fmt, "-s", `${W}x${H}`, "-i", `${file}.raw`, file]);
  unlinkSync(`${file}.raw`);
}

// The sea's own LDR path, sharing the joined frame's world inputs.
const ldr = vg.target(gpu, { size: [W, H], format: "rgba8unorm" });
// (Its own atmosphere record: the joined frame's shared one is at the joined size.)
const seaA = createSeaMesh(gpu, { output: ldr, shaders: shaders.sea, resources: { ...jf.world.seaResources, atmosphere: jf.world.seaResources.atmosphereValues }, vgpu: vg });
seaA.setRockData(jf.world.shoreData);

// --temporal N: N consecutive frames (time moving) of A (the new sea, its
// own path) and C (today's water.wgsl), full size, no land, no resolve: the
// mean temporal std of luma per band of 40 rows. Says whether the new sea
// itself sparkles more than today's, apart from the joined frame.
const temporalN = Number(opt("temporal", 0));
async function lumaOf(texture) {
  const e = device.createCommandEncoder();
  e.copyTextureToBuffer({ texture }, { buffer: readBuf, bytesPerRow: row }, [W, H]);
  device.queue.submit([e.finish()]);
  await readBuf.mapAsync(1);
  const m = new Uint8Array(readBuf.getMappedRange());
  const l = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * row + x * 4; l[y * W + x] = 0.2126 * m[i] + 0.7152 * m[i + 1] + 0.0722 * m[i + 2]; }
  readBuf.unmap();
  return l;
}

try {
  jf.setView(view);
  seaA.setWakeData(jf.world.wakeData);
  // Warm both sky histories and the foam the same way.
  for (let i = 0; i < 8; i++) jf.render(1 / 60, { targetView: canvas.createView() });
  await device.queue.onSubmittedWorkDone();
  const t = jf.time;
  const cam = jf.camera;

  // A: one frame of the sea's own path at time t (sky already settled).
  const parts = { land: false, sea: true, sky: true, clouds: true, shadows: true, resolve: true };
  vg.frame(gpu, (f) => {
    const w = jf.world.encode(f, { view: cam, prevView: cam, t, dt: 0, parts });
    w.finish();
    seaA.prepare({ ...w.seaU, resolution: [W, H] }, { skyTexture: w.skyTexture, foamLayer: w.foamLayer, awake: w.awake.water });
    A = w;
  });
  vg.frame(gpu, (f) => seaA.encode(f));
  await device.queue.onSubmittedWorkDone();
  await save(ldr.color.gpu, `${out}/${view}-A-sea-own.png`, "rgba");

  if (temporalN > 0) {
    const waterWgslT = (await resolveShader({ entry: fileURLToPath(new URL("../../src/shaders/water.wgsl", import.meta.url)), validate: "off" })).wgsl;
    const { modes: _m, atmosphereValues: _v, ...setT } = jf.world.seaResources;
    const ldrT = vg.target(gpu, { size: [W, H], format: "rgba8unorm" });
    const stats = { A: [new Float64Array(W * H), new Float64Array(W * H)], C: [new Float64Array(W * H), new Float64Array(W * H)] };
    let tt = t, prevCam = cam;
    for (let f = 0; f < temporalN; f++) {
      tt += 1 / 60;
      let w = null;
      vg.frame(gpu, (fr) => { w = jf.world.encode(fr, { view: cam, prevView: prevCam, t: tt, dt: 1 / 60, parts }); });
      seaA.prepare({ ...w.seaU, resolution: [W, H] }, { skyTexture: w.skyTexture, foamLayer: w.foamLayer, awake: w.awake.water });
      vg.frame(gpu, (fr) => seaA.encode(fr));
      await device.queue.onSubmittedWorkDone();
      const la = await lumaOf(ldr.color.gpu);
      const water = vg.effect(gpu, magicVariant(waterWgslT, w.awake.water), { label: "ab-water-t", set: { ...setT, atmosphere: { ...w.seaU, resolution: [W, H] }, skyTexture: w.skyTexture, foamLayer: w.foamLayer } });
      vg.frame(gpu, (fr) => fr.pass(ldrT, water));
      await device.queue.onSubmittedWorkDone();
      const lc = await lumaOf(ldrT.color.gpu);
      w.finish();
      for (const [k, l] of [["A", la], ["C", lc]]) for (let i = 0; i < l.length; i++) { stats[k][0][i] += l[i]; stats[k][1][i] += l[i] * l[i]; }
    }
    for (let b = 0; b < H; b += 40) {
      const band = {};
      for (const k of ["A", "C"]) {
        let acc = 0, n = 0;
        for (let y = b; y < Math.min(H, b + 40); y++) for (let x = 0; x < W; x++) {
          const i = y * W + x, m = stats[k][0][i] / temporalN;
          acc += Math.sqrt(Math.max(stats[k][1][i] / temporalN - m * m, 0)); n++;
        }
        band[k] = (acc / n).toFixed(2);
      }
      console.log(`ROWS ${b}-${b + 39}: new ${band.A}  today ${band.C}`);
    }
    process.exit(0);
  }

  // C: today's water.wgsl at the same instant.
  const waterWgsl = (await resolveShader({ entry: fileURLToPath(new URL("../../src/shaders/water.wgsl", import.meta.url)), validate: "off" })).wgsl;
  const { modes, atmosphereValues, ...waterSet } = jf.world.seaResources;
  void modes; void atmosphereValues;
  const ldrC = vg.target(gpu, { size: [W, H], format: "rgba8unorm" });
  let water = null;
  vg.frame(gpu, (f) => {
    const w = jf.world.encode(f, { view: cam, prevView: cam, t, dt: 0, parts });
    w.finish();
    water = vg.effect(gpu, magicVariant(waterWgsl, w.awake.water), {
      label: "ab-water-classic",
      set: { ...waterSet, atmosphere: { ...w.seaU, resolution: [W, H] }, skyTexture: w.skyTexture, foamLayer: w.foamLayer },
    });
  });
  vg.frame(gpu, (f) => f.pass(ldrC, water));
  await device.queue.onSubmittedWorkDone();
  await save(ldrC.color.gpu, `${out}/${view}-C-today.png`, "rgba");

  // B: the joined path, land off then on, one frame each with no history.
  for (const land of [false, true]) {
    jf.setPart("land", land);
    jf.render(0, { targetView: canvas.createView() }); // settle the part change
    jf.resetHistory();
    jf.render(0, { targetView: canvas.createView() });
    await device.queue.onSubmittedWorkDone();
    await save(canvas, `${out}/${view}-B-joined-${land ? "land" : "noland"}.png`, "bgra");
  }
  console.log("errors", errors.length, errors.slice(0, 3));
} finally {
  seaA.dispose();
  jf.dispose();
  stars.dispose();
  gpu.dispose();
}
var A;
