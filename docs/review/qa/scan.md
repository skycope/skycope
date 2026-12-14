# QA scan

Seeds 1847, 1, 42, 128, 755, 889, 2026. 49 distinct findings (12 severity 3, 19 severity 2), 4 not in the known list. Regenerate: `node scripts/qa-scan.mjs`.

## Findings, worst first

| S | rule / class | seeds | register | what |
|---|---|---|---|---|
| 3 | jolt/wisp | 7/7 @30,60,120Hz | QA-16 | the wisp's velocity jolted (over 90 m/s², 0.6 m/s in a frame) 47× at 60 Hz (first: stop, mode lead→lead, t=6.3s, step 0.01 m) (seed 1847 at -9.5, 1.7, 39.3) |
| 3 | seam/bark-along | 7/7 | QA-22 | the bark pattern slips along the trunk at 1599 of 1608 segment joins (99%), by up to 74.0 m of pattern: each segment measures "along" on its own axis from the world origin, so any bend restarts the bark (seed 1847 at 90.6, 16.0, 79.9) |
| 3 | seam/bark-round | 7/7 | QA-22 | the bark pattern jumps round the trunk at 1198 of 1608 joins (75%), by up to 45.7 cm: each segment scales its circle by its own base radius and its own roll, and the taper is left out (seed 1847 at 90.6, 16.0, 79.9) |
| 3 | camera-hitch/camera:past-trunks | 2/7 @60,120Hz | QA-03 | past-trunks @120 Hz: the view's turn rate jolted (over 1680°/s²) 7× (worst 16°/s in one frame at t=4.37s) |
| 3 | placement/penguin | 2/7 | QA-19 | the penguins live inside the boat's zone (their ground overlaps it by 7.8 m): animals stand among its parts and a chase ends in them (seed 755 at 39.0, 0.0, 15.1) |
| 3 | camera-bound/camera:orbit-while-running | 1/7 @60Hz | QA-03 | orbit-while-running @60 Hz: the lens accelerated at 223.5 m/s² (bound 60) |
| 3 | camera-bound/camera:past-trunks | 1/7 @60Hz | QA-03 | past-trunks @60 Hz: the lens moved at 15.9 m/s (bound 15): a cut |
| 3 | camera-bound/camera:round-milkwood | 1/7 @60Hz | QA-03 | round-milkwood @60 Hz: the lens moved at 51.0 m/s (bound 15): a cut |
| 3 | camera-bound/camera:through-penguins | 1/7 @60Hz | QA-03 | through-penguins @60 Hz: the lens accelerated at 241.6 m/s² (bound 60) |
| 3 | pop-in/ground-detail | 1/7 | QA-10 | ground-detail: 100% of instances end at 30 m, where one is 25 px across (the largest 40 px): they fill in over 3 m (0.55 s at a run) as the cat approaches, on a screen-door dissolve |
| 3 | pop-in/shoots | 1/7 | QA-10 | shoots: 17% of instances are dropped at 16 m, where one is 32 px across (the largest 59 px): they fill in over 1.6 m (0.29 s at a run) as the cat approaches, on a screen-door dissolve |
| 3 | pop-in/wood | 1/7 | QA-10 | wood: 26% of instances are dropped at 16 m, where one is 36 px across (the largest 107 px): they fill in over 1.6 m (0.29 s at a run) as the cat approaches, on a screen-door dissolve |
| 2 | anchoring/shoots | 7/7 | QA-24 | from 16 m, 20952 of 77608 drawn leaf shoots grow from no drawn wood that reaches the ground (worst far from any) (seed 1847 at 62.1, 14.7, 96.9) |
| 2 | anchoring/wood | 7/7 | QA-24 | from 16 m, 2420 of 44387 drawn wood pieces hang from wood the level leaves out though it would be 1.5 px wide (thickest loose 2.4 cm across) (seed 1847 at 76.0, 12.1, 96.0) |
| 2 | interaction/penguins × wet sand | 7/7 | QA-02 | penguins in wet sand: nothing answers at all (no ripple, wake, spray, wetness or sound) |
| 2 | interaction/seals × shallows | 6/7 | **NEW** | seals in shallows: nothing answers at all (no ripple, wake, spray, wetness or sound) |
| 2 | buried/penguin | 4/7 @30,60Hz | QA-05 | penguin was 0.62 m inside the ground or a rock (3.9% of frames): it walks through what the cat walks over (seed 1847 at 45.6, -0.3, 14.5) |
| 2 | jolt/penguin | 2/7 @60Hz | QA-05 | penguin changed velocity by over 4 m/s in a single frame 1× at 60 Hz (worst: 4.6 m/s, instance 11 at t=89.4s): its pose was set, not moved on (seed 1847 at 49.3, 0.2, 20.6) |
| 2 | camera-hitch/camera:orbit-while-running | 1/7 @60Hz | QA-03 | orbit-while-running @60 Hz: the lens jolted (over 54 m/s²) 3× (worst 3.72 m/s in one frame at t=2.2s, when the cat itself stepped 0.053 m) |
| 2 | camera-hitch/camera:round-milkwood | 1/7 @60Hz | QA-03 | round-milkwood @60 Hz: the lens jolted (over 54 m/s²) 4× (worst 50.94 m/s in one frame at t=4.28s, when the cat itself stepped 0.016 m) |
| 2 | camera-hitch/camera:through-penguins | 1/7 @60Hz | QA-03 | through-penguins @60 Hz: the lens jolted (over 54 m/s²) 2× (worst 4.03 m/s in one frame at t=9.42s, when the cat itself stepped 0.054 m) |
| 2 | camera-hitch/camera:weave-trunks | 1/7 @60Hz | QA-03 | weave-trunks @60 Hz: the view's turn rate jolted (over 1680°/s²) 1× (worst 29°/s in one frame at t=5.97s) |
| 2 | jolt/oystercatcher | 1/7 @120Hz | **NEW** | oystercatcher changed velocity by over 4 m/s in a single frame 2× at 120 Hz (worst: 6.1 m/s, instance 1 at t=849.43s): its pose was set, not moved on (seed 1847 at -7.9, 0.1, 36.2) |
| 2 | jolt/seal | 1/7 @30Hz | **NEW** | seal changed velocity by over 4 m/s in a single frame 1× at 30 Hz (worst: 5 m/s, instance 4 at t=555.6s): its pose was set, not moved on (seed 1847 at -17.5, -0.4, 49.4) |
| 2 | overlap/oystercatcher | 1/7 @60Hz | **NEW** | two oystercatchers are within a fifth of a body length of each other, centre to centre, in 21% of frames (closest 0.04 body lengths): one inside another |
| 2 | pop-in/fronds | 1/7 | QA-10 | fronds: 37% of instances are dropped at 50 m, where one is 26 px across (the largest 82 px): they fill in over 4 m (0.74 s at a run) as the cat approaches, on a screen-door dissolve |
| 2 | pop-in/reeds | 1/7 | QA-10 | reeds: 100% of instances end at 90 m, where one is 15 px across (the largest 28 px): they fill in over 4 m (0.74 s at a run) as the cat approaches, on a screen-door dissolve |
| 2 | pop-in/rock | 1/7 | QA-10 | rock: 80% of instances are dropped at 55 m, where one is 33 px across (the largest 156 px): they fill in over 4 m (0.74 s at a run) as the cat approaches, on a screen-door dissolve |
| 2 | pop-in/shrubs | 1/7 | QA-10 | shrubs: 100% of instances end at 75 m, where one is 20 px across (the largest 40 px): they fill in over 4 m (0.74 s at a run) as the cat approaches, on a screen-door dissolve |
| 2 | pop-in/succulents | 1/7 | QA-10 | succulents: 27% of instances are dropped at 75 m, where one is 13 px across (the largest 22 px): they fill in over 4 m (0.74 s at a run) as the cat approaches, on a screen-door dissolve |
| 2 | pop-in/turf | 1/7 | QA-10 | turf: 75% of instances are dropped at 42 m, where one is 35 px across (the largest 57 px): they fill in over 4 m (0.74 s at a run) as the cat approaches, on a screen-door dissolve |
| 1 | bulk/dolphin | 7/7 |  | dolphin body is 56.0 litres at life size; a real dusky / common dolphin weighs 70–150 kg: thin (0.89× the least it should displace) |
| 1 | buried/flowers | 7/7 |  | 17 of 19109 flowers instances lie wholly under a walkable surface (deepest 0.16 m): swallowed by a rock or a landmark's tile (seed 1847 at 81.8, 0.0, 46.7) |
| 1 | buried/ground-detail | 7/7 |  | 12 of 3730 ground-detail instances lie wholly under a walkable surface (deepest 13.08 m): swallowed by a rock or a landmark's tile (seed 1847 at 125.0, 0.0, 60.1) |
| 1 | interaction/boat × surf | 7/7 |  | boat in surf: answers with wake, sound, pose but not spray |
| 1 | interaction/boat × wet sand | 7/7 |  | boat in wet sand: answers with sound, pose but not print |
| 1 | interaction/penguins × shallows | 7/7 |  | penguins in shallows: answers with pose, ripple but not spray, sound |
| 1 | under-gap/boat | 7/7 |  | boat: 73% of its base outline (206 of 284 columns) hangs above the terrain, worst 0.45 m (a candidate: an overhang reads the same; look at the sheet) (seed 1847 at 77.9, 0.0, 38.9) |
| 1 | under-gap/lighthouse | 7/7 |  | lighthouse: 20% of its base outline (203 of 996 columns) hangs above the terrain, worst 0.44 m (a candidate: an overhang reads the same; look at the sheet) (seed 1847 at 121.6, 0.0, 54.5) |
| 1 | under-gap/wreck | 7/7 |  | wreck: 27% of its base outline (236 of 873 columns) hangs above the terrain, worst 0.45 m (a candidate: an overhang reads the same; look at the sheet) (seed 1847 at -6.4, 0.0, 34.4) |
| 1 | buried/needles | 6/7 |  | 3 of 7878 needles instances lie wholly under a walkable surface (deepest 0.11 m): swallowed by a rock or a landmark's tile (seed 1847 at 81.8, 0.0, 46.5) |
| 1 | parts/milkwood | 6/7 |  | milkwood: a 0.32 m part (1 piece(s), places-foliage) touches nothing: 5 cm from the rest, 4.10 m above the ground (seed 1847 at 21.0, 12.5, 67.1) |
| 1 | buried/blades | 4/7 |  | 1 of 11047 blades instances lie wholly under a walkable surface (deepest 0.42 m): swallowed by a rock or a landmark's tile (seed 42 at 24.3, 0.0, 67.3) |
| 1 | interaction/cat × wet sand | 4/7 |  | cat never met wet sand in the probe (not measured) |
| 1 | buried/succulents | 3/7 |  | 1 of 2869 succulents instances lie wholly under a walkable surface (deepest 0.02 m): swallowed by a rock or a landmark's tile (seed 42 at 64.7, 0.0, 118.3) |
| 1 | buried/turf | 2/7 |  | 2 of 12607 turf instances lie wholly under a walkable surface (deepest 1.02 m): swallowed by a rock or a landmark's tile (seed 1847 at 17.9, 0.0, 74.2) |
| 1 | buried/shrubs | 1/7 |  | 1 of 6555 shrubs instances lie wholly under a walkable surface (deepest 0.04 m): swallowed by a rock or a landmark's tile (seed 128 at 76.1, 0.0, 115.0) |
| 1 | interaction/seals × surf | 1/7 |  | seals in surf: answers with pose, wet, wake, ripple but not spray, sound |
| 1 | under-gap/milkwood | 1/7 |  | milkwood: 18% of its base outline (9 of 51 columns) hangs above the terrain, worst 0.43 m (a candidate: an overhang reads the same; look at the sheet) (seed 889 at 56.4, 0.0, 96.0) |

### Scale (seed 1847; the island is drawn 1.4× life)

| class | real | measure | built | life | realRange | ratio | litres | realMass | vsCat | vsCatReal | massVsCat | massVsCatReal |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| gull-flock | kelp gull (soaring) | span | 1.89 | 1.35 | 1.25–1.42 | 1.01 | 0.5 |  | 5.4 | 4.63–6.17 |  |  |
| cormorant-flock | Cape cormorant (flying) | span | 1.4 | 1 | 0.95–1.1 | 0.98 | 0.63 |  | 4 | 3.52–4.78 |  |  |
| dolphin | dusky / common dolphin | length | 2.35 | 1.679 | 1.7–2.5 | 0.8 | 56.02 | 70–150 | 6.71 | 6.3–10.87 | 10.2 | 12.73–41.67 |
| cat | domestic cat | shoulder | 0.35 | 0.25 | 0.23–0.27 | 1 | 5.49 | 3.6–5.5 | 1 | 0.85–1.17 | 1 | 0.65–1.53 |
| butterfly | cabbage white / painted lady | span | 0.095 | 0.068 | 0.045–0.07 | 1.18 | 0 |  | 0.27 | 0.17–0.3 |  |  |
| crab | ghost crab (legs out) | span | 0.123 | 0.088 | 0.06–0.12 | 0.98 | 0.02 |  | 0.35 | 0.22–0.52 |  |  |
| standing-gull | kelp gull (standing) | length | 0.846 | 0.604 | 0.54–0.65 | 1.02 | 3.3 | 0.9–1.35 | 2.42 | 2–2.83 | 0.6 | 0.16–0.38 |
| penguin | African penguin (standing) | height | 0.665 | 0.475 | 0.45–0.6 | 0.9 | 5.44 | 2.2–3.7 | 1.9 | 1.67–2.61 | 0.99 | 0.4–1.03 |
| seal | Cape fur seal | length | 2.791 | 1.994 | 1.2–2.3 | 1.14 | 183.58 | 40–300 | 7.97 | 4.44–10 | 33.44 | 7.27–83.33 |
| whale | southern right whale | length | 14.561 | 14.561 | 13–17 | 0.97 | 73097.86 | 35000–80000 | 41.6 | 48.15–73.91 | 13314.73 | 6363.64–22222.22 |
| tortoise | angulate tortoise (head to tail) | length | 0.425 | 0.303 | 0.17–0.31 | 1.26 | 2.74 | 0.7–2.1 | 1.21 | 0.63–1.35 | 0.5 | 0.13–0.58 |
| oystercatcher | African oystercatcher | length | 0.621 | 0.443 | 0.42–0.5 | 0.96 | 2.03 | 0.58–0.8 | 1.77 | 1.56–2.17 | 0.37 | 0.11–0.22 |

### Interaction matrix (seed 1847)

| actor | medium | reached | responds | missing | notes |
|---|---|---|---|---|---|
| cat | tide pool | true | sound ripple pose spray wet |  | 15 paw steps, 9 in water; the drawn water stands 0.29 m over the floor's middle (leg 0.28 m); declared still body pool, level 0.76; walker.water() there 0.76 |
| cat | shallows | true | pose spray sound ripple |  |  |
| cat | surf | true | pose spray sound ripple wake wet |  |  |
| cat | deep water | true | pose spray wake wet ripple |  |  |
| cat | wet sand | true | print sound ripple |  |  |
| seals | shallows | true | pose | ripple spray sound | events here: none; spray bursts 0; rings 0; wake frames 0 |
| seals | surf | true | pose wet sound spray ripple wake |  | events here: splash; spray bursts 4; rings 6; wake frames 1087 |
| seals | deep water | true | pose wet sound spray ripple wake |  | events here: splash; spray bursts 3; rings 6; wake frames 1596 |
| penguins | wet sand | true | pose ripple wake | print sound | events here: honk; spray bursts 0; rings 3; wake frames 2 |
| penguins | shallows | true | pose ripple | spray sound | events here: honk; spray bursts 0; rings 38; wake frames 0 |
| penguins | surf | true | pose wet sound spray ripple wake |  | events here: splash, honk; spray bursts 20; rings 111; wake frames 2954 |
| penguins | deep water | true | pose wet sound spray ripple wake |  | events here: splash; spray bursts 29; rings 58; wake frames 1157 |
| whale | deep water | true | pose spray sound wake ripple |  | 29 s at the surface; events blow, fluke; spray bursts 21; rings 0; wake frames 935 |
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
| 1847 | pool | 1015 | 0 | 0 | 394 | 0 | 0 | 0 |
| 1847 | home-lantern | 11 | 0 | 0 | 11 | 1 | 0.09 | 0.09 |
| 1847 | boat-afloat | 84 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1 | lighthouse | 177 | 0 | 0 | 991 | 138 | 0.14 | 0.32 |
| 1 | beacon | 53 | 0 | 0 | 247 | 6 | 0.02 | 0.3 |
| 1 | milkwood | 13181 | 3 | 0.34 | 29 | 0 | 0 | 0 |
| 1 | wreck | 23 | 0 | 0 | 801 | 223 | 0.28 | 0.45 |
| 1 | boat | 27 | 0 | 0 | 348 | 272 | 0.78 | 0.45 |
| 1 | pool | 1035 | 0 | 0 | 393 | 0 | 0 | 0 |
| 1 | home-lantern | 11 | 0 | 0 | 11 | 1 | 0.09 | 0.09 |
| 1 | boat-afloat | 84 | 0 | 0 | 0 | 0 | 0 | 0 |
| 42 | lighthouse | 177 | 0 | 0 | 997 | 198 | 0.2 | 0.42 |
| 42 | beacon | 53 | 0 | 0 | 270 | 7 | 0.03 | 0.41 |
| 42 | milkwood | 12890 | 0 | 0 | 35 | 0 | 0 | 0 |
| 42 | wreck | 25 | 0 | 0 | 925 | 245 | 0.26 | 0.45 |
| 42 | boat | 27 | 0 | 0 | 326 | 252 | 0.77 | 0.45 |
| 42 | pool | 1026 | 0 | 0 | 394 | 0 | 0 | 0 |
| 42 | home-lantern | 11 | 0 | 0 | 11 | 1 | 0.09 | 0.09 |
| 42 | boat-afloat | 84 | 0 | 0 | 0 | 0 | 0 | 0 |
| 128 | lighthouse | 177 | 0 | 0 | 993 | 139 | 0.14 | 0.32 |
| 128 | beacon | 53 | 0 | 0 | 217 | 3 | 0.01 | 0.39 |
| 128 | milkwood | 13150 | 1 | 0.32 | 29 | 0 | 0 | 0 |
| 128 | wreck | 23 | 0 | 0 | 605 | 166 | 0.27 | 0.45 |
| 128 | boat | 27 | 0 | 0 | 353 | 262 | 0.74 | 0.45 |
| 128 | pool | 1027 | 0 | 0 | 393 | 0 | 0 | 0 |
| 128 | home-lantern | 11 | 0 | 0 | 11 | 1 | 0.09 | 0.09 |
| 128 | boat-afloat | 84 | 0 | 0 | 0 | 0 | 0 | 0 |
| 755 | lighthouse | 177 | 0 | 0 | 997 | 202 | 0.2 | 0.45 |
| 755 | beacon | 53 | 0 | 0 | 273 | 3 | 0.01 | 0.18 |
| 755 | milkwood | 13110 | 1 | 0.29 | 43 | 0 | 0 | 0 |
| 755 | wreck | 23 | 0 | 0 | 772 | 211 | 0.27 | 0.45 |
| 755 | boat | 27 | 0 | 0 | 253 | 171 | 0.68 | 0.45 |
| 755 | pool | 1025 | 0 | 0 | 394 | 0 | 0 | 0 |
| 755 | home-lantern | 11 | 0 | 0 | 11 | 1 | 0.09 | 0.09 |
| 755 | boat-afloat | 84 | 0 | 0 | 0 | 0 | 0 | 0 |
| 889 | lighthouse | 177 | 0 | 0 | 980 | 196 | 0.2 | 0.45 |
| 889 | beacon | 53 | 0 | 0 | 199 | 6 | 0.03 | 0.42 |
| 889 | milkwood | 13199 | 3 | 0.33 | 51 | 9 | 0.18 | 0.43 |
| 889 | wreck | 24 | 0 | 0 | 685 | 189 | 0.28 | 0.45 |
| 889 | boat | 27 | 0 | 0 | 289 | 211 | 0.73 | 0.45 |
| 889 | pool | 1016 | 0 | 0 | 393 | 0 | 0 | 0 |
| 889 | home-lantern | 11 | 0 | 0 | 11 | 1 | 0.09 | 0.09 |
| 889 | boat-afloat | 84 | 0 | 0 | 0 | 0 | 0 | 0 |
| 2026 | lighthouse | 177 | 0 | 0 | 1004 | 197 | 0.2 | 0.41 |
| 2026 | beacon | 53 | 0 | 0 | 257 | 5 | 0.02 | 0.4 |
| 2026 | milkwood | 13131 | 1 | 0.32 | 45 | 1 | 0.02 | 0.34 |
| 2026 | wreck | 23 | 0 | 0 | 764 | 211 | 0.28 | 0.45 |
| 2026 | boat | 27 | 0 | 0 | 347 | 270 | 0.78 | 0.45 |
| 2026 | pool | 1019 | 0 | 0 | 394 | 0 | 0 | 0 |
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

| seed | class | hz | travelled | maxSpeed | speedCap | maxStep | teleports | jolts | maxJolt | accelP99 | accelMax | yawMax | headingSnaps | yawFlipsPerMin | scalePops | longestFloat | worstFloat | draft | onTopShare | worstOnTop | overlapShare | closestPair | worstBuried | buriedShare |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1847 | gull-flock | 60 | 28453.6 | 6.1 | 28 | 0.102 | 0 | 0 | 0 | 1.4 | 1.5 | 15 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | cormorant-flock | 60 | 409697.5 | 19.04 | 30.8 | 0.317 | 0 | 0 | 0 | 1.5 | 24.5 | 4 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | dolphin | 60 | 0 | 0 | 15.4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | butterfly | 60 | 2547.5 | 3 | 7 | 0.05 | 0 | 0 | 0 | 5 | 8.8 | 344 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | crab | 60 | 185.3 | 0.65 | 5.6 | 0.011 | 0 | 0 | 0 | 1 | 39 | 229 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | standing-gull | 60 | 261.4 | 6.17 | 22.4 | 0.103 | 0 | 0 | 0 | 4.1 | 142.7 | 286 | 0 | 0 | 0 | 0.5 | 0.24 |  | 0 | 0 | 0.003 | 0.1 | 0 | 0 |
| 1847 | penguin | 60 | 699.7 | 3.75 | 8.4 | 0.062 | 0 | 1 | 4.6 | 14.1 | 278.7 | 518 | 0 | 0 | 0 | 0.18 | 0.31 |  | 0.14 | 0.44 | 0.002 | 0.15 | 0.43 | 0 |
| 1847 | seal | 60 | 388.8 | 4.3 | 11.2 | 0.072 | 0 | 0 | 0 | 21.5 | 208.4 | 229 | 0 | 0 | 0 | 0 | 0 | 0.74 | 0.09 | 1.22 | 0.006 | 0.08 | 0 | 0 |
| 1847 | whale | 60 | 146.1 | 2.23 | 6 | 0.037 | 0 | 0 | 0 | 1.7 | 80.8 | 0 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | tortoise | 60 | 12.6 | 0.06 | 0.3 | 0.001 | 0 | 0 | 0 | 0 | 0.2 | 34 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | oystercatcher | 60 | 220.5 | 7.87 | 22.4 | 0.131 | 0 | 0 | 0 | 10.9 | 189.1 | 286 | 0 | 0.1 | 0 | 0.12 | 0.24 |  | 0 | 0 | 0 | 0.36 | 0 | 0 |
| 1847 | gull-flock | 30 | 28461.4 | 6.15 | 28 | 0.205 | 0 | 0 | 0 | 1.4 | 1.4 | 15 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | cormorant-flock | 30 | 408059.6 | 19.01 | 30.8 | 0.634 | 0 | 0 | 0 | 1.4 | 12.4 | 4 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | dolphin | 30 | 0 | 0 | 15.4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | butterfly | 30 | 2532.3 | 1.24 | 7 | 0.041 | 0 | 0 | 0 | 5 | 5.1 | 132 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | crab | 30 | 193.3 | 1.65 | 5.6 | 0.055 | 0 | 0 | 0 | 7.5 | 48.9 | 229 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | standing-gull | 30 | 291 | 6.29 | 22.4 | 0.21 | 0 | 0 | 0 | 4.1 | 72.8 | 286 | 0 | 0 | 0 | 0.47 | 0.24 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | penguin | 30 | 771.4 | 3.55 | 8.4 | 0.118 | 0 | 0 | 0 | 13.9 | 115.2 | 527 | 0 | 0 | 0 | 0.17 | 0.3 |  | 0.14 | 0.38 | 0 | 0.15 | 0.62 | 0.039 |
| 1847 | seal | 30 | 427.2 | 4.21 | 11.2 | 0.14 | 0 | 1 | 5 | 14.9 | 149.7 | 229 | 0 | 0.5 | 0 | 0.03 | 0.13 | 0.74 | 0.07 | 1.39 | 0.007 | 0.08 | 0 | 0 |
| 1847 | whale | 30 | 122.9 | 2.19 | 6 | 0.073 | 0 | 0 | 0 | 1.6 | 40.8 | 0 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | tortoise | 30 | 13.7 | 0.06 | 0.3 | 0.002 | 0 | 0 | 0 | 0 | 0.2 | 34 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | oystercatcher | 30 | 282.5 | 7.87 | 22.4 | 0.262 | 0 | 0 | 0 | 14 | 60.4 | 458 | 0 | 0 | 0 | 0.07 | 0.25 |  | 0 | 0 | 0 | 0.33 | 0 | 0 |
| 1847 | gull-flock | 120 | 28480.2 | 6.17 | 28 | 0.051 | 0 | 0 | 0 | 1.4 | 1.8 | 15 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | cormorant-flock | 120 | 409591.2 | 19.04 | 30.8 | 0.159 | 0 | 0 | 0 | 1.8 | 48.6 | 4 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | dolphin | 120 | 0 | 0 | 15.4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | butterfly | 120 | 2563.7 | 3.55 | 7 | 0.03 | 0 | 0 | 0 | 5.1 | 250.8 | 516 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | crab | 120 | 184.7 | 1.48 | 5.6 | 0.012 | 0 | 0 | 0 | 0.2 | 177.5 | 229 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | standing-gull | 120 | 155.4 | 6.58 | 22.4 | 0.055 | 0 | 0 | 0 | 4 | 435.7 | 286 | 0 | 0 | 0 | 0.25 | 0.25 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | penguin | 120 | 730.7 | 3.6 | 8.4 | 0.03 | 0 | 0 | 0 | 14.6 | 399 | 458 | 0 | 0 | 0 | 0.04 | 0.18 |  | 0.15 | 0.36 | 0 | 0.15 | 0.55 | 0.009 |
| 1847 | seal | 120 | 356.5 | 4.37 | 11.2 | 0.036 | 0 | 0 | 0 | 19.5 | 549.8 | 229 | 0 | 0.4 | 0 | 0.24 | 0.74 | 0.72 | 0.08 | 1.39 | 0.008 | 0.03 | 0 | 0 |
| 1847 | whale | 120 | 99 | 4.64 | 6 | 0.039 | 0 | 0 | 0 | 5.8 | 316.9 | 1 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | tortoise | 120 | 14 | 0.06 | 0.3 | 0.001 | 0 | 0 | 0 | 0 | 0.3 | 34 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1847 | oystercatcher | 120 | 289.2 | 7.69 | 22.4 | 0.064 | 0 | 2 | 6.1 | 14.4 | 727 | 458 | 0 | 0 | 0 | 0.15 | 0.25 |  | 0 | 0 | 0 | 0.49 | 0 | 0 |
| 1 | gull-flock | 60 | 28057.7 | 7 | 28 | 0.117 | 0 | 0 | 0 | 1.6 | 1.7 | 15 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1 | cormorant-flock | 60 | 396180.1 | 19.3 | 30.8 | 0.322 | 0 | 0 | 0 | 1.4 | 1.6 | 4 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1 | dolphin | 60 | 0 | 0 | 15.4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1 | butterfly | 60 | 2567.8 | 2.77 | 7 | 0.046 | 0 | 0 | 0 | 5 | 24 | 516 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1 | crab | 60 | 192.7 | 1.45 | 5.6 | 0.024 | 0 | 0 | 0 | 0.3 | 76.3 | 229 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1 | standing-gull | 60 | 150.6 | 6.2 | 22.4 | 0.103 | 0 | 0 | 0 | 4 | 138.7 | 286 | 0 | 0 | 0 | 0.05 | 0.22 |  | 0 | 0 | 0.017 | 0.06 | 0 | 0 |
| 1 | penguin | 60 | 764 | 3.59 | 8.4 | 0.06 | 0 | 0 | 0 | 15 | 193.1 | 562 | 0 | 0 | 0 | 0 | 0 |  | 0.07 | 0.31 | 0.001 | 0.18 | 0.37 | 0.003 |
| 1 | seal | 60 | 370 | 6.11 | 11.2 | 0.102 | 0 | 0 | 0 | 15.5 | 220.6 | 229 | 0 | 0 | 0 | 0 | 0 | 0.76 | 0.07 | 1.17 | 0.013 | 0.02 | 0.89 | 0.008 |
| 1 | whale | 60 | 129.4 | 2.23 | 6 | 0.037 | 0 | 0 | 0 | 1.7 | 80.8 | 0 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1 | tortoise | 60 | 10.7 | 0.06 | 0.3 | 0.001 | 0 | 0 | 0 | 0 | 0.2 | 34 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 1 | oystercatcher | 60 | 188.2 | 7.42 | 22.4 | 0.124 | 0 | 0 | 0 | 10.5 | 208.4 | 458 | 0 | 0 | 0 | 0.22 | 0.25 |  | 0 | 0 | 0 | 0.24 | 0 | 0 |
| 42 | gull-flock | 60 | 30123.7 | 6.5 | 28 | 0.108 | 0 | 0 | 0 | 1.6 | 1.6 | 15 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 42 | cormorant-flock | 60 | 434151.2 | 19.47 | 30.8 | 0.324 | 0 | 0 | 0 | 1.7 | 10 | 4 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 42 | dolphin | 60 | 0 | 0 | 15.4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 42 | butterfly | 60 | 2564.7 | 2.29 | 7 | 0.038 | 0 | 0 | 0 | 5 | 9.1 | 344 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 42 | crab | 60 | 185.2 | 0.25 | 5.6 | 0.004 | 0 | 0 | 0 | 0.1 | 15.3 | 229 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 42 | standing-gull | 60 | 210.6 | 6.17 | 22.4 | 0.103 | 0 | 0 | 0 | 4 | 139.6 | 286 | 0 | 0 | 0 | 0.28 | 0.25 |  | 0 | 0 | 0 | 0.6 | 0 | 0 |
| 42 | penguin | 60 | 343.3 | 3.53 | 8.4 | 0.059 | 0 | 0 | 0 | 15.7 | 152.4 | 458 | 0 | 0 | 0 | 0.17 | 0.29 |  | 0.08 | 0.32 | 0 | 0.51 | 1.17 | 0.027 |
| 42 | seal | 60 | 399.6 | 7.03 | 11.2 | 0.117 | 0 | 0 | 0 | 12.2 | 213.9 | 229 | 0 | 0 | 0 | 0.37 | 0.55 | 0.73 | 0.09 | 2.17 | 0 | 0.28 | 0 | 0 |
| 42 | whale | 60 | 95 | 4.65 | 6 | 0.077 | 0 | 0 | 0 | 5.2 | 158.3 | 1 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 42 | tortoise | 60 | 11.7 | 0.11 | 0.3 | 0.002 | 0 | 0 | 0 | 0.1 | 6.5 | 34 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 42 | oystercatcher | 60 | 297.3 | 7.7 | 22.4 | 0.128 | 0 | 0 | 0 | 10.1 | 140.8 | 286 | 0 | 0 | 0 | 0.05 | 0.23 |  | 0 | 0 | 0 | 0.3 | 0 | 0 |
| 128 | gull-flock | 60 | 27179.3 | 8.06 | 28 | 0.134 | 0 | 0 | 0 | 2 | 2.1 | 15 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 128 | cormorant-flock | 60 | 400460.7 | 17.24 | 30.8 | 0.287 | 0 | 0 | 0 | 1.4 | 36 | 3 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 128 | dolphin | 60 | 0 | 0 | 15.4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 128 | butterfly | 60 | 2610.2 | 3.46 | 7 | 0.058 | 0 | 0 | 0 | 5 | 71.2 | 516 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 128 | crab | 60 | 182.7 | 1.61 | 5.6 | 0.027 | 0 | 0 | 0 | 0.2 | 96.7 | 516 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0.07 | 0 |
| 128 | standing-gull | 60 | 217.3 | 6.18 | 22.4 | 0.103 | 0 | 0 | 0 | 4 | 138.4 | 286 | 0 | 0 | 0 | 0.05 | 0.22 |  | 0 | 0 | 0.018 | 0.09 | 0 | 0 |
| 128 | penguin | 60 | 480.8 | 3.56 | 8.4 | 0.059 | 0 | 0 | 0 | 12 | 182 | 460 | 0 | 0 | 0 | 0.12 | 0.28 |  | 0.16 | 0.39 | 0 | 0.47 | 0.49 | 0.001 |
| 128 | seal | 60 | 330.5 | 6.39 | 11.2 | 0.107 | 0 | 0 | 0 | 10.8 | 208.3 | 229 | 0 | 0 | 0 | 0.27 | 0.25 | 0.74 | 0.05 | 1.31 | 0.007 | 0.07 | 0 | 0 |
| 128 | whale | 60 | 96.6 | 4.58 | 6 | 0.076 | 0 | 0 | 0 | 5.2 | 158.4 | 0 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 128 | tortoise | 60 | 12.5 | 0.15 | 0.3 | 0.002 | 0 | 0 | 0 | 0 | 6.4 | 34 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 128 | oystercatcher | 60 | 231.1 | 7.49 | 22.4 | 0.125 | 0 | 0 | 0 | 10 | 208.5 | 286 | 0 | 0 | 0 | 0.15 | 0.24 |  | 0 | 0 | 0 | 0.34 | 0 | 0 |
| 755 | gull-flock | 60 | 31632.9 | 6.8 | 28 | 0.113 | 0 | 0 | 0 | 1.6 | 1.7 | 15 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 755 | cormorant-flock | 60 | 415101 | 18.26 | 30.8 | 0.304 | 0 | 0 | 0 | 1.5 | 1.8 | 4 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 755 | dolphin | 60 | 0 | 0 | 15.4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 755 | butterfly | 60 | 2590.9 | 2.85 | 7 | 0.047 | 0 | 0 | 0 | 5 | 39.2 | 516 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 755 | crab | 60 | 185.1 | 1.61 | 5.6 | 0.027 | 0 | 0 | 0 | 0.2 | 96.2 | 313 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0.07 | 0 |
| 755 | standing-gull | 60 | 251.6 | 6.95 | 22.4 | 0.116 | 0 | 0 | 0 | 4.1 | 142 | 286 | 0 | 0 | 0 | 0.52 | 0.25 |  | 0 | 0 | 0 | 0.19 | 0 | 0 |
| 755 | penguin | 60 | 721.9 | 3.73 | 8.4 | 0.062 | 0 | 1 | 4.1 | 15 | 245 | 484 | 0 | 0.1 | 0 | 0 | 0 |  | 0.09 | 0.34 | 0.001 | 0.11 | 1.8 | 0.067 |
| 755 | seal | 60 | 379.9 | 4.52 | 11.2 | 0.075 | 0 | 0 | 0 | 14.2 | 209.3 | 229 | 0 | 0.3 | 0 | 0.12 | 0.28 | 0.74 | 0.07 | 1.49 | 0.012 | 0.02 | 0 | 0 |
| 755 | whale | 60 | 125.8 | 4.64 | 6 | 0.077 | 0 | 0 | 0 | 4.8 | 158.5 | 1 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 755 | tortoise | 60 | 10.9 | 0.06 | 0.3 | 0.001 | 0 | 0 | 0 | 0 | 0.2 | 34 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 755 | oystercatcher | 60 | 235.2 | 7.7 | 22.4 | 0.128 | 0 | 0 | 0 | 10.5 | 104 | 458 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 0.42 | 0 | 0 |
| 889 | gull-flock | 60 | 31737.1 | 7.76 | 28 | 0.129 | 0 | 0 | 0 | 1.8 | 1.9 | 15 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 889 | cormorant-flock | 60 | 415970.7 | 18.83 | 30.8 | 0.314 | 0 | 0 | 0 | 1.3 | 34.2 | 3 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 889 | dolphin | 60 | 0 | 0 | 15.4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 889 | butterfly | 60 | 2583.6 | 1.82 | 7 | 0.03 | 0 | 0 | 0 | 5 | 28.1 | 344 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 889 | crab | 60 | 183 | 0.26 | 5.6 | 0.004 | 0 | 0 | 0 | 0.1 | 15.5 | 229 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 889 | standing-gull | 60 | 216.2 | 6.18 | 22.4 | 0.103 | 0 | 0 | 0 | 4 | 143.7 | 286 | 0 | 0 | 0 | 0.52 | 0.25 |  | 0 | 0 | 0 | 0.28 | 0 | 0 |
| 889 | penguin | 60 | 641 | 3.56 | 8.4 | 0.059 | 0 | 0 | 0 | 10.8 | 152.7 | 458 | 0 | 0 | 0 | 0 | 0 |  | 0.08 | 0.35 | 0 | 0.31 | 0.49 | 0 |
| 889 | seal | 60 | 363.4 | 4.3 | 11.2 | 0.072 | 0 | 0 | 0 | 10.8 | 211.1 | 229 | 0 | 0 | 0 | 0.03 | 0.14 | 0.75 | 0.07 | 0.32 | 0 | 0.22 | 0 | 0 |
| 889 | whale | 60 | 122.1 | 4.59 | 6 | 0.077 | 0 | 0 | 0 | 4.8 | 158.4 | 1 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 889 | tortoise | 60 | 15.5 | 0.07 | 0.3 | 0.001 | 0 | 0 | 0 | 0 | 0.2 | 34 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 889 | oystercatcher | 60 | 243.7 | 7.87 | 22.4 | 0.131 | 0 | 0 | 0 | 10.4 | 183.9 | 458 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 0.37 | 0 | 0 |
| 2026 | gull-flock | 60 | 30296.5 | 7.3 | 28 | 0.122 | 0 | 0 | 0 | 1.8 | 1.9 | 15 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 2026 | cormorant-flock | 60 | 390870.1 | 16.96 | 30.8 | 0.283 | 0 | 0 | 0 | 1.3 | 29.7 | 4 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 2026 | dolphin | 60 | 0 | 0 | 15.4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 2026 | butterfly | 60 | 2557.1 | 1.88 | 7 | 0.031 | 0 | 0 | 0 | 5 | 8.2 | 344 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 0.63 | 0 | 0 |
| 2026 | crab | 60 | 180.2 | 1.62 | 5.6 | 0.027 | 0 | 0 | 0 | 0.2 | 96.3 | 516 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 0.39 | 0.07 | 0 |
| 2026 | standing-gull | 60 | 112.2 | 6.17 | 22.4 | 0.103 | 0 | 0 | 0 | 4 | 140.2 | 286 | 0 | 0 | 0 | 0.48 | 0.25 |  | 0 | 0 | 0.002 | 0.16 | 0 | 0 |
| 2026 | penguin | 60 | 521.6 | 3.56 | 8.4 | 0.059 | 0 | 0 | 0 | 19.8 | 220.6 | 481 | 0 | 0 | 0 | 0.18 | 0.32 |  | 0.13 | 0.36 | 0 | 0.33 | 1.62 | 0.021 |
| 2026 | seal | 60 | 290.2 | 7.05 | 11.2 | 0.118 | 0 | 0 | 0 | 14.3 | 222.6 | 229 | 0 | 0 | 0 | 0.4 | 0.58 | 0.76 | 0.04 | 1.46 | 0.004 | 0.17 | 1.69 | 0.001 |
| 2026 | whale | 60 | 107.7 | 2.22 | 6 | 0.037 | 0 | 0 | 0 | 1.7 | 80.8 | 1 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 2026 | tortoise | 60 | 10.2 | 0.13 | 0.3 | 0.002 | 0 | 0 | 0 | 0 | 6.5 | 34 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 2026 | oystercatcher | 60 | 301.2 | 7.7 | 22.4 | 0.128 | 0 | 0 | 0 | 13 | 197.7 | 315 | 0 | 0 | 0 | 0.12 | 0.24 |  | 0 | 0 | 0.206 | 0.04 | 0 | 0 |

### The wisp

| seed | hz | frames | modes | maxSpeed | maxStep | teleports | accelP99 | accelMax | jolts | reversalsPerMovingSecond | underGround | inTrunk |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1847 | 60 | 5459 | greet lead answer circle | 11.99 | 0.2 | 0 | 76.6 | 192.2 | 47 | 0.78 | 0 | 0 |
| 1847 | 30 | 2729 | greet lead answer circle | 12.03 | 0.401 | 0 | 71.3 | 130.7 | 6 | 0.82 | 0 | 0 |
| 1847 | 120 | 10919 | greet lead answer circle | 11.97 | 0.1 | 0 | 123.9 | 376 | 180 | 1.4 | 0 | 0 |
| 1 | 60 | 5459 | greet lead answer | 12.09 | 0.202 | 0 | 83.2 | 249.8 | 42 | 1.08 | 0 | 0 |
| 42 | 60 | 5459 | greet lead answer circle | 12.81 | 0.213 | 0 | 66.6 | 764.6 | 21 | 0.59 | 0 | 0 |
| 128 | 60 | 5459 | greet lead answer circle | 12.24 | 0.204 | 0 | 69.6 | 167.9 | 29 | 0.75 | 0 | 0 |
| 755 | 60 | 5459 | greet lead answer circle fetch | 12.46 | 0.208 | 0 | 49.6 | 127.1 | 9 | 0.18 | 0 | 0 |
| 889 | 60 | 5459 | greet lead answer circle | 10.44 | 0.174 | 0 | 53.5 | 286.4 | 11 | 0.37 | 0 | 0 |
| 2026 | 60 | 5459 | greet lead answer circle | 8.42 | 0.14 | 0 | 65.1 | 224.6 | 25 | 0.44 | 0 | 0 |

### Gait: travel against stride

| seed | class | hz | travelled | glideShare | stride | strideOverBody |
|---|---|---|---|---|---|---|
| 1847 | penguin | 60 | 188.7 | 0.069 | 0.174 | 0.25 |
| 1847 | seal | 60 | 24 | 0.025 | 0.784 | 0.33 |
| 1847 | tortoise | 60 | 12.3 | 0.001 | 0.114 | 0.27 |
| 1847 | oystercatcher | 60 | 133.1 | 0.002 | 0.318 | 0.71 |
| 1847 | penguin | 30 | 169 | 0.067 | 0.166 | 0.24 |
| 1847 | seal | 30 | 27.8 | 0.039 | 0.827 | 0.35 |
| 1847 | tortoise | 30 | 13.7 | 0 | 0.114 | 0.27 |
| 1847 | oystercatcher | 30 | 146.8 | 0.001 | 0.318 | 0.71 |
| 1847 | penguin | 120 | 177.7 | 0.063 | 0.174 | 0.25 |
| 1847 | seal | 120 | 30.7 | 0.033 | 0.79 | 0.34 |
| 1847 | tortoise | 120 | 13.7 | 0 | 0.114 | 0.27 |
| 1847 | oystercatcher | 120 | 126.8 | 0.008 | 0.318 | 0.71 |
| 1 | penguin | 60 | 202.2 | 0.038 | 0.168 | 0.26 |
| 1 | seal | 60 | 17.9 | 0.017 | 0.718 | 0.29 |
| 1 | tortoise | 60 | 10.7 | 0 | 0.114 | 0.27 |
| 1 | oystercatcher | 60 | 115.3 | 0.005 | 0.318 | 0.71 |
| 42 | penguin | 60 | 141.2 | 0.024 | 0.121 | 0.18 |
| 42 | seal | 60 | 13.9 | 0.025 | 0.787 | 0.31 |
| 42 | tortoise | 60 | 11.2 | 0.001 | 0.114 | 0.27 |
| 42 | oystercatcher | 60 | 241.7 | 0.004 | 0.315 | 0.7 |
| 128 | penguin | 60 | 140.8 | 0.013 | 0.169 | 0.24 |
| 128 | seal | 60 | 15.2 | 0.02 | 0.791 | 0.34 |
| 128 | tortoise | 60 | 11.6 | 0.001 | 0.114 | 0.27 |
| 128 | oystercatcher | 60 | 191.8 | 0.002 | 0.319 | 0.71 |
| 755 | penguin | 60 | 211.1 | 0.022 | 0.167 | 0.27 |
| 755 | seal | 60 | 23.7 | 0.018 | 0.787 | 0.3 |
| 755 | tortoise | 60 | 10.9 | 0.001 | 0.114 | 0.27 |
| 755 | oystercatcher | 60 | 166.7 | 0.004 | 0.317 | 0.71 |
| 889 | penguin | 60 | 187.2 | 0.026 | 0.171 | 0.27 |
| 889 | seal | 60 | 24.5 | 0.006 | 0.737 | 0.27 |
| 889 | tortoise | 60 | 15.3 | 0 | 0.114 | 0.27 |
| 889 | oystercatcher | 60 | 175 | 0.002 | 0.319 | 0.71 |
| 2026 | penguin | 60 | 171.6 | 0.04 | 0.174 | 0.26 |
| 2026 | seal | 60 | 12.2 | 0.034 | 0.765 | 0.3 |
| 2026 | tortoise | 60 | 10.8 | 0.001 | 0.114 | 0.27 |
| 2026 | oystercatcher | 60 | 180.4 | 0.006 | 0.316 | 0.71 |

### Camera traces

| seed | trace | hz | accelP95 | accelP99 | accelMax | jerkP99 | jerkMax | angAccelP99 | angAccelMax | linearHitches | angularHitches | worstDv | worstDvAt | worstDw | catWobbleP99 | insideSolid | underGround |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1847 | walk-beach | 60 | 5.6 | 8.9 | 15.6 | 238 | 572 | 201 | 343 | 0 | 0 | 0.26 | 6.02 | 5.7 | 0.9 | 0 | 0 |
| 1847 | run-beach | 60 | 5.5 | 7.4 | 10.1 | 107 | 279 | 110 | 118 | 0 | 0 | 0.17 | 1.63 | 2 | 14.3 | 0 | 0 |
| 1847 | reverse | 60 | 4.9 | 6.3 | 6.3 | 20 | 21 | 138 | 139 | 0 | 0 | 0.11 | 2.93 | 2.3 | 0.5 | 0 | 0 |
| 1847 | strafe-turn | 60 | 5.8 | 6.2 | 6.2 | 24 | 26 | 191 | 192 | 0 | 0 | 0.1 | 2.37 | 3.2 | 0.4 | 0 | 0 |
| 1847 | stop-start | 60 | 7.2 | 10.1 | 12.5 | 114 | 383 | 230 | 251 | 0 | 0 | 0.21 | 2.6 | 4.2 | 3 | 0 | 0 |
| 1847 | hop | 60 | 9.5 | 10.3 | 10.3 | 119 | 134 | 100 | 103 | 0 | 0 | 0.17 | 6.2 | 1.7 | 0.4 | 0 | 0 |
| 1847 | uphill-run | 60 | 6.7 | 13.5 | 16.2 | 206 | 367 | 236 | 348 | 0 | 0 | 0.27 | 15.95 | 5.8 | 26.9 | 0 | 0 |
| 1847 | downhill-run | 60 | 4.5 | 11.7 | 19.9 | 112 | 172 | 210 | 486 | 0 | 0 | 0.33 | 0.42 | 8.1 | 0.5 | 0 | 0 |
| 1847 | into-water | 60 | 2.3 | 3.3 | 3.6 | 17 | 89 | 107 | 115 | 0 | 0 | 0.06 | 2.1 | 1.9 | 0.3 | 0 | 0 |
| 1847 | swim-turn | 60 | 1.7 | 1.9 | 2 | 7 | 7 | 60 | 60 | 0 | 0 | 0.03 | 9.42 | 1 | 0.1 | 0 | 0 |
| 1847 | orbit-fast | 60 | 62.4 | 76.2 | 80.5 | 562 | 1404 | 1449 | 1524 | 0 | 0 | 1.34 | 3.43 | 25.4 | 0 | 0 | 0 |
| 1847 | orbit-while-running | 60 | 11.5 | 14.7 | 15.5 | 217 | 320 | 292 | 302 | 0 | 0 | 0.26 | 5.07 | 5 | 14.9 | 0 | 0 |
| 1847 | zoom | 60 | 13.1 | 23.7 | 38.3 | 731 | 1379 | 171 | 176 | 0 | 0 | 0.64 | 3.18 | 2.9 | 5 | 0 | 0 |
| 1847 | idle-sit | 60 | 0.2 | 0.4 | 0.5 | 1 | 3 | 11 | 12 | 0 | 0 | 0.01 | 0.03 | 0.2 | 0 | 0 | 0 |
| 1847 | past-trunks | 60 | 14 | 24.2 | 31.4 | 359 | 695 | 992 | 1778 | 0 | 1 | 0.52 | 3.93 | 29.6 | 34.6 | 0 | 0 |
| 1847 | weave-trunks | 60 | 6.3 | 8.4 | 9.3 | 65 | 94 | 370 | 467 | 0 | 0 | 0.15 | 6.6 | 7.8 | 1.1 | 0 | 0 |
| 1847 | at-boulder | 60 | 8.6 | 28.8 | 38.7 | 113 | 125 | 173 | 188 | 0 | 0 | 0.64 | 0.03 | 3.1 | 1 | 0 | 0 |
| 1847 | round-boulder | 60 | 3 | 4.4 | 5 | 78 | 119 | 142 | 151 | 0 | 0 | 0.08 | 7.33 | 2.5 | 13.3 | 0 | 0 |
| 1847 | round-lighthouse | 60 | 2 | 2.6 | 2.9 | 22 | 59 | 62 | 69 | 0 | 0 | 0.05 | 1.68 | 1.2 | 0.4 | 0 | 0 |
| 1847 | round-beacon | 60 | 2.9 | 7.7 | 13.4 | 67 | 666 | 762 | 833 | 0 | 0 | 0.22 | 0.3 | 13.9 | 0.9 | 0 | 0 |
| 1847 | round-milkwood | 60 | 1.2 | 5.1 | 7.2 | 14 | 21 | 80 | 89 | 0 | 0 | 0.12 | 0.03 | 1.5 | 0.3 | 0 | 0 |
| 1847 | round-wreck | 60 | 1.3 | 8.4 | 12.8 | 32 | 42 | 80 | 89 | 0 | 0 | 0.21 | 0.03 | 1.5 | 0.3 | 0 | 0 |
| 1847 | round-boat | 60 | 1.3 | 2.6 | 2.7 | 9 | 13 | 80 | 89 | 0 | 0 | 0.05 | 0.28 | 1.5 | 0.3 | 0 | 0 |
| 1847 | round-pool | 60 | 5.4 | 9.2 | 10.7 | 83 | 288 | 440 | 536 | 0 | 0 | 0.18 | 10.47 | 8.9 | 1.6 | 0 | 0 |
| 1847 | through-penguins | 60 | 9.3 | 16 | 16.9 | 240 | 364 | 184 | 191 | 0 | 0 | 0.28 | 2.25 | 3.2 | 29.7 | 0 | 0 |
| 1847 | walk-beach | 30 | 2.5 | 2.9 | 3 | 40 | 43 | 107 | 115 | 0 | 0 | 0.1 | 1.5 | 3.8 | 0.9 | 0 | 0 |
| 1847 | run-beach | 30 | 5.4 | 7.1 | 7.2 | 41 | 197 | 142 | 144 | 0 | 0 | 0.24 | 1.6 | 4.8 | 24.7 | 0 | 0 |
| 1847 | reverse | 30 | 4.1 | 5.2 | 5.3 | 22 | 33 | 138 | 140 | 0 | 0 | 0.18 | 2.87 | 4.7 | 1 | 0 | 0 |
| 1847 | strafe-turn | 30 | 4.2 | 4.7 | 4.8 | 17 | 19 | 190 | 194 | 0 | 0 | 0.16 | 2.33 | 6.5 | 1.1 | 0 | 0 |
| 1847 | stop-start | 30 | 6.3 | 6.6 | 7.6 | 103 | 181 | 206 | 236 | 0 | 0 | 0.25 | 4.43 | 7.9 | 14.5 | 0 | 0 |
| 1847 | hop | 30 | 10 | 10.5 | 10.7 | 108 | 112 | 159 | 164 | 0 | 0 | 0.36 | 7.27 | 5.5 | 1.5 | 0 | 0 |
| 1847 | uphill-run | 30 | 6.6 | 11.6 | 18.7 | 117 | 265 | 184 | 206 | 0 | 0 | 0.62 | 3.33 | 6.9 | 12.2 | 0 | 0 |
| 1847 | downhill-run | 30 | 5.6 | 10.4 | 12 | 134 | 192 | 202 | 247 | 0 | 0 | 0.4 | 10.1 | 8.2 | 10.9 | 0 | 0 |
| 1847 | into-water | 30 | 1.8 | 2.6 | 3 | 10 | 18 | 102 | 115 | 0 | 0 | 0.1 | 1.5 | 3.8 | 0.6 | 0 | 0 |
| 1847 | swim-turn | 30 | 1.4 | 1.5 | 1.6 | 6 | 6 | 61 | 61 | 0 | 0 | 0.05 | 0.37 | 2 | 0.3 | 0 | 0 |
| 1847 | orbit-fast | 30 | 49.6 | 59.7 | 62.8 | 665 | 738 | 1432 | 1522 | 0 | 0 | 2.09 | 3.43 | 50.7 | 0 | 0 | 0 |
| 1847 | orbit-while-running | 30 | 9 | 13.1 | 14.7 | 133 | 160 | 284 | 301 | 0 | 0 | 0.49 | 5.1 | 10 | 27.5 | 0 | 0 |
| 1847 | zoom | 30 | 12 | 18.8 | 25.7 | 392 | 563 | 201 | 202 | 0 | 0 | 0.86 | 3.2 | 6.7 | 11.4 | 0 | 0 |
| 1847 | idle-sit | 30 | 0.1 | 0.2 | 0.5 | 0 | 2 | 5 | 5 | 0 | 0 | 0.02 | 0.07 | 0.2 | 0 | 0 | 0 |
| 1847 | past-trunks | 30 | 10.8 | 15.8 | 26.6 | 291 | 386 | 837 | 923 | 0 | 0 | 0.89 | 3.83 | 30.8 | 50.1 | 0 | 0 |
| 1847 | weave-trunks | 30 | 4.2 | 7.4 | 9.2 | 55 | 95 | 328 | 369 | 0 | 0 | 0.31 | 9.17 | 12.3 | 3.5 | 0 | 0 |
| 1847 | at-boulder | 30 | 9 | 27.1 | 34.5 | 107 | 115 | 284 | 325 | 0 | 0 | 1.15 | 0.07 | 10.8 | 14.1 | 0 | 0 |
| 1847 | round-boulder | 30 | 2.7 | 3.7 | 4.7 | 51 | 67 | 154 | 182 | 0 | 0 | 0.16 | 8.23 | 6.1 | 14.2 | 0 | 0 |
| 1847 | round-lighthouse | 30 | 1.8 | 2.7 | 2.9 | 21 | 31 | 73 | 83 | 0 | 0 | 0.1 | 0.2 | 2.8 | 1.5 | 0 | 0 |
| 1847 | round-beacon | 30 | 2.9 | 6.7 | 17.6 | 68 | 409 | 767 | 820 | 0 | 0 | 0.59 | 0.27 | 27.3 | 2.4 | 0 | 0 |
| 1847 | round-milkwood | 30 | 1 | 4.9 | 6.6 | 15 | 18 | 84 | 90 | 0 | 0 | 0.22 | 0.07 | 3 | 0.8 | 0 | 0 |
| 1847 | round-wreck | 30 | 1.1 | 7.8 | 11.4 | 30 | 39 | 84 | 90 | 0 | 0 | 0.38 | 0.07 | 3 | 0.6 | 0 | 0 |
| 1847 | round-boat | 30 | 1 | 2.3 | 2.4 | 7 | 11 | 84 | 90 | 0 | 0 | 0.08 | 0.2 | 3 | 0.7 | 0 | 0 |
| 1847 | round-pool | 30 | 4.5 | 8.5 | 11.3 | 101 | 124 | 428 | 568 | 0 | 0 | 0.38 | 10.37 | 18.9 | 5.8 | 0 | 0 |
| 1847 | through-penguins | 30 | 5.5 | 9 | 13.5 | 138 | 220 | 290 | 302 | 0 | 0 | 0.45 | 2.2 | 10.1 | 24.5 | 0 | 0 |
| 1847 | walk-beach | 120 | 3 | 4.1 | 4.9 | 120 | 193 | 178 | 182 | 0 | 0 | 0.04 | 6.12 | 1.5 | 0.6 | 0 | 0 |
| 1847 | run-beach | 120 | 6.5 | 11.9 | 14 | 183 | 409 | 173 | 178 | 0 | 0 | 0.12 | 1.81 | 1.5 | 11.8 | 0 | 0 |
| 1847 | reverse | 120 | 3.2 | 4.3 | 4.4 | 19 | 22 | 136 | 137 | 0 | 0 | 0.04 | 2.94 | 1.1 | 0.3 | 0 | 0 |
| 1847 | strafe-turn | 120 | 3 | 3.2 | 3.3 | 13 | 14 | 188 | 190 | 0 | 0 | 0.03 | 0.38 | 1.6 | 0.3 | 0 | 0 |
| 1847 | stop-start | 120 | 6.4 | 7.8 | 9.9 | 81 | 236 | 78 | 92 | 0 | 0 | 0.08 | 4.6 | 0.8 | 9.7 | 0 | 0 |
| 1847 | hop | 120 | 10 | 10.3 | 10.7 | 140 | 212 | 170 | 176 | 0 | 0 | 0.09 | 7.16 | 1.5 | 0.6 | 0 | 0 |
| 1847 | uphill-run | 120 | 5 | 7.7 | 17 | 179 | 555 | 180 | 212 | 0 | 0 | 0.14 | 3.35 | 1.8 | 7 | 0 | 0 |
| 1847 | downhill-run | 120 | 2.6 | 6.9 | 11.2 | 54 | 87 | 112 | 193 | 0 | 0 | 0.09 | 0.04 | 1.6 | 0 | 0 | 0 |
| 1847 | into-water | 120 | 1.1 | 2.3 | 2.7 | 8 | 19 | 50 | 115 | 0 | 0 | 0.02 | 1.49 | 1 | 0 | 0 | 0 |
| 1847 | swim-turn | 120 | 1 | 1.2 | 1.2 | 4 | 4 | 59 | 60 | 0 | 0 | 0.01 | 0.25 | 0.5 | 0.1 | 0 | 0 |
| 1847 | orbit-fast | 120 | 39.6 | 47.3 | 50.2 | 371 | 1118 | 1444 | 1533 | 0 | 0 | 0.42 | 3.43 | 12.8 | 0 | 0 | 0 |
| 1847 | orbit-while-running | 120 | 7.4 | 12.9 | 15.1 | 149 | 336 | 295 | 303 | 0 | 0 | 0.13 | 1.66 | 2.5 | 1.2 | 0 | 0 |
| 1847 | zoom | 120 | 10.8 | 20.2 | 35 | 1171 | 2294 | 167 | 171 | 0 | 0 | 0.29 | 3.17 | 1.4 | 18.4 | 0 | 0 |
| 1847 | idle-sit | 120 | 0.1 | 0.3 | 0.6 | 1 | 1 | 1 | 1 | 0 | 0 | 0 | 0.02 | 0 | 0 | 0 | 0 |
| 1847 | past-trunks | 120 | 13.5 | 23.1 | 33 | 455 | 2438 | 1072 | 1944 | 0 | 7 | 0.28 | 0.22 | 16.2 | 47.5 | 0 | 0 |
| 1847 | weave-trunks | 120 | 3.9 | 5.6 | 6.2 | 49 | 121 | 314 | 369 | 0 | 0 | 0.05 | 9.04 | 3.1 | 1.2 | 0 | 0 |
| 1847 | at-boulder | 120 | 8.6 | 29.7 | 40.7 | 122 | 190 | 102 | 107 | 0 | 0 | 0.34 | 0.02 | 0.9 | 0.4 | 0 | 0 |
| 1847 | round-boulder | 120 | 1.5 | 2.2 | 2.3 | 25 | 109 | 123 | 129 | 0 | 0 | 0.02 | 11.42 | 1.1 | 0.7 | 0 | 0 |
| 1847 | round-lighthouse | 120 | 1.9 | 2.6 | 3 | 32 | 171 | 73 | 82 | 0 | 0 | 0.03 | 1.87 | 0.7 | 0.4 | 0 | 0 |
| 1847 | round-beacon | 120 | 2.2 | 5.9 | 30.9 | 148 | 2425 | 507 | 846 | 0 | 0 | 0.26 | 0.23 | 7.1 | 0.6 | 0 | 0 |
| 1847 | round-milkwood | 120 | 0.9 | 5.3 | 7.5 | 15 | 24 | 81 | 88 | 0 | 0 | 0.06 | 0.02 | 0.7 | 0.3 | 0 | 0 |
| 1847 | round-wreck | 120 | 0.9 | 8.9 | 13.5 | 34 | 43 | 81 | 88 | 0 | 0 | 0.11 | 0.02 | 0.7 | 0.2 | 0 | 0 |
| 1847 | round-boat | 120 | 0.8 | 2 | 2.1 | 5 | 13 | 81 | 88 | 0 | 0 | 0.02 | 0.19 | 0.7 | 0.3 | 0 | 0 |
| 1847 | round-pool | 120 | 4.3 | 6.7 | 7.5 | 37 | 84 | 480 | 651 | 0 | 0 | 0.06 | 10.54 | 5.4 | 1.2 | 0 | 0 |
| 1847 | through-penguins | 120 | 7.2 | 15 | 17.3 | 254 | 499 | 281 | 296 | 0 | 0 | 0.14 | 2.24 | 2.5 | 24 | 0 | 0 |
| 1 | walk-beach | 60 | 3.1 | 3.5 | 4.1 | 16 | 25 | 107 | 110 | 0 | 0 | 0.07 | 0.03 | 1.8 | 0.4 | 0 | 0 |
| 1 | run-beach | 60 | 4.9 | 7.3 | 7.5 | 31 | 47 | 28 | 30 | 0 | 0 | 0.12 | 0.33 | 0.5 | 0.2 | 0 | 0 |
| 1 | reverse | 60 | 4.9 | 6.3 | 6.3 | 20 | 21 | 138 | 139 | 0 | 0 | 0.11 | 2.93 | 2.3 | 0.5 | 0 | 0 |
| 1 | strafe-turn | 60 | 5.8 | 6.2 | 6.2 | 30 | 33 | 191 | 192 | 0 | 0 | 0.1 | 2.37 | 3.2 | 0.4 | 0 | 0 |
| 1 | stop-start | 60 | 6.2 | 6.5 | 6.6 | 39 | 43 | 41 | 70 | 0 | 0 | 0.11 | 2.32 | 1.2 | 0 | 0 | 0 |
| 1 | hop | 60 | 10.1 | 10.3 | 10.4 | 133 | 134 | 115 | 115 | 0 | 0 | 0.17 | 2.2 | 1.9 | 0.3 | 0 | 0 |
| 1 | uphill-run | 60 | 5.6 | 8.2 | 9.4 | 103 | 202 | 139 | 202 | 0 | 0 | 0.16 | 14.85 | 3.4 | 0.7 | 0 | 0 |
| 1 | downhill-run | 60 | 6.3 | 9.4 | 11.2 | 142 | 243 | 180 | 264 | 0 | 0 | 0.19 | 1.57 | 4.4 | 1 | 0 | 0 |
| 1 | into-water | 60 | 2.2 | 3.2 | 3.6 | 13 | 57 | 109 | 165 | 0 | 0 | 0.06 | 0.03 | 2.7 | 0.3 | 0 | 0 |
| 1 | swim-turn | 60 | 1.8 | 2 | 2.1 | 7 | 7 | 60 | 60 | 0 | 0 | 0.04 | 0.4 | 1 | 0.1 | 0 | 0 |
| 1 | orbit-fast | 60 | 62.4 | 76.2 | 80.5 | 623 | 1407 | 1449 | 1524 | 0 | 0 | 1.34 | 3.43 | 25.4 | 0 | 0 | 0 |
| 1 | orbit-while-running | 60 | 8.5 | 15.8 | 17.1 | 153 | 263 | 292 | 302 | 0 | 0 | 0.28 | 5.07 | 5 | 0.7 | 0 | 0 |
| 1 | zoom | 60 | 13.2 | 23.7 | 38.3 | 731 | 1379 | 0 | 0 | 0 | 0 | 0.64 | 3.18 | 0 | 0 | 0 | 0 |
| 1 | idle-sit | 60 | 0.2 | 0.5 | 0.9 | 1 | 5 | 14 | 15 | 0 | 0 | 0.01 | 0.03 | 0.2 | 0 | 0 | 0 |
| 1 | past-trunks | 60 | 5.3 | 12.5 | 20.7 | 212 | 745 | 803 | 1090 | 0 | 0 | 0.34 | 0.22 | 18.2 | 6 | 0 | 0 |
| 1 | weave-trunks | 60 | 8.4 | 14.5 | 22.3 | 319 | 832 | 888 | 1718 | 0 | 1 | 0.37 | 5.95 | 28.6 | 4 | 0 | 0 |
| 1 | at-boulder | 60 | 8.6 | 26.9 | 36.1 | 113 | 117 | 143 | 155 | 0 | 0 | 0.6 | 0.03 | 2.6 | 0.8 | 0 | 0 |
| 1 | round-boulder | 60 | 2.8 | 5.2 | 6 | 64 | 128 | 152 | 157 | 0 | 0 | 0.1 | 11.22 | 2.6 | 6.5 | 0 | 0 |
| 1 | round-lighthouse | 60 | 1.3 | 2.6 | 2.7 | 9 | 17 | 80 | 89 | 0 | 0 | 0.05 | 0.27 | 1.5 | 0.3 | 0 | 0 |
| 1 | round-beacon | 60 | 2.9 | 7.7 | 13.6 | 68 | 658 | 760 | 830 | 0 | 0 | 0.23 | 0.3 | 13.8 | 0.9 | 0 | 0 |
| 1 | round-milkwood | 60 | 1.2 | 6 | 11 | 34 | 86 | 94 | 106 | 0 | 0 | 0.18 | 0.03 | 1.8 | 0.4 | 0 | 0 |
| 1 | round-wreck | 60 | 1.7 | 11.5 | 17 | 39 | 52 | 80 | 89 | 0 | 0 | 0.28 | 0.03 | 1.5 | 0.3 | 0 | 0 |
| 1 | round-boat | 60 | 6 | 9 | 11.3 | 52 | 206 | 399 | 477 | 0 | 0 | 0.19 | 0.03 | 8 | 0.7 | 0 | 0 |
| 1 | round-pool | 60 | 5 | 10 | 15 | 87 | 151 | 183 | 202 | 0 | 0 | 0.25 | 0.03 | 3.4 | 16.5 | 0 | 0 |
| 1 | through-penguins | 60 | 6.8 | 13.8 | 16.8 | 265 | 404 | 335 | 579 | 0 | 0 | 0.28 | 4.72 | 9.6 | 23.6 | 0 | 0 |
| 42 | walk-beach | 60 | 1 | 2.2 | 2.3 | 12 | 20 | 0 | 0 | 0 | 0 | 0.04 | 0.18 | 0 | 0 | 0 | 0 |
| 42 | run-beach | 60 | 5.1 | 6.4 | 6.5 | 43 | 51 | 105 | 108 | 0 | 0 | 0.11 | 1.58 | 1.8 | 0.9 | 0 | 0 |
| 42 | reverse | 60 | 4.9 | 6.3 | 6.3 | 20 | 21 | 138 | 139 | 0 | 0 | 0.11 | 2.93 | 2.3 | 0.5 | 0 | 0 |
| 42 | strafe-turn | 60 | 5.8 | 6.2 | 6.2 | 24 | 26 | 191 | 192 | 0 | 0 | 0.1 | 2.37 | 3.2 | 0.4 | 0 | 0 |
| 42 | stop-start | 60 | 6.2 | 6.5 | 6.6 | 39 | 43 | 40 | 70 | 0 | 0 | 0.11 | 2.32 | 1.2 | 0 | 0 | 0 |
| 42 | hop | 60 | 10.1 | 10.3 | 10.4 | 133 | 134 | 115 | 115 | 0 | 0 | 0.17 | 2.2 | 1.9 | 0.3 | 0 | 0 |
| 42 | uphill-run | 60 | 6.4 | 9 | 11.6 | 147 | 210 | 187 | 245 | 0 | 0 | 0.19 | 15.65 | 4.1 | 0.7 | 0 | 0 |
| 42 | downhill-run | 60 | 5.5 | 8.1 | 10.5 | 130 | 288 | 126 | 152 | 0 | 0 | 0.17 | 1.5 | 2.5 | 1.1 | 0 | 0 |
| 42 | into-water | 60 | 2.2 | 3.2 | 3.7 | 13 | 58 | 109 | 165 | 0 | 0 | 0.06 | 0.03 | 2.8 | 0.3 | 0 | 0 |
| 42 | swim-turn | 60 | 1.8 | 2 | 2.1 | 7 | 7 | 60 | 60 | 0 | 0 | 0.04 | 0.4 | 1 | 0.1 | 0 | 0 |
| 42 | orbit-fast | 60 | 62.4 | 76.2 | 80.5 | 626 | 1407 | 1449 | 1524 | 0 | 0 | 1.34 | 3.43 | 25.4 | 0 | 0 | 0 |
| 42 | orbit-while-running | 60 | 8.6 | 15.8 | 17 | 153 | 263 | 292 | 302 | 0 | 0 | 0.28 | 5.07 | 5 | 0.7 | 0 | 0 |
| 42 | zoom | 60 | 13.2 | 23.7 | 38.3 | 731 | 1379 | 0 | 0 | 0 | 0 | 0.64 | 3.18 | 0 | 0 | 0 | 0 |
| 42 | idle-sit | 60 | 0.2 | 0.5 | 0.9 | 1 | 5 | 14 | 15 | 0 | 0 | 0.01 | 0.03 | 0.2 | 0 | 0 | 0 |
| 42 | past-trunks | 60 | 9.1 | 15.6 | 21.6 | 329 | 460 | 725 | 820 | 0 | 0 | 0.36 | 8.75 | 13.7 | 22.7 | 0 | 0 |
| 42 | weave-trunks | 60 | 7.6 | 10.9 | 12.6 | 80 | 188 | 773 | 942 | 0 | 0 | 0.21 | 13.88 | 15.7 | 2.7 | 0 | 0 |
| 42 | at-boulder | 60 | 8 | 27.9 | 37.5 | 115 | 150 | 161 | 168 | 0 | 0 | 0.62 | 0.03 | 2.8 | 0.9 | 0 | 0 |
| 42 | round-boulder | 60 | 2.7 | 3.7 | 4.5 | 59 | 116 | 132 | 145 | 0 | 0 | 0.07 | 10.38 | 2.4 | 2.1 | 0 | 0 |
| 42 | round-lighthouse | 60 | 3.8 | 5.5 | 6.9 | 60 | 139 | 191 | 211 | 0 | 0 | 0.12 | 9.85 | 3.5 | 5.1 | 0 | 0 |
| 42 | round-beacon | 60 | 2 | 4.3 | 8.4 | 67 | 217 | 268 | 616 | 0 | 0 | 0.14 | 0.48 | 10.3 | 0.7 | 0 | 0 |
| 42 | round-milkwood | 60 | 6.3 | 18.8 | 3056.6 | 1199 | 183226 | 342 | 160142 | 4 | 4 | 50.94 | 4.28 | 2669 | 0.3 | 0 | 0 |
| 42 | round-wreck | 60 | 3 | 12.3 | 18.5 | 45 | 59 | 84 | 89 | 0 | 0 | 0.31 | 0.03 | 1.5 | 0.3 | 0 | 0 |
| 42 | round-boat | 60 | 1.3 | 3.1 | 3.2 | 8 | 9 | 80 | 89 | 0 | 0 | 0.05 | 0.03 | 1.5 | 0.3 | 0 | 0 |
| 42 | round-pool | 60 | 1.4 | 8.6 | 12.6 | 28 | 39 | 80 | 89 | 0 | 0 | 0.21 | 0.03 | 1.5 | 0.3 | 0 | 0 |
| 42 | through-penguins | 60 | 7.3 | 11 | 12.7 | 206 | 309 | 325 | 339 | 0 | 0 | 0.21 | 1.07 | 5.7 | 27.6 | 0 | 0 |
| 128 | walk-beach | 60 | 1.3 | 2.5 | 2.6 | 7 | 8 | 0 | 0 | 0 | 0 | 0.04 | 0.17 | 0 | 0 | 0 | 0 |
| 128 | run-beach | 60 | 5.1 | 6.4 | 6.5 | 43 | 51 | 105 | 108 | 0 | 0 | 0.11 | 1.58 | 1.8 | 0.9 | 0 | 0 |
| 128 | reverse | 60 | 4.9 | 6.3 | 6.3 | 20 | 21 | 138 | 139 | 0 | 0 | 0.11 | 2.93 | 2.3 | 0.5 | 0 | 0 |
| 128 | strafe-turn | 60 | 5.8 | 6.1 | 6.2 | 24 | 26 | 191 | 192 | 0 | 0 | 0.1 | 2.37 | 3.2 | 0.4 | 0 | 0 |
| 128 | stop-start | 60 | 6.2 | 6.5 | 6.6 | 39 | 43 | 40 | 70 | 0 | 0 | 0.11 | 2.32 | 1.2 | 0 | 0 | 0 |
| 128 | hop | 60 | 10.1 | 10.3 | 10.4 | 133 | 134 | 115 | 115 | 0 | 0 | 0.17 | 2.2 | 1.9 | 0.3 | 0 | 0 |
| 128 | uphill-run | 60 | 5.6 | 8.4 | 11.2 | 138 | 229 | 139 | 162 | 0 | 0 | 0.19 | 12 | 2.7 | 1 | 0 | 0 |
| 128 | downhill-run | 60 | 4.1 | 6.7 | 10.2 | 95 | 217 | 75 | 96 | 0 | 0 | 0.17 | 2.02 | 1.6 | 0.1 | 0 | 0 |
| 128 | into-water | 60 | 2.3 | 3.3 | 3.7 | 14 | 50 | 109 | 160 | 0 | 0 | 0.06 | 2.1 | 2.7 | 0.2 | 0 | 0 |
| 128 | swim-turn | 60 | 1.8 | 2 | 2.1 | 7 | 7 | 60 | 60 | 0 | 0 | 0.04 | 0.4 | 1 | 0.1 | 0 | 0 |
| 128 | orbit-fast | 60 | 62.4 | 76.2 | 80.5 | 627 | 1407 | 1449 | 1524 | 0 | 0 | 1.34 | 3.43 | 25.4 | 0 | 0 | 0 |
| 128 | orbit-while-running | 60 | 8.5 | 15.8 | 17 | 153 | 263 | 292 | 302 | 0 | 0 | 0.28 | 5.07 | 5 | 0.7 | 0 | 0 |
| 128 | zoom | 60 | 13.2 | 23.7 | 38.3 | 731 | 1379 | 0 | 0 | 0 | 0 | 0.64 | 3.18 | 0 | 0 | 0 | 0 |
| 128 | idle-sit | 60 | 0.2 | 0.5 | 0.9 | 1 | 5 | 14 | 15 | 0 | 0 | 0.01 | 0.03 | 0.2 | 0 | 0 | 0 |
| 128 | past-trunks | 60 | 11.1 | 27.4 | 914.8 | 1009 | 52056 | 849 | 29101 | 4 | 4 | 15.25 | 9.25 | 485 | 2.7 | 0 | 0 |
| 128 | weave-trunks | 60 | 4.7 | 6.5 | 8.2 | 53 | 93 | 522 | 600 | 0 | 0 | 0.14 | 0.03 | 10 | 10.1 | 0 | 0 |
| 128 | at-boulder | 60 | 8.4 | 28.1 | 37.6 | 113 | 122 | 133 | 146 | 0 | 0 | 0.63 | 0.03 | 2.4 | 4.4 | 0 | 0 |
| 128 | round-boulder | 60 | 2.2 | 3.9 | 4.3 | 24 | 93 | 154 | 169 | 0 | 0 | 0.07 | 11.92 | 2.8 | 0.7 | 0 | 0 |
| 128 | round-lighthouse | 60 | 2.9 | 4.4 | 4.9 | 35 | 115 | 132 | 143 | 0 | 0 | 0.08 | 11.88 | 2.4 | 1.6 | 0 | 0 |
| 128 | round-beacon | 60 | 2 | 4.8 | 8.4 | 63 | 257 | 263 | 618 | 0 | 0 | 0.14 | 0.48 | 10.3 | 0.7 | 0 | 0 |
| 128 | round-milkwood | 60 | 1.3 | 3.5 | 7.9 | 25 | 118 | 239 | 710 | 0 | 0 | 0.13 | 0.08 | 11.8 | 0.7 | 0 | 0 |
| 128 | round-wreck | 60 | 2.5 | 19.7 | 29.5 | 72 | 93 | 80 | 89 | 0 | 0 | 0.49 | 0.03 | 1.5 | 0.3 | 0 | 0 |
| 128 | round-boat | 60 | 2.2 | 2.7 | 3.5 | 20 | 42 | 83 | 89 | 0 | 0 | 0.06 | 2.42 | 1.5 | 0.3 | 0 | 0 |
| 128 | round-pool | 60 | 5 | 8.3 | 13.9 | 98 | 240 | 344 | 345 | 0 | 0 | 0.23 | 11.4 | 5.7 | 6 | 0 | 0 |
| 128 | through-penguins | 60 | 6.1 | 7.7 | 9.6 | 48 | 68 | 73 | 88 | 0 | 0 | 0.16 | 0.03 | 1.5 | 0 | 0 | 0 |
| 755 | walk-beach | 60 | 5.9 | 22.4 | 28.2 | 80 | 91 | 0 | 0 | 0 | 0 | 0.47 | 0.03 | 0 | 0 | 0 | 0 |
| 755 | run-beach | 60 | 5 | 6.5 | 15.1 | 164 | 496 | 47 | 255 | 0 | 0 | 0.25 | 2.43 | 4.2 | 0.3 | 0 | 0 |
| 755 | reverse | 60 | 4.9 | 6.3 | 6.3 | 20 | 21 | 138 | 139 | 0 | 0 | 0.11 | 2.93 | 2.3 | 0.5 | 0 | 0 |
| 755 | strafe-turn | 60 | 6 | 9.4 | 11.5 | 119 | 241 | 205 | 269 | 0 | 0 | 0.19 | 4.53 | 4.5 | 0.4 | 0 | 0 |
| 755 | stop-start | 60 | 6.2 | 6.6 | 7.1 | 40 | 46 | 41 | 70 | 0 | 0 | 0.12 | 6.33 | 1.2 | 0 | 0 | 0 |
| 755 | hop | 60 | 10.1 | 10.3 | 10.4 | 133 | 134 | 115 | 115 | 0 | 0 | 0.17 | 2.2 | 1.9 | 0.3 | 0 | 0 |
| 755 | uphill-run | 60 | 6.6 | 9.9 | 14.3 | 196 | 316 | 242 | 450 | 0 | 0 | 0.24 | 4.6 | 7.5 | 23.4 | 0 | 0 |
| 755 | downhill-run | 60 | 7 | 23.3 | 30.4 | 241 | 485 | 685 | 1112 | 0 | 0 | 0.51 | 0.47 | 18.5 | 24.7 | 0 | 0 |
| 755 | into-water | 60 | 2.9 | 4.2 | 5.2 | 26 | 94 | 125 | 163 | 0 | 0 | 0.09 | 5.12 | 2.7 | 0.5 | 0 | 0 |
| 755 | swim-turn | 60 | 1.8 | 2 | 2.1 | 7 | 7 | 60 | 60 | 0 | 0 | 0.04 | 0.4 | 1 | 0.1 | 0 | 0 |
| 755 | orbit-fast | 60 | 62.4 | 76.2 | 80.5 | 613 | 1407 | 1449 | 1524 | 0 | 0 | 1.34 | 3.43 | 25.4 | 0 | 0 | 0 |
| 755 | orbit-while-running | 60 | 11.7 | 16.6 | 223.5 | 361 | 7029 | 302 | 4027 | 3 | 3 | 3.72 | 2.2 | 67.1 | 0.7 | 0 | 0 |
| 755 | zoom | 60 | 13.2 | 23.7 | 38.3 | 731 | 1379 | 0 | 0 | 0 | 0 | 0.64 | 3.18 | 0 | 0 | 0 | 0 |
| 755 | idle-sit | 60 | 0.2 | 0.5 | 0.9 | 1 | 5 | 14 | 15 | 0 | 0 | 0.01 | 0.03 | 0.2 | 0 | 0 | 0 |
| 755 | past-trunks | 60 | 11.1 | 17.4 | 22.6 | 318 | 481 | 740 | 897 | 0 | 0 | 0.38 | 8.43 | 15 | 24.5 | 0 | 0 |
| 755 | weave-trunks | 60 | 3 | 7.6 | 11.5 | 78 | 517 | 601 | 757 | 0 | 0 | 0.19 | 0.22 | 12.6 | 1.1 | 0 | 0 |
| 755 | at-boulder | 60 | 8.3 | 21 | 28.1 | 109 | 141 | 137 | 152 | 0 | 0 | 0.47 | 0.03 | 2.5 | 0.5 | 0 | 0 |
| 755 | round-boulder | 60 | 4.5 | 5.7 | 5.8 | 57 | 119 | 181 | 185 | 0 | 0 | 0.1 | 9.87 | 3.1 | 11 | 0 | 0 |
| 755 | round-lighthouse | 60 | 1.2 | 2.4 | 2.5 | 8 | 17 | 76 | 83 | 0 | 0 | 0.04 | 0.28 | 1.4 | 0.3 | 0 | 0 |
| 755 | round-beacon | 60 | 2.2 | 5.8 | 8.8 | 43 | 243 | 344 | 622 | 0 | 0 | 0.15 | 0.52 | 10.4 | 0.6 | 0 | 0 |
| 755 | round-milkwood | 60 | 8.3 | 19.7 | 28.5 | 591 | 1117 | 843 | 1332 | 0 | 0 | 0.48 | 7.23 | 22.2 | 0.5 | 0 | 0 |
| 755 | round-wreck | 60 | 2.4 | 18.4 | 27.7 | 68 | 88 | 80 | 89 | 0 | 0 | 0.46 | 0.03 | 1.5 | 0.3 | 0 | 0 |
| 755 | round-boat | 60 | 1.3 | 5.1 | 7.1 | 13 | 21 | 80 | 89 | 0 | 0 | 0.12 | 0.03 | 1.5 | 0.3 | 0 | 0 |
| 755 | round-pool | 60 | 2.6 | 4.1 | 4.7 | 67 | 101 | 96 | 101 | 0 | 0 | 0.08 | 6.63 | 1.7 | 10.2 | 0 | 0 |
| 755 | through-penguins | 60 | 7.5 | 13.5 | 19.9 | 277 | 393 | 305 | 345 | 0 | 0 | 0.33 | 3.7 | 5.8 | 36.5 | 0 | 0 |
| 889 | walk-beach | 60 | 1 | 2.2 | 2.3 | 12 | 20 | 0 | 0 | 0 | 0 | 0.04 | 0.18 | 0 | 0 | 0 | 0 |
| 889 | run-beach | 60 | 5.1 | 7.5 | 7.6 | 27 | 32 | 33 | 43 | 0 | 0 | 0.13 | 0.33 | 0.7 | 0.3 | 0 | 0 |
| 889 | reverse | 60 | 4.9 | 6.3 | 6.3 | 20 | 21 | 138 | 139 | 0 | 0 | 0.11 | 2.93 | 2.3 | 0.5 | 0 | 0 |
| 889 | strafe-turn | 60 | 5.8 | 6.1 | 6.2 | 24 | 26 | 191 | 192 | 0 | 0 | 0.1 | 2.37 | 3.2 | 0.4 | 0 | 0 |
| 889 | stop-start | 60 | 6.3 | 7.5 | 7.7 | 33 | 38 | 41 | 70 | 0 | 0 | 0.13 | 0.33 | 1.2 | 0 | 0 | 0 |
| 889 | hop | 60 | 10.1 | 10.3 | 10.4 | 133 | 134 | 115 | 115 | 0 | 0 | 0.17 | 2.2 | 1.9 | 0.3 | 0 | 0 |
| 889 | uphill-run | 60 | 5.3 | 7.6 | 15.3 | 83 | 487 | 148 | 164 | 0 | 0 | 0.26 | 4.02 | 2.7 | 3.3 | 0 | 0 |
| 889 | downhill-run | 60 | 3.1 | 6.4 | 6.7 | 23 | 36 | 59 | 82 | 0 | 0 | 0.11 | 0.3 | 1.4 | 0 | 0 | 0 |
| 889 | into-water | 60 | 2.3 | 3.3 | 3.7 | 15 | 94 | 109 | 163 | 0 | 0 | 0.06 | 0.03 | 2.7 | 0.3 | 0 | 0 |
| 889 | swim-turn | 60 | 1.8 | 2 | 2.1 | 7 | 7 | 60 | 60 | 0 | 0 | 0.04 | 0.4 | 1 | 0.1 | 0 | 0 |
| 889 | orbit-fast | 60 | 62.4 | 76.2 | 80.5 | 621 | 1407 | 1449 | 1524 | 0 | 0 | 1.34 | 3.43 | 25.4 | 0 | 0 | 0 |
| 889 | orbit-while-running | 60 | 9.6 | 20.2 | 22.5 | 163 | 702 | 345 | 360 | 0 | 0 | 0.37 | 5.02 | 6 | 0.7 | 0 | 0 |
| 889 | zoom | 60 | 13.2 | 23.7 | 38.3 | 731 | 1379 | 0 | 0 | 0 | 0 | 0.64 | 3.18 | 0 | 0 | 0 | 0 |
| 889 | idle-sit | 60 | 0.2 | 0.5 | 0.9 | 1 | 5 | 14 | 15 | 0 | 0 | 0.01 | 0.03 | 0.2 | 0 | 0 | 0 |
| 889 | past-trunks | 60 | 10.2 | 16.8 | 30.1 | 320 | 764 | 757 | 869 | 0 | 0 | 0.5 | 6.25 | 14.5 | 13.7 | 0 | 0 |
| 889 | weave-trunks | 60 | 6.9 | 10.1 | 12.4 | 51 | 92 | 819 | 1008 | 0 | 0 | 0.21 | 11.4 | 16.8 | 3.9 | 0 | 0 |
| 889 | at-boulder | 60 | 8.1 | 28.6 | 38.4 | 113 | 125 | 0 | 4 | 0 | 0 | 0.64 | 0.03 | 0.1 | 0 | 0 | 0 |
| 889 | round-boulder | 60 | 2.8 | 8 | 14.1 | 110 | 295 | 155 | 342 | 0 | 0 | 0.24 | 11.73 | 5.7 | 8.9 | 0 | 0 |
| 889 | round-lighthouse | 60 | 1.1 | 2.4 | 2.5 | 8 | 15 | 75 | 83 | 0 | 0 | 0.04 | 0.28 | 1.4 | 0.3 | 0 | 0 |
| 889 | round-beacon | 60 | 2.2 | 5.9 | 8.8 | 42 | 240 | 342 | 622 | 0 | 0 | 0.15 | 0.52 | 10.4 | 0.6 | 0 | 0 |
| 889 | round-milkwood | 60 | 1.4 | 3.2 | 7.1 | 10 | 159 | 134 | 657 | 0 | 0 | 0.12 | 0.03 | 11 | 0.7 | 0 | 0 |
| 889 | round-wreck | 60 | 2.9 | 21.3 | 32 | 78 | 101 | 80 | 89 | 0 | 0 | 0.53 | 0.03 | 1.5 | 0.3 | 0 | 0 |
| 889 | round-boat | 60 | 3.8 | 4.4 | 5.8 | 47 | 108 | 164 | 173 | 0 | 0 | 0.1 | 11.07 | 2.9 | 8.7 | 0 | 0 |
| 889 | round-pool | 60 | 1.6 | 2.8 | 2.8 | 5 | 12 | 83 | 91 | 0 | 0 | 0.05 | 0.27 | 1.5 | 0.4 | 0 | 0 |
| 889 | through-penguins | 60 | 16.6 | 30.1 | 241.6 | 744 | 13799 | 797 | 8973 | 2 | 2 | 4.03 | 9.42 | 149.5 | 29.2 | 0 | 0 |
| 2026 | walk-beach | 60 | 4.8 | 5.5 | 6.1 | 71 | 114 | 165 | 171 | 0 | 0 | 0.1 | 0.03 | 2.8 | 4.7 | 0 | 0 |
| 2026 | run-beach | 60 | 8.4 | 14.6 | 15.7 | 305 | 447 | 160 | 164 | 0 | 0 | 0.26 | 2.13 | 2.7 | 15.4 | 0 | 0 |
| 2026 | reverse | 60 | 4.9 | 6.3 | 6.3 | 20 | 21 | 138 | 139 | 0 | 0 | 0.11 | 2.93 | 2.3 | 0.5 | 0 | 0 |
| 2026 | strafe-turn | 60 | 5.7 | 6.1 | 6.2 | 24 | 26 | 190 | 192 | 0 | 0 | 0.1 | 2.37 | 3.2 | 0.4 | 0 | 0 |
| 2026 | stop-start | 60 | 7 | 12 | 14 | 145 | 295 | 142 | 155 | 0 | 0 | 0.23 | 4.95 | 2.6 | 14.6 | 0 | 0 |
| 2026 | hop | 60 | 10.1 | 10.4 | 10.7 | 133 | 135 | 27 | 27 | 0 | 0 | 0.18 | 1.18 | 0.5 | 0.2 | 0 | 0 |
| 2026 | uphill-run | 60 | 6.2 | 9.2 | 14.5 | 200 | 278 | 191 | 200 | 0 | 0 | 0.24 | 15.6 | 3.3 | 35.2 | 0 | 0 |
| 2026 | downhill-run | 60 | 6.3 | 8.6 | 13.5 | 143 | 204 | 135 | 228 | 0 | 0 | 0.22 | 5.22 | 3.8 | 1.2 | 0 | 0 |
| 2026 | into-water | 60 | 2.2 | 3.2 | 3.5 | 14 | 95 | 107 | 115 | 0 | 0 | 0.06 | 2.1 | 1.9 | 0.3 | 0 | 0 |
| 2026 | swim-turn | 60 | 1.8 | 2 | 2.1 | 7 | 7 | 60 | 60 | 0 | 0 | 0.03 | 0.4 | 1 | 0.1 | 0 | 0 |
| 2026 | orbit-fast | 60 | 62.4 | 76.2 | 80.5 | 636 | 1407 | 1449 | 1524 | 0 | 0 | 1.34 | 3.43 | 25.4 | 0 | 0 | 0 |
| 2026 | orbit-while-running | 60 | 8.7 | 16.1 | 17.4 | 153 | 263 | 292 | 302 | 0 | 0 | 0.29 | 5.07 | 5 | 0.7 | 0 | 0 |
| 2026 | zoom | 60 | 13.2 | 23.7 | 38.3 | 731 | 1379 | 0 | 0 | 0 | 0 | 0.64 | 3.18 | 0 | 0 | 0 | 0 |
| 2026 | idle-sit | 60 | 0.2 | 0.5 | 0.9 | 0 | 5 | 14 | 14 | 0 | 0 | 0.01 | 0.03 | 0.2 | 0 | 0 | 0 |
| 2026 | past-trunks | 60 | 11.7 | 19.7 | 21.9 | 264 | 477 | 809 | 892 | 0 | 0 | 0.36 | 4.83 | 14.9 | 26.4 | 0 | 0 |
| 2026 | weave-trunks | 60 | 5 | 10.5 | 13 | 72 | 149 | 539 | 674 | 0 | 0 | 0.22 | 9.98 | 11.2 | 1.8 | 0 | 0 |
| 2026 | at-boulder | 60 | 8.4 | 28.4 | 38.1 | 113 | 128 | 169 | 178 | 0 | 0 | 0.63 | 0.03 | 3 | 1.5 | 0 | 0 |
| 2026 | round-boulder | 60 | 2.2 | 2.6 | 2.8 | 17 | 20 | 100 | 109 | 0 | 0 | 0.05 | 8.45 | 1.8 | 0.3 | 0 | 0 |
| 2026 | round-lighthouse | 60 | 3.6 | 4.5 | 5.8 | 61 | 133 | 159 | 170 | 0 | 0 | 0.1 | 10.05 | 2.8 | 5.6 | 0 | 0 |
| 2026 | round-beacon | 60 | 2 | 4.9 | 8.4 | 63 | 259 | 263 | 618 | 0 | 0 | 0.14 | 0.48 | 10.3 | 0.7 | 0 | 0 |
| 2026 | round-milkwood | 60 | 6.1 | 15.9 | 30 | 409 | 999 | 357 | 884 | 0 | 0 | 0.5 | 5.12 | 14.7 | 0.3 | 0 | 0 |
| 2026 | round-wreck | 60 | 1.3 | 10.5 | 15.8 | 39 | 51 | 80 | 89 | 0 | 0 | 0.26 | 0.03 | 1.5 | 0.3 | 0 | 0 |
| 2026 | round-boat | 60 | 6.1 | 9.8 | 12.1 | 75 | 279 | 452 | 720 | 0 | 0 | 0.2 | 7.5 | 12 | 0.9 | 0 | 0 |
| 2026 | round-pool | 60 | 5.3 | 9.8 | 14.8 | 50 | 181 | 242 | 307 | 0 | 0 | 0.25 | 0.03 | 5.1 | 1.7 | 0 | 0 |
| 2026 | through-penguins | 60 | 7.5 | 14.7 | 16.6 | 293 | 532 | 139 | 243 | 0 | 0 | 0.28 | 3.88 | 4.1 | 12.8 | 0 | 0 |

### Placement: animal homes against landmark zones (gap in metres, negative is inside)

| seed | class | nearest | gap |
|---|---|---|---|
| 1847 | penguin | boat | 25.4 |
| 1847 | seal | wreck | 1.6 |
| 1847 | tortoise | home-lantern | 7.1 |
| 1847 | oystercatcher | home-lantern | 6.5 |
| 1 | penguin | home-lantern | 19.5 |
| 1 | seal | lighthouse | 10.3 |
| 1 | tortoise | home-lantern | 3.8 |
| 1 | oystercatcher | home-lantern | 8 |
| 42 | penguin | wreck | 14.6 |
| 42 | seal | beacon | 24.9 |
| 42 | tortoise | home-lantern | 1.9 |
| 42 | oystercatcher | home-lantern | 13.3 |
| 128 | penguin | boat | 0.4 |
| 128 | seal | beacon | 26.1 |
| 128 | tortoise | home-lantern | 2.6 |
| 128 | oystercatcher | home-lantern | 13 |
| 755 | penguin | boat | -7.8 |
| 755 | seal | pool | 14.4 |
| 755 | tortoise | home-lantern | 5 |
| 755 | oystercatcher | home-lantern | 8.1 |
| 889 | penguin | boat | -6.6 |
| 889 | seal | boat | 2.9 |
| 889 | tortoise | home-lantern | 5.4 |
| 889 | oystercatcher | home-lantern | 13 |
| 2026 | penguin | milkwood | 9.1 |
| 2026 | seal | pool | 11.4 |
| 2026 | tortoise | home-lantern | 3.3 |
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
