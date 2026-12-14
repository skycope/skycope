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
