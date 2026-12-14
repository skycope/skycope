# Per-visit variation, labyrinth, undersea and extra scenes: design study (read-only)

Nothing was edited, built or run beyond one short `node -e` timing. Items marked (inferred) were not read directly.

## Conclusions

- **Your suspicion is confirmed, with two corrections.** The terrain takes no seed. But arrival time, date, moon and weather are not constants: they are the real Cape Town clock and the live Cape Town forecast.
- **The seed only re-deals furniture on a fixed stage.** Same silhouette, hills, spawn point, first camera, landmark set, animal cast and story every time.
- **Terrain is cheap and analytic.** The whole 381 x 381 ground grid evaluated in about 26 ms in Node (measured once, under your GPU benchmark's load). Hills exist only on the CPU; only the coastline formula is copied into shaders.
- **Stage 1 can ship in a day without touching terrain:** a seeded "arrival deck" (hour, weather) through override paths that already exist, plus a memory of the last arrival so two visits never match.
- **Quest progress is keyed per seed and the URL is never rewritten with the seed.** A reload therefore starts a new island with no lights lit (inferred from `src/quest.js:36` and no `replaceState` anywhere in `src/`). Decide whether that is intended before building memory across visits.
- **The world is one height per (x, z).** A labyrinth must be a separate scene; the undersea can share the island's space. Both can switch off all six sea and sky passes.

## 1. Inventory

| Layer | Status | Noticed in 30 s / 5 min | Evidence |
|---|---|---|---|
| Silhouette, coastline | Fixed | Same / same | `src/terrain.js:6-15`; shore radius 41.3 to 80.5 m |
| Hills, valleys, coves, beaches | Fixed | Same / same | `src/terrain.js:35-50`; fixed-hash noise, peak 12.5 m |
| Biome layout | Seed (weak) | No / barely | `src/habitat.js:29-33` shifts noise phase; dune ring is fixed by shore distance |
| Tree forms and colours | Seed (weak) | No / slightly | `src/vegetation.js:513` eight trait sets; hue held to 0.25-0.33 |
| Shrub and flower species | Fixed list | No / no | `src/vegetation.js:365-376`, `:1463` |
| Rocks | Seed placement | No / slightly | `src/forest.js:110`, `src/place-rocks.js:13` |
| Landmark set | Fixed six | Same | `src/place-layout.js:66-232` |
| Landmark positions | Seed, among few slots | No / yes | Lighthouse at (125, 59) on seeds 1847, 1 and 42; beacon on one of two summits |
| Animal cast | Fixed five plus birds | Same | `src/wildlife.js:77-81` |
| Animal positions | Seed, relative to home | No / slightly | `src/wildlife.js:41-58` |
| Far islets | Seed (4 or 5, shuffled biomes) | Maybe / yes | `src/archipelago.js:24-60` |
| Spawn and first view | Fixed | Same | `src/terrain.js:118-122`; `src/loading-sky.js:56` hard-codes the camera |
| Time, date, moon | Real clock | Only if the hour differs | `src/main.js:113`, `:520` |
| Weather, wind | Live forecast | Only if the weather differs | `src/weather.js:6-56` |
| Swell | Seed (weak) plus wind | No / no | `src/swell.js:9-26`: angle within 0.22 rad, phase |
| Tide, season, bloom | Not present | n/a | No tide or season model found (grep, not exhaustive) |
| Sea colour | Fixed plus weather (inferred) | Same | Absorption constants in `src/shaders/ocean.wgsl:51` |
| Night gifts | Fixed five | Same | `src/magic.js:17-31` |
| Gift order | Nearest first, weighted by hour | No / slightly | `src/quest.js:22-28`, `:53-63` |
| Story and ending | Fixed | Same | `src/journey.js:1-13` |
| Wisp route | Follows layout | No / slightly | `src/wisp-route.js:18` |
| Music | Seeded chord walk | No / subtly | `src/score.js:50` |
| Sky events | Seeded timing | No / at night | `src/sky-events.js:72` |

**Why two visits feel the same.** The first frame is the same beach, camera, silhouette and hills, lit by the real hour, and two visits in the same sitting share the hour and the weather. Everything the seed changes is either far away or of a kind the eye reads as "the same forest".

## 2. What hard-codes the island

| Assumption | Where |
|---|---|
| Centre (58, 70) as a literal | `src/shaders/ocean.wgsl:686`, `:924`, `:1137`, `:1218`; `src/shaders/rocks.wgsl:108`; `src/shaders/sea-magic.wgsl:22`; `src/forest.js:1578`; `src/surf.js:13`; `src/gpu-ground.js:36`; `src/place-kit.js:256`; `src/waking.js:202`; `src/critters.js:25` |
| Coastline formula copied | `src/shaders/ocean.wgsl:1136-1142` (three call sites); `src/forest.js:1577-1581` |
| Mean radius 62 as the shore arc scale | `src/sea-surface.js:11`, `src/surf.js:14`, `src/gpu-ground.js:37`, `src/shaders/rocks.wgsl:109`, swash wavenumbers at `src/shaders/ocean.wgsl:1147` |
| Module-level caches with no seed key | `vertexCache` at `src/terrain.js:100`; `features` at `src/place-layout.js:12` |
| Home as an import-time constant | `src/terrain.js:118`; used by `src/wildlife.js:39`, `src/place-layout.js:70`, `src/walker.js:698`, `scripts/hw/ab.mjs:24` |
| First camera | `src/loading-sky.js:56`, held to the walker by `tests/loading-screen.test.js` |
| Grid extents | Ground 190 m (`src/terrain.js:75`); reflection field 200 m (`src/land-field.js:14`); wisp grid 192 m (`src/wisp-route.js:9`) |
| Benchmarks | `scripts/hw/ab.mjs:28-31` forest route at fixed (73, 49); `seed=1847` in `ab.mjs:54`, `budget.mjs:46`, `startup.mjs:36`, `scripts/perf.mjs:50`, `:216` |
| Tests | Panel at `tests/qa-world.js:27`; 1847 literals in about 20 test files; `SHORE_SALT` tuned for 1847 at `src/place-layout.js:57` |

- **Baked data follows the function.** The reflection field is built at load from `terrainHeight` (`src/land-field.js:54`); shore textures come from the rock layout. No offline assets were found.
- **Reach.** 44 files import `src/terrain.js`; `src/walker.js` calls its functions 18 times.

## 3. Ranked design

| Rank | Lever | Player notices | Breaks | Size | Cost | Test |
|---|---|---|---|---|---|---|
| 1 | (a) Arrival deck: seeded hour and weather; never repeats the last | First frame differs every visit | Veil must use the same draw (`src/loading-screen.js:216`); first-ever visit should stay daytime | S | None | Pure test: consecutive draws differ; veil equals world |
| 2 | (f) Memory: last arrival, islands visited, things seen | Next island favours the unseen | Per-seed keys grow without bound (inferred) | S | None | Fake storage, as `tests/quest.test.js` |
| 3 | (a) Spawn beach: home angle from seed | Different first view and walk | Home constant, veil camera, lighthouse rule | M | None | Panel: home slope, clear camera sweep, 18 m clearance |
| 4 | (e) Cast per visit: 3 or 4 of a pool, one rare | "Dolphins today" | `tests/wildlife.test.js`, sound sources | M | Lower with fewer | Census coverage per cast |
| 5 | (c) Palette and biome weights | Silver, rust or dark island | Reflection tints (`src/land-field.js:29-30`) | S-M | None | `scripts/colour-stats.mjs` per mood |
| 6 | (d) Wonder pool: optional sites beyond the six | A different rare thing each island | Zone packing | M each | Per item | Layout property test |
| 7 | (b) Hills: seeded noise offset and height | New skyline inland | Caches, summit rule | M | About 26 ms load | See stage 3 |
| 8 | (b) Coastline: seeded harmonics | New silhouette | Two shader copies, uniforms, arc constant | L | About 0 ms (uniforms) | See stage 3 |
| 9 | (b) Tombolo, lagoon, sea stacks | Strongest | Every polar assumption above | L+ | Unknown | Not recommended yet |

- **Flora study plug-in points:** `growthTraits` (`src/vegetation.js:513`), `SPECIES`, `HEATH`, `THICKET` (`:365-376`), `DAISY_COLOURS` (`:1463`), the community rule (`src/habitat.js:33`).
- **Arrival deck hooks:** `state.debugMinutes` (`src/main.js:114`) and the weather panel's `initial` (`src/main.js:234`, presets at `src/weather-panel.js:5`). The Live button returns to the real sky.
- **Census on varied terrain.** Keep the heavy seven-seed census (about 350 MB a world). Add a cheap pure property test over several hundred seeds: every landmark non-null, slope limits, flood-fill walk from home to each landmark, boat lane reaching water.
- **Latent bug that test would catch:** `src/place-layout.js:179` and `:229` can push a null wreck or pool if every attempt fails.

## 4. Staged order

1. **Stage 1 (one day):** a small `src/arrival.js` read by both the veil and `src/main.js`; deck of about six hours times four weathers; `skycope.arrival` in storage; a visit counter.
2. **Stage 2 (days):** spawn beach, cast pool, palette moods, first optional wonders.
3. **Stage 3 (terrain):**
   - Add `configureTerrain(params)` to `src/terrain.js`, clearing both caches; make home a function.
   - Keep the island star-shaped, centre and mean radius 62 unchanged, radius within 40 to 81 m, the first 5 m of beach slope untouched. Every grid, the swash and the launch physics then stay valid.
   - Ship hills first (CPU only), then send the harmonics to the two shader copies as uniforms.
   - **Migration:** the default is today's island, so every test and benchmark is untouched. A bare `?seed=N` stays classic; random visits and `?seed=N&island=2` get varied terrain. `?seed=1847` therefore reproduces today exactly.
4. **Stage 4:** scene host (7d), then undersea, then labyrinth.

## 5. Risks and unknowns

- A night or storm arrival may put off a first-time visitor; gate on `skycope.lessons` or `skycope.invited`.
- Varied coastline changes shadow and forest views; benchmarks stay valid only on classic.
- **Not determined:** real frame times (nothing was run; pass budgets quoted are targets from `docs/handover/perf-research.md:62`); the unified renderer's own copies beyond `src/gpu-ground.js`; whether per-reload quest loss is intended; `docs/progress/` (untracked) and the flora study were not read.

## 6. Engine feasibility

### (a) Underground labyrinth

- **Single height confirmed.** `surface()` is the maximum of ground, boulder tile, seabed and deck (`src/walker.js:859-885`). Blockers have vertical extent, and `roof` primitives stop only the camera (`src/blockers.js:53`), but there is no second floor under the ground.
- **Host it as a separate enclosed scene.** Carving would break the ground mesh, the reflection field and the ocean shader. The one refactor is that the walker takes a world provider (ground and shore-distance functions) in place of its direct terrain imports. Stage 3 needs the same seam.
- **Camera.** `solveBoom` (`src/walker.js:1085`) already shortens for slabs and samples ground along the arm. Model the ceiling as `roof`; corridors at least 2.5 m wide and 2 m high, since `CAMERA.min` is 1.1 m.
- **Light.** No sun or sky term; the wisp, the practical lights (`src/landscape.js:135`) and emissive fungi carry it. Whether the ambient dome can be zeroed cleanly is (inferred).
- **Maze.** Recursive backtracker on a 4 m grid (the blocker cell size), about 20% of dead ends opened into loops, heart at the farthest cell by breadth-first search. Solvable by construction; the same search gives the wisp its path.
- **Frame cost.** Skip all six WebGPU passes (waves, foam, table, clouds, sky, water: `src/main.js:937-945`), plus forest, wildlife and shadows. It should be the cheapest view in the game (inferred, unmeasured).
- **QA.** For every cell and eight yaws: boom length at least the minimum, lens outside solid, heart reachable.
- **Smallest cool version:** a 5 x 5 braided maze lit only by the wisp and glowing growth, with a still pool (the `waters` mechanism exists) under a shaft of moonlight at the heart.
- **Size:** L (the provider refactor is M and shared).

### (b) Undersea

- **Today.** The seabed is analytic (`src/sea-surface.js:14-19`): about 3.2 m deep at the 24 m swim limit, about 15 m at 50 m out. It is drawn only from above, by the water pass, with caustics, absorption and kelp and fish shadows (`src/shaders/ocean.wgsl:420-476`, `:887`, `:919`). There is no kelp geometry and no seabed mesh (inferred), and the pass returns nothing when the eye is below 0.2 m (`ocean.wgsl:103`).
- **Item state.** There is no inventory. The nearest patterns are a persisted flag in `src/magic.js` and the walker's `ride` attachment (`src/walker.js:252`). Model scuba as a flag plus a dive mode.
- **Needs.**
  - Free vertical movement between seabed and surface, and a wider swim limit.
  - `lensGround` (`src/walker.js:1316`) to include the seabed.
  - A seabed ring mesh, kelp, fog by depth, a "surface from below" dome with a Snell window, scrolling caustics, shafts and motes (`src/motes.js`).
- **Renderer.** Draw it all in the WebGL land layer, where the whale, seals, penguins and jellies already live, with all six WebGPU passes off while fully submerged. Cut through a bubble wipe in the first version to avoid the split-waterline case. Likely cheaper than the above-water sea view (inferred).
- **Smallest cool version:** a night dive off the wreck's beach: kelp, seals spiralling, the whale as a shadow in the blue, every stroke glowing with the existing tideglow gift.
- **Size:** L.

## 7. Extra world scenes

### (a) The narrative today

- A light falls onto the home beach, the wisp leads the cat to the home lantern, then to five keepsakes nearest first, then to the summit. Sitting on the cairn sends the light home as the south star (`src/journey.js:1-13`, `src/quest.js:1-9`).
- It communicates through the wisp, light, camera and one short line of lowercase type per event (`src/journey.js:37-51`), plus a field-notes panel and learn-by-doing hints (`src/moments.js`).
- "Finishing" is the star, the card and "stay as long as you like". After that, nothing new is offered beyond "begin again".
- **Why it ends at "I've walked round the island":** all six sites sit on one 120 m island, a fresh seed re-deals the same six, and every gift changes the same place.

### (b) Candidate scenes

1. **The sea below (undersea).** The diving kit sits in the wreck's hold; the cat slips under from the swim or off the boat. Kelp layout, creature cast and one seabed find vary per seed. Reuses the whale, seals, penguins, jellies and tideglow. Size L; sea and sky passes off.
2. **The roots (labyrinth).** A sinkhole among the milkwood roots, or a cave mouth behind the surf, sited per seed. The maze, its growth and its heart vary. Reuses the wisp, fireflies and still water. Size L; cheapest scene.
3. **The far islet.** The boat, which today turns home 118 to 138 m out (`src/boat-dynamics.js:34-37`), is allowed to follow the wisp to one of the seeded islets. Each already has a biome, size and height (`src/archipelago.js:24-60`), so the landing is small and different every seed, with the home island on the horizon. It reuses everything through the stage 3 terrain provider. Size L; normal budget on a smaller island.
4. **Up the light.** After the lamp is lit, the wisp rises through the cloud layer and the cat follows a stair of light to a cloud-top at dusk, with the island far below. Cloud shape comes from the real weather and the seed. Reuses the sky and cloud passes; land and sea are off. Size M-L. The view from above the cloud deck may not hold up; this is unverified.
5. **The whale's road.** At night the whale surfaces beside the boat and the boat follows it out to glowing open water where the pod and jellies gather. The path, the pod and the sky event vary. No new geometry. Size M; sea budget unchanged, so the tightest.
6. **The uncovered causeway.** Add a tide (none exists) driven by the real moon; at low water a sand road and pools appear, leading to a sea stack. Size L: it touches shore distance everywhere.
7. **Inside the lighthouse.** The cat climbs the stair to the lamp room and gallery. Little is procedural. Size M; cheap.
8. **The island asleep.** A night-only state where plants glow and the animals gather at one place. Not a new scene. Size S-M.

**Build these four, in this order:** the sea below, the roots, the far islet, up the light. Each shows a different element (water, earth, distance, air); the first two share the scene host; the third uses the terrain provider; the fourth reuses the passes the first two switch off. Add the whale's road as an inexpensive fifth, as the found way into open water.

### (c) Connecting frame

The fallen light did not fall alone. Each keepsake lit sends a thread of light out across the island toward one more place where a piece of it landed: under the roots, under the water, across the water, above the cloud. The wisp grows restless near the nearest one and leads there, exactly as it leads now. Which thread shows first comes from the seed and from what storage says the visitor has not yet seen. Each place returns one more star to the Southern Cross's sky, so the ending's sky fills over several visits. One line of type per place, in the existing voice; nothing else is written.

### (d) Shared engine piece (build once)

- **Scene host.** Each scene supplies a root group, a world provider (ground, shore distance, obstacles, blockers, waters), a light rig, a pass mask, a spawn pose and a dispose. Generation is lazy and sliced through the existing `src/prewarm.js`, so island load time does not grow.
- **Transition.** Reuse the veil's fade (`REVEAL_MS`, `src/main.js:98`) as a dip through dark, bubbles or cloud; the walker is rebuilt on the new provider.
- **Pass mask.** `src/main.js:937-945` consults it per pass; island wildlife and vegetation updates pause.
- **Budgets and census.** `scripts/hw/ab.mjs` gains one route per scene; `tests/qa-world.js` `buildWorld` takes a scene id and runs the same coverage, grounding and boom checks.
- **Cost.** M; zero frame cost on the island; a small load cost per entry, paid on entry.

### Critical Files for Implementation

- /Users/skycope/Code/skycope/src/terrain.js
- /Users/skycope/Code/skycope/src/main.js
- /Users/skycope/Code/skycope/src/walker.js
- /Users/skycope/Code/skycope/src/place-layout.js
- /Users/skycope/Code/skycope/src/shaders/ocean.wgsl