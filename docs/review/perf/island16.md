# Island rendering experiments on Apple M4

Classic Q0, seed 1847, 1857 × 1045, 2× MSAA. Build then run
`node scripts/hw/island-page.mjs && node scripts/hw/serve.mjs 5397 dist`.
Open /island.html?perf&seed=1847&minutes=750&weather=clear&magic=boat
then append &split or &range in separate runs. Eight rotated paired rounds
of eight draws after two warm rounds. Frozen near scene including actors,
clear and real MSAA blit, readback at block boundaries. Excludes far islands,
sea, lens, simulation, shadow refresh and presentation. Discard c1de12d
timings since skipping the blit dramatically understated cost.

| Paired savings in ms | Offshore looking inland | Forest |
|---|---:|---:|
| Baseline cost | 6.96 | 8.16 |
| Hide all 12 static materials | 5.67 | 6.11 |
| Flat after alpha test | 3.30 | 4.51 |
| Solid shortcut | 3.51 | 4.60 |
| Hide trees | 1.96 | 1.61 |
| Hide understory | 1.38 | 0.97 |
| Hide ground group | 1.35 | 2.41 |
| Hide rocks | 0.03 | 0.01 |
| Frozen compact | −0.17 | 0.99 |
| Second run baseline cost | 6.95 | 8.66 |
| Flat tree and understory | 2.13 | 3.09 |
| Flat main floor | 0.31 | 1.13 |
| Opaque interior | −0.19 | −0.09 |
| Front to back | −0.05 | −0.24 |

Nonadditive. Flat can prune vertex varyings and material work, changes
the picture and measures an opportunity only. Offshore range run saved
1.02/0.75/1.10/0.90 ms beyond 40/20/10/5 m of view depth versus 2.42
for a dedicated flat variant. No forest range result. Avoid inferring an
optimal threshold. Try separate compiled bins for existing plant LODs.
Keep bent normals, transmission, fog, wind and coverage. Cache sky diffuse
in a normal lookup or per vertex. Keep live shadow and magic, ablate
each separately. Compare to real moving Q0 frames including p95 and
images before accepting. Second bet is a relightable clump proxy with
depth and coverage mips, tested on an offshore orbit before generalising.
See [texture space shading](https://developer.nvidia.com/blog/texture-space-shading/)
and [aggregate geometry](https://dev.epicgames.com/documentation/unreal-engine/nanite-technical-details)
for concepts only.

Frozen forest compaction removed 849,192 of 1,545,003 triangles with
zero differing pixels, saving 0.99 ms [0.74,1.31] excluding classification
and uploads. See [CPU costs](geometry16.md). Offshore removed only 115,144.
Opaque floor split preserved pixels on both views but failed to win.
No production changes. See [prior work](radical16.md).
