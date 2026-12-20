// Short joined-frame probe. Run through scripts/agents/gpu.sh on a timestamp device.
import { createHash } from "node:crypto";
import { registerHooks } from "node:module";
import * as vg from "vgpu/node";
import { createStarsNode, loadJoinedShaders } from "../src/joined/shaders-node.js";

// Turn on the existing pass timer only in this diagnostic process.
const hook = registerHooks({
  load(url, context, next) {
    const result = next(url, context);
    if (url.endsWith("/src/joined/frame.js")) {
      result.source = result.source.toString().replace("passTimers: false", "passTimers: true");
    }
    // Diagnostic only: repeat just the cull against complete same-frame
    // depth, with exactly the same jitter, for an optimistic savings bound.
    if (url.endsWith("/src/core/renderer.js")) {
      result.source = result.source.toString()
        .replace("const jitterPx =", "if (switches.repeatCull) frameIndex--; const jitterPx =")
        .replace("if (switches.visOccluders) {", "if (switches.visOccluders && !switches.repeatCull) {");
    }
    return result;
  },
});
const { createJoinedFrame } = await import("../src/joined/frame.js");
hook.deregister();
const gpu = await vg.init({ requiredFeatures: ["timestamp-query"] });
const device = gpu.gpu;
const errors = [];
gpu.onError(e => errors.push(e.message));
const output = [1762, 1101];
const canvas = device.createTexture({ size: output, format: "bgra8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
const targetView = canvas.createView();
const stars = await createStarsNode(device);
const shaders = await loadJoinedShaders();
// Exclude rock frustum stats. Rock post-LOD stats have their own counters.
shaders.core.cullOccluders = shaders.core.cullOccluders.replace(/^.*atomicAdd.*STAT_(INST|TRIS)_FRUSTUM.*$/gm, "");
// Count distinct instances through LOD and Hi-Z, regardless of cross-fades.
// The bin counters still give the number of emitted rows.
shaders.core.cullInstances = shaders.core.cullInstances.replaceAll("], activeCount);", "], 1u);");
const pictures = new Map();
const reference = new Map();
const digest = data => createHash("sha256").update(data).digest("hex");
async function comparePicture(name, tightPlants, buffer) {
  const bytesPerRow = Math.ceil(output[0] / 64) * 256;
  const enc = device.createCommandEncoder();
  enc.copyTextureToBuffer({ texture: canvas }, { buffer, bytesPerRow }, output);
  device.queue.submit([enc.finish()]);
  await buffer.mapAsync(GPUMapMode.READ);
  const image = new Uint8Array(buffer.getMappedRange(), 0, bytesPerRow * output[1]);
  if (!tightPlants) {
    pictures.set(name, image.slice());
  } else {
    const old = pictures.get(name);
    let error = 0, changed = 0;
    for (let y = 0; y < output[1]; y++) for (let x = 0; x < output[0]; x++) {
      const i = y * bytesPerRow + 4 * x;
      const diff = (old[i] - image[i]) ** 2 + (old[i + 1] - image[i + 1]) ** 2 + (old[i + 2] - image[i + 2]) ** 2;
      error += diff;
      if (diff) changed++;
    }
    console.log(name, "changed pixels", changed, "PSNR", 10 * Math.log10(255 ** 2 * 3 * output[0] * output[1] / error));
  }
  buffer.unmap();
}

async function probe(tightPlants) {
  const jf = createJoinedFrame(vg, gpu, { stars, shaders, output, pixelShare: 0.5 });
  jf.oneSubmit = false; // timer maps after core submission
  const { core, packed } = jf;
  const [w, h] = jf.inner;
  const stride = Math.ceil(w / 64) * 64;
  const bytes = stride * h * 4;
  const rows = core.buffers.visibleBuf;
  const read = device.createBuffer({ size: bytes * 3 + rows.size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const copy = (enc, texture, offset) => enc.copyTextureToBuffer({ texture }, { buffer: read, offset, bytesPerRow: stride * 4 }, [w, h]);
  async function owners(name) {
    // Save depth before actors and water. Neither updates visTex.
    const render = core.render;
    core.render = opts => render({ ...opts, afterShade(enc) {
      copy(enc, core.textures.depthTex, 0);
      opts.afterShade(enc);
    } });
    try { jf.render(1 / 60, { targetView }); } finally { core.render = render; }
    const enc = device.createCommandEncoder();
    copy(enc, core.textures.depthTex, bytes);
    copy(enc, core.textures.visTex, 2 * bytes);
    enc.copyBufferToBuffer(rows, 0, read, 3 * bytes, rows.size);
    device.queue.submit([enc.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const data = new Uint32Array(read.getMappedRange());
    const n = stride * h;
    // Padding in a reused readback buffer can contain the previous image.
    for (let y = 0; y < 3 * h; y++) data.fill(0, y * stride + w, (y + 1) * stride);
    const triangles = new Set(), slots = new Set(), instances = new Set();
    // Slots move as workgroups append to bins. Compare the actual row
    // and triangle per pixel, including those behind the sea or cat.
    const ids = new Uint32Array(2 * n);
    let pixels = 0;
    for (let i = 0; i < n; i++) {
      const id = data[2 * n + i];
      if (!id || id >= 0x80000000) continue;
      const slot = id & 0x40000000 ? (id >>> 12) & 0x3ffff : (id >>> 9) - 1;
      const inst = data[3 * n + 2 * slot] & 0xffffff;
      if (inst < packed.rockInstCount) continue;
      ids[2 * i] = data[3 * n + 2 * slot];
      ids[2 * i + 1] = id & (id & 0x40000000 ? 4095 : 511);
      if (data[i] !== data[n + i]) continue;
      triangles.add(id);
      slots.add(slot);
      instances.add(inst);
      pixels++;
    }
    const hashes = { ids: digest(ids), depth: digest(data.subarray(0, n)) };
    if (!tightPlants) reference.set(name, hashes);
    else console.log(name, "identical plant IDs", hashes.ids === reference.get(name).ids,
      "identical depth", hashes.depth === reference.get(name).depth);
    read.unmap();
    let ownerTris = 0;
    for (const slot of slots) ownerTris += packed.geoList.find(g => slot >= g.sliceStart && slot < g.sliceStart + g.sliceCap).triCount;
    return { instances: instances.size, rows: slots.size, ownerTris, triangles: triangles.size, pixels };
  }
  function stages(s) {
    const b = s.bins;
    const plants = v => [v.instances - b.rockVisibleInstances, v.triangles - b.rockVisibleTriangles];
    return { chunks: [s.afterFrustum.chunks, s.afterOcclusion.chunks, s.afterFrustum.chunkHiZCulledInstances],
      frustum: [s.afterFrustum.evaluatedInstances, s.afterFrustum.trianglesLod0], lod: plants(s.afterLod), drawn: plants(s.afterOcclusion),
      rows: b.opaqueInstances + b.cutoutInstances + b.ditherInstances - b.rockVisibleInstances,
      terrain: b.terrainVisibleTriangles, rocks: b.rockVisibleTriangles, cutout: b.cutoutTriangles };
  }
  try {
    console.log({ tightPlants }, jf.inner, core.hizSize, packed.counts);
    for (const name of (process.argv[2] ?? "forest,storm,shore,boat,seaback,night").split(",")) {
      jf.setView(name);
      jf.setCoreSwitches({ occlusion: false });
      jf.render(1 / 60, { targetView });
      const off = stages(await core.readStats());
      await core.sync();
      if (!tightPlants) console.log(name, "off", JSON.stringify(off), "refresh", core.timer.summary().last.shadowDepth);

      jf.setCoreSwitches({ tightPlants });
      const render = core.render;
      let args;
      core.render = opts => {
        args = { ...opts, afterShade: null };
        return render(opts);
      };
      for (let i = 0; i < 5; i++) jf.render(1 / 60, { targetView });
      await core.sync();
      core.timer.clear();
      core.render = render;
      // Replay the joined inputs in isolation. On Metal the first render
      // timestamp pair otherwise includes waits on sea/sky work.
      for (let i = 0; i < 7; i++) {
        render(args);
        await core.sync();
      }
      console.log(name, JSON.stringify(core.timer.summary().p50));
      render({ ...args, switches: { ...args.switches, repeatCull: true, visMain: false, classify: false } });
      const fullDepth = stages(await core.readStats()).drawn;
      const final = await owners(name);
      const stats = await core.readStats();
      console.log(name, JSON.stringify({ ...stages(stats), fullDepth, final, sun: stats.shadow.refresh }));
      await comparePicture(name, tightPlants, read);
      if (errors.length) throw Error(errors[0]);
    }
  } finally {
    read.destroy();
    jf.dispose();
  }
}

try {
  await probe(false);
  await probe(true);
} finally {
  stars.dispose();
  canvas.destroy();
  gpu.dispose();
}
