// The follow camera's CPU: walker.update per frame (the cat's step and the
// camera's) on the calm traces, for this walker and, given --before <file>
// (a walker.js copied beside src/, e.g. src/_walker-before.js), for that one
// too, interleaved on the same world so the machine's state is shared.
//   node scripts/camera-cpu.mjs [--seed 1847] [--before src/_walker-before.js] [--rounds 3]
import { buildWorld, stepWorld, placeCat } from '../tests/qa-world.js';
import { calmTraces } from '../tests/qa-camera.js';
import { createWalker } from '../src/walker.js';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const seed = +arg('seed', 1847);
const rounds = +arg('rounds', 3);
const before = arg('before', null);
const world = buildWorld(seed);
for (let i = 0; i < 10; i++) stepWorld(world, 1 / 30);
const make = async (mod) => (mod ? (await import(new URL(`../${mod}`, import.meta.url))).createWalker : createWalker)(world.forest.obstacles, world.sea, null);
const walkers = { now: await make(null) };
if (before) walkers.before = await make(before);
const traces = calmTraces(world, { ceremonies: false });
const dt = 1 / 60;
const time = Object.fromEntries(Object.keys(walkers).map((k) => [k, { ms: 0, frames: 0 }]));
for (let r = 0; r < rounds; r++)
  for (const [key, w] of r % 2 ? Object.entries(walkers).reverse() : Object.entries(walkers)) {
    for (const tr of traces) {
      // (The trace's start places world.walker; place this one the same.)
      tr.start();
      const c = world.walker.cat;
      placeCat(w, c.x, c.z, c.heading);
      w.camera.targetY = w.cat.y;
      for (let f = 0; f < 30; f++) w.update(dt, { move: [0, 0], run: false, jump: false }, null);
      const n = Math.round(tr.seconds * 60);
      const t0 = performance.now();
      for (let f = 0; f < n; f++) w.update(dt, tr.input(f * dt, f, 60), null);
      time[key].ms += performance.now() - t0;
      time[key].frames += n;
    }
  }
for (const [k, v] of Object.entries(time)) console.log(`${k}: ${(1000 * v.ms / v.frames).toFixed(1)} µs per walker.update (${v.frames} frames)`);
