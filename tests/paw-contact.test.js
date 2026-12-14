import test from 'node:test';
import assert from 'node:assert/strict';
import { strandWalk } from './qa-paws.js';
import { landPaw } from '../src/paw-contact.js';
import { HOME_THETA, islandPoint } from '../src/terrain.js';

test('exposed wet sand receives a print and step at every paw contact across seven tides', () => {
  for (const seed of [1847,1,42,128,755,889,2026]) {
    const p = strandWalk(seed);
    assert.ok(p.contacts > 0 && p.splashes > 0, 'missing coverage on seed '+seed);
    assert.equal(p.prints, p.contacts, 'prints on seed '+seed);
    assert.equal(p.sounds, p.contacts, 'steps on seed '+seed);
  }
});

test('a trough exposing seabed does not stamp a floating print or play a sand step', () => {
  const {x,z} = islandPoint(HOME_THETA,-1);
  const state = {walker:{cat:{},surface:()=>-0.05,water:()=>({level:-0.1})},
    landscape:{addPrint:()=>assert.fail('seabed print')},sound:{step:()=>assert.fail('seabed sound')}};
  landPaw(state,'lf',x,z,0,true);
  assert.equal(state.pawWet,1);
});
