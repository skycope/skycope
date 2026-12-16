// Browser WGSL loader (resolved & minified by @vgpu/wgsl/loader-vite).
import reset from "./shaders/reset.wgsl";
import hizDepth from "./shaders/hiz-depth.wgsl";
import hizMip from "./shaders/hiz-mip.wgsl";
import cullOccluders from "./shaders/cull-occluders.wgsl";
import cullChunks from "./shaders/cull-chunks.wgsl";
import cullInstances from "./shaders/cull-instances.wgsl";
import deform from "./shaders/deform.wgsl";
import visTerrain from "./shaders/vis-terrain.wgsl";
import visOpaque from "./shaders/vis-opaque.wgsl";
import visDither from "./shaders/vis-dither.wgsl";
import visCutout from "./shaders/vis-cutout.wgsl";
import classifyTiles from "./shaders/classify-tiles.wgsl";
import shadeSky from "./shaders/shade-sky.wgsl";
import shadeTerrain from "./shaders/shade-terrain.wgsl";
import shadeRock from "./shaders/shade-rock.wgsl";
import shadeBark from "./shaders/shade-bark.wgsl";
import shadeFoliage from "./shaders/shade-foliage.wgsl";
import present from "./shaders/present.wgsl";

const text = (s) => (typeof s === "string" ? s : s.wgsl);

export function loadBrowserShaders() {
  return {
    reset: text(reset),
    hizDepth: text(hizDepth),
    hizMip: text(hizMip),
    cullOccluders: text(cullOccluders),
    cullChunks: text(cullChunks),
    cullInstances: text(cullInstances),
    deform: text(deform),
    visTerrain: text(visTerrain),
    visOpaque: text(visOpaque),
    visDither: text(visDither),
    visCutout: text(visCutout),
    classifyTiles: text(classifyTiles),
    shadeSky: text(shadeSky),
    shadeTerrain: text(shadeTerrain),
    shadeRock: text(shadeRock),
    shadeBark: text(shadeBark),
    shadeFoliage: text(shadeFoliage),
    present: text(present),
  };
}
