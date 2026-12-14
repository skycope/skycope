# Performance checkpoint · 14 December

Baseline 41f037b. Classic stays default. No resolution, instance or distance budget was cut in classic.

## Changes and evidence

- Both paths now fit a sphere to each packed forest level when membership changes. Include held shadow rows, growth, geometry radius and wind allowance. Refit even on count-only changes because cached rows can return. Run `node scripts/forest-cost.mjs` to audit containment and counts over 20 views of seed 1847. Draws 4075 → 3701, submitted triangles 19,568,551 → 18,698,049. Main pass only.
- Moving check on the same seed over 720 frames. 182,266 → 165,408 draws and 1,069,679,570 → 1,023,471,444 triangles. One Node run under concurrent test load measured combined packing and simulated culling median 0.785 → 0.840 ms and p95 1.904 → 2.156 ms. Fewer submissions have a CPU cost. Measure actual driver submission and GPU times before extending the technique. Check shadow edges, dense turns and long frames. Reproduce from the repo root with the commands below.
- Unified shares one CPU upload buffer across mesh batches. The previous high water estimate of 56.66 MiB per copy in the [engine study](sky-engine.md) is replaced on CPU by a power-of-two buffer for the largest dirty span. GPU allocation unchanged. Tests cover ring, animal and plant layout reuse.
- Unified now skips an ineffective shadow-only change on light devices. At a simulated 45 Hz the first actual reduction happens at 3 s instead of 11 s. This is governor time. The reduction in cloud loop ceiling is 43.7%. Classic remains unchanged. See [hosting and precomputation](sky-server.md) before buying server capacity.

```sh
git show 41f037b:src/forest.js > src/forest-baseline-temp.js
node scripts/walk-bench.mjs
rm src/forest-baseline-temp.js
```

## Release limits

The current Mac sandbox exposes no Dawn adapter. No measured frame rate or pixel equivalence claim. Run a moving classic and unified comparison on a real device. Document the p95 of render, CPU and total frame interval separately. The wake shader experiment belongs on a separate branch until all shader checks pass.
