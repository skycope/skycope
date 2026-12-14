# Four bets that change what the game computes

14 December 2026 · research only · run each on a branch. Preserve free camera, free travel, seed, saves and the fallen star's journey. Compare the same moving shot against classic on a phone and laptop. All costs below are arithmetic estimates. Only the matrix experiment was run.

## 1 · Give the island a lighting instrument

**First bet.** Spend the expensive rays before the player arrives. For one authored home seed export terrain, crown volumes and rock proxies from the generators. Offline, illuminate the world from separate sky patches, pale strand, green canopy, surf and the five keepsakes. Store *indirect* RGB responses per probe. Fit a compact basis. At runtime the sky, tide, weather and lights play this instrument by changing the weights. Update a small irradiance texture at 10 Hz, interpolate at render rate. Keep direct shadows and moving reflections live. Feed the same linear light to coat, plants and reflected shore before fog. Fall back to current lighting for uncached seeds. No dependency on a network service.

At dusk the cat wakes the wreck. A turquoise wave of bounce climbs the underside of the milkwood and appears on the cat's white whiskers. Turning around reveals the rocks blocking parts of the light. The wisp moves between pools of reflected light. No camera cut or screen flash.

**Why split direct from indirect?** I tested whether we could compress an entire year of sun positions into eight maps using three representative days. 780 actual inland locations × 144 daylight samples from Cape Town on 21 March, June and December 2026. Each cell holds horizontal direct sun on a 0–1 scale after a horizon test. The broad source averages visibility across ±20° horizontally. It is a stress test, not a bounce simulation.

| Occluders | Source | Rank 8 RMS error | Rank 8 p95 absolute error | Rank 16 p95 |
|---|---|---:|---:|---:|
| Terrain | Sun | .032 | .061 | .041 |
| Terrain | Broad | .020 | .040 | .023 |
| Terrain + opaque crown tops | Sun | .110 | .254 | .190 |
| Terrain + opaque crown tops | Broad | .072 | .150 | .089 |

Even an in-sample optimal least-squares fit loses a quarter of full sunlight at the canopy p95 for direct sun. The opaque reflection proxy exaggerates cover and ignores holes. **Reject a single compressed movie of all the lighting.** Test lower-frequency indirect light independently.

**First kill test** — Bake one 24 m grove at 0.5 m spacing and three heights. Eight RGB half-float responses per probe require 324 KiB at 48 × 48 × 3 probes before padding and weights. Fit on 12 lighting states, hold out four including storm break. Reject if p95 indirect error exceeds 5% of a lit white reference, bark leaks light through a trunk, the coat steps between heights or moving p95 increases by over 1 ms. If compression fails, keep separate physical source groups. Stream the grove after first input and blend only when all probes are ready.

## 2 · Make a real piece of Cape coastline the asset factory

Build a 4 m miniature set from original overlapping photographs of granite, shell grit, lichen, salt lines and kelp under diffuse light with scale and colour references. Recover one continuous mesh and remove baked illumination. Preserve a fine displacement source, simplify to a watertight collision and render shell, then export albedo, roughness, normal and moisture retention together. Instance *relationships* across the beach using the local slope and tide datum in terrain.js. Let water reveal a submerged band of living colour that fades over minutes in air. The same crevice guides tiny crabs and catches foam.

**First kill test** — Replace one rock group in place-rocks.js. Two 2048² RGBA8 maps with mipmaps cost ~42.7 MiB raw or ~10.7 MiB at 8 bits per pixel per map including mips. Start at 1024². Orbit within paw distance in rain and reverse sun. Reject fixed shadows, tiled edges, silhouette/collider mismatch over 3 cm or if fewer than four of five blinded viewers prefer the moving result. Require explicit asset rights. A successful test warrants a library of habitat fragments.

## 3 · Let the cat hear through the world

Make sound a second way to navigate. A meow leaving the wreck reflects off the cliff, rings the boat's loose fitting, scatters birds and briefly illuminates airborne salt along the actual reflected paths. The return changes if the player moves behind the hull. A second meow can find an unseen keepsake by ear. Offer the same direction through the wisp for muted play.

**First kill test** — Rasterize blockers into a 256² grid over 128 m. Trace 256 horizontal rays up to 64 m with one reflection on demand. At 0.5 m steps this is about 33k samples per burst for a fixed total travel budget. Cluster the strongest four returns, delay by path length / 343 and spatialize through existing sound nodes. Schedule visible responses on the same clock. This approximation misses overhead cover. Test speaker, headphones and mute. Reject if players consistently head toward the wrong source, repeated calls clip or the pulse changes frame pacing. No microphone needed.

## 4 · Put a different time of day under the water

At midnight the sea reflects tomorrow's sunrise. Sailing toward the reflected sun lets dawn spread through the real sky from the hull outward. The star briefly finds its place among the reflected constellations before rising. Preserve the real Cape clock in astronomy.js and quest state. Treat this as a reversible artistic offset to the sky model. The player can turn back at any point.

**First kill test** — Evaluate two sky states into paired 512 × 256 RGBA16F environment maps, 2 MiB total before mips. Sample the other time only in ocean.wgsl sky reflections, preserving live foreground occlusion and wave normals. Drive transition by signed hull progress along a fixed bearing with smooth boundaries. Keep distant land silhouettes consistent. No second scene render. Try one 20-second return crossing in boat-review and then a real launch. Reject visible horizon splits, forced steering, camera overrides, stale sky after exit or recurring spikes during map generation. If the player misses the link, have the wisp skim the sunrise bearing once.

## Reproduce the matrix experiment

Run in the repository root with installed dependencies, Node and Python with NumPy. The default below uses seed 1847 crown tops without rock exclusions. Replace `top(x+r` with `groundHeight(x+r` for terrain only. Fixed 1 m radial steps to 100 m, nearest 2° azimuth, no atmospheric attenuation, no holdout. Results measure representational error only.

```bash
node --input-type=module <<'JS' | OPENBLAS_NUM_THREADS=1 python -c '
import numpy as np, sys, json
X=np.array(json.load(sys.stdin))
print(X.shape)
for x in X:
 print("mean", x.mean(), "zero RMS", x.std(axis=1).mean())
 u,s,v=np.linalg.svd(x,full_matrices=False)
 for k in [1,4,8,16]:
  e=np.abs(x-(u[:,:k]*s[:k])@v[:k])
  print(k, np.sqrt((e**2).mean()), np.percentile(e,95),e.max())
'
import {skyAt} from './src/astronomy.js'
import {groundHeight,shoreDistance} from './src/terrain.js'
import {createVegetation} from './src/vegetation.js'
import {landFieldData, LAND_FIELD as L} from './src/land-field.js'
const data=landFieldData(createVegetation(1847).clusters)
function top(x,z){
 const i=Math.floor((x-L.x0)*L.size/L.span),j=Math.floor((z-L.z0)*L.size/L.span)
 if(i<0||j<0||i>=L.size||j>=L.size)return -1
 return data[(i+j*L.size)*4]
}
const sun=[]
for (const m of [2,5,11]) for(let t=0;t<1440;t+=15){
 const {sun:s}=skyAt(new Date(Date.UTC(2026,m,21,0,t)))
 if(s[1]>0)sun.push(s)
}
const fields=[[],[]]
for(let x=-22;x<=138;x+=4) for(let z=-10;z<=150;z+=4){
 if(shoreDistance(x,z)<0)continue
 const y=groundHeight(x,z)+.1
 const horizon=Array.from({length:180},(_,i)=>{
   let h=0,a=i*Math.PI/90
   for(let r=1;r<=100;r++)h=Math.max(h,(top(x+r*Math.sin(a),z+r*Math.cos(a))-y)/r)
   return Math.atan(h)
 })
 for(const [k,r] of [0,10].entries())fields[k].push(sun.map(([a,b,c])=>{
   const i=Math.round(Math.atan2(a,c)*90/Math.PI)+180
   let light=0
   for(let j=i-r;j<=i+r;j++)if(Math.asin(b)>horizon[j%180])light++
   return b*light/(2*r+1)
 }))
}
console.log(JSON.stringify(fields))
JS
```
