// Multi-pass GPU timestamp query ring buffer for src/core/.
// Captures every pass cleanly during back-to-back step(n) benchmarks without
// stalling the render loop or dropping samples when timestamp-query is available.
export const PASS_NAMES = [
  "shadowCull",
  "shadowDepth",
  "reset",
  "coverPlace",
  "cullOccluders",
  "visOccluders",
  "hiz",
  "cullChunks",
  "cullInstances",
  "visMain",
  "herbCache",
  "classifyTiles",
  "shadeSky",
  "shadeTerrain",
  "shadeRock",
  "shadeBark",
  "shadeFoliage",
  "shadeCover",
  "shadeProps",
  "islands",
  "present",
];

const RING_SLOTS = 8;
const MAX_PASSES = PASS_NAMES.length;
const QUERIES_PER_SLOT = MAX_PASSES * 2;

export function createCoreTimer(device, { enabled = true } = {}) {
  const supported = enabled && Boolean(device.features?.has("timestamp-query"));
  const samples = [];
  const cpuSamples = [];

  if (!supported) {
    return {
      supported: false,
      samples,
      cpuSamples,
      beginFrame() { return null; },
      writes() { return undefined; },
      resolve() {},
      submitted() {},
      recordCpu(ms) {
        if (cpuSamples.length >= 240) cpuSamples.shift();
        cpuSamples.push(ms);
      },
      // Still drains the queue: callers time whole frames with it.
      async flush() { await device.queue.onSubmittedWorkDone(); },
      clear() { samples.length = 0; cpuSamples.length = 0; },
      summary() { return summarizeTimings(false, samples, cpuSamples); },
      dispose() {},
    };
  }

  const BUF_U = globalThis.GPUBufferUsage ?? { MAP_READ: 1, COPY_SRC: 4, COPY_DST: 8, QUERY_RESOLVE: 512 };
  const MAP_READ_MODE = globalThis.GPUMapMode?.READ ?? 1;
  const querySet = device.createQuerySet({
    label: "core-timestamps",
    type: "timestamp",
    count: RING_SLOTS * QUERIES_PER_SLOT,
  });
  const resolveBuf = device.createBuffer({
    label: "core-ts-resolve",
    // (resolveQuerySet writes at multiples of 256 bytes.)
    size: RING_SLOTS * Math.ceil((QUERIES_PER_SLOT * 8) / 256) * 256,
    usage: BUF_U.QUERY_RESOLVE | BUF_U.COPY_SRC,
  });
  const readBufs = Array.from({ length: RING_SLOTS }, (_, i) =>
    device.createBuffer({
      label: `core-ts-read-${i}`,
      size: QUERIES_PER_SLOT * 8,
      usage: BUF_U.MAP_READ | BUF_U.COPY_DST,
    }),
  );
  const inFlight = new Array(RING_SLOTS).fill(null);
  const busy = new Uint8Array(RING_SLOTS);
  let nextSlot = 0;
  let frameSeq = 0;
  let disposed = false;
  let dropped = 0;

  let curSlot = -1;
  let curMap = null;
  let curCount = 0;

  return {
    supported: true,
    samples,
    cpuSamples,
    get dropped() { return dropped; },

    beginFrame() {
      curSlot = -1;
      curMap = null;
      curCount = 0;
      if (disposed) return null;
      for (let k = 0; k < RING_SLOTS; k++) {
        const idx = (nextSlot + k) % RING_SLOTS;
        if (!busy[idx]) {
          curSlot = idx;
          nextSlot = (idx + 1) % RING_SLOTS;
          curMap = { frame: frameSeq++ };
          return curMap;
        }
      }
      dropped++;
      return null;
    },

    writes(name) {
      if (curSlot < 0 || curCount >= MAX_PASSES) return undefined;
      const base = curSlot * QUERIES_PER_SLOT + curCount * 2;
      curMap[name] = curCount * 2;
      curCount++;
      return {
        querySet,
        beginningOfPassWriteIndex: base,
        endOfPassWriteIndex: base + 1,
      };
    },

    resolve(encoder) {
      if (curSlot < 0 || curCount === 0) return;
      const qStart = curSlot * QUERIES_PER_SLOT;
      const byteOffset = curSlot * Math.ceil((QUERIES_PER_SLOT * 8) / 256) * 256;
      const byteLen = curCount * 16;
      encoder.resolveQuerySet(querySet, qStart, curCount * 2, resolveBuf, byteOffset);
      encoder.copyBufferToBuffer(resolveBuf, byteOffset, readBufs[curSlot], 0, byteLen);
    },

    submitted() {
      if (curSlot < 0 || curCount === 0) return;
      const slot = curSlot;
      const map = curMap;
      const byteLen = curCount * 16;
      busy[slot] = 1;
      const p = readBufs[slot].mapAsync(MAP_READ_MODE, 0, byteLen).then(() => {
        if (disposed) return;
        const times = new BigUint64Array(readBufs[slot].getMappedRange(0, byteLen));
        const sample = { frame: map.frame };
        let total = 0;
        for (const name of PASS_NAMES) {
          const qi = map[name];
          if (qi === undefined) continue;
          const dt = times[qi + 1] - times[qi];
          const ms = dt < 0n ? 0 : Number(dt) / 1e6;
          sample[name] = ms;
          total += ms;
        }
        sample.cullTotal = (sample.reset ?? 0) + (sample.coverPlace ?? 0) + (sample.cullOccluders ?? 0) + (sample.hiz ?? 0) + (sample.cullChunks ?? 0) + (sample.cullInstances ?? 0);
        sample.visTotal = (sample.visOccluders ?? 0) + (sample.visMain ?? 0);
        sample.shadeTotal = (sample.herbCache ?? 0) + (sample.classifyTiles ?? 0) + (sample.shadeSky ?? 0) + (sample.shadeTerrain ?? 0) + (sample.shadeRock ?? 0) + (sample.shadeBark ?? 0) + (sample.shadeFoliage ?? 0) + (sample.shadeCover ?? 0) + (sample.shadeProps ?? 0);
        sample.gpuTotal = total;
        readBufs[slot].unmap();
        if (samples.length >= 240) samples.shift();
        samples.push(sample);
      }).catch(() => {}).finally(() => {
        busy[slot] = 0;
        inFlight[slot] = null;
      });
      inFlight[slot] = p;
    },

    recordCpu(ms) {
      if (cpuSamples.length >= 240) cpuSamples.shift();
      cpuSamples.push(ms);
    },

    async flush() {
      await device.queue.onSubmittedWorkDone();
      const pending = inFlight.filter(Boolean);
      if (pending.length) await Promise.all(pending);
    },

    clear() {
      samples.length = 0;
      cpuSamples.length = 0;
      dropped = 0;
    },

    summary() {
      return summarizeTimings(true, samples, cpuSamples, dropped);
    },

    dispose() {
      disposed = true;
      querySet.destroy();
      resolveBuf.destroy();
      for (const b of readBufs) b.destroy();
    },
  };
}

function pct(sorted, f) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * f))];
}

function round3(v) {
  return Math.round(v * 1000) / 1000;
}

function summarizeTimings(supported, samples, cpuSamples, dropped = 0) {
  const keys = [...PASS_NAMES, "cullTotal", "visTotal", "shadeTotal", "gpuTotal"];
  const p50 = {};
  const p95 = {};
  const last = samples.length ? { ...samples[samples.length - 1] } : null;
  for (const k of keys) {
    const vals = samples.map((s) => s[k]).filter(Number.isFinite).sort((a, b) => a - b);
    if (!vals.length) continue;
    p50[k] = round3(pct(vals, 0.5));
    p95[k] = round3(pct(vals, 0.95));
  }
  const cpuSorted = cpuSamples.slice().sort((a, b) => a - b);
  return {
    supported,
    sampleCount: samples.length,
    dropped,
    cpuMs: {
      p50: round3(pct(cpuSorted, 0.5)),
      p95: round3(pct(cpuSorted, 0.95)),
      last: cpuSamples.length ? round3(cpuSamples[cpuSamples.length - 1]) : 0,
    },
    p50,
    p95,
    last,
  };
}
