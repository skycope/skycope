# Distant sea at a different sampling rate

Detached lab against 5021e53. **Do not ship this branch directly.** The point
is to measure whether skipping entire water evaluations can beat reusing a
single wave correction. The previous grid saved under 0.5 ms per frame.

## What changes

Classic only, with both `?perf&farwater=1`. Allocate one half-width,
half-height RGBA16F target. First shade only rays with a sea-plane hit at
least 7 m away, at least 7 m offshore and beyond the wake bound plus 1 m.
Exclude the sky and a thin horizon strip. Alpha means a valid sample.
The main pass bilinearly reconstructs linear radiance where all contributing
taps are valid, otherwise it does the regular full-resolution evaluation.
Tone mapping and sky details stay native. Both passes use the current frame,
without reprojection. The first pass doubles the pixel footprint used by the
wave filters. Classic borrows unified's coverage binding for the resolve,
keeping the existing sixteen sampled textures. Sky-only temporal.w carries
the pass ID in the water pipeline.

At 1920 × 1080 the extra texture is 3.96 MiB. If 60% of the pixels qualify,
ideal shading evaluations drop to (40% + 60% / 4) = 55% before overhead.
The previous 5.2 ms ocean cut therefore suggests ~2.34 ms as an optimistic
saving for that scene. Two passes, the mask, helper invocations near edges,
divergence and memory traffic reduce this. A beach or forest can regress.
This experiment still filters distant specular glitter. Do not equate its
sampling budget with matching visuals.

## Reproduce

1. Build locally. Open `/?perf&farwater=1&weather=clear&minutes=750&seed=1847`
   on desktop with the classic renderer. Wait for reveal, pin Q0 using
   `skycope.budget.pin(0)`, confirm zero validation errors on the sky canvas.
2. Toggle `skycope.farWater.enabled` on the same page. Confirm
   `skycope.farWater.active` after a rendered frame. Run the paired test
   from scripts/hw/lib.mjs, alternating the first variant. Drain both queues
   before and after each block. Report whole-frame paired medians and IQR.
   With GPU queries compare water against water + far within each sample.
3. Compare to an untouched build too. The flag alone controls allocations
   and the extra pass. Both variants share altered shader code and may have
   different register pressure from master. The shell shader check can link
   imports but cannot acquire Dawn on this machine.
4. Test open sea, boat, view back to island, storm, first pulse, forest.
   Track cold compile, resize, camera cuts, grazing sun path flicker,
   animal splashes, zoomed-out turns, foam contact and the 7 m transition.
   Require >=1 ms robust paired improvement offshore, no visible seam on
   movement and no land regression before spending more on this branch.

If viable, gate dispatch by conservative visible water area. Resolve bright
specular detail separately and blend an overlap band at the transition.
If classification dominates, use the prepass alpha to select 8×8 blocks
and shade detail only on the active blocks. Do not introduce a GPU readback.
