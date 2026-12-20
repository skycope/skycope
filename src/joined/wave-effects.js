// Actor-side water-surface interactions & boat bow-slap spray in the joined frame.
// Drawn inside the sea's surface pass (afterSurface) with depth test "greater",
// depth write false, linear HDR blend, zero extra render passes, zero per-frame
// allocations, and zero GPU work when no actor is interacting with the water.
import { buildCameraMatrices } from "../core/cameras.js";
import { evalSkySH } from "../core/lighting.js";
import { BOAT } from "../boat-dynamics.js";

const FX_HEADER = 10;
const FX_SURF_OFFSET = 10;
const FX_SURF_STRIDE = 6;
const MAX_SURFS = 4;
const FX_SLAP_OFFSET = FX_SURF_OFFSET + MAX_SURFS * FX_SURF_STRIDE; // 34
const FX_SLAP_STRIDE = 3;
const MAX_SLAPS = 4;
const TOTAL_VEC4 = FX_SLAP_OFFSET + MAX_SLAPS * FX_SLAP_STRIDE; // 46
const SLAP_BASE_SLOTS = 156;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export function createWaveEffects(vg, gpu, { shader }) {
  const buf = vg.storage(gpu, TOTAL_VEC4 * 16, "read");
  const data = new Float32Array(TOTAL_VEC4 * 4);
  const blendColors = [
    { blend: { color: { src: "src-alpha", dst: "one-minus-src-alpha" }, alpha: { src: "zero", dst: "one" } } },
    { writeMask: [] },
  ];
  const surfDraw = vg.draw(gpu, {
    label: "joined-wave-surface",
    shader,
    entry: { vertex: "vs_surface", fragment: "fs_surface" },
    vertices: 6,
    depth: { write: false, compare: "greater" },
    cull: "none",
    colors: blendColors,
    set: { fx: buf },
  });
  const sprayDraw = vg.draw(gpu, {
    label: "joined-boat-spray",
    shader,
    entry: { vertex: "vs_boat_spray", fragment: "fs_boat_spray" },
    vertices: 6,
    depth: { write: false, compare: "greater" },
    cull: "none",
    colors: blendColors,
    set: { fx: buf },
  });

  const state = {
    catWaveFoam: true,
    catSwimRings: false, // held back: hard bright rings, the sea's own wake reads better
    boatFoam: true, // the bow's torn folds and beam-sea foam (photos 37, 38)
    boatSpray: true, // drops and torn sheets off the stem on each bow slap (photo 39)
    sheets: true,
    activeSurfs: 0,
    activeSlapSpray: 0,
  };
  const activeHitsScratch = [];

  function writeSurf(slot, { cx, cy, cz, heading, halfLen, halfWidth, kind, intensity, p0 = 0, p1 = 0, p2 = 0, p3 = 0, e0 = 0, e1 = 0, e2 = 0, e3 = 0, f0 = 0, f1 = 0, f2 = 0, f3 = 0, g0 = 0, g1 = 0, g2 = 0, g3 = 0 }) {
    const o = (FX_SURF_OFFSET + slot * FX_SURF_STRIDE) * 4;
    data[o] = cx; data[o + 1] = cy; data[o + 2] = cz; data[o + 3] = heading;
    data[o + 4] = halfLen; data[o + 5] = halfWidth; data[o + 6] = kind; data[o + 7] = intensity;
    data[o + 8] = p0; data[o + 9] = p1; data[o + 10] = p2; data[o + 11] = p3;
    data[o + 12] = e0; data[o + 13] = e1; data[o + 14] = e2; data[o + 15] = e3;
    data[o + 16] = f0; data[o + 17] = f1; data[o + 18] = f2; data[o + 19] = f3;
    data[o + 20] = g0; data[o + 21] = g1; data[o + 22] = g2; data[o + 23] = g3;
  }

  function update({ camera, size, outHeight = size[1], jitterPx, time, lighting, wind = [3.5, 0], catActor = null, boatWaves = null, waveHits = null }) {
    let surfCount = 0;
    let slapInstances = 0;

    // 1. Cat water-surface effects (Item 4: wading leg/chest break + twin backwash trails,
    //    and swimming smooth V + thin rings with zero foam).
    if (catActor?.state.visible) {
      const cat = catActor.walker.cat;
      const inWater = Number.isFinite(cat.waterY) && cat.water > 0.008 && cat.air === 0;
      if (inWater) {
        const fwdX = Math.sin(cat.heading), fwdZ = Math.cos(cat.heading);
        const sideX = fwdZ, sideZ = -fwdX;
        // Wading: white foam break + two backwash foam trails behind the legs.
        if (state.catWaveFoam && cat.swim < 0.65 && (cat.waveHit > 0.02 || cat.backwash > 0.04 || cat.water > 0.025)) {
          const flX = cat.flow[0], flZ = cat.flow[1];
          const fl = Math.hypot(flX, flZ);
          const uFlowX = fl > 0.02 ? flX / fl : -fwdX;
          const uFlowZ = fl > 0.02 ? flZ / fl : -fwdZ;
          const flowAlong = uFlowX * fwdX + uFlowZ * fwdZ;
          const flowAcross = uFlowX * sideX + uFlowZ * sideZ;
          const legs = catActor.traceObjects?.legs ?? [];
          let e0 = 0.12, e1 = -0.05, e2 = 0.12, e3 = 0.05;
          let f0 = -0.11, f1 = -0.05, f2 = -0.11, f3 = 0.05;
          let g0 = cat.water, g1 = cat.water, g2 = cat.water, g3 = cat.water;
          if (legs.length >= 4) {
            const p0 = legs[0]?.pawWorld, p1 = legs[1]?.pawWorld, p2 = legs[2]?.pawWorld, p3 = legs[3]?.pawWorld;
            if (p0) { const dx = p0.x - cat.x, dz = p0.z - cat.z; e0 = dx * fwdX + dz * fwdZ; e1 = dx * sideX + dz * sideZ; g0 = Math.max(0, cat.waterY - p0.y); }
            if (p1) { const dx = p1.x - cat.x, dz = p1.z - cat.z; e2 = dx * fwdX + dz * fwdZ; e3 = dx * sideX + dz * sideZ; g1 = Math.max(0, cat.waterY - p1.y); }
            if (p2) { const dx = p2.x - cat.x, dz = p2.z - cat.z; f0 = dx * fwdX + dz * fwdZ; f1 = dx * sideX + dz * sideZ; g2 = Math.max(0, cat.waterY - p2.y); }
            if (p3) { const dx = p3.x - cat.x, dz = p3.z - cat.z; f2 = dx * fwdX + dz * fwdZ; f3 = dx * sideX + dz * sideZ; g3 = Math.max(0, cat.waterY - p3.y); }
          }
          const wadeVis = (1 - smooth(0.35, 0.65, cat.swim)) * clamp(cat.waveHit * 0.9 + cat.backwash * 0.85 + smooth(0.02, 0.14, cat.water) * 0.45, 0, 1);
          if (wadeVis > 0.02 && surfCount < MAX_SURFS) {
            writeSurf(surfCount++, {
              cx: cat.x, cy: cat.waterY, cz: cat.z, heading: cat.heading,
              halfLen: 0.95, halfWidth: 0.78, kind: 0, intensity: wadeVis,
              p0: cat.waveHit, p1: cat.backwash, p2: flowAlong, p3: flowAcross,
              e0, e1, e2, e3, f0, f1, f2, f3, g0, g1, g2, g3,
            });
          }
        }
        // Swimming: smooth V + thin concentric rings with NO foam (refs 40, 41).
        if (state.catSwimRings && cat.swim > 0.15 && surfCount < MAX_SURFS) {
          writeSurf(surfCount++, {
            cx: cat.x, cy: cat.waterY, cz: cat.z, heading: cat.heading,
            halfLen: 1.55, halfWidth: 1.15, kind: 1, intensity: smooth(0.15, 0.55, cat.swim),
            p0: Math.abs(cat.speed), p1: cat.swim, p2: catActor.wake?.body?.stroke ?? 0, p3: 0,
          });
        }
      }
    }

    // 2. Boat water-surface foam (Item 5: bow curl peeling into hull lace, beam-sea foam, wake crossing surf).
    if (state.boatFoam && boatWaves?.state.enabled && boatWaves.state.active) {
      const b = boatWaves.boat;
      const wetHull = smooth(0.05, 0.25, b.immersion);
      const slapPulse = Math.exp(-b.bowSlapAge * 2.2) * b.bowSlapStrength;
      const hullInt = wetHull * clamp(b.bowCurl * 0.95 + b.beamFoam * 0.85 + slapPulse * 0.65, 0, 1);
      if (hullInt > 0.02 && surfCount < MAX_SURFS) {
        writeSurf(surfCount++, {
          cx: b.x, cy: b.level, cz: b.z, heading: b.heading,
          halfLen: BOAT.length * 0.68, halfWidth: BOAT.beam * 1.15, kind: 2, intensity: hullInt,
          p0: b.bowCurl, p1: b.beamFoam, p2: b.beamSide, p3: Math.max(0, b.u),
          e0: slapPulse, e1: b.chop,
        });
      }
      if (b.surfCross > 0.04 && wetHull > 0.2 && surfCount < MAX_SURFS) {
        const fx = Math.sin(b.heading), fz = Math.cos(b.heading);
        const sternX = b.x - fx * (BOAT.length * 1.25);
        const sternZ = b.z - fz * (BOAT.length * 1.25);
        writeSurf(surfCount++, {
          cx: sternX, cy: b.level, cz: sternZ, heading: b.heading,
          halfLen: 3.4, halfWidth: 2.3, kind: 3, intensity: b.surfCross * wetHull,
          p0: b.surfCross, p1: b.breaking, p2: boatWaves.surfPhase(time), p3: Math.max(0, b.u),
        });
      }
    }

    // 3. Boat bow-slap spray (driven from shared waveHits "boat-slap" entries).
    for (let i = 0; i < MAX_SLAPS; i++) {
      const o = (FX_SLAP_OFFSET + i * FX_SLAP_STRIDE) * 4;
      data[o + 8] = 0; data[o + 9] = 0;
    }
    if (state.boatSpray && waveHits) {
      const hits = waveHits.active(time, activeHitsScratch);
      let slapCount = 0;
      for (let i = hits.length - 1; i >= 0 && slapCount < MAX_SLAPS; i--) {
        const h = hits[i];
        if (h.kind !== "boat-slap") continue;
        const age = time - h.time;
        if (age < 0 || age > 1.8) continue;
        // A rowing boat's slaps are mostly weak (0.1-0.3): even those throw
        // a visible fan of drops and a few torn sheets off the stem.
        const eff = clamp(0.3 + h.strength * 1.2, 0.3, 1.35);
        const count = Math.ceil(SLAP_BASE_SLOTS * eff);
        const o = (FX_SLAP_OFFSET + slapCount * FX_SLAP_STRIDE) * 4;
        data[o] = h.x; data[o + 1] = h.y; data[o + 2] = h.z; data[o + 3] = h.time;
        data[o + 4] = h.dx; data[o + 5] = h.dz; data[o + 6] = eff; data[o + 7] = boatWaves?.boat?.u ?? 1.2;
        data[o + 8] = slapInstances; data[o + 9] = count; data[o + 10] = (h.id * 0.618034) % 1; data[o + 11] = 0;
        slapInstances += count;
        slapCount++;
      }
    }

    state.activeSurfs = surfCount;
    state.activeSlapSpray = slapInstances;
    if (surfCount === 0 && slapInstances === 0) return;

    const m = buildCameraMatrices(camera, size[0], size[1], jitterPx);
    data.set(m.viewProj, 0);
    const windSpd = Math.hypot(wind[0], wind[1]);
    const storm = smooth(7, 14, windSpd);
    const scale = size[1] / (2 * Math.tan((m.fovDeg * Math.PI) / 360));
    const foam = lighting?.foamLight ?? [0.85, 0.88, 0.92];
    const skyUp = lighting?.skySH ? evalSkySH([0, 1, 0], lighting.skySH) : foam;
    const sw = lighting?.sunWorld ?? [0.4, 0.8, 0.4];

    data[16] = time;
    data[17] = lighting?.night ?? 0;
    data[18] = storm;
    data[19] = scale;
    data[20] = size[0];
    data[21] = size[1];
    data[22] = Math.max(8, (72 * size[1]) / 1101);
    data[23] = outHeight / size[1];
    data[24] = foam[0]; data[25] = foam[1]; data[26] = foam[2]; data[27] = 0;
    data[28] = sw[0]; data[29] = sw[1]; data[30] = -sw[2]; data[31] = 0;
    data[32] = camera.eye[0]; data[33] = camera.eye[1]; data[34] = camera.eye[2]; data[35] = state.sheets ? 1 : 0;
    data[36] = skyUp[0]; data[37] = skyUp[1]; data[38] = skyUp[2]; data[39] = surfCount;

    buf.write(data, 0);
  }

  function draw(pass) {
    if (state.activeSurfs > 0) pass.draw(surfDraw, { instances: state.activeSurfs });
    if (state.activeSlapSpray > 0) pass.draw(sprayDraw, { instances: state.activeSlapSpray });
  }

  return {
    state,
    probe: { data },
    update,
    draw,
  };
}
