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
