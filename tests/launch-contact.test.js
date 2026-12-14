// Reproduce a *held* push, never force launch(). Each prop is single-use.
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

function replay(seed, angle, hz) {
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
  const p = places.layout.find(p => p.id === "boat");
  const r = createBoatRide({ landmark: p, sea, bed: walker.bed, solids: walker.solids });
  walker.ride = r;
  r.attachHull(places.boatHull);
  r.wake();
  const { cat, camera } = walker;
  const yaw = p.facing + angle * Math.PI / 4;
  cat.x = p.x - 3 * Math.sin(yaw);
  cat.z = p.z - 3 * Math.cos(yaw);
  cat.y = walker.surface(cat.x, cat.z);
  cat.heading = camera.yaw = yaw;
  camera.targetY = cat.y;
  let prev, launch = null, maxStep = 0, maxTurn = 0;
  for (let i = 0; i < 6 * hz; i++) {
    const time = i / hz;
    modes.update(time, wind);
    sea.set(time, swell, wind);
    walker.update(1 / hz, { move: [0, time > 40 / 60 && time < 185 / 60 ? 1 : 0] });
    if (launch === null && r.ride.state === "launching") {
      launch = i;
      assert.equal(r.ride.pose.phase, "rock");
      assert.ok(r.ride.pose.y > 0);
    }
    if (time > 40 / 60) {
      maxStep = Math.max(maxStep, Math.hypot(camera.x - prev.x, camera.y - prev.y, camera.z - prev.z));
      const d = camera.azimuth - prev.azimuth;
      maxTurn = Math.max(maxTurn, Math.abs(camera.pitch - prev.pitch), Math.abs(Math.atan2(Math.sin(d), Math.cos(d))));
    }
    prev = { ...camera };
  }
  return { seed, angle, hz, launch, maxStep, degrees: maxTurn * 180 / Math.PI };
}

const sweep = process.env.BOAT_SWEEP === "1";
for (const angle of sweep ? [0,1,2,3,4,5,6,7] : [2,4]) {
  test(`camera continuity at boat approach ${angle * 45} degrees`, () => {
    const result = replay(1847, angle, 60);
    if (sweep) console.log(JSON.stringify(result));
    if (angle === 2 || angle === 4) assert.notEqual(result.launch, null);
    assert.ok(result.maxStep < 0.15 && result.degrees < 5, JSON.stringify(result));
  });
}
