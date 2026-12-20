// Projected/clipmap frequency-decoupled ocean renderer built on vgpu.
// Shared by `?sea=mesh` inside the game (src/main.js), the standalone lab
// (sea.html / src/sea-lab.js), and headless Node GPU tests.
//
// Pass graph per frame:
//   1. seaDisplace  (compute, ~3k-12k verts): displaces culled clipmap + skirt
//      vertices ONCE from cascade-0 modes + analytical broad swells -> 80 B SeaVertex,
//      skips wave ALU on inland vertices, and writes per-vertex classification bits
//      into vertexFlags[] for watertight per-triangle bucket routing + landDepth cull.
//   2. seaTransport (1/4-res ceil(W/2)xceil(H/2), 2x rgba16float + r8unorm + depth32float):
//      skips behind-land pixels via optional landDepthTex, evaluates sky/archipelago/island
//      reflections, soft boulder reflections & shadows (r8unorm), seabed/caustics/kelp.
//   3. seaSurface   (full-res WxH, directly onto output + depth32float):
//      Optional Draw 3.0: sea-depth-seed (seeds on-tile depth from read-only landDepthTex)
//      Up to 4 disjoint, zero-overdraw specialized bucket draws (all <= 16 sampled textures):
//        Draw 3a: OPEN  (sea-surface-open.wgsl: offshore > 28 m, 0 discard, 12 textures)
//        Draw 3b: COAST (sea-surface-coast.wgsl: shallow/swash, 0 rocks/wakes, 13 textures)
//        Draw 3c: ROCK  (sea-surface-rock.wgsl: boulder collar only, 0 wakes, 15 textures)
//        Draw 3d: WAKE  (sea-surface.wgsl: active wake triangles only, 16 textures)
//        Draw 3e: sea-sky-bg fullscreen triangle (z = 0, compare "equal" -> Early-Z skips sea & land!)
import { compute, draw, sampler, storage, target, uniforms } from "vgpu";
import { magicVariant } from "./sea-sky-magic.js";
import { createFoamLaceTexture } from "./sea-foam-lace.js";
// The packed wake row (src/wake.js WAKE.width texels of vec4f).
const WAKE_ROW_BYTES = 128 * 16;
import {
  DEFAULT_SEA_SWITCHES, MAX_PATCHES, PATCH_INDICES, PATCH_VERTS, SEA_SWITCH_NAMES,
  buildPatchIndices, buildRockOccupancy, buildSeaPatches, extractWakeCircles, extractWakeShapes,
  packSeaFrame, packSwitchMask, seaFrameToObject,
} from "./sea-mesh-grid.js";

const PATCH_BYTES = 48;
const VERTEX_BYTES = 80;
const VERTEX_FLAGS_BYTES = 4;

function transportDimensions(size) {
  return [Math.max(1, Math.ceil(size[0] / 2)), Math.max(1, Math.ceil(size[1] / 2))];
}

function resolveTextureView(texOrView) {
  if (!texOrView) return null;
  if (typeof texOrView.createView === "function") return texOrView.createView();
  if (texOrView.view) return texOrView.view;
  if (texOrView.gpu && typeof texOrView.gpu.createView === "function") return texOrView.gpu.createView();
  return texOrView;
}

// Zero-copy depth attachment adapter around a vgpu Surface or Target.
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
// `shaders`: { displace, transport, surfaceOpen, surfaceCoast, surfaceRock, surface, depthSeed, skyBg }.
// `landBlend` (the joined frame): the coast and rock buckets blend over the
// land already drawn in `output`, as the live water does (ocean.wgsl, unified
// path): per-channel transmission through the water path to the land, faded
// over a rim. Two draws over the same triangles: a multiply draw (fragment
// fs_land_mul writes 1 - a: the land times what the water lets through) and
// the usual draw, now additive, writing water * a. Their shaders must carry
// `landDepthTex`, fs_land_mul and the alpha in fs_main (src/joined/sea-adapter.js
// rewrites them so); the land's depth is read from setLandDepth's texture,
// which must not be the pass's own depth attachment.
const LAND_ADD = { color: { src: "one", dst: "one" }, alpha: { src: "one", dst: "zero" } };
const LAND_MUL = { color: { src: "zero", dst: "src" }, alpha: { src: "zero", dst: "one" } };

// resources.atmosphere: the atmosphere record, packed into every draw's own
// buffer each prepare(); or shared vgpu uniforms (vg.uniforms, with the
// first record in resources.atmosphereValues), which the draws all bind and
// the caller sets once a frame before prepare (the joined frame).
export function createSeaMesh(gpu, { output, shaders, resources, vgpu = null, landBlend = false }) {
  const api = vgpu ?? { compute, draw, sampler, storage, target, uniforms };
  const device = gpu.gpu;
  let fullSize = [output.size[0], output.size[1]];
  let tSize = transportDimensions(fullSize);

  // ---- Buffers, Samplers, Procedural Textures & Targets ----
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

  // Trilinear repeat sampler (linear mipmap filtering for foamLaceTex, identical on 1-mip textures).
  const repeatSampler = api.sampler(gpu, {
    minFilter: "linear",
    magFilter: "linear",
    mipmapFilter: "linear",
    addressModeU: "repeat",
    addressModeV: "repeat",
    addressModeW: "repeat",
  });
  const clampSampler = api.sampler(gpu, {
    minFilter: "linear",
    magFilter: "linear",
    addressModeU: "clamp-to-edge",
    addressModeV: "clamp-to-edge",
  });

  const foamLace = createFoamLaceTexture(device);

  const patchesBytes = MAX_PATCHES * PATCH_BYTES;
  const verticesBytes = MAX_PATCHES * PATCH_VERTS * VERTEX_BYTES;
  const vertexFlagsBytes = MAX_PATCHES * PATCH_VERTS * VERTEX_FLAGS_BYTES;
  const patchesBuf = api.storage(gpu, patchesBytes, "read");
  const verticesBuf = api.storage(gpu, verticesBytes, "read-write");
  const vertexFlagsBuf = api.storage(gpu, vertexFlagsBytes, "read-write");
  const patchScratch = new ArrayBuffer(patchesBytes);
  const frameScratch = new ArrayBuffer(26 * 16);

  const switches = {
    ...DEFAULT_SEA_SWITCHES, lazyFoam: landBlend, rippleLight: landBlend,
    localRocks: landBlend, beachLight: landBlend, clearShelf: landBlend,
  };
  const sharedAtmosphere = typeof resources.atmosphere?.set === "function";
  const initialFrameBuf = packSeaFrame({
    uniforms: sharedAtmosphere ? resources.atmosphereValues : resources.atmosphere,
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
    colors: [
      { format: "rgba16float" },
      { format: "rgba16float" },
      { format: "r8unorm" },
    ],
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
  const dummyDepth = device.createTexture({
    label: "skycope-sea-dummy-land-depth",
    size: [1, 1],
    format: "depth32float",
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
  });
  const dummyF32View = dummyF32.createView();
  const dummyU32View = dummyU32.createView();
  const dummyF16View = dummyF16.createView();
  const dummyDepthView = dummyDepth.createView();

  const staticTex = {
    shoreRocks: resources.shoreRocks ?? dummyF32View,
    shoreGrid: resources.shoreGrid ?? dummyU32View,
    landField: resources.landField ?? dummyF16View,
    catWake: resources.catWake ?? dummyF32View,
    islandTable: resources.islandTable ?? dummyF32View,
    worldLayer: resources.worldLayer ?? dummyF16View,
    coverageLayer: resources.coverageLayer ?? dummyF16View,
  };
  let landDepthView = resolveTextureView(resources.landDepth) ?? null;

  // ---- Pipelines ----
  const displacePass = api.compute(gpu, shaders.displace, {
    label: "skycope-sea-displace",
    set: {
      seaFrame,
      modes: resources.modes,
      patches: patchesBuf,
      vertices: verticesBuf,
      vertexFlags: vertexFlagsBuf,
      shoreRocks: staticTex.shoreRocks,
      shoreGrid: staticTex.shoreGrid,
      catWake: staticTex.catWake,
    },
  });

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
      filtering: repeatSampler,
      cloudNoise: resources.cloudNoise,
      skyTexture: resources.skyTexture,
      waves0: resources.waves0,
      waves1: resources.waves1,
      waves2: resources.waves2,
      waves3: resources.waves3,
      skyTable: resources.skyTable,
      landField: staticTex.landField,
      islandTable: staticTex.islandTable,
      shoreRocks: staticTex.shoreRocks,
      shoreGrid: staticTex.shoreGrid,
      landDepthTex: landDepthView ?? dummyDepthView,
    },
  });

  const depthSeedPass = shaders.depthSeed ? api.draw(gpu, {
    label: "skycope-sea-depth-seed",
    shader: shaders.depthSeed,
    vertices: 3,
    writeMask: [],
    depth: { write: true, compare: "always" },
    cull: "none",
    set: { landDepthTex: landDepthView ?? dummyDepthView },
  }) : null;

  // Shared lean binding set (Bucket 0 OPEN: 12 sampled textures <= 16).
  const openSurfaceSet = () => ({
    atmosphere: resources.atmosphere,
    seaFrame,
    vertices: verticesBuf,
    vertexFlags: vertexFlagsBuf,
    filtering: repeatSampler,
    clampSampler,
    cloudNoise: resources.cloudNoise,
    skyTexture: resources.skyTexture,
    starCatalog: resources.starCatalog,
    waves0: resources.waves0,
    waves1: resources.waves1,
    waves2: resources.waves2,
    waves3: resources.waves3,
    foamLayer: resources.foamLayer,
    foamLaceTex: foamLace.view,
    islandTable: staticTex.islandTable,
    envReflTex: transportTarget.colors[0],
    bedTransTex: transportTarget.colors[1],
  });

  // Bucket 0a: pure OPEN patches (indexed 81 verts/patch, zero discard -> 100% HW Early-Z).
  const openShaderSrc = shaders.surfaceOpen ?? shaders.surface;
  const openAsleep = api.draw(gpu, {
    label: "skycope-sea-surface-open",
    shader: magicVariant(openShaderSrc, false),
    geometry: patchGeometry,
    depth: { write: true, compare: "greater" },
    cull: "none",
    set: shaders.surfaceOpen ? openSurfaceSet() : null,
  });
  const openAwake = api.draw(gpu, {
    label: "skycope-sea-surface-open-magic",
    shader: magicVariant(openShaderSrc, true),
    geometry: patchGeometry,
    depth: { write: true, compare: "greater" },
    cull: "none",
    set: shaders.surfaceOpen ? openSurfaceSet() : null,
  });
  // Bucket 0b: outer OPEN triangles inside mixed coastal patches when triSplit is ON.
  const openMixedAsleep = shaders.surfaceOpen ? api.draw(gpu, {
    label: "skycope-sea-surface-open-mixed",
    shader: magicVariant(openShaderSrc, false),
    entry: { vertex: "vs_main_mixed", fragment: "fs_main" },
    vertices: PATCH_INDICES,
    depth: { write: true, compare: "greater" },
    cull: "none",
    set: openSurfaceSet(),
  }) : null;
  const openMixedAwake = shaders.surfaceOpen ? api.draw(gpu, {
    label: "skycope-sea-surface-open-mixed-magic",
    shader: magicVariant(openShaderSrc, true),
    entry: { vertex: "vs_main_mixed", fragment: "fs_main" },
    vertices: PATCH_INDICES,
    depth: { write: true, compare: "greater" },
    cull: "none",
    set: openSurfaceSet(),
  }) : null;

  // Bucket 1: COAST (13 sampled textures <= 16, zero rocks/wakes).
  const coastSurfaceSet = () => ({
    ...openSurfaceSet(),
    rockShadowTex: transportTarget.colors[2],
    ...(landBlend ? { landDepthTex: landDepthView ?? dummyDepthView } : {}),
  });
  const coastShaderSrc = shaders.surfaceCoast ?? shaders.surface;
  const coastAsleep = api.draw(gpu, {
    label: "skycope-sea-surface-coast",
    shader: magicVariant(coastShaderSrc, false),
    vertices: PATCH_INDICES,
    depth: { write: true, compare: "greater" },
    cull: "none",
    ...(landBlend ? { colors: [{ blend: LAND_ADD }, null] } : {}),
    set: shaders.surfaceCoast ? coastSurfaceSet() : null,
  });
  const coastAwake = api.draw(gpu, {
    label: "skycope-sea-surface-coast-magic",
    shader: magicVariant(coastShaderSrc, true),
    vertices: PATCH_INDICES,
    depth: { write: true, compare: "greater" },
    cull: "none",
    ...(landBlend ? { colors: [{ blend: LAND_ADD }, null] } : {}),
    set: shaders.surfaceCoast ? coastSurfaceSet() : null,
  });

  // Bucket 2: ROCK (15 sampled textures <= 16, boulder collar only, zero wake.wgsl).
  const rockSurfaceSet = () => ({
    ...coastSurfaceSet(),
    shoreRocks: staticTex.shoreRocks,
    shoreGrid: staticTex.shoreGrid,
  });
  const rockAsleep = shaders.surfaceRock ? api.draw(gpu, {
    label: "skycope-sea-surface-rock",
    shader: magicVariant(shaders.surfaceRock, false),
    vertices: PATCH_INDICES,
    depth: { write: true, compare: "greater" },
    cull: "none",
    ...(landBlend ? { colors: [{ blend: LAND_ADD }, null] } : {}),
    set: rockSurfaceSet(),
  }) : null;
  const rockAwake = shaders.surfaceRock ? api.draw(gpu, {
    label: "skycope-sea-surface-rock-magic",
    shader: magicVariant(shaders.surfaceRock, true),
    vertices: PATCH_INDICES,
    depth: { write: true, compare: "greater" },
    cull: "none",
    ...(landBlend ? { colors: [{ blend: LAND_ADD }, null] } : {}),
    set: rockSurfaceSet(),
  }) : null;

  // Multiply twins of the coast and rock draws (landBlend): same triangles,
  // no depth or motion writes, fs_land_mul.
  const mulDraw = (label, src, set) => api.draw(gpu, {
    label, shader: magicVariant(src, false), vertices: PATCH_INDICES,
    depth: { write: false, compare: "greater" }, cull: "none",
    entry: { fragment: "fs_land_mul" },
    colors: [{ blend: LAND_MUL }, { writeMask: [] }],
    set,
  });
  const coastMul = landBlend && shaders.surfaceCoast ? mulDraw("skycope-sea-land-mul-coast", coastShaderSrc, coastSurfaceSet()) : null;
  const rockMul = landBlend && shaders.surfaceRock ? mulDraw("skycope-sea-land-mul-rock", shaders.surfaceRock, rockSurfaceSet()) : null;

  // Bucket 3: WAKE / CONTACT (16 sampled textures <= 16, active wakes or fallback when split/rockSplit OFF).
  // With landBlend it blends over the land as coast and rock do (its own
  // multiply twin): its shader then reads the wake row from a storage buffer
  // (src/joined/sea-adapter.js wakeFromBuffer), which frees the texture slot
  // landDepthTex takes. Without, a hard-edged block of opaque water at the beach.
  const wakeBuf = landBlend ? api.storage(gpu, WAKE_ROW_BYTES, "read") : null;
  const wakeSurfaceSet = () => {
    const set = { ...rockSurfaceSet(), catWake: wakeBuf ?? staticTex.catWake };
    if (!landBlend) delete set.landDepthTex;
    return set;
  };
  const surfaceAsleep = api.draw(gpu, {
    label: "skycope-sea-surface-wake",
    shader: magicVariant(shaders.surface, false),
    vertices: PATCH_INDICES,
    depth: { write: true, compare: "greater" },
    cull: "none",
    ...(landBlend ? { colors: [{ blend: LAND_ADD }, null] } : {}),
    set: wakeSurfaceSet(),
  });
  const surfaceAwake = api.draw(gpu, {
    label: "skycope-sea-surface-wake-magic",
    shader: magicVariant(shaders.surface, true),
    vertices: PATCH_INDICES,
    depth: { write: true, compare: "greater" },
    cull: "none",
    ...(landBlend ? { colors: [{ blend: LAND_ADD }, null] } : {}),
    set: wakeSurfaceSet(),
  });
  const wakeMul = landBlend ? mulDraw("skycope-sea-land-mul-wake", shaders.surface, wakeSurfaceSet()) : null;

  const skyBgCommonSet = () => ({
    atmosphere: resources.atmosphere,
    filtering: repeatSampler,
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
  let rockCount = 0;
  let wakeCount = 0;
  let openFirst = 0;
  let coastFirst = 0;
  let rockFirst = 0;
  let wakeFirst = 0;
  let mixedFirst = 0;
  let mixedCount = 0;
  let hillCulled = 0;
  let awakeNow = false;
  let prevCamera = null;
  let jitterPx = [0, 0];
  let prevJitterPx = [0, 0];
  let displaceCpuMs = 0;
  let rockSat = null;
  let wakeCircles = [];
  let wakeRow = null;

  function setRockData(shoreData) {
    rockSat = shoreData ? buildRockOccupancy(shoreData) : null;
  }

  // The packed wake row (src/wake.js). Kept: the patch sort reads it at
  // each frame's time (extractWakeShapes), as the displace pass does.
  function setWakeData(wakeFloat32) {
    if (wakeBuf && wakeFloat32) wakeBuf.write(wakeFloat32.subarray(0, WAKE_ROW_BYTES / 4));
    wakeCircles = extractWakeCircles(wakeFloat32);
    wakeRow = wakeCircles.length ? wakeFloat32 : null;
  }

  function setLandDepth(depthTexOrView) {
    const nextView = resolveTextureView(depthTexOrView) ?? null;
    if (nextView === landDepthView) return;
    landDepthView = nextView;
    const bound = landDepthView ?? dummyDepthView;
    transportPass.set({ landDepthTex: bound });
    depthSeedPass?.set({ landDepthTex: bound });
    if (landBlend) {
      for (const d of [coastAsleep, coastAwake, rockAsleep, rockAwake, coastMul, rockMul, surfaceAsleep, surfaceAwake, wakeMul]) d?.set({ landDepthTex: bound });
    }
  }

  function setSwitch(name, on) {
    if (!Object.hasOwn(switches, name)) {
      throw new Error(`Unknown sea switch "${name}". Valid: ${SEA_SWITCH_NAMES.join(", ")}`);
    }
    switches[name] = !!on;
    return { ...switches };
  }

  function setStatic(tex) {
    Object.assign(staticTex, tex);
    displacePass.set({
      shoreRocks: staticTex.shoreRocks,
      shoreGrid: staticTex.shoreGrid,
      catWake: staticTex.catWake,
    });
    transportPass.set({
      landField: staticTex.landField,
      islandTable: staticTex.islandTable,
      shoreRocks: staticTex.shoreRocks,
      shoreGrid: staticTex.shoreGrid,
    });
    const leanPatch = { islandTable: staticTex.islandTable };
    if (shaders.surfaceOpen) {
      openAsleep.set(leanPatch);
      openAwake.set(leanPatch);
      openMixedAsleep?.set(leanPatch);
      openMixedAwake?.set(leanPatch);
    }
    if (shaders.surfaceCoast) {
      coastAsleep.set(leanPatch);
      coastAwake.set(leanPatch);
    }
    const rockPatch = {
      shoreRocks: staticTex.shoreRocks,
      shoreGrid: staticTex.shoreGrid,
      islandTable: staticTex.islandTable,
    };
    rockAsleep?.set(rockPatch);
    rockAwake?.set(rockPatch);
    const wakePatch = {
      ...rockPatch,
      catWake: wakeBuf ?? staticTex.catWake,
    };
    surfaceAsleep.set(wakePatch);
    surfaceAwake.set(wakePatch);
    wakeMul?.set(wakePatch);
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
    const openRebind = {
      envReflTex: transportTarget.colors[0],
      bedTransTex: transportTarget.colors[1],
    };
    const coastRebind = {
      ...openRebind,
      rockShadowTex: transportTarget.colors[2],
    };
    if (shaders.surfaceOpen) {
      openAsleep.set(openRebind);
      openAwake.set(openRebind);
      openMixedAsleep?.set(openRebind);
      openMixedAwake?.set(openRebind);
    }
    if (shaders.surfaceCoast) {
      coastAsleep.set(coastRebind);
      coastAwake.set(coastRebind);
    }
    rockAsleep?.set(coastRebind);
    rockAwake?.set(coastRebind);
    surfaceAsleep.set(coastRebind);
    surfaceAwake.set(coastRebind);
    wakeMul?.set(coastRebind);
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
    if (depthSeedPass) jobs.push(depthSeedPass.compile(surfSig));
    if (shaders.surfaceOpen) {
      jobs.push(openAsleep.compile(surfSig), openAwake.compile(surfSig));
      if (openMixedAsleep) jobs.push(openMixedAsleep.compile(surfSig), openMixedAwake.compile(surfSig));
    }
    if (shaders.surfaceCoast) {
      jobs.push(coastAsleep.compile(surfSig), coastAwake.compile(surfSig));
    }
    if (rockAsleep) {
      jobs.push(rockAsleep.compile(surfSig), rockAwake.compile(surfSig));
    }
    await Promise.all(jobs);
  }

  function prepare(atmosphereUniforms, {
    skyTexture,
    foamLayer,
    worldLayer,
    coverageLayer,
    landDepth = undefined,
    detailHeight = null, // see packSeaFrame: the shown height when fewer pixels are drawn
    awake = false,
    cull = true,
    unified = false,
  } = {}) {
    const t0 = performance.now();
    if (landDepth !== undefined) setLandDepth(landDepth);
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
    const rockSplit = !!(switches.rockSplit && rockAsleep);
    const built = buildSeaPatches(camera, fullSize, {
      cull,
      rockSat,
      wakeCircles,
      wakeShapes: wakeRow && switches.wakes ? extractWakeShapes(wakeRow, camera.time) : wakeRow ? [] : null,
      unified,
      splitPipelines,
      rockSplit,
      hasLandDepth: !!landDepthView,
      landCull: switches.landCull,
      outBuffer: patchScratch,
    });
    visiblePatches = built.count;
    openCount = built.openCount;
    coastCount = built.coastCount;
    rockCount = built.rockCount;
    wakeCount = built.wakeCount;
    openFirst = built.openFirst;
    coastFirst = built.coastFirst;
    rockFirst = built.rockFirst;
    wakeFirst = built.wakeFirst;
    mixedFirst = built.mixedFirst;
    mixedCount = built.mixedCount;
    hillCulled = built.hillCulled;

    const effectiveSwitches = switches.transport
      ? { ...switches, rockSplit }
      : { ...switches, rockSplit, upsample: false, rockTransport: false };
    const frameBuf = packSeaFrame({
      uniforms: { ...atmosphereUniforms, resolution: fullSize },
      prevCamera,
      jitterPx,
      prevJitterPx,
      patchCount: visiblePatches,
      flags: packSwitchMask(effectiveSwitches) | (switches.lazyFoam ? 1 << 15 : 0)
        | (switches.rippleLight ? 1 << 16 : 0)
        | (switches.localRocks ? 1 << 17 : 0)
        | (landBlend && switches.beachLight ? 1 << 20 : 0)
        | (landBlend && switches.clearShelf ? 1 << 21 : 0),
      transportSize: tSize,
      fullSize,
      detailHeight,
      out: frameScratch,
    });
    seaFrame.set(seaFrameToObject(frameBuf));

    if (visiblePatches > 0) {
      patchesBuf.write(new Uint8Array(patchScratch, 0, visiblePatches * PATCH_BYTES));
      const workgroups = Math.ceil((visiblePatches * PATCH_VERTS) / 64);
      displacePass.dispatch(workgroups);
    }

    const commonUpdate = {
      ...(sharedAtmosphere ? {} : { atmosphere: { ...atmosphereUniforms, resolution: fullSize } }),
      ...(skyTexture ? { skyTexture } : {}),
    };
    if (switches.transport) {
      transportPass.set(commonUpdate);
    }

    const surfaceUpdate = {
      ...commonUpdate,
      ...(foamLayer ? { foamLayer } : {}),
    };
    const useTriSplit = !!(splitPipelines && switches.triSplit && openMixedAsleep && mixedCount > 0);
    if (openCount > 0) (awakeNow ? openAwake : openAsleep).set(surfaceUpdate);
    if (useTriSplit) (awakeNow ? openMixedAwake : openMixedAsleep).set(surfaceUpdate);
    if (coastCount > 0 || useTriSplit) (awakeNow ? coastAwake : coastAsleep).set(surfaceUpdate);
    if (rockAsleep && (rockCount > 0 || (useTriSplit && rockSplit && (rockCount + wakeCount) > 0))) {
      (awakeNow ? rockAwake : rockAsleep).set(surfaceUpdate);
    }
    if (wakeCount > 0 || (!rockSplit && rockCount > 0)) {
      (awakeNow ? surfaceAwake : surfaceAsleep).set(surfaceUpdate);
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
    const activeOpenMixed = awakeNow ? openMixedAwake : openMixedAsleep;
    const activeCoast = awakeNow ? coastAwake : coastAsleep;
    const activeRock = awakeNow ? rockAwake : rockAsleep;
    const activeWake = awakeNow ? surfaceAwake : surfaceAsleep;
    const activeSkyBg = awakeNow ? skyBgAwake : skyBgAsleep;
    const splitPipelines = !!(switches.split && shaders.surfaceOpen && shaders.surfaceCoast);
    const rockSplit = !!(switches.rockSplit && rockAsleep);
    const useTriSplit = !!(splitPipelines && switches.triSplit && activeOpenMixed && mixedCount > 0);

    currentFrame.pass(
      passOpts(timedPass, "seaSurface", surfaceTarget, { clear: [0, 0, 0, 1], clearDepth: 0 }),
      (pass) => {
        // Seed on-tile Reversed-Z depth from optional landDepthTex -> 100% HW Early-Z rejection!
        if (landDepthView && switches.landCull && depthSeedPass) {
          pass.draw(depthSeedPass, { vertices: 3 });
        }
        if (openCount > 0) {
          pass.draw(activeOpen, { indices: PATCH_INDICES, instances: openCount, firstInstance: openFirst });
        }
        if (useTriSplit) {
          // Disjoint, exhaustive per-triangle routing over mixed coastal/rock/wake patches.
          pass.draw(activeOpenMixed, { vertices: PATCH_INDICES, instances: mixedCount, firstInstance: mixedFirst });
          if (coastMul) pass.draw(coastMul, { vertices: PATCH_INDICES, instances: mixedCount, firstInstance: mixedFirst });
          pass.draw(activeCoast, { vertices: PATCH_INDICES, instances: mixedCount, firstInstance: mixedFirst });
          const rockSpan = rockCount + wakeCount;
          if (rockSplit && activeRock && rockSpan > 0) {
            if (rockMul) pass.draw(rockMul, { vertices: PATCH_INDICES, instances: rockSpan, firstInstance: rockFirst });
            pass.draw(activeRock, { vertices: PATCH_INDICES, instances: rockSpan, firstInstance: rockFirst });
          }
          const wakeSpan = rockSplit ? wakeCount : rockSpan;
          const wakeStart = rockSplit ? wakeFirst : rockFirst;
          if (wakeSpan > 0) {
            if (wakeMul) pass.draw(wakeMul, { vertices: PATCH_INDICES, instances: wakeSpan, firstInstance: wakeStart });
            pass.draw(activeWake, { vertices: PATCH_INDICES, instances: wakeSpan, firstInstance: wakeStart });
          }
        } else {
          if (coastCount > 0) {
            if (coastMul) pass.draw(coastMul, { vertices: PATCH_INDICES, instances: coastCount, firstInstance: coastFirst });
            pass.draw(activeCoast, { vertices: PATCH_INDICES, instances: coastCount, firstInstance: coastFirst });
          }
          if (rockSplit && activeRock && rockCount > 0) {
            if (rockMul) pass.draw(rockMul, { vertices: PATCH_INDICES, instances: rockCount, firstInstance: rockFirst });
            pass.draw(activeRock, { vertices: PATCH_INDICES, instances: rockCount, firstInstance: rockFirst });
          }
          const wakeSpan = rockSplit ? wakeCount : rockCount + wakeCount;
          const wakeStart = rockSplit ? wakeFirst : rockFirst;
          if (wakeSpan > 0) {
            if (wakeMul) pass.draw(wakeMul, { vertices: PATCH_INDICES, instances: wakeSpan, firstInstance: wakeStart });
            pass.draw(activeWake, { vertices: PATCH_INDICES, instances: wakeSpan, firstInstance: wakeStart });
          }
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
      vertexFlagsBytes,
      foamLaceBytes: foamLace.bytes,
      seaFrameBytes: 26 * 16,
      transportEnvReflBytes: transportPixels * 8,
      transportBedTransBytes: transportPixels * 8,
      transportRockShadowBytes: transportPixels * 1,
      transportDepthBytes: transportPixels * 4,
      surfaceDepthBytes: ownsDepth ? fullPixels * 4 : 0,
    };
    const totalVramBytes = Object.values(buffers).reduce((a, b) => a + b, 0);
    return {
      enabled,
      visiblePatches,
      openPatches: openCount,
      coastPatches: coastCount,
      rockPatches: rockCount,
      wakePatches: wakeCount,
      contactPatches: rockCount + wakeCount,
      hillCulledPatches: hillCulled,
      hasLandDepth: !!landDepthView,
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
    get vertexFlagsBuffer() { return vertexFlagsBuf; },
    setJitter(jx, jy) { jitterPx = [jx, jy]; },
    resetHistory() { prevCamera = null; },
    setRockData,
    setWakeData,
    setLandDepth,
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
      foamLace.texture.destroy();
      dummyF32.destroy();
      dummyU32.destroy();
      dummyF16.destroy();
      dummyDepth.destroy();
    },
  };
}
