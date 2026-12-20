// Draw one detail-survey setting (its live camera and clock) under variants,
// for looking at the waterline: parts or core switches off, the clock moved.
//   gpu.sh node scripts/hw/waterline-probe.mjs --out <survey dir> --id 23 --dir <pictures>
//        [--variants "base;nosea:part=sea;t-4:dt=-4;noswash:off=groundSwash;still:frames=1"]
//        [--share 0.5] [--frames 60] [--crop w:h:x:y] [--seq 24 --walk 1.2]
// --seq n: after each variant's settle, n more frames at 30 fps, each saved
// (<label>-sNN.jpg), the camera walking --walk m/s along its heading (0 stands).
// Each variant: label:key=value,key=value. Keys: part (a part off), off (core
// switch off, several with +), on (core switch on), dt (seconds added to the clock), set (a frame
// flag, k=v as joined-pair's --set), frames, sky (sky events forced, a+b).
// --moments <json>: live's cameras and clocks at several moments (an array of
// { time, eye, azimuth, pitch, cat, heading }); each variant is drawn at each,
// into <label>-mK.jpg.
import * as vg from "vgpu/node";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const OUT = resolve(opt("out"));
const DIR = resolve(opt("dir", join(OUT, "probe")));
const id = Number(opt("id", 23));
const OUTPUT = [1762, 1101];
const settings = JSON.parse(readFileSync(join(OUT, "settings.json"), "utf8"));
const cams = JSON.parse(readFileSync(join(OUT, "live", "cams.json"), "utf8"));
const s = settings.find((x) => x.id === id);
if (opt("minutes", null)) s.minutes = Number(opt("minutes")); // --minutes: another hour, same place
const c = cams[id];
const variants = opt("variants", "base").split(";").filter(Boolean).map((v) => {
  const [label, rest = ""] = v.split(":");
  const o = { label, parts: [], offs: [], ons: [], dt: 0, sets: [], frames: Number(opt("frames", 60)) };
  for (const kv of rest.split(",").filter(Boolean)) {
    const [k, ...val] = kv.split("=");
    const value = val.join("=");
    if (k === "part") o.parts.push(value);
    else if (k === "off") o.offs.push(...value.split("+"));
    else if (k === "on") o.ons.push(...value.split("+"));
    else if (k === "dt") o.dt = Number(value);
    else if (k === "set") o.sets.push(value);
    else if (k === "frames") o.frames = Number(value);
    else if (k === "sky") o.sky = value.split("+");
  }
  return o;
});
mkdirSync(DIR, { recursive: true });

const { createJoinedFrame } = await import(join(ROOT, "src/joined/frame.js"));
const { loadJoinedShaders, createStarsNode } = await import(join(ROOT, "src/joined/shaders-node.js"));
const gpu = await vg.init();
const device = gpu.gpu;
const errors = [];
gpu.onError((e) => { if (errors.length < 20) errors.push(String(e?.message ?? e)); });
const stars = await createStarsNode(device);
const jf = createJoinedFrame(vg, gpu, { shaders: await loadJoinedShaders(), stars, output: OUTPUT, canvasFormat: "bgra8unorm", pixelShare: Number(opt("share", 0.5)) });
const TU = globalThis.GPUTextureUsage, BU = globalThis.GPUBufferUsage;
const canvas = device.createTexture({ size: OUTPUT, format: "bgra8unorm", usage: TU.RENDER_ATTACHMENT | TU.COPY_SRC });
const canvasView = canvas.createView();
async function grab(file) {
  const [w, h] = OUTPUT, row = Math.ceil((w * 4) / 256) * 256;
  const buf = device.createBuffer({ size: row * h, usage: BU.MAP_READ | BU.COPY_DST });
  const e = device.createCommandEncoder();
  e.copyTextureToBuffer({ texture: canvas }, { buffer: buf, bytesPerRow: row }, [w, h]);
  device.queue.submit([e.finish()]);
  await buf.mapAsync(1);
  const m = new Uint8Array(buf.getMappedRange());
  const o = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) o.set(m.subarray(y * row, y * row + w * 4), y * w * 4);
  buf.unmap(); buf.destroy();
  const raw = `${file}.raw`;
  writeFileSync(raw, o);
  const crop = opt("crop", null);
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgra", "-s", `${w}x${h}`, "-i", raw, ...(crop ? ["-vf", `crop=${crop}`] : []), "-q:v", "3", file]);
  unlinkSync(raw);
}
try {
  jf.posedWake = !args.includes("--nowake"); // the posed cat stirs the water, as live's
  jf.setView("forest");
  jf.setFreeCamera({ eye: c.eye, azimuth: c.azimuth, pitch: c.pitch, cat: c.cat, yaw: c.heading, elevation: s.elevation, distance: s.distance, minutes: s.minutes, weather: s.weather });
  jf.time = (c.time ?? 100) - 45;
  for (let i = 0; i < 400; i++) { jf.render(0.1, { targetView: canvasView }); if (i % 50 === 49) await device.queue.onSubmittedWorkDone(); }
  const moments = opt("moments", null) ? JSON.parse(readFileSync(opt("moments"), "utf8")) : null;
  for (const v of variants) for (const [mi, m] of (moments ?? [c]).entries()) {
    for (const p of ["sea", "land", "sky", "actors", "shadows"]) { try { jf.setPart(p, !v.parts.includes(p)); } catch {} }
    jf.setCoreSwitches({ ...Object.fromEntries(v.offs.map((k) => [k, false])), ...Object.fromEntries(v.ons.map((k) => [k, true])) });
    jf.setSkyEvents?.({ on: true, force: v.sky ?? null });
    for (const kv of v.sets) { const [k, val] = kv.split("~"); jf[k] = val === "1" || val === "true"; }
    if (moments) jf.setFreeCamera({ eye: m.eye, azimuth: m.azimuth, pitch: m.pitch, cat: m.cat, yaw: m.heading, elevation: s.elevation, distance: s.distance, minutes: s.minutes, weather: s.weather });
    jf.resetHistory();
    jf.requestShadowRefresh();
    jf.time = (m.time ?? 100) + v.dt - v.frames / 30;
    for (let i = 0; i < v.frames; i++) jf.render(1 / 30, { targetView: canvasView });
    await device.queue.onSubmittedWorkDone();
    if (v.sky && jf.skyEvents?.last) { const L = jf.skyEvents.last; console.log(v.label, JSON.stringify(L.uniforms), "flash", L.flash?.toFixed?.(3), "land", L.landFlash?.toFixed?.(3)); }
    await grab(join(DIR, `${s.name}-${v.label}${moments ? `-m${mi}` : ""}.jpg`));
    const seq = Number(opt("seq", 0)), walk = Number(opt("walk", 0));
    for (let k = 1; k <= seq; k++) {
      const d = (walk * k) / 30;
      const eye = [c.eye[0] + Math.sin(c.azimuth) * d, c.eye[1], c.eye[2] - Math.cos(c.azimuth) * d];
      const cat = [c.cat[0] + Math.sin(c.azimuth) * d, c.cat[1], c.cat[2] - Math.cos(c.azimuth) * d];
      if (walk) jf.setFreeCamera({ eye, azimuth: c.azimuth, pitch: c.pitch, cat, yaw: c.heading, elevation: s.elevation, distance: s.distance, minutes: s.minutes, weather: s.weather });
      jf.render(1 / 30, { targetView: canvasView });
      await device.queue.onSubmittedWorkDone();
      await grab(join(DIR, `${s.name}-${v.label}-s${String(k).padStart(2, "0")}.jpg`));
    }
    console.log(v.label, errors.length ? errors.splice(0).join(" | ").slice(0, 300) : "ok");
  }
} finally {
  jf.dispose(); stars.dispose(); canvas.destroy(); gpu.dispose();
}
