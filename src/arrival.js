// The arrival: the hour and weather a visit opens on.
//
// A visit opens on the real Cape Town clock and the live forecast. With
// `?arrival=deck` (and none of `?seed=`, `?minutes=`, `?weather=` or a review
// fixture) it draws an hour and a weather from a small deck instead, by the
// seed, never the hour or the weather the last such visit opened on
// (remembered in storage under ARRIVAL_KEY); the very first visit on a
// browser is then dealt a clear morning or noon.
//
// One draw per page. index.html draws it in <head>, before the veil's first
// paint (scripts/veil-palette.mjs inlines `drawArrival` and `arrivalFrom` as
// written, so they use no imports and nothing outside themselves), and
// leaves it on `window.__skycopeArrival`; the veil (loading-screen.js) and
// the world (main.js) read that same object through currentArrival(), so
// the veil's sky is the world's sky.
//
// The island: a visit returns to the last island where one of the five
// lights was lit and the ending has not happened yet, under this
// visit's sky; otherwise (finished, put out by "begin again", or nothing
// lit there) it is a new island. A URL with a seed, an hour or a weather
// never returns to one.
//
// The arrival runs as a clock: `offset` (ms) is added to the real time, so
// the arrival hour moves on minute by minute as the live sky would. The time
// panel's live button and the weather panel's live button return to the
// real sky (main.js).

export const ARRIVAL_KEY = "skycope.arrival";

// The deck: six hours by the sun's height (so dawn is dawn in June and in
// December), four weathers (weather-panel.js presets), and which weathers
// each hour takes. Rain only by day; night only clear or broken cloud, so
// there is a moon to see.
export const HOURS = ["dawn", "morning", "noon", "golden", "dusk", "night"];
export const WEATHERS = ["clear", "cloudy", "overcast", "rain"];

// Pure: one arrival from { search, now (ms), fresh (a random uint32 for a
// seedless URL), island (the seed to return to, or null), last (the stored record or null), returning (seen this
// browser before), seen ({ hours, weathers }: how often each has been an
// arrival here, visits.js; the least seen are favoured) }. Returns { deck, seed, returned, hour, weather, minutes, at,
// offset, record }: `at` the arrival moment (ms), `offset` at − now, and
// `record` what to remember for the next visit.
export function drawArrival(o) {
  var DECK = {
    dawn: { side: "morning", altitude: [-3.5, 0.5], weathers: ["clear", "cloudy", "overcast"] },
    morning: { side: "morning", altitude: [14, 26], weathers: ["clear", "cloudy", "overcast", "rain"] },
    noon: { side: "noon", spread: 50, weathers: ["clear", "cloudy", "overcast", "rain"] },
    golden: { side: "evening", altitude: [3, 9], weathers: ["clear", "cloudy", "overcast"] },
    dusk: { side: "evening", altitude: [-5, -1.5], weathers: ["clear", "cloudy", "overcast"] },
    night: { side: "night", weathers: ["clear", "cloudy"] },
  };
  var ODDS = { clear: 3, cloudy: 3, overcast: 2, rain: 1.5 };
  var EXPLICIT = ["seed", "minutes", "weather", "review", "at"];
  var params = new URLSearchParams(o.search || "");
  var raw = params.get("seed");
  var parsed = Number(raw);
  // As random.js sceneSeed: a URL seed, else a fresh one.
  var seed = /^\d+$/.test(raw || "") && parsed > 0 && parsed <= 0xffffffff ? parsed : (o.fresh >>> 0) || 1;
  var last = o.last && typeof o.last === "object" ? o.last : null;
  var explicit = EXPLICIT.some(function (k) { return params.has(k); });
  if (explicit) {
    // The deck is off; the last deck arrival is still the one to avoid.
    return {
      deck: false, seed: seed, returned: false, hour: null, weather: null, minutes: null, at: o.now, offset: 0,
      record: { hour: last ? last.hour || null : null, weather: last ? last.weather || null : null, seed: seed, t: o.now },
    };
  }

  // Back to an unfinished island. The draw below stays on the fresh number,
  // or the same island would deal itself the same hours every time.
  var draw = seed;
  var returned = o.island > 0 && o.island <= 0xffffffff;
  if (returned) seed = o.island;

  // A visit opens on Cape Town's real hour and weather (Sky, 17 Dec 2026);
  // `?arrival=deck` deals it an hour and a weather instead.
  if (params.get("arrival") !== "deck") {
    return {
      deck: false, seed: seed, returned: returned, hour: null, weather: null, minutes: null, at: o.now, offset: 0,
      record: { hour: last ? last.hour || null : null, weather: last ? last.weather || null : null, seed: seed, t: o.now },
    };
  }

  // xorshift32, as random.js seededRandom, on the draw stirred once.
  var state = (draw ^ 0x9e3779b9) >>> 0 || 1;
  var rand = function () {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
  rand();

  // Which (hour, weather) pairs may be dealt, and how likely: the less an
  // hour or a weather has been seen here than the most familiar, the likelier.
  var seen = o.seen || {};
  var favour = function (counts, names, name) {
    counts = counts || {};
    var least = Infinity;
    for (var k in names) least = Math.min(least, counts[k] || 0);
    return 1 / (1 + ((counts[name] || 0) - least) * 0.5);
  };
  var pairs = [];
  var first = !o.returning;
  for (var h in DECK)
    for (var w = 0; w < DECK[h].weathers.length; w++) {
      var weather = DECK[h].weathers[w];
      if (first ? (h === "morning" || h === "noon") && weather === "clear" : h !== (last && last.hour) && weather !== (last && last.weather))
        pairs.push([h, weather, ODDS[weather] * favour(seen.hours, DECK, h) * favour(seen.weathers, ODDS, weather)]);
    }
  var total = pairs.reduce(function (s, p) { return s + p[2]; }, 0);
  var pick = rand() * total;
  var chosen = pairs[pairs.length - 1];
  for (var i = 0; i < pairs.length; i++) {
    pick -= pairs[i][2];
    if (pick < 0) {
      chosen = pairs[i];
      break;
    }
  }
  var hour = chosen[0];
  var slot = DECK[hour];
  var jitter = rand();

  // Cape Town's sun on that day (NOAA's short formulae, as
  // scripts/veil-palette.mjs), solved for the minute it stands at a height.
  var DAY = 864e5;
  // Cape Town is UTC+2 all year: the midnight that starts today there.
  var day = Math.floor((o.now + 72e5) / DAY) * DAY - 72e5;
  var r = Math.PI / 180;
  var lat = -33.9249 * r;
  var sunOn = function (start) {
    var noonUtc = new Date(start + 13 * 36e5);
    var g = ((2 * Math.PI) / 365) * ((noonUtc - Date.UTC(noonUtc.getUTCFullYear(), 0, 1)) / DAY);
    var dec = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
    var eq = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
    // Solar noon in Cape Town minutes; the sun's height then; and the
    // minutes either side of noon at which it stands at `altitude`.
    var noon = 720 - eq - 4 * 18.4241 + 120;
    return {
      noon: noon,
      top: 90 - Math.abs(lat - dec) / r,
      from: function (altitude) {
        var x = (Math.sin(altitude * r) - Math.sin(lat) * Math.sin(dec)) / (Math.cos(lat) * Math.cos(dec));
        return x >= 1 ? 0 : x <= -1 ? 720 : (4 * Math.acos(x)) / r;
      },
    };
  };
  var minutes;
  var sun = sunOn(day);
  if (hour === "night") {
    // A moonlit night: an hour or so after the sky is fully dark, on the
    // nearest evening (within a fortnight) whose moon is waxing gibbous
    // and near the meridian then.
    minutes = Math.round(sun.noon + sun.from(-18)) + 20 + Math.round(jitter * 50);
    // The moon's age (days since new) from a mean month; it crosses the
    // meridian about 49 minutes later each day after new, from about 12:50.
    var MONTH = 29.530588853;
    var age = ((((day + minutes * 6e4 - Date.UTC(2000, 0, 6, 18, 14)) / DAY) % MONTH) + MONTH) % MONTH;
    var want = Math.max(8.5, Math.min(13.5, (minutes - 770) / 48.8));
    var shift = Math.round(want - age);
    if (shift > 14) shift -= Math.round(MONTH);
    if (shift < -15) shift += Math.round(MONTH);
    day += shift * DAY;
  } else if (slot.side === "noon") minutes = Math.round(sun.noon + (jitter * 2 - 1) * slot.spread);
  else {
    var target = Math.min(slot.altitude[0] + jitter * (slot.altitude[1] - slot.altitude[0]), sun.top - 4);
    var away = sun.from(target);
    minutes = Math.round(slot.side === "morning" ? sun.noon - away : sun.noon + away);
  }
  var at = day + minutes * 6e4;
  return {
    deck: true, seed: seed, returned: returned, hour: hour, weather: chosen[1], minutes: minutes, at: at, offset: at - o.now,
    record: { hour: hour, weather: chosen[1], seed: seed, t: o.now },
  };
}

// Read the last arrival, draw this one, remember it. Storage may be null or
// refuse (a private window): then every visit is a first visit.
export function arrivalFrom(search, storage, now, fresh) {
  var last = null;
  var returning = false;
  var seen = null;
  var island = null;
  try {
    last = JSON.parse(storage.getItem("skycope.arrival") || "null");
    returning = Boolean(last || storage.getItem("skycope.memory") || storage.getItem("skycope.invited") || storage.getItem("skycope.lessons"));
    var memory = JSON.parse(storage.getItem("skycope.memory") || "null");
    if (memory && typeof memory === "object") seen = { hours: memory.hours, weathers: memory.weathers };
    // The last island with a light lit (visits.js lists them latest first;
    // the home lantern alone, the first minute's lesson, is not enough),
    // unless its ending has happened.
    var islands = (memory && memory.islands) || [];
    for (var i = 0; i < islands.length; i++) {
      var gifts = JSON.parse(storage.getItem("skycope.gifts." + islands[i][0]) || "[]");
      if (!gifts.some(function (g) { return g !== "home"; })) continue;
      if (gifts.indexOf("finale") < 0) island = islands[i][0];
      break;
    }
  } catch (e) {
    // Damaged or refused: what was read before it still counts.
  }
  var arrival = drawArrival({ search: search, now: now, fresh: fresh, island: island, last: last, returning: returning, seen: seen });
  try {
    storage.setItem("skycope.arrival", JSON.stringify(arrival.record));
  } catch (e) {
    // This visit only.
  }
  return arrival;
}

// This page's arrival: the one index.html drew, or (a page without that
// script) drawn here once. Outside a browser there is no visit: no deck.
export function currentArrival() {
  const g = globalThis;
  if (g.__skycopeArrival && g.__skycopeArrival.seed) return g.__skycopeArrival;
  if (!g.location) return { deck: false, seed: 1, hour: null, weather: null, minutes: null, at: Date.now(), offset: 0, record: null };
  let storage = null;
  try {
    storage = g.localStorage ?? null;
  } catch {
    storage = null;
  }
  const fresh = g.crypto?.getRandomValues?.(new Uint32Array(1))[0] ?? Math.floor(Math.random() * 0xffffffff);
  g.__skycopeArrival = arrivalFrom(g.location.search, storage, Date.now(), fresh);
  return g.__skycopeArrival;
}

// The arrival's clock: the real time moved by the arrival's offset.
export function arrivalNow(arrival, now = Date.now()) {
  return new Date(now + (arrival?.offset ?? 0));
}
