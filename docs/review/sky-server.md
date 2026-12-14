# Where paying for compute helps

14 December 2026 · performance study against 41f037b · no service purchased

**Keep Vercel for delivery. Spend compute once per reusable asset.** In `src/main.js`, each browser creates the WebGPU device, constructs the landscape and schedules frames. A bigger Vercel plan can change hosting allowances and server resources. Nothing in this frame loop asks a server to shade pixels. For smoothness during walking or sailing, prioritise local GPU work. For first play, try the experiment below.

## An actual precomputation candidate

One local Node 26.12.1 process, five builds of the full penguin followed by five light builds, imports excluded. First call per variant and subsequent range in milliseconds. Counted raw worker transfer buffers and Brotli-compressed concatenated bytes without schema. The transfer column assumes sustained 10 Mbps, zero latency and no competing traffic. These are CPU and payload measurements. The worker already overlaps other work, so saved time to player control could be zero.

| Asset | First call | Later calls | Raw bytes | Brotli bytes | Ideal transfer |
|---|---:|---:|---:|---:|---:|
| Full penguin | 169 | 2.1–2.9 | 84,172 | 57,102 | 46 ms |
| Light penguin | 84 | 0.97–1.17 | 48,376 | 31,484 | 25 ms |
| 64³ cloud noise | 6.2 | 1.19 median across 31 unique seeds including first | 262,144 | 262,149 | 210 ms |

Prebuild the animal. Generate noise locally. The normal URL uses a fresh 32-bit seed (`src/random.js`). Caching an entire island per seed is a poor fit. Animal forms can be reused across worlds. For indirect lighting, consider templates of repeated groves, or an opt-in authored seed, preserving arbitrary seeded permalinks.

1. Run `buildForm` and `packGeometry` offline from `src/animal-forms.js`. Save typed array kinds, item sizes, lengths, index and versioned bytes keyed by geometry parameters including coarse cap. Measure actual delivered bytes, since automatic Brotli for binary resources is not assumed.
2. Fetch only the required variant. Decode in the existing worker, transfer through the same message and call `adopt`. On missing or corrupt data run the existing generator. Preserve exact attribute bytes. Avoid fetching full and coarse variants on the initial path unless needed.
3. Compare ten cold and ten warm visits per device at 3 and 20 Mbps. Measure time to control, time to first visible colony, first five seconds of p95 frame intervals and total bytes. Reject if it delays controls or exposes missing animals. If only repeat visits benefit, cache locally after first generation instead.

Reproduce with two fresh Node processes at repo root.

```sh
node --input-type=module <<'JS'
import {penguinGeometry} from './src/penguins.js'
import {packGeometry} from './src/animal-forms.js'
import {brotliCompressSync} from 'node:zlib'
for (const light of [false,true]) {
  const times = []
  let data
  for (let i=0;i<5;i++) {
    const start = performance.now()
    const g = penguinGeometry({light})
    times.push(performance.now()-start)
    data = Buffer.concat(packGeometry(g).transfer.map(b=>Buffer.from(b)))
  }
  console.log({light,times,raw:data.length,br:brotliCompressSync(data).length})
}
JS
node --input-type=module <<'JS'
import {cloudNoiseData} from './src/cloud-noise.js'
import {brotliCompressSync} from 'node:zlib'
const times = []
for (let i=1;i<=31;i++) {
  const start=performance.now()
  const x=cloudNoiseData(i)
  times.push(performance.now()-start)
  if (i===1) console.log(x.length,brotliCompressSync(x).length)
}
console.log(times[0],times.sort((a,b)=>a-b)[15])
JS
```

## What full remote rendering would entail

A separate GPU service runs the game per player, encodes video and sends it to a thin browser client. Vercel can serve that client and broker sessions. First prove that a packaged runtime supports this game's WebGPU and audio requirements. Validate touch, saves, privacy, stream capacity limits and fallback to local play. No traffic or billing measurements were made.

AWS lists Oregon gen4n_high at $0.4982 per allocated capacity-hour in a worked example. At that rate, 1,000 ten-minute visits with ideal utilisation cost $83.03 in capacity. One always-warm slot over 30 days costs $358.70 even unused. Those are alternative examples, excluding storage and extras. Do not assume Oregon offers acceptable latency for Cape Town.

At 10 Mbps, ten minutes of continuous video would be 750 MB per player. Even with 40 ms network round trip, a 16.7 ms render and 12 ms combined encode/decode, response is already 68.7 ms before queues and scanout. These are illustrative assumptions. Reject a streaming pilot if button-to-display latency, time to play or detail in moving grass loses to local play on target networks. Restrict any trial to an explicitly requested demo with a hard capacity limit.

Official references · [Vercel CDN](https://vercel.com/docs/cdn) · [Vercel Functions](https://vercel.com/docs/functions/limitations) · [AWS stream model](https://aws.amazon.com/gamelift/streams/faqs/) · [Capacity billing and examples](https://aws.amazon.com/gamelift/streams/pricing/) · [Network requirements](https://docs.aws.amazon.com/gameliftstreams/latest/developerguide/troubleshoot.html)
