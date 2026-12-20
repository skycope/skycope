// Browser shader set for the joined frame (Vite). The sea surfaces and sky
// background come unminified, because the sea adapter rewrites their text.
import { loadBrowserShaders } from "../core/shaders-browser.js";
import skyTable from "../shaders/sky-table.wgsl";
import clouds from "../shaders/clouds.wgsl";
import sky from "../shaders/sky.wgsl";
import waves from "../shaders/waves.wgsl";
import foam from "../shaders/foam.wgsl";
import displace from "../shaders/sea-displace.wgsl";
import transport from "../shaders/sea-transport.wgsl";
import surfaceOpen from "../shaders/sea-surface-open.wgsl?unminified";
import surfaceCoast from "../shaders/sea-surface-coast.wgsl?unminified";
import surfaceRock from "../shaders/sea-surface-rock.wgsl?unminified";
import surface from "../shaders/sea-surface.wgsl?unminified";
import seaDepthSeed from "../shaders/sea-depth-seed.wgsl";
import skyBg from "../shaders/sea-sky-bg.wgsl?unminified";
import seed from "./shaders/depth-seed.wgsl";
import skyTiles from "./shaders/sky-tiles.wgsl";
import resolve from "./shaders/resolve.wgsl";
import resolvePrep from "./shaders/resolve-prep.wgsl";
import resolvePrepF16 from "./shaders/resolve-prep-f16.wgsl";
import resolveFast from "./shaders/resolve-fast.wgsl";
import resolveFastF16 from "./shaders/resolve-fast-f16.wgsl";
import resolvePrepHalf from "./shaders/resolve-prep-half.wgsl";
import resolveLean from "./shaders/resolve-lean.wgsl";
import resolveCompute from "./shaders/resolve-compute.wgsl";
import actorCat from "./shaders/actor-cat.wgsl"; // actors:
import catTraces from "./shaders/cat-traces.wgsl"; // traces:
import rain from "./shaders/rain.wgsl"; // rain:
import glows from "./shaders/glows.wgsl"; // magic:
import actorFauna from "./shaders/actor-fauna.wgsl"; // fauna:
import actorBoat from "./shaders/actor-boat.wgsl"; // boat:
import waveEffects from "./shaders/wave-effects.wgsl"; // waves:

const text = (s) => (typeof s === "string" ? s : s.wgsl);

export function loadJoinedShaders() {
  return {
    core: loadBrowserShaders(),
    world: { skyTable, clouds, sky, waves, foam },
    sea: { displace: text(displace), transport: text(transport), surfaceOpen, surfaceCoast, surfaceRock, surface, depthSeed: text(seaDepthSeed), skyBg },
    seed: text(seed),
    skyTiles: text(skyTiles),
    resolve: text(resolve),
    resolvePrep: text(resolvePrep),
    resolvePrepF16: text(resolvePrepF16),
    resolveFast: text(resolveFast),
    resolveFastF16: text(resolveFastF16),
    resolvePrepHalf: text(resolvePrepHalf),
    resolveLean: text(resolveLean),
    resolveCompute: text(resolveCompute),
    actors: { cat: text(actorCat), fauna: text(actorFauna), boat: text(actorBoat) }, // actors: (fauna: birds and animals)
    catTraces: text(catTraces), // traces:
    rain: text(rain), // rain:
    glows: text(glows), // magic:
    waveEffects: text(waveEffects), // waves:
  };
}
