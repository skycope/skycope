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

### Try to break it before spending VRAM

Run the tree test again with `--layers`. This keeps an independent depth
image for the perforated canopy and for terrain. Inverse lookup estimates
both depths and takes the closer valid one. Forward projection scatters
each old sample into its new nearest pixel, taking minimum depth. Both
algorithms operate without access to the current ground truth.

| Boat move, 744900 visible pixels | Depth within 1% | Holes | Wrong accepted | Leaks onto sky |
|---|---:|---:|---:|---:|
| One layer, inverse | 681334 | 52523 | 11043 | 1751 |
| Two layers, inverse | 675748 | 47859 | 21293 | 1756 |
| One layer, forward | 697718 | 37980 | 9202 | 3094 |
| Two layers, forward | 700801 | 31318 | 12781 | 3105 |

Discard a blind two-layer warp. Forward improves from 93.67% to 94.08%
on this move while leaking more wrong depths. Another full 2229 × 1045
RGBA8 + depth32 image costs 17.77 MiB before transient buffers. A perfect
detector marking 16 × 16 tiles affected by any inverse error would mark
1322 of 7722 tiles, including 1751 background leaks. The detector in
the script is an oracle, unavailable to the game.

## Next architecture to build

**Keep visibility current and reuse expensive shading.** Draw a cheap
depth and surface-ID pass every frame. Rasterize coarse opaque terrain and
GPU-compacted foliage, retaining alpha-tested leaf silhouettes. Reconstruct
a current world point from depth. Project it into the last shaded capture.
Reject outside the guard band or at depth, normal or ID discontinuities.
Recompute rejected samples. Cache diffuse irradiance and material
response, leaving camera-dependent glitter, fog, specular, actors, the
wisp, lamp and wave effects at display rate. Refresh in staggered tiles
on sudden weather changes. Budget the full refresh frame separately.

The lab's shadeMiss count uses **fresh** depth. It conservatively requires
all four neighbouring previous depths within 1% even when a tap has tiny
weight. In the single-layer tree case 661236 / 744900 (88.77%) pass for
the boat move, 616229 / 742455 (83.00%) for the turn. Two layers only
increase boat eligibility to 90.24%. These are depth candidates. Surface
ID, wind, lighting and material rejections will reduce useful hits.
Even the control rejects edges because of the strict four-tap rule.

1. First replace the static layer's fragment work with flat colour,
   preserving all draws, alpha masks, depth and sample count. Then time
   a depth-only version. Repeat inland, at sea and through the storm.
   If the flat-colour difference is under 2 ms, go after geometry first.
2. If geometry dominates, replace distant forest chunks with **world-space
   cutouts carrying depth and normals**, generated per seed. Select two
   neighbouring view sectors with stable coverage. Keep trunks as coarse
   geometry. Test clipping, low sun, wind and stereo-like parallax during
   fast strafes. Cap resident sectors and release them on scene changes.
3. If shading dominates, implement the single-layer cache above. At 15 Hz
   refresh and 60 Hz presentation, even perfect elimination of 75% of
   the 11.47 ms ablation yields only 8.60 ms before overhead. For the
   shading cache multiply that ceiling by the actual shading share and
   the valid hit rate. Never add separate ablation numbers as savings.
4. Require a net 2 ms paired win with p95 no worse, no new visible holes
   on the nine-degree turn, and less than 24 MiB additional persistent
   GPU storage. Only then spend the measured margin on finer wakes or
   contact lighting. Keep at least 2 ms of headroom on the slow route.

Background reading: [Layered Depth Images](https://www.microsoft.com/en-us/research/publication/layered-depth-images/)
and [Automated Reprojection-Based Pixel Shader Optimization](https://www.microsoft.com/en-us/research/publication/automated-reprojection-based-pixel-shader-optimization/).
