# Performance checkpoint · 14 December

Baseline 41f037b. Classic stays default. No resolution, instance or distance budget was cut in classic.

## Changes and evidence

- Both paths now fit a sphere to each packed forest level when membership changes. Include held shadow rows, growth, geometry radius and wind allowance. Refit even on count-only changes because cached rows can return. Run `node scripts/forest-cost.mjs` to audit containment and counts over 20 views of seed 1847. Draws 4075 → 3701, submitted triangles 19,568,551 → 18,698,049. Main pass only.
- Moving check on the same seed over 720 frames. 182,266 → 165,408 draws and 1,069,679,570 → 1,023,471,444 triangles. One Node run under concurrent test load measured combined packing and simulated culling median 0.785 → 0.840 ms and p95 1.904 → 2.156 ms. Fewer submissions have a CPU cost. Measure actual driver submission and GPU times before extending the technique. Check shadow edges, dense turns and long frames. Reproduce from the repo root with the commands below.
- Unified shares one CPU upload buffer across mesh batches. The previous high water estimate of 56.66 MiB per copy in the [engine study](sky-engine.md) is replaced on CPU by a power-of-two buffer for the largest dirty span. GPU allocation unchanged. Tests cover ring, animal and plant layout reuse.
- Unified now skips an ineffective shadow-only change on light devices. At a simulated 45 Hz the first actual reduction happens at 3 s instead of 11 s. This is governor time. The reduction in cloud loop ceiling is 43.7%. Classic remains unchanged. See [hosting and precomputation](sky-server.md) before buying server capacity.

```sh
git show 41f037b:src/forest.js > src/forest-baseline-temp.js
node scripts/walk-bench.mjs
rm src/forest-baseline-temp.js
```

## Release limits

The current Mac sandbox exposes no Dawn adapter. No measured frame rate or pixel equivalence claim. Run a moving classic and unified comparison on a real device. Document the p95 of render, CPU and total frame interval separately. The wake shader experiment belongs on a separate branch until all shader checks pass.

## New evidence · where to spend the next session

A repeat after the suite ended gave the same counts, CPU median 0.626 → 0.687 ms and p95 1.429 → 1.553 ms. Measure the whole frame before declaring a win. If the CPU penalty dominates, revert the forest part independently or fuse extent calculation with the existing pack loop.

Run `node scripts/forest-grid.mjs 1847` with dev servers stopped. The script generates temporary copies, changes only the default batch width, checks sphere containment, and removes the copies. Same 20 fixed camera views. These are total main-pass submissions for the measured forest batches.

| Width m | Draws | Triangles |
|---:|---:|---:|
| 10 | 6,380 | 16,384,084 |
| 15 | 4,626 | 17,427,435 |
| **20 current** | **3,701** | **18,698,049** |
| 25 | 3,350 | 19,304,022 |
| 30 | 3,074 | 20,175,335 |
| 40 | 2,667 | 22,638,507 |

Halving width saves 12.4% of triangles while adding 72.4% more calls. Doubling width cuts calls by 27.9% and adds 21.1% triangles. Keep 20 for now. A better trial is to separate visibility granularity from draw granularity.

### Ranked experiments · hypotheses, unshipped

1. **Compact by species, cull by patch.** In unified, build a persistent instance table per geometry and material with 10 m spatial bins. Compute a conservative visible index list and indirect count per species. Preserve source order for any transparent draws. Use separate camera and shadow lists and keep the frozen shadow eye. Aim for the triangle total of the first row and fewer calls than the last. First try CPU compaction for one expensive species to measure the upper bound. Abandon if upload, indexing or wind expansion cancels the win.
2. **Hide the far side of the island.** Precompute conservative angular terrain horizons per coarse viewpoint cell at generation. Try a cheaper prototype using an opaque terrain depth pyramid. Reject only fully occluded inflated bounds. Do not use leaves or waves as occluders. Bypass on teleports and camera cuts. Test summit, sea and forest. Count lost visible pixels against a reference ID pass. Any false rejection disqualifies the method.
3. **Shade the ocean selectively.** In unified classify 8×8 tiles from mesh coverage, depth range, shoreline distance and wake bounds. Fully opaque tiles skip ocean. Calm interior water can evaluate expensive reflection terms on a coarser grid. Keep silhouettes, glitter, near shore and wakes at full rate. Reconstruct only low-frequency terms. Sweep the camera diagonally across the visible seam and discard the trial if tile borders or wake latency appear.
4. **Reuse yesterday's light within a frame sequence.** Cache distant cloud radiance in sky directions. Reproject by wind and camera rotation, update tiles by estimated error. Reset on lightning, weather changes and magical pulses. Compare with a frozen reference sequence. Reject ghost sun discs, delayed weather response or worse p99 on invalidation.
5. **Decouple animation from display.** Update distant wildlife decisions at 5–10 Hz, interpolate presentation every frame, keep nearby locomotion and contact at simulation cadence. Stagger by stable animal ID. Force immediate promotion for the boat corridor and camera. Check seed 889 and 755 collision replays. Reject any timing change to player interactions.
6. **Compile reusable assets before deploy.** Trial only the penguin from [the hosting experiment](sky-server.md). Generate a versioned binary at build time, fetch during the veil and retain procedural fallback. Compare first controllable frame, bytes and time to first correct animal on throttled cold starts. Cut the experiment if the existing worker already hides this work.
7. **Measure before replacing the engine.** Instrument unified colour and shadow passes separately with a delayed timestamp readback ring. Track missing samples independently of zero. Use the same frozen scene to isolate CPU encoding, GPU vertex, fill and texture pressure. Then pick the matching [engine trial](sky-engine.md). Never synchronously await GPU completion in the render loop.

### Ready-to-run branch

`perf/wake-bounds-14` at `9ac5510` builds on `eae6945`. Run `WAKE_COST=1 node --test tests/wake-perf.test.js tests/coastal.test.js`. Seven boxes cost 112 bytes per active upload. The steady-swim model evaluated 132,188 of 479,976 and 157,212 of 797,580 segment visits at 0.5 and 0.78 m/s. Shader branch divergence and the added lookups remain unmeasured. 414 data tests including the optional launch sweep and this experiment passed. Vite built with and without it. The strict shader check failed to acquire a Dawn device before validating sky-table. Validate all six entries on hardware, compare water GPU time, and film turns, standing water, enter/exit and aging trails before merging.

### New diagnostic · get numbers from a real GPU

Open `/?renderer=unified&perf&seed=1847&weather=clear&minutes=750` in a browser exposing WebGPU timestamp queries. Once the game is moving, hold each shot for 20 seconds. In DevTools run the following after each shot.

```js
console.table(window.skycope.passReport())
console.log(window.skycope.landscape.native.timings)
```

The first table groups independently sampled passes by renderer stage with sample count, median, p95 and worst duration in ms. Surface includes spray and the archipelago. Sun and cat shadows count only scheduled passes. The second result contains the raw island history, skipped busy reads and failed reads. A null timer or empty table is unavailable data. Existing classic GL timing stays separate.

The island sampler attempts every fourth render and drops a sample if the previous readback is still outstanding. Periodic refreshes can alias with this cadence. Compare multiple moving runs. Each history holds 240 results and spans different time windows. Do not add the percentiles. High busy counts bias sampling towards cheaper frames. Use a frame interval trace alongside this report. No timestamps feed back into unified quality selection from this diagnostic. The ordinary path creates no new query resources. Hardware verification is outstanding.
