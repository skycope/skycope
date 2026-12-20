// The joined frame in headless Node (vgpu/node, Dawn on Metal here).
//
//   nice -n 10 node scripts/hw/joined-node.mjs shots  --out <dir> [--views a,b] [--share 0.5] [--frames 12]
//   nice -n 10 node scripts/hw/joined-node.mjs walk   --out <dir> --views seaback [--frames 16]
//   nice -n 10 node scripts/hw/joined-node.mjs bench  [--views a,b] [--shares 0.5,1] [--rounds 3] [--frames 24]
//                                                     [--drop land,sea,sky,clouds,shadows,resolve]
//
// shots/walk write raw BGRA frames and turn them into PNGs with ffmpeg.
// bench renders with time moving (dt = 1/60: wind, waves, foam, clouds all
// advance) and reports drained wall-clock ms per frame (CPU encode + GPU),
// rounds interleaved over every (view, share, drop) variant.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, unlinkSync } from "node:fs";
import * as vg from "vgpu/node";
import { createJoinedFrame, VIEW_ORDER } from "../../src/joined/frame.js";
import { loadJoinedShaders, createStarsNode } from "../../src/joined/shaders-node.js";

const args = process.argv.slice(2);
const mode = args[0] ?? "shots";
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const OUTPUT = [Number(opt("w", 1762)), Number(opt("h", 1101))];
const directDraws = args.includes("--direct");
const views = opt("views", VIEW_ORDER.join(",")).split(",");
const out = opt("out", null);
const frames = Number(opt("frames", mode === "bench" ? 24 : mode === "walk" ? 16 : 12));

const gpu = await vg.init();
const device = gpu.gpu;
const errors = [];
gpu.onError((e) => { if (errors.length < 20) errors.push(String(e?.message ?? e)); });
device.addEventListener?.("uncapturederror", (e) => { if (errors.length < 20) errors.push(String(e.error?.message ?? e)); });

const shaders = await loadJoinedShaders();
const stars = await createStarsNode(device);
const jf = createJoinedFrame(vg, gpu, { shaders, stars, output: OUTPUT, canvasFormat: "bgra8unorm", pixelShare: Number(opt("share", 0.5)), directDraws });
if (args.includes("--noseed")) jf.seedTransport = false;
if (args.includes("--nolanddepth")) jf.seaLandDepth = false;
for (const part of (opt("drop", "").split(",").filter(Boolean))) if (mode !== "bench") jf.setPart(part, false);
const TU = globalThis.GPUTextureUsage;
const canvas = device.createTexture({ size: OUTPUT, format: "bgra8unorm", usage: TU.RENDER_ATTACHMENT | TU.COPY_SRC });
const canvasView = canvas.createView();
const row = Math.ceil((OUTPUT[0] * 4) / 256) * 256;
const readBuf = device.createBuffer({ size: row * OUTPUT[1], usage: globalThis.GPUBufferUsage.MAP_READ | globalThis.GPUBufferUsage.COPY_DST });
const drain = () => device.queue.onSubmittedWorkDone();

async function savePng(file) {
  const e = device.createCommandEncoder();
  e.copyTextureToBuffer({ texture: canvas }, { buffer: readBuf, bytesPerRow: row }, OUTPUT);
  device.queue.submit([e.finish()]);
  await readBuf.mapAsync(1);
  const m = new Uint8Array(readBuf.getMappedRange());
  const o = Buffer.alloc(OUTPUT[0] * OUTPUT[1] * 4);
  for (let y = 0; y < OUTPUT[1]; y++) o.set(m.subarray(y * row, y * row + OUTPUT[0] * 4), y * OUTPUT[0] * 4);
  readBuf.unmap();
  const raw = `${file}.raw`;
  writeFileSync(raw, o);
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgra", "-s", `${OUTPUT[0]}x${OUTPUT[1]}`, "-i", raw, file]);
  unlinkSync(raw);
}

function report(label) {
  if (errors.length) {
    console.log(`${label}: ${errors.length} GPU errors`);
    for (const e of errors.splice(0)) console.log("  ", e.slice(0, 400));
  }
}

try {
  if (mode === "shots") {
    mkdirSync(out, { recursive: true });
    // --cam x,y,z,azimuthDeg,pitchDeg: a free camera (as joined.html's line prints it)
    const camArg = opt("cam", null)?.split(",").map(Number);
    for (const v of views) {
      jf.setView(v);
      if (camArg) jf.setFreeCamera({ eye: camArg.slice(0, 3), azimuth: camArg[3] * Math.PI / 180, pitch: camArg[4] * Math.PI / 180, cat: [camArg[0], camArg[1] - 1.6, camArg[2]] });
      for (let i = 0; i < frames; i++) jf.render(1 / 60, { targetView: canvasView });
      await drain();
      const file = `${out}/${v}${camArg ? "-cam" : ""}-${Math.round(jf.pixelShare * 100)}${jf.seedTransport ? "" : "-noseed"}.png`;
      await savePng(file);
      report(v);
      console.log(file, `inner ${jf.inner.join("x")}`, JSON.stringify(jf.sea.stats().visiblePatches));
    }
  } else if (mode === "walk") {
    mkdirSync(out, { recursive: true });
    for (const v of views) {
      jf.setView(v);
      jf.walk = Number(opt("speed", 1.4));
      for (let i = 0; i < 6; i++) jf.render(1 / 60, { targetView: canvasView });
      for (let i = 0; i < frames; i++) {
        jf.render(1 / 60, { targetView: canvasView });
        await drain();
        await savePng(`${out}/${v}-walk-${String(i).padStart(2, "0")}.png`);
      }
      jf.walk = 0;
      report(v);
      console.log(`${out}/${v}-walk-*.png`);
    }
  } else if (mode === "bench") {
    const shares = opt("shares", "0.5").split(",").map(Number);
    const drops = opt("drop", "").split(",").filter(Boolean);
    const variants = [];
    for (const v of views) for (const s of shares) for (const d of ["", ...drops]) variants.push({ v, s, d });
    const rounds = Number(opt("rounds", 3));
    const results = new Map(variants.map((x) => [`${x.v}@${x.s}${x.d ? `-${x.d}` : ""}`, []]));
    for (let r = 0; r < rounds; r++) {
      for (const x of variants) {
        if (jf.pixelShare !== x.s) jf.setPixelShare(x.s);
        jf.setView(x.v);
        for (const p of ["land", "sea", "sky", "clouds", "shadows", "resolve"]) jf.setPart(p, p !== x.d);
        jf.seedTransport = x.d !== "seed"; // "--drop seed": transport without the land's depth
        jf.seaLandDepth = x.d !== "landdepth"; // "--drop landdepth": no sea.setLandDepth
        for (let i = 0; i < 8; i++) jf.render(1 / 60, { targetView: canvasView });
        await drain();
        const t0 = performance.now();
        for (let i = 0; i < frames; i++) jf.render(1 / 60, { targetView: canvasView });
        const cpu = performance.now() - t0;
        await drain();
        const wall = performance.now() - t0;
        // Solo frames: drain after each, so the CPU time is encode alone
        // (no queue back-pressure) and serial is CPU + GPU end to end.
        let solo = 0;
        let serial = 0;
        for (let i = 0; i < 8; i++) {
          const a = performance.now();
          jf.render(1 / 60, { targetView: canvasView });
          solo += performance.now() - a;
          await drain();
          serial += performance.now() - a;
        }
        results.get(`${x.v}@${x.s}${x.d ? `-${x.d}` : ""}`).push({ wall: wall / frames, cpu: cpu / frames, solo: solo / 8, serial: serial / 8 });
        report(x.v);
      }
    }
    const med = (a) => { const s = [...a].sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; };
    const rows = [];
    for (const [k, list] of results) {
      rows.push({
        variant: k,
        wallMs: +med(list.map((z) => z.wall)).toFixed(2),
        cpuSoloMs: +med(list.map((z) => z.solo)).toFixed(2),
        serialMs: +med(list.map((z) => z.serial)).toFixed(2),
        rounds: list.map((z) => +z.wall.toFixed(2)),
      });
    }
    console.table(rows);
    console.log(JSON.stringify(rows));
  }
} finally {
  report("end");
  jf.dispose();
  stars.dispose();
  canvas.destroy();
  readBuf.destroy();
  gpu.dispose();
}
