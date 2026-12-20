// Standalone comparison & benchmark lab for sea.html.
// Runs today's water.wgsl ("classic") and the new clipmap + frequency-decoupled
// sea ("mesh") on the exact same frame instant, sky, waves, foam, rocks, land
// field, archipelago, and wakes, exposing window.seaLab for exact visual &
// GPU-timing comparisons.
import {
  effect,
  frame,
  init,
  pingPong,
  sampler,
  storage,
  surface,
  target,
  timer,
} from "vgpu";
import skyTableShader from "./shaders/sky-table.wgsl";
import cloudShader from "./shaders/clouds.wgsl";
import skyShader from "./shaders/sky.wgsl";
import waterShader from "./shaders/water.wgsl";
import wavesShader from "./shaders/waves.wgsl";
import foamShader from "./shaders/foam.wgsl";
import { SEA_MESH_SHADERS } from "./sea-mesh-shaders.js";
import { createSeaMesh } from "./sea-mesh.js";
import { createWaveModes } from "./wave-modes.js";
import { swellUniform } from "./swell.js";
import { createShoreTextures, createLandTexture } from "./shore-textures.js";
import { createCloudNoise } from "./cloud-noise.js";
import { createStarAtlas, createStarCatalog } from "./stars.js";
import { skyAt } from "./astronomy.js";
import { lightingAt } from "./sunlight.js";
import { rockLayout, shoreRockData } from "./rocks.js";
import { seededRandom } from "./random.js";
import { archipelagoUniform, archipelagoSunVisibility, ISLAND_SLOTS } from "./archipelago.js";
import { landFieldData } from "./land-field.js";
import { createVegetation } from "./vegetation.js";
import { quietSkyUniforms } from "./sky-events.js";
import { magicUniforms, magicFixture, quietMagicUniforms, magicVariant, magicPasses } from "./sea-sky-magic.js";
import { createWake, WAKE } from "./wake.js";
import { ISLAND, islandPoint, groundHeight } from "./terrain.js";
import { placesLayout } from "./place-layout.js";
import { renderSizes, baseSettings } from "./quality.js";

const SEED = 1847;
const SEED_NORM = (SEED % 65536) / 65536;
const coastDirection = ([e, u, n]) => [(e + n) * Math.SQRT1_2, u, (n - e) * Math.SQRT1_2];
const JITTER = [[0, 0], [1, 1], [1, 0], [0, 1]];
const HOME = Math.atan2(-ISLAND.z, 6 - ISLAND.x);

function coastBearingToAzimuth(dx, dz) {
  return Math.atan2(dx, dz) - Math.PI / 4;
}

const shorePt = islandPoint(HOME - 0.7, 3);
const backPt = islandPoint(-1.2, -20);
const boatPt = islandPoint(-1.7, -14);

export const CAMERAS = {
  open: {
    name: "open",
    label: "1 Open Sea",
    iso: "2026-09-08T13:30:00Z",
    weather: [0.1, 0.0, 0.15, 0.12],
    rain: 0,
    wind: [9.0, 4.0],
    eye: [-12.0, 5.5, -26.0],
    azimuth: coastBearingToAzimuth(-0.8, -0.6),
    pitch: -0.14,
    cloudTransmission: 0.95,
  },
  shore: {
    name: "shore",
    label: "2 Shore",
    iso: "2026-09-08T12:00:00Z",
    weather: [0.0, 0.0, 0.12, 0.05],
    rain: 0,
    wind: [4.0, 2.0],
    eye: [shorePt.x, 2.0, shorePt.z],
    azimuth: coastBearingToAzimuth(-Math.sin(HOME - 0.7), Math.cos(HOME - 0.7)),
    pitch: -0.16,
    cloudTransmission: 1.0,
  },
  back: {
    name: "back",
    label: "3 Back (20m)",
    iso: "2026-09-08T14:30:00Z",
    weather: [0.15, 0.05, 0.12, 0.18],
    rain: 0,
    wind: [5.0, 2.0],
    eye: [backPt.x, 2.2, backPt.z],
    azimuth: coastBearingToAzimuth(ISLAND.x - backPt.x, ISLAND.z - backPt.z),
    pitch: -0.12,
    cloudTransmission: 0.92,
  },
  boat: {
    name: "boat",
    label: "4 Boat Height",
    iso: "2026-09-08T12:30:00Z",
    weather: [0.2, 0.05, 0.15, 0.2],
    rain: 0,
    wind: [6.0, 3.0],
    eye: [boatPt.x + 2.0, 1.45, boatPt.z + 2.5],
    azimuth: coastBearingToAzimuth(3.4, -6.0),
    pitch: -0.14,
    cloudTransmission: 0.9,
    useWake: true,
  },
  storm: {
    name: "storm",
    label: "5 Storm",
    iso: "2026-09-08T12:00:00Z",
    weather: [1.0, 0.9, 0.9, 1.0],
    rain: 8.0,
    wind: [13.0, -7.5],
    eye: [-6.0, 4.5, -20.0],
    azimuth: coastBearingToAzimuth(-0.4, -0.9),
    pitch: -0.14,
    cloudTransmission: 0.12,
    lightning: true,
  },
  rocks: {
    name: "rocks",
    label: "6 Rocks",
    iso: "2026-09-08T12:00:00Z",
    weather: [0.0, 0.0, 0.12, 0.05],
    rain: 0,
    wind: [4.0, 2.0],
    eye: [127.8, 2.2, 59.8],
    azimuth: (123.4 * Math.PI) / 180,
    pitch: -0.24,
    cloudTransmission: 1.0,
  },
  night: {
    name: "night",
    label: "7 Night+Magic",
    iso: "2026-09-25T19:30:00Z",
    weather: [0.0, 0.0, 0.1, 0.05],
    rain: 0,
    wind: [4.0, 1.5],
    eye: [backPt.x, 2.2, backPt.z],
    azimuth: coastBearingToAzimuth(ISLAND.x - backPt.x, ISLAND.z - backPt.z),
    pitch: -0.12,
    cloudTransmission: 1.0,
    magicGifts: ["tideglow", "lamp"],
    lantern: [backPt.x + 5, 1.1, backPt.z + 6, 1.0],
  },
};

const ALIASES = {
  "open-sea": "open",
  "beach": "shore",
  "sea-back": "back",
  "boat-height": "boat",
};

function resolveCameraName(name) {
  const key = String(name ?? "").toLowerCase().trim();
  const resolved = ALIASES[key] ?? key;
  if (!CAMERAS[resolved]) throw new Error(`Unknown camera "${name}". Valid: ${Object.keys(CAMERAS).join(", ")}`);
  return resolved;
}

const params = new URLSearchParams(location.search);
const canvas = document.querySelector("#sea-canvas");
const hudEl = document.querySelector("#hud");
const statusEl = document.querySelector("#status");
const timingsEl = document.querySelector("#timings");
const camBarEl = document.querySelector("#cameras");
const modeBtn = document.querySelector("#mode-btn");
const pauseBtn = document.querySelector("#pause-btn");

if (params.get("hud") === "0") hudEl.hidden = true;

function computeSizes() {
  const reqW = Number(params.get("width"));
  const reqH = Number(params.get("height"));
  if (reqW > 0 && reqH > 0) {
    const sea = [Math.round(reqW), Math.round(reqH)];
    const sky = [Math.max(1, Math.round(sea[0] * 0.55)), Math.max(1, Math.round(sea[1] * 0.55))];
    return { sea, sky, cloud: [Math.ceil(sky[0] / 2), Math.ceil(sky[1] / 2)] };
  }
  const s = renderSizes(
    { unified: false, width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio || 1, light: false },
    baseSettings({ light: false, dpr: window.devicePixelRatio || 1 }),
  );
  return { sea: s.sea, sky: s.sky, cloud: s.cloud };
}

let resolveReady;
const readyPromise = new Promise((r) => { resolveReady = r; });

async function boot() {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "low-power" }).catch(() => null);
  const timed = !!adapter?.features.has("timestamp-query");
  const gpu = await init({
    powerPreference: "low-power",
    ...(timed ? { requiredFeatures: ["timestamp-query"] } : {}),
  });
  const errors = [];
  gpu.onError((err) => {
    errors.push(String(err));
    canvas.dataset.gpuErrors = String(errors.length);
  });
  canvas.dataset.gpuErrors = "0";

  let sizes = computeSizes();
  const output = surface(gpu, canvas, {
    size: sizes.sea,
    autoResize: false,
    dpr: 1,
    alphaMode: "opaque",
  });

  const skyTarget = pingPong(gpu, sizes.sky[0], sizes.sky[1], {
    colors: [{ format: "rgba16float" }, { format: "rgba16float" }],
  });
  const skyTable = target(gpu, { size: [256, 128], format: "rgba16float" });
  const cloudTarget = target(gpu, { size: sizes.cloud, format: "rgba16float" });
  const cascade = { format: "rgba16float" };
  const wavesTarget = target(gpu, { size: [128, 128], colors: [cascade, cascade, cascade, cascade] });
  const foamTarget = pingPong(gpu, 512, 512, { format: "rgba16float" });

  const noise = createCloudNoise(gpu.gpu, SEED);
  const stars = createStarAtlas(gpu.gpu);
  const starCatalog = createStarCatalog(gpu.gpu);
  const waveModes = createWaveModes(SEED);
  const modes = storage(gpu, waveModes.data.byteLength, "read");
  const shoreData = shoreRockData(rockLayout(seededRandom(SEED)));
  const shore = createShoreTextures(gpu.gpu, shoreData);
  const land = createLandTexture(gpu.gpu, landFieldData(createVegetation(SEED).clusters));
  const islandData = archipelagoUniform(SEED);
  const islandTexels = new Float32Array(ISLAND_SLOTS * 4);
  const islandTable = gpu.gpu.createTexture({
    label: "sea-lab-islands",
    size: [ISLAND_SLOTS, 1],
    format: "rgba32float",
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  const catWake = gpu.gpu.createTexture({
    label: "sea-lab-wake",
    size: [WAKE.width, 1],
    format: "rgba32float",
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  const emptyLayer = gpu.gpu.createTexture({
    size: [1, 1], format: "rgba16float", usage: GPUTextureUsage.TEXTURE_BINDING,
  }).createView();

  const filtering = sampler(gpu, {
    minFilter: "linear", magFilter: "linear",
    addressModeU: "repeat", addressModeV: "repeat", addressModeW: "repeat",
  });

  const tower = placesLayout(SEED).find((p) => p.id === "lighthouse");
  const lampPos = { x: tower.x, y: groundHeight(tower.x, tower.z) + 15.2, z: tower.z };

  // Build realistic boat + swimming cat wake for the "boat" camera.
  const wake = createWake();
  for (let s = 0; s < 12; s++) {
    wake.tick(12 + s * 0.65);
    wake.boat(boatPt.x + s * 0.55, boatPt.z - s * 0.35, 2.2, 0.04, 1.85, 0.04, 0.28, 0.08);
    wake.move(boatPt.x + s * 0.55 + 2.5, boatPt.z - s * 0.35 + 1.0, 2.2, 0.85, 0.9, 0.9, 0.08);
  }
  const boatWakeData = wake.pack();
  const zeroWakeData = new Float32Array(WAKE.width * 4);

  let mode = params.get("mode") === "classic" ? "classic" : "mesh";
  let camName = resolveCameraName(params.get("camera") ?? "open");
  let paused = params.get("paused") === "1";
  let simTime = 20.5;
  let skyFrames = 0;
  let foamFrames = 0;
  let tableKey = "";

  function makeUniforms(cam, t) {
    const cel = skyAt(new Date(cam.iso));
    const wObj = { low: cam.weather[0], mid: cam.weather[1], high: cam.weather[2], cover: cam.weather[3], rain: cam.rain, wind: cam.wind };
    const lit = lightingAt(cel, wObj, 0);
    const nRaw = Math.max(0, Math.min(1, cel.scene - 1));
    const night = nRaw * nRaw * (3 - 2 * nRaw);
    const mU = cam.magicGifts || cam.lantern
      ? magicUniforms(magicFixture({ gifts: cam.magicGifts ?? [], clock: t }), {
        time: t, lamp: lampPos, lantern: cam.lantern ?? null, night,
      })
      : quietMagicUniforms();
    const skyEv = quietSkyUniforms();
    if (cam.lightning) {
      skyEv.bolt = [Math.sin(cam.azimuth + 0.15), 0.24, Math.cos(cam.azimuth + 0.15), 0.75];
      skyEv.optics = [0, 0, 0, 0.42];
    }
    return {
      cel,
      uniforms: {
        resolution: sizes.sea,
        pointer: [0.5, 0.5],
        time: t,
        scene: cel.scene,
        steps: 44,
        seed: SEED_NORM,
        sun: cel.sun,
        moon: cel.moon,
        celestial: [cel.sidereal, cel.latitude, cel.moonPhase, cel.moonAngle],
        weather: cam.weather,
        wind: cam.wind,
        rain: cam.rain,
        flight: [cam.eye[0], cam.eye[1], cam.eye[2], cam.azimuth],
        pitch: cam.pitch,
        light: [...lit.direct, lit.exposure],
        ambient: [...lit.sky, lit.night],
        temporal: [0, 0, 0, 0],
        previous: [cam.azimuth, cam.pitch, 0.5, 0.5],
        swell: swellUniform(SEED, cam.wind),
        ocean: [0.033, foamFrames > 0 ? 1 : 0, 1, cam.cloudTransmission],
        ...skyEv,
        ...mU,
      },
    };
  }

  const initFrame = makeUniforms(CAMERAS[camName], simTime);
  const tablePass = effect(gpu, skyTableShader, { label: "lab-sky-table", set: { atmosphere: initFrame.uniforms } });
  const cloudPass = effect(gpu, cloudShader, {
    label: "lab-clouds",
    set: { atmosphere: initFrame.uniforms, cloudNoise: noise.createView(), cloudSampler: filtering, skyTable: skyTable.color },
  });
  const skyPassAsleep = effect(gpu, magicVariant(skyShader, false), {
    label: "lab-sky",
    set: {
      atmosphere: initFrame.uniforms, cloudNoise: noise.createView(), starAtlas: stars.createView(),
      cloudSampler: filtering, skyTable: skyTable.color, cloudLayer: cloudTarget.color, cloudHistory: skyTarget.read.colors[1],
    },
  });
  const wavesPass = effect(gpu, wavesShader, { label: "lab-waves", set: { modes } });
  const foamPass = effect(gpu, foamShader, {
    label: "lab-foam",
    set: {
      atmosphere: initFrame.uniforms, waves0: wavesTarget.colors[0], waves1: wavesTarget.colors[1],
      waves2: wavesTarget.colors[2], foamHistory: foamTarget.read.color, filtering,
    },
  });

  const waterSet = {
    atmosphere: initFrame.uniforms,
    cloudNoise: noise.createView(),
    skyTexture: skyTarget.write.color,
    starCatalog: starCatalog.createView(),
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
  };
  const classicWaterAsleep = effect(gpu, magicVariant(waterShader, false), { label: "lab-water-classic", set: waterSet });
  const classicWaterAwake = effect(gpu, magicVariant(waterShader, true), { label: "lab-water-classic-magic", set: waterSet });

  const seaMesh = createSeaMesh(gpu, {
    output,
    shaders: SEA_MESH_SHADERS,
    resources: { ...waterSet, modes },
  });
  seaMesh.setRockData(shoreData);

  await Promise.all([
    tablePass.compile(skyTable),
    cloudPass.compile(cloudTarget),
    skyPassAsleep.compile(skyTarget.write),
    wavesPass.compile(wavesTarget),
    foamPass.compile(foamTarget.write),
    classicWaterAsleep.compile({ colors: [output.format] }),
    classicWaterAwake.compile({ colors: [output.format] }),
    seaMesh.compile(),
  ]);

  // Per-pass GPU timestamp query timer.
  const passTimer = timed ? timer(gpu) : null;
  const spanNames = ["waves", "foam", "table", "clouds", "sky", "water", "seaTransport", "seaSurface"];
  const spans = passTimer ? Object.fromEntries(spanNames.map((n) => [n, passTimer.span(n)])) : null;
  const timings = [];
  const modeQueue = [];
  let lastTimings = null;

  passTimer?.onResults((res) => {
    const recMode = modeQueue.shift() ?? mode;
    const seaTotal = recMode === "mesh"
      ? (res.seaTransport ?? 0) + (res.seaSurface ?? 0)
      : (res.water ?? 0);
    let total = 0;
    for (const k in res) total += res[k];
    const entry = { mode: recMode, camera: camName, ...res, seaTotal, total };
    lastTimings = entry;
    if (timings.length >= 240) timings.shift();
    timings.push(entry);
  });

  const timedPass = (name, tgt) => (spans ? { target: tgt, timer: spans[name] } : tgt);

  function updateIslandFor(cam, cel) {
    const nRaw = Math.max(0, Math.min(1, cel.scene - 1));
    const night = nRaw * nRaw * (3 - 2 * nRaw);
    const sunVis = archipelagoSunVisibility([cam.eye[0], cam.eye[1], cam.eye[2]], coastDirection(night > 0.5 ? cel.moon : cel.sun), SEED);
    for (let i = 0; i < islandData.length; i++) islandTexels.set(islandData[i], i * 4);
    islandTexels[1] = sunVis;
    gpu.gpu.queue.writeTexture({ texture: islandTable }, islandTexels, { bytesPerRow: ISLAND_SLOTS * 16 }, [ISLAND_SLOTS, 1]);
  }

  function applyCameraResources(cam) {
    const activeWake = cam.useWake && boatWakeData ? boatWakeData : zeroWakeData;
    gpu.gpu.queue.writeTexture(
      { texture: catWake },
      activeWake,
      { bytesPerRow: WAKE.width * 16 },
      [WAKE.width, 1],
    );
    seaMesh.setWakeData(activeWake);
    skyFrames = 0;
    foamFrames = 0;
    tableKey = "";
    seaMesh.resetHistory();
  }

  function renderFrame(dt = 0, { skipSky = false } = {}) {
    simTime += dt;
    const cam = CAMERAS[camName];
    const { cel, uniforms: u } = makeUniforms(cam, simTime);
    const awake = magicPasses(u);

    modes.write(waveModes.update(simTime, cam.wind));
    const stepFoam = Math.hypot(cam.wind[0], cam.wind[1]) > 3.5 && (foamFrames === 0 || dt > 0);
    const seaU = {
      ...u,
      ocean: [stepFoam ? Math.max(dt, 0.033) : 0, foamFrames > 0 ? 1 : 0, 1, cam.cloudTransmission],
    };

    const refreshTable = tableKey !== cam.iso;
    const jitter = JITTER[skyFrames % 4];
    const skyU = {
      ...u,
      resolution: sizes.sky,
      temporal: [jitter[0], jitter[1], skyFrames > 0 ? 1 : 0, 0],
      previous: [cam.azimuth, cam.pitch, 0.5, 0.5],
    };

    if (refreshTable) {
      updateIslandFor(cam, cel);
      tablePass.set({ atmosphere: skyU });
    }
    if (!skipSky) {
      cloudPass.set({ atmosphere: skyU });
      skyPassAsleep.set({
        atmosphere: skyU,
        cloudLayer: cloudTarget.color,
        cloudHistory: skyTarget.read.colors[1],
      });
    }
    if (stepFoam) {
      foamPass.set({ atmosphere: seaU, foamHistory: foamTarget.read.color });
    }

    const activeSkyTex = skipSky ? skyTarget.read.color : skyTarget.write.color;
    const activeFoamTex = stepFoam ? foamTarget.write.color : foamTarget.read.color;

    if (mode === "mesh") {
      seaMesh.prepare(seaU, {
        skyTexture: activeSkyTex,
        foamLayer: activeFoamTex,
        awake: awake.water,
      });
    } else {
      const wPass = awake.water ? classicWaterAwake : classicWaterAsleep;
      wPass.set({
        atmosphere: seaU,
        skyTexture: activeSkyTex,
        foamLayer: activeFoamTex,
      });
    }

    if (passTimer) modeQueue.push(mode);

    frame(gpu, (f) => {
      f.pass(timedPass("waves", wavesTarget), wavesPass);
      if (stepFoam) f.pass(timedPass("foam", foamTarget.write), foamPass);
      if (refreshTable) {
        f.pass(timedPass("table", skyTable), tablePass);
        tableKey = cam.iso;
      }
      if (!skipSky) {
        f.pass(timedPass("clouds", cloudTarget), cloudPass);
        f.pass(timedPass("sky", skyTarget.write), skyPassAsleep);
      }
      if (mode === "mesh") {
        seaMesh.encode(f, { timedPass });
      } else {
        const wPass = awake.water ? classicWaterAwake : classicWaterAsleep;
        f.pass(timedPass("water", output), wPass);
      }
    });

    if (!skipSky) {
      skyTarget.swap();
      skyFrames++;
    }
    if (stepFoam) {
      foamTarget.swap();
      foamFrames++;
    }
  }

  function warmCamera() {
    // 4 cloud-jitter frames settle the 2x2 temporal cloud sky & whitecap history cleanly.
    for (let i = 0; i < 4; i++) renderFrame(0.05);
    timings.length = 0;
    modeQueue.length = 0;
  }

  function summarize(filterMode = mode) {
    const rows = [];
    const list = filterMode ? timings.filter((t) => t.mode === filterMode) : timings;
    if (!list.length) return rows;
    const keys = ["waves", "foam", "clouds", "sky", "water", "seaTransport", "seaSurface", "seaTotal", "total"];
    for (const k of keys) {
      const vals = list.map((r) => r[k]).filter(Number.isFinite).sort((a, b) => a - b);
      if (!vals.length) continue;
      const pct = (p) => vals[Math.min(vals.length - 1, Math.ceil(p * vals.length) - 1)];
      rows.push({ pass: k, samples: vals.length, p50Ms: pct(0.5), p95Ms: pct(0.95), maxMs: vals[vals.length - 1] });
    }
    return rows;
  }

  function updateHud() {
    const st = seaMesh.stats();
    modeBtn.textContent = mode === "mesh" ? "Mode: MESH (Space)" : "Mode: CLASSIC (Space)";
    modeBtn.dataset.mode = mode;
    pauseBtn.textContent = paused ? "Paused (P)" : "Running (P)";
    for (const btn of camBarEl.querySelectorAll("button")) {
      btn.classList.toggle("active", btn.dataset.cam === camName);
    }
    statusEl.textContent = `${sizes.sea[0]}x${sizes.sea[1]} (1/4: ${st.transportSize[0]}x${st.transportSize[1]}) · t=${simTime.toFixed(2)}s · ${mode === "mesh" ? `${st.visiblePatches}p (O${st.openPatches}/C${st.coastPatches}/R${st.rockPatches}/W${st.wakePatches}) / ${st.triangles} tris` : "full-res Newton march"} · VRAM ${(st.totalVramBytes / 1048576).toFixed(1)} MiB`;
    const report = summarize(mode);
    if (report.length) {
      timingsEl.textContent = report
        .map((r) => `${r.pass.padEnd(13)} p50 ${r.p50Ms.toFixed(2)} ms  p95 ${r.p95Ms.toFixed(2)} ms  (n=${r.samples})`)
        .join("\n");
    } else if (!timed) {
      timingsEl.textContent = "GPU timestamp-query unavailable on this adapter";
    }
  }

  // Wire HUD buttons & hotkeys.
  for (const key of Object.keys(CAMERAS)) {
    const b = document.createElement("button");
    b.textContent = CAMERAS[key].label;
    b.dataset.cam = key;
    b.addEventListener("click", () => lab.setCamera(key));
    camBarEl.append(b);
  }
  modeBtn.addEventListener("click", () => lab.toggle());
  pauseBtn.addEventListener("click", () => (paused ? lab.resume() : lab.pause()));

  window.addEventListener("keydown", (e) => {
    if (e.code === "Space" || e.key === "m" || e.key === "M") {
      e.preventDefault();
      lab.toggle();
    } else if (e.key === "p" || e.key === "P") {
      paused ? lab.resume() : lab.pause();
    } else if (e.key === "h" || e.key === "H") {
      hudEl.hidden = !hudEl.hidden;
    } else if (e.key >= "1" && e.key <= "7") {
      const keys = Object.keys(CAMERAS);
      const targetCam = keys[Number(e.key) - 1];
      if (targetCam) lab.setCamera(targetCam);
    }
  });

  window.addEventListener("resize", () => {
    if (params.get("width") && params.get("height")) return;
    sizes = computeSizes();
    output.resize(sizes.sea);
    skyTarget.read.resize(sizes.sky);
    skyTarget.write.resize(sizes.sky);
    cloudTarget.resize(sizes.cloud);
    seaMesh.resize(sizes.sea);
    skyFrames = 0;
    if (paused) renderFrame(0);
    updateHud();
  });

  let raf = 0;
  let lastT = performance.now();
  let hudAccum = 0;
  function loop(now) {
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.05, Math.max(0, (now - lastT) / 1000));
    lastT = now;
    if (!paused) {
      renderFrame(dt);
      hudAccum += dt;
      if (hudAccum >= 0.25) {
        hudAccum = 0;
        updateHud();
      }
    }
  }

  const lab = (window.seaLab = {
    ready: readyPromise,
    cameras: Object.keys(CAMERAS),
    get camera() { return camName; },
    get mode() { return mode; },
    get paused() { return paused; },
    get time() { return simTime; },
    get timings() { return timings; },
    get lastTimings() { return lastTimings; },
    get errors() { return errors; },
    get switches() { return seaMesh.switches; },
    setSwitch(name, on) {
      const next = seaMesh.setSwitch(name, on);
      if (mode === "mesh") renderFrame(0, { skipSky: skyFrames > 0 });
      updateHud();
      return next;
    },
    setLandDepth(tex) {
      seaMesh.setLandDepth(tex);
      if (mode === "mesh") renderFrame(0, { skipSky: skyFrames > 0 });
      updateHud();
    },
    setCamera(name) {
      camName = resolveCameraName(name);
      applyCameraResources(CAMERAS[camName]);
      warmCamera();
      updateHud();
      return CAMERAS[camName];
    },
    setMode(next) {
      if (next !== "mesh" && next !== "classic") throw new Error(`Invalid mode "${next}"`);
      mode = next;
      // Re-render the exact same instant (dt = 0, reusing the already-resolved sky)!
      renderFrame(0, { skipSky: skyFrames > 0 });
      updateHud();
      return mode;
    },
    toggle() {
      return lab.setMode(mode === "mesh" ? "classic" : "mesh");
    },
    pause() {
      paused = true;
      updateHud();
    },
    resume() {
      paused = false;
      lastT = performance.now();
      updateHud();
    },
    step(n = 1, dt = 1 / 60) {
      for (let i = 0; i < n; i++) renderFrame(dt);
      updateHud();
      return n;
    },
    render(dt = 0) {
      renderFrame(dt, { skipSky: dt === 0 && skyFrames > 0 });
      updateHud();
    },
    async sync() {
      await gpu.gpu.queue.onSubmittedWorkDone();
      await gpu.settled();
    },
    async bench(n = 16, { mode: m = mode, camera: c = null, dt = 0 } = {}) {
      if (c && c !== camName) lab.setCamera(c);
      if (m !== mode) lab.setMode(m);
      timings.length = 0;
      await lab.sync();
      const t0 = performance.now();
      for (let i = 0; i < n; i++) renderFrame(dt, { skipSky: dt === 0 && skyFrames > 0 });
      const cpuMs = (performance.now() - t0) / n;
      await lab.sync();
      const wallMs = (performance.now() - t0) / n;
      const report = summarize(mode);
      const seaRow = report.find((r) => r.pass === "seaTotal");
      updateHud();
      return {
        mode,
        camera: camName,
        frames: n,
        wallMs: Number(wallMs.toFixed(3)),
        cpuMs: Number(cpuMs.toFixed(3)),
        seaGpuP50Ms: seaRow ? Number(seaRow.p50Ms.toFixed(3)) : null,
        passes: report,
      };
    },
    passReport(filterMode = mode) {
      return summarize(filterMode);
    },
    resetTimings() {
      timings.length = 0;
      lastTimings = null;
      updateHud();
    },
    stats() {
      return {
        mode,
        camera: camName,
        size: [...sizes.sea],
        time: simTime,
        timed,
        mesh: seaMesh.stats(),
      };
    },
  });

  applyCameraResources(CAMERAS[camName]);
  warmCamera();
  updateHud();
  resolveReady(lab);
  raf = requestAnimationFrame(loop);
}

boot().catch((err) => {
  statusEl.textContent = `WebGPU init failed: ${err?.message ?? err}`;
  console.error(err);
});
