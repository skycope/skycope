# Would an engine change help?

14 December · baseline 41f037b · performance only

Keep the existing shell and use the native pass as the experiment boundary. `src/landscape.js` already accepts a world factory. Swapping the submission backend behind it lets us preserve the same world, shaders, camera, and inputs. Porting the entire game simultaneously makes the source of any gain impossible to identify.

## New experiment · what the scene graph actually costs

I ran the real forest packer at five camera positions on seed 1847. There were 1,454 possible LOD meshes, sharing only 82 distinct position attributes with 19,859 unique vertex rows. Unified already caches vertex data by position. At 80 bytes per row that is about 1.52 MiB excluding indices. The larger potential saving is instance storage.

`src/gpu-world.js` allocates 28 floats per instance at full capacity on first use, once as retained JS staging and again in a GPU buffer. I modelled each nonempty batch as submitted, omitting view frustum culling and shadow visits. The table shows cumulative high water per copy. Each row includes previous stops. These figures are storage estimates, not process memory or frame times.

| Stop | Batches touched | Full capacity MiB | Exact peak MiB | Grow to next power of two capped by capacity MiB |
|---|---:|---:|---:|---:|
| Home | 399 | 15.29 | 9.90 | 11.31 |
| 85,47 | 738 | 35.36 | 21.31 | 24.35 |
| 58,70 | 892 | 47.71 | 30.27 | 34.55 |
| 32,70 | 974 | 51.34 | 33.96 | 38.29 |
| 72,90 | 1,069 | 56.66 | 37.36 | 42.43 |

**First experiment** — retain GPU capacity but share one CPU scratch buffer. `packInstances` rewrites requested rows. Clear unused lanes and preserve offset semantics. Ensure uploads consume the scratch data before reuse. Track peak staging bytes, writes, packing CPU and p99 when turning rapidly. Start here because this avoids GPU reallocation mid-run. Check each material including ring and fauna layouts. On classic, this code path is absent.

**Separate experiment** — grow native buffers geometrically using the table's last column. Potential saving with both existing copies is 28.5 MiB across these five stops. Do not add that to the scratch saving. Growth must repack the full live prefix even if attribute version is unchanged. Dirty dormant rows must be revalidated when reactivated. Test shrink, mutate while hidden, regrow, shadow refresh and teleport. Reject if allocation hitches or stale instances appear.

Run from repository root after npm ci.

```sh
node --input-type=module <<'JS'
import * as T from 'three';
import { createForest } from './src/forest.js';
import { HOME_START, groundHeight } from './src/terrain.js';
const land = new T.Group();
land.scale.z = -1;
const forest = createForest(land, 1847, { light: false });
land.updateMatrixWorld(true);
const meshes = land.userData.lodChunks.flatMap(c => c.meshes.filter(Boolean));
const positions = new Set(meshes.map(m => m.geometry.attributes.position));
console.log(meshes.length, positions.size, [...positions].reduce((s,p)=>s+p.count,0));
const peak = new Map();
for (const {x,z} of [HOME_START,{x:85,z:47},{x:58,z:70},{x:32,z:70},{x:72,z:90}]) {
  forest.updateLod(new T.Vector3(x,groundHeight(x,z)+1.7,-z),1);
  for (const m of meshes) if (m.count) peak.set(m,Math.max(m.count, peak.get(m) ?? 0));
  let cap=0,hi=0,rounded=0;
  for (const [m,n] of peak) {
    const lim=m.instanceMatrix.count;
    cap+=lim;hi+=n;rounded+=Math.min(lim,2**Math.ceil(Math.log2(n)));
  }
  console.log(x,z,peak.size,[cap,hi,rounded].map(n=>(112*n/1048576).toFixed(2)));
}
JS
```

## Competing investments

| Candidate | Trigger for a prototype | Smallest fair test |
|---|---|---|
| Existing Three/WebGL classic | Forest slowdown scales with triangle count at fixed resolution | Tighten bounds during repack, run the same shadow and camera passes. Compare calls, triangles, pack time, GPU time and silhouette stability. Retain fallback. |
| Custom WebGPU | CPU draw encoding dominates | Cache stable forest draw records separately from actors. Use stable object slots before trying render bundles. Current dynamic offsets depend on visible order. Compare identical shaders and instance counts. |
| Three WebGPU, Babylon or PlayCanvas | Submission still dominates after the smaller trial | Feed one alternative the same frozen forest buffers and moving camera without material simplification. Require a second moving, shadowed trial before considering migration. |
| Rust/WASM | A named CPU kernel exceeds 3 ms p95 on the target phone | Port only packChunk or a measured simulation kernel. Batch typed arrays across one boundary. Include copies, compilation and warmup. Require 2× kernel speed and at least 1 ms whole-frame p95 gain. |
| Worker rendering | Input stalls overlap measured main-thread submission | Replay inputs through timestamped snapshots. Measure input-to-visible-response including handoff. Reject an extra queued frame. |
| Unity/Godot rebuild or UI framework swap | No current evidence warrants this cost | First demonstrate a cheaper backend on the same fixture. UI work needs its own measured layout or paint bottleneck. |

The previous desktop flight recorded median main-thread work of 1.8–2.6 ms with 16.7 ms callback intervals. Even halving all that CPU work saves 0.9–1.3 ms of CPU time there. It cannot establish a display gain. Repeat on the affected device and include p99. For a backend migration require a proposed 20% improvement in overloaded moving p95 across at least two devices with unchanged image quality, no startup regression and no loss of supported interactions.
