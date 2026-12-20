// The cat holding forward from the beach swims out to sea, and wades home.
import test from "node:test";
import assert from "node:assert/strict";
import { joinedWalker } from "./qa-joined.js";
import { ISLAND, islandPoint, shoreDistance } from "../src/terrain.js";

const SEED = 1847;
const hyp = (a, b) => Math.hypot(a, b);

test("holding forward from the beach, the cat swims well offshore and walks back out", () => {
  const J = joinedWalker(SEED);
  const log = [];
  for (const theta of [0.4, 2.0, 3.6, 5.2]) {
    const start = islandPoint(theta, 1.5);
    const sea = islandPoint(theta, -3);
    const heading = Math.atan2(sea.x - start.x, sea.z - start.z);
    J.place(start.x, start.z, heading);
    const c = J.walker.cat;
    let swamAt = null, t = 0;
    for (; t < 40; t += 1 / 60) {
      J.step(1 / 60, { move: [0, 1], run: false, jump: false });
      if (swamAt === null && c.swim > 0.5) swamAt = t;
      if (shoreDistance(c.x, c.z) < -6 && c.swim > 0.9) break;
    }
    const off = -shoreDistance(c.x, c.z);
    log.push(`theta ${theta}: offshore ${off.toFixed(2)} m, swim ${c.swim.toFixed(2)}, swamAt ${swamAt?.toFixed(1)}, t ${t.toFixed(1)}`);
    assert.ok(off >= 6 && c.swim > 0.9, log.join("\n"));
    // turn and head home
    const home = Math.atan2(ISLAND.x - c.x, ISLAND.z - c.z);
    c.heading = home; J.walker.camera.yaw = home;
    let back = 0;
    for (; back < 60; back += 1 / 60) {
      J.step(1 / 60, { move: [0, 1], run: false, jump: false });
      if (shoreDistance(c.x, c.z) > 0.5 && c.swim < 0.1) break;
    }
    assert.ok(shoreDistance(c.x, c.z) > 0.5 && c.swim < 0.1, `theta ${theta} did not get out: shore ${shoreDistance(c.x, c.z).toFixed(2)} swim ${c.swim.toFixed(2)} after ${back.toFixed(0)} s`);
  }
});
