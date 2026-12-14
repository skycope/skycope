# Architecture review

14 December 2026 · `magic-round2` at `588a6ed` · read-only source review

**Method and limits.** Everything here comes from reading files, grep and short Node one-liners. No browser, dev server, build or test run was used, so there are no frame times in this document. Line counts are `wc -l`. "Classic" is the default renderer (WebGPU sea and sky under a Three/WebGL land canvas). "Unified" is `?renderer=unified`.

**The five findings that matter most**

1. **WebGL buys no compatibility.** Without WebGPU the site shows a static fallback (`src/main.js:599`, `src/main.js:1557`). The WebGL land canvas only runs on machines that already have WebGPU. Keeping it is a cost with no audience.
2. **Most "objects do not sit in the water" complaints are structural in classic.** The sea cannot see land depth, so every wet object carries its own hand-made waterline fake (section 3). The unified path already has real depth in the water pass (`src/shaders/water.wgsl:55-66`, `src/shaders/ocean.wgsl:219-235`).
3. **There are two lighting models and they have drifted.** Fog, wind, shadow reception and tone proximity all differ between the renderers (section 1.3).
4. **Animals never cast or receive sun shadows in classic.** No file under penguins, seals, whale, shore-life, critters, fauna or animal-forms sets `castShadow` or `receiveShadow`; they get a black ellipse instead (`src/animal-forms.js:667`). This is the cheapest large realism fix in the repo.
5. **One rock has six separate representations** (mesh, collision tile, placement footprint, sea twin, bedding shape, occluder), built at different detail levels. The same pattern explains why the cat keeps getting into things (section 5).

---

## 1. Map

### 1.1 Size

| Area | Files | Lines |
|---|---:|---:|
| `src/**/*.js` | 115 | 43,791 |
| `src/shaders/*.wgsl` | 18 | 4,565 |
| `tests/` (top level) | 50 | 6,224 |
| `scripts/` | 51 | 6,494 |
| `index.html` (973 lines are inline CSS) | 1 | 1,209 |
| `docs/review/` tracked files | 980 of 1,353 tracked files in the repo | about 170 MB |

### 1.2 Modules by subsystem

"In" is the number of `src` files that import the module. Hubs are in bold.

| Subsystem | Modules (lines) | Notes |
|---|---|---|
| Shell and loop | **`main.js` (1,595, imports 39)**, `quality.js` (270), `loading-screen.js` (536), `loading-sky.js` (413), `weather.js` (71), `weather-panel.js` (163), `astronomy.js` (89), `review-fixtures.js` (83), `stability-log.js` (42) | `startAtmosphere` is one function of about 400 lines. `state` has 84 distinct fields. |
| Sea and sky, WGSL | `ocean.wgsl` (1,390), `wake.wgsl` (471), `sea-magic.wgsl` (393), `sky.wgsl` (372), `night.wgsl` (316), `phenomena.wgsl` (316), `rocks.wgsl` (279), `water.wgsl` (253), `clouds.wgsl` (160), others (615) | One language, real `import`/`export fn` through `@vgpu/wgsl`. The cleanest part of the codebase. |
| Sea and sky, JS twins | `sea-surface.js` (232), `wake.js` (208), `wave-modes.js` (111), `swell.js` (33), `shore-textures.js` (44), `land-field.js` (165), `cloud-transmission.js` (47), `sunlight.js` (261), `sky-events.js` (688), `stars.js`, `star-catalog.js` | CPU copies of shader maths so the land canvas can agree with the sea. |
| Land scene | **`landscape.js` (1,109, imports 28)**, **`forest.js` (3,239, 170 k chars, imports 18)**, `vegetation.js` (1,548), `plant-forms.js` (575), `near-ground.js` (442), `instance-lod.js` (319), `rocks.js` (456), `terrain.js` (123, in 43), `ground-detail.js`, `habitat.js`, `surf.js` (338), `precipitation.js`, `motes.js`, `lens.js`, `prewarm.js`, `mesh-profiler.js`, `tone-glsl.js` | `forest.js` lines 423 to 1655 are GLSL string constants (about 1,230 lines, 24 chunks). `patchMaterial` takes 14 boolean or numeric flags (`src/forest.js:1676`). |
| Unified renderer | `gpu-world.js` (414), `gpu-world-shader.js` (328), `gpu-fauna.js` (294), `gpu-cat.js` (278), `gpu-ground.js` (212), `gpu-spray.js` (209), `gpu-plants.js` (189), `island-timer.js` (75) | 1,999 lines. Walks Three's scene and re-derives everything. |
| Cat | `cat.js` (1,301), `cat-coat.js` (887), `cat-body.js` (788), `cat-ground.js` (761), `cat-rig.js` (145, in 8), `cat-worker.js` | |
| Movement and solids | `walker.js` (1,475, in 6), `blockers.js` (249, in 9) | Section 5. |
| Animals | `animal-forms.js` (940, in 7), `penguins.js` (737), `seals.js` (624), `shore-life.js` (555), `critters.js` (556), `fauna.js` (406), `whale.js` (361), `wildlife.js` (151), `fireflies.js` (362), `animal-worker.js` | |
| Places and boat | `place-kit.js` (836, in 9), `place-shore.js` (755), `place-lighthouse.js` (450), `place-milkwood.js` (438), `place-wreck.js` (280), `place-layout.js`, `place-home.js`, `place-rocks.js`, `places.js` (375), `boat.js` (824), `boat-dynamics.js` (620), `boat-ride.js` (615), `boat-forms.js` (569), `boat-launch.js` (275), `boat-jellies.js` (209), `archipelago.js` (526) | |
| Story and magic | `wisp-mind.js` (1,040), `journey.js` (880), `land-magic.js` (553), `moments.js` (514), `wisp.js` (407), `thread.js` (336), `waking.js` (251, in 7), `quest.js`, `discoveries.js`, `magic.js`, `sea-sky-magic.js`, `photo-mode.js`, `wisp-route.js`, `affordances.js` (140, in 0) | About 5,400 lines. |
| Sound | `sound/` 15 files (3,849), `score.js` (441), `calls.js` (302) | Self-contained behind `sound.js`. Leave alone. |

### 1.3 Why the hubs are hard to change

| Hub | What makes it hard | Evidence |
|---|---|---|
| `forest.js` | Four jobs in one file: plant and ground scene building, all classic land shading as string patches, LOD packing, and collision and occlusion data. | `createForest` is lines 60 to 556. GLSL constants 423 to 1655. `obstaclesFor` 2027, `rockSurfaces` 2053, `packLod` 3021. |
| `forest.js` shading | Shaders are assembled by `String.replace` on Three's internal chunk names. A Three upgrade that renames a chunk fails silently (replace of a missing string is a no-op). | 9 `onBeforeCompile` sites in `forest.js`, 31 across `src`, plus 13 `ShaderMaterial`s. `patchMaterial` needs a hand-built cache key (`src/forest.js:1680`). |
| `landscape.js` | Owns the WebGL renderer, the frame, shadows, environment map, MSAA resolve and every subsystem's update order. It monkey-patches `renderer.shadowMap.render` to slice shadow refresh. | `src/landscape.js:232-240`, `682-717`, `1052-1109`. `render` is lines 365 to 575 with 20 named parameters. |
| `main.js` | Pipelines, input, time, quality governor, weather and both renderer forks live in one module scope. 17 lines branch on `unified` or `native`. | `src/main.js:79`, `713-717`, `749`, `788-791`, `905`. |
| Shared bags | Communication is through untyped bags: a `shared` uniform object (28 distinct keys), `userData` (16 distinct keys), `state` (84 fields). The unified renderer selects shaders by `material.name` strings. | `src/gpu-world.js:10-11`, `src/gpu-world.js:271`. |

### 1.4 Duplicated formulas across the two renderers

| Formula | Classic (GLSL in JS) | Unified (WGSL) | Drifted? |
|---|---|---|---|
| Tone curve | Generated from WGSL by `src/tone-glsl.js:21` | `src/shaders/tone.wgsl:32` | **No.** One source, tested. The best pattern in the repo. |
| Tone "proximity" | Land always gets the full `coastal_grade` (`src/tone-glsl.js:43`) | Grade fades with distance and sky (`src/shaders/water.wgsl:129-130`, `tone.wgsl:94-96`) | **Yes.** Distant land is graded differently. |
| Fog and haze | `1 - exp(-e(e+0.23))`, one colour mix (`src/forest.js:807-821`) | Starts 2 m out, `exp(-h(0.24+0.88h))` per channel (`src/gpu-world-shader.js:317-319`) | **Yes.** Different curve and colour. |
| Wind | `windOffset`: sway, bob, gust, tanh caps (`src/forest.js:446-506`) | `plant_wind`, `plant_motion`: front and ripple model (`src/gpu-plants.js:15-80`) | **Yes.** Two unrelated models. |
| Cat pushing plants | `catPush`, `catTrail[3]`, `PUSH_GLSL` (`src/forest.js:448`, `522`) | `plant_brush`, radius 0.44 m (`src/gpu-plants.js:33`) | **Yes.** |
| Sun shadows | Three PCF, radius 2.2, far fade 24 to 30 m (`src/landscape.js:207-220`, `src/forest.js:1748`) | 4-tap compare, border fade (`src/gpu-world-shader.js:141-154`) | **Yes.** Unified shades every mesh; classic skips animals. |
| Direct and ambient light | Three `MeshStandardMaterial` plus `SKY_SH_GLSL`, `FOLIAGE_GLSL`, occlusion (`src/forest.js:636-793`) | Hand-written sky and bounce mix, Blinn-style specular (`src/gpu-world-shader.js:198-290`) | **Yes.** Different BRDF. |
| Leaf backlight | `FOLIAGE_GLSL` (`src/forest.js:689`) | `back=0.27+0.86*pow(...)` (`src/gpu-world-shader.js:270`) | **Yes.** |
| Ground surface | `GROUND_COLOUR_GLSL`, 480 lines (`src/forest.js:829-1309`) | `ground_surface`, whole file 212 lines (`src/gpu-ground.js`) | **Yes.** Unified is a reduced copy. |
| Rock surface | `ROCK_COLOUR_GLSL`, 165 lines (`src/forest.js:1309-1474`) | `stone_surface` plus a toe block in `fs` | **Yes.** |
| Cat coat | 887 lines (`src/cat-coat.js`) | 278 lines (`src/gpu-cat.js`) | **Yes.** |
| Animal pose and paint | `DEFORM_GLSL`, `PAINT_GLSL` (`src/animal-forms.js:567-590`) and per-species strings | `fauna_pose`, `fauna_skin` (`src/gpu-fauna.js`) | Not compared line by line. Two copies exist. |
| LOD cross-fade | Bayer dither (`src/instance-lod.js:303`, `src/forest.js:3107`) | MSAA sample mask (`lod_mask`) | **Yes** by design. |
| Spray | `ShaderMaterial` points (`src/cat-ground.js:499`) | `src/gpu-spray.js` | Two copies. |

Separate from the renderer split, classic also needs JS and GLSL twins of sea maths so the land canvas can agree with the water: `sea-surface.js` (the "CPU twin of the water pass"), `SWASH_GLSL` in `src/surf.js:9`, `shoreRockData` in `src/rocks.js:332` feeding `rocks.wgsl`, and `toneAdapt` in `src/tone-glsl.js:49`.

---

## 2. Debloat list

Ranked by lines removed per unit of risk. "Safe now" means it can be deleted today without touching files the six running agents are editing (boat and wildlife, lighting, perf and startup, rocks and coast, loading screen).

| # | What | Evidence | Size | Risk | Safe now? |
|---|---|---|---:|---|---|
| 1 | November evidence folders under `docs/review/`: `cat`, `grade`, `integration`, `movement`, `pare-back`, `places`, `stability`, `story`, `vegetation`, `waking` | All last touched 14 or 15 Nov. `HANDOVER.md:8-10` marks November as superseded. Screenshots and strips. No test or `src` import reads them. Three text links break and should be removed with them: `docs/design/cat-face.md` (one PNG), `README.md` (stability folder), a comment in `src/waking.js`. `scripts/stability.mjs` writes into `stability/` and will recreate it. | 540 files, about 126 MB | None at runtime. History keeps them (pack is 408 MiB either way). | **Yes** |
| 1b | `docs/review/sound` | **A test reads it**: `tests/audio/animals.test.js:17` loads `docs/review/sound/animals/before.json`. Three scripts also read or write there. | 129 files, 6 MB | Deleting it breaks the suite. | **No.** Move `before.json` into `tests/audio/` first. |
| 2 | Same, for `docs/review/boat`, `loading`, `perf` | Same dates. | 299 files, about 35 MB | None at runtime. | **Hold** until the boat, loading and perf agents land, in case they add files there. |
| 3 | Unreferenced scripts: `probe-alloc.mjs`, `probe-alloc-parts.mjs`, `probe-alloc-sites.mjs`, `probe-camera.mjs`, `probe-camera2.mjs`, `probe-compiles.mjs`, `probe-pin.mjs`, `probe-pin2.mjs`, `places-probe.mjs`, `places-sweep.mjs`, `place-counts.mjs`, `story-probe.mjs`, `story-strips.mjs`, `waking-strips.mjs`, `pulse-burst.mjs`, `grade-quick.sh`, `grade-sheets.sh` | Zero mentions of the filename in `package.json`, `README.md`, `HANDOVER.md`, `docs`, `tests`, `src`, other scripts. All dated 14 or 15 Nov. | 17 files, 735 lines | None. | **Yes** |
| 4 | `scripts/boat-review.mjs`, `scripts/loading-before-colours.mjs` | Zero references, same dates. | 259 lines | None. | **Hold** (boat and loading agents' area). |
| 5 | `src/affordances.js` with `tests/affordances.test.js` and `docs/design/affordances-wiring.md` | No `src` file imports it. Only its own test does. The places still emit `affordances` data that nothing in the game consumes. | 264 lines | Low. It is an unwired design, not dead data. Decide: wire it in session 3 or delete. | **Yes** (delete module and test; keep the data arrays in place files). |
| 6 | Unused exports | No reference anywhere in `src`, `tests`, `scripts`: `createDawnLapse` (`src/moments.js:505`), `MAGIC_OVERRIDE_ID` (`sea-sky-magic.js`), `CUE_IDS` (`sound/catalog.js`), `STEP_MAX_SECONDS`, `estimateCentroid` (`sound/patches.js`). | about 30 lines | None. | **Yes** |
| 7 | Unused exports in agent-owned files | `hurricaneLantern` (`src/place-shore.js:678`), `PENGUIN_EVENTS`, `SEAL_EVENTS`, `SHORE_EVENTS`, `WHALE_EVENTS` | about 60 lines | None. | **Hold** (boat, wildlife, coast agents). |
| 8 | `HANDOVER.md` lines 8 to 157 and `REALISM-PLAN.md` | `HANDOVER.md:10` says the archive is superseded. `REALISM-PLAN.md` last changed 30 Sep. It lists two branches as unmerged that are now merged (`a71103aff…`, `a3b804cfa…`). | about 630 lines | None. | **Yes** |
| 9 | 86 further exports used only by their own file or only by tests | Scan result: 79 "exported but only used internally", 95 "used only by tests or scripts". | 0 lines, but drop the `export` on the 79 | None. | Not urgent. Do per file when touched. |
| 10 | One renderer's worth of code (see section 3) | If unified wins: the classic land shading (about 1,230 lines of GLSL in `forest.js`, `patchMaterial`, `tone-glsl.js`, `lens.js`, `prewarm.js`, `mesh-profiler.js`, MSAA and shadow slicing in `landscape.js`, most of `cat-coat.js`) and the sea's analytic twins (`rocks.wgsl` 279, `shoreRockData`, `shore-textures.js`, boat and animal waterline cuts). If classic wins: `gpu-*.js` and `island-timer.js` (1,999 lines), 284 lines of tests, 37 fork lines. | 2,300 to about 4,500 lines | High. This is the architectural decision. | **No.** After the session 1 measurement. |

**URL switches.** Found: `seed`, `weather`, `renderer`, `fps`, `audition`, `perf`, and under `perf`: `review`, `at`, `minutes`, `sky`, `magic`. Every one has a live reader (`src/main.js:68,79,228,1477`, `src/random.js:3`, `src/review-fixtures.js:10-38`, `src/sky-events.js:682`, `src/magic.js:130`, `index.html:1205`). None is dead. `renderer` goes when one renderer is deleted.

**Root clutter (not mine to delete).** `library-read-cdenjo7n/` is an empty untracked directory. `How Health Ministries Buy AI.png` is an untracked file unrelated to the project. `.git/objects/pack/tmp_pack_5p7UvW` is reported as garbage by `git count-objects`.

**Features that cost complexity for little, to review rather than delete blind**

| Feature | Cost | Why it is questionable |
|---|---|---|
| Sliced shadow refresh | Monkey-patches Three internals (`src/landscape.js:232-240`, `682-717`) | Exists only because the whole map is redrawn. A frozen-caster map would be simpler. Goes away with classic. |
| Sea's analytic rocks | `rocks.wgsl` (279), `src/rocks.js:326-455`, `shore-textures.js`, limit of 160 rocks | A second model of every shore rock, at a different detail level from the mesh. Replaced by depth in a single renderer. |
| Per-object waterline fakes | Boat samples nine sea heights on the CPU (`src/boat.js:23-31`); cat carries five water uniforms (`src/cat-coat.js:100-110`); animals carry a per-instance `waterline` (`src/animal-forms.js:343`); ground fades with noise (`src/forest.js:1977-1988`) | Four solutions to one problem. All replaced by depth. |
| `wisp-mind.js` | 1,040 lines for the guide light, the largest gameplay module | Sky asked to pare back confusing elements. I could not play it, so this is a flag, not a verdict. |
| `forest.js` LOD packing | `packLod`, `fitPackedBounds`, `instance-lod.js` (about 700 lines) | Earns its keep (3,701 draws for 18.7 M submitted triangles over 20 views, `docs/review/performance-pass.md`). Keep, but move out of `forest.js`. |

**Branches and worktrees (list only, nothing deleted)**

| Group | Count | Names |
|---|---:|---|
| Local branches merged into `magic-round2` | 59 | `cat-realism`, `cat-surge`, `colour-foliage`, `efficiency-pass`, `lighting-realism`, `loading-review`, `magicmaxx`, `master` (local, 14 Nov), `ocean-realism`, `perf-sweep`, `realism-100x`, `realism-pass`, `rock-contact`, `splash-dynamics`, `vegetation-realism`, `worktree-realistic-cat`, and 42 `worktree-agent-*` |
| Unmerged | 7 | `backup/local-snapshot-dec13` (1 ahead), `surf-realism` (1, Sep), `vegetation-realism-backup` (3, Sep), `worktree-ocean-pass` (1, Sep), `worktree-agent-a621092322a56c381` (16, Nov), `worktree-agent-acdbb08c1bc920b3a` (11, Nov), `worktree-agent-ad8bf2a036b025614` (5, Nov: the Three WebGPU "slice", 2,353 lines under `src/slice/`) |
| Worktrees | 30, 2.4 GB on disk | 6 are locked at `588a6ed` (the agents running now: `a27ed902`, `a6549564`, `a8ad6dcd`, `ad115be9`, `ae74c0c6`, `af816713`). The other 24 are stale. |
| Remote | 7 | `origin/master` and `origin/magic-round2` are both at `588a6ed`, the same as local `magic-round2`. Local `master` is stale at `9084787`. Also `colour-foliage`, `ocean-pass`, `perf/wake-bounds-14`, `realism-100x`, `realism-pass`. |

---

## 3. The two-renderer question

### 3.1 What classic cannot do, by construction

In classic the sea is a full-screen WGSL pass that receives a 1×1 empty texture where land depth would be (`src/main.js:788-791`), and the land is a transparent WebGL canvas stacked on top. The sea knows the island only as an analytic height function, a low-resolution height and albedo field (`src/shore-textures.js`), and up to 160 rocks described by sixteen waterline radii each (`src/shaders/rocks.wgsl:1-6`, `src/rocks.js:326-333`).

| Sky's complaint | Structural in classic? | Why |
|---|---|---|
| "Objects don't interact nicely with the environment in terms of translucency" | **Yes** | Water cannot tint, refract or absorb anything on the land canvas. Submerged legs, hulls and rocks are cut or painted per object instead. |
| "Splashes and water on rocks are this low-res token option" | **Mostly yes** | Foam collars come from sixteen radii per rock at calm sea level, not from the mesh. Spray is drawn on the top canvas, so it can never pass behind a wave or soften where it meets water. Only 160 rocks, the cat and the hull exist for the sea at all. Animals and place props leave no mark on it. |
| "The character glitches into other objects" | No | Collision data, not rendering. Section 5. |
| "Assets feel a bit 2D, low-quality video game" | Partly | Missing shadows on animals, no normal detail and coarse meshes are fixable in either renderer. No whole-frame effects (ambient occlusion from depth, depth of field, temporal anti-aliasing) is structural: two canvases cannot share a post pass. |
| Land and sea edges shimmer or halo | **Yes** | Land is resolved from MSAA in WebGL, then alpha-blended by the browser over a sea canvas at a different resolution. The sea is also shaded behind land that will cover it. |
| Fog, exposure and grade do not quite match between land and sea | **Yes in practice** | Two implementations (section 1.4). Sharing by code generation works for tone only. |
| Reflections of the real island in the water | **Yes** | The sea reflects the low-resolution land field (`src/shaders/ocean.wgsl:626-637`), never the rendered scene. |

### 3.2 Do the three existing documents hold up?

| Document | What it gets right | Where the reasoning fails |
|---|---|---|
| `render-cost.md` | Specific and checkable. Unified allocates 108.8 MiB of mesh targets at 1080p against 59.2 for classic, shades 26% to 86% more pixels than classic on a phone, and its first quality step on light devices does nothing. These are the most likely causes of the slow rollout. | It is a memory and pixel model. It says so itself. Nobody has yet read real GPU pass times. |
| `performance-pass.md` | Honest about limits ("no measured frame rate"). The pass timer added in `588a6ed` is the right tool. | Its ranked experiments 1 to 4 add machinery to the unified path before anyone knows what that path costs. Order is wrong: measure first. |
| `sky-engine.md` | Correct that Rust, workers or an engine swap have no evidence behind them. Main-thread work was 1.8 to 2.6 ms of a 16.7 ms frame. | It judges a renderer change **only on speed** and demands a 20% p95 gain to justify migrating. A single renderer is not mainly a speed project. Its case is shared depth and half the shading code. The right gate is "no slower than classic at equal pixels, and it deletes N lines". Under the document's own gate the two-canvas design can never be retired. |
| `docs/handover/slice-spec.md` (November) | Proved Three's `WebGPURenderer` can run on the sea's device and hand colour and depth to a WGSL pass. | It rejected a hand-written renderer because that "would rebuild skinning, shadows, instancing and materials". Those have since been built (`src/gpu-world.js:287-291` skinning, shadow pipelines at `compile(true)`, instancing at `instances`). The reason no longer applies. |

All four share one gap: no number from a real GPU. The rollback itself has no trace (`docs/review/world-quality.md:7`).

### 3.3 Options

| Option | What it takes | Effort | Risk | Unlocks |
|---|---|---|---|---|
| **(a) Finish the hand-written unified path, delete WebGL** | Fix cost first (below). Then port what it drops today: it skips every `ShaderMaterial` it has no kind for and every multiplicative decal (`src/gpu-world.js:278`), so place weathering (`place-kit.js`), boat shading, contact shadows, paw prints and several point effects need WGSL versions. Bring `gpu-cat.js` (278 lines) up to `cat-coat.js` (887). | 4 to 6 sessions | Medium to high. It failed in production once, cause unknown. We own a renderer. | Everything in 3.1. One shading language shared with the sea. |
| **(b) Three `WebGPURenderer` and TSL** | Rewrite 31 `onBeforeCompile` sites and 13 `ShaderMaterial`s as node materials. Start from branch `worktree-agent-ad8bf2a036b025614` (WIP, unmeasured). | 5 to 8 sessions | High. Unknown draw overhead at about 3,700 draws a frame. Land would be in TSL and sea in WGSL, so still two shading languages. Tied to a fast-moving part of Three. | Everything in 3.1, plus ready-made post passes (ambient occlusion, depth of field, temporal AA). |
| **(c) Keep classic, add a WebGPU depth-only prepass of the land for the sea** | Reuse the existing shadow pipeline (`vsShadow`, `fsShadow`) from the camera's view at half resolution. Feed `worldLayer.w`. | 1 to 2 sessions | Low to medium. Geometry is submitted twice. Vertex animation must match exactly in GLSL and WGSL or edges halo, so wind, fauna pose and cat skinning stay duplicated for good. | Contact foam from real silhouettes, soft shoreline, correct depth absorption of the seabed. **Not** refraction or tinting of land pixels, not soft spray, not post effects. |
| **(d) Recommended: (a), restructured, with (c) as the fallback** | Same destination as (a), but change two things. First, a cost gate before any porting. Second, replace the `kind` number switch and `material.name` lookup with a small registry in which each asset module exports its WGSL surface function, vertex packer and collider together. Three stays as a maths and scene-graph library only. | 4 to 6 sessions | Medium. The gate removes the main risk early. | As (a), and section 5's single-source colliders fall out of the same registry. |

**Why (d) over (b).** The hand-written path already draws most of the triangles (forest, ground, rocks, cat, animals, spray, far islands) and already composites through real depth. Its shaders can import the sea's own WGSL functions for haze, tone and wetness, which ends the drift in section 1.4 by construction. Option (b) discards 2,000 working lines to rewrite about 4,500 lines of GLSL into a third dialect.

**Why not stay on (c).** It fixes about half of the water complaints and makes the duplication permanent. It is the right fallback if the gate fails.

**The gate (session 1).** On a real Mac and a real iPhone, with `?renderer=unified&perf` and `window.skycope.passReport()`:

1. Give unified the same pixel budget as classic (it currently bypasses the light sea cap, `render-cost.md`).
2. Drop the mesh targets from 4× MSAA on two colour targets (76 bytes per pixel) to 2× or to 1× with alpha-to-coverage on leaves.
3. Remove the no-op quality step.
4. Compare p50, p95 and p99 on the same route at equal pixels.

Pass means unified p95 is no worse than classic. If it fails after those three fixes, stop, take option (c), and delete `gpu-*` shading.

---

## 4. Why things look "2D" or low quality

### 4.1 How each asset class is built

Vertex and triangle counts are from running the geometry builders in Node.

| Asset | Construction | Detail | Shading inputs | Shadows (classic) |
|---|---|---|---|---|
| Rocks | Displaced sphere, 5 variants (`src/rocks.js:232`) | 500 triangles at detail 4. Drawn at detail 12 near, falling to 2 at 55 m (`src/forest.js:3226-3233`). Position and normal only. | No UVs, no normal map. All detail is procedural per pixel (`ROCK_COLOUR_GLSL`). | Cast and receive. |
| Shrubs | Card masses (`shrubMassGeometry`) | 66, 242 or 374 triangles. | **One 256×256 leaf texture for the whole island** (`src/plant-forms.js:321-322`), alpha test 0.37 (`src/forest.js:251`). | Cast and receive. |
| Grasses, reeds, fronds, flowers | Procedural blades (`src/plant-forms.js`) | Tuft 120, reed 168, frond 204, protea 180, pincushion 128, daisy 48, succulent 36 triangles. | Vertex colour only. | Near-ground ring receives, does not cast (`src/near-ground.js:331-332`). |
| Animals | Marching-cubes mesh from blended ellipsoids and capsules (`sculpt`, `src/animal-forms.js:218`), posed by a vertex deform, no skeleton | Penguin and seal 2,000 triangles (1,100 on light devices), whale 1,700, tortoise 1,200, oystercatcher 760 (`penguins.js:55`, `seals.js:54`, `whale.js:47`, `shore-life.js:47,312`). | Vertex paint plus procedural paint, baked vertex AO. No normal map, no feather or fur structure. | **Neither cast nor receive.** Black ellipse blob (`src/animal-forms.js:667`). |
| Animal spray and breath | View-space billboards "lit as a rough ball" (`src/animal-forms.js:744-760`) | One quad each. | No texture, no depth test against water. | None. |
| Cat | Skinned mesh, up to about 7 instanced fur shells by distance (`src/cat.js:992`), 256-wide baked colour (`src/cat-coat.js:25`) | The most developed asset. | Own shadow map (`src/cat.js:168`), contact shadow decal (`src/cat-ground.js:81`). | Casts and receives. |
| Splashes | `THREE.Points` on ballistic paths (`src/cat-ground.js:499`, `732`) | 384 dust grains capped at 7 px. Cat spray 2,048 grains capped at 64 px. Surf 8,192 grains capped at 96 px (`src/surf.js:211`). | Round analytic sprite. No sheet, no flipbook, no refraction. Each grain dies at a stored floor height because it cannot see the water. | None. |
| Foam on rocks | Drawn by the sea from sixteen radii per rock (`src/shaders/rocks.wgsl:1-6`) | 160 rocks at most. | Noise-broken ring (`src/shaders/ocean.wgsl:223-228`). | n/a |
| Open-water foam | Two 512² history planes, four 128² wave cascades (`render-cost.md`) | Adequate. | | n/a |
| Places and boat | Hand-built meshes through `place-kit.js`, procedural weathering in GLSL | | Boat meshes opt out of shadows (`src/boat.js:79-82`). | Mixed. |

Also relevant: the land canvas is capped at 1.5× CSS pixels and 1.94 MP (`src/quality.js:83`). On a 1440×900 Retina screen that is 1762×1101, about 61% of native width (`render-cost.md`). Sun shadows cover a 64 m square and fade out between 24 and 30 m (`src/landscape.js:205-216`, `src/forest.js:1748`).

### 4.2 Upgrades, ranked by visible gain per frame-millisecond and per day

Cost estimates are judgement from the code, not measurements.

| # | Upgrade | Fixes | Frame cost | Days | Renderer |
|---|---|---|---|---:|---|
| 1 | **Real shadows on animals.** Set `receiveShadow` on animal meshes; let the nearest few cast. Keep the blob only beyond shadow range. | Animals look pasted on, sunlit inside tree shade. | Near zero to receive. A few small draws to cast. | 0.5 | Either |
| 2 | **Bake a normal and AO detail layer for animals and rocks at generation.** The animal SDF is still in memory at build time: sample it at 3 to 4 times finer than the mesh and store the detail as a per-vertex bent normal plus a small object-space map. For rocks, bake the detail-12 normals onto the low LODs so silhouettes drop but shading holds. | Smooth "clay" animals, faceted far rocks. | One texture fetch. | 2 | Either |
| 3 | **Leaf texture at 1024² with 3 or 4 species tiles, plus a thickness channel.** Use thickness for transmission instead of the constant backlight term. | Every shrub on the island shares one 256² leaf card. This is a large part of "2D". | One fetch, already present. | 1.5 | Either |
| 4 | **Depth-aware water contact** (foam, darkened wet band, absorption) from the mesh depth instead of sixteen radii. | "Low-res token" water on rocks. Works for every object, not 160. | Replaces existing analytic work. | 2 | Unified or (c) |
| 5 | **Wet-surface response driven by one shared function**: darken albedo, lower roughness, add sky Fresnel on anything recently below the swash line or rained on. Rock and sand have pieces of this (`src/forest.js:1210`); animals, boat and props do not. | Objects look dry while standing in surf. | A few instructions. | 1 | Either, far easier in one language |
| 6 | **Soft, lit spray sheets.** Replace round points with stretched, velocity-aligned quads from a small procedural flipbook (8 frames, baked at load), faded against scene depth, plus a short-lived foam decal where spray lands. | Splashes read as dots. | Fewer, larger sprites. Should be neutral. | 2 | Soft fade needs unified |
| 7 | **Screen-space contact shadows and ambient occlusion from depth** at half resolution. `contact_light` already does this for the water composite (`src/shaders/water.wgsl:238-253`). | Objects float; props lack grounding. | About 1 ms estimated. | 1.5 | Unified |
| 8 | **Refraction and tint of submerged geometry.** Offset the land lookup by the water normal, apply the existing Beer-Lambert term (`src/shaders/ocean.wgsl:231-235`). Delete the boat, cat and animal waterline cuts. | Translucency complaint. | One extra fetch. | 1 | Unified only |
| 9 | **Animal mesh budget by distance.** 6,000 to 8,000 triangles for the nearest three animals, current counts beyond. | Lumpy close-ups. | Small: three objects. | 1 | Either |
| 10 | **Raise the land resolution cap** once the sea is no longer shaded behind land and MSAA is cheaper. | "Low res". | Pays for itself only after the unified cost fixes. | 0.5 | Unified |

Items 1, 2, 3, 5 and 9 can start now on classic and carry over. Items 4, 6, 7, 8 and 10 are the reason to finish one renderer.

---

## 5. Collision and solidity

### 5.1 How it works now

| Mover | Tests against | Where |
|---|---|---|
| Cat body | A circle of radius 0.168 m, a head circle, six chest probes (`src/walker.js:19-39`) | `tryMove`, `src/walker.js:676` |
| Cat vs trees | A circle per tree: `r = height × 0.034 + 0.02` (`src/forest.js:2028-2030`) | `trunkBlocks`, `src/walker.js:714` |
| Cat vs rocks and props | Height tiles, 6 cm cells, top surface only (`rockSurfaces`, `src/forest.js:2053`; `heightTile`, `src/place-kit.js:822`) | `bodyClear`, `src/walker.js:753` |
| Cat vs walls and limbs | Signed-distance primitives: box, cylinder, capsule, roof (`src/blockers.js:26-52`) | `solidBlocks`, `src/walker.js:726` |
| Cat vs shrubs | **Nothing.** Plants bend away within 0.44 m. | `PUSH_GLSL`, `plant_brush` |
| Camera | The same primitives plus trunk tops and canopy spheres | `armReach`, `trunkReach`, `frameShot` in `walker.js` |
| Animals | One capsule each in a moving-body list (`src/wildlife.js:72-77`) | |
| Boat | Hull contact published by `boat-ride.js`; rocks through `rockyAt` in `boat-dynamics.js` | |

### 5.2 Why the glitches keep coming back

43 of 435 commits mention traps, solids, clipping or walking through things. The causes are in the data, not in the solver.

| Cause | Evidence |
|---|---|
| **One object, many shapes.** A rock is drawn at detail 12, collided at detail 7, known to the sea at detail 6, bedded at detail 4, placed as an ellipsoid and occluded as another. | `src/forest.js:3226`, `2054`, `1998`; `src/rocks.js:333`, `146` |
| **Colliders are written by hand beside the mesh.** Each place file lists its own boxes and capsules. The lighthouse has 8, the shore props 8, the wreck 6. When the mesh changes, nothing forces the collider to. | `src/place-lighthouse.js`, `src/place-shore.js`, `src/place-wreck.js` |
| **A tree is a vertical circle.** Leaning trunks, root flares and low limbs have no collider, and the milkwood needed a special roof primitive. | `src/forest.js:2030`, `src/blockers.js:45` |
| **Height tiles only know the top surface.** Overhangs and undercuts become solid columns; gaps between rocks had to be bridged by a special pass. | `bridgeCrevices`, `src/walker.js:1284` |
| **The cat is a circle, the animation is not.** Collision moves one point. Haunches, tail and reaching paws are free to pass through whatever the circle cleared. | `src/walker.js:19-39` |
| **Four mechanisms, four sets of edge cases.** Trunks, tiles, primitives and moving bodies each have their own "allow moving back out" rule. | `src/walker.js:714-737` |
| **Shrubs are not solid at all.** The largest objects the cat meets most often offer no resistance, so the camera and body enter them and the fix is a dither at the lens. | commit `22ee2b4` |

### 5.3 A single-source design

**Principle: every placed thing is built from one description, and the description emits the mesh and the collider together.**

| Piece | Design |
|---|---|
| Description | `{ kind, transform, params }` per instance, already close to what `vegetationLayout` and `rockLayout` return. |
| Shape function | Each kind exports one function that returns the mesh **and** a collision proxy from the same parameters. For SDF-built things (animals, and rocks if rebuilt this way) the proxy is the SDF itself at low resolution. For mesh-built things it is a convex hull or 2 to 6 capsules fitted automatically to the generated vertices. |
| One collision world | Replace trunks, tiles, primitives and bodies with one structure: capsules and convex hulls in the existing 4 m grid (`src/blockers.js:23`). Keep height tiles only as a cache for "what do I stand on", generated from the same proxies. |
| One query | `sweepCapsule(from, to)` returning hit, normal and depth. Cat, camera, animals and boat all call it. The cat becomes two capsules (body, head and neck) so the tail end is covered. |
| Shrubs | Soft colliders: a capsule that slows the cat and pushes the plant by penetration depth. The same number drives the bend shader, so what resists is what moves. |
| Test | A build-time check per kind: sample 200 points on the mesh, assert each is within a tolerance of the proxy. This replaces the trap sweep as the first line of defence. |
| Sea | The sea reads depth (section 3), so `shoreRockData` and its detail-6 copy are deleted rather than unified. |

Migration order: rocks first (most commits, most copies), then trees, then places one at a time, with the old and new worlds running side by side behind a `?perf` flag and a differential test on the existing replay seeds (889, 755, 1847).

---

## 6. Language and engine

JavaScript and WGSL are not the limit. Main-thread work measured at 1.8 to 2.6 ms of a 16.7 ms frame (`docs/review/sky-engine.md`); the frame is spent on the GPU, where the language is already WGSL. Rust or WASM would speed up nothing that is slow. Unity, Godot or Unreal would cost the procedural sky and sea, which are the best part of the site, and a web export many times the size.

Two changes are worth making inside the current stack:

- **One shading language.** Finish on WGSL and delete GLSL-in-strings. This is the "change the language" that actually pays.
- **Type-check the seams.** Add `// @ts-check` and JSDoc types for `state`, the `shared` uniform bag and the place and collider contracts. No build change. It makes agent edits to the hub files much safer.

---

## 7. Order of work for the next three sessions

### Session 1: measure, decide, and take the free wins

| Step | Output |
|---|---|
| Delete debloat rows 1, 3, 5, 6, 8 | About 560 files and 1,650 lines gone, no runtime change. |
| Animal shadows (4.2 item 1) | Visible immediately, on classic. |
| Run the gate in 3.3 on a real Mac and iPhone | Real pass times for classic and unified at equal pixels. |
| Apply the three unified cost fixes and re-measure | A yes or no on option (d). Write the numbers into `README.md`. |

### Session 2: one renderer, or the bridge

| If the gate passes | If it fails |
|---|---|
| Introduce the asset registry (WGSL surface, packer, collider per kind). Port place, boat, decal and point materials. Bring the cat coat to parity. Make unified the default behind a kill switch. | Build the depth-only prepass (option c). Delete unified shading. Wire depth into contact foam and shoreline. |
| Then land 4.2 items 4, 7 and 8 (depth contact, contact shadows, refraction). | Then land 4.2 item 4 only. |
| Start deleting classic: `rocks.wgsl`, waterline cuts, `tone-glsl.js`, `lens.js`, `prewarm.js`. | Keep classic, move the GLSL chunks out of `forest.js` into one file per material. |

### Session 3: solidity and surface quality

| Step | Output |
|---|---|
| Single-source colliders for rocks, then trees (5.3), with the mesh-versus-proxy test | The largest class of "glitches into objects" closed at the source. |
| Two-capsule cat and soft shrub colliders | Body and tail stop passing through things; bushes resist. |
| Baked normal and AO detail for animals and rocks, leaf atlas with thickness (4.2 items 2, 3) | The "2D" look addressed where it comes from. |
| Spray sheets with depth fade and landing decals (4.2 item 6) | Splashes stop reading as dots. |
| Split `forest.js` into scene building, LOD packing and collision data; add `@ts-check` to the hubs | The file agents collide in most becomes three. |

**What I did not verify.** Any frame time. Whether the unified path draws fireflies, motes, rain and the wisp correctly (it routes `Points` to `gpu-spray.js`, which I read only in part). The animal pose and paint twins line by line. Whether `wisp-mind.js` earns its size in play.
