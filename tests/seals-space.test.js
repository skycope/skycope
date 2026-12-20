import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { createForest } from "../src/forest.js";
import { createWildlife } from "../src/wildlife.js";
import { shoreDistance } from "../src/terrain.js";

// Hauled-out seals keep their own patch of rock, before and after a cat has
// sent them into the sea, sit up no steeper than a seal does, and never
// leap out over the cat.
const waterAt = (level) => (x, z) => ({ level: shoreDistance(x, z) < 0 ? level : -Infinity });
const DT = 1 / 30;
const forests = new Map();

function herd(seed, level = 0) {
  const water = waterAt(level);
  if (!forests.has(seed)) {
    const land = new THREE.Group();
    land.scale.z = -1;
    forests.set(seed, createForest(land, seed));
  }
  const wild = createWildlife(new THREE.Group(), seed, { obstacles: forests.get(seed).obstacles });
  const { seals, surface, rock } = wild.seals;
  const pose = { x: rock.x + 30, z: rock.z, y: 0, speed: 0, air: 0, sit: 0, swim: 0 };
  const eye = { x: pose.x, y: 2, z: pose.z };
  let time = 0;
  const place = (x, z) => {
    const sea = shoreDistance(x, z) < 0;
    pose.x = eye.x = x;
    pose.z = eye.z = z;
    pose.y = sea ? level : surface(x, z);
    pose.swim = sea ? 1 : 0;
  };
  const run = (sec, each) => {
    for (let k = 0; k < sec * 30; k++) {
      time += DT;
      wild.update({ dt: DT, time, night: 0, wind: [3, 1], pose, water, eye });
      each?.();
    }
  };
  return { seals, surface, rock, pose, place, run };
}

// Closest approach of two seals' spines (m), each 1.2 body sizes long.
function spineGap(a, b) {
  const at = (s, u) => [s.x + Math.sin(s.heading) * 0.6 * s.size * u, s.z + Math.cos(s.heading) * 0.6 * s.size * u];
  let best = Infinity;
  for (let i = 0; i <= 8; i++) {
    for (let j = 0; j <= 8; j++) {
      const p = at(a, i / 4 - 1), q = at(b, j / 4 - 1);
      best = Math.min(best, Math.hypot(p[0] - q[0], p[1] - q[1]));
    }
  }
  return best;
}

function apart(seals, when) {
  const lying = seals.filter((s) => s.state === "haul");
  for (let i = 0; i < lying.length; i++) {
    for (let j = i + 1; j < lying.length; j++) {
      const g = spineGap(lying[i], lying[j]);
      assert.ok(g >= 0.5, `${when}: seals ${lying[i].i} and ${lying[j].i} lie ${g.toFixed(2)} m apart (one on the other)`);
    }
  }
  return lying.length;
}

for (const seed of [1847, 7, 31]) {
  test(`hauled-out seals keep apart and sit up believably (seed ${seed})`, () => {
    const h = herd(seed);
    h.run(5);
    const settled = apart(h.seals, "settled");
    assert.ok(settled >= 3);
    // Watched from 7 m: chests up, heads on the cat. Each seal is judged
    // once it has lain 2 s (the pose eases in from the gallop).
    let chest = 0, head = 0;
    const since = new Map();
    const tilt = () => {
      for (const s of h.seals) {
        if (s.state !== "haul") { since.delete(s); continue; }
        since.set(s, (since.get(s) ?? 0) + DT);
        if (since.get(s) < 2) continue;
        const up = s.lift - s.chestFit - s.slope;
        chest = Math.max(chest, up);
        head = Math.max(head, up + s.headPitch);
      }
    };
    h.place(h.rock.x + 7, h.rock.z);
    h.run(10, tilt);
    // Scared into the sea, then left alone to haul out again.
    h.place(h.rock.x + 2.5, h.rock.z);
    h.run(5);
    h.place(h.rock.x + 60, h.rock.z);
    h.run(120, tilt);
    const back = apart(h.seals, "hauled out again");
    assert.equal(back, settled, `every seal hauled out again (states ${h.seals.map((s) => s.state)})`);
    assert.ok(h.seals.every((s) => s.state !== "gallop"), `none left stuck galloping: ${h.seals.map((s) => s.state)}`);
    assert.ok(chest <= 0.47, `chest line ${chest.toFixed(2)} rad up`);
    assert.ok(head <= 0.72, `head ${head.toFixed(2)} rad up`);
  });
}

test("no seal leaps out over the cat", () => {
  let leaps = 0, nearCat = 0;
  for (const seed of [1847, 7, 31]) {
    // At still water the shelf is too shallow for a plunge (every seal
    // slides down); a sea 0.8 m up gives the leaps room.
    const probe = herd(seed, 0.8);
    probe.run(5);
    const spots = probe.seals.filter((s) => s.state === "haul").map((s) => s.spot);
    for (const spot of spots) {
      // The cat on the seals' way out: at the rock's foot below the exit,
      // and in the water where a leap would come down.
      for (const f of [0.35, 0.7, 1]) {
        const h = herd(seed, 0.8);
        h.run(5);
        h.place(spot.exit.x + (spot.water.x - spot.exit.x) * f, spot.exit.z + (spot.water.z - spot.exit.z) * f);
        let flying = new Set();
        h.run(6, () => {
          for (const s of h.seals) {
            if (s.state !== "leap") { flying.delete(s); continue; }
            if (!flying.has(s)) { flying.add(s); leaps++; }
            const d = Math.hypot(s.x - h.pose.x, s.z - h.pose.z);
            if (d < 2.5) nearCat++;
            assert.ok(!(d < 1.2 && s.y > h.pose.y + 0.3), `seed ${seed}: seal ${s.i} flew ${(s.y - h.pose.y).toFixed(2)} m over the cat, ${d.toFixed(2)} m off`);
          }
        });
      }
    }
  }
  // The rule must have been put to work: leaps happened near the cat.
  console.log(`# ${leaps} leaps, ${nearCat} frames within 2.5 m of the cat`);
  assert.ok(leaps > 0, "no seal leapt at all: the case was never tested");
});
