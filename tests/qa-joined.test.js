// The joined frame's cat against what is solid (tests/qa-joined.js): the
// landmarks the core packs must stop the walker as they do in live.
import test from 'node:test';
import assert from 'node:assert/strict';
import { joinedWalker, liveSolids, targets, approach } from './qa-joined.js';

test('joined walker: the cat cannot walk into any landmark (lighthouse, beacon, cottage, wreck, pool, milkwood)', () => {
  const J = joinedWalker(1847);
  const truth = liveSolids(1847, J.obstacles);
  const list = targets(J, truth).filter((t) => t.kind === 'landmark' || t.kind.startsWith('solid:'));
  assert.ok(list.length > 6, `found ${list.length} landmark targets`);
  const worst = { depth: 0, trunk: 0, at: null };
  for (const t of list) for (const r of approach(J, truth, t, { bearings: 4 })) {
    if (r.depth > worst.depth) { worst.depth = r.depth; worst.at = `${r.label} from ${r.x},${r.z}`; }
    if (r.trunk > worst.trunk) { worst.trunk = r.trunk; worst.at = `${r.label} from ${r.x},${r.z}`; }
  }
  assert.ok(worst.depth < 0.12, `the body went ${worst.depth} m into a solid (${worst.at})`);
  assert.ok(worst.trunk < 0.08, `the cat went ${worst.trunk} m inside a landmark's trunk (${worst.at})`);
});

test('joined camera: the lens never jumps and keeps clear of the ground on the steepest slopes (seed 42)', async () => {
  const { cameraTargets, cameraDrive } = await import('./qa-joined.js');
  const J = joinedWalker(42);
  let jump = 0, over = Infinity, where = '';
  for (const t of cameraTargets(J, { shrubs: 6, trees: 4, slopes: 6 })) {
    const h = t.kind === 'slope' ? t.down : 0;
    const starts = t.kind === 'slope' ? [[t.x - Math.sin(h) * 4, t.z - Math.cos(h) * 4, h]] : [[t.x, t.z + 4, Math.PI]];
    for (const [x, z, heading] of starts) {
      const r = cameraDrive(J, { x, z, heading, seconds: 4, orbit: t.kind === 'tree' ? 0.8 : 0 });
      if (r.maxJump > jump) { jump = r.maxJump; where = `${t.kind} from ${x.toFixed(1)},${z.toFixed(1)}`; }
      if (t.kind === 'slope') over = Math.min(over, r.minOverGround);
    }
  }
  assert.ok(jump < 0.7, `the lens jumped ${jump} m in one frame (${where})`);
  assert.ok(over > 0.4, `walking down the steepest slopes the lens came within ${over} m of the ground under it`);
});

test("near-lens foliage fade: culled into the dither bin, thinned per pixel, switch on by default", async () => {
  const { readFileSync } = await import("node:fs");
  const read = (f) => readFileSync(new URL(`../src/core/shaders/${f}`, import.meta.url), "utf8");
  assert.match(read("cull-instances.wgsl"), /nearLens[\s\S]*fading = .*nearLens/);
  assert.match(read("vis-dither.wgsl"), /lens_keep\(1\.0 \/ in\.clip\.w\)/);
  assert.match(read("vis-cutout.wgsl"), /lens_keep\(1\.0 \/ in\.clip\.w\)/);
  assert.match(readFileSync(new URL("../src/core/renderer.js", import.meta.url), "utf8"), /lensFade: true/);
});

test('tuft seed heads: spikelets are small and sit on a culm that reaches them', async () => {
  const { tuftGeometry, tuftNearGeometry } = await import('../src/plant-forms.js');
  for (const [name, g] of [['tuft', tuftGeometry(20, 3, 2)], ['near', tuftNearGeometry()]]) {
    const pos = g.attributes.position, idx = g.index.array;
    const P = (i) => [pos.getX(i), pos.getY(i), pos.getZ(i)];
    const tris = [];
    for (let i = 0; i < idx.length; i += 3) tris.push([P(idx[i]), P(idx[i + 1]), P(idx[i + 2])]);
    const edge = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    // Panicle triangles: all vertices above 1.0 m (blades never reach it).
    const high = tris.filter((t) => t.every((v) => v[1] > 0.95));
    assert.ok(high.length > 0, `${name}: has seed heads`);
    for (const t of high) {
      const longest = Math.max(edge(t[0], t[1]), edge(t[1], t[2]), edge(t[2], t[0]));
      assert.ok(longest < 0.075, `${name}: spikelet ${longest.toFixed(3)} m long`);
    }
    // Culms span from near the ground to the panicle; every spikelet's top must sit on one.
    const culms = tris.filter((t) => Math.min(...t.map((v) => v[1])) < 0.5 && Math.max(...t.map((v) => v[1])) > 0.95);
    assert.ok(culms.length > 0, `${name}: has culms`);
    const near = (p) => {
      let best = Infinity;
      for (const t of culms) for (let e = 0; e < 3; e++) {
        const a = t[e], b = t[(e + 1) % 3];
        const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const u = Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / (ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2)));
        best = Math.min(best, Math.hypot(p[0] - a[0] - ab[0] * u, p[1] - a[1] - ab[1] * u, p[2] - a[2] - ab[2] * u));
      }
      return best;
    };
    for (const t of high) {
      const top = t.reduce((m, v) => (v[1] > m[1] ? v : m));
      assert.ok(near(top) < 0.03, `${name}: spikelet ${near(top).toFixed(3)} m from any culm`);
    }
  }
});
