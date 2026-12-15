# Arrival lane: hand-back after steps 1 and 2

Branch `worktree-agent-abca87f43173b03c5`, cut from `magic-round2` and merged with it again at 87ad790. Terrain untouched.

## Conclusions

- **Two visits now open differently.** Each visit draws an hour and a weather from a deck: six hours (dawn, morning, noon, golden hour, dusk, moonlit night) and four weathers (clear, partly cloudy, overcast, rain). It never repeats the last visit's hour or weather. Three consecutive visits on one browser are in `docs/review/arrival/arrivals-sheet.jpg`: morning overcast, then noon clear, then golden hour with broken cloud. The veil is above, the world below.
- **The veil and the world agree by construction.** The draw happens once, in `<head>`, before the first paint. The first-paint gradient, the "cape town · hh:mm" title, the WebGL veil and `main.js` all read that one object.
- **Explicit URLs are untouched.** Any of `?seed=`, `?minutes=`, `?weather=`, `?review=` or `?at=` switches the deck off. So `?seed=1847&minutes=750&weather=clear`, and every test and benchmark URL, renders as before.
- **Nothing per frame, nothing measurable at load.** The `<head>` draw is a closed-form sun solve plus one storage read and one storage write, in microseconds. The memory pass runs once per visit in `requestIdleCallback`. Cost: about 4 KB more inline script in `index.html` (comments included).
- **Quest progress is lost on every reload: confirmed.** Behaviour is unchanged; this needs the lead's decision (below).

## What a returning visitor now sees differently

- **A different first frame every time.** Dawn glow, high-noon blue, low gold light, dusk, a moonlit night, under clear, broken, grey or rainy skies.
- **The hours fit the season.** Each hour is set by the sun's height, not the clock, so a June dawn is dawn too.
- **The night is always moonlit.** The arrival moves the date, at most a fortnight, to an evening whose waxing gibbous moon is near the meridian. Tested over a year: the moon is always above 20 degrees and more than 55% lit.
- **Over time, the hours and weathers seen least come up more.** The deck weights against the ones this browser has seen most.
- **The first visit on a browser is a clear morning or noon.** A browser counts as visited if it holds `skycope.arrival`, `skycope.memory`, `skycope.invited` or `skycope.lessons`.
- **The arrival runs as a clock.** It is the real time plus an offset, so the sky moves on minute by minute as the live sky does. Rest-time lapses and the ending's lapse return to the arrival clock.
- **The live sky is one click away, from either panel.** The time panel's "back to live" button and the weather panel's "live" button each return to the real Cape Town clock and the live forecast. A weather you picked yourself stays.
- **The labels are honest.** The weather label drops "· set" for the arrival's weather; its tooltip reads "This visit's weather". The time slider's text reads "this visit's hour", and the "preview" note shows only for slider previews.

## The deck (`src/arrival.js`)

| Hour | Sun | Weathers |
|---|---|---|
| dawn | -3.5 to 0.5 degrees, morning | clear, cloudy, overcast |
| morning | 14 to 26 degrees | all four |
| noon | solar noon ±50 min | all four |
| golden | 3 to 9 degrees, evening | clear, cloudy, overcast |
| dusk | -5 to -1.5 degrees, evening | clear, cloudy, overcast |
| night | 20 to 70 min after astronomical dark, moonlit date | clear, cloudy |

- **Odds:** clear 3, cloudy 3, overcast 2, rain 1.5. Each pair is also weighted by `1/(1 + 0.5 × (times seen − least seen))` for its hour and for its weather.
- **Draws:** seeded xorshift on the seed. Weathers are the `weather-panel.js` presets.
- **Rain and storm:** rain comes only by day. Storm is not in the deck.

## Storage keys

| Key | What | Size |
|---|---|---|
| `skycope.arrival` (new) | `{ hour, weather, seed, t }` of the last arrival; kept, not overwritten, when the deck is off | about 80 B |
| `skycope.memory` (new) | `{ v, visits, first, islands: [[seed, last visit, visits, lights, finds]] ×≤24, past: { islands, lights, finds }, hours, weathers, seen: [ids] }` | under 2.5 KB at the cap (tested) |
| `skycope.gifts/found/boat.<seed>` | unchanged format; now only for the 24 most recent islands | bounded |

`skycope.veil-weather` no longer stores chosen presets: only real forecasts count as "the weather here lately". This is a small fix in `loading-screen.js`.

## Quest progress: what happens today, and the options (not changed)

- **Confirmed:**
  - Progress is keyed per seed: `skycope.gifts.<seed>` (`src/quest.js:36`), along with `skycope.found.<seed>` and `skycope.boat.<seed>`.
  - The seed is random on every seedless load (`sceneSeed`, now `drawArrival`).
  - Nothing in `src/` calls `replaceState` or `pushState`.
- **What a visitor experiences:** a reload opens a new island with no lights lit, the fallen star again, and empty field notes for places. Their lights and finds stay in storage under a seed they cannot get back to without typing `?seed=N`.
- **Unbounded growth (fixed):** each island where anything was lit or found left keys behind for ever. Islands beyond the 24 most recent are now summed into `skycope.memory.past` and their keys removed; the current island is never removed. Islands from before this change queue by lights lit, most first.

**Options for the lead.** My view: A is the cheapest. C is the most "come back to it".

- **A. Write the seed into the URL** with `history.replaceState` once the world is up. A reload then returns to the same island, lights intact. A fresh visit (a new tab from the bare URL) still gets a new island.
  - Cost: the deck is off for that reload, because `?seed=` counts as explicit. The deck could instead treat a seed it wrote itself as non-explicit (`?island=N`, say).
- **B. Resume the last unfinished island:** a seedless visit reopens the most recent island in `skycope.memory` whose ending has not happened, with a new arrival hour and weather. "Begin again", or finishing it, moves on to a new seed. Same island, new light every time.
- **C. Make progress belong to the visitor:** lights carry across islands, so each island adds to one long story. This is a bigger story change (`quest.js`, `journey.js`).
- **D. Keep it as is** (each reload a fresh island), and say so in the notes panel ("a new island").

## Files changed

- **New:**
  - `src/arrival.js`
  - `src/visits.js`
  - `tests/arrival.test.js` (9 tests)
  - `tests/visits.test.js` (5 tests)
  - `docs/review/arrival/*.jpg`
- **Edited:**
  - `index.html`: the `<head>` block regenerated by `scripts/veil-palette.mjs`, which now inlines `drawArrival` and `arrivalFrom`, plus the first-paint hour.
  - `src/loading-screen.js`: the arrival's sky, weather and hour.
  - `src/main.js`: the seed from the arrival, `clockOffset` and `toLiveClock`, the weather panel's initial value, the labels, and the idle memory pass.
  - `src/thread.js`: the clock for lapses and notes times follows the arrival.
  - `src/weather-panel.js`: a `select(name)` method.

## Tests added

- **Arrival:**
  - Consecutive draws never share an hour or a weather (61 dates × 25 visits).
  - Each hour lands at its sun height; nights are moonlit; every hour and weather is dealt.
  - The first visit is a clear morning or noon, including with no storage or refusing storage.
  - The same inputs give the same draw.
  - Explicit URLs win and keep the record.
  - The `<head>` script's draw equals the module's draw, and its hour stamp matches.
  - `currentArrival()` returns that very object; the veil opens on its hour.
  - The first-paint gradient is grey for grey arrivals.
  - The least-seen hours and weathers are favoured.
- **Memory:**
  - Visits are counted and islands ordered.
  - A damaged record is repaired.
  - Old islands' keys are pruned with their lights and finds summed, and the record stays bounded after 100 more visits.
  - Keys that are not per-island are untouched.
  - A recent island's lights still reach the quest.
  - Missing or refusing storage is safe.

**Full suite after the merge:** 500 tests, 480 passed, 0 failed, 1 skipped, 19 cancelled. The laptop slept during that run; see the rerun note in the lead message. `npm run build` passes.

## Left

- **Step 3, spawn beach from the seed:** not started. `HOME_VIEW` in `loading-sky.js` is a constant; the veil test holds it to the walker's camera.
- **Step 4, palette mood:** not started.
- **Step 5, wildlife cast:** not started.
- **Seen in only one headless run** (three arrivals, one profile): the arrival title animation and the night arrival. Rain and night were not captured.
