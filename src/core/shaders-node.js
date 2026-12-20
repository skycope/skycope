// Node.js headless WGSL resolver (uses @vgpu/wgsl/runtime resolveShader).
import { fileURLToPath } from "node:url";
import { resolveShader } from "@vgpu/wgsl/runtime";

export const CORE_SHADER_FILES = {
  reset: "./shaders/reset.wgsl",
  hizDepth: "./shaders/hiz-depth.wgsl",
  hizMip: "./shaders/hiz-mip.wgsl",
  cullOccluders: "./shaders/cull-occluders.wgsl",
  cullChunks: "./shaders/cull-chunks.wgsl",
  cullInstances: "./shaders/cull-instances.wgsl",
  cullShadow: "./shaders/cull-shadow.wgsl",
  shadow: "./shaders/shadow.wgsl",
  visTerrain: "./shaders/vis-terrain.wgsl",
  visOpaque: "./shaders/vis-opaque.wgsl",
  visDither: "./shaders/vis-dither.wgsl",
  visCutout: "./shaders/vis-cutout.wgsl",
  classifyTiles: "./shaders/classify-tiles.wgsl",
  shadeSky: "./shaders/shade-sky.wgsl",
  shadeTerrain: "./shaders/shade-terrain.wgsl",
  shadeRock: "./shaders/shade-rock.wgsl",
  shadeBark: "./shaders/shade-bark.wgsl",
  shadeFoliage: "./shaders/shade-foliage.wgsl",
  coverPlace: "./shaders/cover-place.wgsl",
  visCover: "./shaders/vis-cover.wgsl",
  shadeCover: "./shaders/shade-cover.wgsl",
  visProps: "./shaders/vis-props.wgsl",
  shadeProps: "./shaders/shade-props.wgsl",
  islands: "./shaders/islands.wgsl",
  present: "./shaders/present.wgsl",
  bakeHerbs: "./shaders/bake-herbs.wgsl",
  bakeGround: "./shaders/bake-ground.wgsl",
  bakeRock: "./shaders/bake-rock.wgsl",
  bakeBark: "./shaders/bake-bark.wgsl",
  bakeMips: "./shaders/bake-mips.wgsl",
  bakeGroundDetail: "./shaders/bake-ground-detail.wgsl",
  bounceUpdate: "./shaders/bounce-update.wgsl",
};

let cached = null;

export async function loadNodeShaders() {
  if (cached) return cached;
  const entries = await Promise.all(
    Object.entries(CORE_SHADER_FILES).map(async ([key, rel]) => {
      const entry = fileURLToPath(new URL(rel, import.meta.url));
      const res = await resolveShader({ entry });
      return [key, res.wgsl];
    }),
  );
  cached = Object.fromEntries(entries);
  return cached;
}
