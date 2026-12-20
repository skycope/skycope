// The joined frame's follow camera, driven through shrubs, under trees and
// down and up the steepest ground (tests/qa-joined.js cameraDrive), no GPU.
//   node scripts/qa-joined-camera.mjs [--seeds 1847,42,1] [--out <dir>]
import { mkdirSync, writeFileSync } from 'node:fs';
import { joinedWalker, cameraTargets, cameraDrive } from '../tests/qa-joined.js';
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const seeds = opt('seeds', '1847').split(',').map(Number);
const out = opt('out', null);
if (out) mkdirSync(out, { recursive: true });
for (const seed of seeds) {
  const J = joinedWalker(seed, { slopeView: !args.includes('--flat') });
  const runs = [];
  for (const t of cameraTargets(J)) {
    if (t.kind === 'slope') {
      for (const [dir, h] of [['down', t.down], ['up', t.down + Math.PI]]) {
        const x = t.x - Math.sin(h) * 4, z = t.z - Math.cos(h) * 4;
        runs.push({ kind: `slope-${dir}`, grade: +t.grade.toFixed(2), ...cameraDrive(J, { x, z, heading: h, seconds: 4, label: `slope-${dir}` }) });
      }
    } else for (const [b, orbit] of [[0, 0], [Math.PI / 2, 0], [Math.PI, 0.8]]) {
      const x = t.x + Math.sin(b) * 4, z = t.z + Math.cos(b) * 4;
      runs.push({ kind: t.kind, ...cameraDrive(J, { x, z, heading: Math.atan2(t.x - x, t.z - z), seconds: 4, orbit, label: t.kind }) });
    }
  }
  for (const r of runs) delete r.rows;
  const sum = (k, f) => runs.filter((r) => r.kind.startsWith(k)).reduce((s, r) => s + f(r), 0);
  const of = (k) => runs.filter((r) => r.kind.startsWith(k));
  console.log(`seed ${seed}: ${runs.length} runs`);
  for (const k of ['shrub', 'tree', 'slope-down', 'slope-up']) {
    const rs = of(k);
    if (!rs.length) continue;
    const avg = (f) => (rs.reduce((s, r) => s + f(r), 0) / rs.length).toFixed(3);
    console.log(`  ${k.padEnd(11)} runs ${rs.length}  frames in crown ${sum(k, (r) => r.inCrown)}  within 0.25 m ${sum(k, (r) => r.nearCrown)}  pops ${sum(k, (r) => r.pops)} (largest ${Math.max(...rs.map((r) => r.maxJump)).toFixed(2)} m)  min lens over ground ${Math.min(...rs.map((r) => r.minOverGround)).toFixed(2)}  ground share ${avg((r) => r.meanGround)} (max ${Math.max(...rs.map((r) => r.maxGround)).toFixed(2)})  pitch ${avg((r) => r.meanPitch)}  slope ${avg((r) => r.meanSlope)}  lens over cat ${avg((r) => r.meanEyeOverCat)}`);
  }
  if (out) writeFileSync(`${out}/camera-${seed}.json`, JSON.stringify(runs));
}
process.exit(0);
