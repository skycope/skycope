// Headless Dawn WebGPU tests for the clipmap + frequency-decoupled sea:
//  1. Compute pass (sea-displace.wgsl) vs plain-JS reference & src/sea-surface.js (< 1 cm near cat/boat)
//  2. Full multi-pass render vs today's src/shaders/water.wgsl across all 5 lab cameras + rocks + night
//  3. TSR hooks (jitter, depth32float, prev_clip motion projection)
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolveShader } from "@vgpu/wgsl/runtime";
import { init, effect, compute, draw, frame, target, sampler, pingPong, storage, uniforms } from "vgpu/node";
import { createSeaMesh } from "../src/sea-mesh.js";
import {
  PATCH_VERTS, PATCH_VERTS_SIDE, PATCH_QUADS, SKIRT_RING,
  buildPatchIndices, buildSeaPatches, patchVertexXZ, packSeaFrame, referenceDisplaceVertex, projectCoastPoint,
} from "../src/sea-mesh-grid.js";
import { createSea } from "../src/sea-surface.js";
import { createWaveModes } from "../src/wave-modes.js";
import { swellUniform } from "../src/swell.js";
import { createCloudNoise } from "../src/cloud-noise.js";
import { skyAt } from "../src/astronomy.js";
import { lightingAt } from "../src/sunlight.js";
import { rockLayout, shoreRockData } from "../src/rocks.js";
import { seededRandom } from "../src/random.js";
import { archipelagoUniform, ISLAND_SLOTS } from "../src/archipelago.js";
import { createShoreTextures, createLandTexture } from "../src/shore-textures.js";
import { landFieldData } from "../src/land-field.js";
import { createVegetation } from "../src/vegetation.js";
import { CATALOG_SIZE, starCatalogCells, halfFloats, constellationAtlas, atlasMips, ATLAS_MIPS } from "../src/star-catalog.js";
import { quietSkyUniforms } from "../src/sky-events.js";
import { magicUniforms, magicFixture, quietMagicUniforms, magicVariant, magicActive } from "../src/sea-sky-magic.js";
import { createWake, WAKE } from "../src/wake.js";
import { ISLAND, islandPoint, groundHeight, shoreDistance } from "../src/terrain.js";
import { placesLayout } from "../src/place-layout.js";

const resolveWgsl = async (rel) =>
  (await resolveShader({ entry: fileURLToPath(new URL(rel, import.meta.url)), validate: "off" })).wgsl;

const vgpuNodeApi = { compute, draw, sampler, storage, target, uniforms };

function coastBearingToAzimuth(dx, dz) {
  // coast_forward(az, 0) = ((sin az + cos az)/sqrt2, 0, (cos az - sin az)/sqrt2)
  // = (sin(az + pi/4), 0, cos(az + pi/4))
  return Math.atan2(dx, dz) - Math.PI / 4;
}

test("GPU sea-displace compute matches JS reference and agrees within 1 cm with sea-surface.js near cat/boat", async () => {
  const gpu = await init();
  const errors = [];
  gpu.onError((e) => errors.push(e));
  try {
    const displaceWgsl = await resolveWgsl("../src/shaders/sea-displace.wgsl");
    const seed = 1847;
    const seedNorm = (seed % 65536) / 65536;
    const time = 42.5;
    const wind = [8.5, 3.2];
    const swell = swellUniform(seed, wind);
    const waveModes = createWaveModes(seed);
    const modesData = waveModes.update(time, wind);
    const modesBuf = storage(gpu, modesData.byteLength, "read");
    modesBuf.write(modesData);
    const cpuSea = createSea(seed, modesData);
    cpuSea.set(time, swell, wind);

    // Camera hovering 2.4 m above water 6 m offshore (near swimming cat / boat)
    const catPt = islandPoint(-2.2, -6.0);
    const camera = {
      eye: [catPt.x, 2.4, catPt.z],
      azimuth: coastBearingToAzimuth(-1, -1),
      pitch: -0.35,
      pointer: [0.5, 0.5],
      time,
    };
    const res = [1549, 968];
    const built = buildSeaPatches(camera, res, { cull: true });
    assert.ok(built.count > 20, `expected >20 patches, got ${built.count}`);

    const patchesBuf = storage(gpu, built.count * 48, "read");
    patchesBuf.write(new Uint8Array(built.buffer, 0, built.count * 48));
    const vertCount = built.count * PATCH_VERTS;
    const verticesBuf = storage(gpu, vertCount * 80, "read-write");
    const vertexFlagsBuf = storage(gpu, vertCount * 4, "read-write");
    const dummyF32 = gpu.gpu.createTexture({
      size: [1, 1], format: "rgba32float", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    const dummyU32 = gpu.gpu.createTexture({
      size: [1, 1], format: "rgba32uint", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    const dummyDepth = gpu.gpu.createTexture({
      size: [1, 1], format: "depth32float", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
    });

    const prevCamera = { ...camera, eye: [catPt.x - 0.1, 2.4, catPt.z], azimuth: camera.azimuth + 0.02 };
    const frameBuf = packSeaFrame({
      uniforms: {
        flight: [...camera.eye, camera.azimuth],
        pitch: camera.pitch,
        pointer: camera.pointer,
        resolution: res,
        time,
        wind,
        seed: seedNorm,
        swell,
      },
      prevCamera,
      jitterPx: [0.25, -0.25],
      prevJitterPx: [-0.25, 0.25],
      patchCount: built.count,
      transportSize: [775, 484],
      fullSize: res,
    });
    const seaFrame = uniforms(gpu, {
      eye_time: [...new Float32Array(frameBuf, 0, 4)],
      forward_aspect: [...new Float32Array(frameBuf, 16, 4)],
      right_near: [...new Float32Array(frameBuf, 32, 4)],
      up_resy: [...new Float32Array(frameBuf, 48, 4)],
      lean_jitter: [...new Float32Array(frameBuf, 64, 4)],
      prev_eye_dt: [...new Float32Array(frameBuf, 80, 4)],
      prev_forward_aspect: [...new Float32Array(frameBuf, 96, 4)],
      prev_right_pad: [...new Float32Array(frameBuf, 112, 4)],
      prev_up_pad: [...new Float32Array(frameBuf, 128, 4)],
      prev_lean_pad: [...new Float32Array(frameBuf, 144, 4)],
      swell: [...new Float32Array(frameBuf, 160, 4)],
      wind_seed_res: [...new Float32Array(frameBuf, 176, 4)],
      shore_k: [
        [...new Float32Array(frameBuf, 192, 4)],
        [...new Float32Array(frameBuf, 208, 4)],
        [...new Float32Array(frameBuf, 224, 4)],
      ],
      shore_t: [
        [...new Float32Array(frameBuf, 240, 4)],
        [...new Float32Array(frameBuf, 256, 4)],
        [...new Float32Array(frameBuf, 272, 4)],
      ],
      ground_k: [
        [...new Float32Array(frameBuf, 288, 4)],
        [...new Float32Array(frameBuf, 304, 4)],
        [...new Float32Array(frameBuf, 320, 4)],
      ],
      ground_g: [
        [...new Float32Array(frameBuf, 336, 4)],
        [...new Float32Array(frameBuf, 352, 4)],
        [...new Float32Array(frameBuf, 368, 4)],
      ],
      counts: [...new Uint32Array(frameBuf, 384, 4)],
      transport_size: [...new Float32Array(frameBuf, 400, 4)],
    });

    const cs = compute(gpu, displaceWgsl, {
      label: "test-sea-displace",
      set: {
        seaFrame,
        modes: modesBuf,
        patches: patchesBuf,
        vertices: verticesBuf,
        vertexFlags: vertexFlagsBuf,
        shoreRocks: dummyF32.createView(),
        shoreGrid: dummyU32.createView(),
        catWake: dummyF32.createView(),
      },
    });
    cs.dispatch(Math.ceil(vertCount / 64));
    const raw = await verticesBuf.read();
    await gpu.settled();
    assert.equal(errors.length, 0, `GPU errors: ${errors.map(String).join("; ")}`);

    const gpuVerts = new Float32Array(raw);
    let maxRefYErr = 0;
    let maxRefClipErr = 0;
    let maxCatSurfaceErr = 0;
    let maxCatInterpErr = 0;
    let catSampleCount = 0;
    let nonZeroDisp = 0;

    const jitterNdc = [(2 * 0.25) / res[0], (-2 * -0.25) / res[1]];
    const prevJitterNdc = [(2 * -0.25) / res[0], (-2 * 0.25) / res[1]];

    for (let pi = 0; pi < built.count; pi++) {
      const p = built.patches[pi];
      for (let iz = 0; iz <= PATCH_QUADS; iz++) {
        for (let ix = 0; ix <= PATCH_QUADS; ix++) {
          const vi = pi * PATCH_VERTS + iz * PATCH_VERTS_SIDE + ix;
          const o = vi * 20;
          const gx = gpuVerts[o + 0];
          const gy = gpuVerts[o + 1];
          const gz = gpuVerts[o + 2];
          const gDisp = gpuVerts[o + 3];
          const gClip = [gpuVerts[o + 4], gpuVerts[o + 5], gpuVerts[o + 6], gpuVerts[o + 7]];
          const gPrev = [gpuVerts[o + 8], gpuVerts[o + 9], gpuVerts[o + 10], gpuVerts[o + 11]];
          const gOffshore = gpuVerts[o + 16];

          const [rx, rz] = patchVertexXZ(p, ix, iz);
          assert.ok(Math.abs(gx - rx) < 1e-4 && Math.abs(gz - rz) < 1e-4, `world XZ mismatch at patch ${pi}`);
          if (p.ringIndex !== SKIRT_RING) {
            const refOff = -shoreDistance(rx, rz);
            assert.ok(Math.abs(gOffshore - refOff) < 1e-3, `shore_meta.x mismatch: ${gOffshore} vs ${refOff}`);
          }

          const ref = p.ringIndex === SKIRT_RING
            ? { y: 0, displacement: 0 }
            : referenceDisplaceVertex([rx, rz], frameBuf, modesData);
          maxRefYErr = Math.max(maxRefYErr, Math.abs(gy - ref.y));
          assert.ok(Math.abs(gDisp - ref.displacement) < 1e-4, `displacement mismatch: ${gDisp} vs ${ref.displacement}`);
          if (gDisp > 0.99) nonZeroDisp++;

          const refClip = projectCoastPoint([gx, gy, gz], camera, res, jitterNdc);
          const refPrev = projectCoastPoint([gx, gy, gz], prevCamera, res, prevJitterNdc);
          for (let k = 0; k < 4; k++) {
            const scale = Math.max(1, Math.abs(refClip[k]));
            maxRefClipErr = Math.max(maxRefClipErr, Math.abs(gClip[k] - refClip[k]) / scale);
            const pScale = Math.max(1, Math.abs(refPrev[k]));
            maxRefClipErr = Math.max(maxRefClipErr, Math.abs(gPrev[k] - refPrev[k]) / pScale);
          }

          // Compare against src/sea-surface.js drawn(x, z) wherever displacement == 1
          // (within ~8 m of camera, i.e. around swimming cat & floating boat) and offshore.
          const horizDist = Math.hypot(gx - camera.eye[0], gz - camera.eye[2]);
          if (p.ringIndex === 0 && gDisp >= 0.999 && horizDist < 8.0 && shoreDistance(gx, gz) < -0.5) {
            const want = cpuSea.drawn(gx, gz);
            maxCatSurfaceErr = Math.max(maxCatSurfaceErr, Math.abs(gy - want));
            catSampleCount++;
          }
        }
      }

      // Check interpolated triangle interior midpoints on Ring 0 (dx = 0.25 m) against sea-surface.js!
      if (p.ringIndex === 0) {
        for (let iz = 0; iz < PATCH_QUADS; iz++) {
          for (let ix = 0; ix < PATCH_QUADS; ix++) {
            const i00 = (pi * PATCH_VERTS + iz * PATCH_VERTS_SIDE + ix) * 20;
            const i11 = (pi * PATCH_VERTS + (iz + 1) * PATCH_VERTS_SIDE + (ix + 1)) * 20;
            if (gpuVerts[i00 + 3] < 0.999 || gpuVerts[i11 + 3] < 0.999) continue;
            const mx = 0.5 * (gpuVerts[i00 + 0] + gpuVerts[i11 + 0]);
            const my = 0.5 * (gpuVerts[i00 + 1] + gpuVerts[i11 + 1]);
            const mz = 0.5 * (gpuVerts[i00 + 2] + gpuVerts[i11 + 2]);
            if (shoreDistance(mx, mz) < -0.5) {
              const want = cpuSea.drawn(mx, mz);
              maxCatInterpErr = Math.max(maxCatInterpErr, Math.abs(my - want));
            }
          }
        }
      }
    }

    assert.ok(nonZeroDisp > 200, `expected displaced near vertices, got ${nonZeroDisp}`);
    assert.ok(catSampleCount > 100, `expected >100 near-cat vertices tested, got ${catSampleCount}`);
    assert.ok(maxRefYErr < 0.001, `GPU vs JS height error ${maxRefYErr.toFixed(6)} m >= 1 mm`);
    assert.ok(maxRefClipErr < 1e-4, `GPU vs JS clip projection error ${maxRefClipErr}`);
    assert.ok(maxCatSurfaceErr < 0.005, `GPU vertex vs sea-surface.js error ${(maxCatSurfaceErr * 100).toFixed(3)} cm >= 0.5 cm`);
    assert.ok(maxCatInterpErr < 0.01, `Interpolated mesh interior vs sea-surface.js error ${(maxCatInterpErr * 100).toFixed(3)} cm >= 1.0 cm`);
    console.log(`sea-displace verified: ${vertCount} verts | GPU-vs-JS ${(maxRefYErr * 1000).toFixed(3)} mm | vertex-vs-sea-surface ${(maxCatSurfaceErr * 100).toFixed(3)} cm | interior-vs-sea-surface ${(maxCatInterpErr * 100).toFixed(3)} cm`);
  } finally {
    gpu.dispose();
  }
});

test("full sea-mesh pipeline renders all 5 cameras + rocks + night with zero errors and matches water.wgsl", async () => {
  const gpu = await init();
  const errors = [];
  gpu.onError((e) => errors.push(e));
  try {
    const seed = 1847;
    const W = 240, H = 150;
    const skyW = 160, skyH = 100;
    const cloudW = 80, cloudH = 50;

    const noise = createCloudNoise(gpu.gpu, seed);
    const catalog = JSON.parse(await readFile(new URL("../src/data/stars.json", import.meta.url), "utf8"));
    const stars = gpu.gpu.createTexture({
      size: [2048, 1024], format: "rgba8unorm", mipLevelCount: ATLAS_MIPS + 1,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    const atlas = constellationAtlas(catalog.constellations);
    gpu.gpu.queue.writeTexture({ texture: stars }, atlas, { bytesPerRow: 2048 * 4 }, [2048, 1024]);
    atlasMips(atlas, 2048, 1024).forEach((m, i) =>
      gpu.gpu.queue.writeTexture({ texture: stars, mipLevel: i + 1 }, m.data, { bytesPerRow: m.width * 4 }, [m.width, m.height]));
    const starCatalog = gpu.gpu.createTexture({
      size: CATALOG_SIZE, format: "rgba16float", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    gpu.gpu.queue.writeTexture({ texture: starCatalog }, halfFloats(starCatalogCells(catalog.stars)), { bytesPerRow: CATALOG_SIZE[0] * 8 }, CATALOG_SIZE);

    const filtering = sampler(gpu, {
      minFilter: "linear", magFilter: "linear",
      addressModeU: "repeat", addressModeV: "repeat", addressModeW: "repeat",
    });
    const skyTarget = pingPong(gpu, skyW, skyH, { colors: [{ format: "rgba16float" }, { format: "rgba16float" }] });
    const tableTarget = target(gpu, { size: [256, 128], format: "rgba16float" });
    const cloudTarget = target(gpu, { size: [cloudW, cloudH], format: "rgba16float" });
    const cascade = { format: "rgba16float" };
    const wavesTarget = target(gpu, { size: [128, 128], colors: [cascade, cascade, cascade, cascade] });
    const foamTarget = pingPong(gpu, 512, 512, { format: "rgba16float" });
    const classicOut = target(gpu, { size: [W, H], format: "rgba8unorm" });
    const meshOut = target(gpu, { size: [W, H], format: "rgba8unorm" });

    const waveModes = createWaveModes(seed);
    const modesBuf = storage(gpu, waveModes.data.byteLength, "read");
    const shoreData = shoreRockData(rockLayout(seededRandom(seed)));
    const shore = createShoreTextures(gpu.gpu, shoreData);
    const land = createLandTexture(gpu.gpu, landFieldData(createVegetation(seed).clusters));
    const islandTable = gpu.gpu.createTexture({
      size: [ISLAND_SLOTS, 1], format: "rgba32float", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    gpu.gpu.queue.writeTexture({ texture: islandTable }, new Float32Array(archipelagoUniform(seed).flat()), { bytesPerRow: ISLAND_SLOTS * 16 }, [ISLAND_SLOTS, 1]);
    const catWake = gpu.gpu.createTexture({
      size: [WAKE.width, 1], format: "rgba32float", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    const worldLayer = gpu.gpu.createTexture({
      size: [1, 1], format: "rgba16float", usage: GPUTextureUsage.TEXTURE_BINDING,
    }).createView();

    const [
      tableWgsl, cloudsWgsl, skyWgsl, wavesWgsl, foamWgsl, waterWgsl,
      displaceWgsl, transportWgsl, surfaceOpenWgsl, surfaceCoastWgsl, surfaceRockWgsl, surfaceWgsl, depthSeedWgsl, skyBgWgsl,
    ] = await Promise.all([
      resolveWgsl("../src/shaders/sky-table.wgsl"),
      resolveWgsl("../src/shaders/clouds.wgsl"),
      resolveWgsl("../src/shaders/sky.wgsl"),
      resolveWgsl("../src/shaders/waves.wgsl"),
      resolveWgsl("../src/shaders/foam.wgsl"),
      resolveWgsl("../src/shaders/water.wgsl"),
      resolveWgsl("../src/shaders/sea-displace.wgsl"),
      resolveWgsl("../src/shaders/sea-transport.wgsl"),
      resolveWgsl("../src/shaders/sea-surface-open.wgsl"),
      resolveWgsl("../src/shaders/sea-surface-coast.wgsl"),
      resolveWgsl("../src/shaders/sea-surface-rock.wgsl"),
      resolveWgsl("../src/shaders/sea-surface.wgsl"),
      resolveWgsl("../src/shaders/sea-depth-seed.wgsl"),
      resolveWgsl("../src/shaders/sea-sky-bg.wgsl"),
    ]);

    const tablePass = effect(gpu, tableWgsl, { set: {} });
    const cloudsPass = effect(gpu, cloudsWgsl, { set: { cloudNoise: noise.createView(), cloudSampler: filtering, skyTable: tableTarget.color } });
    const skyPass = effect(gpu, magicVariant(skyWgsl, false), {
      set: {
        cloudNoise: noise.createView(), starAtlas: stars.createView(), cloudSampler: filtering,
        skyTable: tableTarget.color, cloudLayer: cloudTarget.color, cloudHistory: skyTarget.read.colors[1],
      },
    });
    const wavesPass = effect(gpu, wavesWgsl, { set: { modes: modesBuf } });
    const foamPass = effect(gpu, foamWgsl, {
      set: {
        waves0: wavesTarget.colors[0], waves1: wavesTarget.colors[1], waves2: wavesTarget.colors[2],
        foamHistory: foamTarget.read.color, filtering,
      },
    });

    const commonWaterSet = {
      cloudNoise: noise.createView(), skyTexture: skyTarget.write.color, starCatalog: starCatalog.createView(),
      waves0: wavesTarget.colors[0], waves1: wavesTarget.colors[1], waves2: wavesTarget.colors[2], waves3: wavesTarget.colors[3],
      foamLayer: foamTarget.write.color, shoreRocks: shore.rocks.createView(), shoreGrid: shore.grid.createView(),
      skyTable: tableTarget.color, landField: land.createView(), catWake: catWake.createView(),
      islandTable: islandTable.createView(), worldLayer, coverageLayer: worldLayer, filtering,
    };
    const waterAsleep = effect(gpu, magicVariant(waterWgsl, false), { set: commonWaterSet });
    const waterAwake = effect(gpu, magicVariant(waterWgsl, true), { set: commonWaterSet });

    const tower = placesLayout(seed).find((p) => p.id === "lighthouse");
    const lampPos = { x: tower.x, y: groundHeight(tower.x, tower.z) + 15.2, z: tower.z };

    const makeUniforms = ({ iso, weather, rain, wind, eye, azimuth, pitch, time, magic = null, lantern = null }) => {
      const cel = skyAt(new Date(iso));
      const wObj = { low: weather[0], mid: weather[1], high: weather[2], cover: weather[3], rain, wind };
      const lit = lightingAt(cel, wObj, 0);
      const night = Math.max(0, Math.min(1, cel.scene - 1));
      const mU = magic
        ? magicUniforms(magic, { time, lamp: lampPos, lantern, night: night * night * (3 - 2 * night) })
        : quietMagicUniforms();
      return {
        resolution: [W, H],
        pointer: [0.5, 0.5],
        time,
        scene: cel.scene,
        steps: 24,
        seed: (seed % 65536) / 65536,
        sun: cel.sun,
        moon: cel.moon,
        celestial: [cel.sidereal, cel.latitude, cel.moonPhase, cel.moonAngle],
        weather,
        wind,
        rain,
        flight: [eye[0], eye[1], eye[2], azimuth],
        pitch,
        light: [...lit.direct, lit.exposure],
        ambient: [...lit.sky, lit.night],
        temporal: [0, 0, 0, 0],
        previous: [azimuth, pitch, 0.5, 0.5],
        swell: swellUniform(seed, wind),
        ocean: [0.05, 1, 1, 1 - weather[3] * 0.7],
        ...quietSkyUniforms(),
        ...mU,
      };
    };

    const initU = makeUniforms({
      iso: "2026-09-08T12:00:00Z", weather: [0, 0, 0.12, 0.05], rain: 0, wind: [6, 3],
      eye: [-12, 5, -24], azimuth: 3.1, pitch: -0.15, time: 10,
    });
    const seaMesh = createSeaMesh(gpu, {
      output: meshOut,
      shaders: {
        displace: displaceWgsl,
        transport: transportWgsl,
        surfaceOpen: surfaceOpenWgsl,
        surfaceCoast: surfaceCoastWgsl,
        surfaceRock: surfaceRockWgsl,
        surface: surfaceWgsl,
        depthSeed: depthSeedWgsl,
        skyBg: skyBgWgsl,
      },
      resources: { ...commonWaterSet, atmosphere: initU, modes: modesBuf },
      vgpu: vgpuNodeApi,
    });
    seaMesh.setRockData(shoreData);
    await seaMesh.compile();

    // Populate a realistic swimming cat + boat wake for the "boat" scene!
    const wake = createWake();
    const boatPt = islandPoint(-1.7, -14);
    for (let s = 0; s < 10; s++) {
      const t = 15 + s * 0.6;
      wake.tick(t);
      wake.boat(boatPt.x + s * 0.6, boatPt.z - s * 0.4, 2.2, 0.05, 1.8, 0.05, 0.3, 0.1);
      wake.move(boatPt.x + s * 0.6 + 2.4, boatPt.z - s * 0.4 + 1.1, 2.2, 0.8, 0.9, 0.9, 0.08);
    }
    const wakePacked = wake.pack();

    const HOME = Math.atan2(-ISLAND.z, 6 - ISLAND.x);
    const shorePt = islandPoint(HOME - 0.7, 3);
    const backPt = islandPoint(-1.2, -20);

    const cases = [
      {
        name: "open",
        iso: "2026-09-08T13:30:00Z", weather: [0.1, 0, 0.15, 0.12], rain: 0, wind: [9, 4],
        eye: [-12, 5.5, -26], azimuth: coastBearingToAzimuth(-0.8, -0.6), pitch: -0.14, time: 20.5,
      },
      {
        name: "shore",
        iso: "2026-09-08T12:00:00Z", weather: [0, 0, 0.12, 0.05], rain: 0, wind: [4, 2],
        eye: [shorePt.x, 2.0, shorePt.z],
        azimuth: coastBearingToAzimuth(-Math.sin(HOME - 0.7), Math.cos(HOME - 0.7)),
        pitch: -0.16, time: 20.5,
      },
      {
        name: "back",
        iso: "2026-09-08T14:30:00Z", weather: [0.15, 0.05, 0.12, 0.18], rain: 0, wind: [5, 2],
        eye: [backPt.x, 2.2, backPt.z],
        azimuth: coastBearingToAzimuth(ISLAND.x - backPt.x, ISLAND.z - backPt.z),
        pitch: -0.12, time: 20.5,
      },
      {
        name: "boat",
        iso: "2026-09-08T12:30:00Z", weather: [0.2, 0.05, 0.15, 0.2], rain: 0, wind: [6, 3],
        eye: [boatPt.x + 2.0, 1.45, boatPt.z + 2.5],
        azimuth: coastBearingToAzimuth(3.4, -6.0), pitch: -0.14, time: 20.5,
        useWake: true,
      },
      {
        name: "storm",
        iso: "2026-09-08T12:00:00Z", weather: [1, 0.9, 0.9, 1], rain: 8, wind: [13, -7.5],
        eye: [-6, 4.5, -20], azimuth: coastBearingToAzimuth(-0.4, -0.9), pitch: -0.14, time: 20.5,
      },
      {
        name: "rocks",
        iso: "2026-09-08T12:00:00Z", weather: [0, 0, 0.12, 0.05], rain: 0, wind: [4, 2],
        eye: [127.8, 2.2, 59.8], azimuth: (123.4 * Math.PI) / 180, pitch: -0.24, time: 20.5,
      },
      {
        name: "night",
        iso: "2026-09-25T19:30:00Z", weather: [0, 0, 0.1, 0.05], rain: 0, wind: [4, 1.5],
        eye: [backPt.x, 2.2, backPt.z],
        azimuth: coastBearingToAzimuth(ISLAND.x - backPt.x, ISLAND.z - backPt.z),
        pitch: -0.12, time: 20.5,
        magic: magicFixture({ gifts: ["tideglow", "lamp"], clock: 20.5 }),
        lantern: [backPt.x + 5, 1.1, backPt.z + 6, 1.0],
      },
    ];

    const zeroWake = new Float32Array(WAKE.width * 4);
    const patchIdx = buildPatchIndices();

    for (const c of cases) {
      const activeWake = c.useWake && wakePacked ? wakePacked : zeroWake;
      gpu.gpu.queue.writeTexture({ texture: catWake }, activeWake, { bytesPerRow: WAKE.width * 16 }, [WAKE.width, 1]);
      seaMesh.setWakeData(activeWake);
      modesBuf.write(waveModes.update(c.time, c.wind));
      const u = makeUniforms(c);
      const skyU = { ...u, resolution: [skyW, skyH], temporal: [0, 0, 0, 0] };
      const awake = magicActive(u);
      const classicWater = awake ? waterAwake : waterAsleep;

      tablePass.set({ atmosphere: skyU });
      cloudsPass.set({ atmosphere: skyU });
      skyPass.set({ atmosphere: skyU, cloudLayer: cloudTarget.color, cloudHistory: skyTarget.read.colors[1] });
      foamPass.set({ atmosphere: { ...u, ocean: [0.05, 0, 1, u.ocean[3]] }, foamHistory: foamTarget.read.color });
      classicWater.set({ atmosphere: u, skyTexture: skyTarget.write.color, foamLayer: foamTarget.write.color });

      seaMesh.prepare(u, { skyTexture: skyTarget.write.color, foamLayer: foamTarget.write.color, awake });

      frame(gpu, (f) => {
        f.pass(wavesTarget, wavesPass);
        f.pass(foamTarget.write, foamPass);
        f.pass(tableTarget, tablePass);
        f.pass(cloudTarget, cloudsPass);
        f.pass(skyTarget.write, skyPass);
        f.pass(classicOut, classicWater);
        seaMesh.encode(f);
      });

      const classicPx = await classicOut.read();
      const meshPx = await meshOut.read();
      const vertsRaw = await seaMesh.verticesBuffer.read();
      const flagsRaw = await seaMesh.vertexFlagsBuffer.read();
      await gpu.settled();

      assert.equal(errors.length, 0, `${c.name}: GPU validation errors: ${errors.map(String).join("; ")}`);

      // Count exact GPU triangles and projected screen-pixel area routed to each bucket.
      const st = seaMesh.stats();
      const vFloats = new Float32Array(vertsRaw);
      const vFlags = new Uint32Array(flagsRaw);
      let triOpen = 0, triCoast = 0, triRock = 0, triWake = 0, triCulled = 0;
      let pxOpen = 0, pxCoast = 0, pxRock = 0, pxWake = 0;
      const triScreenArea = (v0, v1, v2) => {
        const w0 = vFloats[v0 * 20 + 7], w1 = vFloats[v1 * 20 + 7], w2 = vFloats[v2 * 20 + 7];
        if (w0 <= 0.05 || w1 <= 0.05 || w2 <= 0.05) return 0;
        const x0 = (vFloats[v0 * 20 + 4] / w0 * 0.5 + 0.5) * W;
        const y0 = (0.5 - vFloats[v0 * 20 + 5] / w0 * 0.5) * H;
        const x1 = (vFloats[v1 * 20 + 4] / w1 * 0.5 + 0.5) * W;
        const y1 = (0.5 - vFloats[v1 * 20 + 5] / w1 * 0.5) * H;
        const x2 = (vFloats[v2 * 20 + 4] / w2 * 0.5 + 0.5) * W;
        const y2 = (0.5 - vFloats[v2 * 20 + 5] / w2 * 0.5) * H;
        const minX = Math.max(0, Math.min(x0, x1, x2)), maxX = Math.min(W, Math.max(x0, x1, x2));
        const minY = Math.max(0, Math.min(y0, y1, y2)), maxY = Math.min(H, Math.max(y0, y1, y2));
        if (maxX <= minX || maxY <= minY) return 0;
        const fullA = 0.5 * Math.abs((x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0));
        const boxA = Math.max(1e-6, (Math.max(x0, x1, x2) - Math.min(x0, x1, x2)) * (Math.max(y0, y1, y2) - Math.min(y0, y1, y2)));
        return fullA * Math.min(1, ((maxX - minX) * (maxY - minY)) / boxA);
      };
      // Only patches sorted into WAKE may hold wake-flagged corners: in any
      // other patch no draw takes a wake triangle, and the sky shows through.
      const beforeWake = st.openPatches + st.coastPatches + st.rockPatches;
      for (let i = 0; i < beforeWake * PATCH_VERTS; i++) {
        if ((vFlags[i] & 8) !== 0) assert.fail(`${c.name}: patch ${Math.floor(i / PATCH_VERTS)} (not WAKE) has a wake-flagged vertex`);
      }
      for (let pi = 0; pi < st.visiblePatches; pi++) {
        const base = pi * PATCH_VERTS;
        const pureOpen = pi < st.openPatches;
        for (let t = 0; t < patchIdx.length; t += 3) {
          const i0 = base + patchIdx[t], i1 = base + patchIdx[t + 1], i2 = base + patchIdx[t + 2];
          if (pureOpen) {
            triOpen++;
            pxOpen += triScreenArea(i0, i1, i2);
            continue;
          }
          const f0 = vFlags[i0], f1 = vFlags[i1], f2 = vFlags[i2];
          const maxOff = Math.max(vFloats[i0 * 20 + 16], vFloats[i1 * 20 + 16], vFloats[i2 * 20 + 16]);
          const cellSize = vFloats[i0 * 20 + 17];
          const allInland = maxOff < -1.5 - cellSize * 0.35 - 0.25;
          if (allInland) { triCulled++; continue; }
          const area = triScreenArea(i0, i1, i2);
          const fOr = f0 | f1 | f2;
          if ((fOr & 8) !== 0) { triWake++; pxWake += area; }
          else if ((fOr & 4) !== 0) { triRock++; pxRock += area; }
          else if ((fOr & (2 | 1)) !== 0) { triCoast++; pxCoast += area; }
          else { triOpen++; pxOpen += area; }
        }
      }
      const pxSea = Math.max(1, pxOpen + pxCoast + pxRock + pxWake);

      // Compare classic vs mesh pixels across the whole frame!
      let sqSum = 0;
      let absSum = 0;
      let classicLumaSum = 0;
      let meshLumaSum = 0;
      const nPx = W * H;
      for (let i = 0; i < nPx * 4; i += 4) {
        const cr = classicPx[i], cg = classicPx[i + 1], cb = classicPx[i + 2];
        const mr = meshPx[i], mg = meshPx[i + 1], mb = meshPx[i + 2];
        const dr = cr - mr, dg = cg - mg, db = cb - mb;
        sqSum += (dr * dr + dg * dg + db * db) / 3;
        absSum += (Math.abs(dr) + Math.abs(dg) + Math.abs(db)) / 3;
        classicLumaSum += 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
        meshLumaSum += 0.2126 * mr + 0.7152 * mg + 0.0722 * mb;
      }
      const rms = Math.sqrt(sqSum / nPx);
      const mae = absSum / nPx;
      const lumaDiff = Math.abs(classicLumaSum - meshLumaSum) / nPx;
      const pct = (v) => `${((100 * v) / pxSea).toFixed(0)}%`;
      console.log(`cam=${c.name.padEnd(6)} p=${String(st.visiblePatches).padStart(3)} (O${String(st.openPatches).padStart(3)}/C${String(st.coastPatches).padStart(2)}/R${String(st.rockPatches).padStart(2)}/W${String(st.wakePatches).padStart(2)}) tri(O${triOpen}/C${triCoast}/R${triRock}/W${triWake}/x${triCulled}) px%(O${pct(pxOpen)}/C${pct(pxCoast)}/R${pct(pxRock)}/W${pct(pxWake)}) | MAE=${mae.toFixed(2)} RMS=${rms.toFixed(2)} dLuma=${lumaDiff.toFixed(2)}`);

      // Assert strong parity: mean absolute error < 10/255 (< 4%) and mean luminance within 6/255!
      assert.ok(mae < 10, `${c.name}: MAE ${mae.toFixed(2)} too high vs water.wgsl`);
      assert.ok(lumaDiff < 6, `${c.name}: mean luminance drift ${lumaDiff.toFixed(2)} too high`);
      assert.ok(st.visiblePatches > 10, `${c.name}: expected visible sea patches`);
      if (c.name === "open") {
        assert.equal(st.openPatches, st.visiblePatches, "open sea must run 100% on the lean OPEN pipeline");
        // Verify baked Voronoi foam lace matches/beats smooth fallback on open whitecaps.
        seaMesh.setSwitch("laceTex", false);
        seaMesh.prepare(u, { skyTexture: skyTarget.write.color, foamLayer: foamTarget.write.color, awake });
        frame(gpu, (f) => { seaMesh.encode(f); });
        const smudgePx = await meshOut.read();
        let smAbs = 0;
        for (let i = 0; i < nPx * 4; i += 4) {
          smAbs += (Math.abs(classicPx[i] - smudgePx[i]) + Math.abs(classicPx[i + 1] - smudgePx[i + 1]) + Math.abs(classicPx[i + 2] - smudgePx[i + 2])) / 3;
        }
        const smudgeMae = smAbs / nPx;
        console.log(`  open foam laceTex=true MAE=${mae.toFixed(2)} vs laceTex=false MAE=${smudgeMae.toFixed(2)}`);
        assert.ok(mae <= smudgeMae + 0.5, `baked Voronoi foam lace should match or improve over smudge (${mae.toFixed(2)} vs ${smudgeMae.toFixed(2)})`);
        seaMesh.setSwitch("laceTex", true);
      }
      if (c.name === "back" || c.name === "night") {
        assert.equal(st.wakePatches, 0, `${c.name}: should have 0 WAKE patches`);
        assert.equal(triWake, 0, `${c.name}: should have 0 WAKE triangles`);
        assert.ok(triRock < st.rockPatches * 128 * 0.5, `${c.name}: triSplit must cut >50% of ROCK patch triangles (${triRock} vs ${st.rockPatches * 128})`);
      }
      if (c.name === "storm") {
        // Verify storm left-third water has no warm brown shift vs classic!
        let cRB = 0, mRB = 0, cnt = 0;
        for (let y = Math.floor(H * 0.5); y < H; y++) {
          for (let x = 0; x < Math.floor(W / 3); x++) {
            const idx = (y * W + x) * 4;
            cRB += classicPx[idx] - classicPx[idx + 2];
            mRB += meshPx[idx] - meshPx[idx + 2];
            cnt++;
          }
        }
        const rbShift = (mRB - cRB) / cnt;
        console.log(`  storm left-third (R-B) shift: ${rbShift.toFixed(2)}/255`);
        assert.ok(Math.abs(rbShift) < 4.5, `storm left-third warm/brown shift too large: ${rbShift.toFixed(2)}/255`);
      }
      if (c.name === "back") {
        // Verify back-view lower half (boulder reflections) has no green bleed shift vs classic!
        let cGB = 0, mGB = 0, cnt = 0;
        for (let y = Math.floor(H * 0.55); y < H; y++) {
          for (let x = Math.floor(W * 0.25); x < Math.floor(W * 0.85); x++) {
            const idx = (y * W + x) * 4;
            cGB += classicPx[idx + 1] - classicPx[idx + 2];
            mGB += meshPx[idx + 1] - meshPx[idx + 2];
            cnt++;
          }
        }
        const gbShift = (mGB - cGB) / cnt;
        console.log(`  back lower-water (G-B) shift: ${gbShift.toFixed(2)}/255`);
        assert.ok(Math.abs(gbShift) < 5.0, `back boulder reflection green shift too large: ${gbShift.toFixed(2)}/255`);

        // Verify back left-side sun streaks & beach reflection alignment vs classic!
        let lAbs = 0, lSq = 0, lCnt = 0;
        let sumC = 0, sumM = 0, sumCC = 0, sumMM = 0, sumCM = 0;
        for (let y = Math.floor(H * 0.45); y < H; y++) {
          for (let x = 0; x < Math.floor(W * 0.42); x++) {
            const idx = (y * W + x) * 4;
            const cr = classicPx[idx], cg = classicPx[idx + 1], cb = classicPx[idx + 2];
            const mr = meshPx[idx], mg = meshPx[idx + 1], mb = meshPx[idx + 2];
            const cl = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
            const ml = 0.2126 * mr + 0.7152 * mg + 0.0722 * mb;
            lAbs += (Math.abs(cr - mr) + Math.abs(cg - mg) + Math.abs(cb - mb)) / 3;
            lSq += ((cr - mr) ** 2 + (cg - mg) ** 2 + (cb - mb) ** 2) / 3;
            sumC += cl; sumM += ml; sumCC += cl * cl; sumMM += ml * ml; sumCM += cl * ml;
            lCnt++;
          }
        }
        const cov = sumCM - (sumC * sumM) / lCnt;
        const varC = Math.max(1e-6, sumCC - (sumC * sumC) / lCnt);
        const varM = Math.max(1e-6, sumMM - (sumM * sumM) / lCnt);
        const corr = cov / Math.sqrt(varC * varM);
        console.log(`  back left-water streaks: MAE=${(lAbs / lCnt).toFixed(2)} RMS=${Math.sqrt(lSq / lCnt).toFixed(2)} corr=${corr.toFixed(4)}`);
        // The shared tone curve's toe stretches small HDR differences in this shaded water (same sea reads 0.970 under a plain toe).
        assert.ok(corr > 0.95, `back left-water streak spatial correlation too low: ${corr.toFixed(4)}`);
      }
    }

    // Verify optional landDepth (depth32float, reverse Z, sea resolution) Early-Z & CPU hill culling!
    {
      const landDepthTarget = target(gpu, { size: [W, H], format: "rgba8unorm", depth: "depth32float" });
      const landWallWgsl = `
        @vertex fn vs(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
          var p = array<vec2f, 6>(
            vec2f(-1.0, -1.0), vec2f(0.0, -1.0), vec2f(0.0, 1.0),
            vec2f(-1.0, -1.0), vec2f(0.0, 1.0), vec2f(-1.0, 1.0)
          );
          return vec4f(p[vi], 0.9, 1.0);
        }
        @fragment fn fs() -> @location(0) vec4f { return vec4f(1.0); }
      `;
      const landWallPass = draw(gpu, {
        shader: landWallWgsl,
        entry: { vertex: "vs", fragment: "fs" },
        vertices: 6,
        depth: { write: true, compare: "always" },
      });
      await landWallPass.compile(landDepthTarget);

      const shoreCase = cases.find((x) => x.name === "shore");
      const u = makeUniforms(shoreCase);
      modesBuf.write(waveModes.update(shoreCase.time, shoreCase.wind));
      seaMesh.setWakeData(zeroWake);

      // First render shore WITHOUT landDepth as reference for right-half pixels.
      seaMesh.setLandDepth(null);
      seaMesh.prepare(u, { skyTexture: skyTarget.write.color, foamLayer: foamTarget.write.color, awake: false });
      frame(gpu, (f) => {
        f.pass({ target: landDepthTarget, clear: [0, 0, 0, 1], clearDepth: 0 }, (p) => p.draw(landWallPass, { vertices: 6 }));
        seaMesh.encode(f);
      });
      const noDepthPx = await meshOut.read();
      const stNoDepth = seaMesh.stats();
      assert.equal(stNoDepth.hasLandDepth, false);
      assert.equal(stNoDepth.hillCulledPatches, 0);

      // Now attach landDepth (left half has reverse-Z depth = 0.9, right half = 0.0).
      seaMesh.setLandDepth(landDepthTarget.depth.gpu);
      seaMesh.prepare(u, { skyTexture: skyTarget.write.color, foamLayer: foamTarget.write.color, awake: false });
      frame(gpu, (f) => { seaMesh.encode(f); });
      const withDepthPx = await meshOut.read();
      const stWithDepth = seaMesh.stats();
      await gpu.settled();
      assert.equal(errors.length, 0, `landDepth GPU errors: ${errors.map(String).join("; ")}`);
      assert.equal(stWithDepth.hasLandDepth, true);
      assert.ok(stWithDepth.hillCulledPatches > 0, `expected hillCulledPatches > 0 on shore, got ${stWithDepth.hillCulledPatches}`);

      // Left half (occluded by reverse-Z 0.9 land wall) must stay cleared [0,0,0,255] via HW Early-Z!
      let leftNonZero = 0;
      let rightMaxDiff = 0;
      for (let y = 0; y < H; y++) {
        for (let x = 2; x < Math.floor(W * 0.48); x++) {
          const idx = (y * W + x) * 4;
          if (withDepthPx[idx] !== 0 || withDepthPx[idx + 1] !== 0 || withDepthPx[idx + 2] !== 0) leftNonZero++;
        }
        for (let x = Math.floor(W * 0.55); x < W - 2; x++) {
          const idx = (y * W + x) * 4;
          rightMaxDiff = Math.max(
            rightMaxDiff,
            Math.abs(withDepthPx[idx] - noDepthPx[idx]),
            Math.abs(withDepthPx[idx + 1] - noDepthPx[idx + 1]),
            Math.abs(withDepthPx[idx + 2] - noDepthPx[idx + 2]),
          );
        }
      }
      console.log(`  landDepth test (shore): hillCulled=${stWithDepth.hillCulledPatches} patches (${stNoDepth.visiblePatches}->${stWithDepth.visiblePatches}), leftLeaks=${leftNonZero}, rightMaxDiff=${rightMaxDiff}`);
      assert.equal(leftNonZero, 0, `HW Early-Z failed: ${leftNonZero} sea/sky pixels drew in front of depth=0.9 land wall`);
      assert.ok(rightMaxDiff <= 2, `unoccluded right-half sea changed under landDepth: maxDiff=${rightMaxDiff}`);

      seaMesh.setLandDepth(null);
    }

    // Verify ALL per-feature switches execute cleanly with zero GPU errors (on back + open).
    for (const sw of ["glitter", "foam", "split", "upsample", "transport", "rockTransport", "rockSplit", "triSplit", "laceTex", "landCull"]) {
      seaMesh.setSwitch(sw, false);
      const u = makeUniforms(cases[2]); // back view exercises OPEN, COAST, ROCK, transport, lace
      seaMesh.prepare(u, { skyTexture: skyTarget.write.color, foamLayer: foamTarget.write.color, awake: false });
      frame(gpu, (f) => { seaMesh.encode(f); });
      await meshOut.read();
      await gpu.settled();
      assert.equal(errors.length, 0, `switch ${sw}=false caused GPU errors: ${errors.map(String).join("; ")}`);
      seaMesh.setSwitch(sw, true);
    }

    // Verify depthTexture & jitter hook for downstream TSR
    assert.ok(seaMesh.depthTexture, "exposes depth32float texture for TSR");
    seaMesh.setJitter(0.5, -0.5);
    seaMesh.resize([320, 200]);
    assert.deepEqual(seaMesh.stats().transportSize, [160, 100]);

    seaMesh.dispose();
  } finally {
    gpu.dispose();
  }
});
