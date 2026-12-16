# Camera hand-back (branch camera-dec16)

Sky: "it moves around quite randomly sometimes especially when on hills / approaching key objects / like sometimes it zooms / doesnt update nicely", "some of the sharp architectural edges are causing mega camera / cat movement glitches", and "when you're running it zooms in / changes to overhead before backing off".

## The measure (new)

`tests/qa-camera.js`, run with `node scripts/camera-calm.mjs --seeds 1847,42,1`. It drives the cat through every jolt-census trace plus new ones: hills (up, down, across, over crests, a 40 s walk over the island), plants and scattered trunks, every landmark from four sides and past it, the cottage's corners and long walls, the tower, stop-and-go, ceremonies with their hand-back, and runs (up, down, along the hill, through trunks, past a boulder, along the beach rocks, from a standing start). For each frame it reads the lens against the pivot and splits every change of distance and elevation by cause: zoom, breadth, arm, tilt, aim, floor, lens body (and the cat against the pivot, reported but not counted). Unasked motion: zoom travel (sum of |Δ ln D|), tilt travel, wander (travel beyond the net change), reversals with hysteresis (3 % in distance, 1° in tilt), and the worst range of the cat's size on screen in any 2 s of held keys. Before and after records are in `docs/review/camera/`. `scripts/camera-runs.mjs` lists every shortening or lift on a run with what caused it and whether the cat was really hidden.

## Causes found (before, all traces but the player's, seeds 1847, 42, 1)

| cause | share of distance travel | share of tilt travel |
|---|---|---|
| arm (boom shortening) | 55 % | |
| tilt (the fan tilting over things) | | 76 % |
| lens body sliding | 31 % (mostly the milkwood and the cottage) | 16 % |
| ceremony zoom and hand-back | 7 % | |
| breadth (trees, running, resting) | 4 % | |
| floor | 3 % | 6 % |

Inside the arm and tilt: the ground shortening the arm on hills; a stick on the boom behind a walking cat (every trunk it passes lies there until the lens goes by) building the dwell and pulling the boom in; the 0.4 m pad pulling the arm to its minimum for any wall beside the cat; the look-ahead solve for things the cat walked past; in-fast-out-slow with no hold, so each obstacle was an in and an out. At the cottage's corner the lens body climbed a pocket between the wall and the tank, ending over the cat's head.

On runs, 29 events with the boom up to 69 % nearer and 38° higher; the nearest thing to the boom's line was 0.3 to 0.5 m off it in almost all of them, and the cat was hidden for 0.8 s in total.

## What changed (src/walker.js)

- One slope: the boom is aimed at least as high as clears the land and rocks behind the cat (`slopeElevation`); the ground no longer shortens the arm. A landmark's roof tile is not a hill.
- Held arm and tilts (`holdGoal`): in at once, out only after 0.9 s past a dead band, at one slow rate; `glide` never overshoots.
- Walls and trunks stop the boom only where they cross the line to the cat (small pads); the lens body keeps off the rest. A trunk at the lens is padded only for a held shot (ceremony, cat sitting, boat).
- On foot the fan tilts at most 0.3 rad, and at a run not at all.
- A stick draws the boom in only after the cat has stood still 1.2 s.
- Removed: the look-ahead for the cat's walk (only the swing is solved ahead), the breadth's run, rest and trees terms (only the sit is left), the trunk count loop.
- Runs: every trunk passed, a rock counts only where it would hide the cat, ground pad 0.3 m, lift capped at 0.75 rad.
- Swing toward the cat's eased travel (not its heading), with a 0.06 rad dead band, and hardly at all when the cat walks back toward the camera.
- Lens body: narrow near the pivot, stops a march that stops getting nearer; a squeeze with no room never puts the lens in the cat's head.
- Hand-back after a ceremony at most 2 m/s and 0.35 rad/s (was 3.2 and 0.55).
- A cut that moves the cat settles the pivot's height too.

## Unasked motion, before → after (seeds 1847, 42, 1)

| situation | traces | zoom %/10 s | tilt °/10 s | yaw wander °/10 s | reversals per trace (zoom+tilt) | screen swing median / p90 % | lens in leaves (frames) |
|---|---|---|---|---|---|---|---|
| hill | 24 | 71.5 → 8.9 | 36.6 → 6.9 | 12.8 → 6.6 | 5.1 → 1.1 | 52.4/151 → 12.8/30.9 | 0 → 0 |
| plants | 12 | 143.9 → 27.7 | 56.1 → 12.0 | 48.1 → 28.8 | 6.7 → 1.3 | 95.8/143.5 → 18.6/74.2 | 0 → 0 |
| stopgo | 9 | 22.3 → 3.0 | 11.9 → 4.5 | 2.1 → 0.7 | 1.3 → 0.6 | 0/0 → 0/0 | 0 → 0 |
| landmark | 96 | 83.4 → 60.8 | 24.7 → 15.4 | 12.9 → 9.8 | 3.4 → 2.3 | 19/85.1 → 7.8/26.2 | 354 → 251 |
| corner | 21 | 150.6 → 122.2 | 75.4 → 42.9 | 80.8 → 41.6 | 5.5 → 4.2 | 119.5/234.8 → 16.5/91 | 0 → 0 |
| ceremony | 30 | 79.9 → 53.4 | 22.8 → 12.1 | 9.3 → 2.9 | 2.3 → 1.2 | 57.6/124.1 → 54.3/87.9 | 0 → 0 |
| census | 66 | 37.2 → 5.6 | 19.5 → 4.4 | 41.0 → 29.5 | 2.7 → 1.1 | 7.5/45 → 5.2/16.4 | 0 → 0 |
| player | 9 | 68.7 → 65.4 | 2.0 → 2.0 | 35.3 → 34.0 | 0.3 → 0.3 | 13.5/17.2 → 14/17.2 | 0 → 0 |
| all but player | 279 | 78.7 → 42.3 | 30.0 → 13.2 | 25.2 → 16.2 | 3.6 → 1.8 | 19.9/132.7 → 8.7/65.5 | 354 → 251 |
| all but player and milkwood | 252 | 59.8 → 20.9 | 29.9 → 10.0 | 26.3 → 15.7 | 3.6 → 1.4 | 19.3/124.1 → 8.7/57.6 | 0 → 0 |

Cause shares after: lens body 60 % of the (much smaller) distance travel, arm 22 %, ceremony zoom 13 %; tilt 41 %, lens 41 %, floor 15 %.

Runs:

| run | worst nearer % (before → after) | worst lift ° | events (3 seeds) | seconds shortened or lifted | cat hidden s |
|---|---|---|---|---|---|
| run-up | 69 → 0 | 28.9 → 1.5 | 4 → 0 | 10.7 → 0.0 | 0.00 → 0.00 |
| run-down | 31 → 8 | 37.8 → 35.4 | 5 → 3 | 21.3 → 13.1 | 0.00 → 0.00 |
| run-contour | 59 → 13 | 24.5 → 4 | 6 → 2 | 13.8 → 0.7 | 0.82 → 0.00 |
| run-from-standing | 69 → 2 | 37.2 → 23.6 | 3 → 1 | 16.1 → 4.6 | 0.00 → 0.00 |
| run-trunks | 31 → 1 | 34.9 → 0.1 | 4 → 0 | 12.1 → 0.0 | 0.00 → 0.00 |
| run-boulder | 68 → 1 | 29.4 → 15.3 | 4 → 1 | 8.0 → 3.1 | 0.00 → 0.00 |
| run-beach-rocks | 7 → 0 | 11.7 → 11.8 | 3 → 3 | 3.2 → 4.5 | 0.00 → 0.00 |

## Census

New rule `camera-wander` (QA-25) in `tests/qa-camera.js` (`calmFindings`), gated by `tests/qa-census.test.js` and run by `scripts/qa-scan.mjs`. Bounds per trace: the rig's own zoom at most 150 %/10 s, tilt at most 120 °/10 s, at most 8 turns back, the cat's size swinging at most 150 % in 2 s of held keys; on a run at most 15 % nearer and 38° lifted. Before, 43 of 258 traces were over; after, 8 keys remain, all registered as QA-25: the milkwood (4 traces), the cottage's back corners and long wall, and one crest on seed 1. The jolt census (`cameraCensus`) on 1847 at 30, 60 and 120 Hz: only `past-trunks` (a run through the densest stand) flags, up to 1.4 m/s in one frame; it is a known key (QA-03), and before it flagged only the view's turn rate there. scan.json was not rerun.

## Tests run

`node --test --test-concurrency=1` on tests/movement.test.js, solid.test.js, loading-screen.test.js, boat.test.js, qa-census.test.js: 66 pass, 0 fail (the QA register's todo rows fail as designed). Once `QA_CENSUS=1` on seed 1847 with the new rule: pass.

## CPU

`node scripts/camera-cpu.mjs --before src/_walker-before.js --rounds 4` (the walker's whole update, cat and camera; the cat's code is the same): 36.6 µs before, 12.5 µs after per frame. The saving is the camera's: no second look-ahead solve while walking, a two-tilt fan on foot, no ground in the fan, no trunk count.

## Filmstrips (seed 1847, real time, headless Chrome)

`docs/review/camera/film/<case>-compare.jpg`, before on top, after below, even steps:
- run-trunks (0.75 s steps): before, the view goes straight down on the cat for four frames, then backs off: Sky's complaint exactly. After, the horizon and the lighthouse stay in frame throughout, same distance.
- run-up: nearly the same until the last two frames, where before closes in and tilts down; after holds.
- run-beach-rocks: little difference; both pass the boulders at the same distance.
- crest-out (1 s steps; walking uphill through trunks): before, the lens went 2.4 → 1.3 m and 18 → 47° twice in 12 s; after it stays 2.6–2.7 m and 16–18°.
- cottage-corner-3 (0.5 s steps; into the corner, then back): before, the lens ends over the cat at 46–67°; after it comes in to about 0.8 m behind the cat at 16–23° and does not go over.

## Still off, and not verified

- The milkwood: walking into its crown's skirt, there is no room for the lens outside the leaves (its `roof` blocker reaches the ground). The lens now sits among the leaves at least 0.6 m from the cat instead of jumping into the cat's head, but it is in the crown for 90–160 frames per seed and the view there was not looked at. Needs the milkwood's owner: a skirt clearance where the cat can walk, or the leaves folding near the lens.
- The cottage's back corner and long wall on seeds 42 and 1 still zoom 180–900 %/10 s (lens body and arm against the tank and stoep).
- A run down a steep hill still lifts up to 35°: the hill behind would hide the cat otherwise.
- Running through the densest trunks: one jolt of 1.4 m/s at 60 Hz (QA-03 residue).
- Walking backward (S held) now swings the camera round only slowly: a behaviour change nobody has played.
- Not verified: anything in a real browser beyond the five strips (no live play, no boat, no swimming film); the opening view was checked only by tests/loading-screen.test.js; the strips' cat positions in the browser do not match Node's for run-up (the page's island differs there), so the films and the numbers are of different places; the census scan on the full seed panel; frame-time cost in the browser.
