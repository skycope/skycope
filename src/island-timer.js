// Optional ?perf instrumentation. One outstanding readback at most. Never
// wait for the device in render. Unscheduled shadow passes stay null.
export function createIslandTimer(device) {
  if (!device.features?.has("timestamp-query")) return null;
  const querySet = device.createQuerySet({ type: "timestamp", count: 6 });
  const resolve = device.createBuffer({size: 48, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC});
  const read = device.createBuffer({size: 48, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST});
  const pairs = [0,2,4].map(i => ({ querySet, beginningOfPassWriteIndex:i, endOfPassWriteIndex:i+1 }));
  const samples = [];
  let pending = false, disposed = false, frame = 0, slot = null, count = 0;
  const stats = { samples, busy: 0, failed: 0 };
  function duration(times, index) {
    if (index === undefined) return null;
    const delta = times[index+1] - times[index];
    return delta < 0n ? null : Number(delta)/1e6;
  }
  return {
    stats,
    begin() {
      slot = null;
      if (disposed || frame++ % 4) return;
      if (pending) { stats.busy++; return; }
      count = 0;
      slot = { frame: frame-1 };
    },
    writes(name) {
      if (!slot) return undefined;
      slot[name] = count*2;
      return pairs[count++];
    },
    encode(encoder) {
      if (!slot || !count) return;
      encoder.resolveQuerySet(querySet, 0, count*2, resolve, 0);
      encoder.copyBufferToBuffer(resolve, 0, read, 0, count*16);
    },
    submitted() {
      if (!slot || !count) return;
      const ids = slot;
      pending = true;
      read.mapAsync(GPUMapMode.READ).then(() => {
        if (disposed) return;
        const times = new BigUint64Array(read.getMappedRange());
        const sample = { frame:ids.frame, sunMs:duration(times,ids.sun),
          catMs:duration(times,ids.cat), surfaceMs:duration(times,ids.surface) };
        read.unmap();
        if (samples.length >= 240) samples.shift();
        samples.push(sample);
      }).catch(() => { if (!disposed) stats.failed++; }).finally(() => { pending = false; });
    },
    dispose() {
      disposed = true;
      querySet.destroy();
      resolve.destroy();
      read.destroy();
    }
  };
}

// Samples arrive on independent queues. Report distributions, never sum
// unrelated percentiles or substitute zeros for missing passes.
export function passReport(island, atmosphere) {
  const rows = [];
  for (const [group, samples] of [["island",island?.samples],["atmosphere",atmosphere]]) {
    if (!samples?.length) continue;
    const keys = new Set(samples.flatMap(s => Object.keys(s)));
    keys.delete("frame");
    for (const pass of keys) {
      const values = samples.map(s=>s[pass]).filter(Number.isFinite).sort((a,b)=>a-b);
      if (!values.length) continue;
      const p = fraction => values[Math.ceil(fraction*values.length)-1];
      rows.push({group,pass,samples:values.length,p50Ms:p(.5),p95Ms:p(.95),maxMs:values.at(-1)});
    }
  }
  return rows;
}
