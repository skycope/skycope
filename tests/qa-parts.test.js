// The floating-parts detector itself, and every form in its own space: a
// plant form's leaves and flower heads and an animal's body in its rest
// pose must be one thing (nothing hanging beside the rest of it).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { pieces, floating, underGap } from './qa-parts.js';
import { formParts } from './qa-census.js';
import * as plants from '../src/plant-forms.js';
import { penguinGeometry } from '../src/penguins.js';
import { sealGeometry } from '../src/seals.js';
import { whaleGeometry } from '../src/whale.js';
import { tortoiseGeometry, oystercatcherGeometry } from '../src/shore-life.js';
import { rockGeometry, ROCK_VARIANTS } from '../src/rocks.js';

const box = (x, y, z, w = 1, h = 1, d = 1) => ({ geometry: new THREE.BoxGeometry(w, h, d), matrix: new THREE.Matrix4().makeTranslation(x, y, z), label: 'box' });

test('a piece that touches nothing is found, with its gap; stacked and standing pieces are not', () => {
  const flat = () => 0;
  // On the ground; resting on that; 20 cm above that; a metre to the side in the air.
  const list = [box(0, 0.5, 0), box(0, 1.5, 0), box(0, 2.7, 0), box(3, 2, 0, 0.3, 0.3, 0.3)];
  const f = floating(pieces(list), { ground: flat });
  assert.equal(f.groups.length, 2, 'the hovering box and the stray one');
  const [big, small] = f.groups;
  assert.ok(Math.abs(big.size - 1) < 0.06 && Math.abs(big.gap - 0.2) < 0.06, `the box 20 cm clear: size ${big.size}, gap ${big.gap}`);
  assert.ok(small.size < 0.4 && small.gap === Infinity, 'the stray is further than the search');
  assert.ok(Math.abs(small.above - 1.85) < 0.06, `and ${small.above} m above the ground`);
});

test('a base hanging over a slope is measured across its footprint, not at its centre', () => {
  // A level slab whose centre sits on the ground of a 1:4 slope: its
  // downhill edge hangs.
  const slope = (x) => -x * 0.25;
  const ps = pieces([box(0, 0.25, 0, 2, 0.5, 2)]);
  const u = underGap(ps, slope);
  assert.ok(u.hanging > 10 && u.worst.gap > 0.2 && u.worst.x > 0.8, JSON.stringify(u));
  const level = underGap(ps, () => 0);
  assert.equal(level.hanging, 0);
});

const FORMS = {
  tuft: () => plants.tuftGeometry(), reed: () => plants.reedGeometry(), frond: () => plants.frondGeometry(), succulent: () => plants.succulentGeometry(),
  'shrub mass': () => plants.shrubMassGeometry(), needle: () => plants.needleGeometry(), pincushion: () => plants.pincushionGeometry(), protea: () => plants.proteaGeometry(), daisy: () => plants.daisyGeometry(),
  penguin: () => penguinGeometry(), seal: () => sealGeometry(), whale: () => whaleGeometry(), tortoise: () => tortoiseGeometry(), oystercatcher: () => oystercatcherGeometry(),
  ...Object.fromEntries(Array.from({ length: ROCK_VARIANTS }, (_, v) => [`rock ${v}`, () => rockGeometry(4, v)])),
};

test('every plant, animal and rock form is one thing: no part further than 3% of its size from the rest', () => {
  const bad = [];
  for (const [name, make] of Object.entries(FORMS)) {
    const g = make();
    g.computeBoundingBox();
    const size = g.boundingBox.getSize(new THREE.Vector3());
    const extent = Math.max(size.x, size.y, size.z);
    const r = formParts(name, g, { voxel: Math.max(0.004, extent / 120) });
    for (const group of r.groups) if (group.gap > extent * 0.03) bad.push(`${name}: a ${group.size.toFixed(2)} part ${Number.isFinite(group.gap) ? group.gap.toFixed(3) : 'far'} from the rest (form ${extent.toFixed(2)})`);
  }
  assert.deepEqual(bad, []);
});
