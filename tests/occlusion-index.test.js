import { strictEqual } from 'node:assert';
import test from 'node:test';
import { occlusionField } from '../src/occlusion-index.js';

test('shared shade index preserves the three bake masks and legacy cell edges', () => {
  const objects = [
    { x: 6, z: -6, r: 4, k: 0.32 },
    { x: -0.5, z: 0, r: 0.75, k: 0.5, foot: true },
    { x: 2, z: -1, r: 2, k: 0.55, rock: true },
    { x: 0, z: 0, r: 3, k: 0.3 },
  ];
  const fields = occlusionField(objects);
  const cell = x => Math.floor(x/6);
  for (const name of Object.keys(fields)) {
    for (let x=-3; x<=14; x+=0.25) for (let z=-14; z<=6; z+=0.25) {
      let visible = 1;
      for (let i=cell(x)-1; i<=cell(x)+1; i++) for (let j=cell(z)-1; j<=cell(z)+1; j++) {
        for (const o of objects) {
          if (cell(o.x)!==i || cell(o.z)!==j) continue;
          if (name !== 'ground' && o.rock || name === 'wood' && o.foot) continue;
          const d2 = (x-o.x)**2 + (z-o.z)**2;
          if (d2<=4*o.r*o.r) visible *= 1-o.k*Math.exp(-d2/(o.r*o.r));
        }
      }
      strictEqual(fields[name](x,z), 0.3 + 0.7*visible);
    }
  }
});
