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

---

# Measured on hardware · 14 December

Everything below was timed on a real GPU. It replaces the counts and models above wherever they disagree.

**Conditions.** Apple M4, 16 GB, Metal 3 adapter, headless Chrome 158 with `--enable-unsafe-webgpu`, 1440×900 at DPR 2, seed 1847, production builds. `timestamp-query` and the GL timer extension are both available. Other agents were rendering on the same machine: load average ran 8 to 50, and each result notes its own. Headless Chrome has no display link (`CVDisplayLinkCreateWithCGDisplay failed`), so animation callbacks come from a 60 Hz timer. Intervals here are callback cadence, never presented frames.

**How to read the numbers.** Absolute milliseconds move by 1 to 3 ms with outside load. The reliable figures are paired differences: two tabs in one Chrome (or one tab with a switch), alternating every round, each round stepping 8 frames back to back with the GPU drained, median of the per-round differences with its interquartile range. "Whole frame" always means that unthrottled figure.

**Do not sum pass timers.** The WebGL land layer and the WebGPU passes overlap on this GPU, and a GPU that is not pressed clocks down under vsync. The water timer read 13 to 17 ms in a view where removing all ocean shading saved 5.2 ms of an 18 ms frame. Timers are fine for spotting which pass moved; whole-frame differences say how much.

## Tools

```sh
node scripts/hw/build-ref.mjs <ref|WORK> <name> <buildsDir>     # production build under /<name>/
node scripts/hw/serve.mjs 5343 dist <buildsDir>                 # one origin, several builds
node scripts/hw/startup.mjs --runs 3 [--trace]                  # cold and warm, gaps attributed
node scripts/hw/budget.mjs --path /work/ --pin 0 --split        # per-scene budget, land split
node scripts/hw/ab.mjs --a /pre/ --b /cull/ --route forest      # interleaved two-tab A/B
node scripts/hw/toggle.mjs --view swim --name x --off '…' --on '…'   # one tab, one switch
node scripts/hw/cpu.mjs --path /prof/                           # main-thread split (unminified build)
node scripts/hw/governor-replay.mjs <budget json> <old quality.js>
```

Drivers launch one Chrome, kill it by PID, exit when their parent exits and after `HW_MAX_MS` (7 minutes).

## The governor was cutting quality with every frame on time · fixed

At Q0 a 1440×900 @2× visitor gets land at 1762×1101 (61% of native per axis), sea at 1549×968 (54%) and sky at 849×530 (29%). With the governor live, classic walked from Q0 to Q6 of 7 in about 70 s of the route while intervals stayed at p50 16.7 / p95 17.4 ms in five of six scenes and nothing exceeded 27 ms. Q6 means sea at 0.68 linear, sky at 0.75, 32 cloud steps and vegetation distance at 0.72. The governor shed whenever the mesh timer plus the pass timers exceeded 90% of the frame, and those timers summed to 15 to 21 ms in scenes whose whole frame cost 8 to 13 ms.

`src/quality.js` now sheds on a GPU-timer overload only when at least 10% of recent frames also arrived more than 25% late, and restores at 75% of the frame while delivery is clean. Idle pacing neither sheds nor restores. Replay of inputs recorded at Q0 through both versions (`governor-replay.mjs`, load 11 to 19):

| Scene | Interval p50 / p95 ms | Timer cost p50 ms | Old | New |
|---|---|---:|---|---|
| Shore | 16.7 / 17.5 | 15.6 | sheds at 3.0 s | holds Q0 |
| Boat | 16.7 / 17.4 | 20.9 | sheds at 3.0 s | holds Q0 |
| Forest (machine loaded, 54 frames over 33 ms) | 20.7 / 35.3 | 29.2 | sheds at 1.0 s | sheds at 1.3 s |
| Storm | 17.1 / 26.1 | 27.4 | sheds at 1.0 s | sheds at 1.2 s |
| Swim | 16.8 / 25.7 | 26.6 | sheds at 1.0 s | sheds at 1.5 s |

A live before/after of the whole route could not be separated from outside load (other agents pushed real frames late in both). The 13 December interval limiter and "missed frames" path behave as written on the 60 Hz timer: on-time scenes sit at 16.7 / 16.9 to 17.5 ms, and releasing the keys drops to 33.4 ms after six seconds. A real display was not available.

## Frame budget · classic, Q0 pinned

Load 12 to 16. Shore and swim are given as ranges over two runs.

| Scene | Interval p50 / p95 ms | CPU p50 ms | Whole frame ms | Triangles / draws |
|---|---|---:|---:|---|
| Forest run, noon | 16.7 / 16.9 | 3.3 | 8.9 | 1.13 M / 181 |
| Shore run, noon | 17.0 / 21.9 | 2.8 | 8.2 to 14.9 | 0.47 M / 133 |
| Forest run, storm | 17.4 / 22.5 | 4.0 | 14.5 | 1.27 M / 206 |
| Swimming, noon | 16.7 / 17.3 | 1.5 | 9.5 to 12.0 | 0.18 M / 30 |
| Open sea 20 m off, looking back, 17:30 | 28.5 / 36.8 | 4.1 | 16.2 to 18.5 | 0.73 M / 290 |
| Boat near shore, noon (one run) | 16.7 / 18.0 | 4.5 | 22.9 | 1.04 M / 346 |

Land layer in the forest, as whole-frame ms saved by hiding each part: ground 1.8 · 2× MSAA 1.9 · trees 0.9 · understory 0.5 · actors 0.2 · rocks about 0 · halving land pixels 1.5. One sun-shadow refresh costs 4 to 5 ms in total across its slices, about four times per 8 s of running.

Main thread while running (V8 sampling profiler, unminified build, load 40, so about a third high): forest 4.75 ms per frame, of which vegetation packing 0.94 (`packChunk` 0.82), draw submission 1.02, native GL encoding 0.84, traversal and matrices 0.48, simulation 0.10, garbage collection 0.04. Shore 4.75, swim 3.14.

Ocean shader, from temporary cut points in `ocean.wgsl` (not committed), whole-frame paired differences:

| | Sea, looking back (18 ms frame) | Swimming (9.5 ms frame) | Forest (13.8 ms frame) |
|---|---:|---:|---:|
| All ocean shading after ray setup | 5.2 | 5.3 | 1.0 (IQR 0.1 to 1.2) |
| Surface: displacement iterations and wave lookups | 2.5 | 0.8 | |
| Contact terms: rocks, cat, boat | 0.2 | with reflection | |
| Reflection: sky, far islands, land trace, rocks | 1.6 (land trace alone 1.2, IQR 0.65 to 1.8) | 3.6 | |
| Transmission, foam, lighting | 0.95 | 0.84 | |

The ocean is about 5 ms wherever the sea fills the view and has no single dominant branch. It scales with pixels: Q0 to Q4 saves 4.2 ms swimming and 6.5 ms looking back. The view back at the island from the sea is the worst measured and does miss frames at Q0; its other 11 to 13 ms is the land layer seen across the water plus CPU.

## Startup · classic

26 cold starts (fresh profile) and 7 warm, production build. Reveal came 2.6 s after navigation when the machine was quiet.

- No interval over 33 ms between 100 ms and 3 s after reveal in any run. The frame-31 fix holds.
- Two cold runs (load above 17) had one stall each, 120 and 322 ms, 3.3 and 4.9 s after reveal. Main-thread CPU in those frames was 2 to 6 ms. The trace put the time in the GPU process inside a WebGL command-buffer flush, in the window where the 34 deferred programs link one per 50 ms. Neither recurred in 22 further cold runs, 14 of them traced.
- Two cold runs had a 55 to 73 ms frame at the reveal itself, also in the GPU process.
- Warm starts: none over 32 ms.

Rejected: finishing every program before reveal (`warm=all`, not committed) removed the deferred links and added 5 to 6 s of veil. Keeping the warm-up running through the veil compiled 4 more programs before reveal and changed nothing measurable.

## Unified · why it was slow, and the gate

`passReport()` returns data on hardware: 120 island samples per 8 s, 0 failed, at most 2 skipped as busy. The sun pass was caught once in five scenes, as the sampling note above predicts.

Classic against unified, same build, Q0, cameras settled live before every round:

| Route | Unified grid | Whole frame, unified − classic ms (IQR) | Rounds unified faster |
|---|---|---:|---|
| Forest | land 1762×1101, 4× | −1.9 (−3.6 to −0.6) | 9/10 |
| Shore | land, 4× | −2.95 (−6.0 to −1.3) | 8/10 |
| Storm forest | land, 4× | −1.6 (−1.8 to −1.2) | 10/10 |
| Sea, looking back | land, 4× | +0.26 (−1.2 to +1.3) | 5/10 |
| Swimming | land, 4× (29% more ocean pixels) | +1.96 (+0.3 to +3.1) | 2/10 |
| Swimming | default 1549×968 (equal sea pixels) | −2.0 (−2.9 to +0.5) | 7/10 |
| Forest, 4× → 1× samples (`msaa=1`) | land | −0.7 (−1.2 to −0.1) | 8/10 |
| Shore, 4× → 1× samples | land | −0.85 (−1.7 to −0.5) | 8/10 |

The rollout commit `a1ef5fa` itself, unified against its own classic: forest −2.4, storm −3.4, swimming +2.85 ms at 17.5 ms whole frame. So on an M4 the rolled-out unified was over a 60 Hz frame at sea, and the measured reason is the ocean running at land resolution. 4× MSAA across the float targets costs under 1 ms here, but Apple's GPU resolves in-tile; it may cost far more on other hardware and that could not be measured. WebGPU offers 1 or 4 samples only, so there is no 2× to try. The light-budget pixel parity was not touched: no phone to measure.

Gate result: on speed unified passes on this machine at equal land pixels everywhere but swimming, where it needs the sea grid. On "no visible loss" it fails today. In matched stills rocks lose their surface relief and gain orange seams, sand is greener with different wet bands, the wreck timber is grey, and the boat lantern's glow is absent.

## What was shipped, kept and rejected

- **Shipped:** the governor change above. `?renderer=unified&msaa=1` and `&grid=land` switches for the gate.
- **Kept, not reverted:** forest sphere culling (`eae6945`). Against `41f037b`: triangles −13%, draws −18% in the forest, CPU −0.13 to −0.17 ms per frame (IQR entirely negative), whole frame −0.1, +0.02 and +0.3 ms on three runs with every IQR spanning zero. It did not improve the whole frame, and it did not cost the CPU that was feared.
- **Not merged:** `perf/wake-bounds-14`. All six shaders validate on Dawn here and its 9 tests pass. Two swimming A/Bs: −0.21 ms (IQR −0.5 to −0.01, 12 of 16 rounds) and −0.05 ms (IQR −0.44 to +0.28, 9 of 14). Not measurably faster on this GPU, so the merge condition fails; no image comparison was made. The modelled 72 to 80% fewer segment visits is worth at most 0.2 ms here.
- **Measured for the coast lane:** rock-grid lists (`931cd95`) cost +0.64 ms in dense shallows (IQR +0.40 to +1.50), unresolved elsewhere. Shore textures upload once on both commits.

## Verdict on every proposed idea

MEASURED is an A/B on this GPU. BOUNDED is a ceiling taken from the budget above.

| Idea | Path | Verdict | Fund |
|---|---|---|---|
| Sphere culling per packed level (shipped) | both | MEASURED: frame neutral, CPU −0.15 ms | keep |
| Shared CPU staging buffer (shipped) | unified | Memory only, no frame time to measure; unified CPU is already about 1 ms under classic | keep |
| Forest batch width table | both | BOUNDED: trees and understory are 1.4 ms and draw submission 1.0 ms, so ±12% triangles for ±28% calls moves about 0.2 ms | no |
| 1 · Compact by species, cull by patch, indirect draws | unified | BOUNDED at about 0.3 ms GPU plus under 1 ms CPU | no |
| 2 · Terrain-horizon occlusion | both | BOUNDED: hidden ocean 1.0 ms in the forest; hidden plants a share of 1.6 ms | no |
| 3 · Selective ocean shading by tile | unified | BOUNDED at about 2.3 ms in sea views (5.2 ms ocean, 60% eligible, three quarters of the pixels dropped) | yes, with render-cost 2 |
| 4 · Cloud radiance reuse | both | BOUNDED at 0.6 ms: 44 → 32 steps did not resolve from zero | no |
| 5 · Distant wildlife at 5 to 10 Hz | both | BOUNDED at 0.1 ms: all simulation is 0.10 ms per frame | no |
| 6 · Prebuilt assets fetched during the veil | both | BOUNDED: reveal is 2.6 s and the 169 ms build runs in a worker; no stall traced to it | no |
| 7 · Timestamp instrumentation | unified | MEASURED: works; never sum or feed the governor from it | done |
| render-cost 1 · Steps that buy nothing; mesh pass invisible to the governor | both | MEASURED: the light no-op step is already gone; the real fault was shedding on timers, fixed | done |
| render-cost 2 · Half-resolution far water, full-resolution coast | both | BOUNDED at about 2.3 ms in sea views | yes |
| render-cost 3 · Unified at 1× with analytic coverage | unified | MEASURED: 0.7 to 0.85 ms on Apple GPU | no on Apple; measure elsewhere |
| render-cost 3 · Half-resolution contact shading | unified | Not isolated. Unified's water is no dearer per pixel than classic's (tie at 29% more pixels), so the ceiling is small | no |
| render-cost 1 · Second frozen sun shadow map | both | BOUNDED: a refresh is 4 to 5 ms spread over slices in classic, 1.9 ms in one frame in unified (one sample); p99 only | no |
| sky-engine · Geometric growth of instance buffers | unified | Memory only; no frame time | no |
| sky-engine · Rust/WASM kernel | both | REJECTED: its own trigger is a 3 ms p95 kernel; the largest is `packChunk` at 0.82 ms | no |
| sky-engine · Engine swap, worker rendering | both | REJECTED: CPU is 3 to 5 ms of the frame and unified already beats classic on it | no |
| sky-server · Build-time baking, server rendering | both | REJECTED: see idea 6; nothing in the frame loop is server work | no |
| coast-lab · Wake tile masks | both | MEASURED: −0.21 and −0.05 ms swimming, inside noise | no |
| world-quality · Static instance buffer caching, capped uploads | both | BOUNDED at 0.1 to 0.3 ms (`bufferSubData` 0.11 ms) | no |
| world-quality · Group draws by material and cell | both | BOUNDED at 1 ms CPU | no |
| 13 Dec · Frame limiter and interval governor | both | MEASURED on a 60 Hz timer only; no real display | check on a display |

## What the budget can buy

Freed now: no rendering milliseconds. The governor change gives back what was being thrown away: on this machine sea pixels return from 46% to 100% of the Q0 grid, sky from 56%, cloud steps from 32 to 44 and vegetation distance from 0.72 to 1.

Headroom at Q0 against 16.7 ms: about 7.8 ms in the forest, 5 to 7 swimming, 2 in a storm, none looking back at the island from the sea.

Available next: about 2.3 ms in sea views from far water at lower resolution; 1.6 to 3.0 ms on land from unified once its materials match.

What that buys on land: halving land pixels saves 1.5 ms in the forest, so native-resolution land (2.67× the pixels) would cost roughly 5 to 7 ms. That fits the forest's headroom alone and nothing at sea. A third more land pixels costs about 1 ms and fits everywhere except the sea-back view.

**The one thing to fund:** far-water radiance at half linear resolution with the coastline, wake and glitter at full rate. It is the only idea whose ceiling (about 2.3 ms) lands where frames are actually missed.

## Stationary light arc · 15 December 2026

The idle check looked at the cat and input. It reduced the target to 30
while a timed light or camera sequence was moving. Keep the active target
during a ceremony, a non-frozen waking or a wisp fall, rise or dive. Normal
hovering can still idle. The quality budget can still impose a lower cap.
This may draw more power for up to 16 seconds per waking.

Run the commands in [pulse-page.mjs](../../scripts/hw/pulse-page.mjs) on
each build. The test sets clear night, seed 1847 and Q0, places the cat by
the wreck, waits for idle and plays the tideglow wave twice. It uses the
real light effect without the quest's camera choreography. These are render
callback intervals, not display presentation timestamps. Background browser
on Apple Metal, sky canvas 1633 × 919. No validation errors. Six seconds
per trial. One matched run per build, candidate first.

| Build | Wave | Target | Frames | Median interval | p95 | Worst |
|---|---|---:|---:|---:|---:|---:|
| f405db0 | first | 30 | 180 | 33.3 ms | 36.2 ms | 42.0 ms |
| f405db0 | repeat | 30 | 180 | 33.8 ms | 48.8 ms | 56.3 ms |
| motion-aware idle | first | 60 | 360 | 16.7 ms | 17.2 ms | 23.7 ms |
| motion-aware idle | repeat | 60 | 341 | 16.7 ms | 27.1 ms | 36.5 ms |

The second fixed run still had 35 gaps over 25 ms. Next, replay the full
quest with camera input and adaptive quality. Correlate long intervals with
water, shadows and program linking, including the first transition after
loading. Do not attribute all stutters to the idle check. The experimental
wave grid is absent from both builds. Its measurements live on the
[lab branch](https://github.com/skycope/skycope/blob/3a636c7/docs/review/ocean-cache.md).
