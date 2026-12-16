# Build the Sea — Clipmap Mesh & Frequency-Decoupled Ocean (`SEA-NOTES.md`)

A drop-in WebGPU replacement for the per-pixel Newton ray-marched ocean (`src/shaders/ocean.wgsl` + `src/shaders/water.wgsl`), built for ~¼ of today's sea GPU cost while preserving full visual parity and leaving room for downstream temporal upscaling (jitter, depth, motion vectors) and future realism passes.

---

## 1. What It Does

Today's `water.wgsl` / `ocean.wgsl` executes a monolithic 1,450-line fragment shader on every screen pixel: up to 3 Newton ray-march steps (each re-evaluating `shore_metrics`, 6 analytical swells, and `waves0`), followed by a full-resolution 16-step `land_reflection` march, `archipelago_radiance`, 3-tap sky blur, `seabed` + `caustics`, `rock_traces`, wakes, foam lace, glints, and sky/stars.

The replacement splits geometry, low-frequency transport, sharp surface detail, and sky into lean, specialized passes:

1. **Concentric World-Snapped Clipmap + Horizon Skirt (`src/sea-mesh-grid.js` + `src/shaders/sea-displace.wgsl`)**:
   - **9 nested world-snapped rings** (`dx = 0.125, 0.25, 0.5, 1, 2, 4, 8, 16, 32 m`), each `8 × 8` patches of `8 × 8` quads (`81` verts / `128` tris per patch), plus **32 radial horizon-skirt patches** extending seamlessly from Ring 8's perimeter (`≥ 512 m` from camera) to `~266 km` at `y = 0` (past `ocean.wgsl`'s `-0.0001` horizon cutoff even from a 20 m hilltop).
   - **Zero swimming**: ring origins snap to world coordinates (`S_l = 16 · dx_l`), so turning yaw/pitch, leaning pointer, or bobbing `eye.y` causes **0.000 mm** horizontal vertex motion.
   - **Zero cracks / zero T-junctions**: an alternating-diagonal (diamond) `8 × 8` patch index buffer plus odd-vertex border snapping (`ix &= ~1u` / `iz &= ~1u` on stitched ring outer edges) yields a 100% watertight 3-to-2 stitched manifold across all 4 edges and all 4 corners in **one instanced draw call** (verified edge-by-edge in `tests/sea-mesh-grid.test.js`).
   - **CPU frustum + conservative inland culling**: culls 480 candidate patches in `~0.02 ms` down to `~90–160` visible patches (`~12k–20k` tris, `~7k–13k` verts).
   - **Compute vertex displacement (`sea-displace.wgsl`, `@workgroup_size(64)`)**: runs **once per frame** for all visible vertices, summing cascade-0's 32 modes directly from `modes` (zero dependency on `wavesPass` completing first!) plus the breaking train, 2 shore swells, and 3 groundswells with exact `ocean.wgsl` footprint damping and `smoothstep(0.10, 0.28, -dir.y)` grazing taper. Matches `src/sea-surface.js` `drawn(x, z)` to **0.19 cm at vertices and 0.66 cm across interpolated triangle interiors** even on a steep breaking crest lip (target: `< 1 cm`).
   - **Frame-constant wave-train precomputation**: `packSeaFrame()` computes `wave_phase`, `atan2`, `round`, `sqrt(9.81 * k)`, and wind-turn angles once per frame on CPU, cutting ~25 transcendentals per fragment in both render passes.

2. **Quarter-Resolution Blurred Transport (`src/shaders/sea-transport.wgsl`, `ceil(W/2) × ceil(H/2)`)**:
   - Rasterizes the pre-displaced sea mesh with Reversed-Z (`depth32float`, infinite far plane `z_near = 0.05`) into 2 × `rgba16float` MRT targets:
     - `envRefl` (`@location(0)`): sky reflection (`skyTexture` 3-tap blur + `integrate-dec16` rim-ratio matched `skyTable` fallback + horizon luminance soft-clamp) + `archipelago_radiance` + 16-step `land_reflection` (with `integrate-dec16` `risen` guard & shoreline fade `[-0.35, 0.35]`), plus valid linear distance in `.a` (`0` = sky/invalid).
     - `bedTrans` (`@location(1)`): `seabed` + `caustics` + `seabed_shadows` (gated by `bed_seen > 0.005`), plus `kelp_canopy` in `.a`.
   - Uses an energy-conserving `2×` footprint prefilter (sub-texel ripple slope automatically transfers to `sea.variance`) and keeps **rock-free, hull-free, cat-free** transport extending `1.1 m` further inland (`SHORE_TRANSPORT_CUTOFF = -2.6 m` vs `-1.5 m`) so bilateral upsampling never produces halos around rocks, boat hull, cat, or shoreline.

3. **Full-Resolution Sharp Surface + Hardware Early-Z Sky Pass (`src/shaders/sea-surface.wgsl` + `src/shaders/sea-sky-bg.wgsl`)**:
   - Both run inside **one single render pass** directly onto the display `output` (via a zero-copy `depth32float` attachment wrapper — zero extra full-res color target or copy pass):
     - **Draw 2a (`sea-surface.wgsl`, `depthWrite: true, compare: "greater"`)**: evaluates single-pass `sea_wave_surface`, near `sea_capillaries`, full-rate `rock_sea`, `boat_sea`, `cat_sea`, `movers_sea`, `surf_foam` + 3×3 Voronoi `foam_lace` + `swash` + `swash_line`, full-rate softened `sea_rock_traces` and `hull_mirror`/`hull_sunk`/`hull_shade`, 4-tap valid-weighted depth-bilateral upsample of `envRefl` + `bedTrans` (with horizon-row fallback), crisp wake/rock sky-bend tap, full-rate water-column absorption, Fresnel, GGX sun/moon glitter + sub-pixel glints, foam lighting, bioluminescence, awakened magic (`MAGIC_AWAKE` dual pipelines), aerial perspective, star path, lightning sea reflection, unified Beer-Lambert hook, and `tonemap` + dither.
     - **Draw 2b (`sea-sky-bg.wgsl`, 1 fullscreen triangle at `z = 0.0`, `depthWrite: false, compare: "equal"`)**: Hardware Early-Z skips 100% of drawn sea pixels; runs an ultra-lean 4-texture shader on sky / inland / rock-hidden pixels only.
   - **Faults from today's water NOT copied**:
     - *Hard-edged rock & beach reflection streaks*: `sea_rock_traces` widens the rock reflection lobe with wave roughness (`soft = 0.07 + roughness * 0.45`, `spread = max(roughness * 0.65, 0.04)`, symmetric smoothstep), and `land_reflection` feathers razor-thin grazing beach hits into the rough mirror lobe (`beach_feather`).
     - *Dark stepped shapes under boulders*: `sea_rock_traces` replaces the abrupt `waterline` `own.t = 0` step with a smooth collar transition (`smoothstep(-0.14, 0.14, reach - contact)`), continuous submerged path depth (`0.08 + 0.22 * (1 - within)`), and softer submerged granite albedo blending.
   - **Shoreline fade constants**: left untouched in `src/shaders/ocean.wgsl`; our copy lives at the top of `src/shaders/sea-common.wgsl` (`SHORE_INLAND_CUTOFF = -1.5`, `SHORE_TRANSPORT_CUTOFF = -2.6`, `SHORE_LAND_REFL_MIN = -0.35`, `SHORE_LAND_REFL_MAX = 0.35`, `UNIFIED_DEPTH_MARGIN = 0.14`) for trivial 1-line updates.
   - **TSR / Temporal Upscaler Hooks (no upscaler built)**:
     - `seaMesh.setJitter(jx, jy)` injects sub-pixel NDC jitter into clip-space projection.
     - `seaMesh.depthTexture` exposes the full-res Reversed-Z `depth32float` texture (`TEXTURE_BINDING`).
     - `sea-displace.wgsl` outputs both `clip_pos` and `prev_clip` per vertex, and `sea-surface.wgsl` exports `fs_main_tsr` outputting linear HDR (`@location(0)`) + unjittered screen-space UV motion vector (`@location(1)`).

---

## 2. How to Run It

- **Inside the game (classic renderer, unchanged by default)**:
  - Open `/?sea=mesh` (or `/?perf&sea=mesh&seed=1847&minutes=750&weather=clear&magic=boat`).
  - With `?perf&sea=mesh`, `skycope.passReport()` reports `seaTransport` and `seaSurface` GPU ms alongside `waves`, `foam`, `clouds`, `sky`; `skycope.seaMesh.stats()` reports patch/triangle counts and VRAM; `skycope.seaMesh.enabled = false / true` flips between classic `water.wgsl` and mesh sea live in the same tab for paired A/B testing.
- **Standalone comparison lab (`sea.html`)**:
  - Open `/sea.html` (supports `?mode=mesh|classic&camera=open|shore|back|boat|storm|rocks|night&paused=1&width=1549&height=968&hud=0`).
  - **Hotkeys**: `Space` or `M` flips between `mesh` and `classic` at the **exact same instant** (same `time`, camera, waves, foam, sky); `1–7` switch fixed cameras; `P` pauses/resumes; `H` toggles the HUD.
  - **JS API (`window.seaLab`)**:
    - `await seaLab.ready`
    - `seaLab.setCamera("open" | "shore" | "back" | "boat" | "storm" | "rocks" | "night")` (also accepts `"open-sea"`, `"beach"`, `"sea-back"`, `"boat-height"`)
    - `seaLab.setMode("mesh" | "classic")` / `seaLab.toggle()`
    - `seaLab.pause()` / `seaLab.resume()` / `seaLab.step(n, dt)` / `await seaLab.sync()`
    - `await seaLab.bench(16, { mode: "mesh", camera: "back", dt: 0 })`
    - `seaLab.passReport()` / `seaLab.timings` / `seaLab.lastTimings` / `seaLab.resetTimings()` / `seaLab.stats()`
- **Node tests & shader validation**:
  - `npx vgpu check src/shaders/sea-displace.wgsl --require-validation` (and `sea-transport.wgsl`, `sea-surface.wgsl`, `sea-sky-bg.wgsl`)
  - `node --test tests/sea-mesh-grid.test.js`
  - `node --test tests/sea-mesh-gpu.test.js`
  - `npm run check:shader` and `npm run test:quick`

---

## 3. Buffers & Textures (Exact Sizes at Desktop Q0: `1549 × 968`, ¼-res `775 × 484`)

| Resource | Type / Format | Dimensions / Count | Size (Bytes) | Size (MiB) | Purpose |
|---|---|---|---:|---:|---|
| `patchIndexBuffer` | Index (`uint16`) | 384 indices (128 tris) | 768 B | 0.001 | Static alternating-diagonal `8×8` patch topology |
| `patchesBuf` | Storage (`read`) | 512 × 48 B | 24,576 B | 0.023 | Culled clipmap + skirt `SeaPatch` descriptors (uploaded ~4–7 KiB/frame) |
| `verticesBuf` | Storage (`read_write`) | 512 × 81 × 48 B | 1,990,656 B | 1.898 | Pre-displaced `SeaVertex` (`world_disp`, `clip_pos`, `prev_clip`) |
| `seaFrame` | Uniform (`SharedUniforms`) | 26 × 16 B | 416 B | <0.001 | Camera basis, prev camera, jitter, precomputed 6 wave trains |
| `transportTarget.colors[0]` | `rgba16float` | `775 × 484` (8 B/px) | 3,000,800 B | 2.862 | `envRefl` (sky + archipelago + island reflection, linear depth in `.a`) |
| `transportTarget.colors[1]` | `rgba16float` | `775 × 484` (8 B/px) | 3,000,800 B | 2.862 | `bedTrans` (seabed + caustics + shadows, kelp in `.a`) |
| `transportTarget.depth` | `depth32float` | `775 × 484` (4 B/px) | 1,500,400 B | 1.431 | Reversed-Z depth for ¼-res sea mesh |
| `surfaceTarget.depth` | `depth32float` | `1549 × 968` (4 B/px) | 5,997,728 B | 5.720 | Reversed-Z depth attached directly to `output` (also readable by TSR) |
| **Total new GPU memory** | — | — | **15,516,144 B** | **14.80 MiB** | *(Reuses existing `waves0..3`, `foamLayer`, `skyTexture`, `skyTable`, `landField`, `shoreRocks`, `shoreGrid`, `catWake`, `islandTable`, `modes`)* |

---

## 4. Expected Cost on Apple M4 (`1440×900 @2×`, `1549×968` Sea Target) & Why

Measured today (`performance-pass.md:130-134`): `water` pass = **5.2 ms** in `sea-back` (2.5 ms displacement/Newton, 1.6 ms reflections [1.2 ms `land_reflection`], 0.95 ms transmission/foam/glitter) and **1.0 ms** in `forest`.

Expected cost of our replacement:

| Pass | Sea-Back (Est.) | Open Sea (Est.) | Shore (Est.) | Forest (Est.) | Why |
|---|---:|---:|---:|---:|---|
| CPU patch cull + `packSeaFrame` | *0.03* | *0.03* | *0.03* | *0.02* | 480 AABBs + 6 wave trains in JS; uploads ~6 KiB |
| `sea-displace` (compute) | 0.04 | 0.03 | 0.03 | 0.01 | ~8k–13k vertices (vs 1.50M pixels × 3 Newton steps = ~300× fewer evals) |
| `sea-transport` (¼-res) | 0.42 | 0.25 | 0.35 | 0.04 | 0.375 MP max; 4× fewer `land_reflection` / `seabed` / `caustics` / `skyTable`; sky pixels never shaded |
| `sea-surface` + `sea-sky-bg` (full-res, 1 pass) | 0.65 | 0.60 | 0.55 | 0.14 | Zero Newton march, zero `land_reflection`/`seabed`/`caustics`/`skyTable`, precomputed wave trains, Early-Z skips sky on sea pixels & avoids ocean register pressure on sky |
| **Total Sea Replacement (GPU)** | **~1.11 ms** | **~0.88 ms** | **~0.93 ms** | **~0.19 ms** | **~4.5–5× faster than today's 5.2 ms / 1.0 ms (< ¼ target)** |

---

## 5. Parity Checklist & Headless Dawn GPU Measurements

| Feature | Status | Notes |
|---|---|---|
| Wave displacement matching `waves.wgsl` & `sea-surface.js` | **done** | Verified on Dawn: GPU-vs-JS **0.13 mm**, vertex-vs-`sea-surface.js` **0.19 cm**, interpolated triangle interior **0.66 cm** (`< 1 cm`) |
| Horizon / shore / near-lens stability (no swimming or cracks) | **done** | Watertight manifold verified across all `(remX, remZ)` shifts (0 interior cracks, 0 flipped tris); 0.000 mm drift on turn/bob |
| Shore swash (`swash`, `swash_line`, `surf_foam`, `foam_lace`) | **done** | Full-rate in `sea-surface.wgsl` |
| Rocks' feet (`rock_sea`, `rock_hides`, softened `sea_rock_traces`) | **done** | Full-rate over rock-free ¼-res transport → zero rock halo; fixed hard reflection streaks & dark stepped under-boulder shapes |
| Boat & animal wakes (`boat_sea`, `cat_sea`, `movers_sea`, `hull_*`) | **done** | Full-rate over hull-free ¼-res transport → zero hull/cat halo; includes crisp sky-bend tap on strong wake slopes |
| Night glow (stirred plankton, bioluminescence, `tideglow`) | **done** | Full-rate in `sea-surface.wgsl`, dual `MAGIC_AWAKE` pipelines |
| Rain (rim-matched overcast/rain sky, `rain_rings`, cloud transmission) | **done** | Follows `integrate-dec16` rim-ratio offscreen sky matching |
| Storm (15 m/s gale, whitecap foam history, lightning bolt & sea streak) | **done** | Both bolt (in `sea-sky-bg`) and smeared sea reflection (in `sea-surface`) |
| Lighthouse path (`lamp_on_sea`, `waking_on_sea`, `wave_on_sea`, `wisp_on_sea`, `lantern_on_sea`) | **done** | Direct import of `src/shaders/sea-magic.wgsl` |
| Moon path & stars (moon GGX glitter, glints, `star_path`, Moon disc, catalog/faint stars) | **done** | Sea glitter & `star_path` in `sea-surface`; Moon & stars in `sea-sky-bg` |
| `integrate-dec16` shoreline fade & rim-ratio sky | **done** | Ported from `git show integrate-dec16:src/shaders/ocean.wgsl` |
| Unified `worldLayer` / `coverageLayer` Beer-Lambert & spray | **hooked** | Wired in `sea-surface` & `sea-sky-bg` (zero cost in classic `1×1` path; untested against live `?renderer=unified` MSAA) |
| TSR integration (`jitter`, `depth32float`, `prev_clip` / `fs_main_tsr`) | **hooked** | Exposed via `setJitter()`, `depthTexture`, and `fs_main_tsr` entry point (upscaler itself not built) |

**Headless Dawn pixel comparison (`tests/sea-mesh-gpu.test.js`, `240 × 150`, mesh vs HEAD `water.wgsl`)**:
- `open`: 94 patches / 12,032 tris — MAE `2.99/255`, RMS `6.97/255`, `dLuma 0.96`
- `shore`: 103 patches / 13,184 tris — MAE `0.48/255`, RMS `3.12/255`, `dLuma 0.06`
- `back`: 156 patches / 19,968 tris — MAE `3.56/255`, RMS `8.99/255`, `dLuma 0.47`
- `boat`: 99 patches / 12,672 tris — MAE `3.59/255`, RMS `8.38/255`, `dLuma 0.09`
- `storm`: 102 patches / 13,056 tris — MAE `4.59/255`, RMS `9.56/255`, `dLuma 1.03`
- `rocks`: 118 patches / 15,104 tris — MAE `2.27/255`, RMS `6.78/255`, `dLuma 0.24`
- `night`: 156 patches / 19,968 tris — MAE `0.90/255`, RMS `2.58/255`, `dLuma 0.01`

---

## 6. Files Added & Minimal Hooks Changed

**New files**:
- `src/sea-mesh-grid.js` — clipmap + skirt patch builder, frustum/inland culling, `packSeaFrame`, JS references
- `src/sea-mesh.js` — shared WebGPU renderer (`createSeaMesh`)
- `src/sea-mesh-shaders.js` — Vite `.wgsl` bundle wrapper
- `src/shaders/sea-common.wgsl` — shared pure-WGSL structs, wave surface, shoreline constants, softened `sea_rock_traces`
- `src/shaders/sea-displace.wgsl` — compute vertex displacement pass
- `src/shaders/sea-transport.wgsl` — ¼-res blurred reflections + seabed/caustics/kelp pass
- `src/shaders/sea-surface.wgsl` — full-res sharp surface + bilateral upsample + optional `fs_main_tsr`
- `src/shaders/sea-sky-bg.wgsl` — full-res Early-Z sky/stars/sun/events background pass
- `sea.html` & `src/sea-lab.js` — standalone comparison & benchmark lab (`window.seaLab`)
- `tests/sea-mesh-grid.test.js` & `tests/sea-mesh-gpu.test.js` — topology, Dawn compute & full-pipeline parity tests
- `SEA-NOTES.md` — this document

**Existing files touched (minimal hooks only, game unchanged by default)**:
1. `src/main.js` — gated behind `const seaMeshMode = new URLSearchParams(location.search).get("sea") === "mesh"` (lazy dynamic import, compile, `setStatic`, `spans`, `prepare`/`encode`, `resize`). Zero code executes without `?sea=mesh`.
2. `vite.config.js` — added `rollupOptions: { input: { main: "index.html", sea: "sea.html" } }` so `npm run build` also emits `dist/sea.html`.

---

## 7. What Worries Me (Watch Closely on Real Hardware!)

1. **`sea-surface.wgsl` register pressure & ALU still holds the largest single share (~0.65 ms est.)**: even after stripping Newton march, `land_reflection`, `archipelago`, `skyTable`, `seabed`, `caustics`, and `kelp`, `sea-surface.wgsl` still runs `sea_wave_surface` (6 swells + 4 cascades), `surf_foam` (3×3 Voronoi `foam_lace`), GGX + glints, wakes, and rock contacts. If `seaSurface` measures > 1.0 ms on M4, our biggest round-2 wins are: (a) interpolating the 3 shore swells + 3 groundswells from vertices on Rings 0–3 where `dx ≤ 1 m`, (b) moving `sea_wave_surface` cascade reads to `f16` where available, and (c) splitting `foam_lace` / wake tiles via an 8×8 tile mask.
2. **Compute `displacePass.dispatch()` submits a separate command buffer before `frame()`**: `vgpu`'s `compute.dispatch()` commits its own `GPUCommandBuffer` before `frame.submit()`. On Metal/Dawn, an extra tiny submit can cost `~0.05–0.15 ms` of queue overhead, and `seaDisplace` isn't yet inside `vgpu`'s `passTimer` spans (it shows up in wall/drained time, not `seaTransport + seaSurface`). If real-GPU drained minus summed spans shows > 0.15 ms overhead here, we should encode the compute pass into the same command encoder (or add a tiny 2-query timestamp pair for `seaDisplace`).
3. **Bilateral upsample sharpness on high-contrast cloud reflections or steep wave crests**: at `1/4` pixels with `2×` footprint prefiltering, very crisp low-wind cloud edges or the reflection of the island's tree line in near-mirror calm water may appear slightly softer than `water.wgsl` when flipping with `Space` in `sea.html`. Check `back` and `shore` in calm wind; if tree-line shimmer looks slightly soft, lowering `filter_scale` in `sea-transport.wgsl` from `2.0` to `1.25` will sharpen it immediately.
4. **`discard` in `sea-surface.wgsl` at shoreline & boulders**: calling `discard` disables Hardware Early-Z on Apple TBDR for the single sea draw itself (not for `sea-sky-bg`, which still benefits from Early-Z). Since the sea is almost a single-layer heightfield (~1–2% self-overdraw), this should cost negligible time, but if `seaSurface` shows extra tile overhead on M4, we can test keeping `sea-surface` discard-free in open sea by splitting shoreline/rock patches or testing `metrics.x` in a cheap pre-pass.
5. **Custom `createDepthBackedTarget` wrapper in `src/sea-mesh.js` across browser swapchain resizes**: tested headless on `vgpu/node` `Target`s; on real Chrome/Safari swapchains, watch `canvas.dataset.gpuErrors` during window resize and photo mode (`capturePhoto()`) to confirm zero `Destroyed texture used in a submit` errors when `surfaceTarget.resize()` replaces `depthTex`.
6. **`sea-lab.js` vs live `integrate-dec16` `landField`**: `sea-lab.js` builds `landField` from this worktree's `src/land-field.js` (which still has the pre-`integrate-dec16` `0.3 m` shelf), whereas `sea-transport.wgsl` already has the `integrate-dec16` `risen` + `s.r > 0.0` logic. Once merged onto `integrate-dec16`, `landField`'s `1.5 m` shelf will match `sea-transport.wgsl` automatically; before merge, check `shore` waterline reflections closely for any slight discrepancy right at `offshore ∈ [0, 0.35 m]`.
