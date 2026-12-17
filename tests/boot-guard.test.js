// The way in always ends: in the island, or in a plain line, in bounded
// time, with the stage that stalled named (src/boot-guard.js, and the boot
// watch at the top of index.html, which runs before any module).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { STAGE_MS, StageTimeout, visibleDeadline, within } from "../src/boot-guard.js";

const never = () => new Promise(() => {});

test("a wait that never settles rejects in bounded time, naming its stage", async () => {
  const started = performance.now();
  await assert.rejects(within(never(), "compile", { ms: 40 }), (error) => {
    assert.ok(error instanceof StageTimeout);
    assert.equal(error.stage, "compile");
    assert.match(error.message, /stalled at "compile"/);
    return true;
  });
  assert.ok(performance.now() - started < 400);
});

test("a result in time passes through; a failure keeps its own error and gains the stage", async () => {
  assert.equal(await within(Promise.resolve(7), "device", { ms: 1000 }), 7);
  const refused = new Error("refused");
  await assert.rejects(within(Promise.reject(refused), "device", { ms: 1000 }), (error) => error === refused && error.stage === "device");
});

test("a device that arrives after the deadline is handed back to be released", async () => {
  let late = null;
  let arrive;
  const slow = new Promise((resolve) => (arrive = resolve));
  await assert.rejects(within(slow, "device", { ms: 20, onLate: (v) => (late = v) }), StageTimeout);
  arrive("the device");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(late, "the device");
});

test("every stage main.js waits on has a deadline, and together they are bounded", () => {
  for (const stage of ["adapter", "device", "modules", "compile", "first-frame"]) assert.ok(STAGE_MS[stage] > 0 && STAGE_MS[stage] <= 60000, stage);
  const total = Object.values(STAGE_MS).reduce((a, b) => a + b, 0);
  assert.ok(total <= 4 * 60000, `${total} ms`);
  const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
  assert.ok((main.match(/\bwithin\(/g) ?? []).length >= 4, "main.js wraps its waits in within()");
  for (const stage of ["adapter", "device", "modules", "compile"]) assert.ok(new RegExp(`\\), "${stage}"(\\)|, \\{)`).test(main), `main.js bounds "${stage}"`);
  assert.ok(/visibleDeadline\(\{\s*stage: "first-frame"/.test(main), "the first frame has a deadline");
  assert.ok(/start\(\)\.catch\(/.test(main), "start()'s own errors end in the fallback");
});

// A clock the deadline and the watch read, advanced by hand.
function fakeClock() {
  let t = 0, seq = 0;
  const timers = new Map();
  return {
    now: () => t,
    setTimer: (fn, ms) => (timers.set(++seq, { at: t + Math.max(0, ms), fn }), seq),
    clearTimer: (id) => timers.delete(id),
    advance(ms) {
      const end = t + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        t = due[1].at;
        due[1].fn();
      }
      t = end;
    },
  };
}

test("the first-frame deadline counts visible time only", () => {
  const clock = fakeClock();
  let hidden = true, stalled = null;
  visibleDeadline({ stage: "first-frame", ms: 1000, done: () => false, onStall: (e) => (stalled = e), hidden: () => hidden, poll: 100, ...clock });
  clock.advance(60000);
  assert.equal(stalled, null, "a minute in a background tab is not a stall");
  hidden = false;
  clock.advance(500);
  assert.equal(stalled, null);
  clock.advance(700);
  assert.ok(stalled instanceof StageTimeout && stalled.stage === "first-frame");
  let shown = false, fired = false;
  visibleDeadline({ stage: "first-frame", ms: 1000, done: () => shown, onStall: () => (fired = true), hidden: () => false, poll: 100, ...clock });
  clock.advance(300);
  shown = true;
  clock.advance(5000);
  assert.equal(fired, false, "a reveal in time ends the watch");
});

// The boot watch from index.html, run as the browser would, on a fake page.
function bootWatch({ hidden = false, store = new Map() } = {}) {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const source = html.match(/<script data-boot-watch>([\s\S]*?)<\/script>/)[1];
  const clock = fakeClock();
  const listeners = {};
  const notice = { hidden: true, text: { textContent: "" }, querySelector: () => notice.text };
  const logs = [];
  const document = {
    hidden,
    querySelector: (s) => (s === "#notice" ? notice : null),
    addEventListener: (type, fn) => ((listeners[type] ??= []).push(fn)),
  };
  const window = {
    document,
    location: { origin: "https://skycope.test" },
    performance: { now: clock.now, mark() {} },
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
    console: { warn: (...a) => logs.push(["warn", ...a]), info: (...a) => logs.push(["info", ...a]) },
    addEventListener: (type, fn) => ((listeners[type] ??= []).push(fn)),
  };
  vm.runInNewContext(source, { window, setTimeout: clock.setTimer, clearTimeout: clock.clearTimer, JSON, Math, String, Date });
  const fire = (type, event) => (listeners[type] ?? []).forEach((fn) => fn(event));
  return { boot: window.__skycopeBoot, clock, notice, logs, document, fire, store };
}

test("boot watch: a stage that never ends is named in the console, then the visitor reads a plain line", () => {
  const w = bootWatch();
  w.boot.mark("main");
  w.boot.mark("compile");
  w.clock.advance(16000);
  assert.ok(w.logs.some(([k, m]) => k === "warn" && /still at "compile"/.test(m)), "a console line names the stage at 15 s");
  assert.equal(w.notice.hidden, true, "no message yet");
  w.clock.advance(25000);
  assert.equal(w.notice.hidden, false, "by 40 s without progress the visitor is told");
  assert.match(w.notice.text.textContent, /still loading/);
  assert.ok(w.logs.some(([k, m]) => k === "warn" && /stalled at "compile"/.test(m)));
  // Progress after all: the line goes, and the next visit is not warned.
  w.boot.mark("world");
  assert.equal(w.notice.hidden, true);
  w.boot.done("shown");
  assert.equal(JSON.parse(w.store.get("skycope.load-trace")).done, true);
  w.clock.advance(600000);
  assert.equal(w.notice.hidden, true, "nothing after it is done");
});

test("boot watch: a module that never runs is caught within seconds", () => {
  const w = bootWatch();
  w.fire("error", { target: { tagName: "SCRIPT", src: "https://skycope.test/assets/index.js" } });
  w.clock.advance(4100);
  assert.equal(w.notice.hidden, false);
  assert.match(w.notice.text.textContent, /couldn't start/);
});

test("boot watch: a missing image or an extension's error is not the app failing", () => {
  const w = bootWatch();
  w.fire("error", { target: { tagName: "IMG", src: "https://skycope.test/x.png" } });
  w.fire("error", { message: "boom", filename: "safari-web-extension://abc/content.js" });
  w.clock.advance(5000);
  assert.equal(w.notice.hidden, true);
});

test("boot watch: a background tab is not a stall, and the last visit's stall is reported on the next", () => {
  const w = bootWatch({ hidden: true });
  w.boot.mark("modules");
  w.clock.advance(120000);
  assert.equal(w.notice.hidden, true);
  assert.ok(!w.logs.some(([k]) => k === "warn"));
  // A visit that stalled leaves its trace; the next one says where.
  const stalled = bootWatch();
  stalled.boot.mark("compile");
  stalled.clock.advance(41000);
  const next = bootWatch({ store: stalled.store });
  assert.ok(next.logs.some(([k, m]) => k === "warn" && /last visit stopped at "compile"/.test(m)));
});

test("boot watch: the app's own words stay until reload", () => {
  const w = bootWatch();
  w.boot.mark("adapter");
  w.boot.say("this browser can't draw the island yet");
  w.boot.done("failed");
  assert.equal(w.notice.hidden, false);
  assert.match(w.notice.text.textContent, /can't draw/);
});
