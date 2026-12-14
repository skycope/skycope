# QA register

Every defect the whole-game scan has found, ranked as a player would feel it, with its evidence, suspected cause, whether it is one object or a class of object, and the systemic fix. Rows are grouped into fix batches that separate agents can take without touching the same files.

Status of this version: the Node census has run on the seed panel 1847, 1, 42, 128, 755, 889, 2026. The browser sweep (`scripts/qa-sweep.mjs`) has run on seed 1847 for the wisp, clear noon (150 shots) and clear 18:00 (a reduced list); plus true low sun (19:35), a storm at noon and the night with every gift awake. Evidence is marked *census* (measured in Node), *seen* (looked at in a sweep sheet, with the sheet named) or *to verify* (Sky's observation, not yet looked at). The committed `scan.json` was taken after merging `magic-round2` at 7129b6d and includes every rule below: 72 distinct findings, 21 of severity 3 and 32 of severity 2, all listed in `tests/qa-known.js` (53 `todo` tests). Images named in the Evidence column are in `docs/review/qa/sheets/`; sheet and strip names refer to the sweep's output folder.

## How to rerun

| What | Command | Time |
|---|---|---|
| The census, whole panel, 30/60/120 Hz on the first seed | `node scripts/qa-scan.mjs` (writes `docs/review/qa/scan.md` and `scan.json`; exits 1 on a finding that is not in the register) | about 5 min |
| One seed, or some rules | `node scripts/qa-scan.mjs --seeds 1847 --only movers,camera` | 30 s |
| The gate in the test suite | `node --test tests/qa-census.test.js tests/qa-parts.test.js` (checks the committed `scan.json` against `tests/qa-known.js`) | 3 s |
| The census live inside the test | `QA_CENSUS=1 node --test tests/qa-census.test.js` | 40 s |
| The visual sweep | `node scripts/qa-sweep.mjs <outDir> --only noon --part 1/3` (starts its own dev server and one headless Chrome per batch; batches: wisp, noon, dusk, storm, storm-dusk, magic) | 2 to 4 min a part |

## The rule

Every fix adds an invariant to the census and removes its line from `tests/qa-known.js`.

- A new object needs no new test. The census finds drawables and movers by walking the built scene. A drawable that matches no row of `CLASSES` in `tests/qa-census.js` fails the coverage rule until it is given a row saying what it is, how big the real thing is and what holds it up. The class-wide rules then run on it.
- A finding of severity 2 or 3 that is not listed in `tests/qa-known.js` fails the suite. Each listed finding has a `todo` test that turns green when it is fixed.
- Nothing goes into `tests/qa-known.js` without a row here saying why it is not being fixed now.
- After changing anything the census measures, rerun the scan and commit the new `scan.json`.

## What the census checks

| Rule | Covers | How |
|---|---|---|
| coverage | every mesh, line and point set in the scene | must belong to a census class |
| scale, bulk | every animal and the cat | built size and body volume against a table of the real animal, and against the cat |
| grounding, buried | rocks, wood, every vegetation class | each instance must touch ground, rock, wood or a plant at some vertex; wood must chain to the ground |
| seam | every join between stacked wood segments | radius, and the bark's own coordinates, evaluated on both sides of the join |
| placement | each animal's home | may not lie inside a landmark's zone |
| grounding, buried | rocks, wood, every vegetation class | each instance must touch ground, rock, wood or a plant at some vertex (12 cm); a leaf shoot's petiole must lie in wood (5 mm, float rounding); wood must chain to the ground |
| anchoring | wood and leaf shoots, at every level of detail | at each distance where a wood or shoot level begins: drawn wood chains to the ground through drawn wood, and each drawn shoot's petiole lies in it; wood a level leaves out counts as drawn only where it would be under 1 px wide (1080 px view) |
| parts, under-gap | six landmarks, the home lantern, the boat | connected pieces voxelised at 5 cm; a piece that touches nothing that reaches the ground is floating; base outline against the terrain over the whole footprint |
| form parts | nine plant forms, five animal bodies, five rock variants | no part further than 3% of the form's size from the rest (rest pose) |
| pop-in | every level-of-detail class | share of instances dropped at each level against their size on a 1080 px screen |
| movers | every instanced animal, read back from its instance matrices each frame; the wisp from its mind | teleports, impossible speed, heading snaps, tremor, jolts, size pops, floating, riding on top of the water, one inside another, inside rock; gait against ground covered |
| camera | 27 scripted input traces per seed | acceleration and jerk percentiles, jolts, lens inside a solid or under the ground |
| solidity | 40 random walks per seed | inside a solid, trunk or animal; under the terrain; trapped at the end |
| interaction | cat, seals, penguins, whale, boat against tide pool, shallows, surf, deep water, wet sand | which of ripple, wake, spray, wetness, print, sound and pose answers |

## What passed

- No rock floats or is swallowed on any seed (253 to 270 rocks each).
- No wood piece is detached: all 50,000 trunk, bough, twig and root segments chain to the ground.
- No leaf shoot grows off its wood: the petioles of all 497,000 shoots on the seven seeds lie in a twig (QA-08, fixed).
- No landmark has a detached part bigger than a leaf clump, apart from the two rows below. The wreck, the pool, the beacon and the home lantern are whole.
- The cat was never inside a solid, a trunk or an animal and was never trapped: 280 random walks, 100,800 frames, 7 seeds.
- No animal slides: gait covers 98% or more of the ground travelled for penguins, seals, the tortoise and the oystercatchers.
- The whale, the tortoise and the two flocks move without a single flag.

## Scale

The island is drawn 1.4 times life, so "life" is what the built animal would measure in the real world. Litres is the body's volume at life size.

| Animal | Built | Life | Real | Litres | Real mass | Against the cat's shoulder | Real |
|---|---|---|---|---|---|---|---|
| Cat (shoulder) | 0.35 m | 0.25 m | 0.23–0.27 m | 5.5 | 3.6–5.5 kg | 1 | 1 |
| Penguin, before | 0.85 m | 0.61 m | 0.45–0.6 m standing | 17.2 | 2.2–3.7 kg | 2.4 | 1.7–2.6 |
| Penguin, now | 0.66 m | 0.47 m | 0.45–0.6 m standing | 5.4 | 2.2–3.7 kg | 1.9 | 1.7–2.6 |
| Seal (length) | 2.65 m | 1.90 m | 1.2–2.3 m | 158 | 40–300 kg | 7.6 | 4.4–10 |
| Whale (length) | 14.6 m | 14.6 m | 13–17 m | 73,000 | 35–80 t | 42 | 48–74 |
| Tortoise (head to tail) | 0.43 m | 0.30 m | 0.17–0.31 m | 2.7 | 0.7–2.1 kg | 1.2 | 0.6–1.4 |
| Oystercatcher (length) | 0.49 m | 0.35 m | 0.42–0.5 m | 1.5 | 0.6–0.8 kg | 1.4 | 1.6–2.2 |
| Standing gull (length) | 0.64 m | 0.46 m | 0.54–0.65 m | 2.3 | 0.9–1.35 kg | 1.8 | 2.0–2.8 |
| Dolphin (length) | 2.35 m | 1.68 m | 1.7–2.5 m | 56 | 70–150 kg | 6.7 | 6.3–10.9 |
| Ghost crab (span) | 0.09 m | 0.06 m | 0.06–0.12 m | | | 0.25 | 0.2–0.5 |
| Butterfly (span) | 0.07 m | 0.05 m | 0.045–0.07 m | | | 0.19 | 0.2–0.3 |
| Soaring gull (span) | 1.25 m | 0.89 m | 1.25–1.42 m | | | 3.6 | 4.6–6.2 |
| Cormorant (span) | 0.95 m | 0.68 m | 0.95–1.1 m | | | 2.7 | 3.5–4.8 |

**The penguin.** Sky was right, and the height was the smaller part of it. The bird stood 0.61 m at life size, the top of the real range, but its body displaced 17 litres. A real African penguin weighs about 3 kg, so it had more than three times the bulk of the cat when it should have less than the cat's. Fixed at the source in this branch, in two steps: `GIRTH` in `src/animal-forms.js` narrows the body to 0.74 across (applied in `placeInstance`, so the painted markings stay aligned), and the size constant in `src/penguins.js` goes from 1.07 to 0.82. The largest bird is now 0.47 m at life size and 5.4 litres, the same bulk as the cat. The first step (0.9, 0.78) was seen in the sweep and still read about 1.5 cats tall; the second has not been seen side-on. The collision cylinder in `src/wildlife.js` still uses radius 0.17 × size, which is now a little generous; that file belongs to another lane.

The other birds are small rather than big: the critters in `src/critters.js` and the flocks in `src/fauna.js` are drawn at life size on an island drawn at 1.4, so the gulls and oystercatchers read about a quarter small beside the cat (QA-07).

## Interaction matrix

What answers when each actor meets each medium (seed 1847; the same on all seven).

| Actor | Tide pool | Wet sand | Shallows | Surf | Deep water |
|---|---|---|---|---|---|
| Cat | **nothing** | print, sound | ripple, spray, sound, pose | ripple, wake, spray, wet coat, sound, pose | ripple, wake, spray, wet coat, sound, pose |
| Seals | – | – | pose, wet look only | spray on entry, sound, wet look; **no wake or ripple** | sound, wet look; **no wake or ripple** |
| Penguins | – | **nothing** (no prints) | **nothing** | wet look; **no wake, spray or ripple** | wet look; **no wake or ripple** |
| Whale | – | – | – | – | spray, sound; **no mark on the surface** |
| Boat | – | sound | wake, ripple, sound | wake, sound; no bow spray | wake, sound |

Both things Sky named are missing code paths, not tuning.

- **Cat in the tide pool.** The pool's water is a flat painted mesh (`buildPool` in `src/place-shore.js`). It stands 0.29 m over the basin floor, deeper than the cat's 0.28 m leg. `walker.water()` knows only the sea, so in the pool it returns dry: no wading pose, no ripple, no wet coat, no sound, and the paws never count as in water.
- **Seals and penguins in the sea.** `src/wake.js` has slots for the cat and the boat only, and nothing in `src/seals.js`, `src/penguins.js` or `src/whale.js` calls it. A seal throws one puff of spray as it leaps in; a swimming seal or penguin leaves the surface untouched. Penguins do not call the shared spray at all.

## Register

Severity: 3 a player sees it at once, 2 seen on a close look, 1 cosmetic. "Seeds" is how many of the seven showed it.

| ID | Area | What is wrong | Evidence | Sev | Seeds | Suspected cause | One-off or class | Systemic fix |
|---|---|---|---|---|---|---|---|---|
| QA-01 | Water | The cat in the tide pool gets no water response of any kind. | census `interaction/cat × tide pool` | 3 | 7 | `buildPool` draws still water as a mesh; `walker.waterAt` asks only the sea | Class: any standing water a landmark draws | Places declare water bodies in the prop contract (`surfaces.water: { x, z, r, level }`); `walker.water()` returns the highest of the sea and any body under the point, so wading, the coat, the wake rings and footstep sound follow. The pool's own surface takes the ring list. Invariant: every mesh using `materials.water` has a declared body. |
| QA-02 | Water | Seals, penguins and the whale leave no mark on the sea. Penguins also leave no prints and no spray. | census `interaction/seals × …`, `penguins × …`, `whale × deep water` (9 cells) | 3 | 7 | `wake.js` packs only the cat and the boat; animal modules never call it | Class: every animal that enters water | Give `wildlife.update` the wake. One helper in `animal-forms.js` (`afloat(animal, level, speed)`) drops rings on entry, surfacing and porpoising and a short trail while swimming, capped by distance from the cat. `wake.js` needs a small ring pool for others (it has 16 rings, shared). Invariant: the matrix has no empty cell. |
| QA-03 | Camera | The view jolts when the boom meets trunks, timbers or walls. Worst: running through the wreck on seed 1847 the lens moves 2.8 m in one frame; weaving through trunks on four seeds it gains 8 m/s in a frame; on one seed it sat inside a solid for 113 frames. | census `camera-hitch/…` (10 traces), `camera-inside/camera:past-trunks`; repro: cat at penguin centre −9 m east, run 6.6 s (seed 1847, near −1.8, 39.9) | 3 | 5 | `walker.js` stage 5 guards are instant by design ("instant, and rare"): `pullClear` and the trunk guard move the lens outside the springs; the arm spring lets out at 2.4 rad/s but draws in on a step | Class: every solid the boom can cross | Move the guards inside the spring: trace the boom a few frames ahead along the cat's velocity and ease the arm target before contact, so the hard guard never fires in normal play. Invariant: zero jolts on all 27 traces at 30, 60 and 120 Hz; add a trace per landmark run-through. |
| QA-04 | Seals | Seals snap between states. A seal moves 1 m in one frame when it starts to climb out (7 seeds), drops 0.7 m in a frame when a leap ends, turns 63° in a frame once, and on three seeds spends 2% of frames up to 2 m inside rock. | census `teleport/seal`, `speed/seal`, `heading-snap/seal`, `buried/seal` | 3 | 7 | `seals.js` writes position on a state change (leap → swim sets no vertical blend; climb-swim → climb jumps to the climb's start; the haul spot is assigned, not approached) | Class: state machines that assign position | Every state change keeps position and velocity; the new state eases from them. Reuse the oystercatchers' landing blend, which the existing test already holds to 0.15 m a frame. Invariant: no step over 3 frames of top speed, for every instanced animal. |
| QA-05 | Penguins | Penguins pop vertically at the waterline (0.22 m in a frame on 6 seeds, 1.5 m on seed 42), tremble in heading about 27 times a minute each, and on seed 42 stand 1.5 m inside a rock for 7% of frames. | census `speed/penguin`, `teleport/penguin`, `jitter/penguin`, `buried/penguin` | 2 | 7 | `penguins.js` switches between standing height and floating height on a depth threshold with only the `swim` blend to soften it; the tremor is steering reversing each frame near a target or a neighbour | Class: as QA-04 | As QA-04, plus a dead band on the steering. The penguin lane owns `penguins.js` motion: hand this row to it. |
| QA-06 | Penguins | Too big: 17 litres for a 3 kg bird, 2.4 cat-shoulders tall. | census `bulk/penguin` (before the fix); seen at the first resize in `penguins-around-cat.jpg`: still about 1.5 times the cat's full height and several times its bulk | 3 | 7 | Sculpt radii and the 1.07 size factor | One-off, but the bulk rule now covers every animal | **Resized twice in this branch**: now 0.65 m drawn (0.46 m at life size), girth 0.74. The second size has not been seen beside the cat in a clean side-on shot. |
| QA-07 | Shore birds and critters | Standing gulls turn up to 67° in a single frame (61 times in the run) and drop 1.1 m in one frame when they land; an oystercatcher on seed 1847 drops 0.35 m in one frame at 120 Hz (`speed/oystercatcher`, first seen in the 14 Dec scan: the same landing snap). Oystercatchers, gulls and crabs walk through boulders (oystercatcher 9% of frames, up to 3 m inside). Butterflies flip 180° in a frame. Gulls and oystercatchers are drawn at life size, about a quarter small beside the cat. | census `heading-snap/standing-gull`, `speed/standing-gull`, `buried/oystercatcher`, `buried/standing-gull`, `heading-snap/butterfly`, `scale/standing-gull`, `scale/oystercatcher` | 2 | 7 | `critters.js` assigns heading and height on state change; its boulder list is rock centres plus a margin, and `shore-life.js` oystercatchers use `groundHeight`, which ignores rocks; no `WORLD_SCALE` in `critters.js` or `fauna.js` | Class: everything in `critters.js`, `shore-life.js`, `fauna.js` | One shared steering and placement helper for small animals: surface from `surfaceOf(domes)`, blocked cells from the same tiles the cat walks, `turnToward` for every heading, `WORLD_SCALE` applied in one place. |
| QA-08 | Trees | About 2% of leaf clusters (2,000 of 88,000 per seed) hung 12 to 46 cm clear of any branch. On the old milkwood three or more clumps of up to 0.85 m hung 20 to 30 cm from the nearest bough. | census `grounding/shoots`, `parts/milkwood` | 2 | 7 | `colonizeCrown` in `vegetation.js` placed each cluster at an ideal point: up to 0.65 of a growth step past its twig's end, plus a scatter of half a step in every direction, so the twig never reached it. `place-milkwood.js` scattered clumps up to 0.6 m round a limb point, and its far level dropped the twigs its far clumps hung on. | Class: all foliage | **Fixed (batch G).** Every shoot's petiole sits on its twig's bark at the same spread along it; a leafy terminal twig is drawn on to its outermost shoot (same instance counts; crown extents move under 1 cm on average over 606 crowns). Milkwood clumps grow from the bark of their limb toward where their leaves were, anchored again on the far level's own wood, which now includes the twigs. Census: 0 of 497,000 shoots off wood (petiole rule, 5 mm; `tests/vegetation.test.js` holds it at generation too); milkwood 0 to 3 loose pieces per seed, all severity 1 (a leaf pair 5 cm from the next: the shoot has no drawn midstem). The leaf exemption of 15 cm in `assetParts` is gone. What remains at far levels is QA-22. |
| QA-09 | Boat | The beached boat's lantern is three separate pieces, 5 to 10 cm apart, 1.1 to 1.5 m above the sand. | census `parts/boat` | 2 | 7 | `buildBoat` in `place-shore.js` built its own lamp from hand-set offsets: cap, font and a flat ring, no guard wires; the home lantern was a third copy with other offsets | Class: props built from separately placed pieces | **Fixed (batch I).** `hurricaneLantern(tin, hook, { hang })` in `place-shore.js` builds the lamp from one column of stations (font top = globe foot, cap rim = globe shoulder, wires from font rim to cap rim, upright bail on the cap's crown, chain to the hook on the arm's underside), so contact holds by construction; the beached boat and the home lantern both use it. Census: 0 loose parts on the boat and the home lantern, all seeds. |
| QA-10 | Level of detail | Plants and rocks appear at sizes the eye resolves. Ground detail ends at 30 m where a piece is 25 px across. A quarter of the wood and 15% of leaf clusters are dropped at 16 m, at 32 px. 75% of grass tufts are dropped at 42 m (35 px), 80% of rocks at 55 m (33 px), all shrubs at 75 m (20 px). Each dissolves over 1.6 to 4 m, which is 0.3 to 0.7 s at a run. | census `pop-in/…` (9 classes) | 3 | all | `addInstances` levels in `forest.js`: `keep` drops instances at fixed distances chosen for cost; the screen-door fade is short and reads as fill-in | Class: every level-of-detail set | Choose each level's start from projected size (drop only what is under about 6 px) and let `grow` cover the area, as `shoots` already does at far levels. Belongs to the renderer performance lane, because it trades against triangles. |
| QA-11 | Shadows | Animals cast no sun shadow, only a soft blob. | code: `animalMesh` in `animal-forms.js` ("No sun shadows") | 2 | all | The sun's map is refreshed in slices and only when the cat's anchor moves | Class: every animal | *To verify.* The lighting lane owns shadows. Candidate: a small second shadow map for movers near the cat. |
| QA-12 | Lighthouse | The lantern's roof (dome, ventilator, rod and vane, 3 m across) sits clear of the lantern under it. | census `parts/lighthouse` (severity 1) | 1 | 7 | The dome lathe began at its eaves (r 1.5 m), 0.2 m outside the astragals (r 1.3 m), with no underside | One-off | **Fixed (batch I).** The dome's profile starts with a soffit at r 1.2 m, so the astragals end in its underside. 0 loose parts. |
| QA-13 | Small things under rocks | A few plants per seed lie wholly under a rock or a landmark's tile (up to 31 flowers, 24 needles), and crabs spend a fifth of their time inside rock. | census `buried/…` (severity 1) | 1 | 7 | `plantClear` checks landmarks by zone, not by tile; crabs as QA-07 | Class | Filter instances against `surfaceOf(domes)` at build. |
| QA-14 | Water | The marks things leave on water read as tokens. A swimming cat is ringed by a hard white pill-shaped outline; foam flecks are flat pale discs; a rock's foam is a flat ring; a running splash is a ball of white dots. At night with the tide glow awake, a wading cat stands in ten evenly spaced, perfectly round rings, like a target. | seen: `swim-pill-outline.jpg`, `tideglow-target-rings.jpg`, noon sheets `water` cells 7 and 10, strip `cat runs through the wash` frame 1 | 2 | 1847 | `wake.wgsl` draws the body's waterline as an unblended capsule edge; spray is points and quads (`createSpray` in `animal-forms.js`, `cat-ground.js`) with no lighting or soft depth | Class: all spray and wake marks | Soften the waterline into foam that follows the wave normal; light and depth-fade the spray. Goes with batch B. |
| QA-15 | Reflections | The far islet's reflection is two detached dark slabs with stair-stepped edges, floating well below the islet. The main island is not reflected at all: calm green water beside a wooded hill shows only sky. | seen: `island-reflection-slabs.jpg`; noon and 18:00 sheets `water`, cells 3, 5, 7, 10 | 3 | 1847 | Not traced. The reflection is sampled at low resolution and broken by the swell bands; the land layer (WebGL) appears to be absent from what the water pass (WebGPU) reflects | Class: everything on the land layer | The lighting or coast lane. At true low sun (19:35, `lowsun-no-land-reflection.jpg`) the sun's path is good, but the lit hillside is still not reflected from any of four bearings. |
| QA-16 | Wisp | The little light darts. Following it for 90 s it peaks at 12 m/s and accelerates at up to 192 m/s² at 60 Hz and 376 at 120 Hz (99th percentile 77 and 124), with 47 jolts at 60 Hz and 180 at 120 Hz, mostly while it waits ahead in `lead` mode. No teleports, never under the ground or in a trunk. In stills it is a plain glowing dot; by day it is almost invisible. | census `jolt/wisp` (7 seeds, all rates); seen: strips `wisp` (no trail visible at 0.4 s spacing) | 3 | 7 | `wisp-mind.js`: the flutter and fidget laid over the body are not frame-rate independent and are added to the drawn position unfiltered | One-off | Low-pass the drawn position (one critically damped spring, as the camera rig uses) and make the flutter a function of time, not of frames. Invariant in place. A burst capture (`strip-wisp.jpg`, ten frames as fast as they come) shows a dot with a short straight streak; the darting cannot be seen in stills, so this stays measured, not seen. |
| QA-17 | Look | Up close, several classes read as flat or low-resolution. See the ratings below. | seen: noon sheets `places2`, `plants`, `plants2`, `rocks`; `penguin-faceted-close.jpg` | 2 | 1847 | Per class, below | Class | Per class, below. |
| QA-18 | Seals, penguins | Swimming seals lie on top of the sea in their hauled-out pose, whole body dry and exposed, no waterline. Several hold the same pose and travel as one bunch. Penguins afloat have their underside at or above the surface in 45% of frames. | seen: `seals-on-top-of-water.jpg`, `seals-on-top-of-water-2.jpg`, strip `seals in the water`; census `floating/seal` (36% of its height under water), `floating/penguin` | 3 | 1847 (rule new) | `seals.js` sets a swimmer's height to the water level minus 0.16 m, for a body 0.66 m tall, and keeps the land pose; nothing separates swimmers | Class: every swimmer | Swim at about 80% draft with a swimming pose (head and back showing) and clip or darken below the waterline; spread the bob-offshore targets. Invariant in place (draft, overlap). Batch D. |
| QA-19 | Placement | On four seeds the penguin colony stands inside a landmark's zone; on 1847 it is the shipwreck (overlap 11.7 m), where a cat chasing them runs into the boiler mouth and jams there, tail up. On two seeds the seals live inside the tide pool's zone. On five the tortoise is 1 m inside the home lantern's zone. | seen: `strip-pool-penguins.jpg` middle row; census `placement/penguin`, `placement/seal`, `placement/tortoise` | 3 | 4 | `wildlife.js` keeps colonies clear of the boat only, not of the other landmarks | Class: every animal home | Filter home sites with `placeClearance` for every landmark. Still present after the boat branch merged (that branch dropped the boat's exclusion on purpose; the wreck, pool and lantern were never excluded). |
| QA-20 | Cat and plants | A flat grey polygon sits on the cat's back where a leaf crosses it, and behind a bush the cat is a flat white cut-out. Plants, logs and far trees near the lens show the screen-door dot pattern. Passing through reeds, blades fill the frame as flat brown diamonds. | seen: `grey-patch-on-cat.jpg`; noon sheets `rocks` cell 10, `plants2` cells 2 and 3; strips `cat walks up to the seals` frame 4 and `retreat` frame 6 | 3 | 1847 | The cat's see-through silhouette (`ghostMaterial` in `cat-coat.js`) draws wherever foliage covers it, as a flat tone; plants fade near the lens and between levels by dithering (`LOD_DITHER_GLSL` in `forest.js`), which shows as dots at this resolution | Class: everything that fades by dither | Limit the silhouette to solid occluders and soften it; fade near-lens plants by scaling or alpha-to-coverage with MSAA instead of an ordered dither. Lighting and renderer lanes. |
| QA-22 | Trunks | The bark breaks at every segment ring. Along the trunk the pattern slips at 99% of joins (1,599 of 1,608 on seed 1847), by up to 74 m of pattern; round it, it jumps at 75% of joins by up to 46 cm. The radius itself is continuous (4 ledges). | census `seam/bark-along`, `seam/bark-round`; Sky | 3 | 7 | `patchMaterial` in `forest.js` builds trunk space per segment: "along" is the world position projected on that segment's own axis (so any bend moves it by metres), and the circle is scaled by the segment's base radius in its own roll, without the taper | Class: every stacked wood segment | Carry a per-segment bark offset and roll from the generator (arc length from the root; a twist-free frame), and put the taper into the circle. The lighting lane is fixing it; the invariant is in place. A 1 m trunk shot is in the sweep list, not yet captured. |
| QA-23 | Storm | In a storm the distant land turns pale and white against the dark sky, with a hard white rim along the ridge and stippled edges; a sun glitter path lies on the sea under full overcast; the sea inshore stays calm and teal, and no surf shows on the shore rocks in eight frames. | seen: `storm-white-land.jpg`; storm sheet `water` cells 1 and 10; strips `surf on a shore rock`, `swash on the home beach` | 3 | 1847 | Not traced. The land layer's fog colour looks far brighter than the storm sky drawn behind it; the glitter is not scaled by cloud cover; the inshore wave height does not follow the weather | Class: weather on the land layer | Lighting lane (fog and glitter) and coast lane (storm surf). |
| QA-21 | Tide pool | Besides QA-01: the basin floor is a blurred green swirl and the water surface is almost invisible from above. | seen: `tide-pool-sheet.jpg` cells 4 to 6 | 2 | 1847 | `buildPool` paints the floor with three low-frequency sines; `materials.water` has no fresnel or refraction | One-off | With batch A. |
| QA-24 | Trees, level of detail | From 16 m to about 29 m, 1,800 to 3,000 twigs per seed (up to 2.4 cm thick) and 13,000 to 25,000 leaf shoots hang from limbs 2.4 to 3.6 cm thick that the level leaves out though they are 1 to 1.5 px wide. From 90 m, 7,000 to 15,000 shoots hang from limbs 9 to 14 cm thick dropped likewise. | census `anchoring/wood`, `anchoring/shoots` | 2 | 7 | `forest.js` lines 150–173: the wood is two `addInstances` sets with their own thresholds. The main set (r ≥ 1.2 cm) keeps only r > 1.8 cm from 16 m, while the twig set (r < 1.2 cm) keeps everything to 18 m and r > 0.6 cm to 36 m, so the band 1.2–1.8 cm vanishes under twigs that stay. From 90 m the main set keeps r > 7 cm, a limb 1.5 px wide. Radius only shrinks from root to tip (`colonizeCrown`), so one threshold per distance for all wood is nested by construction. | Class: every wood level | For the performance lane (`forest.js` not edited here). Keep wood wider than a pixel at each level's start (r ≥ d / 1944): main set `{ 5 sides, keep all, 16 m }, { 5 sides, r > 0.0185, 36 m }, { 3 sides, r > 0.046, 90 m }`; twig set unchanged. Simulated on the built world (seeds 1847 and 1): anchoring clean at every distance, wood triangles +3.7% and +6.1% per eye. With 3 sides from 36 m instead: also clean, −20% and −16%. Then delete the two `anchoring` lines from `tests/qa-known.js`. |
| QA-22 (census note) | Census: bark seams | The `seam` rule reports the bark slipping along the trunk at 99% of segment joins and jumping round it at 75%. | census `seam/bark-along`, `seam/bark-round` | 3 as reported | 7 | The rule (`barkSeams` in `tests/qa-census.js`) models the old per-segment "trunk space" bark. Since the lighting lane's 744b247 the wood shader draws bark from `vWorld` (one field per tree), which is continuous across joins by construction, so these two findings are very likely stale, not seen. The rule's radius-ledge check still applies. | The rule | Census lane: evaluate the bark the shader now draws (world position, with the upright grain from `vBark.x`) and drop these two lines from `tests/qa-known.js`; confirm with the sheets. Listed here so the regenerated scan can be committed, 14 Dec. |

Severity 1 findings not given a row: the soaring flocks are drawn at life size (far away); the dolphin is slim for its length; base outlines of the lighthouse, the wreck and the boat hang up to 0.45 m above the terrain in the under-gap measure, which cannot tell a hovering base from an overhang and needs the sheets.

## Reads as real, or as flat: by class

From the noon and 18:00 sheets on seed 1847 at 960 px. "Close" means within about 2 m of the lens.

| Class | Far and mid | Close | What gives it away | Likely cause |
|---|---|---|---|---|
| Cat | real | real | Nothing at this size; the best asset in the game | – |
| Sea, shallows, wet sand | real | mostly real | The pill outline round a swimmer, flat foam discs (QA-14) | wake shader |
| Dry sand, paw prints | real | real | – | – |
| Inland ground | acceptable | flat | Soft brown blotches with pale spots, no grain | low-frequency ground paint, no detail texture near the lens |
| Rocks | real | acceptable | Very smooth and rounded; foam at the foot is a flat ring | few surface octaves; foam ring in the surf shader |
| Grass, reeds, ferns, shrubs | real | flat | Hard-edged single-colour cards, dither dots, diamonds at the lens (QA-20) | one flat polygon per blade or leaflet, vertex colour only |
| Tree crowns | real | flat | Leaf clumps are a few large flat polygons; some hang clear of any branch (QA-08) | cluster geometry, placement |
| Trunks, milkwood bark | acceptable | flat | Camouflage-like blotches | procedural bark at low frequency; Sky also reports a break at each segment ring (lighting lane) |
| Penguins | acceptable | toy-like | Smooth glossy black shape from behind; facets and a pale patch at paw distance | sculpted blend mesh of about 2,000 triangles, flat sheen, markings painted per fragment with no feather detail |
| Seals | acceptable as silhouettes | not judged close | Same pose repeated; on top of the water (QA-18) | one pose per state |
| Oystercatchers, gulls, crabs | too small to judge | not judged | Drawn a quarter small (QA-07) | – |
| Wreck | boiler real | ribs flat | Frames are flat grey slabs with knife edges | swept plates with no thickness or rust |
| Boat ashore | acceptable | simple | Flat blue and red, logs like grey channel iron | boat lane |
| Lighthouse, cottage | acceptable | simple | Clean flat walls | – |
| Tide pool | real from the beach | flat | Blurred floor, invisible water (QA-21) | `buildPool` |
| Wisp | a glowing dot | a glowing dot | No trail seen in stills; almost invisible by day | – |

Looked at since: storm (QA-23), night and the gifts (fireflies, the lamp's beam and the stars read well; the tide glow's rings are in QA-14), true low sun (QA-15). Not yet judged: trunks at 1 m (the shot is in the list; the noon batch has not been rerun with it), the cat's shadow close up, the penguin side-on at its second size, pop-in on the approach strips (captured, but not visible at thumbnail size).

## Fix batches

Each batch touches files no other batch touches.

| Batch | Rows | Files | Notes |
|---|---|---|---|
| A. Standing water | QA-01 | `src/place-shore.js` (pool only), `src/place-kit.js` (prop contract), `src/places.js`, `src/walker.js` (`waterAt` only) | Coordinate with batch C on `walker.js`: A touches `waterAt`, C touches `updateCamera`. |
| B. Animals on water | QA-02 | `src/wake.js`, `src/shaders/wake.wgsl`, `src/wildlife.js` (pass the wake), `src/animal-forms.js` (helper), one call each in `src/seals.js`, `src/whale.js` | `penguins.js` and `wildlife.js` are being edited by the penguin lane: give that agent the penguin call and the `wildlife.js` line. |
| C. Camera | QA-03 | `src/walker.js` (`updateCamera`, `armReach`, guards) | Largest single win for "jerky". |
| D. Seal motion and swimming | QA-04, QA-18 | `src/seals.js` | After batch B's one-line call lands, or in the same hands. |
| E. Penguin motion | QA-05 | `src/penguins.js` | Penguin lane. |
| F. Small animals | QA-07, crabs in QA-13 | `src/critters.js`, `src/shore-life.js`, `src/fauna.js` | |
| G. Foliage attachment | QA-08, plants in QA-13 | `src/vegetation.js`, `src/place-milkwood.js` | QA-08 done. QA-13's plants not taken (severity 1). |
| H. Level of detail | QA-10, QA-24 | `src/forest.js` (`addInstances` callers), `src/instance-lod.js` | Renderer performance lane. QA-24 is a two-line change, cost measured. |
| I. Props | QA-09, QA-12 | `src/place-shore.js` (`hurricaneLantern`), `src/place-home.js`, `src/place-lighthouse.js` | Done. |
| J. Reflections | QA-15 | water pass (`src/shaders/ocean.wgsl`, `src/main.js` water set) | Coast or lighting lane; needs a look at how the land layer reaches the water pass. |
| K. Wisp | QA-16 | `src/wisp-mind.js`, `src/wisp.js` | Self-contained. |
| L. See-through and dither | QA-20 | `src/cat-coat.js` (`ghostMaterial`), `src/forest.js` (`LOD_DITHER_GLSL`, near-lens fade) | Renderer lane; conflicts with batch H in `forest.js`, so the same hands or in order. |
| M. Animal homes | QA-19 | `src/wildlife.js` | Penguin lane (it owns `wildlife.js`). |
| O. Bark seams | QA-22 | `src/forest.js` (`patchMaterial` bark block), `src/vegetation.js` (segment data) | Lighting lane, in progress. Shares `forest.js` with H and L and `vegetation.js` with G. |
| N. Close-up look | QA-11, QA-17, QA-21 | per class | Not ready to assign: needs the remaining sheets and a decision on which classes matter most. |

## What the scanner cannot see yet

- Anything about appearance: shading, flatness, texture resolution, translucency, reflections, shadow quality. The sweep exists for this; a person or an agent still has to look at the sheets.
- The sweep's "paw distance" shots look down on the cat from above in thick plants, because the boom lifts to clear them: they show the plant against the coat, not the plant at eye level.
- Animation inside a body. Animal poses are deformed in the vertex shader, so floating or detached parts are checked in the rest pose only.
- The fireflies. Only the swarm's centre runs on the CPU (`createFlySteer`); each fly moves in the vertex shader.
- The cat's own feet: foot-slide is measured for the animals, not the cat's rig.
- The dolphin pod's continuity: its instances are whichever members are surfacing, so an index is not one animal.
- The boat's launch and boarding, lighting and colour, renderer cost, rock shore-grid seams and the species and skin inventory: other lanes own these and the census does not duplicate them.
- Hovering bases on slopes: the under-gap measure flags overhangs too, so it reports at severity 1 until the sheets say which are real.
- The ceremony cameras. The existing `tests/movement.test.js` checks that each ends on a clear view; their motion is not traced here.
