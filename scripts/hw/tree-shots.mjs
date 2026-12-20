// Every tree kind on the island, one standing tree each, from 5 m and 25 m
// (tree audit, 18 Dec): the joined frame with a free camera aimed at a tree
// picked from the layout, from its most open side.
//
//   gpu.sh node scripts/hw/tree-shots.mjs --out <dir> [--only umbrella,snag] [--dist 5,25]
//          [--pick N] [--seed 1847] [--frames 40] [--list]
//
// Writes <out>/<kind>-<dist>m.jpg. --pick takes the Nth best-placed tree
// of a kind (0 first), so a second look sees another individual.
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { vegetationLayout, growthTraits } from "../../src/vegetation.js";
import { placesLayout } from "../../src/place-layout.js";
import { groundHeight } from "../../src/terrain.js";
import { rockFootprints } from "../../src/forest.js";
import { rockLayout } from "../../src/rocks.js";
import { placeRocks } from "../../src/place-rocks.js";
import { seededRandom } from "../../src/random.js";

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
const OUTPUT = [1200, 750];
const OUT = opt("out", "/private/tmp/claude-502/s/614229638100/scratchpad/trees/audit");
const seed = Number(opt("seed", 1847));
const frames = Number(opt("frames", 40));
const pickN = Number(opt("pick", 0));
const dists = opt("dist", "5,25").split(",").map(Number);
// --lod k: distance levels picked as if the picture were k times taller (k 8: the finest levels, to tell a level from the growth).
const lodMul = Number(opt("lod", 1));
const tag = lodMul !== 1 ? `-lod${lodMul}` : "";

// The trees by kind: tree habits (vegetation.js HABITS), snags and
// saplings, the fynbos proteas and aloes, the landmark milkwood.
// (As createVegetation: nothing grows through a boulder; the rocks are
// laid out first from the forest's own random stream.)
const rockList = placeRocks(seed, rockLayout(seededRandom(seed)));
const avoid = rockFootprints(rockList);
const layout = vegetationLayout(seed).filter((p) => !avoid(p.x, p.z, p.kind === "tree" ? 0.25 + p.height * 0.034 : 0.05));
const rockBlock = rockList.map((r) => ({ x: r.position?.x ?? r.x, z: r.position?.z ?? r.z, r: r.radius ?? r.scale?.x ?? 1.5 }));
const traits = growthTraits(seed);
const kindOf = (p) => {
  if (p.kind === "tree") return p.form === "snag" ? "snag" : p.form === "sapling" ? "sapling" : traits[p.ecotype].habit;
  return p.kind === "protea" || p.kind === "aloe" ? p.kind : null;
};
const trees = layout.filter((p) => p.kind === "tree");
const tall = layout.filter((p) => p.kind === "tree" || p.kind === "shrub");
// Openness: few trees near the plant, and a clear line from one side.
function bestSide(p, d) {
  let best = null;
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2;
    const dx = Math.sin(a), dz = Math.cos(a);
    let block = 0;
    for (const q of tall) {
      if (q === p) continue;
      const rx = q.x - p.x, rz = q.z - p.z;
      const along = -(rx * dx + rz * dz); // distance back toward the eye
      if (along < 0.5 || along > d + 1) continue;
      const off = Math.abs(rx * dz - rz * dx);
      const r = (q.kind === "tree" ? 0.35 * q.height : 0.6 * q.height) + 0.3;
      if (off < r) block += q.height * (1 - along / (d + 2));
    }
    for (const q of rockBlock) {
      const rx = q.x - p.x, rz = q.z - p.z;
      const along = -(rx * dx + rz * dz);
      if (along < -q.r || along > d + q.r) continue;
      if (Math.abs(rx * dz - rz * dx) < q.r + 0.5) block += 6;
    }
    // The ground must not hide the tree: sight line from the eye to the
    // middle of the crown, clear of the terrain along the way.
    const ex = p.x - dx * d, ez = p.z - dz * d;
    const { eyeY, target } = sight(p, ex, ez, d);
    let hidden = 0;
    for (let t = 0.1; t < 0.95; t += 0.1) {
      const y = eyeY + (target - eyeY) * t;
      hidden += Math.max(0, groundHeight(ex + dx * d * t, ez + dz * d * t) + 0.4 - y);
    }
    // Below the sea is no place for the eye.
    const wet = groundHeight(ex, ez) < 0.3 ? 20 : 0;
    const score = block + hidden * 4 + wet;
    if (!best || score < best.score) best = { a, dx, dz, score };
  }
  return best;
}
function sight(p, ex, ez, d) {
  const gt = groundHeight(p.x, p.z);
  const eyeY = Math.max(groundHeight(ex, ez), gt - 1) + (d < 10 ? 1.5 : 3.0);
  return { eyeY, target: gt + p.height * (d < 10 ? 0.5 : 0.45) };
}
const groups = {};
for (const p of layout) {
  const k = kindOf(p);
  if (!k) continue;
  (groups[k] ??= []).push(p);
}
const order = ["canopy", "umbrella", "weeping", "columnar", "palm", "sapling", "snag", "protea", "aloe"];
const picks = {};
for (const k of order) {
  const all = groups[k] ?? [], near = all.filter((p) => Math.hypot(p.x - 6, p.z) < 75), list = near.length ? near : all;
  // Typical members: a height near the kind's median, then the most open.
  const hs = list.map((p) => p.height).sort((a, b) => a - b);
  const med = hs[Math.floor(hs.length / 2)] ?? 1;
  const typical = list.filter((p) => p.height > med * 0.8 && p.height < med * 1.35);
  const scored = (typical.length ? typical : list)
    .map((p) => ({ p, s: bestSide(p, 12) }))
    .sort((a, b) => a.s.score - b.s.score);
  picks[k] = scored[Math.min(pickN, scored.length - 1)]?.p ?? null;
}
const mw = placesLayout(seed).find((q) => q.id === "milkwood");
picks.landmark = { kind: "landmark", x: mw.x, z: mw.z, height: 7, seed: 1 };
// --at name:x:z:h[,…]: a tree at a known place (from a wood scan), shot as <name>.
for (const t of opt("at", "").split(",").filter(Boolean)) {
  const [name, x, z, h] = t.split(":");
  picks[name] = { kind: name, x: Number(x), z: Number(z), height: Number(h) };
}
const counts = Object.fromEntries(order.map((k) => [k, (groups[k] ?? []).length]));
console.log("counts", JSON.stringify(counts));
for (const [k, p] of Object.entries(picks)) if (p) console.log(k, p.x.toFixed(1), p.z.toFixed(1), "h", p.height.toFixed(2));
if (args.includes("--list")) process.exit(0);

const vg = await import("vgpu/node");
const { createJoinedFrame } = await import("../../src/joined/frame.js");
const { loadJoinedShaders, createStarsNode } = await import("../../src/joined/shaders-node.js");
const gpu = await vg.init();
const device = gpu.gpu;
const errors = [];
gpu.onError((e) => { if (errors.length < 20) errors.push(String(e?.message ?? e)); });
const shaders = await loadJoinedShaders();
const stars = await createStarsNode(device);
const jf = createJoinedFrame(vg, gpu, { shaders, stars, seed, output: OUTPUT, canvasFormat: "bgra8unorm", pixelShare: 0.5 });
const TU = globalThis.GPUTextureUsage, BU = globalThis.GPUBufferUsage;
const canvas = device.createTexture({ size: OUTPUT, format: "bgra8unorm", usage: TU.RENDER_ATTACHMENT | TU.COPY_SRC });
const canvasView = canvas.createView();
const row = Math.ceil((OUTPUT[0] * 4) / 256) * 256;
const readBuf = device.createBuffer({ size: row * OUTPUT[1], usage: BU.MAP_READ | BU.COPY_DST });
async function save(file) {
  const e = device.createCommandEncoder();
  e.copyTextureToBuffer({ texture: canvas }, { buffer: readBuf, bytesPerRow: row }, OUTPUT);
  device.queue.submit([e.finish()]);
  await readBuf.mapAsync(1);
  const m = new Uint8Array(readBuf.getMappedRange());
  const o = Buffer.alloc(OUTPUT[0] * OUTPUT[1] * 4);
  for (let y = 0; y < OUTPUT[1]; y++) o.set(m.subarray(y * row, y * row + OUTPUT[0] * 4), y * OUTPUT[0] * 4);
  readBuf.unmap();
  // (Piped: no raw frame on disk.)
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgra", "-s", `${OUTPUT[0]}x${OUTPUT[1]}`, "-i", "pipe:0", "-q:v", "4", file], { input: o, maxBuffer: 1 << 26 });
}

mkdirSync(OUT, { recursive: true });
const names = opt("only", [...order, "landmark", ...Object.keys(picks).filter((k) => !order.includes(k) && k !== "landmark")].join(",")).split(",");
try {
  jf.setView("forest");
  jf.lodMul = lodMul;
  jf.time = 80;
  for (let i = 0; i < 60; i++) jf.render(0.1, { targetView: canvasView });
  await device.queue.onSubmittedWorkDone();
  for (const name of names) {
    const p = picks[name];
    if (!p) { console.log(`${name}: none`); continue; }
    for (const d of dists) {
      const side = bestSide(p, d);
      const ex = p.x - side.dx * d, ez = p.z - side.dz * d;
      const { eyeY, target } = sight(p, ex, ez, d);
      const pitch = Math.atan2(target - eyeY, d);
      const az = Math.atan2(side.dx, side.dz) - Math.PI / 4;
      // The cat stands a little to the tree's side, for scale.
      const cx = p.x + side.dz * 1.4, cz = p.z - side.dx * 1.4;
      jf.setFreeCamera({ eye: [ex, eyeY, ez], azimuth: az, pitch, cat: [cx, groundHeight(cx, cz), cz], yaw: side.a + Math.PI / 2 });
      jf.resetHistory();
      jf.requestShadowRefresh();
      for (let i = 0; i < frames; i++) jf.render(1 / 30, { targetView: canvasView });
      await device.queue.onSubmittedWorkDone();
      await save(join(OUT, `${name}-${d}m${tag}.jpg`));
    }
    console.log(name, errors.length ? `${errors.length} GPU errors: ${errors.splice(0).join(" | ").slice(0, 300)}` : "ok");
  }
} finally {
  jf.dispose();
  stars.dispose();
  canvas.destroy();
  readBuf.destroy();
  gpu.dispose();
}
