# Flora stage 0, part 1: hand-back

Branch `worktree-agent-a1dd58d850e2bc7b5`, merged with `integrate-dec16` (clean, no conflicts). Seed 1847 throughout.

## What changed, per form

| Form | Change | Triangles near / far, before → after |
|---|---|---|
| Needles | Drawn three-sided twig from the attachment; needles spring from it | 26/10/4 → 30/11/4 |
| Leaf shoots | Nine folded leaves on a drawn three-sided twig; far cards spring from the petiole | 60 → 58 (far levels unchanged) |
| Bells | Urn on a pedicel, hung from shrub stem ends and erica outer twigs | 15 → 10 |
| Reeds | 18 three-sided culms following their bow; spikelet spindles hug the stem | 168/14 → 210/14 |
| Aloe candle | 30 three-sided tubular florets on a drawn rachis, on a real peduncle (wood) from the crown | 88/28 → 94/28 |
| Near-ground sprig | One drawn stem with alternate leaflets springing from it (GLSL and its CPU mirror) | 15 → 15 |

Also fixed: the bells' pedicel had doubled their LOD radius, so bells drew twice as far (+30 draws, +0.5 M triangles in view). Bells now read at the old gem's radius (0.64), and candles at the old raceme's (1.54). This is a `size` option on two `addInstances` calls in `src/forest.js`, made before the "no forest.js" instruction. It changes no thresholds or tables, but Codex should know about it.

## Budget (seed 1847, against magic-round2)

| | magic-round2 | part 1 |
|---|---|---|
| Vegetation triangles, every instance at its near level | 11,477,147 | 11,267,174 (−1.83%) |
| Vegetation triangles drawn, 5 spots × 4 bearings (forest-cost views) | 17,484,901 | 17,224,048 (−1.49%) |
| Vegetation draws, same views | 3,579 | 3,579 |
| All forest draws, same views | 4,284 | 4,284 |

No new shader programs: the sprig is a branch inside the existing near-ground program. Load cost was not measured.

## Tests (each run alone, with nice)

- `tests/qa-parts.test.js`: 5 pass, 0 fail, 6 todo (the open QA-F1 forms).
- `tests/near-ground.test.js` 4/4, `tests/vegetation.test.js` 3/3, `tests/plant-growth.test.js` 7/7.
- `tests/qa-census.test.js` from the record: 15 pass, 0 fail, 29 todo.
- `QA_CENSUS=1` (live, seed 1847): 2 fail.
  - Plants failed on `host/turf`, which has been there since the host rule began; it is now listed under QA-F2.
  - Camera (`camera-*`) failed. I did not look into it, because a later rerun waited on Codex's processes.
- Plant census now: stem and host clean for spike, bell, needles, shoots, reeds and near-sprig.
- `stem/spike` and `host/spike` are removed from `tests/qa-known.js`.

## Seen by eye

- Node sheets: `docs/review/flora/after1-forms-{foliage,flowers,grasses}.jpg` and `docs/review/flora/after1-plants.jpg`, against the `before-*` sheets.
- One headless Chrome, closed by itself, compiled the near-ground vertex stage (WebGL2, SwiftShader): it compiles and links.

## Not verified

- No in-game render, no GPU timing, no load timing.
- The unified WebGPU path (`src/gpu-plants.js` `grow_clump`, `?renderer=unified`) still grows the old sprig. It is Codex's area, so I left it alone.
- `host/succulents` now passes only because the new aloe peduncle starts at the crown, within 5 mm of the leaves. That is not a real fix, so its known line stays.

## Still open (part 2)

- Stalks: daisy and grass seed into twig wood, the daisy head on the stalk tip, and the grass seed stalk's double length (`leaf()` spans twice its length).
- Milkwood shoots.
- Light tidy: daisy receptacle (petals sit about 2.5 mm off the disc), protea and pincushion receptacles, succulent base, fern pinnae off the rachis, blades and fronds starting 1 to 2 cm off the ground, smooth stone normals.
- `host/turf`.

# Part 2: hand-back

Merged again with `integrate-dec16` (clean). Seed 1847.

## What changed, per form

| Form | Change | Triangles near / far, part 1 → part 2 |
|---|---|---|
| Aloe candle | The peduncle is part of the candle's own form: it can no longer outlive its stalk (it was drawn to 200 m on a wood stalk gone at 16 m). The candle is scaled to its stalk's length; the instance sits at the stalk's middle, which keeps its bound (and draws) down | 94/28 → 100/28; the wood peduncle (14 or 8) is gone |
| Daisy | Head on the stalk's tip (was up to 5 cm off); green receptacle; petals on the disc's rim (were 2 mm below it); disc in six facets; far rays squared off | 48/24 → 45/19 |
| Daisy stalk, grass seed stalk | Kept as blades, not wood: a wood stalk goes at a pixel's width (3 m) and the heads would hang to 60 m. Daisy stalks narrowed to 3 mm. Grass seed stalks halved (the bug was real: `leaf()` spans twice its length) | unchanged |
| Milkwood shoot | Seven folded leaves on a drawn twiglet sliver. The 46-triangle version would have tripled the crown (2,550 shoots, 117k near), so it was dropped | 14/6 → 15/7 |
| Aloe leaf | Base closed; its origin is on the form | 36/20 → 37/21 |
| Protea, pincushion | Receptacle under the head; pincushion styles rooted in the dome | 180/78 → 183/79; 128/39 → 129/40 |
| Fern frond | Pinnae spring from the drawn rachis (were up to 1 cm off the curve it approximates) | unchanged |
| Herbs (fern, grass, daisies) | Rooted on the drawn ground where it lies below the smooth terrain (blades and fronds stood up to 2 cm clear). Trees are unchanged: their growth is measured against the smooth terrain | — |

Not done: smooth normals on the ground stones. They live in `src/forest.js` (`addGroundDetails`), and I was told not to edit that file.

## New census rule: carrier

At every distance, an organ that is drawn has its carrier drawn too. An organ may outlive its carriers only where the gap the carrier leaves is under 2 px. The rule is in `tests/qa-census.js` (`plantHosts`, `dropDistance`) and is gated as `plants` in `tests/qa-census.test.js`.

- **Fixed in the forms:** spike and daisy.
- **Still failing (QA-F3, in the known list):**
  - needles (outlive twigs gone at 16 m)
  - protea and pincushion heads (outlive 5 cm stems gone at 8 m)
  - palm fronds (outlive trunks gone at 140 m)
  - aloe leaves and skirts (outlive trunks gone at 79 m)
- **Why they cannot be fixed in the forms:** wood's LOD size is its radius. No form or plant size can fix it without either absurdly thick wood or `src/forest.js`.
- **The change needed:**
  - In `src/forest.js`: `const woodSize = (w) => Math.max(w.scale.x, w.carries ?? 0);`
  - In `vegetation.js`: hand each carrying segment the reading size of what it carries.
  - The triangle cost is unmeasured.
- **Tried and dropped for the candle:** `own: true` on the spike set. It cost 18 draws.

## Budget (seed 1847)

| | magic-round2 | part 1 | part 2 |
|---|---|---|---|
| Vegetation triangles, every instance at full detail | 11,477,147 | 11,267,174 | 11,259,996 (−1.89% / −0.06%) |
| Drawn in the 20 views | 17,484,901 | 17,224,048 | 17,085,396 (−2.28% / −0.80%) |
| Vegetation draws | 3,579 | 3,579 | 3,579 |
| All forest draws | 4,284 | 4,284 | 4,284 |

- The milkwood (not in these counts) gains one triangle per shoot: about +3.4k in all, inside the savings above.
- Daisy heads read 4% smaller for LOD, because the receptacle moved their bound. Pincushions read 2% smaller.
- No new programs, no forest.js edits.

## Tests (each run alone, with nice; after the merge)

- `qa-parts` 5/5. Every plant form now passes the stem rule, and the stem todo tests are gone.
- `near-ground` 4/4, `vegetation` 3/3, `plant-growth` 7/7, `places` 5/5.
- `qa-census` from the record: 15 pass, 0 fail, 25 todo.
- Live census (`QA_CENSUS=1`): plants pass. The only failure is the camera, which belongs to the camera lane.

## Seen by eye

- Before: `docs/review/flora/before-plants.jpg`.
- After: `after1-plants.jpg` and `after2-plants.jpg`. The 8 m and 25 m columns are the last two.
  - The aloe at 25 m now stands on its stalk.
  - Grass seed stalks are half as tall.
- Forms: `after2-forms-{flowers,foliage,others}.jpg`.

## Not verified

- No in-game render and no GPU or load timing.
- The unified renderer's sprig is still the old one.
- `docs/review/qa/scan.*` was not regenerated, because the record mode still passes. You may want to rescan on merge.
