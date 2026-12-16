# TAAU · drawing half the land's pixels and rebuilding the rest

Branch `radical`. Classic renderer, seed 1847, 1440×900 at DPR 2, one
headless Chrome on this M-series laptop under shared load (load 3 to 12).
The prototype sits behind `?taau=1` and is off by default. Nothing is
allocated when it is off.

## Answer: no, against the target as set

At half the land's pixels, land TAAU saves 15 to 30% of the whole frame
on views with a lot of land, 4% on the open sea, and makes swimming 5%
slower. In motion it is 2.1 to 4.1 dB PSNR below today's image (scored
against a 4×-pixel reference). On screen that reads as visibly softer:
bark, ferns, grass and the ground lose crispness, and leaves in wind
shimmer. Even with the sea given away at half its pixels for free (the
`seapx` ceiling, with no reconstruction cost), storm only reaches 20% and
shore 25%. Once a sea reconstruction pass is paid for, the projection is
storm about 16%, and shore and sea about 20%. The target was at least 25%
in every view with a 30% median, at today's quality. That holds for
seaback, night and swim, but not across the game, and not at today's
quality.

TAAU does work. It removes today's screen-door dither and stair-stepped
edges, and at full drawn size it matches today's cost and comes within
0.5 dB of today's quality while flickering less. What it cannot do is buy
half the pixels for free. The bigger lever found along the way is the
sea pass, which shades its whole canvas behind the land: see "Next".

## Scorecard (whole frame, paired A/B, `scripts/hw/ab.mjs`, 13 rounds)

Today's build against `taau=1&taaumsaa=0`: land at half its pixels, no
MSAA (the jitter replaces it). Median of paired differences, with the
IQR. The % is against that run's own today (today drifted between runs
under load, e.g. boat 13.0 and 20.6 ms).
The "+ sea ceiling" column adds `seapx=0.5` (sea at half its pixels,
with no reconstruction pass). A sea TAAU pass would cost an estimated
0.3 ms (the land's rebuild pass costs 0.34 ms at 1762×1101; the sea is
1549×968).

Weakest first:

| View | Today ms | Land TAAU | % | IQR | + sea ceiling | % | Projected with sea TAAU |
|---|---:|---:|---:|---|---:|---:|---:|
| swim | 8.78 | **+0.42** | **+5%** | 0.30…0.66 | −3.21 | −37% | ≈ −33% |
| sea (shore, looking out) | 5.07 | −0.20 | −4% | −0.44…−0.12 | −1.34 | −26% | ≈ −20% |
| shore | 5.79 | −0.93 | −16% | −1.28…−0.53 | −1.45 | −25% | ≈ −20% |
| storm | 7.94 | −1.19 | −15% | −1.50…−0.93 | −1.57 | −20% | ≈ −16% |
| boat | 12.98 | −2.07 | −16% | −4.74…−1.98 | −8.72 (today 20.6) | −42% | ≈ −40% |
| forest | 9.46 | −1.65 | −17% | −2.34…−0.93 | −2.49 | −26% | ≈ −23% |
| night, every gift awake | 10.59 | −2.99 | −28% | −6.71…−1.90 | −5.76 (today 14.7) | −39% | ≈ −37% |
| seaback | 17.61 | −5.29 | −30% | −6.00…−2.11 | −9.18 | −50% | ≈ −48% |

Median of the projections is about 28%, and three views fall short of
25%. Swim gets slower because the cat in the water is nearly all the land
there is (167k triangles), so halving the land's pixels saves almost
nothing. Meanwhile the rebuild and present passes (about 0.45 ms) run over
the whole canvas, including the empty, transparent sea and sky. A real
version would not run TAAU when the land is small on screen, or would
scissor it to the land's bounds.

Not in the table: `taaumsaa=2`, which keeps MSAA under TAAU. In-tab on
forest it saves only −1.05 ms against −2.31 for no MSAA, and in motion it
is 0.3 dB better. A third of the pixels with no MSAA saves −3.67 ms
(−35%) on forest, and is another 1 dB softer.

### What is left after TAAU (forest, storm, shore)

These are in-tab, with the same build in one tab
(`scripts/hw/taau-look.mjs --mode probe`, `floor.js`). The "floor" row
draws the land at 2% of its pixels, so it is what TAAU could never
remove: CPU, geometry and vertex work, shadow refresh, the sky and sea
passes, and fixed costs, including TAAU's own passes.

| | forest | storm | shore |
|---|---:|---:|---:|
| today | 9.59 | 8.61 | 5.45 |
| TAAU, half the pixels | 7.23 | 6.93 | 4.61 |
| floor (land at 2% of its pixels) | 5.16 | 5.41 | 3.45 |
| of which CPU (JS, submission) | 2.0 | 1.9 | 1.25 |
| of which WebGPU sky and sea passes (p50, they overlap) | water 1.2, sky 0.26, clouds 0.22, table 0.21, foam 0.15, waves 0.08 | water 1.72, sky 0.53, clouds 0.49, foam 0.36, table 0.14, waves 0.09 | water 2.12, sky 0.32, clouds 0.28, foam 0.18, table 0.16, waves 0.11 |
| of which shadow refresh | 0.17 | ~0 | ~0 |
| left for land geometry, vertex work and fixed passes (by subtraction) | ~1.0 | ~1.2 | ~0.6 |
| land's pixel work, today → TAAU | 4.4 → 2.1 | 3.2 → 1.5 | 2.0 → 1.2 |

The GPU pass timers overlap, and so do CPU and GPU work, so the
subtraction is rough. The clear part is this: once the land is at half its
pixels, the biggest thing left in land views is the water pass. It shades
every pixel of its canvas, including those the land covers. Halving the
sea's pixels took a further 0.84 ms off forest, where little sea is
visible.

## Quality

Measured on the land canvas, read straight back (premultiplied), with
the sky composited as a flat colour. The reference is the same frozen
moment drawn at 4× the pixels with 4× MSAA and box-filtered down, with
LOD held at today's. Motion is deterministic: scene time is held and
moved by hand at 1/60 s a frame, and the camera moves by cuts. A
reproducibility check on today against itself gave 43 to 47 dB on these
cases. Captures are taken every second frame. "Flicker" is the mean
|Δ| per channel between captures, and the reference's own figure is what
the motion itself accounts for.

### In motion, half the pixels, no MSAA (PSNR against reference; worst first)

| Case | Today | TAAU | Δ | Flicker today / TAAU / ref |
|---|---:|---:|---:|---|
| night, slow pan (gifts not awake in this tool: `magic=boat`) | 37.3 | 33.1 | **−4.1** | 8.11 / 7.51 / 8.11 |
| fast orbit in the forest (2.1 rad/s) | 32.0 | 28.6 | −3.4 | 25.5 / 24.4 / 25.7 |
| walk through the forest (with wind) | 33.1 | 30.5 | −2.7 | 15.8 / 14.8 / 16.2 |
| thin leaves in wind against bright sky | 29.9 | 27.4 | −2.6 | 1.40 / 1.66 / 1.36 |
| cat running along the shore (camera follows; ground streams) | 35.3 | 33.2 | −2.1 | 27.1 / 27.0 / 27.3 |

The storm gust and seaback pan did not replay exactly. Today scored
against itself at only 22 and 30 dB, because rain and something on the
water run on their own clocks. So their PSNR is not valid. Their flicker
is: gust today 3.77, TAAU 1.95, reference 2.74 (TAAU is calmer than the
reference, which means smearing of the rain streaks), and seaback 4.01,
3.44 and 3.88. The worst case, night, loses the small bright points
(the white flowers on the left go dim or vanish at half size) and
softens the canopy silhouette against the twilight sky.

Settings and shares on the orbit and leaves cases:

| Variant | orbit | leaves |
|---|---:|---:|
| today (MSAA 2 at full size) | 32.0 | 29.9 |
| TAAU, full share, no MSAA (cost ≈ today, +0.13 ms) | 31.5 | 29.3 (flicker 1.11, steadier than today) |
| TAAU, 0.7 share, no MSAA | 29.6 | 28.1 |
| TAAU, half, MSAA 2 | 28.9 | 27.6 |
| TAAU, half, no MSAA | 28.4–28.7 | 27.2–27.4 |
| TAAU, a third, no MSAA | 27.6 | 26.4 |

Tuning did not close the gap at half the pixels. I tried a sharpen of
0.15 to 0.35, more weight on the newest frame with motion, a narrower
kernel, gamma 1 to 20 and blend 0.05 to 0.2. Each moved PSNR by 0.5 dB at
most, and sharpening lowered it. With clipping nearly off, a static frozen
forest still tops out at 29.8 against today's 30.8. So the loss is not
only motion.

### Stills, settled (PSNR against reference)

| View | Today | TAAU half | Half, no history | Drift (today vs today) |
|---|---:|---:|---:|---:|
| night, 23:00 (gift wakings frozen, not all gifts) | 34.8 | 34.0 | 29.5 | 70.8 |
| seaback | 34.3 | 32.7 | 30.4 | 53.7 |
| forest | 30.8 | 29.2 | 28.0 | 49.6 |
| leaves against sky | 30.0 | 27.7 | 26.4 | 45.1 |
| storm | 28.6 | 29.1 | 24.7 | 24.0 (rain does not hold still) |
| shore | 30.6 | 28.7 | 26.6 | 27.0 (surf does not hold still) |

![Leaves against sky and the cat, still: today, TAAU half, half without history, reference](taau16/still-leaves.jpg)

*Crops at 2×, in order: today, TAAU at half the pixels, the same half
frame without history, and the reference. TAAU smooths today's Bayer
dither (on the leaves and on the cat's see-through) and its stair-steps.
It is softer on the cat's stripes and on thin grass.*

![Fast orbit, frame 4: today, TAAU, reference](taau16/orbit-motion.jpg)

*Mid-orbit, in order: today, TAAU and the reference. Today shows the
dither screen-door on the trunk and ferns. TAAU has none, but the bark
and fern edges are soft. There are no ghost trails.*

What I saw, in words:

- **Worse:** TAAU is softer everywhere in motion: bark, fern fronds, grass
  blades and the leaf litter. The ground and bark textures blur most,
  because at half size the GPU picks coarser mip levels and nothing biases
  them back. Leaves in wind shimmer a little more than today: their
  flicker is 1.66 against 1.40 today and 1.36 in the reference. Without
  motion vectors the clip throws the history away on moving leaves, so they
  show the half-size frame.
- **Better:** the 4×4 Bayer screen-door, on LOD cross-fades, the near-lens
  foliage fade and the cat's see-through, becomes a soft veil. Stair-steps
  on canopy edges against the sky are gone. At the full share TAAU is
  steadier than today (flicker 1.11 against 1.40 on leaves in wind).
- **Unchanged:** I saw no ghosting trails in the orbit or walk crops. The
  one-sided depth test and the variance clip hold.

On the dither question (foliage16.md): TAAU does not remove the discard
cost. It only halves it, along with every other pixel cost. It could let
the dithered fades look smooth, but only if the Bayer pattern moves each
frame. Today it is fixed to the drawn pixel grid, so under TAAU it shows
as a soft but larger pattern. A per-frame offset in `lodBayer`
(instance-lod.js) and in the foliage lens fade (forest.js) is one uniform
each. I did not try it.

## Memory, programs, reveal

- At half the pixels with no MSAA: two RGBA8 + depth-stencil textures at
  the drawn size (1246×779) take 15.5 MB, and two RGBA16F histories at the
  canvas size (1762×1101) take 31 MB. That is 46.6 MB, against today's
  MSAA 2 buffer at 31 MB, so +15.5 MB. With MSAA 2 kept under TAAU it is
  +31 MB.
- Programs: 2 (the rebuild and the present). Cost: the rebuild pass is
  0.34 ms at 1762×1101 with 5 taps (it was 1.0 ms with 9), and the present
  and copies are about 0.1 ms.
- Time to reveal: not measured. Everything is allocated at the first
  resize, and the two small programs compile on first use, outside the
  prewarm.

## What I did not test

- A sea TAAU (step 4). Its numbers above are a ceiling plus an estimate.
- Motion vectors for wind, the cat and animals (step 3). On this evidence
  they would help the leaves, but not the overall softness.
- Output at the display's full size (`taauout=display` is wired but not
  measured).
- Gulls, the boat bow, grass in close-up, and a storm gust in motion beyond
  the rows above. Also the unified renderer, other GPUs and phones, and
  real-time play (all frames here were stepped).
- Known prototype bugs: the cat's dust streaks (cat-ground.js,
  `dustViewport`) read the canvas size, so under TAAU they are 1.41× too
  long. Triangles differ by 1 to 3% from today, because pixel-sized detail
  follows the drawn grid. The `qa-census` test's penguin/wet-sand case fails
  in `npm run test:quick`, unrelated to this change.

## Next

1. **Stop the sea shading under the land.** This is the bigger,
   quality-free lever. The water pass is a full-canvas pass. In land views
   its 1.2 to 2.1 ms (p50) is mostly spent on pixels the land covers, and
   it is the largest item left in the floor above. The WebGPU side cannot
   see the land's depth, but it knows the island. A coarse land mask built
   on the WebGPU side would let the water and sky passes skip covered
   pixels with no cross-API copy. It could be a low-resolution silhouette
   of the terrain heightfield from the camera, kept conservative at the
   edges and leaving out trees. Rough size: 2 to 3 days, worth an estimated
   1 to 2 ms on forest, storm, shore and night.
2. **If TAAU goes on:** turn it off when the land is small on screen
   (swim, sea), move the Bayer offsets each frame, add a −0.5 mip bias where
   the land's textures are sampled, and add wind motion vectors. Then
   re-score at 0.7 and 0.5 of the pixels before building the sea half.
   Rough size: 1 week for the land and 3 to 4 days for the sea. Expect
   about 20 to 30% in most views, at a visible but smaller softness cost
   than now.

## Reproduce

```sh
npx vite build && node scripts/hw/serve.mjs 5371 dist
node scripts/hw/ab.mjs --port 5371 --cdp 9499 --qb "taau=1&taaumsaa=0" --route forest --rounds 13   # also storm shore swim boat seaback sea; night with --magic all; add &seapx=0.5 for the sea ceiling
node scripts/hw/taau-look.mjs --mode still --views forest,leaves,storm,shore,seaback,night --q taaumsaa=0
node scripts/hw/taau-look.mjs --mode film --views orbit,leaves,walk,run,gust,night,seaback --q taaumsaa=0
```

Switches: `taau=1`, `taaupx=` (share of pixels), `taaumsaa=0|2|4`,
`taauout=display`, and `taaublend`, `taaugamma`, `taaukernel`,
`taaudis`, `taaumotion`, `taausharp`. Live: `skycope.landscape.taau.params`.
`?perf` only: `skycope.frozen`, `seapx=`.
