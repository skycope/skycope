// Browser WGSL loader (resolved & minified by @vgpu/wgsl/loader-vite).
import reset from "./shaders/reset.wgsl";
import hizDepth from "./shaders/hiz-depth.wgsl";
import hizMip from "./shaders/hiz-mip.wgsl";
import cullOccluders from "./shaders/cull-occluders.wgsl";
import cullChunks from "./shaders/cull-chunks.wgsl";
import cullInstances from "./shaders/cull-instances.wgsl";
import cullShadow from "./shaders/cull-shadow.wgsl";
import shadow from "./shaders/shadow.wgsl";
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
import coverPlace from "./shaders/cover-place.wgsl";
import visCover from "./shaders/vis-cover.wgsl";
import shadeCover from "./shaders/shade-cover.wgsl";
import visProps from "./shaders/vis-props.wgsl";
import shadeProps from "./shaders/shade-props.wgsl";
import islands from "./shaders/islands.wgsl";
import present from "./shaders/present.wgsl";
import bakeHerbs from "./shaders/bake-herbs.wgsl";
import bakeGround from "./shaders/bake-ground.wgsl";
import bakeRock from "./shaders/bake-rock.wgsl";
import bakeBark from "./shaders/bake-bark.wgsl";
import bakeMips from "./shaders/bake-mips.wgsl";
import bakeGroundDetail from "./shaders/bake-ground-detail.wgsl";
import bounceUpdate from "./shaders/bounce-update.wgsl";

const text = (s) => (typeof s === "string" ? s : s.wgsl);

export function loadBrowserShaders() {
  return {
    reset: text(reset),
    hizDepth: text(hizDepth),
    hizMip: text(hizMip),
    cullOccluders: text(cullOccluders),
    cullChunks: text(cullChunks),
    cullInstances: text(cullInstances),
    cullShadow: text(cullShadow),
    shadow: text(shadow),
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
    coverPlace: text(coverPlace),
    visCover: text(visCover),
    shadeCover: text(shadeCover),
    visProps: text(visProps),
    shadeProps: text(shadeProps),
    islands: text(islands),
    present: text(present),
    bakeHerbs: text(bakeHerbs),
    bakeGround: text(bakeGround),
    bakeRock: text(bakeRock),
    bakeBark: text(bakeBark),
    bakeMips: text(bakeMips),
    bakeGroundDetail: text(bakeGroundDetail),
    bounceUpdate: text(bounceUpdate),
  };
}
