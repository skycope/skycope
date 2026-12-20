// Node shader set and star textures for the joined frame (vgpu/node).
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolveShader } from "@vgpu/wgsl/runtime";
import { loadNodeShaders } from "../core/shaders-node.js";
import { CATALOG_SIZE, starCatalogCells, halfFloats, constellationAtlas, atlasMips, ATLAS_MIPS } from "../star-catalog.js";

const at = (rel) => fileURLToPath(new URL(rel, import.meta.url));
const wgsl = async (rel) => (await resolveShader({ entry: at(rel), validate: "off" })).wgsl;

export async function loadJoinedShaders() {
  const [core, skyTable, clouds, sky, waves, foam, displace, transport, surfaceOpen, surfaceCoast, surfaceRock, surface, seaDepthSeed, skyBg, seed, resolve, resolvePrep, resolvePrepF16, resolveFast, resolveFastF16, resolvePrepHalf, resolveLean, resolveCompute, actorCat, skyTiles, rain, actorFauna, catTraces, waveEffects, actorBoat, glows] = await Promise.all([
    loadNodeShaders(),
    wgsl("../shaders/sky-table.wgsl"),
    wgsl("../shaders/clouds.wgsl"),
    wgsl("../shaders/sky.wgsl"),
    wgsl("../shaders/waves.wgsl"),
    wgsl("../shaders/foam.wgsl"),
    wgsl("../shaders/sea-displace.wgsl"),
    wgsl("../shaders/sea-transport.wgsl"),
    wgsl("../shaders/sea-surface-open.wgsl"),
    wgsl("../shaders/sea-surface-coast.wgsl"),
    wgsl("../shaders/sea-surface-rock.wgsl"),
    wgsl("../shaders/sea-surface.wgsl"),
    wgsl("../shaders/sea-depth-seed.wgsl"),
    wgsl("../shaders/sea-sky-bg.wgsl"),
    wgsl("./shaders/depth-seed.wgsl"),
    wgsl("./shaders/resolve.wgsl"),
    wgsl("./shaders/resolve-prep.wgsl"),
    wgsl("./shaders/resolve-prep-f16.wgsl"),
    wgsl("./shaders/resolve-fast.wgsl"),
    wgsl("./shaders/resolve-fast-f16.wgsl"),
    wgsl("./shaders/resolve-prep-half.wgsl"),
    wgsl("./shaders/resolve-lean.wgsl"),
    wgsl("./shaders/resolve-compute.wgsl"),
    wgsl("./shaders/actor-cat.wgsl"), // actors:
    wgsl("./shaders/sky-tiles.wgsl"),
    wgsl("./shaders/rain.wgsl"), // rain:
    wgsl("./shaders/actor-fauna.wgsl"), // fauna:
    wgsl("./shaders/cat-traces.wgsl"), // traces:
    wgsl("./shaders/wave-effects.wgsl"), // waves:
    wgsl("./shaders/actor-boat.wgsl"), // boat:
    wgsl("./shaders/glows.wgsl"), // magic:
  ]);
  return {
    core,
    world: { skyTable, clouds, sky, waves, foam },
    sea: { displace, transport, surfaceOpen, surfaceCoast, surfaceRock, surface, depthSeed: seaDepthSeed, skyBg },
    seed,
    skyTiles,
    resolve,
    resolvePrep,
    resolvePrepF16,
    resolveFast,
    resolveFastF16,
    resolvePrepHalf,
    resolveLean,
    resolveCompute,
    actors: { cat: actorCat, fauna: actorFauna, boat: actorBoat }, // actors: (fauna: birds and animals)
    catTraces, // traces:
    rain, // rain:
    glows, // magic:
    waveEffects, // waves:
  };
}

// src/stars.js imports its JSON through Vite; Node reads it (as
// tests/sea-mesh-gpu.test.js does).
export async function createStarsNode(device) {
  const TU = globalThis.GPUTextureUsage;
  const catalog = JSON.parse(await readFile(at("../data/stars.json"), "utf8"));
  const atlasTex = device.createTexture({
    size: [2048, 1024], format: "rgba8unorm", mipLevelCount: ATLAS_MIPS + 1, usage: TU.TEXTURE_BINDING | TU.COPY_DST,
  });
  const atlas = constellationAtlas(catalog.constellations);
  device.queue.writeTexture({ texture: atlasTex }, atlas, { bytesPerRow: 2048 * 4 }, [2048, 1024]);
  atlasMips(atlas, 2048, 1024).forEach((m, i) =>
    device.queue.writeTexture({ texture: atlasTex, mipLevel: i + 1 }, m.data, { bytesPerRow: m.width * 4 }, [m.width, m.height]));
  const catalogTex = device.createTexture({ size: CATALOG_SIZE, format: "rgba16float", usage: TU.TEXTURE_BINDING | TU.COPY_DST });
  device.queue.writeTexture({ texture: catalogTex }, halfFloats(starCatalogCells(catalog.stars)), { bytesPerRow: CATALOG_SIZE[0] * 8 }, CATALOG_SIZE);
  return { atlas: atlasTex.createView(), catalog: catalogTex.createView(), dispose() { atlasTex.destroy(); catalogTex.destroy(); } };
}
