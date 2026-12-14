# Detail lane hand-back: pop-in and level of detail

Branch `worktree-agent-a06283077d96eb213`, merged with `magic-round2` at `62997a5`. Steps 1 to 3 (the rule, wood, every other class) are done and mergeable; step 4 (land render scale) and a temporal filmstrip pass are not started.

## The rule

One rule for every instanced set (`src/instance-lod.js`, applied in `addInstances` in `src/forest.js`):

- A level begins where the instance's projected diameter falls below the level's `px`, on a reference screen 1080 px tall through the game's 58° lens (focal length 974.3 px). The scale passed to the packer is the land's real render height over the reference (`screenScale`, fed from `landscape.js`) times the budget's `lodBias`. A sharper land render keeps detail farther out, a phone's smaller one pulls it in. The screen factor only follows a change of more than 6% (`followScale`), and the bias is still eased in small steps.
- What size an instance follows: sets of like-sized pieces (shoots, tufts, shrubs, needles, succulents, flowers, rocks, litter: 5th to 95th percentile within about 4×) follow the set's 95th-percentile size, so whole chunks change together. That means one draw per chunk, and the packer can skip whole chunks. Sets whose pieces range widely follow each instance's own size (`own`): wood (twigs to trunks, measured by radius, the width it reads at), leaf blades and fronds (grass-like to palm). I tried splitting wide sets into like-sized sub-sets, and per-instance sizing for every set. Both raised draws by 30 to 45% and packing time by up to 80%, so I rejected them.
- Thresholds, the same for every set: nothing is dropped while it is wider than `END_PX` = 1.5 px (wood and fallen sticks: `WOOD_END_PX` = 1 px wide). Thinning whose survivors grow to cover the same area happens only below `THIN_PX` = 3.5 px.
- Levels keep nested subsets, enforced in `createLodChunk`: a far level keeps a subset of the level before, using the stable `shootShare` hash. Thinning removes and never reshuffles.
- Levels that share a geometry share one mesh and one draw (`lodSlots`). In a band, an instance has two rows in that mesh. Thinning in steps at one geometry costs no extra draws.
- Each instance dissolves (screen-door) over a band as wide as an eighth of its start distance, so in proportion to its size. There is no 4 m cap now: a 100 m transition dissolves over 12.5 m. The dissolve is evaluated per frame from the live eye in the vertex shader. Standing at a threshold, an instance holds one stable, part-dissolved pattern, so no on/off state exists to flicker. This is the hysteresis.
- Census: `pop-in` in `tests/qa-census.js` was rewritten per set. The 99th percentile of each dropped instance's own size on screen at its own start must be under 2 px. For thinning repaid in area (share × grow² ≥ 0.9 of the level before) it must be under 5 px. `anchoring` now asks, per instance, which level its size puts it in, at 2 m to 230 m.

## Per class: where things drop, before and after

Before: hand-tuned distances (pixel sizes are the median instance on the 1080 px reference). After: pixel thresholds.

| Class | Before | After |
|---|---|---|
| Wood (limbs ≥ 1.2 cm) | 7 sides; 5 sides from 16 m, dropping r < 1.8 cm (1.5 to 2.2 px wide); 3 sides from 90 m, dropping r < 7 cm (≈1.5 px) | 7 sides to 20 px wide, 5 sides to 6 px, 3 sides to 1 px wide, then gone, each limb by its own radius |
| Twigs (< 1.2 cm) | 4 sides; 3 sides from 18 m (dropping r < 0.6 cm); all gone at 36 m (0.3 px, so drawn too far) | 4 sides, 3 below 6 px, gone below 1 px wide |
| Leaf shoots | inner 15% dropped at 16 m (32 px); 50% thinned at 48 m (11 px); 34% kept from 100 m | every shoot kept: 6 cards < 117 px, 4 < 58.6, 3 < 45, 2 < 30, 1 card < 16 px (grow 1.9); thinned to 50% (inner shoots with them) below 3.5 px and 25% below 1.75 px, survivors grown to cover |
| Ground litter (sticks, roots) | all gone at 30 m and 38 m (25 px long) | by width like wood: gone below 1 px wide (sticks 4 to 10 mm: 8 to 20 m) |
| Litter pebbles | gone at 30 m | gone below 1.5 px |
| Turf | 75% dropped at 42 m (35 px), all gone at 75 m (20 px) | 3 single-triangle blades below 50 px, grow 1.2, never dropped (a 1 m tuft is still 8 px at the far plane) |
| Shrubs | 5% dropped at 45 m, all gone at 75 m (20 px) | far mass (22 triangles) below 140 px, kept to the far plane |
| Reeds | gone at 90 m (16 px) | far level kept |
| Fronds | 37% dropped at 50 m (26 px), ferns gone at 95 m | each by its own size: 8 pairs < 26.5 px, 6 < 14 px, gone < 1.5 px |
| Leaf blades | 90% dropped at 28 m (4 px) | each by its own size: flat below 4.2 px, gone below 1.5 px |
| Needles | 50% dropped at 60 m (not repaid) | thinned 50% below 3.5 px, survivors grown √2 |
| Succulents | 27% dropped at 75 m, far level at full 36 triangles | far level (20 triangles) to the far plane |
| Daisies | halved at 22 m, gone at 45 m (2.5 px) | six wider petals (same white) below 12 px, halved below 3.5 px, gone below 1.5 px |
| Bells | halved at 22 m (0.9 px), gone at 45 m (0.4 px) | gone below 1.5 px (≈23 m): cheaper |
| Protea, pincushion, spike | gone at 85 to 95 m (3 to 7 px) | far level kept to 1.5 px (beyond the far plane) |
| Rocks | never dropped (the old "80% at 55 m" was the census merging two sets) | same swaps, now by size: boulders 800 / 310 / 150 px, stones 135 / 55 px |

Census, a full `node scripts/qa-scan.mjs` on the merged tree: no `pop-in` and no `anchoring` finding on any of the 7 seeds. The 10 `pop-in/*` rows (QA-10) and `anchoring/wood`, `anchoring/shoots` (QA-24) are gone from `tests/qa-known.js`.

## Cost

Triangles and draws, main pass, `node scripts/lod-cost.mjs --base <magic-round2 forest.js> --class` (forest-cost's 20 views):

| Set | Triangles before | After | Draws before | After |
|---|---:|---:|---:|---:|
| shoots | 6.60 M | 7.10 M | 446 | 490 |
| shrubs | 2.41 M | 2.54 M | 411 | 377 |
| turf | 2.20 M | 2.32 M | 406 | 469 |
| flowers | 2.30 M | 1.98 M | 449 | 416 |
| wood | 2.75 M | 1.57 M | 433 | 595 |
| blades | 0.31 M | 0.50 M | 333 | 460 |
| fronds | 0.29 M | 0.39 M | 142 | 336 |
| others | 1.79 M | 1.75 M | 1077 | 1141 |
| **total** | **18.64 M** | **18.15 M (-2.7%)** | **3697** | **4284 (+16%)** |

Wood variants on the same views (wood + twigs triangles / draws): 12/4 px 1.74 M/675, 20/4 1.69 M/611, 12/8 1.55 M/639, 20/8 1.50 M/575, **20/6 (chosen) 1.56 M/594**, 30/6 1.54 M/566. Before: 2.75 M/433.

Vegetation packing on the CPU (`scripts/walk-bench.mjs`, 12 s walk, median per frame): 0.87 ms before, 1.16 ms after.

Whole frame, interleaved two-tab A/B (`scripts/hw/ab.mjs`, M4, 1440×900 at DPR 2, land 1762×1101, Q0, K 8, median of paired differences, IQR):

| Route | Build | B − A whole | CPU | Triangles A → B / draws | Load |
|---|---|---|---|---|---|
| forest | wood only vs `a8fb7ad` (15 rounds) | -0.14 ms (-0.30…0.11) | +0.12 | 1.385 M → 1.352 M / 212 → 218 | 12 to 26 |
| forest | steps 1–3 vs `5aec113` (15) | +0.52 (-0.61…1.09) | +0.04 | 1.378 M → 1.326 M / 211 → 231 | 16 to 25 |
| forest | steps 1–3 vs `5aec113` (21, repeat) | +0.02 (-0.90…0.36) | +0.16 | 1.385 M → 1.339 M / 212 → 235 | 12 to 24 |
| shore | steps 1–3 vs `5aec113` (15) | -0.04 (-0.09…0.20) | +0.13 | 0.445 M → 0.426 M / 127 → 129 | 20 to 25 |
| forest | merged vs `62997a5` (17) | +0.52 (0.24…0.91) | +0.16 | 1.382 M → 1.325 M / 212 → 234 | 22 to 36, another agent's load rising during the run |
| shore | merged vs `62997a5` (17) | -2.81 (-3.21…0.60) | -0.01 | 0.430 M → 0.427 M / 128 → 138 | 36 to 39 (noise) |

AB_FINAL

Reading: triangles go down a little and draws go up about 20 per view. Under moderate load the forest frame does not move outside noise. The one forest run with a positive IQR ran while load climbed from 22 to 36. Treat +0.5 ms in the forest as possible until a quiet re-run settles it. If it holds, the cost is draws and packing (CPU +0.1 to 0.2 ms), not triangles.

## Render scale

Unchanged so far: a 1440×900 @2× Retina visitor gets land at 1762×1101, 61% of native per axis (`BUDGET.desktop.landPixels` 1.94 MP). Because levels now follow the land's real resolution, a sharper land also keeps detail farther out. At a third more pixels (2035×1272, 71% per axis), forest-cost's views draw 20.37 M triangles against 18.15 M (+12%). At a phone-sized land (screen scale 0.83) they draw 15.52 M (-14%).

## Filmstrips

`node scripts/lod-film.mjs --a /base/ --b /step3/ --out <dir>` walks the cat straight at four subjects found in the page: the densest crown chunk from outside, the thickest trunk, the densest shrub chunk, the boulders farthest out. It stops at 12 distances from 90 m to 5 m in both builds, and ffmpeg makes one sheet per subject (row per build). The sheets and pairs for this hand-back are under the session scratchpad (`film/sheet-*.jpg`, `film/pair-*.jpg`), not committed. What they show:

- Shrub slope from about 40 m (the beach): after, the far hillside carries its bushes; before, its top half is bare between the trees, because shrubs ended at 75 m. Nearer, the two are the same.
- Forest and single tree: crowns and trunks match frame for frame. Far crowns are a little fuller after (every shoot kept as cards, no 50% thinning at 48 m).
- Beach rocks: no change (rocks were never dropped).
- These are stills at fixed distances. They cannot show a dissolve's timing or shimmer, and I have not filmed a moving approach.

## What may still pop

- Swaps (a change of geometry at one size) are dissolved but not limited by the census: a boulder's 500 → 180 triangle swap at 150 px, the shrub's 66 → 22 at 140 px, a shoot's 2 → 1 card at 16 px. A census rule bounding each swap's silhouette change (about 1 px) is the next tightening.
- The tuft's far level is three single-triangle blades from 50 px (≈45 m for a 1.2 m tuft). It may read as thinner grass at mid distance. Check by eye.
- Shrubs' far mass is alpha-tested cards to the far plane. At 8 to 12 px the mipmapped cutout may lose coverage and shimmer. Check by eye at dusk and at a run.
- Ground litter now ends earlier (8 to 20 m, below 1 px wide), consistent with wood. A long thin stick may still be seen to go at about 1 px.

## Next steps, in order

1. A quiet whole-frame forest A/B (load under 8, 21 rounds) to settle the possible +0.5 ms. If it is real, cut draws: drop wood's five-sided level (7 → 3 sides at about 8 px: wood draws -15%), and share one far geometry between succulents and reeds levels.
2. A moving-approach filmstrip (constant speed, 30 fps capture, forest edge, a single tree, shrub slope, beach rocks) to judge dissolve timing and shimmer, especially far shrubs and far turf.
3. Step 4: raise `BUDGET.desktop.landPixels` by a third (1.94 → 2.59 MP: Retina land 61% → 71% per axis) with the ladder still able to shed (lodBias steps). Check the light budget (0.8 MP) separately. Measure forest, shore, storm and swimming interleaved. Keep it only where the whole frame stays under 16.7 ms with margin. Note the +12% triangles that come with it through the screen-scale rule.
4. A census bound on swaps (silhouette change per level in pixels).

## Commits

- `9246c0a` LOD by size on screen: one rule for every set, wood first
- `1014c7d` Census: anchoring by size-based levels; scan regenerated
- `1d1e4ac` LOD by size: leaf clusters, turf, shrubs, litter and the rest follow it
- `4e7d…` Census: no pop-in on any seed; QA-10 rows leave the known list; approach filmstrip script
- merges of `magic-round2` (`a1d0444`, `4044bb4`), scan regenerated on the merged tree

Tools added: `scripts/lod-sets.mjs` (each set's sizes and levels), `scripts/lod-cost.mjs` (triangles and draws per set against a baseline), `scripts/lod-popin.mjs` (the pop-in rule alone), `scripts/lod-film.mjs` (approach filmstrips).
