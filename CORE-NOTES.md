# The island core: notes

The core is a GPU-driven renderer for Skycope's island land: terrain, rocks
and all 207,990 plant instances, drawn into a visibility buffer and shaded
once per pixel in compute. It lives in `src/core/`, opens at `core.html`, and
is not yet wired into the game. Gemini 4 Neon wrote the first version; this
file describes the code as of the commits after `04ed88c`.

## How a frame runs

1. **reset** (compute): zeroes the indirect draw and dispatch arguments and
   the statistics counters. Terrain chunk draws keep their vertex count;
   instance draws start empty.
2. **cullOccluders** (compute): frustum test of 24 terrain chunks; frustum and
   level test of every rock. Rocks not in a fade band are drawn in phase 1.
3. **visOccluders** (render): terrain and opaque rocks into depth32float
   (reverse Z) and the two visibility targets.
4. **hiz** (compute): a min-depth pyramid from that depth (half size, 10 mips).
5. **cullChunks** (compute): 431 plant chunks, frustum and Hi-Z, with storm-safe
   wind padding; surviving chunks emit 64-instance work blocks.
6. **cullInstances** (compute, indirect): per instance frustum, the game's
   screen-size level rule with its cross-fade windows, lens fade near the
   camera, and Hi-Z. Each visible (instance, level) row is appended to its
   geometry's draw slot: opaque rows from the front of the slot's slice,
   fading rows from the back.
7. **visMain** (render, one pre-recorded bundle): opaque single-sided and
   double-sided plants, cutout shrubs (alpha test), then the dither bins
   (rows in a level or lens fade, 4x4 Bayer screen door).
8. **classifyTiles** (compute): each 8x8 tile is listed under every material
   it contains (sky, terrain, rock, bark, foliage).
9. **shadeSky / shadeTerrain / shadeRock / shadeBark / shadeFoliage**
   (compute, indirect per material): light every pixel once; write linear HDR
   (alpha = distance) and motion (uv offset to last frame, change in depth,
   metres moved).
10. **present** (render): Skycope's tone curve (`src/shaders/tone.wgsl`) into
    the canvas, or a debug view (depth, ids, motion, material).

### What the visibility pass writes

- `visTex` r32uint: the triangle. Bit 31 set: terrain triangle id. Bit 30
  set: rock or >512-triangle geometry (18-bit row slot, 12-bit triangle).
  Otherwise a plant (21-bit row slot + 1, 9-bit triangle). 0 is sky.
- `baryTex` r32uint: the pixel's perspective-correct barycentrics as two
  unorm16 (the third is 1 - b0 - b1). Draws are non-indexed, so each vertex
  knows its corner (index % 3) and outputs a corner weight; the rasteriser
  interpolates it. This is what lets shading skip the wind: foliage and bark
  take the position from depth and interpolate the corners' attributes with
  these weights. Terrain and rock shading still project their three corners
  (no wind there, so it is cheap).

### One long draw per bin

Every visible row of a geometry goes into one non-instanced draw: the cull
grows the slot's `vertexCount` by the geometry's index count, and the vertex
shader splits `vertex_index` into (row, corner). With real instancing each
2-triangle card was an instance of its own and the vertex stage ran mostly
empty SIMD groups; flattening took seaback at 2% pixels from 2.36 to 1.91 ms.
The bundle still issues all 176 slots every frame; empty ones cost about
0.01 ms per 500.

### Motion vectors

Shading computes last frame's position of the pixel's point with one wind
evaluation at the interpolated local position (`deform_instance_vertex` with
`motionPrev`), then projects both with the unjittered matrices. Terrain and
rock move only with the camera. Sky motion comes from the far plane.

## Running it

```
# build (one folder per variant; serve.mjs serves /<name>/ from it)
BUILD_CORE=1 node node_modules/vite/bin/vite.js build --base /core/ --outDir <dir>/core
node scripts/hw/serve.mjs 5401 <dir> <dir>        # then /core/core.html
# or: npx vite, then /core.html
```

URL: `?seed=1847&cam=forest&px=1&paused=1&hud=0&timers=0` (`timers=0` drops
the per-pass timestamps and lets consecutive compute stages share one pass;
it is how the game would run, and about 0.4 ms cheaper at 2% pixels).

`window.core`: `setCamera(forest|storm|shore|seaback)`, `setSeed(n)`,
`setPixelScale(areaShare)`, `setSwitch(name, on)`, `defaultSwitches`,
`setTime(t)` (fixes the wind clock), `capture()` (one frame, RGBA8 base64),
`pause()`, `step(n)`, `sync()` (drains the queue), `timings()`, `stats()`,
`memory()`, `bench(k)`, `setDebugView(color|depth|visId|motion|material)`,
`setCatPush`, `setWake`.

`scripts/hw/core-bench.mjs` drives one headless Chrome (CDP 9511, server
5401):

```
node scripts/hw/core-bench.mjs bench  <dir> --variants "base,core,core@timers=0:motion=0+wind=0" --rounds 12 --passes 1
node scripts/hw/core-bench.mjs shots  <dir> --variants "base,core" --seeds 1847,42 --out <shots>
node scripts/hw/core-bench.mjs motion <dir> --variants "base,core" --cams storm --frames 6 --out <shots>
```

A variant is `build[@url-params][:switch=0+switch=1]`. Each build+params gets
a tab; switch variants share it; rounds visit every variant in turn (paused,
step(4), sync, then step(8) + sync timed). Shots and motion frames are
written as PNGs with a heat map per comparison and mean / p99 / max /
share over 2 / bounding box printed.

Tests: `node --test tests/core-gpu-passes.test.js tests/core-math.test.js
tests/core-island.test.js` (Node WebGPU via vgpu; the passes are checked
against plain JavaScript). WGSL: `npx vgpu check <file> --require-validation`.

## Buffers and textures (seed 1847, 1762 x 1101)

| Name | Size | Kind | What |
|---|---:|---|---|
| terrainVertices | 4.98 MiB | static | 145,161 terrain vertices x 36 B |
| terrainIndices | 1.21 MiB | static | 105,579 triangles x 12 B |
| terrainChunks | <0.01 MiB | static | 24 chunks x 32 B |
| meshVertices | 0.60 MiB | static | 19,687 plant and rock vertices x 32 B |
| meshIndices | 0.40 MiB | static | 103,884 indices x 4 B |
| sceneTables | 0.01 MiB | static, uniform | 78 geometries, 28 sets, 99 levels in fixed 128/64/256 slots |
| plantChunks | 0.02 MiB | static | 431 chunks x 48 B |
| instanceCull | 4.76 MiB | static | 207,990 cull records x 24 B |
| instanceData | 11.11 MiB | static | 207,990 transform and attribute records x 56 B |
| drawSlotMeta | <0.01 MiB | static | 176 slots x 16 B |
| drawBinUniforms | 0.04 MiB | static, uniform | 176 dynamic-offset slots x 256 B |
| frameUniforms | 1136 B | per frame | camera, lighting, wind now and last frame, switches |
| drawIndirect | <0.01 MiB | GPU-written | 176 x 16 B |
| visibleInstances | 7.02 MiB | GPU-written | 919,821 row slots x 8 B |
| workBlocks | 0.03 MiB | GPU-written | 3,500 x 8 B |
| chunk/shade dispatch, stats, readback | <0.01 MiB | GPU-written | |
| shootMap | 0.33 MiB | texture | 256 x 256 RGBA8, 9 mips |
| surfaceField | 0.06 MiB | texture | 256 x 256 R8 |
| surfaceVolume | 0.25 MiB | texture | 64^3 R8 |
| depthTex | 7.40 MiB | target | depth32float |
| visTex | 7.40 MiB | target | r32uint |
| baryTex | 7.40 MiB | target | r32uint |
| hizTex | 2.46 MiB | target | 881 x 550 r32float, 10 mips |
| hdrTex | 14.80 MiB | target | rgba16float |
| motionTex | 14.80 MiB | target | rgba16float |
| tileLists | 0.58 MiB | target | 5 x 221 x 138 x 4 B |

Static 30.8 MiB, targets 54.8 MiB, total 85.7 MiB. Timestamp query buffers
are extra when timers are on.

## Costs (M4, Chrome 159, headless, whole frame with the GPU drained)

Same run, 12 interleaved rounds, medians; seed 1847; land only (no shadows,
sea, cat or textures). "First" is Neon's version (`fd9df54` plus the capture
hooks), "now" is `HEAD` with per-pass timers on (as first measured), "untimed"
is `HEAD` with `?timers=0`. The laptop was on battery; absolute numbers move
between runs by 10-20%, so compare within a column set.

| View | first full | now full | untimed full | first half | now half | untimed half | first 2% | now 2% | untimed 2% |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| forest | 4.45 | 3.65 | 3.49 | 3.05 | 2.54 | 2.11 | 1.57 | 1.40 | 1.00 |
| storm | 4.47 | 3.76 | 3.27 | 3.06 | 2.58 | 2.13 | 1.57 | 1.40 | 1.01 |
| shore | 2.33* | 2.20* | 1.81* | 1.88 | 1.75 | 1.25 | 0.96 | 0.91 | 0.57 |
| seaback | 3.69 | 3.15 | 2.89 | 3.27 | 2.51 | 2.10 | 2.04 | 1.63 | 1.23 |

\* shore at full pixels was noisy in the main run (quartiles 2.20-2.75) and
was measured again alone (12 rounds, quartiles within 0.04); the same rerun
gave forest 4.49 / 3.74 / 3.27.

Stage timers, forest full, first -> now: foliage 1.70 -> 1.05 ms, bark 0.26
-> 0.11. Removing stages, forest full untimed (overlapping): foliage
shading 1.14, motion 0.36, terrain shading 0.36, present 0.26; at 2%
pixels the main visibility pass is 0.7 of 1.1 ms (about 0.4 vertex work,
0.3 rasterising), wind 0.2, Hi-Z saves 0.1 (forest) and 0.3 (seaback).

## What was tried and did not help

- **Deformed-vertex cache** (commit `ce9aa06`): a compute pass deformed every
  unique vertex of every visible row once per frame (now and last frame)
  into a 48 MB buffer that the visibility and shading passes read. Foliage
  shading fell to 0.61 ms, but the deform pass cost 0.5 ms at any
  resolution, even with the wind off (0.31), so it lost at 2% pixels
  (forest 2.41 vs 1.91 ms) and at seaback. Removed.
- **Motion vectors from the visibility pass** (an rgba16float attachment,
  last frame's deform per vertex): the visibility pass went 0.83 -> 1.47 ms at
  full pixels; worse in every view. Not kept.
- **Indexed draws for vertex reuse** (64 rows per instance over a replicated
  uint16 index buffer, opaque plant bins): 0.01-0.04 ms. The vertex stage is
  not bound by repeated corners here. Not kept (patch not in the repository).
- **Packing each material's pixels into the first lanes of a tile**
  (64-bit masks in the tile lists): slower, forest 3.20 -> 3.51 ms, shore
  1.79 -> 1.95; the lanes lose their 8 x 8 neighbourhood. Not kept.

## Picture

Against the first version, frames at the same wind time: mean difference
0.002-0.028 of 255, p99 at most 1, and 20-40 single pixels per view over 2
(max 82). They sit on sliver and edge-on triangles, where the old shading
extrapolated barycentrics from projected corners and the rasteriser's
interpolated weights do not. Checked on seeds 1847 and 42, all four views,
and on six consecutive wind frames in the storm (each within the same
bounds, so no added jitter). Motion vectors are computed as before.

## What is missing for parity with the game

- Real materials: `GROUND_COLOUR_GLSL`, `ROCK_COLOUR_GLSL`,
  `BARK_COLOUR_GLSL` in `src/forest.js` (lines 876, 1356, 1521). Terrain,
  rock and bark shading are plain stand-ins; the inputs (masks, shore
  distance, noise textures) are bound.
- Sun shadows: `sample_shadow_hook` has a 4-tap PCF ready and a far-shade
  fallback; no shadow map is drawn yet (the binding is a 1 x 1 placeholder).
- Sea, sky and clouds, the cat, fauna, landmarks, magic lights, spray, the
  near-ground rings and grounding blends, far islands.
- Temporal reconstruction (the jitter sequence and motion are in place).
- Integration with the game loop: lighting comes from `lighting.js`, a
  reduced copy of the game's light state.

## What may be slow on other GPUs

- The flattened draws divide `vertex_index` by the row's index count per
  vertex (integer division); cheap on Apple, measurable on older mobile.
- Scene tables are a uniform buffer indexed per instance (divergent across
  lanes). Apple and AMD read it like memory; NVIDIA serialises divergent
  constant reads, where a storage buffer would be better.
- The visibility pass writes 12 bytes per pixel (depth, id, barycentrics)
  with two load/store round trips (phase 1, phase 2). On a tiled GPU that is
  mostly tile memory; on an immediate-mode GPU it is real bandwidth.
- Dither and cutout bins discard, which costs hidden-surface removal on
  tiled GPUs and early depth on others; about a third of rows are in a fade
  band at any time.
- Shading dispatches one 8 x 8 workgroup per tile per material: tiles with
  several materials run several partly empty workgroups.
- Timestamp queries are expensive here (about 0.4 ms per frame with 15
  timed passes); keep them off outside benchmarks.

## Next steps

1. Sun shadows through the same culling (a second row list from the sun's
   frustum, depth-only bins, cached and refreshed in parts as the game does).
2. Port the ground, rock and bark surfaces; bake what never changes (ground
   colour, masks, rock albedo) into a world-space cache so shading reads it.
3. The 2% floor is now mostly the main visibility pass (about 0.7 ms of 1.0
   in the forest). Ideas not yet tried: last frame's visible plants as
   occluders (two-phase occlusion against plants, not just terrain and
   rocks); cheaper far levels for flowers whose last level is still 19-79
   triangles at 2-4 px (protea, daisy, pincushion at seaback), if Sky agrees
   to new far geometry.
