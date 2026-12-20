// Paired snapshots with independent, equally aged histories. Wake row and
// cameras from joined-wake-shots. --waves N tries smaller tiles on B only.
import { createWake } from "../../src/wake.js";
import * as vg from "vgpu/node";
import { createJoinedFrame } from "../../src/joined/frame.js";
import { loadJoinedShaders, createStarsNode } from "../../src/joined/shaders-node.js";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const OUTPUT = [1762, 1101];
const [W, H] = OUTPUT;
const waveSize = Number(opt("waves", 128));
const switches = opt("switches", "lazyFoam,coherentMarch").split(",").filter(Boolean);
const gpu = await vg.init();
const device = gpu.gpu;
const errors = [];
gpu.onError((e) => errors.push(String(e?.message ?? e)));
const stars = await createStarsNode(device);
const shaders = await loadJoinedShaders();
const pair = [false, true].map((on) => {
  const api = { ...vg, target(g, o) {
    if (on && o.colors?.length === 4 && o.size[0] === 128) o.size = [waveSize, waveSize];
    return vg.target(g, o);
  }};
  const frame = createJoinedFrame(api, gpu, { shaders, stars, output: OUTPUT, pixelShare: 0.5 });
  for (const key of switches) frame.sea.setSwitch(key, on);
  if (args.includes("--analytic")) frame.sea.setSwitch("laceTex", false);
  return frame;
});
const jf = pair[0];
const canvas = device.createTexture({ size: OUTPUT, format: "bgra8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
const view = canvas.createView();
const row = Math.ceil((OUTPUT[0] * 4) / 256) * 256;
const readBuf = device.createBuffer({ size: row * OUTPUT[1], usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
async function grab() {
  const e = device.createCommandEncoder();
  e.copyTextureToBuffer({ texture: canvas }, { buffer: readBuf, bytesPerRow: row }, OUTPUT);
  device.queue.submit([e.finish()]);
  await readBuf.mapAsync(1);
  const m = new Uint8Array(readBuf.getMappedRange());
  const o = new Uint8Array(OUTPUT[0] * OUTPUT[1] * 4);
  for (let y = 0; y < OUTPUT[1]; y++) o.set(m.subarray(y * row, y * row + OUTPUT[0] * 4), y * OUTPUT[0] * 4);
  readBuf.unmap();
  return o;
}
async function readInternal(texture, bpp, w, h) {
  const r = Math.ceil((w * bpp) / 256) * 256;
  const b = device.createBuffer({ size: r * h, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const e = device.createCommandEncoder();
  e.copyTextureToBuffer({ texture }, { buffer: b, bytesPerRow: r }, [w, h]);
  device.queue.submit([e.finish()]);
  await b.mapAsync(1);
  const src = new Uint8Array(b.getMappedRange()).slice();
  b.destroy();
  return { src, r };
}
// Per output pixel: class index (band * 3 + material), or -1 for sky.
const bv = jf.views.boat;
const p = bv.wakeAt;
const boatAt = [p.x + 11 * 0.55, p.z - 11 * 0.35];
function standing() {
  const w = createWake();
  for (let s = 0; s < 12; s++) {
    w.tick(12 + s * 0.65);
    w.boat(boatAt[0], boatAt[1], 2.2, 0.04, 0, 0.04, 0.28, 0.08);
    w.move(p.x + s * 0.55 + 2.5, p.z - s * 0.35 + 1.0, 2.2, 0.85, 0.9, 0.9, 0.08);
  }
  return w.pack();
}
const az = (dx, dz) => Math.atan2(dx, dz) - Math.PI / 4;
const fwd = [Math.sin(2.2), Math.cos(2.2)];
const side = [fwd[1], -fwd[0]];
const cams = {
  view: null,
  close: (() => { const e = [boatAt[0] + side[0] * 6 - fwd[0] * 3, 2.2, boatAt[1] + side[1] * 6 - fwd[1] * 3]; return { eye: e, azimuth: az(boatAt[0] - fwd[0] * 3 - e[0], boatAt[1] - fwd[1] * 3 - e[2]), pitch: -0.22 }; })(),
  high: (() => { const c = [boatAt[0] - fwd[0] * 7, boatAt[1] - fwd[1] * 7]; const e = [c[0] + side[0] * 14, 9, c[1] + side[1] * 14]; return { eye: e, azimuth: az(c[0] - e[0], c[1] - e[2]), pitch: -0.5 }; })(),
};
async function capture(frame, v, walk, wake, cam) {
  frame.setView(v);
  frame.walk = walk;
  frame.time = 20.5;
  if (wake) frame.wakeData = wake;
  if (cam) frame.setFreeCamera({ ...cam, cat: [cam.eye[0], 0, cam.eye[2]] });
  for (let i = 0; i < 16; i++) frame.render(1 / 60, { targetView: view });
  const pixels = await grab();
  const [w, h] = frame.inner;
  const { src, r } = await readInternal(frame.core.textures.hdrTex, 8, w, h);
  const hdr = new Uint16Array(src.buffer);
  const mask = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    // HDR alpha <= -2 (half)
    mask[y * W + x] = hdr[Math.floor(y * h / H) * (r / 2) + Math.floor(x * w / W) * 4 + 3] >= 0xc000;
  }
  return { pixels, mask };
}
const psnr = (sum, n) => sum ? (10 * Math.log10(255 ** 2 * n * 3 / sum)).toFixed(2) : "exact";
async function compare(v, walk, wake = null, name = "view") {
  const a = await capture(pair[0], v, walk, wake, cams[name]);
  const b = await capture(pair[1], v, walk, wake, cams[name]);
  let total = 0, count = 0, worst = 0;
  for (let by = 0; by < H; by += 128) for (let bx = 0; bx < W; bx += 128) {
    let sum = 0, n = 0;
    for (let y = by; y < Math.min(by + 128, H); y++) for (let x = bx; x < Math.min(bx + 128, W); x++) {
      const i = y * W + x;
      if (!a.mask[i] && !b.mask[i]) continue;
      for (let c = i * 4; c < i * 4 + 3; c++) sum += (a.pixels[c] - b.pixels[c]) ** 2;
      n++;
    }
    total += sum;
    count += n;
    if (n) worst = Math.max(worst, sum / n);
  }
  console.log(v, walk, wake ? "stand" : "-", name, count, count ? psnr(total, count) : "-", psnr(worst, 1));
}
try {
  for (const v of opt("views", "boat,seaback,night,shore,storm").split(",")) {
    for (const walk of [0, 1.4]) {
      await compare(v, walk);
      if (v === "boat") await compare(v, walk, standing());
    }
    if (v === "boat") for (const c of ["close", "high"]) {
      await compare(v, 0, null, c);
      await compare(v, 0, standing(), c);
    }
  }
  if (errors.length) throw Error(errors[0]);
} finally {
  pair.forEach((f) => f.dispose());
  stars.dispose();
  canvas.destroy();
  gpu.dispose();
}
