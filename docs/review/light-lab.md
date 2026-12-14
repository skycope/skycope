# Make the headland feel alive

**First experiment to ship behind a switch** — separate local mist from the distant island horizon. Then correct leaf coverage during transitions. Both change existing arithmetic or uniform sources. Neither should require a new pass. Keep the weather meter isolated so the artist can judge each change separately.

## Evidence and limits

Run `node scripts/light-lab.mjs` at the repository root after installing dependencies. Fetch git history through `2a17cd7` first. The script loads that commit’s exact sunlight module by blob ID and uses the working tree’s astronomy, weather presets and sunlight module. Date fixed to 15 November 2026 in Cape Town. Sunset is the first minute with the sun centre below the horizon after noon. Section one measures CPU outputs. The other two probes reproduce shader equations with synthetic inputs and should be updated when those equations change. No frame captures, GPU times or perceptual ratings were obtained in this lab.

### 1 · What the weather meter actually buys

Exposed linear zenith skylight luminance before dome integration, material response and display mapping. EV is the log₂ exposure ratio. B/R is current skylight blue divided by red.

| SAST | Sky | Base Y | Working Y | Δ EV | B/R |
|---|---|---:|---:|---:|---:|
| 12:00 | Clear | .12998 | .12998 | 0 | 3.91 |
| 12:00 | Storm | .05535 | .09030 | +.706 | 1.36 |
| 19:26 | Clear | .20283 | .20283 | 0 | 1.83 |
| 19:26 | Storm | .08637 | .09431 | +.127 | 1.19 |
| 23:00 | Clear | .01997 | .01997 | 0 | 2.93 |
| 23:00 | Storm | .00850 | .00850 | 0 | 1.30 |

The daylight recovery in `src/sunlight.js` buys real headroom for storm shadows. It leaves clear daylight and deep night unchanged. Scaling all channels together cannot restore hue separation in sand, rock, fur or mist. Check cloud whites and reflective foam before spending any more exposure. A sunny beach that looks flat needs a different intervention.

### 2 · Why a distant forest can turn dark in a storm

Consider a black object at 100 m on the centre ray. Express its **added green light** as a fraction of the local green horizon radiance. This cancels the unknown absolute horizon brightness. Classic here means the forest material’s custom fog in `src/forest.js`, not every Three material. The candidate keeps the unified extinction curve and replaces only its air colour input.

| Preset and time | Classic forest | Unified current | Unified with local haze |
|---|---:|---:|---:|
| Clear noon | .239 | .220 | .220 |
| Storm noon | .904 | .244 | .870 |
| Storm sunset | .958 | .262 | .936 |
| Storm night | .655 | .170 | .608 |

Trace `src/landscape.js` from `forest.updateHaze(toward, away)` to `isles.hazeToward`. The latter is scaled by a veil for remote islands. Under the storm preset the veil is 0.4 × 0.7 = 0.28. In `src/gpu-world.js` those island values also fill local slots 52 and 168. In `src/gpu-world-shader.js` the local fog removes 87% of green at 100 m in the storm, yet returns only 24% of the local horizon. This is a plausible source of dark silhouettes. The experiment says nothing about how bright the photographed horizon should be.

**Test A.** Feed the pre-veil forest colours to offsets 52 and 168. Preserve 136 and 140 for the island shader. Keep flash handling consistent. Do this once per frame on the CPU. Capture 2, 10, 50 and 100 m neutral targets, looking into and away from the sun. Pass if local storm noon at 100 m is within .05 of classic in this probe, the first 2 m and islands are unchanged, and the distant tree line reads against sky without a luminous wall. If too bright, sample the actual cloudy horizon in a low-frequency sky probe and compare against both branches. Avoid guessing a second veil.

### 3 · A leaf edge loses half its coverage

`lod_mask` in `src/gpu-world-shader.js` uses two complementary coverage intervals. It multiplies only the upper bound by the texture and near-lens fade. At the halfway switch, a 50% edge on the first interval covers [0,.25). The second interval collapses to [.5,.5). The foliage can appear see-through despite opaque interiors writing depth.

Four samples per pixel, mean over 1,024 stratified noise offsets, identical silhouettes and edge values at both levels.

| Intended coverage | Current midpoint | Scale within each interval |
|---:|---:|---:|
| 25% | 12.5% | 25% |
| 50% | 25% | 50% |
| 75% | 62.5% | 75% |
| 100% | 100% | 100% |

**Test B.** Compute the upper bound from `mix(i.fades.y, i.fades.x, closeFade)` before sample quantisation. Keep the lower bound, shared noise and full-coverage fast path. Test 1× and 4×, sweep both directions, compare the shadow pass separately. Require less than two percentage points of mean coverage drift on identical silhouettes. For real shrubs, track projected crown area over a slow orbit and flag jumps above 5% for filmstrip review. This does not solve geometric spikes, mismatched silhouettes, or the deliberate 8.5–32 cm lens fade. Diagnose those by freezing LOD, disabling wind and inspecting depth, normal, mask and albedo individually. For angular close-ups use curved, tapered leaf strips on hero plants and coverage-preserving atlas mips farther away. Preserve opaque centres and model transmitted light through backlit edges independently.

## Art direction and experiments in order

1. **Build a colour reference route.** Lock sun, moon, weather, wind phase, cat pose, camera and resolution. Frame the tabby crossing from ferns into sun, granite against turquoise shallows, a rain-dark forest facing the horizon and the boat at blue hour. Save linear scene colour and final sRGB alongside masks for cat, foliage, stone, foam, sky and water. Match the same real surface patches across runs. Exclude sky discs and sparkles from clipping statistics. Reject a variant if over 1% of diffuse pixels clip any channel or the face loses stripe detail. Treat these as proposed review gates.
2. **One exposure and one distance response.** Both paths share `tone.wgsl`, yet `tone-glsl.js` applies the full coastal grade while `water.wgsl` fades it across 25–120 m for land and by ray angle for sea. Unified also uses a night fill of 1 + 4 × night where landscape uses a star-dependent factor. Put neutral swatches across the beach and compare linear first, graded second. Freeze all factors except one. Aim for under .15 EV difference in neutral midtones between paths. Test a common metric-distance weight across the waterline using actual hit distance where available. Reject any rim that follows camera pitch across a stationary rock.
3. **Make daylight feel coastal.** Try a low-frequency directional sky field shared by fur, bark and leaves. Integrate the existing dome into nine RGB spherical harmonic coefficients on sun or weather changes. Compare a cheaper precomputed six-direction irradiance lookup. Keep warm sand bounce on undersides, blue sky on upward planes and restrained olive bounce under crowns. Remove overlapping fake fills one at a time during comparison. Inspect a neutral sphere, a wet boulder and the cat in the same shot. Require readable fur in canopy shade, white foam without cyan fringes and a stable horizon while turning.
4. **Give magic physical consequences.** At dusk let a travelling amber pulse rake the undersides of leaves, catch the cat’s whiskers and break into short blue-green flashes only at disturbed water. Drive all three from one world-space event clock and radius. Reuse the existing ring field, normal, crest and wetness data. Hold the exposure meter and camera independent of pulse intensity. First prototype with no added render target or per-event pipeline compilation. Require crest and reflected response to coincide within a frame at shore, stable background exposure and zero camera movement in a locked shot.
5. **Spend performance deliberately.** Replay the same 30-second walk three times per variant on an integrated GPU and a mobile device. Separate cold launch and warm steady state. Log render scale, MSAA, frame p50/p95/p99, frames over 33 ms, GPU pass timestamps where supported and pipeline creation. Alternate baseline and variant order, capture images on separate runs. Reject extra passes for A/B and any repeatable p95 regression beyond baseline variability. Keep one switch per experiment until accepted, then remove the losing branch.

The next agent should save matched frames with commit, backend, device and exact camera coordinates. A better number in these tables alone is insufficient to approve the look.
