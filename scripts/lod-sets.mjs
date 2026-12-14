// Every instance set's levels of detail, without rendering: how many
// instances, how big, where each level begins for them and in pixels, what
// share each level keeps, and its triangles per instance.
//   node scripts/lod-sets.mjs [seed]
import * as T from "three";
import { createForest } from "../src/forest.js";
import { REFERENCE_FOCAL } from "../src/instance-lod.js";
const land = new T.Group();
land.scale.z = -1;
createForest(land, Number(process.argv[2] || 1847));
const sets = new Map();
for (const c of land.userData.lodChunks) {
  let s = sets.get(c.levels);
  if (!s) sets.set(c.levels, (s = { label: c.levels.set ?? c.meshes.find(Boolean).name, chunks: [] }));
  s.chunks.push(c);
}
const pct = (a, p) => a[Math.min(a.length - 1, Math.floor(a.length * p))];
const f = (x) => (x >= 100 ? x.toFixed(0) : x.toFixed(x >= 10 ? 1 : 2));
for (const [levels, s] of sets) {
  const sizes = [];
  const kept = levels.map(() => 0);
  for (const c of s.chunks)
    for (let i = 0; i < c.count; i++) {
      sizes.push(c.sizes[i]);
      levels.forEach((_, l) => { if (c.kept[i] & (1 << l)) kept[l]++; });
    }
  sizes.sort((a, b) => a - b);
  const n = sizes.length;
  console.log(`${s.label}: ${n} instances, ${s.chunks.length} chunks, size p5/50/95/99/max ${f(pct(sizes, 0.05))}/${f(pct(sizes, 0.5))}/${f(pct(sizes, 0.95))}/${f(pct(sizes, 0.99))}/${f(sizes[n - 1])} m`);
  levels.forEach((l, i) => {
    const tri = (l.geometry.index?.count ?? l.geometry.attributes.position.count) / 3;
    const at = i ? `below ${l.px} px: from ${f((2 * pct(sizes, 0.05) * REFERENCE_FOCAL) / l.px)}/${f((2 * pct(sizes, 0.5) * REFERENCE_FOCAL) / l.px)}/${f((2 * pct(sizes, 0.95) * REFERENCE_FOCAL) / l.px)} m` : "near";
    console.log(`   ${i}: ${at}, grow ${l.grow.toFixed(2)}, ${tri} tri, keeps ${((kept[i] / n) * 100).toFixed(0)}%`);
  });
}
