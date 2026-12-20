// The first joined frame: the island core and the new sea drawn together,
// with today's sky and cloud passes and a resolve to the output. For
// measuring, not for players. Runs in the browser (src/joined/main.js) and
// in headless Node (scripts/hw/joined-node.mjs) from the same code.
//
// One frame, in submission order:
//   A  vgpu frame: waves, foam, sky table (on change), clouds, sky
//   B  core: sun shadow (when due), land visibility, Hi-Z, cull, shading
//      into hdr + motion + depth (infinite reverse Z), then the sea
//      transport's depth seed from the land's depth
//   C  sea displace (vgpu compute, submits itself)
//   D  vgpu frame: sea transport (seeded depth), sea surface into the
//      core's hdr + motion against the land's depth, sky-bg where nothing
//      was drawn
//   E  resolve: history, upscale to the output, tone curve
// Five command buffers, sent to the queue in one submission at the end of
// render() (`oneSubmit`, on by default).
import { buildIslandCoreData } from "../core/pack.js";
import { evaluateLighting, shelterFromOpen } from "../core/lighting.js";
import { createMeter } from "./meter.js";
import { bounceInputsFromPacked, bounceKeys, buildBounce } from "../core/bounce.js";
import { createCoreRenderer, DEFAULT_SWITCHES, defaultMotionState } from "../core/renderer.js";
import { createSeaMesh } from "../sea-mesh.js";
import { magicVariant } from "../sea-sky-magic.js";
import { createWorld } from "./world.js";
import { createViews, VIEW_ORDER } from "./views.js";
import { applyLightTune, packTune, TUNE_DEFAULTS } from "./tune.js";
import { createJoinedTarget, joinSeaShaders, wrapFrame } from "./sea-adapter.js";
import { createCatActor } from "./actors-cat.js"; // actors:
import { createCatTraces } from "./cat-traces.js"; // traces:
import { createSpray } from "./spray.js";
import { createRain } from "./rain.js"; // rain:
import { createPlantPush } from "./plant-push.js";
import { createFaunaActor } from "./actors-fauna.js"; // fauna:
import { createBoatLife } from "./boat-life.js"; // boat: moored, boarded, sailed
import { createBoatActor } from "./actors-boat.js"; // boat:
import { createWaveHits } from "../wave-hits.js";
import { createBoatWaves } from "./boat-waves.js";
import { createWaveEffects } from "./wave-effects.js";
import { createMagicLife } from "./magic-life.js"; // magic:
import { createGlows } from "./glows.js"; // magic:
import { CAMERA_FOV_DEG } from "../core/cameras.js";
import { WAKE_LIGHT } from "../waking.js";

export const DEFAULT_PARTS = Object.freeze({
  land: true, sea: true, sky: true, clouds: true, shadows: true, resolve: true,
  actors: true, // actors: the cat (src/joined/actors-cat.js)
});
export const PART_NAMES = Object.keys(DEFAULT_PARTS);
export { VIEW_ORDER };

// Half the pixels: 1762 x 1101 -> 1246 x 779 (design section 1).
export function internalSize(output, share) {
  const s = Math.sqrt(share);
  return [Math.max(16, Math.round(output[0] * s)), Math.max(16, Math.round(output[1] * s))];
}

const tu = () => globalThis.GPUTextureUsage;
const METER_SHARE = 0; // off until joined-flicker passes with it on; the tune panel turns it on

// vg: vgpu namespace for this environment ("vgpu" or "vgpu/node").
// shaders: { core, world: {skyTable, clouds, sky, waves, foam}, sea: {...raw
//   resolved sea set}, seed, resolve }.
// stars: { atlas, catalog } texture views.
export function createJoinedFrame(vg, gpu, { shaders, stars, seed = 1847, output = [1762, 1101], canvasFormat = "bgra8unorm", pixelShare = 0.5, directDraws = false, shadowDirectDraws = undefined, milkwoodShapes = true, forms = {}, magic: magicOpts = {} }) {
  const device = gpu.gpu;
  // forms: plant-form switches built into the island (pack.js). Grown
  // shrub shoots are on unless { grownShoots: false } (?shoots=old).
  const packed = buildIslandCoreData(seed, { milkwood: milkwoodShapes, grownShoots: true, ...forms });
  const views = createViews(packed.obstacles);
  const core = createCoreRenderer(device, packed, shaders.core, { presentationFormat: canvasFormat, passTimers: false, directDraws, shadowDirectDraws });
  let share = pixelShare;
  let inner = internalSize(output, share);
  core.resize(inner[0], inner[1], { derivScale: inner[0] / output[0] });

  // fauna: the game's birds and animals (fauna.js, wildlife.js), drawn
  // into the core's images before the cat. Made first: their bodies are
  // solid to the cat's walker (landscape.js: obstacles.bodies).
  const faunaActor = shaders.actors?.fauna ? createFaunaActor(device, { shader: shaders.actors.fauna, core, obstacles: packed.obstacles, seed, canvasFormat }) : null;
  if (faunaActor) packed.obstacles.bodies = faunaActor.bodies;
  // boat: live's wooden boat, drawn into the core's images before the cat.
  const boatActor = shaders.actors?.boat ? createBoatActor(device, { shader: shaders.actors.boat, core }) : null;
  // actors: the cat, drawn into the core's images before the sea.
  const catActor = shaders.actors?.cat ? createCatActor(device, { shader: shaders.actors.cat, core, obstacles: packed.obstacles, seed, canvasFormat }) : null;
  // The wave front's brief shove on a wading cat (walker.js; off in the live game).
  if (catActor) catActor.walker.wavePush = true;
  // The follow camera keeps its lens out of plant crowns (off in the live game).
  if (catActor) catActor.walker.crowns = true;
  // The lens higher over sloping ground, the look tilted with the ground ahead (off in the live game).
  if (catActor) catActor.walker.slopeView = true;
  // boat: live's boat life (boat-ride.js) on the walker: moored at the cove.
  const boatLife = catActor && boatActor ? createBoatLife({ walker: catActor.walker, sea: catActor.sea, wake: catActor.wake, seed }) : null;
  if (boatLife) boatActor.setPost(boatLife.post.x, boatLife.post.bed - 0.3, boatLife.post.z, seed);
  // magic: live's gifts and story on the walker (magic-life.js). magicOpts:
  // { force: gifts awake at load, story: false for no fallen star }.
  const magicLife = catActor ? createMagicLife({ seed, walker: catActor.walker, obstacles: packed.obstacles, lights: packed.props?.lights, boat: boatLife, force: magicOpts.force ?? [], story: magicOpts.story !== false }) : null;
  const glows = magicLife && shaders.glows ? createGlows(device, { shader: shaders.glows, core, seed, crown: packed.props?.lights?.crown ?? null, surface: (x, z) => catActor.walker.surface(x, z), canvasFormat }) : null;
  const catTraces = catActor && shaders.catTraces ? createCatTraces(device, { shader: shaders.catTraces, core, catActor, canvasFormat, output }) : null; // traces:
  const plantPush = createPlantPush();
  const world = createWorld(vg, gpu, { shaders: shaders.world, stars, seed, output, shoreData: packed.shoreRocks, landField: packed.landField });
  const joinedTarget = createJoinedTarget(() => ({ ...core.textures, width: core.width, height: core.height }));
  // The water blends over the land at the coast (src/sea-mesh.js landBlend).
  const seaShaders = joinSeaShaders(shaders.sea, { landBlend: true });
  const sea = createSeaMesh(gpu, { output: joinedTarget, shaders: seaShaders, resources: world.seaResources, vgpu: vg, landBlend: true });
  sea.setRockData(world.shoreData);
  // The sea's own land-depth input (round three): CPU hill cull, vertices
  // flagged behind land, transport fragments discarded behind land. It reads
  // the core's depth (internal size, infinite reverse Z), as it asks.
  // A copy of the land's depth, taken after shading: the sea's surface pass
  // has the core's depth as its attachment, so it cannot also sample it.
  let landDepthCopy = null;
  function makeLandDepthCopy() {
    landDepthCopy?.destroy();
    landDepthCopy = device.createTexture({
      label: "joined-land-depth", size: [core.width, core.height], format: "depth32float",
      usage: tu().COPY_DST | tu().TEXTURE_BINDING,
    });
  }
  makeLandDepthCopy();
  function copyLandDepth(encoder) {
    encoder.copyTextureToTexture({ texture: core.textures.depthTex }, { texture: landDepthCopy }, [core.width, core.height]);
  }
  let seaLandDepth = true;
  const bindLandDepth = () => sea.setLandDepth?.(seaLandDepth ? landDepthCopy : null);
  bindLandDepth();

  // perf: the sky background draws only the 16 x 16 tiles where the land
  // left sky (shaders/sky-tiles.wgsl), marked after the land and actors.
  const tilesModule = device.createShaderModule({ label: "joined-sky-tiles", code: shaders.skyTiles });
  const tilesPipeline = device.createComputePipeline({
    label: "joined-sky-tiles", layout: "auto", compute: { module: tilesModule, entryPoint: "cs_sky_tiles" },
  });
  let skyTilesTex = null;
  let skyTilesView = null;
  let tilesGroup = null;
  let tilesDepthKey = null;
  let tileGrid = [1, 1];
  function makeSkyTiles() {
    skyTilesTex?.destroy();
    tileGrid = [Math.ceil(core.width / 16), Math.ceil(core.height / 16)];
    skyTilesTex = device.createTexture({
      label: "joined-sky-tiles", size: tileGrid, format: "r32uint",
      usage: tu().STORAGE_BINDING | tu().TEXTURE_BINDING,
    });
    skyTilesView = skyTilesTex.createView();
    tilesDepthKey = null;
  }
  makeSkyTiles();
  function encodeSkyTiles(encoder) {
    const depthTex = core.textures.depthTex;
    if (depthTex !== tilesDepthKey) {
      tilesDepthKey = depthTex;
      tilesGroup = device.createBindGroup({
        layout: tilesPipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: depthTex.createView() }, { binding: 1, resource: skyTilesView }],
      });
    }
    const pass = encoder.beginComputePass({ label: "joined-sky-tiles" });
    pass.setPipeline(tilesPipeline);
    pass.setBindGroup(0, tilesGroup);
    pass.dispatchWorkgroups(tileGrid[0], tileGrid[1]);
    pass.end();
  }

  const skySet = {
    atmosphere: world.seaResources.atmosphere,
    filtering: world.filtering,
    skyTexture: world.seaResources.skyTexture,
    starCatalog: world.starCatalog,
    worldLayer: world.seaResources.worldLayer,
    coverageLayer: world.seaResources.coverageLayer,
    skyTiles: skyTilesView,
  };
  const skyDraw = (awake) => vg.draw(gpu, {
    label: awake ? "joined-sky-background-magic" : "joined-sky-background",
    shader: magicVariant(seaShaders.skyBg, awake),
    entry: { vertex: "vs_sky_tiles" },
    vertices: 6,
    depth: { write: false, compare: "equal" },
    cull: "none",
    set: skySet,
  });
  const skyBg = { asleep: skyDraw(false), awake: skyDraw(true) };
  // Spray where waves hit the boulders (src/joined/spray.js), in the sea's pass.
  const spray = createSpray(vg, gpu, { sections: packed.surfRocks ?? [] });
  // Shared wave-hit list (Item 7: place, time, strength for spray, foam and sound).
  const waveHits = createWaveHits();
  // Live wooden-boat wave dynamics & actor water-surface interactions (Items 4 & 5).
  const boatWaves = createBoatWaves({ seed });
  const waveEffects = shaders.waveEffects ? createWaveEffects(vg, gpu, { shader: shaders.waveEffects }) : null;
  let wakeOverride = false;
  // rain: live's streaks and splashes, over the output after the resolve (src/joined/rain.js).
  const rain = shaders.rain ? createRain(device, { shader: shaders.rain, core, packed, seed, canvasFormat, output }) : null;

  // ---- Depth seed for the transport (raw WebGPU, in the core's encoder) ----
  const seedModule = device.createShaderModule({ label: "joined-depth-seed", code: shaders.seed });
  const seedPipeline = device.createRenderPipeline({
    label: "joined-depth-seed",
    layout: "auto",
    vertex: { module: seedModule, entryPoint: "vs_seed" },
    fragment: {
      module: seedModule, entryPoint: "fs_seed",
      targets: sea.transportTarget.colors.map((c) => ({ format: c.format, writeMask: 0 })),
    },
    primitive: { topology: "triangle-list" },
    depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "always" },
  });
  let seedGroup = null;
  let seedDepthKey = null;
  function encodeSeed(encoder) {
    const depthTex = core.textures.depthTex;
    if (depthTex !== seedDepthKey) {
      seedDepthKey = depthTex;
      seedGroup = device.createBindGroup({
        layout: seedPipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: depthTex.createView() }],
      });
    }
    const t = sea.transportTarget;
    const pass = encoder.beginRenderPass({
      label: "joined-depth-seed",
      colorAttachments: t.colors.map((c) => ({ view: c.view, loadOp: "clear", clearValue: [0, 0, 0, 0], storeOp: "store" })),
      depthStencilAttachment: { view: t.depth.view, depthLoadOp: "clear", depthClearValue: 0, depthStoreOp: "store" },
    });
    pass.setPipeline(seedPipeline);
    pass.setBindGroup(0, seedGroup);
    pass.draw(3);
    pass.end();
  }

  // Clears the core's depth when the land is switched off (sky and sea then
  // see an empty world, as the land's removal should).
  function encodeLandClear(encoder) {
    const { depthTex, hdrTex, motionTex } = core.textures;
    const pass = encoder.beginRenderPass({
      label: "joined-no-land",
      colorAttachments: [hdrTex, motionTex].map((tex) => ({ view: tex.createView(), loadOp: "clear", clearValue: [0, 0, 0, 0], storeOp: "store" })),
      depthStencilAttachment: { view: depthTex.createView(), depthLoadOp: "clear", depthClearValue: 0, depthStoreOp: "store" },
    });
    pass.end();
  }

  // ---- Resolve ---------------------------------------------------------
  const resolveModule = device.createShaderModule({ label: "joined-resolve", code: shaders.resolve });
  const resolvePipeline = device.createRenderPipeline({
    label: "joined-resolve",
    layout: "auto",
    vertex: { module: resolveModule, entryPoint: "vs_resolve" },
    fragment: { module: resolveModule, entryPoint: "fs_resolve", targets: [{ format: canvasFormat }, { format: "rgba16float" }] },
    primitive: { topology: "triangle-list" },
  });
  const hasFastShaders = Boolean(shaders.resolvePrep && shaders.resolveFast);
  const hasF16 = Boolean(hasFastShaders && device.features?.has("shader-f16") && shaders.resolvePrepF16 && shaders.resolveFastF16);
  const resolveMods = hasFastShaders ? {
    prepF32: device.createShaderModule({ label: "joined-resolve-prep-f32", code: shaders.resolvePrep }),
    fastF32: device.createShaderModule({ label: "joined-resolve-fast-f32", code: shaders.resolveFast }),
    prepF16: hasF16 ? device.createShaderModule({ label: "joined-resolve-prep-f16", code: shaders.resolvePrepF16 }) : null,
    fastF16: hasF16 ? device.createShaderModule({ label: "joined-resolve-fast-f16", code: shaders.resolveFastF16 }) : null,
    prepHalf: shaders.resolvePrepHalf ? device.createShaderModule({ label: "joined-resolve-prep-half", code: shaders.resolvePrepHalf }) : null,
    lean: shaders.resolveLean ? device.createShaderModule({ label: "joined-resolve-lean", code: shaders.resolveLean }) : null,
    compute: shaders.resolveCompute ? device.createShaderModule({ label: "joined-resolve-compute", code: shaders.resolveCompute }) : null,
  } : null;

  const pipeCache = new Map();
  function getCachedPipe(key, build) {
    let p = pipeCache.get(key);
    if (!p) { p = build(); pipeCache.set(key, p); }
    return p;
  }

  const resolveUniform = device.createBuffer({ label: "joined-resolve", size: 160, usage: globalThis.GPUBufferUsage.UNIFORM | globalThis.GPUBufferUsage.STORAGE | globalThis.GPUBufferUsage.COPY_DST });
  const resolveData = new Float32Array(40);
  const meter = createMeter(device);
  const linearSampler = device.createSampler({ minFilter: "linear", magFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });
  const nearestSampler = device.createSampler({ minFilter: "nearest", magFilter: "nearest", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });

  let history = null;
  let historyViews = null;
  let historyCompact = null;
  let historyCompactViews = null;
  let historyConf = null;
  let historyConfViews = null;
  let srgbStorageTex = null;
  let srgbStorageView = null;
  function ensureHistory16() {
    if (history) return;
    history = [0, 1].map((i) => device.createTexture({
      label: `joined-history-${i}`, size: output, format: "rgba16float",
      usage: tu().RENDER_ATTACHMENT | tu().TEXTURE_BINDING | tu().STORAGE_BINDING | tu().COPY_SRC,
    }));
    historyViews = history.map((h) => h.createView());
  }
  function ensureHistoryCompact() {
    if (historyCompact) return;
    historyCompact = [0, 1].map((i) => device.createTexture({
      label: `joined-history-10-${i}`, size: output, format: "rgb10a2unorm",
      usage: tu().RENDER_ATTACHMENT | tu().TEXTURE_BINDING | tu().COPY_SRC,
    }));
    historyCompactViews = historyCompact.map((h) => h.createView());
    historyConf = [0, 1].map((i) => device.createTexture({
      label: `joined-history-conf-${i}`, size: output, format: "r8unorm",
      usage: tu().RENDER_ATTACHMENT | tu().TEXTURE_BINDING | tu().COPY_SRC,
    }));
    historyConfViews = historyConf.map((h) => h.createView());
  }
  function ensureSrgbStorage() {
    if (srgbStorageTex) return;
    srgbStorageTex = device.createTexture({
      label: "joined-resolve-srgb", size: output, format: "rgba8unorm",
      usage: tu().STORAGE_BINDING | tu().TEXTURE_BINDING,
    });
    srgbStorageView = srgbStorageTex.createView();
  }

  let prepTex = null;
  let prepView = null;
  let prepHalfTex = null;
  let prepHalfView = null;
  let resolveGroups = null;
  let fastGroupCache = new Map();
  let resolveKey = null;
  let historyIndex = 0;
  let historyOk = false;
  let resolveFast = hasFastShaders;
  let resolveVariant = 1; // lean: 0.3 ms less than 0, same picture (docs/review/perf/rebuild-pass.md)
  let resolvePrep = true;
  let resolveEarly = true;
  let resolveSmallHistory = false;
  let resolveF16 = hasF16;
  let resolveTone = true;
  let resolveSharpen = true;
  let resolveClip = true;
  let resolveHistoryTaps = 0; // 0 = variant default; 1 or 5 overrides RESOLVE_HIST_TAPS

  function syncResolveTargets() {
    const { hdrTex, motionTex, depthTex } = core.textures;
    if (hdrTex === resolveKey) return;
    resolveKey = hdrTex;
    resolveGroups = null;
    fastGroupCache.clear();
    prepTex?.destroy(); prepTex = null; prepView = null;
    prepHalfTex?.destroy(); prepHalfTex = null; prepHalfView = null;
    resolveViews = { hdr: hdrTex.createView(), motion: motionTex.createView(), depth: depthTex.createView() };
  }
  function ensurePrepTex() {
    if (prepTex) return;
    prepTex = device.createTexture({
      label: "joined-resolve-prep", size: [core.width, core.height], format: "rg32uint",
      usage: tu().STORAGE_BINDING | tu().TEXTURE_BINDING,
    });
    prepView = prepTex.createView();
  }
  function ensurePrepHalfTex() {
    if (prepHalfTex) return;
    prepHalfTex = device.createTexture({
      label: "joined-resolve-prep-half", size: [Math.ceil(core.width / 2), Math.ceil(core.height / 2)], format: "rg32uint",
      usage: tu().STORAGE_BINDING | tu().TEXTURE_BINDING,
    });
    prepHalfView = prepHalfTex.createView();
  }
  let resolveViews = null;

  function getFastGroups(key, build) {
    let g = fastGroupCache.get(key);
    if (!g) { g = build(); fastGroupCache.set(key, g); }
    return g;
  }

  function writeResolveUniform(jitterNdc, adapt) {
    const r = state.resolve;
    const rods = Math.max(0, Math.min(1, adapt));
    const overcast = Math.max(0, Math.min(1, -adapt));
    const t = Math.max(0, Math.min(1, (adapt - 0.15) / (0.95 - 0.15)));
    const daylight = 1 - t * t * (3 - 2 * t);
    const vibScale = (0.14 + (0.22 - 0.14) * overcast) * (1 - rods);
    // film 0 is the tone before film saturation (exposure 1.85), for A/B.
    const gain = r.film ? 1.8 : 1.85;
    const gainR = gain * (1 + (0.97 - 1) * overcast);
    const gainG = gain;
    const gainB = gain * (1 + (1.045 - 1) * overcast);
    resolveData.set([
      jitterNdc[0] * 0.5, -jitterNdc[1] * 0.5, historyOk ? 1 : 0, adapt,
      core.width, core.height, output[0], output[1],
      r.landCap, r.seaCap, r.sharpen, r.gamma,
      r.clipCut, r.dilate, resolveEarly ? 1 : 0, r.film ? 1.5 : 1,
      gainR, gainG, gainB, rods,
      daylight, vibScale, state.blur ? state.blurFocus : 0, state.blur ? output[1] / 1006 * 7.0 : 0,
    ]);
    resolveData.set(packTune(state.tune), 24);
    device.queue.writeBuffer(resolveUniform, 0, resolveData);
  }

  function encodeResolve(encoder, targetView, jitterNdc, adapt, dt) {
    syncResolveTargets();
    const read = historyIndex;
    const write = 1 - historyIndex;
    writeResolveUniform(jitterNdc, adapt);
    // The rods' night exposure is its own; the meter works by day and dusk.
    meter.encode(encoder, resolveViews.hdr, resolveUniform, { dt, share: state.meter * (1 - Math.max(0, Math.min(1, adapt))), snap: !historyOk });

    if (!resolveFast || !resolveMods) {
      ensureHistory16();
      if (!resolveGroups) {
        resolveGroups = [0, 1].map((i) => device.createBindGroup({
          layout: resolvePipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: resolveUniform } },
            { binding: 1, resource: resolveViews.hdr },
            { binding: 2, resource: resolveViews.motion },
            { binding: 3, resource: historyViews[i] },
            { binding: 4, resource: linearSampler },
            { binding: 5, resource: resolveViews.depth },
          ],
        }));
      }
      const pass = encoder.beginRenderPass({
        label: "joined-resolve",
        colorAttachments: [
          { view: targetView, loadOp: "clear", clearValue: [0, 0, 0, 1], storeOp: "store" },
          { view: historyViews[write], loadOp: "clear", clearValue: [0, 0, 0, 0], storeOp: "store" },
        ],
      });
      pass.setPipeline(resolvePipeline);
      pass.setBindGroup(0, resolveGroups[read]);
      pass.draw(3);
      pass.end();
      historyIndex = write;
      historyOk = true;
      return;
    }

    const v = resolveVariant;
    const toneB = resolveTone ? 1 : 0;
    const sharpB = resolveSharpen ? 1 : 0;
    const clipB = resolveClip ? 1 : 0;

    // Variants 1 (lean 6-tap fragment) and 4 (zero-prep 3x3 + fast tone fragment).
    if ((v === 1 || v === 4) && resolveMods.lean) {
      ensureHistory16();
      const entry = v === 4 ? "fs_resolve_fasttone" : "fs_resolve_lean";
      const taps = resolveHistoryTaps > 0 ? resolveHistoryTaps : 5;
      const pKey = `${entry}:${toneB}:${sharpB}:${clipB}:${taps}`;
      const pipe = getCachedPipe(pKey, () => device.createRenderPipeline({
        label: `joined-resolve-${pKey}`,
        layout: "auto",
        vertex: { module: resolveMods.lean, entryPoint: "vs_resolve" },
        fragment: {
          module: resolveMods.lean, entryPoint: entry,
          targets: [{ format: canvasFormat }, { format: "rgba16float" }],
          constants: { 7401: toneB, 7402: sharpB, 7403: clipB, 7404: taps },
        },
        primitive: { topology: "triangle-list" },
      }));
      const groups = getFastGroups(pKey, () => [0, 1].map((i) => device.createBindGroup({
        layout: pipe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: resolveUniform } },
          { binding: 1, resource: resolveViews.hdr },
          { binding: 2, resource: resolveViews.motion },
          { binding: 3, resource: historyViews[i] },
          { binding: 4, resource: linearSampler },
          { binding: 5, resource: resolveViews.depth },
          { binding: 6, resource: nearestSampler },
        ],
      })));
      const pass = encoder.beginRenderPass({
        label: "joined-resolve-lean",
        colorAttachments: [
          { view: targetView, loadOp: "clear", clearValue: [0, 0, 0, 1], storeOp: "store" },
          { view: historyViews[write], loadOp: "clear", clearValue: [0, 0, 0, 0], storeOp: "store" },
        ],
      });
      pass.setPipeline(pipe);
      pass.setBindGroup(0, groups[read]);
      pass.draw(3);
      pass.end();
      historyIndex = write;
      historyOk = true;
      return;
    }

    // Variants 3 and 5: single output-res compute pass (workgroup-shared 3x3) + trivial copy fragment.
    if ((v === 3 || v === 5) && resolveMods.compute && resolveMods.lean) {
      ensureHistory16();
      ensureSrgbStorage();
      const fastTone = v === 5 ? 1 : 0;
      const polyW = v === 5 ? 1 : 0;
      const taps = resolveHistoryTaps > 0 ? resolveHistoryTaps : 5;
      const pKey = `comp:${fastTone}:${polyW}:${toneB}:${sharpB}:${clipB}:${taps}`;
      const compPipe = getCachedPipe(pKey, () => device.createComputePipeline({
        label: `joined-resolve-${pKey}`,
        layout: "auto",
        compute: {
          module: resolveMods.compute, entryPoint: "cs_resolve_all",
          constants: { 7401: toneB, 7402: sharpB, 7403: clipB, 7404: taps, 7406: fastTone, 7407: polyW },
        },
      }));
      const compGroups = getFastGroups(pKey, () => [0, 1].map((i) => device.createBindGroup({
        layout: compPipe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: resolveUniform } },
          { binding: 1, resource: resolveViews.hdr },
          { binding: 2, resource: resolveViews.depth },
          { binding: 3, resource: resolveViews.motion },
          { binding: 4, resource: historyViews[i] },
          { binding: 5, resource: linearSampler },
          { binding: 6, resource: nearestSampler },
          { binding: 7, resource: historyViews[1 - i] },
          { binding: 8, resource: srgbStorageView },
        ],
      })));
      const cp = encoder.beginComputePass({ label: "joined-resolve-compute" });
      cp.setPipeline(compPipe);
      cp.setBindGroup(0, compGroups[read]);
      cp.dispatchWorkgroups(Math.ceil(output[0] / 8), Math.ceil(output[1] / 8));
      cp.end();

      const copyPipe = getCachedPipe("copy", () => device.createRenderPipeline({
        label: "joined-resolve-copy",
        layout: "auto",
        vertex: { module: resolveMods.lean, entryPoint: "vs_resolve" },
        fragment: { module: resolveMods.lean, entryPoint: "fs_copy", targets: [{ format: canvasFormat }] },
        primitive: { topology: "triangle-list" },
      }));
      const copyGroup = getFastGroups("copy", () => device.createBindGroup({
        layout: copyPipe.getBindGroupLayout(0),
        entries: [{ binding: 7, resource: srgbStorageView }],
      }));
      const pass = encoder.beginRenderPass({
        label: "joined-resolve-copy",
        colorAttachments: [{ view: targetView, loadOp: "clear", clearValue: [0, 0, 0, 1], storeOp: "store" }],
      });
      pass.setPipeline(copyPipe);
      pass.setBindGroup(0, copyGroup);
      pass.draw(3);
      pass.end();
      historyIndex = write;
      historyOk = true;
      return;
    }

    // Variants 0 (full-drawn-res prep) and 2 (half-drawn-res prep): compute prep + fast fragment.
    const halfPrep = v === 2 && Boolean(resolveMods.prepHalf);
    const usePrep = halfPrep || resolvePrep;
    const useF16 = resolveF16 && Boolean(resolveMods.fastF16);
    const tag = useF16 ? "f16" : "f32";
    const fastMod = useF16 ? resolveMods.fastF16 : resolveMods.fastF32;

    if (halfPrep) {
      ensurePrepHalfTex();
      const hpPipe = getCachedPipe("prepHalf", () => device.createComputePipeline({
        label: "joined-resolve-prep-half", layout: "auto",
        compute: { module: resolveMods.prepHalf, entryPoint: "cs_resolve_prep_half" },
      }));
      const hpGroup = getFastGroups("prepHalf", () => device.createBindGroup({
        layout: hpPipe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: resolveUniform } },
          { binding: 1, resource: resolveViews.hdr },
          { binding: 2, resource: resolveViews.depth },
          { binding: 3, resource: nearestSampler },
          { binding: 4, resource: prepHalfView },
        ],
      }));
      const cp = encoder.beginComputePass({ label: "joined-resolve-prep-half" });
      cp.setPipeline(hpPipe);
      cp.setBindGroup(0, hpGroup);
      cp.dispatchWorkgroups(Math.ceil(Math.ceil(core.width / 2) / 8), Math.ceil(Math.ceil(core.height / 2) / 8));
      cp.end();
    } else if (usePrep) {
      ensurePrepTex();
      const prepMod = useF16 ? resolveMods.prepF16 : resolveMods.prepF32;
      const prepPipe = getCachedPipe(`prep:${tag}`, () => device.createComputePipeline({
        label: `joined-resolve-prep-${tag}`, layout: "auto",
        compute: { module: prepMod, entryPoint: "cs_resolve_prep" },
      }));
      const prepGroup = getFastGroups(`prep:${tag}`, () => device.createBindGroup({
        layout: prepPipe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: resolveUniform } },
          { binding: 1, resource: resolveViews.hdr },
          { binding: 2, resource: resolveViews.depth },
          { binding: 3, resource: nearestSampler },
          { binding: 4, resource: prepView },
        ],
      }));
      const cp = encoder.beginComputePass({ label: "joined-resolve-prep" });
      cp.setPipeline(prepPipe);
      cp.setBindGroup(0, prepGroup);
      cp.dispatchWorkgroups(Math.ceil(core.width / 8), Math.ceil(core.height / 8));
      cp.end();
    }

    const compact = !halfPrep && resolveSmallHistory;
    if (compact) ensureHistoryCompact(); else ensureHistory16();
    const entry = halfPrep ? "fs_resolve_halfprep" : (usePrep ? (compact ? "fs_resolve_fast_compact" : "fs_resolve_fast") : (compact ? "fs_resolve_noprep_compact" : "fs_resolve_noprep"));
    const taps = resolveHistoryTaps > 0 ? resolveHistoryTaps : 5;
    const pKey = `${entry}:${tag}:${toneB}:${sharpB}:${clipB}:${taps}`;
    const targets = compact
      ? [{ format: canvasFormat }, { format: "rgb10a2unorm" }, { format: "r8unorm" }]
      : [{ format: canvasFormat }, { format: "rgba16float" }];
    const pipe = getCachedPipe(pKey, () => device.createRenderPipeline({
      label: `joined-${pKey}`,
      layout: "auto",
      vertex: { module: fastMod, entryPoint: "vs_resolve" },
      fragment: {
        module: fastMod, entryPoint: entry, targets,
        constants: { 7401: toneB, 7402: sharpB, 7403: clipB, 7404: taps },
      },
      primitive: { topology: "triangle-list" },
    }));
    const fragGroups = getFastGroups(pKey, () => [0, 1].map((i) => {
      const entries = [
        { binding: 0, resource: { buffer: resolveUniform } },
        { binding: 1, resource: resolveViews.hdr },
        { binding: 2, resource: resolveViews.motion },
        { binding: 3, resource: compact ? historyCompactViews[i] : historyViews[i] },
        { binding: 4, resource: linearSampler },
      ];
      if (usePrep) {
        entries.push({ binding: 5, resource: halfPrep ? prepHalfView : prepView });
        if (halfPrep) entries.push({ binding: 7, resource: resolveViews.depth }, { binding: 8, resource: nearestSampler });
      } else {
        entries.push({ binding: 7, resource: resolveViews.depth }, { binding: 8, resource: nearestSampler });
      }
      if (compact) entries.push({ binding: 6, resource: historyConfViews[i] });
      return device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries });
    }));

    const colorAttachments = compact
      ? [
          { view: targetView, loadOp: "clear", clearValue: [0, 0, 0, 1], storeOp: "store" },
          { view: historyCompactViews[write], loadOp: "clear", clearValue: [0, 0, 0, 1], storeOp: "store" },
          { view: historyConfViews[write], loadOp: "clear", clearValue: [0, 0, 0, 1], storeOp: "store" },
        ]
      : [
          { view: targetView, loadOp: "clear", clearValue: [0, 0, 0, 1], storeOp: "store" },
          { view: historyViews[write], loadOp: "clear", clearValue: [0, 0, 0, 0], storeOp: "store" },
        ];
    const pass = encoder.beginRenderPass({ label: "joined-resolve-fast", colorAttachments });
    pass.setPipeline(pipe);
    pass.setBindGroup(0, fragGroups[read]);
    pass.draw(3);
    pass.end();
    historyIndex = write;
    historyOk = true;
  }

  // ---- Debug: the two sun depth layers, drawn over the output's corner ----
  // Each layer as grey (near = dark), 0.5 of the output's height; the layer
  // shading reads now gets a green frame. For Safari: tells a wrong map from
  // a wrong lookup.
  const overlayModule = device.createShaderModule({ label: "joined-shadow-overlay", code: `
    @group(0) @binding(0) var maps: texture_depth_2d_array;
    @group(0) @binding(1) var<uniform> box: vec4f; // x0, y0, size, front layer (-1 none)
    @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
      var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
      return vec4f(p[i], 0.0, 1.0);
    }
    @fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
      let q = (pos.xy - box.xy) / box.z;
      if (q.y < 0.0 || q.y >= 1.0 || q.x < 0.0 || q.x >= 2.04) { discard; }
      let layer = select(0, 1, q.x >= 1.04);
      let u = q.x - select(0.0, 1.04, layer == 1);
      if (u >= 1.0) { return vec4f(0.0, 0.0, 0.0, 1.0); }
      let edge = min(min(u, 1.0 - u), min(q.y, 1.0 - q.y));
      if (edge < 0.006) {
        return select(vec4f(0.4, 0.4, 0.4, 1.0), vec4f(0.1, 1.0, 0.2, 1.0), f32(layer) == box.w);
      }
      let n = textureDimensions(maps);
      let d = textureLoad(maps, vec2i(vec2f(u, q.y) * vec2f(n)), layer, 0);
      return vec4f(vec3f(pow(d, 4.0)), 1.0);
    }` });
  const overlayPipeline = device.createRenderPipeline({
    label: "joined-shadow-overlay", layout: "auto",
    vertex: { module: overlayModule, entryPoint: "vs" },
    fragment: { module: overlayModule, entryPoint: "fs", targets: [{ format: canvasFormat }] },
    primitive: { topology: "triangle-list" },
  });
  const overlayBox = device.createBuffer({ size: 16, usage: globalThis.GPUBufferUsage.UNIFORM | globalThis.GPUBufferUsage.COPY_DST });
  const overlayGroup = device.createBindGroup({
    layout: overlayPipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: core.textures.shadowTex.createView({ dimension: "2d-array" }) },
      { binding: 1, resource: { buffer: overlayBox } },
    ],
  });
  function encodeShadowOverlay(encoder, targetView) {
    const size = Math.round(output[1] * 0.45);
    const front = core.shadowInfo.layer;
    device.queue.writeBuffer(overlayBox, 0, new Float32Array([output[0] - size * 2.04 - 8, output[1] - size - 8, size, front ?? -1]));
    const pass = encoder.beginRenderPass({ label: "joined-shadow-overlay", colorAttachments: [{ view: targetView, loadOp: "load", storeOp: "store" }] });
    pass.setPipeline(overlayPipeline);
    pass.setBindGroup(0, overlayGroup);
    pass.draw(3);
    pass.end();
  }

  // ---- Bounced light (src/core/bounce.js) --------------------------------
  // Built when first asked for (jf.bounce), in a worker on the page and on
  // the main thread in Node; today's light until it is in, then a second's
  // fade. The ground's colours come from the baked ground, read back once.
  const bounceState = { on: false, fade: 0, built: false, ready: null, ms: null, error: null };
  async function readGroundAlbedo() {
    try {
      const tex = core.surfaces.textures.groundColorTex;
      const size = core.surfaces.sizes.groundColor;
      let mip = 0;
      while ((size >> mip) > 128) mip++;
      const s = size >> mip;
      const bytesPerRow = Math.ceil((s * 4) / 256) * 256;
      const buf = device.createBuffer({ label: "bounce-albedo", size: bytesPerRow * s, usage: globalThis.GPUBufferUsage.MAP_READ | globalThis.GPUBufferUsage.COPY_DST });
      const enc = device.createCommandEncoder({ label: "bounce-albedo" });
      enc.copyTextureToBuffer({ texture: tex, mipLevel: mip }, { buffer: buf, bytesPerRow }, [s, s]);
      device.queue.submit([enc.finish()]);
      await buf.mapAsync(globalThis.GPUMapMode.READ);
      const src = new Uint8Array(buf.getMappedRange());
      const data = new Uint8Array(s * s * 4);
      for (let y = 0; y < s; y++) data.set(src.subarray(y * bytesPerRow, y * bytesPerRow + s * 4), y * s * 4);
      buf.unmap();
      buf.destroy();
      return { data, size: s };
    } catch {
      return null; // the terrain's vertex colours instead
    }
  }
  function buildBounceAsync(input) {
    if (typeof Worker === "undefined" || typeof window === "undefined") return Promise.resolve(buildBounce(input));
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL("../core/bounce-worker.js", import.meta.url), { type: "module" });
      worker.onmessage = (e) => { worker.terminate(); resolve(e.data); };
      worker.onerror = (e) => { worker.terminate(); reject(e); };
      worker.postMessage(input);
    });
  }
  function startBounce() {
    bounceState.ready ??= (async () => {
      const t0 = performance.now();
      const albedo = await readGroundAlbedo();
      const result = await buildBounceAsync(bounceInputsFromPacked(packed, { keys: bounceKeys(evaluateLighting), albedo }));
      core.bounce.upload(result);
      bounceState.built = true;
      bounceState.ms = performance.now() - t0;
      return bounceState.ms;
    })().catch((e) => { bounceState.error = String(e?.message ?? e); return null; });
    return bounceState.ready;
  }

  // ---- State -----------------------------------------------------------
  const state = {
    blur: false, // depth of field (?blur=on)
    blurFocus: 4,
    viewName: "forest",
    parts: { ...DEFAULT_PARTS },
    t: 20.5,
    gustTravel: 0,
    seaDetailShown: true, // sea wave filter sized for shown (not drawn) pixels
    seedTransport: true, // seed the sea transport's depth from the land's
    shadowOverlay: false, // draw both sun depth layers over the output
    // Resolve: frames of memory on land/sky and on the sea, sharpen, clip width.
    tune: { ...TUNE_DEFAULTS }, // the owner's colour knobs (tune.js)
    clock: null, // { minutes, weather } over the view's own, or null
    // Sharpen above ~0.25 rings sub-pixel bright dots (sand glints) with dark halos that crawl in motion.
    resolve: { landCap: 10, seaCap: 4, sharpen: 0.2, gamma: 1.25, clipCut: 0.5, dilate: 1, film: 1 },
    meter: METER_SHARE, // share of the way the exposure moves to the frame's own key (meter.js); 0 = off
    spray: true, // the surf's spray off the boulders (spray.js)
    plantPush: true, // plants part round the cat (plant-push.js)
    // The cat's own ripples (the sea's wake bucket blends over the land as
    // coast and rock do: src/sea-mesh.js, sea-adapter.js wakeFromBuffer).
    catWake: true,
    posedWake: false, // waterline: ...and when it is posed (survey parity)
    fauna: true, // fauna: birds and animals (actors-fauna.js)
    boat: true, // boat: live's wooden boat (actors-boat.js)
    rain: true, // rain: streaks and splashes when the weather rains (rain.js)
    magic: true, // magic: the gifts' light on land, sea and sky (magic-life.js)
    motes: true, // magic: pollen and dust in the sun round the eye (glows.js)
    // Milkwood forest switches (photos 25-30): bark/moss/lichen, floor litter, light/shade.
    milkwoodBark: true,
    milkwoodFloor: true,
    milkwoodLight: true,
    coreSwitches: {}, // overrides of the core's switches (flicker suspects, surfaces)
    // Sky pieces held back one at a time for timing (scripts/hw/joined-sea-pieces.mjs):
    // skyPass (the sky map; last frame's stays), skyBg (the background draw),
    // skyTiles (the tile marking: the background then draws last frame's tiles).
    skyHold: { skyPass: false, skyBg: false, skyTiles: false },
    walk: 0,          // metres per second along the view's heading (0 = still)
    walked: 0,
    free: null,       // { eye, azimuth, pitch, cat }: the page's free camera
    driven: false,    // actors: the game's walker moves the cat and its camera frames it
    shelter: null,    // the eye under cover where the cat stands (live main.js); null: take it at once
    motion: defaultMotionState(),
    prevCamera: null,
    lastJitter: [0, 0],
    lodMul: 1,        // QA: distance levels chosen as if the picture were this many times taller
  };

  function cameraNow() {
    const c = cameraBase();
    return state.clock ? { ...c, ...state.clock } : c;
  }
  function cameraBase() {
    const v = views[state.viewName];
    if (state.free) return { ...v, ...state.free };
    if (state.driven && catActor) return { ...v, ...catActor.followCamera() }; // actors:
    if (!state.walked) return v;
    // Walking: the eye and cat move along the heading, with a slow turn.
    const heading = v.azimuth + Math.PI / 4;
    const dx = Math.sin(heading) * state.walked;
    const dz = Math.cos(heading) * state.walked;
    const turn = 0.04 * Math.sin(state.walked * 0.7);
    return {
      ...v,
      eye: [v.eye[0] + dx, v.eye[1], v.eye[2] + dz],
      cat: v.cat ? [v.cat[0] + dx, v.cat[1], v.cat[2] + dz] : undefined,
      azimuth: v.azimuth + turn,
    };
  }

  function resetHistory() {
    historyOk = false;
    state.shelter = null;
    core.resetHistory();
    sea.resetHistory();
    state.prevCamera = null;
  }

  // actors: the cat to a view's spot, facing as its camera does (the boat
  // view gives no heading). The follow camera keeps the boom walker.home
  // gives it (walker.js CAMERA, live's framing): the views' booms belong to
  // their fixed timing cameras and are too low and far back for play.
  function placeCat(v) {
    const yaw = Number.isFinite(v.yaw) ? v.yaw : v.azimuth + Math.PI / 4;
    catActor.place(v.cat[0], v.cat[2], yaw, { yaw });
  }

  function setView(name) {
    if (!views[name]) throw new Error(`Unknown view "${name}". Valid: ${VIEW_ORDER.join(", ")}`);
    state.viewName = name;
    state.walked = 0;
    state.free = null;
    wakeOverride = false;
    waveHits.clear();
    // actors: a walked cat moves to the view's spot, its camera the view's.
    if (state.driven && catActor) placeCat(views[name]);
    world.setView(views[name]);
    if (views[name].wakeAt && boatWaves.state.enabled) {
      const atm = world.atmosphereFor(views[name], state.t, { resolution: world.sizes.sky });
      boatWaves.activate(views[name].wakeAt, state.t, atm.uniforms.swell, atm.uniforms.wind);
      const row = boatWaves.wake.pack();
      if (row) sea.setWakeData(world.useWake(true, row));
      else sea.setWakeData(world.wakeData);
    } else {
      boatWaves.deactivate();
      sea.setWakeData(world.wakeData);
    }
    resetHistory();
  }

  function setPart(name, on) {
    if (!(name in state.parts)) throw new Error(`Unknown part "${name}". Valid: ${PART_NAMES.join(", ")}`);
    state.parts[name] = !!on;
    resetHistory();
  }

  function setPixelShare(s) {
    share = s;
    inner = internalSize(output, share);
    core.resize(inner[0], inner[1], { derivScale: inner[0] / output[0] });
    sea.resize(inner);
    makeLandDepthCopy();
    makeSkyTiles();
    skyBg.asleep.set({ skyTiles: skyTilesView });
    skyBg.awake.set({ skyTiles: skyTilesView });
    bindLandDepth();
    resetHistory();
  }

  // perf: one submission a frame. Each part still encodes its own command
  // buffer (vgpu frames, the core, the sea's displace, the resolve); they go
  // to the queue together, in order, when the frame is encoded. Sound while
  // no buffer is written twice in a frame (scripts/hw/joined-cpu.mjs checks):
  // every queue write of the frame then lands before any of its commands, as
  // each did before its own submission.
  let oneSubmit = true;
  function render(dt = 1 / 60, opts = {}) {
    if (!oneSubmit) return renderFrame(dt, opts);
    const queue = device.queue;
    const submit = queue.submit;
    const pending = [];
    queue.submit = (buffers) => { for (const b of buffers) pending.push(b); };
    try {
      renderFrame(dt, opts);
    } finally {
      queue.submit = submit;
      if (pending.length) queue.submit(pending);
    }
  }

  const smoothstep01 = (x, a, b) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  // The waking's wave as the motes take it (lifted embers behind its front).
  const moteWave = () => {
    const v = magicLife.light.state.wave, wk = magicLife.magic.waking;
    return v && v.presence > 0 && wk ? { x: wk.x, y: wk.y, z: wk.z, radius: v.radius, tail: v.tail, presence: v.presence, tint: WAKE_LIGHT[wk.gift]?.tint ?? [1, 1, 1] } : null;
  };
  const boatLantern = () => (boatActor?.state.on && boatActor.state.lamp[3] > 0.001 ? boatActor.state.lamp : null);
  function renderFrame(dt, { targetView = null } = {}) {
    const parts = state.parts;
    const magicOn = !!(magicLife && state.magic);
    state.t += dt;
    state.walked += state.walk * dt;
    waveHits.prune(state.t);
    // actors: the walker steps first, so its follow camera frames this frame's cat,
    // locked to the same swell and wind as the sea and swash.
    if (state.driven && parts.actors && catActor) {
      const vNow = views[state.viewName];
      const baseLight = evaluateLighting({ minutes: state.clock?.minutes ?? vNow.minutes, weatherName: state.clock?.weather ?? vNow.weather, shelter: state.shelter ?? 0, seed });
      // magic: a ceremony holds the cat (journey.js), as live's thread does.
      if (state.magic && magicLife?.holdsCat) catActor.state.input = { move: [0, 0], run: false, jump: false };
      catActor.advance(dt, state.t, baseLight.swell, baseLight.wind, waveHits);
    }
    const camera = cameraNow();
    const prevCamera = state.prevCamera ?? camera;
    // The eye opens under cover, as live's (main.js createUniforms): the
    // sky seen where the cat stands, eased over seconds (at once after a
    // cut) and stepped in fiftieths, into the core's light and the sky's.
    const at = camera.cat ?? camera.eye;
    // Depth of field focuses on the cat (a little past its near side).
    if (camera.cat) state.blurFocus = Math.max(0.5, Math.hypot(camera.cat[0] - camera.eye[0], camera.cat[1] + 0.3 - camera.eye[1], camera.cat[2] - camera.eye[2]));
    const wantShelter = packed.skyVisible ? shelterFromOpen(packed.skyVisible(at[0], at[2])) : 0;
    state.shelter = state.shelter === null ? wantShelter : state.shelter + (wantShelter - state.shelter) * (1 - Math.exp(-Math.min(1, dt) / 2.2));
    const shelter = Math.round(state.shelter * 50) / 50;
    let lighting = applyLightTune(evaluateLighting({ minutes: camera.minutes, weatherName: camera.weather, shelter, seed }), state.tune);

    // A: sky and sea inputs.
    let w = null;
    vg.frame(gpu, (f) => {
      const worldParts = state.skyHold.skyPass ? { ...parts, sky: false } : parts;
      w = world.encode(f, { view: camera, prevView: prevCamera, t: state.t, dt, parts: worldParts, shelter, magic: magicOn && !state.noSeaMagic && (state.driven || magicLife.active) ? magicLife.seaMagic(boatLantern()) : null });
    });
    // sky-events: a lightning flash is a brief, bright sky over the land and
    // the cat (landscape.js skyFlash: the sky light only, nothing rebuilt).
    if (w.landFlash > 0) lighting = { ...lighting, skySH: lighting.skySH.map((c) => c.map((v) => v * (1 + w.landFlash))) };

    // magic: the record steps (the story on the walker, the gifts easing),
    // and the land's light for this frame.
    if (magicOn) {
      const lantern = boatLantern();
      const cat = catActor.walker.cat;
      const pose = state.driven ? cat : camera.cat ? { x: camera.cat[0], y: camera.cat[1], z: camera.cat[2] } : null;
      const flies = glows && parts.resolve ? () => glows.update({
        magic: magicLife.magic, dt, time: state.t, night: lighting.night ?? 0, pose, camera, output, size: inner,
        homeGlow: magicLife.light.state.home, lamp: magicLife.home?.lamp ?? null,
        sunCoast: [lighting.sunWorld[0], lighting.sunWorld[1], -lighting.sunWorld[2]], wind: w.seaU.wind,
        sunLight: lighting.sunColor.map((c) => (state.motes ? c * smoothstep01(lighting.sunWorld[1], 0, 0.1) * (1 - (lighting.night ?? 0)) : 0)),
        wave: moteWave(),
      }) : null;
      magicLife.update(dt, dt, { flies,
        time: state.t, celestial: w.celestial, night: lighting.night ?? 0, lantern, afloat: !!lantern,
        pixelAngle: (2 * Math.tan((CAMERA_FOV_DEG * Math.PI) / 360)) / output[1], driven: state.driven,
        pose: camera.cat ? { x: camera.cat[0], y: camera.cat[1], z: camera.cat[2], heading: camera.yaw ?? 0 } : null,
      });
      const ml = magicLife.light;
      if (!state.noLandMagic) lighting = { ...lighting, magic: ml.block };
      if (!state.noMotion) Object.assign(state.motion, ml.motion);
    } else if (magicLife) {
      Object.assign(state.motion, { wakeFront: [0, 1, 0, 0], wakeWave: [0, 1, 1, 0], wakeEcho: [0, 1, 0, 0] });
    }

    // B: land (+ the transport's depth seed).
    state.gustTravel += dt * (2 + lighting.breezeStrength * 3);
    Object.assign(state.motion, {
      breezeStrength: lighting.breezeStrength, breezeTime: state.t, gustTravel: state.gustTravel,
      breezeDir: lighting.breezeDir, windOn: 1,
    });
    // actors: the game's walker and cat.js pose the cat for this frame on the sea's wave clock.
    if (parts.actors) catActor?.update(dt, { view: state.free ? (Number.isFinite(state.free.yaw) ? camera : views[state.viewName]) : camera, camera, lighting, time: state.t, size: inner, outputHeight: output[1], output, swell: w.seaU.swell, waveHits });
    if (parts.actors) catTraces?.update({ camera, lighting, size: inner, output }); // traces:
    const pressing = parts.actors && state.plantPush && catActor?.state.visible ? catActor.walker.cat : null;
    plantPush.update(state.motion, dt, pressing);
    // Live wooden-boat wave dynamics on views with a boat (unless overridden by QA wakeData/wakeOn).
    if (parts.sea && boatWaves.state.enabled && boatWaves.state.active) {
      const boatRow = boatWaves.update(dt, { time: state.t, swell: w.seaU.swell, wind: w.seaU.wind, waveHits });
      if (boatRow && !wakeOverride) sea.setWakeData(world.useWake(true, boatRow));
    }
    // boat: the hull where its dynamics put it: the boat view's cruise, or in
    // play (the walker drives the cat) live's ride, moored, boarded or sailing.
    const cruise = parts.actors && state.boat && boatWaves.state.enabled && boatWaves.state.active ? boatWaves.boat : null;
    const playing = !cruise && parts.actors && state.boat && state.driven && boatLife ? boatLife : null;
    if (playing) playing.after(dt, { time: state.t, swell: w.seaU.swell, waveHits });
    if (catActor) catActor.state.inBoat = !!playing?.aboard;
    const boatPose = cruise ?? playing?.pose ?? null;
    if (boatActor) {
      boatActor.state.on = !!(boatPose || playing);
      boatActor.update(dt, { pose: boatPose, camera, time: state.t, night: lighting.night ?? 0, rope: playing?.rope ?? null, post: !!playing });
    }
    // The water round a wading or swimming cat (wake.js). A view with a boat
    // of its own keeps that wake.
    // waterline: a posed cat (the survey's, live's cameras) stirs it too when
    // posedWake is on, as live's does; play always drives the cat.
    if (parts.actors && state.catWake && (catActor?.state.driven || (state.posedWake && catActor?.state.visible)) && !views[state.viewName].wakeAt) {
      const row = catActor.wake.pack();
      if (row) sea.setWakeData(world.useWake(true, row));
    }
    // fauna: the game's animals step, round the walker's cat (none in view: no cat).
    const faunaOn = faunaActor && parts.actors && state.fauna;
    if (faunaActor) faunaActor.state.on = !!faunaOn;
    if (faunaOn) faunaActor.update(dt, { camera, lighting, time: state.t, size: inner, pose: catActor?.state.visible ? catActor.walker.cat : null, water: catActor?.walker.water ?? null });
    let jitter = { jitterPx: [0, 0], jitterNdc: [0, 0] };
    // Bounced light: the hour's blend into the volume when the light moved.
    let bounceUniform = [0, 0, 0, 0];
    if (bounceState.on && bounceState.built && parts.land) {
      bounceState.fade = Math.min(1, bounceState.fade + dt);
      bounceUniform = core.bounce.prepare(lighting, bounceState.fade);
      if (core.bounce.pending) {
        const encoder = device.createCommandEncoder({ label: "joined-bounce" });
        core.bounce.encode(encoder);
        device.queue.submit([encoder.finish()]);
      }
    }
    if (parts.land) {
      jitter = core.render({
        camera,
        // The sand's swash runs on the sea's swell (src/swell.js), so its
        // foam line meets the water's; without it the core fell back to a
        // default train and the line lay apart, inland.
        lighting: { ...lighting, swell: w.seaU.swell, bounce: bounceUniform },
        motion: state.motion,
        switches: {
          ...DEFAULT_SWITCHES, jitter: true, present: false, shadeSky: !parts.sky, shadowHook: parts.shadows,
          milkwoodBark: state.milkwoodBark, milkwoodFloor: state.milkwoodFloor, milkwoodLight: state.milkwoodLight,
          ...state.coreSwitches,
        },
        lodReferenceHeight: output[1] * state.lodMul,
        // About 8 phases per output pixel's share of a sample, as a power of 2.
        jitterPhases: 2 ** Math.min(7, Math.max(4, Math.round(Math.log2(8 / share)))),
        afterShade: (encoder) => {
          if (parts.actors) catTraces?.encodePrints(encoder); // traces: prints on ground before coat & sea
          if (faunaOn) faunaActor.encode(encoder); // fauna:
          boatActor?.encode(encoder); // boat:
          if (parts.actors) catActor?.encode(encoder); // actors:
          if (parts.sea) { copyLandDepth(encoder); if (state.seedTransport) encodeSeed(encoder); }
        },
      });
    } else {
      const encoder = device.createCommandEncoder({ label: "joined-no-land" });
      encodeLandClear(encoder);
      if (parts.actors) catTraces?.encodePrints(encoder); // traces:
      if (faunaOn) faunaActor.encode(encoder); // fauna:
      boatActor?.encode(encoder); // boat:
      if (parts.actors) catActor?.encode(encoder); // actors:
      if (parts.sea) copyLandDepth(encoder);
      if (parts.sea && state.seedTransport) encodeSeed(encoder);
      device.queue.submit([encoder.finish()]);
    }

    // C: sea displace (and the CPU patch build).
    const seaU = { ...w.seaU, resolution: inner };
    if (parts.sea) {
      sea.setJitter(jitter.jitterPx[0], jitter.jitterPx[1]);
      sea.prepare(seaU, { skyTexture: w.skyTexture, foamLayer: w.foamLayer, awake: w.awake.water, detailHeight: state.seaDetailShown ? output[1] : null });
    }

    // The sky background's tiles, from the land's and actors' depth: its own
    // command buffer here, not in the core's (there it cost the boat view
    // 0.12 ms of lost overlap; here 0.02, as in other views).
    if (parts.sky && !state.skyHold.skyTiles) {
      const encoder = device.createCommandEncoder({ label: "joined-sky-tiles" });
      encodeSkyTiles(encoder);
      device.queue.submit([encoder.finish()]);
    }

    // The spray's waves and light for this frame (a few floats a rock), plus
    // actor-side wave-surface effects (cat leg/chest break, backwash trails,
    // swimming V/rings, boat bow curl, beam-sea foam, surf wake & bow spray).
    const sprayOn = parts.sea && state.spray;
    const sunCoast = [lighting.sunWorld[0], lighting.sunWorld[1], -lighting.sunWorld[2]];
    if (sprayOn) {
      spray.update({
        camera, size: [core.width, core.height], outHeight: output[1], jitterPx: jitter.jitterPx,
        time: state.t, light: lighting.foamLight, swell: w.seaU.swell, wind: w.seaU.wind,
        sunDir: sunCoast, night: lighting.night, waveHits,
      });
    }
    const waveFxOn = parts.sea && waveEffects != null;
    if (waveFxOn) {
      waveEffects.update({
        camera, size: [core.width, core.height], outHeight: output[1], jitterPx: jitter.jitterPx,
        time: state.t, lighting, wind: w.seaU.wind,
        catActor: parts.actors ? catActor : null,
        boatWaves: boatWaves.state.active ? boatWaves : (state.driven && boatLife?.afloat && state.boat && parts.actors ? boatLife.foam : null),
        waveHits,
      });
    }

    // D: sea surface and sky background into the core's images.
    const sky = w.awake.sky || w.awake.water ? skyBg.awake : skyBg.asleep;
    // The sea's and the sky background's one atmosphere buffer (world.js).
    if (parts.sea || parts.sky) world.seaResources.atmosphere.set(seaU);
    if (parts.sky) sky.set({ skyTexture: w.skyTexture });
    if (parts.sea || parts.sky) {
      vg.frame(gpu, (f) => {
        const drawSkyBg = parts.sky && !state.skyHold.skyBg ? (p) => p.draw(sky, { vertices: 6, instances: tileGrid[0] * tileGrid[1] }) : null;
        const drawSky = (p) => { drawSkyBg?.(p); if (waveFxOn) waveEffects.draw(p); if (sprayOn) spray.draw(p); };
        if (parts.sea) {
          sea.encode(wrapFrame(f, {
            transportTarget: sea.transportTarget, output: joinedTarget, seeded: state.seedTransport,
            afterSurface: drawSky,
          }));
        } else {
          f.pass({ target: joinedTarget, clear: false }, (p) => drawSky?.(p));
        }
      });
    }

    // E: resolve to the output.
    const rainOn = rain && state.rain && parts.resolve && targetView; // rain:
    if (rainOn) rain.update({ dt, camera, lighting, atmosphere: seaU, size: inner });
    if (parts.resolve && targetView) {
      const encoder = device.createCommandEncoder({ label: "joined-resolve" });
      encodeResolve(encoder, targetView, jitter.jitterNdc, lighting.toneAdapt, dt);
      if (rainOn) rain.encode(encoder, targetView); // rain: after the resolve, outside its history
      const faunaPost = faunaOn && targetView && faunaActor.preparePost(jitter.jitterNdc, output); // fauna: the whale's foam and pouring water,
      if (parts.actors && catTraces) catTraces.encodePost(encoder, targetView, jitter.jitterNdc, faunaPost ? faunaActor.drawPost : null); // traces: dust, splashes, whiskers (fauna: in the same pass)
      else if (faunaPost) faunaActor.encodePost(encoder, targetView, jitter.jitterNdc, output);
      if (magicOn && !state.noGlows) glows?.encode(encoder, targetView, jitter.jitterNdc); // magic: fireflies, the wisp, the lantern's halo
      if (parts.actors) catActor?.encodeGhost(encoder, targetView, output); // actors: the silhouette, in display space
      if (state.shadowOverlay) encodeShadowOverlay(encoder, targetView);
      device.queue.submit([encoder.finish()]);
    }

    w.finish();
    state.prevCamera = camera;
    state.lastJitter = jitter.jitterPx;
  }

  setView(state.viewName);

  return {
    views,
    packed,
    core,
    sea,
    world,
    catActor, // actors:
    magicLife, // magic:
    parts: state, // QA: noSeaMagic, noLandMagic, noGlows
    get magic() { return state.magic; },
    set magic(v) { state.magic = !!v; },
    get motes() { return state.motes; },
    set motes(v) { state.motes = !!v; },
    glows, // magic:
    catTraces, // traces:
    get catPrints() { return catTraces ? catTraces.state.prints : false; }, // traces:
    set catPrints(v) { if (catTraces) catTraces.state.prints = !!v; }, // traces:
    get catDust() { return catTraces ? catTraces.state.dust : false; }, // traces:
    set catDust(v) { if (catTraces) catTraces.state.dust = !!v; }, // traces:
    get catSplash() { return catTraces ? catTraces.state.splash : false; }, // traces:
    set catSplash(v) { if (catTraces) catTraces.state.splash = !!v; }, // traces:
    get catSplashSheets() { return catTraces ? catTraces.state.splashSheets : false; },
    set catSplashSheets(v) { if (catTraces) catTraces.state.splashSheets = !!v; },
    get catSplashDrops() { return catTraces ? catTraces.state.splashDrops : false; },
    set catSplashDrops(v) { if (catTraces) catTraces.state.splashDrops = !!v; },
    get catWavePush() { return catActor ? catActor.walker.wavePush : false; },
    set catWavePush(v) { if (catActor) catActor.walker.wavePush = !!v; },
    get catWaveFoam() { return waveEffects ? waveEffects.state.catWaveFoam : false; },
    set catWaveFoam(v) { if (waveEffects) waveEffects.state.catWaveFoam = !!v; },
    get catSwimRings() { return waveEffects ? waveEffects.state.catSwimRings : false; },
    set catSwimRings(v) { if (waveEffects) waveEffects.state.catSwimRings = !!v; },
    get catSwimShadow() { return catActor ? catActor.state.swimShadow : false; },
    set catSwimShadow(v) { if (catActor) catActor.state.swimShadow = !!v; },
    get spraySheets() { return spray.state.sheets; },
    set spraySheets(v) { spray.state.sheets = !!v; if (waveEffects) waveEffects.state.sheets = !!v; },
    get spraySlaps() { return spray.state.slaps; },
    set spraySlaps(v) { spray.state.slaps = !!v; },
    get boatWaves() { return boatWaves.state.enabled; },
    set boatWaves(v) {
      boatWaves.state.enabled = !!v;
      if (boatWaves.state.enabled && views[state.viewName]?.wakeAt && !boatWaves.state.active) {
        const atm = world.atmosphereFor(views[state.viewName], state.t, { resolution: world.sizes.sky });
        boatWaves.activate(views[state.viewName].wakeAt, state.t, atm.uniforms.swell, atm.uniforms.wind);
      }
    },
    get boatFoam() { return waveEffects ? waveEffects.state.boatFoam : false; },
    set boatFoam(v) { if (waveEffects) waveEffects.state.boatFoam = !!v; },
    get boatSpray() { return waveEffects ? waveEffects.state.boatSpray : false; },
    set boatSpray(v) { if (waveEffects) waveEffects.state.boatSpray = !!v; },
    get waveHits() { return waveHits; },
    get waveHitsEnabled() { return waveHits.enabled; },
    set waveHitsEnabled(v) { waveHits.enabled = !!v; },
    boatWaveDriver: boatWaves,
    waveEffects,
    get catWhiskers() { return catTraces ? catTraces.state.whiskers : false; }, // traces:
    set catWhiskers(v) { if (catTraces) catTraces.state.whiskers = !!v; }, // traces:
    get output() { return output; },
    get inner() { return inner; },
    get pixelShare() { return share; },
    get viewName() { return state.viewName; },
    get parts() { return { ...state.parts }; },
    get time() { return state.t; },
    // The world clock (waves, swash, wind, clouds): set to the live game's
    // state.time to draw the same wave phase (scripts/hw/detail-survey.mjs).
    set time(v) { state.t = v; },
    get camera() { return cameraNow(); },
    get lastJitter() { return state.lastJitter.slice(); },
    set walk(v) { state.walk = v; },
    set walked(v) { state.walked = v; },
    set lodMul(v) { state.lodMul = v > 0 ? v : 1; },
    // Free camera (joined.html): eye, azimuth, pitch, cat; null returns to
    // the view's fixed camera. Time (minutes) and weather (a preset name)
    // are the view's unless given; with yaw (the cat's heading) the cat
    // stands at `cat` (scripts/hw/detail-survey.mjs). Magic stays the view's.
    setFreeCamera(c) {
      if (!c) { state.free = null; return; }
      state.free = { eye: c.eye.slice(), azimuth: c.azimuth, pitch: c.pitch, cat: c.cat?.slice() };
      for (const k of ["minutes", "weather", "yaw", "elevation", "distance"]) if (c[k] != null) state.free[k] = c[k];
    },
    // actors: the game's walker drives the cat (joined.html); input as
    // walker.update takes it ({ move: [right, forward], run, jump }).
    get driven() { return state.driven; },
    set driven(on) {
      if (!catActor || state.driven === !!on) return;
      state.driven = catActor.state.driven = !!on;
      catActor.state.input = { move: [0, 0], run: false, jump: false };
      if (on) placeCat(views[state.viewName]);
      resetHistory();
    },
    set catInput(input) { if (catActor) catActor.state.input = input; },
    set seedTransport(v) { state.seedTransport = !!v; },
    get spray() { return state.spray; },
    set spray(v) { state.spray = !!v; },
    get sprayRocks() { return spray.active; }, // boulders throwing spray this frame
    rain, // rain:
    faunaActor, // fauna:
    // Bounced light (src/core/bounce.js): off by default. bounceReady: the
    // build's promise (its ms), null until first turned on.
    get bounce() { return bounceState.on; },
    set bounce(v) {
      bounceState.on = !!v;
      if (bounceState.on) { bounceState.fade = bounceState.built ? 1 : 0; startBounce(); }
    },
    get bounceReady() { return bounceState.ready; },
    get bounceInfo() { return { ...bounceState, ready: undefined, bytes: core.bounce.bytes }; },
    boatActor, // boat:
    boatLife, // boat: the ride in play (ride.sailTo, aboard)
    get boat() { return state.boat; },
    set boat(v) { state.boat = !!v; },
    get faunaOn() { return state.fauna; }, // fauna:
    set faunaOn(v) { state.fauna = !!v; }, // fauna:
    get faunaShadows() { return faunaActor?.state.shadows ?? false; }, // fauna: contact and sun shadows
    set faunaShadows(v) { if (faunaActor) faunaActor.state.shadows = !!v; }, // fauna:
    get faunaDraw() { return faunaActor?.state.draw ?? false; }, // fauna: off: the animals still live, none drawn (timing)
    set faunaDraw(v) { if (faunaActor) faunaActor.state.draw = !!v; }, // fauna:
    get rainOn() { return state.rain; }, // rain:
    set rainOn(v) { state.rain = !!v; }, // rain:
    get milkwoodShapes() { return !!milkwoodShapes; },
    get milkwoodBark() { return state.milkwoodBark; },
    set milkwoodBark(v) { state.milkwoodBark = !!v; },
    get milkwoodFloor() { return state.milkwoodFloor; },
    set milkwoodFloor(v) { state.milkwoodFloor = !!v; },
    get milkwoodLight() { return state.milkwoodLight; },
    set milkwoodLight(v) { state.milkwoodLight = !!v; },
    set oneSubmit(v) { oneSubmit = !!v; },
    get oneSubmit() { return oneSubmit; },
    set seaDetailShown(v) { state.seaDetailShown = !!v; },
    set shadowOverlay(v) { state.shadowOverlay = !!v; },
    get resolveSettings() { return state.resolve; },
    get meter() { return state.meter; },
    set meter(v) { state.meter = Math.max(0, Number(v) || 0); },
    readMeter() { return meter.read(); },
    get tune() { return state.tune; },
    set tune(v) { state.tune = { ...TUNE_DEFAULTS, ...v }; },
    // Over the view's own hour and weather: { minutes, weather } or null.
    get clock() { return state.clock; },
    set clock(c) { state.clock = c ? { ...state.clock, ...c } : null; },
    get film() { return state.resolve.film; },
    set film(v) { state.resolve.film = v ? 1 : 0; },
    setResolve(opts) { Object.assign(state.resolve, opts); },
    get resolveFast() { return resolveFast; },
    set resolveFast(v) { const n = hasFastShaders && !!v; if (n !== resolveFast) { resolveFast = n; historyOk = false; } },
    // Depth of field (resolve-lean, the default resolve): off by default.
    // blurFocus: metres from the lens kept sharp (the play camera sets it
    // to the cat's distance each frame).
    get blur() { return !!state.blur; },
    set blur(v) { state.blur = !!v; },
    get blurFocus() { return state.blurFocus; },
    set blurFocus(m) { state.blurFocus = Math.max(0.5, Number(m) || 4); },
    get resolveVariant() { return resolveVariant; },
    set resolveVariant(v) { const n = Math.max(0, Math.min(5, Math.floor(Number(v) || 0))); if (n !== resolveVariant) { resolveVariant = n; historyOk = false; } },
    get resolvePrep() { return resolvePrep; },
    set resolvePrep(v) { resolvePrep = !!v; },
    get resolveEarly() { return resolveEarly; },
    set resolveEarly(v) { resolveEarly = !!v; },
    get resolveSmallHistory() { return resolveSmallHistory; },
    set resolveSmallHistory(v) { const n = !!v; if (n !== resolveSmallHistory) { resolveSmallHistory = n; historyOk = false; } },
    get resolveF16() { return resolveF16; },
    set resolveF16(v) { resolveF16 = hasF16 && !!v; },
    get resolveHasF16() { return hasF16; },
    get resolveTone() { return resolveTone; },
    set resolveTone(v) { resolveTone = !!v; },
    get resolveSharpen() { return resolveSharpen; },
    set resolveSharpen(v) { resolveSharpen = !!v; },
    get resolveClip() { return resolveClip; },
    set resolveClip(v) { resolveClip = !!v; },
    get resolveHistoryTaps() { return resolveHistoryTaps; },
    set resolveHistoryTaps(v) { const n = Math.max(0, Math.floor(Number(v) || 0)); resolveHistoryTaps = n === 1 || n === 5 ? n : 0; },
    setCoreSwitches(sw) { state.coreSwitches = { ...sw }; },
    // sky-events: on/off, and a forced list for pictures (FORCEABLE names).
    setSkyEvents: (opts) => world.setSkyEvents(opts),
    set skyEvents(v) { world.setSkyEvents({ on: !!v }); },
    get skyEvents() { return world.skyEvents; },
    setSkyHold(name, on) { if (!(name in state.skyHold)) throw new Error(`Unknown sky hold "${name}"`); state.skyHold[name] = !!on; },
    get shadowOverlay() { return state.shadowOverlay; },
    get shadowInfo() { return core.shadowInfo; },
    requestShadowRefresh: () => core.requestShadowRefresh(),
    set wakeOn(v) { wakeOverride = !v; sea.setWakeData(world.useWake(!!v)); },
    // A packed wake row (src/wake.js) in place of the view's (QA: the boat standing).
    set wakeData(d) { wakeOverride = true; sea.setWakeData(world.useWake(true, d)); },
    set clearShelf(v) { sea.setSwitch("clearShelf", v); },
    set beachLight(v) { sea.setSwitch("beachLight", v); },
    set localRocks(v) { sea.setSwitch("localRocks", v); },
    set rippleLight(v) { sea.setSwitch("rippleLight", v); },
    set seaLandDepth(v) { seaLandDepth = !!v; bindLandDepth(); },
    get seaLandDepth() { return seaLandDepth; },
    set plantPush(v) { state.plantPush = !!v; },
    set catWake(v) { state.catWake = !!v; },
    set posedWake(v) { state.posedWake = !!v; }, // waterline:
    get seedTransport() { return state.seedTransport; },
    get walk() { return state.walk; },
    setView,
    setPart,
    setPixelShare,
    resetHistory,
    render,
    dispose() {
      core.dispose();
      catTraces?.dispose(); // traces:
      catActor?.dispose(); // actors:
      rain?.dispose(); // rain:
      faunaActor?.dispose(); // fauna:
      sea.dispose();
      history?.forEach((h) => h.destroy());
      historyCompact?.forEach((h) => h.destroy());
      historyConf?.forEach((h) => h.destroy());
      srgbStorageTex?.destroy();
      prepTex?.destroy();
      prepHalfTex?.destroy();
      landDepthCopy?.destroy();
      skyTilesTex?.destroy();
      resolveUniform.destroy();
    },
  };
}
