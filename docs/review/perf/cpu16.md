# Startup · one exact ambient occlusion bake

Base 5021e53, classic forest, seed 1847. A Node CPU profile of cold
`createForest` found 180 samples in the shade evaluator in two call paths,
compared with 81 in addInstances and 247 in GC. That one cold build took
2.276 s. Its elapsed time includes profiler overhead and machine contention.

The old code indexed each object in one 6 m cell, then inspected nine cells
for each point. Instead scatter each object to all 1.5 m bins intersecting
its 2r box, clipped to the original 3×3 range, and inspect only one list.
Sort source cells once in the original traversal order. The smaller lists
still multiply the exact same factors in the same order. Share one index
between terrain, detail, leaf and wood, filtering rocks and trunk-foot
occlusion at query time. All render and LOD budgets are unchanged.

## Reproduce

```sh
node --test tests/occlusion-index.test.js
node scripts/ao-bench.mjs 1847
```

The benchmark captures every real query during one build, then replays the
arrays in six alternating order trials after a strict equality check for
each variant. It generates a temporary source module and removes it. The
reference includes three index builds, conservatively sharing its ground
index between terrain and details. The original actually builds four.
All 61,757 ground/detail, 53,150 plant and 50,116 wood queries matched
exactly across all three resolutions.

| Variant | Median index + sample time | Range |
|---|---:|---:|
| Original 6 m gather | 110.6 ms | 105.4–126.0 |
| 3 m scatter | 31.7 ms | 30.5–33.8 |
| 1.5 m scatter, selected | 30.95 ms | 27.0–36.3 |
| 1 m scatter | 30.85 ms | 28.8–41.6 |

The selected index was 3.57× faster on this kernel. Saving 80 ms would
represent about 3.5% of the profiled cold build. This is an estimate.
The replay excludes generating objects, disposal and any overlapped work.
It says nothing about sustained FPS. The smaller bins duplicate references.
Measure peak heap and browser time to reveal across multiple cold seeds
before promotion. The 3 m option is close if allocations dominate.

## Bigger bet

Move forest generation off the main thread and reuse serialized geometry
on repeat visits. Begin by separating the typed arrays needed for initial
collision and near-view batches from the distant visual batches. Cache by
seed, quality, generation version and scene identity. Keep visit time and
weather out of this static cache. Benchmark fresh and cached starts separately
with the same GPU warmup. Reject if main-thread reconstruction, extra memory
or shader readiness cancels the reveal win. The original 2.276 s profile
only bounds potential savings on this machine. The CPU work could already
overlap GPU work. Do not persist the full scene graph or assume a 10× gain.
