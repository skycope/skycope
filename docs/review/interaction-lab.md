# Which beach actually tests a launch?

Run `node scripts/interaction-lab.mjs` from the root. To shorten the sweep use `node scripts/interaction-lab.mjs 1847 128`. Set `HZ=60 ANGLE=90` for the other known camera approach. Keep output next to a video of the same seed.

The harness builds the seeded island, place solids and home, sea, walker, boat and two full wildlife populations. At 30 Hz, with wind [4, 2], start 3 m away at 180° relative to the hull, wake the gift, hold forward from just after 0.667 s until 3.083 s and watch until 18 s. No forced launch. The control has neither placement exclusion nor lane steering. Both see the same cat, with only current wildlife solid to the walker. This isolates colony response, so it cannot reproduce every old player path.

Each row reports first push and float in seconds and three minimum horizontal gaps in metres, subtracting each bird’s actual blocker radius. Lane uses the route reservation before float. Launching and afloat use a 4.6 × 1.55 m oriented rectangle at the moving hull. A negative result flags a possible clash. The rectangle ignores hull taper, roll, height, and attachments. Null indicates missing coverage. Inspect the actual scene before judging contact.

## Findings

**Film seed 889 first.** In all 18 runs the cat triggered launch at 1.133 s, with float between 13.133 and 15.333 s. The usual six-second camera test ends long before the handoff. The panel includes six targeted beaches (128, 30, 889, 948, 988, 755) selected for boat proximity to home. This is a stress test, so the fraction failing does not estimate user incidence.

| Seed | Control lane | Control launching | Current launching | Control afloat | Current afloat |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1847 | 76.397 | 77.403 | 77.403 | 83.429 | 83.429 |
| 128 | 3.920 | 5.659 | 34.401 | 8.253 | 39.636 |
| 889 | −1.008 | −0.915 | 33.832 | −0.923 | 40.703 |
| 755 | −0.895 | −0.585 | 37.337 | 1.093 | 37.954 |
| 948 | −0.007 | 1.870 | 27.200 | 1.635 | 30.940 |

Two control launches crossed a bird footprint. The smallest current launch margin was 27.2 m. That separation also means this sweep provides little evidence about emergency steering when animals are already close. Keep the adversarial test in `tests/wildlife.test.js`. Neither test guarantees safe free sailing.

## Next regression pass

1. Replay 889 and 755 from gift acquisition with normal controls and a visible cat. Record 30, 60 and 120 Hz plus one 100 ms stall during the roll. Overlay boat frame, contact shapes, penguin IDs, camera target and state. Require one launch, no overlap, no cut during gift, no opaque hull pixels showing water. Compare both renderer paths. Save 20 s minimum.
2. Revisit 948 with wildlife placement exclusion disabled in a test fixture. Its control crosses the lane boundary but misses the moving boat. Separate steering from exclusion. For free sailing, prototype a shared swept hull corridor with predicted time of arrival, giving animals time to step aside. Brake when trapped. Check for animals stuck at the route boundary after passage.
3. Extend through boarding, hard rudder, landfall, hop out and reload. Track foot position relative to deck, waterline relative to all four hull corners, camera velocity and persistent mooring. Verify coat and island identity after reload. Repeat with storm swell and a pulse at boarding. Save frame times separately from video capture.
4. On foot revisit hill crests, wet rocks, trunk tangencies, foliage transitions and knee-deep surf. Log support ID, vertical velocity, airborne frames and splash/sound events. Look for a lost support frame on a continuous slope, double footsteps or an airborne ripple. A smooth camera can mask a broken contact.

## 14 December · the boat filmed in a browser

`scripts/boat-film.mjs` starts its own vite and one headless Chrome (WebGPU sea, WebGL land), drives the game with the real key set, saves a frame every `shot` ms with the frame number, scene time, boat state and nearest bird burnt in, logs the follow camera, hull and cat for every rendered frame, and kills both processes by PID. `view=follow` is the game camera; `side`, `low`, `top`, `high` replace the picture only (the follow camera is still logged). Classic renderer, seed 1847, clear, 12:30 unless stated.

```sh
node scripts/boat-film.mjs <out> scenario=launch seed=1847 angle=180 mode=quest seconds=40 shot=330   # the real ceremony, from the sea
node scripts/boat-film.mjs <out> scenario=launch seed=889 angle=180 mode=lab view=high shot=330        # the penguin beach from above
node scripts/boat-film.mjs <out> scenario=board side=port view=side shot=110                            # hop aboard, jump out
node scripts/boat-film.mjs <out> scenario=sail view=low shot=250                                         # helm exercise, low abeam
node scripts/boat-film.mjs <out> scenario=sail sail=short view=follow shot=140 seconds=40                # beach it, hop out
node scripts/boat-film.mjs <out> scenario=sail weather=storm view=low shot=200
```

`summary.json` gives the worst single rendered frame for the camera (m, degrees), hull, cat, the nearest bird to the hull's plan and the longest frame gap. `inject=<file.js>` runs a probe in the page and saves `window.__probe`.

### Found on film and fixed (each has a test that fails on 588a6ed)

| Seen | Cause | Before | After |
| --- | --- | --- | --- |
| Far side's ribs in a pale band under the paint, low abeam | Underwater outer skin was discarded and the inside kept by a ray test against the waterplane; wherever the nine-point sea stood above the drawn sea the inside showed | band visible in every `view=low` frame | none in 3 films. The skin under water writes depth and no colour (`tests/boat-waterline.test.js`) |
| Hull jumps sideways under sail | Contact pushed the hull up to 0.3 m along the normal, four times a substep (sunken boulders, the mooring post) | 19 jumps of 0.29–0.36 m in 47 s | 0; worst hull frame 0.04 m (`tests/boat.test.js` random sailing) |
| Launch watched from overhead | A ceremony that yields left the boom at its wide shot (0.76 rad) | pitch −36° after, −48° during the roll | −11° after, −27° peak during the roll; worst frame through launch and float handoff 0.10 m, 1.7° |
| Lens inside the boat after hopping out on a beach | The deck counted as ground for the boom 0.7 s after the cat left: more than the arm may lift over, so it drew in | arm 0.125 of 7.2 m, worst frame 0.39 m | arm 1, worst 0.16 m |
| Cut aboard beside the mooring post | The 9 cm post was a lens solid at the pivot | 6.96 m, 57.6° in a frame | 0.19 m, 1.6° worst aboard frame |
| Look steps at the hop aboard | Pivot height and look lift switched with the state | 3.2° | under 1° |
| Hull rolls over the cat that pushed it | The hull's solid is a keel capsule; nothing moved a standing cat | 0.59 m inside the plan (Node), cat hidden under the hull (film) | cat springs aside, then is shouldered off; never inside |
| One 2.3 m leap from amidships to the bow | The hop went straight to the station | 2.31 m | hop over the nearest gunwale (< 1.5 m), walk forward at 1.1 m/s |
| No animals on the boat's beach | 18 m exclusion round the boat | 889: colony 38.0 m off, 755: 42.0 m | 3.4 m and 2.2 m, 14 birds within 15 m; nearest bird to the launching hull +0.19 m (889) and +0.75 m (755) in the browser |

### Not fixed

- Holding forward at the boat from inland (0°) stops the cat 1.0 m short of the stern and from 270° at the lobster pots, 1.9 m off: no launch in 32 s. 90° from 9 m ends in a shrub. Only 180° (from the water) launched in the quest path.
- From 0° and 90° the ceremony's shot is through trees; the boat is not in the picture.
- A 150–360 ms gap on the first launch frame in the three earliest films (follow view), none over 60 ms in six later ones. Cause not found; prewarm already walks the hidden boat.
- The lantern on its pole lies on the sand while the hull is upturned and rolling.
- `findMooring` reads the animals' bodies as solids, so the cove can move with where the seals are (755: cove moved 19 m when the seals came back).
- Unified renderer not filmed.
