// What three.js draws besides the land core, per owner: meshes, triangles
// (x instances), skinned vertices, sun-shadow casters, shader patches,
// transparency. Plain JS, no GPU: the world built in landscape.js's order
// (as tests/qa-world.js), seed 1847, 60 steps so instance counts settle.
//   node scripts/hw/actors-count.mjs [--json]
import * as THREE from "three";
globalThis.window ??= { location: { search: "" } };
const src = (n) => import(new URL(`../../src/${n}`, import.meta.url).href);
const [{ createForest }, { createPlaces }, { createWildlife }, { createFauna }, { createCritters }, { createCat }, { createWisp }, { createBoat }, { createMotes }, { createFireflies }, { createJellies }, home, { createPrecipitation }] = await Promise.all(
  ["forest.js", "places.js", "wildlife.js", "fauna.js", "critters.js", "cat.js", "wisp.js", "boat.js", "motes.js", "fireflies.js", "boat-jellies.js", "place-home.js", "precipitation.js"].map(src));
const { surfaceOf } = await src("walker.js");
const seed = 1847;
const scene = new THREE.Scene(), land = new THREE.Group();
const owner = new Map();
const mark = (name, fn, parent = land) => { const from = parent.children.length; const r = fn(); parent.children.slice(from).forEach((c) => owner.set(c, name)); return r; };
const forest = mark("forest (core)", () => createForest(land, seed, {}));
const places = mark("places", () => createPlaces(land, seed, { shared: land.userData.forestShared }));
forest.obstacles.trunks.push(...places.obstacles.trunks);
forest.obstacles.domes.push(...places.obstacles.domes);
forest.obstacles.blockers = places.blockers; forest.obstacles.waters = places.obstacles.waters;
const site = home.homeLanternSite(forest.obstacles);
const lantern = home.buildHomeLantern(site, {});
mark("home lantern", () => { land.add(lantern.lod.near); if (lantern.extra) land.add(lantern.extra); });
mark("fauna (gulls, cormorants, dolphins)", () => createFauna(land, seed));
const cat = mark("cat", () => createCat(land, { sync: true }));
const critters = mark("critters (butterflies, crabs, beach gulls)", () => createCritters(land, seed, forest.obstacles.flowers, forest.obstacles));
const boatPlace = places.layout.find((p) => p.id === "boat") ?? null;
const wild = mark("wildlife (penguins, seals, whale, tortoise, oystercatchers, spray)", () => createWildlife(land, seed, { obstacles: forest.obstacles, boatPlace, lantern: site }));
mark("wisp", () => createWisp(land, {}));
mark("boat", () => createBoat(land, { shared: land.userData.forestShared, landmark: boatPlace, hull: places.boatHull, seed }));
mark("jellies", () => createJellies(land, seed, {}));
scene.add(land);
mark("motes", () => createMotes(scene, seed), scene);
mark("fireflies", () => createFireflies(scene, seed, { crown: places.crown, surface: surfaceOf(forest.obstacles) }), scene);
mark("rain", () => createPrecipitation(scene, seed, { habitat: forest.habitat, obstacles: forest.obstacles }), scene);
// The cat's ground parts are added to land by createCat (contact, prints, dust, spray).
const rows = new Map();
function ownerOf(o) { for (let p = o; p; p = p.parent) if (owner.has(p)) return owner.get(p); return "?"; }
scene.traverse((o) => {
  if (!(o.isMesh || o.isPoints || o.isLine)) return;
  const own = ownerOf(o);
  if (own.startsWith("forest")) return;
  const m = Array.isArray(o.material) ? o.material[0] : o.material;
  const g = o.geometry, pos = g?.attributes?.position;
  if (!pos) return;
  const idx = Math.min(g.index ? g.index.count : pos.count, g.drawRange.count);
  const n = o.isInstancedMesh ? o.count : g.isInstancedBufferGeometry ? g.instanceCount : 1;
  const r = rows.get(own) ?? { owner: own, draws: 0, tris: 0, points: 0, skinned: 0, casts: 0, patched: 0, shader: 0, transparent: 0, mats: new Set(), parts: [] };
  r.draws++;
  if (o.isMesh) r.tris += Math.round(idx / 3) * (Number.isFinite(n) ? n : 1); else r.points += pos.count;
  if (o.isSkinnedMesh) r.skinned += pos.count;
  if (o.castShadow) r.casts++;
  if (m?.onBeforeCompile?.toString().length > 30) r.patched++;
  if (m?.isShaderMaterial) r.shader++;
  if (m?.transparent) r.transparent++;
  r.mats.add(m?.uuid);
  r.parts.push(`${o.isSkinnedMesh ? "skinned " : ""}${o.isPoints ? "points" : o.isLine ? "lines" : m?.type?.replace("Material", "")}${o.isInstancedMesh ? " x" + o.count : g.isInstancedBufferGeometry ? " x" + g.instanceCount : ""} ${Math.round(idx / 3) || pos.count}`);
  rows.set(own, r);
});
const out = [...rows.values()].map((r) => ({ ...r, mats: r.mats.size }));
if (process.argv.includes("--json")) console.log(JSON.stringify(out, null, 1));
else {
  console.log("| owner | draws | triangles | points | skinned verts | sun casters | patched | ShaderMaterial | transparent | materials |\n|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|");
  for (const r of out) console.log(`| ${r.owner} | ${r.draws} | ${r.tris} | ${r.points} | ${r.skinned} | ${r.casts} | ${r.patched} | ${r.shader} | ${r.transparent} | ${r.mats} |`);
  for (const r of out) console.log(`- ${r.owner}: ${r.parts.join("; ")}`);
}
