# Shoreline: the hard, stepped line where wet sand meets the sea

Branch `shoreline`. Feedback: `feedback/2026-12-16-shore-edge.png` ("this weird sharp line of the coast is off"), then `2026-12-16-sea-left-edge-2.png` (the same edge beside two rocks, dotted rocks) and `2026-12-16-green-band-low-sun.jpg` (a mint band on the wet sand at low sun).

Commits: `b647514` (the line), `3337839` (the mint band), `56e4ac0` (the dotted rock waterline), plus a last one that drops a texture sample the first commit added (A/B below).

## Proven cause of the line

The line is in the **sea pass**, not the ground. With the land canvas hidden, the sea draws dull sand-coloured water inland of a hard, stepped boundary and bright sky-mirroring water outside it. With the sea's land-mirror trace (`land_reflection`) switched off, that boundary is gone in both the sea-only and the composite frames. See `../coast/shoreline/sea-only-cause.jpg`: sea only, before; sea only, trace off; sea only, after.

Why the trace drew it:

1. **The land field's waterline was a cliff on a 0.78 m grid.** `landFieldData` held every texel within 0.3 m of the shore at `max(terrain, 0)` and every texel further out at −1 m. The field's waterline therefore followed texel edges: up to 0.83 m from the terrain's, 0.26 m off on average over 720 bearings.
2. **The sea is drawn under the sand.** It shades out to 1.5 m inland, and the ground fades into it over about −0.35…0.7 m with noise. A mirror ray from a sea point under that shelf, or from a trough below the beach, started inside the land. The march's first sample was a hit, so the pixel took the beach's colour at full cover, in steps along the texels.
3. The ground's fade band sits exactly over that region, so the steps showed through it.

The same thing happened round each stone. Its dome in the field is widened by up to a texel past the mesh, and water in that ring mirrored the dome at once. It showed as a hard tan crescent at the foot of every rock on the waterline.

Sky's second picture shows the diagonal edge from the far rock's foot to the near rock. That is the same fault. Reproduced at (5, 12.5), seed 1847, cloudy 19:10, and gone after the fix: `rocks-beside-1150-cloudy.jpg`.

## Fix

- `src/land-field.js`: the beach keeps its own slope 1.5 m under the water (`SHELF`) before the −1 m sea. The field's waterline is now the terrain's: at most 0.21 m off, 0.105 m on average (bilinear over the kink between the 0.15 slope offshore and the 0.075 slope inland).
- `src/shaders/ocean.wgsl`, `land_reflection`: a ray that starts under the field passes through it until it has been above it once. Only then can it meet land. Near misses count only land above the water. No extra sample: the march's first step is at the start.
- `ocean.wgsl`, caller: inland of the waterline the land's image fades out (`smoothstep(-0.35, 0.35, offshore)`), and the trace is skipped past 0.35 m inland. There the sea stands in for the swash film, which the ground draws mirroring only the sky. This saves work too.
- `scripts/sea-mirror-lab.mjs` mirrors the march change. `scripts/hw/ab.mjs` gains the `seaback` route from branch `radical`.

Nothing is hidden under foam.

### The mint band (coordinator's picture)

Proven by removing the land layer's environment map: the band goes and the film turns to plain wet sand.

The film (roughness 0.04) mirrors the environment map. That map is built to **light** the land:
- its lowest 20° are the island's bounce;
- its chroma is pushed to 1.35× with the sun low;
- blue sky meets the yellow horizon in those rows.

At grazing the film mirrored that mix as mint.

Fix in `forest.js` (`FILM_HORIZON_GLSL`, ground only): glossy ground with mirror rays below about 20° takes the hue of the haze colour toward that bearing. That colour is the sky pass's own horizon, `horizonRadiance`. The map's brightness is kept, because its light level already matched the sea; only its hue was wrong. The new hue goes in six tenths of the way, because the sea mirrors bluer sky off its ripples.

Measured at 19:10, film beside the sea at the join:

| Weather | Sea | Film, before | Film, after | Film with the full horizon hue |
|---|---|---|---|---|
| Clear | 165 191 198 | 147 194 224 | 172 191 194 | 189 189 167 |
| Cloudy | 129 147 156 | 113 134 166 | 128 133 143 | |

Picture: `out-1150-green-band.jpg`.

### Dotted rocks

Cause: the rock mesh's waterline fade (`smoothstep(-0.08, 0.18, y + noise)`) is drawn by alpha-to-coverage, so with 2 or 4 MSAA samples it becomes a band of screen-door dots. The near rock's dotted bright patch in Sky's second picture is the sea's glitter seen through those dots. It is not a reflection term.

Fix (cheap): the coverage is sharpened to one pixel about the fade's middle. It keeps the same ragged noise and now antialiases the waterline instead of dithering a 26 cm band. Picture `rock-waterline-dpr2.jpg` (DPR 2, cloudy 19:10, before | after); the rock seen from the beach is in `rocks-beside-1150-cloudy.jpg`.

## Pictures (`docs/review/coast/shoreline/`, each before | after)

All are seed 1847 unless named. The cat's view is the "low" camera on the wet sand looking along the beach (elevation 0.12, 2.2 m). The "high" camera is at elevation 0.55, 5.5 m.

| File | What | Seen at full size |
|---|---|---|
| `low-720.jpg`, `high-720.jpg` | Noon, clear | Before: a beige stepped notch at the waterline left of the cat. After: none; the join is soft. |
| `low-1150.jpg`, `high-1150.jpg` | 19:10 golden hour | Before: ledges along the whole waterline, worst in the high view. After: a smooth join. |
| `low-1200.jpg`, `high-1200.jpg` | 20:00 dusk | Before: big stepped ledges. After: gone. |
| `low-1320.jpg`, `high-1320.jpg` | 22:00 night | Faint before, gone after. |
| `low-1150-cloudy.jpg`, `-overcast`, `-storm`, `high-720-storm.jpg` | Weathers | Stepped edge before in each; soft after. |
| `low-1110-q4.jpg` | Coarsest sea level (Q4, sea at 0.68 scale) | Same fault before; fixed after. |
| `seed42-1150.jpg` | Seed 42 | Fixed; the stepped edge by the near rock is gone. |
| `out-1150-green-band.jpg` | Looking out to sea at 19:10 | Before: a mint sheet with a stepped edge. After: a pale warm film level with the sea. |
| `rocks-beside-1150-cloudy.jpg` | Sky's second picture, reproduced | Before: the hard diagonal edge from the rock's foot. After: a soft join. |
| `rock-waterline-dpr2.jpg` | Rock waterline, 2× zoom | Before: dot band. After: a clean ragged edge. |
| `sea-only-cause.jpg` | The proof | Sea only: before; trace off; after. |

Swash phases: every view was also taken at scene times 1000 and 1003/1004, which puts the swash in and out. The join holds in both.

## Cost

Interleaved whole-frame A/B: `scripts/hw/ab.mjs`, 21 rounds × 8 frames, production builds of `9876d54` (A) against this branch (B), 1440×900 at DPR 2, Q0. B − A is the median of paired differences, with the IQR in brackets.

Final build (all four commits), load 3 to 5:

| Route | A whole | B whole | B − A whole (IQR) | B − A CPU | Wins for B |
|---|---|---|---|---|---|
| seaback (from `radical`) | 12.89 ms | 12.61 ms | −0.15 ms (−0.41…0.05) | +0.03 | 14/21 |
| shore | 5.60 ms | 5.57 ms | +0.01 ms (−0.16…0.15) | +0.10 | 10/21 |
| swim | 7.40 ms | 7.43 ms | −0.04 ms (−0.25…0.17) | +0.07 | 11/21 |

No route is slower by more than 0.1 ms. An earlier build with a start sample in the march gave seaback +0.09 and +0.11 ms over two runs (IQR ±0.6…2.8, load 5 to 15). The sample was dropped (the march's first step already sits at the start), and seaback then came out −0.15 ms. The trace is now skipped inland of the waterline. No new passes; draw calls and triangles are unchanged within the route's own variation.

## Tests

`tests/sea-mirror.test.js` adds three rules, all on the JS march in `scripts/sea-mirror-lab.mjs`:
- **The sea's mirror and the ground agree where the waterline is.** On all 720 bearings the field's crossing of sea level lies within 0.25 m of the terrain's. Before: 0.83 m.
- **Water inside the waterline does not mirror the beach at its feet.** No crossing within 0.4 m for starts under the beach. Without the rule, over 90% meet it at once.
- **A boulder's dome does not swallow the water round its foot.**

The last two fail with the rule removed; checked. `npm run test:quick`: 219 pass, 0 fail. The census's QA-02 penguin line is reported the same on HEAD.

## Still wrong or unverified

- **Hard-edged mirror streaks offshore.** The land trace's hit is binary: cover 1 on a hit; only near misses are soft. Where ripples tip rays onto the beach or a stone a few metres off, the image is broken, hard-edged streaks. They step at the sea's resolution, which is the "stepped edges at reduced sea resolution" note in coast-lab. They are fewer and smaller now, but remain. Softening the hit side by penetration depth over the lobe would need one more sample at the hit.
- **The rock's sea-drawn foot and mirror still use the ellipsoid.** You can see dark-blue stepped shapes below boulders in the water (noted on 14 Dec). The sharper rock waterline now meets them directly; at the stones I checked it looks better, but I have not swept all stones.
- **Triangle facets on the film.** Glossy wet sand shows the 0.5 m ground mesh's triangles in its mirror at golden hour (right of the cat in `low-1150.jpg`). Before and after are the same. Cause not traced: likely interpolated vertex normals on a mirror.
- **The film's hue is matched below about 20° only.** Above that it still mirrors the lighting map, with its 1.35× chroma at low sun. In the raised views it now reads near the sea, but this is not measured.
- **The rock waterline is at a fixed height** (about 5 cm, ±6 cm noise) while the sea moves. With the wide fade a passing trough hid the mismatch; now a trough can show a sliver of the sea's rock foot under a crisp edge. Not seen in the stills; not checked in motion.
- **Not checked:** the phone budget (no land mirror there, so the line cannot occur; the rock change has no effect without MSAA), the unified renderer, and live motion over a full swash cycle (only stills at two phases).
- The pale patch on the far sea at the left of `sea-left-edge-2.png` is the coordinator's (`ocean.wgsl` sky fallback); I did not touch it.
