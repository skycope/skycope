// Memory across visits (src/visits.js): a counter, the islands visited and
// what was seen, bounded; the per-island keys no longer pile up for ever.
import test from "node:test";
import assert from "node:assert/strict";
import { ISLANDS_KEPT, MEMORY_KEY, normalMemory, recordVisit, rememberVisit, settle } from "../src/visits.js";
import { createQuest } from "../src/quest.js";
import { createMagic } from "../src/magic.js";

// A Storage-shaped fake (length, key(i), getItem, setItem, removeItem).
function fakeStorage(saved = {}) {
  const store = new Map(Object.entries(saved));
  return {
    store,
    get length() {
      return store.size;
    },
    key: (i) => [...store.keys()][i] ?? null,
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
}

test("each visit counts, puts its island first and counts its arrival", () => {
  let m = normalMemory(null);
  assert.equal(m.visits, 0);
  m = recordVisit(m, { seed: 5, at: 100, arrival: { deck: true, hour: "dusk", weather: "rain" } });
  m = recordVisit(m, { seed: 9, at: 200, arrival: { deck: false } });
  m = recordVisit(m, { seed: 5, at: 300, arrival: { deck: true, hour: "night", weather: "clear" } });
  assert.equal(m.visits, 3);
  assert.equal(m.first, 100);
  assert.deepEqual(m.islands.map((i) => [i[0], i[1], i[2]]), [[5, 300, 2], [9, 200, 1]]);
  assert.deepEqual(m.hours, { dusk: 1, night: 1 });
  assert.deepEqual(m.weathers, { rain: 1, clear: 1 });
});

test("a damaged record is made whole, not trusted", () => {
  for (const junk of [null, "x", 7, [], { visits: -3, islands: "no", hours: { dusk: "a" }, seen: [1, "ok"] }]) {
    const m = normalMemory(junk);
    assert.ok(m.visits >= 0 && Array.isArray(m.islands) && Array.isArray(m.seen));
    for (const v of Object.values(m.hours)) assert.ok(Number.isFinite(v));
  }
  assert.deepEqual(normalMemory({ seen: [1, "ok"] }).seen, ["ok"]);
});

test("old islands' keys are let go beyond the kept few; their lights and finds are summed", () => {
  const saved = {};
  // 40 islands from before the memory existed, each with a light or two.
  for (let s = 1; s <= 40; s++) {
    saved[`skycope.gifts.${s}`] = JSON.stringify(s % 3 ? ["home"] : ["home", "boat", "lamp"]);
    saved[`skycope.found.${s}`] = JSON.stringify({ lighthouse: 1, [`wreck`]: 2 });
    if (s % 5 === 0) saved[`skycope.boat.${s}`] = JSON.stringify({ x: 1, z: 2, heading: 0 });
  }
  // Keys that are not an island's, left alone.
  Object.assign(saved, { "skycope.found.island": JSON.stringify({ sunset: 1 }), "skycope.lessons": '["walk"]', "skycope.gifts.oops": "[]", "other.key": "1" });
  const storage = fakeStorage(saved);
  const m = rememberVisit({ storage, seed: 777, arrival: { deck: true, hour: "golden", weather: "cloudy" }, at: 1000 });
  assert.equal(m.visits, 1);
  assert.equal(m.islands.length, ISLANDS_KEPT);
  assert.equal(m.islands[0][0], 777, "this island first");
  const keptSeeds = new Set(m.islands.map((i) => i[0]));
  // The islands with the most lights are the ones kept from before.
  for (let s = 3; s <= 39; s += 3) assert.ok(keptSeeds.has(s), `seed ${s} (three lights) kept`);
  const islandKeys = [...storage.store.keys()].filter((k) => /^skycope\.(gifts|found|boat)\.\d+$/.test(k));
  for (const key of islandKeys) assert.ok(keptSeeds.has(Number(key.split(".").pop())), `${key} belongs to a kept island`);
  assert.equal(m.past.islands, 40 - (ISLANDS_KEPT - 1));
  assert.ok(m.past.lights >= m.past.islands, "every island let go had a light");
  assert.deepEqual(m.seen.sort(), ["lighthouse", "wreck"]);
  for (const k of ["skycope.found.island", "skycope.lessons", "skycope.gifts.oops", "other.key"]) assert.ok(storage.store.has(k), k);
  // Bounded: a hundred more visits to new islands keep it the same size.
  for (let v = 0; v < 100; v++) {
    storage.setItem(`skycope.gifts.${5000 + v}`, '["home"]');
    rememberVisit({ storage, seed: 5000 + v, arrival: null, at: 2000 + v });
  }
  const after = JSON.parse(storage.getItem(MEMORY_KEY));
  assert.equal(after.visits, 101);
  assert.equal(after.islands.length, ISLANDS_KEPT);
  assert.ok(storage.getItem(MEMORY_KEY).length < 2500, `${storage.getItem(MEMORY_KEY).length} characters`);
  assert.ok([...storage.store.keys()].filter((k) => k.startsWith("skycope.gifts.")).length <= ISLANDS_KEPT + 1);
});

test("a recently visited island keeps its lights: the quest still finds them", () => {
  const storage = fakeStorage();
  const quest = createQuest({ seed: 1847, places: [], magic: createMagic(), storage, home: { x: 0, z: 0 } });
  quest.target(0, 0);
  storage.setItem("skycope.gifts.1847", JSON.stringify(["home", "lamp"]));
  rememberVisit({ storage, seed: 1847, at: 1 });
  for (let v = 0; v < ISLANDS_KEPT - 1; v++) rememberVisit({ storage, seed: 10 + v, at: 2 + v });
  assert.equal(storage.getItem("skycope.gifts.1847"), JSON.stringify(["home", "lamp"]), "still among the kept");
  const magic = createMagic();
  createQuest({ seed: 1847, places: [], magic, storage });
  assert.ok(magic.isAwake("lamp"));
});

test("without storage, or with storage that refuses, nothing throws", () => {
  assert.equal(rememberVisit({ storage: null, seed: 1 }), null);
  const refuses = { length: 0, key: () => null, getItem() { throw new Error("no"); }, setItem() { throw new Error("no"); }, removeItem() {} };
  assert.equal(rememberVisit({ storage: refuses, seed: 1 }), null);
  assert.deepEqual(settle(null, {}, 1).remove, []);
});
