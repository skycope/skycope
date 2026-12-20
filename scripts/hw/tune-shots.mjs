// Headless Chrome over CDP: node tune-shots.mjs <outdir> <port-of-debug> <job>
// jobs: shots (panel pictures + console errors), bench (closed-panel timing, A: 5412 tune, B: 5413 base)
import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
const [out, dbg = "9412", job = "shots"] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless=new", "--enable-unsafe-webgpu", "--enable-features=Vulkan", `--remote-debugging-port=${dbg}`, `--user-data-dir=${out}/profile`, "--window-size=1280,800", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let list;
for (let i = 0; i < 40; i++) { try { list = await (await fetch(`http://127.0.0.1:${dbg}/json`)).json(); break; } catch { await sleep(250); } }
const ws = new WebSocket(list.find((t) => t.type === "page").webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const pend = new Map(); const logs = [];
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); }
  else if (d.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(d.params.type)) logs.push(`${d.params.type}: ${d.params.args.map((a) => a.value ?? a.description).join(" ")}`);
  else if (d.method === "Runtime.exceptionThrown") logs.push("exception: " + (d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text));
};
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expression) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
await send("Runtime.enable"); await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false, screenWidth: 1280, screenHeight: 800 });
async function open(url, wait = 9000) { await send("Page.navigate", { url }); await sleep(wait); }
async function shot(name) {
  const r = await send("Page.captureScreenshot", { format: "jpeg", quality: 80 });
  writeFileSync(`${out}/${name}.jpg`, Buffer.from(r.result.data, "base64"));
}
const B = "http://localhost:5412/joined.html";
if (job === "shots") {
  await open(`${B}?view=shore&tune=1&tmin=750&tweather=clear`);
  await shot("panel-shore-noon");
  await open(`${B}?view=forest&tune=1&tmin=1190&tweather=clear`);
  await shot("panel-forest-sunset");
  await open(`${B}?view=shore&tune=exposure:0.5,saturation:1.35,contrast:1.15,warmth:0.3&tmin=750&tweather=clear`);
  await shot("tuned-shore-noon");
  // buttons and keys, no reload
  await ev(`[...document.querySelectorAll('#tune-panel button')].find(b=>b.textContent==='Night (moon)').click()`);
  await sleep(2500); await shot("button-night");
  await ev(`[...document.querySelectorAll('#tune-panel button')].find(b=>b.textContent==='Storm').click()`);
  await sleep(2500); await shot("button-storm");
  console.log("copy text:", await ev(`document.querySelector('#tune-panel') && (()=>{const t=[...document.querySelectorAll('#tune-panel button')].find(b=>b.textContent==='Copy settings'); return t?'ok':'none'})()`));
  console.log("url now:", await ev("location.search"));
  console.log("state:", JSON.stringify(await ev("JSON.stringify(window.joined.state.camera.minutes)")));
  // T key opens on a page without ?tune
  await open(`${B}?view=shore`, 7000);
  console.log("panel before T:", await ev("!!document.getElementById('tune-panel')"));
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "t", code: "KeyT", text: "t" }); await send("Input.dispatchKeyEvent", { type: "keyUp", key: "t", code: "KeyT" });
  await sleep(1500);
  console.log("panel after T:", await ev("!!document.getElementById('tune-panel') && !document.getElementById('tune-panel').hidden"));
  console.log("errors:", JSON.stringify(logs, null, 1), "joined.errors:", await ev("JSON.stringify(window.joined.errors)"));
} else {
  const res = {};
  for (const [label, port] of [["tune", 5412], ["base", 5413], ["tune", 5412], ["base", 5413]]) {
    for (const view of ["shore", "forest"]) {
      await open(`http://localhost:${port}/joined.html?view=${view}`, 7000);
      const r = await ev(`window.joined.bench(60,{view:"${view}"}).then(JSON.stringify)`);
      (res[`${label} ${view}`] ??= []).push(JSON.parse(r).wallMs.toFixed(2));
    }
  }
  console.log(JSON.stringify(res, null, 1));
}
ws.close(); chrome.kill();
process.exit(0);
