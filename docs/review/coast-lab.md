# The disappearing boulder

**First experiment to ship behind a debug switch** — give every shore grid cell a complete list of influences. A rock can lose its entire reflection weight in a single step across a cell boundary. This is a strong lead for the staircase in the shallow-water screenshot. It does not establish which pixels the player saw, or explain seams in deep water.

## Reproduce

Run `node scripts/coast-lab.mjs`. The first six rows use the real forest placement sequence, shore buffers and the shader's radial fade translated to JS. Each seed samples 33,217 points at 20 cm spacing along the internal edges of 2 m cells, from 1.5 m inland to 14 m offshore. At each point compare the two cells' lists at identical world coordinates. Count a point once if any disappearing rock still carries positive trace weight, and independently if any changed waterline lies within 38 cm, the contact detail band in `ocean.wgsl`.

| Seed | Cells with all 8 slots used | Changed trace support | Changed near contact | First full-weight discontinuity (x, z) |
|---|---:|---:|---:|---|
| 1847 | 191 | 845 | 14 | 54, 18.1 |
| 1 | 364 | 1,531 | 16 | −14, 52.1 |
| 42 | 209 | 948 | 12 | 52, 18.1 |
| 73 | 227 | 1,365 | 46 | −16, 57.7 |
| 2026 | 283 | 1,357 | 28 | 82, 36.1 |
| 8675309 | 347 | 1,640 | 28 | −10.5, 70 |

The fade describes eligibility. A real sun, reflection or refraction ray still has to hit the rock, and another surface may hide that pixel. A full cell can fit exactly eight. The sample includes points under geometry. No image or GPU timing was captured.

### What to change and how to falsify it

1. In `src/rocks.js`, `shoreRockData` sorts by nearest cell distance minus reach, then truncates to eight. In `src/shaders/rocks.wgsl`, `rock_traces` assumes the rock stays listed until its radial fade ends. A ninth competitor can invalidate that assumption. Expose an overlay showing cell edges, candidate IDs, shadow, mirrored and submerged cover separately. Orbit seed 1847 at the reported coordinates at low sun. Freeze time and compare normal rendering against all selected rocks with distance rejection in a small scissor region.
2. Try a compact offset/count table with contiguous rock IDs in the existing integer texture, retaining a cheap empty-cell check. Sort by stable ID for tie handling. Include the union of trace reach and displaced waterline centre plus maximum radius plus 3.2 m. Fade the final ring, shelter and foam terms smoothly to zero before their support ends. Cover `rock_hides`, `rock_sea` and `rock_traces` together. Review the 160-rock selection cap separately if seeds hit it.
3. Require zero positive-weight losses on this sweep, no camera-visible grid lines during a moving tide, and no regression in water GPU p95 on the same replay. If a seam survives with all candidates present, isolate background early returns, mesh coverage and depth first. For open ocean cross the angular wrap, 14 m shore cutoff and reflected land fade with foam and reflection switched off independently. The grid hypothesis only applies near rocks.

## Buy back work for interaction

The same script drives `createWake` for 12 seconds at 60 Hz along +z with 7.5 cm body radius, constant full immersion and strength one. It samples the packed cat disk every 5 cm. In `src/shaders/wake.wgsl` every point in that disk visits every trail segment. Compare a conservative tile test enclosing the older endpoint's three-width foam envelope along each segment plus ripple extent and half a tile diagonal.

| Speed | Points × segments | 0.5 m tile visits | 1 m tile visits |
|---|---:|---:|---:|
| 0.50 m/s | 19,999 × 24 | 100,897 (−79%) | 138,104 (−71%) |
| 0.78 m/s | 28,485 × 28 | 123,614 (−85%) | 174,540 (−78%) |

These are uniform world-area loop counts. Perspective, occlusion, shader divergence and buffer cost could erase the gains. Test a 32-bit mask per tile for the 28 trail entries. Fetch the preceding endpoint directly for each selected segment to prevent bridging skipped points. Keep dense evaluation as a reference. Compare stroke by stroke on turns, re-entry, idle, a passing boat and swim beside granite. Reject any visible difference or higher CPU plus GPU critical path.

## The ambitious alternative

Make one physical interaction tell the whole story. A paw drops into the lee of a granite block. The crest splits around it, meets behind it and briefly illuminates plankton. A returning bore erases the print, leaving a wet rim and a quieter second sound.

Prototype a world-aligned 8 m patch with 256² cells. Two RGBA16F buffers total 1 MiB for perturbation height, horizontal flow and foam. Rasterize sliced local rock silhouettes at the tide level into a separate obstacle mask. Inject paw, keel and incoming bore impulses once per simulation step. Reflect normal flow at solid faces, advect foam around them and damp toward the open boundary. Keep offshore swell as the background. Scroll in integer cells, clear only exposed strips and reset on teleport. Bound the timestep by wave speed and cell size. Use the same impact events for wet fur, audio and glints. Keep analytic fine ripples for sub-cell detail.

Test against the masked analytic version above. Require a still basin to stay still, no energy through a closed rock barrier, no reset line while walking, downstream foam after a turn and impact sound within one simulation tick of the visible strike. Compare median and p95 frame times with identical camera paths. Keep the cheaper approach if players cannot identify the interaction in blind motion clips.

## 14 December follow-up: what was seen, what changed

Branch `worktree-agent-a27ed9026c00bb740`. Classic renderer, headless Chrome on the M4, 1280×800, seed 1847, clear, 17:30, scene time frozen at 40 s, camera held from inside the page. Crops are ×3.

| Complaint | Seen? | Cause | Change | Evidence |
|---|---|---|---|---|
| Rock intersections, floating rocks | Yes. A flat crescent of phantom rock on the wet sand beside a jointed face, cat at (64.6, 25.3) looking down | The rock mesh fades into the sea below 18 cm, so the water pass draws each rock's foot. It drew a 0.93 ellipsoid. The jointed mesh is 0.71–1.0 of that sphere, so the foot was too wide beside flat faces and too narrow under full ones | `rock_traces` now takes the foot from the mesh's own 16-radius waterline at the surface and keeps the ellipsoid only below about 30 cm | [before](coast/rock-foot-before.png) · [after](coast/rock-foot-after.png) |
| Hard horizontal band near distant islands | Yes. A dark lens-shaped slab under the island, cat at (64.5, 25.5), yaw π, elevation 0.4 | The island's mirror image had a near-sharp edge (blur 0.08 σ) while the facet lift squeezes it against the horizon | `archipelago_radiance` covers by the share of the mirror lobe (±1.2 σ, nothing below the horizon) that meets the skyline | [before](coast/island-band-before.png) · [after](coast/island-band-after.png) |
| Disappearing boulder at a cell edge | Not seen at (54, 18.1): that point lies under boulder 1 (centre 56.2, 20.6, radius 4.4). In open water away from landmarks only three edge and rock pairs on seed 1847 cut a collar, all round rock 92 at (64.7, 24). The phantom crescent above hid any step there | Lists truncated to the nearest eight | Complete lists (below). No before/after image isolates this change alone | `node scripts/coast-lab.mjs` |
| 14 m shore cutoff | Not captured. Found in Node | The sea read the grid only within 14 m of shore. Traced shadows and reflections keep weight to 15–21 m offshore on the panel, ripples and foam to 14.8 m | Gate moved to 22 m (`ROCK_SUPPORT`, `SHORE_SUPPORT`); each rock's reach is clamped so its fade ends inside it | sweep column `beyondGate` |
| Lee calm stopping on a ring | Not captured. Read from the shader | `rock_sea` dropped a rock 3.2 m from its waterline while its shelter was still about 0.36 for a 3 m stone and its wash about 0.13 | Every term fades to zero between 1.9 and 3.1 m | |
| Floating rocks at placement | Not found | Node probe over all ten seeds (2,459 rocks, drawn mesh against the ground mesh, 16 sectors each): no rock hovers and every side reaches at least 2 cm into the ground. The floating look came from the foot above | None needed at placement | |

### Storage

`shoreRockData` now writes a table of (first list texel, count) per 2 m cell in the top 100 rows of the same RGBA32Uint texture, then the lists, eight 16-bit rock indices to a texel, in index order. A rock is listed wherever its trace circle (radius `r`) or its waterline plus 3.2 m touches the cell. No binding changed. `shoreCellRocks` reads a cell back the way the shader does.

| Seed | Sea rocks | Cells used | Mean list | Longest | Cells over 8 | Texture rows | Losses, unlisted, beyond gate |
|---|---:|---:|---:|---:|---:|---:|---|
| 1847 | 139 | 1,980 | 3.7 | 24 | 134 | 122 | 0, 0, 0 |
| 1 | 150 | 1,946 | 4.3 | 17 | 287 | 123 | 0, 0, 0 |
| 42 | 135 | 1,660 | 3.7 | 23 | 167 | 119 | 0, 0, 0 |
| 73 | 155 | 1,785 | 4.1 | 24 | 190 | 121 | 0, 0, 0 |
| 128 | 149 | 1,854 | 4.3 | 20 | 240 | 122 | 0, 0, 0 |
| 755 | 146 | 1,837 | 4.2 | 20 | 237 | 121 | 0, 0, 0 |
| 889 | 128 | 1,604 | 3.6 | 17 | 98 | 118 | 0, 0, 0 |
| 948 | 160 | 1,794 | 4.5 | 29 | 222 | 121 | 0, 0, 0 |
| 2026 | 146 | 1,930 | 4.2 | 22 | 239 | 122 | 0, 0, 0 |
| 8675309 | 149 | 1,941 | 4.4 | 17 | 294 | 123 | 0, 0, 0 |

The sweep now samples 53,349 edge points per seed (out to 22 m) and also walks each rock's two circles of support. `tests/coastal.test.js` requires zero on all ten seeds and a longest list within `SHORE_CELL_MAX` (48). Seed 948 selects exactly 160 sea rocks, the `SHORE_ROCK_MAX` cap: check whether it dropped any.

### Not done, and still open

- **Water pass cost was not measured.** No interleaved A/B was run. The machine sat at load 26–43 with other agents and single-shot `gpuMs` readings swung from 1.4 to 42 ms on both builds, so they say nothing. The change adds one grid fetch per shaded pixel near rocks, up to 29 list entries in the densest cell (each a bounding-sphere fetch and test), three fetches per rock whose refraction ray is traced, and one grid fetch for sea between 14 and 22 m offshore. Run the in-tab A/B before merging to master.
- **Open-ocean seam not hunted.** No offshore sail, no crossing of the negative-X wrap, the 20 m foam band or the 70 m reflected-land fade, and no toggling of reflection, foam or wave bands.
- A zigzag in the wave shading showed in two storm frames that came from another agent's page (shared debug port, see next-session.md). Unattributed.
- The rock mirror image and shadow still use the ellipsoid. Dark blue shapes at rock feet are softer after the change but remain.
- Low-sun capture at 18:45 was taken but not inspected.

## 14 December, sea lane: reflections

Branch `worktree-agent-a08fdb433f44c2b5e`. Classic, seed 1847, clear, 1280×800 at DPR 1, scene time frozen at 1000 s, stills from `node scripts/sea-views.mjs <dir> --views … --times 750,1155` (19:15 on 14 December is the low sun). Pairs in [sea/](sea/).

| Seen | Cause | Change | Pair |
|---|---|---|---|
| No mirror image of the island in calm water beside the wooded hill, from the water or the beach, noon and 19:15 | The land trace used the plain mirror ray and skipped it where it pointed under the horizon, faded it below 0.04 rad: the band of water at the shore, where the image must hang from the waterline. The visible-facet tilt took the whole Cox–Munk variance on top of the resolved ripples, so every mirror image (sky included) sat too close to the eye, in water seen too steeply to show it. After a coarse leap the march's secant fell back to the leap's start, over the sea, where the hit is discarded | One mirror ray for sky, island, rocks and far islands (the visible-facet ray, floored at 0.002 rad); the tilt uses the unresolved variance only (unchanged far off); the secant carries the clearance over the leapt cell and refines once more; sea texels step by their distance to land; the trace reaches 100 m offshore (was 70) and steeper views (Fresnel gate 0.025, was 0.035) | [hill](sea/hillfar-noon-before.jpg) → [after](sea/hillfar-noon-after.jpg); [19:15](sea/hillfar-1915-before.jpg) → [after](sea/hillfar-1915-after.jpg) |
| Boulders mirrored as a thin dark line at their foot | Rock mirror images come from the rock lists, which reach a few metres past each waterline; a 4 m boulder's top mirrors 10–15 m in front of it seen from a swimmer | Boulders, landmark tops (the walker's domes, each its mesh's height grid) and shrub crowns go into the land field (`addLandFieldDomes`), so the one trace mirrors them whole; the fynbos made the hill's image green, not litter brown | [sea-back noon](sea/seaback-noon-before.jpg) → [after](sea/seaback-noon-after.jpg); [19:15](sea/seaback-1915-before.jpg) → [after](sea/seaback-1915-after.jpg) |
| Far islet mirrored as two detached, stepped dark slabs well below it | `archipelago_radiance` weighed a box lobe renormalised to the part above the horizon: where a swell back tipped the ray under the horizon, that part was all under the skyline, so cover went to one | Gaussian lobe (σ = √(2σ²ₛₗₒₚₑ + pixel²), shared with the land trace through `mirror_lobe`), mean floored at the horizon. On the clear-weather sea the islet's image is now a faint smear from its waterline (about 10% at σ ≈ 0.2 rad), crisp only on calm water | [isles](sea/isles-noon-before.jpg) → [after](sea/isles-noon-after.jpg); [19:15](sea/along-1915-before.jpg) → [after](sea/along-1915-after.jpg) |

`scripts/sea-mirror-lab.mjs` translates the march and the island lobe to JS (`--field <json>` runs it on the game's field dumped from the page); `tests/sea-mirror.test.js` holds: the march finds 97% of the crossings a 5 cm march finds over a synthetic wood, 90% within 6% of range; grazing rays from 1.5 m out stop at the beach's foot; a boulder in the field is land in the distance channel and the coarse levels; the island cover never rises where the ray dips under the horizon and falls as it rises. Steep rays (0.3–0.45 rad) sometimes step past a crown's cliff-edged rim and meet the slope behind.

**Cost**, whole frame, interleaved paired A/B (`scripts/hw/ab.mjs`, 15 rounds × 8 frames, 1440×900 @2, Q0, production builds of `a8fb7ad` and `17fd4e5`): sea-back at 17:30 +0.11 ms (IQR 0.04…0.31; load 8–41), swimming +0.09 ms (−0.02…0.15; load 26–40), shore −0.10 ms (−0.14…0.19; load 14–38). Sea-back whole frame 9.9 ms in this run (the 16–18 ms in performance-pass.md was measured before the culling merges).

Still wrong: the near water over pale sand at noon shows the hill's image only faintly (Fresnel 10–25% over bright transmission: physical, but Sky may want more); the land field holds no trunks, grass or understory below 0.6 m; the reflections' edges step at the sea's reduced resolution (Q0: 54% linear); a neon green band along the swash at 19:15 looking into the sun (`1155-isles`), not yet traced; the swimmer's white pill outline (step 4).
