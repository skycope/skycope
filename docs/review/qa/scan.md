# QA scan

Seeds 1847, 1, 42, 128, 755, 889, 2026. 69 distinct findings (21 severity 3, 20 severity 2), 0 not in the known list. Regenerate: `node scripts/qa-scan.mjs`.

## Findings, worst first

| S | rule / class | seeds | register | what |
|---|---|---|---|---|
| 3 | floating/penguin | 7/7 @30,60,120Hz | QA-05 | penguin afloat rides on top of the water: its underside is at or above the surface in 39% of its frames at sea (up to 0.35 m clear), so the whole body shows dry (seed 1847 at -17.4, 0.2, 39.1) |
| 3 | floating/seal | 7/7 @30,60,120Hz | QA-04 | seal swims with only 41% of its height under water: it lies on the sea as on a rock, body dry (a swimming seal shows its head and back) |
| 3 | heading-snap/standing-gull | 7/7 @30,60,120Hz | QA-07 | standing-gull turned more than 50° in a single frame 61× at 60 Hz (first: -57° at t=5.68s) (seed 1847 at 25.5, 0.0, 7.6) |
| 3 | jolt/wisp | 7/7 @30,60,120Hz | QA-16 | the wisp's velocity jolted (over 90 m/s², 0.6 m/s in a frame) 48× at 60 Hz (first: stop, mode lead→lead, t=6.3s, step 0.01 m) (seed 1847 at -9.5, 1.7, 39.3) |
| 3 | seam/bark-along | 7/7 | QA-22 | the bark pattern slips along the trunk at 1599 of 1608 segment joins (99%), by up to 74.0 m of pattern: each segment measures "along" on its own axis from the world origin, so any bend restarts the bark (seed 1847 at 90.6, 16.0, 79.9) |
| 3 | seam/bark-round | 7/7 | QA-22 | the bark pattern jumps round the trunk at 1198 of 1608 joins (75%), by up to 45.7 cm: each segment scales its circle by its own base radius and its own roll, and the taper is left out (seed 1847 at 90.6, 16.0, 79.9) |
| 3 | camera-hitch/camera:past-trunks | 5/7 @60,120Hz | QA-03 | past-trunks @60 Hz: the lens jolted (over 54 m/s²) 6× (worst 1.58 m/s in one frame at t=4.55s, when the cat itself stepped 0.057 m) |
| 3 | camera-hitch/camera:weave-trunks | 4/7 @60Hz | QA-03 | weave-trunks @60 Hz: the lens jolted (over 54 m/s²) 12× (worst 8.44 m/s in one frame at t=5.67s, when the cat itself stepped 0.014 m) |
| 3 | placement/penguin | 4/7 | QA-19 | the penguins live inside the wreck's zone (their ground overlaps it by 11.7 m): animals stand among its parts and a chase ends in them (seed 1847 at -5.1, 0.0, 36.2) |
| 3 | camera-hitch/camera:round-milkwood | 3/7 @60Hz | QA-03 | round-milkwood @60 Hz: the lens jolted (over 54 m/s²) 20× (worst 120.26 m/s in one frame at t=3.62s, when the cat itself stepped 0.016 m) |
| 3 | camera-hitch/camera:through-penguins | 2/7 @30,60,120Hz | QA-03 | through-penguins @120 Hz: the lens jolted (over 54 m/s²) 36× (worst 112.63 m/s in one frame at t=5.17s, when the cat itself stepped 0.005 m) |
| 3 | placement/seal | 2/7 | QA-19 | the seals live inside the pool's zone (their ground overlaps it by 6.5 m): animals stand among its parts and a chase ends in them (seed 1 at 128.1, 0.0, 100.5) |
| 3 | teleport/penguin | 2/7 @60Hz | QA-05 | penguin jumped 1.51 m in one frame 5× at 60 Hz (first: instance 6 at t=68.82s, -9.4,-0.12,28.6 → -9.4,1.4,28.6, 74 m from the eye) (seed 42 at -9.4, 1.4, 28.6) |
| 3 | camera-hitch/camera:orbit-while-running | 1/7 @60Hz | QA-03 | orbit-while-running @60 Hz: the lens jolted (over 54 m/s²) 7× (worst 6.82 m/s in one frame at t=2.18s, when the cat itself stepped 0.054 m) |
| 3 | pop-in/fronds | 1/7 | QA-10 | fronds: 37% of instances are dropped below 26.5 px (from 50 m for the median one), the largest of them 26.5 px across, over the 2 px the rule allows |
| 3 | pop-in/litter-roots | 1/7 | QA-10 | litter-roots: 100% of instances end below 38.6 px (from 38 m for the median one), the largest of them 46.8 px across, over the 2 px the rule allows |
| 3 | pop-in/litter-twigs | 1/7 | QA-10 | litter-twigs: 100% of instances end below 34.9 px (from 30 m for the median one), the largest of them 35.8 px across, over the 2 px the rule allows |
| 3 | pop-in/reeds | 1/7 | QA-10 | reeds: 100% of instances end below 26.5 px (from 90 m for the median one), the largest of them 27.7 px across, over the 2 px the rule allows |
| 3 | pop-in/shoots | 1/7 | QA-10 | shoots: 17% of instances are thinned (the rest grow to cover) below 58.6 px (from 16 m for the median one), the largest of them 80.3 px across, over the 5 px the rule allows |
| 3 | pop-in/shrubs | 1/7 | QA-10 | shrubs: 100% of instances end below 39.2 px (from 75 m for the median one), the largest of them 49.1 px across, over the 2 px the rule allows |
| 3 | pop-in/turf | 1/7 | QA-10 | turf: 75% of instances are dropped below 55.6 px (from 42 m for the median one), the largest of them 69.6 px across, over the 2 px the rule allows |
| 2 | heading-snap/butterfly | 7/7 @30,60,120Hz | QA-07 | butterfly turned more than 50° in a single frame 51× at 60 Hz (first: -180° at t=6.35s) (seed 1847 at 58.6, 0.0, 44.9) |
| 2 | interaction/penguins × wet sand | 7/7 | QA-02 | penguins in wet sand: nothing answers at all (no ripple, wake, spray, wetness or sound) |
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
| 2 | overlap/seal | 1/7 @60Hz | QA-18 | two seals are within a fifth of a body length of each other, centre to centre, in 6% of frames (closest 0.03 body lengths): one inside another |
| 2 | pop-in/needles | 1/7 | QA-10 | needles: 53% of instances are dropped below 7.4 px (from 60 m for the median one), the largest of them 8.0 px across, over the 2 px the rule allows |
| 2 | pop-in/spike | 1/7 | QA-10 | spike: 100% of instances end below 9.1 px (from 95 m for the median one), the largest of them 9.4 px across, over the 2 px the rule allows |
| 2 | pop-in/succulents | 1/7 | QA-10 | succulents: 27% of instances are dropped below 22 px (from 75 m for the median one), the largest of them 9.5 px across, over the 2 px the rule allows |
| 2 | speed/oystercatcher | 1/7 @120Hz | QA-07 | oystercatcher reached 41.8 m/s at 120 Hz (instance 0 at t=855.98s, -9.27,0.43,41.53 → -9.28,0.08,41.53 in one frame); a real one tops out near 16.0 m/s (22.4 drawn) (seed 1847 at -9.3, 0.1, 41.5) |
| 1 | bulk/dolphin | 7/7 |  | dolphin body is 56.0 litres at life size; a real dusky / common dolphin weighs 70–150 kg: thin (0.89× the least it should displace) |
| 1 | buried/crab | 7/7 @30,60,120Hz |  | crab was 3.92 m inside the ground or a rock (18.1% of frames): it walks through what the cat walks over (seed 1847 at 127.0, 0.5, 69.8) |
| 1 | buried/flowers | 7/7 |  | 17 of 19109 flowers instances lie wholly under a walkable surface (deepest 0.16 m): swallowed by a rock or a landmark's tile (seed 1847 at 81.8, 0.0, 46.7) |
| 1 | buried/ground-detail | 7/7 |  | 12 of 3730 ground-detail instances lie wholly under a walkable surface (deepest 13.08 m): swallowed by a rock or a landmark's tile (seed 1847 at 125.0, 0.0, 60.1) |
| 1 | interaction/boat × surf | 7/7 |  | boat in surf: answers with wake, sound, pose but not spray |
| 1 | interaction/boat × wet sand | 7/7 |  | boat in wet sand: answers with sound, pose but not print |
| 1 | interaction/penguins × shallows | 7/7 |  | penguins in shallows: answers with pose, ripple but not spray, sound |
| 1 | scale/cormorant-flock | 7/7 |  | cormorant-flock span is 0.68 m at life size (0.95 m drawn); a real Cape cormorant (flying) is 0.95–1.1 m |
| 1 | scale/gull-flock | 7/7 |  | gull-flock span is 0.89 m at life size (1.25 m drawn); a real kelp gull (soaring) is 1.25–1.42 m |
| 1 | under-gap/boat | 7/7 |  | boat: 73% of its base outline (206 of 284 columns) hangs above the terrain, worst 0.45 m (a candidate: an overhang reads the same; look at the sheet) (seed 1847 at 77.9, 0.0, 38.9) |
| 1 | under-gap/lighthouse | 7/7 |  | lighthouse: 20% of its base outline (203 of 996 columns) hangs above the terrain, worst 0.44 m (a candidate: an overhang reads the same; look at the sheet) (seed 1847 at 121.6, 0.0, 54.5) |
| 1 | under-gap/wreck | 7/7 |  | wreck: 27% of its base outline (236 of 873 columns) hangs above the terrain, worst 0.45 m (a candidate: an overhang reads the same; look at the sheet) (seed 1847 at -6.4, 0.0, 34.4) |
| 1 | buried/needles | 6/7 |  | 3 of 7878 needles instances lie wholly under a walkable surface (deepest 0.11 m): swallowed by a rock or a landmark's tile (seed 1847 at 81.8, 0.0, 46.5) |
| 1 | parts/milkwood | 6/7 |  | milkwood: a 0.32 m part (1 piece(s), places-foliage) touches nothing: 5 cm from the rest, 4.10 m above the ground (seed 1847 at 21.0, 12.5, 67.1) |
| 1 | interaction/cat × wet sand | 5/7 |  | cat never met wet sand in the probe (not measured) |
| 1 | buried/blades | 4/7 |  | 1 of 11047 blades instances lie wholly under a walkable surface (deepest 0.42 m): swallowed by a rock or a landmark's tile (seed 42 at 24.3, 0.0, 67.3) |
| 1 | interaction/seals × shallows | 4/7 |  | seals never met shallows in the probe (not measured) |
| 1 | buried/succulents | 3/7 |  | 1 of 2869 succulents instances lie wholly under a walkable surface (deepest 0.02 m): swallowed by a rock or a landmark's tile (seed 42 at 64.7, 0.0, 118.3) |
| 1 | speed/butterfly | 3/7 @60,120Hz |  | butterfly reached 27.4 m/s at 120 Hz (instance 13 at t=678.9s, 3.56,7.82,15.66 → 3.75,7.82,15.78 in one frame); a real one tops out near 5.0 m/s (7.0 drawn) (seed 1847 at 3.8, 7.8, 15.8) |
| 1 | buried/turf | 2/7 |  | 2 of 12607 turf instances lie wholly under a walkable surface (deepest 1.02 m): swallowed by a rock or a landmark's tile (seed 1847 at 17.9, 0.0, 74.2) |
| 1 | buried/shrubs | 1/7 |  | 1 of 6555 shrubs instances lie wholly under a walkable surface (deepest 0.04 m): swallowed by a rock or a landmark's tile (seed 128 at 76.1, 0.0, 115.0) |
| 1 | interaction/seals × surf | 1/7 |  | seals in surf: answers with pose, wet, wake, ripple but not spray, sound |
| 1 | pop-in/blades | 1/7 |  | blades: 90% of instances are dropped below 4.2 px (from 27 m for the median one), the largest of them 4.2 px across, over the 2 px the rule allows |
| 1 | pop-in/daisy | 1/7 |  | daisy: 50% of instances are thinned (the rest grow to cover) below 6.6 px (from 22 m for the median one), the largest of them 6.7 px across, over the 5 px the rule allows |
| 1 | pop-in/litter-stones | 1/7 |  | litter-stones: 100% of instances end below 4.8 px (from 30 m for the median one), the largest of them 6.1 px across, over the 2 px the rule allows |
| 1 | pop-in/pincushion | 1/7 |  | pincushion: 100% of instances end below 4.7 px (from 85 m for the median one), the largest of them 4.9 px across, over the 2 px the rule allows |
| 1 | pop-in/protea | 1/7 |  | protea: 100% of instances end below 4.7 px (from 86 m for the median one), the largest of them 5.1 px across, over the 2 px the rule allows |
| 1 | under-gap/milkwood | 1/7 |  | milkwood: 18% of its base outline (9 of 51 columns) hangs above the terrain, worst 0.43 m (a candidate: an overhang reads the same; look at the sheet) (seed 889 at 56.4, 0.0, 96.0) |

Known findings that did not show in this run (fixed, or outside what was run): QA-04 buried/seal; QA-04 speed/seal; QA-04 teleport/seal; QA-24 anchoring/wood; QA-24 anchoring/shoots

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
| cat | tide pool | true | sound ripple pose spray wet |  | 15 paw steps, 9 in water; the drawn water stands 0.29 m over the floor's middle (leg 0.28 m); declared still body pool, level 0.76; walker.water() there 0.76 |
| cat | shallows | true | pose spray sound ripple |  |  |
| cat | surf | true | pose spray sound ripple wake wet |  |  |
| cat | deep water | true | pose spray wake wet ripple |  |  |
| cat | wet sand | true | print sound ripple |  |  |
| seals | shallows | false | — | ripple spray sound |  |
| seals | surf | true | pose wet sound spray ripple wake |  | events here: splash; spray bursts 4; rings 6; wake frames 70 |
| seals | deep water | true | pose wet sound spray ripple wake |  | events here: splash; spray bursts 6; rings 10; wake frames 2770 |
| penguins | wet sand | true | pose ripple | print sound | events here: honk; spray bursts 0; rings 1; wake frames 0 |
| penguins | shallows | true | pose ripple | spray sound | events here: honk; spray bursts 0; rings 26; wake frames 0 |
| penguins | surf | true | pose wet sound spray ripple wake |  | events here: splash; spray bursts 10; rings 44; wake frames 2964 |
| penguins | deep water | true | pose wet sound spray ripple wake |  | events here: splash; spray bursts 7; rings 13; wake frames 515 |
| whale | deep water | true | pose spray sound wake ripple |  | 29 s at the surface; events blow, fluke; spray bursts 21; rings 0; wake frames 1240 |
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
| 1847 | 2 | 50057 | 0 | 0 | 93075 | 0 | 0 |
| 1847 | 2.5 | 49939 | 0 | 0 | 93075 | 0 | 0 |
| 1847 | 3.1 | 49539 | 0 | 0 | 93075 | 0 | 0 |
| 1847 | 3.9 | 48913 | 0 | 0 | 93075 | 0 | 0 |
| 1847 | 4.9 | 48037 | 0 | 0 | 93075 | 0 | 0 |
| 1847 | 6.1 | 47375 | 0 | 0 | 93075 | 0 | 0 |
| 1847 | 7.6 | 46881 | 0 | 0 | 93075 | 0 | 0 |
| 1847 | 9.5 | 43714 | 0 | 0 | 93075 | 0 | 0 |
| 1847 | 11.9 | 42735 | 0 | 0 | 93075 | 0 | 0 |
| 1847 | 14.9 | 41719 | 0 | 0 | 93075 | 0 | 0 |
| 1847 | 18.6 | 37869 | 0 | 0 | 77608 | 0 | 0 |
| 1847 | 23.3 | 35844 | 0 | 0 | 77608 | 0 | 0 |
| 1847 | 29.1 | 33025 | 0 | 0 | 77608 | 0 | 0 |
| 1847 | 36.4 | 29638 | 0 | 0 | 77608 | 0 | 0 |
| 1847 | 45.5 | 24913 | 0 | 0 | 77608 | 0 | 0 |
| 1847 | 56.8 | 20004 | 0 | 0 | 39663 | 0 | 0 |
| 1847 | 71.1 | 14626 | 0 | 0 | 39663 | 0 | 0 |
| 1847 | 88.8 | 10595 | 0 | 0 | 39663 | 0 | 0 |
| 1847 | 111 | 7306 | 0 | 0 | 26662 | 0 | 0 |
| 1847 | 138.8 | 4782 | 0 | 0 | 26662 | 0 | 0 |
| 1847 | 173.5 | 3169 | 0 | 0 | 26662 | 0 | 0 |
| 1847 | 216.8 | 1983 | 0 | 0 | 26662 | 0 | 0 |
| 1 | 0 | 42017 | 0 | 0 | 78760 | 0 | 0 |
| 1 | 2 | 41913 | 0 | 0 | 78760 | 0 | 0 |
| 1 | 2.5 | 41671 | 0 | 0 | 78760 | 0 | 0 |
| 1 | 3.1 | 41321 | 0 | 0 | 78760 | 0 | 0 |
| 1 | 3.9 | 40583 | 0 | 0 | 78760 | 0 | 0 |
| 1 | 4.9 | 39939 | 0 | 0 | 78760 | 0 | 0 |
| 1 | 6.1 | 39494 | 0 | 0 | 78760 | 0 | 0 |
| 1 | 7.6 | 39093 | 0 | 0 | 78760 | 0 | 0 |
| 1 | 9.5 | 35743 | 0 | 0 | 78760 | 0 | 0 |
| 1 | 11.9 | 35324 | 0 | 0 | 78760 | 0 | 0 |
| 1 | 14.9 | 34144 | 0 | 0 | 78760 | 0 | 0 |
| 1 | 18.6 | 29690 | 0 | 0 | 66281 | 0 | 0 |
| 1 | 23.3 | 27105 | 0 | 0 | 66281 | 0 | 0 |
| 1 | 29.1 | 24059 | 0 | 0 | 66281 | 0 | 0 |
| 1 | 36.4 | 20369 | 0 | 0 | 66281 | 0 | 0 |
| 1 | 45.5 | 16103 | 0 | 0 | 33077 | 0 | 0 |
| 1 | 56.8 | 11917 | 0 | 0 | 33077 | 0 | 0 |
| 1 | 71.1 | 8489 | 0 | 0 | 33077 | 0 | 0 |
| 1 | 88.8 | 6035 | 0 | 0 | 33077 | 0 | 0 |
| 1 | 111 | 3994 | 0 | 0 | 22060 | 0 | 0 |
| 1 | 138.8 | 2732 | 0 | 0 | 22060 | 0 | 0 |
| 1 | 173.5 | 1761 | 0 | 0 | 22060 | 0 | 0 |
| 1 | 216.8 | 1051 | 0 | 0 | 22060 | 0 | 0 |
| 42 | 0 | 41889 | 0 | 0 | 77921 | 0 | 0 |
| 42 | 2 | 41864 | 0 | 0 | 77921 | 0 | 0 |
| 42 | 2.5 | 41753 | 0 | 0 | 77921 | 0 | 0 |
| 42 | 3.1 | 41550 | 0 | 0 | 77921 | 0 | 0 |
| 42 | 3.9 | 41254 | 0 | 0 | 77921 | 0 | 0 |
| 42 | 4.9 | 40783 | 0 | 0 | 77921 | 0 | 0 |
| 42 | 6.1 | 40266 | 0 | 0 | 77921 | 0 | 0 |
| 42 | 7.6 | 39660 | 0 | 0 | 77921 | 0 | 0 |
| 42 | 9.5 | 36030 | 0 | 0 | 77921 | 0 | 0 |
| 42 | 11.9 | 35641 | 0 | 0 | 77921 | 0 | 0 |
| 42 | 14.9 | 34909 | 0 | 0 | 77921 | 0 | 0 |
| 42 | 18.6 | 30718 | 0 | 0 | 65237 | 0 | 0 |
| 42 | 23.3 | 29327 | 0 | 0 | 65237 | 0 | 0 |
| 42 | 29.1 | 27523 | 0 | 0 | 65237 | 0 | 0 |
| 42 | 36.4 | 25180 | 0 | 0 | 65237 | 0 | 0 |
| 42 | 45.5 | 21974 | 0 | 0 | 65237 | 0 | 0 |
| 42 | 56.8 | 18085 | 0 | 0 | 32617 | 0 | 0 |
| 42 | 71.1 | 13556 | 0 | 0 | 32617 | 0 | 0 |
| 42 | 88.8 | 9794 | 0 | 0 | 32617 | 0 | 0 |
| 42 | 111 | 6897 | 0 | 0 | 22664 | 0 | 0 |
| 42 | 138.8 | 4827 | 0 | 0 | 22664 | 0 | 0 |
| 42 | 173.5 | 3322 | 0 | 0 | 22664 | 0 | 0 |
| 42 | 216.8 | 2108 | 0 | 0 | 22664 | 0 | 0 |
| 128 | 0 | 49246 | 0 | 0 | 88067 | 0 | 0 |
| 128 | 2 | 48977 | 0 | 0 | 88067 | 0 | 0 |
| 128 | 2.5 | 48390 | 0 | 0 | 88067 | 0 | 0 |
| 128 | 3.1 | 47883 | 0 | 0 | 88067 | 0 | 0 |
| 128 | 3.9 | 47137 | 0 | 0 | 88067 | 0 | 0 |
| 128 | 4.9 | 46640 | 0 | 0 | 88067 | 0 | 0 |
| 128 | 6.1 | 45999 | 0 | 0 | 88067 | 0 | 0 |
| 128 | 7.6 | 45470 | 0 | 0 | 88067 | 0 | 0 |
| 128 | 9.5 | 41728 | 0 | 0 | 88067 | 0 | 0 |
| 128 | 11.9 | 41084 | 0 | 0 | 88067 | 0 | 0 |
| 128 | 14.9 | 40236 | 0 | 0 | 74128 | 0 | 0 |
| 128 | 18.6 | 34886 | 0 | 0 | 74128 | 0 | 0 |
| 128 | 23.3 | 32640 | 0 | 0 | 74128 | 0 | 0 |
| 128 | 29.1 | 28726 | 0 | 0 | 74128 | 0 | 0 |
| 128 | 36.4 | 24710 | 0 | 0 | 74128 | 0 | 0 |
| 128 | 45.5 | 20359 | 0 | 0 | 37462 | 0 | 0 |
| 128 | 56.8 | 15983 | 0 | 0 | 37462 | 0 | 0 |
| 128 | 71.1 | 11568 | 0 | 0 | 37462 | 0 | 0 |
| 128 | 88.8 | 8611 | 0 | 0 | 24746 | 0 | 0 |
| 128 | 111 | 6156 | 0 | 0 | 24746 | 0 | 0 |
| 128 | 138.8 | 4036 | 0 | 0 | 24746 | 0 | 0 |
| 128 | 173.5 | 2736 | 0 | 0 | 24746 | 0 | 0 |
| 128 | 216.8 | 1815 | 0 | 0 | 24746 | 0 | 0 |
| 755 | 0 | 29762 | 0 | 0 | 50020 | 0 | 0 |
| 755 | 2 | 29718 | 0 | 0 | 50020 | 0 | 0 |
| 755 | 2.5 | 29668 | 0 | 0 | 50020 | 0 | 0 |
| 755 | 3.1 | 29563 | 0 | 0 | 50020 | 0 | 0 |
| 755 | 3.9 | 29361 | 0 | 0 | 50020 | 0 | 0 |
| 755 | 4.9 | 29027 | 0 | 0 | 50020 | 0 | 0 |
| 755 | 6.1 | 28552 | 0 | 0 | 50020 | 0 | 0 |
| 755 | 7.6 | 27828 | 0 | 0 | 50020 | 0 | 0 |
| 755 | 9.5 | 24736 | 0 | 0 | 50020 | 0 | 0 |
| 755 | 11.9 | 24325 | 0 | 0 | 50020 | 0 | 0 |
| 755 | 14.9 | 23655 | 0 | 0 | 50020 | 0 | 0 |
| 755 | 18.6 | 20190 | 0 | 0 | 42744 | 0 | 0 |
| 755 | 23.3 | 19093 | 0 | 0 | 42744 | 0 | 0 |
| 755 | 29.1 | 17449 | 0 | 0 | 42744 | 0 | 0 |
| 755 | 36.4 | 15632 | 0 | 0 | 42744 | 0 | 0 |
| 755 | 45.5 | 13277 | 0 | 0 | 42744 | 0 | 0 |
| 755 | 56.8 | 11042 | 0 | 0 | 21367 | 0 | 0 |
| 755 | 71.1 | 8651 | 0 | 0 | 21367 | 0 | 0 |
| 755 | 88.8 | 6383 | 0 | 0 | 21367 | 0 | 0 |
| 755 | 111 | 4804 | 0 | 0 | 14273 | 0 | 0 |
| 755 | 138.8 | 3587 | 0 | 0 | 14273 | 0 | 0 |
| 755 | 173.5 | 2588 | 0 | 0 | 14273 | 0 | 0 |
| 755 | 216.8 | 1718 | 0 | 0 | 14273 | 0 | 0 |
| 889 | 0 | 30792 | 0 | 0 | 53589 | 0 | 0 |
| 889 | 2 | 30792 | 0 | 0 | 53589 | 0 | 0 |
| 889 | 2.5 | 30759 | 0 | 0 | 53589 | 0 | 0 |
| 889 | 3.1 | 30682 | 0 | 0 | 53589 | 0 | 0 |
| 889 | 3.9 | 30488 | 0 | 0 | 53589 | 0 | 0 |
| 889 | 4.9 | 30090 | 0 | 0 | 53589 | 0 | 0 |
| 889 | 6.1 | 29516 | 0 | 0 | 53589 | 0 | 0 |
| 889 | 7.6 | 28760 | 0 | 0 | 53589 | 0 | 0 |
| 889 | 9.5 | 25418 | 0 | 0 | 53589 | 0 | 0 |
| 889 | 11.9 | 25072 | 0 | 0 | 53589 | 0 | 0 |
| 889 | 14.9 | 24367 | 0 | 0 | 46520 | 0 | 0 |
| 889 | 18.6 | 20770 | 0 | 0 | 46520 | 0 | 0 |
| 889 | 23.3 | 19520 | 0 | 0 | 46520 | 0 | 0 |
| 889 | 29.1 | 18019 | 0 | 0 | 46520 | 0 | 0 |
| 889 | 36.4 | 16546 | 0 | 0 | 46520 | 0 | 0 |
| 889 | 45.5 | 14477 | 0 | 0 | 23213 | 0 | 0 |
| 889 | 56.8 | 12487 | 0 | 0 | 23213 | 0 | 0 |
| 889 | 71.1 | 9810 | 0 | 0 | 23213 | 0 | 0 |
| 889 | 88.8 | 7672 | 0 | 0 | 23213 | 0 | 0 |
| 889 | 111 | 5685 | 0 | 0 | 16078 | 0 | 0 |
| 889 | 138.8 | 3807 | 0 | 0 | 16078 | 0 | 0 |
| 889 | 173.5 | 2615 | 0 | 0 | 16078 | 0 | 0 |
| 889 | 216.8 | 1719 | 0 | 0 | 16078 | 0 | 0 |
| 2026 | 0 | 31954 | 0 | 0 | 55685 | 0 | 0 |
| 2026 | 2 | 31862 | 0 | 0 | 55685 | 0 | 0 |
| 2026 | 2.5 | 31826 | 0 | 0 | 55685 | 0 | 0 |
| 2026 | 3.1 | 31580 | 0 | 0 | 55685 | 0 | 0 |
| 2026 | 3.9 | 30963 | 0 | 0 | 55685 | 0 | 0 |
| 2026 | 4.9 | 30424 | 0 | 0 | 55685 | 0 | 0 |
| 2026 | 6.1 | 29645 | 0 | 0 | 55685 | 0 | 0 |
| 2026 | 7.6 | 29178 | 0 | 0 | 55685 | 0 | 0 |
| 2026 | 9.5 | 26317 | 0 | 0 | 55685 | 0 | 0 |
| 2026 | 11.9 | 25413 | 0 | 0 | 55685 | 0 | 0 |
| 2026 | 14.9 | 24255 | 0 | 0 | 55685 | 0 | 0 |
| 2026 | 18.6 | 20485 | 0 | 0 | 48474 | 0 | 0 |
| 2026 | 23.3 | 18910 | 0 | 0 | 48474 | 0 | 0 |
| 2026 | 29.1 | 17259 | 0 | 0 | 48474 | 0 | 0 |
| 2026 | 36.4 | 15084 | 0 | 0 | 48474 | 0 | 0 |
| 2026 | 45.5 | 12960 | 0 | 0 | 48474 | 0 | 0 |
| 2026 | 56.8 | 10946 | 0 | 0 | 23847 | 0 | 0 |
| 2026 | 71.1 | 8830 | 0 | 0 | 23847 | 0 | 0 |
| 2026 | 88.8 | 7050 | 0 | 0 | 23847 | 0 | 0 |
| 2026 | 111 | 5342 | 0 | 0 | 15879 | 0 | 0 |
| 2026 | 138.8 | 3549 | 0 | 0 | 15879 | 0 | 0 |
| 2026 | 173.5 | 2377 | 0 | 0 | 15879 | 0 | 0 |
| 2026 | 216.8 | 1595 | 0 | 0 | 15879 | 0 | 0 |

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

| class | level | px | start | grow | dropped | ends | repaid | droppedPx | fadeMetres | fadeSeconds | swaps |
|---|---|---|---|---|---|---|---|---|---|---|---|
| boulders | 1 | 800 | 9.5 | 1 | 0 | false | true | 0 | 1.2 | 0.22 | true |
| boulders | 2 | 310 | 24.6 | 1 | 0 | false | true | 0 | 3.1 | 0.57 | true |
| boulders | 3 | 150 | 50.9 | 1 | 0 | false | true | 0 | 6.4 | 1.17 | true |
| stones | 1 | 135 | 13 | 1 | 0 | false | true | 0 | 1.6 | 0.3 | true |
| stones | 2 | 55 | 32 | 1 | 0 | false | true | 0 | 4 | 0.73 | true |
| boulders | 1 | 800 | 8 | 1 | 0 | false | true | 0 | 1 | 0.18 | true |
| boulders | 2 | 310 | 20.6 | 1 | 0 | false | true | 0 | 2.6 | 0.47 | true |
| boulders | 3 | 150 | 42.5 | 1 | 0 | false | true | 0 | 5.3 | 0.98 | true |
| stones | 1 | 135 | 17.2 | 1 | 0 | false | true | 0 | 2.1 | 0.4 | true |
| stones | 2 | 55 | 42.2 | 1 | 0 | false | true | 0 | 5.3 | 0.97 | true |
| boulders | 1 | 800 | 10.7 | 1 | 0 | false | true | 0 | 1.3 | 0.25 | true |
| boulders | 2 | 310 | 27.7 | 1 | 0 | false | true | 0 | 3.5 | 0.64 | true |
| boulders | 3 | 150 | 57.2 | 1 | 0 | false | true | 0 | 7.1 | 1.31 | true |
| stones | 1 | 135 | 18.3 | 1 | 0 | false | true | 0 | 2.3 | 0.42 | true |
| stones | 2 | 55 | 44.9 | 1 | 0 | false | true | 0 | 5.6 | 1.03 | true |
| boulders | 1 | 800 | 10.8 | 1 | 0 | false | true | 0 | 1.3 | 0.25 | true |
| boulders | 2 | 310 | 27.8 | 1 | 0 | false | true | 0 | 3.5 | 0.64 | true |
| boulders | 3 | 150 | 57.5 | 1 | 0 | false | true | 0 | 7.2 | 1.32 | true |
| stones | 1 | 135 | 20.3 | 1 | 0 | false | true | 0 | 2.5 | 0.47 | true |
| stones | 2 | 55 | 49.9 | 1 | 0 | false | true | 0 | 6.2 | 1.15 | true |
| boulders | 1 | 800 | 11.9 | 1 | 0 | false | true | 0 | 1.5 | 0.27 | true |
| boulders | 2 | 310 | 30.6 | 1 | 0 | false | true | 0 | 3.8 | 0.7 | true |
| boulders | 3 | 150 | 63.2 | 1 | 0 | false | true | 0 | 7.9 | 1.45 | true |
| stones | 1 | 135 | 21.1 | 1 | 0 | false | true | 0 | 2.6 | 0.49 | true |
| stones | 2 | 55 | 51.9 | 1 | 0 | false | true | 0 | 6.5 | 1.19 | true |
| litter-twigs | 1 | 34.9 | 30 | 1 | 1 | true | false | 35.8 | 3.8 | 0.69 | false |
| litter-roots | 1 | 38.6 | 38 | 1 | 1 | true | false | 46.8 | 4.7 | 0.87 | false |
| litter-stones | 1 | 4.8 | 30 | 1 | 1 | true | false | 6.1 | 3.8 | 0.69 | false |
| wood | 1 | 20 | 3.1 | 1 | 0 | false | true | 0 | 1 | 0.18 | true |
| wood | 2 | 6 | 10.2 | 1 | 0 | false | true | 0 | 1.3 | 0.23 | true |
| wood | 3 | 1 | 61.2 | 1 | 1 | true | false | 1 | 7.7 | 1.41 | true |
| twigs | 1 | 6 | 1.9 | 1 | 0 | false | true | 0 | 1 | 0.18 | true |
| twigs | 2 | 1 | 11.2 | 1 | 1 | true | false | 1 | 1.4 | 0.26 | true |
| shoots | 1 | 117 | 8 | 1.12 | 0 | false | true | 0 | 1 | 0.18 | true |
| shoots | 2 | 58.6 | 16 | 1.2 | 0.17 | false | true | 80.3 | 2 | 0.37 | true |
| shoots | 3 | 32.3 | 29.1 | 1.35 | 0 | false | true | 0 | 3.6 | 0.67 | true |
| shoots | 4 | 19.5 | 48.2 | 1.91 | 0.49 | false | true | 23.3 | 6 | 1.11 | true |
| shoots | 5 | 9.4 | 100 | 3.29 | 0.33 | false | true | 11.4 | 12.5 | 2.3 | true |
| blades | 1 | 4.2 | 26.6 | 1 | 0.9 | false | false | 4.2 | 3.3 | 0.61 | true |
| blades | 2 | 1.9 | 58.8 | 1 | 0.29 | false | false | 1.9 | 7.4 | 1.35 | true |
| blades | 3 | 1.2 | 93.1 | 1 | 0.81 | false | false | 1.2 | 11.6 | 2.14 | true |
| turf | 1 | 259 | 9 | 1 | 0 | false | true | 0 | 1.1 | 0.21 | true |
| turf | 2 | 106 | 22 | 1.15 | 0 | false | true | 0 | 2.8 | 0.51 | true |
| turf | 3 | 55.6 | 42 | 1.3 | 0.75 | false | false | 69.6 | 5.2 | 0.96 | true |
| turf | 4 | 31.1 | 75 | 1 | 1 | true | false | 43.5 | 9.4 | 1.72 | true |
| reeds | 1 | 132 | 18.1 | 1 | 0 | false | true | 0 | 2.3 | 0.41 | true |
| reeds | 2 | 26.5 | 89.9 | 1 | 1 | true | false | 27.7 | 11.2 | 2.07 | true |
| fronds | 1 | 102 | 13 | 1 | 0 | false | true | 0 | 1.6 | 0.3 | true |
| fronds | 2 | 26.5 | 49.9 | 1 | 0.37 | false | false | 26.5 | 6.2 | 1.15 | true |
| fronds | 3 | 14 | 94.5 | 1 | 0.88 | false | false | 14 | 11.8 | 2.17 | true |
| needles | 1 | 30.7 | 14.5 | 1.15 | 0 | false | true | 0 | 1.8 | 0.33 | true |
| needles | 2 | 16.5 | 27 | 1.3 | 0 | false | true | 0 | 3.4 | 0.62 | true |
| needles | 3 | 7.4 | 60.2 | 1.5 | 0.53 | false | false | 8 | 7.5 | 1.38 | true |
| shrubs | 1 | 613 | 4.8 | 1 | 0 | false | true | 0 | 1 | 0.18 | true |
| shrubs | 2 | 294 | 10 | 1 | 0 | false | true | 0 | 1.3 | 0.23 | true |
| shrubs | 3 | 140 | 21 | 1 | 0 | false | true | 0 | 2.6 | 0.48 | true |
| shrubs | 4 | 65.4 | 45 | 1 | 0.05 | false | true | 26.7 | 5.6 | 1.03 | true |
| shrubs | 5 | 39.2 | 75.1 | 1 | 1 | true | false | 49.1 | 9.4 | 1.73 | true |
| succulents | 1 | 91.6 | 18 | 1 | 0 | false | true | 0 | 2.3 | 0.41 | true |
| succulents | 2 | 22 | 75 | 1 | 0.27 | false | false | 9.5 | 9.4 | 1.72 | true |
| daisy | 1 | 6.6 | 22 | 1.41 | 0.5 | false | true | 6.7 | 2.8 | 0.51 | false |
| daisy | 2 | 3.2 | 45.4 | 1 | 1 | true | false | 3.3 | 5.7 | 1.04 | false |
| protea | 1 | 20.2 | 20 | 1 | 0 | false | true | 0 | 2.5 | 0.46 | true |
| protea | 2 | 4.7 | 85.9 | 1 | 1 | true | false | 5.1 | 10.7 | 1.97 | true |
| pincushion | 1 | 19.9 | 20 | 1 | 0 | false | true | 0 | 2.5 | 0.46 | true |
| pincushion | 2 | 4.7 | 84.6 | 1 | 1 | true | false | 4.9 | 10.6 | 1.94 | true |
| spike | 1 | 19.3 | 45 | 1 | 0 | false | true | 0 | 5.6 | 1.03 | true |
| spike | 2 | 9.1 | 95.5 | 1 | 1 | true | false | 9.4 | 11.9 | 2.19 | true |
| bell | 1 | 1.6 | 22.4 | 1.41 | 0.5 | false | true | 1.7 | 2.8 | 0.52 | false |
| bell | 2 | 0.8 | 44.9 | 1 | 1 | true | false | 0.8 | 5.6 | 1.03 | false |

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
| 1847 | crab | 30 | 177.8 | 0.27 | 5.6 | 0.009 | 0 | 7.5 | 8.1 | 1031 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 4 | 0.163 |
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
| 1 | seal | 60 | 465.7 | 4.79 | 11.2 | 0.08 | 0 | 15.1 | 222.6 | 229 | 0 | 0.1 | 0 | 0 | 0 | 0.37 | 0.03 | 0.24 | 0.006 | 0.09 | 0 | 0 |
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
| 2026 | seal | 60 | 473.4 | 9.91 | 11.2 | 0.165 | 0 | 13.2 | 461.8 | 229 | 0 | 0 | 0 | 0.03 | 0.34 | 0.39 | 0.04 | 0.49 | 0.055 | 0.03 | 0 | 0 |
| 2026 | whale | 60 | 107.7 | 2.22 | 6 | 0.037 | 0 | 1.7 | 80.8 | 1 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 2026 | tortoise | 60 | 14.9 | 0.07 | 0.3 | 0.001 | 0 | 0 | 0.2 | 34 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0 | 1 | 0 | 0 |
| 2026 | oystercatcher | 60 | 293 | 7.46 | 22.4 | 0.124 | 0 | 12.2 | 110.6 | 286 | 0 | 0 | 0 | 0 | 0 |  | 0 | 0 | 0.001 | 0.08 | 0.66 | 0.045 |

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
| 2026 | 60 | 5459 | greet lead answer circle | 8.42 | 0.14 | 0 | 65.1 | 224.6 | 25 | 0.44 | 0 | 0 |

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
| 1 | seal | 60 | 42.4 | 0.024 | 0.772 | 0.27 |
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
| 2026 | oystercatcher | 60 | 223.4 | 0.002 | 0.251 | 0.56 |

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
| 2026 | walk-beach | 60 | 5.1 | 6.4 | 6.6 | 63 | 114 | 165 | 171 | 0 | 0 | 0.11 | 6.52 | 2.8 | 4.1 | 0 | 0 |
| 2026 | run-beach | 60 | 8.7 | 14.5 | 16.2 | 305 | 446 | 160 | 164 | 0 | 0 | 0.27 | 2.13 | 2.7 | 14 | 0 | 0 |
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
