// Where the main thread's milliseconds go per frame, from the V8 sampling
// profiler on an unminified build (HW_NOMINIFY=1 node scripts/hw/build-ref.mjs WORK prof <root>):
//   node scripts/hw/cpu.mjs --path /prof/ [--scenes forest,shore,swim] [--renderer classic|unified] [--seconds 8]
// Self time is grouped by function name into simulation, vegetation
// packing, Three traversal and matrix work, draw submission, uniforms and
// WebGPU passes; the top functions are listed so the grouping can be checked.
import { join } from "node:path";
import { mkdir } from "node:fs/promises";
import { launch, openTab, installProbe, pageKit, sleep, load, r2 } from "./lib.mjs";
import { ISLAND } from "../../src/terrain.js";

const arg = (name, fallback) => { const i = process.argv.indexOf("--" + name); return i < 0 ? fallback : process.argv[i + 1] ?? true; };
const PORT = Number(arg("port", 5343)), CDP = Number(arg("cdp", 9471)), PATH = arg("path", "/prof/");
const RENDERER = arg("renderer", "classic"), SECONDS = Number(arg("seconds", 8));
const SCENES = arg("scenes", "forest,shore,swim").split(",");
const OUT = arg("out", "/tmp/hw-cpu");
await mkdir(OUT, { recursive: true });
const HOME = Math.atan2(-ISLAND.z, 6 - ISLAND.x);
const SHORE = `__kit.shore = (t, inland) => { const s = skycope, cx = ${ISLAND.x}, cz = ${ISLAND.z}; let r = 20; while (r < 140 && s.walker.surface(cx + Math.cos(t) * r, cz + Math.sin(t) * r) > 0.05) r += 0.25; r -= inland; return { x: cx + Math.cos(t) * r, z: cz + Math.sin(t) * r, out: Math.atan2(Math.cos(t), Math.sin(t)), along: Math.atan2(-Math.sin(t), Math.cos(t)) }; }`;
const setup = {
  forest: `__kit.place(73, 49, 0.9, 0.22, 4.2); __kit.keys(["w", "shift"])`,
  shore: `(() => { const p = __kit.shore(${HOME - 0.7}, 3); __kit.place(p.x, p.z, p.along, 0.22, 4); })(); __kit.keys(["w", "shift"])`,
  swim: `(() => { const p = __kit.shore(${HOME}, -7); __kit.place(p.x, p.z, p.along, 0.3, 3.4); })(); __kit.keys(["w"])`,
};
// First match wins.
const GROUPS = [
  ["vegetation LOD packing", /packLod|packChunk|packInstances|fitPackedBounds|updateLod|planChunk|holdShadow|lodChunk|instanceLod|packRows|fadeOf/i],
  ["draw submission (GL state, programs, uniforms)", /renderBufferDirect|setProgram|renderObject|renderObjects|renderScene|drawElements|drawArrays|renderInstances|setValue|upload|refreshUniforms|refreshMaterial|WebGLUniforms|WebGLState|WebGLBindingStates|WebGLTextures|setMaterial|useProgram|bindTexture|uniform|bufferSubData|getProgram|materialNeeds|setMode|setIndex|markUniforms|onBeforeRender|onBeforeShadow|WebGLAttributes|WebGLGeometries|WebGLObjects|update\b|setTest|setFunc|setMask|setBlending|setFlipSided|setCullFace|setPolygonOffset|setLock|bindFramebuffer|setupVertexAttributes|enableAttribute|texture2D|clear$|setRenderTarget|blitFramebuffer|WebGLShadowMap|getDepthMaterial/],
  ["Three traversal, culling, sorting, matrices", /projectObject|intersectsObject|intersectsSphere|intersectsSprite|updateMatrixWorld|updateWorldMatrix|multiplyMatrices|applyMatrix4|setFromProjectionMatrix|painterSort|reversePainterSort|WebGLRenderList|push$|unshift|sort$|traverse|traverseVisible|compose|setFromMatrixPosition|getInverse|invert|copy$|distanceToPoint|WebGLRenderStates|WebGLLights|setupView|setup$|freezeStatic/],
  ["unified encode (gpu-world)", /^visit$|^draw$|drawIndexed|setBindGroup|setVertexBuffer|beginRenderPass|createCommandEncoder|^render$|packWorld|instances|vertexBuffer/],
  ["WebGPU sea/sky passes and queue", /writeBuffer|writeTexture|submit|createBindGroup|^pass$|^set$|effect|^frame$|finish|getCurrentTexture|createView|waveModes|^write$|createUniforms|magicUniforms|skyEventUniforms|updateIslandTable|swellUniform/],
  ["simulation (cat, walker, boat, wildlife, wake, sound, quest)", /walker|updateCat|cat|rig|paw|gait|wildlife|penguin|seal|whale|critter|fauna|flock|bird|tortoise|boat|ride|wake|sound|thread|journey|quest|magic|wisp|motes|fireflies|precipitation|weather|surface|groundHeight|shoreDistance|islandPoint|noise|blocker|obstacle|habitat|swell|sea|waterHeight|sample|footstep|interest|discover|lighting|sunlight|celestial|skyAt|lens|canopy|wind|animal|pose|skeleton|bone|spring|camera/i],
];
const browser = await launch({ cdp: CDP, profile: join(OUT, "profile") });
try {
  const tab = await openTab(browser, { init: `() => { ${installProbe.toString()}; installProbe({ hooks: false }); }` });
  await tab.navigate(`http://127.0.0.1:${PORT}${PATH}?perf&seed=1847&weather=clear&minutes=750&magic=boat${RENDERER === "unified" ? "&renderer=unified" : ""}`);
  await tab.waitFor("!!(window.skycope && skycope.revealedAt !== undefined && skycope.boat)", 900, 100);
  await sleep(6000);
  await tab.evaluate(`(${pageKit})(); ${SHORE}; skycope.budget.pin(0); true`);
  await tab.send("Profiler.enable");
  await tab.send("Profiler.setSamplingInterval", { interval: 100 });
  for (const scene of SCENES) {
    await tab.evaluate(`${setup[scene]}; true`);
    await sleep(2000);
    await tab.evaluate(`__kit.mark()`);
    await tab.send("Profiler.start");
    await sleep(SECONDS * 1000);
    const { profile } = (await tab.send("Profiler.stop")).result;
    const d = await tab.evaluate(`__kit.read()`);
    const frames = d.stamps.length;
    const self = new Map();
    const byId = new Map(profile.nodes.map((n) => [n.id, n]));
    const dts = profile.timeDeltas;
    let total = 0;
    profile.samples.forEach((id, i) => {
      const n = byId.get(id), dt = dts[i] / 1000;
      const name = n.callFrame.functionName || `(anon ${n.callFrame.url.split("/").pop().slice(0, 18)}:${n.callFrame.lineNumber})`;
      if (name === "(idle)" || name === "(program)" && false) return;
      total += dt;
      self.set(name, (self.get(name) ?? 0) + dt);
    });
    const groups = new Map();
    for (const [name, ms] of self) {
      const g = name === "(garbage collector)" ? "garbage collection" : name === "(program)" ? "browser/native outside JS (GL and GPU command encoding, compositor)" : GROUPS.find(([, re]) => re.test(name))?.[0] ?? "other JS";
      groups.set(g, (groups.get(g) ?? 0) + ms);
    }
    const cpuP50 = d.cpu.slice().sort((a, b) => a - b)[d.cpu.length >> 1];
    console.log(`\n${scene} ${RENDERER}: ${frames} frames, renderFrame cpu p50 ${r2(cpuP50)} ms, sampled non-idle main thread ${r2(total / frames)} ms/frame (load ${load()})`);
    for (const [g, ms] of [...groups].sort((a, b) => b[1] - a[1])) console.log(`  ${r2(ms / frames).toFixed(2).padStart(6)} ms/frame  ${g}`);
    console.log(`  top self: ${[...self].filter(([n]) => !n.startsWith("(")).sort((a, b) => b[1] - a[1]).slice(0, 22).map(([n, ms]) => `${n} ${r2(ms / frames)}`).join(", ")}`);
  }
} finally {
  await browser.close();
}
