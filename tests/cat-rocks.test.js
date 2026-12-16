// The cat over small stones (tests/qa-rocks.js): on seed 1847, at 60 Hz,
// over four stones from a pebble to one too high to step onto, walking and
// running, head on and at a glance, uphill and downhill, stopping on top.
// The body flows over a stone's rim and is not shoved or stopped by one
// it can step onto (ROCK_BOUNDS). The census runs it wider (QA_CENSUS=1
// node --test tests/qa-census.test.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWorld, stepWorld } from './qa-world.js';
import { smallRocks, rockFindings } from './qa-rocks.js';

test('the cat flows over small stones and turns cleanly round the ones it cannot step onto', () => {
  const world = buildWorld(1847);
  for (let i = 0; i < 10; i++) stepWorld(world, 1 / 30);
  const rocks = smallRocks(world, { limit: 4 });
  assert.ok(rocks.length === 4 && rocks[0].rim < 0.15 && rocks.at(-1).rim > 0.15, `stones from a pebble to a wall: ${rocks.map((r) => r.rim)}`);
  const { rows, findings } = rockFindings(world, { hz: [60], rocks });
  assert.ok(rows.length >= 40, `${rows.length} passes`);
  assert.ok(rows.filter((r) => r.rim < 0.15).every((r) => r.over || r.line === 'glance'), 'every stone under a step is walked over head on');
  assert.deepEqual(findings.map((f) => f.message), []);
});
