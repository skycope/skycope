// Standing water and the marks bodies leave on water (QA-01, QA-02):
// the pool is water the walker wades in and the wake ripples, never the
// sea's; any animal's wake goes through one capped pool of sources, only
// while it moves through the surface; nothing is added at rest.
import test from 'node:test';
import assert from 'node:assert/strict';
import { island } from './interaction-harness.js';
import { createWalker } from '../src/walker.js';
import { createWake, WAKE, WAKE_SEGMENTS, MOVER_STRIDE } from '../src/wake.js';
import { createSea } from '../src/sea-surface.js';
import { createWaveModes } from '../src/wave-modes.js';
import { swellUniform } from '../src/swell.js';
import { stillWater, STILL_RINGS } from '../src/place-kit.js';
import { waterMark } from '../src/animal-forms.js';

function poolWorld(seed = 1847) {
  const { places, obstacles } = island(seed);
  const waters = places.obstacles.waters;
  const modes = createWaveModes(seed);
  const sea = createSea(seed, modes.data);
  const wind = [4, 2];
  const swell = swellUniform(seed, wind);
  const wake = createWake();
  const walker = createWalker({ ...obstacles, waters }, sea, wake);
  const tick = (t) => { modes.update(t, wind); sea.set(t, swell, wind); wake.tick(t); };
  const pool = places.layout.find((p) => p.kind === 'pool');
  return { places, waters, sea, wake, walker, tick, pool };
}

test('every place that draws still water declares it, and the pool is one', () => {
  const { places, waters, pool } = poolWorld();
  assert.ok(pool, 'the seed has a pool');
  assert.equal(waters.length, 1);
  const [still] = waters;
  assert.equal(still.kind, 'still');
  assert.ok(still.contains(pool.x, pool.z));
  assert.ok(!still.contains(pool.x + 4, pool.z), 'the water ends at the basin');
  // Every film drawn with the still-water material is declared water: its
  // middle lies in a body at the body's level.
  let films = 0;
  places.group.updateMatrixWorld(true);
  places.group.traverse((o) => {
    if (!o.isMesh || o.material?.customProgramCacheKey?.() !== 'places-water') return;
    films++;
    o.geometry.computeBoundingBox();
    const c = o.geometry.boundingBox.getCenter(new o.position.constructor()).applyMatrix4(o.matrixWorld);
    const body = waters.find((w) => w.contains(c.x, c.z));
    assert.ok(body, 'a drawn film with no declared body');
    assert.ok(Math.abs(body.level - c.y) < 0.01, 'the body is at the film\'s height');
  });
  assert.equal(films, waters.length);
});

test('a still pool stays still: its level never moves with the sea, and nothing ripples it untouched', () => {
  const { wake, walker, tick, waters, pool } = poolWorld();
  const [still] = waters;
  const seen = new Set();
  for (let t = 0; t < 40; t += 0.25) {
    tick(t);
    const w = walker.water(pool.x + 0.3, pool.z - 0.2);
    seen.add(w.level.toFixed(6));
    assert.equal(w.flowX, 0);
    assert.equal(w.flowZ, 0);
    assert.equal(w.breaking, 0);
    wake.pack();
  }
  assert.deepEqual([...seen], [still.level.toFixed(6)], 'one level over 40 s of swell');
  assert.equal(still.rings.length, 0, 'no rings without a touch');
  // The sea under the shelf is far below: the pool is not the sea's.
  assert.ok(still.level > 0.3);
});

test('a cat walking through the pool wades, wets and ripples the pool, and the sea sees none of it', () => {
  const { wake, walker, tick, waters, pool } = poolWorld();
  const [still] = waters;
  const { cat, camera } = walker;
  cat.x = pool.x - 0.9; cat.z = pool.z; cat.y = walker.surface(cat.x, cat.z);
  cat.heading = Math.PI / 2; camera.yaw = cat.heading;
  let t = 0, wet = 0, deepest = 0;
  for (let f = 0; f < 150; f++) {
    t += 1 / 60;
    tick(t);
    walker.update(1 / 60, { move: [0, 1], run: false, jump: false }, null);
    if (still.contains(cat.x, cat.z)) {
      wet = Math.max(wet, cat.soak);
      deepest = Math.max(deepest, cat.water);
      assert.equal(wake.body.immersion, 0, 'the sea draws no collar for a cat in the pool');
    }
  }
  assert.ok(deepest > 0.1, `the cat stood in the water (deepest ${deepest.toFixed(2)} m)`);
  assert.ok(cat.wade > 0.2 || cat.swim > 0.2, 'wading or swimming posture');
  assert.ok(wet > -0.2, 'the coat wets');
  assert.ok(still.rings.length > 0, 'the pool takes rings from the moving body');
  // Footfalls and splashes inside go to the pool too.
  const before = still.rings.length;
  wake.ring(pool.x, pool.z, 0.8);
  assert.equal(still.rings.length, Math.min(STILL_RINGS, before + 1));
  const data = wake.pack();
  // No ring, trail point or paw of it in the sea's texels.
  for (let i = 0; i < WAKE.rings; i++) assert.equal(data[(3 + WAKE.trail + WAKE.paws + i) * 4 + 3], 0);
  // And the rings age out: the water goes still again.
  for (let k = 0; k < 40; k++) { t += 0.25; tick(t); }
  assert.equal(still.rings.length, 0);
});

test('stillWater: outline, constant level, capped rings on its own clock', () => {
  const ripples = { rings: { value: new Float32Array(STILL_RINGS * 4) }, count: { value: 0 }, clock: { value: 0 } };
  const body = stillWater({ id: 't', x: 10, z: 5, level: 1.2, outline: (a) => 1 + 0.2 * Math.cos(a), ripples });
  assert.ok(body.contains(11.1, 5) && !body.contains(11.3, 5));
  assert.ok(body.contains(10, 5.95) && !body.contains(10, 6.05));
  assert.equal(body.at(10, 5).level, 1.2);
  for (let i = 0; i < 30; i++) body.ring(10, 5, i * 0.01, 1);
  assert.equal(body.rings.length, STILL_RINGS);
  assert.equal(ripples.count.value, STILL_RINGS);
  body.tick(100);
  assert.equal(body.rings.length, 0);
  assert.equal(ripples.count.value, 0);
  assert.equal(ripples.clock.value, 100);
});

// A body moved by hand on the wake's clock: x, z, y each frame.
function drive(wake, body, frames, at, o) {
  let t = wake.now, hits = 0;
  for (let f = 0; f < frames; f++) {
    t += 1 / 60;
    wake.tick(t);
    const p = at(f);
    hits += waterMark(wake, body, { heading: 0, level: 0, radius: 0.25, length: 2, ...o, ...p });
    wake.pack();
  }
  return hits;
}

test('a wake only while moving and in the water; nothing at rest', () => {
  const wake = createWake();
  wake.tick(0);
  const seal = {};
  // Afloat but still: nothing.
  drive(wake, seal, 120, () => ({ x: 0, z: 0, y: 0.05 }));
  assert.equal(wake.sources.filter((s) => s.key).length, 0, 'a still body claims no source');
  wake.tick(wake.now + 0.01);
  assert.equal(wake.pack(), null, 'and nothing is uploaded after the idle frame');
  // Moving through dry air (level −∞): nothing.
  drive(wake, seal, 120, (f) => ({ x: f * 0.01, z: 0, y: 0.05 }), { level: -Infinity });
  assert.equal(wake.sources.filter((s) => s.key).length, 0, 'a dry body claims no source');
  // Swimming: a source and a trail.
  drive(wake, seal, 180, (f) => ({ x: 2 + f * 0.012, z: 0, y: 0.05 }));
  const mine = wake.sources.find((s) => s.key === seal);
  assert.ok(mine && mine.trail.length >= 3, 'a swimming body lays a trail');
  // Deep under (3 m below): no mark.
  const diver = {};
  drive(wake, diver, 60, (f) => ({ x: 20 + f * 0.02, z: 0, y: -3 }));
  assert.ok(!wake.sources.some((s) => s.key === diver), 'a deep body leaves the surface alone');
  // Stopping: its source is let go once the trail has faded.
  drive(wake, seal, 60 * 16, () => ({ x: 4.16, z: 0, y: 0.05 }));
  assert.ok(!wake.sources.some((s) => s.key === seal && s.trail.length), 'the trail fades');
  assert.ok(!wake.sources.some((s) => s.key === seal), 'the source is free again');
});

test('the source pool is capped: never more than four bodies or six points each, the nearest kept', () => {
  const wake = createWake();
  wake.tick(0);
  const eye = { x: 0, z: 0 };
  const bodies = Array.from({ length: 10 }, () => ({}));
  let t = 0;
  for (let f = 0; f < 600; f++) {
    t += 1 / 60;
    wake.tick(t);
    // Updated far first, so the order they call in must not decide.
    for (let i = bodies.length - 1; i >= 0; i--) waterMark(wake, bodies[i], { x: 3 + i * 4 + f * 0.01, z: 0, y: 0.05, heading: Math.PI / 2, level: 0, radius: 0.2, length: 1.8, eye });
    const data = wake.pack();
    const packed = data[64 * 4 + 3] % 16;
    assert.ok(packed <= WAKE.sources);
    assert.ok(wake.sources.every((s) => s.trail.length <= WAKE.sourceTrail));
  }
  const held = wake.sources.map((s) => bodies.indexOf(s.key)).sort((a, b) => a - b);
  assert.deepEqual(held, [0, 1, 2, 3], 'the four nearest the eye hold the sources');
  assert.ok(wake.sources.every((s) => s.trail.length >= 4), 'and keep their trails (no thrashing)');
  // The budget the shader may pay per pixel, before and after.
  assert.equal(WAKE_SEGMENTS.before, 37);
  assert.equal(WAKE_SEGMENTS.sources, 24);
  assert.equal(MOVER_STRIDE, 3 + WAKE.sourceTrail);
  assert.ok(64 + 1 + WAKE.sources * MOVER_STRIDE + WAKE.sourceRings <= WAKE.width);
});

test('far bodies leave no marks; an entry is rings, spray and the sound on one frame', () => {
  const wake = createWake();
  wake.tick(0);
  const sprays = [];
  const spray = { emit: (o) => sprays.push({ ...o, at: wake.now }) };
  const rings = [];
  const ring0 = wake.ring.bind(wake);
  wake.ring = (x, z, s, size) => { rings.push({ at: wake.now, size }); ring0(x, z, s, size); };
  // A seal 200 m off swimming: no source, no rings.
  const far = {};
  drive(wake, far, 120, (f) => ({ x: 200 + f * 0.012, z: 0, y: 0.05 }), { eye: { x: 0, z: 0 }, spray });
  assert.ok(!wake.sources.some((s) => s.key === far));
  // A seal falling in near the eye: splash returned on the frame of the rings and spray.
  const diver = {};
  let hitAt = null;
  let t = wake.now;
  for (let f = 0; f < 60; f++) {
    t += 1 / 60;
    wake.tick(t);
    const y = 1 - f * 0.05;
    const hit = waterMark(wake, diver, { x: 5, z: 0, y, heading: 0, level: 0, radius: 0.25, length: 2, eye: { x: 0, z: 0 }, spray });
    if (hit) { assert.equal(hitAt, null, 'one entry'); hitAt = wake.now; }
  }
  assert.ok(hitAt !== null, 'the entry is heard');
  assert.deepEqual(rings.map((r) => r.at), [hitAt], 'one ring set, that frame');
  assert.ok(rings[0].size > 0, 'sized to the body, not the cat');
  assert.deepEqual(sprays.map((s) => s.at), [hitAt], 'one spray burst, that frame');
  // Scale: a penguin's burst is smaller than a seal's.
  const small = [];
  const bird = {};
  t = wake.now;
  for (let f = 0; f < 60; f++) {
    t += 1 / 60;
    wake.tick(t);
    waterMark(wake, bird, { x: 7, z: 0, y: 0.6 - f * 0.05, heading: 0, level: 0, radius: 0.1, length: 0.6, eye: { x: 0, z: 0 }, spray: { emit: (o) => small.push(o) } });
  }
  assert.equal(small.length, 1);
  assert.ok(small[0].count < sprays[0].count && small[0].size < sprays[0].size);
});

test('wading: a ring per footfall only while walking in water', () => {
  const wake = createWake();
  wake.tick(0);
  const rings = [];
  const ring0 = wake.ring.bind(wake);
  wake.ring = (x, z, s, size) => { rings.push(size); ring0(x, z, s, size); };
  const bird = {};
  const o = { y: 0.35, heading: 0, level: 0.05, bed: 0, standing: true, radius: 0.1, length: 0.6 };
  drive(wake, bird, 120, () => ({ x: 0, z: 0 }), o);
  assert.equal(rings.length, 0, 'standing still in the wash: nothing');
  drive(wake, bird, 120, (f) => ({ x: f * 0.006, z: 0 }), o);
  assert.ok(rings.length >= 4, `footfalls ring (${rings.length})`);
  assert.ok(rings.every((s) => s > 0 && s < 0.1), 'small rings, sized to a foot');
  const n = rings.length;
  drive(wake, bird, 120, (f) => ({ x: 1 + f * 0.006, z: 0 }), { ...o, level: -Infinity });
  assert.equal(rings.length, n, 'dry ground: none');
});
