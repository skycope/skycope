# Worlds lane: hand-back after steps 1 and 2 (provider and scene host)

Branch `worktree-agent-abd9b415f590e0300`, merged with `magic-round2` at 87ad790.

## Conclusions

- **The game can now hold more than one world.** A scene supplies a root group, a world provider, a light rig, a WebGPU pass mask, a spawn pose and a dispose. The host takes the cat in and out through a dip to black.
- **Nothing on the island changes.**
  - The island's provider *is* terrain.js's own functions, so the walker is bit for bit what it was. I checked 18,000 frames of random walks on seed 1847, with the sea, orbits and jumps, against the previous walker: no difference in any field of the cat or the camera.
  - The scene machinery costs the island one property test per frame (`host.phase !== "island"`) and six boolean tests on the pass calls.
  - Island load time is unchanged: no scene is registered, and scenes build only when asked.
- **Leaving puts the island back exactly.** The island's walker, camera and clock are set aside untouched and restored. The land layer's hidden drawables, sun, sky light, exposure, fog, the cat's fill and the clear colour are saved and restored value for value. Node tests check both.
- **Not yet seen in a browser.** The brief allows no browser before step 3 has geometry, and `src/scenes.js` registers no scene yet. The renderer side is checked with a stand-in renderer and `npm run build`. Its first real look comes with the roots.

## What exists

| File | What |
|---|---|
| `src/world.js` | `ISLAND_WORLD`, the island's own `groundHeight`, `shoreDistance`, the seabed, the footstep kind and `HOME_START`. `enclosedWorld(p)` fills in a scene with no sea (shore 1e3, no seabed, rock underfoot). |
| `src/walker.js` | `createWalker(obstacles, sea, wake, world = ISLAND_WORLD)`. Inside, the terrain functions are bound from the world under their old names, so `solveBoom`, `lensGround` and the rest are untouched. The seabed and the spawn come from the world. The walker exposes `world`. `surfaceOf(obstacles, world)`. `surfaceKind` delegates to the island's. |
| `src/footing.js` | `createFooting({ ..., ground })` and `groundOf(domes, ground)`. Both default to the island. |
| `src/paw-contact.js` | Prints and footsteps ask `state.walker.world`. |
| `src/scene-host.js` | The host. It covers the scene contract (documented at the top), the dip (`DIP`: 0.7 s out, 0.15 s hold, 0.7 s in, matching the veil's 1.4 s), the swap at black of `state.walker`, `state.flight` and `state.time`, lazy building in idle slices, and waiting at black for the scene's programs for at most 4 s. Scenes can call `host.leave()` from their `update`, and `dispose()` frees everything. |
| `src/scene-render.js` | The land layer's side. It hides every island drawable except the cat's own (body, contact shadow, prints, dust, spray) and adds the scene root under `land`. The scene's rig drives the same sun, `environmentIntensity`, `CAT_SKY`, fog, exposure and the coat's lamp (the wisp), so no program changes. The island's sun-shadow is set to `shadow.intensity = 0` (a uniform). Each frame renders the cat's shadow and then one render of the scene. Under `?perf`, `data-scene-triangles` and `data-scene-draw-calls` are written once a second. `warm(root)` compiles a scene's programs in idle slices (`src/prewarm.js`). |
| `src/landscape.js` | Adds `enterScene`, `leaveScene`, `renderScene` and `warmScene`, and the set of the cat's parts. 13 lines, all regional. |
| `src/main.js` | Creates the host (classic renderer only) and draws the dip veil (a black div at z-index 1). While a scene with no pass is in, `renderAway` runs the scene's clock, walker, sounds (no sea, wind or rain) and the land-layer render, and nothing else. Each of the six passes is gated on `host.passes` (all on for the island). `?scene=<id>` enters a scene after the reveal. Tap-to-walk asks the world's shore. |
| `src/scenes.js` | The registry. It is empty until the roots exist. |

## How to enter a scene for review

`?scene=<id>` (with `&perf` for the triangle and draw counts on `#sky`'s dataset as `sceneTriangles` and `sceneDrawCalls`). There is no scene yet. From step 3: `/?seed=1847&scene=roots`.

## Tests

- `tests/worlds.test.js`
  - The island provider is terrain.js itself and is the walker's default.
  - An explicit island walker matches the default frame for frame.
  - A scene's walker spawns at the scene's spawn, stands on its ground, is held by its walls and never meets the sea.
- `tests/scene-host.test.js`
  - With no scene entered, the host changes nothing: no swap, no scheduling, all passes on.
  - Entering darkens, swaps at black and fades in. In the scene, the walls hold and the scene's `update` triggers the leave. Leaving restores the island's cat, camera and clock exactly, and the scene is disposed once.
  - The build is sliced, with one build at a time. An unprepared scene is built at black.
  - The host waits at black for programs, for at most `DIP.wait`.
  - `dispose()` while away restores the island.
- `tests/scene-render.test.js`
  - With a stand-in renderer: enter hides the island but keeps the cat, and sets the rig and the coat's lamp.
  - Leave restores every drawable's visibility and every light value exactly. A second leave changes nothing.
- The full suite (`BOAT_SWEEP=1 node --test`) and `npm run build`: see the hand-back message for the result on this tree. The census does not change: nothing is added to the island's scene.

## Triangle and draw counts

None yet: there is no scene. The away frame draws only the scene root and the cat: no shadow map refresh, no lens pass, no archipelago, no WebGPU pass.

## What is left

1. **Step 3, the roots.**
   - A way in sited per seed through the landmark layout rules.
   - A seeded braided maze with `roof` ceilings and organic rock and root walls, lit by the wisp, growth and one shaft onto a still pool.
   - A reward that comes back to the island.
   - Approach triggers `host.prepare("roots")`. Walking into the hollow triggers `host.enter`. It re-arms only after the cat has left the hollow's zone, because coming back puts the cat exactly where it went in.
   - Place the scene far from the island (for example around (-1500, -1500)), so its prints and the island's never meet.
2. **Step 4.** A 200-seed property test (solvable, heart reachable, boom at least its minimum and lens outside solid for every cell and eight yaws), plus `buildWorld(seed, sceneId)` in `tests/qa-world.js`, plus the worst-view triangle and draw counts.

Known limits of the host as built:

- The coat's lamp is the boat lantern's fixed warm orange.
- In a scene the island's critters and footing are not used.
- Photo mode works, but its framing of a ceremony knows only the island.

## What the undersea scene will need from the host

- **Passes.** A partial pass mask: water from below and sky, not clouds or foam. `main.js` gates each pass already, but `renderAway` runs only when a scene keeps *no* pass. A scene keeping some falls through to the island's frame (it would update the island and call `landscape.render`). That frame needs its own branch: the sea uniforms built from the scene's clock, `renderScene` in place of `render`, and the masked passes. The comment at `const passes` in `main.js` marks the spot.
- **Sea and wake.** The host gives a scene's walker no sea (`createWalker(..., null, null, provider)`). The undersea needs the island's `state.sea` and `state.wake` passed through, and a provider whose seabed is the seabed with free vertical movement. That walker change is a new mode, not provided yet.
- **Rig.** A rig with fog by depth and a blue key from above. The rig already carries `fog`, `key`, `sky`, `environment`, `exposure` and `background`.
- **Transition.** A bubble wipe in place of the black dip: the dip's opacity comes from `host.dark` through `dipVeil` in `main.js`, so a scene-chosen veil is a small change there.
