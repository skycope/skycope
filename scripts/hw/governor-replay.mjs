// Replays the governor's real inputs, recorded per frame on hardware with
// quality pinned at Q0 (scripts/hw/budget.mjs --pin 0 writes them), through
// two versions of src/quality.js: would each have shed, and when?
//   node scripts/hw/governor-replay.mjs <budget-classic-pin0.json> <old quality.js> [new quality.js]
// The trace is Q0's workload throughout, so only the first shed is meaningful.
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { q, r2 } from "./lib.mjs";

const [file, oldPath, newPath = "src/quality.js"] = process.argv.slice(2);
const { rows } = JSON.parse(readFileSync(file, "utf8"));
const versions = { old: await import(resolve(oldPath)), new: await import(resolve(newPath)) };
for (const row of rows) {
  const out = [];
  for (const [name, Q] of Object.entries(versions)) {
    let s = Q.createQualityState(Q.qualityLadder(Q.baseSettings({ dpr: 2 })));
    let first = null, cost = [];
    const t0 = row.gov[0][0];
    for (const [t, cpu, mesh, gpu, frameMsActual, fps] of row.gov) {
      if (mesh === null) continue;
      const frameMs = Q.intervalCost(frameMsActual / 1000, fps < 60);
      const c = Math.max(cpu, mesh + (gpu ?? mesh * 0.3));
      cost.push(c);
      const before = s.level;
      s = Q.stepQuality(s, { now: 100 + (t - t0) / 1000, still: false, frameMs, cost: c, source: "gpu" });
      if (s.level > before && first === null) first = r2((t - t0) / 1000);
    }
    out.push(`${name}: ${first === null ? "holds Q0" : `sheds at ${first} s`} (ends Q${s.level})`);
    if (name === "old") out.unshift(`timer cost p50 ${r2(q(cost, 0.5))} p95 ${r2(q(cost, 0.95))} ms`);
  }
  console.log(`${row.scene.padEnd(7)} interval p50 ${row.interval.p50} p95 ${row.interval.p95} >33: ${row.interval.over33} | unthrottled ${row.whole.p50} ms | ${out.join(" | ")}`);
}
