# QA scan

Seeds 1847, 1, 42, 128, 755, 889, 2026. 66 distinct findings (13 severity 3, 32 severity 2), 0 not in the known list. Regenerate: `node scripts/qa-scan.mjs`.

## Findings, worst first

| S | rule / class | seeds | register | what |
|---|---|---|---|---|
| 3 | heading-snap/standing-gull | 7/7 @30,60,120Hz | QA-07 | standing-gull turned more than 50° in a single frame 61× at 60 Hz (first: -57° at t=5.68s) (seed 1847 at 25.5, 0.0, 7.6) |
| 3 | interaction/cat × tide pool | 7/7 | QA-01 | cat in tide pool: nothing answers at all (no ripple, wake, spray, wetness or sound) |
| 3 | teleport/seal | 7/7 @60,120Hz | QA-04 | seal jumped 1 m in one frame 4× at 60 Hz (first: instance 0 at t=88.4s, 78.7,-0.14,21.1 → 78.5,-0.13,22.1, 33 m from the eye) (seed 1847 at 78.5, -0.1, 22.1) |
| 3 | camera-hitch/camera:past-trunks | 5/7 @60,120Hz | QA-03 | past-trunks @60 Hz: the lens jolted (over 54 m/s²) 6× (worst 1.58 m/s in one frame at t=4.55s, when the cat itself stepped 0.057 m) |
| 3 | camera-hitch/camera:weave-trunks | 4/7 @60Hz | QA-03 | weave-trunks @60 Hz: the lens jolted (over 54 m/s²) 12× (worst 8.44 m/s in one frame at t=5.67s, when the cat itself stepped 0.014 m) |
| 3 | camera-hitch/camera:round-milkwood | 3/7 @60Hz | QA-03 | round-milkwood @60 Hz: the lens jolted (over 54 m/s²) 20× (worst 120.26 m/s in one frame at t=3.62s, when the cat itself stepped 0.016 m) |
| 3 | camera-hitch/camera:through-penguins | 2/7 @30,60,120Hz | QA-03 | through-penguins @120 Hz: the lens jolted (over 54 m/s²) 22× (worst 156.07 m/s in one frame at t=7.74s, when the cat itself stepped 0.028 m) |
| 3 | teleport/penguin | 2/7 @60Hz | QA-05 | penguin jumped 1.51 m in one frame 5× at 60 Hz (first: instance 6 at t=68.82s, -9.4,-0.12,28.6 → -9.4,1.4,28.6, 74 m from the eye) (seed 42 at -9.4, 1.4, 28.6) |
| 3 | camera-hitch/camera:uphill-run | 1/7 @60Hz | QA-03 | uphill-run @60 Hz: the lens jolted (over 54 m/s²) 8× (worst 11.05 m/s in one frame at t=4.37s, when the cat itself stepped 0.056 m) |
| 3 | camera-inside/camera:past-trunks | 1/7 @60Hz | QA-03 | past-trunks @60 Hz: the lens was inside a solid for 108 frame(s) |
| 3 | pop-in/ground-detail | 1/7 | QA-10 | ground-detail: 100% of instances end at 30 m, where one is 25 px across (the largest 40 px): they fill in over 3 m (0.55 s at a run) as the cat approaches, on a screen-door dissolve |
| 3 | pop-in/shoots | 1/7 | QA-10 | shoots: 17% of instances are dropped at 16 m, where one is 32 px across (the largest 59 px): they fill in over 1.6 m (0.29 s at a run) as the cat approaches, on a screen-door dissolve |
| 3 | pop-in/wood | 1/7 | QA-10 | wood: 26% of instances are dropped at 16 m, where one is 36 px across (the largest 107 px): they fill in over 1.6 m (0.29 s at a run) as the cat approaches, on a screen-door dissolve |
| 2 | anchoring/shoots | 7/7 | QA-18 | from 16 m, 20952 of 77608 drawn leaf shoots grow from no drawn wood that reaches the ground (worst far from any) (seed 1847 at 62.1, 14.7, 96.9) |
| 2 | anchoring/wood | 7/7 | QA-18 | from 16 m, 2420 of 44387 drawn wood pieces hang from wood the level leaves out though it would be 1.5 px wide (thickest loose 2.4 cm across) (seed 1847 at 76.0, 12.1, 96.0) |
| 2 | heading-snap/butterfly | 7/7 @30,60,120Hz | QA-07 | butterfly turned more than 50° in a single frame 51× at 60 Hz (first: -180° at t=6.35s) (seed 1847 at 58.6, 0.0, 44.9) |
| 2 | interaction/penguins × deep water | 7/7 | QA-02 | penguins in deep water: answers with pose, wet, sound but not wake (it leaves no mark on the water itself) |
| 2 | interaction/penguins × shallows | 7/7 | QA-02 | penguins in shallows: nothing answers at all (no ripple, wake, spray, wetness or sound) |
| 2 | interaction/penguins × surf | 7/7 | QA-02 | penguins in surf: answers with pose, wet, sound but not wake, spray (it leaves no mark on the water itself) |
| 2 | interaction/penguins × wet sand | 7/7 | QA-02 | penguins in wet sand: nothing answers at all (no ripple, wake, spray, wetness or sound) |
| 2 | interaction/seals × deep water | 7/7 | QA-02 | seals in deep water: answers with pose, wet, sound, spray but not wake (it leaves no mark on the water itself) |
| 2 | interaction/seals × shallows | 7/7 | QA-02 | seals in shallows: nothing answers at all (no ripple, wake, spray, wetness or sound) |
| 2 | interaction/seals × surf | 7/7 | QA-02 | seals in surf: answers with pose, wet but not wake, spray, sound (it leaves no mark on the water itself) |
| 2 | interaction/whale × deep water | 7/7 | QA-02 | whale in deep water: answers with spray, sound, pose but not ripple (it leaves no mark on the water itself) |
| 2 | scale/oystercatcher | 7/7 | QA-07 | oystercatcher length is 0.35 m at life size (0.49 m drawn); a real African oystercatcher is 0.42–0.5 m |
| 2 | scale/standing-gull | 7/7 | QA-07 | standing-gull length is 0.46 m at life size (0.64 m drawn); a real kelp gull (standing) is 0.54–0.65 m |
| 2 | speed/penguin | 7/7 @60,120Hz | QA-05 | penguin reached 13.6 m/s at 60 Hz (instance 13 at t=114.13s, -16.8,-0.16,37.16 → -16.8,0.06,37.14 in one frame); a real one tops out near 6.0 m/s (8.4 drawn) (seed 1847 at -16.8, 0.1, 37.1) |
| 2 | speed/seal | 7/7 @30,60,120Hz | QA-04 | seal reached 40.6 m/s at 60 Hz (instance 4 at t=235.55s, 75.81,0.27,25.87 → 75.83,-0.41,25.9 in one frame); a real one tops out near 8.0 m/s (11.2 drawn) (seed 1847 at 75.8, -0.4, 25.9) |
| 2 | speed/standing-gull | 7/7 @60,120Hz | QA-07 | standing-gull reached 64.1 m/s at 60 Hz (instance 3 at t=283.9s, -8.8,1.13,39.29 → -8.81,0.06,39.31 in one frame); a real one tops out near 16.0 m/s (22.4 drawn) (seed 1847 at -8.8, 0.1, 39.3) |
| 2 | buried/oystercatcher | 6/7 @30,60,120Hz | QA-07 | oystercatcher was 3.34 m inside the ground or a rock (20.3% of frames): it walks through what the cat walks over (seed 1847 at 54.7, 0.1, 22.9) |
| 2 | jitter/penguin | 6/7 @30,60,120Hz | QA-05 | penguin heading trembles (reverses every frame at over 90°/s for 4+ frames) 22.7× a minute per animal at 60 Hz |
| 2 | buried/seal | 4/7 @30,60,120Hz | QA-04 | seal was 4.42 m inside the ground or a rock (10.1% of frames): it walks through what the cat walks over (seed 1847 at 77.2, -0.6, 25.1) |
| 2 | buried/penguin | 1/7 @60Hz | QA-05 | penguin was 1.47 m inside the ground or a rock (7.2% of frames): it walks through what the cat walks over (seed 42 at -9.1, -0.1, 28.6) |
| 2 | buried/standing-gull | 1/7 @60Hz | QA-07 | standing-gull was 1.12 m inside the ground or a rock (3.2% of frames): it walks through what the cat walks over (seed 755 at 37.8, 0.4, 15.5) |
| 2 | camera-hitch/camera:downhill-run | 1/7 @60Hz | QA-03 | downhill-run @60 Hz: the lens jolted (over 54 m/s²) 3× (worst 1.24 m/s in one frame at t=0.23s, when the cat itself stepped 0.029 m) |
| 2 | camera-hitch/camera:orbit-while-running | 1/7 @60Hz | QA-03 | orbit-while-running @60 Hz: the lens jolted (over 54 m/s²) 5× (worst 6.77 m/s in one frame at t=2.18s, when the cat itself stepped 0.048 m) |
| 2 | camera-hitch/camera:round-beacon | 1/7 @120Hz | QA-03 | round-beacon @120 Hz: the view's turn rate jolted (over 1680°/s²) 1× (worst 19°/s in one frame at t=0.29s) |
| 2 | camera-hitch/camera:round-pool | 1/7 @120Hz | QA-03 | round-pool @120 Hz: the lens jolted (over 54 m/s²) 2× (worst 2.34 m/s in one frame at t=10.6s, when the cat itself stepped 0.008 m) |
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
| 1 | interaction/cat × shallows | 3/7 |  | cat never met shallows in the probe (not measured) |
| 1 | interaction/cat × wet sand | 3/7 |  | cat never met wet sand in the probe (not measured) |
| 1 | speed/butterfly | 3/7 @60,120Hz |  | butterfly reached 27.4 m/s at 120 Hz (instance 13 at t=678.9s, 3.56,7.82,15.66 → 3.75,7.82,15.78 in one frame); a real one tops out near 5.0 m/s (7.0 drawn) (seed 1847 at 3.8, 7.8, 15.8) |
| 1 | buried/turf | 2/7 |  | 2 of 12607 turf instances lie wholly under a walkable surface (deepest 1.02 m): swallowed by a rock or a landmark's tile (seed 1847 at 17.9, 0.0, 74.2) |
| 1 | buried/shrubs | 1/7 |  | 1 of 6555 shrubs instances lie wholly under a walkable surface (deepest 0.04 m): swallowed by a rock or a landmark's tile (seed 128 at 76.1, 0.0, 115.0) |
| 1 | under-gap/milkwood | 1/7 |  | milkwood: 18% of its base outline (9 of 51 columns) hangs above the terrain, worst 0.43 m (a candidate: an overhang reads the same; look at the sheet) (seed 889 at 56.4, 0.0, 96.0) |

Known findings that did not show in this run (fixed, or outside what was run): QA-04 heading-snap/seal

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
| penguin | African penguin (standing) | height | 0.729 | 0.521 | 0.45–0.6 | 0.99 | 7.95 | 2.2–3.7 | 2.08 | 1.67–2.61 | 1.45 | 0.4–1.03 |
| seal | Cape fur seal | length | 2.762 | 1.973 | 1.2–2.3 | 1.13 | 177.89 | 40–300 | 7.89 | 4.44–10 | 32.4 | 7.27–83.33 |
| whale | southern right whale | length | 14.561 | 14.561 | 13–17 | 0.97 | 73097.86 | 35000–80000 | 41.6 | 48.15–73.91 | 13314.73 | 6363.64–22222.22 |
| tortoise | angulate tortoise (head to tail) | length | 0.425 | 0.303 | 0.17–0.31 | 1.26 | 2.74 | 0.7–2.1 | 1.21 | 0.63–1.35 | 0.5 | 0.13–0.58 |
| oystercatcher | African oystercatcher | length | 0.488 | 0.348 | 0.42–0.5 | 0.76 | 1.53 | 0.58–0.8 | 1.39 | 1.56–2.17 | 0.28 | 0.11–0.22 |

### Interaction matrix (seed 1847)

| actor | medium | reached | responds | missing | notes |
|---|---|---|---|---|---|
| cat | tide pool | true | — | ripple wet pose sound | 13 paw steps, 0 counted as in water; the pool's drawn water stands 0.29 m over its floor (the cat's leg is 0.28 m) but walker.water() there is dry: the pool is a painted mesh (place-shore.js buildPool), unknown to the walker, the wake and the coat |
| cat | shallows | true | pose spray sound ripple |  |  |
| cat | surf | true | pose spray sound ripple wake wet |  |  |
| cat | deep water | true | pose spray wake wet ripple sound |  |  |
| cat | wet sand | false | — | print sound |  |
| seals | shallows | false | — | ripple spray sound |  |
| seals | surf | true | pose wet | wake spray sound | events here: none; spray bursts 0; rings 0 |
| seals | deep water | true | pose wet sound spray | wake | events here: splash; spray bursts 4; rings 0 |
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

| seed | class | hz | travelled | maxSpeed | speedCap | maxStep | teleports | accelP99 | accelMax | yawMax | headingSnaps | yawFlipsPerMin | scalePops | longestFloat | worstFloat | worstBuried | buriedShare |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1847 | gull-flock | 60 | 28453.6 | 6.1 | 28 | 0.102 | 0 | 1.4 | 1.5 | 15 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1847 | cormorant-flock | 60 | 409697.5 | 19.04 | 30.8 | 0.317 | 0 | 1.5 | 24.5 | 4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1847 | dolphin | 60 | 0 | 0 | 15.4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1847 | butterfly | 60 | 2378.5 | 2.26 | 7 | 0.038 | 0 | 1.1 | 3.4 | 10787 | 51 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1847 | crab | 60 | 181.7 | 1.72 | 5.6 | 0.029 | 0 | 0.2 | 97.9 | 2062 | 0 | 0 | 0 | 0 | 0 | 3.92 | 0.181 |
| 1847 | standing-gull | 60 | 204.5 | 64.06 | 22.4 | 1.068 | 0 | 3.7 | 3843.8 | 9443 | 61 | 0 | 0 | 0.02 | 0.2 | 0.84 | 0.001 |
| 1847 | penguin | 60 | 631.2 | 13.57 | 8.4 | 0.226 | 0 | 9.7 | 799 | 386 | 0 | 22.7 | 0 | 0 | 0 | 1.11 | 0 |
| 1847 | seal | 60 | 374.7 | 40.6 | 11.2 | 0.997 | 4 | 7.9 | 2568.2 | 617 | 0 | 0 | 0 | 0.65 | 1.69 | 4.42 | 0.101 |
| 1847 | whale | 60 | 149 | 2.22 | 6 | 0.037 | 0 | 1.7 | 80.8 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1847 | tortoise | 60 | 9.8 | 0.12 | 0.3 | 0.002 | 0 | 0 | 6.5 | 34 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1847 | oystercatcher | 60 | 279.6 | 7.46 | 22.4 | 0.124 | 0 | 12.2 | 92.7 | 286 | 0 | 0.1 | 0 | 0 | 0 | 3.34 | 0.203 |
| 1847 | gull-flock | 30 | 28461.4 | 6.15 | 28 | 0.205 | 0 | 1.4 | 1.4 | 15 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1847 | cormorant-flock | 30 | 408059.6 | 19.01 | 30.8 | 0.634 | 0 | 1.4 | 12.4 | 4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1847 | dolphin | 30 | 0 | 0 | 15.4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1847 | butterfly | 30 | 2372.9 | 1.1 | 7 | 0.037 | 0 | 1.1 | 1.5 | 5377 | 54 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1847 | crab | 30 | 177.8 | 0.27 | 5.6 | 0.009 | 0 | 7.5 | 8.1 | 1031 | 0 | 0 | 0 | 0 | 0 | 4 | 0.162 |
| 1847 | standing-gull | 30 | 216.9 | 32.51 | 22.4 | 1.084 | 0 | 8.2 | 975.2 | 5387 | 3 | 0 | 0 | 0.17 | 0.24 | 0.58 | 0.001 |
| 1847 | penguin | 30 | 775.2 | 7.09 | 8.4 | 0.236 | 0 | 18.6 | 205.6 | 389 | 0 | 11.7 | 0 | 0 | 0 | 0 | 0 |
| 1847 | seal | 30 | 365.1 | 30.12 | 11.2 | 1.004 | 0 | 8.2 | 896.8 | 341 | 0 | 0 | 0 | 0.6 | 1.52 | 4.06 | 0.078 |
| 1847 | whale | 30 | 146.4 | 2.24 | 6 | 0.075 | 0 | 1.7 | 40.9 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1847 | tortoise | 30 | 12.5 | 0.11 | 0.3 | 0.004 | 0 | 0 | 3.2 | 34 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1847 | oystercatcher | 30 | 151.1 | 0.92 | 22.4 | 0.031 | 0 | 6.9 | 8 | 286 | 0 | 0 | 0 | 0 | 0 | 2.47 | 0.322 |
| 1847 | gull-flock | 120 | 28480.2 | 6.17 | 28 | 0.051 | 0 | 1.4 | 1.8 | 15 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1847 | cormorant-flock | 120 | 409591.2 | 19.04 | 30.8 | 0.159 | 0 | 1.8 | 48.6 | 4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1847 | dolphin | 120 | 0 | 0 | 15.4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1847 | butterfly | 120 | 2442.9 | 27.45 | 7 | 0.229 | 0 | 1.1 | 3604.9 | 21154 | 105 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1847 | crab | 120 | 176.9 | 0.26 | 5.6 | 0.002 | 0 | 0.2 | 31 | 4119 | 0 | 0 | 0 | 0 | 0 | 3.38 | 0.161 |
| 1847 | standing-gull | 120 | 140.8 | 127.84 | 22.4 | 1.065 | 0 | 1.3 | 15341.2 | 16236 | 42 | 0 | 0 | 0.03 | 0.23 | 1.08 | 0.002 |
| 1847 | penguin | 120 | 473.7 | 26.97 | 8.4 | 0.225 | 0 | 34.6 | 3169.5 | 418 | 0 | 69.6 | 0 | 0 | 0 | 0 | 0 |
| 1847 | seal | 120 | 355.3 | 84.12 | 11.2 | 0.998 | 4 | 7.7 | 10356.3 | 1315 | 0 | 0 | 0 | 0.66 | 1.79 | 4.42 | 0.088 |
| 1847 | whale | 120 | 90.8 | 4.58 | 6 | 0.038 | 0 | 5.3 | 316.7 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1847 | tortoise | 120 | 9.7 | 0.11 | 0.3 | 0.001 | 0 | 0.1 | 13 | 34 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1847 | oystercatcher | 120 | 346.6 | 41.79 | 22.4 | 0.348 | 0 | 19.2 | 5004.6 | 286 | 0 | 0 | 0 | 0.05 | 0.25 | 2.48 | 0.038 |
| 1 | gull-flock | 60 | 28057.7 | 7 | 28 | 0.117 | 0 | 1.6 | 1.7 | 15 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1 | cormorant-flock | 60 | 396180.1 | 19.3 | 30.8 | 0.322 | 0 | 1.4 | 1.6 | 4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1 | dolphin | 60 | 0 | 0 | 15.4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1 | butterfly | 60 | 2490.2 | 26.11 | 7 | 0.435 | 0 | 1.2 | 1721.5 | 10665 | 54 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1 | crab | 60 | 175.5 | 0.26 | 5.6 | 0.004 | 0 | 0 | 15.3 | 2062 | 0 | 0 | 0 | 0 | 0 | 2.64 | 0.328 |
| 1 | standing-gull | 60 | 190.3 | 66.16 | 22.4 | 1.103 | 0 | 1.7 | 3969.3 | 9215 | 56 | 0 | 0 | 0.02 | 0.17 | 0 | 0 |
| 1 | penguin | 60 | 638.5 | 22.51 | 8.4 | 0.375 | 0 | 23.4 | 2469.9 | 533 | 0 | 23.9 | 0 | 0 | 0 | 0 | 0 |
| 1 | seal | 60 | 442.9 | 40.61 | 11.2 | 1 | 8 | 8.2 | 2568 | 2931 | 0 | 0 | 0 | 0 | 0 | 2.06 | 0.02 |
| 1 | whale | 60 | 129.4 | 2.23 | 6 | 0.037 | 0 | 1.7 | 80.8 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1 | tortoise | 60 | 11.1 | 0.06 | 0.3 | 0.001 | 0 | 0 | 0.2 | 34 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1 | oystercatcher | 60 | 259.9 | 7.47 | 22.4 | 0.125 | 0 | 12.6 | 104.6 | 286 | 0 | 0.5 | 0 | 0 | 0 | 2.64 | 0.145 |
| 42 | gull-flock | 60 | 30123.7 | 6.5 | 28 | 0.108 | 0 | 1.6 | 1.6 | 15 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 42 | cormorant-flock | 60 | 434151.2 | 19.47 | 30.8 | 0.324 | 0 | 1.7 | 10 | 4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 42 | dolphin | 60 | 0 | 0 | 15.4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 42 | butterfly | 60 | 2383.9 | 2.64 | 7 | 0.044 | 0 | 1.1 | 4.4 | 10562 | 48 | 0 | 0 | 0 | 0 | 0 | 0 |
| 42 | crab | 60 | 179.4 | 1.67 | 5.6 | 0.028 | 0 | 0.1 | 110.1 | 2056 | 0 | 0 | 0 | 0 | 0 | 0.79 | 0.017 |
| 42 | standing-gull | 60 | 143.7 | 66.04 | 22.4 | 1.101 | 0 | 3.4 | 3962.3 | 10242 | 50 | 0 | 0 | 0.02 | 0.17 | 0 | 0 |
| 42 | penguin | 60 | 245.9 | 37.55 | 8.4 | 1.513 | 5 | 16.9 | 4306.5 | 576 | 0 | 60.2 | 0 | 0.25 | 1.06 | 1.47 | 0.072 |
| 42 | seal | 60 | 317.1 | 40.65 | 11.2 | 1 | 4 | 7.2 | 2567.7 | 2109 | 0 | 0 | 0 | 0.52 | 0.88 | 3.2 | 0.018 |
| 42 | whale | 60 | 95 | 4.65 | 6 | 0.077 | 0 | 5.2 | 158.3 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 42 | tortoise | 60 | 12.7 | 0.06 | 0.3 | 0.001 | 0 | 0.1 | 0.2 | 34 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 42 | oystercatcher | 60 | 288.3 | 7.49 | 22.4 | 0.125 | 0 | 12.3 | 91.2 | 286 | 0 | 0 | 0 | 0.07 | 0.25 | 0.85 | 0.023 |
| 128 | gull-flock | 60 | 27179.3 | 8.06 | 28 | 0.134 | 0 | 2 | 2.1 | 15 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 128 | cormorant-flock | 60 | 400460.7 | 17.24 | 30.8 | 0.287 | 0 | 1.4 | 36 | 3 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 128 | dolphin | 60 | 0 | 0 | 15.4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 128 | butterfly | 60 | 2397.5 | 2.16 | 7 | 0.036 | 0 | 1.1 | 3 | 10562 | 49 | 0 | 0 | 0 | 0 | 0 | 0 |
| 128 | crab | 60 | 184.1 | 1.67 | 5.6 | 0.028 | 0 | 0.2 | 96.8 | 2060 | 0 | 0 | 0 | 0 | 0 | 0.27 | 0.016 |
| 128 | standing-gull | 60 | 239.7 | 67.5 | 22.4 | 1.125 | 0 | 3.3 | 4050.2 | 4582 | 64 | 0 | 0 | 0.02 | 0.17 | 0 | 0 |
| 128 | penguin | 60 | 726.8 | 27.43 | 8.4 | 0.457 | 0 | 29.2 | 2323.1 | 541 | 0 | 15 | 0 | 0.15 | 0.26 | 0.43 | 0 |
| 128 | seal | 60 | 322.7 | 40.65 | 11.2 | 1 | 4 | 6.9 | 2567.9 | 1794 | 0 | 0 | 0 | 0.35 | 0.48 | 2.39 | 0.01 |
| 128 | whale | 60 | 96.6 | 4.58 | 6 | 0.076 | 0 | 5.2 | 158.4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 128 | tortoise | 60 | 12.5 | 0.15 | 0.3 | 0.002 | 0 | 0 | 6.4 | 34 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 128 | oystercatcher | 60 | 316.5 | 7.58 | 22.4 | 0.126 | 0 | 12.4 | 104.1 | 286 | 0 | 0 | 0 | 0.05 | 0.23 | 0.18 | 0.008 |
| 755 | gull-flock | 60 | 31632.9 | 6.8 | 28 | 0.113 | 0 | 1.6 | 1.7 | 15 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 755 | cormorant-flock | 60 | 415101 | 18.26 | 30.8 | 0.304 | 0 | 1.5 | 1.8 | 4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 755 | dolphin | 60 | 0 | 0 | 15.4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 755 | butterfly | 60 | 2487.8 | 24.13 | 7 | 0.402 | 0 | 1.2 | 1603.3 | 10717 | 54 | 0 | 0 | 0 | 0 | 0 | 0 |
| 755 | crab | 60 | 184.6 | 0.26 | 5.6 | 0.004 | 0 | 0.1 | 15.4 | 2058 | 0 | 0 | 0 | 0 | 0 | 2.55 | 0.099 |
| 755 | standing-gull | 60 | 228 | 65.96 | 22.4 | 1.099 | 0 | 3.8 | 3957.8 | 10461 | 54 | 0 | 0 | 0.02 | 0.18 | 1.12 | 0.032 |
| 755 | penguin | 60 | 912 | 17.8 | 8.4 | 0.909 | 7 | 71.6 | 1066.3 | 551 | 0 | 26.2 | 0 | 0.47 | 0.4 | 2.2 | 0.002 |
| 755 | seal | 60 | 317.7 | 40.73 | 11.2 | 1.004 | 4 | 7.2 | 2567.7 | 1257 | 0 | 0 | 0 | 0.47 | 0.69 | 0 | 0 |
| 755 | whale | 60 | 125.8 | 4.64 | 6 | 0.077 | 0 | 4.8 | 158.5 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 755 | tortoise | 60 | 11 | 0.06 | 0.3 | 0.001 | 0 | 0 | 0.2 | 34 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 755 | oystercatcher | 60 | 243 | 7.46 | 22.4 | 0.124 | 0 | 12.7 | 104.7 | 286 | 0 | 0 | 0 | 0.03 | 0.24 | 0.42 | 0.077 |
| 889 | gull-flock | 60 | 31737.1 | 7.76 | 28 | 0.129 | 0 | 1.8 | 1.9 | 15 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 889 | cormorant-flock | 60 | 415970.7 | 18.83 | 30.8 | 0.314 | 0 | 1.3 | 34.2 | 3 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 889 | dolphin | 60 | 0 | 0 | 15.4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 889 | butterfly | 60 | 2401.3 | 2.16 | 7 | 0.036 | 0 | 1.1 | 4 | 10621 | 52 | 0 | 0 | 0 | 0 | 0 | 0 |
| 889 | crab | 60 | 182.9 | 0.26 | 5.6 | 0.004 | 0 | 0.1 | 15.3 | 2061 | 0 | 0 | 0 | 0 | 0 | 2.4 | 0.139 |
| 889 | standing-gull | 60 | 191.3 | 64.85 | 22.4 | 1.081 | 0 | 1.9 | 3891 | 9774 | 52 | 0 | 0 | 0.17 | 0.25 | 0.53 | 0 |
| 889 | penguin | 60 | 829.4 | 13.69 | 8.4 | 0.228 | 0 | 10.2 | 1490 | 258 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 889 | seal | 60 | 354.2 | 40.79 | 11.2 | 1 | 5 | 6.9 | 2568.8 | 538 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 889 | whale | 60 | 122.1 | 4.59 | 6 | 0.077 | 0 | 4.8 | 158.4 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 889 | tortoise | 60 | 14.8 | 0.11 | 0.3 | 0.002 | 0 | 0 | 6.5 | 34 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 889 | oystercatcher | 60 | 247.4 | 0.93 | 22.4 | 0.016 | 0 | 11.9 | 14.3 | 286 | 0 | 0 | 0 | 0 | 0 | 2.52 | 0.029 |
| 2026 | gull-flock | 60 | 30296.5 | 7.3 | 28 | 0.122 | 0 | 1.8 | 1.9 | 15 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 2026 | cormorant-flock | 60 | 390870.1 | 16.96 | 30.8 | 0.283 | 0 | 1.3 | 29.7 | 4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 2026 | dolphin | 60 | 0 | 0 | 15.4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 2026 | butterfly | 60 | 2375.6 | 1.84 | 7 | 0.031 | 0 | 1.1 | 2.5 | 10562 | 48 | 0 | 0 | 0 | 0 | 0 | 0 |
| 2026 | crab | 60 | 180.2 | 1.77 | 5.6 | 0.03 | 0 | 0.1 | 96.5 | 2062 | 0 | 0 | 0 | 0 | 0 | 0.53 | 0.019 |
| 2026 | standing-gull | 60 | 180.3 | 64.62 | 22.4 | 1.077 | 0 | 1.8 | 3877.2 | 10767 | 46 | 0 | 0 | 0.02 | 0.18 | 0 | 0 |
| 2026 | penguin | 60 | 931.3 | 13.8 | 8.4 | 0.23 | 0 | 71.2 | 800.5 | 420 | 0 | 43.8 | 0 | 0 | 0 | 0 | 0 |
| 2026 | seal | 60 | 492.3 | 40.87 | 11.2 | 1.001 | 7 | 9.2 | 2568.2 | 1304 | 0 | 0 | 0 | 0.03 | 0.43 | 1.27 | 0.017 |
| 2026 | whale | 60 | 107.7 | 2.22 | 6 | 0.037 | 0 | 1.7 | 80.8 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 2026 | tortoise | 60 | 14.9 | 0.07 | 0.3 | 0.001 | 0 | 0 | 0.2 | 34 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 2026 | oystercatcher | 60 | 296.3 | 7.46 | 22.4 | 0.124 | 0 | 12.3 | 110.6 | 286 | 0 | 0 | 0 | 0 | 0 | 0.89 | 0.068 |

### Gait: travel against stride

| seed | class | hz | travelled | glideShare | stride | strideOverBody |
|---|---|---|---|---|---|---|
| 1847 | penguin | 60 | 158.6 | 0.026 | 0.176 | 0.25 |
| 1847 | seal | 60 | 24.1 | 0.008 | 0.941 | 0.37 |
| 1847 | tortoise | 60 | 9.8 | 0.001 | 0.114 | 0.27 |
| 1847 | oystercatcher | 60 | 203.3 | 0.002 | 0.251 | 0.56 |
| 1847 | penguin | 30 | 197.6 | 0.036 | 0.164 | 0.24 |
| 1847 | seal | 30 | 25.6 | 0 | 0.943 | 0.37 |
| 1847 | tortoise | 30 | 12.2 | 0 | 0.114 | 0.27 |
| 1847 | oystercatcher | 30 | 151.3 | 0.001 | 0.251 | 0.56 |
| 1847 | penguin | 120 | 136.8 | 0.031 | 0.167 | 0.24 |
| 1847 | seal | 120 | 25.6 | 0.007 | 0.939 | 0.37 |
| 1847 | tortoise | 120 | 9.5 | 0.001 | 0.114 | 0.27 |
| 1847 | oystercatcher | 120 | 211.2 | 0.002 | 0.251 | 0.56 |
| 1 | penguin | 60 | 149 | 0.034 | 0.117 | 0.17 |
| 1 | seal | 60 | 43.2 | 0.008 | 0.945 | 0.33 |
| 1 | tortoise | 60 | 10.9 | 0 | 0.114 | 0.27 |
| 1 | oystercatcher | 60 | 179.5 | 0.001 | 0.251 | 0.56 |
| 42 | penguin | 60 | 114.7 | 0.029 | 0.166 | 0.22 |
| 42 | seal | 60 | 16 | 0.011 | 0.959 | 0.38 |
| 42 | tortoise | 60 | 12.6 | 0.001 | 0.114 | 0.27 |
| 42 | oystercatcher | 60 | 213.1 | 0.001 | 0.251 | 0.56 |
| 128 | penguin | 60 | 155.3 | 0.012 | 0.179 | 0.24 |
| 128 | seal | 60 | 15.6 | 0.012 | 0.961 | 0.41 |
| 128 | tortoise | 60 | 11.6 | 0.001 | 0.114 | 0.27 |
| 128 | oystercatcher | 60 | 233.1 | 0.001 | 0.251 | 0.56 |
| 755 | penguin | 60 | 235.2 | 0.057 | 0.149 | 0.22 |
| 755 | seal | 60 | 18.8 | 0.01 | 0.951 | 0.37 |
| 755 | tortoise | 60 | 10.8 | 0.001 | 0.114 | 0.27 |
| 755 | oystercatcher | 60 | 180.4 | 0.001 | 0.251 | 0.56 |
| 889 | penguin | 60 | 211.2 | 0.02 | 0.181 | 0.26 |
| 889 | seal | 60 | 29.7 | 0.008 | 0.941 | 0.35 |
| 889 | tortoise | 60 | 14.6 | 0.001 | 0.114 | 0.27 |
| 889 | oystercatcher | 60 | 246.2 | 0.001 | 0.251 | 0.56 |
| 2026 | penguin | 60 | 295.5 | 0.077 | 0.151 | 0.22 |
| 2026 | seal | 60 | 49.4 | 0.015 | 0.94 | 0.37 |
| 2026 | tortoise | 60 | 14.5 | 0.001 | 0.114 | 0.27 |
| 2026 | oystercatcher | 60 | 226.6 | 0.002 | 0.251 | 0.56 |

### Camera traces

| seed | trace | hz | accelP95 | accelP99 | accelMax | jerkP99 | jerkMax | angAccelP99 | angAccelMax | linearHitches | angularHitches | worstDv | worstDvAt | worstDw | catWobbleP99 | insideSolid | underGround |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1847 | walk-beach | 60 | 3.4 | 4.2 | 4.3 | 50 | 89 | 107 | 109 | 0 | 0 | 0.07 | 2.1 | 1.8 | 4.4 | 0 | 0 |
| 1847 | run-beach | 60 | 4.8 | 6.6 | 10.5 | 117 | 285 | 93 | 100 | 0 | 0 | 0.17 | 1.63 | 1.7 | 1.7 | 0 | 0 |
| 1847 | reverse | 60 | 5.7 | 7.1 | 7.2 | 23 | 23 | 138 | 139 | 0 | 0 | 0.12 | 2.93 | 2.3 | 0.4 | 0 | 0 |
| 1847 | strafe-turn | 60 | 6.9 | 7.4 | 7.4 | 30 | 32 | 191 | 192 | 0 | 0 | 0.12 | 2.37 | 3.2 | 0.4 | 0 | 0 |
| 1847 | stop-start | 60 | 6.4 | 6.8 | 6.9 | 78 | 136 | 196 | 223 | 0 | 0 | 0.12 | 6.32 | 3.7 | 3 | 0 | 0 |
| 1847 | hop | 60 | 10.1 | 10.4 | 10.5 | 132 | 134 | 143 | 148 | 0 | 0 | 0.18 | 5.18 | 2.5 | 0.5 | 0 | 0 |
| 1847 | uphill-run | 60 | 9.6 | 38.7 | 51.4 | 627 | 1594 | 184 | 1001 | 0 | 0 | 0.86 | 2.48 | 16.7 | 0.9 | 0 | 0 |
| 1847 | downhill-run | 60 | 7 | 37.1 | 74.6 | 572 | 1299 | 501 | 2312 | 3 | 2 | 1.24 | 0.23 | 38.5 | 0.5 | 0 | 0 |
| 1847 | into-water | 60 | 1.6 | 3.7 | 5.7 | 18 | 48 | 84 | 109 | 0 | 0 | 0.1 | 0.03 | 1.8 | 0.2 | 0 | 0 |
| 1847 | swim-turn | 60 | 2.1 | 2.3 | 2.4 | 8 | 9 | 60 | 60 | 0 | 0 | 0.04 | 0.42 | 1 | 0.1 | 0 | 0 |
| 1847 | orbit-fast | 60 | 72 | 87.8 | 92.8 | 995 | 1621 | 1449 | 1524 | 0 | 0 | 1.55 | 3.43 | 25.4 | 0 | 0 | 0 |
| 1847 | orbit-while-running | 60 | 10.7 | 15 | 16.3 | 206 | 307 | 292 | 302 | 0 | 0 | 0.27 | 5.07 | 5 | 13 | 0 | 0 |
| 1847 | zoom | 60 | 15.2 | 27.3 | 44.2 | 843 | 1591 | 193 | 196 | 0 | 0 | 0.74 | 3.18 | 3.3 | 4.4 | 0 | 0 |
| 1847 | idle-sit | 60 | 0 | 0.2 | 0.5 | 1 | 2 | 0 | 0 | 0 | 0 | 0.01 | 0.03 | 0 | 0 | 0 | 0 |
| 1847 | past-trunks | 60 | 28.1 | 44.3 | 94.8 | 943 | 1256 | 1219 | 3519 | 6 | 3 | 1.58 | 4.55 | 58.6 | 38.6 | 0 | 0 |
| 1847 | weave-trunks | 60 | 9.8 | 32.7 | 43.4 | 403 | 1152 | 272 | 503 | 0 | 0 | 0.72 | 5.65 | 8.4 | 1.1 | 0 | 0 |
| 1847 | at-boulder | 60 | 9.2 | 28.8 | 38.7 | 122 | 153 | 172 | 188 | 0 | 0 | 0.64 | 0.03 | 3.1 | 2.6 | 0 | 0 |
| 1847 | round-boulder | 60 | 3.6 | 5.1 | 5.7 | 55 | 99 | 159 | 171 | 0 | 0 | 0.09 | 11.35 | 2.9 | 2.6 | 0 | 0 |
| 1847 | round-lighthouse | 60 | 2.4 | 2.8 | 3.1 | 23 | 58 | 68 | 76 | 0 | 0 | 0.05 | 0.18 | 1.3 | 0.4 | 0 | 0 |
| 1847 | round-beacon | 60 | 1.9 | 8.8 | 13.6 | 96 | 813 | 502 | 881 | 0 | 0 | 0.23 | 11.98 | 14.7 | 0.9 | 0 | 0 |
| 1847 | round-milkwood | 60 | 1.5 | 5.1 | 7 | 12 | 20 | 80 | 89 | 0 | 0 | 0.12 | 0.03 | 1.5 | 0.3 | 0 | 0 |
| 1847 | round-wreck | 60 | 1.5 | 8.4 | 12.8 | 31 | 42 | 80 | 89 | 0 | 0 | 0.21 | 0.03 | 1.5 | 0.2 | 0 | 0 |
| 1847 | round-boat | 60 | 1.5 | 2.9 | 3.1 | 11 | 14 | 80 | 89 | 0 | 0 | 0.05 | 0.3 | 1.5 | 0.3 | 0 | 0 |
| 1847 | round-pool | 60 | 5.2 | 23.2 | 43.5 | 366 | 1154 | 313 | 482 | 0 | 0 | 0.73 | 10.43 | 8 | 1.4 | 0 | 0 |
| 1847 | through-penguins | 60 | 22.1 | 39.2 | 53.1 | 1062 | 1620 | 701 | 1379 | 0 | 0 | 0.88 | 8.37 | 23 | 23.9 | 0 | 0 |
| 1847 | walk-beach | 30 | 4.5 | 6.1 | 6.3 | 41 | 42 | 196 | 200 | 0 | 0 | 0.21 | 5.6 | 6.7 | 1.9 | 0 | 0 |
| 1847 | run-beach | 30 | 4.8 | 6.6 | 7.3 | 30 | 206 | 142 | 143 | 0 | 0 | 0.24 | 1.6 | 4.8 | 22.2 | 0 | 0 |
| 1847 | reverse | 30 | 4.7 | 5.9 | 6 | 32 | 40 | 138 | 140 | 0 | 0 | 0.2 | 2.87 | 4.7 | 0.9 | 0 | 0 |
| 1847 | strafe-turn | 30 | 5.5 | 5.8 | 5.8 | 22 | 24 | 193 | 194 | 0 | 0 | 0.19 | 2.33 | 6.5 | 0.9 | 0 | 0 |
| 1847 | stop-start | 30 | 6.2 | 6.6 | 6.8 | 62 | 67 | 204 | 218 | 0 | 0 | 0.23 | 6.3 | 7.3 | 6.4 | 0 | 0 |
| 1847 | hop | 30 | 9.1 | 10.3 | 10.3 | 92 | 103 | 182 | 190 | 0 | 0 | 0.34 | 3.27 | 6.3 | 1.6 | 0 | 0 |
| 1847 | uphill-run | 30 | 14.6 | 38.9 | 42.4 | 612 | 659 | 140 | 373 | 0 | 0 | 1.41 | 2.43 | 12.4 | 1.5 | 0 | 0 |
| 1847 | downhill-run | 30 | 6.2 | 26.9 | 50.9 | 395 | 1061 | 135 | 1248 | 0 | 0 | 1.7 | 0.3 | 41.6 | 0 | 0 | 0 |
| 1847 | into-water | 30 | 1.4 | 3 | 3.3 | 13 | 18 | 82 | 107 | 0 | 0 | 0.11 | 2.23 | 3.6 | 0.5 | 0 | 0 |
| 1847 | swim-turn | 30 | 1.7 | 1.8 | 1.9 | 7 | 7 | 61 | 61 | 0 | 0 | 0.06 | 9.37 | 2 | 0.3 | 0 | 0 |
| 1847 | orbit-fast | 30 | 57.2 | 68.8 | 72.5 | 768 | 852 | 1432 | 1522 | 0 | 0 | 2.42 | 3.43 | 50.7 | 0 | 0 | 0 |
| 1847 | orbit-while-running | 30 | 9.2 | 13.3 | 14.4 | 131 | 151 | 284 | 301 | 0 | 0 | 0.48 | 5.07 | 10 | 23.1 | 0 | 0 |
| 1847 | zoom | 30 | 13.9 | 21.7 | 29.7 | 453 | 650 | 198 | 201 | 0 | 0 | 0.99 | 3.2 | 6.7 | 12 | 0 | 0 |
| 1847 | idle-sit | 30 | 0 | 0.2 | 0.5 | 1 | 2 | 0 | 0 | 0 | 0 | 0.02 | 0.07 | 0 | 0 | 0 | 0 |
| 1847 | past-trunks | 30 | 22.1 | 32.1 | 36.6 | 485 | 520 | 565 | 1258 | 0 | 0 | 1.22 | 3.33 | 41.9 | 63 | 0 | 0 |
| 1847 | weave-trunks | 30 | 9.4 | 23 | 35.5 | 330 | 545 | 216 | 279 | 0 | 0 | 1.18 | 5.6 | 9.3 | 2.4 | 0 | 0 |
| 1847 | at-boulder | 30 | 7.7 | 27.2 | 34.7 | 99 | 117 | 192 | 205 | 0 | 0 | 1.16 | 0.07 | 6.8 | 1.7 | 0 | 0 |
| 1847 | round-boulder | 30 | 1.6 | 2.5 | 3.3 | 19 | 48 | 102 | 111 | 0 | 0 | 0.11 | 11.27 | 3.7 | 2.4 | 0 | 0 |
| 1847 | round-lighthouse | 30 | 1.9 | 2.9 | 3 | 23 | 30 | 73 | 83 | 0 | 0 | 0.1 | 0.2 | 2.8 | 1.3 | 0 | 0 |
| 1847 | round-beacon | 30 | 3 | 8.4 | 17.6 | 88 | 408 | 540 | 1106 | 0 | 0 | 0.59 | 0.27 | 36.9 | 2 | 0 | 0 |
| 1847 | round-milkwood | 30 | 1.2 | 5 | 6.6 | 13 | 17 | 84 | 90 | 0 | 0 | 0.22 | 0.07 | 3 | 0.6 | 0 | 0 |
| 1847 | round-wreck | 30 | 1.2 | 7.8 | 11.4 | 29 | 39 | 84 | 90 | 0 | 0 | 0.38 | 0.07 | 3 | 0.5 | 0 | 0 |
| 1847 | round-boat | 30 | 1.2 | 2.5 | 2.6 | 8 | 12 | 84 | 90 | 0 | 0 | 0.09 | 0.23 | 3 | 0.6 | 0 | 0 |
| 1847 | round-pool | 30 | 4.7 | 18.2 | 35.3 | 298 | 544 | 196 | 356 | 0 | 0 | 1.18 | 10.23 | 11.9 | 1.3 | 0 | 0 |
| 1847 | through-penguins | 30 | 29.3 | 52.8 | 109.5 | 1525 | 2423 | 2565 | 4657 | 2 | 4 | 3.65 | 5.63 | 155.2 | 51.3 | 0 | 0 |
| 1847 | walk-beach | 120 | 4.5 | 13.2 | 17 | 98 | 211 | 173 | 176 | 0 | 0 | 0.14 | 0.02 | 1.5 | 0.5 | 0 | 0 |
| 1847 | run-beach | 120 | 6.5 | 12.1 | 13.7 | 185 | 439 | 90 | 105 | 0 | 0 | 0.11 | 1.82 | 0.9 | 6.9 | 0 | 0 |
| 1847 | reverse | 120 | 3.7 | 4.9 | 4.9 | 19 | 22 | 136 | 137 | 0 | 0 | 0.04 | 2.94 | 1.1 | 0.3 | 0 | 0 |
| 1847 | strafe-turn | 120 | 3.8 | 4 | 4 | 15 | 16 | 188 | 190 | 0 | 0 | 0.03 | 0.38 | 1.6 | 0.3 | 0 | 0 |
| 1847 | stop-start | 120 | 6.2 | 6.6 | 6.7 | 80 | 374 | 183 | 216 | 0 | 0 | 0.06 | 6.32 | 1.8 | 2.1 | 0 | 0 |
| 1847 | hop | 120 | 10 | 10.4 | 10.7 | 137 | 219 | 171 | 176 | 0 | 0 | 0.09 | 7.16 | 1.5 | 0.5 | 0 | 0 |
| 1847 | uphill-run | 120 | 11.6 | 32.7 | 42.9 | 655 | 1914 | 86 | 175 | 0 | 0 | 0.36 | 12.52 | 1.5 | 0.2 | 0 | 0 |
| 1847 | downhill-run | 120 | 6.1 | 20.7 | 36.6 | 238 | 1287 | 0 | 0 | 0 | 0 | 0.3 | 9.72 | 0 | 0 | 0 | 0 |
| 1847 | into-water | 120 | 0.8 | 2.3 | 2.6 | 9 | 22 | 7 | 17 | 0 | 0 | 0.02 | 0.17 | 0.1 | 0 | 0 | 0 |
| 1847 | swim-turn | 120 | 1.3 | 1.4 | 1.6 | 5 | 5 | 59 | 60 | 0 | 0 | 0.01 | 0.02 | 0.5 | 0.1 | 0 | 0 |
| 1847 | orbit-fast | 120 | 45.7 | 54.5 | 57.9 | 466 | 1291 | 1444 | 1533 | 0 | 0 | 0.48 | 3.43 | 12.8 | 0 | 0 | 0 |
| 1847 | orbit-while-running | 120 | 8.9 | 12.7 | 15.2 | 202 | 332 | 295 | 303 | 0 | 0 | 0.13 | 1.65 | 2.5 | 3.4 | 0 | 0 |
| 1847 | zoom | 120 | 12.5 | 23.3 | 40.3 | 1352 | 2648 | 183 | 187 | 0 | 0 | 0.34 | 3.17 | 1.6 | 0.8 | 0 | 0 |
| 1847 | idle-sit | 120 | 0 | 0.2 | 0.6 | 1 | 2 | 0 | 0 | 0 | 0 | 0 | 0.02 | 0 | 0 | 0 | 0 |
| 1847 | past-trunks | 120 | 20.8 | 29.5 | 43.6 | 900 | 3184 | 928 | 2200 | 0 | 2 | 0.36 | 0.28 | 18.3 | 47.8 | 0 | 0 |
| 1847 | weave-trunks | 120 | 7.8 | 24.2 | 30.1 | 275 | 1061 | 272 | 360 | 0 | 0 | 0.25 | 5.68 | 3 | 0.8 | 0 | 0 |
| 1847 | at-boulder | 120 | 8.5 | 29.7 | 40.7 | 127 | 237 | 173 | 180 | 0 | 0 | 0.34 | 0.02 | 1.5 | 3 | 0 | 0 |
| 1847 | round-boulder | 120 | 3.1 | 4.1 | 4.8 | 76 | 129 | 189 | 204 | 0 | 0 | 0.04 | 9.14 | 1.7 | 5.6 | 0 | 0 |
| 1847 | round-lighthouse | 120 | 1.8 | 2.5 | 3.1 | 31 | 169 | 73 | 82 | 0 | 0 | 0.03 | 1.87 | 0.7 | 0.3 | 0 | 0 |
| 1847 | round-beacon | 120 | 2.5 | 12.5 | 42 | 322 | 2375 | 505 | 2235 | 0 | 1 | 0.35 | 0.29 | 18.6 | 0.6 | 0 | 0 |
| 1847 | round-milkwood | 120 | 1.4 | 5.1 | 7.7 | 16 | 29 | 81 | 88 | 0 | 0 | 0.06 | 0.02 | 0.7 | 0.3 | 0 | 0 |
| 1847 | round-wreck | 120 | 0.9 | 8.9 | 13.5 | 34 | 43 | 81 | 88 | 0 | 0 | 0.11 | 0.02 | 0.7 | 0.2 | 0 | 0 |
| 1847 | round-boat | 120 | 0.9 | 2.1 | 2.2 | 5 | 13 | 81 | 88 | 0 | 0 | 0.02 | 0.21 | 0.7 | 0.2 | 0 | 0 |
| 1847 | round-pool | 120 | 4.3 | 17.5 | 280.3 | 257 | 32246 | 150 | 18814 | 2 | 2 | 2.34 | 10.6 | 156.8 | 0.3 | 0 | 0 |
| 1847 | through-penguins | 120 | 30.9 | 83.8 | 18728.1 | 2896 | 2247238 | 2919 | 308461 | 22 | 23 | 156.07 | 7.74 | 2570.5 | 24.8 | 0 | 0 |
| 1 | walk-beach | 60 | 3.1 | 4.2 | 4.4 | 22 | 25 | 107 | 110 | 0 | 0 | 0.07 | 2.1 | 1.8 | 0.3 | 0 | 0 |
| 1 | run-beach | 60 | 4.2 | 6.5 | 6.6 | 27 | 32 | 6 | 15 | 0 | 0 | 0.11 | 0.32 | 0.2 | 0.1 | 0 | 0 |
| 1 | reverse | 60 | 5.7 | 7.1 | 7.2 | 23 | 23 | 138 | 139 | 0 | 0 | 0.12 | 2.93 | 2.3 | 0.4 | 0 | 0 |
| 1 | strafe-turn | 60 | 6.8 | 7.4 | 7.4 | 56 | 123 | 191 | 192 | 0 | 0 | 0.12 | 2.37 | 3.2 | 1.2 | 0 | 0 |
| 1 | stop-start | 60 | 6.2 | 6.5 | 6.6 | 46 | 56 | 11 | 16 | 0 | 0 | 0.11 | 2.32 | 0.3 | 0.1 | 0 | 0 |
| 1 | hop | 60 | 9.8 | 10.3 | 10.3 | 117 | 134 | 100 | 103 | 0 | 0 | 0.17 | 7.2 | 1.7 | 0.3 | 0 | 0 |
| 1 | uphill-run | 60 | 11.6 | 39.1 | 51.8 | 562 | 1361 | 379 | 845 | 0 | 0 | 0.86 | 4.23 | 14.1 | 23.2 | 0 | 0 |
| 1 | downhill-run | 60 | 19.1 | 36.8 | 51.6 | 626 | 1364 | 512 | 1304 | 0 | 0 | 0.86 | 1.43 | 21.7 | 5.2 | 0 | 0 |
| 1 | into-water | 60 | 1.9 | 3.5 | 4.3 | 16 | 21 | 84 | 109 | 0 | 0 | 0.07 | 2.1 | 1.8 | 0.2 | 0 | 0 |
| 1 | swim-turn | 60 | 2.1 | 2.3 | 2.4 | 9 | 9 | 60 | 60 | 0 | 0 | 0.04 | 0.4 | 1 | 0.1 | 0 | 0 |
| 1 | orbit-fast | 60 | 72 | 87.9 | 92.8 | 714 | 1622 | 1449 | 1524 | 0 | 0 | 1.55 | 3.43 | 25.4 | 0 | 0 | 0 |
| 1 | orbit-while-running | 60 | 8.8 | 16.3 | 17.6 | 165 | 299 | 292 | 302 | 0 | 0 | 0.29 | 5.07 | 5 | 0.7 | 0 | 0 |
| 1 | zoom | 60 | 15.2 | 27.3 | 44.2 | 842 | 1591 | 0 | 0 | 0 | 0 | 0.74 | 3.18 | 0 | 0 | 0 | 0 |
| 1 | idle-sit | 60 | 0 | 0.3 | 0.7 | 1 | 2 | 0 | 0 | 0 | 0 | 0.01 | 0.03 | 0 | 0 | 0 | 0 |
| 1 | past-trunks | 60 | 7.2 | 26.8 | 43.1 | 701 | 1128 | 1060 | 2104 | 0 | 1 | 0.72 | 2.77 | 35.1 | 6.5 | 0 | 0 |
| 1 | weave-trunks | 60 | 23.8 | 70.5 | 506.1 | 2977 | 22721 | 2243 | 27626 | 12 | 11 | 8.44 | 5.67 | 460.4 | 5.4 | 0 | 0 |
| 1 | at-boulder | 60 | 8.4 | 26.6 | 35.7 | 112 | 123 | 81 | 112 | 0 | 0 | 0.6 | 0.03 | 1.9 | 1 | 0 | 0 |
| 1 | round-boulder | 60 | 2.8 | 3.9 | 4.8 | 49 | 70 | 107 | 157 | 0 | 0 | 0.08 | 11.98 | 2.6 | 5.3 | 0 | 0 |
| 1 | round-lighthouse | 60 | 1.5 | 2.9 | 3.1 | 11 | 18 | 80 | 89 | 0 | 0 | 0.05 | 0.28 | 1.5 | 0.3 | 0 | 0 |
| 1 | round-beacon | 60 | 4.1 | 9.4 | 13.6 | 45 | 658 | 608 | 794 | 0 | 0 | 0.23 | 0.3 | 13.2 | 0.9 | 0 | 0 |
| 1 | round-milkwood | 60 | 1.7 | 3.6 | 9.8 | 19 | 83 | 92 | 100 | 0 | 0 | 0.16 | 0.03 | 1.7 | 0.3 | 0 | 0 |
| 1 | round-wreck | 60 | 1.8 | 11.5 | 17 | 39 | 52 | 80 | 89 | 0 | 0 | 0.28 | 0.03 | 1.5 | 0.3 | 0 | 0 |
| 1 | round-boat | 60 | 7.8 | 23.1 | 43.5 | 376 | 1154 | 334 | 512 | 0 | 0 | 0.73 | 11.17 | 8.5 | 0.4 | 0 | 0 |
| 1 | round-pool | 60 | 5.2 | 10.1 | 15 | 81 | 165 | 176 | 183 | 0 | 0 | 0.25 | 0.03 | 3.1 | 8.3 | 0 | 0 |
| 1 | through-penguins | 60 | 5.4 | 14.5 | 15.5 | 97 | 232 | 619 | 672 | 0 | 0 | 0.26 | 0.12 | 11.2 | 1.7 | 0 | 0 |
| 42 | walk-beach | 60 | 3.5 | 4.2 | 4.3 | 19 | 22 | 107 | 109 | 0 | 0 | 0.07 | 2.1 | 1.8 | 0.3 | 0 | 0 |
| 42 | run-beach | 60 | 4.2 | 6.5 | 6.6 | 26 | 31 | 5 | 15 | 0 | 0 | 0.11 | 0.32 | 0.2 | 0.1 | 0 | 0 |
| 42 | reverse | 60 | 5.7 | 7.1 | 7.2 | 23 | 23 | 138 | 139 | 0 | 0 | 0.12 | 2.93 | 2.3 | 0.4 | 0 | 0 |
| 42 | strafe-turn | 60 | 7 | 7.4 | 7.4 | 30 | 32 | 191 | 192 | 0 | 0 | 0.12 | 2.37 | 3.2 | 0.4 | 0 | 0 |
| 42 | stop-start | 60 | 6.2 | 6.5 | 6.6 | 46 | 56 | 12 | 17 | 0 | 0 | 0.11 | 2.32 | 0.3 | 0.1 | 0 | 0 |
| 42 | hop | 60 | 9.8 | 10.3 | 10.3 | 117 | 134 | 100 | 103 | 0 | 0 | 0.17 | 7.2 | 1.7 | 0.3 | 0 | 0 |
| 42 | uphill-run | 60 | 19.8 | 40.7 | 53 | 571 | 1364 | 205 | 625 | 0 | 0 | 0.88 | 5.88 | 10.4 | 2.1 | 0 | 0 |
| 42 | downhill-run | 60 | 11.2 | 38.2 | 51.6 | 475 | 1364 | 424 | 474 | 0 | 0 | 0.86 | 1.32 | 7.9 | 1.5 | 0 | 0 |
| 42 | into-water | 60 | 1.9 | 3.5 | 4.3 | 16 | 21 | 84 | 109 | 0 | 0 | 0.07 | 2.1 | 1.8 | 0.2 | 0 | 0 |
| 42 | swim-turn | 60 | 2.1 | 2.3 | 2.4 | 9 | 9 | 60 | 60 | 0 | 0 | 0.04 | 0.4 | 1 | 0.1 | 0 | 0 |
| 42 | orbit-fast | 60 | 72 | 87.9 | 92.8 | 714 | 1622 | 1449 | 1524 | 0 | 0 | 1.55 | 3.43 | 25.4 | 0 | 0 | 0 |
| 42 | orbit-while-running | 60 | 8.8 | 16.3 | 17.6 | 165 | 299 | 292 | 302 | 0 | 0 | 0.29 | 5.07 | 5 | 0.7 | 0 | 0 |
| 42 | zoom | 60 | 15.2 | 27.3 | 44.2 | 842 | 1591 | 0 | 0 | 0 | 0 | 0.74 | 3.18 | 0 | 0 | 0 | 0 |
| 42 | idle-sit | 60 | 0 | 0.3 | 0.7 | 1 | 2 | 0 | 0 | 0 | 0 | 0.01 | 0.03 | 0 | 0 | 0 | 0 |
| 42 | past-trunks | 60 | 23.4 | 38.8 | 46 | 818 | 1259 | 696 | 987 | 0 | 0 | 0.77 | 3.4 | 16.4 | 21.7 | 0 | 0 |
| 42 | weave-trunks | 60 | 9.1 | 37.8 | 45 | 394 | 1242 | 739 | 2151 | 0 | 3 | 0.75 | 13.82 | 35.9 | 2.7 | 0 | 0 |
| 42 | at-boulder | 60 | 9.2 | 27.4 | 36.8 | 119 | 192 | 232 | 289 | 0 | 0 | 0.61 | 0.03 | 4.8 | 2.9 | 0 | 0 |
| 42 | round-boulder | 60 | 3.2 | 4.8 | 5.9 | 71 | 125 | 139 | 153 | 0 | 0 | 0.1 | 11.37 | 2.6 | 2.4 | 0 | 0 |
| 42 | round-lighthouse | 60 | 4.2 | 5.7 | 7.3 | 77 | 158 | 164 | 188 | 0 | 0 | 0.12 | 9.22 | 3.1 | 2.7 | 0 | 0 |
| 42 | round-beacon | 60 | 2.9 | 6.7 | 8.3 | 37 | 138 | 233 | 303 | 0 | 0 | 0.14 | 0.48 | 5 | 0.8 | 0 | 0 |
| 42 | round-milkwood | 60 | 13.6 | 5605.4 | 7215.8 | 273808 | 432124 | 134414 | 161090 | 20 | 11 | 120.26 | 3.62 | 2684.8 | 1.1 | 0 | 0 |
| 42 | round-wreck | 60 | 9.8 | 18.5 | 43.8 | 293 | 1151 | 90 | 251 | 0 | 0 | 0.73 | 0.62 | 4.2 | 0.3 | 0 | 0 |
| 42 | round-boat | 60 | 1.5 | 3.2 | 3.4 | 9 | 11 | 80 | 89 | 0 | 0 | 0.06 | 0.27 | 1.5 | 0.3 | 0 | 0 |
| 42 | round-pool | 60 | 1.6 | 8.6 | 12.6 | 28 | 39 | 80 | 89 | 0 | 0 | 0.21 | 0.03 | 1.5 | 0.3 | 0 | 0 |
| 42 | through-penguins | 60 | 8.5 | 10.4 | 11 | 227 | 361 | 286 | 305 | 0 | 0 | 0.18 | 1.15 | 5.1 | 37.2 | 0 | 0 |
| 128 | walk-beach | 60 | 3.3 | 4.2 | 4.3 | 18 | 21 | 107 | 109 | 0 | 0 | 0.07 | 2.1 | 1.8 | 0.3 | 0 | 0 |
| 128 | run-beach | 60 | 4.2 | 6.5 | 6.6 | 26 | 31 | 8 | 14 | 0 | 0 | 0.11 | 0.32 | 0.2 | 0.2 | 0 | 0 |
| 128 | reverse | 60 | 5.7 | 7.1 | 7.2 | 23 | 23 | 138 | 139 | 0 | 0 | 0.12 | 2.93 | 2.3 | 0.4 | 0 | 0 |
| 128 | strafe-turn | 60 | 7 | 7.4 | 7.4 | 30 | 32 | 191 | 192 | 0 | 0 | 0.12 | 2.37 | 3.2 | 0.4 | 0 | 0 |
| 128 | stop-start | 60 | 6.1 | 6.5 | 6.6 | 46 | 56 | 12 | 17 | 0 | 0 | 0.11 | 2.32 | 0.3 | 0.1 | 0 | 0 |
| 128 | hop | 60 | 9.8 | 10.3 | 10.3 | 117 | 134 | 100 | 103 | 0 | 0 | 0.17 | 7.2 | 1.7 | 0.3 | 0 | 0 |
| 128 | uphill-run | 60 | 5.5 | 24.8 | 51.6 | 390 | 1364 | 0 | 282 | 0 | 0 | 0.86 | 10.53 | 4.7 | 0 | 0 | 0 |
| 128 | downhill-run | 60 | 6.4 | 24.6 | 51.5 | 391 | 1363 | 31 | 287 | 0 | 0 | 0.86 | 1.83 | 4.8 | 0 | 0 | 0 |
| 128 | into-water | 60 | 1.6 | 3.7 | 5.2 | 21 | 110 | 84 | 109 | 0 | 0 | 0.09 | 0.03 | 1.8 | 0.2 | 0 | 0 |
| 128 | swim-turn | 60 | 2.1 | 2.3 | 2.4 | 9 | 9 | 60 | 60 | 0 | 0 | 0.04 | 0.4 | 1 | 0.1 | 0 | 0 |
| 128 | orbit-fast | 60 | 72 | 87.9 | 92.8 | 714 | 1622 | 1449 | 1524 | 0 | 0 | 1.55 | 3.43 | 25.4 | 0 | 0 | 0 |
| 128 | orbit-while-running | 60 | 8.8 | 16.3 | 17.6 | 165 | 299 | 292 | 302 | 0 | 0 | 0.29 | 5.07 | 5 | 0.7 | 0 | 0 |
| 128 | zoom | 60 | 15.2 | 27.3 | 44.2 | 842 | 1591 | 0 | 0 | 0 | 0 | 0.74 | 3.18 | 0 | 0 | 0 | 0 |
| 128 | idle-sit | 60 | 0 | 0.3 | 0.7 | 1 | 2 | 0 | 0 | 0 | 0 | 0.01 | 0.03 | 0 | 0 | 0 | 0 |
| 128 | past-trunks | 60 | 27.3 | 127.1 | 9629.7 | 13467 | 575794 | 7658 | 167929 | 12 | 15 | 160.49 | 10.32 | 2798.8 | 141 | 108 | 0 |
| 128 | weave-trunks | 60 | 7.3 | 36.7 | 44 | 339 | 1410 | 918 | 2080 | 0 | 2 | 0.73 | 4.18 | 34.7 | 4.8 | 0 | 0 |
| 128 | at-boulder | 60 | 8.3 | 27.9 | 37.4 | 113 | 121 | 92 | 108 | 0 | 0 | 0.62 | 0.03 | 1.8 | 0.8 | 0 | 0 |
| 128 | round-boulder | 60 | 1.1 | 1.7 | 2.6 | 7 | 8 | 42 | 46 | 0 | 0 | 0.04 | 0.03 | 0.8 | 0.1 | 0 | 0 |
| 128 | round-lighthouse | 60 | 4.2 | 6 | 19.8 | 46 | 726 | 188 | 197 | 0 | 0 | 0.33 | 11.95 | 3.3 | 1.3 | 0 | 0 |
| 128 | round-beacon | 60 | 2.9 | 6.8 | 8.3 | 37 | 138 | 233 | 303 | 0 | 0 | 0.14 | 0.48 | 5 | 0.8 | 0 | 0 |
| 128 | round-milkwood | 60 | 2.2 | 3.6 | 8.1 | 49 | 95 | 165 | 516 | 0 | 0 | 0.13 | 0.05 | 8.6 | 0.6 | 0 | 0 |
| 128 | round-wreck | 60 | 11.5 | 28 | 43.6 | 330 | 1154 | 89 | 222 | 0 | 0 | 0.73 | 9.58 | 3.7 | 0.3 | 0 | 0 |
| 128 | round-boat | 60 | 5.5 | 14.7 | 43.7 | 290 | 1153 | 171 | 214 | 0 | 0 | 0.73 | 1.25 | 3.6 | 0.2 | 0 | 0 |
| 128 | round-pool | 60 | 6.8 | 17.1 | 42.3 | 323 | 1153 | 189 | 196 | 0 | 0 | 0.71 | 11.05 | 3.3 | 6.3 | 0 | 0 |
| 128 | through-penguins | 60 | 6.7 | 8.4 | 10.3 | 95 | 190 | 84 | 88 | 0 | 0 | 0.17 | 0.03 | 1.5 | 4.5 | 0 | 0 |
| 755 | walk-beach | 60 | 3.4 | 4.2 | 4.3 | 18 | 22 | 107 | 109 | 0 | 0 | 0.07 | 2.1 | 1.8 | 0.3 | 0 | 0 |
| 755 | run-beach | 60 | 4.4 | 6.5 | 6.6 | 52 | 61 | 10 | 11 | 0 | 0 | 0.11 | 0.32 | 0.2 | 0.2 | 0 | 0 |
| 755 | reverse | 60 | 5.7 | 7.1 | 7.2 | 23 | 23 | 138 | 139 | 0 | 0 | 0.12 | 2.93 | 2.3 | 0.4 | 0 | 0 |
| 755 | strafe-turn | 60 | 7.1 | 7.4 | 7.4 | 61 | 147 | 190 | 192 | 0 | 0 | 0.12 | 2.37 | 3.2 | 3.9 | 0 | 0 |
| 755 | stop-start | 60 | 6.2 | 6.5 | 6.6 | 39 | 49 | 10 | 15 | 0 | 0 | 0.11 | 4.32 | 0.2 | 0.2 | 0 | 0 |
| 755 | hop | 60 | 9.8 | 10.3 | 10.3 | 117 | 134 | 100 | 103 | 0 | 0 | 0.17 | 7.2 | 1.7 | 0.3 | 0 | 0 |
| 755 | uphill-run | 60 | 21.2 | 53.2 | 663.1 | 1351 | 25169 | 651 | 23671 | 8 | 7 | 11.05 | 4.37 | 394.5 | 20.6 | 0 | 0 |
| 755 | downhill-run | 60 | 7.5 | 18.6 | 29.4 | 232 | 663 | 792 | 1184 | 0 | 0 | 0.49 | 1.48 | 19.7 | 26.6 | 0 | 0 |
| 755 | into-water | 60 | 3.1 | 4.9 | 6.3 | 28 | 40 | 119 | 157 | 0 | 0 | 0.1 | 5.17 | 2.6 | 0.4 | 0 | 0 |
| 755 | swim-turn | 60 | 2.1 | 2.3 | 2.4 | 9 | 9 | 60 | 60 | 0 | 0 | 0.04 | 0.4 | 1 | 0.1 | 0 | 0 |
| 755 | orbit-fast | 60 | 72 | 87.8 | 92.8 | 711 | 1622 | 1449 | 1524 | 0 | 0 | 1.55 | 3.43 | 25.4 | 0 | 0 | 0 |
| 755 | orbit-while-running | 60 | 20.3 | 88.8 | 406 | 7830 | 22910 | 1429 | 6638 | 5 | 4 | 6.77 | 2.18 | 110.6 | 30 | 0 | 0 |
| 755 | zoom | 60 | 15.2 | 27.3 | 44.2 | 843 | 1591 | 0 | 0 | 0 | 0 | 0.74 | 3.18 | 0 | 0 | 0 | 0 |
| 755 | idle-sit | 60 | 0 | 0.3 | 0.7 | 1 | 2 | 0 | 0 | 0 | 0 | 0.01 | 0.03 | 0 | 0 | 0 | 0 |
| 755 | past-trunks | 60 | 18.8 | 33.4 | 41.8 | 508 | 1122 | 615 | 744 | 0 | 0 | 0.7 | 8.05 | 12.4 | 32.3 | 0 | 0 |
| 755 | weave-trunks | 60 | 5.8 | 12.5 | 28.5 | 199 | 624 | 511 | 735 | 0 | 0 | 0.47 | 0.83 | 12.2 | 1.2 | 0 | 0 |
| 755 | at-boulder | 60 | 8.2 | 20.9 | 28.1 | 108 | 115 | 72 | 75 | 0 | 0 | 0.47 | 0.03 | 1.2 | 1.3 | 0 | 0 |
| 755 | round-boulder | 60 | 4.9 | 6 | 7.2 | 81 | 116 | 171 | 179 | 0 | 0 | 0.12 | 9.35 | 3 | 10.4 | 0 | 0 |
| 755 | round-lighthouse | 60 | 2.1 | 2.7 | 2.9 | 17 | 20 | 77 | 85 | 0 | 0 | 0.05 | 0.3 | 1.4 | 0.2 | 0 | 0 |
| 755 | round-beacon | 60 | 1.9 | 4.9 | 6.5 | 45 | 126 | 212 | 283 | 0 | 0 | 0.11 | 0.48 | 4.7 | 0.8 | 0 | 0 |
| 755 | round-milkwood | 60 | 9.9 | 179.2 | 1451.8 | 13290 | 87090 | 2305 | 38860 | 12 | 10 | 24.2 | 7.75 | 647.7 | 0.4 | 0 | 0 |
| 755 | round-wreck | 60 | 2.5 | 18.4 | 27.7 | 67 | 88 | 80 | 89 | 0 | 0 | 0.46 | 0.03 | 1.5 | 0.3 | 0 | 0 |
| 755 | round-boat | 60 | 1.5 | 5.1 | 7.1 | 12 | 21 | 80 | 89 | 0 | 0 | 0.12 | 0.03 | 1.5 | 0.3 | 0 | 0 |
| 755 | round-pool | 60 | 2.7 | 3.2 | 3.5 | 56 | 99 | 100 | 109 | 0 | 0 | 0.06 | 6.25 | 1.8 | 9.5 | 0 | 0 |
| 755 | through-penguins | 60 | 4.7 | 8.1 | 15.2 | 193 | 362 | 172 | 182 | 0 | 0 | 0.25 | 2.52 | 3 | 26.6 | 0 | 0 |
| 889 | walk-beach | 60 | 3.4 | 4.2 | 4.3 | 18 | 21 | 107 | 109 | 0 | 0 | 0.07 | 2.1 | 1.8 | 0.3 | 0 | 0 |
| 889 | run-beach | 60 | 4.2 | 6.5 | 6.6 | 27 | 32 | 10 | 10 | 0 | 0 | 0.11 | 0.32 | 0.2 | 0.2 | 0 | 0 |
| 889 | reverse | 60 | 5.7 | 7.1 | 7.2 | 23 | 23 | 138 | 139 | 0 | 0 | 0.12 | 2.93 | 2.3 | 0.4 | 0 | 0 |
| 889 | strafe-turn | 60 | 7 | 7.4 | 7.4 | 30 | 32 | 191 | 192 | 0 | 0 | 0.12 | 2.37 | 3.2 | 0.4 | 0 | 0 |
| 889 | stop-start | 60 | 6.2 | 6.5 | 6.6 | 37 | 39 | 12 | 17 | 0 | 0 | 0.11 | 0.32 | 0.3 | 0.2 | 0 | 0 |
| 889 | hop | 60 | 9.8 | 10.3 | 10.3 | 117 | 134 | 100 | 103 | 0 | 0 | 0.17 | 7.2 | 1.7 | 0.3 | 0 | 0 |
| 889 | uphill-run | 60 | 1.4 | 6.1 | 6.6 | 17 | 32 | 0 | 0 | 0 | 0 | 0.11 | 0.32 | 0 | 0 | 0 | 0 |
| 889 | downhill-run | 60 | 4.1 | 6.9 | 7.4 | 19 | 28 | 30 | 33 | 0 | 0 | 0.12 | 0.03 | 0.5 | 0 | 0 | 0 |
| 889 | into-water | 60 | 1.5 | 3.7 | 5.5 | 18 | 47 | 84 | 109 | 0 | 0 | 0.09 | 0.03 | 1.8 | 0.2 | 0 | 0 |
| 889 | swim-turn | 60 | 2.1 | 2.3 | 2.4 | 9 | 9 | 60 | 60 | 0 | 0 | 0.04 | 0.4 | 1 | 0.1 | 0 | 0 |
| 889 | orbit-fast | 60 | 72 | 87.8 | 92.8 | 711 | 1622 | 1449 | 1524 | 0 | 0 | 1.55 | 3.43 | 25.4 | 0 | 0 | 0 |
| 889 | orbit-while-running | 60 | 8.8 | 15.7 | 17 | 157 | 299 | 292 | 302 | 0 | 0 | 0.28 | 5.07 | 5 | 0.6 | 0 | 0 |
| 889 | zoom | 60 | 15.2 | 27.3 | 44.2 | 843 | 1591 | 0 | 0 | 0 | 0 | 0.74 | 3.18 | 0 | 0 | 0 | 0 |
| 889 | idle-sit | 60 | 0 | 0.3 | 0.7 | 1 | 2 | 0 | 0 | 0 | 0 | 0.01 | 0.03 | 0 | 0 | 0 | 0 |
| 889 | past-trunks | 60 | 24.6 | 41.4 | 63.7 | 991 | 2050 | 909 | 2109 | 2 | 2 | 1.06 | 2.17 | 35.1 | 13.5 | 0 | 0 |
| 889 | weave-trunks | 60 | 14.6 | 41.3 | 58 | 561 | 1337 | 1011 | 3168 | 2 | 4 | 0.97 | 11.75 | 52.8 | 4.3 | 0 | 0 |
| 889 | at-boulder | 60 | 8.1 | 28.8 | 38.7 | 112 | 126 | 99 | 105 | 0 | 0 | 0.64 | 0.03 | 1.7 | 0.3 | 0 | 0 |
| 889 | round-boulder | 60 | 3.6 | 4.8 | 4.9 | 69 | 110 | 155 | 167 | 0 | 0 | 0.08 | 11.78 | 2.8 | 6.3 | 0 | 0 |
| 889 | round-lighthouse | 60 | 1.3 | 2.7 | 2.9 | 10 | 16 | 77 | 84 | 0 | 0 | 0.05 | 0.3 | 1.4 | 0.2 | 0 | 0 |
| 889 | round-beacon | 60 | 1.8 | 4.9 | 6.5 | 33 | 126 | 212 | 283 | 0 | 0 | 0.11 | 0.48 | 4.7 | 0.8 | 0 | 0 |
| 889 | round-milkwood | 60 | 2.1 | 2.5 | 11.5 | 49 | 244 | 94 | 792 | 0 | 0 | 0.19 | 0.05 | 13.2 | 0.5 | 0 | 0 |
| 889 | round-wreck | 60 | 2.9 | 21.3 | 32 | 77 | 101 | 80 | 89 | 0 | 0 | 0.53 | 0.03 | 1.5 | 0.2 | 0 | 0 |
| 889 | round-boat | 60 | 4.3 | 5.3 | 6.2 | 47 | 111 | 164 | 173 | 0 | 0 | 0.1 | 11.07 | 2.9 | 7.5 | 0 | 0 |
| 889 | round-pool | 60 | 1.5 | 2.9 | 3.1 | 11 | 12 | 80 | 89 | 0 | 0 | 0.05 | 0.28 | 1.5 | 0.3 | 0 | 0 |
| 889 | through-penguins | 60 | 10.5 | 15.3 | 17.1 | 230 | 334 | 219 | 290 | 0 | 0 | 0.28 | 7.7 | 4.8 | 30.6 | 0 | 0 |
| 2026 | walk-beach | 60 | 6.3 | 8.8 | 9.8 | 43 | 114 | 178 | 193 | 0 | 0 | 0.16 | 7.92 | 3.2 | 0.8 | 0 | 0 |
| 2026 | run-beach | 60 | 9.1 | 13.8 | 16.2 | 208 | 362 | 246 | 260 | 0 | 0 | 0.27 | 2.13 | 4.3 | 23.5 | 0 | 0 |
| 2026 | reverse | 60 | 5.7 | 7.1 | 7.2 | 23 | 25 | 138 | 139 | 0 | 0 | 0.12 | 2.93 | 2.3 | 0.4 | 0 | 0 |
| 2026 | strafe-turn | 60 | 6.8 | 7.4 | 7.4 | 30 | 32 | 190 | 192 | 0 | 0 | 0.12 | 2.37 | 3.2 | 0.4 | 0 | 0 |
| 2026 | stop-start | 60 | 6.4 | 7.1 | 10.5 | 141 | 276 | 100 | 114 | 0 | 0 | 0.17 | 4.8 | 1.9 | 14.4 | 0 | 0 |
| 2026 | hop | 60 | 9.8 | 10.3 | 10.3 | 117 | 134 | 100 | 103 | 0 | 0 | 0.17 | 7.2 | 1.7 | 0.3 | 0 | 0 |
| 2026 | uphill-run | 60 | 21 | 44.9 | 52.3 | 617 | 1364 | 221 | 826 | 0 | 0 | 0.87 | 6.73 | 13.8 | 22.4 | 0 | 0 |
| 2026 | downhill-run | 60 | 14.9 | 41.8 | 53.3 | 733 | 1890 | 455 | 1489 | 0 | 0 | 0.89 | 5.25 | 24.8 | 5.6 | 0 | 0 |
| 2026 | into-water | 60 | 1.9 | 3.6 | 4.3 | 16 | 38 | 84 | 109 | 0 | 0 | 0.07 | 2.1 | 1.8 | 0.2 | 0 | 0 |
| 2026 | swim-turn | 60 | 2.1 | 2.3 | 2.5 | 9 | 9 | 60 | 60 | 0 | 0 | 0.04 | 0.4 | 1 | 0.1 | 0 | 0 |
| 2026 | orbit-fast | 60 | 72 | 87.9 | 92.8 | 717 | 1622 | 1449 | 1524 | 0 | 0 | 1.55 | 3.43 | 25.4 | 0 | 0 | 0 |
| 2026 | orbit-while-running | 60 | 8.8 | 16.5 | 17.9 | 167 | 299 | 292 | 302 | 0 | 0 | 0.3 | 5.07 | 5 | 0.7 | 0 | 0 |
| 2026 | zoom | 60 | 15.2 | 27.3 | 44.2 | 843 | 1591 | 0 | 0 | 0 | 0 | 0.74 | 3.18 | 0 | 0 | 0 | 0 |
| 2026 | idle-sit | 60 | 0 | 0.3 | 0.7 | 1 | 2 | 0 | 0 | 0 | 0 | 0.01 | 0.03 | 0 | 0 | 0 | 0 |
| 2026 | past-trunks | 60 | 23.8 | 43.9 | 104.8 | 1143 | 1907 | 1329 | 3764 | 4 | 2 | 1.75 | 4.68 | 62.7 | 24.2 | 0 | 0 |
| 2026 | weave-trunks | 60 | 15.5 | 35.7 | 43.8 | 602 | 1151 | 600 | 1108 | 0 | 0 | 0.73 | 2.98 | 18.5 | 2 | 0 | 0 |
| 2026 | at-boulder | 60 | 8.7 | 28.7 | 38.4 | 114 | 151 | 98 | 128 | 0 | 0 | 0.64 | 0.03 | 2.1 | 1 | 0 | 0 |
| 2026 | round-boulder | 60 | 2.1 | 2.5 | 2.6 | 17 | 20 | 59 | 64 | 0 | 0 | 0.04 | 0.03 | 1.1 | 0.2 | 0 | 0 |
| 2026 | round-lighthouse | 60 | 4.1 | 5.3 | 6.2 | 32 | 105 | 163 | 175 | 0 | 0 | 0.1 | 0.03 | 2.9 | 0.5 | 0 | 0 |
| 2026 | round-beacon | 60 | 2.9 | 6.8 | 8.3 | 37 | 137 | 233 | 304 | 0 | 0 | 0.14 | 0.48 | 5.1 | 0.8 | 0 | 0 |
| 2026 | round-milkwood | 60 | 10.5 | 34.1 | 52.2 | 724 | 2034 | 716 | 3393 | 0 | 3 | 0.87 | 5.52 | 56.5 | 0.3 | 0 | 0 |
| 2026 | round-wreck | 60 | 1.5 | 10.5 | 15.8 | 38 | 51 | 80 | 89 | 0 | 0 | 0.26 | 0.03 | 1.5 | 0.2 | 0 | 0 |
| 2026 | round-boat | 60 | 6.6 | 23.4 | 41.9 | 363 | 1153 | 531 | 864 | 0 | 0 | 0.7 | 7.2 | 14.4 | 0.7 | 0 | 0 |
| 2026 | round-pool | 60 | 6.5 | 11.2 | 14.8 | 74 | 209 | 256 | 308 | 0 | 0 | 0.25 | 0.03 | 5.1 | 5.9 | 0 | 0 |
| 2026 | through-penguins | 60 | 22.3 | 46.4 | 87.1 | 1106 | 2378 | 1094 | 2834 | 3 | 2 | 1.45 | 9.85 | 47.2 | 8.7 | 0 | 0 |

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
