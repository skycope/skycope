// Today's sky and sea inputs for the joined frame, as the sea lab runs them
// (src/sea-lab.js): sky table (on change), clouds and sky at the game's sky
// size, the four wave cascades and the foam history. One atmosphere record
// is built per frame from the same date and weather preset as the core's
// lighting (src/core/lighting.js), so land, sky and sea agree on the sun.
import { createWaveModes } from "../wave-modes.js";
import { swellUniform } from "../swell.js";
import { createShoreTextures, createLandTexture } from "../shore-textures.js";
import { createCloudNoise } from "../cloud-noise.js";
import { dateAtCapeMinutes, skyAt } from "../astronomy.js";
import { lightingAt } from "../sunlight.js";
import { JOINED_EYE } from "../core/lighting.js";
import { presetWeather } from "../weather-panel.js";
import { rockLayout, shoreRockData, SHORE_GRID, SHORE_ROCK_FLOATS, shoreCellRocks } from "../rocks.js";
import { seededRandom } from "../random.js";
import { archipelagoUniform, archipelagoSunVisibility, ISLAND_SLOTS } from "../archipelago.js";
import { landFieldData } from "../land-field.js";
import { createVegetation } from "../vegetation.js";
import { createSkyEvents, quietSkyUniforms } from "../sky-events.js";
import { magicUniforms, magicFixture, quietMagicUniforms, magicVariant, magicPasses } from "../sea-sky-magic.js";
import { createWake, WAKE } from "../wake.js";
import { groundHeight } from "../terrain.js";
import { placesLayout } from "../place-layout.js";

const REF_DATE = new Date("2026-12-16T10:00:00Z"); // src/core/lighting.js
const JITTER = [[0, 0], [1, 1], [1, 0], [0, 1]];
const coastDirection = ([e, u, n]) => [(e + n) * Math.SQRT1_2, u, (n - e) * Math.SQRT1_2];
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// Four subdivisions of each 2 m grid axis. Store four adjacent half-metre
// cells per row in the same 100-wide texture, after the original lists.
// Header xy = ordered contact and refraction lists (six low bits = count).
export function localRockLists(shore) {
  const { cells, x0, z0 } = SHORE_GRID;
  const { rocks, grid, gridSize } = shore;
  const headers = new Uint32Array(4 * 16 * cells * cells);
  const extra = [];
  const offsets = new Map();
  function pack(ids) {
    if (!ids.length) return 0;
    const key = ids.join(",");
    if (offsets.has(key)) return offsets.get(key);
    const offset = (grid.length + headers.length + extra.length) / 4;
    for (let i = 0; i < ids.length; i += 2) extra.push(ids[i] | ((ids[i + 1] ?? 0) << 16));
    while (extra.length % 4) extra.push(0);
    const word = (offset << 6) | ids.length;
    offsets.set(key, word);
    return word;
  }
  const candidates = Array.from({ length: shore.count }, (_, n) => {
    const k = n * SHORE_ROCK_FLOATS;
    // -ray.y >= .60 bounds horizontal reach by (R + .8*drop)/.6.
    // A centre behind the ray passes r_grazes only within sqrt(2) R.
    const drop = Math.max(0, 0.5 - rocks[k + 37]);
    return { n, x: rocks[k + 12], z: rocks[k + 13], radius: rocks[k + 14],
      cx: rocks[k + 36], cz: rocks[k + 38], reach: (rocks[k + 39] + 0.8 * drop) / 0.6 + 0.002 };
  });
  for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) {
    if (!grid[4 * (j * cells + i) + 1]) continue;
    const list = shoreCellRocks(shore, i, j).map((n) => candidates[n]);
    for (let sub = 0; sub < 16; sub++) {
      const x = x0 + 2 * i + (sub % 4) * 0.5, z = z0 + 2 * j + (sub >> 2) * 0.5;
      const gap = (a, b) => Math.hypot(Math.max(x - a, 0, a - x - 0.5), Math.max(z - b, 0, b - z - 0.5));
      const contact = [], below = [];
      for (const r of list) {
        if (r.radius > 0 && gap(r.x, r.z) <= r.radius + 3.201) contact.push(r.n);
        if (gap(r.cx, r.cz) <= r.reach) below.push(r.n);
      }
      const key = 4 * ((16 * j + sub) * cells + i);
      headers[key] = pack(contact);
      headers[key + 1] = pack(below);
    }
  }
  const rows = Math.ceil((grid.length + headers.length + extra.length) / (4 * cells));
  const packed = new Uint32Array(rows * cells * 4);
  packed.set(grid);
  for (let i = 0; i < cells * cells; i++) packed[4 * i + 2] = gridSize[1];
  packed.set(headers, grid.length);
  packed.set(extra, grid.length + headers.length);
  return { ...shore, grid: packed, gridSize: [cells, rows] };
}

// Game sizes (src/quality.js renderSizes, desktop): sky ~0.48 of the output
// per side, clouds half the sky. 1762 x 1101 -> sky 849 x 530, clouds 425 x 265.
export function skySizes(output) {
  const scale = Math.min(1, Math.sqrt(450000 / (output[0] * output[1])));
  const sky = [Math.max(1, Math.round(output[0] * scale)), Math.max(1, Math.round(output[1] * scale))];
  return { sky, cloud: [Math.ceil(sky[0] / 2), Math.ceil(sky[1] / 2)] };
}

// vg: the vgpu namespace (browser "vgpu" or "vgpu/node").
// shaders: { skyTable, clouds, sky, waves, foam } resolved WGSL.
// stars: { atlas: GPUTextureView, catalog: GPUTextureView }.
// shoreData / landField: the island's own (src/core/pack.js from
// createForest), so the sea's boulders are the land's. Fallbacks rebuild them
// as the sea lab does, which misses placeRocks' changes.
export function createWorld(vg, gpu, { shaders, stars, seed = 1847, output, shoreData: islandRocks = null, landField: islandField = null }) {
  const device = gpu.gpu;
  const seedNorm = (seed % 65536) / 65536;
  const sizes = skySizes(output);
  const skyTarget = vg.pingPong(gpu, sizes.sky[0], sizes.sky[1], {
    colors: [{ format: "rgba16float" }, { format: "rgba16float" }],
  });
  const skyTable = vg.target(gpu, { size: [256, 128], format: "rgba16float" });
  const cloudTarget = vg.target(gpu, { size: sizes.cloud, format: "rgba16float" });
  const cascade = { format: "rgba16float" };
  const wavesTarget = vg.target(gpu, { size: [128, 128], colors: [cascade, cascade, cascade, cascade] });
  const foamTarget = vg.pingPong(gpu, 512, 512, { format: "rgba16float" });

  const noise = createCloudNoise(device, seed);
  const waveModes = createWaveModes(seed);
  const modes = vg.storage(gpu, waveModes.data.byteLength, "read");
  const shoreData = islandRocks ?? shoreRockData(rockLayout(seededRandom(seed)));
  const shore = createShoreTextures(device, localRockLists(shoreData));
  const land = createLandTexture(device, islandField ?? landFieldData(createVegetation(seed).clusters));
  const islandData = archipelagoUniform(seed);
  const islandTexels = new Float32Array(ISLAND_SLOTS * 4);
  const TU = globalThis.GPUTextureUsage;
  const islandTable = device.createTexture({
    label: "joined-islands", size: [ISLAND_SLOTS, 1], format: "rgba32float", usage: TU.TEXTURE_BINDING | TU.COPY_DST,
  });
  const catWake = device.createTexture({
    label: "joined-wake", size: [WAKE.width, 1], format: "rgba32float", usage: TU.TEXTURE_BINDING | TU.COPY_DST,
  });
  const emptyLayer = device.createTexture({ size: [1, 1], format: "rgba16float", usage: TU.TEXTURE_BINDING }).createView();
  const filtering = vg.sampler(gpu, {
    minFilter: "linear", magFilter: "linear",
    addressModeU: "repeat", addressModeV: "repeat", addressModeW: "repeat",
  });

  const tower = placesLayout(seed).find((p) => p.id === "lighthouse");
  const lampPos = tower ? { x: tower.x, y: groundHeight(tower.x, tower.z) + 15.2, z: tower.z } : null;

  // Wakes: the boat view's boat and swimmer (src/sea-lab.js), else none.
  const zeroWake = new Float32Array(WAKE.width * 4);
  function wakeFor(view) {
    if (!view.wakeAt) return zeroWake;
    const wake = createWake();
    const p = view.wakeAt;
    for (let s = 0; s < 12; s++) {
      wake.tick(12 + s * 0.65);
      wake.boat(p.x + s * 0.55, p.z - s * 0.35, 2.2, 0.04, 1.85, 0.04, 0.28, 0.08);
      wake.move(p.x + s * 0.55 + 2.5, p.z - s * 0.35 + 1.0, 2.2, 0.85, 0.9, 0.9, 0.08);
    }
    return wake.pack();
  }

  // ---- The atmosphere record --------------------------------------------
  // perf: the sky's date, sun and moon, weather and light depend only on
  // the view's hour and weather, not on the frame: kept per pair.
  const skyMemo = new Map();
  function skyFor(minutes, weather, shelter = 0) {
    const key = `${minutes}:${weather}:${shelter}`;
    let s = skyMemo.get(key);
    if (!s) {
      const date = dateAtCapeMinutes(minutes, REF_DATE);
      const cel = skyAt(date);
      const preset = presetWeather(weather) ?? presetWeather("clear");
      const wObj = { low: preset.low, mid: preset.mid, high: preset.high, cover: preset.cover, rain: preset.rain, wind: preset.wind };
      const lit = lightingAt(cel, wObj, shelter, JOINED_EYE); // shelter: the eye under cover (frame.js)
      s = { cel, preset, lit, date, weather: wObj, swell: swellUniform(seed, preset.wind) };
      if (skyMemo.size > 64) skyMemo.clear();
      skyMemo.set(key, s);
    }
    return s;
  }

  // magic: the game's record in play ({ record, lamp, lantern }: lamp with
  // the land's lit and angle, src/joined/magic-life.js); else the view's fixture.
  function atmosphereFor(view, t, { resolution, prevView = null, shelter = 0, magic = null }) {
    const { cel, preset, lit, swell } = skyFor(view.minutes, view.weather, shelter);
    const night = smooth(0, 1, cel.scene - 1);
    const mU = magic
      ? magicUniforms(magic.record, { time: t, lamp: magic.lamp ?? lampPos, lantern: magic.lantern, night })
      : view.magicGifts
        ? magicUniforms(magicFixture({ gifts: view.magicGifts, clock: t }), { time: t, lamp: lampPos, night })
        : quietMagicUniforms();
    // Cloud beam transmission as the core's land lighting takes it.
    const beam = 1 - smooth(0.35, 0.95, preset.cover) * 0.96;
    const prev = prevView ?? view;
    return {
      cel,
      night,
      uniforms: {
        resolution,
        pointer: [0.5, 0.5],
        time: t,
        scene: cel.scene,
        steps: 44,
        seed: seedNorm,
        sun: cel.sun,
        moon: cel.moon,
        celestial: [cel.sidereal, cel.latitude, cel.moonPhase, cel.moonAngle],
        weather: [preset.low, preset.mid, preset.high, preset.cover],
        wind: preset.wind,
        rain: preset.rain,
        flight: [view.eye[0], view.eye[1], view.eye[2], view.azimuth],
        pitch: view.pitch,
        light: [...lit.direct, lit.exposure],
        ambient: [...lit.sky, lit.night],
        temporal: [0, 0, 0, 0],
        previous: [prev.azimuth, prev.pitch, 0.5, 0.5],
        swell,
        ocean: [0.033, 1, 1, beam],
        ...quietSkyUniforms(),
        ...mU,
      },
    };
  }

  const init = atmosphereFor({ minutes: 750, weather: "clear", eye: [0, 2, 0], azimuth: 0, pitch: 0 }, 0, { resolution: sizes.sky });
  // perf: one atmosphere buffer for the sky passes (table, clouds, sky) and
  // one for the sea's draws and the sky background, each packed and written
  // once a frame (vgpu shared uniforms), not once per draw.
  const skyAtmosphere = vg.uniforms(gpu, init.uniforms);
  const seaAtmosphere = vg.uniforms(gpu, init.uniforms);
  const tablePass = vg.effect(gpu, shaders.skyTable, { label: "joined-sky-table", set: { atmosphere: skyAtmosphere } });
  const cloudPass = vg.effect(gpu, shaders.clouds, {
    label: "joined-clouds",
    set: { atmosphere: skyAtmosphere, cloudNoise: noise.createView(), cloudSampler: filtering, skyTable: skyTable.color },
  });
  const skySet = {
    atmosphere: skyAtmosphere, cloudNoise: noise.createView(), starAtlas: stars.atlas,
    cloudSampler: filtering, skyTable: skyTable.color, cloudLayer: cloudTarget.color, cloudHistory: skyTarget.read.colors[1],
  };
  const skyAsleep = vg.effect(gpu, magicVariant(shaders.sky, false), { label: "joined-sky", set: skySet });
  const skyAwake = vg.effect(gpu, magicVariant(shaders.sky, true), { label: "joined-sky-magic", set: skySet });
  const wavesPass = vg.effect(gpu, shaders.waves, { label: "joined-waves", set: { modes } });
  const foamPass = vg.effect(gpu, shaders.foam, {
    label: "joined-foam",
    set: {
      atmosphere: init.uniforms, waves0: wavesTarget.colors[0], waves1: wavesTarget.colors[1],
      waves2: wavesTarget.colors[2], foamHistory: foamTarget.read.color, filtering,
    },
  });

  // The shared resources the sea binds (src/sea-mesh.js `resources`).
  // The sea's atmosphere is shared (src/sea-mesh.js: then the caller sets
  // it once a frame, as frame.js does with seaU); atmosphereValues seeds its
  // first frame record.
  const seaResources = {
    atmosphere: seaAtmosphere,
    atmosphereValues: init.uniforms,
    cloudNoise: noise.createView(),
    skyTexture: skyTarget.write.color,
    starCatalog: stars.catalog,
    waves0: wavesTarget.colors[0],
    waves1: wavesTarget.colors[1],
    waves2: wavesTarget.colors[2],
    waves3: wavesTarget.colors[3],
    foamLayer: foamTarget.write.color,
    shoreRocks: shore.rocks.createView(),
    shoreGrid: shore.grid.createView(),
    skyTable: skyTable.color,
    landField: land.createView(),
    catWake: catWake.createView(),
    islandTable: islandTable.createView(),
    worldLayer: emptyLayer,
    coverageLayer: emptyLayer,
    filtering,
    modes,
  };

  let skyFrames = 0;
  let foamFrames = 0;
  let tableKey = "";
  let wakeData = zeroWake;

  function setView(view) {
    wakeData = wakeFor(view);
    device.queue.writeTexture({ texture: catWake }, wakeData, { bytesPerRow: WAKE.width * 16 }, [WAKE.width, 1]);
    skyFrames = 0;
    foamFrames = 0;
    tableKey = "";
  }

  // Wake on or off (for timing what the wake costs): returns the data now used.
  // With `data` (a packed row, src/wake.js) it becomes the view's wake.
  function useWake(on, data = null) {
    if (data) wakeData = data;
    const d = on ? wakeData : zeroWake;
    device.queue.writeTexture({ texture: catWake }, d, { bytesPerRow: WAKE.width * 16 }, [WAKE.width, 1]);
    return d;
  }

  // sky-events: rainbows, moonbows, halos, rays, lightning and meteors, as
  // live's main.js runs them (same seed, clock and inputs); their uniforms go
  // to the sky and the sea (its reflections and sky background) alike, and
  // landFlash lights the land for a strike's few frames (frame.js). The
  // shaders gate on zero, so a quiet sky costs nothing. force: a list of
  // sky-events FORCEABLE names (live's ?perf&sky=), for pictures.
  let skyEventsOn = true;
  let skyForce = null;
  let skyEvents = createSkyEvents({ seed });
  function setSkyEvents({ on = skyEventsOn, force = skyForce } = {}) {
    skyEventsOn = !!on;
    const f = force && force.length ? [...force] : null;
    if (String(f) !== String(skyForce)) { skyForce = f; skyEvents = createSkyEvents({ seed, force: f }); }
  }
  function skyEventsFor(view, t, dt, shelter, u) {
    if (!skyEventsOn) return 0;
    const { cel, preset, lit, date, weather } = skyFor(view.minutes, view.weather, shelter);
    const ev = skyEvents.update({
      time: t, date, celestial: cel, weather,
      sunlit: 1 - smooth(0.35, 0.95, preset.cover) * 0.96,
      lighting: lit, view: { azimuth: view.azimuth, pitch: view.pitch },
      frameSeconds: Math.min(0.05, Math.max(dt, 1 / 120)),
    });
    Object.assign(u, ev.uniforms);
    return ev.landFlash;
  }

  // Encodes this frame's sky and sea inputs into vgpu frame `f`. Returns the
  // textures this frame's sea reads and whether magic is awake.
  function encode(f, { view, prevView, t, dt, parts, shelter = 0, magic = null, timedPass = (n, tg) => tg }) {
    const { cel, night, uniforms: u } = atmosphereFor(view, t, { resolution: sizes.sky, prevView, shelter, magic });
    const landFlash = skyEventsFor(view, t, dt, shelter, u);
    const awake = magicPasses(u);
    const key = `${view.minutes}:${view.weather}`;
    const refreshTable = tableKey !== key;
    if (refreshTable) {
      const sunVis = archipelagoSunVisibility([view.eye[0], view.eye[1], view.eye[2]], coastDirection(night > 0.5 ? cel.moon : cel.sun), seed);
      for (let i = 0; i < islandData.length; i++) islandTexels.set(islandData[i], i * 4);
      islandTexels[1] = sunVis;
      device.queue.writeTexture({ texture: islandTable }, islandTexels, { bytesPerRow: ISLAND_SLOTS * 16 }, [ISLAND_SLOTS, 1]);
    }
    const wind = u.wind;
    const stepFoam = parts.sea && Math.hypot(wind[0], wind[1]) > 3.5 && (foamFrames === 0 || dt > 0);
    const jitter = JITTER[skyFrames % 4];
    const skyU = { ...u, temporal: [jitter[0], jitter[1], skyFrames > 0 ? 1 : 0, 0] };
    const seaU = { ...u, ocean: [stepFoam ? Math.max(dt, 0.033) : 0, foamFrames > 0 ? 1 : 0, 1, u.ocean[3]] };
    const sky = awake.sky ? skyAwake : skyAsleep;
    if (parts.sea) modes.write(waveModes.update(t, wind));
    if ((refreshTable && parts.sky) || parts.clouds || parts.sky) skyAtmosphere.set(skyU);
    if (parts.sky) sky.set({ cloudLayer: cloudTarget.color, cloudHistory: skyTarget.read.colors[1] });
    if (stepFoam) foamPass.set({ atmosphere: seaU, foamHistory: foamTarget.read.color });

    if (parts.sea) f.pass(timedPass("waves", wavesTarget), wavesPass);
    if (stepFoam) f.pass(timedPass("foam", foamTarget.write), foamPass);
    if (refreshTable && parts.sky) {
      f.pass(timedPass("table", skyTable), tablePass);
      tableKey = key;
    }
    if (parts.clouds) f.pass(timedPass("clouds", cloudTarget), cloudPass);
    if (parts.sky) f.pass(timedPass("sky", skyTarget.write), sky);

    const skyTexture = parts.sky ? skyTarget.write.color : skyTarget.read.color;
    const foamLayer = stepFoam ? foamTarget.write.color : foamTarget.read.color;
    return {
      seaU, skyU, awake, skyTexture, foamLayer, night, landFlash, celestial: cel,
      finish() {
        if (parts.sky) { skyTarget.swap(); skyFrames++; }
        if (stepFoam) { foamTarget.swap(); foamFrames++; }
      },
    };
  }

  return {
    sizes,
    seaResources,
    shoreData,
    get wakeData() { return wakeData; },
    setView,
    useWake,
    encode,
    atmosphereFor,
    setSkyEvents,
    get skyEvents() { return { on: skyEventsOn, force: skyForce, last: skyEvents.last }; },
    filtering,
    starCatalog: stars.catalog,
  };
}
