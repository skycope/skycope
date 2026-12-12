import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createCat } from '../src/cat.js';
import { formGeometry } from '../src/animal-forms.js';

test('blocked module workers still produce visible cat and wildlife meshes', async () => {
  const original = globalThis.Worker;
  globalThis.Worker = class {
    constructor() { throw new Error('module workers blocked'); }
  };
  try {
    const cat = createCat(new THREE.Group(), { light: true });
    assert.ok(cat.ready);
    cat.dispose();
    const build = () => new THREE.BoxGeometry();
    const first = formGeometry('first', {}, build);
    await new Promise(resolve => setTimeout(resolve, 0));
    const second = formGeometry('second', {}, build);
    for (const mesh of [first, second]) {
      assert.ok(mesh.userData.ready && mesh.index.count > 0);
      mesh.dispose();
    }
  } finally {
    if (original === undefined) delete globalThis.Worker;
    else globalThis.Worker = original;
  }
});
