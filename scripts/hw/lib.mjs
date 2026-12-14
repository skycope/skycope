// Hardware measurement helpers (docs/review/performance-pass.md, "measured on
// hardware"): one headless Chrome with a real GPU adapter over CDP, killed by
// PID after each run. Nothing here runs in the shipped site.
import { spawn, execFileSync } from "node:child_process";
import { rm, mkdir } from "node:fs/promises";
import { openSync } from "node:fs";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

export function load() {
  try { return execFileSync("uptime").toString().trim().replace(/.*load averages?: /, ""); } catch { return "?"; }
}

export async function launch({ cdp = 9471, profile, fresh = false, width = 1440, height = 900, extra = [] }) {
  if (fresh) await rm(profile, { recursive: true, force: true });
  await mkdir(profile, { recursive: true });
  const chrome = spawn(CHROME, [
    "--headless=new", "--enable-unsafe-webgpu", "--enable-webgpu-developer-features",
    `--remote-debugging-port=${cdp}`, `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check",
    "--mute-audio", "--hide-scrollbars", `--window-size=${width},${height}`,
    "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows",
    "--enable-precise-memory-info", "--autoplay-policy=no-user-gesture-required", ...extra,
  ], { stdio: process.env.HW_LOG ? ["ignore", "ignore", openSync(process.env.HW_LOG, "a")] : "ignore" });
  // Never outlive the caller: Chrome dies with this process, this process
  // dies when its parent does (an orphaned driver once ran for hours), when
  // Chrome goes away, and after HW_MAX_MS whatever happens.
  const die = (why, code) => { console.error(`hw: ${why}`); try { process.kill(chrome.pid, "SIGKILL"); } catch {} process.exit(code); };
  const parent = process.ppid;
  setInterval(() => { if (process.ppid !== parent || process.ppid === 1) die("parent gone", 4); }, 1000).unref();
  setTimeout(() => die(`time limit (${process.env.HW_MAX_MS ?? 420000} ms)`, 3), Number(process.env.HW_MAX_MS ?? 420000)).unref();
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.once(signal, () => die(signal, 130));
  process.once("exit", () => { try { process.kill(chrome.pid, "SIGKILL"); } catch {} });
  chrome.on("exit", (code, signal) => { if (!closing) die(`chrome exited (code ${code}, signal ${signal})`, 5); });
  let closing = false;
  let version = null;
  for (let i = 0; i < 100 && !version; i++) {
    try { version = await (await fetch(`http://127.0.0.1:${cdp}/json/version`)).json(); } catch { await sleep(150); }
  }
  if (!version) { chrome.kill("SIGKILL"); throw new Error(`Chrome did not open CDP on ${cdp}`); }
  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.addEventListener("open", r); ws.addEventListener("error", j); });
  let id = 0;
  const pending = new Map();
  const listeners = new Set();
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    for (const fn of listeners) fn(m);
  });
  const send = (method, params = {}, sessionId) => new Promise((r) => {
    const i = ++id;
    pending.set(i, r);
    ws.send(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  return {
    pid: chrome.pid, version: version.Browser, send, listeners,
    async close() {
      closing = true;
      try { ws.close(); } catch {}
      try { process.kill(chrome.pid, "SIGTERM"); } catch {}
      for (let i = 0; i < 40; i++) {
        try { process.kill(chrome.pid, 0); } catch { return; }
        await sleep(100);
      }
      try { process.kill(chrome.pid, "SIGKILL"); } catch {}
    },
  };
}

export async function openTab(browser, { width = 1440, height = 900, dpr = 2, init = null } = {}) {
  const { targetId } = (await browser.send("Target.createTarget", { url: "about:blank" })).result;
  const { sessionId } = (await browser.send("Target.attachToTarget", { targetId, flatten: true })).result;
  const send = (method, params) => browser.send(method, params, sessionId);
  const errors = [];
  browser.listeners.add((m) => {
    if (m.sessionId !== sessionId) return;
    if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description?.slice(0, 300) ?? m.params.exceptionDetails.text);
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") errors.push(m.params.args.map((a) => a.value ?? a.description).join(" ").slice(0, 300));
  });
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: dpr, mobile: false, screenWidth: width, screenHeight: height });
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  if (init) await send("Page.addScriptToEvaluateOnNewDocument", { source: `(${init})()` });
  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, replMode: true });
    if (r.error) throw new Error("CDP: " + r.error.message);
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text);
    return r.result?.result?.value;
  };
  return {
    targetId, sessionId, send, evaluate, errors,
    activate: () => browser.send("Target.activateTarget", { targetId }),
    navigate: (url) => send("Page.navigate", { url }),
    async waitFor(expr, tries = 400, every = 100) {
      for (let i = 0; i < tries; i++) {
        if (await evaluate(expr).catch(() => false)) return true;
        await sleep(every);
      }
      throw new Error(`timed out waiting for ${expr}: ${errors.slice(0, 4).join(" | ")}`);
    },
  };
}

// Statistics.
export const sorted = (a) => a.slice().sort((x, y) => x - y);
export const q = (a, f) => { const s = sorted(a); return s.length ? s[Math.min(s.length - 1, Math.round((s.length - 1) * f))] : NaN; };
export const median = (a) => q(a, 0.5);
export const r2 = (x) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : x);
export const intervals = (stamps) => stamps.slice(1).map((t, i) => t - stamps[i]);
export function summary(d) {
  return { n: d.length, p50: r2(q(d, 0.5)), p95: r2(q(d, 0.95)), p99: r2(q(d, 0.99)), max: r2(Math.max(...d)), over33: d.filter((x) => x > 33.4).length, over50: d.filter((x) => x > 50).length, over100: d.filter((x) => x > 100).length };
}

// Runs before any page script. Records, in performance.now() milliseconds:
// every blocking GL / WebGPU call over 1 ms (compile, link, upload, readback),
// program links, worker messages, long animation frames with their scripts,
// and each rendered frame's start, CPU time and land-layer CPU time.
export function installProbe(opts) {
  const hw = (window.__hw = { calls: [], links: [], workers: [], loaf: [], frames: [], raf: [], marks: [] });
  // No hot reload during a measurement (vite dev client).
  const RealSocket = window.WebSocket;
  window.WebSocket = function (url, protocols) {
    if (String(url).includes(location.host)) {
      const quiet = new EventTarget();
      return Object.assign(quiet, { readyState: 0, send() {}, close() {}, url: String(url) });
    }
    return new RealSocket(url, protocols);
  };
  window.WebSocket.prototype = RealSocket.prototype;
  Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
  const now = () => performance.now();
  if (opts?.hooks !== false) {
    const timed = (proto, name, tag) => {
      const f = proto?.[name];
      if (typeof f !== "function") return;
      proto[name] = function (...a) {
        const t = now();
        const r = f.apply(this, a);
        const ms = now() - t;
        if (ms >= 1) hw.calls.push([t, ms, tag + name]);
        return r;
      };
    };
    const GL = window.WebGL2RenderingContext?.prototype;
    for (const name of ["compileShader", "linkProgram", "getProgramParameter", "getShaderParameter", "getProgramInfoLog", "getShaderInfoLog", "getUniformLocation", "getActiveUniform", "getActiveAttrib", "getAttribLocation", "getUniformBlockIndex", "useProgram",
      "texImage2D", "texSubImage2D", "texImage3D", "texSubImage3D", "texStorage2D", "texStorage3D", "generateMipmap", "bufferData", "bufferSubData", "readPixels", "finish", "flush", "getError", "clientWaitSync", "getQueryParameter", "getParameter", "checkFramebufferStatus", "renderbufferStorageMultisample", "blitFramebuffer",
      "drawElements", "drawArrays", "drawElementsInstanced", "drawArraysInstanced", "clear"]) timed(GL, name, "gl.");
    const link = GL?.linkProgram;
    if (link) GL.linkProgram = function (...a) { hw.links.push(now()); return link.apply(this, a); };
    const D = window.GPUDevice?.prototype;
    for (const name of ["createRenderPipeline", "createComputePipeline", "createShaderModule", "createTexture", "createBuffer", "createBindGroup"]) timed(D, name, "gpu.");
    for (const name of ["createRenderPipelineAsync", "createComputePipelineAsync"]) {
      const f = D?.[name];
      if (f) D[name] = function (...a) { const t = now(); const p = f.apply(this, a); p.then(() => hw.calls.push([t, now() - t, "gpu." + name + "(async)"]), () => {}); return p; };
    }
    const Q = window.GPUQueue?.prototype;
    for (const name of ["writeTexture", "writeBuffer", "copyExternalImageToTexture", "submit"]) timed(Q, name, "gpu.");
  }
  const RealWorker = window.Worker;
  window.Worker = function (url, o) {
    const w = new RealWorker(url, o);
    const name = String(url).split("/").pop().split("?")[0].slice(0, 40);
    w.addEventListener("message", (e) => {
      let bytes = 0;
      try { for (const v of Object.values(e.data ?? {})) bytes += v?.byteLength ?? v?.buffer?.byteLength ?? 0; } catch {}
      hw.workers.push([now(), name, bytes]);
    });
    return w;
  };
  window.Worker.prototype = RealWorker.prototype;
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) hw.loaf.push({ t: e.startTime, ms: e.duration, renderStart: e.renderStart, block: e.blockingDuration,
        scripts: e.scripts.map((s) => ({ ms: Math.round(s.duration), at: Math.round(s.startTime - e.startTime), invoker: s.invoker?.slice(-60), fn: s.sourceFunctionName, src: s.sourceURL?.split("/").pop()?.slice(0, 40), pos: s.sourceCharPosition })) });
    }).observe({ type: "long-animation-frame", buffered: true });
  } catch {}
  // Rendered frames: wrap skycope.renderFrame (and the land layer) as soon as
  // they exist. This callback was registered before the app's, so it runs
  // first in each animation frame.
  let wrapped = false, landMs = 0;
  const loop = (ts) => {
    hw.raf.push(now());
    if (hw.raf.length > 60000) hw.raf.splice(0, 30000);
    const s = window.skycope;
    if (s?.landscape && !s.landscape.__hw) {
      s.landscape.__hw = true;
      const render = s.landscape.render;
      s.landscape.render = function (a) { const t = now(); const r = render.call(this, a); landMs = now() - t; return r; };
    }
    if (!wrapped && s?.renderFrame) {
      wrapped = true;
      const render = s.renderFrame;
      s.renderFrame = (f) => {
        const t = now();
        landMs = 0;
        const r = render(f);
        hw.frames.push([t, now() - t, landMs, s.landscape?.gpuMs ?? null, s.gpuMs ?? null, s.frameMsActual ?? 0, s.targetFps]);
        if (hw.frames.length > 60000) hw.frames.splice(0, 30000);
        return r;
      };
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

// Installed once the world is up (`?perf`): placement, held keys, a paused
// rAF the harness steps (frames back to back, GPU drained before and after:
// whole-frame cost without vsync), and scene bookkeeping.
export function pageKit() {
  const s = window.skycope, L = s.landscape, hw = window.__hw;
  const classic = !L.native;
  const gl = classic ? L.renderer.getContext() : null;
  const device = s.gpu.gpu;
  const pixel = new Uint8Array(4);
  const realRaf = window.requestAnimationFrame;
  let queue = [], paused = false, clock = 0;
  s.thread.journey.tick = () => {};
  const kit = (window.__kit = {
    place(x, z, yaw, el = 0.22, dist = 3.6) {
      const w = s.walker, c = w.cat, cam = w.camera;
      c.x = x; c.z = z; c.y = Math.max(w.surface(x, z), 0); c.speed = 0; c.vy = 0; c.air = 0; c.sit = 0; c.idle = 0; c.heading = yaw;
      cam.yaw = yaw; cam.elevation = el; cam.distance = dist; cam.targetY = c.y;
      s.lastInput = performance.now();
    },
    keys(list) { s.keys.clear(); for (const k of list) s.keys.add(k); s.lastInput = performance.now(); },
    time(m) { const sl = document.querySelector("#time"); sl.value = m; sl.dispatchEvent(new Event("input")); },
    weather(name) { document.querySelector(`[data-preset="${name}"]`).click(); },
    async pause() {
      if (!paused) { paused = true; window.requestAnimationFrame = (cb) => { queue.push(cb); return 0; }; }
      for (let i = 0; i < 400 && queue.length < 2; i++) await new Promise((r) => setTimeout(r, 5));
      clock = Math.max(clock, performance.now(), s.lastFrame ?? 0);
    },
    resume() {
      if (!paused) return;
      paused = false; window.requestAnimationFrame = realRaf;
      // The stepped frames ran on a clock ahead of real time: without this
      // the app's pacer waits for real time to catch up before drawing.
      s.pacer = {}; s.lastFrame = null;
      const q = queue; queue = []; for (const cb of q) realRaf(cb);
    },
    step(n = 1) {
      const before = hw.frames.length;
      for (let i = 0; i < n; i++) {
        s.lastInput = performance.now();
        clock += 1000 / 30 + 1;
        const q = queue; queue = [];
        for (const cb of q) cb(clock);
      }
      return hw.frames.length - before;
    },
    async sync() {
      gl?.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      await device.queue.onSubmittedWorkDone();
    },
    // k frames back to back: [whole ms/frame with the GPU drained, CPU ms/frame].
    async bench(k) {
      await kit.sync();
      const t0 = performance.now();
      const n = kit.step(k);
      const cpu = (performance.now() - t0) / k;
      await kit.sync();
      if (n !== k) throw new Error(`bench: ${n} of ${k} frames rendered`);
      return [(performance.now() - t0) / k, cpu];
    },
    // Classic only: parts of the mesh layer that can be switched off to see
    // what each costs in the whole frame (materials by name, so the LOD
    // packer's own visibility writes do not undo it; shadow passes skip
    // invisible materials too).
    parts() {
      if (!classic) return {};
      const groups = { ground: ["ground", "turf", "ground-detail", "near-ground"], trees: ["wood", "shoots"], understory: ["shrubs", "succulents", "flowers", "blades"], rocks: ["rock"] };
      const named = new Set(Object.values(groups).flat());
      const out = { ground: [], trees: [], understory: [], rocks: [], actors: [] };
      const seen = new Set();
      L.scene.traverse((o) => {
        for (const m of [o.material].flat()) {
          if (!m || seen.has(m)) continue;
          seen.add(m);
          const part = Object.keys(groups).find((k) => groups[k].includes(m.name));
          if (part) out[part].push(m);
          else if (!named.has(m.name) && (o.isMesh || o.isPoints)) out.actors.push(m);
        }
      });
      return (kit.partMaterials = out);
    },
    hide(part, off) {
      if (part === "msaa") {
        L.setQuality({ ...s.settings, msaa: off ? 0 : s.settings.msaa });
        L.resize(innerWidth, innerHeight, s.sizes.land);
        return;
      }
      if (part === "landPixelsHalf") {
        const [w, h] = s.sizes.land;
        L.resize(innerWidth, innerHeight, off ? [Math.round(w * Math.SQRT1_2), Math.round(h * Math.SQRT1_2)] : [w, h]);
        return;
      }
      for (const m of (kit.partMaterials ?? kit.parts())[part] ?? []) m.visible = !off;
    },
    // Free-running window: marks, then reads back what was recorded since.
    mark() {
      kit.from = hw.frames.length;
      s.atmosphereTimings = [];
      if (L.native?.timings) { L.native.timings.samples.length = 0; L.native.timings.busy = 0; L.native.timings.failed = 0; }
      s.stability.drain();
    },
    read() {
      const frames = hw.frames.slice(kit.from);
      const land = document.querySelector("#landscape").dataset;
      const a = s.atmosphereTimings ?? [];
      const col = (k) => a.map((x) => x[k]).filter(Number.isFinite);
      const events = s.stability.drain().events.filter((e) => e.kind !== "time");
      return {
        stamps: frames.map((f) => f[0]), cpu: frames.map((f) => f[1]), land: frames.map((f) => f[2]), gov: frames.map((f) => [f[0], f[1], f[3], f[4], f[5], f[6]]),
        mesh: classic ? { p50: Number(land.meshGpuMs), p95: Number(land.meshGpuP95), n: Number(land.meshGpuSamples), submit: Number(land.meshSubmitMs) } : null,
        tri: classic ? Number(land.triangles) : L.native.info?.render?.triangles, calls: classic ? Number(land.drawCalls) : L.native.info?.render?.calls,
        passes: Object.fromEntries(["waves", "foam", "table", "clouds", "sky", "water"].map((k) => [k, col(k)])),
        report: s.passReport(), island: L.native?.timings ? { busy: L.native.timings.busy, failed: L.native.timings.failed, n: L.native.timings.samples.length } : null,
        quality: s.quality.level, sizes: s.sizes, fps: s.targetFps,
        events: events.map((e) => e.kind + (e.kind === "quality" ? `:${e.from}>${e.to} cost ${e.cost} src ${s.quality.source} late ${(s.quality.late ?? 0).toFixed(2)} missed ${s.quality.missed.toFixed(2)} fa ${Math.round(s.frameMsActual)}` : "")),
        cat: [s.walker.cat.x, s.walker.cat.z], heap: performance.memory?.usedJSHeapSize,
      };
    },
  });
  return true;
}
