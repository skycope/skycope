## Conclusions first

- Nothing was rendered or built. Every "floating" verdict below is read from geometry code, with two short Node counts on seed 1847. Vegetation generates in 1.2 s for 518 trees and 6,603 shrubs.
- The "floating diamonds" are real and have five sources: heath needles, erica and shrub bells, reed spikelets, the aloe candle, and near-ground sprigs. Tree shoots and the milkwood's leaves are literal 2-triangle kites as well.
- Today only trees vary by seed, and only narrowly. Everything else is a fixed species with per-plant jitter, and every unit geometry uses a hard-coded seed, so organs are identical on every island.
- Seed-invented flora can ship at zero added draws. Grow new architectures into the existing instance lists, and make the existing organ geometries functions of an island genome. Only a final "wonder" set costs draws (inferred: about 10).
- Do the repair pass first. Invented species reuse these organs and would inherit the faults.

Paths are under `/Users/skycope/Code/skycope`. `forest.js` line numbers are from the pending branch; `vegetation.js` is unchanged there.

## 0. Audit of every plant form and set

Triangles are near level to far levels. Instances and chunks are seed 1847.

| Set (label) | Instances / chunks | Triangles | What it is | Attached? | Verdict |
|---|---|---|---|---|---|
| wood + twigs | 35.8k + 14.3k / 34 | 14, 10, 6; twigs 8, 6 | Open tapered tubes | Yes, by construction | Keep |
| shoots | 93k / 34 | 60, then 12, 8, 6, 4, 2 | 10 folded leaf cards spiralling round an axis that is not drawn; far levels are 2-triangle kites | Petiole on wood; leaves reach 0.68 of shoot size along no twig | Redo |
| needles | 7.9k / 27 | 26, 10, 4 | 26 separate single triangles round an undrawn axis | No: placed at the twig's end (`vegetation.js:1442`), so the spray hangs past the wood | Redo |
| flowers: bell | 14.5k / 10 | 15 | Tiny kite-profile urn | No: random offsets in erica (1448–1454); on an ideal dome, not a spray, in `growMass` (756–767) | Redo |
| reeds | 376 / 10 | 168, 14 | 30 flat 1 cm ribbons; spikelets are literal brown rhombi (`plant-forms.js:173–185`) | Rhombi sit on the straight base-to-tip line, the culm is bowed | Redo (QA-20) |
| flowers: spike | 174 / 8 | 88, 28 | 44 two-triangle kites round no rachis | Stalk is a leaf blade stopping at 94% (1379) | Redo |
| near-ground | about 5,250 cells | 15 per clump | Shader-grown; sprig leaves and fallen leaves are diamond outlines (`near-ground.js:185–221`) | Sprig: five diamonds from one point, no stem | Redo sprig, tidy litter |
| blades | 10.4k / 36 | 12, 4 | Cupped leaf used as daisy stems, grass seed stalks, aloe stalks | Grounded; stalks are leaf-shaped ribbons | Redo as stalks |
| milkwood shoots | own meshes | 14, 6 | 7 leaves, each a 2-triangle kite (`place-milkwood.js:402–446`) | First pair at the twig, rest round no axis | Redo |
| turf | 12.6k / 42 | 120, 30, 15, 3 | 20 flat twisted ribbons, 2 culms | Rooted | Tidy: V-fold near level |
| fronds | 1.3k / 26 | 204, 60, 22, 18 | Ribbon rachis, 32 lobed pinnae | Yes | Tidy: 3-sided rachis |
| flowers: daisy | 3.6k / 11 | 48, 24 | Disc and 12 flat petals | Head is set vertically above the base while the stem leans (1478–1489): up to about 5 cm off (inferred) | Tidy |
| flowers: protea | 580 / 10 | 180, 78 | 33 flat bracts and a dome | Yes; open underneath | Tidy: add receptacle |
| ground stones | capped | 20 | Flat-shaded icosahedron | On ground | Tidy: smooth normals |
| shrubs | 6.6k / 35 | 374, 242, 66, 22 | 11 stems with folded sprays; the only textured set (`shootMap`) | Yes | Keep |
| succulents | 2.8k / 8 | 36, 20 | Closed keeled solid; the only organ with thickness | Yes | Keep |
| flowers: pincushion | 299 / 9 | 128, 39 | Dome and 36 styles | Yes | Keep |

Redo list, worst first:

1. **Needles.** Add a 3-sided twig to `needleGeometry` and anchor at the segment start. Budget 32 near, 4 far.
2. **Bells.** Place them on real spray tips (export a tip table from `shrubMassGeometry`) and on the erica sprig axis. Budget 9.
3. **Reeds.** Use 18 three-sided culms with buds hugging the tip. Budget 220 or less near, 20 or less far.
4. **Shoots.** Add a 6-triangle twiglet; far cards get a leaf-spray silhouette (section 4). Budget 66 near, far unchanged.
5. **Spike.** Add a rachis and use 30 folded florets. Budget 100 or less.
6. **Near-ground sprig.** One stem with alternate leaflets, same 15 triangles.
7. **Stalks.** Use 6-triangle tapered prisms and put the daisy head at `base + up × stalk`. The grass seed stalk looks double length: `leaf()` spans twice its `length`, and 1187–1195 does not halve it as the daisy and aloe calls do (inferred bug).
8. **Milkwood shoots.** Six-triangle folded leaves plus a twiglet. Budget 48.

**Why the census missed them**

- `form parts` (`tests/qa-parts.test.js:41–59`) tests only the nine exported forms at default arguments. Shoot, leaf, spike and bell geometry are private to `forest.js` (2633–2895); the milkwood shoot, the near-ground clump and every far level are never tested.
- It measures the gap between pieces and passes at 3% of the form's extent. Evenly spaced loose pieces chain together and pass; it never asks for a stem. Needles are 26 pieces and pass.
- `grounding` (`tests/qa-census.js:317`) passes if any one of about 30 probe vertices is within 12 cm of ground or wood. Flowers also pass anywhere inside another plant's bounding sphere (`plantIndex`, 286), which is mostly air.

**Tighter rules**

- A stem rule for every level of every form: flood from the origin through pieces that truly touch (1 mm, absolute); every triangle must be reached.
- A host rule: the generator records each organ's host, and the test holds the organ's origin to the host's drawn surface within 5 mm. This generalises the QA-08 petiole test and replaces the sphere test.
- An advisory lint: flag a near level where more than half the pieces are two triangles or fewer.

## 1. How it works today

- **Seed.** `sceneSeed` (`src/random.js:2`) is random per reload, or `?seed=`. It drives placement (`vegetationLayout`, `vegetation.js:149`) and `growthTraits(seed)` (513): eight tree ecotypes with habit (canopy, umbrella, weeping, columnar, palm), height, spread, leaf size, hue 0.25–0.33 and bark.
- **Species.** Kinds are tree, fern, shrub (seven fixed `SPECIES`, 365), grass, moss, protea, aloe, restio, erica, daisies.
- **Biomes.** Placement uses noise fields and distance inland (155–331) and `understoryLayout` (385). `habitat.js:33` computes a `community` (dune, thicket, heath, opening) that I found no reader for.
- **Colour.** Per-instance sRGB HSL, deliberately muted, multiplied by vertex gradients.
- **Wind, push, wake.** These come from `patchMaterial` options (`forest.js:1731`). The cat's push (`PUSH_GLSL`, 553) bends the lowest 0.65 m of anything with `sway`. The waking wave bows everything (`WIND_GLSL`, 477).
- **Level of detail.** `addInstances` (2966) takes levels `{geometry, grow, keep, px}`. Each chunk draws one mesh per distinct geometry in range, and again for shadows.
- **Cost of a new set.** About 8 to 40 chunks times one to three visible levels, plus shadow draws (inferred, not measured). A new architecture emitting into existing lists costs no draws.

## 2. Design: seed-generated species

Three tiers, cheapest first.

| Tier | What varies | Draw cost |
|---|---|---|
| 0. Organ genomes | Leaf outline, frond pinnation, bloom form: `shootGeometry`, `frondGeometry` and the flower builders take an island genome instead of fixed seeds | 0 |
| 1. Architecture genomes | New `growInvented()` emits `branch`, `cluster`, `organ`, `frond`, `head` into existing lists | 0 |
| 2. One "wonder" set | A baked whole-plant solid per island: lathe caps with gill fins, ribbed bulbs, swept coral tubes | About +10 (inferred) |

- **Count.** Six tier-1 species per island (two each for dune, heath and forest floor), three bloom genomes, one leaf genome, one wonder. The storm headroom of 2 ms is the binding limit.
- **Seed stream.** Use `seededRandom(seed ^ constant)` in a new pure `src/flora-genome.js`, so existing placement is untouched.
- **Placement.** A substitution pass before ids are assigned (`vegetation.js:349`) relabels at most 35% of protea, aloe, erica, restio, fern and dune picks to `kind: "invented"` by `community`. Instance counts do not rise. The dispatch is at 101–123.
- **Genome.** About 28 genes:
  - body plan: rosette, candelabra, whorled spire, fractal fan, fountain, cushion with spires;
  - phyllotaxis: golden, decussate, whorl of 3 to 7, distichous;
  - inclination curve, order decay (maximum order 3), tropism, taper;
  - terminal organ, bloom placement;
  - palette slot and tip tint;
  - night glow and puff flags.
- **What `colonizeCrown` can already express.** Volume-filling crowns with droop, lift, flagging and shyness. Replacing the hard-coded ellipsoid (802–830) with an envelope gene gives pagoda tiers, cones, discs and twin lobes for no triangles.
- **What needs the new grammar.** Deterministic phyllotaxis, self-similar fronds, swept solids.
- **Colour.** Foliage is drawn from a per-biome palette taken from the existing HSL ranges. Accent chroma is allowed on about 10% of area (blooms, tips).
- **Night.** `nightGlow` already exists (`forest.js:73`). Add an optional per-instance `glow` field in `addInstances`, as `taper` is, and a `glow` option in `patchMaterial`, scaled by the gifts' level.
- **Cat.** Push and wake bow are free. For motes, add a small `puff` uniform array to `src/motes.js` that lifts and brightens existing points near a brushed plant. No new draw.

Best value per triangle and draw:

1. Spiral rosettes from the existing succulent solid.
2. Envelope-shaped tree crowns.
3. Seed-varied leaves and blooms.
4. Lathe caps and bulbs.
5. Glow.

Drop: vines over terrain or hosts, a set per species, blended halos, tendrils built from many segments.

## 3. Solid for any seed

- **By construction.** Every child module starts on its parent's axis, every organ origin is on drawn wood, and the root is at terrain height.
- **Gate.** `scripts/flora-gate.mjs` runs in Node: generate, grow at three sizes on two slopes, then check:
  - the stem and host rules;
  - triangles per plant (1,500 or fewer near, 60 or fewer far; proposed);
  - height within the biome's range;
  - nothing under the ground;
  - silhouette coverage of 12–70% in three orthographic 32-pixel rasters;
  - at least five organs;
  - colour distance from the biome ground inside a band;
  - pairwise genome distance between the island's species.
- **Reroll.** Up to 16 times on a derived substream, then fall back to a hand-checked table, so a seed stays deterministic.
- **Test.** 500 seeds with no failures and fallback under 5%.
- **Census.** Tiers 0 and 1 reuse existing labels and need no row. The wonder set needs one label added to the vegetation regex (`tests/qa-census.js`, `CLASSES`), and its levels must end with a `keep: () => false` level at `END_PX`.
- **Contact sheet.** `scripts/flora-sheet.mjs` is a Node software rasteriser writing a 10 × 10 PNG through `zlib`: no GPU, and it shares the gate's raster. A real-shader sheet can follow the `scripts/places-sheet.mjs` pattern when the GPU is free.

## 4. Up-close quality

Cheapest first:

1. **Pillow normal.** Bend the fragment normal across the card's width and darken a midrib groove from a card coordinate. A few instructions, no texture.
2. **Attached twiglets and 3-sided stalks.** This is the repair pass.
3. **One shared 512-pixel procedural atlas**, built like `shootMap`, for far cards, so a 2-triangle card shows a sprig. Trial it on far shoot levels only; alpha-test cost on 93k shoots is unknown.
4. **Closed solids** for anything fleshy.
5. **Tip tints** baked in vertex colour.

## 5. Stages

| Stage | Content | Budget (proposed) | A/B |
|---|---|---|---|
| 0 | Repair pass and the tighter census rules | 0 draws, +2% triangles or less | `scripts/lod-sets.mjs` before and after; `?flora=0` |
| 1 | Three invented species in heath, replacing up to 35% of protea, aloe, erica and restio; gate and sheet | 0 draws, triangle-neutral | `?flora=1`, same seed |
| 2 | Bloom and leaf genomes; pillow normal | 0 draws, under 0.2 ms | `?flora=2` |
| 3 | Crown envelopes; all three biomes | 0 draws | `?flora=3` |
| 4 | Wonder set, night glow, puff | About +10 draws, +25k triangles, under 0.3 ms; hold back if storm headroom fails | `?flora=4` |

## 6. Risks and unknowns

- Not rendered. The owner may also mean the far kites, which only screenshots can settle.
- Draws per set and level distances were not measured. I counted chunks and did not run `lod-sets.mjs`.
- `leafProfile` is set at `forest.js:2678`, and I found no shader that reads it.
- Kind switches I did not read need an "invented" case: `obstaclesFor`, `occludersFor`, `coverFor`, `groundProducers`, `plantClear`, the inventory scripts.
- `tests/vegetation.test.js:10–24` asserts the exact kind set and must change.
- "Nothing saturated" is written into the palette comments and conflicts with "go wild". The accent-area rule is my proposal; it needs the owner's eye.
- Each new `patchMaterial` option combination compiles a new program. Reuse existing combinations.
- Line numbers shift when the pending branch merges.

### Critical Files for Implementation
- /Users/skycope/Code/skycope/src/vegetation.js
- /Users/skycope/Code/skycope/src/plant-forms.js
- /Users/skycope/Code/skycope/src/forest.js
- /Users/skycope/Code/skycope/tests/qa-census.js
- /Users/skycope/Code/skycope/tests/qa-parts.test.js