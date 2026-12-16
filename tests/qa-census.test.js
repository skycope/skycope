// The QA census as a gate (see tests/qa-census.js, tests/qa-motion.js and
// docs/review/qa-register.md). Every kind of thing the game creates is
// enumerated from the built world and held to the class-wide rules.
//
// The suite stays green on the defects already in the register
// (tests/qa-known.js): each of those has a `todo` test below that turns
// green when it is fixed. A finding that is NOT in the register fails:
// a new defect, or a new object that breaks an old rule.
//
// Building an island takes seconds, so by default this file checks the
// record of the last full scan (docs/review/qa/scan.json, written by
// `node scripts/qa-scan.mjs`: the seed panel, 30/60/120 Hz) and costs
// nothing. Run the census itself with:
//   QA_CENSUS=1 node --test tests/qa-census.test.js     seed 1847, 60 Hz (~40 s)
//   QA_CENSUS=1 QA_SEEDS=1847,1,42 QA_SIM_SEEDS=1847,42 …  wider
// A change to anything the census measures should rerun the scan and
// commit the new record.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { KNOWN, keyOf } from './qa-known.js';

const RULES = {
  coverage: ['every drawable in the scene belongs to a census class', ['coverage']],
  scale: ['every animal is the size and bulk of the real one, against the cat', ['scale', 'bulk']],
  grounding: ['no rock, plant or piece of wood floats or is swallowed, and every leaf grows from wood at every level of detail', ['grounding', 'buried', 'anchoring']],
  plants: ['every plant form is one organism at every level (stem), every organ sits on its host (host), and no organ is drawn farther than what carries it (carrier)', ['stem', 'host', 'carrier']],
  seam: ['bark and radius carry across every trunk segment join', ['seam']],
  parts: ['no part of a landmark, the boat or the lantern hangs in the air', ['parts', 'under-gap']],
  'pop-in': ['no plant or rock class fills in at a size the eye resolves', ['pop-in']],
  movers: ['no animal (nor the wisp) teleports, snaps round, trembles, slides, floats or sinks', ['teleport', 'speed', 'heading-snap', 'jitter', 'jolt', 'accel', 'jerk', 'pop', 'floating', 'foot-slide', 'overlap', 'placement']],
  camera: ['the camera never jolts, enters a solid, goes under the ground or passes its speed, acceleration and jerk bounds on the input traces', ['camera-hitch', 'camera-inside', 'camera-bound']],
  calm: ['the camera does not zoom, tilt or turn back by itself, nor swing the cat\'s size on screen, on traces the player does not drive (tests/qa-camera.js)', ['camera-wander']],
  solidity: ['the cat is never inside anything and can always get away', ['trap', 'penetration']],
  rocks: ['the cat flows over small stones (no step in its height or tilt, no stutter, shove or flicker of the air) and turns cleanly round the ones it cannot step onto (tests/qa-rocks.js)', ['cat-rock']],
  interaction: ['everything that meets water or wet sand leaves a mark on it', ['interaction']],
};

let findings = [];
let tables = {};
let source = '';
if (process.env.QA_CENSUS) {
  const { buildWorld, stepWorld, SEEDS } = await import('./qa-world.js');
  const census = await import('./qa-census.js');
  const motion = await import('./qa-motion.js');
  const calm = await import('./qa-camera.js');
  const stones = await import('./qa-rocks.js');
  const seeds = process.env.QA_SEEDS ? process.env.QA_SEEDS.split(',').map(Number) : [SEEDS[0]];
  const simSeeds = process.env.QA_SIM_SEEDS ? process.env.QA_SIM_SEEDS.split(',').map(Number) : [seeds[0]];
  source = `live, seeds ${seeds}`;
  for (const [n, seed] of seeds.entries()) {
    const world = buildWorld(seed);
    for (let i = 0; i < 10; i++) stepWorld(world, 1 / 30);
    findings.push(...motion.placement(world).findings, ...census.coverage(world).findings, ...census.rockGrounding(world).findings, ...census.vegetationGrounding(world).findings, ...census.lodAnchoring(world).findings, ...census.barkSeams(world).findings, ...census.assetParts(world).findings, ...census.plantHosts(world).findings);
    if (n === 0) findings.push(...(await census.plantStems(world)).findings);
    if (n === 0) findings.push(...census.popIn(world).findings);
    if (!simSeeds.includes(seed)) continue;
    const movers = motion.moverCensus(world, { hz: 60 });
    const scale = census.scaleTable(world, Object.fromEntries(movers.rows.map((r) => [r.class, r.maxScale])));
    const matrix = motion.interactionMatrix(world);
    tables.scale ??= scale.rows;
    tables.matrix ??= matrix.rows;
    findings.push(...movers.findings, ...(await motion.wispCensus(world, { hz: 60 })).findings, ...scale.findings, ...motion.cameraCensus(world, { hz: 60 }).findings, ...calm.calmFindings(world, { hz: 60 }).findings, ...motion.solidityFuzz(world).findings, ...matrix.findings, ...stones.rockFindings(world, { hz: [30, 60, 120] }).findings);
  }
} else {
  const record = JSON.parse(fs.readFileSync(new URL('../docs/review/qa/scan.json', import.meta.url), 'utf8'));
  source = `docs/review/qa/scan.json, seeds ${record.seeds}`;
  findings = record.findings;
  tables = { scale: record.tables.scale.filter((r) => r.seed === record.seeds[0]), matrix: record.tables.matrix.filter((r) => r.seed === record.seeds[0]) };
}

const known = new Set(KNOWN.map((k) => k.key));
for (const [title, rules] of Object.values(RULES))
  test(`${title} (beyond the register; ${source})`, () => {
    const fresh = [...new Set(findings.filter((f) => rules.includes(f.rule) && f.severity >= 2 && !known.has(keyOf(f))).map((f) => `${keyOf(f)}: ${f.message}`))];
    assert.deepEqual(fresh, [], 'new findings: fix them, or give each a register row and a line in tests/qa-known.js');
  });

test('every finding belongs to a rule this file gates', () => {
  const gated = new Set(Object.values(RULES).flatMap(([, rules]) => rules));
  assert.deepEqual([...new Set(findings.map((f) => f.rule))].filter((r) => !gated.has(r)), []);
});

// The register's open defects: each turns green when it is fixed.
for (const k of KNOWN)
  test(`${k.id} fixed: ${k.key}`, { todo: `open in docs/review/qa-register.md (${k.id}: ${k.title})` }, () => {
    const still = findings.filter((f) => keyOf(f) === k.key);
    assert.equal(still.length, 0, still[0]?.message);
  });

test('the scale table covers every animal the scene draws', () => {
  const classes = tables.scale.map((r) => r.class).sort();
  for (const c of ['cat', 'penguin', 'seal', 'whale', 'tortoise', 'oystercatcher', 'standing-gull', 'crab', 'butterfly', 'dolphin']) assert.ok(classes.includes(c), `${c} measured (${classes})`);
  const cat = tables.scale.find((r) => r.class === 'cat');
  assert.ok(Math.abs(cat.life - 0.25) < 0.03, `the cat's shoulder is ${cat.life} m at life size`);
  // qa: the penguin was 17 litres (a 3 kg bird) and 2.4 cat-shoulders tall.
  const penguin = tables.scale.find((r) => r.class === 'penguin');
  assert.ok(penguin.litres < 9 && penguin.life > 0.45 && penguin.life < 0.6, `penguin ${penguin.life} m, ${penguin.litres} l`);
});

test('the interaction matrix was measured for every actor', () => {
  const cell = (actor, medium) => tables.matrix.find((r) => r.actor === actor && r.medium === medium);
  for (const medium of ['tide pool', 'surf', 'deep water']) assert.ok(cell('cat', medium).reached, `the cat reached ${medium}`);
  assert.ok(cell('seals', 'deep water').reached || cell('seals', 'surf').reached, 'the seals were sent into the sea');
  assert.ok(cell('penguins', 'deep water').reached || cell('penguins', 'surf').reached, 'the penguins were sent into the sea');
  // The cat in the sea answers on every channel: the rule can tell a response from none.
  assert.match(cell('cat', 'surf').responds, /ripple/);
  assert.match(cell('cat', 'deep water').responds, /wake/);
});

// QA-01: the pool is water (place-kit stillWater): the cat wades, wets,
// ripples it and is heard in it. QA-02: a swimming seal or whale lays a
// wake (wake.js sources, animal-forms.js waterMark).
test('the cat answers in the tide pool, and seals and the whale mark the sea', () => {
  const cell = (actor, medium) => tables.matrix.find((r) => r.actor === actor && r.medium === medium);
  for (const ch of ['ripple', 'wet', 'pose', 'sound']) assert.match(cell('cat', 'tide pool').responds, new RegExp(ch), `cat × tide pool: ${ch}`);
  for (const medium of ['surf', 'deep water']) assert.match(cell('seals', medium).responds, /wake/, `seals × ${medium}`);
  assert.match(cell('whale', 'deep water').responds, /wake/);
  assert.match(cell('whale', 'deep water').responds, /ripple/);
});
