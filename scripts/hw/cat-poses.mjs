// The joined cat's CPU output over a scripted walk, run, jump, turn and
// swim, without a GPU: every buffer write the cat actor makes (bones now and
// before, its uniforms) plus its scissor, silhouette box, LOD and follow
// camera, frame by frame. Math.random is seeded, so two runs of one tree
// match bit for bit; two trees are compared with --compare.
//
//   node scripts/hw/cat-poses.mjs --out <file.json>
//   node scripts/hw/cat-poses.mjs --compare <a.json> <b.json>
import { readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };

if (args.includes("--compare")) {
  const i = args.indexOf("--compare");
  const [a, b] = [args[i + 1], args[i + 2]].map((f) => JSON.parse(readFileSync(f, "utf8")));
  if (a.length !== b.length) { console.log(`frame counts differ: ${a.length} vs ${b.length}`); process.exit(1); }
  let worst = { d: 0 }, mismatched = 0;
  for (let f = 0; f < a.length; f++) {
    const keys = new Set([...Object.keys(a[f]), ...Object.keys(b[f])]);
    for (const k of keys) {
      const x = a[f][k], y = b[f][k];
      const xs = JSON.stringify(x), ys = JSON.stringify(y);
      if (xs === ys) continue;
      mismatched++;
      if (Array.isArray(x) && Array.isArray(y) && x.length === y.length) {
        for (let j = 0; j < x.length; j++) {
          const d = Math.abs(x[j] - y[j]);
          if (!(d <= worst.d)) worst = { d, frame: f, key: k, index: j, a: x[j], b: y[j] };
        }
      } else worst = { d: Infinity, frame: f, key: k, a: xs.slice(0, 120), b: ys.slice(0, 120) };
    }
  }
  console.log(mismatched === 0 ? `identical: ${a.length} frames` : `${mismatched} differing records; worst ${JSON.stringify(worst)}`);
  process.exit(mismatched === 0 ? 0 : 2);
}

// Seeded Math.random (mulberry32) before anything draws from it. Two
// streams: one for the game's cat and walker (inside their calls), one for
// everything else (three.js ids, which any new Object3D draws), so a change
// in how many helper objects the frame makes does not shift the cat's dice.
const streams = { other: 0x2f6b1c3d, cat: 0x51ed270b };
let active = "other";
Math.random = () => {
  streams[active] = (streams[active] + 0x6d2b79f5) | 0;
  let t = streams[active];
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
function ownDice(obj) {
  for (const k of Object.keys(obj)) {
    const f = obj[k];
    if (typeof f !== "function") continue;
    obj[k] = function (...a) {
      const was = active;
      active = "cat";
      try { return f.apply(this, a); } finally { active = was; }
    };
  }
}

// WebGPU stand-ins: usage flags, and a device whose objects accept anything.
for (const name of ["GPUBufferUsage", "GPUTextureUsage", "GPUShaderStage"]) {
  globalThis[name] = new Proxy({}, { get: () => 1 });
}
const stub = () => new Proxy(function () {}, {
  get: (t, k) => (k === "then" ? undefined : k === "size" ? 1024 : stub()),
  apply: () => stub(),
});
let bufferId = 0;
const ids = new WeakMap();
let frameWrites = null;
const device = new Proxy({}, {
  get(_, k) {
    if (k === "createBuffer") return (d) => { const b = stub(); ids.set(b, `buf${bufferId++}:${d.size}`); return b; };
    if (k === "queue") return {
      writeBuffer(buf, off, data) {
        if (!frameWrites) return;
        const src = ArrayBuffer.isView(data) ? data : new Float32Array(data);
        frameWrites[`${ids.get(buf)}@${off}`] = Array.from(new Float32Array(src.buffer, src.byteOffset, src.byteLength >> 2));
      },
      submit() {}, writeTexture() {},
    };
    return () => stub();
  },
});

const { buildIslandCoreData } = await import("../../src/core/pack.js");
const { createCatActor } = await import("../../src/joined/actors-cat.js");
const { createViews } = await import("../../src/joined/views.js");
const { evaluateLighting } = await import("../../src/core/lighting.js");

const seed = 1847;
const packed = buildIslandCoreData(seed);
const views = createViews(packed.obstacles);
const core = { textures: {}, buffers: {}, width: 881, height: 551 };
const actor = createCatActor(device, { shader: "", core, obstacles: packed.obstacles, seed });
actor.state.driven = true;
ownDice(actor.cat);
ownDice(actor.walker);

const dt = 1 / 60;
const out = [];
let t = 20;
// Scripted input: [seconds, input]
const W = (m, extra = {}) => ({ move: m, run: false, jump: false, ...extra });
const SCRIPT = [
  { view: "shore", steps: [[0.5, W([0, 0])], [2, W([0, 1])], [1, W([0.7, 0.7])], [1.5, W([0, 1], { run: true })], [0.05, W([0, 1], { run: true, jump: true })], [1.2, W([0, 1], { run: true })], [0.05, W([0, 0], { jump: true })], [1, W([0, 0])], [1, W([-1, 0])]] },
  { view: "forest", steps: [[1, W([0, 1])], [1, W([1, 0], { run: true })], [0.5, W([0, 0])]] },
  { view: "seaback", steps: [[6, W([0, 1])], [3, W([0, 1], { run: true })], [2, W([0.5, 0.5])], [1, W([0, 0])]] },
];
for (const leg of SCRIPT) {
  const v = views[leg.view];
  const lighting = evaluateLighting({ minutes: v.minutes, weatherName: v.weather });
  const yaw = Number.isFinite(v.yaw) ? v.yaw : v.azimuth + Math.PI / 4;
  frameWrites = {};
  actor.place(v.cat[0], v.cat[2], yaw, { yaw, elevation: v.elevation, distance: v.distance });
  for (const [seconds, input] of leg.steps) {
    for (let s = 0; s < Math.round(seconds / dt); s++) {
      t += dt;
      actor.state.input = input;
      frameWrites = {};
      actor.advance(dt, t);
      const camera = { ...v, ...actor.followCamera() };
      actor.update(dt, { view: camera, camera, lighting, time: t, size: [core.width, core.height], outputHeight: 1101, output: [1762, 1101] });
      const st = actor.state;
      out.push({
        ...frameWrites,
        camera: [...camera.eye, camera.azimuth, camera.pitch, ...camera.cat],
        state: [st.visible, st.bodyMesh, st.baked, st.shellCount, st.castOn],
        scissor: st.scissor, ghostRect: st.ghostRect,
        swim: [actor.walker.cat.swim ?? 0, actor.walker.cat.air ?? 0],
      });
    }
  }
}
const file = opt("out", null);
const swimFrames = out.filter((f) => f.swim[0] > 0.5).length, airFrames = out.filter((f) => f.swim[1] > 0).length;
console.log(`${out.length} frames; swimming ${swimFrames}, in the air ${airFrames}`);
if (file) writeFileSync(file, JSON.stringify(out));
