// Projected/clipmap frequency-decoupled ocean renderer built on vgpu.
// Shared by both `?sea=mesh` inside the game (src/main.js), the standalone
// comparison lab (sea.html / src/sea-lab.js), and headless Node GPU tests.
//
// Pass graph per frame:
//   1. seaDisplace  (compute, ~2k-8k verts): displaces culled clipmap + skirt
//      vertices ONCE from cascade-0 modes + analytical broad swells -> 80 B SeaVertex.
//   2. seaTransport (1/4-res ceil(W/2)xceil(H/2), 2x rgba16float + depth32float):
//      per-triangle inland culling in VS + blurred sky/archipelago/island reflections
//      + seabed/caustics/kelp. Writes valid weight 1.0 in envRefl.a (cleared 0.0).
//   3. seaSurface   (full-res WxH, directly onto output + depth32float):
//      Up to 3 specialized bucket draws (zero overdraw, fewest registers/bindings):
//        Draw 3a: OPEN    (sea-surface-open.wgsl: offshore > 28 m, no wakes, ZERO discard!)
//        Draw 3b: COAST   (sea-surface-coast.wgsl: shallow/swash, no rocks/wakes, VS tri cull)
//        Draw 3c: CONTACT (sea-surface.wgsl: boulders, wakes, or unified mode, VS tri cull)
//        Draw 3d: sea-sky-bg fullscreen triangle (z = 0, depth write OFF, compare "equal")
//                 -> Hardware Early-Z skips 100% of drawn sea pixels!
import { compute, draw, sampler, storage, target, uniforms } from "vgpu";
import { magicVariant } from "./sea-sky-magic.js";
import {
  DEFAULT_SEA_SWITCHES, MAX_PATCHES, PATCH_INDICES, PATCH_VERTS, SEA_SWITCH_NAMES,
  buildPatchIndices, buildRockOccupancy, buildSeaPatches, extractWakeCircles,
  packSeaFrame, packSwitchMask, seaFrameToObject,
} from "./sea-mesh-grid.js";

const PATCH_BYTES = 48;
const VERTEX_BYTES = 80;

function transportDimensions(size) {
  return [Math.max(1, Math.ceil(size[0] / 2)), Math.max(1, Math.ceil(size[1] / 2))];
}

// Zero-copy depth attachment adapter around a vgpu Surface or Target.
// Attaches a managed depth32float texture (RENDER_ATTACHMENT | TEXTURE_BINDING)
// directly to the color target so Pass 3 renders straight into the swapchain
// with Reversed-Z depth (and exposes depthTexture for downstream TSR).
function createDepthBackedTarget(gpu, colorTarget) {
  const device = gpu.gpu;
  let depthTex = null;
  let depthView = null;
  let currentSize = [0, 0];
  let depthFacet = null;

  function ensureSize(size) {
    const w = Math.max(1, Math.floor(size[0]));
    const h = Math.max(1, Math.floor(size[1]));
    if (depthTex && currentSize[0] === w && currentSize[1] === h) return;
    const old = depthTex;
    depthTex = device.createTexture({
      label: "skycope-sea-depth",
      size: [w, h],
      format: "depth32float",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    depthView = depthTex.createView();
    currentSize = [w, h];
    depthFacet = {
      format: "depth32float",
      gpu: depthTex,
      view: depthView,
      size: currentSize,
    };
    if (old) old.destroy();
  }

  ensureSize(colorTarget.size);

  const wrapper = {
    get gpu() { return colorTarget.gpu; },
    get size() { return colorTarget.size; },
    get texelSize() { return colorTarget.texelSize; },
    get color() { return colorTarget.color; },
    get colors() { return colorTarget.colors; },
    get format() { return colorTarget.format; },
    get sampleCount() { return colorTarget.sampleCount; },
    get depth() { return depthFacet; },
    get resourceIdentity() { return colorTarget.resourceIdentity; },
    onDestroy(cb) { return colorTarget.onDestroy(cb); },
    read() { return colorTarget.read(); },
    readFloats() { return colorTarget.readFloats(); },
    resize(size) { ensureSize(size); },
    renderPassDescriptor(opts = {}) {
      ensureSize(colorTarget.size);
      const base = colorTarget.renderPassDescriptor(opts);
      const preserve = !!opts.preserve;
      return {
        ...base,
        depthStencilAttachment: {
          view: depthView,
          depthLoadOp: preserve ? "load" : "clear",
          depthClearValue: opts.clearDepth ?? 0,
          depthStoreOp: "store",
        },
      };
    },
    get depthTexture() { return depthTex; },
    get depthView() { return depthView; },
    dispose() {
      depthTex?.destroy();
      depthTex = null;
      depthView = null;
    },
  };
  return wrapper;
}

// Create the mesh + frequency-decoupled sea renderer.
// `shaders`: { displace, transport, surfaceOpen, surfaceCoast, surface, skyBg }.
// `resources`: initial shared textures/buffers from the host.
export function createSeaMesh(gpu, { output, shaders, resources, vgpu = null }) {
  const api = vgpu ?? { compute, draw, sampler, storage, target, uniforms };
  const device = gpu.gpu;
  let fullSize = [output.size[0], output.size[1]];
  let tSize = transportDimensions(fullSize);

  // ---- Buffers, Samplers & Targets ----
  const patchIndices = buildPatchIndices();
  const patchIndexBuffer = device.createBuffer({
    label: "skycope-sea-patch-indices",
    size: patchIndices.byteLength,
    usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(patchIndexBuffer, 0, patchIndices);
  const patchGeometry = {
    indexBuffer: patchIndexBuffer,
    indexFormat: "uint16",
    indexCount: PATCH_INDICES,
  };

  const clampSampler = api.sampler(gpu, {
    minFilter: "linear",
    magFilter: "linear",
    addressModeU: "clamp-to-edge",
    addressModeV: "clamp-to-edge",
  });

  const patchesBytes = MAX_PATCHES * PATCH_BYTES;
  const verticesBytes = MAX_PATCHES * PATCH_VERTS * VERTEX_BYTES;
  const patchesBuf = api.storage(gpu, patchesBytes, "read");
  const verticesBuf = api.storage(gpu, verticesBytes, "read-write");
  const patchScratch = new ArrayBuffer(patchesBytes);
  const frameScratch = new ArrayBuffer(26 * 16);

  const switches = { ...DEFAULT_SEA_SWITCHES };
  const initialFrameBuf = packSeaFrame({
    uniforms: resources.atmosphere,
    patchCount: 0,
    flags: packSwitchMask(switches),
    transportSize: tSize,
    fullSize,
    out: frameScratch,
  });
  const seaFrame = api.uniforms(gpu, seaFrameToObject(initialFrameBuf));

  const transportTarget = api.target(gpu, {
    label: "skycope-sea-transport",
    size: tSize,
    colors: [{ format: "rgba16float" }, { format: "rgba16float" }],
    depth: "depth32float",
  });

  const ownsDepth = !output.depth;
  const surfaceTarget = ownsDepth ? createDepthBackedTarget(gpu, output) : output;

  const dummyF32 = device.createTexture({
    size: [1, 1], format: "rgba32float", usage: GPUTextureUsage.TEXTURE_BINDING,
  });
  const dummyU32 = device.createTexture({
    size: [1, 1], format: "rg32uint", usage: GPUTextureUsage.TEXTURE_BINDING,
  });
  const dummyF16 = device.createTexture({
    size: [1, 1], format: "rgba16float", usage: GPUTextureUsage.TEXTURE_BINDING,
  });
  const dummyF32View = dummyF32.createView();
  const dummyU32View = dummyU32.createView();
  const dummyF16View = dummyF16.createView();

  const staticTex = {
    shoreRocks: resources.shoreRocks ?? dummyF32View,
    shoreGrid: resources.shoreGrid ?? dummyU32View,
    landField: resources.landField ?? dummyF16View,
    catWake: resources.catWake ?? dummyF32View,
    islandTable: resources.islandTable ?? dummyF32View,
    worldLayer: resources.worldLayer ?? dummyF16View,
    coverageLayer: resources.coverageLayer ?? dummyF16View,
  };

  // ---- Pipelines ----
  const displacePass = api.compute(gpu, shaders.displace, {
    label: "skycope-sea-displace",
    set: {
      seaFrame,
      modes: resources.modes,
      patches: patchesBuf,
      vertices: verticesBuf,
    },
  });

  // Non-indexed (384 verts/patch) so vs_main collapses wholly-inland triangles to zero area.
  const transportPass = api.draw(gpu, {
    label: "skycope-sea-transport",
    shader: shaders.transport,
    vertices: PATCH_INDICES,
    depth: { write: true, compare: "greater" },
    cull: "none",
    set: {
      atmosphere: resources.atmosphere,
      seaFrame,
      vertices: verticesBuf,
      filtering: resources.filtering,
      cloudNoise: resources.cloudNoise,
      skyTexture: resources.skyTexture,
      waves0: resources.waves0,
      waves1: resources.waves1,
      waves2: resources.waves2,
      waves3: resources.waves3,
      skyTable: resources.skyTable,
      landField: staticTex.landField,
      islandTable: staticTex.islandTable,
    },
  });

  // Lean Open-Sea & Coast shared binding set (11 textures: NO rocks, NO wakes, NO worldLayer).
  const leanSurfaceSet = () => ({
    atmosphere: resources.atmosphere,
    seaFrame,
    vertices: verticesBuf,
    filtering: resources.filtering,
    clampSampler,
    cloudNoise: resources.cloudNoise,
    skyTexture: resources.skyTexture,
    starCatalog: resources.starCatalog,
    waves0: resources.waves0,
    waves1: resources.waves1,
    waves2: resources.waves2,
    waves3: resources.waves3,
    foamLayer: resources.foamLayer,
    islandTable: staticTex.islandTable,
    envReflTex: transportTarget.colors[0],
    bedTransTex: transportTarget.colors[1],
  });

  // Bucket 0: OPEN (indexed 81 verts/patch, zero discard -> 100% Hardware Early-Z).
  const openShaderSrc = shaders.surfaceOpen ?? shaders.surface;
  const openAsleep = api.draw(gpu, {
    label: "skycope-sea-surface-open",
    shader: magicVariant(openShaderSrc, false),
    geometry: patchGeometry,
    depth: { write: true, compare: "greater" },
    cull: "none",
    set: shaders.surfaceOpen ? leanSurfaceSet() : null,
  });
  const openAwake = api.draw(gpu, {
    label: "skycope-sea-surface-open-magic",
    shader: magicVariant(openShaderSrc, true),
    geometry: patchGeometry,
    depth: { write: true, compare: "greater" },
    cull: "none",
    set: shaders.surfaceOpen ? leanSurfaceSet() : null,
  });

  // Bucket 1: COAST (non-indexed 384 verts/patch for VS inland triangle culling, zero rocks/wakes).
  const coastShaderSrc = shaders.surfaceCoast ?? shaders.surface;
  const coastAsleep = api.draw(gpu, {
    label: "skycope-sea-surface-coast",
    shader: magicVariant(coastShaderSrc, false),
    vertices: PATCH_INDICES,
    depth: { write: true, compare: "greater" },
    cull: "none",
    set: shaders.surfaceCoast ? leanSurfaceSet() : null,
  });
  const coastAwake = api.draw(gpu, {
    label: "skycope-sea-surface-coast-magic",
    shader: magicVariant(coastShaderSrc, true),
    vertices: PATCH_INDICES,
    depth: { write: true, compare: "greater" },
    cull: "none",
    set: shaders.surfaceCoast ? leanSurfaceSet() : null,
  });

  // Bucket 2: CONTACT (full rocks + wakes + unified Beer-Lambert, non-indexed VS inland tri culling).
  const contactSurfaceSet = () => ({
    ...leanSurfaceSet(),
    shoreRocks: staticTex.shoreRocks,
    shoreGrid: staticTex.shoreGrid,
    catWake: staticTex.catWake,
    worldLayer: staticTex.worldLayer,
    coverageLayer: staticTex.coverageLayer,
  });
  const surfaceAsleep = api.draw(gpu, {
    label: "skycope-sea-surface-contact",
    shader: magicVariant(shaders.surface, false),
    vertices: PATCH_INDICES,
    depth: { write: true, compare: "greater" },
    cull: "none",
    set: contactSurfaceSet(),
  });
  const surfaceAwake = api.draw(gpu, {
    label: "skycope-sea-surface-contact-magic",
    shader: magicVariant(shaders.surface, true),
    vertices: PATCH_INDICES,
    depth: { write: true, compare: "greater" },
    cull: "none",
    set: contactSurfaceSet(),
  });

  const skyBgCommonSet = () => ({
    atmosphere: resources.atmosphere,
    filtering: resources.filtering,
    skyTexture: resources.skyTexture,
    starCatalog: resources.starCatalog,
    worldLayer: staticTex.worldLayer,
    coverageLayer: staticTex.coverageLayer,
  });
  const skyBgAsleep = api.draw(gpu, {
    label: "skycope-sea-sky-bg",
    shader: magicVariant(shaders.skyBg, false),
    vertices: 3,
    depth: { write: false, compare: "equal" },
    cull: "none",
    set: skyBgCommonSet(),
  });
  const skyBgAwake = api.draw(gpu, {
    label: "skycope-sea-sky-bg-magic",
    shader: magicVariant(shaders.skyBg, true),
    vertices: 3,
    depth: { write: false, compare: "equal" },
    cull: "none",
    set: skyBgCommonSet(),
  });

  // ---- State ----
  let enabled = true;
  let visiblePatches = 0;
  let openCount = 0;
  let coastCount = 0;
  let contactCount = 0;
  let openFirst = 0;
  let coastFirst = 0;
  let contactFirst = 0;
  let awakeNow = false;
  let prevCamera = null;
  let jitterPx = [0, 0];
  let prevJitterPx = [0, 0];
  let displaceCpuMs = 0;
  let rockSat = null;
  let wakeCircles = [];

  function setRockData(shoreData) {
    rockSat = shoreData ? buildRockOccupancy(shoreData) : null;
  }

  function setWakeData(wakeFloat32) {
    wakeCircles = extractWakeCircles(wakeFloat32);
  }

  function setSwitch(name, on) {
    if (!SEA_SWITCH_NAMES.includes(name)) {
      throw new Error(`Unknown sea switch "${name}". Valid: ${SEA_SWITCH_NAMES.join(", ")}`);
    }
    switches[name] = !!on;
    return { ...switches };
  }

  function setStatic(tex) {
    Object.assign(staticTex, tex);
    transportPass.set({
      landField: staticTex.landField,
      islandTable: staticTex.islandTable,
    });
    const leanPatch = { islandTable: staticTex.islandTable };
    if (shaders.surfaceOpen) {
      openAsleep.set(leanPatch);
      openAwake.set(leanPatch);
    }
    if (shaders.surfaceCoast) {
      coastAsleep.set(leanPatch);
      coastAwake.set(leanPatch);
    }
    const contactPatch = {
      shoreRocks: staticTex.shoreRocks,
      shoreGrid: staticTex.shoreGrid,
      catWake: staticTex.catWake,
      islandTable: staticTex.islandTable,
      worldLayer: staticTex.worldLayer,
      coverageLayer: staticTex.coverageLayer,
    };
    surfaceAsleep.set(contactPatch);
    surfaceAwake.set(contactPatch);
    const bgPatch = {
      worldLayer: staticTex.worldLayer,
      coverageLayer: staticTex.coverageLayer,
    };
    skyBgAsleep.set(bgPatch);
    skyBgAwake.set(bgPatch);
  }

  function resize(newSize) {
    const w = Math.max(1, Math.floor(newSize[0]));
    const h = Math.max(1, Math.floor(newSize[1]));
    if (w === fullSize[0] && h === fullSize[1]) return;
    fullSize = [w, h];
    tSize = transportDimensions(fullSize);
    transportTarget.resize(tSize);
    if (ownsDepth) surfaceTarget.resize(fullSize);
    const rebind = {
      envReflTex: transportTarget.colors[0],
      bedTransTex: transportTarget.colors[1],
    };
    if (shaders.surfaceOpen) {
      openAsleep.set(rebind);
      openAwake.set(rebind);
    }
    if (shaders.surfaceCoast) {
      coastAsleep.set(rebind);
      coastAwake.set(rebind);
    }
    surfaceAsleep.set(rebind);
    surfaceAwake.set(rebind);
  }

  async function compile() {
    const surfSig = { colors: [output.format], depth: "depth32float" };
    const jobs = [
      transportPass.compile(transportTarget),
      surfaceAsleep.compile(surfSig),
      surfaceAwake.compile(surfSig),
      skyBgAsleep.compile(surfSig),
      skyBgAwake.compile(surfSig),
    ];
    if (shaders.surfaceOpen) {
      jobs.push(openAsleep.compile(surfSig), openAwake.compile(surfSig));
    }
    if (shaders.surfaceCoast) {
      jobs.push(coastAsleep.compile(surfSig), coastAwake.compile(surfSig));
    }
    await Promise.all(jobs);
  }

  // Prepare CPU patch cull, 3-bucket classification, update uniforms, and
  // dispatch vertex displacement compute pass. Call BEFORE `encode()`.
  function prepare(atmosphereUniforms, {
    skyTexture,
    foamLayer,
    worldLayer,
    coverageLayer,
    awake = false,
    cull = true,
    unified = false,
  } = {}) {
    const t0 = performance.now();
    if (output.size[0] !== fullSize[0] || output.size[1] !== fullSize[1]) {
      resize(output.size);
    }
    awakeNow = !!(awake && switches.magic);
    const camera = {
      eye: [atmosphereUniforms.flight[0], atmosphereUniforms.flight[1], atmosphereUniforms.flight[2]],
      azimuth: atmosphereUniforms.flight[3],
      pitch: atmosphereUniforms.pitch,
      pointer: atmosphereUniforms.pointer ?? [0.5, 0.5],
      time: atmosphereUniforms.time,
    };
    const splitPipelines = !!(switches.split && shaders.surfaceOpen && shaders.surfaceCoast);
    const built = buildSeaPatches(camera, fullSize, {
      cull,
      rockSat,
      wakeCircles,
      unified,
      splitPipelines,
      outBuffer: patchScratch,
    });
    visiblePatches = built.count;
    openCount = built.openCount;
    coastCount = built.coastCount;
    contactCount = built.contactCount;
    openFirst = built.openFirst;
    coastFirst = built.coastFirst;
    contactFirst = built.contactFirst;

    // If transport pass is disabled, also disable upsample reads so surface falls back cleanly.
    const effectiveSwitches = switches.transport ? switches : { ...switches, upsample: false };
    const frameBuf = packSeaFrame({
      uniforms: { ...atmosphereUniforms, resolution: fullSize },
      prevCamera,
      jitterPx,
      prevJitterPx,
      patchCount: visiblePatches,
      flags: packSwitchMask(effectiveSwitches),
      transportSize: tSize,
      fullSize,
      out: frameScratch,
    });
    seaFrame.set(seaFrameToObject(frameBuf));

    if (visiblePatches > 0) {
      patchesBuf.write(new Uint8Array(patchScratch, 0, visiblePatches * PATCH_BYTES));
      const workgroups = Math.ceil((visiblePatches * PATCH_VERTS) / 64);
      displacePass.dispatch(workgroups);
    }

    const commonUpdate = {
      atmosphere: { ...atmosphereUniforms, resolution: fullSize },
      ...(skyTexture ? { skyTexture } : {}),
    };
    if (switches.transport) {
      transportPass.set(commonUpdate);
    }

    const leanUpdate = {
      ...commonUpdate,
      ...(foamLayer ? { foamLayer } : {}),
    };
    if (openCount > 0) {
      (awakeNow ? openAwake : openAsleep).set(leanUpdate);
    }
    if (coastCount > 0) {
      (awakeNow ? coastAwake : coastAsleep).set(leanUpdate);
    }
    if (contactCount > 0) {
      (awakeNow ? surfaceAwake : surfaceAsleep).set({
        ...leanUpdate,
        ...(worldLayer ? { worldLayer } : {}),
        ...(coverageLayer ? { coverageLayer } : {}),
      });
    }
    (awakeNow ? skyBgAwake : skyBgAsleep).set({
      ...commonUpdate,
      ...(worldLayer ? { worldLayer } : {}),
      ...(coverageLayer ? { coverageLayer } : {}),
    });

    prevCamera = camera;
    prevJitterPx = [jitterPx[0], jitterPx[1]];
    displaceCpuMs = performance.now() - t0;
  }

  function passOpts(timedPass, name, tgt, extra) {
    if (!timedPass) return { target: tgt, ...extra };
    const res = timedPass(name, tgt);
    return res === tgt ? { target: tgt, ...extra } : { ...res, ...extra };
  }

  function encode(currentFrame, { timedPass = null } = {}) {
    if (switches.transport) {
      currentFrame.pass(
        passOpts(timedPass, "seaTransport", transportTarget, { clear: [0, 0, 0, 0], clearDepth: 0 }),
        (pass) => {
          if (visiblePatches > 0) {
            pass.draw(transportPass, { vertices: PATCH_INDICES, instances: visiblePatches });
          }
        },
      );
    }

    const activeOpen = awakeNow ? openAwake : openAsleep;
    const activeCoast = awakeNow ? coastAwake : coastAsleep;
    const activeContact = awakeNow ? surfaceAwake : surfaceAsleep;
    const activeSkyBg = awakeNow ? skyBgAwake : skyBgAsleep;
    currentFrame.pass(
      passOpts(timedPass, "seaSurface", surfaceTarget, { clear: [0, 0, 0, 1], clearDepth: 0 }),
      (pass) => {
        if (openCount > 0) {
          pass.draw(activeOpen, { indices: PATCH_INDICES, instances: openCount, firstInstance: openFirst });
        }
        if (coastCount > 0) {
          pass.draw(activeCoast, { vertices: PATCH_INDICES, instances: coastCount, firstInstance: coastFirst });
        }
        if (contactCount > 0) {
          pass.draw(activeContact, { vertices: PATCH_INDICES, instances: contactCount, firstInstance: contactFirst });
        }
        pass.draw(activeSkyBg, { vertices: 3 });
      },
    );
  }

  function stats() {
    const transportPixels = tSize[0] * tSize[1];
    const fullPixels = fullSize[0] * fullSize[1];
    const buffers = {
      patchIndexBytes: patchIndices.byteLength,
      patchesBytes,
      verticesBytes,
      seaFrameBytes: 26 * 16,
      transportEnvReflBytes: transportPixels * 8,
      transportBedTransBytes: transportPixels * 8,
      transportDepthBytes: transportPixels * 4,
      surfaceDepthBytes: ownsDepth ? fullPixels * 4 : 0,
    };
    const totalVramBytes = Object.values(buffers).reduce((a, b) => a + b, 0);
    return {
      enabled,
      visiblePatches,
      openPatches: openCount,
      coastPatches: coastCount,
      contactPatches: contactCount,
      vertices: visiblePatches * PATCH_VERTS,
      triangles: visiblePatches * 128,
      fullSize: [...fullSize],
      transportSize: [...tSize],
      displaceCpuMs,
      switches: { ...switches },
      buffers,
      totalVramBytes,
    };
  }

  return {
    get enabled() { return enabled; },
    set enabled(v) { enabled = !!v; },
    get switches() { return { ...switches }; },
    get depthTexture() { return ownsDepth ? surfaceTarget.depthTexture : output.depth?.gpu ?? null; },
    get transportTarget() { return transportTarget; },
    get verticesBuffer() { return verticesBuf; },
    setJitter(jx, jy) { jitterPx = [jx, jy]; },
    resetHistory() { prevCamera = null; },
    setRockData,
    setWakeData,
    setSwitch,
    setStatic,
    resize,
    compile,
    prepare,
    encode,
    stats,
    dispose() {
      if (ownsDepth) surfaceTarget.dispose();
      patchIndexBuffer.destroy();
      dummyF32.destroy();
      dummyU32.destroy();
      dummyF16.destroy();
    },
  };
}
