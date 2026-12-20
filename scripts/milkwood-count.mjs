// The landmark milkwood's triangles, near and far, by part (tree work, 18 Dec):
//   node scripts/milkwood-count.mjs [--seed 1847] [--live]
import * as THREE from "three";
import { buildMilkwood } from "../src/place-milkwood.js";
import { placesLayout } from "../src/place-layout.js";

const args = process.argv.slice(2);
const seed = Number(args[args.indexOf("--seed") + 1] || 1847);
const p = placesLayout(seed).find((q) => q.id === "milkwood");
const m = new THREE.MeshStandardMaterial();
const materials = new Proxy({}, { get: () => m });
const b = buildMilkwood(p, materials, { seed, milkwood: !args.includes("--live") });
const tris = (o) => {
  const g = o.geometry;
  const n = g.index ? g.index.count / 3 : g.attributes.position.count / 3;
  return o.isInstancedMesh ? n * o.count : n;
};
const levels = b.levels?.group?.children ?? b.lod.near.children;
levels.forEach((root, i) => {
  const parts = [];
  root.traverse((o) => { if (o.isMesh) parts.push([o.isInstancedMesh ? `inst x${o.count} (${tris({ geometry: o.geometry })}/each)` : "mesh", Math.round(tris(o))]); });
  console.log(i ? "far" : "near", parts.filter(([, t]) => t > 1).map(([k, t]) => `${k}: ${t}`).join(" | "), "total", parts.reduce((a, [, t]) => a + (t > 1 ? t : 0), 0));
});
console.log("crown", JSON.stringify(b.crown), "solids", b.surfaces.solids.length, "perch", JSON.stringify(b.affordances[0] ?? null).slice(0, 120));
