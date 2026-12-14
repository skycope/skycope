import test from "node:test";
import assert from "node:assert/strict";
import { createWake, WAKE } from "../src/wake.js";

test("trail boxes enclose foam and ripples across group boundaries, including partial groups", () => {
  const wake = createWake();
  for (let i = 0; i < 112; i++) {
    wake.tick(80000 + i * 0.15);
    wake.move(3 * Math.sin(i * 0.2), i * 0.31, 0, i % 2, 1, 1, 0.075);
    const d = wake.pack();
    assert.equal(d.length, WAKE.width * 4);
    for (let j = 0; j < d[7]; j++) {
      const b = 64 * 4 + 4 * Math.floor(j / 4);
      const k = 12 + j * 4;
      const prev = j ? k - 4 : d[3] ? 0 : k;
      const age = Math.fround(Math.fround(wake.now) - d[k + 2]);
      const foam = 3 * (d[6] * (1 + age * 0.5) + 0.03);
      const reach = age < 4.5 ? d[6] + 0.59 * age + 0.24 : 0;
      for (const axis of [0, 1]) {
        assert.ok(d[b + axis] <= Math.min(d[prev + axis] - foam, d[k + axis] - Math.max(foam, reach)));
        assert.ok(d[b + axis + 2] >= Math.max(d[prev + axis] + foam, d[k + axis] + Math.max(foam, reach)));
      }
    }
  }
});

test("steady swimming skips most trail segments on a 5 cm grid", () => {
  for (const speed of [0.5, 0.78]) {
    const wake = createWake();
    for (let i = 0; i <= 720; i++) {
      wake.tick(i / 60);
      wake.move(0, speed * i / 60, 0, 1, speed, 1, 0.075);
    }
    const d = wake.pack(), r = d[10];
    let total = 0, kept = 0;
    for (let x = d[8] - r; x < d[8] + r; x += 0.05) {
      for (let z = d[9] - r; z < d[9] + r; z += 0.05) {
        if (Math.hypot(x - d[8], z - d[9]) > r) continue;
        total += d[7];
        for (let i = 0; i < d[7]; i += 4) {
          const b = 64 * 4 + i;
          if (x >= d[b] && z >= d[b + 1] && x <= d[b + 2] && z <= d[b + 3]) kept += Math.min(4, d[7] - i);
        }
      }
    }
    if (process.env.WAKE_COST) console.log({ speed, total, kept, skipped: 1 - kept / total });
    assert.ok(kept < total / 2);
  }
});
