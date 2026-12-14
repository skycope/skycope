// Cold and warm starts on a real GPU: reveal → first 5 s, every frame
// interval, and each gap over 33 ms attributed to what blocked the main
// thread inside it (program links, uploads, worker completions, GC).
//
//   node scripts/hw/startup.mjs [--port 5343] [--cdp 9471] [--runs 3] [--renderer classic|unified]
//                               [--trace] [--out <dir>] [--query "weather=clear&minutes=750"]
//
// A cold run uses a fresh Chrome profile (no HTTP cache, no GPU program
// cache); the warm run relaunches Chrome on the same profile. One Chrome at
// a time, killed by PID. Serve a production build (`vite preview`) for the
// numbers that matter; the dev server distorts module loading.
import { writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { launch, openTab, installProbe, sleep, load, summary, r2 } from "./lib.mjs";

const arg = (name, fallback) => { const i = process.argv.indexOf("--" + name); return i < 0 ? fallback : process.argv[i + 1] ?? true; };
const PORT = Number(arg("port", 5343)), CDP = Number(arg("cdp", 9471)), RUNS = Number(arg("runs", 3));
const RENDERER = arg("renderer", "classic"), TRACE = process.argv.includes("--trace");
const OUT = arg("out", "/tmp/hw-startup");
const QUERY = arg("query", "weather=clear&minutes=750");
const BASE_Q = arg("extra", "") ? "&" + arg("extra", "") : "";
const PROFILE = join(OUT, "profile-" + RENDERER);
await mkdir(OUT, { recursive: true });

async function once(kind, index) {
  const browser = await launch({ cdp: CDP, profile: PROFILE, fresh: kind === "cold" });
  try {
    const tab = await openTab(browser, { init: installProbe });
    const trace = [];
    if (TRACE) {
      browser.listeners.add((m) => { if (m.method === "Tracing.dataCollected") trace.push(...m.params.value); });
      await tab.send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { includedCategories: ["blink.user_timing", "gpu", "gpu.angle", "disabled-by-default-v8.gc"] } });
    }
    const loadAvg = load();
    const t0 = Date.now();
    await tab.navigate(`http://127.0.0.1:${PORT}/?perf&seed=1847&${QUERY}${RENDERER === "unified" ? "&renderer=unified" : ""}${BASE_Q}`);
    await tab.waitFor("!!(window.skycope && skycope.revealedAt !== undefined)", 900, 100);
    await sleep(6500);
    const data = await tab.evaluate(`(() => {
      performance.mark("hw-sync");
      const s = window.skycope, hw = window.__hw, L = s.landscape;
      return { sync: performance.getEntriesByName("hw-sync")[0].startTime, origin: performance.timeOrigin, revealedAt: s.revealedAt,
        log: s.stability.drain().events, hw, programs: L.renderer?.info?.programs?.length ?? null,
        adapter: s.gpu?.gpu?.adapterInfo ? { vendor: s.gpu.gpu.adapterInfo.vendor, arch: s.gpu.gpu.adapterInfo.architecture, device: s.gpu.gpu.adapterInfo.device, desc: s.gpu.gpu.adapterInfo.description } : null,
        timestamp: !!s.gpu?.gpu?.features?.has("timestamp-query"), sizes: s.sizes, quality: s.quality.level, pipeline: document.body.dataset.pipeline,
        meshTiming: document.querySelector("#landscape").dataset.meshTiming ?? null, errors: document.querySelector("canvas").dataset.gpuErrors,
        nav: performance.getEntriesByType("navigation")[0]?.toJSON?.() };
    })()`);
    let traceEvents = null;
    if (TRACE) {
      const done = new Promise((r) => browser.listeners.add((m) => { if (m.method === "Tracing.tracingComplete") r(); }));
      await tab.send("Tracing.end");
      await done;
      traceEvents = trace;
    }
    return analyse(kind, index, data, traceEvents, loadAvg, tab.errors, Date.now() - t0);
  } finally {
    await browser.close();
  }
}

function analyse(kind, index, d, trace, loadAvg, errors) {
  const hw = d.hw;
  const reveal = d.revealedAt;
  const ev = (name) => d.log.find((e) => e.kind === name);
  const rel = (e) => (e ? Math.round(e.t - d.origin) : null);
  const frames = hw.frames; // [start, cpu, land]
  const first = frames.findIndex((f) => f[0] >= reveal);
  const window5 = frames.filter((f) => f[0] >= reveal && f[0] <= reveal + 5000);
  const stamps = window5.map((f) => f[0]);
  const gaps = [];
  // Trace: long slices on the renderer main thread and in the GPU process.
  let slices = [], offset = 0;
  if (trace) {
    const mark = trace.find((e) => e.name === "hw-sync" && e.cat?.includes("blink.user_timing"));
    offset = mark ? mark.ts / 1000 - d.sync : 0;
    const threads = new Map();
    for (const e of trace) if (e.ph === "M" && e.name === "thread_name") threads.set(e.pid + ":" + e.tid, e.args.name);
    slices = trace.filter((e) => e.ph === "X" && e.dur >= 4000).map((e) => ({ t: e.ts / 1000 - offset, ms: e.dur / 1000, name: e.name, thread: threads.get(e.pid + ":" + e.tid) ?? "?" }))
      .filter((e) => /CrRendererMain|CrGpuMain|DedicatedWorker/.test(e.thread));
  }
  for (let i = Math.max(1, first); i < frames.length; i++) {
    const a = frames[i - 1], b = frames[i];
    if (b[0] > reveal + 5000) break;
    const gap = b[0] - a[0];
    if (gap <= 33.4) continue;
    const lo = a[0], hi = b[0] + b[1];
    const inside = (t, ms = 0) => t + ms > lo && t < hi;
    const calls = {};
    for (const [t, ms, name] of hw.calls) if (inside(t, ms)) calls[name] = r2((calls[name] ?? 0) + ms);
    const top = Object.entries(calls).sort((x, y) => y[1] - x[1]).slice(0, 6);
    const tr = {};
    for (const s of slices) if (inside(s.t, s.ms) && !/RunTask|ExecuteDeferredRequest|^WebGL$|CommandBuffer|PutChanged|ThreadPool|Receive mojo|SimpleWatcher/.test(s.name)) { const k = s.thread.replace(/Cr|Main/g, "") + ":" + s.name; tr[k] = r2(Math.max(tr[k] ?? 0, s.ms)); }
    gaps.push({
      at: Math.round(b[0] - reveal), gap: r2(gap), frame: i - first,
      // CPU inside the frame that ended the gap, and the one that began it.
      prevCpu: r2(a[1]), prevLand: r2(a[2]), cpu: r2(b[1]), land: r2(b[2]),
      links: hw.links.filter((t) => inside(t)).length,
      calls: top,
      workers: hw.workers.filter((w) => inside(w[0])).map((w) => `${w[1]}@${Math.round(w[0] - reveal)}${w[2] ? `(${Math.round(w[2] / 1024)}k)` : ""}`).slice(0, 6),
      log: d.log.filter((e) => inside(e.t - d.origin)).map((e) => e.kind + (e.layer ? ":" + e.layer : "")).slice(0, 8),
      loaf: hw.loaf.filter((l) => inside(l.t, l.ms)).map((l) => ({ ms: Math.round(l.ms), scripts: l.scripts.filter((s) => s.ms >= 5).map((s) => `${s.ms}ms ${s.invoker ?? ""} ${s.fn ?? ""}@${s.src ?? ""}`) })).slice(0, 3),
      trace: Object.entries(tr).sort((x, y) => y[1] - x[1]).slice(0, 8),
    });
  }
  const iv = stamps.slice(1).map((t, i) => t - stamps[i]);
  const out = {
    kind, index, load: loadAvg, pipeline: d.pipeline, adapter: d.adapter, timestampQuery: d.timestamp, meshTiming: d.meshTiming, sizes: d.sizes, quality: d.quality,
    ms: { responseEnd: Math.round(d.nav?.responseEnd ?? 0), prewarmStart: rel(ev("prewarm-start")), prewarmEnd: rel(ev("prewarm-end")), firstFrame: rel(ev("first-frame")), veilReady: rel(ev("veil-ready")), reveal: Math.round(reveal), prewarmDone: rel(ev("prewarm-done")) },
    programs: d.programs, linksBeforeReveal: hw.links.filter((t) => t < reveal).length, linksIn5s: hw.links.filter((t) => t >= reveal && t <= reveal + 5000).length,
    linksAfter5s: hw.links.filter((t) => t > reveal + 5000).length,
    linkTimes: hw.links.filter((t) => t >= reveal).map((t) => Math.round(t - reveal)),
    first5s: summary(iv), gaps, errors: errors.slice(0, 5), gpuErrors: d.errors,
    eventsAfterReveal: d.log.filter((e) => e.t - d.origin >= reveal && e.t - d.origin <= reveal + 5000 && e.kind !== "time").map((e) => `${e.kind}${e.layer ? ":" + e.layer : ""}@${Math.round(e.t - d.origin - reveal)}`).slice(0, 40),
  };
  return out;
}

const results = [];
for (let i = 0; i < RUNS; i++) {
  for (const kind of (arg("kinds", "cold,warm")).split(",")) {
    const r = await once(kind, i);
    results.push(r);
    console.log(`${RENDERER} ${kind} #${i} load ${r.load} | reveal at ${r.ms.reveal} ms (first frame ${r.ms.firstFrame}) | 5 s: n ${r.first5s.n} p50 ${r.first5s.p50} p95 ${r.first5s.p95} p99 ${r.first5s.p99} max ${r.first5s.max} | >33: ${r.first5s.over33} >50: ${r.first5s.over50} >100: ${r.first5s.over100} | links before/in5s/after ${r.linksBeforeReveal}/${r.linksIn5s}/${r.linksAfter5s}`);
    for (const g of r.gaps) console.log(`   gap ${g.gap} ms at +${g.at} (frame ${g.frame}) cpu ${g.cpu} land ${g.land} prevCpu ${g.prevCpu} links ${g.links} calls ${JSON.stringify(g.calls)} workers ${g.workers.join(",")} log ${g.log.join(",")} ${g.trace.length ? "trace " + JSON.stringify(g.trace) : ""} ${g.loaf.length ? "loaf " + JSON.stringify(g.loaf) : ""}`);
    console.log(`   prewarm ${r.ms.prewarmStart}→${r.ms.prewarmEnd} done ${r.ms.prewarmDone} (reveal ${r.ms.reveal}); links after reveal at ${r.linkTimes.join(" ")}`);
    await sleep(1500);
  }
}
await writeFile(join(OUT, `startup-${RENDERER}${TRACE ? "-trace" : ""}.json`), JSON.stringify(results, null, 1));
console.log("adapter", JSON.stringify(results[0].adapter), "timestamp-query", results[0].timestampQuery, "mesh timing", results[0].meshTiming, "sizes", JSON.stringify(results[0].sizes));
