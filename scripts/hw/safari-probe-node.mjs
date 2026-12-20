// Runs a probe page's script (scripts/hw/safari-probe.html, or the page
// named second) on Dawn (Node) to check the probe itself. Writes <out>.png.
//   nice -n 10 node scripts/hw/safari-probe-node.mjs <out.png> [shadow-probe.html]
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { execFileSync } from "node:child_process";
import * as vg from "vgpu/node";

const out = process.argv[2] ?? "probe.png";
const html = readFileSync(new URL(`./${process.argv[3] ?? "safari-probe.html"}`, import.meta.url), "utf8");
const code = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
const gpu = await vg.init();
const device = gpu.gpu;
const [W, H] = html.match(/<canvas id="c" width="(\d+)" height="(\d+)"/).slice(1).map(Number);
const tex = device.createTexture({ size: [W, H], format: "bgra8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
const els = { c: { getContext: () => ({ configure() {}, getCurrentTexture: () => tex }) } };
const doc = { getElementById: (id) => (els[id] ??= { textContent: "", innerHTML: "" }) };
const nav = { userAgent: "node", gpu: { requestAdapter: async () => ({ requestDevice: async () => device }), getPreferredCanvasFormat: () => "bgra8unorm" } };
const AsyncFunction = (async () => {}).constructor;
await new AsyncFunction("document", "navigator", code)(doc, nav);
console.log(els.log?.textContent);
const row = Math.ceil((W * 4) / 256) * 256;
const buf = device.createBuffer({ size: row * H, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
const e = device.createCommandEncoder();
e.copyTextureToBuffer({ texture: tex }, { buffer: buf, bytesPerRow: row }, [W, H]);
device.queue.submit([e.finish()]);
await buf.mapAsync(1);
const m = new Uint8Array(buf.getMappedRange());
const o = Buffer.alloc(W * H * 4);
for (let y = 0; y < H; y++) o.set(m.subarray(y * row, y * row + W * 4), y * W * 4);
writeFileSync(out + ".raw", o);
execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgra", "-s", `${W}x${H}`, "-i", out + ".raw", out]);
unlinkSync(out + ".raw");
buf.destroy(); tex.destroy(); gpu.dispose();
