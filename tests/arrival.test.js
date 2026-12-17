// The arrival (src/arrival.js): a visit opens on Cape Town's real hour and
// weather; with `?arrival=deck` on a drawn hour and weather, never the last
// visit's; the veil draws it once and the world reads the same draw.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as SunCalc from "suncalc";
import { ARRIVAL_KEY, HOURS, WEATHERS, arrivalFrom, arrivalNow, currentArrival, drawArrival } from "../src/arrival.js";
import { capeTime, skyAt } from "../src/astronomy.js";
import { sceneSeed } from "../src/random.js";
import { WEATHER_PRESETS } from "../src/weather-panel.js";

const DECK = "?arrival=deck";

const memory = (saved = {}) => {
  const store = { ...saved };
  return { store, getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = String(v)) };
};
// A spread of moments through a year, at odd hours.
const moments = Array.from({ length: 61 }, (_, k) => Date.UTC(2026, 0, 3) + k * 6 * 864e5 + ((k * 7919) % 1440) * 6e4);

test("a plain visit opens live: the real hour, no chosen weather, its own island", () => {
  for (const now of moments.slice(0, 12)) {
    const first = arrivalFrom("", memory(), now, 777);
    assert.deepEqual([first.deck, first.offset, first.at, first.weather, first.seed], [false, 0, now, null, 777]);
    const head = runHead({ now, search: "", saved: { "skycope.invited": "1" } });
    assert.deepEqual([head.arrival.deck, head.arrival.offset], [false, 0]);
    assert.equal(head.stamp, ` · ${capeTime(new Date(now))}`);
  }
  // Still back to an island left unfinished.
  const left = memory({ "skycope.memory": JSON.stringify({ v: 1, visits: 2, islands: [[9, moments[0], 1, 0, 0]] }), "skycope.gifts.9": '["home","boat"]' });
  const back = arrivalFrom("", left, moments[3], 777);
  assert.deepEqual([back.seed, back.returned, back.offset], [9, true, 0]);
});

test("consecutive visits never open on the same hour or the same weather", () => {
  for (const now of moments) {
    const storage = memory({ "skycope.invited": "1" });
    let last = null;
    for (let visit = 0; visit < 25; visit++) {
      const a = arrivalFrom(DECK, storage, now + visit * 9e5, (visit + 1) * 2654435761 + now);
      assert.ok(a.deck);
      assert.ok(HOURS.includes(a.hour) && WEATHERS.includes(a.weather), `${a.hour} ${a.weather}`);
      assert.ok(WEATHER_PRESETS[a.weather], "every deck weather is a panel preset");
      if (last) {
        assert.notEqual(a.hour, last.hour, "hour repeated");
        assert.notEqual(a.weather, last.weather, "weather repeated");
      }
      last = a;
    }
  }
});

test("the deck deals every hour and every weather, and each hour lands where it says", () => {
  const seen = new Set();
  for (const now of moments)
    for (let s = 1; s < 60; s++) {
      const a = drawArrival({ search: DECK, now, fresh: s * 40503 + now, last: { hour: "noon", weather: "clear" }, returning: true });
      seen.add(a.hour).add(a.weather);
      const sky = skyAt(new Date(a.at));
      const altitude = sky.sunAltitude;
      const range = { dawn: [-5, 1.5], morning: [12, 30], golden: [2, 10], dusk: [-6, -0.5], night: [-90, -17], noon: [10, 90] }[a.hour];
      assert.ok(altitude >= range[0] && altitude <= range[1], `${a.hour} at ${capeTime(new Date(a.at))}: sun ${altitude.toFixed(1)}°`);
      if (a.hour === "night") {
        // Moonlit: a bright moon well up.
        const moon = SunCalc.getMoonPosition(new Date(a.at), -33.9249, 18.4241);
        const lit = SunCalc.getMoonIllumination(new Date(a.at)).fraction;
        assert.ok(moon.altitude > 20 && lit > 0.55, `night moon ${moon.altitude.toFixed(1)}° ${lit.toFixed(2)}`);
        assert.ok(Math.abs(a.at - now) < 16 * 864e5, "within a fortnight of today");
        assert.ok(a.weather === "clear" || a.weather === "cloudy");
      } else assert.ok(Math.abs(a.at - now) < 864e5 + 72e5, "today in Cape Town");
      assert.equal(a.offset, a.at - now);
      assert.notEqual(a.hour, "noon");
      assert.notEqual(a.weather, "clear");
    }
  // All but the last visit's noon and clear.
  for (const name of [...HOURS, ...WEATHERS]) if (name !== "noon" && name !== "clear") assert.ok(seen.has(name), `${name} is dealt`);
});

test("the very first visit on a browser opens on a clear morning or noon", () => {
  for (const now of moments)
    for (let s = 1; s < 8; s++) {
      const a = arrivalFrom(DECK, memory(), now, s * 977 + now);
      assert.ok(a.hour === "morning" || a.hour === "noon", a.hour);
      assert.equal(a.weather, "clear");
      assert.ok(skyAt(new Date(a.at)).sunAltitude > 10);
    }
  // Someone who has walked here before is not a first visitor.
  const back = memory({ "skycope.lessons": '["walk"]' });
  const hours = new Set(Array.from({ length: 40 }, (_, s) => arrivalFrom(DECK, memory(back.store), moments[0], s + 1).hour));
  assert.ok(hours.size > 2, "a returning visitor gets the whole deck");
  // Storage that refuses: every visit is a first one, nothing throws.
  const refuses = { getItem() { throw new Error("no"); }, setItem() { throw new Error("no"); } };
  assert.equal(arrivalFrom(DECK, refuses, moments[0], 7).weather, "clear");
  assert.equal(arrivalFrom(DECK, null, moments[0], 7).weather, "clear");
  // A record from some other version: ignored, not fatal.
  assert.ok(arrivalFrom(DECK, memory({ [ARRIVAL_KEY]: '"junk"' }), moments[0], 7).deck);
  assert.ok(arrivalFrom(DECK, memory({ [ARRIVAL_KEY]: "{broken" }), moments[0], 7).deck);
});

test("the same seed after the same visit draws the same arrival", () => {
  const input = { search: DECK, now: moments[5], fresh: 123456789, last: { hour: "dusk", weather: "rain" }, returning: true };
  assert.deepEqual(drawArrival(input), drawArrival({ ...input }));
  const other = new Set(Array.from({ length: 30 }, (_, k) => JSON.stringify([drawArrival({ ...input, fresh: k + 1 }).hour, drawArrival({ ...input, fresh: k + 1 }).weather])));
  assert.ok(other.size > 5, "different seeds, different arrivals");
});

test("explicit URL parameters win: no deck, the real clock, the URL's seed", () => {
  for (const search of ["?seed=1847&minutes=750&weather=clear", "?seed=1847", "?weather=storm", "?perf&minutes=750", "?perf&seed=1847&review=home-noon", "?perf&at=beacon", "?perf&seed=1847&weather=clear&minutes=750&magic=boat"]) {
    const storage = memory({ [ARRIVAL_KEY]: JSON.stringify({ hour: "night", weather: "cloudy" }) });
    const a = arrivalFrom(search, storage, moments[2], 99);
    assert.equal(a.deck, false, search);
    assert.equal(a.offset, 0);
    assert.equal(a.weather, null);
    assert.equal(a.at, moments[2]);
    if (search.includes("seed=")) assert.equal(a.seed, sceneSeed(search));
    // The deck's last arrival is still the one the next deck visit avoids.
    const kept = JSON.parse(storage.store[ARRIVAL_KEY]);
    assert.deepEqual([kept.hour, kept.weather], ["night", "cloudy"]);
  }
  assert.equal(arrivalFrom("?seed=1847", null, 0, 99).seed, 1847);
  assert.equal(arrivalFrom("?seed=0", null, 0, 99).seed, 99, "an invalid seed is a fresh one, as sceneSeed");
  assert.equal(arrivalFrom(DECK, null, 0, 0).seed, 1);
  // Other parameters (perf, sky, magic) keep the deck.
  assert.ok(arrivalFrom(DECK + "&perf&sky=aurora", null, moments[0], 5).deck);
});

// The <head> script in index.html (scripts/veil-palette.mjs): run it as the
// page would, with a fixed clock, storage and random number.
function runHead({ now, search = DECK, saved = {}, fresh = 31337 }) {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const head = html.slice(html.indexOf("<!-- veil palette: begin -->"), html.indexOf("<!-- veil palette: end -->")).replace(/^[^]*?<script>/, "").replace(/<\/script>\s*$/, "");
  const stamp = html.match(/<script>\s*\/\/ The hour in Cape Town[^]*?<\/script>/)[0].replace(/^<script>/, "").replace(/<\/script>$/, "");
  class Then extends Date {
    constructor(...a) {
      super(...(a.length ? a : [now]));
    }
    static now() {
      return now;
    }
  }
  const storage = memory(saved);
  const window = {};
  const root = { style: { setProperty(name, value) { root.sky = value; } } };
  const crypto = { getRandomValues: (a) => ((a[0] = fresh), a) };
  new Function("document", "Date", "location", "localStorage", "window", "crypto", head)({ documentElement: root }, Then, { search }, storage, window, crypto);
  const capeTimeEl = { textContent: "" };
  new Function("document", "Date", "window", stamp)({ querySelector: () => capeTimeEl }, Then, window);
  return { arrival: window.__skycopeArrival, storage, sky: root.sky, stamp: capeTimeEl.textContent };
}

test("the veil's draw is the world's: drawn once in <head>, read by the veil and main.js", async (t) => {
  for (const now of moments.slice(0, 20)) {
    const saved = { "skycope.invited": "1", [ARRIVAL_KEY]: JSON.stringify({ hour: "golden", weather: "cloudy" }), "skycope.memory": JSON.stringify({ visits: 2, hours: { golden: 1, noon: 1 }, weathers: { cloudy: 1, clear: 1 } }) };
    const head = runHead({ now, saved });
    // The same inputs through the module give the same arrival.
    assert.deepEqual(head.arrival, arrivalFrom(DECK, memory(saved), now, 31337));
    assert.equal(JSON.parse(head.storage.store[ARRIVAL_KEY]).hour, head.arrival.hour, "remembered");
    // The first-paint hour is the arrival's hour.
    assert.equal(head.stamp, ` · ${capeTime(arrivalNow(head.arrival, now))}`);
    assert.match(head.sky, /^linear-gradient\(rgb/);
  }
  // currentArrival() hands main.js and the veil that very object, and
  // never draws (or records) a second time.
  const head = runHead({ now: moments[3], saved: { "skycope.invited": "1" } });
  globalThis.__skycopeArrival = head.arrival;
  t.after(() => delete globalThis.__skycopeArrival);
  assert.equal(currentArrival(), head.arrival);
  assert.equal(currentArrival(), head.arrival);
  // The veil opens on the arrival's sky, weather and hour.
  const { createLoadingScreen } = await loadVeil();
  const stamps = [{ textContent: "" }];
  const page = veilPage(stamps);
  const veil = createLoadingScreen({ document: page.document, storage: null, arrival: head.arrival });
  assert.equal(stamps[0].textContent, ` · ${capeTime(arrivalNow(head.arrival))}`);
  veil.dispose();
});

test("an explicit URL keeps today's first paint: the real hour, the URL's weather", () => {
  const now = moments[7];
  const head = runHead({ now, search: "?seed=1847&minutes=750&weather=clear" });
  assert.equal(head.arrival.deck, false);
  assert.equal(head.stamp, ` · ${new Date(now + 72e5).toISOString().slice(11, 16)}`);
  assert.equal(head.storage.store[ARRIVAL_KEY] !== undefined, true);
});

test("the veil paints a grey first sky for grey arrivals and a clear one otherwise", () => {
  const skies = {};
  for (let fresh = 1; fresh < 400 && Object.keys(skies).length < 4; fresh++) {
    const head = runHead({ now: moments[10], saved: { "skycope.invited": "1" }, fresh });
    skies[head.arrival.weather] ??= head;
  }
  for (const [weather, head] of Object.entries(skies)) {
    const grey = weather === "overcast" || weather === "rain";
    const again = runHead({ now: head.arrival.at, search: `?weather=${grey ? "overcast" : "clear"}` });
    assert.equal(head.sky, again.sky, `${weather}: the gradient of that hour under that sky`);
  }
});

async function loadVeil() {
  const { register } = await import("node:module");
  register(
    "data:text/javascript," +
      encodeURIComponent(`
import { readFileSync } from "node:fs";
export async function resolve(specifier, context, next) {
  if (specifier.endsWith(".wgsl?raw")) return { url: new URL(specifier, context.parentURL).href, shortCircuit: true };
  return next(specifier, context);
}
export async function load(url, context, next) {
  if (url.includes(".wgsl?raw")) {
    const text = readFileSync(new URL(url.split("?")[0]), "utf8");
    return { format: "module", source: "export default " + JSON.stringify(text), shortCircuit: true };
  }
  return next(url, context);
}`),
  );
  return import("../src/loading-screen.js");
}

function veilPage(stamps) {
  const element = (extra = {}) => ({ dataset: {}, style: { setProperty() {}, removeProperty() {}, backgroundImage: "" }, hidden: false, ...extra });
  const canvas = element({ getContext: () => null });
  const root = element({ querySelector: (s) => (s === "canvas" ? canvas : null), querySelectorAll: () => [] });
  const view = {
    innerWidth: 1440, innerHeight: 900, devicePixelRatio: 1,
    location: { search: "" },
    matchMedia: () => ({ matches: true }),
    addEventListener() {},
    requestAnimationFrame: () => 0,
    cancelAnimationFrame() {},
    performance: { mark() {} },
  };
  const document = { defaultView: view, body: element(), querySelector: (s) => (s === "#loading-screen" ? root : null), querySelectorAll: (s) => (s === ".cape-time" ? stamps : []) };
  return { document };
}

test("the deck favours the hours and weathers this browser has seen least", () => {
  const seen = { hours: { dawn: 6, morning: 6, noon: 6, golden: 6, dusk: 6, night: 0 }, weathers: { clear: 5, cloudy: 5, overcast: 0, rain: 5 } };
  const count = (withSeen) => {
    const tally = {};
    for (let s = 1; s <= 600; s++) {
      const a = drawArrival({ search: DECK, now: moments[4], fresh: s * 2246822519, last: { hour: "noon", weather: "rain" }, returning: true, seen: withSeen ? seen : null });
      tally[a.hour] = (tally[a.hour] ?? 0) + 1;
      tally[a.weather] = (tally[a.weather] ?? 0) + 1;
    }
    return tally;
  };
  const plain = count(false);
  const favoured = count(true);
  assert.ok(favoured.night > plain.night * 1.8, `night ${plain.night} -> ${favoured.night}`);
  assert.ok(favoured.overcast > plain.overcast * 1.5, `overcast ${plain.overcast} -> ${favoured.overcast}`);
  // Seen least, still never the last visit's.
  const a = drawArrival({ search: DECK, now: moments[4], fresh: 9, last: { hour: "night", weather: "overcast" }, returning: true, seen });
  assert.ok(a.hour !== "night" && a.weather !== "overcast");
});

test("a visit returns to the last unfinished island, in a new light each time", () => {
  const now = moments[7];
  const island = (seed) => [seed, now, 1, 0, 0];
  const saved = (gifts, islands = [5, 9]) =>
    memory({
      "skycope.memory": JSON.stringify({ v: 1, visits: 2, islands: islands.map(island) }),
      ...Object.fromEntries(Object.entries(gifts).map(([seed, g]) => [`skycope.gifts.${seed}`, JSON.stringify(g)])),
    });
  const visit = (storage, search = DECK, fresh = 777) => arrivalFrom(search, storage, now, fresh);

  // Unfinished: the same island, over and over, never the same hour twice running.
  const storage = saved({ 9: ["home", "boat"] });
  const opened = new Set();
  let last = null;
  for (let k = 1; k <= 30; k++) {
    const a = visit(storage, DECK, k * 2654435761);
    assert.equal(a.seed, 9);
    assert.equal(a.returned, true);
    assert.notEqual(a.hour, last);
    opened.add((last = a.hour));
  }
  assert.ok(opened.size >= 4, `the returns open on many hours: ${[...opened]}`);

  // The latest island with a light wins; a new one with nothing lit does not hide it.
  assert.equal(visit(saved({ 5: ["home", "lamp"], 9: ["home", "boat"] })).seed, 5);
  // Finished, put out, or only the home lantern: a new island.
  for (const gifts of [{ 9: ["home", "boat", "stars", "finale"] }, { 5: ["lamp", "finale"], 9: ["boat"] }, { 9: [] }, { 9: ["home"] }, {}]) {
    const a = visit(saved(gifts));
    assert.equal(a.seed, 777, JSON.stringify(gifts));
    assert.equal(a.returned, false);
  }
  // An explicit URL never returns to one, and damaged progress is a new island.
  assert.equal(visit(saved({ 9: ["boat"] }), "?seed=1847").seed, 1847);
  assert.equal(visit(saved({ 9: ["boat"] }), "?minutes=750").seed, 777);
  for (const bad of ["{", "null", "7", "{}"]) {
    const broken = saved({});
    broken.store["skycope.gifts.9"] = bad;
    assert.equal(visit(broken).seed, 777, bad);
  }
});
