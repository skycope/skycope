// The follow camera's calm (tests/qa-camera.js) on a seed panel: per trace
// how far the lens zooms, tilts and swings round the cat unasked, how often
// it reverses, how much the cat's size on screen swings in 2 s of steady
// input, and the travel split by cause.
//   node scripts/camera-calm.mjs [--seeds 1847,42,1] [--hz 60] [--only a,b]
//        [--out docs/review/camera/calm.json] [--quick]
import fs from 'node:fs';
import { buildWorld, dropWorld, stepWorld } from '../tests/qa-world.js';
import { calmCensus, CAUSES, OWN } from '../tests/qa-camera.js';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const seeds = arg('seeds', '1847').split(',').map(Number);
const hz = +arg('hz', 60);
const only = arg('only', null)?.split(',') ?? null;
const out = arg('out', null);
const quick = process.argv.includes('--quick');
// --tune '{"DWELL":{"build":0}}': a variant of the rig's constants.
const tune = arg('tune', null);
if (tune) {
  const { CAMERA_TUNING } = await import('../src/walker.js');
  for (const [k, v] of Object.entries(JSON.parse(tune))) Object.assign(CAMERA_TUNING[k], v);
}
const all = [];
for (const seed of seeds) {
  const t0 = performance.now();
  const world = buildWorld(seed);
  for (let i = 0; i < 10; i++) stepWorld(world, 1 / 30);
  const rows = calmCensus(world, { hz, only, landmarks: !quick, ceremonies: !quick });
  for (const r of rows) all.push({ seed, ...r });
  dropWorld(seed);
  console.error(`seed ${seed}: ${rows.length} traces in ${((performance.now() - t0) / 1000).toFixed(0)} s`);
}
const cols = ['seed', 'trace', 'zoomTravel', 'zoomWander', 'zoomReversals', 'tiltTravel', 'tiltWander', 'tiltReversals', 'yawWander', 'yawReversals', 'screenSwing', 'catHeight', 'inside'];
console.log(cols.join('\t') + '\ttop causes (d %, e °)');
for (const r of all) {
  const top = CAUSES.map((c) => [c, r.causes[c].d + r.causes[c].e]).filter(([, v]) => v > 0.5).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c]) => `${c} ${r.causes[c].d}/${r.causes[c].e}`).join(', ');
  console.log(cols.map((c) => r[c]).join('\t') + '\t' + top);
}
// By group: sums of travel, wander, reversals, worst screen swing, causes.
const groups = {};
for (const r of all) {
  const g = (groups[r.group] ??= { traces: 0, seconds: 0, zoomTravel: 0, zoomWander: 0, tiltTravel: 0, tiltWander: 0, yawWander: 0, zoomReversals: 0, tiltReversals: 0, yawReversals: 0, screenSwingMax: 0, screenSwingSum: 0, inside: 0, causes: Object.fromEntries(CAUSES.map((c) => [c, { d: 0, e: 0 }])) });
  g.traces++; g.seconds += r.seconds;
  for (const k of ['zoomTravel', 'zoomWander', 'tiltTravel', 'tiltWander', 'yawWander', 'zoomReversals', 'tiltReversals', 'yawReversals', 'inside']) g[k] += r[k];
  g.screenSwingMax = Math.max(g.screenSwingMax, r.screenSwing); g.screenSwingSum += r.screenSwing;
  for (const c of CAUSES) { g.causes[c].d += r.causes[c].d; g.causes[c].e += r.causes[c].e; }
}
console.log('\ngroup\ttraces\tzoom%/10s\twander%\ttilt°/10s\ttiltWander°\tyawWander°\trev d/e/b per trace\tscreenSwing mean/max\tinside');
for (const [k, g] of Object.entries(groups)) {
  const p10 = 10 / g.seconds;
  console.log([k, g.traces, (g.zoomTravel * p10).toFixed(1), (g.zoomWander / g.traces).toFixed(1), (g.tiltTravel * p10).toFixed(1), (g.tiltWander / g.traces).toFixed(1), (g.yawWander / g.traces).toFixed(1), `${(g.zoomReversals / g.traces).toFixed(1)}/${(g.tiltReversals / g.traces).toFixed(1)}/${(g.yawReversals / g.traces).toFixed(1)}`, `${(g.screenSwingSum / g.traces).toFixed(1)}/${g.screenSwingMax.toFixed(1)}`, g.inside].join('\t'));
}
// Causes, over every trace the player does not drive: share of distance
// travel (in % of D summed) and elevation travel (degrees summed).
const tot = { d: 0, e: 0 }, by = Object.fromEntries(CAUSES.map((c) => [c, { d: 0, e: 0 }]));
for (const [k, g] of Object.entries(groups)) {
  if (k === 'player') continue;
  for (const c of CAUSES) { by[c].d += g.causes[c].d; by[c].e += g.causes[c].e; if (OWN.includes(c)) { tot.d += g.causes[c].d; tot.e += g.causes[c].e; } }
}
console.log('\ncause\tdistance travel % (share)\televation travel ° (share)');
for (const c of CAUSES) console.log(`${c}\t${by[c].d.toFixed(0)} (${((100 * by[c].d) / (tot.d || 1)).toFixed(0)}%)\t${by[c].e.toFixed(0)} (${((100 * by[c].e) / (tot.e || 1)).toFixed(0)}%)`);
// One scoreboard over every trace the player does not drive.
const own = all.filter((r) => r.group !== 'player');
const sum = (k) => own.reduce((a, r) => a + r[k], 0);
const secs = sum('seconds');
console.log(`\nscore (${own.length} traces, ${secs.toFixed(0)} s): zoom ${(10 * sum('zoomTravel') / secs).toFixed(1)} %/10s (wander ${(10 * sum('zoomWander') / secs).toFixed(1)}), tilt ${(10 * sum('tiltTravel') / secs).toFixed(1)} °/10s (wander ${(10 * sum('tiltWander') / secs).toFixed(1)}), yaw wander ${(10 * sum('yawWander') / secs).toFixed(1)} °/10s, reversals d/e/b ${sum('zoomReversals')}/${sum('tiltReversals')}/${sum('yawReversals')}, screen swing mean ${(sum('screenSwing') / own.length).toFixed(1)}% (p90 ${own.map((r) => r.screenSwing).sort((a, b) => a - b)[Math.floor(own.length * 0.9)]}%), inside ${sum('inside')}`);
if (out) fs.writeFileSync(out, JSON.stringify({ seeds, hz, rows: all, groups }, null, 1));
