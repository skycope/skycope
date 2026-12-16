// Memory across visits: how many times this browser has come, which
// islands it has been to and what it saw there, in one small record
// (MEMORY_KEY), bounded in size.
//
// The islands' own progress stays where it always was, per seed: the
// quest's lights (`skycope.gifts.<seed>`, quest.js), the field notes
// (`skycope.found.<seed>`, discoveries.js) and where the boat was left
// (`skycope.boat.<seed>`, boat-ride.js). A reload draws a new seed, so
// those keys used to pile up, one set per island, for ever. Now only the
// ISLANDS_KEPT most recently visited islands keep theirs; the rest are
// summed into this record (how many islands, lights, finds) and removed.
//
// The arrival deck (arrival.js) reads `hours` and `weathers` to favour the
// arrivals this browser has seen least. Pure functions, then one small
// runner main.js calls once per visit when the browser is idle.

export const MEMORY_KEY = "skycope.memory";
// Islands whose own progress is kept, most recent first.
export const ISLANDS_KEPT = 24;
// The per-island keys (a seed follows each prefix).
export const ISLAND_PREFIXES = ["skycope.gifts.", "skycope.found.", "skycope.boat."];
// The things one can see are a short fixed vocabulary; capped all the same.
const SEEN_MAX = 96;

// A blank or damaged record made whole.
export function normalMemory(value) {
  const m = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const count = (o) => Object.fromEntries(Object.entries(o && typeof o === "object" ? o : {}).filter(([k, v]) => typeof k === "string" && Number.isFinite(v) && v > 0).slice(0, 16));
  const whole = (v) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
  return {
    v: 1,
    visits: whole(m.visits),
    first: Number.isFinite(m.first) ? m.first : null,
    // [seed, last visit (ms), visits, lights lit, things found]
    islands: (Array.isArray(m.islands) ? m.islands : [])
      .filter((i) => Array.isArray(i) && Number.isInteger(i[0]) && i[0] > 0)
      .map((i) => [i[0], Number.isFinite(i[1]) ? i[1] : 0, whole(i[2]), whole(i[3]), whole(i[4])])
      .slice(0, ISLANDS_KEPT),
    // Islands let go (their keys removed), and what was done on them.
    past: { islands: whole(m.past?.islands), lights: whole(m.past?.lights), finds: whole(m.past?.finds) },
    hours: count(m.hours),
    weathers: count(m.weathers),
    seen: (Array.isArray(m.seen) ? m.seen : []).filter((s) => typeof s === "string" && s.length < 40).slice(0, SEEN_MAX),
  };
}

// This visit: the counter, the island to the front, the arrival counted.
export function recordVisit(memory, { seed, at, arrival = null }) {
  const m = normalMemory(memory);
  const before = m.islands.find((i) => i[0] === seed);
  const island = [seed, at, (before?.[2] ?? 0) + 1, before?.[3] ?? 0, before?.[4] ?? 0];
  m.islands = [island, ...m.islands.filter((i) => i[0] !== seed)];
  m.visits += 1;
  m.first ??= at;
  if (arrival?.deck) {
    m.hours[arrival.hour] = (m.hours[arrival.hour] ?? 0) + 1;
    m.weathers[arrival.weather] = (m.weathers[arrival.weather] ?? 0) + 1;
  }
  return m;
}

// Given the storage's per-island keys ({ key: parsed value }), bring each
// kept island's lights and finds up to date, add what was seen to `seen`,
// and choose which islands to let go: everything beyond ISLANDS_KEPT, the
// current island never. Islands known only by their keys (from before this
// record existed) queue behind the visited ones, most lights first.
// Returns { memory, remove: [keys] }.
export function settle(memory, stored, current) {
  const m = normalMemory(memory);
  const bySeed = new Map();
  for (const [key, value] of Object.entries(stored)) {
    const prefix = ISLAND_PREFIXES.find((p) => key.startsWith(p));
    const seed = prefix ? Number(key.slice(prefix.length)) : NaN;
    if (!Number.isInteger(seed) || seed <= 0 || String(seed) !== key.slice(prefix.length)) continue;
    const entry = bySeed.get(seed) ?? { keys: [], lights: 0, finds: [] };
    entry.keys.push(key);
    if (prefix === "skycope.gifts." && Array.isArray(value)) entry.lights = value.filter((g) => typeof g === "string" && g !== "finale").length;
    if (prefix === "skycope.found." && value && typeof value === "object") entry.finds = Object.keys(value);
    bySeed.set(seed, entry);
  }
  const known = new Set(m.islands.map((i) => i[0]));
  const legacy = [...bySeed.entries()]
    .filter(([seed]) => !known.has(seed))
    .sort((a, b) => b[1].lights - a[1].lights || b[1].finds.length - a[1].finds.length)
    .map(([seed, e]) => [seed, 0, 0, e.lights, e.finds.length]);
  const all = [...m.islands, ...legacy].map((i) => {
    const e = bySeed.get(i[0]);
    return e ? [i[0], i[1], i[2], e.lights, e.finds.length] : i;
  });
  // (recordVisit put the current island first.)
  const keep = [...all.filter((i) => i[0] === current), ...all.filter((i) => i[0] !== current)].slice(0, ISLANDS_KEPT);
  const kept = new Set(keep.map((i) => i[0]));
  const gone = all.filter((i) => !kept.has(i[0]));
  const remove = gone.flatMap((i) => bySeed.get(i[0])?.keys ?? []);
  const seen = new Set(m.seen);
  for (const e of bySeed.values()) for (const id of e.finds) if (seen.size < SEEN_MAX && id.length < 40) seen.add(id);
  m.islands = keep;
  m.seen = [...seen];
  m.past = {
    islands: m.past.islands + gone.length,
    lights: m.past.lights + gone.reduce((s, i) => s + i[3], 0),
    finds: m.past.finds + gone.reduce((s, i) => s + i[4], 0),
  };
  return { memory: m, remove };
}

// Once per visit (main.js, when the browser is idle): count the visit,
// tidy the per-island keys, write the record. Storage may be missing or
// refuse; nothing here throws.
export function rememberVisit({ storage, seed, arrival = null, at = Date.now() }) {
  if (!storage) return null;
  try {
    let memory = recordVisit(JSON.parse(storage.getItem(MEMORY_KEY) ?? "null"), { seed, at, arrival });
    const stored = {};
    for (let k = 0; k < storage.length; k++) {
      const key = storage.key(k);
      if (!key || !ISLAND_PREFIXES.some((p) => key.startsWith(p))) continue;
      try {
        stored[key] = JSON.parse(storage.getItem(key));
      } catch {
        stored[key] = null;
      }
    }
    const settled = settle(memory, stored, seed);
    memory = settled.memory;
    for (const key of settled.remove) storage.removeItem(key);
    storage.setItem(MEMORY_KEY, JSON.stringify(memory));
    return memory;
  } catch {
    return null;
  }
}
