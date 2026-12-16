// GPU-driven visibility-buffer renderer for Skycope's island core.
// Runs identically in browser (canvas swapchain) and headless Node (vgpu/node).
import { REFERENCE_FOCAL, screenScale } from "../instance-lod.js";
import { buildCameraMatrices, HALTON_16, CAMERA_FOV_DEG, CAMERA_NEAR } from "./cameras.js";
import { createCoreTimer } from "./timer.js";

const BUF = { MAP_READ: 1, COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128, INDIRECT: 256, QUERY_RESOLVE: 512 };
const TEX = { COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16 };
const STAGE = { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
const MAP_READ = 1;

// FrameUniforms layout: 284 x 4 bytes = 1136 bytes (exact match to common.wgsl).
export const FRAME_UNIFORM_FLOATS = 284;
export const FRAME_UNIFORM_BYTES = FRAME_UNIFORM_FLOATS * 4;

export const DEFAULT_SWITCHES = Object.freeze({
  frustum: true,
  lod: true,
  occlusion: true,
  wind: true,
  ditherSplit: true,
  visOccluders: true,
  visMain: true,
  classify: true,
  shade: true,
  shadeSky: true,
  shadeTerrain: true,
  shadeRock: true,
  shadeBark: true,
  shadeFoliage: true,
  sun: true,
  skySH: true,
  leafTrans: true,
  fog: true,
  shadowHook: false,
  motion: true,
  jitter: false,
  present: true,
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

// Deformed-vertex capacity: the heaviest view (seaback) needs about 0.6 M.
export const CACHE_VERT_CAPACITY = 1_500_000;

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
  const binUniformBuf = makeBuffer(
    "drawBinUniforms", binUniformData.byteLength, U.UNIFORM, binUniformData,
    `${drawSlotCount} dynamic uniform slots x 256 B`,
  );

  // ---- Per-frame GPU-written buffers (zero CPU uploads except frameUniforms)
  const frameUniformBuf = makeBuffer(
    "frameUniforms", FRAME_UNIFORM_BYTES, U.UNIFORM, null,
    "Per-frame camera, SH, windCurr/Prev, switches (1136 B)",
  );
  const drawIndirectBuf = makeBuffer(
    "drawIndirect", drawSlotCount * 16, U.STORAGE | U.INDIRECT | U.COPY_SRC, null,
    `${drawSlotCount} indirect draw structs x 16 B`,
  );
  const visibleBuf = makeBuffer(
    "visibleInstances", Math.max(1, packed.totalSliceCap) * 12, U.STORAGE | U.COPY_SRC, null,
    `${packed.totalSliceCap} double-ended opaque/dither slice slots x 12 B`,
  );
  // Deform cache: every unique vertex of every visible plant row, deformed
  // once per frame (now and last frame). Rows past capacity fall back to
  // deforming where they are drawn and shaded.
  const cacheVertCapacity = options.cacheVertCapacity ?? CACHE_VERT_CAPACITY;
  const cacheRowCapacity = Math.max(64, packed.totalSliceCap);
  const deformStateBuf = makeBuffer(
    "deformState", 32, U.STORAGE | U.INDIRECT | U.COPY_SRC,
    new Uint32Array([0, 1, 1, 0, 0, 0, cacheVertCapacity, cacheRowCapacity]),
    "deform dispatch args, vertex and row cursors, capacities",
  );
  const cacheRowsBuf = makeBuffer(
    "cacheRows", cacheRowCapacity * 8, U.STORAGE, null,
    `${cacheRowCapacity} visible rows x 8 B (slot, cache base)`,
  );
  const vertexCacheBuf = makeBuffer(
    "vertexCache", cacheVertCapacity * 32, U.STORAGE, null,
    `${cacheVertCapacity} deformed vertices x 32 B (now xyz+flip, last frame xyz)`,
  );
  const workBlocksBuf = makeBuffer(
    "workBlocks", Math.max(1, packed.maxWorkBlocks) * 8, U.STORAGE | U.COPY_SRC, null,
    `${packed.maxWorkBlocks} 64-instance compute blocks x 8 B`,
  );
  const chunkDispatchBuf = makeBuffer(
    "chunkDispatchArgs", 16, U.STORAGE | U.INDIRECT | U.COPY_SRC, null,
    "Indirect dispatch args for cull_instances",
  );
  const shadeDispatchBuf = makeBuffer(
    "shadeDispatchArgs", 64, U.STORAGE | U.INDIRECT | U.COPY_SRC, null,
    "5 x 12 B indirect dispatch args for split material shaders",
  );
  const statsBuf = makeBuffer(
    "cullStats", 96, U.STORAGE | U.COPY_SRC, null,
    "24 atomic u32 culling & triangle counters",
  );
  const statsReadBuf = makeBuffer(
    "cullStatsReadback", 96 + 64, U.MAP_READ, null,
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

  // 1x1 depth shadow placeholder cleared to 1.0 so the shadow hook binding is
  // always valid and ready to swap for a real 2048x2048 sun shadow map.
  const dummyShadowTex = device.createTexture({
    label: "shadowHookDefault",
    size: [1, 1],
    format: "depth32float",
    usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING,
  });
  ownedTextures.push(dummyShadowTex);
  const dummyShadowView = dummyShadowTex.createView();
  {
    const enc = device.createCommandEncoder({ label: "init-shadow-placeholder" });
    const pass = enc.beginRenderPass({
      colorAttachments: [],
      depthStencilAttachment: {
        view: dummyShadowView,
        depthLoadOp: "clear",
        depthClearValue: 1.0,
        depthStoreOp: "store",
      },
    });
    pass.end();
    device.queue.submit([enc.finish()]);
  }

  // Samplers.
  const leafSampler = device.createSampler({
    minFilter: "linear", magFilter: "linear", mipmapFilter: "linear",
    addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge", lodMaxClamp: 6,
  });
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
  const deformPipeline = device.createComputePipeline({
    label: "core-deform",
    layout: "auto",
    compute: { module: mod("deform", shaders.deform), entryPoint: "cs_deform" },
  });
  const classifyTilesPipeline = device.createComputePipeline({
    label: "core-classify-tiles",
    layout: "auto",
    compute: { module: mod("classify-tiles", shaders.classifyTiles), entryPoint: "cs_classify_tiles" },
  });
  const shadeSkyPipeline = device.createComputePipeline({
    label: "core-shade-sky",
    layout: "auto",
    compute: { module: mod("shade-sky", shaders.shadeSky), entryPoint: "cs_shade_sky" },
  });
  const shadeTerrainPipeline = device.createComputePipeline({
    label: "core-shade-terrain",
    layout: "auto",
    compute: { module: mod("shade-terrain", shaders.shadeTerrain), entryPoint: "cs_shade_terrain" },
  });
  const shadeRockPipeline = device.createComputePipeline({
    label: "core-shade-rock",
    layout: "auto",
    compute: { module: mod("shade-rock", shaders.shadeRock), entryPoint: "cs_shade_rock" },
  });
  const shadeBarkPipeline = device.createComputePipeline({
    label: "core-shade-bark",
    layout: "auto",
    compute: { module: mod("shade-bark", shaders.shadeBark), entryPoint: "cs_shade_bark" },
  });
  const shadeFoliagePipeline = device.createComputePipeline({
    label: "core-shade-foliage",
    layout: "auto",
    compute: { module: mod("shade-foliage", shaders.shadeFoliage), entryPoint: "cs_shade_foliage" },
  });

  // Explicit bind group layouts for visibility render pipelines so RenderBundles
  // share bind group 0 and dynamic bind group 1 across opaque/dither/terrain.
  const V = (globalThis.GPUShaderStage ?? STAGE).VERTEX;
  const F = (globalThis.GPUShaderStage ?? STAGE).FRAGMENT;
  const binBGL = device.createBindGroupLayout({
    label: "core-bin-bgl",
    entries: [{ binding: 0, visibility: V, buffer: { type: "uniform", hasDynamicOffset: true } }],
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
      { binding: 4, visibility: V, buffer: { type: "read-only-storage" } },
      { binding: 6, visibility: V, buffer: { type: "read-only-storage" } },
      { binding: 7, visibility: V, buffer: { type: "read-only-storage" } },
    ],
  });
  const visCutoutBGL = device.createBindGroupLayout({
    label: "core-vis-cutout-bgl",
    entries: [
      { binding: 0, visibility: V, buffer: { type: "uniform" } },
      { binding: 1, visibility: V, buffer: { type: "read-only-storage" } },
      { binding: 2, visibility: V, buffer: { type: "read-only-storage" } },
      { binding: 3, visibility: V, buffer: { type: "uniform" } },
      { binding: 4, visibility: V, buffer: { type: "read-only-storage" } },
      { binding: 6, visibility: V, buffer: { type: "read-only-storage" } },
      { binding: 7, visibility: V, buffer: { type: "read-only-storage" } },
      { binding: 8, visibility: F, texture: {} },
      { binding: 9, visibility: F, sampler: {} },
    ],
  });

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
    fragment: { module: visTerrainMod, entryPoint: "fs_terrain", targets: [{ format: "r32uint" }] },
    primitive: { topology: "triangle-list", frontFace: "cw", cullMode: "back" },
    depthStencil,
  });
  const visOpaqueCullPipeline = device.createRenderPipeline({
    label: "core-vis-opaque-cull",
    layout: device.createPipelineLayout({ bindGroupLayouts: [visPlantBGL, binBGL] }),
    vertex: { module: visOpaqueMod, entryPoint: "vs_opaque" },
    fragment: { module: visOpaqueMod, entryPoint: "fs_opaque", targets: [{ format: "r32uint" }] },
    primitive: { topology: "triangle-list", frontFace: "cw", cullMode: "back" },
    depthStencil,
  });
  const visOpaqueDoublePipeline = device.createRenderPipeline({
    label: "core-vis-opaque-double",
    layout: device.createPipelineLayout({ bindGroupLayouts: [visPlantBGL, binBGL] }),
    vertex: { module: visOpaqueMod, entryPoint: "vs_opaque" },
    fragment: { module: visOpaqueMod, entryPoint: "fs_opaque", targets: [{ format: "r32uint" }] },
    primitive: { topology: "triangle-list", frontFace: "cw", cullMode: "none" },
    depthStencil,
  });
  const visDitherCullPipeline = device.createRenderPipeline({
    label: "core-vis-dither-cull",
    layout: device.createPipelineLayout({ bindGroupLayouts: [visPlantBGL, binBGL] }),
    vertex: { module: visDitherMod, entryPoint: "vs_dither" },
    fragment: { module: visDitherMod, entryPoint: "fs_dither", targets: [{ format: "r32uint" }] },
    primitive: { topology: "triangle-list", frontFace: "cw", cullMode: "back" },
    depthStencil,
  });
  const visDitherDoublePipeline = device.createRenderPipeline({
    label: "core-vis-dither-double",
    layout: device.createPipelineLayout({ bindGroupLayouts: [visPlantBGL, binBGL] }),
    vertex: { module: visDitherMod, entryPoint: "vs_dither" },
    fragment: { module: visDitherMod, entryPoint: "fs_dither", targets: [{ format: "r32uint" }] },
    primitive: { topology: "triangle-list", frontFace: "cw", cullMode: "none" },
    depthStencil,
  });
  const visCutoutPipeline = device.createRenderPipeline({
    label: "core-vis-cutout",
    layout: device.createPipelineLayout({ bindGroupLayouts: [visCutoutBGL, binBGL] }),
    vertex: { module: visCutoutMod, entryPoint: "vs_cutout" },
    fragment: { module: visCutoutMod, entryPoint: "fs_cutout", targets: [{ format: "r32uint" }] },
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
      { binding: 6, resource: { buffer: deformStateBuf } },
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
    entries: [{ binding: 0, resource: { buffer: binUniformBuf, size: 32 } }],
  });
  const visTerrainBG = device.createBindGroup({
    layout: visTerrainBGL,
    entries: [
      { binding: 0, resource: { buffer: frameUniformBuf } },
      { binding: 1, resource: { buffer: terrainVerticesBuf } },
      { binding: 2, resource: { buffer: terrainIndicesBuf } },
    ],
  });
  const visPlantBG = device.createBindGroup({
    layout: visPlantBGL,
    entries: [
      { binding: 0, resource: { buffer: frameUniformBuf } },
      { binding: 1, resource: { buffer: meshVerticesBuf } },
      { binding: 2, resource: { buffer: meshIndicesBuf } },
      { binding: 3, resource: { buffer: tablesBuf } },
      { binding: 4, resource: { buffer: vertexCacheBuf } },
      { binding: 6, resource: { buffer: instanceDataBuf } },
      { binding: 7, resource: { buffer: visibleBuf } },
    ],
  });
  const visCutoutBG = device.createBindGroup({
    layout: visCutoutBGL,
    entries: [
      { binding: 0, resource: { buffer: frameUniformBuf } },
      { binding: 1, resource: { buffer: meshVerticesBuf } },
      { binding: 2, resource: { buffer: meshIndicesBuf } },
      { binding: 3, resource: { buffer: tablesBuf } },
      { binding: 4, resource: { buffer: vertexCacheBuf } },
      { binding: 6, resource: { buffer: instanceDataBuf } },
      { binding: 7, resource: { buffer: visibleBuf } },
      { binding: 8, resource: leafView },
      { binding: 9, resource: leafSampler },
    ],
  });

  const deformBG = device.createBindGroup({
    layout: deformPipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: frameUniformBuf } },
      { binding: 1, resource: { buffer: tablesBuf } },
      { binding: 2, resource: { buffer: meshVerticesBuf } },
      { binding: 3, resource: { buffer: instanceDataBuf } },
      { binding: 4, resource: { buffer: visibleBuf } },
      { binding: 5, resource: { buffer: cacheRowsBuf } },
      { binding: 6, resource: { buffer: deformStateBuf } },
      { binding: 7, resource: { buffer: vertexCacheBuf } },
    ],
  });

  // ---- Pre-recorded GPURenderBundles (recorded ONCE -> ~0 ms CPU/frame!) ---
  function recordRange(enc, [start, count]) {
    for (let i = 0; i < count; i++) {
      const slot = start + i;
      enc.setBindGroup(1, binBG, [slot * 256]);
      enc.drawIndirect(drawIndirectBuf, slot * 16);
    }
  }

  const bundleDesc = { colorFormats: ["r32uint"], depthStencilFormat: "depth32float", sampleCount: 1 };
  const encOcc = device.createRenderBundleEncoder({ ...bundleDesc, label: "core-bundle-occluders" });
  encOcc.setPipeline(visTerrainPipeline);
  encOcc.setBindGroup(0, visTerrainBG);
  recordRange(encOcc, packed.drawRanges.terrain);
  encOcc.setPipeline(visOpaqueCullPipeline);
  encOcc.setBindGroup(0, visPlantBG);
  recordRange(encOcc, packed.drawRanges.rockOpaque);
  const bundleOccluders = encOcc.finish();

  const encMain = device.createRenderBundleEncoder({ ...bundleDesc, label: "core-bundle-main" });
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
  if (options.emptyDraws) {
    const emptyArgs = makeBuffer("emptyArgs", 16, U.INDIRECT, new Uint32Array([0, 0, 0, 0]));
    encMain.setPipeline(visOpaqueCullPipeline);
    encMain.setBindGroup(0, visPlantBG);
    for (let i = 0; i < options.emptyDraws; i++) {
      encMain.setBindGroup(1, binBG, [0]);
      encMain.drawIndirect(emptyArgs, 0);
    }
  }
  const bundleMain = encMain.finish();

  // ---- Resolution-dependent targets & bind groups --------------------------
  let width = 0, height = 0;
  let hizW = 0, hizH = 0, hizMips = 0;
  let tilesX = 0, tilesY = 0;
  let depthTex = null, depthView = null;
  let visTex = null, visView = null;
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
  let shadeRockBG = null;
  let shadeBarkBG = null;
  let shadeFoliageBG = null;
  let presentBG = null;

  function destroyTargets() {
    depthTex?.destroy();
    visTex?.destroy();
    hizTex?.destroy();
    hdrTex?.destroy();
    motionTex?.destroy();
    tileListsBuf?.destroy();
    depthTex = visTex = hizTex = hdrTex = motionTex = tileListsBuf = null;
    dynamicMemEntries = [];
  }

  function resize(w, h) {
    w = Math.max(2, Math.floor(w));
    h = Math.max(2, Math.floor(h));
    if (w === width && h === height) return;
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
      usage: T.STORAGE_BINDING | T.TEXTURE_BINDING | T.COPY_SRC,
    });
    hdrView = hdrTex.createView();

    motionTex = device.createTexture({
      label: "core-motion", size: [width, height], format: "rgba16float",
      usage: T.STORAGE_BINDING | T.TEXTURE_BINDING | T.COPY_SRC,
    });
    motionView = motionTex.createView();

    const tileListBytes = Math.max(20, 5 * tilesX * tilesY * 4);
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
      { name: "hizTex", kind: "texture", bytes: hizTotalBytes, scope: "target", desc: `${hizW}x${hizH} r32float (${hizMips} mips)` },
      { name: "hdrTex", kind: "texture", bytes: width * height * 8, scope: "target", desc: `${width}x${height} rgba16float linear HDR + dist` },
      { name: "motionTex", kind: "texture", bytes: width * height * 8, scope: "target", desc: `${width}x${height} rgba16float motion UV + dZ + disp` },
      { name: "tileLists", kind: "buffer", bytes: tileListBytes, scope: "target", desc: `5 x ${tilesX}x${tilesY} tile lists x 4 B` },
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
        { binding: 4, resource: { buffer: deformStateBuf } },
        { binding: 5, resource: { buffer: cacheRowsBuf } },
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
    shadeTerrainBG = device.createBindGroup({
      layout: shadeTerrainPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: frameUniformBuf } },
        { binding: 1, resource: visView },
        { binding: 2, resource: { buffer: tileListsBuf } },
        { binding: 3, resource: { buffer: terrainVerticesBuf } },
        { binding: 4, resource: { buffer: terrainIndicesBuf } },
        { binding: 5, resource: surfaceFieldView },
        { binding: 6, resource: tilingSampler },
        { binding: 7, resource: dummyShadowView },
        { binding: 8, resource: shadowSampler },
        { binding: 9, resource: hdrView },
        { binding: 10, resource: motionView },
      ],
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
        { binding: 12, resource: dummyShadowView },
        { binding: 13, resource: shadowSampler },
        { binding: 14, resource: hdrView },
        { binding: 15, resource: motionView },
      ],
    });
    shadeBarkBG = device.createBindGroup({
      layout: shadeBarkPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: frameUniformBuf } },
        { binding: 1, resource: visView },
        { binding: 2, resource: { buffer: tileListsBuf } },
        { binding: 3, resource: { buffer: meshVerticesBuf } },
        { binding: 4, resource: { buffer: meshIndicesBuf } },
        { binding: 5, resource: { buffer: tablesBuf } },
        { binding: 6, resource: { buffer: vertexCacheBuf } },
        { binding: 8, resource: { buffer: instanceDataBuf } },
        { binding: 9, resource: { buffer: visibleBuf } },
        { binding: 10, resource: dummyShadowView },
        { binding: 11, resource: shadowSampler },
        { binding: 12, resource: hdrView },
        { binding: 13, resource: motionView },
      ],
    });
    shadeFoliageBG = device.createBindGroup({
      layout: shadeFoliagePipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: frameUniformBuf } },
        { binding: 1, resource: visView },
        { binding: 2, resource: { buffer: tileListsBuf } },
        { binding: 3, resource: { buffer: meshVerticesBuf } },
        { binding: 4, resource: { buffer: meshIndicesBuf } },
        { binding: 5, resource: { buffer: tablesBuf } },
        { binding: 6, resource: { buffer: vertexCacheBuf } },
        { binding: 8, resource: { buffer: instanceDataBuf } },
        { binding: 9, resource: { buffer: visibleBuf } },
        { binding: 10, resource: leafView },
        { binding: 11, resource: leafSampler },
        { binding: 12, resource: dummyShadowView },
        { binding: 13, resource: shadowSampler },
        { binding: 14, resource: hdrView },
        { binding: 15, resource: motionView },
      ],
    });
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
  const timer = createCoreTimer(device);
  const frameBuf = new ArrayBuffer(FRAME_UNIFORM_BYTES);
  const frameF32 = new Float32Array(frameBuf);
  const frameU32 = new Uint32Array(frameBuf);
  const prevViewProj = new Float32Array(16);
  let hasPrev = false;
  let prevJitter = [0, 0];
  let prevMotion = defaultMotionState();
  let frameIndex = 0;

  function resetHistory() {
    hasPrev = false;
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
  }) {
    if (width === 0 || height === 0) throw new Error("CoreRenderer: call resize(w, h) before render()");
    const tCpu0 = performance.now();

    const jitterPx = switches.jitter ? HALTON_16[frameIndex & 15] : [0, 0];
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
      (switches.motion ? 32 : 0);

    const shadeFlags =
      (switches.sun ? 1 : 0) |
      (switches.skySH ? 2 : 0) |
      (switches.leafTrans ? 4 : 0) |
      (switches.fog ? 8 : 0) |
      (switches.shadowHook ? 16 : 0);

    const effectiveLodScale = lodScale ?? screenScale(lodReferenceHeight ?? height, CAMERA_FOV_DEG);

    // Pack FrameUniforms (exact byte match to common.wgsl).
    frameF32.set(mats.viewProj, 0);
    frameF32.set(mats.viewProjUnjittered, 16);
    frameF32.set(prevViewProj, 32);
    frameF32.set(mats.invViewProjUnjittered, 48);
    // Identity sunViewProj placeholder until shadow pass is wired.
    frameF32.fill(0, 64, 80);
    frameF32[64] = frameF32[69] = frameF32[74] = frameF32[79] = 1;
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
    frameF32.set([lighting.hazeToward[0], lighting.hazeToward[1], lighting.hazeToward[2], lighting.rainWetness], 168);
    frameF32.set([lighting.hazeAway[0], lighting.hazeAway[1], lighting.hazeAway[2], lighting.rainFilm], 172);
    frameF32.set([lighting.skyZenith[0], lighting.skyZenith[1], lighting.skyZenith[2], switches.shadowHook ? 1 : 0], 176);
    frameF32.set([lighting.skyHorizon[0], lighting.skyHorizon[1], lighting.skyHorizon[2], REFERENCE_FOCAL], 180);
    frameF32.set([camera.cat[0], camera.cat[1], camera.cat[2], 32.0], 184);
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

    device.queue.writeBuffer(frameUniformBuf, 0, frameBuf);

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

    // 1. Reset indirect args & counters.
    {
      const pass = encoder.beginComputePass({ label: "reset", timestampWrites: timer.writes("reset") });
      pass.setPipeline(resetPipeline);
      pass.setBindGroup(0, resetBG);
      pass.dispatchWorkgroups(Math.max(1, Math.ceil(drawSlotCount / 64)));
      pass.end();
    }

    // 2. Cull Phase 1 occluders (terrain chunks + rocks).
    {
      const pass = encoder.beginComputePass({ label: "cullOccluders", timestampWrites: timer.writes("cullOccluders") });
      pass.setPipeline(cullOccludersPipeline);
      pass.setBindGroup(0, cullOccludersBG);
      pass.dispatchWorkgroups(Math.max(1, Math.ceil((packed.terrain.chunkCount + packed.rockInstCount) / 64)));
      pass.end();
    }

    // 3. Phase 1 Visibility Pass (terrain + opaque rocks -> depth32float + r32uint).
    if (switches.visOccluders) {
      const pass = encoder.beginRenderPass({
        label: "visOccluders",
        timestampWrites: timer.writes("visOccluders"),
        colorAttachments: [{ view: visView, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 0] }],
        depthStencilAttachment: { view: depthView, depthLoadOp: "clear", depthClearValue: 0.0, depthStoreOp: "store" },
      });
      pass.executeBundles([bundleOccluders]);
      pass.end();
    }

    // 4. Build conservative Reverse-Z Hi-Z depth pyramid.
    if (switches.occlusion && switches.visOccluders) {
      const pass = encoder.beginComputePass({ label: "hiz", timestampWrites: timer.writes("hiz") });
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
      pass.end();
    }

    // 5. Phase 2a: Chunk-level frustum + Hi-Z cull -> indirect WorkBlock dispatch.
    if (packed.plantChunkCount > 0) {
      const pass = encoder.beginComputePass({ label: "cullChunks", timestampWrites: timer.writes("cullChunks") });
      pass.setPipeline(cullChunksPipeline);
      pass.setBindGroup(0, cullChunksBG);
      pass.dispatchWorkgroups(Math.ceil(packed.plantChunkCount / 64));
      pass.end();

      // 6. Phase 2b: Per-instance frustum + LOD + Hi-Z + opaque/dither emit.
      const pass2 = encoder.beginComputePass({ label: "cullInstances", timestampWrites: timer.writes("cullInstances") });
      pass2.setPipeline(cullInstancesPipeline);
      pass2.setBindGroup(0, cullInstancesBG);
      pass2.dispatchWorkgroupsIndirect(chunkDispatchBuf, 0);
      pass2.end();

      // 6b. Deform every unique vertex of the visible plant rows once.
      const pass3 = encoder.beginComputePass({ label: "deform", timestampWrites: timer.writes("deform") });
      pass3.setPipeline(deformPipeline);
      pass3.setBindGroup(0, deformBG);
      pass3.dispatchWorkgroupsIndirect(deformStateBuf, 0);
      pass3.end();
    }

    // 7. Phase 2 Visibility Pass (opaque single/double, cutout shrubs, dither bins).
    if (switches.visMain) {
      const loadOp = switches.visOccluders ? "load" : "clear";
      const pass = encoder.beginRenderPass({
        label: "visMain",
        timestampWrites: timer.writes("visMain"),
        colorAttachments: [{ view: visView, loadOp, storeOp: "store", clearValue: [0, 0, 0, 0] }],
        depthStencilAttachment: { view: depthView, depthLoadOp: loadOp, depthClearValue: 0.0, depthStoreOp: "store" },
      });
      pass.executeBundles([bundleMain]);
      pass.end();
    } else if (!switches.visOccluders) {
      // Ensure visTex and depthTex are cleared when both vis passes are disabled.
      const pass = encoder.beginRenderPass({
        label: "visClearOnly",
        colorAttachments: [{ view: visView, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 0] }],
        depthStencilAttachment: { view: depthView, depthLoadOp: "clear", depthClearValue: 0.0, depthStoreOp: "store" },
      });
      pass.end();
    }

    // 8. Tile classification (8x8 screen tiles -> 5 material worklists).
    if (switches.classify) {
      const pass = encoder.beginComputePass({ label: "classifyTiles", timestampWrites: timer.writes("classifyTiles") });
      pass.setPipeline(classifyTilesPipeline);
      pass.setBindGroup(0, classifyTilesBG);
      pass.dispatchWorkgroups(tilesX, tilesY);
      pass.end();
    }

    // 9. Split-material deferred compute shading (each pixel shaded ONCE).
    if (switches.classify && switches.shade) {
      const matsToRun = [
        ["shadeSky", switches.shadeSky, shadeSkyPipeline, shadeSkyBG, 0],
        ["shadeTerrain", switches.shadeTerrain, shadeTerrainPipeline, shadeTerrainBG, 1],
        ["shadeRock", switches.shadeRock, shadeRockPipeline, shadeRockBG, 2],
        ["shadeBark", switches.shadeBark, shadeBarkPipeline, shadeBarkBG, 3],
        ["shadeFoliage", switches.shadeFoliage, shadeFoliagePipeline, shadeFoliageBG, 4],
      ];
      for (const [name, enabled, pipe, bg, matIdx] of matsToRun) {
        if (!enabled) continue;
        const pass = encoder.beginComputePass({ label: name, timestampWrites: timer.writes(name) });
        pass.setPipeline(pipe);
        pass.setBindGroup(0, bg);
        pass.dispatchWorkgroupsIndirect(shadeDispatchBuf, matIdx * 12);
        pass.end();
      }
    }

    // 10. Present / Tonemap to canvas swapchain (or provided targetView).
    if (switches.present && targetView) {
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

    timer.resolve(encoder);
    device.queue.submit([encoder.finish()]);
    timer.submitted();
    timer.recordCpu(performance.now() - tCpu0);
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
      device.queue.submit([enc.finish()]);
      await statsReadBuf.mapAsync(globalThis.GPUMapMode?.READ ?? MAP_READ);
      const u = new Uint32Array(statsReadBuf.getMappedRange()).slice();
      statsReadBuf.unmap();
      const s = u.subarray(0, 24);
      const d = u.subarray(24, 39);
      const terrainVisTris = s[15];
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
          cacheVerts: s[19],
          cacheRows: s[20],
          cacheOverflowRows: s[21],
          ditherSharePct: s[4] > 0 ? Math.round((s[6] / s[4]) * 1000) / 10 : 0,
        },
        tiles: {
          totalScreenTiles: tilesX * tilesY,
          sky: d[0],
          terrain: d[3],
          rock: d[6],
          bark: d[9],
          foliage: d[12],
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
    resetHistory,
    memoryReport,
    sync,
    timer,
    get width() { return width; },
    get height() { return height; },
    get hizSize() { return [hizW, hizH, hizMips]; },
    get buffers() {
      return {
        drawIndirectBuf,
        visibleBuf,
        workBlocksBuf,
        chunkDispatchBuf,
        shadeDispatchBuf,
        statsBuf,
      };
    },
    get textures() {
      return { depthTex, visTex, hizTex, hdrTex, motionTex };
    },
    dispose,
  };
}
