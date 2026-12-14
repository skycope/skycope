# Where the GPU budget goes

Source review of `2a17cd7` · 14 December 2026 · [reproduce the model](../../scripts/render-cost.mjs)

**First fix the control loop.** Unified loses sharpness on land as it sheds ocean work. Its first quality reduction on light devices does no useful work. The profiler cannot currently tell us what the unified mesh pass costs. These are independently testable properties of the code. A real GPU capture is still needed to rank milliseconds saved.

## Reproduction and measurements

Run `node scripts/render-cost.mjs` from the repository root. Add `--json` for exact sizes, pixels, bytes and hypothetical deltas. This runs the actual `baseSettings`, `qualityLadder` and `renderSizes` functions at 60 Hz. Classic is the default in `src/main.js`. Select the other path with `?renderer=unified`. The light budget activates for a coarse pointer, four or fewer hardware threads, or a short screen dimension under 700 CSS pixels.

| CSS viewport / DPR | Path | Land at base → floor | Output MP at base → floor | Mesh attachments MiB at base → floor |
|---|---|---|---:|---:|
| 1920×1080 / 1 | classic | 1857×1045 → same | 1.501 → 0.694 | 59.2 → 59.2 |
| 1920×1080 / 1 | unified | 1633×919 → 1347×757 | 1.501 → 1.020 | 108.8 → 73.9 |
| 1440×900 / 2 | classic | 1762×1101 → same | 1.499 → 0.693 | 29.6 → 29.6 |
| 1440×900 / 2 | unified | 1549×968 → 1277×798 | 1.499 → 1.019 | 108.7 → 73.9 |
| 390×844 / 3 light | classic | 585×1266 → same | 0.515 → 0.238 | 0 → 0 |
| 390×844 / 3 light | unified | 548×1186 → 452×978 | 0.650 → 0.442 | 9.9 → 6.7 |

Floor means the last ladder entry. The pixel reduction completes before the subsequent vegetation and frame pacing steps. Compare at equal pacing when measuring frame time. These are full output grids. Ocean shading exits early for some pixels and classic can shade water behind land. The numbers cannot predict shading time.

- **Mesh** counts explicit offscreen render attachments only. Classic allocates RGBA8 and depth24/stencil8 multisampled renderbuffers at 8 bytes per requested sample, constrained by GL support. Light classic draws straight to its canvas, hence zero here. Unified allocates RGBA16F radiance and distance, RGBA8 coverage and effects, and depth32float. Four samples plus two resolved colors cost 76 bytes/pixel. Light uses one sample and 16 bytes/pixel. Discarded stores already exist. Allocation size, physical residency and external memory traffic can differ substantially.
- **Shared targets** add 19.3 MiB at 1080p base for four sky RGBA16F planes, one quarter-area cloud layer, the 256×128 scattering table, four 128² wave planes and two 512² foam planes. Cloud march ceilings fall from 4.96 to 2.03 million iterations per frame. Clear weather or rays below the cloud horizon can skip the march.
- **Unified shadows** add 16.6 MiB desktop or 4.1 MiB light for the sun and cat depth maps. Excluded from all comparisons are classic shadow maps, browser canvases, driver overhead, geometry, material assets, noise, staging, history during reallocation and readback. Do not use these subtotals as device memory totals.
- **Photo** at 1080p base changes unified mesh attachments from 108.8 to 260.9 MiB and shared targets to 34.0 MiB. `capturePhoto` requests four jitter phases. Textures can be reused between those phases. Record latency and resource churn over repeated captures, including restoration of the live frame.

## First experiments, in implementation order

### 1 · Make each quality step buy something

`src/landscape.js` creates the mesh profiler only for the GL renderer. Its native return bypasses `profiler.render`. `src/main.js` times six WebGPU passes, sums results, then uses interval feedback when mesh timing is null. Native world submissions are therefore invisible to the pass total. The first 2.5 seconds after reveal also bypass adaptation. A warm reload can conceal a real cold hitch.

Record separate GPU timestamp spans for sun refresh, cat depth and opaque world including spray in `src/gpu-world.js`, alongside the existing six pass values. Use a ring of async readbacks keyed to frame ID. Retain submission CPU time, present intervals and optional-pass flags. Discard stale samples after resolution changes. Never block rendering waiting for a query. Until timings correlate, run new decisions in observation mode. Keep interval fallback on unsupported devices.

At light Q0 → Q1 only `shadowSlices` changes, 4 → 8. The native renderer consumes `shadows.pending` and redraws the whole sun map. Only classic reads the slice count. Remove unsupported steps when constructing the native ladder, deduplicate by effective settings, and test that light Q1 reduces sky size. Preserve classic ordering and per-refresh pacing. If whole-map frames dominate p99, trial a second sun map with a frozen caster set and light transform, swapping only on completion. This costs another 16 MiB desktop or 4 MiB light. Test moving shadows, camera jumps and rapid sun changes before accepting that trade.

### 2 · Keep the cat and shoreline sharp under load

At phone base the unified output has 26% more pixels than classic. At floor the gap rises to 86%. The unified fit uses land DPR and the sea pixel cap, bypassing the light sea DPR cap. Its linear scale uses the square root of seaScale. Switching the whole world to classic sea dimensions would sacrifice even more land detail.

Prototype a full-resolution world with a separately scaled **far-water radiance** target. Keep full-resolution visibility, contact, wake, sky disc and tone mapping. Classify open water conservatively using resolved coverage, surface height, shore distance, wake extent and projected footprint. Dilate the exclusion mask around silhouettes and wave crests. Compute expensive distant radiance at half linear resolution, reconstruct using depth and coverage, and fall back to the original shader in uncertain tiles. Crossfade in linear light with a shared wave phase. Preserve derivatives in uniform control flow. Start with no temporal history.

For a 1.501 MP output, 60% eligible area and half linear resolution, the ideal reduction is about 675k expensive evaluations per frame before overlap, classification and reconstruction. A half-size RGBA16F buffer adds about 2.9 MiB. This estimate assumes uniform cost per eligible pixel. In reality `src/shaders/ocean.wgsl` already skips displacement iterations on grazing rays and exits over high surfaces, so first count time spent in the far branch. Reject if composite overhead eats the gain or the horizon shimmers. Use original rendering for photo mode.

### 3 · Spend memory only where it changes silhouettes

Test a startup-only unified 1× variant at equal resolution. The 1080p arithmetic saving is 85.9 MiB for the mesh. This is an upper bound before replacement antialiasing buffers. `lod_mask` in `src/gpu-world-shader.js` distributes fades across four samples. A bare toggle risks sparkling leaves, harsh cutouts and unstable waterlines. Keep 4× as control. Compare 1× with analytic foliage coverage and edge-aware AA, then try temporal accumulation only with motion vectors, depth rejection, reactive masks for particles and water, and resets on cuts and resizes. Do not add history if it ghosts the tail or boat.

Separate test for contact shading in `src/shaders/water.wgsl` — 8 neighboring world taps inside 4 m, 4 further out to 10 m, gated by height and coverage. Try a half-resolution occlusion estimate with a depth-aware resolve only if close forest frames show a cost. Inspect paws, hull edges and wet rocks at full size. Preserve the mask channels used for spray and ember color.

## Acceptance record for the next run

1. Log commit, adapter, backend, CSS size, DPR, effective target sizes, quality, wind, time, seed and input trace. Run classic and unified separately. Keep camera path, phase and frame cap fixed for A/B. Repeat under the live governor afterward.
2. Alternate baseline and candidate over five cold and five warm runs per device. Capture reveal through first movement, forest turn, shore traverse, open water, boat launch, first pulse, repeat pulse and three photos. Pair pass timings with p50/p95/p99 frame intervals, worst frame, counts over 33 and 50 ms, shadow requests, shader compilation and resize events.
3. Proposed gate for added rendering complexity — at least 1 ms lower median paired p95 at 60 Hz in the targeted scene, no reproducible regression elsewhere and no extra visible seams, popping, trailing, washed-out shadows or softened cat outlines. For memory-only changes require a measured peak reduction on a constrained device and unchanged pacing. Keep a switch to revert each experiment independently.
