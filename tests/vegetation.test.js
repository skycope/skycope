import assert from "node:assert/strict";
import { test } from "node:test";
import { vegetationLayout, createVegetation } from "../src/vegetation.js";
import { shoreDistance } from "../src/terrain.js";

test("seeded habitats contain multiple growth layers without planting in the sea", () => {
  for (const seed of [1, 1847, 4294967295]) {
    const plants = vegetationLayout(seed);
    assert.deepEqual(
      new Set(plants.map((p) => p.kind)),
      new Set([
        "tree",
        "fern",
        "shrub",
        "grass",
        "moss",
        "protea",
        "aloe",
        "restio",
        "erica",
        "daisies",
      ]),
    );
    assert.ok(new Set(plants.map((p) => p.ecotype)).size >= 3);
    assert.ok(
      plants.every((p) => shoreDistance(p.x, p.z) > 0 && p.height > 0),
    );
    // Coastal exposure keeps canopy interior: no full-height tree at the edge.
    const trees = plants.filter((p) => p.kind === "tree");
    assert.ok(trees.some((p) => p.form === "snag" || p.form === "sapling"));
    assert.ok(
      trees.every((p) => shoreDistance(p.x, p.z) > 12 || p.interior < 0.6),
    );
    assert.deepEqual(plants, vegetationLayout(seed));
    assert.notDeepEqual(plants, vegetationLayout(seed + 1));
  }
});

test("procedural growth stays finite and within the instancing budget", () => {
  const plants = createVegetation(1847);
  // Denser groves, six-segment trunks and root flares; LOD keeps draw cost bounded.
  assert.ok(plants.wood.length < 160000);
  assert.ok(plants.leaves.length < 120000);
  assert.ok(plants.clusters.length > 10000 && plants.clusters.length < 250000);
  assert.ok(plants.turf.length > 3000 && plants.turf.length < 30000);
  // Every plant part is anchored to its own ground height.
  assert.ok([...plants.wood, ...plants.clusters, ...plants.turf].every((p) => Number.isFinite(p.ground)));
  // Fynbos flowers are present in every family, and stay within budget.
  for (const kind of ["daisy", "protea", "pincushion", "spike", "bell"])
    assert.ok(plants.flowers[kind].length > 0, `${kind} flowers`);
  const flowers = Object.values(plants.flowers).flat();
  assert.ok(flowers.length < 40000);
  for (const instance of [
    ...plants.wood,
    ...plants.leaves,
    ...plants.clusters,
    ...flowers,
  ]) {
    assert.ok(instance.position.toArray().every(Number.isFinite));
    assert.ok(
      instance.scale.toArray().every((v) => Number.isFinite(v) && v > 0),
    );
  }
});

// QA-08: every leafy shoot grows from wood. Its petiole (the instance's
// origin) lies inside a drawn wood segment of the same plant, by
// construction in colonizeCrown, not within a tolerance (shoots were
// scattered up to 46 cm off their twigs).
test("every leaf cluster's petiole lies in the wood it grows from", async () => {
  const THREE = await import("three");
  const { wood, clusters } = createVegetation(1847);
  const byPlant = new Map();
  const m = new THREE.Matrix4(), a = new THREE.Vector3(), b = new THREE.Vector3(), q = new THREE.Quaternion();
  for (const w of wood) {
    const plant = w.id.split(":").slice(0, -2).join(":");
    m.compose(w.position, q.setFromEuler(w.rotation), w.scale);
    a.set(0, -0.5, 0).applyMatrix4(m);
    b.set(0, 0.5, 0).applyMatrix4(m);
    if (!byPlant.has(plant)) byPlant.set(plant, []);
    byPlant.get(plant).push([a.clone(), b.clone(), w.scale.x]);
  }
  let off = 0, worst = 0;
  const p = new THREE.Vector3(), d = new THREE.Vector3();
  for (const c of clusters) {
    let best = Infinity;
    for (const [s, e, r] of byPlant.get(c.id.split(":").slice(0, -2).join(":")) ?? []) {
      d.subVectors(e, s);
      const t = Math.min(1, Math.max(0, p.subVectors(c.position, s).dot(d) / d.lengthSq()));
      best = Math.min(best, p.copy(s).addScaledVector(d, t).distanceTo(c.position) - r);
    }
    if (best > 0.001) { off++; worst = Math.max(worst, best); }
  }
  assert.equal(off, 0, `${off} of ${clusters.length} shoots grow off their wood (worst ${worst.toFixed(3)} m)`);
});
