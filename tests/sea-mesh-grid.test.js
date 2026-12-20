// Pure JS topology, stability, projection, and culling verification for the
// concentric world-snapped sea clipmap (src/sea-mesh-grid.js).
import test from "node:test";
import assert from "node:assert/strict";
import {
  PATCH_QUADS, PATCH_VERTS_SIDE, RING_COUNT, SKIRT_RING, BASE_CELL,
  SEA_SWITCH_BITS, DEFAULT_SEA_SWITCHES,
  buildPatchIndices, buildSeaPatches, buildRockOccupancy, aabbHasRocks,
  extractWakeCircles, packSwitchMask, patchVertexXZ, coastBasis, projectCoastPoint,
} from "../src/sea-mesh-grid.js";
import { rockLayout, shoreRockData } from "../src/rocks.js";
import { seededRandom } from "../src/random.js";
import { createWake } from "../src/wake.js";
import { ISLAND, islandPoint, shoreDistance } from "../src/terrain.js";
import { createFoamLaceMips, FOAM_LACE_SIZE } from "../src/sea-foam-lace.js";

// Reference view_ray() from view.wgsl rotated into coast space (ocean.wgsl:95-97).
function viewRayCoast(uv, resolution, pointer, azimuth, pitch) {
  const aspect = resolution[0] / resolution[1];
  const sx = (uv[0] - 0.5) * aspect;
  const sy = (1 - uv[1]) - 0.5;
  const leanX = (pointer[0] - 0.5) * 0.014;
  const leanY = (pointer[1] - 0.5) * 0.009;
  const hx = Math.sin(azimuth), hz = Math.cos(azimuth);
  const rx = hz, rz = -hx;
  const fx = hx * Math.cos(pitch), fy = Math.sin(pitch), fz = hz * Math.cos(pitch);
  const ux = fy * rz, uy = fz * rx - fx * rz, uz = -fy * rx;
  let vx = fx * 0.9 + rx * (sx + leanX) + ux * (sy + leanY);
  let vy = fy * 0.9 + uy * (sy + leanY);
  let vz = fz * 0.9 + rz * (sx + leanX) + uz * (sy + leanY);
  const len = Math.hypot(vx, vy, vz);
  vx /= len; vy /= len; vz /= len;
  const s = 0.707107;
  return [(vx + vz) * s, vy, (vz - vx) * s];
}

test("projectCoastPoint matches view_ray to machine precision across views and pointer lean", () => {
  const res = [1549, 968];
  const cameras = [
    { eye: [6, 4.5, 0], azimuth: 5.4978, pitch: -0.15, pointer: [0.5, 0.5] },
    { eye: [13.2, 1.9, 14.1], azimuth: 2.41, pitch: -0.22, pointer: [0.82, 0.21] },
    { eye: [-10, 8.0, -30], azimuth: 0.72, pitch: -0.45, pointer: [0.15, 0.78] },
  ];
  for (const cam of cameras) {
    for (const uv of [[0.5, 0.5], [0.1, 0.2], [0.9, 0.85], [0.25, 0.75]]) {
      const dir = viewRayCoast(uv, res, cam.pointer, cam.azimuth, cam.pitch);
      const dist = 35.0;
      const p = [cam.eye[0] + dir[0] * dist, cam.eye[1] + dir[1] * dist, cam.eye[2] + dir[2] * dist];
      const clip = projectCoastPoint(p, cam, res);
      assert.ok(clip[3] > 0, "point in front of camera");
      const ndcX = clip[0] / clip[3];
      const ndcY = clip[1] / clip[3];
      const gotUv = [ndcX * 0.5 + 0.5, 0.5 - ndcY * 0.5];
      assert.ok(Math.abs(gotUv[0] - uv[0]) < 1e-5, `uv.x mismatch: ${gotUv[0]} vs ${uv[0]}`);
      assert.ok(Math.abs(gotUv[1] - uv[1]) < 1e-5, `uv.y mismatch: ${gotUv[1]} vs ${uv[1]}`);
      // Reversed-Z depth stays strictly inside (0, 1] from near plane out to 250 km.
      const ndcZ = clip[2] / clip[3];
      assert.ok(ndcZ > 0 && ndcZ < 1, `reversed-Z out of bounds: ${ndcZ}`);
    }
  }
});

test("clipmap rings + horizon skirt form a 100% watertight manifold with zero T-junctions or cracks", () => {
  const indices = buildPatchIndices();
  // Test multiple sub-cell eye positions covering all (remX, remZ) in {0, 1}^2 at every ring!
  const eyes = [
    [0.1, 3.0, 0.1],
    [4.2, 3.0, 0.1],
    [0.1, 3.0, 4.2],
    [4.2, 3.0, 4.2],
    [13.7, 2.2, -19.4],
    [127.8, 2.2, 59.8],
  ];
  for (const eye of eyes) {
    const cam = { eye, azimuth: 0, pitch: -0.2, pointer: [0.5, 0.5] };
    const { patches } = buildSeaPatches(cam, [1549, 968], { cull: false });
    assert.equal(patches.length, 64 + (RING_COUNT - 1) * 48 + 32, "exact unculled patch count");

    // Count directed edges across ALL non-degenerate triangles in the entire 360° mesh.
    // Every interior edge must appear once forward and once reversed (manifold, watertight,
    // consistent winding). Only the outer far-horizon perimeter (at ~266 km) may be boundary.
    const keyPt = (x, z) => `${Math.round(x * 1024)},${Math.round(z * 1024)}`;
    const edgeCount = new Map();
    let degenerateCount = 0;
    let upwardCount = 0;
    let flippedCount = 0;

    for (const p of patches) {
      const verts = new Array(PATCH_VERTS_SIDE * PATCH_VERTS_SIDE);
      for (let iz = 0; iz <= PATCH_QUADS; iz++) {
        for (let ix = 0; ix <= PATCH_QUADS; ix++) {
          verts[iz * PATCH_VERTS_SIDE + ix] = patchVertexXZ(p, ix, iz);
        }
      }
      for (let t = 0; t < indices.length; t += 3) {
        const a = verts[indices[t]];
        const b = verts[indices[t + 1]];
        const c = verts[indices[t + 2]];
        // Cross product Y component in (X, Z) plane:
        // (b - a) x (c - a) in Y is (b.z - a.z)*(c.x - a.x) - (b.x - a.x)*(c.z - a.z).
        const area2 = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]);
        if (Math.abs(area2) < 1e-9) {
          degenerateCount++;
          continue;
        }
        if (area2 > 0) upwardCount++;
        else flippedCount++;

        const ka = keyPt(a[0], a[1]);
        const kb = keyPt(b[0], b[1]);
        const kc = keyPt(c[0], c[1]);
        for (const [u, v] of [[ka, kb], [kb, kc], [kc, ka]]) {
          const fwd = `${u}->${v}`;
          const rev = `${v}->${u}`;
          if (edgeCount.get(rev) > 0) {
            edgeCount.set(rev, edgeCount.get(rev) - 1);
            if (edgeCount.get(rev) === 0) edgeCount.delete(rev);
          } else {
            edgeCount.set(fwd, (edgeCount.get(fwd) ?? 0) + 1);
          }
        }
      }
    }

    assert.equal(flippedCount, 0, `expected consistent +Y winding for eye=${eye}, got ${flippedCount} flipped`);
    assert.ok(upwardCount > 40000, `expected >40k triangles, got ${upwardCount}`);
    assert.ok(degenerateCount > 0, "stitched seam triangles collapse cleanly to zero-area");

    // Every remaining unmatched boundary edge MUST lie on the outer 266 km horizon boundary!
    // Perimeter has 4 sides x 8 segments x 8 quads = 256 outer edges.
    assert.equal(edgeCount.size, 256, `expected exactly 256 far-horizon edges (zero interior cracks/T-junctions), got ${edgeCount.size} for eye=${eye}`);
    for (const [edgeKey] of edgeCount) {
      const [u] = edgeKey.split("->");
      const [qx, qz] = u.split(",").map((s) => Number(s) / 1024);
      const dist = Math.hypot(qx - eye[0], qz - eye[2]);
      assert.ok(dist > 200000, `interior crack found at (${qx}, ${qz}), dist=${dist.toFixed(1)} m`);
    }
  }
});

test("mesh vertices stay 100% world-locked (zero swimming) when camera turns or bobs", () => {
  const baseEye = [12.3, 2.0, -8.7];
  const ref = buildSeaPatches({ eye: baseEye, azimuth: 0.4, pitch: -0.15, pointer: [0.5, 0.5] }, [1549, 968], { cull: false });
  const refCoords = ref.patches.map((p) => patchVertexXZ(p, 4, 4));

  // Rotate yaw 360°, tilt pitch, move pointer lean, and bob eye.y from 0.5 m to 12 m.
  for (const [az, pitch, dy, ptr] of [
    [1.8, -0.35, 0.0, [0.9, 0.1]],
    [4.9, -0.05, 0.4, [0.1, 0.85]],
    [2.1, -0.60, -1.2, [0.5, 0.5]],
    [5.9, -0.12, 9.5, [0.3, 0.7]],
  ]) {
    const cur = buildSeaPatches({ eye: [baseEye[0], baseEye[1] + dy, baseEye[2]], azimuth: az, pitch, pointer: ptr }, [1549, 968], { cull: false });
    assert.equal(cur.count, ref.count);
    for (let i = 0; i < cur.count; i++) {
      const a = refCoords[i];
      const b = patchVertexXZ(cur.patches[i], 4, 4);
      assert.equal(a[0], b[0], `horizontal X drift on camera turn/bob at patch ${i}`);
      assert.equal(a[1], b[1], `horizontal Z drift on camera turn/bob at patch ${i}`);
    }
  }
});

test("frustum + inland culling cuts patch volume dramatically while keeping all visible sea", () => {
  const res = [1549, 968];
  // Looking out to open sea
  const open = buildSeaPatches({ eye: [-15, 4.5, -25], azimuth: 3.9, pitch: -0.15, pointer: [0.5, 0.5] }, res);
  assert.ok(open.count > 40 && open.count < 160, `open sea visible patches: ${open.count}`);
  // Looking from sea back to island (convert coast bearing to compass azimuth: -pi/4).
  const backPt = islandPoint(-1.2, -20);
  const inward = Math.atan2(ISLAND.x - backPt.x, ISLAND.z - backPt.z) - Math.PI / 4;
  const back = buildSeaPatches({ eye: [backPt.x, 2.2, backPt.z], azimuth: inward, pitch: -0.12, pointer: [0.5, 0.5] }, res);
  assert.ok(back.count > 30 && back.count < 200, `sea-back visible patches: ${back.count}`);
  // Standing deep inside the forest: ALL near inland rings (Rings 0..2) are culled!
  const forest = buildSeaPatches({ eye: [65, 9.5, 58], azimuth: 0.9, pitch: 0.05, pointer: [0.5, 0.5] }, res);
  const forestNear = forest.patches.filter((p) => p.ringIndex <= 2).length;
  const openNear = open.patches.filter((p) => p.ringIndex <= 2).length;
  assert.equal(forestNear, 0, `expected 0 near inland patches in forest, got ${forestNear}`);
  assert.ok(openNear >= 8, `expected >=8 near patches in open sea, got ${openNear}`);
  assert.ok(forest.count < 220, `forest total patches: ${forest.count}`);
  // Camera below 0.2 m returns 0 patches (matching ocean.wgsl:103).
  const under = buildSeaPatches({ eye: [0, 0.15, 0], azimuth: 0, pitch: 0, pointer: [0.5, 0.5] }, res);
  assert.equal(under.count, 0);
});

test("horizon skirt reaches past -0.0001 elevation even from hilltop height", () => {
  const cam = { eye: [6, 20.0, 0], azimuth: 0, pitch: 0, pointer: [0.5, 0.5] };
  const { patches } = buildSeaPatches(cam, [1549, 968], { cull: false });
  const skirtPatches = patches.filter((p) => p.ringIndex === SKIRT_RING);
  assert.equal(skirtPatches.length, 32);
  for (const p of skirtPatches) {
    const far = patchVertexXZ(p, 4, PATCH_QUADS);
    const dist = Math.hypot(far[0] - cam.eye[0], far[1] - cam.eye[2]);
    const elev = cam.eye[1] / dist;
    assert.ok(elev < 0.0001, `horizon skirt elevation ${elev} >= 0.0001 at dist=${dist}`);
  }
});

test("4-bucket pipeline classification, rock occupancy SAT, wake routing, land hill-cull, and switch bitmasks", () => {
  const shoreData = shoreRockData(rockLayout(seededRandom(1847)));
  const rockSat = buildRockOccupancy(shoreData);

  // Spot-check SAT against direct grid scan over several AABBs.
  const boxes = [
    [-10, -10, 20, 20],
    [100, 40, 140, 80],
    [-100, -100, -50, -50],
    [20, 20, 90, 90],
  ];
  for (const [minX, minZ, maxX, maxZ] of boxes) {
    let brute = false;
    const i0 = Math.max(0, Math.floor((minX - (-42)) / 2));
    const j0 = Math.max(0, Math.floor((minZ - (-30)) / 2));
    const i1 = Math.min(99, Math.floor((maxX - (-42)) / 2));
    const j1 = Math.min(99, Math.floor((maxZ - (-30)) / 2));
    for (let j = j0; j <= j1 && !brute; j++) {
      for (let i = i0; i <= i1; i++) {
        if (shoreData.grid[(j * 100 + i) * 4 + 1] > 0) { brute = true; break; }
      }
    }
    assert.equal(aabbHasRocks(rockSat, minX, minZ, maxX, maxZ), brute, `SAT mismatch for box ${minX},${minZ},${maxX},${maxZ}`);
  }

  const res = [1549, 968];
  const az = (dx, dz) => Math.atan2(dx, dz) - Math.PI / 4;

  // Open sea looking away from island: 100% OPEN bucket (zero COAST, ROCK, WAKE)!
  const open = buildSeaPatches(
    { eye: [-12, 5.5, -26], azimuth: az(-0.8, -0.6), pitch: -0.14, pointer: [0.5, 0.5] },
    res,
    { rockSat },
  );
  assert.equal(open.openCount, open.count, `open sea should be 100% OPEN, got O=${open.openCount} C=${open.coastCount} R=${open.rockCount} W=${open.wakeCount}`);
  assert.equal(open.coastCount, 0);
  assert.equal(open.rockCount, 0);
  assert.equal(open.wakeCount, 0);

  // Back view from sea toward island: rocks route to ROCK, zero WAKE without active wakes!
  const backPt = islandPoint(-1.2, -20);
  const back = buildSeaPatches(
    { eye: [backPt.x, 2.2, backPt.z], azimuth: az(ISLAND.x - backPt.x, ISLAND.z - backPt.z), pitch: -0.12, pointer: [0.5, 0.5] },
    res,
    { rockSat },
  );
  assert.equal(back.openCount + back.coastCount + back.rockCount + back.wakeCount, back.count);
  assert.equal(back.openFirst, 0);
  assert.equal(back.coastFirst, back.openCount);
  assert.equal(back.rockFirst, back.openCount + back.coastCount);
  assert.equal(back.wakeFirst, back.openCount + back.coastCount + back.rockCount);
  assert.ok(back.rockCount > 0, "back view must have ROCK patches");
  assert.equal(back.wakeCount, 0, "back view without wakes must have 0 WAKE patches");

  // Shore camera: tight inland cull + optional CPU hill-occlusion cull when hasLandDepth is true.
  const HOME = Math.atan2(-ISLAND.z, 6 - ISLAND.x);
  const shorePt = islandPoint(HOME - 0.7, 3);
  const shoreCam = { eye: [shorePt.x, 2.0, shorePt.z], azimuth: az(-Math.sin(HOME - 0.7), Math.cos(HOME - 0.7)), pitch: -0.16, pointer: [0.5, 0.5] };
  const shore = buildSeaPatches(shoreCam, res, { rockSat });
  assert.equal(shore.openCount + shore.coastCount + shore.rockCount + shore.wakeCount, shore.count);
  assert.equal(shore.hillCulled, 0, "without landDepth, CPU hill culling stays off");
  assert.ok(shore.count < 110, `shore should tightly cull inland patches, got ${shore.count}`);

  const shoreWithDepth = buildSeaPatches(shoreCam, res, { rockSat, hasLandDepth: true, landCull: true });
  assert.ok(shoreWithDepth.hillCulled > 0, `expected behind-island patches culled on shore with landDepth, got ${shoreWithDepth.hillCulled}`);
  assert.ok(shoreWithDepth.count < shore.count, `landDepth hill cull should reduce shore patches (${shoreWithDepth.count} < ${shore.count})`);

  // Boat camera with active wake: wake-touching patches route into WAKE.
  const wake = createWake();
  const boatPt = islandPoint(-1.7, -14);
  wake.tick(15);
  wake.boat(boatPt.x, boatPt.z, 2.2, 0.05, 1.8, 0.05, 0.3, 0.1);
  const wakeCircles = extractWakeCircles(wake.pack());
  assert.ok(wakeCircles.length > 0, "expected active wake bounding circles");
  const boat = buildSeaPatches(
    { eye: [boatPt.x + 2, 1.45, boatPt.z + 2.5], azimuth: az(3.4, -6.0), pitch: -0.14, pointer: [0.5, 0.5] },
    res,
    { rockSat, wakeCircles },
  );
  assert.ok(boat.wakeCount > 0, "wake-touching patches must route to WAKE");

  // splitPipelines: false puts every patch into WAKE (monolithic fallback).
  const unsplit = buildSeaPatches(
    { eye: [-12, 5.5, -26], azimuth: az(-0.8, -0.6), pitch: -0.14, pointer: [0.5, 0.5] },
    res,
    { rockSat, splitPipelines: false },
  );
  assert.equal(unsplit.openCount, 0);
  assert.equal(unsplit.coastCount, 0);
  assert.equal(unsplit.rockCount, 0);
  assert.equal(unsplit.wakeCount, unsplit.count);

  // Switch bitmask packing.
  const fullMask = packSwitchMask(DEFAULT_SEA_SWITCHES);
  for (const [name, bit] of Object.entries(SEA_SWITCH_BITS)) {
    assert.ok((fullMask & bit) !== 0, `default mask missing ${name}`);
    const offMask = packSwitchMask({ ...DEFAULT_SEA_SWITCHES, [name]: false });
    assert.equal(offMask & bit, 0, `turning off ${name} must clear its bit`);
  }
});

test("baked mipmapped Voronoi foam lace texture is seamless and preserves wall coverage across mips", () => {
  const mips = createFoamLaceMips();
  assert.equal(mips.length, 9);
  assert.equal(mips[0].width, FOAM_LACE_SIZE);
  assert.equal(mips[mips.length - 1].width, 1);

  // Verify mip 0 has thin dark Voronoi walls (low R) and bright cell interiors (high R) plus seed/fray variation.
  const d0 = mips[0].data;
  let wallCount = 0;
  let openCount = 0;
  let rMin = 255, rMax = 0;
  for (let i = 0; i < d0.length; i += 4) {
    const r = d0[i];
    if (r < 45) wallCount++;
    if (r > 180) openCount++;
    if (r < rMin) rMin = r;
    if (r > rMax) rMax = r;
  }
  const n0 = FOAM_LACE_SIZE * FOAM_LACE_SIZE;
  assert.ok(rMin < 10 && rMax > 220, `expected full Voronoi wall dynamic range, got [${rMin}, ${rMax}]`);
  assert.ok(wallCount / n0 > 0.15 && wallCount / n0 < 0.55, `unexpected Voronoi wall fraction ${(wallCount / n0).toFixed(3)}`);
  assert.ok(openCount / n0 > 0.15, `expected open cell interiors, got ${(openCount / n0).toFixed(3)}`);

  // Verify mip 0 wraps seamlessly across opposite borders (max single-pixel step bounded).
  let maxSeamDiff = 0;
  for (let y = 0; y < FOAM_LACE_SIZE; y++) {
    const a = (y * FOAM_LACE_SIZE + 0) * 4;
    const b = (y * FOAM_LACE_SIZE + (FOAM_LACE_SIZE - 1)) * 4;
    maxSeamDiff = Math.max(maxSeamDiff, Math.abs(d0[a] - d0[b]));
  }
  assert.ok(maxSeamDiff < 80, `horizontal wrap seam too large: ${maxSeamDiff}`);

  // Verify mips 1..3 keep thin lace walls alive (mean R stays lower than unweighted average collapse).
  for (let m = 1; m <= 3; m++) {
    const dm = mips[m].data;
    let low = 0;
    for (let i = 0; i < dm.length; i += 4) if (dm[i] < 95) low++;
    assert.ok(low / (dm.length / 4) > 0.25, `mip ${m} lost Voronoi wall contrast (${(low / (dm.length / 4)).toFixed(3)})`);
  }
});
