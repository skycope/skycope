# World quality and performance review · 12 December 2026

**14 December update** · [Latest experiments and release handover](next-session.md)

## Release decision

Keep classic as the default. The first unified release (a1ef5fa3, after 92e1ec9f) passed 386 Node tests and short desktop checks. A player reported severely low frame rate on production. We restored classic in f8b41e11. Vercel reported success for both. A direct domain check timed out. We have no production trace to identify the dominant cost or prove recovery.

Compare /?renderer=classic and /?renderer=unified after a fresh navigation. Both need WebGPU for the sky. Classic uses a separate WebGL scene. Unified draws meshes into WebGPU colour, distance and coverage targets and composites the sea in the same renderer. It still uses Three for scene construction and simulation. Some lighting, material and effect changes below are exclusive to unified. Both paths share gameplay and sound.

## Why the benchmark missed the problem

The original desktop budget allowed 1.94 million land pixels. Native desktop uses four samples per pixel across two colour attachments and depth. A full-size frame allocates roughly 147 MB of these targets including resolves before shadows, waves, history and textures (76 bytes per pixel, nominal formats). Four samples remain four even when classic asks for two. Native also forced the expensive ocean pass to match land resolution, silently cancelling both sea reductions. A low frame rate could persist because the interval fallback discarded frames longer than 120 ms. These are verified code defects. Their contributions on the affected machine remain unknown.

This follow-up limits unified to about 1.50 million desktop pixels, then 1.23 and 1.02 million under pressure. The equivalent light budgets are 650k, 533k and 442k. The combined grid keeps coverage aligned. The low step can look softer. Classic retains its separate grids. Interval samples under a second now count up to 100 ms each. Idle pacing and tab suspensions are excluded. Tests cover six fps, photo dimensions and both grid steps. Pixel savings are theoretical work reductions, not measured FPS gains.

### Short local runs before rollback

Chrome desktop, local bundle, seed 1847, overcast at 12:30. A temporary harness sampled animation callbacks for about three seconds after three seconds settling, fixed the camera and time, suspended journey updates and pinned full quality. Use /?perf&seed=1847&weather=overcast as a starting point. These samples do not exercise adaptation. Intervals include vsync. CPU is sampled main-thread time. Triangles count the last native draw list including depth passes and excluding spray.

| View | Frames | Median / p95 interval ms | Median CPU ms | Triangles |
| --- | ---: | ---: | ---: | ---: |
| Close shrub | 178 | 16.70 / 17.50 | 1.80 | 1,828,791 |
| Forest slope | 180 | 16.70 / 17.40 | 2.50 | 1,687,712 |
| Home | 180 | 16.70 / 17.60 | 2.60 | 535,548 |
| Slope | 180 | 16.70 / 17.20 | 2.20 | 2,018,536 |

Before the leaf pass the forest and slope counts were 1,565,045 and 1,894,929 with p95 of 17.5 ms each. Geometry grew 7.8% and 6.5%. The seed-only generator without exclusions produced 508 living trees. Wood elements rose from 49,295 to 50,146 and clusters from 92,855 to 93,075. More retained branches cost triangles even when vsync conceals the difference.

Clear noon startup experiment, three-second windows. Trigger lamp, stars and tideglow together, then hold D. Times in ms. Local load includes uncontrolled caching and forced time and quality changes.

| Run | Load | Intro p95 / max | Magic p95 / max | Walk p95 / max |
| --- | ---: | ---: | ---: | ---: |
| Earlier unified | 1710 | 17.3 / 46.7 | 17.6 / 17.9 | missing |
| First revision | 3943 | 17.6 / 99.8 | 17.5 / 17.7 | 17.6 / 22.0 |
| Parallel compilation | 1846 | 17.5 / 29.6 | 17.5 / 17.7 | 17.5 / 39.1 |

Repeat of the first revision loaded in 1625 ms with an 82.3 ms intro maximum. Parallel compilation merits keeping under observation. A walking hitch remains. Six-scene drawImage captures returned black and were discarded. Direct browser screenshots worked. Shader validation on Dawn's null device checks compilation only. Vite still flags a chunk above 500 kB.

## Reproduction and acceptance plan

1. Run npm run build and node --test. Use scripts/perf.mjs for comparable routes. Record revision, device, browser, power mode, viewport, DPR, actual target sizes, refresh, quality level and renderer. Capture actual presented frames separately from callbacks. Never pool intentional 30 fps rest with walking.
2. Alternate renderers on the same seed, first at automatic quality, then pinned for diagnosis. Repeat ten cold and ten warm starts, then five minutes each through canopy, sea, boat and magic. Include high-DPI fullscreen, phone Safari, Chrome on battery and a thermally warm device. Track p50/p95/p99, frames above 50 and 100 ms, time to first input, peak memory and shader compilation.
3. Instrument native mesh, shadow, resolve and ocean with GPU timestamps where available. The sky/sea timer excludes the native mesh workload. Compare one variable per replay. Halve pixel count, disable canopy, then disable shadows separately. Pixel sensitivity implicates shading or bandwidth. Triangle sensitivity favours visibility and LOD work. Correlate CPU spikes with uploads and garbage collection.
4. Keep unified opt-in until repeated moving p95 matches classic on each target, no sustained drops below the target pace appear, and image comparisons pass. Reject a speedup that hides missing creatures or destroys leaf silhouettes. Compare screenshots at identical exposure and camera. Inspect video for shimmer and fog popping.

## Visual and gameplay issue register

| Area | Intervention and evidence | Remaining test or experiment |
| --- | --- | --- |
| Colour and light, highest visual priority | Native raw sky fill looked too blue. Rebalanced sky transmission, warm beach bounce, woodland greens, shadow colour and daylight grading before sRGB. Backed off a yellow iteration and lifted overcast hills. Removed a white header wash. | Match noon, overcast, storm and dusk from the same beach and forest. Hold neutral foam detail and readable coat stripes while preserving dark tree separation. Check clipping and hue shifts side by side. |
| Mist and weather | Directional haze on islands and canopy light bands. Bands are analytic. | Pan from dark trunks to horizon. Check that islands, foliage, ocean and wildlife converge to the same horizon colour. Test lightning and sunrise without exposure pumping. |
| Translucent leaves and angular trees | Rounded close leaves, curved shrub masks, distant silhouettes, coverage sampling, fork and root changes. Lens trimming reduced from 0.8 m to 0.32 m. | Near clipping can still trim unrelated leaves. Orbit inside shrubs in both directions. Test single-sample phones. Use a camera-to-cat obstruction volume only for blockers. Compare bark forks at arm’s length. |
| Detail filling in | Terrain rings and wood detail retention reduce some transitions at a geometry cost. | Record a constant-speed retreat and return. Measure visible silhouette jumps. Test stable seeded clusters shared across levels with bounded overlap. |
| Ocean seam | The reported close-up was unavailable. Found discontinuities in foam at 20 m, reflected land at 70 m, angular noise, contact darkening and partial coverage grading. Follow-up fades drift and reflection, uses world coordinates and skips proxy occlusion when actual native depth exists. | Exact seam remains unconfirmed. Sail across both distances, cross the negative X angular wrap and orbit offshore islands at low sun. Check classic separately. Isolate reflections, foam and wave bands one at a time. |
| Shore, rock and cat contact | Wet granite and grit, shared stone variation, immersion, body displacement and stroke-driven wake. | Inspect dry-to-wet transitions at grazing angles. Match paw impacts, ripples and audio in slow motion. Check for floating foam collars, straight depth cuts and shadow halos. |
| Cat, skins and wildlife | Native coat and cat shadow maps at 384 or 192 pixels. Island paint and animal masks cover penguins, seals, whales, tortoises, oystercatchers and flocks. | Inspect each at near and far range, wet, dry and backlit. Verify markings stay attached to joints and that cat shadows stay grounded. Audit unsupported custom shader materials including jellyfish, boat lights and footprints. |
| Hill hopping and collisions | At x 85, z 46–49, 30 Hz previously gave 30/45 false uphill hops and 44/45 downhill falls. A 12 cm threshold and wall test misread slopes. Project stride onto slope and separate rock obstacles. | Movement tests cross hills at 30, 60 and 120 Hz for 1.5 s with over 2 m progress and no false air. Repeat at diagonal rock joins, tree roots and genuine ledges. |
| Camera and controls | Follow resumes while moving after release. Held yaw stays stable. Tap cancellation avoids accidental travel. | Test mouse, keyboard and touch handoffs, rapid reversals, narrow trunks and shore entry. Watch for snapping after camera occlusion. |
| Boat and loading | Target braking, travel timeout and deck roll. Parallel pipeline preparation and reveal timing changes. | Board from both sides in chop, steer manually during auto travel, beach and dismount. Check first input during slow asset delivery, resize and tab resume. |
| Magic and sound | Batched fireflies and embers, tideglow, rain node reuse, loop seams, two positional surf zones, immersion, boat and creature cues. | Initial suite passed 383/385. Rock attack was 3 ms against 4 ms minimum and roof resonance rose 3.2 dB against 4 dB. Retuned these and wet sand, timber and pebbles. Listen on headphones and phone for repetitive impacts, clipping, underwater transitions and abrupt loops. Automated envelopes cannot judge realism. |

## Next experiments in priority order

- **Measure before changing languages.** Keep JS and WGSL. Cache static instance buffers, group draws by material and spatial cell, and cap uploads per frame. Compare culling CPU cost against saved triangles. Prototype indirect draws only where submission dominates. Consider WASM only for profiled CPU kernels. Retire the classic path after parity and device acceptance.
- **Make light respond to actual cover.** Bake sky visibility and bent normals per terrain cell from the seeded canopy. Sample them on fur, bark and leaves. Compare against analytic bands on a moving forest route. Trial quarter-resolution depth-aware shafts only after the baseline fits budget. Reject halos around branches and streaks after turns.
- **Give water memory.** Prototype a small moving height and foam grid driven by paw, hull and rock impulses. Inject energy from relative speed, advect foam and decay it, then blend to offshore waves at the edge. Test a figure eight and a stationary cat. No wake should appear at rest in still water. Share impact timing with spatial audio.
- **Build a playable night encounter.** A meow disturbs a pool of fireflies. Their path reveals a tide channel. A boat crossing leaves a luminous wake that briefly shows a submerged constellation. Reuse the interaction grid, prewarm the effect and stagger sound voices. Test whether players find the route without a prompt and whether repeat triggers remain smooth.
- **Connect surfaces.** Compare continuous branch junctions, wind shelter, root litter, damp kelp and contact grit against the same triangle budget. Spend detail on silhouettes and contact zones first. Drop any layer that disappears in blind moving comparisons.

## 13 December · frame delivery follow-up

Previous production revision 76579a51. Classic stays the default. Open /?fps or /?renderer=unified&fps to see rendered callbacks per second versus target, the worst interval in the last sample, the renderer and quality level. Q0 is full quality. Walk for at least 15 seconds and compare the same view. Standing idle for six seconds deliberately lowers the target to 30. The counter runs locally, sends no reports and cannot tell whether every submitted frame reached the display.

The old limiter restarted its timer after each accepted callback. This lost fractional refresh intervals. With ideal timestamps over 60 simulated seconds, the old and new callback rates were as follows.

| Refresh Hz | Old fps | New fps |
| ---: | ---: | ---: |
| 60 | 60 | 60 |
| 75 | 37.5 | 60 |
| 90 | 45 | 60 |
| 100 | 50 | 60 |
| 120 | 60 | 60 |
| 144 | 72 | 60 |
| 165 | 55 | 60 |
| 240 | 60 | 60 |

The limiter carries the next deadline forward and discards debt on a long stall or pace change. Non-divisible refresh rates still have uneven intervals. The result on ideal 60 and 120 Hz displays is unchanged, so this alone cannot explain very slow performance on those screens.

Classic previously ignored delivery intervals whenever mesh GPU timing was available. The governor now also checks actual intervals between selected animation callbacks. Sustained intervals above 1.5 times the target period trigger a reduction after one second, subject to the two-second minimum dwell since the last change. At 2.5 times the target period or worse it can skip straight to the first smaller ocean pass. This may lower detail sooner under browser or system contention. A synthetic 20 fps stream with a misleading 5 ms GPU timer reduced ocean scale to 0.82 on both budgets. Isolated 90 ms spikes did not. The startup grace period remains 2.5 seconds.

All 18 quality tests passed and the entry module passed syntax checking. These simulations exclude GPU work. The cloud workspace lacked the dependencies for the full game suite and a hardware-backed replay. Next compare the overlay against presented frames and GPU spans on the device reporting the issue, including the first wake and a sustained forest run.

## Launch, camera and cold start review · 13 December 2026

Baseline `1ae1f1e2`. The default path combines the WebGPU ocean with the classic land renderer. The unified path stays opt-in. A new renderer would still inherit the same launch trajectory, material winding and camera targets. Fix shared simulation and assets first.

### Where the defects entered

| Failure | Cause and change | Regression check |
| --- | --- | --- |
| One-frame pitch reversal and drop | Choosing a new pair of supports as the keel passed a bearer could change the solution discontinuously. Minimise the required centre height over all contacts with a penalty for departing from beach grade. Ease pitch, recompute clearance, and bound descent when a support disappears. | Three seeds at 30, 60 and 120 Hz. Check heave, pitch and roll rates frame by frame through the first floating frame. Keep the existing clearance and push tests. |
| Holes between boards | The bilge faced away from a viewer above it. Correct the winding and align plank and transom geometry. | Cast downwards below the boards at 12 points on each mesh budget using front faces only. |
| Hull cut away on land | The physics fallback for dry water samples is ground height. That value was reaching the fragment discard test. Generate a separate waterline in the same nine samples. Preserve terrain support and reject dry contacts for clipping and launch wake. | Hold the boat at one height over dry ground, partial water and open water. A lifted hull must also have zero immersion. |
| Wake arriving before contact, abrupt transition to sailing | Estimate immersion from keel depth, pitch and rocker at the samples. Feed launch velocity and immersion into the wake. Carry pitch rate and vertical and horizontal motion into the floating solver. | Check the surface grid on the handoff frame and the existing drawn-swell test. The nine-point fit remains an approximation, especially at breaking crests. |
| Camera pulling through shrubs and snapping on the return | The shot extrapolated position from a timer while the boat was rolling in place. Follow the actual pose, shorten and raise the view, limit angular and zoom rates for every ceremony. The seated camera no longer collides with its own hull. | Compare launch and return with the same approach. Repeat from either side and behind a rock. Check another gift before assuming the shared changes work for every composition. |
| Cat skates on entry, stern catches it on exit | Use the distance to the station for hop duration, derive vertical speed from the arc, and retain takeoff side. Inherit hull velocity when leaving. | Board from both sides, jump out while turning, check landing pose and the next walking frame. Some of this is still manual. |

### Measurements and confidence

At 60 Hz the old simulation could drop about 18 cm and change pitch by 23 degrees in single frames. Across seeds 1, 1847 and 99999 the revised maximum absolute step was 2.7 cm vertically and 0.022 radians (1.3 degrees) in pitch. These are separate maxima, independent of rendering speed. The rate limits are deliberately loose enough to tolerate different shorelines.

Local Chrome replay used the production bundle with temporary instrumentation, seed 1847, clear weather and 12:30. Place the cat three metres inland of the upturned hull, face the bow direction, trigger the boat ceremony and request launch at the light. Capture after submission. A second sequence starts with the boat afloat and exercises boarding and exit. This isolates animation from the discovery path. Ignore the 69.9 m placement step and any frame captured before submission. The first camera revision still put vegetation in front of the scene. The closer, higher shot kept the flip and slide visible in the 12-frame strip. The largest sampled return step fell from about 0.21 to 0.09 m. No open floor was obvious in the boarding views. Neither these views nor the rays prove every side seam is closed.

A capture run showed a 260 ms interval around the light. Without canvas copies the first two post-light windows peaked at 24 and 36 ms with an explicit launch, 27 and 35 ms without the explicit call. The second boat also began to rock, so this is not an isolated light-only control. Cache state and capture overhead are confounders. Two runs still had 330 and 221 ms gaps within the first two seconds after reveal. These are intervals between instrumented callbacks, not display presentation times.

### What to test next

- Startup now waits for both graphics queues on classic and just WebGPU on unified, then checks for three consecutive frames under 42 ms with a 650 ms allowance and an overall escape timer. Hidden material work overlaps initial compilation and pauses during reveal. This can lengthen loading. The remaining stalls warrant a trace of worker completion, program links, texture uploads, overlay disposal and the first visible actor draws against the same clock. Compare fresh profiles and repeat visits separately. Do not keep extending the veil.
- Run the same path with real inputs in calm water and a storm. Compare rendered water against each side of the hull at the bow, middle and stern. If a crest cuts a hole, measure sample error before increasing grid density. Check wake strength on beaching and reversing.
- Extend the image sequence to every gift, hillside running, cat and penguin skins, forest shade, backlit shrubs, island approach, dusk and open ocean. The beach replay still shows angular foreground leaves and a hard horizontal band near distant islands. Compare terrain coverage, fog and reflection buffers at the same camera before changing the colour grade. Listen to the same sequence with audio enabled. These remain open checks.

The final wet-contact build also completed a storm launch on the same seed in Chrome. The boat stayed visible from the roll through the water entry. The 12-frame strip showed another 0.09 m peak return step and dark foreground detail in storm light. The capture run had a 390 ms early gap. Treat storm exposure and the distant island band as unresolved.
