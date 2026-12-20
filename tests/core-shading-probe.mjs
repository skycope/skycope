// Run via gpu.sh. Replay paired shader omissions on the very same joined
// visibility, uniforms and material lists. Diagnostic only, no image output.
import * as vg from "vgpu/node";
import { createJoinedFrame } from "../src/joined/frame.js";
import { createStarsNode, loadJoinedShaders } from "../src/joined/shaders-node.js";

const gpu = await vg.init({ requiredFeatures: ["timestamp-query"] });
const d = gpu.gpu;
const errors = [];
gpu.onError(e => errors.push(e.message));
const output = [1762, 1101];
const canvas = d.createTexture({ size: output, format: "bgra8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT });
const targetView = canvas.createView();
const stars = await createStarsNode(d);
const shaders = await loadJoinedShaders();
const groups = [];
const create = d.createBindGroup.bind(d);
d.createBindGroup = desc => { groups.push(desc.entries); return create(desc); };
// PROBE_FORMS=grownShoots,...: plant-form switches built into the island.
const forms = Object.fromEntries((process.env.PROBE_FORMS ?? "").split(",").filter(Boolean).map((k) => [k, true]));
const jf = createJoinedFrame(vg, gpu, { stars, shaders, output, forms });
const [w, h] = jf.inner;
const { visibleBuf, shadeDispatchBuf, frameUniforms } = jf.core.buffers;
const stride = Math.ceil(w / 64) * 64;
const bytes = stride * h * 4;
const read = d.createBuffer({ size: bytes + visibleBuf.size + 256, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
const queries = d.createQuerySet({ type: "timestamp", count: 32 });
const resolve = d.createBuffer({ size: 256, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });

async function pixels() {
  const enc = d.createCommandEncoder();
  enc.copyTextureToBuffer({ texture: jf.core.textures.visTex }, { buffer: read, bytesPerRow: stride * 4 }, [w, h]);
  enc.copyBufferToBuffer(visibleBuf, 0, read, bytes, visibleBuf.size);
  enc.copyBufferToBuffer(shadeDispatchBuf, 0, read, bytes + visibleBuf.size, 84);
  d.queue.submit([enc.finish()]);
  await read.mapAsync(1);
  const data = new Uint32Array(read.getMappedRange());
  const inst = new Uint32Array(jf.packed.instanceData.buffer);
  const count = Array(7).fill(0);
  let cutout = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const id = data[y * stride + x];
    if (!id) count[0]++;
    else if (id >= 0x80000000) count[id < 0xc0000000 ? 1 : id < 0xe0000000 ? 5 : 6]++;
    else {
      const slot = id & 0x40000000 ? (id >>> 12) & 0x3ffff : (id >>> 9) - 1;
      const flags = inst[14 * (data[bytes / 4 + slot * 2] & 0xffffff) + 13];
      count[flags & 255]++;
      if (flags & 16384) cutout++;
    }
  }
  const tiles = count.map((_, i) => data[(bytes + visibleBuf.size) / 4 + 3 * i]);
  console.log({ count, cutout, lanes: tiles.map(n => n * 64) });
  read.unmap();
  return tiles;
}

function pipeline(name, code, entries) {
  const module = d.createShaderModule({ code });
  const pipe = d.createComputePipeline({ layout: "auto", compute: {
    module, entryPoint: "cs_shade_" + name.toLowerCase(),
    constants: /@id\(7301\)/.test(code) ? { 7301: w / output[0] } : {},
  } });
  const bg = d.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries });
  return pass => { pass.setPipeline(pipe); pass.setBindGroup(0, bg); };
}

// AB then BA twice, a batch of eight frames per timestamp for ~8 us resolution.
async function pair(a, b, mat, direct) {
  const enc = d.createCommandEncoder();
  const runs = [a, b, b, a, a, b, b, a, a, b];
  runs.forEach((bind, i) => {
    const pass = enc.beginComputePass({ timestampWrites: { querySet: queries, beginningOfPassWriteIndex: i*2, endOfPassWriteIndex: i*2+1 } });
    bind(pass);
    for (let j = 0; j < 8; j++) {
      if (direct && bind === b) pass.dispatchWorkgroups(direct);
      else pass.dispatchWorkgroupsIndirect(shadeDispatchBuf, mat * 12);
    }
    pass.end();
  });
  enc.resolveQuerySet(queries, 0, runs.length * 2, resolve, 0);
  enc.copyBufferToBuffer(resolve, 0, read, 0, 256);
  d.queue.submit([enc.finish()]);
  await read.mapAsync(1);
  if (errors.length) throw Error(errors[0]);
  const times = new BigUint64Array(read.getMappedRange());
  const ms = [0, 0];
  for (let i = 2; i < runs.length; i++) ms[+(runs[i] === b)] += Number(times[2*i+1] - times[2*i]) / 32e6;
  read.unmap();
  return [...ms, ms[0] - ms[1]].map(n => +n.toFixed(3));
}

// Keep every auto-layout binding statically used, even when skipping a layer.
const skip = match => s => s.replaceAll(match, "if (frame.viewport.x < 0.0 && " + match.slice(4));
function omissions(name) {
  const tests = {
    direct: s => s,
    dispatch: s => s.replace('let dims = textureDimensions(visTex)', 'if (frame.viewport.x > 0.0) { return; } let dims = textureDimensions(visTex)'),
    rejectOnly: s => s.replace(name === 'Terrain' ? 'let triId =' : name === 'Cover' ? 'let slot =' : 'let lvlIdx =', 'if (frame.viewport.x > 0.0) { return; } $&'),
    sky: skip('if ((shadeFlags & SHADE_SKY_SH)'),
    motion: s => skip('if ((frame.switches.x & CULL_MOTION) != 0u')(s).replace('if ((frame.switches.x & CULL_MOTION) == 0u', 'if (frame.viewport.x > 0.0 || (frame.switches.x & CULL_MOTION) == 0u'),
  };
  tests.shadow = s => s.replace('if ((frame.switches.y & SHADE_SHADOW)', 'if (frame.viewport.x > 0.0 || (frame.switches.y & SHADE_SHADOW)');
  if (name === 'Terrain') Object.assign(tests, {
    surface: skip('if ((shadeFlags & SHADE_GROUND_SURF)'),
    micro: skip('if ((shadeFlags & SHADE_GROUND_MICRO)'),
    herbs: skip('if (litter > 0.02 && '),
    litter: skip('if (floorMix > 0.02'),
    noise: s => s.replace('let f = fract(p);', 'if (frame.viewport.x > 0.0) { return 0.5; } let f = fract(p);'),
    normals: skip('if ((shadeFlags & SHADE_NORMALS)'),
    scrub: skip('if ((shadeFlags & SHADE_GROUND_SCRUB)'),
    mid: skip('if ((shadeFlags & SHADE_GROUND_MID)'),
    swash: skip('if ((shadeFlags & SHADE_GROUND_SWASH)'),
  });
  if (name === 'Foliage') Object.assign(tests, {
    cutout: s => s.replace('let cutout = ', 'let cutout = frame.viewport.x < 0.0 && '),
    sample: s => s.replace(/texel = textureSample.*?;/g, 'if (frame.viewport.x < 0.0) { $& }'),
    // Light in a leaf (leaf-light.wgsl): off at run time, and compiled out.
    leafOff: s => s.replace(/let leafLight = .*?;/, 'let leafLight = frame.viewport.x < 0.0;'),
    leafGone: s => s.replace(/let leafLight = .*?;/, 'let leafLight = false;'),
    shootGone: s => s.replace(/let shoot = cutout && .*?;/, 'let shoot = false;'),
    leafNear: s => s.replace('if (stem < 0.5 && span', 'if (frame.viewport.x < 0.0 && stem < 0.5 && span'),
    leafProfile: s => s.replace('} else if (hasProfile) {', '} else if (frame.viewport.x < 0.0 && hasProfile) {'),
    leafNearGone: s => s.replace('if (stem < 0.5 && span', 'if (false && stem < 0.5 && span'),
    leafProfileGone: s => s.replace('} else if (hasProfile) {', '} else if (false && hasProfile) {'),
    leafTransGone: s => s.replace(/if \(leafLight\) \{(\s+)transmit = /, 'if (false && leafLight) {$1transmit = '),
    leafTrans: s => s.replace(/if \(leafLight\) \{(\s+)transmit = /, 'if (frame.viewport.x < 0.0 && leafLight) {$1transmit = '),
    flip: s => s.replace('if (setInfo.flutter <=', 'if (frame.viewport.x > 0.0 || setInfo.flutter <='),
  });
  if (name === 'Cover') tests.vertices = s => s.replace(/let c[12] = .*cover_vertex.*;/g, line => line.slice(0, 9) + 'c0;');
  if (name === 'Bark') tests.noise = s => s.replace('let f = fract(p);', 'if (frame.viewport.x > 0.0) { return 0.5; } let f = fract(p);');
  if (name === 'Bark') tests.surface = skip('if ((shadeFlags & SHADE_BARK_SURF)');
  if (name === 'Foliage' || name === 'Cover') tests.trans = skip(name === 'Cover' ? 'if ((shadeFlags & SHADE_LEAF_TRANS)' : 'if (isTranslucent && ');
  return tests;
}
const [views = "forest", materials] = process.argv.slice(2).filter(s => !s.startsWith("--"));
try {
  if (process.argv.includes("--original")) jf.setCoreSwitches({ compactShade: false, herbCache: false, cutoutMip: false });
  for (const view of views.split(",")) {
    jf.setView(view);
    for (let i = 0; i < 8; i++) jf.render(1/60, { targetView });
    const tiles = await pixels();
    const tileBuf = groups.find(g => g.some(e => e.binding === 3 && e.resource.buffer === shadeDispatchBuf)).find(e => e.binding === 4).resource.buffer;
    for (const [name, mat, length] of [["Terrain",1,22],["Foliage",4,17],["Cover",5,12],["Bark",3,19]]) {
      const candidates = groups.filter(g => g[0].resource.buffer === frameUniforms && g.some(e => e.binding === 2 && e.resource.buffer === tileBuf));
      const entries = candidates.find(g => g.length === length);
      if (!entries) throw Error(name + " groups " + candidates.map(g => g.length));
      const src = shaders.core['shade' + name].replaceAll(/_vgsl_\w+?__(?=SHADE_|FLAG_|CULL_)/g, '');
      if (materials && !materials.includes(name)) continue;
      const a = pipeline(name, src, entries);
      for (const [label, omit] of Object.entries(omissions(name))) {
        const code = omit(src);
        if (code === src && label !== 'direct') throw Error('unmatched ' + label);
        console.log(view, name, label, await pair(a, pipeline(name, code, entries), mat, label === 'direct' && tiles[mat]));
      }
    }
  }
} finally {
  jf.dispose(); stars.dispose(); canvas.destroy(); queries.destroy(); read.destroy(); resolve.destroy(); gpu.dispose();
}
