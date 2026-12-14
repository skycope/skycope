# QA scan

Seeds 1847, 1, 42, 128, 755, 889, 2026. 70 distinct findings (18 severity 3, 32 severity 2), 0 not in the known list. Regenerate: `node scripts/qa-scan.mjs`.

## Findings, worst first

| S | rule / class | seeds | register | what |
|---|---|---|---|---|
| 3 | floating/penguin | 7/7 @30,60,120Hz | QA-18 | penguin afloat rides on top of the water: its underside is at or above the surface in 39% of its frames at sea (up to 0.35 m clear), so the whole body shows dry (seed 1847 at -17.4, 0.2, 39.1) |
| 3 | floating/seal | 7/7 @30,60,120Hz | QA-18 | seal swims with only 41% of its height under water: it lies on the sea as on a rock, body dry (a swimming seal shows its head and back) |
| 3 | heading-snap/standing-gull | 7/7 @30,60,120Hz | QA-07 | standing-gull turned more than 50° in a single frame 61× at 60 Hz (first: -57° at t=5.68s) (seed 1847 at 25.5, 0.0, 7.6) |
| 3 | interaction/cat × tide pool | 7/7 | QA-01 | cat in tide pool: nothing answers at all (no ripple, wake, spray, wetness or sound) |
| 3 | jolt/wisp | 7/7 @30,60,120Hz | QA-16 | the wisp's velocity jolted (over 90 m/s², 0.6 m/s in a frame) 48× at 60 Hz (first: stop, mode lead→lead, t=6.3s, step 0.01 m) (seed 1847 at -9.5, 1.7, 39.3) |
| 3 | seam/bark-along | 7/7 | QA-23 | the bark pattern slips along the trunk at 1599 of 1608 segment joins (99%), by up to 74.0 m of pattern: each segment measures "along" on its own axis from the world origin, so any bend restarts the bark (seed 1847 at 90.6, 16.0, 79.9) |
| 3 | seam/bark-round | 7/7 | QA-23 | the bark pattern jumps round the trunk at 1198 of 1608 joins (75%), by up to 45.7 cm: each segment scales its circle by its own base radius and its own roll, and the taper is left out (seed 1847 at 90.6, 16.0, 79.9) |
| 3 | camera-hitch/camera:past-trunks | 5/7 @60,120Hz | QA-03 | past-trunks @60 Hz: the lens jolted (over 54 m/s²) 6× (worst 1.58 m/s in one frame at t=4.55s, when the cat itself stepped 0.057 m) |
| 3 | camera-hitch/camera:weave-trunks | 4/7 @60Hz | QA-03 | weave-trunks @60 Hz: the lens jolted (over 54 m/s²) 12× (worst 8.44 m/s in one frame at t=5.67s, when the cat itself stepped 0.014 m) |
| 3 | placement/penguin | 4/7 | QA-19 | the penguins live inside the wreck's zone (their ground overlaps it by 11.7 m): animals stand among its parts and a chase ends in them (seed 1847 at -5.1, 0.0, 36.2) |
| 3 | camera-hitch/camera:round-milkwood | 3/7 @60Hz | QA-03 | round-milkwood @60 Hz: the lens jolted (over 54 m/s²) 20× (worst 120.26 m/s in one frame at t=3.62s, when the cat itself stepped 0.016 m) |
| 3 | camera-hitch/camera:through-penguins | 2/7 @30,60,120Hz | QA-03 | through-penguins @120 Hz: the lens jolted (over 54 m/s²) 36× (worst 112.63 m/s in one frame at t=5.17s, when the cat itself stepped 0.005 m) |
| 3 | placement/seal | 2/7 | QA-19 | the seals live inside the pool's zone (their ground overlaps it by 6.5 m): animals stand among its parts and a chase ends in them (seed 1 at 128.1, 0.0, 100.5) |
| 3 | teleport/penguin | 2/7 @60Hz | QA-05 | penguin jumped 1.51 m in one frame 5× at 60 Hz (first: instance 6 at t=68.82s, -9.4,-0.12,28.6 → -9.4,1.4,28.6, 74 m from the eye) (seed 42 at -9.4, 1.4, 28.6) |
| 3 | camera-hitch/camera:orbit-while-running | 1/7 @60Hz | QA-03 | orbit-while-running @60 Hz: the lens jolted (over 54 m/s²) 7× (worst 6.82 m/s in one frame at t=2.18s, when the cat itself stepped 0.054 m) |
| 3 | pop-in/ground-detail | 1/7 | QA-10 | ground-detail: 100% of instances end at 30 m, where one is 25 px across (the largest 40 px): they fill in over 3 m (0.55 s at a run) as the cat approaches, on a screen-door dissolve |
| 3 | pop-in/shoots | 1/7 | QA-10 | shoots: 17% of instances are dropped at 16 m, where one is 32 px across (the largest 59 px): they fill in over 1.6 m (0.29 s at a run) as the cat approaches, on a screen-door dissolve |
| 3 | pop-in/wood | 1/7 | QA-10 | wood: 26% of instances are dropped at 16 m, where one is 36 px across (the largest 107 px): they fill in over 1.6 m (0.29 s at a run) as the cat approaches, on a screen-door dissolve |
| 2 | anchoring/shoots | 7/7 | QA-22 | from 16 m, 20952 of 77608 drawn leaf shoots grow from no drawn wood that reaches the ground (worst far from any) (seed 1847 at 62.1, 14.7, 96.9) |
| 2 | anchoring/wood | 7/7 | QA-22 | from 16 m, 2420 of 44387 drawn wood pieces hang from wood the level leaves out though it would be 1.5 px wide (thickest loose 2.4 cm across) (seed 1847 at 76.0, 12.1, 96.0) |
| 2 | heading-snap/butterfly | 7/7 @30,60,120Hz | QA-07 | butterfly turned more than 50° in a single frame 51× at 60 Hz (first: -180° at t=6.35s) (seed 1847 at 58.6, 0.0, 44.9) |
| 2 | interaction/penguins × deep water | 7/7 | QA-02 | penguins in deep water: answers with pose, wet, sound but not wake (it leaves no mark on the water itself) |
| 2 | interaction/penguins × shallows | 7/7 | QA-02 | penguins in shallows: nothing answers at all (no ripple, wake, spray, wetness or sound) |
| 2 | interaction/penguins × surf | 7/7 | QA-02 | penguins in surf: answers with pose, wet, sound but not wake, spray (it leaves no mark on the water itself) |
| 2 | interaction/penguins × wet sand | 7/7 | QA-02 | penguins in wet sand: nothing answers at all (no ripple, wake, spray, wetness or sound) |
| 2 | interaction/seals × deep water | 7/7 | QA-02 | seals in deep water: answers with pose, wet, sound, spray but not wake (it leaves no mark on the water itself) |
| 2 | interaction/seals × shallows | 7/7 | QA-02 | seals in shallows: nothing answers at all (no ripple, wake, spray, wetness or sound) |
| 2 | interaction/seals × surf | 7/7 | QA-02 | seals in surf: answers with pose, wet, sound, spray but not wake (it leaves no mark on the water itself) |
| 2 | interaction/whale × deep water | 7/7 | QA-02 | whale in deep water: answers with spray, sound, pose but not ripple (it leaves no mark on the water itself) |
| 2 | scale/oystercatcher | 7/7 | QA-07 | oystercatcher length is 0.35 m at life size (0.49 m drawn); a real African oystercatcher is 0.42–0.5 m |
| 2 | scale/standing-gull | 7/7 | QA-07 | standing-gull length is 0.46 m at life size (0.64 m drawn); a real kelp gull (standing) is 0.54–0.65 m |
| 2 | speed/penguin | 7/7 @60,120Hz | QA-05 | penguin reached 13.6 m/s at 60 Hz (instance 13 at t=114.13s, -16.8,-0.16,37.14 → -16.8,0.06,37.11 in one frame); a real one tops out near 6.0 m/s (8.4 drawn) (seed 1847 at -16.8, 0.1, 37.1) |
| 2 | speed/standing-gull | 7/7 @60,120Hz | QA-07 | standing-gull reached 64.1 m/s at 60 Hz (instance 3 at t=283.9s, -8.8,1.13,39.29 → -8.81,0.06,39.31 in one frame); a real one tops out near 16.0 m/s (22.4 drawn) (seed 1847 at -8.8, 0.1, 39.3) |
| 2 | buried/oystercatcher | 6/7 @30,60,120Hz | QA-07 | oystercatcher was 3.34 m inside the ground or a rock (20.3% of frames): it walks through what the cat walks over (seed 1847 at 54.7, 0.1, 22.9) |
| 2 | jitter/penguin | 6/7 @30,60,120Hz | QA-05 | penguin heading trembles (reverses every frame at over 90°/s for 4+ frames) 22.7× a minute per animal at 60 Hz |
| 2 | placement/tortoise | 5/7 | QA-19 | the tortoises live inside the home-lantern's zone (their ground overlaps it by 1.1 m): animals stand among its parts and a chase ends in them (seed 1847 at 11.3, 0.0, 16.0) |
| 2 | buried/penguin | 1/7 @60Hz | QA-05 | penguin was 1.32 m inside the ground or a rock (7.2% of frames): it walks through what the cat walks over (seed 42 at -7.4, -0.0, 28.2) |
| 2 | buried/standing-gull | 1/7 @60Hz | QA-07 | standing-gull was 1.12 m inside the ground or a rock (3.2% of frames): it walks through what the cat walks over (seed 755 at 37.8, 0.4, 15.5) |
| 2 | camera-hitch/camera:downhill-run | 1/7 @60Hz | QA-03 | downhill-run @60 Hz: the lens jolted (over 54 m/s²) 3× (worst 1.24 m/s in one frame at t=0.23s, when the cat itself stepped 0.029 m) |
| 2 | camera-hitch/camera:orbit-fast | 1/7 @60Hz | QA-03 | orbit-fast @60 Hz: the view's turn rate jolted (over 1680°/s²) 1× (worst 44°/s in one frame at t=0.03s) |
| 2 | camera-hitch/camera:round-beacon | 1/7 @120Hz | QA-03 | round-beacon @120 Hz: the view's turn rate jolted (over 1680°/s²) 1× (worst 19°/s in one frame at t=0.29s) |
| 2 | camera-hitch/camera:round-pool | 1/7 @120Hz | QA-03 | round-pool @120 Hz: the lens jolted (over 54 m/s²) 2× (worst 5.35 m/s in one frame at t=10.74s, when the cat itself stepped 0.008 m) |
| 2 | overlap/seal | 1/7 @60Hz | QA-18 | two seals are within a fifth of a body length of each other, centre to centre, in 6% of frames (closest 0.02 body lengths): one inside another |
| 2 | pop-in/fronds | 1/7 | QA-10 | fronds: 37% of instances are dropped at 50 m, where one is 26 px across (the largest 82 px): they fill in over 4 m (0.74 s at a run) as the cat approaches, on a screen-door dissolve |
| 2 | pop-in/reeds | 1/7 | QA-10 | reeds: 100% of instances end at 90 m, where one is 15 px across (the largest 28 px): they fill in over 4 m (0.74 s at a run) as the cat approaches, on a screen-door dissolve |
| 2 | pop-in/rock | 1/7 | QA-10 | rock: 80% of instances are dropped at 55 m, where one is 33 px across (the largest 156 px): they fill in over 4 m (0.74 s at a run) as the cat approaches, on a screen-door dissolve |
| 2 | pop-in/shrubs | 1/7 | QA-10 | shrubs: 100% of instances end at 75 m, where one is 20 px across (the largest 40 px): they fill in over 4 m (0.74 s at a run) as the cat approaches, on a screen-door dissolve |
| 2 | pop-in/succulents | 1/7 | QA-10 | succulents: 27% of instances are dropped at 75 m, where one is 13 px across (the largest 22 px): they fill in over 4 m (0.74 s at a run) as the cat approaches, on a screen-door dissolve |
| 2 | pop-in/turf | 1/7 | QA-10 | turf: 75% of instances are dropped at 42 m, where one is 35 px across (the largest 57 px): they fill in over 4 m (0.74 s at a run) as the cat approaches, on a screen-door dissolve |
| 2 | speed/oystercatcher | 1/7 @120Hz | QA-07 | oystercatcher reached 41.8 m/s at 120 Hz (instance 0 at t=855.98s, -9.27,0.43,41.53 → -9.28,0.08,41.53 in one frame); a real one tops out near 16.0 m/s (22.4 drawn) (seed 1847 at -9.3, 0.1, 41.5) |
| 1 | bulk/dolphin | 7/7 |  | dolphin body is 56.0 litres at life size; a real dusky / common dolphin weighs 70–150 kg: thin (0.89× the least it should displace) |
| 1 | buried/crab | 7/7 @30,60,120Hz |  | crab was 3.92 m inside the ground or a rock (18.1% of frames): it walks through what the cat walks over (seed 1847 at 127.0, 0.5, 69.8) |
| 1 | buried/flowers | 7/7 |  | 17 of 19109 flowers instances lie wholly under a walkable surface (deepest 0.16 m): swallowed by a rock or a landmark's tile (seed 1847 at 81.8, 0.0, 46.7) |
| 1 | buried/ground-detail | 7/7 |  | 12 of 3730 ground-detail instances lie wholly under a walkable surface (deepest 13.08 m): swallowed by a rock or a landmark's tile (seed 1847 at 125.0, 0.0, 60.1) |
| 1 | interaction/boat × surf | 7/7 |  | boat in surf: answers with wake, sound, pose but not spray |
| 1 | interaction/boat × wet sand | 7/7 |  | boat in wet sand: answers with sound, pose but not print |
| 1 | scale/cormorant-flock | 7/7 |  | cormorant-flock span is 0.68 m at life size (0.95 m drawn); a real Cape cormorant (flying) is 0.95–1.1 m |
| 1 | scale/gull-flock | 7/7 |  | gull-flock span is 0.89 m at life size (1.25 m drawn); a real kelp gull (soaring) is 1.25–1.42 m |
| 1 | under-gap/boat | 7/7 |  | boat: 73% of its base outline (206 of 284 columns) hangs above the terrain, worst 0.45 m (a candidate: an overhang reads the same; look at the sheet) (seed 1847 at 77.9, 0.0, 38.9) |
| 1 | under-gap/lighthouse | 7/7 |  | lighthouse: 20% of its base outline (203 of 996 columns) hangs above the terrain, worst 0.44 m (a candidate: an overhang reads the same; look at the sheet) (seed 1847 at 121.6, 0.0, 54.5) |
| 1 | under-gap/wreck | 7/7 |  | wreck: 27% of its base outline (236 of 873 columns) hangs above the terrain, worst 0.45 m (a candidate: an overhang reads the same; look at the sheet) (seed 1847 at -6.4, 0.0, 34.4) |
| 1 | buried/needles | 6/7 |  | 3 of 7878 needles instances lie wholly under a walkable surface (deepest 0.11 m): swallowed by a rock or a landmark's tile (seed 1847 at 81.8, 0.0, 46.5) |
| 1 | parts/milkwood | 6/7 |  | milkwood: a 0.32 m part (1 piece(s), places-foliage) touches nothing: 5 cm from the rest, 4.10 m above the ground (seed 1847 at 21.0, 12.5, 67.1) |
| 1 | buried/blades | 4/7 |  | 1 of 11047 blades instances lie wholly under a walkable surface (deepest 0.42 m): swallowed by a rock or a landmark's tile (seed 42 at 24.3, 0.0, 67.3) |
| 1 | buried/succulents | 3/7 |  | 1 of 2869 succulents instances lie wholly under a walkable surface (deepest 0.02 m): swallowed by a rock or a landmark's tile (seed 42 at 64.7, 0.0, 118.3) |
| 1 | interaction/cat × wet sand | 3/7 |  | cat never met wet sand in the probe (not measured) |
| 1 | speed/butterfly | 3/7 @60,120Hz |  | butterfly reached 27.4 m/s at 120 Hz (instance 13 at t=678.9s, 3.56,7.82,15.66 → 3.75,7.82,15.78 in one frame); a real one tops out near 5.0 m/s (7.0 drawn) (seed 1847 at 3.8, 7.8, 15.8) |
| 1 | buried/turf | 2/7 |  | 2 of 12607 turf instances lie wholly under a walkable surface (deepest 1.02 m): swallowed by a rock or a landmark's tile (seed 1847 at 17.9, 0.0, 74.2) |
| 1 | buried/shrubs | 1/7 |  | 1 of 6555 shrubs instances lie wholly under a walkable surface (deepest 0.04 m): swallowed by a rock or a landmark's tile (seed 128 at 76.1, 0.0, 115.0) |
| 1 | under-gap/milkwood | 1/7 |  | milkwood: 18% of its base outline (9 of 51 columns) hangs above the terrain, worst 0.43 m (a candidate: an overhang reads the same; look at the sheet) (seed 889 at 56.4, 0.0, 96.0) |

Known findings that did not show in this run (fixed, or outside what was run): QA-04 buried/seal; QA-04 heading-snap/seal; QA-04 speed/seal; QA-04 teleport/seal

### Scale (seed 1847; the island is drawn 1.4× life)

| class | real | measure | built | life | realRange | ratio | litres | realMass | vsCat | vsCatReal | massVsCat | massVsCatReal |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| gull-flock | kelp gull (soaring) | span | 1.25 | 0.893 | 1.25–1.42 | 0.67 | 0.13 |  | 3.57 | 4.63–6.17 |  |  |
| cormorant-flock | Cape cormorant (flying) | span | 0.95 | 0.679 | 0.95–1.1 | 0.66 | 0.18 |  | 2.71 | 3.52–4.78 |  |  |
| dolphin | dusky / common dolphin | length | 2.35 | 1.679 | 1.7–2.5 | 0.8 | 56.02 | 70–150 | 6.71 | 6.3–10.87 | 10.2 | 12.73–41.67 |
| cat | domestic cat | shoulder | 0.35 | 0.25 | 0.23–0.27 | 1 | 5.49 | 3.6–5.5 | 1 | 0.85–1.17 | 1 | 0.65–1.53 |
| butterfly | cabbage white / painted lady | span | 0.068 | 0.049 | 0.045–0.07 | 0.84 | 0 |  | 0.19 | 0.17–0.3 |  |  |
| crab | ghost crab (legs out) | span | 0.088 | 0.063 | 0.06–0.12 | 0.7 | 0.01 |  | 0.25 | 0.22–0.52 |  |  |
| standing-gull | kelp gull (standing) | length | 0.637 | 0.455 | 0.54–0.65 | 0.76 | 2.28 | 0.9–1.35 | 1.82 | 2–2.83 | 0.42 | 0.16–0.38 |
| penguin | African penguin (standing) | height | 0.664 | 0.475 | 0.45–0.6 | 0.9 | 5.42 | 2.2–3.7 | 1.9 | 1.67–2.61 | 0.99 | 0.4–1.03 |
| seal | Cape fur seal | length | 2.762 | 1.973 | 1.2–2.3 | 1.13 | 177.89 | 40–300 | 7.89 | 4.44–10 | 32.4 | 7.27–83.33 |
| whale | southern right whale | length | 14.561 | 14.561 | 13–17 | 0.97 | 73097.86 | 35000–80000 | 41.6 | 48.15–73.91 | 13314.73 | 6363.64–22222.22 |
| tortoise | angulate tortoise (head to tail) | length | 0.425 | 0.303 | 0.17–0.31 | 1.26 | 2.74 | 0.7–2.1 | 1.21 | 0.63–1.35 | 0.5 | 0.13–0.58 |
| oystercatcher | African oystercatcher | length | 0.488 | 0.348 | 0.42–0.5 | 0.76 | 1.53 | 0.58–0.8 | 1.39 | 1.56–2.17 | 0.28 | 0.11–0.22 |

### Interaction matrix (seed 1847)

| actor | medium | reached | responds | missing | notes |
|---|---|---|---|---|---|
| cat | tide pool | true | — | ripple wet pose sound | 13 paw steps, 0 counted as in water; the pool's drawn water stands 0.29 m over its floor (the cat's leg is 0.28 m) but walker.water() there is the sea's level 0.15, under the floor at 0.47: the pool is a painted mesh (place-shore.js buildPool), unknown to the walker, the wake and the coat |
| cat | shallows | true | sound ripple pose spray |  |  |
| cat | surf | true | sound ripple pose spray wake wet |  |  |
| cat | deep water | true | pose spray wake wet ripple |  |  |
| cat | wet sand | true | print sound |  |  |
| seals | shallows | false | — | ripple spray sound |  |
| seals | surf | true | pose wet sound spray | wake | events here: splash; spray bursts 1; rings 0 |
| seals | deep water | true | pose wet sound spray | wake | events here: splash; spray bursts 3; rings 0 |
| penguins | wet sand | true | pose | print sound |  |
| penguins | shallows | true | pose | ripple spray sound |  |
| penguins | surf | true | pose wet sound | wake spray | events here: splash; spray bursts 0; rings 0 |
| penguins | deep water | true | pose wet sound | wake | events here: splash; spray bursts 0; rings 0 |
| whale | deep water | true | spray sound pose | ripple | whale.js blow/splash/splashTail → spray.emit; events blow, breach, crash, slap, fluke; no mark on the sea surface itself (wake.js takes only the cat and the boat) |
| boat | wet sand | true | sound pose | print | launch slides on the logs (boat-launch.js); no keel groove or wet trail in the sand |
| boat | shallows | true | wake ripple sound pose |  | boat.js: wake.boat() each frame afloat; wake.ring on launch (boat.js:245) |
| boat | surf | true | wake sound pose | spray | boat-dynamics.js rides the drawn swell; wake.boat() trail; no bow spray |
| boat | deep water | true | wake sound pose |  | wake.boat() trail (9 points, 14 s life) |

### Grounding: vegetation, all seeds

| seed | class | count | floating | worstGap | at | buried | deepest |
|---|---|---|---|---|---|---|---|
| 1847 | wood | 50116 | 0 | 0 |  | 0 | 0 |
| 1847 | ground-detail | 3730 | 0 | 0 |  | 12 | 13.08 |
| 1847 | shoots | 93075 | 0 | 0 |  | 0 | 0 |
| 1847 | blades | 10406 | 0 | 0 |  | 0 | 0 |
| 1847 | turf | 12607 | 0 | 0 |  | 2 | 1.02 |
| 1847 | reeds | 374 | 0 | 0 |  | 0 | 0 |
| 1847 | fronds | 1259 | 0 | 0 |  | 0 | 0 |
| 1847 | needles | 7878 | 0 | 0 |  | 3 | 0.11 |
| 1847 | shrubs | 6595 | 0 | 0 |  | 0 | 0 |
| 1847 | succulents | 2762 | 0 | 0 |  | 0 | 0 |
| 1847 | flowers | 19109 | 0 | 0 |  | 17 | 0.16 |
| 1 | wood | 42017 | 0 | 0 |  | 0 | 0 |
| 1 | ground-detail | 3591 | 0 | 0 |  | 14 | 12.78 |
| 1 | shoots | 78760 | 0 | 0 |  | 0 | 0 |
| 1 | blades | 10183 | 0 | 0 |  | 0 | 0 |
| 1 | turf | 14483 | 0 | 0 |  | 0 | 0 |
| 1 | reeds | 386 | 0 | 0 |  | 0 | 0 |
| 1 | fronds | 1162 | 0 | 0 |  | 0 | 0 |
| 1 | needles | 9318 | 0 | 0 |  | 8 | 0.05 |
| 1 | shrubs | 6740 | 0 | 0 |  | 0 | 0 |
| 1 | succulents | 2902 | 0 | 0 |  | 0 | 0 |
| 1 | flowers | 19603 | 0 | 0 |  | 23 | 0.11 |
| 42 | wood | 41889 | 0 | 0 |  | 0 | 0 |
| 42 | ground-detail | 3738 | 0 | 0 |  | 11 | 13.29 |
| 42 | shoots | 77921 | 0 | 0 |  | 0 | 0 |
| 42 | blades | 11047 | 0 | 0 |  | 1 | 0.42 |
| 42 | turf | 13391 | 0 | 0 |  | 0 | 0 |
| 42 | reeds | 416 | 0 | 0 |  | 0 | 0 |
| 42 | fronds | 703 | 0 | 0 |  | 0 | 0 |
| 42 | needles | 9378 | 0 | 0 |  | 13 | 0.09 |
| 42 | shrubs | 6610 | 0 | 0 |  | 0 | 0 |
| 42 | succulents | 2869 | 0 | 0 |  | 1 | 0.02 |
| 42 | flowers | 20609 | 0 | 0 |  | 30 | 0.15 |
| 128 | wood | 49246 | 0 | 0 |  | 0 | 0 |
| 128 | ground-detail | 3729 | 0 | 0 |  | 14 | 13.34 |
| 128 | shoots | 88067 | 0 | 0 |  | 0 | 0 |
| 128 | blades | 11247 | 0 | 0 |  | 3 | 0.22 |
| 128 | turf | 13131 | 0 | 0 |  | 0 | 0 |
| 128 | reeds | 417 | 0 | 0 |  | 0 | 0 |
| 128 | fronds | 1565 | 0 | 0 |  | 0 | 0 |
| 128 | needles | 9972 | 0 | 0 |  | 0 | 0 |
| 128 | shrubs | 6555 | 0 | 0 |  | 1 | 0.04 |
| 128 | succulents | 3250 | 0 | 0 |  | 0 | 0 |
| 128 | flowers | 20464 | 0 | 0 |  | 5 | 0.07 |
| 755 | wood | 29762 | 0 | 0 |  | 0 | 0 |
| 755 | ground-detail | 3709 | 0 | 0 |  | 21 | 13.12 |
| 755 | shoots | 50020 | 0 | 0 |  | 0 | 0 |
| 755 | blades | 9421 | 0 | 0 |  | 0 | 0 |
| 755 | turf | 13522 | 0 | 0 |  | 0 | 0 |
| 755 | reeds | 466 | 0 | 0 |  | 0 | 0 |
| 755 | fronds | 3871 | 0 | 0 |  | 0 | 0 |
| 755 | needles | 7803 | 0 | 0 |  | 13 | 0.14 |
| 755 | shrubs | 6397 | 0 | 0 |  | 0 | 0 |
| 755 | succulents | 2944 | 0 | 0 |  | 5 | 0.03 |
| 755 | flowers | 18394 | 0 | 0 |  | 30 | 0.21 |
| 889 | wood | 30792 | 0 | 0 |  | 0 | 0 |
| 889 | ground-detail | 3520 | 0 | 0 |  | 11 | 13.12 |
| 889 | shoots | 53589 | 0 | 0 |  | 0 | 0 |
| 889 | blades | 10689 | 0 | 0 |  | 1 | 0.05 |
| 889 | turf | 12596 | 0 | 0 |  | 3 | 1.9 |
| 889 | reeds | 420 | 0 | 0 |  | 0 | 0 |
| 889 | fronds | 2519 | 0 | 0 |  | 0 | 0 |
| 889 | needles | 8373 | 0 | 0 |  | 11 | 0.11 |
| 889 | shrubs | 6646 | 0 | 0 |  | 0 | 0 |
| 889 | succulents | 2862 | 0 | 0 |  | 0 | 0 |
| 889 | flowers | 19443 | 0 | 0 |  | 20 | 0.17 |
| 2026 | wood | 31954 | 0 | 0 |  | 0 | 0 |
| 2026 | ground-detail | 3591 | 0 | 0 |  | 14 | 13.32 |
| 2026 | shoots | 55685 | 0 | 0 |  | 0 | 0 |
| 2026 | blades | 9479 | 0 | 0 |  | 4 | 0.1 |
| 2026 | turf | 14099 | 0 | 0 |  | 0 | 0 |
| 2026 | reeds | 417 | 0 | 0 |  | 0 | 0 |
| 2026 | fronds | 2946 | 0 | 0 |  | 0 | 0 |
| 2026 | needles | 7149 | 0 | 0 |  | 6 | 0.04 |
| 2026 | shrubs | 6654 | 0 | 0 |  | 0 | 0 |
| 2026 | succulents | 2851 | 0 | 0 |  | 3 | 0.03 |
| 2026 | flowers | 17964 | 0 | 0 |  | 25 | 0.08 |

### Anchoring at every level of detail: what is drawn from each distance (a loose piece hangs from wood left out though wider than a pixel)

| seed | distance | woodDrawn | woodLoose | thickestLoose | shootsDrawn | shootsLoose | worstGap |
|---|---|---|---|---|---|---|---|
| 1847 | 0 | 50116 | 0 | 0 | 93075 | 0 | 0 |
| 1847 | 8 | 50116 | 0 | 0 | 93075 | 0 | 0 |
| 1847 | 16 | 44387 | 2420 | 0.012 | 77608 | 20952 | no wood |
| 1847 | 18 | 37077 | 2014 | 0.012 | 77608 | 20952 | no wood |
| 1847 | 29 | 37077 | 1086 | 0.012 | 77608 | 12153 | 1.47 |
| 1847 | 36 | 30099 | 0 | 0 | 77608 | 0 | 0 |
| 1847 | 48 | 30099 | 0 | 0 | 39663 | 0 | 0 |
| 1847 | 90 | 4939 | 0 | 0 | 39663 | 15370 | no wood |
| 1847 | 100 | 4939 | 0 | 0 | 26662 | 6855 | no wood |
| 1 | 0 | 42017 | 0 | 0 | 78760 | 0 | 0 |
| 1 | 8 | 42017 | 0 | 0 | 78760 | 0 | 0 |
| 1 | 16 | 35752 | 2591 | 0.012 | 66281 | 23110 | no wood |
| 1 | 18 | 29126 | 2234 | 0.012 | 66281 | 23110 | no wood |
| 1 | 29 | 29126 | 1143 | 0.012 | 66281 | 13419 | 1.8 |
| 1 | 36 | 20815 | 0 | 0 | 66281 | 0 | 0 |
| 1 | 48 | 20815 | 0 | 0 | 33077 | 0 | 0 |
| 1 | 90 | 2808 | 1 | 0.07 | 33077 | 10698 | no wood |
| 1 | 100 | 2808 | 1 | 0.07 | 22060 | 4520 | no wood |
| 42 | 0 | 41889 | 0 | 0 | 77921 | 0 | 0 |
| 42 | 8 | 41889 | 0 | 0 | 77921 | 0 | 0 |
| 42 | 16 | 38346 | 2029 | 0.012 | 65237 | 15377 | no wood |
| 42 | 18 | 32146 | 1734 | 0.012 | 65237 | 15377 | no wood |
| 42 | 29 | 32146 | 913 | 0.012 | 65237 | 8738 | no wood |
| 42 | 36 | 25764 | 0 | 0 | 65237 | 0 | 0 |
| 42 | 48 | 25764 | 0 | 0 | 32617 | 0 | 0 |
| 42 | 90 | 4945 | 2 | 0.073 | 32617 | 14161 | no wood |
| 42 | 100 | 4945 | 2 | 0.073 | 22664 | 7320 | no wood |
| 128 | 0 | 49246 | 0 | 0 | 88067 | 0 | 0 |
| 128 | 8 | 49246 | 0 | 0 | 88067 | 0 | 0 |
| 128 | 16 | 42049 | 2980 | 0.012 | 74128 | 25067 | no wood |
| 128 | 18 | 33936 | 2513 | 0.012 | 74128 | 25067 | no wood |
| 128 | 29 | 33936 | 1271 | 0.012 | 74128 | 13771 | 0.9 |
| 128 | 36 | 25386 | 0 | 0 | 74128 | 0 | 0 |
| 128 | 48 | 25386 | 0 | 0 | 37462 | 0 | 0 |
| 128 | 90 | 4174 | 5 | 0.074 | 37462 | 11969 | no wood |
| 128 | 100 | 4174 | 5 | 0.074 | 24746 | 5390 | no wood |
| 755 | 0 | 29762 | 0 | 0 | 50020 | 0 | 0 |
| 755 | 8 | 29762 | 0 | 0 | 50020 | 0 | 0 |
| 755 | 16 | 26722 | 1923 | 0.012 | 42744 | 13562 | no wood |
| 755 | 18 | 21321 | 1627 | 0.012 | 42744 | 13562 | no wood |
| 755 | 29 | 21321 | 640 | 0.012 | 42744 | 6444 | 1.09 |
| 755 | 36 | 16053 | 0 | 0 | 42744 | 0 | 0 |
| 755 | 48 | 16053 | 0 | 0 | 21367 | 0 | 0 |
| 755 | 90 | 3664 | 0 | 0 | 21367 | 7020 | no wood |
| 755 | 100 | 3664 | 0 | 0 | 14273 | 3265 | no wood |
| 889 | 0 | 30792 | 0 | 0 | 53589 | 0 | 0 |
| 889 | 8 | 30792 | 0 | 0 | 53589 | 0 | 0 |
| 889 | 16 | 28020 | 1838 | 0.012 | 46520 | 13101 | 1.91 |
| 889 | 18 | 22314 | 1629 | 0.012 | 46520 | 13101 | 1.91 |
| 889 | 29 | 22314 | 823 | 0.012 | 46520 | 7152 | 0.75 |
| 889 | 36 | 16743 | 0 | 0 | 46520 | 0 | 0 |
| 889 | 48 | 16743 | 0 | 0 | 23213 | 0 | 0 |
| 889 | 90 | 3955 | 0 | 0 | 23213 | 8876 | no wood |
| 889 | 100 | 3955 | 0 | 0 | 16078 | 4603 | no wood |
| 2026 | 0 | 31954 | 0 | 0 | 55685 | 0 | 0 |
| 2026 | 8 | 31954 | 0 | 0 | 55685 | 0 | 0 |
| 2026 | 16 | 28526 | 2335 | 0.012 | 48474 | 15920 | no wood |
| 2026 | 18 | 22019 | 1888 | 0.012 | 48474 | 15920 | no wood |
| 2026 | 29 | 22019 | 1047 | 0.012 | 48474 | 9533 | 1.16 |
| 2026 | 36 | 15471 | 0 | 0 | 48474 | 0 | 0 |
| 2026 | 48 | 15471 | 0 | 0 | 23847 | 0 | 0 |
| 2026 | 90 | 3690 | 2 | 0.075 | 23847 | 7837 | no wood |
| 2026 | 100 | 3690 | 2 | 0.075 | 15879 | 4133 | no wood |

### Seams: bark and radius across trunk segment joins

| seed | segments | joins | ledges | slips | turns | slipShare | turnShare | worstLedge | worstSlip | worstRound |
|---|---|---|---|---|---|---|---|---|---|---|
| 1847 | 4939 | 1608 | 4 | 1599 | 1198 | 0.99 | 0.75 | 0.112 | 74.02 | 0.457 |
| 1 | 2808 | 895 | 0 | 883 | 729 | 0.99 | 0.81 | 0.069 | 74 | 0.285 |
| 42 | 4945 | 1356 | 0 | 1341 | 1137 | 0.99 | 0.84 | 0.04 | 65.81 | 0.368 |
| 128 | 4174 | 1212 | 0 | 1202 | 934 | 0.99 | 0.77 | 0.052 | 67.79 | 0.398 |
| 755 | 3664 | 1004 | 0 | 994 | 750 | 0.99 | 0.75 | 0.043 | 67.61 | 0.39 |
| 889 | 3955 | 1124 | 0 | 1119 | 802 | 1 | 0.71 | 0.064 | 80.19 | 0.42 |
| 2026 | 3690 | 1123 | 0 | 1113 | 786 | 0.99 | 0.7 | 0.076 | 75.01 | 0.418 |

### Grounding: rocks

| seed | class | count | floating | worstGap | buried |
|---|---|---|---|---|---|
| 1847 | rock | 253 | 0 | 0 | 0 |
| 1 | rock | 244 | 0 | 0 | 0 |
| 42 | rock | 238 | 0 | 0 | 0 |
| 128 | rock | 243 | 0 | 0 | 0 |
| 755 | rock | 259 | 0 | 0 | 0 |
| 889 | rock | 219 | 0 | 0 | 0 |
| 2026 | rock | 249 | 0 | 0 | 0 |

### Parts: detached pieces and hanging bases

| seed | asset | pieces | detached | largest | baseColumns | hanging | hangShare | worstHang |
|---|---|---|---|---|---|---|---|---|
| 1847 | lighthouse | 177 | 0 | 0 | 996 | 203 | 0.2 | 0.44 |
| 1847 | beacon | 53 | 0 | 0 | 275 | 6 | 0.02 | 0.44 |
| 1847 | milkwood | 13118 | 1 | 0.32 | 42 | 0 | 0 | 0 |
| 1847 | wreck | 24 | 0 | 0 | 873 | 236 | 0.27 | 0.45 |
| 1847 | boat | 27 | 0 | 0 | 284 | 206 | 0.73 | 0.45 |
| 1847 | pool | 1004 | 0 | 0 | 394 | 0 | 0 | 0 |
| 1847 | home-lantern | 11 | 0 | 0 | 11 | 1 | 0.09 | 0.09 |
| 1847 | boat-afloat | 84 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1 | lighthouse | 177 | 0 | 0 | 991 | 138 | 0.14 | 0.32 |
| 1 | beacon | 53 | 0 | 0 | 247 | 6 | 0.02 | 0.3 |
| 1 | milkwood | 13181 | 3 | 0.34 | 29 | 0 | 0 | 0 |
| 1 | wreck | 23 | 0 | 0 | 801 | 223 | 0.28 | 0.45 |
| 1 | boat | 27 | 0 | 0 | 348 | 272 | 0.78 | 0.45 |
| 1 | pool | 1010 | 0 | 0 | 393 | 0 | 0 | 0 |
| 1 | home-lantern | 11 | 0 | 0 | 11 | 1 | 0.09 | 0.09 |
| 1 | boat-afloat | 84 | 0 | 0 | 0 | 0 | 0 | 0 |
| 42 | lighthouse | 177 | 0 | 0 | 997 | 198 | 0.2 | 0.42 |
| 42 | beacon | 53 | 0 | 0 | 270 | 7 | 0.03 | 0.41 |
| 42 | milkwood | 12890 | 0 | 0 | 35 | 0 | 0 | 0 |
| 42 | wreck | 25 | 0 | 0 | 925 | 245 | 0.26 | 0.45 |
| 42 | boat | 27 | 0 | 0 | 326 | 252 | 0.77 | 0.45 |
| 42 | pool | 1031 | 0 | 0 | 394 | 0 | 0 | 0 |
| 42 | home-lantern | 11 | 0 | 0 | 11 | 1 | 0.09 | 0.09 |
| 42 | boat-afloat | 84 | 0 | 0 | 0 | 0 | 0 | 0 |
| 128 | lighthouse | 177 | 0 | 0 | 993 | 139 | 0.14 | 0.32 |
| 128 | beacon | 53 | 0 | 0 | 217 | 3 | 0.01 | 0.39 |
| 128 | milkwood | 13150 | 1 | 0.32 | 29 | 0 | 0 | 0 |
| 128 | wreck | 23 | 0 | 0 | 605 | 166 | 0.27 | 0.45 |
| 128 | boat | 27 | 0 | 0 | 353 | 262 | 0.74 | 0.45 |
| 128 | pool | 1045 | 0 | 0 | 393 | 0 | 0 | 0 |
| 128 | home-lantern | 11 | 0 | 0 | 11 | 1 | 0.09 | 0.09 |
| 128 | boat-afloat | 84 | 0 | 0 | 0 | 0 | 0 | 0 |
| 755 | lighthouse | 177 | 0 | 0 | 997 | 202 | 0.2 | 0.45 |
| 755 | beacon | 53 | 0 | 0 | 273 | 3 | 0.01 | 0.18 |
| 755 | milkwood | 13110 | 1 | 0.29 | 43 | 0 | 0 | 0 |
| 755 | wreck | 23 | 0 | 0 | 772 | 211 | 0.27 | 0.45 |
| 755 | boat | 27 | 0 | 0 | 253 | 171 | 0.68 | 0.45 |
| 755 | pool | 1034 | 0 | 0 | 394 | 0 | 0 | 0 |
| 755 | home-lantern | 11 | 0 | 0 | 11 | 1 | 0.09 | 0.09 |
| 755 | boat-afloat | 84 | 0 | 0 | 0 | 0 | 0 | 0 |
| 889 | lighthouse | 177 | 0 | 0 | 980 | 196 | 0.2 | 0.45 |
| 889 | beacon | 53 | 0 | 0 | 199 | 6 | 0.03 | 0.42 |
| 889 | milkwood | 13199 | 3 | 0.33 | 51 | 9 | 0.18 | 0.43 |
| 889 | wreck | 24 | 0 | 0 | 685 | 189 | 0.28 | 0.45 |
| 889 | boat | 27 | 0 | 0 | 289 | 211 | 0.73 | 0.45 |
| 889 | pool | 1007 | 0 | 0 | 393 | 0 | 0 | 0 |
| 889 | home-lantern | 11 | 0 | 0 | 11 | 1 | 0.09 | 0.09 |
| 889 | boat-afloat | 84 | 0 | 0 | 0 | 0 | 0 | 0 |
| 2026 | lighthouse | 177 | 0 | 0 | 1004 | 197 | 0.2 | 0.41 |
| 2026 | beacon | 53 | 0 | 0 | 257 | 5 | 0.02 | 0.4 |
| 2026 | milkwood | 13131 | 1 | 0.32 | 45 | 1 | 0.02 | 0.34 |
| 2026 | wreck | 23 | 0 | 0 | 764 | 211 | 0.28 | 0.45 |
| 2026 | boat | 27 | 0 | 0 | 347 | 270 | 0.78 | 0.45 |
| 2026 | pool | 1020 | 0 | 0 | 394 | 0 | 0 | 0 |
| 2026 | home-lantern | 11 | 0 | 0 | 11 | 1 | 0.09 | 0.09 |
| 2026 | boat-afloat | 84 | 0 | 0 | 0 | 0 | 0 | 0 |

### Pop-in: lod transitions (seed 1847; 1080 px view)

| class | level | start | grow | dropped | ends | pixels | pixelsBig | fadeMetres | fadeSeconds |
|---|---|---|---|---|---|---|---|---|---|
| rock | 1 | 10 | 1 | 0 | false | 179.9 | 855.6 | 1 | 0.18 |
| rock | 2 | 26 | 1 | 0 | false | 69.2 | 329.1 | 2.6 | 0.48 |
| rock | 3 | 55 | 1 | 0.8 | false | 32.7 | 155.6 | 4 | 0.74 |
| ground-detail | 1 | 30 | 1 | 1 | true | 25 | 40 | 3 | 0.55 |
| wood | 1 | 16 | 1 | 0.26 | false | 35.7 | 107.2 | 1.6 | 0.29 |
| wood | 2 | 90 | 1 | 0.87 | false | 6.4 | 19.1 | 4 | 0.74 |
| shoots | 1 | 8 | 1.12 | 0 | false | 64.2 | 117.7 | 1 | 0.18 |
| shoots | 2 | 16 | 1.2 | 0.17 | false | 32.1 | 58.9 | 1.6 | 0.29 |
| shoots | 3 | 29 | 1.35 | 0 | false | 17.7 | 32.5 | 2.9 | 0.53 |
| shoots | 4 | 48 | 1.9091883092036785 | 0.49 | false | 10.7 | 19.6 | 4 | 0.74 |
| shoots | 5 | 100 | 3.2908965343808667 | 0.33 | false | 5.1 | 9.4 | 4 | 0.74 |
| blades | 1 | 28 | 1 | 0.9 | false | 4.1 | 61.3 | 2.8 | 0.51 |
| blades | 2 | 60 | 1 | 0.29 | false | 1.9 | 28.6 | 4 | 0.74 |
| blades | 3 | 95 | 1 | 0.81 | false | 1.2 | 18.1 | 4 | 0.74 |
| turf | 1 | 9 | 1 | 0 | false | 164.2 | 266.4 | 1 | 0.18 |
| turf | 2 | 22 | 1.15 | 0 | false | 67.2 | 109 | 2.2 | 0.4 |
| turf | 3 | 42 | 1.3 | 0.75 | false | 35.2 | 57.1 | 4 | 0.74 |
| turf | 4 | 75 | 1 | 1 | true | 19.7 | 32 | 4 | 0.74 |
| reeds | 1 | 18 | 1 | 0 | false | 76.6 | 138.1 | 1.8 | 0.33 |
| reeds | 2 | 90 | 1 | 1 | true | 15.3 | 27.6 | 4 | 0.74 |
| fronds | 1 | 13 | 1 | 0 | false | 99.2 | 316.6 | 1.3 | 0.24 |
| fronds | 2 | 50 | 1 | 0.37 | false | 25.8 | 82.3 | 4 | 0.74 |
| fronds | 3 | 95 | 1 | 0.88 | false | 13.6 | 43.3 | 4 | 0.74 |
| needles | 1 | 14.5 | 1.15 | 0 | false | 20.3 | 30.7 | 1.5 | 0.27 |
| needles | 2 | 27 | 1.3 | 0 | false | 10.9 | 16.5 | 2.7 | 0.5 |
| needles | 3 | 60 | 1.5 | 0.53 | false | 4.9 | 7.4 | 4 | 0.74 |
| shrubs | 1 | 4.8 | 1 | 0 | false | 316.6 | 629.6 | 1 | 0.18 |
| shrubs | 2 | 10 | 1 | 0 | false | 152 | 302.2 | 1 | 0.18 |
| shrubs | 3 | 21 | 1 | 0 | false | 72.4 | 143.9 | 2.1 | 0.39 |
| shrubs | 4 | 45 | 1 | 0.05 | false | 33.8 | 67.2 | 4 | 0.74 |
| shrubs | 5 | 75 | 1 | 1 | true | 20.3 | 40.3 | 4 | 0.74 |
| succulents | 1 | 18 | 1 | 0 | false | 54.4 | 90.2 | 1.8 | 0.33 |
| succulents | 2 | 75 | 1 | 0.27 | false | 13 | 21.7 | 4 | 0.74 |
| flowers | 1 | 22 | 1.4142135623730951 | 0.47 | false | 1.4 | 10.3 | 2.2 | 0.4 |
| flowers | 2 | 45 | 1 | 1 | true | 0.7 | 5 | 4 | 0.74 |

### Movers

| seed | class | hz | travelled | maxSpeed | speedCap | maxStep | teleports | accelP99 | accelMax | yawMax | headingSnaps | yawFlipsPerMin | scalePops | longestFloat | worstFloat | draft | onTopShare | worstOnTop | overlapShare | closestPair | worstBuried | buriedShare |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1847 | gull-flock | 60 | 28453.6 | 6.1 | 28 | 0.102 | 0 | 1.4 | 1.5 | 15 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | cormorant-flock | 60 | 409697.5 | 19.04 | 30.8 | 0.317 | 0 | 1.5 | 24.5 | 4 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | dolphin | 60 | 0 | 0 | 15.4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | butterfly | 60 | 2378.5 | 2.26 | 7 | 0.038 | 0 | 1.1 | 3.4 | 10787 | 51 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | crab | 60 | 181.7 | 1.72 | 5.6 | 0.029 | 0 | 0.2 | 97.9 | 2062 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 3.92 | 0.181 |
| 1847 | standing-gull | 60 | 204.5 | 64.06 | 22.4 | 1.068 | 0 | 3.7 | 3843.8 | 9443 | 61 | 0 | 0 | 0.02 | 0.2 |  | 0 | 0 | 0.009 | 0.09 | 0.84 | 0.001 |
| 1847 | penguin | 60 | 629.6 | 13.57 | 8.4 | 0.226 | 0 | 11 | 797.8 | 382 | 0 | 22.7 | 0 | 0 | 0 |  | 0.39 | 0.35 | 0.004 | 0.06 | 1.11 | 0 |
| 1847 | seal | 60 | 287.7 | 7.67 | 11.2 | 0.128 | 0 | 14.2 | 428.7 | 229 | 0 | 0 | 0 | 0.67 | 0.7 | 0.41 | 0.09 | 1.74 | 0.016 | 0.03 | 0.89 | 0.001 |
| 1847 | whale | 60 | 149 | 2.22 | 6 | 0.037 | 0 | 1.7 | 80.8 | 0 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | tortoise | 60 | 9.8 | 0.12 | 0.3 | 0.002 | 0 | 0 | 6.5 | 34 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | oystercatcher | 60 | 279.6 | 7.46 | 22.4 | 0.124 | 0 | 12.2 | 92.7 | 286 | 0 | 0.1 | 0 | 0 | 0 |  | 0 | 0 | 0.015 | 0.01 | 3.34 | 0.203 |
| 1847 | gull-flock | 30 | 28461.4 | 6.15 | 28 | 0.205 | 0 | 1.4 | 1.4 | 15 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | cormorant-flock | 30 | 408059.6 | 19.01 | 30.8 | 0.634 | 0 | 1.4 | 12.4 | 4 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | dolphin | 30 | 0 | 0 | 15.4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | butterfly | 30 | 2372.9 | 1.1 | 7 | 0.037 | 0 | 1.1 | 1.5 | 5377 | 54 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | crab | 30 | 177.8 | 0.27 | 5.6 | 0.009 | 0 | 7.5 | 8.1 | 1031 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 4 | 0.162 |
| 1847 | standing-gull | 30 | 216.9 | 32.51 | 22.4 | 1.084 | 0 | 8.2 | 975.2 | 5387 | 3 | 0 | 0 | 0.17 | 0.24 |  | 0 | 0 | 0 | 1 | 0.58 | 0.001 |
| 1847 | penguin | 30 | 772.5 | 7.1 | 8.4 | 0.237 | 0 | 18 | 204.2 | 386 | 0 | 11.7 | 0 | 0 | 0 |  | 0.39 | 0.35 | 0 | 0.22 | 0 | 0 |
| 1847 | seal | 30 | 297.2 | 6.32 | 11.2 | 0.211 | 0 | 12.9 | 103.9 | 229 | 0 | 0 | 0 | 0.5 | 0.27 | 0.42 | 0.06 | 1.55 | 0.005 | 0.1 | 0 | 0 |
| 1847 | whale | 30 | 146.4 | 2.24 | 6 | 0.075 | 0 | 1.7 | 40.9 | 0 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | tortoise | 30 | 12.5 | 0.11 | 0.3 | 0.004 | 0 | 0 | 3.2 | 34 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | oystercatcher | 30 | 151.1 | 0.92 | 22.4 | 0.031 | 0 | 6.9 | 8 | 286 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 2.47 | 0.322 |
| 1847 | gull-flock | 120 | 28480.2 | 6.17 | 28 | 0.051 | 0 | 1.4 | 1.8 | 15 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | cormorant-flock | 120 | 409591.2 | 19.04 | 30.8 | 0.159 | 0 | 1.8 | 48.6 | 4 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | dolphin | 120 | 0 | 0 | 15.4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | butterfly | 120 | 2442.9 | 27.45 | 7 | 0.229 | 0 | 1.1 | 3604.9 | 21154 | 105 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | crab | 120 | 176.9 | 0.26 | 5.6 | 0.002 | 0 | 0.2 | 31 | 4119 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 3.38 | 0.161 |
| 1847 | standing-gull | 120 | 140.8 | 127.84 | 22.4 | 1.065 | 0 | 1.3 | 15341.2 | 16236 | 42 | 0 | 0 | 0.03 | 0.23 |  | 0 | 0 | 0 | 0.85 | 1.08 | 0.002 |
| 1847 | penguin | 120 | 472.9 | 26.97 | 8.4 | 0.225 | 0 | 34.6 | 3169.4 | 417 | 0 | 69.6 | 0 | 0 | 0 |  | 0.44 | 0.39 | 0 | 0.14 | 0 | 0 |
| 1847 | seal | 120 | 369.5 | 6.79 | 11.2 | 0.057 | 0 | 13.2 | 1038.2 | 229 | 0 | 0 | 0 | 0.52 | 0.32 | 0.43 | 0.08 | 1.83 | 0.009 | 0.05 | 2.09 | 0.001 |
| 1847 | whale | 120 | 90.8 | 4.58 | 6 | 0.038 | 0 | 5.3 | 316.7 | 1 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | tortoise | 120 | 9.7 | 0.11 | 0.3 | 0.001 | 0 | 0.1 | 13 | 34 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | oystercatcher | 120 | 346.6 | 41.79 | 22.4 | 0.348 | 0 | 19.2 | 5004.6 | 286 | 0 | 0 | 0 | 0.05 | 0.25 |  | 0 | 0 | 0 | 1 | 2.48 | 0.038 |
| 1 | gull-flock | 60 | 28057.7 | 7 | 28 | 0.117 | 0 | 1.6 | 1.7 | 15 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1 | cormorant-flock | 60 | 396180.1 | 19.3 | 30.8 | 0.322 | 0 | 1.4 | 1.6 | 4 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1 | dolphin | 60 | 0 | 0 | 15.4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1 | butterfly | 60 | 2490.2 | 26.11 | 7 | 0.435 | 0 | 1.2 | 1721.5 | 10665 | 54 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1 | crab | 60 | 175.5 | 0.26 | 5.6 | 0.004 | 0 | 0 | 15.3 | 2062 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 2.64 | 0.328 |
| 1 | standing-gull | 60 | 190.3 | 66.16 | 22.4 | 1.103 | 0 | 1.7 | 3969.3 | 9215 | 56 | 0 | 0 | 0.02 | 0.17 |  | 0 | 0 | 0.003 | 0.14 | 0 | 0 |
| 1 | penguin | 60 | 637.7 | 22.57 | 8.4 | 0.376 | 0 | 24.5 | 2475.9 | 553 | 0 | 29.3 | 0 | 0 | 0 |  | 0.28 | 0.35 | 0 | 0.3 | 0 | 0 |
| 1 | seal | 60 | 467 | 4.79 | 11.2 | 0.08 | 0 | 15.1 | 224.7 | 229 | 0 | 0.2 | 0 | 0 | 0 | 0.37 | 0.03 | 0.24 | 0.006 | 0.09 | 0 | 0 |
| 1 | whale | 60 | 129.4 | 2.23 | 6 | 0.037 | 0 | 1.7 | 80.8 | 0 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1 | tortoise | 60 | 11.1 | 0.06 | 0.3 | 0.001 | 0 | 0 | 0.2 | 34 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1 | oystercatcher | 60 | 259.9 | 7.47 | 22.4 | 0.125 | 0 | 12.6 | 104.6 | 286 | 0 | 0.5 | 0 | 0 | 0 |  | 0 | 0 | 0.006 | 0.01 | 2.64 | 0.145 |
| 42 | gull-flock | 60 | 30123.7 | 6.5 | 28 | 0.108 | 0 | 1.6 | 1.6 | 15 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 42 | cormorant-flock | 60 | 434151.2 | 19.47 | 30.8 | 0.324 | 0 | 1.7 | 10 | 4 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 42 | dolphin | 60 | 0 | 0 | 15.4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 42 | butterfly | 60 | 2383.9 | 2.64 | 7 | 0.044 | 0 | 1.1 | 4.4 | 10562 | 48 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 42 | crab | 60 | 179.4 | 1.67 | 5.6 | 0.028 | 0 | 0.1 | 110.1 | 2056 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0.79 | 0.017 |
| 42 | standing-gull | 60 | 143.7 | 66.04 | 22.4 | 1.101 | 0 | 3.4 | 3962.3 | 10242 | 50 | 0 | 0 | 0.02 | 0.17 |  | 0 | 0 | 0.002 | 0.03 | 0 | 0 |
| 42 | penguin | 60 | 245.5 | 37.5 | 8.4 | 1.514 | 5 | 17.4 | 4308.5 | 599 | 0 | 60.2 | 0 | 0.22 | 1.1 |  | 0.38 | 1.49 | 0.001 | 0.09 | 1.32 | 0.072 |
| 42 | seal | 60 | 355 | 7.03 | 11.2 | 0.117 | 0 | 10.3 | 170.7 | 229 | 0 | 0 | 0 | 0.43 | 0.75 | 0.41 | 0.06 | 2.18 | 0 | 0.26 | 1.26 | 0.001 |
| 42 | whale | 60 | 95 | 4.65 | 6 | 0.077 | 0 | 5.2 | 158.3 | 1 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 42 | tortoise | 60 | 12.7 | 0.06 | 0.3 | 0.001 | 0 | 0.1 | 0.2 | 34 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 42 | oystercatcher | 60 | 288.3 | 7.49 | 22.4 | 0.125 | 0 | 12.3 | 91.2 | 286 | 0 | 0 | 0 | 0.07 | 0.25 |  | 0 | 0 | 0.002 | 0.04 | 0.85 | 0.023 |
| 128 | gull-flock | 60 | 27179.3 | 8.06 | 28 | 0.134 | 0 | 2 | 2.1 | 15 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 128 | cormorant-flock | 60 | 400460.7 | 17.24 | 30.8 | 0.287 | 0 | 1.4 | 36 | 3 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 128 | dolphin | 60 | 0 | 0 | 15.4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 128 | butterfly | 60 | 2397.5 | 2.16 | 7 | 0.036 | 0 | 1.1 | 3 | 10562 | 49 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 128 | crab | 60 | 188.4 | 1.75 | 5.6 | 0.029 | 0 | 0.2 | 96.8 | 2060 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0.53 | 0.111 |
| 128 | standing-gull | 60 | 245.3 | 67.3 | 22.4 | 1.122 | 0 | 3.9 | 4038.2 | 9337 | 50 | 0 | 0 | 0.02 | 0.18 |  | 0 | 0 | 0.032 | 0.01 | 0 | 0 |
| 128 | penguin | 60 | 449.6 | 25.97 | 8.4 | 0.433 | 0 | 15.3 | 1552.7 | 402 | 0 | 11.4 | 0 | 0.07 | 0.15 |  | 0.44 | 0.4 | 0.001 | 0.07 | 0.33 | 0 |
| 128 | seal | 60 | 356.5 | 6.39 | 11.2 | 0.107 | 0 | 10.4 | 240.3 | 229 | 0 | 0 | 0 | 0.3 | 0.25 | 0.41 | 0.05 | 1.15 | 0.045 | 0.03 | 1.13 | 0.001 |
| 128 | whale | 60 | 96.6 | 4.58 | 6 | 0.076 | 0 | 5.2 | 158.4 | 0 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 128 | tortoise | 60 | 12.5 | 0.15 | 0.3 | 0.002 | 0 | 0 | 6.4 | 34 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 128 | oystercatcher | 60 | 316.5 | 7.58 | 22.4 | 0.126 | 0 | 12.4 | 104.1 | 286 | 0 | 0 | 0 | 0.05 | 0.23 |  | 0 | 0 | 0.001 | 0.03 | 0.18 | 0.008 |
| 755 | gull-flock | 60 | 31632.9 | 6.8 | 28 | 0.113 | 0 | 1.6 | 1.7 | 15 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 755 | cormorant-flock | 60 | 415101 | 18.26 | 30.8 | 0.304 | 0 | 1.5 | 1.8 | 4 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 755 | dolphin | 60 | 0 | 0 | 15.4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 755 | butterfly | 60 | 2487.8 | 24.13 | 7 | 0.402 | 0 | 1.2 | 1603.3 | 10717 | 54 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 755 | crab | 60 | 184.6 | 0.26 | 5.6 | 0.004 | 0 | 0.1 | 15.4 | 2058 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 2.55 | 0.099 |
| 755 | standing-gull | 60 | 228 | 65.96 | 22.4 | 1.099 | 0 | 3.8 | 3957.8 | 10461 | 54 | 0 | 0 | 0.02 | 0.18 |  | 0 | 0 | 0.018 | 0.07 | 1.12 | 0.032 |
| 755 | penguin | 60 | 695.1 | 28.68 | 8.4 | 0.778 | 2 | 79.4 | 1726.5 | 557 | 0 | 65.4 | 0 | 0.17 | 0.14 | 0.03 | 0.29 | 0.52 | 0.004 | 0.05 | 1.19 | 0 |
| 755 | seal | 60 | 359.8 | 6.87 | 11.2 | 0.114 | 0 | 10.6 | 189.2 | 229 | 0 | 0 | 0 | 0.45 | 0.68 | 0.39 | 0.05 | 1.42 | 0.01 | 0.01 | 0 | 0 |
| 755 | whale | 60 | 125.8 | 4.64 | 6 | 0.077 | 0 | 4.8 | 158.5 | 1 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 755 | tortoise | 60 | 11 | 0.06 | 0.3 | 0.001 | 0 | 0 | 0.2 | 34 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 755 | oystercatcher | 60 | 243 | 7.46 | 22.4 | 0.124 | 0 | 12.7 | 104.7 | 286 | 0 | 0 | 0 | 0.03 | 0.24 |  | 0 | 0 | 0.003 | 0.13 | 0.42 | 0.077 |
| 889 | gull-flock | 60 | 31737.1 | 7.76 | 28 | 0.129 | 0 | 1.8 | 1.9 | 15 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 889 | cormorant-flock | 60 | 415970.7 | 18.83 | 30.8 | 0.314 | 0 | 1.3 | 34.2 | 3 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 889 | dolphin | 60 | 0 | 0 | 15.4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 889 | butterfly | 60 | 2401.3 | 2.16 | 7 | 0.036 | 0 | 1.1 | 4 | 10621 | 52 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 889 | crab | 60 | 182.9 | 0.26 | 5.6 | 0.004 | 0 | 0.1 | 15.3 | 2061 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 2.4 | 0.139 |
| 889 | standing-gull | 60 | 191.3 | 64.85 | 22.4 | 1.081 | 0 | 1.9 | 3891 | 9774 | 52 | 0 | 0 | 0.17 | 0.25 |  | 0 | 0 | 0.002 | 0.13 | 0.53 | 0 |
| 889 | penguin | 60 | 760.7 | 13.69 | 8.4 | 0.228 | 0 | 10.7 | 1489.7 | 257 | 0 | 0 | 0 | 0 | 0 |  | 0.27 | 0.36 | 0.002 | 0.03 | 0 | 0 |
| 889 | seal | 60 | 379.9 | 3.79 | 11.2 | 0.063 | 0 | 10.2 | 170.9 | 229 | 0 | 0 | 0 | 0.03 | 0.14 | 0.41 | 0.04 | 0.24 | 0.003 | 0.03 | 0 | 0 |
| 889 | whale | 60 | 122.1 | 4.59 | 6 | 0.077 | 0 | 4.8 | 158.4 | 1 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 889 | tortoise | 60 | 14.8 | 0.11 | 0.3 | 0.002 | 0 | 0 | 6.5 | 34 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 889 | oystercatcher | 60 | 247.4 | 0.93 | 22.4 | 0.016 | 0 | 11.9 | 14.3 | 286 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0.002 | 0.09 | 2.52 | 0.029 |
| 2026 | gull-flock | 60 | 30296.5 | 7.3 | 28 | 0.122 | 0 | 1.8 | 1.9 | 15 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 2026 | cormorant-flock | 60 | 390870.1 | 16.96 | 30.8 | 0.283 | 0 | 1.3 | 29.7 | 4 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 2026 | dolphin | 60 | 0 | 0 | 15.4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 2026 | butterfly | 60 | 2375.6 | 1.84 | 7 | 0.031 | 0 | 1.1 | 2.5 | 10562 | 48 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 2026 | crab | 60 | 180.2 | 1.77 | 5.6 | 0.03 | 0 | 0.1 | 96.5 | 2062 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0.53 | 0.019 |
| 2026 | standing-gull | 60 | 180.3 | 64.62 | 22.4 | 1.077 | 0 | 1.8 | 3877.2 | 10767 | 46 | 0 | 0 | 0.02 | 0.18 |  | 0 | 0 | 0.002 | 0.03 | 0 | 0 |
| 2026 | penguin | 60 | 926.2 | 13.8 | 8.4 | 0.23 | 0 | 71.2 | 799 | 419 | 0 | 43.8 | 0 | 0 | 0 | 0.04 | 0.45 | 0.36 | 0.004 | 0.09 | 0 | 0 |
| 2026 | seal | 60 | 478.8 | 9.91 | 11.2 | 0.165 | 0 | 13.9 | 461.8 | 229 | 0 | 0 | 0 | 0.03 | 0.34 | 0.39 | 0.04 | 0.49 | 0.056 | 0.02 | 0 | 0 |
| 2026 | whale | 60 | 107.7 | 2.22 | 6 | 0.037 | 0 | 1.7 | 80.8 | 1 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 2026 | tortoise | 60 | 14.9 | 0.07 | 0.3 | 0.001 | 0 | 0 | 0.2 | 34 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 2026 | oystercatcher | 60 | 290.3 | 7.46 | 22.4 | 0.124 | 0 | 12.1 | 110.6 | 286 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0.001 | 0.01 | 0.66 | 0.046 |

### The wisp

| seed | hz | frames | modes | maxSpeed | maxStep | teleports | accelP99 | accelMax | jolts | reversalsPerMovingSecond | underGround | inTrunk |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1847 | 60 | 5459 | greet lead answer circle | 12.02 | 0.2 | 0 | 77.1 | 192.2 | 48 | 0.81 | 0 | 0 |
| 1847 | 30 | 2729 | greet lead answer circle | 12.05 | 0.402 | 0 | 71.3 | 130.6 | 6 | 0.82 | 0 | 0 |
| 1847 | 120 | 10919 | greet lead answer circle | 11.97 | 0.1 | 0 | 123.9 | 376 | 180 | 1.4 | 0 | 0 |
| 1 | 60 | 5459 | greet lead answer | 12.09 | 0.202 | 0 | 83.2 | 249.8 | 42 | 1.08 | 0 | 0 |
| 42 | 60 | 5459 | greet lead answer circle | 12.81 | 0.213 | 0 | 66.8 | 764.6 | 21 | 0.59 | 0 | 0 |
| 128 | 60 | 5459 | greet lead answer circle | 12.26 | 0.204 | 0 | 65 | 148.8 | 20 | 0.73 | 0 | 0 |
| 755 | 60 | 5459 | greet lead answer circle fetch | 12.49 | 0.208 | 0 | 50.4 | 127.1 | 9 | 0.31 | 0 | 0 |
| 889 | 60 | 5459 | greet lead answer circle | 10.44 | 0.174 | 0 | 53.5 | 286.4 | 11 | 0.37 | 0 | 0 |
| 2026 | 60 | 5459 | greet lead answer circle | 8.01 | 0.134 | 0 | 57.1 | 245.5 | 16 | 0.65 | 0 | 0 |

### Gait: travel against stride

| seed | class | hz | travelled | glideShare | stride | strideOverBody |
|---|---|---|---|---|---|---|
| 1847 | penguin | 60 | 158.6 | 0.026 | 0.161 | 0.26 |
| 1847 | seal | 60 | 21.4 | 0.023 | 0.839 | 0.33 |
| 1847 | tortoise | 60 | 9.8 | 0.001 | 0.114 | 0.27 |
| 1847 | oystercatcher | 60 | 203.3 | 0.002 | 0.251 | 0.56 |
| 1847 | penguin | 30 | 197.6 | 0.036 | 0.15 | 0.24 |
| 1847 | seal | 30 | 23.9 | 0.016 | 0.839 | 0.33 |
| 1847 | tortoise | 30 | 12.2 | 0 | 0.114 | 0.27 |
| 1847 | oystercatcher | 30 | 151.3 | 0.001 | 0.251 | 0.56 |
| 1847 | penguin | 120 | 136.8 | 0.031 | 0.153 | 0.24 |
| 1847 | seal | 120 | 22.2 | 0.016 | 0.808 | 0.32 |
| 1847 | tortoise | 120 | 9.5 | 0.001 | 0.114 | 0.27 |
| 1847 | oystercatcher | 120 | 211.2 | 0.002 | 0.251 | 0.56 |
| 1 | penguin | 60 | 149 | 0.034 | 0.108 | 0.17 |
| 1 | seal | 60 | 42.4 | 0.023 | 0.772 | 0.27 |
| 1 | tortoise | 60 | 10.9 | 0 | 0.114 | 0.27 |
| 1 | oystercatcher | 60 | 179.5 | 0.001 | 0.251 | 0.56 |
| 42 | penguin | 60 | 114.7 | 0.029 | 0.155 | 0.23 |
| 42 | seal | 60 | 13.9 | 0.015 | 0.725 | 0.29 |
| 42 | tortoise | 60 | 12.6 | 0.001 | 0.114 | 0.27 |
| 42 | oystercatcher | 60 | 213.1 | 0.001 | 0.251 | 0.56 |
| 128 | penguin | 60 | 114.6 | 0.025 | 0.158 | 0.23 |
| 128 | seal | 60 | 13.4 | 0.024 | 0.73 | 0.31 |
| 128 | tortoise | 60 | 11.6 | 0.001 | 0.114 | 0.27 |
| 128 | oystercatcher | 60 | 233.1 | 0.001 | 0.251 | 0.56 |
| 755 | penguin | 60 | 185.9 | 0.036 | 0.114 | 0.19 |
| 755 | seal | 60 | 18.6 | 0.032 | 0.784 | 0.3 |
| 755 | tortoise | 60 | 10.8 | 0.001 | 0.114 | 0.27 |
| 755 | oystercatcher | 60 | 180.4 | 0.001 | 0.251 | 0.56 |
| 889 | penguin | 60 | 203.5 | 0.035 | 0.167 | 0.26 |
| 889 | seal | 60 | 25.8 | 0.007 | 0.777 | 0.29 |
| 889 | tortoise | 60 | 14.6 | 0.001 | 0.114 | 0.27 |
| 889 | oystercatcher | 60 | 246.2 | 0.001 | 0.251 | 0.56 |
| 2026 | penguin | 60 | 295.5 | 0.077 | 0.141 | 0.23 |
| 2026 | seal | 60 | 49.1 | 0.025 | 0.817 | 0.32 |
| 2026 | tortoise | 60 | 14.5 | 0.001 | 0.114 | 0.27 |
| 2026 | oystercatcher | 60 | 220.6 | 0.002 | 0.251 | 0.56 |

### Camera traces

| seed | trace | hz | accelP95 | accelP99 | accelMax | jerkP99 | jerkMax | angAccelP99 | angAccelMax | linearHitches | angularHitches | worstDv | worstDvAt | worstDw | catWobbleP99 | insideSolid | underGround |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1847 | walk-beach | 60 | 6.1 | 8 | 8.1 | 51 | 98 | 195 | 201 | 0 | 0 | 0.14 | 5.68 | 3.4 | 0.7 | 0 | 0 |
| 1847 | run-beach | 60 | 4.7 | 6.6 | 10.2 | 109 | 280 | 109 | 118 | 0 | 0 | 0.17 | 1.63 | 2 | 12.8 | 0 | 0 |
| 1847 | reverse | 60 | 5.7 | 7.1 | 7.2 | 23 | 25 | 138 | 139 | 0 | 0 | 0.12 | 2.93 | 2.3 | 0.4 | 0 | 0 |
| 1847 | strafe-turn | 60 | 7 | 7.4 | 7.4 | 30 | 32 | 191 | 192 | 0 | 0 | 0.12 | 2.37 | 3.2 | 0.4 | 0 | 0 |
| 1847 | stop-start | 60 | 6.7 | 11.1 | 12.7 | 113 | 387 | 230 | 251 | 0 | 0 | 0.21 | 2.6 | 4.2 | 2.7 | 0 | 0 |
| 1847 | hop | 60 | 9.6 | 10.3 | 10.3 | 116 | 134 | 100 | 103 | 0 | 0 | 0.17 | 6.2 | 1.7 | 0.3 | 0 | 0 |
| 1847 | uphill-run | 60 | 9.6 | 38.7 | 51.4 | 627 | 1594 | 184 | 1001 | 0 | 0 | 0.86 | 2.48 | 16.7 | 0.9 | 0 | 0 |
| 1847 | downhill-run | 60 | 7 | 37.1 | 74.6 | 572 | 1299 | 501 | 2312 | 3 | 2 | 1.24 | 0.23 | 38.5 | 0.5 | 0 | 0 |
| 1847 | into-water | 60 | 2.1 | 3.7 | 5.2 | 19 | 46 | 84 | 109 | 0 | 0 | 0.09 | 0.03 | 1.8 | 0.2 | 0 | 0 |
| 1847 | swim-turn | 60 | 2.1 | 2.3 | 2.4 | 9 | 9 | 60 | 60 | 0 | 0 | 0.04 | 9.42 | 1 | 0.1 | 0 | 0 |
| 1847 | orbit-fast | 60 | 72 | 87.8 | 92.8 | 1066 | 1715 | 1474 | 2650 | 0 | 1 | 1.55 | 3.43 | 44.2 | 0 | 0 | 0 |
| 1847 | orbit-while-running | 60 | 12.4 | 15.4 | 16.5 | 216 | 301 | 292 | 302 | 0 | 0 | 0.28 | 5.07 | 5 | 13.5 | 0 | 0 |
| 1847 | zoom | 60 | 15.1 | 27.3 | 44.2 | 843 | 1591 | 171 | 176 | 0 | 0 | 0.74 | 3.18 | 2.9 | 4.4 | 0 | 0 |
| 1847 | idle-sit | 60 | 0 | 0.2 | 0.6 | 1 | 2 | 0 | 0 | 0 | 0 | 0.01 | 0.03 | 0 | 0 | 0 | 0 |
| 1847 | past-trunks | 60 | 28.1 | 44.3 | 94.8 | 943 | 1256 | 1219 | 3519 | 6 | 3 | 1.58 | 4.55 | 58.6 | 38.6 | 0 | 0 |
| 1847 | weave-trunks | 60 | 9.8 | 32.7 | 43.4 | 403 | 1152 | 272 | 503 | 0 | 0 | 0.72 | 5.65 | 8.4 | 1.1 | 0 | 0 |
| 1847 | at-boulder | 60 | 9 | 28.8 | 38.7 | 114 | 125 | 173 | 188 | 0 | 0 | 0.64 | 0.03 | 3.1 | 0.9 | 0 | 0 |
| 1847 | round-boulder | 60 | 3.4 | 4.7 | 5.8 | 83 | 139 | 142 | 151 | 0 | 0 | 0.1 | 7.33 | 2.5 | 11.6 | 0 | 0 |
| 1847 | round-lighthouse | 60 | 2.1 | 2.7 | 3 | 23 | 58 | 62 | 69 | 0 | 0 | 0.05 | 0.18 | 1.2 | 0.4 | 0 | 0 |
| 1847 | round-beacon | 60 | 2.9 | 9.4 | 13.4 | 45 | 666 | 616 | 795 | 0 | 0 | 0.22 | 0.3 | 13.2 | 0.9 | 0 | 0 |
| 1847 | round-milkwood | 60 | 1.5 | 5.2 | 7.2 | 13 | 21 | 80 | 89 | 0 | 0 | 0.12 | 0.03 | 1.5 | 0.3 | 0 | 0 |
| 1847 | round-wreck | 60 | 1.5 | 8.4 | 12.8 | 31 | 42 | 80 | 89 | 0 | 0 | 0.21 | 0.03 | 1.5 | 0.2 | 0 | 0 |
| 1847 | round-boat | 60 | 1.5 | 2.9 | 3.1 | 11 | 14 | 80 | 89 | 0 | 0 | 0.05 | 0.3 | 1.5 | 0.3 | 0 | 0 |
| 1847 | round-pool | 60 | 5.2 | 23.2 | 43.5 | 366 | 1154 | 313 | 482 | 0 | 0 | 0.73 | 10.43 | 8 | 1.4 | 0 | 0 |
| 1847 | through-penguins | 60 | 31 | 44.9 | 61.1 | 1036 | 1555 | 918 | 1418 | 3 | 0 | 1.02 | 3.57 | 23.6 | 20 | 0 | 0 |
| 1847 | walk-beach | 30 | 5.7 | 17 | 21.6 | 61 | 72 | 179 | 186 | 0 | 0 | 0.72 | 0.07 | 6.2 | 9.1 | 0 | 0 |
| 1847 | run-beach | 30 | 4.8 | 6.6 | 7.3 | 30 | 207 | 142 | 144 | 0 | 0 | 0.24 | 1.6 | 4.8 | 22.1 | 0 | 0 |
| 1847 | reverse | 30 | 4.7 | 5.9 | 6 | 30 | 39 | 138 | 140 | 0 | 0 | 0.2 | 2.87 | 4.7 | 0.9 | 0 | 0 |
| 1847 | strafe-turn | 30 | 5.1 | 5.7 | 5.8 | 22 | 24 | 190 | 194 | 0 | 0 | 0.19 | 2.33 | 6.5 | 0.9 | 0 | 0 |
| 1847 | stop-start | 30 | 6.3 | 6.7 | 7.8 | 92 | 182 | 206 | 236 | 0 | 0 | 0.26 | 4.43 | 7.9 | 13 | 0 | 0 |
| 1847 | hop | 30 | 10 | 10.5 | 10.7 | 108 | 112 | 159 | 164 | 0 | 0 | 0.36 | 5.27 | 5.5 | 1.3 | 0 | 0 |
| 1847 | uphill-run | 30 | 14.6 | 38.9 | 42.4 | 612 | 659 | 140 | 373 | 0 | 0 | 1.41 | 2.43 | 12.4 | 1.5 | 0 | 0 |
| 1847 | downhill-run | 30 | 6.2 | 26.9 | 50.9 | 395 | 1061 | 135 | 1248 | 0 | 0 | 1.7 | 0.3 | 41.6 | 0 | 0 | 0 |
| 1847 | into-water | 30 | 1.4 | 3 | 3.3 | 13 | 20 | 82 | 107 | 0 | 0 | 0.11 | 2.23 | 3.6 | 0.5 | 0 | 0 |
| 1847 | swim-turn | 30 | 1.7 | 1.9 | 1.9 | 7 | 7 | 61 | 61 | 0 | 0 | 0.06 | 6.37 | 2 | 0.3 | 0 | 0 |
| 1847 | orbit-fast | 30 | 57.2 | 68.8 | 72.5 | 768 | 852 | 1432 | 1522 | 0 | 0 | 2.42 | 3.43 | 50.7 | 0 | 0 | 0 |
| 1847 | orbit-while-running | 30 | 9.8 | 13.8 | 15.5 | 138 | 161 | 284 | 301 | 0 | 0 | 0.52 | 5.1 | 10 | 25.4 | 0 | 0 |
| 1847 | zoom | 30 | 13.9 | 21.7 | 29.7 | 453 | 650 | 201 | 202 | 0 | 0 | 0.99 | 3.2 | 6.7 | 10 | 0 | 0 |
| 1847 | idle-sit | 30 | 0 | 0.2 | 0.5 | 1 | 2 | 0 | 0 | 0 | 0 | 0.02 | 0.07 | 0 | 0 | 0 | 0 |
| 1847 | past-trunks | 30 | 22.1 | 32.1 | 36.6 | 485 | 520 | 565 | 1258 | 0 | 0 | 1.22 | 3.33 | 41.9 | 63 | 0 | 0 |
| 1847 | weave-trunks | 30 | 9.4 | 23 | 35.5 | 330 | 545 | 216 | 279 | 0 | 0 | 1.18 | 5.6 | 9.3 | 2.4 | 0 | 0 |
| 1847 | at-boulder | 30 | 9.1 | 27.1 | 34.5 | 108 | 115 | 284 | 325 | 0 | 0 | 1.15 | 0.07 | 10.8 | 12.4 | 0 | 0 |
| 1847 | round-boulder | 30 | 2.9 | 4.4 | 5.4 | 60 | 67 | 154 | 182 | 0 | 0 | 0.18 | 8.23 | 6.1 | 12.3 | 0 | 0 |
| 1847 | round-lighthouse | 30 | 1.9 | 2.8 | 3 | 23 | 29 | 73 | 83 | 0 | 0 | 0.1 | 0.2 | 2.8 | 1.3 | 0 | 0 |
| 1847 | round-beacon | 30 | 3 | 8.4 | 17.6 | 88 | 409 | 541 | 1106 | 0 | 0 | 0.59 | 0.27 | 36.9 | 2 | 0 | 0 |
| 1847 | round-milkwood | 30 | 1.2 | 5 | 6.6 | 13 | 17 | 84 | 90 | 0 | 0 | 0.22 | 0.07 | 3 | 0.6 | 0 | 0 |
| 1847 | round-wreck | 30 | 1.2 | 7.8 | 11.4 | 29 | 39 | 84 | 90 | 0 | 0 | 0.38 | 0.07 | 3 | 0.5 | 0 | 0 |
| 1847 | round-boat | 30 | 1.2 | 2.5 | 2.6 | 8 | 12 | 84 | 90 | 0 | 0 | 0.09 | 0.23 | 3 | 0.6 | 0 | 0 |
| 1847 | round-pool | 30 | 5 | 18.5 | 35.6 | 300 | 542 | 284 | 412 | 0 | 0 | 1.19 | 10.37 | 13.7 | 5 | 0 | 0 |
| 1847 | through-penguins | 30 | 30.4 | 45.6 | 168.3 | 1033 | 3916 | 1879 | 6063 | 2 | 4 | 5.61 | 6.97 | 202.1 | 25 | 0 | 0 |
| 1847 | walk-beach | 120 | 4.7 | 15 | 19.3 | 109 | 211 | 181 | 186 | 0 | 0 | 0.16 | 0.02 | 1.5 | 0.5 | 0 | 0 |
| 1847 | run-beach | 120 | 6.4 | 12.1 | 14.1 | 182 | 426 | 173 | 178 | 0 | 0 | 0.12 | 1.81 | 1.5 | 10.6 | 0 | 0 |
| 1847 | reverse | 120 | 3.7 | 4.9 | 4.9 | 19 | 22 | 136 | 137 | 0 | 0 | 0.04 | 2.94 | 1.1 | 0.3 | 0 | 0 |
| 1847 | strafe-turn | 120 | 3.8 | 4 | 4 | 15 | 16 | 188 | 190 | 0 | 0 | 0.03 | 0.38 | 1.6 | 0.3 | 0 | 0 |
| 1847 | stop-start | 120 | 6.4 | 7.8 | 10 | 81 | 236 | 78 | 92 | 0 | 0 | 0.08 | 4.6 | 0.8 | 8.9 | 0 | 0 |
| 1847 | hop | 120 | 10 | 10.4 | 10.7 | 139 | 198 | 170 | 176 | 0 | 0 | 0.09 | 7.16 | 1.5 | 0.5 | 0 | 0 |
| 1847 | uphill-run | 120 | 7.3 | 26.6 | 37.7 | 343 | 1271 | 144 | 254 | 0 | 0 | 0.31 | 7.3 | 2.1 | 3.4 | 0 | 0 |
| 1847 | downhill-run | 120 | 5.3 | 24.2 | 36.6 | 339 | 1287 | 0 | 0 | 0 | 0 | 0.3 | 9.72 | 0 | 0 | 0 | 0 |
| 1847 | into-water | 120 | 1 | 2.4 | 3 | 10 | 20 | 16 | 37 | 0 | 0 | 0.02 | 0.02 | 0.3 | 0 | 0 | 0 |
| 1847 | swim-turn | 120 | 1.2 | 1.3 | 1.3 | 5 | 5 | 59 | 60 | 0 | 0 | 0.01 | 0.38 | 0.5 | 0.1 | 0 | 0 |
| 1847 | orbit-fast | 120 | 45.7 | 54.6 | 57.9 | 474 | 1292 | 1444 | 1533 | 0 | 0 | 0.48 | 3.43 | 12.8 | 0 | 0 | 0 |
| 1847 | orbit-while-running | 120 | 11 | 31.4 | 41.5 | 586 | 1865 | 295 | 303 | 0 | 0 | 0.35 | 7.86 | 2.5 | 1.1 | 0 | 0 |
| 1847 | zoom | 120 | 12.5 | 23.3 | 40.3 | 1351 | 2647 | 167 | 171 | 0 | 0 | 0.34 | 3.17 | 1.4 | 16.1 | 0 | 0 |
| 1847 | idle-sit | 120 | 0 | 0.2 | 0.6 | 1 | 2 | 0 | 0 | 0 | 0 | 0.01 | 0.02 | 0 | 0 | 0 | 0 |
| 1847 | past-trunks | 120 | 20.8 | 29.5 | 43.6 | 900 | 3184 | 928 | 2200 | 0 | 2 | 0.36 | 0.28 | 18.3 | 47.8 | 0 | 0 |
| 1847 | weave-trunks | 120 | 7.8 | 24.2 | 30.1 | 275 | 1061 | 272 | 360 | 0 | 0 | 0.25 | 5.68 | 3 | 0.8 | 0 | 0 |
| 1847 | at-boulder | 120 | 8.6 | 29.7 | 40.7 | 122 | 188 | 102 | 107 | 0 | 0 | 0.34 | 0.02 | 0.9 | 0.4 | 0 | 0 |
| 1847 | round-boulder | 120 | 1.6 | 2.3 | 2.6 | 25 | 109 | 123 | 129 | 0 | 0 | 0.02 | 11.42 | 1.1 | 0.6 | 0 | 0 |
| 1847 | round-lighthouse | 120 | 1.9 | 2.6 | 3.1 | 31 | 169 | 73 | 82 | 0 | 0 | 0.03 | 1.87 | 0.7 | 0.3 | 0 | 0 |
| 1847 | round-beacon | 120 | 2.5 | 12.5 | 41.7 | 322 | 2425 | 503 | 2227 | 0 | 1 | 0.35 | 0.29 | 18.6 | 0.6 | 0 | 0 |
| 1847 | round-milkwood | 120 | 1.4 | 5.1 | 7.7 | 16 | 29 | 81 | 88 | 0 | 0 | 0.06 | 0.02 | 0.7 | 0.3 | 0 | 0 |
| 1847 | round-wreck | 120 | 0.9 | 8.9 | 13.5 | 34 | 43 | 81 | 88 | 0 | 0 | 0.11 | 0.02 | 0.7 | 0.2 | 0 | 0 |
| 1847 | round-boat | 120 | 0.9 | 2.1 | 2.2 | 5 | 13 | 81 | 88 | 0 | 0 | 0.02 | 0.21 | 0.7 | 0.2 | 0 | 0 |
| 1847 | round-pool | 120 | 4.3 | 17.1 | 641.6 | 266 | 75064 | 184 | 42766 | 2 | 2 | 5.35 | 10.74 | 356.4 | 1.1 | 0 | 0 |
| 1847 | through-penguins | 120 | 44.4 | 143.6 | 13515.8 | 7691 | 1488305 | 3733 | 88729 | 36 | 31 | 112.63 | 5.17 | 739.4 | 35.7 | 0 | 0 |
| 1 | walk-beach | 60 | 3.1 | 4.2 | 4.4 | 23 | 25 | 107 | 110 | 0 | 0 | 0.07 | 2.1 | 1.8 | 0.3 | 0 | 0 |
| 1 | run-beach | 60 | 4.2 | 6.5 | 6.6 | 28 | 31 | 8 | 15 | 0 | 0 | 0.11 | 0.32 | 0.2 | 0.2 | 0 | 0 |
| 1 | reverse | 60 | 5.7 | 7.1 | 7.2 | 37 | 47 | 138 | 139 | 0 | 0 | 0.12 | 2.93 | 2.3 | 0.4 | 0 | 0 |
| 1 | strafe-turn | 60 | 7 | 7.4 | 7.5 | 31 | 32 | 191 | 192 | 0 | 0 | 0.12 | 2.37 | 3.2 | 0.4 | 0 | 0 |
| 1 | stop-start | 60 | 6.2 | 6.5 | 6.6 | 46 | 56 | 12 | 17 | 0 | 0 | 0.11 | 2.32 | 0.3 | 0 | 0 | 0 |
| 1 | hop | 60 | 10.1 | 10.3 | 10.3 | 133 | 134 | 35 | 44 | 0 | 0 | 0.17 | 6.2 | 0.7 | 0.3 | 0 | 0 |
| 1 | uphill-run | 60 | 8.6 | 38.8 | 51.9 | 502 | 1363 | 222 | 432 | 0 | 0 | 0.86 | 7.93 | 7.2 | 0.9 | 0 | 0 |
| 1 | downhill-run | 60 | 19.1 | 36.8 | 51.6 | 626 | 1364 | 512 | 1304 | 0 | 0 | 0.86 | 1.43 | 21.7 | 5.2 | 0 | 0 |
| 1 | into-water | 60 | 1.8 | 3.6 | 4.3 | 16 | 57 | 90 | 119 | 0 | 0 | 0.07 | 2.1 | 2 | 0.2 | 0 | 0 |
| 1 | swim-turn | 60 | 2.2 | 2.4 | 2.5 | 9 | 9 | 60 | 60 | 0 | 0 | 0.04 | 0.4 | 1 | 0.1 | 0 | 0 |
| 1 | orbit-fast | 60 | 72 | 87.9 | 92.9 | 815 | 1625 | 1449 | 1524 | 0 | 0 | 1.55 | 3.43 | 25.4 | 0 | 0 | 0 |
| 1 | orbit-while-running | 60 | 8.8 | 16.2 | 17.6 | 162 | 299 | 292 | 302 | 0 | 0 | 0.29 | 5.07 | 5 | 0.7 | 0 | 0 |
| 1 | zoom | 60 | 15.2 | 27.3 | 44.2 | 843 | 1591 | 0 | 0 | 0 | 0 | 0.74 | 3.18 | 0 | 0 | 0 | 0 |
| 1 | idle-sit | 60 | 0 | 0.3 | 0.7 | 1 | 2 | 0 | 0 | 0 | 0 | 0.01 | 0.03 | 0 | 0 | 0 | 0 |
| 1 | past-trunks | 60 | 7.2 | 26.8 | 43.1 | 701 | 1128 | 1060 | 2104 | 0 | 1 | 0.72 | 2.77 | 35.1 | 6.5 | 0 | 0 |
| 1 | weave-trunks | 60 | 23.8 | 70.5 | 506.1 | 2977 | 22721 | 2243 | 27626 | 12 | 11 | 8.44 | 5.67 | 460.4 | 5.4 | 0 | 0 |
| 1 | at-boulder | 60 | 8.8 | 26.9 | 36.1 | 113 | 117 | 143 | 155 | 0 | 0 | 0.6 | 0.03 | 2.6 | 0.7 | 0 | 0 |
| 1 | round-boulder | 60 | 3.2 | 6 | 6.8 | 70 | 145 | 152 | 157 | 0 | 0 | 0.11 | 11.22 | 2.6 | 5.6 | 0 | 0 |
| 1 | round-lighthouse | 60 | 1.4 | 2.9 | 3.1 | 11 | 17 | 80 | 89 | 0 | 0 | 0.05 | 0.28 | 1.5 | 0.3 | 0 | 0 |
| 1 | round-beacon | 60 | 2.9 | 9.4 | 13.6 | 45 | 658 | 607 | 793 | 0 | 0 | 0.23 | 0.3 | 13.2 | 0.9 | 0 | 0 |
| 1 | round-milkwood | 60 | 1.7 | 3.5 | 9.6 | 18 | 81 | 92 | 100 | 0 | 0 | 0.16 | 0.03 | 1.7 | 0.3 | 0 | 0 |
| 1 | round-wreck | 60 | 1.8 | 11.5 | 17 | 39 | 52 | 80 | 89 | 0 | 0 | 0.28 | 0.03 | 1.5 | 0.3 | 0 | 0 |
| 1 | round-boat | 60 | 7.8 | 23.1 | 43.5 | 376 | 1154 | 334 | 512 | 0 | 0 | 0.73 | 11.17 | 8.5 | 0.4 | 0 | 0 |
| 1 | round-pool | 60 | 5.6 | 10 | 15 | 95 | 164 | 183 | 202 | 0 | 0 | 0.25 | 0.03 | 3.4 | 14.3 | 0 | 0 |
| 1 | through-penguins | 60 | 5.4 | 14.4 | 15 | 87 | 278 | 629 | 774 | 0 | 0 | 0.25 | 0.12 | 12.9 | 1.7 | 0 | 0 |
| 42 | walk-beach | 60 | 1 | 2.2 | 2.3 | 12 | 20 | 0 | 0 | 0 | 0 | 0.04 | 0.18 | 0 | 0 | 0 | 0 |
| 42 | run-beach | 60 | 4.9 | 6.3 | 6.4 | 37 | 55 | 105 | 108 | 0 | 0 | 0.11 | 1.57 | 1.8 | 0.8 | 0 | 0 |
| 42 | reverse | 60 | 5.7 | 7.1 | 7.2 | 23 | 23 | 138 | 139 | 0 | 0 | 0.12 | 2.93 | 2.3 | 0.4 | 0 | 0 |
| 42 | strafe-turn | 60 | 7 | 7.4 | 7.5 | 30 | 32 | 191 | 192 | 0 | 0 | 0.12 | 2.37 | 3.2 | 0.4 | 0 | 0 |
| 42 | stop-start | 60 | 6.2 | 6.5 | 6.6 | 46 | 56 | 12 | 17 | 0 | 0 | 0.11 | 2.32 | 0.3 | 0 | 0 | 0 |
| 42 | hop | 60 | 10.1 | 10.3 | 10.3 | 133 | 134 | 35 | 44 | 0 | 0 | 0.17 | 6.2 | 0.7 | 0.3 | 0 | 0 |
| 42 | uphill-run | 60 | 7.8 | 39.4 | 52.3 | 475 | 1363 | 152 | 279 | 0 | 0 | 0.87 | 7.02 | 4.6 | 1.2 | 0 | 0 |
| 42 | downhill-run | 60 | 11.2 | 38.2 | 51.6 | 475 | 1364 | 424 | 474 | 0 | 0 | 0.86 | 1.32 | 7.9 | 1.5 | 0 | 0 |
| 42 | into-water | 60 | 1.9 | 3.6 | 4.3 | 16 | 91 | 86 | 109 | 0 | 0 | 0.07 | 2.1 | 1.8 | 0.2 | 0 | 0 |
| 42 | swim-turn | 60 | 2.2 | 2.4 | 2.5 | 9 | 9 | 60 | 60 | 0 | 0 | 0.04 | 0.4 | 1 | 0.1 | 0 | 0 |
| 42 | orbit-fast | 60 | 72 | 87.9 | 92.9 | 815 | 1625 | 1449 | 1524 | 0 | 0 | 1.55 | 3.43 | 25.4 | 0 | 0 | 0 |
| 42 | orbit-while-running | 60 | 8.8 | 16.2 | 17.5 | 161 | 299 | 292 | 302 | 0 | 0 | 0.29 | 5.07 | 5 | 0.7 | 0 | 0 |
| 42 | zoom | 60 | 15.2 | 27.3 | 44.2 | 843 | 1591 | 0 | 0 | 0 | 0 | 0.74 | 3.18 | 0 | 0 | 0 | 0 |
| 42 | idle-sit | 60 | 0 | 0.3 | 0.7 | 1 | 2 | 0 | 0 | 0 | 0 | 0.01 | 0.03 | 0 | 0 | 0 | 0 |
| 42 | past-trunks | 60 | 23.4 | 38.8 | 46 | 818 | 1259 | 696 | 987 | 0 | 0 | 0.77 | 3.4 | 16.4 | 21.7 | 0 | 0 |
| 42 | weave-trunks | 60 | 9.1 | 37.8 | 45 | 394 | 1242 | 739 | 2151 | 0 | 3 | 0.75 | 13.82 | 35.9 | 2.7 | 0 | 0 |
| 42 | at-boulder | 60 | 8.1 | 27.9 | 37.5 | 115 | 149 | 161 | 168 | 0 | 0 | 0.62 | 0.03 | 2.8 | 0.8 | 0 | 0 |
| 42 | round-boulder | 60 | 3.1 | 4.1 | 4.8 | 59 | 139 | 132 | 145 | 0 | 0 | 0.08 | 11.53 | 2.4 | 1.8 | 0 | 0 |
| 42 | round-lighthouse | 60 | 4.4 | 6.6 | 8.1 | 68 | 159 | 191 | 211 | 0 | 0 | 0.13 | 9.85 | 3.5 | 4.4 | 0 | 0 |
| 42 | round-beacon | 60 | 1.8 | 4.9 | 6.5 | 33 | 122 | 208 | 285 | 0 | 0 | 0.11 | 0.48 | 4.8 | 0.8 | 0 | 0 |
| 42 | round-milkwood | 60 | 13.6 | 5605.4 | 7215.8 | 273808 | 432124 | 134414 | 161090 | 20 | 11 | 120.26 | 3.62 | 2684.8 | 1.1 | 0 | 0 |
| 42 | round-wreck | 60 | 9.8 | 18.5 | 43.8 | 293 | 1151 | 90 | 251 | 0 | 0 | 0.73 | 0.62 | 4.2 | 0.3 | 0 | 0 |
| 42 | round-boat | 60 | 1.5 | 3.2 | 3.4 | 9 | 11 | 80 | 89 | 0 | 0 | 0.06 | 0.27 | 1.5 | 0.3 | 0 | 0 |
| 42 | round-pool | 60 | 1.6 | 8.6 | 12.6 | 28 | 39 | 80 | 89 | 0 | 0 | 0.21 | 0.03 | 1.5 | 0.3 | 0 | 0 |
| 42 | through-penguins | 60 | 8.1 | 10.7 | 11.4 | 182 | 315 | 283 | 305 | 0 | 0 | 0.19 | 2.8 | 5.1 | 22.1 | 0 | 0 |
| 128 | walk-beach | 60 | 1.3 | 2.5 | 2.6 | 7 | 8 | 1 | 1 | 0 | 0 | 0.04 | 0.17 | 0 | 0 | 0 | 0 |
| 128 | run-beach | 60 | 4.9 | 6.3 | 6.4 | 46 | 56 | 105 | 108 | 0 | 0 | 0.11 | 1.57 | 1.8 | 0.8 | 0 | 0 |
| 128 | reverse | 60 | 5.7 | 7.1 | 7.2 | 23 | 23 | 138 | 139 | 0 | 0 | 0.12 | 2.93 | 2.3 | 0.4 | 0 | 0 |
| 128 | strafe-turn | 60 | 7 | 7.4 | 7.5 | 30 | 32 | 191 | 192 | 0 | 0 | 0.12 | 2.37 | 3.2 | 0.4 | 0 | 0 |
| 128 | stop-start | 60 | 6.2 | 6.5 | 6.6 | 46 | 56 | 12 | 17 | 0 | 0 | 0.11 | 2.32 | 0.3 | 0 | 0 | 0 |
| 128 | hop | 60 | 10.1 | 10.3 | 10.3 | 133 | 134 | 34 | 43 | 0 | 0 | 0.17 | 6.2 | 0.7 | 0.3 | 0 | 0 |
| 128 | uphill-run | 60 | 5.5 | 26.5 | 52 | 469 | 1361 | 107 | 555 | 0 | 0 | 0.87 | 11.78 | 9.3 | 1.9 | 0 | 0 |
| 128 | downhill-run | 60 | 6 | 24.6 | 51.5 | 391 | 1363 | 31 | 287 | 0 | 0 | 0.86 | 1.83 | 4.8 | 0 | 0 | 0 |
| 128 | into-water | 60 | 1.8 | 3.9 | 7.8 | 19 | 66 | 84 | 109 | 0 | 0 | 0.13 | 0.03 | 1.8 | 0.2 | 0 | 0 |
| 128 | swim-turn | 60 | 2.2 | 2.4 | 2.5 | 9 | 9 | 60 | 60 | 0 | 0 | 0.04 | 0.4 | 1 | 0.1 | 0 | 0 |
| 128 | orbit-fast | 60 | 72 | 87.9 | 92.9 | 815 | 1625 | 1449 | 1524 | 0 | 0 | 1.55 | 3.43 | 25.4 | 0 | 0 | 0 |
| 128 | orbit-while-running | 60 | 8.8 | 16.2 | 17.5 | 162 | 299 | 292 | 302 | 0 | 0 | 0.29 | 5.07 | 5 | 0.7 | 0 | 0 |
| 128 | zoom | 60 | 15.2 | 27.3 | 44.2 | 843 | 1591 | 0 | 0 | 0 | 0 | 0.74 | 3.18 | 0 | 0 | 0 | 0 |
| 128 | idle-sit | 60 | 0 | 0.3 | 0.7 | 1 | 2 | 0 | 0 | 0 | 0 | 0.01 | 0.03 | 0 | 0 | 0 | 0 |
| 128 | past-trunks | 60 | 27.1 | 63.1 | 4520 | 4652 | 267415 | 729 | 1431 | 11 | 0 | 75.33 | 9.17 | 23.9 | 2.4 | 0 | 0 |
| 128 | weave-trunks | 60 | 7.3 | 36.7 | 44 | 339 | 1410 | 918 | 2080 | 0 | 2 | 0.73 | 4.18 | 34.7 | 4.8 | 0 | 0 |
| 128 | at-boulder | 60 | 8.4 | 28.1 | 37.6 | 113 | 122 | 133 | 146 | 0 | 0 | 0.63 | 0.03 | 2.4 | 3.8 | 0 | 0 |
| 128 | round-boulder | 60 | 2.2 | 4.7 | 5.2 | 28 | 93 | 154 | 169 | 0 | 0 | 0.09 | 11.92 | 2.8 | 0.7 | 0 | 0 |
| 128 | round-lighthouse | 60 | 3.4 | 4.7 | 5.6 | 37 | 115 | 132 | 143 | 0 | 0 | 0.09 | 11.88 | 2.4 | 1.4 | 0 | 0 |
| 128 | round-beacon | 60 | 1.8 | 4.8 | 6.5 | 32 | 130 | 216 | 282 | 0 | 0 | 0.11 | 0.48 | 4.7 | 0.8 | 0 | 0 |
| 128 | round-milkwood | 60 | 2.1 | 4.2 | 9.6 | 52 | 127 | 272 | 659 | 0 | 0 | 0.16 | 0.03 | 11 | 0.6 | 0 | 0 |
| 128 | round-wreck | 60 | 11.5 | 28 | 43.6 | 330 | 1154 | 89 | 222 | 0 | 0 | 0.73 | 9.58 | 3.7 | 0.3 | 0 | 0 |
| 128 | round-boat | 60 | 5.5 | 14.7 | 43.7 | 290 | 1153 | 171 | 214 | 0 | 0 | 0.73 | 1.25 | 3.6 | 0.2 | 0 | 0 |
| 128 | round-pool | 60 | 6 | 16.8 | 43 | 325 | 1153 | 191 | 196 | 0 | 0 | 0.72 | 11.55 | 3.3 | 5.2 | 0 | 0 |
| 128 | through-penguins | 60 | 6.3 | 9.1 | 11.8 | 133 | 334 | 101 | 104 | 0 | 0 | 0.2 | 3.62 | 1.7 | 5.3 | 0 | 0 |
| 755 | walk-beach | 60 | 5.8 | 22.3 | 28.1 | 79 | 91 | 0 | 0 | 0 | 0 | 0.47 | 0.03 | 0 | 0 | 0 | 0 |
| 755 | run-beach | 60 | 4.3 | 6.5 | 6.6 | 50 | 57 | 8 | 13 | 0 | 0 | 0.11 | 0.32 | 0.2 | 0.3 | 0 | 0 |
| 755 | reverse | 60 | 5.7 | 7.1 | 7.2 | 26 | 39 | 138 | 139 | 0 | 0 | 0.12 | 2.93 | 2.3 | 0.4 | 0 | 0 |
| 755 | strafe-turn | 60 | 7 | 7.4 | 7.5 | 30 | 32 | 191 | 192 | 0 | 0 | 0.12 | 2.37 | 3.2 | 0.4 | 0 | 0 |
| 755 | stop-start | 60 | 6.2 | 6.6 | 7.1 | 47 | 56 | 12 | 17 | 0 | 0 | 0.12 | 6.33 | 0.3 | 0 | 0 | 0 |
| 755 | hop | 60 | 10.1 | 10.3 | 10.3 | 133 | 134 | 35 | 44 | 0 | 0 | 0.17 | 6.2 | 0.7 | 0.2 | 0 | 0 |
| 755 | uphill-run | 60 | 19.3 | 48.8 | 53.1 | 815 | 1398 | 293 | 1474 | 0 | 0 | 0.88 | 10.98 | 24.6 | 19 | 0 | 0 |
| 755 | downhill-run | 60 | 7.6 | 18.5 | 29.4 | 232 | 663 | 793 | 1180 | 0 | 0 | 0.49 | 1.48 | 19.7 | 26.8 | 0 | 0 |
| 755 | into-water | 60 | 3 | 5 | 6.3 | 30 | 63 | 120 | 155 | 0 | 0 | 0.1 | 5.12 | 2.6 | 0.4 | 0 | 0 |
| 755 | swim-turn | 60 | 2.2 | 2.4 | 2.5 | 9 | 9 | 60 | 60 | 0 | 0 | 0.04 | 0.4 | 1 | 0.1 | 0 | 0 |
| 755 | orbit-fast | 60 | 72 | 87.9 | 92.9 | 814 | 1625 | 1449 | 1524 | 0 | 0 | 1.55 | 3.43 | 25.4 | 0 | 0 | 0 |
| 755 | orbit-while-running | 60 | 15.5 | 90.5 | 409.4 | 7550 | 23127 | 1471 | 6692 | 7 | 4 | 6.82 | 2.18 | 111.5 | 0.7 | 0 | 0 |
| 755 | zoom | 60 | 15.2 | 27.3 | 44.2 | 843 | 1591 | 0 | 0 | 0 | 0 | 0.74 | 3.18 | 0 | 0 | 0 | 0 |
| 755 | idle-sit | 60 | 0 | 0.3 | 0.7 | 1 | 2 | 0 | 0 | 0 | 0 | 0.01 | 0.03 | 0 | 0 | 0 | 0 |
| 755 | past-trunks | 60 | 18.8 | 33.4 | 41.8 | 508 | 1122 | 615 | 744 | 0 | 0 | 0.7 | 8.05 | 12.4 | 32.3 | 0 | 0 |
| 755 | weave-trunks | 60 | 5.8 | 12.5 | 28.5 | 199 | 624 | 512 | 735 | 0 | 0 | 0.47 | 0.83 | 12.2 | 1.2 | 0 | 0 |
| 755 | at-boulder | 60 | 8.3 | 21 | 28.1 | 111 | 148 | 137 | 152 | 0 | 0 | 0.47 | 0.03 | 2.5 | 0.4 | 0 | 0 |
| 755 | round-boulder | 60 | 5.3 | 6.5 | 6.7 | 61 | 130 | 181 | 185 | 0 | 0 | 0.11 | 9.88 | 3.1 | 9.5 | 0 | 0 |
| 755 | round-lighthouse | 60 | 1.3 | 2.7 | 2.9 | 10 | 17 | 76 | 83 | 0 | 0 | 0.05 | 0.3 | 1.4 | 0.2 | 0 | 0 |
| 755 | round-beacon | 60 | 2.6 | 6.3 | 7.4 | 46 | 163 | 244 | 288 | 0 | 0 | 0.12 | 0.5 | 4.8 | 0.5 | 0 | 0 |
| 755 | round-milkwood | 60 | 9.9 | 179.2 | 1451.8 | 13290 | 87090 | 2305 | 38860 | 12 | 10 | 24.2 | 7.75 | 647.7 | 0.4 | 0 | 0 |
| 755 | round-wreck | 60 | 2.5 | 18.4 | 27.7 | 67 | 88 | 80 | 89 | 0 | 0 | 0.46 | 0.03 | 1.5 | 0.3 | 0 | 0 |
| 755 | round-boat | 60 | 1.5 | 5.1 | 7.1 | 12 | 21 | 80 | 89 | 0 | 0 | 0.12 | 0.03 | 1.5 | 0.3 | 0 | 0 |
| 755 | round-pool | 60 | 3 | 3.8 | 4.9 | 54 | 101 | 92 | 101 | 0 | 0 | 0.08 | 6.62 | 1.7 | 8.9 | 0 | 0 |
| 755 | through-penguins | 60 | 4.3 | 6.5 | 15.2 | 185 | 362 | 160 | 168 | 0 | 0 | 0.25 | 2.52 | 2.8 | 25.3 | 0 | 0 |
| 889 | walk-beach | 60 | 1 | 2.2 | 2.3 | 12 | 20 | 0 | 0 | 0 | 0 | 0.04 | 0.18 | 0 | 0 | 0 | 0 |
| 889 | run-beach | 60 | 4.2 | 6.5 | 6.6 | 23 | 27 | 14 | 17 | 0 | 0 | 0.11 | 0.32 | 0.3 | 0.3 | 0 | 0 |
| 889 | reverse | 60 | 5.7 | 7.1 | 7.2 | 35 | 46 | 138 | 139 | 0 | 0 | 0.12 | 2.93 | 2.3 | 0.4 | 0 | 0 |
| 889 | strafe-turn | 60 | 7 | 7.4 | 7.5 | 30 | 32 | 191 | 192 | 0 | 0 | 0.12 | 2.37 | 3.2 | 0.4 | 0 | 0 |
| 889 | stop-start | 60 | 5.8 | 6.5 | 6.6 | 33 | 39 | 12 | 17 | 0 | 0 | 0.11 | 0.32 | 0.3 | 0 | 0 | 0 |
| 889 | hop | 60 | 10.1 | 10.3 | 10.3 | 133 | 134 | 37 | 46 | 0 | 0 | 0.17 | 6.2 | 0.8 | 0.2 | 0 | 0 |
| 889 | uphill-run | 60 | 8.6 | 32.8 | 52.1 | 444 | 1355 | 181 | 260 | 0 | 0 | 0.87 | 4.55 | 4.3 | 2 | 0 | 0 |
| 889 | downhill-run | 60 | 3 | 6.4 | 6.8 | 16 | 28 | 30 | 33 | 0 | 0 | 0.11 | 0.32 | 0.5 | 0 | 0 | 0 |
| 889 | into-water | 60 | 1.7 | 3.9 | 7.2 | 18 | 55 | 84 | 109 | 0 | 0 | 0.12 | 0.03 | 1.8 | 0.2 | 0 | 0 |
| 889 | swim-turn | 60 | 2.2 | 2.4 | 2.5 | 9 | 9 | 60 | 60 | 0 | 0 | 0.04 | 0.4 | 1 | 0.1 | 0 | 0 |
| 889 | orbit-fast | 60 | 72 | 87.9 | 92.9 | 815 | 1625 | 1449 | 1524 | 0 | 0 | 1.55 | 3.43 | 25.4 | 0 | 0 | 0 |
| 889 | orbit-while-running | 60 | 8.8 | 16.2 | 17.4 | 162 | 299 | 292 | 302 | 0 | 0 | 0.29 | 5.07 | 5 | 0.7 | 0 | 0 |
| 889 | zoom | 60 | 15.2 | 27.3 | 44.2 | 843 | 1591 | 0 | 0 | 0 | 0 | 0.74 | 3.18 | 0 | 0 | 0 | 0 |
| 889 | idle-sit | 60 | 0 | 0.3 | 0.7 | 1 | 2 | 0 | 0 | 0 | 0 | 0.01 | 0.03 | 0 | 0 | 0 | 0 |
| 889 | past-trunks | 60 | 24.6 | 41.4 | 63.7 | 991 | 2050 | 909 | 2109 | 2 | 2 | 1.06 | 2.17 | 35.1 | 13.5 | 0 | 0 |
| 889 | weave-trunks | 60 | 14.6 | 41.3 | 58 | 561 | 1337 | 1011 | 3168 | 2 | 4 | 0.97 | 11.75 | 52.8 | 4.3 | 0 | 0 |
| 889 | at-boulder | 60 | 8.1 | 28.6 | 38.4 | 113 | 125 | 0 | 4 | 0 | 0 | 0.64 | 0.03 | 0.1 | 0 | 0 | 0 |
| 889 | round-boulder | 60 | 2.7 | 4.1 | 4.3 | 65 | 91 | 145 | 155 | 0 | 0 | 0.07 | 11.97 | 2.6 | 7.8 | 0 | 0 |
| 889 | round-lighthouse | 60 | 1.3 | 2.7 | 2.9 | 10 | 15 | 75 | 83 | 0 | 0 | 0.05 | 0.3 | 1.4 | 0.2 | 0 | 0 |
| 889 | round-beacon | 60 | 2.6 | 6.4 | 7.4 | 45 | 163 | 244 | 288 | 0 | 0 | 0.12 | 0.5 | 4.8 | 0.5 | 0 | 0 |
| 889 | round-milkwood | 60 | 2.1 | 2.6 | 11.6 | 13 | 223 | 92 | 796 | 0 | 0 | 0.19 | 0.03 | 13.3 | 0.5 | 0 | 0 |
| 889 | round-wreck | 60 | 2.9 | 21.3 | 32 | 77 | 101 | 80 | 89 | 0 | 0 | 0.53 | 0.03 | 1.5 | 0.2 | 0 | 0 |
| 889 | round-boat | 60 | 4.3 | 5.3 | 6.2 | 47 | 111 | 164 | 173 | 0 | 0 | 0.1 | 11.07 | 2.9 | 7.5 | 0 | 0 |
| 889 | round-pool | 60 | 1.5 | 2.9 | 3.1 | 11 | 12 | 80 | 89 | 0 | 0 | 0.05 | 0.28 | 1.5 | 0.3 | 0 | 0 |
| 889 | through-penguins | 60 | 14.9 | 44.7 | 57.9 | 921 | 1644 | 377 | 413 | 4 | 0 | 0.97 | 9.37 | 6.9 | 15.3 | 0 | 0 |
| 2026 | walk-beach | 60 | 6.3 | 9 | 9.7 | 41 | 115 | 190 | 195 | 0 | 0 | 0.16 | 7.83 | 3.2 | 0.8 | 0 | 0 |
| 2026 | run-beach | 60 | 8.7 | 14.5 | 16.2 | 304 | 446 | 160 | 164 | 0 | 0 | 0.27 | 2.13 | 2.7 | 14 | 0 | 0 |
| 2026 | reverse | 60 | 5.7 | 7.1 | 7.2 | 23 | 23 | 138 | 139 | 0 | 0 | 0.12 | 2.93 | 2.3 | 0.4 | 0 | 0 |
| 2026 | strafe-turn | 60 | 6.9 | 7.4 | 7.5 | 30 | 32 | 190 | 192 | 0 | 0 | 0.12 | 2.37 | 3.2 | 0.4 | 0 | 0 |
| 2026 | stop-start | 60 | 7.2 | 12.1 | 14.2 | 148 | 294 | 142 | 155 | 0 | 0 | 0.24 | 4.95 | 2.6 | 13.3 | 0 | 0 |
| 2026 | hop | 60 | 10.1 | 10.3 | 10.3 | 133 | 135 | 3 | 3 | 0 | 0 | 0.17 | 6.2 | 0 | 0.2 | 0 | 0 |
| 2026 | uphill-run | 60 | 21.3 | 43.9 | 51.9 | 580 | 1362 | 226 | 479 | 0 | 0 | 0.87 | 3.92 | 8 | 10.8 | 0 | 0 |
| 2026 | downhill-run | 60 | 14.9 | 41.8 | 53.3 | 733 | 1890 | 455 | 1489 | 0 | 0 | 0.89 | 5.25 | 24.8 | 5.6 | 0 | 0 |
| 2026 | into-water | 60 | 1.9 | 3.5 | 4.3 | 16 | 21 | 84 | 109 | 0 | 0 | 0.07 | 2.1 | 1.8 | 0.2 | 0 | 0 |
| 2026 | swim-turn | 60 | 2.2 | 2.4 | 2.5 | 9 | 9 | 60 | 60 | 0 | 0 | 0.04 | 0.4 | 1 | 0.1 | 0 | 0 |
| 2026 | orbit-fast | 60 | 72 | 87.9 | 92.9 | 815 | 1625 | 1449 | 1524 | 0 | 0 | 1.55 | 3.43 | 25.4 | 0 | 0 | 0 |
| 2026 | orbit-while-running | 60 | 8.8 | 16.5 | 17.9 | 167 | 299 | 292 | 302 | 0 | 0 | 0.3 | 5.07 | 5 | 0.7 | 0 | 0 |
| 2026 | zoom | 60 | 15.2 | 27.3 | 44.2 | 843 | 1591 | 0 | 0 | 0 | 0 | 0.74 | 3.18 | 0 | 0 | 0 | 0 |
| 2026 | idle-sit | 60 | 0 | 0.3 | 0.7 | 1 | 2 | 0 | 0 | 0 | 0 | 0.01 | 0.03 | 0 | 0 | 0 | 0 |
| 2026 | past-trunks | 60 | 23.8 | 43.9 | 104.8 | 1143 | 1907 | 1329 | 3764 | 4 | 2 | 1.75 | 4.68 | 62.7 | 24.2 | 0 | 0 |
| 2026 | weave-trunks | 60 | 15.5 | 35.7 | 43.8 | 602 | 1151 | 600 | 1108 | 0 | 0 | 0.73 | 2.98 | 18.5 | 2 | 0 | 0 |
| 2026 | at-boulder | 60 | 8.5 | 28.4 | 38.1 | 113 | 125 | 169 | 178 | 0 | 0 | 0.63 | 0.03 | 3 | 1.3 | 0 | 0 |
| 2026 | round-boulder | 60 | 2.3 | 3.1 | 3.4 | 17 | 20 | 100 | 109 | 0 | 0 | 0.06 | 8.47 | 1.8 | 0.3 | 0 | 0 |
| 2026 | round-lighthouse | 60 | 3.9 | 5.1 | 6.3 | 57 | 133 | 159 | 170 | 0 | 0 | 0.1 | 9.57 | 2.8 | 4.8 | 0 | 0 |
| 2026 | round-beacon | 60 | 1.8 | 4.8 | 6.5 | 32 | 130 | 216 | 281 | 0 | 0 | 0.11 | 0.48 | 4.7 | 0.8 | 0 | 0 |
| 2026 | round-milkwood | 60 | 10.5 | 34.1 | 52.2 | 724 | 2034 | 716 | 3393 | 0 | 3 | 0.87 | 5.52 | 56.5 | 0.3 | 0 | 0 |
| 2026 | round-wreck | 60 | 1.5 | 10.5 | 15.8 | 38 | 51 | 80 | 89 | 0 | 0 | 0.26 | 0.03 | 1.5 | 0.2 | 0 | 0 |
| 2026 | round-boat | 60 | 6.6 | 23.4 | 41.9 | 363 | 1153 | 531 | 864 | 0 | 0 | 0.7 | 7.2 | 14.4 | 0.7 | 0 | 0 |
| 2026 | round-pool | 60 | 6 | 11.1 | 14.8 | 55 | 211 | 242 | 307 | 0 | 0 | 0.25 | 0.03 | 5.1 | 1.5 | 0 | 0 |
| 2026 | through-penguins | 60 | 6 | 7.6 | 9.8 | 74 | 348 | 176 | 184 | 0 | 0 | 0.16 | 1.27 | 3.1 | 20.6 | 0 | 0 |

### Placement: animal homes against landmark zones (gap in metres, negative is inside)

| seed | class | nearest | gap |
|---|---|---|---|
| 1847 | penguin | wreck | -11.7 |
| 1847 | seal | boat | 4.6 |
| 1847 | tortoise | home-lantern | -1.1 |
| 1847 | oystercatcher | home-lantern | 13.1 |
| 1 | penguin | home-lantern | 19.5 |
| 1 | seal | pool | -6.5 |
| 1 | tortoise | home-lantern | -1 |
| 1 | oystercatcher | home-lantern | 8 |
| 42 | penguin | wreck | 14.6 |
| 42 | seal | beacon | 24.9 |
| 42 | tortoise | home-lantern | -0.1 |
| 42 | oystercatcher | home-lantern | 13 |
| 128 | penguin | boat | 0.4 |
| 128 | seal | beacon | 26.1 |
| 128 | tortoise | home-lantern | 2.6 |
| 128 | oystercatcher | home-lantern | 13 |
| 755 | penguin | boat | -7.8 |
| 755 | seal | pool | 14.4 |
| 755 | tortoise | home-lantern | -0.3 |
| 755 | oystercatcher | home-lantern | 8.1 |
| 889 | penguin | boat | -6.6 |
| 889 | seal | boat | 2.9 |
| 889 | tortoise | home-lantern | 1.3 |
| 889 | oystercatcher | home-lantern | 13 |
| 2026 | penguin | wreck | -9.1 |
| 2026 | seal | pool | -7.4 |
| 2026 | tortoise | home-lantern | -0.4 |
| 2026 | oystercatcher | home-lantern | 13.1 |

### Solidity fuzz

| seed | starts | frames | traps |
|---|---|---|---|
| 1847 | 40 | 14400 | 0 |
| 1 | 40 | 14400 | 0 |
| 42 | 40 | 14400 | 0 |
| 128 | 40 | 14400 | 0 |
| 755 | 40 | 14400 | 0 |
| 889 | 40 | 14400 | 0 |
| 2026 | 40 | 14400 | 0 |
