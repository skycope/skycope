# Offshore rendering lab · 16 December

Research branch `perf/radical-16` based on `5021e53`. Keep the branch
separate from gameplay. **The best lead is replacing the static island draw
when viewed from the sea.** No evidence yet for a tenfold whole-game speedup.

## What to take

| Experiment | Measured result | Decision |
|---|---|---|
| [Occlusion index](cpu16.md) · ab7f4f7 | 110.6 → 30.95 ms across 165,023 startup queries. Exact output on seed 1847 | First candidate to isolate. Compare peak heap and time to reveal across seeds. |
| [Resident forest rows](geometry16.md) · b72c46d | 18.15M → 8.41M submitted triangles in 20 views, 4,284 → 900 nonempty draws with grouping | CPU compaction alone took 1.41–2.14 ms median before uploads. Use GPU work lists if pursuing. |
| [Multirate water](ocean16.md) · e0d8d12 | Improved one of three views | Off by default. Two slowdowns. No visual sign-off. |
| Static island removal · d266947 | Saved 11.47 ms looking inland from sea | Cost attribution only. Hides actual scenery. |
| [Depth reuse](../../../scripts/coast-reuse16.mjs) · d01e209 and e6cbb5f | 98.94% correct terrain depth on boat move, 91.47% with tree proxies | Split terrain and crowns. A single flattened cached view leaves visible holes. |

## Apple GPU trial

One short run. Seed 1847, classic Q0, clear 12:30, sea 1633 × 919,
land 1857 × 1045. Nine paired rounds per view after warmup. Rotating
order of base, far, hide. Each mode settles for three stepped frames,
then eight back-to-back frames bracketed by WebGL readback and WebGPU
queue completion. No reported WebGPU validation errors. Savings are
medians of paired differences. Negative means slower.

| View | Base ms | CPU submission ms | Far water saved ms [IQR] | Wins | Static hide saved ms [IQR] | Wins |
|---|---:|---:|---:|---:|---:|---:|
| Island from 20 m out | 29.81 | 3.58 | 2.75 [1.71, 5.77] | 8/9 | 11.47 [9.25, 16.88] | 9/9 |
| Alongshore swim | 16.01 | 1.45 | −0.75 [−1.35, 0.35] | 3/9 | −1.61 [−2.48, 0.26] | 4/9 |
| Looking to sea | 15.80 | 1.84 | −0.83 [−1.83, 0.43] | 3/9 | −0.19 [−3.73, 3.24] | 3/9 |

These are throughput costs on a busy machine. Do not convert to presented
FPS or compare absolute numbers to earlier sessions. System swapouts rose
during this window, so we stopped after one GPU run. Repeat on a quiet
machine before investing. The test used 6eab964 (ocean experiment alone on
5021e53) with the d266947 driver. Base disables the extra pass on the same
shader build. It does not measure shader overhead versus untouched master.
Hide switches off twelve ground, tree, understory and rock materials across
all distances, including shadow participation. It does not remove packing,
actors, or the sea's independent island reflection. Costs overlap.
The ocean and hide experiments were never enabled together.

```sh
npm run build
node scripts/hw/radical-page.mjs
HW_SERVE_MS=180000 node scripts/hw/serve.mjs 5396 dist
# http://127.0.0.1:5396/radical.html?perf&farwater=1&seed=1847&minutes=750&weather=clear&magic=boat
```

Use an isolated browser profile. One tab. The page drives normal gameplay
and may write local saves. Close it after Complete. Raw pairs are stored
in window.labResults for the life of the tab.

## How far can reuse go?

```sh
node --max-old-space-size=96 scripts/coast-reuse16.mjs 186
node --max-old-space-size=96 scripts/coast-reuse16.mjs 186 --trees
node --max-old-space-size=96 scripts/coast-reuse16.mjs 372 --trees
```

A CPU rasterizer renders the actual 380 × 380 ground grid, clipped at zero
height. At 1857 × 1045 it inverse-warps an older depth image using a rotation
estimate and two translation refinements. Only the scorer sees the freshly
rendered depth. A hit requires depth within 1%. Synthetic camera moves from
a fixed offshore point, with 186 extra pixels per side. The tree stress test
uses 518 real locations and heights with synthetic perforated silhouettes.
Colours, motion, lighting and actual leaves remain untested.

| Move | Ground hits / visible | With proxies | Wrong depth accepted with proxies | Sky leaks |
|---|---:|---:|---:|---:|
| Still | 581535 / 581535 | 734088 / 734088 | 0 | 0 |
| 4 cm sideways, 2 cm lift | 580068 / 582386 | 705039 / 735363 | 11658 | 1345 |
| 25 cm sideways, 7 cm lift, 2° | 583264 / 589519 | 681334 / 744900 | 11043 | 1751 |
| Same translation, 9° | 550220 / 594957 | 635546 / 742455 | 10366 | 1597 |
| 50 cm sideways, 15 cm lift, 15° | 498998 / 582106 | 556931 / 718643 | 12518 | 1220 |

Doubling the margin helped on a 9° turn (675201 hits with proxies), but
gave no additional hits on the ordinary boat move. Depth disagreement is
concentrated at edges. A flat rotation-only panorama misplaces 579599 of
582386 terrain pixels by over a pixel even in the drift trial.
