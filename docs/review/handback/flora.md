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
