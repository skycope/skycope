// One-time GPU compute baking and resource manager for Skycope's island core
// surfaces (world-space ground albedo/roughness/normals/scrub + tiling 3D rock
// and bark volumes, all with linear-space mip chains, plus groundField upload).
import * as THREE from "three";

const BUF = { COPY_DST: 8, UNIFORM: 64 };
const TEX = { COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8 };

export const SURFACE_DEFAULT_SWITCHES = Object.freeze({
  groundSurface: true,
  groundMicro: true,
  groundScrub: true,
  groundSwash: true,
  rockSurface: true,
  barkSurface: true,
  contact: true,
  surfaceNormals: true,
  leafSparkle: true,
  pbrIbl: true,
  shelter: true,
  // Mid-distance ground: the live octaves between 5 and 50 cycles a metre
  // from a tiling, mipmapped detail tile (bake-ground-detail.wgsl).
  groundMid: true,
  // The waterline: the sea's film and the breaker's lace over the sand
  // where live's ground thins into the sea (shade-terrain.wgsl swash).
  // Off: as a wave runs up the sand it lays a pale raft (survey setting 23).
  shoreLace: true,
  // The swash film and glassy wet sand mirror the drawn sky, not the SH.
  filmSky: true,
  shoreBed: true,
  // Anisotropic filtering of the baked ground maps (no shader flag: the
  // terrain pass binds the plain or the anisotropic sampler).
  groundAniso: true,
  // Milkwood forest switches (off in standalone core parity tests, on in jf).
  milkwoodBark: false,
  milkwoodFloor: false,
  milkwoodLight: false,
});

export function surfaceShadeFlags(switches) {
  return (
    (switches.groundSurface !== false ? 32 : 0) |
    (switches.groundMicro !== false ? 64 : 0) |
    (switches.groundScrub !== false ? 128 : 0) |
    (switches.groundSwash !== false ? 256 : 0) |
    (switches.rockSurface !== false ? 512 : 0) |
    (switches.barkSurface !== false ? 1024 : 0) |
    (switches.contact !== false ? 2048 : 0) |
    (switches.surfaceNormals !== false ? 4096 : 0) |
    (switches.leafSparkle !== false ? 8192 : 0) |
    (switches.pbrIbl !== false ? 16384 : 0) |
    (switches.groundMid !== false ? 32768 : 0) |
    (switches.shoreLace !== false ? 1048576 : 0) |
    (switches.filmSky !== false ? 2097152 : 0) |
    (switches.shoreBed !== false ? 4194304 : 0) |
    (switches.milkwoodBark === true ? 16777216 : 0) |
    (switches.milkwoodFloor === true ? 33554432 : 0) |
    (switches.milkwoodLight === true ? 67108864 : 0)
  ) >>> 0;
}

export function surfaceSizes({ halfSize = false, synthetic = false } = {}) {
  if (synthetic) {
    return { groundColor: 128, groundMeta: 64, groundScrub: 64, rockVol: 32, barkVol: 32, groundDetail: 64, forestFloor: 64 };
  }
  if (halfSize) {
    return { groundColor: 1024, groundMeta: 512, groundScrub: 512, rockVol: 32, barkVol: 32, groundDetail: 512, forestFloor: 128 };
  }
  return { groundColor: 2048, groundMeta: 1024, groundScrub: 1024, rockVol: 64, barkVol: 64, groundDetail: 512, forestFloor: 256 };
}

function mipCount(size) {
  return Math.floor(Math.log2(Math.max(1, size))) + 1;
}

function bytes2dMips(size, bpp = 4) {
  let total = 0;
  for (let m = 0; m < mipCount(size); m++) {
    const s = Math.max(1, size >> m);
    total += s * s * bpp;
  }
  return total;
}

function bytes3dMips(size, bpp = 4) {
  let total = 0;
  for (let m = 0; m < mipCount(size); m++) {
    const s = Math.max(1, size >> m);
    total += s * s * s * bpp;
  }
  return total;
}

export function createCoreSurfaces(
  device,
  packed,
  shaders,
  { terrainVerticesBuf, surfaceFieldView, surfaceVolumeView, tilingSampler, linearSampler, halfSize = false, forceFullBake = false },
) {
  const U = globalThis.GPUBufferUsage ?? BUF;
  const T = globalThis.GPUTextureUsage ?? TEX;
  const ownedTextures = [];
  const memEntries = [];

  const grid = packed.terrain.grid ?? { nx: 2, segments: 1, x0: -95, z0: -95, spanX: 190, spanZ: 190, regular: false };
  const synthetic = !forceFullBake && grid.segments <= 16;
  const sz = surfaceSizes({ halfSize, synthetic });

  // 1. Upload groundField (rgba16float: height, landmark contact, albedo luma, sandy).
  const gf = packed.textures.groundField;
  const hasGroundField = Boolean(gf && gf.width > 0 && gf.height > 0 && gf.data);
  const gfW = hasGroundField ? gf.width : 1;
  const gfH = hasGroundField ? gf.height : 1;
  const groundFieldTex = device.createTexture({
    label: "groundField",
    size: [gfW, gfH],
    format: "rgba16float",
    usage: T.TEXTURE_BINDING | T.COPY_DST,
  });
  ownedTextures.push(groundFieldTex);
  const gfBytes = hasGroundField
    ? gf.data
    : new Uint16Array([
        THREE.DataUtils.toHalfFloat(0),
        THREE.DataUtils.toHalfFloat(0),
        THREE.DataUtils.toHalfFloat(0.2),
        THREE.DataUtils.toHalfFloat(0.5),
      ]);
  device.queue.writeTexture(
    { texture: groundFieldTex },
    gfBytes,
    { bytesPerRow: gfW * 8 },
    [gfW, gfH],
  );
  const groundFieldBytes = gfW * gfH * 8;
  memEntries.push({
    name: "groundField",
    kind: "texture",
    bytes: groundFieldBytes,
    scope: "static",
    desc: `${gfW}x${gfH} rgba16float height/contact/albedo/sand`,
  });
  const groundFieldView = groundFieldTex.createView();

  // 2. Allocate mipmapped baked textures (all rgba8unorm for universal storage support).
  const make2d = (label, size, desc) => {
    const mips = mipCount(size);
    const tex = device.createTexture({
      label,
      size: [size, size],
      format: "rgba8unorm",
      mipLevelCount: mips,
      usage: T.TEXTURE_BINDING | T.STORAGE_BINDING | T.COPY_SRC,
    });
    ownedTextures.push(tex);
    memEntries.push({ name: label, kind: "texture", bytes: bytes2dMips(size, 4), scope: "static", desc: `${size}x${size} rgba8unorm (${mips} mips) ${desc}` });
    return tex;
  };
  const make3d = (label, size, desc) => {
    const mips = mipCount(size);
    const tex = device.createTexture({
      label,
      size: [size, size, size],
      dimension: "3d",
      format: "rgba8unorm",
      mipLevelCount: mips,
      usage: T.TEXTURE_BINDING | T.STORAGE_BINDING | T.COPY_SRC,
    });
    ownedTextures.push(tex);
    memEntries.push({ name: label, kind: "texture", bytes: bytes3dMips(size, 4), scope: "static", desc: `${size}^3 rgba8unorm (${mips} mips) ${desc}` });
    return tex;
  };

  const groundColorTex = make2d("groundColor", sz.groundColor, "baked world ground albedo+roughness");
  const groundMetaTex = make2d("groundMeta", sz.groundMeta, "baked world ground normals+cover+rim");
  const groundScrubTex = make2d("groundScrub", sz.groundScrub, "baked world fynbos scrub+cover");
  const scrubReliefTex = make2d("scrubRelief", sz.groundScrub, "baked scrub domes: slope + body");
  const groundDetailTex = make2d("groundDetail", sz.groundDetail, "4 m tile: strata, fig fingers, scrub speck, wrack bits");
  const forestFloorTex = make2d("forestFloor", sz.forestFloor, "2.5 m tile: dry pink-brown/rust milkwood leaf litter + twigs");
  const rockAlbedoTex = make3d("rockAlbedo", sz.rockVol, "baked 8m 3D granite albedo+drip");
  const rockNormalTex = make3d("rockNormal", sz.rockVol, "baked 8m 3D granite normal+rosette");
  const barkVolTex = make3d("barkVolume", sz.barkVol, "baked 1m 3D bark plates+cracks+normals");

  // Temporary 3D height volume used only during rock normal baking, then destroyed.
  const rockTempTex = device.createTexture({
    label: "rockTempHeight",
    size: [sz.rockVol, sz.rockVol, sz.rockVol],
    dimension: "3d",
    format: "rgba8unorm",
    usage: T.TEXTURE_BINDING | T.STORAGE_BINDING,
  });

  // 3. Samplers for baked mipmapped textures.
  const groundMipSampler = device.createSampler({
    minFilter: "linear",
    magFilter: "linear",
    mipmapFilter: "linear",
    addressModeU: "clamp-to-edge",
    addressModeV: "clamp-to-edge",
  });
  // The same, anisotropic: at grazing angles trilinear filtering takes the
  // mip of the long axis of the footprint and smears the ground in streaks.
  const groundAnisoSampler = device.createSampler({
    minFilter: "linear",
    magFilter: "linear",
    mipmapFilter: "linear",
    addressModeU: "clamp-to-edge",
    addressModeV: "clamp-to-edge",
    maxAnisotropy: 16,
  });
  const detailSampler = device.createSampler({
    minFilter: "linear",
    magFilter: "linear",
    mipmapFilter: "linear",
    addressModeU: "repeat",
    addressModeV: "repeat",
    maxAnisotropy: 16,
  });
  const volMipSampler = device.createSampler({
    minFilter: "linear",
    magFilter: "linear",
    mipmapFilter: "linear",
    addressModeU: "repeat",
    addressModeV: "repeat",
    addressModeW: "repeat",
  });

  // 4. Create one-shot compute baking & mip pipelines.
  const mod = (label, code) => device.createShaderModule({ label, code });
  const groundMod = mod("bake-ground", shaders.bakeGround);
  const rockMod = mod("bake-rock", shaders.bakeRock);
  const barkMod = mod("bake-bark", shaders.bakeBark);
  const mipsMod = mod("bake-mips", shaders.bakeMips);
  const detailMod = shaders.bakeGroundDetail ? mod("bake-ground-detail", shaders.bakeGroundDetail) : null;

  const pipe = (label, module, entryPoint) =>
    device.createComputePipeline({ label, layout: "auto", compute: { module, entryPoint } });

  const bakeGroundPipe = pipe("core-bake-ground", groundMod, "cs_bake_ground");
  const bakeScrubPipe = pipe("core-bake-scrub", groundMod, "cs_bake_scrub");
  const bakeReliefPipe = pipe("core-bake-scrub-relief", groundMod, "cs_bake_scrub_relief");
  const bakeMetaPipe = pipe("core-bake-ground-meta", groundMod, "cs_bake_ground_meta");
  const bakeRockPipe = pipe("core-bake-rock", rockMod, "cs_bake_rock");
  const bakeRockNormPipe = pipe("core-bake-rock-normals", rockMod, "cs_bake_rock_normals");
  const bakeBarkPipe = pipe("core-bake-bark", barkMod, "cs_bake_bark");
  const bakeDetailPipe = detailMod ? pipe("core-bake-ground-detail", detailMod, "cs_bake_ground_detail") : null;
  const bakeFloorPipe = detailMod ? pipe("core-bake-forest-floor", detailMod, "cs_bake_forest_floor") : null;
  const mip2dSqrtPipe = pipe("core-mip-2d-sqrt", mipsMod, "cs_mip_2d_sqrt");
  const mip2dLinPipe = pipe("core-mip-2d-lin", mipsMod, "cs_mip_2d_linear");
  const mip3dSqrtPipe = pipe("core-mip-3d-sqrt", mipsMod, "cs_mip_3d_sqrt");
  const mip3dLinPipe = pipe("core-mip-3d-lin", mipsMod, "cs_mip_3d_linear");

  const tempBuffers = [];
  const makeUniform = (label, f32orU32) => {
    const buf = device.createBuffer({ label, size: f32orU32.byteLength, usage: U.UNIFORM | U.COPY_DST, mappedAtCreation: true });
    new Uint8Array(buf.getMappedRange()).set(new Uint8Array(f32orU32.buffer, f32orU32.byteOffset, f32orU32.byteLength));
    buf.unmap();
    tempBuffers.push(buf);
    return buf;
  };

  const groundRect = packed.textures.groundRect ?? [0, 0, 1, 1];
  const terrainRect = [grid.x0, grid.z0, 1 / grid.spanX, 1 / grid.spanZ];
  const useAnalyticalShore = grid.segments >= 100 ? 1 : 0;

  const makeGroundParams = (texSize) => {
    const buf = new ArrayBuffer(64);
    const f = new Float32Array(buf);
    const u = new Uint32Array(buf);
    f.set([grid.x0, grid.z0, grid.spanX, grid.spanZ], 0);
    f.set([grid.segments, grid.nx, useAnalyticalShore, 0], 4);
    f.set(groundRect, 8);
    u.set([texSize, texSize, hasGroundField ? 1 : 0, 0], 12);
    return makeUniform(`bakeGroundParams-${texSize}`, u);
  };

  const groundColorParams = makeGroundParams(sz.groundColor);
  const groundMetaParams = makeGroundParams(sz.groundMeta);
  const groundScrubParams = makeGroundParams(sz.groundScrub);
  const rockParams = makeUniform("bakeRockParams", new Uint32Array([sz.rockVol, sz.rockVol, sz.rockVol, 0]));
  const barkParams = makeUniform("bakeBarkParams", new Uint32Array([sz.barkVol, sz.barkVol, sz.barkVol, 0]));

  // 5. Encode all one-time bakes + linear-space mip chains in one command buffer!
  const enc = device.createCommandEncoder({ label: "core-bake-surfaces" });
  const pass = enc.beginComputePass({ label: "bake-surfaces" });

  const mipView = (tex, mip, dimension = "2d") =>
    tex.createView({ dimension, baseMipLevel: mip, mipLevelCount: 1 });

  // Ground color (2048^2 / 1024^2)
  pass.setPipeline(bakeGroundPipe);
  pass.setBindGroup(0, device.createBindGroup({
    layout: bakeGroundPipe.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: groundColorParams } },
      { binding: 1, resource: { buffer: terrainVerticesBuf } },
      { binding: 2, resource: surfaceFieldView },
      { binding: 3, resource: groundFieldView },
      { binding: 4, resource: tilingSampler },
      { binding: 5, resource: linearSampler },
      { binding: 6, resource: mipView(groundColorTex, 0) },
    ],
  }));
  pass.dispatchWorkgroups(Math.ceil(sz.groundColor / 8), Math.ceil(sz.groundColor / 8));

  // Ground scrub (1024^2 / 512^2)
  pass.setPipeline(bakeScrubPipe);
  pass.setBindGroup(0, device.createBindGroup({
    layout: bakeScrubPipe.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: groundScrubParams } },
      { binding: 1, resource: { buffer: terrainVerticesBuf } },
      { binding: 2, resource: surfaceFieldView },
      { binding: 4, resource: tilingSampler },
      { binding: 6, resource: mipView(groundScrubTex, 0) },
    ],
  }));
  pass.dispatchWorkgroups(Math.ceil(sz.groundScrub / 8), Math.ceil(sz.groundScrub / 8));

  // Scrub relief, on the scrub's own grid
  pass.setPipeline(bakeReliefPipe);
  pass.setBindGroup(0, device.createBindGroup({
    layout: bakeReliefPipe.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: groundScrubParams } },
      { binding: 1, resource: { buffer: terrainVerticesBuf } },
      { binding: 2, resource: surfaceFieldView },
      { binding: 4, resource: tilingSampler },
      { binding: 6, resource: mipView(scrubReliefTex, 0) },
    ],
  }));
  pass.dispatchWorkgroups(Math.ceil(sz.groundScrub / 8), Math.ceil(sz.groundScrub / 8));

  // Ground meta normals + lowCover + rimDark (1024^2 / 512^2)
  pass.setPipeline(bakeMetaPipe);
  pass.setBindGroup(0, device.createBindGroup({
    layout: bakeMetaPipe.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: groundMetaParams } },
      { binding: 1, resource: { buffer: terrainVerticesBuf } },
      { binding: 2, resource: surfaceFieldView },
      { binding: 4, resource: tilingSampler },
      { binding: 6, resource: mipView(groundMetaTex, 0) },
    ],
  }));
  pass.dispatchWorkgroups(Math.ceil(sz.groundMeta / 8), Math.ceil(sz.groundMeta / 8));

  // Ground mid-distance detail tile (512^2 / 256^2), seamless over 4 m.
  if (bakeDetailPipe) {
    pass.setPipeline(bakeDetailPipe);
    pass.setBindGroup(0, device.createBindGroup({
      layout: bakeDetailPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: surfaceFieldView },
        { binding: 1, resource: mipView(groundDetailTex, 0) },
      ],
    }));
    pass.dispatchWorkgroups(Math.ceil(sz.groundDetail / 8), Math.ceil(sz.groundDetail / 8));
  }
  if (bakeFloorPipe) {
    pass.setPipeline(bakeFloorPipe);
    pass.setBindGroup(0, device.createBindGroup({
      layout: bakeFloorPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: surfaceFieldView },
        { binding: 1, resource: mipView(forestFloorTex, 0) },
      ],
    }));
    pass.dispatchWorkgroups(Math.ceil(sz.forestFloor / 8), Math.ceil(sz.forestFloor / 8));
  }

  // Rock 3D weathering + temp height (64^3 / 32^3)
  pass.setPipeline(bakeRockPipe);
  pass.setBindGroup(0, device.createBindGroup({
    layout: bakeRockPipe.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: rockParams } },
      { binding: 1, resource: surfaceVolumeView },
      { binding: 2, resource: mipView(rockAlbedoTex, 0, "3d") },
      { binding: 3, resource: mipView(rockTempTex, 0, "3d") },
    ],
  }));
  const rockWg = Math.ceil(sz.rockVol / 4);
  pass.dispatchWorkgroups(rockWg, rockWg, rockWg);

  // Rock 3D normals from temp height (64^3 / 32^3)
  pass.setPipeline(bakeRockNormPipe);
  pass.setBindGroup(0, device.createBindGroup({
    layout: bakeRockNormPipe.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: rockParams } },
      { binding: 1, resource: rockTempTex.createView({ dimension: "3d" }) },
      { binding: 2, resource: mipView(rockNormalTex, 0, "3d") },
    ],
  }));
  pass.dispatchWorkgroups(rockWg, rockWg, rockWg);

  // Bark 3D fissures, plates & normals (64^3 / 32^3)
  pass.setPipeline(bakeBarkPipe);
  pass.setBindGroup(0, device.createBindGroup({
    layout: bakeBarkPipe.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: barkParams } },
      { binding: 1, resource: surfaceVolumeView },
      { binding: 2, resource: mipView(barkVolTex, 0, "3d") },
    ],
  }));
  const barkWg = Math.ceil(sz.barkVol / 4);
  pass.dispatchWorkgroups(barkWg, barkWg, barkWg);

  // Generate exact linear-space mip chains for all 2D & 3D baked textures.
  const buildMips2d = (tex, size, useSqrt) => {
    const p = useSqrt ? mip2dSqrtPipe : mip2dLinPipe;
    pass.setPipeline(p);
    const levels = mipCount(size);
    for (let m = 1; m < levels; m++) {
      const s = Math.max(1, size >> m);
      pass.setBindGroup(0, device.createBindGroup({
        layout: p.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: mipView(tex, m - 1, "2d") },
          { binding: 1, resource: mipView(tex, m, "2d") },
        ],
      }));
      pass.dispatchWorkgroups(Math.ceil(s / 8), Math.ceil(s / 8));
    }
  };
  const buildMips3d = (tex, size, useSqrt) => {
    const p = useSqrt ? mip3dSqrtPipe : mip3dLinPipe;
    pass.setPipeline(p);
    const levels = mipCount(size);
    for (let m = 1; m < levels; m++) {
      const s = Math.max(1, size >> m);
      pass.setBindGroup(0, device.createBindGroup({
        layout: p.getBindGroupLayout(0),
        entries: [
          { binding: 2, resource: mipView(tex, m - 1, "3d") },
          { binding: 3, resource: mipView(tex, m, "3d") },
        ],
      }));
      const wg = Math.ceil(s / 4);
      pass.dispatchWorkgroups(wg, wg, wg);
    }
  };

  buildMips2d(groundColorTex, sz.groundColor, true);
  buildMips2d(groundScrubTex, sz.groundScrub, true);
  buildMips2d(groundMetaTex, sz.groundMeta, false);
  buildMips2d(scrubReliefTex, sz.groundScrub, false);
  buildMips2d(groundDetailTex, sz.groundDetail, false);
  buildMips2d(forestFloorTex, sz.forestFloor, true);
  buildMips3d(rockAlbedoTex, sz.rockVol, true);
  buildMips3d(rockNormalTex, sz.rockVol, false);
  buildMips3d(barkVolTex, sz.barkVol, false);

  pass.end();
  device.queue.submit([enc.finish()]);

  // Clean up one-shot temporary bake buffers & rockTempTex (WebGPU defers destroy until GPU finishes).
  rockTempTex.destroy();
  for (const b of tempBuffers) b.destroy();

  const bakedBytes = memEntries.reduce((a, e) => a + e.bytes, 0);

  return {
    sizes: sz,
    halfSize,
    terrainRect,
    groundRect,
    hasGroundField,
    memEntries,
    bakedBytes,
    textures: {
      groundFieldTex,
      groundColorTex,
      groundMetaTex,
      groundScrubTex,
      scrubReliefTex,
      groundDetailTex,
      forestFloorTex,
      rockAlbedoTex,
      rockNormalTex,
      barkVolTex,
    },
    views: {
      groundFieldView,
      groundColorView: groundColorTex.createView(),
      groundMetaView: groundMetaTex.createView(),
      groundScrubView: groundScrubTex.createView(),
      scrubReliefView: scrubReliefTex.createView(),
      groundDetailView: groundDetailTex.createView(),
      forestFloorView: forestFloorTex.createView(),
      rockAlbedoView: rockAlbedoTex.createView({ dimension: "3d" }),
      rockNormalView: rockNormalTex.createView({ dimension: "3d" }),
      barkVolView: barkVolTex.createView({ dimension: "3d" }),
    },
    samplers: {
      groundMipSampler,
      groundAnisoSampler,
      detailSampler,
      volMipSampler,
    },
    dispose() {
      for (const t of ownedTextures) t.destroy();
      ownedTextures.length = 0;
    },
  };
}
