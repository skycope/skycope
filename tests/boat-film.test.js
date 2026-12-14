// What filming the boat in a browser found (scripts/boat-film.mjs, seed 1847),
// held here in Node: each test replays the moment with the walker's own
// update and asserts the number that was wrong on film. None of them force a
// launch or write the camera after the first frame.
import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { createForest } from "../src/forest.js";
import { createPlaces } from "../src/places.js";
import { createWalker } from "../src/walker.js";
import { createSea } from "../src/sea-surface.js";
import { createWaveModes } from "../src/wave-modes.js";
import { swellUniform } from "../src/swell.js";
import { createBoatRide } from "../src/boat-ride.js";
import { capsule } from "../src/blockers.js";
import { HULL, STATION, halfBreadth } from "../src/boat-forms.js";

const HZ = 60, H = HULL.half;

// A fresh island, walker and boat (each prop is single-use).
function world(seed = 1847) {
  const land = new THREE.Group();
  const { obstacles } = createForest(land, seed);
  const places = createPlaces(land, seed, { shared: land.userData.forestShared });
  obstacles.trunks.push(...places.obstacles.trunks);
  obstacles.domes.push(...places.obstacles.domes);
  obstacles.blockers = places.blockers;
  const modes = createWaveModes(seed);
  const sea = createSea(seed, modes.data);
  const wind = [4, 2], swell = swellUniform(seed, wind);
  const walker = createWalker(obstacles, sea, null);
  const landmark = places.layout.find((p) => p.id === "boat");
  const ride = createBoatRide({ landmark, sea, bed: walker.bed, solids: walker.solids });
  walker.ride = ride;
  ride.attachHull(places.boatHull);
  let frame = 0;
  // One rendered frame; returns the camera's step (m) and turn (degrees).
  const step = (input = {}) => {
    const time = frame++ / HZ;
    modes.update(time, wind);
    sea.set(time, swell, wind);
    const c = walker.camera, before = { x: c.x, y: c.y, z: c.z, azimuth: c.azimuth, pitch: c.pitch };
    walker.update(1 / HZ, { move: [0, 0], ...input });
    const d = c.azimuth - before.azimuth;
    return {
      moved: Math.hypot(c.x - before.x, c.y - before.y, c.z - before.z),
      turned: Math.max(Math.abs(c.pitch - before.pitch), Math.abs(Math.atan2(Math.sin(d), Math.cos(d)))) * 180 / Math.PI,
    };
  };
  const put = (x, z, yaw) => {
    const { cat, camera } = walker;
    cat.x = x;
    cat.z = z;
    cat.y = walker.surface(x, z);
    cat.heading = camera.yaw = yaw;
    cat.speed = 0;
    camera.targetY = cat.y;
  };
  // Boat-frame (across, along) to the world.
  const at = (x, z) => {
    const s = ride.state, fx = Math.sin(s.heading), fz = Math.cos(s.heading);
    return [s.x + fx * z + fz * x, s.z + fz * z - fx * x];
  };
  return { walker, ride, landmark, step, put, at };
}

test("the boat's deck is not ground to the boom: a cat that hopped out over the bow keeps its camera", () => {
  const { walker, ride, step, put, at } = world();
  ride.wake(false);
  // Just ahead of the stem, looking the way the bow points: the whole hull
  // lies under the boom behind it.
  put(...at(0, H + 0.7), ride.state.heading);
  step();
  for (let i = 0; i < 3 * HZ; i++) step();
  // (Filmed: the arm at 0.125 of its 7.2 m, the lens inside the boat.)
  assert.ok(walker.camera.arm > 0.7, `the arm drew in to ${walker.camera.arm.toFixed(2)}`);
});

test("a shot that yields hands the boom back where it found it, without a jolt", () => {
  const { walker, landmark, step, put } = world();
  const yaw = landmark.facing + Math.PI;
  put(landmark.x - Math.sin(yaw) * 14, landmark.z - Math.cos(yaw) * 14, yaw + Math.PI / 2);
  step();
  for (let i = 0; i < HZ; i++) step();
  const home = { elevation: walker.camera.elevation, distance: walker.camera.distance };
  // A ceremony's wide shot: high and close, then the player walks on.
  walker.freeCamera(true);
  walker.orbit(0, 0.76 - home.elevation);
  for (let i = 0; i < 2 * HZ; i++) step();
  assert.ok(walker.camera.elevation > 0.7);
  walker.freeCamera(false);
  walker.settleTo(home);
  let worst = 0;
  for (let i = 0; i < 4 * HZ; i++) worst = Math.max(worst, step().turned);
  // (Filmed: the launch watched from 43 degrees up, for good.)
  assert.ok(Math.abs(walker.camera.elevation - home.elevation) < 0.03, `left at ${walker.camera.elevation.toFixed(2)} rad`);
  assert.ok(worst < 1.2, `turned ${worst.toFixed(2)} degrees in a frame`);
  // A drag takes it back from the hand-over at once.
  walker.freeCamera(true);
  walker.orbit(0, 0.4);
  for (let i = 0; i < HZ; i++) step();
  walker.freeCamera(false);
  walker.settleTo(home);
  walker.orbit(0, 0);
  for (let i = 0; i < 2 * HZ; i++) step();
  assert.ok(walker.camera.elevation > home.elevation + 0.3, "the viewer's own aim is kept");
});

test("aboard, a timber passing through the pivot eases the lens in: no cut", () => {
  const { walker, ride, step, put, at } = world();
  ride.wake(false);
  put(...at(-1.6, 0), ride.state.heading + Math.PI / 2);
  step();
  let aboard = false, worst = 0;
  for (let i = 0; i < 4 * HZ && !aboard; i++) {
    step({ move: [0, 1] });
    aboard = ride.ride.state === "aboard";
  }
  assert.ok(aboard, "the cat boarded by pushing at the hull");
  for (let i = 0; i < 2 * HZ; i++) step();
  // A pile the width of the mooring post, standing a step from the hull's
  // middle on the lens's side of it.
  const v = ride.view, c = walker.camera;
  const d = Math.hypot(c.x - v.x, c.z - v.z);
  const px = v.x + ((c.x - v.x) / d) * 0.45, pz = v.z + ((c.z - v.z) / d) * 0.45;
  const pile = capsule({ x: px, y: -1, z: pz }, { x: px, y: 4, z: pz }, 0.09);
  walker.solids.addBody(pile);
  for (let i = 0; i < HZ; i++) worst = Math.max(worst, step().moved);
  // (Filmed at the mooring post: 6.96 m and 57.6 degrees in one frame.)
  assert.ok(worst < 0.4, `the lens moved ${worst.toFixed(2)} m in a frame`);
});

test("the cat comes over the gunwale where it is and walks to its station; the look does not step", () => {
  for (const side of [-1, 1]) {
    const { walker, ride, step, put, at } = world();
    ride.wake(false);
    put(...at(1.6 * side, -0.4), ride.state.heading - side * Math.PI / 2);
    step();
    const { cat } = walker;
    let from = null, landed = null, turned = 0, catStep = 0, last = [cat.x, cat.y, cat.z];
    for (let i = 0; i < 8 * HZ; i++) {
      const state = ride.ride.state;
      const moved = step({ move: [0, state === "waiting" ? 1 : 0] });
      if (state === "waiting" && ride.ride.state === "boarding") from = [cat.x, cat.z];
      if (from) {
        turned = Math.max(turned, moved.turned);
        catStep = Math.max(catStep, Math.hypot(cat.x - last[0], cat.y - last[1], cat.z - last[2]));
      }
      if (state === "boarding" && ride.ride.state === "aboard") landed = [cat.x, cat.z];
      last = [cat.x, cat.y, cat.z];
    }
    assert.ok(from && landed, `side ${side}: boarded`);
    // (It used to fly to the bow from wherever it was: 2 m sideways.)
    assert.ok(Math.hypot(landed[0] - from[0], landed[1] - from[1]) < 1.5, `side ${side}: a ${Math.hypot(landed[0] - from[0], landed[1] - from[1]).toFixed(2)} m leap`);
    const station = at(STATION.x, STATION.z);
    assert.ok(Math.hypot(cat.x - station[0], cat.z - station[1]) < 0.1, `side ${side}: at its station`);
    assert.ok(catStep < 0.16, `side ${side}: the cat moved ${catStep.toFixed(3)} m in a frame`);
    // (Filmed: the look stepped 3.2 degrees on the first frame of the hop.)
    assert.ok(turned < 1.5, `side ${side}: the look turned ${turned.toFixed(2)} degrees in a frame`);
  }
});

test("the launching hull never rolls or slides through the cat that pushed it", () => {
  for (const angle of [180, 90, 270]) {
    const { walker, ride, landmark, step, put } = world();
    ride.wake();
    const yaw = landmark.facing + angle * Math.PI / 180;
    put(landmark.x - 3 * Math.sin(yaw), landmark.z - 3 * Math.cos(yaw), yaw);
    step();
    const { cat } = walker;
    let launched = -1, worst = Infinity, catStep = 0, last = [cat.x, cat.z];
    for (let i = 0; i < 16 * HZ && !ride.afloat; i++) {
      // The player holds forward all the way down the beach.
      step({ move: [0, 1] });
      if (launched < 0 && ride.ride.state === "launching") launched = i;
      if (launched >= 0 && i > launched + 0.5 * HZ) {
        const p = ride.ride.pose, fx = Math.sin(p.heading), fz = Math.cos(p.heading);
        const u = (cat.x - p.x) * fx + (cat.z - p.z) * fz, v = (cat.x - p.x) * fz - (cat.z - p.z) * fx;
        if (Math.abs(u) < H && cat.y < p.y + 1) worst = Math.min(worst, Math.abs(v) - halfBreadth(u / H));
        catStep = Math.max(catStep, Math.hypot(cat.x - last[0], cat.z - last[1]));
      }
      last = [cat.x, cat.z];
    }
    if (angle === 180) assert.ok(launched >= 0, "the push launched it");
    if (launched < 0) continue;
    // (Filmed at 180 degrees: the cat inside the bow as the hull came over.)
    assert.ok(worst > 0.1, `${angle} degrees: the cat was ${(-worst).toFixed(2)} m inside the hull`);
    assert.ok(catStep < 0.2, `${angle} degrees: the cat was moved ${catStep.toFixed(2)} m in a frame`);
  }
});
