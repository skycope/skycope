# Skip the invisible half of forest geometry

**Research only.** The stable finding is submission volume. The CPU approach
cost too much in this test. There is no measured GPU or frame-rate win yet.

Run `node scripts/visibility16.mjs 1847` from the repository root. The
experiment uses the actual packed plants on 5021e53 at reference scale,
five positions and four bearings from lod-cost.mjs, 58° vertical, 1.6 aspect.
The camera sees the mirrored land group. Meshes that Three would reject
are already excluded from the baseline. The script adds no game imports
to the production build.

| Main-pass work over 20 views | Existing | Per-row spheres | Plus fade rejection and grouping |
| --- | ---: | ---: | ---: |
| Submitted triangles | 18,145,613 | 8,929,226 | 8,412,829 |
| Instance rows | 1,591,442 | — | 875,910 |
| Nonempty draws | 4,284 | — | 900 |

A 53.6% reduction in submitted triangles and 4.76× fewer nonempty draws
does **not** imply 2× or 4.76× throughput. The vertex shader already exits
early for margin-only rows and the rasterizer already clips outside pixels.
This targets vertex fetch, wind/deformation and submission overhead. Overdraw
inside the frustum and expensive sea pixels are unchanged.

## What the probe actually does

1. Keep the existing chunk packer, LOD growth, material, ordered fade, full
   geometry and 1.5 m sway allowance. Reuse the conservative per-row radius
   from fitPackedBounds with an extra millimetre. Check the packed origins
   against rendered matrices. Reject only wholly out-of-frustum spheres or
   distances outside the fade interval by more than 1 mm. Verify every
   distance reject against the actual fadeWindow and every bin count against
   Three's sphere test. This is a parity check against the current bounds
   contract. It does not prove the contract encloses every gust.
2. Emit 32-bit IDs identifying both source row and LOD. Group by exact material,
   vertex attributes and index object. Assert opaque materials and full draw
   ranges. The ID stream averages 175,182 bytes per view. It would be new
   traffic if generated on the CPU. The current packer can reuse old rows.
3. Time only JS compaction with 4 warmups and 8 timed repeats per view.
   Two runs gave median/p95 1.41/3.49 and 2.14/5.07 ms under variable load.
   The second tightened grouping and assertions with identical counts.
   These are repeated frozen views, excluding uploading, packing and rendering.

## Prototype next in unified WebGPU

- Keep each of 208,164 source rows resident once, with separate bounds, size,
  keep bits and level table. A 112-byte instance record per source would be
  22.2 MiB. Never duplicate that record for all 1,160,017 row/level pairs.
  The allocator in this script uses those pairs as an address space only.
- Cull per chunk then per source in compute. Evaluate the existing size rule,
  producing IDs for every overlapping fade window. Preserve level growth,
  anchor, bend, colour and taper. Compare emitted IDs to the CPU oracle.
  Use a separate ID list for sunlight, preserving held shadow eye and bias.
  Never feed the main-view list to a shadow pass.
- Reserve output ranges by bin, reset counts each frame, compact with
  workgroup prefix sums then one atomic reservation per group. Initially
  use full kept-row capacity and report overflow. Store one indirect draw
  record per bin. Use a per-bin offset uniform so firstInstance can stay
  zero. Bind the source table and ID stream in the vertex shader.
- There are **78** bins. An unconditional indirect bundle would encode 78
  draws per view, including zero-count draws, versus 214.2 now. The measured
  45 nonempty bins per view is a lower bound. Avoid CPU readback to skip
  empty bins. Check equal-depth ties, negative determinant, branch sway,
  moving shadows, photo resolution and heavy crossfades with pixel comparisons.
- Compare against unified without the change at identical resolution, then
  classic. Measure forest, storm and looking back from the boat. Reject if
  CPU and GPU work together fail to save 0.5 ms on two routes, worsen p95,
  or introduce visible errors. Test batching by itself first to isolate
  bind and draw savings from the cost of compute and scattered vertex reads.
