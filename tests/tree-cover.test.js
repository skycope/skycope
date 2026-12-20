// Every living tree keeps its leaves: at growth, and at every distance level
// the forest draws its shoots with. Snags (form "snag") are the only bare
// trees, and they stay rare.
import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { createVegetation } from "../src/vegetation.js";
import { createForest, assignShootShares } from "../src/forest.js";

const SEEDS = [1847, 1, 99999];
const treeOf = (organ) => organ.id.split(":").slice(0, -2).join(":");

function byTree(v) {
  const trees = new Map();
  for (const p of v.layout) if (p.kind === "tree") trees.set(p.id, { plant: p, clusters: [], fronds: 0, dead: 0, wood: 0 });
  for (const c of v.clusters) trees.get(treeOf(c))?.clusters.push(c);
  for (const f of v.fronds) { const t = trees.get(treeOf(f)); if (t) t.fronds++; }
  for (const w of v.wood) {
    const t = trees.get(treeOf(w));
    if (!t) continue;
    t.wood++;
    if (w.materialClass === "dead") t.dead++;
  }
  return [...trees.values()];
}

test("every living tree grows leaves and keeps most of its twigs alive; snags are rare", () => {
  for (const seed of SEEDS) {
    const trees = byTree(createVegetation(seed, { milkwood: true }));
    const snags = trees.filter((t) => t.plant.form === "snag").length;
    assert.ok(snags <= trees.length * 0.05, `seed ${seed}: ${snags} snags of ${trees.length}`);
    for (const t of trees) {
      if (t.plant.form === "snag") continue;
      assert.ok(t.clusters.length + t.fronds > 0, `seed ${seed}: ${t.plant.id} (${t.plant.form}, ${t.plant.height.toFixed(1)} m) has no leaves`);
      assert.ok(t.dead <= t.wood * 0.3, `seed ${seed}: ${t.plant.id} has ${t.dead} of ${t.wood} wood segments dead`);
    }
  }
});

test("at every distance level each tree's crown keeps at least 60% of its leaf area", () => {
  const land = new THREE.Group();
  createForest(land, 1847, { milkwood: true, joinedForms: true, grownShoots: true });
  const chunk = land.userData.lodChunks.find((c) => c.meshes.find(Boolean)?.material?.name === "shoots");
  assert.ok(chunk, "no shoot chunk");
  const v = createVegetation(1847, { milkwood: true });
  assignShootShares(v.clusters);
  const trees = byTree(v).filter((t) => t.clusters.length);
  for (const [i, level] of chunk.levels.entries()) {
    const keep = typeof level.keep === "function" ? level.keep : () => true;
    const grow = level.grow ?? 1;
    let worst = Infinity, worstId = "";
    for (const t of trees) {
      let all = 0, kept = 0;
      for (const c of t.clusters) {
        const a = c.scale.x * c.scale.z;
        all += a;
        if (keep(c)) kept += a * grow * grow;
      }
      if (kept / all < worst) { worst = kept / all; worstId = t.plant.id; }
    }
    assert.ok(worst >= 0.6, `level ${i} (${level.px} px): ${worstId} keeps ${(worst * 100).toFixed(0)}% of its leaf area`);
  }
});
