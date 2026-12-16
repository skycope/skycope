# What plant shading costs, and the far-level ceiling · 16 December

Steps 1 and 2 of the plant-shading brief only. Nothing in the game changed.
The far material (step 3) was not built: the plan was paused to weigh it
against the unified half-resolution route. The lighting parts below are the
same in the unified plant shader, so the table holds for either route.

**Result.** No single part of the plant shader dominates. Each lighting
part costs 0.2–0.7 ms and together they make up most of the 2.4–3.5 ms that
flat colour saves. Flat colour on the far levels alone (below 150 px on the
reference screen) recovers 93% of that offshore and about half in the forest.
The far-level idea clears the 0.8 ms bar offshore and only just clears it in
the forest.

## How it was measured

`scripts/hw/foliage-page.mjs` (lab page) and `scripts/hw/foliage-run.mjs`
(driver). Apple M4, headless Chrome 159, classic renderer pinned at Q0, land
target 1762 × 1101 with 2× MSAA, seed 1847, 12:30. Same method as
island16.md: the near scene is frozen with the shadow map held, then drawn
8 times back to back into the land target and blitted, with a readback
before and after. Each mode is a **separately compiled program**, made by
patching the text of the plant materials' fragment shaders. The plant
materials are wood, shoots (and needles), blades (and fronds), turf (and
reeds), shrubs, succulents and flowers. Near-ground is not included. Modes
run in rotated order with 2 warm rounds and 12 paired rounds, and each mode
is paired with base inside its round. The figures are the median land-pass
ms saved, with the IQR in brackets. The load average was 3–4, with other
agents' Node work running. Every patch was checked to have changed the
programs it targets (the "patches" counts in the raw log).

- `flat`: constant colour after the alpha test. Dither, coverage and vertex
  work are kept.
- `noShadow`: getShadow returns 1. The 5-tap Vogel PCF is gone.
- `noSpec`: three's direct GGX (with its multiscatter LUT taps) and the
  indirect specular (two computeMultiscattering LUT taps) are replaced by
  Lambert. The SH reflection then has no use and drops out too.
- `noSH`: both SH evaluations (irradiance and reflection) are removed.
- `noLeaf`: the FOLIAGE_GLSL block is removed: transmission, sparkle, wet
  beads, underside glow and the specular gates.
- `noMagic`, `noOcc`, `noFog`: MAGIC_LIGHT_GLSL, occlusionGlsl and the haze
  mix are removed.
- `noDither`: the LOD cross-fade and lens-fade discards are removed. Both
  levels then draw through the fade band, so overdraw rises a little.
- `bare`: every removal above except dither. That leaves a Lambert sun with
  its full shadow.
- `farFlat:N`: flat, only on level meshes whose level begins below N px.

```sh
npm run build && node scripts/hw/foliage-page.mjs dist
node scripts/hw/serve.mjs 5361 dist &
node scripts/hw/foliage-run.mjs --path / --q "sites=back,forest,storm&rounds=12&modes=base,flat,noShadow,noSpec,noSH,noLeaf,noMagic,noOcc,noFog,noDither,bare,farFlat:150,farFlat:60,farFlat:20"
# gifts awake: add --base "perf&seed=1847&minutes=750&weather=clear&magic=all"
```

The views are `back` (island16's offshore view looking inland,
islandPoint(−1.2, −20)), `forest` (85, 59, yaw 0.9) and `storm` (the same
spot after the storm preset). The raw log is in
[foliage16-raw.md](foliage16-raw.md).

## 1 · Attribution: land-pass ms saved by removing each part from plants

The parts overlap, and register pressure and occupancy are shared, so do
not add the rows. `bare` and `flat` are the combined figures.

| Part removed | Offshore, asleep | Forest, asleep | Storm forest, magic on | Offshore, awake | Forest, awake |
|---|---:|---:|---:|---:|---:|
| Land pass, base | 7.05 | 6.51 | 8.50 | 7.99 | 8.35 |
| **All lighting (flat)** | **2.80** [2.72, 2.89] | **2.44** [2.35, 2.53] | **3.04** [3.00, 3.14] | **3.48** [3.45, 3.60] | **3.05** [2.95, 3.17] |
| All but a shadowed Lambert sun (bare) | 1.85 [1.66, 1.99] | 1.67 [1.39, 1.83] | 2.09 [2.04, 2.10] | 2.65 [2.53, 2.72] | 2.13 [2.04, 2.26] |
| Shadow sampling (5-tap PCF) | 0.35 [0.16, 0.56] | 0.69 [0.54, 0.81] | 0.53 [0.46, 0.67] | 0.31 [0.20, 0.35] | 0.57 [0.29, 0.73] |
| Specular (GGX, multiscatter, IBL spec) | 0.67 [0.33, 0.80] | 0.23 [0.10, 0.27] | 0.53 [0.44, 0.61] | 0.58 [0.40, 0.65] | 0.43 [0.29, 0.56] |
| SH sky (irradiance and reflection) | 0.45 [0.21, 0.62] | 0.16 [−0.21, 0.22] | 0.41 [0.38, 0.48] | 0.61 [0.30, 0.69] | 0.49 [0.40, 0.63] |
| Leaf block (transmission, sparkle) | 0.26 [−0.01, 0.44] | 0.36 [0.24, 0.42] | 0.31 [0.29, 0.42] | 0.39 [0.21, 0.44] | 0.34 [0.15, 0.50] |
| Magic lights | −0.11 (off) | 0.00 (off) | 0.51 [0.36, 0.55] | 0.69 [0.56, 0.90] | 0.57 [0.37, 0.70] |
| Canopy occlusion | −0.01 | 0.09 | 0.06 | – | – |
| Fog | 0.04 | 0.15 [0.09, 0.20] | 0.09 | – | – |
| Dither discards | 0.26 [0.01, 0.40] | 0.46 [0.30, 0.60] | 0.34 [0.21, 0.40] | – | – |

What the table says:

- Asleep, the parts sum to about what `bare` saves, so they add up roughly.
  No single part is worth a project. Shadow is the largest in the forest
  (0.69) and specular is the largest offshore (0.67).
- The magic block is free while magicOn is 0, as its comment claims. Once
  any gift is lit it costs 0.5–0.7 ms on plants alone, even by day (with
  `magic=all` the lamp keeps magicOn at 1). The "storm" view had magicOn = 1
  with `magic=boat`. I did not trace why.
- Occlusion and fog cost almost nothing. Caching the sky light (SH) is worth
  0.2–0.6 ms at most, so it is not a lead by itself.
- The `noDither` row measures the discards, not the Bayer arithmetic. They
  cannot go while levels cross-fade.

## 2 · Ceiling of the far-level idea: flat colour on small levels only

Flat colour only on the level meshes whose level begins below N px on the
reference 1080 px screen. This is a separate program on those meshes, with
no extra draws (draw and triangle counts are identical in every mode). The
dither and vertex work are kept.

| Flat below | Offshore, asleep | Forest, asleep | Storm forest | Offshore, awake | Forest, awake |
|---|---:|---:|---:|---:|---:|
| 150 px | **2.60** [2.50, 2.77] | **1.16** [0.96, 1.26] | 1.25 [1.24, 1.38] | **3.34** [3.26, 3.44] | **1.36** [1.22, 1.44] |
| 60 px | 1.80 [1.71, 1.92] | 0.75 [0.61, 0.90] | 0.84 [0.70, 0.91] | 2.35 [2.29, 2.47] | 0.80 [0.74, 0.91] |
| 20 px | 1.15 [0.83, 1.26] | 0.31 [0.15, 0.51] | 0.36 [0.30, 0.46] | – | – |
| (all levels, for reference) | 2.80 | 2.44 | 3.04 | 3.48 | 3.05 |

Instances drawn per level size: offshore 108,617 below 20 px, 47,109 at
20–60 px and 11,838 at 60–150 px, against 1,779 at full detail. In the
forest the counts are 73,485, 85,720 and 28,130, against 13,714 at full
detail. Offshore nearly everything is a far level. In the forest about half
the plant shading cost sits in levels above 150 px or at full detail.

The ceiling is above 0.8 ms in both views, so the stop rule in the brief
does not fire. But it is a ceiling. A real far material still pays for one
shadow tap, tone mapping, the albedo multiply and 4–5 more varyings, and
flat colour also lets the compiler prune vertex outputs. As a guide, `bare`
(a shadowed Lambert sun) keeps about a third of the flat saving. My estimate
for a per-vertex far material below 150 px is a land-pass saving of
1.3–2.0 ms offshore and 0.6–0.9 ms in the forest (more with gifts awake).
That is an estimate, not a measurement. In the forest it may fall short of
the brief's 0.8 ms whole-frame bar.

## Recommendation

1. **If the WebGL land layer stays**, the far material is worth building
   for the offshore view. Offshore, the 150 px cut covers 93% of plant
   shading cost. Keep the cut at about 150 px rather than 60: the 60–150 px
   band holds 0.8 ms offshore and 0.4 ms in the forest. Expect the forest to
   gain little. The lab already has a hook for it: if the build exposes
   `land.userData.forestFar.set(on)`, the mode `farOn` times it paired in
   one tab.
2. **Cheap exact fixes in the near shader** (step 4, not done). Every plant
   has metalness 0, yet three's indirect specular runs computeMultiscattering
   twice, once for the metallic path that is then mixed out at runtime.
   BRDF_GGX_Multiscatter adds two more DFG LUT taps for the direct sun. A
   plant-only RE_IndirectSpecular and RE_Direct with metalness folded to 0
   should give an identical picture and recover part of the 0.23–0.67 ms
   specular row. When gifts are awake, the sparkle and dew terms on far
   leaves are zeroed by their own `small` factor but still computed:
   skipping them when `fwidth` says a cell is sub-pixel is also exact. Each
   is worth tenths of a millisecond, not milliseconds.
3. **For a radical gain** this table supports the coordinator's route: plant
   lighting is spread thinly over many parts, so cutting the number of
   shaded fragments (fewer pixels, or reuse) beats trimming any one part.
   With flat colour still at 2.4–3.5 ms of a 6.5–8.5 ms land pass, plants
   are the largest single block on the land.

## What I did not verify

- Whole-frame A/B (ab.mjs), a moving camera, images, a storm with wet
  foliage, golden hour and night. No offshore-looking-inland route was
  added to ab.mjs. All numbers here are the frozen land pass only.
- The storm view was dry (rainFilm 0.00 six seconds after the preset) and
  had magicOn = 1. Treat it as "storm sky, magic on", not "wet storm".
- The two runs placed the forest camera slightly differently (324 draws and
  1.77 M triangles asleep, 276 draws and 1.59 M triangles awake). Compare
  within a run, not across runs.
- The `noSpec` patch replaces direct specular with Lambert, which also drops
  the FOLIAGE block's gating of that specular. The leaf sparkle stays and is
  counted in `noLeaf`.
- Shrubs' alpha test and the wood's bark detail (3D noise, derivative bump)
  are inside `flat`'s saving and were not separated out.
