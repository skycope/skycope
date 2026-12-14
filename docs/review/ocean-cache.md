# What would have to be 10× faster?

Experimental branch based on 3ee2b1a. Classic only, disabled by default. No production switch. This is a candidate for measurement, with a real shader implementation. No new hardware timing or visual approval yet.

## First check the denominator

[The M4 measurements](performance-pass.md#measured-on-hardware--14-december) put the forest at 8.9 ms, swimming at 9.5–12 ms, looking back at the island at 16.2–18.5 ms, and a single near-shore boat run at 22.9 ms. Hardware load varied. These measurements predate later changes including island reflections. They are reference points.

The game caps normal play at 60 FPS and deliberately paces settled scenes at 30. Compare milliseconds per unpaced frame. At 18 ms, a 10× overall result requires getting below 1.8 ms. Even making a component 10× faster saves only 90% of that component's cost. In the earlier sea-back trial removing all ocean shading saved 5.2 ms. Removing surface work alone saved 2.5 ms. If a change accelerated that entire 2.5 ms by 10×, the simplified estimate is 15.75 ms per frame, a 1.14× improvement. That could still cross the 60 Hz threshold. This experiment touches *less* than that and adds another pass. Use a paired benchmark. Do not sum overlapping GL and WebGPU timers.

## The experiment

Every active sea pixel starts from an intersection with the flat sea. The shader solves a moving surface up to three times before evaluating the full shading model. Adjacent rays often start centimetres apart. Share the first height and slope evaluation in a world-aligned texture. Update every frame from current waves. Preserve later corrections, reflection, final surface evaluation, foam and all simulation contacts.

The classic path has a spare coverage binding because land renders on another canvas. It already binds 16 sampled textures. Reuse the coverage binding instead of adding a seventeenth. The RGBA16F field is 193 × 193 (about 291 KiB), stores height, slope X/Z and validity, and uses a 12.5 cm lattice. Lower cameras populate 129 × 129 points, centred 6 m forward. Higher cameras populate 193 × 193 centred 11 m forward. The grid scrolls by whole cells. Outside it or within 2 m of land, evaluate normally. Disable the pass unless the camera is more than 3 m offshore.

Run `node scripts/hw/ocean-cache.mjs`. Inputs are synthetic camera positions using the game's coast, CPU sea geometry, wave modes and swell functions. Screen samples represent 8 × 8 pixels at 1549 × 968. Height errors use two seeds and three successive time and wind states each. Ratios count estimated first-step evaluations divided by populated grid points plus uncached evaluations. They omit texture loads, empty fragments, divergence, depth rejection, output writes and the cost of launching a pass. The CPU reference lacks the shader's exact pixel filter. The interpolation test uses float32 heights and does not measure slope error, final ray convergence, or stability in motion.

| Fixture | Centred 16 m grid | Forward grid | Forward height error p95 / worst |
|---|---:|---:|---:|
| Swim | 13.96× | 60.60× | 0.66 / 12.10 mm |
| Boat | 3.72× | 18.69× | 0.16 / 0.35 mm |
| Looking back | 8.02× | 28.09× | 0.36 / 8.49 mm |
| Beach, forced model only | 7.22× | 22.90× | 0.55 / 9.84 mm |

The high-camera case changes both placement and size. These are synthetic tests of the first step only. A 12 mm height error may become a much larger horizontal error at grazing incidence.

The second loop models 8 coastal locations × 3 pitches × 4 bearings per row using a 16-pixel sampling stride. Each table entry is a median count ratio. A ratio below one means more work. A view with no active rays scores zero if a grid is forced.

| Camera class | 1549 × 968 | 585 × 1266 |
|---|---:|---:|
| Swim | 45.12× | 23.34× |
| Boat | 15.32× | 10.43× |
| 20 m offshore | 30.93× | 23.78× |
| Near land | 1.79× | 1.33× |

33 desktop and 45 portrait beach cases lost out of 96 each. The prototype disables this whole beach class. All offshore cases reduced modelled evaluation counts, although some boat cases achieved less than 4×. The smaller grid still launches a 193² pass with early returns for unused texels.

## Real GPU test

Use a clean clone of this branch with a disposable profile. Keep the tab visible. The test drives normal game state and can affect local saves. It does not change server data.

```sh
npm ci
npm run check:shader
npm run build
node scripts/hw/cache-page.mjs
node scripts/hw/serve.mjs 5343 dist
```

Open [the generated page](http://127.0.0.1:5343/cache-test.html?perf&wavecache=1&seed=1847&weather=clear&minutes=750). It runs on the production bundle. The page holds Q0 and alternates baseline and grid in one game instance. It warms up, checks that the grid actually ran, drains the queues around each eight-frame burst and prints paired differences. Inspect `window.cacheResults` for raw pairs and eye positions. Discard runs with moving viewpoints, errors or major outside contention. This is a stationary throughput check. Repeat the actual moving boat and swim routes separately. With the existing hardware driver, run the following.

```sh
node scripts/hw/ab.mjs --route swim --qb wavecache=1 --rounds 15
node scripts/hw/ab.mjs --route boat --qb wavecache=1 --rounds 15
```

These drivers expect the same server on port 5343. In game, verify the grid pass appears in `skycope.passReport()` when offshore on supported hardware. Verify the actual route crosses the activation threshold. Run against an unmodified production build as well to price the disabled branch. Verify sky and water at both magic variants and unified too, since they share shader source.

**Decision.** Keep off master until shader validation, matching moving captures and repeated frame-time improvements. Aim for ≥0.5 ms median improvement with paired IQR below zero on two offshore routes, no worse p95 or visible loss elsewhere. Check ±2 m eye height, grid edges, direction changes, storm crests, hull cutout, animal waterlines and entering shore. If seams or missed wave roots appear, test an exact correction after a cached step or reject the idea. If it saves too little, stop here and test lower-rate far reflections on the newer reflection build.

## Handover

The independent wildlife and wisp branches were left untouched. The matrix-only control on 3ee2b1a reported wet sand unreached on three seeds. The wisp full scan reported no response on five. The matrix uses the accumulated clock and actor state of prior checks. Its callback infers effects from surface kind and files them under the cat centre. The game uses each paw and suppresses prints on exposed seabed. Isolate the starting clock and run the real footstep function with recording sinks before attributing this to reflections. The reflections merge changed shaders, land-field.js and landscape.js and did not directly edit the footstep function.

## Apple Metal measurements, 15 December 2026

**Decision — keep this experimental.** No paired median cleared the 0.5 ms gate.
Seed 1847, clear at minute 750, classic Q0, 1013 × 1179 water pixels, Apple
metal-3 in the in-app browser. Three runs, 12 alternating pairs per view
per run after warmup. Each block renders eight stepped frames and drains
both queues. Values below are savings in ms, the negative of the page's
paired delta. These measure throughput. They do not measure presented FPS,
startup hitches, or the cost relative to master, which has no grid branch.

| View | Run 1 | Run 2 | Run 3 | Faster pairs | GPU water → water + grid, run 2 | GPU repeat, run 3 |
|---|---:|---:|---:|---:|---:|---:|
| Across water | 0.30 | 0.24 | 0.43 | 28/36 | 5.57 → 5.44 | 5.31 → 5.05 |
| Island facing | 0.36 | 0.01 | 0.24 | 25/36 | 8.00 → 6.16 | 7.41 → 7.01 |
| Open water | 0.35 | 0.42 | 0.29 | 31/36 | 5.70 → 5.64 | 5.83 → 5.90 |

GPU times come from separate timestamp queries, 32 samples per variant per
view per run, in four blocks ordered off/on/on/off. The large island-facing
difference did not reproduce. The simulation advances between samples.
The page uses the lower median for even sample counts. All three runs
finished with zero reported validation errors. The open-water pass became
slightly slower in one repeat. Reusing the first ray correction leaves final
shading, reflections, foam and later corrections per pixel.

The original b652275 benchmark rendered black water and sky. The vgpu
argument parser treats the greater-than operator as a generic delimiter.
Following a comparison with another texture argument made the parser
lose that argument, so it inferred filtering for load-only RGBA32F tables.
The first rejected binding was shoreRocks. Moving the comparison to a local
restored valid layouts without requiring float32 filtering or reducing precision.
The benchmark now reports the first device error before it gets buried.

Next experiment — repeat against a separate, untouched master build. Isolate
reflection marching, final wave shading and ray intersection individually
using fixed camera paths and frozen wave time. Test a half-resolution
reflection buffer with depth rejection only if marching dominates. Keep the
silhouette, contact foam and cat wake full resolution. Reject any disocclusion
trails on fast turns. For hitching, capture cold launch and first awakening
with frame percentiles and pipeline creation times separately.
