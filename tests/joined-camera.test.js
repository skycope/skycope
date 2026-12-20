// The joined page's follow camera: framed as live's at rest (higher and
// closer than the timing views' fixed cameras), and never inside a bush.
import assert from "node:assert/strict";
import test from "node:test";
import { CAMERA, createWalker } from "../src/walker.js";
import { ISLAND_WORLD } from "../src/world.js";
import { groundHeight } from "../src/terrain.js";

const IDLE = { move: [0, 0], run: false, jump: false };

// A walker on the island with the cat at (x, z) facing heading, settled for
// `seconds`; obstacles: just the crowns given.
function settled(x, z, heading, canopies, crowns, seconds = 3) {
  const spot = { x, z, heading };
  const world = { ...ISLAND_WORLD, get spawn() { return spot; } };
  const walker = createWalker({ trunks: [], domes: [], flowers: [], canopies }, null, null, world);
  walker.crowns = crowns;
  walker.home();
  for (let t = 0; t < seconds; t += 1 / 60) walker.update(1 / 60, IDLE, null);
  return walker;
}
const inside = (c, cam) => Math.hypot(cam.x - c.x, cam.y - c.y, cam.z - c.z) - c.r * 0.8;

test("the follow camera starts at live's boom and looks down on the cat", () => {
  // Live settles here at about -11° (the timing views' boom gave -5°).
  const w = settled(37.1, 85.9, 0.6, [], true);
  assert.equal(w.camera.elevation, CAMERA.elevation);
  assert.equal(w.camera.distance, CAMERA.distance);
  const pitchDeg = (w.camera.pitch * 180) / Math.PI;
  assert.ok(pitchDeg < -9.5, `looks down on the cat (pitch ${pitchDeg.toFixed(1)}°)`);
  const back = Math.hypot(w.camera.x - w.cat.x, w.camera.z - w.cat.z);
  assert.ok(back < 3.6, `close behind it (${back.toFixed(2)} m)`);
});

test("the follow camera keeps its lens out of a bush's crown", () => {
  // Where the lens settles with nothing there, a big bush (a crown 1.4 m
  // across, the kind that filled the screen dark green in Sky's recording).
  const x = 43.3, z = 100.7, heading = 0.4;
  const free = settled(x, z, heading, [], true);
  const g = groundHeight(free.camera.x, free.camera.z);
  const bush = { x: free.camera.x, y: Math.max(free.camera.y, g + 0.6), z: free.camera.z, r: 1.4 };
  const off = settled(x, z, heading, [bush], false);
  assert.ok(inside(bush, off.camera) < 0, "without crowns the lens sits in the bush (the test can fail)");
  const on = settled(x, z, heading, [bush], true);
  assert.ok(inside(bush, on.camera) > -0.05, `the lens clears the crown (by ${inside(bush, on.camera).toFixed(2)} m)`);
  assert.ok(Number.isFinite(on.camera.x + on.camera.y + on.camera.z + on.camera.pitch), "a finite camera");
  // Still a view of the cat: not pulled into its head.
  const d = Math.hypot(on.camera.x - on.cat.x, on.camera.y - on.cat.y, on.camera.z - on.cat.z);
  assert.ok(d > 0.6, `the lens stays off the cat (${d.toFixed(2)} m)`);
});

test("a drag turns and tilts the follow camera and the wheel draws it out, with crowns on", () => {
  const bush = { x: 39, y: groundHeight(39, 88) + 0.8, z: 88, r: 1.2 };
  const w = settled(37.1, 85.9, 0.6, [bush], true);
  const yaw0 = w.camera.yaw, el0 = w.camera.elevation, d0 = w.camera.distance;
  w.orbit(0.6, 0.25);
  w.zoom(1.6);
  for (let t = 0; t < 2; t += 1 / 60) w.update(1 / 60, IDLE, null);
  const turned = Math.atan2(Math.sin(w.camera.yaw - yaw0), Math.cos(w.camera.yaw - yaw0));
  assert.ok(Math.abs(turned - 0.6) < 0.1, `drag turns the boom (${turned.toFixed(2)} rad)`);
  assert.ok(w.camera.elevation > el0 + 0.15, `drag tilts it (${el0.toFixed(2)} -> ${w.camera.elevation.toFixed(2)})`);
  assert.ok(w.camera.distance > d0 * 1.3, `wheel draws it out (${d0.toFixed(2)} -> ${w.camera.distance.toFixed(2)} m)`);
  w.zoom(0.4);
  for (let t = 0; t < 2; t += 1 / 60) w.update(1 / 60, IDLE, null);
  assert.ok(w.camera.distance < d0, `and back in (${w.camera.distance.toFixed(2)} m)`);
});
