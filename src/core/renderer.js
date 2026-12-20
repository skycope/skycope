// GPU-driven visibility-buffer renderer for Skycope's island core.
// Runs identically in browser (canvas swapchain) and headless Node (vgpu/node).
import { REFERENCE_FOCAL, screenScale } from "../instance-lod.js";
import { buildCameraMatrices, extractReverseZFrustumPlanes, haltonSequence, CAMERA_FOV_DEG, CAMERA_NEAR } from "./cameras.js";
import { createShadowCache, SHADOW_SIZE, SHADOW_SLICES } from "./shadow.js";
import { createCoreSurfaces, SURFACE_DEFAULT_SWITCHES, surfaceShadeFlags } from "./surfaces.js";
import { createCoreTimer } from "./timer.js";
import { createCoverPass } from "./cover.js";
import { createPropsPass } from "./props.js";
import { createIslandsPass } from "./islands.js";
import { createBounceGpu } from "./bounce-gpu.js";

const BUF = { MAP_READ: 1, COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128, INDIRECT: 256, QUERY_RESOLVE: 512 };
const TEX = { COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16 };
const STAGE = { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
const MAP_READ = 1;

// FrameUniforms layout: 316 x 4 bytes = 1264 bytes (exact match to common.wgsl).
// 320 + MagicLight's 92 + light's 4 (common.wgsl).
export const FRAME_UNIFORM_FLOATS = 416;
export const MAGIC_LIGHT_FLOATS = 92;
export const FRAME_UNIFORM_BYTES = FRAME_UNIFORM_FLOATS * 4;

export const DEFAULT_SWITCHES = Object.freeze({
  frustum: true,
  lod: true,
  occlusion: true,
  tightPlants: true,
  lensFade: true,
  wind: true,
  ditherSplit: true,
  visOccluders: true,
  visMain: true,
  classify: true,
  compactShade: true,
  herbCache: true,
  herbSearch: true,
  cutoutMip: true,
  shade: true,
  shadeSky: true,
  shadeTerrain: true,
  shadeRock: true,
  shadeBark: true,
  shadeFoliage: true,
  sun: true,
  skySH: true,
  leafTrans: true,
  // Light in a leaf (shaders/leaf-light.wgsl): on hold, off by default
  // (0.08-0.11 ms in forest and storm; the lead, 17 Dec). On to compare.
  leafLight: false,
  // Shrub shoots lit leaf by leaf from their shoot data, when the island
  // has it (?shoots=grown): off draws them lit by the card.
  shootData: true,
  fog: true,
  shadowHook: true,
  motion: true,
  jitter: false,
  // With jitter, turn the LOD dither's Bayer threshold each frame.
  ditherTurn: true,
  present: true,
  // The near-ground carpet round the cat (src/core/cover.js).
  nearGround: true,
  // Capped near-only levels keep the nearest in view within their cap
  // (limitCappedLevels); off: the cull drops the excess as it comes.
  capNear: true,
  // The landmarks (src/core/props.js), seen and casting.
  landmarks: true,
  // The distant archipelago on the horizon (src/core/islands.js).
  farIslands: true,
  ...SURFACE_DEFAULT_SWITCHES,
});

export function defaultMotionState() {
  return {
    breezeStrength: 0.4,
    breezeTime: 0,
    gustTravel: 0,
    windOn: 1,
    breezeDir: [0.9, -0.436],
    catPush: [0, 0, 0.4, 0],
    pushBounds: [1e9, 1e9, -1e9, -1e9],
    catTrail: [
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ],
    wakeSource: [0, 0, 0, 0],
    wakeFront: [0, 1, 0, 0],
    wakeWave: [0, 1, 0, 0],
    wakeEcho: [0, 1, 0, 0],
  };
}

function writeMotionState(f32, offset, m) {
  f32[offset + 0] = m.breezeStrength;
  f32[offset + 1] = m.breezeTime;
  f32[offset + 2] = m.gustTravel;
  f32[offset + 3] = m.windOn;
  f32[offset + 4] = m.breezeDir[0];
  f32[offset + 5] = m.breezeDir[1];
  f32[offset + 6] = 0;
  f32[offset + 7] = 0;
  f32.set(m.catPush, offset + 8);
  f32.set(m.pushBounds, offset + 12);
  f32.set(m.catTrail[0], offset + 16);
  f32.set(m.catTrail[1], offset + 20);
  f32.set(m.catTrail[2], offset + 24);
  f32.set(m.wakeSource, offset + 28);
  f32.set(m.wakeFront, offset + 32);
  f32.set(m.wakeWave, offset + 36);
  f32.set(m.wakeEcho, offset + 40);
}

export function createCoreRenderer(device, packed, shaders, options = {}) {
  const { presentationFormat = "bgra8unorm" } = options;
  const U = globalThis.GPUBufferUsage ?? BUF;
  const T = globalThis.GPUTextureUsage ?? TEX;
  const ownedBuffers = [];
  const ownedTextures = [];
  const memEntries = [];

  function makeBuffer(label, byteSize, usage, initData = null, desc = "") {
    const size = Math.max(16, Math.ceil(byteSize / 4) * 4);
    const buf = device.createBuffer({
      label,
      size,
      usage: usage | U.COPY_DST,
      mappedAtCreation: Boolean(initData),
    });
    if (initData) {
      const src = initData instanceof ArrayBuffer
        ? new Uint8Array(initData)
        : new Uint8Array(initData.buffer, initData.byteOffset, initData.byteLength);
      new Uint8Array(buf.getMappedRange()).set(src);
      buf.unmap();
    }
    ownedBuffers.push(buf);
    memEntries.push({ name: label, kind: "buffer", bytes: size, scope: "static", desc });
    return buf;
  }

  // ---- Static scene GPU buffers (uploaded ONCE) ----------------------------
  const terrainVerticesBuf = makeBuffer(
    "terrainVertices", packed.terrain.vertices.byteLength, U.STORAGE, packed.terrain.vertices,
    `${packed.terrain.vertexCount} terrain verts x 36 B`,
  );
  const terrainIndicesBuf = makeBuffer(
    "terrainIndices", packed.terrain.indices.byteLength, U.STORAGE, packed.terrain.indices,
    `${packed.terrain.triCount} terrain tris x 12 B`,
  );
  const terrainChunksBuf = makeBuffer(
    "terrainChunks", packed.terrain.chunks.byteLength, U.STORAGE, packed.terrain.chunks,
    `${packed.terrain.chunkCount} terrain chunks x 32 B`,
  );
  const meshVerticesBuf = makeBuffer(
    "meshVertices", packed.meshPool.vertices.byteLength, U.STORAGE, packed.meshPool.vertices,
    `${packed.meshPool.vertexCount} unique plant+rock verts x 32 B`,
  );
  const meshIndicesBuf = makeBuffer(
    "meshIndices", packed.meshPool.indices.byteLength, U.STORAGE, packed.meshPool.indices,
    `${packed.meshPool.indexCount} unique plant+rock indices x 4 B`,
  );
  const tablesBuf = makeBuffer(
    "sceneTables", packed.sceneTables.byteLength, U.UNIFORM, packed.sceneTables,
    `${packed.geoCount} geometries x 32 B, ${packed.setCount} sets x 32 B, ${packed.levelCount} levels x 16 B (fixed 128/64/256 slots)`,
  );
  const plantChunksBuf = makeBuffer(
    "plantChunks", packed.plantChunks.byteLength, U.STORAGE, packed.plantChunks,
    `${packed.plantChunkCount} spatial plant chunks x 48 B`,
  );
  const instanceCullBuf = makeBuffer(
    "instanceCull", packed.instanceCull.byteLength, U.STORAGE, packed.instanceCull,
    `${packed.totalInstCount} hot cull records x 24 B`,
  );
  const instanceDataBuf = makeBuffer(
    "instanceData", packed.instanceData.byteLength, U.STORAGE, packed.instanceData,
    `${packed.totalInstCount} compact TRS+attr records x 56 B`,
  );

  // Per-draw-slot static metadata (16 B) and dynamic uniform table (256 B stride).
  const drawSlotCount = packed.drawSlots.length;
  const drawMetaData = new Uint32Array(drawSlotCount * 4);
  const binUniformData = new Uint32Array(drawSlotCount * 64); // 64 u32 = 256 B alignment
  for (let i = 0; i < drawSlotCount; i++) {
    const s = packed.drawSlots[i];
    drawMetaData[i * 4 + 0] = s.vertexCount;
    drawMetaData[i * 4 + 1] = s.geoId >>> 0;
    drawMetaData[i * 4 + 2] = s.sliceStart >>> 0;
    drawMetaData[i * 4 + 3] = s.sliceEnd >>> 0;

    const bo = i * 64;
    binUniformData[bo + 0] = s.geoId >>> 0;
    binUniformData[bo + 1] = s.sliceStart >>> 0;
    binUniformData[bo + 2] = s.sliceEnd >>> 0;
    binUniformData[bo + 3] = s.isDither ? 1 : 0;
    binUniformData[bo + 4] = s.firstTri >>> 0;
    binUniformData[bo + 5] = s.triCount >>> 0;
    binUniformData[bo + 6] = s.vertexCount >>> 0; // index count of one row (flattened draws)
    binUniformData[bo + 7] = 0;
  }

  const drawMetaBuf = makeBuffer(
    "drawSlotMeta", drawMetaData.byteLength, U.STORAGE, drawMetaData,
    `${drawSlotCount} draw slot metadata x 16 B`,
  );
  // Packed 32 B per slot, 256 slots (the shaders' array<DrawBinUniform, 256>).
  if (drawSlotCount > 256) throw new Error(`core: ${drawSlotCount} draw slots, the slot field holds 256`);
  const binTable = new Uint32Array(256 * 8);
  for (let i = 0; i < drawSlotCount; i++) {
    binTable.set(binUniformData.subarray(i * 64, i * 64 + 8), i * 8);
    const s = packed.drawSlots[i];
    const most = Math.max(s.vertexCount, (s.sliceEnd - s.sliceStart) * s.vertexCount, s.triCount * 3);
    if (most >= 1 << 24) throw new Error(`core: slot ${i} may draw ${most} vertices, over the 2^24 the slot field leaves`);
  }
  const binTableBuf = makeBuffer(
    "drawBinTable", binTable.byteLength, U.UNIFORM, binTable,
    `256 slots x 32 B; the slot is firstVertex >> 24`,
  );

  // ---- Per-frame GPU-written buffers (zero CPU uploads except frameUniforms)
  const frameUniformBuf = makeBuffer(
    "frameUniforms", FRAME_UNIFORM_BYTES, U.UNIFORM, null,
    `Per-frame camera, SH, windCurr/Prev, switches (${FRAME_UNIFORM_BYTES} B)`,
  );
  const drawIndirectBuf = makeBuffer(
    "drawIndirect", drawSlotCount * 16, U.STORAGE | U.INDIRECT | U.COPY_SRC, null,
    `${drawSlotCount} indirect draw structs x 16 B`,
  );
  const visibleBuf = makeBuffer(
    "visibleInstances", Math.max(1, packed.totalSliceCap) * 8, U.STORAGE | U.COPY_SRC, null,
    `${packed.totalSliceCap} double-ended opaque/dither slice slots x 8 B`,
  );
  const workBlocksBuf = makeBuffer(
    "workBlocks", Math.max(1, packed.maxWorkBlocks) * 8, U.STORAGE | U.COPY_SRC, null,
    `${packed.maxWorkBlocks} 64-instance compute blocks x 8 B`,
  );
  const chunkDispatchBuf = makeBuffer(
    "chunkDispatchArgs", 16, U.STORAGE | U.INDIRECT | U.COPY_SRC, null,
    "Indirect dispatch args for cull_instances",
  );
  const pixelCountsBuf = makeBuffer("shadePixelCounts", 28, U.STORAGE, null, "7 material pixel counts");
  const shadeDispatchBuf = makeBuffer(
    "shadeDispatchArgs", 84, U.STORAGE | U.INDIRECT | U.COPY_SRC, null,
    "7 x 12 B indirect dispatch args for split material shaders",
  );
  const statsBuf = makeBuffer(
    "cullStats", 96, U.STORAGE | U.COPY_SRC, null,
    "24 atomic u32 culling & triangle counters",
  );
  const statsReadBuf = makeBuffer(
    "cullStatsReadback", 160 + 2 * drawSlotCount * 16, U.MAP_READ, null,
    "On-demand stats + tile dispatch readback staging",
  );

  // ---- Static procedural textures (from createForest) ----------------------
  const leafMips = packed.textures.leafMips;
  const leafW = leafMips[0]?.width ?? 1;
  const leafH = leafMips[0]?.height ?? 1;
  const leafTex = device.createTexture({
    label: "shootMap",
    size: [leafW, leafH],
    format: "rgba8unorm",
    mipLevelCount: Math.max(1, leafMips.length),
    usage: T.TEXTURE_BINDING | T.COPY_DST,
  });
  ownedTextures.push(leafTex);
  if (leafMips.length) {
    let totalLeafBytes = 0;
    leafMips.forEach(({ data, width, height }, mipLevel) => {
      device.queue.writeTexture({ texture: leafTex, mipLevel }, data, { bytesPerRow: width * 4 }, [width, height]);
      totalLeafBytes += width * height * 4;
    });
    memEntries.push({ name: "shootMap", kind: "texture", bytes: totalLeafBytes, scope: "static", desc: `${leafW}x${leafH} rgba8unorm (${leafMips.length} mips)` });
  } else {
    device.queue.writeTexture({ texture: leafTex }, new Uint8Array([255, 255, 255, 255]), { bytesPerRow: 4 }, [1, 1]);
  }
  const leafView = leafTex.createView();

  const sf = packed.textures.surfaceField;
  const sfW = sf?.width ?? 1;
  const sfH = sf?.height ?? 1;
  const surfaceFieldTex = device.createTexture({
    label: "surfaceField",
    size: [sfW, sfH],
    format: "r8unorm",
    usage: T.TEXTURE_BINDING | T.COPY_DST,
  });
  ownedTextures.push(surfaceFieldTex);
  device.queue.writeTexture(
    { texture: surfaceFieldTex },
    sf?.data ?? new Uint8Array([128]),
    { bytesPerRow: sfW },
    [sfW, sfH],
  );
  memEntries.push({ name: "surfaceField", kind: "texture", bytes: sfW * sfH, scope: "static", desc: `${sfW}x${sfH} r8unorm soil noise` });
  const surfaceFieldView = surfaceFieldTex.createView();

  const sv = packed.textures.surfaceVolume;
  const svW = sv?.width ?? 1;
  const svH = sv?.height ?? 1;
  const svD = sv?.depth ?? 1;
  const surfaceVolumeTex = device.createTexture({
    label: "surfaceVolume",
    size: [svW, svH, svD],
    dimension: "3d",
    format: "r8unorm",
    usage: T.TEXTURE_BINDING | T.COPY_DST,
  });
  ownedTextures.push(surfaceVolumeTex);
  device.queue.writeTexture(
    { texture: surfaceVolumeTex },
    sv?.data ?? new Uint8Array([128]),
    { bytesPerRow: svW, rowsPerImage: svH },
    [svW, svH, svD],
  );
  memEntries.push({ name: "surfaceVolume", kind: "texture", bytes: svW * svH * svD, scope: "static", desc: `${svW}x${svH}x${svD} r8unorm 3D granite noise` });
  const surfaceVolumeView = surfaceVolumeTex.createView();

  const shadowCache = createShadowCache();
  const shadowFrameBuf = makeBuffer("shadowFrame", FRAME_UNIFORM_BYTES, U.UNIFORM);
  const shadowRowsBuf = makeBuffer("shadowRows", packed.totalSliceCap * 4, U.STORAGE | U.COPY_SRC);
  const shadowCountsBuf = makeBuffer("shadowCounts", drawSlotCount * 4, U.STORAGE);
  const shadowDrawBuf = makeBuffer("shadowDraws", (SHADOW_SLICES + 1) * drawSlotCount * 16, U.STORAGE | U.INDIRECT | U.COPY_SRC);
  const shadowTex = device.createTexture({
    label: "shadowMaps",
    size: [SHADOW_SIZE, SHADOW_SIZE, 2],
    format: "depth16unorm",
    usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING,
  });
  ownedTextures.push(shadowTex);
  memEntries.push({ name: "shadowMaps", kind: "texture", bytes: SHADOW_SIZE ** 2 * 4, scope: "static", desc: "Two sun depth16unorm layers" });
  const shadowView = shadowTex.createView({ dimension: "2d-array" });
  const shadowLayers = [0, 1].map(baseArrayLayer =>
    shadowTex.createView({ dimension: "2d", baseArrayLayer, arrayLayerCount: 1 }));

  // Samplers.
  const leafSampler = device.createSampler({
    minFilter: "linear", magFilter: "linear", mipmapFilter: "linear",
    addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge", lodMaxClamp: 6,
  });
  // The sky's environment map (lighting.js filmEnv, 64 × 32), for the swash
  // film's sharp mirror (shade-terrain.wgsl); uploaded when the light changes.
  const filmEnvTex = device.createTexture({ label: "core-film-env", size: [64, 32], format: "rgba16float", usage: 4 | 2 });
  const filmEnvView = filmEnvTex.createView();
  let filmEnvShown = null;
  const tilingSampler = device.createSampler({
    minFilter: "linear", magFilter: "linear",
    addressModeU: "repeat", addressModeV: "repeat", addressModeW: "repeat",
  });
  const linearSampler = device.createSampler({
    minFilter: "linear", magFilter: "linear",
    addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge",
  });
  const shadowSampler = device.createSampler({
    compare: "less-equal", minFilter: "linear", magFilter: "linear",
  });

  // ---- One-time baked world/tiling surface maps & groundField --------------
  // Bounced light (bounce-gpu.js): the volume the shading passes read; filled
  // once the build (bounce.js) is uploaded, read only while frame.bounce.w > 0.
  const bounce = createBounceGpu(device, { shader: shaders.bounceUpdate });
  const surfaces = createCoreSurfaces(device, packed, shaders, {
    terrainVerticesBuf,
    surfaceFieldView,
    surfaceVolumeView,
    tilingSampler,
    linearSampler,
    halfSize: Boolean(options.halfSize),
    forceFullBake: Boolean(options.forceFullBake),
  });
  memEntries.push(...surfaces.memEntries);

  // ---- The near-ground carpet (needs the forest's masks and its shaders) ---
  const cover = packed.cover && shaders.coverPlace
    ? createCoverPass(device, packed, shaders, { terrainVerticesBuf, frameUniformBuf })
    : null;
  if (cover) memEntries.push(...cover.memEntries);

  // ---- The landmarks (static triangles, their own vis ids and shading) -----
  const props = packed.props && shaders.visProps
    ? createPropsPass(device, packed.props, shaders, { frameUniformBuf, shadowFrameBuf })
    : null;
  if (props) memEntries.push(...props.memEntries);
  const islands = packed.islands && shaders.islands
    ? createIslandsPass(device, packed.islands, shaders, { frameUniformBuf })
    : null;
  if (islands) memEntries.push(...islands.memEntries);

  // ---- Shader modules & pipelines ------------------------------------------
  const mod = (label, code) => device.createShaderModule({ label, code });
  const resetPipeline = device.createComputePipeline({
    label: "core-reset",
    layout: "auto",
    compute: { module: mod("reset", shaders.reset), entryPoint: "cs_reset" },
  });
  const hizDepthPipeline = device.createComputePipeline({
    label: "core-hiz-depth",
    layout: "auto",
    compute: { module: mod("hiz-depth", shaders.hizDepth), entryPoint: "cs_hiz_depth" },
  });
  const hizMipPipeline = device.createComputePipeline({
    label: "core-hiz-mip",
    layout: "auto",
    compute: { module: mod("hiz-mip", shaders.hizMip), entryPoint: "cs_hiz_mip" },
  });
  const cullOccludersPipeline = device.createComputePipeline({
    label: "core-cull-occluders",
    layout: "auto",
    compute: { module: mod("cull-occluders", shaders.cullOccluders), entryPoint: "cs_cull_occluders" },
  });
  const cullChunksPipeline = device.createComputePipeline({
    label: "core-cull-chunks",
    layout: "auto",
    compute: { module: mod("cull-chunks", shaders.cullChunks), entryPoint: "cs_cull_chunks" },
  });
  const cullInstancesPipeline = device.createComputePipeline({
    label: "core-cull-instances",
    layout: "auto",
    compute: { module: mod("cull-instances", shaders.cullInstances), entryPoint: "cs_cull_instances" },
  });
  // Match HERB_SIDE and CachedHerb's 32-byte stride in herbs.wgsl.
  const herbSide = 384;
  const herbs = makeBuffer("herbs", herbSide ** 2 * 32, U.STORAGE, null, "Nearby pennywort cell geometry");
  const herbPipeline = device.createComputePipeline({
    label: "core-bake-herbs", layout: "auto",
    compute: { module: mod("bake-herbs", shaders.bakeHerbs), entryPoint: "cs_bake_herbs" },
  });
  const herbGroup = device.createBindGroup({
    layout: herbPipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: frameUniformBuf } },
      { binding: 1, resource: { buffer: herbs } },
    ],
  });
  let herbX, herbZ, herbSearch;
  const classifyTilesPipeline = device.createComputePipeline({
    label: "core-classify-tiles",
    layout: "auto",
    compute: { module: mod("classify-tiles", shaders.classifyTiles), entryPoint: "cs_classify_tiles" },
  });
  // Shading pipelines. DERIV_SCALE (@id(7301), shade-common.wgsl) puts the
  // surfaces' screen derivatives in output pixels when the frame draws fewer
  // pixels than it shows (joined frame: internal / output width), so mips and
  // detail fades keep the output's sharpness and the resolve rebuilds it from
  // jitter. 1 by default; rebuilt by resize(w, h, { derivScale }).
  const shadeModules = {
    sky: mod("shade-sky", shaders.shadeSky),
    terrain: mod("shade-terrain", shaders.shadeTerrain),
    rock: mod("shade-rock", shaders.shadeRock),
    bark: mod("shade-bark", shaders.shadeBark),
    foliage: mod("shade-foliage", shaders.shadeFoliage),
  };
  const shadeSources = { sky: shaders.shadeSky, terrain: shaders.shadeTerrain, rock: shaders.shadeRock, bark: shaders.shadeBark, foliage: shaders.shadeFoliage };
  let derivScale = 1;
  let shadeSkyPipeline, shadeTerrainPipeline, shadeRockPipeline, shadeBarkPipeline, shadeFoliagePipeline;
  function buildShadePipelines() {
    const make = (key, entryPoint) => device.createComputePipeline({
      label: `core-shade-${key}`,
      layout: "auto",
      compute: {
        module: shadeModules[key],
        entryPoint,
        ...(/@id\(7301\)/.test(shadeSources[key]) ? { constants: { 7301: derivScale } } : {}),
      },
    });
    shadeSkyPipeline = make("sky", "cs_shade_sky");
    shadeTerrainPipeline = make("terrain", "cs_shade_terrain");
    shadeRockPipeline = make("rock", "cs_shade_rock");
    shadeBarkPipeline = make("bark", "cs_shade_bark");
    shadeFoliagePipeline = make("foliage", "cs_shade_foliage");
    cover?.rebuild(derivScale);
    props?.rebuild(derivScale);
  }
  buildShadePipelines();

  // Explicit bind group layouts for visibility render pipelines so RenderBundles
  // share bind group 0 and dynamic bind group 1 across opaque/dither/terrain.
  const V = (globalThis.GPUShaderStage ?? STAGE).VERTEX;
  const F = (globalThis.GPUShaderStage ?? STAGE).FRAGMENT;
  // All bins in one table; each draw finds its own from the slot carried in
  // the top 8 bits of its indirect firstVertex (no per-draw bind groups, no
  // dynamic offsets: Safari 27 replays dynamic offsets in bundles wrongly).
  const binBGL = device.createBindGroupLayout({
    label: "core-bin-bgl",
    entries: [{ binding: 0, visibility: V, buffer: { type: "uniform" } }],
  });
  const visTerrainBGL = device.createBindGroupLayout({
    label: "core-vis-terrain-bgl",
    entries: [
      { binding: 0, visibility: V, buffer: { type: "uniform" } },
      { binding: 1, visibility: V, buffer: { type: "read-only-storage" } },
      { binding: 2, visibility: V, buffer: { type: "read-only-storage" } },
    ],
  });
  const visPlantBGL = device.createBindGroupLayout({
    label: "core-vis-plant-bgl",
    entries: [
      { binding: 0, visibility: V, buffer: { type: "uniform" } },
      { binding: 1, visibility: V, buffer: { type: "read-only-storage" } },
      { binding: 2, visibility: V, buffer: { type: "read-only-storage" } },
      { binding: 3, visibility: V, buffer: { type: "uniform" } },
      { binding: 6, visibility: V, buffer: { type: "read-only-storage" } },
      { binding: 7, visibility: V, buffer: { type: "read-only-storage" } },
    ],
  });
  const visCutoutBGL = device.createBindGroupLayout({
    label: "core-vis-cutout-bgl",
    entries: [
      { binding: 0, visibility: V | F, buffer: { type: "uniform" } },
      { binding: 1, visibility: V, buffer: { type: "read-only-storage" } },
      { binding: 2, visibility: V, buffer: { type: "read-only-storage" } },
      { binding: 3, visibility: V, buffer: { type: "uniform" } },
      { binding: 6, visibility: V, buffer: { type: "read-only-storage" } },
      { binding: 7, visibility: V, buffer: { type: "read-only-storage" } },
      { binding: 8, visibility: F, texture: {} },
      { binding: 9, visibility: F, sampler: {} },
    ],
  });

  // Cutout cards can trade four bits per unorm16 barycentric for a mip level.
  const VIS_TARGETS = [{ format: "r32uint" }, { format: "r32uint" }];
  const depthStencil = {
    format: "depth32float",
    depthWriteEnabled: true,
    depthCompare: "greater", // Reverse-Z (near=1, far=0)
  };

  // Remember: viewProjCoast folds the coast->world Z mirror (det = -1), so
  // coast-space CCW front faces appear CW in NDC.
  const visTerrainMod = mod("vis-terrain", shaders.visTerrain);
  const visOpaqueMod = mod("vis-opaque", shaders.visOpaque);
  const visDitherMod = mod("vis-dither", shaders.visDither);
  const visCutoutMod = mod("vis-cutout", shaders.visCutout);

  const visTerrainPipeline = device.createRenderPipeline({
    label: "core-vis-terrain",
    layout: device.createPipelineLayout({ bindGroupLayouts: [visTerrainBGL, binBGL] }),
    vertex: { module: visTerrainMod, entryPoint: "vs_terrain" },
    fragment: { module: visTerrainMod, entryPoint: "fs_terrain", targets: VIS_TARGETS },
    primitive: { topology: "triangle-list", frontFace: "cw", cullMode: "back" },
    depthStencil,
  });
  const visOpaqueCullPipeline = device.createRenderPipeline({
    label: "core-vis-opaque-cull",
    layout: device.createPipelineLayout({ bindGroupLayouts: [visPlantBGL, binBGL] }),
    vertex: { module: visOpaqueMod, entryPoint: "vs_opaque" },
    fragment: { module: visOpaqueMod, entryPoint: "fs_opaque", targets: VIS_TARGETS },
    primitive: { topology: "triangle-list", frontFace: "cw", cullMode: "back" },
    depthStencil,
  });
  const visOpaqueDoublePipeline = device.createRenderPipeline({
    label: "core-vis-opaque-double",
    layout: device.createPipelineLayout({ bindGroupLayouts: [visPlantBGL, binBGL] }),
    vertex: { module: visOpaqueMod, entryPoint: "vs_opaque" },
    fragment: { module: visOpaqueMod, entryPoint: "fs_opaque", targets: VIS_TARGETS },
    primitive: { topology: "triangle-list", frontFace: "cw", cullMode: "none" },
    depthStencil,
  });
  const visDitherCullPipeline = device.createRenderPipeline({
    label: "core-vis-dither-cull",
    layout: device.createPipelineLayout({ bindGroupLayouts: [visPlantBGL, binBGL] }),
    vertex: { module: visDitherMod, entryPoint: "vs_dither" },
    fragment: { module: visDitherMod, entryPoint: "fs_dither", targets: VIS_TARGETS },
    primitive: { topology: "triangle-list", frontFace: "cw", cullMode: "back" },
    depthStencil,
  });
  const visDitherDoublePipeline = device.createRenderPipeline({
    label: "core-vis-dither-double",
    layout: device.createPipelineLayout({ bindGroupLayouts: [visPlantBGL, binBGL] }),
    vertex: { module: visDitherMod, entryPoint: "vs_dither" },
    fragment: { module: visDitherMod, entryPoint: "fs_dither", targets: VIS_TARGETS },
    primitive: { topology: "triangle-list", frontFace: "cw", cullMode: "none" },
    depthStencil,
  });
  const visCutoutPipeline = device.createRenderPipeline({
    label: "core-vis-cutout",
    layout: device.createPipelineLayout({ bindGroupLayouts: [visCutoutBGL, binBGL] }),
    vertex: { module: visCutoutMod, entryPoint: "vs_cutout" },
    fragment: { module: visCutoutMod, entryPoint: "fs_cutout", targets: VIS_TARGETS },
    primitive: { topology: "triangle-list", frontFace: "cw", cullMode: "none" },
    depthStencil,
  });

  const presentMod = mod("present", shaders.present);
  const presentPipeline = device.createRenderPipeline({
    label: "core-present",
    layout: "auto",
    vertex: { module: presentMod, entryPoint: "vs_present" },
    fragment: { module: presentMod, entryPoint: "fs_present", targets: [{ format: presentationFormat }] },
    primitive: { topology: "triangle-list" },
  });

  // ---- Static bind groups (independent of screen size) ---------------------
  const resetBG = device.createBindGroup({
    layout: resetPipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: frameUniformBuf } },
      { binding: 1, resource: { buffer: drawMetaBuf } },
      { binding: 2, resource: { buffer: drawIndirectBuf } },
      { binding: 3, resource: { buffer: chunkDispatchBuf } },
      { binding: 4, resource: { buffer: shadeDispatchBuf } },
      { binding: 5, resource: { buffer: statsBuf } },
      { binding: 6, resource: { buffer: pixelCountsBuf } },
    ],
  });
  const cullOccludersBG = device.createBindGroup({
    layout: cullOccludersPipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: frameUniformBuf } },
      { binding: 1, resource: { buffer: terrainChunksBuf } },
      { binding: 2, resource: { buffer: instanceCullBuf } },
      { binding: 3, resource: { buffer: tablesBuf } },
      { binding: 6, resource: { buffer: drawIndirectBuf } },
      { binding: 7, resource: { buffer: visibleBuf } },
      { binding: 8, resource: { buffer: statsBuf } },
    ],
  });
  const binBG = device.createBindGroup({
    layout: binBGL,
    entries: [{ binding: 0, resource: { buffer: binTableBuf } }],
  });
  function terrainGroup(frame) {
    return device.createBindGroup({
      layout: visTerrainBGL,
      entries: [
        { binding: 0, resource: { buffer: frame } },
        { binding: 1, resource: { buffer: terrainVerticesBuf } },
        { binding: 2, resource: { buffer: terrainIndicesBuf } },
      ],
    });
  }
  function plantGroup(frame, rows, cutout) {
    const entries = [
      { binding: 0, resource: { buffer: frame } },
      { binding: 1, resource: { buffer: meshVerticesBuf } },
      { binding: 2, resource: { buffer: meshIndicesBuf } },
      { binding: 3, resource: { buffer: tablesBuf } },
      { binding: 6, resource: { buffer: instanceDataBuf } },
      { binding: 7, resource: { buffer: rows } },
    ];
    if (cutout) entries.push({ binding: 8, resource: leafView }, { binding: 9, resource: leafSampler });
    return device.createBindGroup({ layout: cutout ? visCutoutBGL : visPlantBGL, entries });
  }
  const visTerrainBG = terrainGroup(frameUniformBuf);
  const visPlantBG = plantGroup(frameUniformBuf, visibleBuf, false);
  const visCutoutBG = plantGroup(frameUniformBuf, visibleBuf, true);

  // ---- Pre-recorded GPURenderBundles (recorded ONCE -> ~0 ms CPU/frame!) ---
  function recordRange(enc, [start, count], indirect = drawIndirectBuf, offset = 0) {
    if (count > 0) enc.setBindGroup(1, binBG);
    for (let i = 0; i < count; i++) enc.drawIndirect(indirect, (offset + start + i) * 16);
  }

  // A list of draws, replayed from a bundle, or issued afresh each frame with
  // `directDraws` (to test a browser whose bundles misdraw).
  function drawList(desc, record, direct = options.directDraws) {
    if (direct) return record;
    const enc = device.createRenderBundleEncoder(desc);
    record(enc);
    const bundles = [enc.finish()];
    return pass => pass.executeBundles(bundles);
  }

  const bundleDesc = { colorFormats: ["r32uint", "r32uint"], depthStencilFormat: "depth32float", sampleCount: 1 };
  const drawOccluders = drawList({ ...bundleDesc, label: "core-bundle-occluders" }, encOcc => {
    encOcc.setPipeline(visTerrainPipeline);
    encOcc.setBindGroup(0, visTerrainBG);
    recordRange(encOcc, packed.drawRanges.terrain);
    encOcc.setPipeline(visOpaqueCullPipeline);
    encOcc.setBindGroup(0, visPlantBG);
    recordRange(encOcc, packed.drawRanges.rockOpaque);
  });

  const drawMain = drawList({ ...bundleDesc, label: "core-bundle-main" }, encMain => {
    // 1. Opaque plants FIRST (zero discard -> maximum Early-Z / TBDR HSR).
    encMain.setPipeline(visOpaqueCullPipeline);
    encMain.setBindGroup(0, visPlantBG);
    recordRange(encMain, packed.drawRanges.plantOpaqueSingle);
    encMain.setPipeline(visOpaqueDoublePipeline);
    encMain.setBindGroup(0, visPlantBG);
    recordRange(encMain, packed.drawRanges.plantOpaqueDouble);
    // 2. Cutout shrubs AFTER opaque geometry.
    encMain.setPipeline(visCutoutPipeline);
    encMain.setBindGroup(0, visCutoutBG);
    recordRange(encMain, packed.drawRanges.plantCutout);
    // 3. Active cross-fade / lens-fade dither bins LAST (only ~8-15% of instances).
    encMain.setPipeline(visDitherCullPipeline);
    encMain.setBindGroup(0, visPlantBG);
    recordRange(encMain, packed.drawRanges.rockDither);
    recordRange(encMain, packed.drawRanges.plantDitherSingle);
    encMain.setPipeline(visDitherDoublePipeline);
    encMain.setBindGroup(0, visPlantBG);
    recordRange(encMain, packed.drawRanges.plantDitherDouble);
  });

  // ---- Cached sun depth ---------------------------------------------------
  const shadowCullMod = mod("cull-shadow", shaders.cullShadow);
  const shadowMod = mod("shadow", shaders.shadow);
  function shadowCompute(entryPoint, buffers) {
    const pipeline = device.createComputePipeline({
      label: entryPoint, layout: "auto", compute: { module: shadowCullMod, entryPoint },
    });
    const group = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: Object.entries(buffers).map(([binding, buffer]) => ({ binding: Number(binding), resource: { buffer } })),
    });
    return { pipeline, group };
  }
  const shadowCull = shadowCompute("cs_cull_shadow", {
    0: shadowFrameBuf, 1: terrainChunksBuf, 2: instanceCullBuf, 3: tablesBuf, 4: shadowCountsBuf, 5: shadowRowsBuf,
  });
  const shadowSplit = shadowCompute("cs_split_shadow", {
    0: shadowFrameBuf, 4: shadowCountsBuf, 6: drawMetaBuf, 7: shadowDrawBuf,
  });

  function shadowPipeline(layout, cullMode) {
    const terrain = layout === visTerrainBGL;
    return device.createRenderPipeline({
      label: "core-shadow-depth",
      layout: device.createPipelineLayout({ bindGroupLayouts: [layout, binBGL] }),
      vertex: terrain ? { module: visTerrainMod, entryPoint: "vs_terrain" } : { module: shadowMod, entryPoint: "vs_shadow" },
      fragment: layout === visCutoutBGL ? { module: shadowMod, entryPoint: "fs_shadow", targets: [] } : undefined,
      primitive: { frontFace: "cw", cullMode },
      depthStencil: {
        format: "depth16unorm", depthWriteEnabled: true, depthCompare: "less",
        // At grazing angles the PCF footprint spans a steep depth gradient:
        // without this, solid ground, boulders and trunks shade themselves
        // in ripples. Thin leaves (drawn two-sided) would lose their shadows.
        depthBiasSlopeScale: cullMode === "back" ? 1.85 : 0,
      },
    });
  }
  const shadowTerrain = shadowPipeline(visTerrainBGL, "back");
  const shadowSingle = shadowPipeline(visPlantBGL, "back");
  const shadowDouble = shadowPipeline(visPlantBGL, "none");
  const shadowCutout = shadowPipeline(visCutoutBGL, "none");
  const shadowTerrainBG = terrainGroup(shadowFrameBuf);
  const shadowPlantBG = plantGroup(shadowFrameBuf, shadowRowsBuf, false);
  const shadowCutoutBG = plantGroup(shadowFrameBuf, shadowRowsBuf, true);
  // The sun's draws are issued directly by default. Safari 27 replays them
  // from a depth-only bundle into an empty map (both layers stay cleared,
  // everything in shade); issued directly they are right. Cause in WebKit
  // unknown. They run only on refresh frames, so the CPU cost is small.
  // `shadowDirectDraws: false` bundles them again.
  const shadowDirect = options.shadowDirectDraws ?? true;
  const drawShadows = Array.from({ length: SHADOW_SLICES + 1 }, (_, index) => drawList({ colorFormats: [], depthStencilFormat: "depth16unorm" }, enc => {
    const record = range => recordRange(enc, range, shadowDrawBuf, index * drawSlotCount);
    enc.setPipeline(shadowTerrain);
    enc.setBindGroup(0, shadowTerrainBG);
    record(packed.drawRanges.terrain);
    enc.setPipeline(shadowSingle);
    enc.setBindGroup(0, shadowPlantBG);
    record(packed.drawRanges.rockOpaque);
    record(packed.drawRanges.plantOpaqueSingle);
    enc.setPipeline(shadowDouble);
    record(packed.drawRanges.plantOpaqueDouble);
    enc.setPipeline(shadowCutout);
    enc.setBindGroup(0, shadowCutoutBG);
    record(packed.drawRanges.plantCutout);
  }, shadowDirect));

  // ---- Resolution-dependent targets & bind groups --------------------------
  let width = 0, height = 0;
  let hizW = 0, hizH = 0, hizMips = 0;
  let canCompact = false;
  let tilesX = 0, tilesY = 0;
  let depthTex = null, depthView = null;
  let visTex = null, visView = null;
  let baryTex = null, baryView = null;
  let hizTex = null, hizFullView = null, hizMipViews = [];
  let hdrTex = null, hdrView = null;
  let motionTex = null, motionView = null;
  let tileListsBuf = null;
  let dynamicMemEntries = [];

  let hizDepthBG = null;
  let hizMipBGs = [];
  let cullChunksBG = null;
  let cullInstancesBG = null;
  let classifyTilesBG = null;
  let shadeSkyBG = null;
  let shadeTerrainBG = null;
  let shadeTerrainPlainBG = null;
  let shadeRockBG = null;
  let shadeBarkBG = null;
  let shadeFoliageBG = null;
  let shadeCoverBG = null;
  let shadePropsBG = null;
  let presentBG = null;

  function destroyTargets() {
    depthTex?.destroy();
    visTex?.destroy();
    baryTex?.destroy();
    hizTex?.destroy();
    hdrTex?.destroy();
    motionTex?.destroy();
    tileListsBuf?.destroy();
    depthTex = visTex = hizTex = hdrTex = motionTex = tileListsBuf = null;
    dynamicMemEntries = [];
  }

  function resize(w, h, { derivScale: scale = 1 } = {}) {
    w = Math.max(2, Math.floor(w));
    h = Math.max(2, Math.floor(h));
    const rescale = scale !== derivScale;
    if (w === width && h === height && !rescale) return;
    if (rescale) {
      derivScale = scale;
      buildShadePipelines();
      width = 0; // rebuild the targets and their bind groups against the new pipelines
    }
    destroyTargets();
    width = w;
    height = h;
    hizW = Math.max(1, width >> 1);
    hizH = Math.max(1, height >> 1);
    hizMips = Math.floor(Math.log2(Math.max(hizW, hizH))) + 1;
    tilesX = Math.ceil(width / 8);
    tilesY = Math.ceil(height / 8);

    depthTex = device.createTexture({
      label: "core-depth", size: [width, height], format: "depth32float",
      usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING | T.COPY_SRC,
    });
    depthView = depthTex.createView();

    visTex = device.createTexture({
      label: "core-vis", size: [width, height], format: "r32uint",
      usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING | T.COPY_SRC,
    });
    visView = visTex.createView();

    baryTex = device.createTexture({
      label: "core-bary", size: [width, height], format: "r32uint",
      usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING | T.COPY_SRC,
    });
    baryView = baryTex.createView();

    hizTex = device.createTexture({
      label: "core-hiz", size: [hizW, hizH], format: "r32float", mipLevelCount: hizMips,
      usage: T.TEXTURE_BINDING | T.STORAGE_BINDING | T.COPY_SRC,
    });
    hizFullView = hizTex.createView();
    hizMipViews = Array.from({ length: hizMips }, (_, m) =>
      hizTex.createView({ baseMipLevel: m, mipLevelCount: 1 }),
    );

    hdrTex = device.createTexture({
      label: "core-hdr", size: [width, height], format: "rgba16float",
      usage: T.STORAGE_BINDING | T.TEXTURE_BINDING | T.COPY_SRC | T.RENDER_ATTACHMENT,
    });
    hdrView = hdrTex.createView();

    motionTex = device.createTexture({
      label: "core-motion", size: [width, height], format: "rgba16float",
      usage: T.STORAGE_BINDING | T.TEXTURE_BINDING | T.COPY_SRC | T.RENDER_ATTACHMENT,
    });
    motionView = motionTex.createView();

    const tileBytes = 7 * tilesX * tilesY * 4;
    const compactBytes = tileBytes + 8 * width * height;
    canCompact = compactBytes <= device.limits.maxStorageBufferBindingSize;
    const tileListBytes = canCompact ? compactBytes : tileBytes;
    tileListsBuf = device.createBuffer({
      label: "core-tileLists",
      size: tileListBytes,
      usage: U.STORAGE | U.COPY_SRC,
    });

    let hizTotalBytes = 0;
    for (let m = 0; m < hizMips; m++) {
      hizTotalBytes += Math.max(1, hizW >> m) * Math.max(1, hizH >> m) * 4;
    }
    dynamicMemEntries = [
      { name: "depthTex", kind: "texture", bytes: width * height * 4, scope: "target", desc: `${width}x${height} depth32float (Reverse-Z)` },
      { name: "visTex", kind: "texture", bytes: width * height * 4, scope: "target", desc: `${width}x${height} r32uint visibility ID` },
      { name: "baryTex", kind: "texture", bytes: width * height * 4, scope: "target", desc: `${width}x${height} r32uint barycentrics (2 x unorm16)` },
      { name: "hizTex", kind: "texture", bytes: hizTotalBytes, scope: "target", desc: `${hizW}x${hizH} r32float (${hizMips} mips)` },
      { name: "hdrTex", kind: "texture", bytes: width * height * 8, scope: "target", desc: `${width}x${height} rgba16float linear HDR + dist` },
      { name: "motionTex", kind: "texture", bytes: width * height * 8, scope: "target", desc: `${width}x${height} rgba16float motion UV + dZ + disp` },
      { name: "tileLists", kind: "buffer", bytes: tileListBytes, scope: "target", desc: `7 x ${tilesX}x${tilesY} tile lists + ${canCompact ? 2 : 0} shared pixel lists` },
    ];

    hizDepthBG = device.createBindGroup({
      layout: hizDepthPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: depthView },
        { binding: 1, resource: hizMipViews[0] },
      ],
    });
    hizMipBGs = [];
    for (let m = 1; m < hizMips; m++) {
      hizMipBGs.push(device.createBindGroup({
        layout: hizMipPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: hizMipViews[m - 1] },
          { binding: 1, resource: hizMipViews[m] },
        ],
      }));
    }

    cullChunksBG = device.createBindGroup({
      layout: cullChunksPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: frameUniformBuf } },
        { binding: 1, resource: { buffer: plantChunksBuf } },
        { binding: 2, resource: { buffer: tablesBuf } },
        { binding: 3, resource: hizFullView },
        { binding: 4, resource: { buffer: workBlocksBuf } },
        { binding: 5, resource: { buffer: chunkDispatchBuf } },
        { binding: 6, resource: { buffer: statsBuf } },
      ],
    });
    cullInstancesBG = device.createBindGroup({
      layout: cullInstancesPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: frameUniformBuf } },
        { binding: 1, resource: { buffer: workBlocksBuf } },
        { binding: 2, resource: { buffer: instanceCullBuf } },
        { binding: 3, resource: { buffer: tablesBuf } },
        { binding: 4, resource: { buffer: instanceDataBuf } },
        { binding: 6, resource: hizFullView },
        { binding: 7, resource: { buffer: drawIndirectBuf } },
        { binding: 8, resource: { buffer: visibleBuf } },
        { binding: 9, resource: { buffer: statsBuf } },
      ],
    });
    classifyTilesBG = device.createBindGroup({
      layout: classifyTilesPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: visView },
        { binding: 1, resource: { buffer: visibleBuf } },
        { binding: 2, resource: { buffer: instanceDataBuf } },
        { binding: 3, resource: { buffer: shadeDispatchBuf } },
        { binding: 4, resource: { buffer: tileListsBuf } },
        { binding: 5, resource: { buffer: pixelCountsBuf } },
        { binding: 6, resource: { buffer: frameUniformBuf } },
        { binding: 7, resource: { buffer: statsBuf } },
      ],
    });
    shadeSkyBG = device.createBindGroup({
      layout: shadeSkyPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: frameUniformBuf } },
        { binding: 1, resource: visView },
        { binding: 2, resource: { buffer: tileListsBuf } },
        { binding: 3, resource: hdrView },
        { binding: 4, resource: motionView },
      ],
    });
    // Two terrain groups: anisotropic (groundAniso) or plain trilinear.
    const terrainEntries = (groundSampler) => [
        { binding: 0, resource: { buffer: frameUniformBuf } },
        { binding: 1, resource: visView },
        { binding: 22, resource: { buffer: pixelCountsBuf } },
        { binding: 2, resource: { buffer: tileListsBuf } },
        { binding: 3, resource: { buffer: terrainVerticesBuf } },
        { binding: 4, resource: { buffer: terrainIndicesBuf } },
        { binding: 5, resource: surfaceFieldView },
        { binding: 6, resource: tilingSampler },
        { binding: 7, resource: shadowView },
        { binding: 8, resource: shadowSampler },
        { binding: 9, resource: hdrView },
        { binding: 10, resource: motionView },
        { binding: 11, resource: surfaces.views.groundFieldView },
        { binding: 12, resource: surfaces.views.groundColorView },
        { binding: 13, resource: surfaces.views.groundMetaView },
        { binding: 14, resource: surfaces.views.groundScrubView },
        { binding: 18, resource: surfaces.views.scrubReliefView },
        { binding: 23, resource: { buffer: herbs } },
        { binding: 19, resource: filmEnvView },
        { binding: 15, resource: groundSampler },
        { binding: 16, resource: surfaces.views.groundDetailView },
        { binding: 17, resource: surfaces.samplers.detailSampler },
        { binding: 30, resource: bounce.groundView },
        { binding: 31, resource: bounce.sampler },
        { binding: 20, resource: surfaces.views.forestFloorView },
    ];
    shadeTerrainBG = device.createBindGroup({
      layout: shadeTerrainPipeline.getBindGroupLayout(0),
      entries: terrainEntries(surfaces.samplers.groundAnisoSampler),
    });
    shadeTerrainPlainBG = device.createBindGroup({
      layout: shadeTerrainPipeline.getBindGroupLayout(0),
      entries: terrainEntries(surfaces.samplers.groundMipSampler),
    });
    shadeRockBG = device.createBindGroup({
      layout: shadeRockPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: frameUniformBuf } },
        { binding: 1, resource: visView },
        { binding: 2, resource: { buffer: tileListsBuf } },
        { binding: 3, resource: { buffer: meshVerticesBuf } },
        { binding: 4, resource: { buffer: meshIndicesBuf } },
        { binding: 5, resource: { buffer: tablesBuf } },
        { binding: 8, resource: { buffer: instanceDataBuf } },
        { binding: 9, resource: { buffer: visibleBuf } },
        { binding: 10, resource: surfaceVolumeView },
        { binding: 11, resource: tilingSampler },
        { binding: 12, resource: shadowView },
        { binding: 13, resource: shadowSampler },
        { binding: 14, resource: hdrView },
        { binding: 15, resource: motionView },
        { binding: 16, resource: surfaces.views.groundFieldView },
        { binding: 17, resource: surfaces.views.rockAlbedoView },
        { binding: 18, resource: surfaces.views.rockNormalView },
        { binding: 19, resource: surfaces.samplers.volMipSampler },
        { binding: 20, resource: surfaces.samplers.groundMipSampler },
        { binding: 30, resource: bounce.volumeView },
        { binding: 31, resource: bounce.sampler },
      ],
    });
    shadeBarkBG = device.createBindGroup({
      layout: shadeBarkPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: frameUniformBuf } },
        { binding: 1, resource: visView },
        { binding: 22, resource: { buffer: pixelCountsBuf } },
        { binding: 2, resource: { buffer: tileListsBuf } },
        { binding: 3, resource: { buffer: meshVerticesBuf } },
        { binding: 4, resource: { buffer: meshIndicesBuf } },
        { binding: 5, resource: { buffer: tablesBuf } },
        { binding: 8, resource: { buffer: instanceDataBuf } },
        { binding: 9, resource: { buffer: visibleBuf } },
        { binding: 10, resource: shadowView },
        { binding: 11, resource: shadowSampler },
        { binding: 12, resource: hdrView },
        { binding: 13, resource: motionView },
        { binding: 16, resource: baryView },
        { binding: 17, resource: depthView },
        { binding: 18, resource: surfaceVolumeView },
        { binding: 19, resource: surfaces.views.barkVolView },
        { binding: 20, resource: tilingSampler },
        { binding: 21, resource: surfaces.samplers.volMipSampler },
        { binding: 30, resource: bounce.volumeView },
        { binding: 31, resource: bounce.sampler },
      ],
    });
    shadeFoliageBG = device.createBindGroup({
      layout: shadeFoliagePipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: frameUniformBuf } },
        { binding: 1, resource: visView },
        { binding: 22, resource: { buffer: pixelCountsBuf } },
        { binding: 2, resource: { buffer: tileListsBuf } },
        { binding: 3, resource: { buffer: meshVerticesBuf } },
        { binding: 4, resource: { buffer: meshIndicesBuf } },
        { binding: 5, resource: { buffer: tablesBuf } },
        { binding: 8, resource: { buffer: instanceDataBuf } },
        { binding: 9, resource: { buffer: visibleBuf } },
        { binding: 10, resource: leafView },
        { binding: 11, resource: leafSampler },
        { binding: 12, resource: shadowView },
        { binding: 13, resource: shadowSampler },
        { binding: 14, resource: hdrView },
        { binding: 15, resource: motionView },
        { binding: 16, resource: baryView },
        { binding: 17, resource: depthView },
        { binding: 30, resource: bounce.volumeView },
        { binding: 31, resource: bounce.sampler },
      ],
    });
    shadeCoverBG = cover?.shadeGroup({
      visView, tileListsBuf, pixelCountsBuf, shadowView, shadowSampler, hdrView, motionView, baryView, depthView,
      bounceGroundView: bounce.groundView, bounceSampler: bounce.sampler,
    }) ?? null;
    shadePropsBG = props?.shadeGroup({
      visView, tileListsBuf, shadowView, shadowSampler, hdrView, motionView,
      groundColorView: surfaces.views.groundColorView, groundSampler: surfaces.samplers.groundMipSampler,
      groundFieldView: surfaces.views.groundFieldView,
      bounceVolumeView: bounce.volumeView, bounceSampler: bounce.sampler,
      surfaceVolumeView, barkVolView: surfaces.views.barkVolView,
      tilingSampler, volMipSampler: surfaces.samplers.volMipSampler,
    }) ?? null;
    presentBG = device.createBindGroup({
      layout: presentPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: frameUniformBuf } },
        { binding: 1, resource: hdrView },
        { binding: 2, resource: motionView },
        { binding: 3, resource: visView },
        { binding: 4, resource: depthView },
        { binding: 5, resource: linearSampler },
      ],
    });
  }

  // ---- Per-frame uniform staging (reused, zero allocations per frame) ------
  // Per-pass GPU timestamps (bench and HUD). Off: compute stages share passes.
  const passTimers = options.passTimers ?? true;
  const timer = createCoreTimer(device, { enabled: passTimers });
  const frameBuf = new ArrayBuffer(FRAME_UNIFORM_BYTES);
  const frameF32 = new Float32Array(frameBuf);
  const frameU32 = new Uint32Array(frameBuf);
  const prevViewProj = new Float32Array(16);
  let hasPrev = false;
  let prevJitter = [0, 0];
  let prevMotion = defaultMotionState();
  let frameIndex = 0;
  let jitterSeq = haltonSequence(16);
  let shadowState = null;
  let shadowFlags = -1;
  let shadowLodScale = 0;
  let shadowWeather = null;

  function resetHistory() {
    hasPrev = false;
  }

  // A capped near-only level (forest.js nearCap) keeps its near form for
  // the nearest instances in view only: the next level's start is pulled in
  // so that no more than fit its slice are inside it. (Past the cap the
  // cull drops rows in whatever order its threads run: which were near
  // changed every frame, a flicker.)
  const cappedPx = (packed.cappedLevels ?? []).map((c) => c.px);
  const cappedRatio = (packed.cappedLevels ?? []).map((c) => new Float32Array(c.radius.length));
  function limitCappedLevels(mats, scale, on) {
    const planes = mats.frustumPlanes;
    const [ex, ey, ez] = mats.eyeCoast;
    (packed.cappedLevels ?? []).forEach((c, k) => {
      // In units of the instance's size: the level begins at 2 F scale / px.
      const ratio = cappedRatio[k];
      const reach = (2 * REFERENCE_FOCAL * scale) / c.px;
      let n = 0;
      for (let i = 0; i < c.radius.length; i++) {
        const x = c.at[i * 3], y = c.at[i * 3 + 1], z = c.at[i * 3 + 2], r = c.radius[i] * 1.5;
        if (Math.abs(x - ex) + Math.abs(z - ez) > 2 * (reach * c.size[i] + r)) continue;
        let inside = true;
        for (const p of planes) if (p[0] * x + p[1] * y + p[2] * z + p[3] < -r) { inside = false; break; }
        if (!inside) continue;
        const q = Math.max(0, Math.hypot(x - ex, y - ey, z - ez) - c.radius[i]) / Math.max(c.size[i], 1e-4);
        if (q < reach) ratio[n++] = q;
      }
      const keep = Math.floor(c.budget * 0.8);
      let px = c.px;
      if (on && n > keep) {
        const sorted = ratio.subarray(0, n).sort();
        px = Math.max(c.px, (2 * REFERENCE_FOCAL * scale) / Math.max(sorted[keep], 1e-3));
      }
      if (Math.abs(px - cappedPx[k]) > 1e-3 * px) {
        cappedPx[k] = px;
        device.queue.writeBuffer(tablesBuf, packed.levelTableOffset + c.next * 16, new Float32Array([px]));
      }
    });
  }

  function render({
    camera,
    lighting,
    motion = null,
    switches = DEFAULT_SWITCHES,
    debugMode = 0,
    lodScale = null,
    lodReferenceHeight = null,
    targetView = null,
    // Joined frame: called with this frame's encoder after shading, before
    // present, so the sea's depth seed rides in the core's submission.
    afterShade = null,
    // Length of the jitter sequence (16 by default; the joined frame asks for
    // more when it draws fewer pixels).
    jitterPhases = 16,
  }) {
    if (width === 0 || height === 0) throw new Error("CoreRenderer: call resize(w, h) before render()");
    const tCpu0 = performance.now();

    if (jitterSeq.length !== jitterPhases) jitterSeq = haltonSequence(jitterPhases);
    const jitterPx = switches.jitter ? jitterSeq[frameIndex % jitterPhases] : [0, 0];
    const mats = buildCameraMatrices(camera, width, height, jitterPx);
    if (!hasPrev) {
      prevViewProj.set(mats.viewProjUnjittered);
      prevJitter = mats.jitterNdc.slice();
    }

    const mCurr = motion ?? {
      ...defaultMotionState(),
      breezeStrength: lighting.breezeStrength,
      breezeDir: lighting.breezeDir,
      windOn: switches.wind ? 1 : 0,
    };
    const mPrev = hasPrev ? prevMotion : mCurr;

    const cullFlags =
      (switches.frustum ? 1 : 0) |
      (switches.lod ? 2 : 0) |
      (switches.occlusion && switches.visOccluders ? 4 : 0) |
      (switches.wind ? 8 : 0) |
      (switches.ditherSplit ? 16 : 0) |
      (switches.motion ? 32 : 0) |
      (switches.compactShade && canCompact ? 256 : 0) |
      (switches.tightPlants ? 128 : 0) |
      (switches.lensFade ? 512 : 0) |
      (switches.jitter && switches.ditherTurn !== false ? 64 : 0); // vis-dither: turn the Bayer threshold each frame

    const shadeFlags =
      (switches.sun ? 1 : 0) |
      (switches.skySH ? 2 : 0) |
      (switches.leafTrans ? 4 : 0) |
      (switches.fog ? 8 : 0) |
      (switches.shadowHook ? 16 : 0) |
      (switches.cutoutMip ? 262144 : 0) |
      (switches.herbSearch ? 524288 : 0) |
      (switches.herbCache ? 65536 : 0) |
      (switches.leafLight ? 536870912 : 0) | // (bit 29: 26 is the wood light)
      (packed.textures.shootData && switches.shootData !== false ? 268435456 : 0) |
      surfaceShadeFlags(switches);

    const effectiveLodScale = lodScale ?? screenScale(lodReferenceHeight ?? height, CAMERA_FOV_DEG);
    limitCappedLevels(mats, effectiveLodScale, switches.capNear !== false);

    // Pack FrameUniforms (exact byte match to common.wgsl).
    frameF32.set(mats.viewProj, 0);
    frameF32.set(mats.viewProjUnjittered, 16);
    frameF32.set(prevViewProj, 32);
    frameF32.set(mats.invViewProjUnjittered, 48);
    const casterFlags = cullFlags & (2 | 8);
    const force = casterFlags !== shadowFlags || effectiveLodScale !== shadowLodScale || camera.weather !== shadowWeather;
    shadowState = shadowCache.update(camera, lighting.sunWorld, switches.shadowHook, force);
    const { draw, front, previous, blend, anchor } = shadowState;
    if (front) {
      frameF32.set(front.matrix, 64);
      if (previous) {
        frameF32.set(previous.matrix, 284);
        frameF32.set([previous.x, 0, previous.z], 300);
      }
      frameF32[303] = blend;
    }
    for (let i = 0; i < 6; i++) frameF32.set(mats.frustumPlanes[i], 80 + i * 4);
    for (let i = 0; i < 9; i++) {
      const c = lighting.skySH[i];
      frameF32[104 + i * 4 + 0] = c[0];
      frameF32[104 + i * 4 + 1] = c[1];
      frameF32[104 + i * 4 + 2] = c[2];
      frameF32[104 + i * 4 + 3] = 0;
    }
    frameF32.set([mats.eyeCoast[0], mats.eyeCoast[1], mats.eyeCoast[2], effectiveLodScale], 140);
    frameF32.set([width, height, 1 / width, 1 / height], 144);
    frameF32.set([hizW, hizH, hizMips - 1, CAMERA_NEAR], 148);
    frameF32.set([mats.jitterNdc[0], mats.jitterNdc[1], prevJitter[0], prevJitter[1]], 152);
    frameF32.set([lighting.sunWorld[0], lighting.sunWorld[1], lighting.sunWorld[2], lighting.fogDensity], 156);
    frameF32.set([lighting.sunColor[0], lighting.sunColor[1], lighting.sunColor[2], lighting.night], 160);
    frameF32.set([lighting.canopyLight[0], lighting.canopyLight[1], lighting.canopyLight[2], lighting.toneAdapt], 164);
    if (lighting.filmEnv && lighting.filmEnv !== filmEnvShown) {
      filmEnvShown = lighting.filmEnv;
      device.queue.writeTexture({ texture: filmEnvTex }, filmEnvShown, { bytesPerRow: 64 * 8 }, [64, 32]);
    }
    frameF32.set([lighting.hazeToward[0], lighting.hazeToward[1], lighting.hazeToward[2], lighting.rainWetness], 168);
    frameF32.set([lighting.hazeAway[0], lighting.hazeAway[1], lighting.hazeAway[2], lighting.rainFilm], 172);
    frameF32.set([lighting.skyZenith[0], lighting.skyZenith[1], lighting.skyZenith[2], switches.shadowHook ? 1 : 0], 176);
    frameF32.set([lighting.skyHorizon[0], lighting.skyHorizon[1], lighting.skyHorizon[2], REFERENCE_FOCAL], 180);
    frameF32.set([front?.x ?? anchor.x, 0, front?.z ?? anchor.z, front?.layer ?? 0], 184);
    frameU32[188] = cullFlags;
    frameU32[189] = shadeFlags;
    frameU32[190] = debugMode >>> 0;
    frameU32[191] = frameIndex >>> 0;
    frameU32[192] = packed.terrain.chunkCount;
    frameU32[193] = packed.rockInstCount;
    frameU32[194] = packed.plantChunkCount;
    frameU32[195] = drawSlotCount;
    writeMotionState(frameF32, 196, mCurr);
    writeMotionState(frameF32, 240, mPrev);
    frameF32.set(surfaces.groundRect, 304);
    frameF32.set(lighting.swell ?? packed.swell ?? [0.06, 0.7, 0, 0.28], 308);
    frameF32.set(surfaces.terrainRect, 312);
    frameF32.set(lighting.bounce ?? [0, 0, 0, 0], 316); // bounced light (src/core/bounce.js)
    // The gifts' light (src/joined/magic-light.js): zeros while every gift sleeps.
    if (lighting.magic) frameF32.set(lighting.magic, 320);
    else if (frameF32[320] !== 0) frameF32.fill(0, 320, 320 + MAGIC_LIGHT_FLOATS);
    frameF32.set(lighting.lightScale ?? [1, 1, 0, 0], 412);

    device.queue.writeBuffer(frameUniformBuf, 0, frameBuf);
    const drawCover = Boolean(cover && switches.nearGround && switches.visMain);
    if (drawCover) cover.update(mats.eyeCoast, camera.cat, height);
    const drawProps = Boolean(props && switches.landmarks);
    if (drawProps) props.cull(mats.frustumPlanes);

    // Save history for next frame's analytical motion vectors.
    prevViewProj.set(mats.viewProjUnjittered);
    prevJitter = mats.jitterNdc.slice();
    prevMotion = {
      ...mCurr,
      breezeDir: mCurr.breezeDir.slice(),
      catPush: mCurr.catPush.slice(),
      pushBounds: mCurr.pushBounds.slice(),
      catTrail: mCurr.catTrail.map((t) => t.slice()),
      wakeSource: mCurr.wakeSource.slice(),
      wakeFront: mCurr.wakeFront.slice(),
      wakeWave: mCurr.wakeWave.slice(),
      wakeEcho: mCurr.wakeEcho.slice(),
    };
    hasPrev = true;
    frameIndex++;

    // ---- Encode GPU command buffer (minimal CPU work) ----------------------
    const encoder = device.createCommandEncoder({ label: "core-frame" });
    timer.beginFrame();
    // With pass timers each stage is its own compute pass so it can carry
    // timestamps; without them consecutive compute stages share one pass
    // (fewer encoders and barriers) and nothing is timed.
    let openCompute = null;
    const computePass = (name) => {
      if (passTimers) {
        endCompute();
        openCompute = encoder.beginComputePass({ label: name, timestampWrites: timer.writes(name) });
        return openCompute;
      }
      openCompute ??= encoder.beginComputePass({ label: "core-compute" });
      return openCompute;
    };
    const endCompute = () => {
      openCompute?.end();
      openCompute = null;
    };

    if (draw) {
      if (draw.first) {
        shadowFlags = casterFlags;
        shadowLodScale = effectiveLodScale;
        shadowWeather = camera.weather;
        // Snapshot the entire eye and wind state once for all slices.
        const sunFrame = frameF32.slice();
        sunFrame.set(draw.map.matrix, 0);
        const planes = extractReverseZFrustumPlanes(draw.map.matrix);
        for (let i = 0; i < 6; i++) sunFrame.set(planes[i], 80 + i * 4);
        device.queue.writeBuffer(shadowFrameBuf, 0, sunFrame);
        encoder.clearBuffer(shadowCountsBuf);
        const cull = computePass("shadowCull");
        cull.setPipeline(shadowCull.pipeline);
        cull.setBindGroup(0, shadowCull.group);
        cull.dispatchWorkgroups(Math.ceil((packed.terrain.chunkCount + packed.totalInstCount) / 64));
        cull.setPipeline(shadowSplit.pipeline);
        cull.setBindGroup(0, shadowSplit.group);
        cull.dispatchWorkgroups(Math.ceil(drawSlotCount / 64));
        endCompute();
      }
      const pass = encoder.beginRenderPass({
        label: "shadowDepth", timestampWrites: timer.writes("shadowDepth"),
        colorAttachments: [],
        depthStencilAttachment: {
          view: shadowLayers[draw.map.layer],
          depthLoadOp: draw.first ? "clear" : "load", depthClearValue: 1, depthStoreOp: "store",
        },
      });
      drawShadows[draw.bundle](pass);
      // The landmarks into each fresh map, once.
      if (draw.first && props && switches.landmarks) props.drawShadow(pass);
      pass.end();
    }

    // 1. Reset indirect args & counters.
    {
      const pass = computePass("reset");
      pass.setPipeline(resetPipeline);
      pass.setBindGroup(0, resetBG);
      pass.dispatchWorkgroups(Math.max(1, Math.ceil(drawSlotCount / 64)));
    }

    // 1b. Place the near-ground carpet round the cat.
    if (drawCover) cover.place(computePass("coverPlace"));

    // 2. Cull Phase 1 occluders (terrain chunks + rocks).
    {
      const pass = computePass("cullOccluders");
      pass.setPipeline(cullOccludersPipeline);
      pass.setBindGroup(0, cullOccludersBG);
      pass.dispatchWorkgroups(Math.max(1, Math.ceil((packed.terrain.chunkCount + packed.rockInstCount) / 64)));
    }

    // 3. Phase 1 Visibility Pass (terrain + opaque rocks -> depth32float + r32uint).
    if (switches.visOccluders) {
      endCompute();
      const pass = encoder.beginRenderPass({
        label: "visOccluders",
        timestampWrites: timer.writes("visOccluders"),
        colorAttachments: [
          { view: visView, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 0] },
          { view: baryView, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 0] },
        ],
        depthStencilAttachment: { view: depthView, depthLoadOp: "clear", depthClearValue: 0.0, depthStoreOp: "store" },
      });
      drawOccluders(pass);
      // The landmarks hide what stands behind them (Hi-Z).
      if (drawProps) props.draw(pass);
      pass.end();
    }

    // 4. Build conservative Reverse-Z Hi-Z depth pyramid.
    if (switches.occlusion && switches.visOccluders) {
      const pass = computePass("hiz");
      pass.setPipeline(hizDepthPipeline);
      pass.setBindGroup(0, hizDepthBG);
      pass.dispatchWorkgroups(Math.ceil(hizW / 8), Math.ceil(hizH / 8));
      pass.setPipeline(hizMipPipeline);
      for (let m = 1; m < hizMips; m++) {
        const mw = Math.max(1, hizW >> m);
        const mh = Math.max(1, hizH >> m);
        pass.setBindGroup(0, hizMipBGs[m - 1]);
        pass.dispatchWorkgroups(Math.ceil(mw / 8), Math.ceil(mh / 8));
      }
    }

    // 5. Phase 2a: Chunk-level frustum + Hi-Z cull -> indirect WorkBlock dispatch.
    if (packed.plantChunkCount > 0) {
      const pass = computePass("cullChunks");
      pass.setPipeline(cullChunksPipeline);
      pass.setBindGroup(0, cullChunksBG);
      pass.dispatchWorkgroups(Math.ceil(packed.plantChunkCount / 64));

      // 6. Phase 2b: Per-instance frustum + LOD + Hi-Z + opaque/dither emit.
      const pass2 = computePass("cullInstances");
      pass2.setPipeline(cullInstancesPipeline);
      pass2.setBindGroup(0, cullInstancesBG);
      pass2.dispatchWorkgroupsIndirect(chunkDispatchBuf, 0);

    }

    // 7. Phase 2 Visibility Pass (opaque single/double, cutout shrubs, dither bins).
    if (switches.visMain) {
      const loadOp = switches.visOccluders ? "load" : "clear";
      endCompute();
      const pass = encoder.beginRenderPass({
        label: "visMain",
        timestampWrites: timer.writes("visMain"),
        colorAttachments: [
          { view: visView, loadOp, storeOp: "store", clearValue: [0, 0, 0, 0] },
          { view: baryView, loadOp, storeOp: "store", clearValue: [0, 0, 0, 0] },
        ],
        depthStencilAttachment: { view: depthView, depthLoadOp: loadOp, depthClearValue: 0.0, depthStoreOp: "store" },
      });
      drawMain(pass);
      if (drawProps && !switches.visOccluders) props.draw(pass);
      // The carpet after the opaque plants: it discards in its rim.
      if (drawCover) cover.draw(pass);
      pass.end();
    } else if (!switches.visOccluders) {
      // Ensure visTex and depthTex are cleared when both vis passes are disabled.
      endCompute();
      const pass = encoder.beginRenderPass({
        label: "visClearOnly",
        colorAttachments: [
          { view: visView, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 0] },
          { view: baryView, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 0] },
        ],
        depthStencilAttachment: { view: depthView, depthLoadOp: "clear", depthClearValue: 0.0, depthStoreOp: "store" },
      });
      pass.end();
    }

    // Snap to whole metres using the exact f32 eye read by herb_origin.
    if (switches.herbCache && switches.classify && switches.shade && switches.shadeTerrain &&
        switches.groundSurface !== false && switches.groundMicro !== false) {
      const x = Math.floor(frameF32[140]), z = Math.floor(frameF32[142]);
      if (x !== herbX || z !== herbZ || switches.herbSearch !== herbSearch) {
        const pass = computePass("herbCache");
        pass.setPipeline(herbPipeline);
        pass.setBindGroup(0, herbGroup);
        pass.dispatchWorkgroups(herbSide / 8, herbSide / 8);
        herbSearch = switches.herbSearch;
        herbX = x;
        herbZ = z;
      }
    }

    // 8. Classify 8x8 screen tiles and build material worklists.
    if (switches.classify) {
      const pass = computePass("classifyTiles");
      pass.setPipeline(classifyTilesPipeline);
      pass.setBindGroup(0, classifyTilesBG);
      pass.dispatchWorkgroups(tilesX, tilesY);
    }

    // 9. Split-material deferred compute shading (each pixel shaded ONCE).
    if (switches.classify && switches.shade) {
      const matsToRun = [
        ["shadeSky", switches.shadeSky, shadeSkyPipeline, shadeSkyBG, 0],
        ["shadeTerrain", switches.shadeTerrain, shadeTerrainPipeline, switches.groundAniso === false ? shadeTerrainPlainBG : shadeTerrainBG, 1],
        ["shadeRock", switches.shadeRock, shadeRockPipeline, shadeRockBG, 2],
        ["shadeBark", switches.shadeBark, shadeBarkPipeline, shadeBarkBG, 3],
        ["shadeFoliage", switches.shadeFoliage, shadeFoliagePipeline, shadeFoliageBG, 4],
      ];
      if (drawCover && switches.shadeFoliage) {
        // A clump's pixels are MAT_COVER (5).
        cover.shade(computePass("shadeCover"), shadeCoverBG, shadeDispatchBuf, 5 * 12);
      }
      if (drawProps) props.shade(computePass("shadeProps"), shadePropsBG, shadeDispatchBuf, 6 * 12);
      for (const [name, enabled, pipe, bg, matIdx] of matsToRun) {
        if (!enabled) continue;
        const pass = computePass(name);
        pass.setPipeline(pipe);
        pass.setBindGroup(0, bg);
        pass.dispatchWorkgroupsIndirect(shadeDispatchBuf, matIdx * 12);
      }
    }

    // The far islands, forward over the sky's empty depth (islands.js).
    if (islands && switches.farIslands) {
      endCompute();
      const refHeight = lodReferenceHeight ?? height;
      islands.update({ cover: lighting.cover ?? 0, rain: lighting.rain ?? 0, pixelAngle: (2 * Math.tan((CAMERA_FOV_DEG * Math.PI) / 360)) / refHeight });
      islands.draw(encoder, { hdrView, motionView, depthView, timestampWrites: timer.writes("islands") });
    }

    if (afterShade) {
      endCompute();
      afterShade(encoder);
    }

    // 10. Present / Tonemap to canvas swapchain (or provided targetView).
    if (switches.present && targetView) {
      endCompute();
      const pass = encoder.beginRenderPass({
        label: "present",
        timestampWrites: timer.writes("present"),
        colorAttachments: [{ view: targetView, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 1] }],
      });
      pass.setPipeline(presentPipeline);
      pass.setBindGroup(0, presentBG);
      pass.draw(3);
      pass.end();
    }

    endCompute();
    timer.resolve(encoder);
    device.queue.submit([encoder.finish()]);
    timer.submitted();
    timer.recordCpu(performance.now() - tCpu0);
    return { jitterPx, jitterNdc: mats.jitterNdc, viewProjUnjittered: mats.viewProjUnjittered };
  }

  // On-demand GPU stats & tile dispatch readback (never called inside hot loop).
  let statsPending = false;
  async function readStats() {
    if (statsPending) await device.queue.onSubmittedWorkDone();
    statsPending = true;
    try {
      const enc = device.createCommandEncoder({ label: "read-stats" });
      enc.copyBufferToBuffer(statsBuf, 0, statsReadBuf, 0, 96);
      enc.copyBufferToBuffer(shadeDispatchBuf, 0, statsReadBuf, 96, 60);
      const state = shadowState;
      const bytes = drawSlotCount * 16;
      enc.copyBufferToBuffer(shadowDrawBuf, 0, statsReadBuf, 160, bytes);
      if (state?.draw) enc.copyBufferToBuffer(shadowDrawBuf, state.draw.bundle * bytes, statsReadBuf, 160 + bytes, bytes);
      device.queue.submit([enc.finish()]);
      await statsReadBuf.mapAsync(globalThis.GPUMapMode?.READ ?? MAP_READ);
      const u = new Uint32Array(statsReadBuf.getMappedRange()).slice();
      statsReadBuf.unmap();
      const s = u.subarray(0, 24);
      const d = u.subarray(24, 39);
      const terrainVisTris = s[15];
      function shadowTotals(start) {
        let rows = 0, triangles = 0;
        for (const slot of packed.drawSlots) {
          const vertices = u[start + slot.drawIdx * 4];
          triangles += vertices / 3;
          if (slot.kind !== "terrain") rows += vertices / slot.vertexCount;
        }
        return { rows, triangles };
      }
      return {
        total: {
          chunks: packed.plantChunkCount,
          terrainChunks: packed.terrain.chunkCount,
          terrainTriangles: packed.counts.terrainTriangles,
          instances: packed.counts.totalInstances,
          rockInstances: packed.counts.rockInstances,
          plantInstances: packed.counts.plantInstances,
          trianglesLod0: packed.counts.totalLod0Triangles,
          trianglesWithTerrain: packed.counts.totalSceneLod0Triangles,
        },
        shadow: {
          ...(state?.draw ? shadowTotals(40 + drawSlotCount * 4) : { rows: 0, triangles: 0 }),
          slice: state?.draw?.bundle ?? null,
          refresh: shadowTotals(40),
          layer: state?.front?.layer ?? null,
          blend: state?.blend ?? 0,
        },
        afterFrustum: {
          chunks: s[0],
          terrainChunks: s[14],
          terrainTriangles: terrainVisTris,
          instances: s[2] + s[18],
          chunkHiZCulledInstances: s[18],
          evaluatedInstances: s[2],
          trianglesLod0: s[8],
        },
        afterLod: {
          instances: s[3],
          triangles: s[9],
        },
        afterOcclusion: {
          chunks: s[1],
          instances: s[4],
          triangles: s[10],
          trianglesWithTerrain: s[10] + terrainVisTris,
        },
        bins: {
          opaqueInstances: s[5],
          ditherInstances: s[6],
          cutoutInstances: s[7],
          opaqueTriangles: s[11],
          ditherTriangles: s[12],
          cutoutTriangles: s[13],
          rockVisibleInstances: s[16],
          rockVisibleTriangles: s[17],
          terrainVisibleTriangles: terrainVisTris,
          ditherSharePct: s[4] > 0 ? Math.round((s[6] / s[4]) * 1000) / 10 : 0,
        },
        tiles: {
          totalScreenTiles: tilesX * tilesY,
          sky: d[0],
          terrain: s[19] || d[3],
          rock: d[6],
          bark: s[21] || d[9],
          foliage: s[22] || d[12],
          totalDispatched: d[0] + d[3] + d[6] + d[9] + d[12],
        },
      };
    } finally {
      statsPending = false;
    }
  }

  function memoryReport() {
    const all = [...memEntries, ...dynamicMemEntries];
    const totalBytes = all.reduce((a, e) => a + e.bytes, 0);
    const staticBytes = memEntries.reduce((a, e) => a + e.bytes, 0);
    const targetBytes = dynamicMemEntries.reduce((a, e) => a + e.bytes, 0);
    return { entries: all, staticBytes, targetBytes, totalBytes };
  }

  async function sync() {
    await timer.flush();
  }

  function dispose() {
    timer.dispose();
    cover?.dispose();
    props?.dispose();
    islands?.dispose();
    surfaces.dispose();
    bounce.destroy();
    destroyTargets();
    for (const b of ownedBuffers) b.destroy();
    for (const t of ownedTextures) t.destroy();
    ownedBuffers.length = 0;
    ownedTextures.length = 0;
  }

  return {
    resize,
    render,
    readStats,
    requestShadowRefresh: shadowCache.requestRefresh,
    resetHistory,
    memoryReport,
    sync,
    timer,
    get surfaces() { return surfaces; },
    get bounce() { return bounce; },
    get cover() { return cover; },
    get props() { return props; },
    get width() { return width; },
    get height() { return height; },
    get hizSize() { return [hizW, hizH, hizMips]; },
    get buffers() {
      return {
        drawIndirectBuf,
        shadowRowsBuf,
        shadowDrawBuf,
        visibleBuf,
        workBlocksBuf,
        chunkDispatchBuf,
        shadeDispatchBuf,
        statsBuf,
        frameUniforms: frameUniformBuf, // actors: the joined frame's actor pass reads the core's frame
        cover: cover?.buffers ?? null,
      };
    },
    get textures() {
      return { depthTex, visTex, baryTex, hizTex, hdrTex, motionTex, shadowTex };
    },
    // Which sun layer shading reads now (null: none yet), and the blend.
    get shadowInfo() {
      return { layer: shadowState?.front?.layer ?? null, blend: shadowState?.blend ?? 0, drawing: shadowState?.draw ? shadowState.draw.bundle : null };
    },
    dispose,
  };
}
