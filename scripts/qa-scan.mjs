// The whole-game QA scan, without a browser: builds the island for each
// seed of the panel, enumerates every kind of thing the game creates and
// checks the class-wide rules (tests/qa-census.js, tests/qa-motion.js).
//
//   node scripts/qa-scan.mjs                 the seed panel, movers and camera at 60 Hz
//                                            (30 and 120 Hz too on the first seed)
//   node scripts/qa-scan.mjs --seeds 1847    one seed
//   node scripts/qa-scan.mjs --hz 30,60,120  every seed at every rate (slow)
//   node scripts/qa-scan.mjs --only coverage,scale,parts,movers,wisp,camera,fuzz,matrix,ground,pop
//   node scripts/qa-scan.mjs --out docs/review/qa   where scan.json and scan.md go
//
// Prints the tables and every finding, worst first; exits 1 if a finding is
// not in the known list (tests/qa-known.js), so it can gate a change.
import fs from 'node:fs';
import path from 'node:path';
import { buildWorld, stepWorld, SEEDS } from '../tests/qa-world.js';
import * as census from '../tests/qa-census.js';
import * as motion from '../tests/qa-motion.js';
import { KNOWN, keyOf } from '../tests/qa-known.js';

const args = process.argv.slice(2);
const arg = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1]; };
const seeds = String(arg('seeds', SEEDS.join(','))).split(',').map(Number);
const rates = arg('hz', null)?.split(',').map(Number) ?? null;
const only = arg('only', null)?.split(',') ?? null;
const outDir = arg('out', 'docs/review/qa');
const want = (name) => !only || only.includes(name);

const all = { seeds, started: new Date().toISOString(), tables: {}, findings: [] };
const table = (name, seed, rows) => { (all.tables[name] ??= []).push(...rows.map((r) => ({ seed, ...r }))); };
const take = (name, seed, result) => {
  table(name, seed, result.rows.map(({ groups, world, ...rest }) => rest));
  all.findings.push(...result.findings);
  return result;
};

for (const [n, seed] of seeds.entries()) {
  const t0 = performance.now();
  const world = buildWorld(seed);
  const lap = (label) => process.stderr.write(`  seed ${seed}: ${label} (${((performance.now() - t0) / 1000).toFixed(0)} s)\n`);
  lap('built');
  for (let i = 0; i < 10; i++) stepWorld(world, 1 / 30);
  if (want('coverage')) take('coverage', seed, { rows: census.coverage(world).rows.map((r) => ({ label: r.label, count: r.count, class: r.class?.class ?? null })), findings: census.coverage(world).findings });
  if (want('ground')) {
    take('rocks', seed, census.rockGrounding(world));
    take('vegetation', seed, census.vegetationGrounding(world));
    take('anchoring', seed, census.lodAnchoring(world));
    take('seams', seed, census.barkSeams(world));
    take('plant-hosts', seed, census.plantHosts(world));
    if (n === 0) take('plant-stems', seed, await census.plantStems(world));
    lap('grounding');
  }
  if (want('placement')) take('placement', seed, motion.placement(world));
  if (want('parts')) { take('parts', seed, census.assetParts(world)); lap('parts'); }
  if (want('pop') && n === 0) take('pop-in', seed, census.popIn(world));
  const hzList = rates ?? (n === 0 ? [60, 30, 120] : [60]);
  let seen = {};
  if (want('movers') || want('scale')) {
    for (const hz of hzList) {
      const r = motion.moverCensus(world, { hz });
      if (want('movers')) { take('movers', seed, r); table('gait', seed, r.gait); }
      for (const row of r.rows) if (!seen[row.class] || row.maxScale[1] > seen[row.class][1]) seen[row.class] = row.maxScale;
      lap(`movers ${hz} Hz`);
    }
  }
  if (want('scale')) take('scale', seed, census.scaleTable(world, seen));
  if (want('wisp')) for (const hz of hzList) take('wisp', seed, await motion.wispCensus(world, { hz }));
  if (want('camera')) for (const hz of hzList) { take('camera', seed, motion.cameraCensus(world, { hz })); lap(`camera ${hz} Hz`); }
  if (want('calm')) { const calm = await import('../tests/qa-camera.js'); take('calm', seed, calm.calmFindings(world, { hz: 60 })); lap('calm 60 Hz'); }
  if (want('fuzz')) { take('fuzz', seed, motion.solidityFuzz(world)); lap('fuzz'); }
  if (want('matrix')) { take('matrix', seed, motion.interactionMatrix(world)); lap('matrix'); }
}

// One line per distinct finding (rule/class), with the seeds and rates it
// showed on and its worst message.
const merged = new Map();
for (const f of all.findings) {
  const key = keyOf(f);
  const m = merged.get(key) ?? { key, rule: f.rule, class: f.class, severity: 0, seeds: new Set(), hz: new Set(), message: f.message, at: f.at, count: 0 };
  if (f.severity > m.severity) { m.severity = f.severity; m.message = f.message; m.at = f.at; m.seed = f.seed; }
  m.seeds.add(f.seed);
  if (f.hz) m.hz.add(f.hz);
  m.count++;
  merged.set(key, m);
}
const list = [...merged.values()].sort((a, b) => b.severity - a.severity || b.seeds.size - a.seeds.size || a.key.localeCompare(b.key));
const known = new Map(KNOWN.map((k) => [k.key, k]));
const fresh = list.filter((f) => f.severity >= 2 && !known.has(f.key));
const gone = KNOWN.filter((k) => !merged.has(k.key));

const md = [];
const out = (s = '') => { md.push(s); console.log(s); };
const cellOf = (v) => (v === null || v === undefined ? '' : Array.isArray(v) ? v.join('–') : typeof v === 'object' ? JSON.stringify(v) : String(v));
const print = (title, rows, columns) => {
  if (!rows?.length) return;
  out(`\n### ${title}\n`);
  out(`| ${columns.join(' | ')} |`);
  out(`|${columns.map(() => '---').join('|')}|`);
  for (const r of rows) out(`| ${columns.map((c) => cellOf(r[c])).join(' | ')} |`);
};
out(`# QA scan\n\nSeeds ${seeds.join(', ')}. ${list.length} distinct findings (${list.filter((f) => f.severity === 3).length} severity 3, ${list.filter((f) => f.severity === 2).length} severity 2), ${fresh.length} not in the known list. Regenerate: \`node scripts/qa-scan.mjs\`.`);
out('\n## Findings, worst first\n');
out('| S | rule / class | seeds | register | what |');
out('|---|---|---|---|---|');
for (const f of list) out(`| ${f.severity} | ${f.key} | ${f.seeds.size}/${seeds.length}${f.hz.size ? ` @${[...f.hz].sort((a, b) => a - b).join(',')}Hz` : ''} | ${known.get(f.key)?.id ?? (f.severity >= 2 ? '**NEW**' : '')} | ${f.message}${f.at ? ` (seed ${f.seed ?? ''} at ${f.at.map((v) => (+v).toFixed(1)).join(', ')})` : ''} |`);
if (gone.length) out(`\nKnown findings that did not show in this run (fixed, or outside what was run): ${gone.map((k) => `${k.id} ${k.key}`).join('; ')}`);
const first = (name) => (all.tables[name] ?? []).filter((r) => r.seed === seeds[0]);
print(`Scale (seed ${seeds[0]}; the island is drawn 1.4× life)`, first('scale'), ['class', 'real', 'measure', 'built', 'life', 'realRange', 'ratio', 'litres', 'realMass', 'vsCat', 'vsCatReal', 'massVsCat', 'massVsCatReal']);
print(`Interaction matrix (seed ${seeds[0]})`, first('matrix'), ['actor', 'medium', 'reached', 'responds', 'missing', 'notes']);
print('Grounding: vegetation, all seeds', all.tables.vegetation, ['seed', 'class', 'count', 'floating', 'worstGap', 'at', 'buried', 'deepest']);
print('Anchoring at every level of detail: what is drawn from each distance (a loose piece hangs from wood left out though wider than a pixel)', all.tables.anchoring, ['seed', 'distance', 'woodDrawn', 'woodLoose', 'thickestLoose', 'shootsDrawn', 'shootsLoose', 'worstGap']);
print('Seams: bark and radius across trunk segment joins', all.tables.seams, ['seed', 'segments', 'joins', 'ledges', 'slips', 'turns', 'slipShare', 'turnShare', 'worstLedge', 'worstSlip', 'worstRound']);
print('Grounding: rocks', all.tables.rocks, ['seed', 'class', 'count', 'floating', 'worstGap', 'buried']);
print('Parts: detached pieces and hanging bases', all.tables.parts, ['seed', 'asset', 'pieces', 'detached', 'largest', 'baseColumns', 'hanging', 'hangShare', 'worstHang']);
print(`Pop-in: lod transitions (seed ${seeds[0]}; 1080 px view)`, all.tables['pop-in'], ['class', 'level', 'px', 'start', 'grow', 'dropped', 'ends', 'repaid', 'droppedPx', 'fadeMetres', 'fadeSeconds', 'swaps']);
print('Movers', all.tables.movers, ['seed', 'class', 'hz', 'travelled', 'maxSpeed', 'speedCap', 'maxStep', 'teleports', 'jolts', 'maxJolt', 'accelP99', 'accelMax', 'yawMax', 'headingSnaps', 'yawFlipsPerMin', 'scalePops', 'longestFloat', 'worstFloat', 'draft', 'onTopShare', 'worstOnTop', 'overlapShare', 'closestPair', 'worstBuried', 'buriedShare']);
print('The wisp', all.tables.wisp, ['seed', 'hz', 'frames', 'modes', 'maxSpeed', 'maxStep', 'teleports', 'accelP99', 'accelMax', 'jerkP99', 'jerkMax', 'jolts', 'reversalsPerMovingSecond', 'underGround', 'inTrunk', 'inSolid', 'minCat', 'minLens']);
print('Gait: travel against stride', all.tables.gait, ['seed', 'class', 'hz', 'travelled', 'glideShare', 'stride', 'strideOverBody']);
print('Camera traces', all.tables.camera, ['seed', 'trace', 'hz', 'accelP95', 'accelP99', 'accelMax', 'jerkP99', 'jerkMax', 'angAccelP99', 'angAccelMax', 'linearHitches', 'angularHitches', 'worstDv', 'worstDvAt', 'worstDw', 'catWobbleP99', 'insideSolid', 'underGround']);
print('Placement: animal homes against landmark zones (gap in metres, negative is inside)', all.tables.placement, ['seed', 'class', 'nearest', 'gap']);
print('Solidity fuzz', all.tables.fuzz, ['seed', 'starts', 'frames', 'traps']);

fs.mkdirSync(outDir, { recursive: true });
const full = !only && !arg('seeds', null) && !rates;
const stem = full ? 'scan' : 'scan-partial';
fs.writeFileSync(path.join(outDir, `${stem}.md`), md.join('\n') + '\n');
fs.writeFileSync(path.join(outDir, `${stem}.json`), JSON.stringify({ seeds, findings: list.map((f) => ({ ...f, seeds: [...f.seeds], hz: [...f.hz] })), tables: { scale: all.tables.scale, matrix: all.tables.matrix, parts: all.tables.parts, vegetation: all.tables.vegetation, anchoring: all.tables.anchoring, 'pop-in': all.tables['pop-in'], 'plant-hosts': all.tables['plant-hosts'], 'plant-stems': all.tables['plant-stems'], gait: all.tables.gait, wisp: all.tables.wisp, fuzz: all.tables.fuzz } }, null, 1));
process.stderr.write(`\nwrote ${path.join(outDir, `${stem}.md`)}\n`);
if (fresh.length) {
  process.stderr.write(`\n${fresh.length} finding(s) not in tests/qa-known.js:\n${fresh.map((f) => `  S${f.severity} ${f.key}: ${f.message}`).join('\n')}\n`);
  process.exit(1);
}
