# Skycope Loading Screen Redesign — Notes

## Six Concepts

1. **The Skimming Light & Tide-Aperture**
   Open on a real, living Atlantic swell under Cape Town's exact sky and weather, with the wisp skimming toward you from near the horizon and casting broken golden reflections across every rolling wave. Each milestone dips the wisp to kiss the sea into an expanding physical wave-ring and floating wake-spark, and at `ready` the wisp converges onto where the real wisp rises out of the sand while the ocean parts outward around it in premultiplied alpha to uncover the live island.

2. **Beneath the Waterline (Snell's Window)**
   Begin just submerged under Cape swells looking up through a breathing Snell's window of refracted sky, sun caustics, and a sunken golden wisp rising toward the meniscus. Rejected because refracting the sky breaks the level-horizon lock until the final instant and distorts the title sky.

3. **The Cape Point Fresnel Optic**
   View this visit's true sky and sea through an invisible lighthouse Fresnel glass optic whose five concentric prism rings align on each milestone, pulling subtle flint-glass caustics into unity focus before vanishing into air. Rejected because concentric aligning rings read too close to a dial or spinner in disguise and feel mechanical during a 20 s load.

4. **Salt-Mist Pane (Thermal Clearing)**
   Show the real sky and ocean through coastal condensation glass beaded with tiny refracting dew-drops; the wisp's warmth evaporates an expanding clear breath at each milestone until the pane clears completely. Rejected because mist dulls clear Cape Town noon skies and reads like a frosted overlay rather than open sea.

5. **Darkroom Silver-Gelatin Immersion**
   Start with a dark still sea-bath under the true sky and develop the ocean layer by optical layer across the five milestones — swell, Fresnel sky-mirror, solar glitter, horizon haze, lantern reflection — before fading into the world. Rejected because early frames look sparse on slow loads, breaking the "alive from frame one" bar.

6. **Fata Morgana & Meridian Sounding**
   Hold a dark mirrored horizon with an atmospheric mirage band and a vertical sounding-column of light plunged by the wisp; milestones pulse horizontal strata across the sea before a wave-curtain sweeps downward. Rejected as too clinical and instrument-like for a warm, tactile coastal world.

## Chosen Concept & Why

**Concept 1 — The Skimming Light & Tide-Aperture.**

The old screen (`LOADING-NOW.jpg`) was flat because 68% of the viewport was a motionless 1D sea gradient with five vertical stepper dots and a blurry CSS circle moving *away* from the viewer before abruptly reversing at hand-over. Replacing the dead gradient with a single-pass, analytically band-limited 6-octave trochoidal ocean (`src/loading-scene.js`) immediately makes frame 0 feel like a 35 mm opening shot off Cape Town:
- Every wave flank physically reflects the exact `skyTable` radiance via Schlick Fresnel, turning dusk swells into liquid sunset copper and dark Prussian-blue troughs, noon into deep cobalt-turquoise with diamond sun-glints, overcast into brooding pewter under drifting zero-mean cloud texture, rain into pockmarked concentric raindrop ripples, and clear night into indigo swells under a true-phase Moon, subtle stars, and silver moon-path.
- Zero UI chrome or unlit empty slots: progress is expressed purely in nature and light. The wisp approaches in 3D perspective from ~38 m out near the horizon to ~5.6 m foreground (matching `wispRise`'s 5.5 m ahead of the cat), illuminating every moving wave crest beneath it with real specular candlelight and casting a slender broken reflection column down the swells from the very first frame.
- The hand-over stops being a flat cross-fade: with `alpha: true, premultipliedAlpha: true`, the veil's ocean parts organically outward from the wisp's landing point along a wave-perturbed meniscus sheen, revealing the already-settled beach, boulders, sea, and cat underneath while the veil's wisp hands its exact pixel position over to the real Three.js wisp and `.veil-title` stays rock-solid until `#arrival` takes over.

## Mapping to Milestones & Two Clocks

- **Milestones (`STAGES` & `LAMPS`: `gpu`, `island`, `world`, `shaders`, `ready`):**
  - `start` (`0.04 -> 0.10`): the wisp appears far across the open Atlantic swell (~38 m), trailing a slender golden reflection thread down the moving waves.
  - `gpu` (`0.20`), `island` (`0.36`), `world` (`0.70`), `shaders` (`0.86`), `ready` (`1.00`): each real milestone triggers a closed-form cubic hop (`0.55 s`) closer across the sea in perspective (`28 m -> 19 m -> 10 m -> 7.2 m -> 5.6 m`), dips the wisp briefly (`~0.27 s`) to kiss the water, spawns an expanding physical circular wave-ring perturbing the ocean normals and catching golden light on its crest, and leaves a quiet kindled wake-spark bobbing on the swells behind the wisp.
  - Between milestones, `createProgressClock` drifts asymptotically toward 85% of the stretch to the next milestone (`driftAfter`) without ever reaching it — purely as a closed-form function of wall-clock timestamps (`performance.now()`), so a 300 ms main-thread stall never causes a jump, accumulation bug, or visible freeze.
  - **2.6 s fast load:** frame 0 is already alive; the five milestones fire in brisk succession, creating overlapping nested ripple-rings behind the approaching wisp before it sweeps directly onto `wispRise(cat)` and parts the sea over `1.55 s`.
  - **20 s slow phone:** rolling swells, wind-drifting clouds, raindrop rings, sun/moon glitter, and the wisp's lateral sway + asymptotic glide keep the sea continuously alive without faking milestones, while the trail of bobbing wake-sparks behind the wisp makes real progress unmistakable.
- **Performance & Fallbacks:**
  - Single WebGL2 full-screen pass capped at `1.8M` pixels and strictly gated at `<= 30 fps` (`FRAME_MS = 30`), skipping `tableA` reads outside weather cross-fades.
  - `prefers-reduced-motion: reduce`: paints a single still frame of the same ocean and sky (`STILL_TIME = 2.4`), runs no animation loop, and uses a plain `0.9 s` CSS cross-fade on `leaving`.
  - Without WebGL2: sets `data-fallback` to reveal the static `--veil-sky` CSS gradient and CSS wisp/lamps, avoiding any pre-paint flash of DOM dots when WebGL2 is available.

## Test Updates

- In `tests/loading-screen.test.js`, updated `the light's way` (`wayAt`) from decreasing toward the horizon (`at < last`) to increasing from near the horizon toward the shore (`at > last && at < 1`), because the wisp now approaches across the sea from the open horizon toward `wispRise(cat)` instead of retreating and reversing at hand-over.
- Added unit tests for shader GLSL sanity (balanced braces/parens, zero local-variable shadowing of helper functions, all JS uniforms declared), `createProgressClock` stall resilience and non-faking drift, 3D projection framing on phone portrait (`375/812`) and wide desktop (`16/10`, `21/9`), and WebGL2 30 fps gating, premultiplied-alpha reveal, reduced-motion still framing, and context disposal.

## What Worries Me (Check First in the Film)

1. **Wave contrast & horizon join across all 6 hours / 5 weathers:** Because I could not see live frames, the Fresnel gloss (`0.62`), swell steepness (`0.155` primary amplitude), and horizon blend band (`negY ∈ [0.0015, 0.032]`) are tuned analytically. Watch dusk and overcast closely: if foreground swells look too calm or too steep, or if there is any faint tonal seam 10–15 px below the horizon line where `seaDir(ray)` hands off to the wave reflection, those three constants are the first dial to turn.
2. **Noon wisp & wake-spark legibility vs. night restraint:** Daylight ocean reflections can wash out small golden lights, whereas night amplifies them under `tone_curve`. Check clear noon (can you still clearly read the approaching wisp, its ripples, and wake-sparks?) and clear night (do the glints and specular path stay restrained and photographic without turning into glow soup?).
3. **Meniscus rim & sky hand-over timing during `leaving`:** The tide-aperture expands from `uWispTarget` over `1.55 s` while the sky dissolves over `0.06..0.76`. Watch the filmed hand-over frame-by-frame to verify (a) no visible seam where the sea meniscus meets the horizon line, (b) the meniscus sheen reads as translucent receding water rather than a ring graphic, and (c) the veil's wisp hands off smoothly to the real Three.js wisp without a brief double-dot or early fade.
4. **Cloud deck & raindrop tuning:** The zero-mean 3-octave sky cloud modulation (`0.09..0.15`) and raindrop ripple amplitude (`0.16`) should read as subtle natural atmosphere without looking procedural or noisy on overcast/storm frames.
5. **Fast-load ring overlap:** On a ~2.6 s load, `gpu`, `island`, `world`, `shaders`, and `ready` may land within ~2 s of each other; verify the five wave-rings and bobbing wake-sparks look gracefully spaced rather than crowded when the real camera pitch arrives at `world`.

## Round 2 Refinement (From Filmed Frames)

Filmed evidence in `LOADING-FRAMES/1-four-skies-and-reveal.jpg`, `2-dusk-every-100ms.jpg`, and `3-noon-every-100ms.jpg` showed five specific defects; each is addressed directly:

1. **Crisp near rings & real lantern optics (no fried-egg plates):**
   - Removed the broad `pow(16)` specular lobe, the 3 m diffuse water puddle (`subW`), the wide milky additive ring glow (`ringCrest`), and the diffuse wake puddles (`wakePool`) that turned rings inside ~10 m into milky beige plates.
   - Kept the lantern's water reflection strictly sharp (`pow(480)` primary crest glint + `pow(140)` tight shoulder, fast falloff `1 / (1 + 0.30 d + 0.028 d^2)`) so only thin ripple crests facing the lantern catch warm gold, with dark water between every crest.
   - Scaled ring packet width with distance (`clamp(0.11 + 0.014 * dist, 0.12, 0.48)` m) and faded near rings faster (`smoothstep(4.5 + 0.25 * dist, 1.2, d)`) so rings at 5–8 m hold the same crisp, slender concentric standard as the far rings at 400–1000 ms. Tightened the wisp core scale (`0.0085..0.015`) so nothing larger than a few percent of the frame approaches white.

2. **Foreground ripple texture & broken reflection slivers (no pale moon wedge):**
   - Expanded the ocean from 6 waves (stopping at `lambda = 1.1 m`) to an 8-octave golden-angle (`137.5°`) Phillips-like dispersion cascade down to `~28 cm` capillary wind-ripples (`k = 22.5`, band-limited by pixel footprint `k^2 * fp^2`). This fills the lower half of the frame with live moving wind-ripples right up to the lens and breaks the reflection column into a chain of horizontal golden slivers instead of a smooth smear.
   - Replaced the night moon's broad `pow(28)` cone (which lifted out of the dark-adapted tone toe as a hard-edged pale wedge) with sharp micro-glint specular (`pow(480) * 1.15 + pow(120) * 0.05`) so moonlight breaks into delicate silver slivers across dark ripples.

3. **OffscreenCanvas Web Worker (`src/loading-worker.js`) so stalls never freeze the sea:**
   - Added `src/loading-worker.js` and shared `createSceneLoop` in `src/loading-scene.js`. When `Worker` and `canvas.transferControlToOffscreen` are available (and not under reduced motion), the veil runs its 30 fps WebGL2 loop off the main thread so the ocean, ripples, and approaching wisp keep moving smoothly right through the ~1 s island build stall.
   - Main thread sends only small messages (`init`, `table`, `milestone`, `view`, `resize`, `leave`, `dispose`) stamped with a shared monotonic epoch clock (`performance.timeOrigin + performance.now()`) so milestones and hand-over stay in exact step.
   - On completion (`finish`), main thread sends `dispose` so the worker cancels its loop, calls `WEBGL_lose_context`, replies `disposed`, and closes (`self.close()` + `worker.terminate()` with a 60 ms safety fallback). Where OffscreenCanvas/Worker is missing or fails, falls back cleanly to main-thread `createSceneLoop` or the CSS veil.

4. **Faster, unified, crisp hand-over (`0.78 s`):**
   - **One unified shape across the horizon:** Removed the separate `skyA` / `seaA` split in the reveal block (`ab` no longer splits reveal alpha), so the opening crosses the horizon as a single continuous fluid boundary with zero horizontal seam across boulders and trees.
   - **Clear water edge with thin light line, sharp world inside:** Tightened the transition band from `0.16..0.30` (a dark blurry smudge) down to `0.022..0.038` with subtle continuous angular water undulation and a crisp ~8 px horizon/gold meniscus line right on the receding edge — leaving the world immediately razor-sharp inside the opening.
   - **~0.8 s reveal & unblocked input:** Shortened `REVEAL_SECONDS` from `1.55 s` to `0.78 s`, `finish` from `1.6 s` to `0.84 s`, the shader-settle safety cap in `ready()` from `650 ms` to `300 ms`, `.veil-title` hand-off delay to `0.50 s`, `.loading-screen::after` vignette fade to `0.5 s`, and `invite` delay to `800 ms`; `pointer-events: none` applies the instant `leaving` starts so first input is never held back.

5. **Source size trimmed cleanly under budget:**
   - Removed features the eye did not miss in the filmed frames: procedural 3-octave sky cloud noise, spherical Moon disc normal shading, procedural star grid, 2-layer raindrop grid (rain now roughens ocean wind-chop directly), wisp trail segment, and floating wake-spark dots (`uWakes`). Replaced fixed wave tables with the 8-octave golden-angle loop and packed colour uniforms into `uC[4]`.
   - Total production source across `src/loading-scene.js` (~18.9 KB), `src/loading-worker.js` (~1.6 KB), `src/loading-screen.js` (~16.5 KB, down ~11.1 KB from original), `src/loading-sky.js` (+0.5 KB), and `index.html` (+0.1 KB) is **~10.0 KB net added** over the original baseline (within the ~12 KB limit), even with the full OffscreenCanvas Worker added.

### Remaining Round-2 Worries (Check in Next Film)
- **Worker first-paint latency on cold load:** Transferring `OffscreenCanvas` and booting a module Worker adds a small startup hop (~20–60 ms) while the matching `--veil-sky` CSS gradient holds the screen. Watch frames `100–300 ms` to verify the hand-in from `--veil-sky` to the worker's first living-ocean frame feels immediate and seamless.
- **Foreground ripple steepness & shimmer:** Going down to `28 cm` ripples (`k = 22.5`) adds crisp foreground texture; verify in motion at 30 fps that foreground wind-ripples read as fluid water rather than busy high-frequency flicker on 1x DPR displays, and tune `0.65` in the footprint filter or `a *= 0.62` if needed.
- **Reveal rim brightness at noon vs. night:** The crisp meniscus highlight (`mix(0.55, 0.95, night)`) is ~8 px thin; check noon (is the water edge clearly visible against bright sand?) and night (does it stay delicate and photographic?).

## Round 3 Polish (From Round-2 Film)

Small targeted refinements based on `LOADING-FRAMES/4-round-two.jpg` and `5-round-two-dusk-every-100ms.jpg`:

1. **Shore-wash sea reveal & clean sky cross-fade:** Replaced the circular marker-like outline with an anisotropic sheet of water running out sideways and toward the viewer first (`vec2(dv.x * asp * 0.44, dv.y > 0 ? dv.y * 0.56 : dv.y * 1.35)`), perturbed by multi-scale wave scallops, a soft wet fade (`~50 px`) on the sea side, and thin broken foam-lace patches that only catch light where they face the sun or wisp (and drop to nothing in between). Above the horizon, the matching skies cross-fade smoothly (`0.02..0.48`) with no edge at all, joined smoothly into the far ocean strip (`horJoin`).
2. **Faster first ocean frame:** Removed all imports from `src/loading-scene.js` so `src/loading-worker.js` pulls only one tiny module (no `loading-sky.js`, `sunlight.js`, or `tone-glsl.js`), booted the OffscreenCanvas Worker at the top of `createLoadingScreen()` *before* `skyAt()` / `skyTable()` so GL compiles in parallel, deferred `cssSky()` on GPU paths, and shortened the canvas fade-in from `0.35 s` to `0.14 s`.
3. **Display rate up to 60 fps at <= 1.0M pixels:** Lowered `MAX_PIXELS` from `1.8M` to `1.0M` and `FRAME_MS` from `30` to `15` ms so 60 Hz displays render every vblank and 120 Hz displays cap cleanly at 60 fps.
4. **Slow-phone awakening before `main.js` arrives:** Over `0..10 s`, swell amplitude (`0.80 -> 1.12` with slow 15 s ocean wave-set breathing) and the wisp's broken water-reflection strength (`0.76 -> 1.24`) gradually gather presence without advancing progress or faking milestones.


