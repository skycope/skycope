// What is in the world, per seed: built the way landscape.js builds it
// (forest, then the landmarks' stones merged in, then the animals with the
// boat's place), without a renderer. Node only.
//
//   node scripts/inventory.mjs                 the seed panel, as a table
//   node scripts/inventory.mjs 1847 42         chosen seeds
//   node scripts/inventory.mjs --json          machine-readable
//   INVENTORY_SRC=/path/to/other/src node scripts/inventory.mjs --json
//       the same inventory of another checkout (e.g. `git archive bad9eec src`)
//   node scripts/inventory.mjs --against old.json   flag what shrank or moved
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import path from "node:path";

export const PANEL = [1847, 1, 42, 73, 128, 755, 889, 948, 2026, 8675309];
// The species every seed must have, and the least of each.
export const EXPECTED = { penguins: 9, seals: 3, whale: 1, tortoise: 1, oystercatchers: 2, gulls: 26, cormorants: 96, dolphins: 7, butterflies: 16, crabs: 9, beachGulls: 5 };
export const PLACES = ["lighthouse", "beacon", "milkwood", "wreck", "boat", "pool"];
export const COATS = ["coat", "coatFar", "coatFarthest", "fur"];

const SRC = process.env.INVENTORY_SRC ? pathToFileURL(path.resolve(process.env.INVENTORY_SRC) + "/").href : new URL("../src/", import.meta.url).href;
const load = (name) => import(SRC + name);
const optional = (name) => load(name).catch(() => null);
const round = (v, k = 10) => Math.round(v * k) / k;
const at = (p) => p && Number.isFinite(p.x) ? [round(p.x), round(p.z)] : null;

let modules;
async function sources() {
  if (modules) return modules;
  const THREE = await import("three");
  const [forest, places, wildlife, fauna, critters, archipelago, terrain, magic, quest, cat, jellies, forms] = await Promise.all([
    load("forest.js"), load("places.js"), load("wildlife.js"), load("fauna.js"), load("critters.js"), load("archipelago.js"),
    load("terrain.js"), load("magic.js"), optional("quest.js"), optional("cat.js"), optional("boat-jellies.js"), load("animal-forms.js"),
  ]);
  return (modules = { THREE, forest, places, wildlife, fauna, critters, archipelago, terrain, magic, quest, cat, jellies, forms });
}

// Instanced meshes under a group: [{ count, ready }] in creation order.
function instanced(group) {
  const out = [];
  group.traverse((o) => { if (o.isInstancedMesh) out.push({ count: o.count, ready: o.geometry.userData.ready !== false && o.geometry.attributes.position?.count > 0 }); });
  return out;
}

export async function inventory(seed, { boat = true } = {}) {
  const m = await sources();
  const { THREE, terrain } = m;
  const { shoreDistance, groundHeight, HOME_START } = terrain;
  const land = new THREE.Group();
  land.scale.z = -1;
  const forest = m.forest.createForest(land, seed);
  const places = m.places.createPlaces(land, seed, { shared: land.userData.forestShared });
  forest.obstacles.trunks.push(...places.obstacles.trunks);
  forest.obstacles.domes.push(...places.obstacles.domes);
  const boatPlace = places.layout.find((p) => p.id === "boat") ?? null;
  const from = (p, q) => p && q ? round(Math.hypot(p.x - q.x, p.z - q.z)) : null;

  const faunaGroup = new THREE.Group(), critterGroup = new THREE.Group(), wildGroup = new THREE.Group();
  m.fauna.createFauna(faunaGroup, seed);
  m.critters.createCritters(critterGroup, seed, forest.obstacles.flowers, forest.rocks);
  const [gulls, cormorants, dolphins] = instanced(faunaGroup);
  const [butterflies, crabs, beachGulls] = instanced(critterGroup);
  const wild = m.wildlife.createWildlife(wildGroup, seed, { obstacles: forest.obstacles, boatPlace: boat ? boatPlace : null });
  const surface = m.forms.surfaceOf(forest.obstacles.domes);
  const birds = wild.penguins.birds ?? [];
  const seals = wild.seals.seals ?? [];
  const clusters = m.forms.boulderClusters(forest.obstacles.domes);
  const ready = {};
  for (const [name, mod] of Object.entries({ penguins: wild.penguins, seals: wild.seals, whale: wild.whale, tortoise: wild.tortoise, oystercatchers: wild.oystercatchers })) {
    ready[name] = !!mod;
  }
  let animalsBuilt = 0, animalMeshes = 0;
  wildGroup.traverse((o) => {
    if (!o.isInstancedMesh || !o.geometry.attributes.part) return;
    animalMeshes++;
    if (o.geometry.userData.ready) animalsBuilt++;
  });

  const isles = m.archipelago.archipelagoLayout(seed);
  const BIOME = ["forest", "scrub", "granite", "dune"];
  const w = wild.whale.whale;
  const t = wild.tortoise.tortoise;
  const oyster = wild.oystercatchers.birds ?? [];
  const jelly = m.jellies?.jelliesPlace ? m.jellies.jelliesPlace(seed) : null;

  // The cat: one coat (a brown mackerel tabby), drawn by four materials
  // chosen by distance. None is unlocked: all four exist from the start.
  let coats = null;
  if (m.cat?.createCat) {
    try {
      const cat = m.cat.createCat(new THREE.Group(), {});
      coats = Object.fromEntries(COATS.map((name, i) => [name, !!cat.coats?.[i]?.isMaterial]));
    } catch (error) { coats = { error: String(error.message ?? error) }; }
  }
  const gifts = m.magic.GIFTS, keepsakes = m.magic.KEEPSAKES;
  return {
    seed,
    isles: isles.map((i) => ({ id: i.id, biome: BIOME[i.biome], distance: Math.round(i.distance), x: Math.round(i.x), z: Math.round(i.z), width: Math.round(i.width), height: Math.round(i.height) })),
    places: places.layout.map((p) => ({ id: p.id, title: p.title, at: at(p), shore: round(shoreDistance(p.x, p.z)), gift: keepsakes[p.id] ?? (p.id === "beacon" ? "stars (ending)" : null) })),
    gifts: [...gifts],
    giftsWithoutPlace: gifts.filter((g) => g !== "stars" && !places.layout.some((p) => keepsakes[p.id] === g)),
    rocks: forest.rocks?.length ?? null,
    clusters: clusters.length,
    clustersNearBoat: boatPlace ? clusters.filter((c) => Math.hypot(c.x - boatPlace.x, c.z - boatPlace.z) <= 18).length : 0,
    penguins: {
      count: birds.length,
      at: at(wild.penguins.centre),
      fromHome: from(wild.penguins.centre, HOME_START),
      fromBoat: from(wild.penguins.centre, boatPlace),
      onLand: birds.filter((b) => shoreDistance(b.x, b.z) > -0.5).length,
      onRock: birds.filter((b) => surface(b.x, b.z) - groundHeight(b.x, b.z) > 0.3).length,
      spread: round(Math.max(0, ...birds.map((b) => Math.hypot(b.x - wild.penguins.centre.x, b.z - wild.penguins.centre.z)))),
    },
    seals: {
      count: seals.length,
      at: at(wild.seals.rock),
      fromHome: from(wild.seals.rock, HOME_START),
      fromBoat: from(wild.seals.rock, boatPlace),
      fromPenguins: from(wild.seals.rock, wild.penguins.centre),
      hauled: seals.filter((s) => s.state === "haul").length,
    },
    whale: { count: w ? 1 : 0, at: at(w), shore: w ? round(shoreDistance(w.x, w.z)) : null },
    tortoise: { count: t ? 1 : 0, at: at(t), shore: t ? round(shoreDistance(t.x, t.z)) : null },
    oystercatchers: { count: oyster.length, at: at(oyster[0]), shore: oyster[0] ? round(shoreDistance(oyster[0].x, oyster[0].z)) : null },
    flocks: { gulls: gulls?.count ?? 0, cormorants: cormorants?.count ?? 0, dolphins: dolphins?.count ?? 0 },
    critters: { butterflies: butterflies?.count ?? 0, crabs: crabs?.count ?? 0, beachGulls: beachGulls?.count ?? 0, flowers: forest.obstacles.flowers.length },
    jellies: jelly ? at(jelly) : null,
    pois: wild.pois.map((p) => p.id).sort(),
    animalMeshes, animalsBuilt,
    coats,
    ready,
  };
}

// What a seed lacks: [] when everything expected is there.
export function missing(inv) {
  const out = [];
  const need = (ok, what) => { if (!ok) out.push(what); };
  need(inv.isles.length >= 4, `only ${inv.isles.length} far islands`);
  for (const biome of ["forest", "scrub", "granite", "dune"]) need(inv.isles.some((i) => i.biome === biome), `no ${biome} island`);
  for (const id of PLACES) need(inv.places.some((p) => p.id === id), `no ${id}`);
  for (const gift of inv.giftsWithoutPlace) out.push(`gift ${gift} has no keepsake`);
  need(inv.penguins.count >= EXPECTED.penguins, `${inv.penguins.count} penguins`);
  need(inv.penguins.onLand === inv.penguins.count, `${inv.penguins.count - inv.penguins.onLand} penguins start in the sea`);
  need(inv.penguins.onRock === 0, `${inv.penguins.onRock} penguins start on a rock`);
  need(inv.seals.count >= EXPECTED.seals, `${inv.seals.count} seals`);
  need(inv.whale.count === 1 && inv.whale.shore < -40, "no whale offshore");
  need(inv.tortoise.count === 1 && inv.tortoise.shore > 0, "no tortoise on land");
  need(inv.oystercatchers.count >= EXPECTED.oystercatchers, `${inv.oystercatchers.count} oystercatchers`);
  for (const k of ["gulls", "cormorants", "dolphins"]) need(inv.flocks[k] >= EXPECTED[k], `${inv.flocks[k]} ${k}`);
  for (const k of ["butterflies", "crabs", "beachGulls"]) need(inv.critters[k] >= EXPECTED[k], `${inv.critters[k]} ${k}`);
  for (const id of ["oystercatchers", "penguins", "seals", "tortoise"]) need(inv.pois.includes(id), `no ${id} place of interest`);
  need(inv.animalMeshes >= 5 && inv.animalsBuilt === inv.animalMeshes, `${inv.animalsBuilt}/${inv.animalMeshes} animal meshes built`);
  if (inv.coats) for (const c of COATS) need(inv.coats[c] === true, `no cat ${c} material${inv.coats.error ? ` (${inv.coats.error})` : ""}`);
  return out;
}

// What shrank, vanished or moved between two inventories of the same seed.
export function compare(now, then) {
  const out = [];
  const fewer = (a, b, what) => { if (a < b) out.push(`${what} ${b} → ${a}`); };
  fewer(now.isles.length, then.isles.length, "far islands");
  fewer(now.places.length, then.places.length, "places");
  for (const p of then.places) if (!now.places.some((q) => q.id === p.id)) out.push(`place ${p.id} gone`);
  fewer(now.penguins.count, then.penguins.count, "penguins");
  fewer(now.seals.count, then.seals.count, "seals");
  fewer(now.oystercatchers.count, then.oystercatchers.count, "oystercatchers");
  for (const k of Object.keys(then.flocks)) fewer(now.flocks[k], then.flocks[k], k);
  for (const k of ["butterflies", "crabs", "beachGulls"]) fewer(now.critters[k], then.critters[k], k);
  if (then.rocks !== null) fewer(now.rocks, then.rocks, "rocks");
  const moved = (a, b, what, note = "") => {
    if (!a.at || !b.at) return;
    const d = Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1]);
    if (d > 1) out.push(`${what} moved ${round(d)} m${note}`);
  };
  moved(now.penguins, then.penguins, "colony", ` (home ${then.penguins.fromHome} → ${now.penguins.fromHome} m)`);
  moved(now.seals, then.seals, "seals", ` (home ${then.seals.fromHome} → ${now.seals.fromHome} m)`);
  moved(now.tortoise, then.tortoise, "tortoise");
  moved(now.oystercatchers, then.oystercatchers, "oystercatchers");
  for (const p of then.places) {
    const q = now.places.find((x) => x.id === p.id);
    if (q) moved(q, p, p.id);
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const json = args.includes("--json");
  const against = args.includes("--against") ? JSON.parse(readFileSync(args[args.indexOf("--against") + 1], "utf8")) : null;
  const seeds = args.filter((a) => /^\d+$/.test(a)).map(Number);
  const rows = [];
  for (const seed of seeds.length ? seeds : PANEL) {
    const inv = await inventory(seed);
    // The same world with no boat place given: what the 18 m rule changed.
    const free = await inventory(seed, { boat: false });
    inv.withoutBoatRule = { penguins: free.penguins, seals: free.seals };
    rows.push(inv);
  }
  if (json) console.log(JSON.stringify(rows));
  else {
    console.log("| Seed | Isles | Places | Penguins (at; m from home; from boat) | Seals (at; from home) | Whale | Tortoise | Oystercatchers | Gulls/cormorants/dolphins | Butterflies/crabs/beach gulls | Missing |");
    console.log("|---|---|---|---|---|---|---|---|---|---|---|");
    for (const r of rows) {
      console.log(`| ${r.seed} | ${r.isles.length} (${r.isles.map((i) => i.biome[0]).join("")}) | ${r.places.length} | ${r.penguins.count} (${r.penguins.at}; ${r.penguins.fromHome}; ${r.penguins.fromBoat}) | ${r.seals.count} (${r.seals.at}; ${r.seals.fromHome}) | ${r.whale.count} (${r.whale.shore} m) | ${r.tortoise.count} | ${r.oystercatchers.count} | ${r.flocks.gulls}/${r.flocks.cormorants}/${r.flocks.dolphins} | ${r.critters.butterflies}/${r.critters.crabs}/${r.critters.beachGulls} | ${missing(r).join("; ") || "none"} |`);
    }
    console.log("\nThe 18 m boat rule (same build, with and without the boat's place):");
    for (const r of rows) {
      const p = compare({ ...blank(r), penguins: r.penguins, seals: r.seals }, { ...blank(r), ...r.withoutBoatRule });
      console.log(`  ${r.seed}: clusters ${r.clusters}, within 18 m of the boat ${r.clustersNearBoat}; ${p.join("; ") || "unchanged"}`);
    }
    if (against) {
      console.log("\nAgainst the other checkout:");
      for (const r of rows) {
        const then = against.find((x) => x.seed === r.seed);
        console.log(`  ${r.seed}: ${then ? compare(r, then).join("; ") || "nothing shrank or moved" : "not in the other file"}`);
      }
    }
  }
}

function blank(r) {
  return { isles: [], places: [], flocks: {}, critters: {}, rocks: null, tortoise: {}, oystercatchers: { count: 0 }, penguins: r.penguins, seals: r.seals };
}
