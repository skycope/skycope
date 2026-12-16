# Cat over small rocks: hand-back (16 Dec)

Sky: "cat glitches when moving over small rocks".

Branch `cat-rocks`, merged with integrate-dec16 (53c5f3a and later). Files changed:
src/walker.js, src/cat.js (the body's support and paw soles), tests/qa-rocks.js (new),
tests/cat-rocks.test.js (new), tests/qa-census.test.js, scripts/test-quick.mjs,
scripts/cat-rocks-film.mjs (new). I did not edit footing.js or paw-contact.js; the cause was
not in them. cat.js is not in my lane's list, but it is in nobody else's either. The change
there is small: it reads the walker's footing and adds two paw details.

## The cause (proven)

The cause is the coordinator's suspect 1. The surface steps at a stone's rim. A rock's
height tile is −∞ outside its outline, so at the outline the surface jumps from sand to the
stone's flank height. Its outer cells have no bilinear top (tileHeight takes their highest
corner), so it steps again at each of those cells.

- **Walker:** a grounded cat's `y` was the surface at one point. The support under the cat
  jumped 10.5 cm in one frame on a 9 cm pebble, and up to 47 cm on larger stones.
- **cat.js:** the body was lifted and tipped by five more point samples of the same surface:
  middle, chest, hips and both flanks. On the pebble (seed 1847 at 20.66, 9.89, walking
  uphill at 60 Hz):
  - the drawn body jumped 18 mm and tipped 4° when the chest sample crossed the rim;
  - it jumped 80 mm in one frame when the middle crossed;
  - it then sagged back over about 0.1 s.
- **Camera:** its pivot follows cat.y, so the jolt reached it. The lens's vertical
  acceleration was 2.7 m/s² against 0.17 on sand.

There was a second fault with stones between 12 and 25 cm. Whether a stone could be stepped
onto was decided by its height over the sand (12 cm), not by the step. The body probes only
let a 12 cm step through. So on a 15 cm stone the cat:

1. stopped dead: its speed halved every frame;
2. was shoved sideways by the axis slides, at up to 1.7 m/s;
3. stood for 0.13 s with its chest in the rock;
4. hopped clean over the stone and fell off the far side.

Stepping off anything over 12 cm was a ballistic fall.

Suspect 2 (step-on and blocked switching from frame to frame) did not show as such. The
stop-and-hop above is what it looked like. Suspect 3 (paws planted on different surfaces
each frame): planted paws hold their spot. Their soles did flip, up to 55° in one frame, on
a rim, where the slope samples straddle the step.

The collision shape matches the drawn rock: the tile is rasterised from the rock's own mesh.
So the rim step is real geometry. The fault was treating it as the body's support.

## The fix

1. **Footing (walker.js, FOOT).** Five support samples: the middle, chest, hips and both
   flanks, the same points cat.js used.
   - While one surface carries a sample (the land, or the inside of one stone's tile,
     however steep), it follows that surface exactly, with no lag on hills or boulders.
   - Where the carrier changes (onto or off a stone) or the sample is over a tile's outer
     cells, the step is taken up and let out on a bounded spring: 11 rad/s, at most 7 m/s².
   - The walker publishes this as `cat.footing`. cat.js tilts and lifts the body by it
     instead of sampling the surface itself. The camera's pivot follows it.
   - cat.y, collisions and the census's grounding checks are unchanged.
2. **Step rules (walker.js tryMove).**
   - Stones are stepped onto by the step: up to 15 cm (`STEP`), or a face higher than that
     within 10 cm.
   - They are stepped off up to 16 cm without a fall.
   - The body probes allow 11 cm plus the slope, up from 8.
3. **Look ahead (walker.js lookAhead).** Along the way the cat wants to go (0.55 m, more at
   speed), the walker looks for a stone it could not step onto, using tryMove's own rules
   from the ground just before the stone.
   - From there the existing wall steering walks it round.
   - Head on, it hops from within reach of the face (0.18 m + 0.12 m per m/s) instead of
     stopping first.
   - The launch frame's step uses the ground's rules. On the air's rules it stopped dead on
     the frame the cat left the ground.
4. **Paws (cat.js).**
   - A swinging paw no longer drops off a far rim in one frame; the drop eases out over the
     rest of the swing.
   - A planted sole lies no steeper than 34° and turns to a new slope over a few frames.
5. **CPU (walker.js).** This pays for 1 to 3.
   - The body probes look at stones first, and at the land only under a stone that stands
     above the slope. Ashore and off the boat this gives the same answer.
   - The surface under the cat is looked up once while it stands still.
   - The grid keeps the last cell it looked up.
   - The footing mirrors the land at the hips and the right flank from the chest and the
     left flank.

## Numbers, before and after

From tests/qa-rocks.js: 720 passes each, over 8 stones per seed (rims 8 to 25 cm) on seeds
1847, 1 and 42, at 30, 60 and 120 Hz. Each stone was crossed walking and running, head on
and at a glance, uphill and downhill, and stopping on top. "Flat" is the same pass on open
sand nearby.

The lift is the drawn body's vertical acceleration over a 1/30 s window, on the ground. The
tilt is the drawn pitch rate, or the ground's part of the roll, eased as cat.js eases it.

| measure | before (median / 90th pct / worst) | after (median / 90th pct / worst) | flat sand (median / 90th pct / worst) |
|---|---|---|---|
| lift (m/s²) | 69 / 122 / 194 | 11 / 24 / 99 | 6 / 12 / 17 |
| tilt (°/s) | 201 / 309 / 538 | 90 / 165 / 267 | 20 / 88 / 113 |
| stutter (m/s², speed lost beyond braking) | 0.3 / 38 / 101 | 0.3 / 2.1 / 101 | 0.1 / 1.5 / 4.6 |
| shove (m/s across the heading) | 0 / 0.39 / 1.67 | 0 / 0.05 / 0.51 | 0 / 0 / 0.02 |
| air spells under 0.15 s (worst) | 1 | 0 | 0 |
| planted sole turn in one frame (°, worst) | 55 | 16 | 2 |
| planted paw below the surface (m, worst) | 1.16 | 0.095 | 0 |
| camera lens vertical acceleration (m/s²) | 2.2 / 3.2 / 4.8 | 1.0 / 2.0 / 4.4 | 0.2 / 3.3 / 4.1 |

90th-percentile lift by frame rate, before → after: 74 → 18 at 30 Hz, 115 → 24 at 60 Hz,
130 → 31 at 120 Hz.

## Tests and bounds

- **Bounds:** `ROCK_BOUNDS` in tests/qa-rocks.js covers the height step (lift), tilt rate,
  speed stutter, shove, air flicker (short spells and spells per pass), sole snaps and the
  belly. Over a census it checks the median, 90th percentile and worst of each.
  - The old code breaks lift, tilt, stutter and shove.
  - The new code meets all of them on seeds 1847, 1 and 42 at 30, 60 and 120 Hz, over the
    6 stones per seed the gate uses.
- **Census gate:** a new `rocks` rule (`cat-rock`) in tests/qa-census.test.js, run with
  QA_CENSUS=1 at 30, 60 and 120 Hz. On seed 1847 every gate rule passed, including
  solidity: no traps, no penetration.
- **tests/cat-rocks.test.js:** seed 1847, 4 stones, 60 Hz, about 7 s. It is on the quick
  suite's slow list.
- **Runs after merging integrate-dec16:** test:quick 221 pass, 0 fail. cat-rocks, cat,
  movement, solid, paw-contact and boat: 40 pass. Earlier: animals-solid, interaction,
  launch-contact, boat-waterline and waking all passed.
- **Not rerun:** the full scan (`node scripts/qa-scan.mjs`, which writes
  docs/review/qa/scan.json) and the full suite. Both are for the merge.

## CPU (walker.update per frame, calm traces, seed 1847)

- `node scripts/camera-cpu.mjs --before <2e81ee4 walker> --rounds 6`: 12.6 µs now, 13.0 µs
  before.
- Interleaved best of 9 per trace (scratch script): 10.20 µs now, 9.96 µs before (+2%).
- The two disagree in sign, so this is within the noise of a loaded laptop on battery.
- cat.js also no longer samples the surface at five points per frame, so the frame as a
  whole costs less.
- Early on I ran camera-cpu twice while another session's `scripts/hw/ab.mjs` was going.
  Those runs are discarded, and they may have disturbed that session's timing.

## Films

`node scripts/cat-rocks-film.mjs --label before|after` steps the game at 30 fps in headless
Chrome and keeps every second frame. The cat is sent with walkTo straight over the stone.
Sheets are in docs/review/cat-rocks/film/: pebble-walk (9 cm pebble, rim 11 cm, uphill) and
stone-walk (15 cm stone, rim 13 cm, downhill), each before and after. The before build was
served from an archive of 2e81ee4.

What I saw:
- **Camera:** the free boom ended up behind the cat at three-quarters, not side-on as I
  meant. At this distance the stills show the difference only weakly.
- **Pebble, before:** in the rim frame (1.2 s) the body stands visibly higher, legs
  stretched, then settles.
- **Pebble, after:** the body is drawn 7 cm below the walker's height in that frame
  (footing −0.07 m in the film log) and rises over about 0.3 s. No pop.
- **Stone, before:** at 1.67 s the cat falls off the far edge (airborne 0.13 m).
- **Stone, after:** it steps down, staying on the ground.

The fault is in the motion, so watch it live to judge it: seed 1847, the pebble at
(20.66, 9.89).

## Still wrong or unverified

- **Belly in rock:** the drawn belly can still sit 1 to 4 cm inside a 20 to 30 cm stone when
  the stone is under one flank rather than ahead, about as before (−3.9 cm, was −3.7 cm).
  The body probes cover the chest and shoulders only, not the flanks and hips. The bound is
  −5 cm, not 0.
- **Swinging paws stepping up:** a paw in its swing still pops up a rim by the rim's height
  (median 154 m/s² against 161 before; 64 on sand). Only the drop down is eased. Pre-raising
  the swing toward a higher landing made paws on smooth downhill sand hang and then drop, so
  I took it out.
- **Running over a dome:** the worst lift (99 m/s²) is a run over a dome-topped stone. The
  body follows the stone's real curved top at 3.4 m/s. Smoothing the inside of a stone would
  lag the body into big boulders.
- **Tilt:** pitch over a 15 to 23 cm stone still changes at up to about 270°/s. This is
  stepping on and off, nose up then down; it is not a jump.
- **Stutter on 25 to 30 cm stones:** the worst passes (101 m/s²) are still at a glance or
  head on. The 90th percentile is 2.
- **walker.cat.y still steps at rims.** This is unchanged on purpose: collisions and the
  census use it. Anything that draws from cat.y directly rather than cat.footing still sees
  the step. I found only cat.js and the camera doing so.
- **Footing approximation:** it mirrors the land at the hips and the right flank (within
  millimetres on this terrain), so the flat-sand ground roll rate rose from 11 to 20°/s
  (median). This is not visible.
- **Not checked:** the boat and landmark tiles were not filmed. The boat and launch tests
  pass.
