// Draw one survey setting with several core switch sets (scratch probe).
//   node scripts/hw/fill-probe.mjs <surveyDir> <id> <outDir> name=json ...
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, unlinkSync, mkdirSync } from "node:fs";
import { join } from "node:path";
const [dirIn, idS, out, ...sets] = process.argv.slice(2);
const id = Number(idS);
mkdirSync(out, { recursive: true });
const s = JSON.parse(readFileSync(join(dirIn, "settings.json"), "utf8")).find((x) => x.id === id);
const c = JSON.parse(readFileSync(join(dirIn, "live/cams.json"), "utf8"))[id];
const vg = await import("vgpu/node");
const { createJoinedFrame } = await import("../../src/joined/frame.js");
const { loadJoinedShaders, createStarsNode } = await import("../../src/joined/shaders-node.js");
const OUTPUT = [1762, 1101];
const gpu = await vg.init();
const device = gpu.gpu;
const shaders = await loadJoinedShaders();
const stars = await createStarsNode(device);
const jf = createJoinedFrame(vg, gpu, { shaders, stars, output: OUTPUT, canvasFormat: "bgra8unorm", pixelShare: Number(process.env.SHARE ?? 0.5) });
const canvas = device.createTexture({ size: OUTPUT, format: "bgra8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
const view = canvas.createView();
async function read() {
  const [w, h] = OUTPUT, row = Math.ceil((w * 4) / 256) * 256;
  const buf = device.createBuffer({ size: row * h, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const e = device.createCommandEncoder();
  e.copyTextureToBuffer({ texture: canvas }, { buffer: buf, bytesPerRow: row }, [w, h]);
  device.queue.submit([e.finish()]);
  await buf.mapAsync(1);
  const m = new Uint8Array(buf.getMappedRange()), o = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) o.set(m.subarray(y * row, y * row + w * 4), y * w * 4);
  buf.unmap(); buf.destroy();
  return o;
}
jf.setView("forest");
jf.setFreeCamera({ eye: c.eye, azimuth: c.azimuth, pitch: c.pitch, cat: c.cat, yaw: c.heading, elevation: s.elevation, distance: s.distance, minutes: s.minutes, weather: s.weather });
jf.time = (c.time ?? 100) - 45;
for (let i = 0; i < 400; i++) { jf.render(0.1, { targetView: view }); if (i % 50 === 49) await device.queue.onSubmittedWorkDone(); }
for (const set of sets) {
  const [name, json] = set.split("=");
  jf.setCoreSwitches(JSON.parse(json || "{}"));
  jf.resetHistory(); jf.requestShadowRefresh();
  jf.time = (c.time ?? 100) - 2;
  for (let i = 0; i < 60; i++) jf.render(1 / 30, { targetView: view });
  await device.queue.onSubmittedWorkDone();
  const raw = join(out, `${name}.raw`);
  writeFileSync(raw, await read());
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgra", "-s", `${OUTPUT[0]}x${OUTPUT[1]}`, "-i", raw, "-q:v", "3", join(out, `${name}.jpg`)]);
  unlinkSync(raw);
  console.log(name);
  if (process.env.HDR) {
    const [w, h] = jf.inner, row = Math.ceil((w * 8) / 256) * 256;
    const buf = device.createBuffer({ size: row * h, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const e = device.createCommandEncoder();
    e.copyTextureToBuffer({ texture: jf.core.textures.hdrTex }, { buffer: buf, bytesPerRow: row }, [w, h]);
    device.queue.submit([e.finish()]);
    await buf.mapAsync(1);
    const m = new Uint16Array(buf.getMappedRange());
    const half = (u) => { const e = (u >> 10) & 31, f = u & 1023; return e === 0 ? f * 2 ** -24 : (1 + f / 1024) * 2 ** (e - 15); };
    const o = Buffer.alloc(w * h * 3);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let k = 0; k < 3; k++) {
      const v = half(m[(y * row) / 2 + x * 4 + k]);
      o[(y * w + x) * 3 + k] = Math.min(255, Math.round(255 * Math.sqrt(v / (1 + v)) * 1.3));
    }
    buf.unmap(); buf.destroy();
    const raw = join(out, `${name}-hdr.raw`);
    writeFileSync(raw, o);
    execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${w}x${h}`, "-i", raw, "-q:v", "2", join(out, `${name}-hdr.jpg`)]);
    unlinkSync(raw);
  }
}
jf.dispose(); stars.dispose(); canvas.destroy(); gpu.dispose();
