// The QA census as a gate (see tests/qa-census.js, tests/qa-motion.js and
// docs/review/qa-register.md). Every kind of thing the game creates is
// enumerated from the built world and held to the class-wide rules.
//
// The suite stays green on the defects already in the register
// (tests/qa-known.js): each of those has a `todo` test below that turns
// green when it is fixed. A finding that is NOT in the register fails:
// a new defect, or a new object that breaks an old rule.
//
// Placed things are checked on the whole seed panel; the simulations
// (movers, camera, fuzz, interaction) on the first seed at 60 Hz. The full
// panel at 30/60/120 Hz is `node scripts/qa-scan.mjs`.
//   QA_SEEDS=1847,42   the panel for placed things
//   QA_SIM_SEEDS=1847  the seeds simulated
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWorld, stepWorld, SEEDS } from './qa-world.js';
import * as census from './qa-census.js';
import * as motion from './qa-motion.js';
import { KNOWN, keyOf } from './qa-known.js';

const seeds = process.env.QA_SEEDS ? process.env.QA_SEEDS.split(',').map(Number) : SEEDS;
const simSeeds = process.env.QA_SIM_SEEDS ? process.env.QA_SIM_SEEDS.split(',').map(Number) : [seeds[0]];

const found = { coverage: [], scale: [], grounding: [], parts: [], 'pop-in': [], movers: [], camera: [], solidity: [], interaction: [] };
const tables = {};
for (const [n, seed] of seeds.entries()) {
  const world = buildWorld(seed);
  for (let i = 0; i < 10; i++) stepWorld(world, 1 / 30);
  found.coverage.push(...census.coverage(world).findings);
  found.grounding.push(...census.rockGrounding(world).findings, ...census.vegetationGrounding(world).findings);
  found.parts.push(...census.assetParts(world).findings);
  if (n === 0) found['pop-in'].push(...census.popIn(world).findings);
  if (simSeeds.includes(seed)) {
    const movers = motion.moverCensus(world, { hz: 60 });
    found.movers.push(...movers.findings);
    const scale = census.scaleTable(world, Object.fromEntries(movers.rows.map((r) => [r.class, r.maxScale])));
    tables.scale ??= scale.rows;
    found.scale.push(...scale.findings);
    found.camera.push(...motion.cameraCensus(world, { hz: 60 }).findings);
    found.solidity.push(...motion.solidityFuzz(world).findings);
    const matrix = motion.interactionMatrix(world);
    tables.matrix ??= matrix.rows;
    found.interaction.push(...matrix.findings);
  }
}

const known = new Set(KNOWN.map((k) => k.key));
const fresh = (list) => [...new Set(list.filter((f) => f.severity >= 2 && !known.has(keyOf(f))).map((f) => `${keyOf(f)} (seed ${f.seed}): ${f.message}`))];
const RULES = {
  coverage: 'every drawable in the scene belongs to a census class',
  scale: 'every animal is the size and bulk of the real one, against the cat',
  grounding: 'no rock, plant or piece of wood floats or is swallowed',
  parts: 'no part of a landmark, the boat or the lantern hangs in the air',
  'pop-in': 'no plant or rock class fills in at a size the eye resolves',
  movers: 'no animal teleports, snaps round, trembles, slides, floats or sinks',
  camera: 'the camera never jolts, enters a solid or goes under the ground on the input traces',
  solidity: 'the cat is never inside anything and can always get away',
  interaction: 'everything that meets water or wet sand leaves a mark on it',
};
for (const [rule, title] of Object.entries(RULES))
  test(`${title} (beyond the register)`, () => {
    assert.deepEqual(fresh(found[rule]), [], 'new findings: fix them, or give each a register row and a line in tests/qa-known.js');
  });

// The register's open defects: each turns green when it is fixed.
const all = Object.values(found).flat();
for (const k of KNOWN)
  test(`${k.id} fixed: ${k.title}`, { todo: `open in docs/review/qa-register.md (${k.id})` }, () => {
    const still = all.filter((f) => keyOf(f) === k.key);
    assert.equal(still.length, 0, still[0]?.message);
  });

test('the scale table covers every animal the scene draws', () => {
  const classes = tables.scale.map((r) => r.class).sort();
  for (const c of ['cat', 'penguin', 'seal', 'whale', 'tortoise', 'oystercatcher', 'standing-gull', 'crab', 'butterfly', 'dolphin']) assert.ok(classes.includes(c), `${c} measured (${classes})`);
  const cat = tables.scale.find((r) => r.class === 'cat');
  assert.ok(Math.abs(cat.life - 0.25) < 0.03, `the cat's shoulder is ${cat.life} m at life size`);
});

test('the interaction matrix was measured for every actor', () => {
  const cell = (actor, medium) => tables.matrix.find((r) => r.actor === actor && r.medium === medium);
  for (const medium of ['tide pool', 'shallows', 'surf', 'deep water', 'wet sand']) assert.ok(cell('cat', medium).reached, `the cat reached ${medium}`);
  assert.ok(cell('seals', 'deep water').reached || cell('seals', 'surf').reached, 'the seals were sent into the sea');
  assert.ok(cell('penguins', 'deep water').reached || cell('penguins', 'surf').reached, 'the penguins were sent into the sea');
  // The cat in the sea answers on every channel: the rule can tell a response from none.
  assert.match(cell('cat', 'surf').responds, /ripple/);
  assert.match(cell('cat', 'deep water').responds, /wake/);
});
