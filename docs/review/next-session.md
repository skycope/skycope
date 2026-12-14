# Sky Cope · The next playable minute

14 December 2026 · [Repository](https://github.com/skycope/skycope) · [Production](https://skycope.co.za) · [Previous evidence](world-quality.md)

**Sky's first priority is colour and light.** He wants the Cape to feel luminous, strange and alive. The hardest constraint is continuity. The camera, wildlife, waterline, light and sound must still agree when the player turns around, pushes a boat or drops a frame.

Keep classic as the default. Classic draws the sea and sky in WebGPU and the land in Three/WebGL. The opt-in unified WebGPU path still uses Three for scene construction. Its first rollout at `a1ef5fa3` drew a severe performance report and was reversed at `f8b41e11`. Several exciting visual leads below affect unified only. Always record the renderer. A language rewrite has no demonstrated payoff yet.

## What changed since 2a17cd7

| Problem | Evidence and change | What could still fail |
|---|---|---|
| Camera lurch while pushing | Forced launches missed the approach. At 90° the camera moved 2.59 m and turned 56° in a frame **before** launch. At 180° it moved 2.87 m and turned 76° during launch. A low trap or hull grazing the camera ray shortened the entire boom. `blockers.js`, `place-shore.js` and `walker.js` lift over low shapes with a spring. Tall walls still obstruct. | Check overhead cover, tall rocks, reversing and a slow frame midway. Camera clearance and a good composition are different tests. |
| Walking through the moving boat | `boat-ride.js` now owns initial pose and publishes hull contact before walker motion. Drawing the hull no longer drives collision. `boat-launch.js`, `wildlife.js` and `penguins.js` reserve the route, steer birds clear and exclude nearby colony and seal sites within 18 m. | This exclusion may cost wildlife density. Check occupied routes and the free-floating boat. A clear slide does not prove clean boarding or a dry interior. |
| Stutter just after reveal | Classic Chrome on Mac, local build, seed 1847, clear 12:30. Gaps of 221–330 ms. One trace showed 310 ms of a 311 ms CPU frame in land. A second, ~862 ms after reveal, showed 236 of 241 ms in render on frame 31. The periodic magic scan changed shader keys after warmup. Apply magic and animal material setup before prewarm, including the cat coat levels. Removed repeated traversals in `landscape.js`. | One repeat had no gap over 42 ms in the first five seconds. Cache and power state uncontrolled. Measure total time to control too. A separate pulse trace still reached ~35–36 ms without screenshot copies. |
| Dim storm and offshore cuts | `sunlight.js` compensates daylight weather loss. Regenerated the inline veil palette. Classic `ocean.wgsl` no longer cuts sky using a proxy archipelago hit. Reflections retain the proxy. | Neither the offshore seam nor the overall grade was visually signed off. The near-rock issue has a separate lead. |
| False confidence in checks | `scripts/check-shaders.mjs` validates all six entries individually. A list previously checked only the first. | Shader validation cannot see missing skins, hull gaps or temporal artifacts. |

### Reproduce first

Use a full clone with history. Fetch both branches and check the head before editing. Production follows master. Compare with the last pre-change build at `2a17cd7` in a separate worktree. Roll back a regression by reverting the relevant change on top of current master and retesting. Preserve other people's work.

```sh
git fetch origin master magic-round2
git log -3 --oneline origin/master
npm ci
BOAT_SWEEP=1 node --test tests/launch-contact.test.js
BOAT_SWEEP=1 npm run test:data
npm run check:shader
npm run build
npm run dev -- --host 127.0.0.1 --port 5338
```

Node 26.15, locked dependencies. Node 24 lacked the allocation counter needed by a test. If required, run `node_modules/.bin/vgpu install-software-renderer` for shader validation. **409 passed** with the sweep, six shader validations and successful Vite build with a large chunk warning. The physical replay is six seconds at 60 Hz, starts 3 m away and holds forward on frames 41–184. Six of eight bearings launched. 225° and 315° missed. Maximum step across all eight was 9.41 cm, maximum pitch or wrapped azimuth change 0.905° rounded up. The 90° and 180° cases now give 4.49 and 4.91 cm, 0.73° and 0.81°. Assertions require those launches and less than 15 cm and 5° per frame. This simulation bypasses ceremonies.

Use a disposable profile. Open `/scripts/launch-lab.html` on the dev server, run 180° and 90°, save JSON, then play manually from a fresh start. The lab waits for reveal and wake, places the cat and holds W. Older forced launches miss contact. The new browser harness is syntax checked only. The Mac session disconnected during replay and the replacement browser could not reach the server. **Final visual QA is open.**

## Five investigations, one order of work

The runtime checkpoint is `f5f44ae`. This follow-up adds the lab seed picker, probes and notes. Treat the savings below as separate hypotheses. Storage, shader visits and frame time have different units and cannot be added together.

1. **Record the real faults.** [Interaction lab](interaction-lab.md) · `node scripts/interaction-lab.mjs 889 1847 128`. Film 889 and 755 at 180° for at least 20 seconds. These two controls crossed bird footprints in 18 runs. The current simulation cleared all 18. Seed 889 floated at 14.03 s, well beyond the six-second camera test. In a paired 30 Hz simulation, disabling placement exclusion and steering gave −0.915 m clearance during launch. The current proxy gave +33.832 m. That is an oriented footprint, with the same cat trajectory. Check whether the new colony has simply disappeared from view. Try reserving just the swept corridor and making nearby birds scatter, pause and return. Keep 1847 for the camera.
2. **Make a fair performance comparison.** [Render cost](render-cost.md) · `node scripts/render-cost.mjs`. Instrument unified meshes and shadows before cutting detail. The first light-device reduction does nothing useful. At 390×844 DPR 3 unified still processes a grid 86% larger at the floor. At desktop 1080p its base mesh attachments model at 108.8 MiB. Test decoupled sea resolution with full-resolution coastline repair. Reject shimmering edges. Never sell calculated bytes as FPS.
3. **First visual change.** [Lighting](light-lab.md) · `node scripts/light-lab.mjs`. Storm noon skylight gained 0.706 EV, clear and night controls stayed fixed. Unified local fog inherits the remote island veil and leaf coverage can halve at a transition. Give each its own switch. Compare classic and unified at equal camera, light and pixel density. Fix local scattering and coverage before adjusting saturation. Preserve warm sand, emerald fern shadow, turquoise shallows and silver sky highlights together.
4. **Make the shoreline continuous.** [Coast lab](coast-lab.md) · `node scripts/coast-lab.mjs`. At seed 1847 inspect x=54, z=18.1. Of 33,217 boundary probes, 845 lose a contributing rock and 14 change near contact. Render cell IDs and reference all nearby rocks before changing storage. Isolate open-ocean seams separately by freezing time and moving the camera. Try tiled trail lookup only after matching the reference wake. The model cuts segment visits 79–85%.
5. **Highest-upside prototype.** [Four alternative worlds](beyond.md). Bake how a small piece of the coast responds to light from sky, sand, foliage, surf and the keepsakes. Animate the weights live. The eight-map direct sun test had 25.4% p95 error through simulated canopy. Keep direct shadows live. Test indirect bounce on one seed with unchanged controls. Compare with a real coastal scan, a sound-led world and water reflecting another time of day. Drop any approach that only works from a fixed camera.

### One continuous acceptance shot

Run from a misty hill into a break in the storm. Wind turns the leaf backs towards the sun. A paw disturbs a tide pool. A luminous ripple passes under the boat and lights the underside of a branch. Birds make room. Push, board, steer past a rock, turn back and land. The reflected light should move across the cat and wet wood while the horizon stays steady. Build this one minute before extending to other islands.

| Checkpoint | Failure to look for | Next controlled test |
|---|---|---|
| Loading and first input | Frozen reveal, missing assets, late compilation | Fresh and warm profile, log first control, first 5 s, worker completion and first material use |
| Hill and forest | Hopping downhill, passing through solids, fixed or snapping follow, black trunks, angular tree crowns, disappearing leaves, close detail popping | Replay uphill, contour and downhill at 30/60/120 Hz. Plot support height, paw slip and camera distance. Freeze wind, lock LOD, compare silhouette and shadow separately |
| Beach and water | Square ground transitions, floating rocks, ocean line, synthetic splash | Disable reflection, foam, terrain detail and refraction individually. Match wet bands to recent wave height. Drive wake and sound from paw speed, immersion and water velocity |
| Boat and magic | Gaps in planks, water inside, sliding cat, sudden flip, steering jitter, pulse stalls | Record side and follow views. Display hull local seat and water samples at bow/stern. Check pose continuity across board, ride and exit. Log pulse onset separately from camera error |
| Islands and wildlife | Missing penguins, skins or whole islands, wrong fur shadow, invisible animals on return | Inventory expected → generated → loaded → visible per seed and save. Cycle coats in shade and sun, revisit by boat, reload and test blocked workers. Include touch input |
| Sound and weather | Repeating steps, detached surf, harsh magic, silent resume | Record blind A/B clips at matched levels. Map one contact event to animation, ripples and layered audio. Check unlock, mute, background and resume |

**Proposed release gate.** On M4 Chrome and iPhone Safari run three cold and three warm passes per renderer on the same route at matched resolution and pacing. Log build, seed, DPR, power mode, weather, quality transitions, p50/p95/p99 intervals, frames over 50 and 100 ms, CPU spans and available GPU times. Separate timed runs from image capture. Aim for 16.7 ms desktop and 33.3 ms phone. Reject repeatable p95 regressions over 5%, new stalls or worse visible detail. Inspect video at speed and frame by frame with exposures matched. Keep classic until unified wins the moving comparison. Archive raw traces and matched crops with the decision.

## Content inventory, 14 December

`node scripts/inventory.mjs` builds each world as `landscape.js` does (forest, landmark stones merged, animals with the boat's place) with no renderer. `--against old.json` compares with another checkout's `--json` (`INVENTORY_SRC=<its src>`). `tests/inventory.test.js` fails a seed with no penguins, a missing species, place, island biome or cat coat material. This is expected → generated only. Loaded and visible were not checked in a browser.

| Seed | Far isles | Places | Penguins (at; m from home; m from boat) | Seals (at; m from home) | Whale | Tortoise | Oystercatchers | Gulls / cormorants / dolphins | Butterflies / crabs / beach gulls | Missing |
|---|---|---|---|---|---|---|---|---|---|---|
| 1847 | 5 | 6 | 14 (−5.1, 36.2; 32.3; 81.9) | 5 (133.6, 84.5; 142.2) | 1 | 1 | 2 | 26 / 96 / 7 | 16 / 9 / 5 | none |
| 1 | 4 | 6 | 14 (36.9, 14.7; 24.6; 109.3) | 5 (128.1, 100.5; 146.9) | 1 | 1 | 2 | 26 / 96 / 7 | 16 / 9 / 5 | none |
| 42 | 4 | 6 | 14 (−3.5, 35.1; 30.6; 117.4) | 5 (66.1, 22.3; 54.8) | 1 | 1 | 2 | 26 / 96 / 7 | 16 / 9 / 5 | none |
| 73 | 5 | 6 | 14 (37.7, 14.8; 25.4; 108.9) | 5 (−6.2, 27.1; 26.1) | 1 | 1 | 2 | 26 / 96 / 7 | 16 / 9 / 5 | none |
| 128 | 5 | 6 | 14 (−9.7, 56.6; 52.4; 41.8) | 5 (63.4, 20.9; 51.8) | 1 | 1 | 2 | 26 / 96 / 7 | 16 / 9 / 5 | none |
| 755 | 5 | 6 | 14 (−2.3, 27.3; 23.6; 42) | 5 (54.4, 21.4; 43.2) | 1 | 1 | 2 | 26 / 96 / 7 | 16 / 9 / 5 | none |
| 889 | 5 | 6 | 14 (38.7, 16; 26.7; 38) | 5 (−12.5, 64.2; 60.5) | 1 | 1 | 2 | 26 / 96 / 7 | 16 / 9 / 5 | none |
| 948 | 5 | 6 | 14 (−9, 58.2; 53.6; 31.8) | 5 (78, 32.5; 69.1) | 1 | 1 | 2 | 26 / 96 / 7 | 16 / 9 / 5 | none |
| 2026 | 4 | 6 | 14 (−7.3, 46.7; 42.5; 113.2) | 5 (68.9, 27.4; 58.9) | 1 | 1 | 2 | 26 / 96 / 7 | 16 / 9 / 5 | none |
| 8675309 | 4 | 6 | 14 (36.1, 13.8; 23.6; 79.1) | 5 (−6.6, 74.6; 68.1) | 1 | 1 | 2 | 26 / 96 / 7 | 16 / 9 / 5 | none |

Every seed has all four island biomes, the six places (lighthouse, beacon, milkwood, wreck, boat, pool), a keepsake for each of the five lights, and the whale 100 m offshore. **Nothing shrank in count against `bad9eec`.** The 18 m boat rule moved things instead:

| Seed | Colony | Seals | Other |
|---|---|---|---|
| 128 | moved 32.9 m; walk from home 21.5 → 52.4 m | | |
| 755 | moved 43.1 m; 26.7 → 23.6 m | moved 102.7 m; 133.2 → 43.2 m | oystercatchers moved 25.6 m |
| 889 | moved 40.6 m; 19.6 → 26.7 m | moved 53.7 m; 11.1 → 60.5 m | oystercatchers moved 25.6 m |
| 948 | moved 28 m; 27 → 53.6 m | | |
| 1847 | | moved 82 m; 64.6 → 142.2 m | |

Four of ten colonies and three of ten seal sites moved. Seeds 128 and 948 roughly doubled the walk to the penguins. Seed 1847's seals went to the far side of the island. Seeds 1, 42, 73, 2026 and 8675309 are unchanged. `wildlife.js` was not edited.

- **Skins.** There are none to unlock. The cat has one coat, a brown mackerel tabby, drawn by four materials chosen by distance (`coat`, `coatFar`, `coatFarthest`, `fur`). All four build on every seed. Penguins have one paint. No commit in history adds a selectable skin.
- **Latent crash.** `wildlife.js` falls back to `[fallback(+0.4), fallback(−0.4)].find(clear)` when no outcrop qualifies. If both lie within 18 m of the boat it returns `undefined` and the next line reads `colonyRock.theta`. No panel seed reaches it.
- **Debug port.** Two capture runs here attached to another agent's Chrome on CDP port 9471, and `pkill -f remote-debugging-port=9471` was run three times, which will have closed that agent's browser. Give each agent a port and kill by PID only.
