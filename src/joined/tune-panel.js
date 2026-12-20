// The owner's tuning panel (?tune=1, or T). Built only when asked for:
// closed and never opened, nothing here runs.
import { TUNE_CONTROLS, TUNE_DEFAULTS, changedTune } from "./tune.js";

const TIMES = [
  ["Dawn", 340], ["Morning", 540], ["Noon", 750], ["Afternoon", 960],
  ["Golden hour", 1110], ["Sunset", 1190], ["Dusk", 1225], ["Night (moon)", 1380],
];
const WEATHERS = [["Clear", "clear"], ["Cloudy", "cloudy"], ["Overcast", "overcast"], ["Mist", "mist"], ["Rain", "rain"], ["Storm", "storm"]];
const STORE = "skycope.tune.looks";
const clockText = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(Math.round(m) % 60).padStart(2, "0")}`;

export function readTuneUrl(params) {
  const out = { values: {}, minutes: null, weather: null, open: false };
  const t = params.get("tune");
  if (t != null) out.open = true;
  if (t && t.includes(":")) for (const part of t.split(",")) {
    const [k, v] = part.split(":");
    if (TUNE_DEFAULTS[k] !== undefined && Number.isFinite(Number(v))) out.values[k] = Number(v);
  }
  if (params.has("tmin") && Number.isFinite(Number(params.get("tmin")))) out.minutes = Number(params.get("tmin"));
  if (params.get("tweather")) out.weather = params.get("tweather");
  return out;
}

export function createTunePanel({ jf, params, takeView, views, hud }) {
  const start = readTuneUrl(params);
  const values = { ...TUNE_DEFAULTS, ...start.values };
  let mist = false;
  let comparing = false;
  const rows = new Map();

  const root = document.createElement("div");
  root.id = "tune-panel";
  root.innerHTML = `<style>
#tune-panel{position:fixed;top:8px;right:8px;z-index:30;width:300px;max-height:calc(100vh - 16px);overflow-y:auto;box-sizing:border-box;padding:8px 10px;border-radius:8px;background:rgba(10,16,22,.82);color:#dfeaf0;font:11px/1.35 ui-monospace,Menlo,monospace;user-select:none}
#tune-panel[hidden]{display:none}
#tune-panel h4{margin:8px 0 3px;font-size:11px;color:#8fd0ee;text-transform:uppercase;letter-spacing:.06em;cursor:pointer}
#tune-panel .row{display:grid;grid-template-columns:1fr 46px 16px;gap:4px;align-items:center;margin:1px 0}
#tune-panel .row span.l{grid-column:1/4}
#tune-panel .row.t{grid-template-columns:1fr 16px}
#tune-panel input[type=range]{width:100%;margin:0;height:12px}
#tune-panel .v{text-align:right;color:#fff}
#tune-panel .x{cursor:pointer;color:#8fd0ee;text-align:center}
#tune-panel .x.off{opacity:.25;cursor:default}
#tune-panel button{font:inherit;color:#dfeaf0;background:#24323d;border:1px solid #3a4b58;border-radius:4px;padding:2px 6px;margin:1px;cursor:pointer}
#tune-panel button.on{background:#2f6c8c;border-color:#5fb2dd}
#tune-panel .grp.closed .row,#tune-panel .grp.closed .btns{display:none}
#tune-panel .bar{display:flex;flex-wrap:wrap}
#tune-panel .top{display:flex;justify-content:space-between;color:#8fd0ee}
#tune-panel .hint{color:#7d93a0;margin-top:4px}
</style><div class="top"><b>Tuning</b><span class="x" data-act="hide" title="close (T)">hide</span></div><div class="body"></div>
<div class="hint">T show/hide · hold B: before/after · double-click a slider: reset</div>`;
  const body = root.querySelector(".body");
  document.body.appendChild(root);
  root.hidden = !start.open;
  for (const ev of ["keydown", "keyup", "keypress", "pointerdown", "pointerup", "wheel", "contextmenu"]) root.addEventListener(ev, (e) => e.stopPropagation());

  function group(name) {
    const g = document.createElement("div");
    g.className = "grp";
    const h = document.createElement("h4");
    h.textContent = name;
    h.onclick = () => g.classList.toggle("closed");
    g.appendChild(h);
    body.appendChild(g);
    return g;
  }
  function buttons(g, items, onPick, cls) {
    const bar = document.createElement("div");
    bar.className = "btns bar";
    for (const [label, val] of items) {
      const b = document.createElement("button");
      b.textContent = label;
      b.onclick = () => { onPick(val, b); };
      b.dataset.v = val;
      bar.appendChild(b);
    }
    g.appendChild(bar);
    return bar;
  }
  const mark = (bar, val) => { for (const b of bar.children) b.classList.toggle("on", b.dataset.v === String(val)); };

  // Conditions
  const cond = group("Conditions");
  const timeBar = buttons(cond, TIMES, (m) => { setClock({ minutes: m }, true); mark(timeBar, m); });
  const scrubRow = document.createElement("div");
  scrubRow.className = "row";
  scrubRow.innerHTML = `<input type="range" min="0" max="1439" step="1"><span class="v"></span><span></span>`;
  const scrub = scrubRow.querySelector("input"), scrubV = scrubRow.querySelector(".v");
  scrub.oninput = () => { setClock({ minutes: Number(scrub.value) }, false); mark(timeBar, -1); };
  cond.appendChild(scrubRow);
  const wxBar = buttons(cond, WEATHERS, (w) => {
    mist = w === "mist";
    if (mist) { set("haze", 3); set("hazeBlue", 0.3); }
    setClock({ weather: mist ? "overcast" : w }, true);
    mark(wxBar, w);
  });
  const viewBar = buttons(cond, Object.keys(views).filter((n) => ["forest", "storm", "shore", "boat", "seaback", "night"].includes(n)).map((n) => [n, n]), (n) => { takeView(n); syncClock(); mark(viewBar, n); jf.resetHistory?.(); });
  const own = document.createElement("button");
  own.textContent = "Back to this view's own hour and weather";
  own.onclick = () => { jf.clock = null; syncClock(); jf.resetHistory?.(); mark(timeBar, -1); mark(wxBar, -1); persist(); };
  cond.appendChild(own);

  function setClock(c, reset) {
    jf.clock = c;
    if (reset) jf.resetHistory?.();
    syncClock();
    persist();
  }
  function syncClock() {
    const cam = jf.camera;
    scrub.value = Math.round(cam.minutes ?? 0);
    scrubV.textContent = clockText(cam.minutes ?? 0);
    mark(viewBar, jf.viewName);
  }

  // Sliders
  const groups = new Map();
  for (const c of TUNE_CONTROLS) {
    if (!groups.has(c.group)) groups.set(c.group, group(c.group));
    const g = groups.get(c.group);
    const row = document.createElement("div");
    if (c.type === "toggle") {
      row.className = "row t";
      row.innerHTML = `<label><input type="checkbox"> ${c.label}</label><span class="x" title="reset">↺</span>`;
      const cb = row.querySelector("input");
      cb.onchange = () => set(c.id, cb.checked ? 1 : 0);
      row.querySelector(".x").onclick = () => set(c.id, c.def);
      rows.set(c.id, { c, cb, x: row.querySelector(".x") });
    } else {
      row.className = "row";
      row.innerHTML = `<span class="l">${c.label}</span><input type="range" min="${c.min}" max="${c.max}" step="${c.step}"><span class="v"></span><span class="x" title="reset">↺</span>`;
      const inp = row.querySelector("input");
      inp.oninput = () => set(c.id, Number(inp.value));
      inp.ondblclick = () => set(c.id, c.def);
      row.querySelector(".x").onclick = () => set(c.id, c.def);
      rows.set(c.id, { c, inp, v: row.querySelector(".v"), x: row.querySelector(".x") });
    }
    g.appendChild(row);
  }

  // Looks and feedback
  const fb = group("Feedback");
  const bar = document.createElement("div");
  bar.className = "btns bar";
  const mk = (label, fn) => { const b = document.createElement("button"); b.textContent = label; b.onclick = fn; bar.appendChild(b); return b; };
  const compareBtn = mk("Hold: before/after", () => {});
  compareBtn.onpointerdown = () => compare(true);
  compareBtn.onpointerup = compareBtn.onpointerleave = () => compare(false);
  const copyBtn = mk("Copy settings", async () => {
    const text = settingsText();
    try { await navigator.clipboard.writeText(text); copyBtn.textContent = "Copied"; }
    catch { window.prompt("Copy these settings:", text); }
    setTimeout(() => { copyBtn.textContent = "Copy settings"; }, 1200);
  });
  mk("Reset all", () => { for (const c of TUNE_CONTROLS) values[c.id] = c.def; mist = false; apply(); });
  fb.appendChild(bar);
  const looks = document.createElement("div");
  looks.className = "btns";
  looks.innerHTML = `<input type="text" placeholder="look name" style="width:110px;font:inherit;background:#18222b;color:#fff;border:1px solid #3a4b58;border-radius:4px"> <button data-a="save">Save look</button><br><select style="font:inherit;max-width:150px"></select> <button data-a="load">Load look</button> <button data-a="del">Delete</button>`;
  fb.appendChild(looks);
  const nameIn = looks.querySelector("input"), sel = looks.querySelector("select");
  const readLooks = () => { try { return JSON.parse(localStorage.getItem(STORE) ?? "{}"); } catch { return {}; } };
  const fillLooks = () => { const l = readLooks(); sel.innerHTML = Object.keys(l).map((n) => `<option>${n.replace(/</g, "&lt;")}</option>`).join(""); };
  looks.onclick = (e) => {
    const a = e.target.dataset?.a;
    if (!a) return;
    const l = readLooks();
    if (a === "save" && nameIn.value.trim()) {
      l[nameIn.value.trim()] = { values: changedTune(values), clock: jf.clock };
      localStorage.setItem(STORE, JSON.stringify(l)); fillLooks(); sel.value = nameIn.value.trim();
    } else if (a === "load" && l[sel.value]) {
      for (const c of TUNE_CONTROLS) values[c.id] = l[sel.value].values[c.id] ?? c.def;
      if (l[sel.value].clock) jf.clock = l[sel.value].clock;
      apply(); syncClock();
    } else if (a === "del" && l[sel.value]) { delete l[sel.value]; localStorage.setItem(STORE, JSON.stringify(l)); fillLooks(); }
  };
  fillLooks();

  function settingsText() {
    const ch = changedTune(values);
    const c = jf.camera;
    const lines = [
      `Skycope look, build ${window.SKYCOPE_BUILD ?? "unknown"}`,
      `view ${jf.viewName} · time ${clockText(c.minutes ?? 0)} · weather ${c.weather ?? "?"}${mist ? " (mist)" : ""}`,
      Object.keys(ch).length ? "changed: " + Object.entries(ch).map(([k, v]) => `${k} ${+v.toFixed(3)}`).join(", ") : "changed: nothing (neutral)",
      `link: ${location.origin}${location.pathname}?${linkQuery()}`,
    ];
    return lines.join("\n");
  }
  function linkQuery() {
    const q = new URLSearchParams(location.search);
    const ch = changedTune(values);
    q.set("tune", Object.keys(ch).length ? Object.entries(ch).map(([k, v]) => `${k}:${+v.toFixed(3)}`).join(",") : "1");
    q.set("view", jf.viewName);
    if (jf.clock?.minutes != null) q.set("tmin", Math.round(jf.clock.minutes)); else q.delete("tmin");
    if (jf.clock?.weather) q.set("tweather", jf.clock.weather); else q.delete("tweather");
    return q.toString().replace(/%3A/g, ":").replace(/%2C/g, ",");
  }
  let urlTimer = 0;
  function persist() {
    clearTimeout(urlTimer);
    urlTimer = setTimeout(() => history.replaceState(null, "", `${location.pathname}?${linkQuery()}`), 300);
  }

  function set(id, v) { values[id] = v; apply(); }
  function apply() {
    jf.tune = comparing ? TUNE_DEFAULTS : values;
    jf.film = comparing ? true : values.film;
    if ("meter" in jf) jf.meter = !comparing && values.autoExposure ? values.meterStrength : 0;
    for (const [id, r] of rows) {
      const v = values[id], dirty = Math.abs(v - r.c.def) > 1e-9;
      if (r.cb) r.cb.checked = !!v; else { r.inp.value = v; r.v.textContent = (+v.toFixed(3)).toString(); }
      r.x.classList.toggle("off", !dirty);
    }
    persist();
  }
  function compare(on) {
    if (comparing === on) return;
    comparing = on;
    root.style.opacity = on ? 0.35 : 1;
    apply();
  }
  window.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.repeat) return;
    const k = e.key.toLowerCase();
    if (k === "t") root.hidden = !root.hidden;
    if (k === "b" && !root.hidden) compare(true);
  });
  window.addEventListener("keyup", (e) => { if (e.key.toLowerCase() === "b") compare(false); });
  root.querySelector('[data-act="hide"]').onclick = () => { root.hidden = true; };

  if (start.minutes != null || start.weather) jf.clock = { ...(start.minutes != null ? { minutes: start.minutes } : {}), ...(start.weather ? { weather: start.weather } : {}) };
  apply();
  syncClock();
  return { root, values, settingsText };
}
