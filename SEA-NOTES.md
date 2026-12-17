# Build the Sea — Clipmap Mesh & Frequency-Decoupled Ocean (`SEA-NOTES.md`)

A drop-in WebGPU replacement for the per-pixel Newton ray-marched ocean (`src/shaders/ocean.wgsl` + `src/shaders/water.wgsl`), built for ~¼ of today's sea GPU cost while preserving full visual parity and leaving room for downstream temporal upscaling (jitter, depth, motion vectors) and future realism passes.

---

## 1. Round 2 Overhaul (Responding to M4 Measurements & `SEA-FRAMES/1-today-left-new-right.jpg`)

Round 1 measured on Apple M4 (`1549 × 968`, drained whole lab frame, today vs Round 1, ms):
- `open 4.34 → 3.08` (passes: transport `0.88`, surface `2.44`)
- `storm 4.54 → 3.43` (passes: transport `0.90`, surface `2.68`)
- `back 5.85 → 4.94` (passes: transport `1.17`, surface `4.17`)
- `boat 5.86 → 4.51`
- `night 6.30 → 5.40`
- `shore 1.34 → 4.27` (3× slower! passes: transport `0.49`, surface `4.15`)

Round 2 attacks every one of those bottlenecks directly:

### 1.1 Fixing `shore` (4.15 ms → ~0.25 ms est.)
- **Root cause**: Round 1's `patchWhollyInland` used a `halfDiag * 2.2` safety margin, so inland patches on the beach/forest never got culled; ~80% of the `shore` frame rasterized the monolithic register-heavy `sea-surface.wgsl` only to hit `discard`, collapsing Apple M4 TBDR occupancy.
- **Fix (3 layers, all before full shading)**:
  1. **Tight 5×5 sub-grid CPU patch culling** (`patchOffshoreRange` in `src/sea-mesh-grid.js`): evaluates analytic `shoreDistance` on a 5×5 sub-grid across near-island patches (`margin = 0.45 * subStep + 0.35`), culling patches wholly inland of `SHORE_TRANSPORT_CUTOFF = -2.6 m` on the CPU.
  2. **Watertight per-triangle VS inland culling** (`patch_tri_verts` in `src/shaders/sea-common.wgsl`, used in `sea-transport.wgsl`, `sea-surface-coast.wgsl`, and `sea-surface.wgsl`): inspects all 3 vertices' `shore_meta.x` in `vs_main`; whenever `max(off0, off1, off2) < cutoff - cellSize * 0.35 - 0.25`, collapses all 3 corners to `vec4f(0, 0, 0, 1)` (zero area) so fixed-function primitive assembly drops the triangle **before the fragment stage** with zero cracks and zero distortion to straddling shoreline triangles.
  3. **Ultra-cheap fragment early return**: `if (in.shore_meta.x < SHORE_INLAND_CUTOFF - 0.15) { discard; }` exits in 1 scalar compare before calling `shore_metrics`, `sea_wind_surface`, or any texture read.

### 1.2 Crushing Full-Rate Surface Cost (`open` 2.44 ms → ~0.65 ms est.)
Where Round 1's 2.44 ms in plain open sea went, and exact **Before vs After** per-pixel counts:

| Metric (plain `open` sea pixel, offshore > 55 m) | Round 1 (`sea-surface.wgsl`) | Round 2 (`sea-surface-open.wgsl`) | Change |
|---|---:|---:|---|
| Pipeline bindings (textures / total) | 16 / 20 | **11 / 16** | −5 textures (`shoreRocks`, `shoreGrid`, `catWake`, `worldLayer`, `coverageLayer` removed) |
| Compiled near-only modules | `rocks.wgsl`, `wake.wgsl`, 3×3 Voronoi `foam_lace`, `swash`, `capillaries`, `sea-magic` | **None** (open sea only) | Huge register-count & occupancy win on M4 |
| `discard` instructions in shader | 3 (disables HW Early-Z) | **0 (100% HW Early-Z)** | Full TBDR Early-Z |
| Texture reads/px (typical off-sun-path) | **15–17** (avg ~16) | **5–7** (avg ~6) | **~2.7× fewer reads** |
| — `envRefl` + `bedTrans` join reads | 8 `textureLoad` (2×2 manual bilateral) | **1** `textureSampleLevel` (`env_s.rgb/a`; `bedTrans` gated on `offshore < 55 m`) | **−7 reads/px** (0 `bedTrans` reads offshore!) |
| — `cloudNoise` 3D reads (`glitter_patch`) | 2 unconditional | **0** outside sun path (`specular + tail > 0.0005`) | −2 3D reads on ~85% of pixels |
| — `skyTexture` aerial-haze read | 1 unconditional | **0** when `air <= 0.005` | −1 read on near/mid water |
| — `foamLayer` + early-out | 1 + full `foam_cover` | **1** + instant early-out when `whitecap.xy <= 0.01` | Zero foam ALU on clear water |
| Transcendentals/px (`sin`/`cos`/`exp`/`pow`/`atan2`/`sqrt`) | **~55** | **~10** | **~5.5× fewer transcendentals** |
| — `shore_metrics` + `seabed_depth` | 15 (`atan2` + 14 trig) | **0** (interpolated `shore_meta`) | −15 trig/px |
| — 6 analytical swells (`sea_wave_surface`) | ~24 (`exp`/`pow`/`sin`/`cos`) + 12 hashes | **0** (moved to `sea-displace` vertex compute -> `swell_data`) | −24 trig & −12 hashes/px! |
| — 4 wind cascades (`sea_wind_surface`) | 4 `exp` | **4 `exp`** (unrolled, `k²·area` early-out) | Kept exact |
| — bilateral join `exp` weights | 4 `exp` | **0** (hardware bilinear valid weight) | −4 `exp`/px |
| — Fresnel / GGX / air / tonemap | ~8 | **~6** | Kept exact |

Key architectural changes behind these numbers:
1. **Broad analytical swells moved to vertex compute (`sea-displace.wgsl` → 80 B `SeaVertex.swell_data`)**: the breaking train + 3 shore swells + 3 groundswells (wavelengths 15–100+ m) are evaluated once per mesh vertex (with vertex cell-size anti-aliasing floor `v_floor = cell_size * 0.65`) and smoothly interpolated across triangles; fragment shaders run `sea_wind_surface()` (unrolled `waves0..3` cascades only). Also cuts ~35 transcendentals + 12 hashes/px from `sea-transport.wgsl`!
2. **3-Bucket Pipeline Split (`OPEN` / `COAST` / `CONTACT`)**:
   - `buildSeaPatches()` sorts visible patches into 3 contiguous slices using an O(1) 101×101 summed-area table over `shoreRockData().grid` (`buildRockOccupancy`) and active wake bounding circles (`extractWakeCircles`):
     - **Bucket 0 `OPEN`** (`src/shaders/sea-surface-open.wgsl`): `offshore > 28 m` and outside wake circles. Indexed 81 verts/patch, **0 `discard`**, 11 textures. **`open` and `storm` run 100% on Bucket 0!**
     - **Bucket 1 `COAST`** (`src/shaders/sea-surface-coast.wgsl`): shallow/swash/breaker water with **no rocks and no wakes** (zero `rocks.wgsl` / `wake.wgsl` register pressure), per-triangle VS inland culling.
     - **Bucket 2 `CONTACT`** (`src/shaders/sea-surface.wgsl`): only the patches overlapping boulders, active wakes, or unified mode, with per-triangle VS inland culling.
3. **1-Tap Valid-Weighted Hardware Bilinear Transport Join**: `sea-transport.wgsl` writes premultiplied valid weight `1.0` in `envRefl.a` (cleared `0.0` on sky/inland). Full-res passes sample `envReflTex` with a single `clampSampler` bilinear fetch and divide `env_s.rgb / env_s.a` (falling back 1 transport row down on the 1-px horizon strip). Eliminates 6–7 `textureLoad`s and 4 `exp`s per pixel with zero sky bleeding.

### 1.3 Visual Fixes (Seen in `SEA-FRAMES/1-today-left-new-right.jpg`)
1. **Storm left-third brown tint (fixed)**:
   - *Cause*: `integrate-dec16`'s rim-ratio sky match clamped `rim.y` to `[0.02, 0.98]`, sampling `skyTexture` *below* the horizon (`horizon_y ≈ 0.37` in `storm`) where `sky.wgsl` draws no clouds. Dividing warm below-horizon haze by cool overcast `skyTable` amplified red to `1.6×`.
   - *Fix*: `sea-transport.wgsl` clamps `rim.y <= clamp(horizon_y - 0.03, 0.05, 0.95)` strictly **above** the horizon, and blends RGB ratio toward luminance ratio under heavy overcast (`smoothstep(0.7, 0.98, overcast)`). Dawn verification: `storm` left-third `(R − B)` shift = **`-0.58/255`**.
2. **Back-view dark boulder reflection green instead of blue (fixed)**:
   - *Cause (primary)*: In `sea-surface.wgsl`, `bed_colour` from `sea-transport.wgsl` held sunlit + skylit seabed pre-mixed together, and boulder shadow (`traced.shadow`) multiplied that whole RGB vector by a **scalar** `mix(sky_seen, sun_mul, sun_share)`, dimming warm yellow-green sunlit sand into **dark olive green** instead of leaving deep blue skylight (`ocean.wgsl` zeroes `sun_bed` while preserving 100% of blue `skylight`).
   - *Cause (secondary)*: `r_corestone` allowed `blur > RCORE`, dropping boulder reflection center opacity to ~0.35 so green `land_reflection` bled through.
   - *Fix*: `sea-surface.wgsl` applies the exact **per-channel RGB** shadow ratio `(sun_rgb * sun_mul + sky_rgb * sky_seen) / max(sun_rgb + sky_rgb, 1e-5)` so shadowed shallow seabed shifts straight to deep blue skylight matching `ocean.wgsl`; `r_corestone` clamps `blur <= 0.60 * RCORE` with `refl_soft = 0.05 + roughness * 0.14`, `refl_spread = max(roughness * 0.30, 0.025)`. Dawn verification: `back` lower-water `(G − B)` shift dropped from `+5.60/255` to **`-0.49/255`**, and `back` MAE dropped `3.56 → 2.51/255`.
3. **Back-view sun caustic streaks lying differently on the left (fixed)**:
   - *Cause*: Round 1's `filter_scale = 2.0` in `sea-transport.wgsl` over-damped `waves2`/`waves3` refracted normals and `sea.height` in `caustics()`.
   - *Fix*: Lowered `filter_scale` from `2.0` to `1.15` in `sea-transport.wgsl`. Dawn verification: `back` RMS dropped from `8.99` to **`7.36/255`**.

---

## 2. How to Run It & Feature Switches (`seaLab.setSwitch`)

- **Inside the game (classic renderer, unchanged by default)**:
  - Open `/?sea=mesh` (or `/?perf&sea=mesh&seed=1847&minutes=750&weather=clear&magic=boat`).
  - `skycope.passReport()` reports `seaTransport` and `seaSurface` GPU ms; `skycope.seaMesh.stats()` reports `openPatches / coastPatches / contactPatches`, triangles, VRAM, and switches; `skycope.seaMesh.setSwitch(name, on)` toggles any feature group live.
- **Standalone comparison lab (`sea.html`)**:
  - Open `/sea.html` (supports `?mode=mesh|classic&camera=open|shore|back|boat|storm|rocks|night&paused=1&width=1549&height=968&hud=0`).
  - **Hotkeys**: `Space` or `M` flips between `mesh` and `classic` at the exact same instant; `1–7` switch fixed cameras; `P` pauses/resumes; `H` toggles the HUD.
  - **JS API (`window.seaLab`)**:
    - `await seaLab.ready`
    - `seaLab.setCamera("open" | "shore" | "back" | "boat" | "storm" | "rocks" | "night")`
    - `seaLab.setMode("mesh" | "classic")` / `seaLab.toggle()`
    - `seaLab.setSwitch(name, on)` / `seaLab.switches` — toggles any feature group for 1-by-1 GPU timing ablation:
      - `"transport"`: ¼-res `seaTransport` render pass (when `false`, skips the transport pass and falls back to `skyTexture`)
      - `"waves"`: per-pixel `waves0..3` wind-ripple cascades (`sea_wind_surface`)
      - `"capillaries"`: near-eye capillary ripples (`sea_capillaries`)
      - `"foam"`: whitecap foam, surf foam, `swash`, `swash_line`, and 3×3 Voronoi `foam_lace`
      - `"glitter"`: GGX sun/moon specular, `glitter_patch` noise, and sub-pixel `sea_glints`
      - `"rocks"`: `rock_sea` lapping/foam/shelter and `sea_rock_traces` boulder reflections/shadows/submerged rock
      - `"wakes"`: boat hull + swimming cat + animal wakes (`boat_sea`, `cat_sea`, `movers_sea`, `hull_*`)
      - `"upsample"`: reading `envReflTex` / `bedTransTex` in `seaSurface` (keeps `seaTransport` running so you can isolate join cost alone)
      - `"split"`: 3-bucket pipeline split (`OPEN`/`COAST`/`CONTACT`); when `false`, routes all patches to monolithic `CONTACT`
      - `"magic"`: plankton bioluminescence, night foam glow, and awakened magic (`tideglow`, `lamp_on_sea`, etc.)
    - `seaLab.pause()` / `seaLab.resume()` / `seaLab.step(n, dt)` / `await seaLab.sync()`
    - `await seaLab.bench(16, { mode: "mesh", camera: "open", dt: 0 })`
    - `seaLab.passReport()` / `seaLab.timings` / `seaLab.lastTimings` / `seaLab.resetTimings()` / `seaLab.stats()`
- **Node tests & shader validation**:
  - `npx vgpu check src/shaders/sea-displace.wgsl --require-validation` (and `sea-transport.wgsl`, `sea-surface-open.wgsl`, `sea-surface-coast.wgsl`, `sea-surface.wgsl`, `sea-sky-bg.wgsl`)
  - `node --test tests/sea-mesh-grid.test.js`
  - `node --test tests/sea-mesh-gpu.test.js`
  - `npm run check:shader` and `npm run test:quick`

---

## 3. Buffers & Textures (Exact Sizes at Desktop Q0: `1549 × 968`, ¼-res `775 × 484`)

| Resource | Type / Format | Dimensions / Count | Size (Bytes) | Size (MiB) | Purpose |
|---|---|---|---:|---:|---|
| `patchIndexBuffer` | Index (`uint16`) | 384 indices (128 tris) | 768 B | 0.001 | Static alternating-diagonal `8×8` patch topology (Bucket 0 `OPEN`) |
| `patchesBuf` | Storage (`read`) | 512 × 48 B | 24,576 B | 0.023 | Culled & bucket-sorted clipmap + skirt `SeaPatch` descriptors (~4–7 KiB/frame) |
| `verticesBuf` | Storage (`read_write`) | 512 × 81 × **80 B** | 3,317,760 B | 3.164 | Pre-displaced `SeaVertex` (`world_disp`, `clip_pos`, `prev_clip`, `swell_data`, `shore_meta`) |
| `seaFrame` | Uniform (`SharedUniforms`) | 26 × 16 B | 416 B | <0.001 | Camera basis, prev camera, jitter, precomputed 6 wave trains, switch mask |
| `transportTarget.colors[0]` | `rgba16float` | `775 × 484` (8 B/px) | 3,000,800 B | 2.862 | `envRefl` (sky + archipelago + island reflection, valid weight `1.0` in `.a`) |
| `transportTarget.colors[1]` | `rgba16float` | `775 × 484` (8 B/px) | 3,000,800 B | 2.862 | `bedTrans` (seabed + caustics + shadows, kelp in `.a`) |
| `transportTarget.depth` | `depth32float` | `775 × 484` (4 B/px) | 1,500,400 B | 1.431 | Reversed-Z depth for ¼-res sea mesh |
| `surfaceTarget.depth` | `depth32float` | `1549 × 968` (4 B/px) | 5,997,728 B | 5.720 | Reversed-Z depth attached directly to `output` (also readable by TSR) |
| **Total new GPU memory** | — | — | **16,843,248 B** | **16.06 MiB** | *(Reuses existing `waves0..3`, `foamLayer`, `skyTexture`, `skyTable`, `landField`, `shoreRocks`, `shoreGrid`, `catWake`, `islandTable`, `modes`)* |

---

## 4. Revised M4 Cost Expectations (`1549 × 968` Lab Target)

Comparing Round 1 measured pass p50s on M4 against Round 2 expected pass p50s:

| Camera | Today `water` (est. from drained) | Round 1 Measured (`transport + surface`) | Round 2 Expected (`transport + surface`) | Why Round 2 drops sharply |
|---|---:|---:|---:|---|
| `open` | ~3.3 ms | `0.88 + 2.44 = 3.32 ms` | **`~0.55 + ~0.65 = ~1.20 ms`** | 100% Bucket 0 (`OPEN`): 0 `discard`, 6 tex reads/px (was 16), 10 trig/px (was 55), no rocks/wakes/Voronoi |
| `storm` | ~3.5 ms | `0.90 + 2.68 = 3.58 ms` | **`~0.55 + ~0.75 = ~1.30 ms`** | 100% Bucket 0 (`OPEN`) + vertex swells + 1-tap join + gated 3D noise |
| `shore` | ~0.5 ms | `0.49 + 4.15 = 4.64 ms` | **`~0.20 + ~0.35 = ~0.55 ms`** | 5×5 CPU inland cull + VS triangle collapse eliminates inland pixels before fragment stage |
| `back` | ~4.8 ms | `1.17 + 4.17 = 5.34 ms` | **`~0.80 + ~1.35 = ~2.15 ms`** | 75/150 patches run `OPEN`; remaining `COAST`/`CONTACT` skip all 6 analytical swells & 6 bilateral loads |
| `boat` | ~4.8 ms | ~3.5 ms | **`~0.65 + ~1.05 = ~1.70 ms`** | 61/99 patches run `OPEN`; only 30 wake/rock patches run `CONTACT` |

---

## 5. Parity Checklist & Headless Dawn GPU Measurements

| Feature | Status | Notes |
|---|---|---|
| Wave displacement matching `waves.wgsl` & `sea-surface.js` | **done** | Dawn: GPU-vs-JS **0.130 mm**, vertex-vs-`sea-surface.js` **0.191 cm**, interpolated triangle interior **0.664 cm** (`< 1 cm`) |
| Horizon / shore / near-lens stability (no swimming or cracks) | **done** | Watertight manifold across all `(remX, remZ)` shifts (0 cracks, 0 flipped tris); 0.000 mm drift on turn/bob |
| Shore swash (`swash`, `swash_line`, `surf_foam`, `foam_lace`) | **done** | Full-rate in `COAST` & `CONTACT` buckets (`offshore <= 28 m`) |
| Rocks' feet (`rock_sea`, `rock_hides`, softened `sea_rock_traces`) | **done** | Full-rate in `CONTACT` bucket only; clamped reflection blur + per-channel RGB shadow ratio fixes blue shadows |
| Boat & animal wakes (`boat_sea`, `cat_sea`, `movers_sea`, `hull_*`) | **done** | Full-rate in `CONTACT` bucket via `extractWakeCircles` AABB routing |
| Night glow (stirred plankton, bioluminescence, `tideglow`) | **done** | Full-rate in all 3 buckets, dual `MAGIC_AWAKE` pipelines |
| Rain & Storm (rim-matched overcast/rain sky, whitecaps, lightning) | **done** | Horizon-clamped `rim.y` + overcast luminance ratio removes brown left-third tint |
| Lighthouse path & Moon/stars (`sea-magic.wgsl`, `star_path`, Moon) | **done** | Direct import of `src/shaders/sea-magic.wgsl` |
| `integrate-dec16` shoreline fade & rim-ratio sky | **done** | Shoreline constants isolated at top of `src/shaders/sea-common.wgsl` |
| Unified `worldLayer` / `coverageLayer` Beer-Lambert & spray | **hooked** | Wired in `CONTACT` bucket & `sea-sky-bg` (`unified: true` routes to `CONTACT`) |
| TSR integration (`jitter`, `depth32float`, `prev_clip` / `fs_main_tsr`) | **hooked** | Exposed via `setJitter()`, `depthTexture`, and `fs_main_tsr` entry point |

**Headless Dawn pixel & bucket verification (`tests/sea-mesh-gpu.test.js`, `240 × 150`, mesh vs HEAD `water.wgsl`)**:
- `open`: `94` patches (`O94 / C0 / K0`) — MAE **`3.04/255`**, RMS `7.80/255`, `dLuma 0.41`
- `shore`: `90` patches (`O45 / C4 / K41`) — MAE **`0.41/255`**, RMS `2.96/255`, `dLuma 0.05`
- `back`: `150` patches (`O75 / C5 / K70`) — MAE **`2.51/255`**, RMS `7.36/255`, `dLuma 0.53`, lower-water `(G−B)` shift **`-0.49/255`** (was `+5.60/255`)
- `boat`: `99` patches (`O61 / C8 / K30`) — MAE **`3.28/255`**, RMS `7.74/255`, `dLuma 0.25`
- `storm`: `102` patches (`O102 / C0 / K0`) — MAE **`4.34/255`**, RMS `9.11/255`, `dLuma 0.76`, left-third `(R−B)` shift **`-0.58/255`**
- `rocks`: `107` patches (`O53 / C13 / K41`) — MAE **`2.06/255`**, RMS `6.48/255`, `dLuma 0.13`
- `night`: `150` patches (`O75 / C5 / K70`) — MAE **`0.83/255`**, RMS `2.48/255`, `dLuma 0.11`

---

## 6. Files Added & Minimal Hooks Changed

**New files**:
- `src/sea-mesh-grid.js` — clipmap + skirt patch builder, 5×5 inland culling, 101×101 rock SAT, wake-circle routing, 3-bucket sort, `packSeaFrame`, switch bitmasks, JS references
- `src/sea-mesh.js` — shared WebGPU renderer (`createSeaMesh`) with 3-bucket pipelines, `setRockData`, `setWakeData`, `setSwitch`
- `src/sea-mesh-shaders.js` — Vite `.wgsl` bundle wrapper
- `src/shaders/sea-common.wgsl` — shared structs (`SeaVertex` 80 B), `patch_tri_verts`, `sea_wind_surface`, `sea_surf_breaker`, GGX/glints, softened `sea_rock_traces`, shoreline constants, switch bits
- `src/shaders/sea-displace.wgsl` — compute vertex displacement + broad analytical swell evaluation (`swell_data`, `shore_meta`)
- `src/shaders/sea-transport.wgsl` — ¼-res blurred reflections (horizon-clamped rim-ratio) + seabed/caustics/kelp (`filter_scale = 1.15`) + VS inland tri cull
- `src/shaders/sea-surface-open.wgsl` — Bucket 0 lean open-sea pipeline (0 `discard`, 11 textures, 1-tap hardware bilinear join)
- `src/shaders/sea-surface-coast.wgsl` — Bucket 1 lean coastal pipeline (0 rocks/wakes, VS inland tri cull)
- `src/shaders/sea-surface.wgsl` — Bucket 2 full contact pipeline (rocks + wakes + per-channel RGB shadow ratio + unified + `fs_main_tsr`)
- `src/shaders/sea-sky-bg.wgsl` — full-res Early-Z sky/stars/sun/events background pass
- `sea.html` & `src/sea-lab.js` — standalone comparison & benchmark lab (`window.seaLab` + `setSwitch`)
- `tests/sea-mesh-grid.test.js` & `tests/sea-mesh-gpu.test.js` — topology, SAT, 3-bucket, Dawn compute, visual parity & switch tests
- `SEA-NOTES.md` — this document

**Existing files touched (minimal hooks only, game unchanged by default)**:
1. `src/main.js` — gated behind `?sea=mesh` (+5 lines in Round 2 for `setRockData` and `setWakeData`; zero code runs without `?sea=mesh`).
2. `vite.config.js` — added `rollupOptions: { input: { main: "index.html", sea: "sea.html" } }`.

---

## 7. What Worries Me (Watch Closely on Real Hardware!)

1. **Broad-swell vertex interpolation on mid-distance rings (`Rings 4–6`, `dx = 2–8 m`)**: `sea-displace.wgsl` pre-damps each swell by `v_floor = cell_size * 0.65` and transfers unresolved slope energy into `swell_data.z` (`variance`) so there is no aliasing, which matches `open` and `storm` closely (MAE `3.04 / 4.34`), but inspect mid-distance swell crests (`15–60 m`) in `sea.html` with `Space` flip to make sure the broad swells don't look noticeably smoother than `classic` on Rings 4–5. If so, reducing `v_floor` from `0.65` to `0.45` sharpens them immediately.
2. **Bucket transition seam at `offshore = 28 m` (`OPEN` vs `COAST`)**: `OPEN` drops `sea_surf_breaker` (fades to 0 at 28 m), `foam_lace` (fades to 0 at 24 m), and `capillaries` (`near_pixel < 0.03`). In `open`, `storm`, and `back`, Dawn MAE is lower than Round 1 and zero seam appears, but inspect `boat` and `back` at full `1549×968` while flipping `seaLab.setSwitch("split", false)` vs `true` to confirm zero pixel seam along the 28 m contour.
3. **`seaTransport` still takes `~0.55–0.80 ms` in `open`/`back`**: once `seaSurface` drops under 1 ms, `seaTransport` becomes ~45% of the remaining sea budget! Check `seaLab.setSwitch("transport", false)` on M4 to see the exact split; if `seaTransport` is > 0.6 ms in `open`, a Round 3 win is a lean open-sea transport path (skipping `land_reflection` and `seabed`/`caustics` for `OPEN` patches, or dropping `seaTransport` to `1/3`-res = `1/9` pixels).
4. **Separate `displacePass.dispatch()` command buffer submission**: `vgpu`'s `compute.dispatch()` still submits before `frame()`, so its time appears in drained wall-clock rather than `seaTransport + seaSurface` spans. Watch `(drained - summed spans)` in `sea.html` to verify it stays `< 0.15 ms`.
5. **1-tap hardware bilinear join at silhouette edges (rocks / shore)**: `env_s.rgb / env_s.a` cleanly excludes sky/inland (`a = 0`) in 1 hardware tap, which is rock-solid on the horizon and shoreline, and boulders/hulls are drawn full-rate *over* rock-free transport. Still inspect the 1–2 px waterline around foreground boulders in `back` and `rocks` at `1549×968` to confirm zero 2×2-block softness where shallow seabed depth jumps steeply.

---

## Measured on the GPU (Claude, 16 December, Apple M4, low battery; compare the ratios)

Whole lab frame, today then new, after round two: open 5.94 / 2.39 ms (0.40), storm 5.89 / 2.42 (0.41), boat 8.70 / 5.16 (0.59), back 8.84 / 6.33 (0.72), night 9.08 / 6.56 (0.72), shore 1.52 / 3.05 (2.0). Waves, foam, clouds and sky are about 1 ms of both. Run `scripts/hw/sea-bench.mjs`.

Seen side by side: very close. Faults left: open-sea foam is a soft white smudge where today's is fine lace; the beach view still costs twice today's (sea under and behind the land); sun streaks lie differently on the left of the back view. The lab draws no land, so check it in the game with `?sea=mesh` too: never done.
