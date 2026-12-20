// Drives the joined frame's cat (no graphics chip) into every solid and tight
// gap on the island, for a few seeds, and lists what it went through or
// buzzed against (tests/qa-joined.js says what each number means).
//
//   node scripts/qa-joined-walk.mjs [--seeds 1847,42,1] [--out <dir>] [--only landmark,solid,trunk,gap,boat]
//
// Writes <out>/walk-<seed>.json (every run, paths dropped) and prints the
// worst runs per class.
import { mkdirSync, writeFileSync } from 'node:fs';
import { joinedWalker, liveWalker, liveSolids, targets, approach } from '../tests/qa-joined.js';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const seeds = opt('seeds', '1847').split(',').map(Number);
const out = opt('out', null);
const only = opt('only', '').split(',').filter(Boolean);
if (out) mkdirSync(out, { recursive: true });

const LIMIT = { depth: 0.08, trunk: 0.06, jitter: 0.15, flips: 2, hops: 1, ystep: 0.12 };
const bad = (r) => r.depth > LIMIT.depth || r.trunk > LIMIT.trunk || r.jitter > LIMIT.jitter || r.flips > LIMIT.flips || r.hops > LIMIT.hops || r.ystep > LIMIT.ystep;
let failures = 0;
for (const seed of seeds) {
  const t0 = performance.now();
  const J = args.includes('--live') ? await liveWalker(seed) : joinedWalker(seed);
  const truth = J.live ? { blockers: J.live.places.blockers, trunks: J.live.places.obstacles.trunks, domes: [], layout: J.live.places.layout.map((p) => ({ id: p.id, x: p.x, z: p.z, r: p.r ?? 5 })) } : liveSolids(seed, J.obstacles);
  const built = performance.now() - t0;
  const list = targets(J, truth).filter((t) => !only.length || only.some((o) => t.kind.includes(o)));
  const runs = [];
  for (const t of list) for (const r of approach(J, truth, t)) { delete r.path; r.kind = t.kind; runs.push(r); }
  const byKind = new Map();
  for (const r of runs) {
    const k = r.label;
    const row = byKind.get(k) ?? { runs: 0, bad: 0, depth: 0, trunk: 0, jitter: 0, flips: 0, hops: 0, ystep: 0, worst: null };
    row.runs++;
    if (bad(r)) { row.bad++; failures++; }
    for (const m of ['depth', 'trunk', 'jitter', 'flips', 'hops', 'ystep']) if (r[m] > row[m]) { row[m] = r[m]; if (m === 'depth' || m === 'jitter') row.worst = row.worst ?? r; }
    byKind.set(k, row);
  }
  console.log(`seed ${seed}: built ${(built / 1000).toFixed(1)} s, ${list.length} targets, ${runs.length} runs, ${runs.filter(bad).length} over a limit (${JSON.stringify(LIMIT)})`);
  for (const [k, r] of [...byKind].sort((a, b) => b[1].bad - a[1].bad)) {
    if (!r.bad) continue;
    const w = r.worst;
    console.log(`  ${k.padEnd(26)} ${r.bad}/${r.runs} bad  depth ${r.depth} trunk ${r.trunk} jitter ${r.jitter} flips ${r.flips} hops ${r.hops} ystep ${r.ystep}${w ? `  e.g. from ${w.x},${w.z} h ${w.heading}${w.run ? ' run' : ''} (${w.what ?? ''})` : ''}`);
  }
  if (out) writeFileSync(`${out}/walk-${J.live ? 'live-' : ''}${seed}.json`, JSON.stringify({ seed, limit: LIMIT, runs }, null, 0));
}
process.exit(failures ? 1 : 0);
