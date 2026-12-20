// Compiles the glows shader's pipelines on the GPU and prints any errors.
import * as vg from "vgpu/node";
import { loadJoinedShaders } from "../../src/joined/shaders-node.js";

const gpu = await vg.init();
const device = gpu.gpu;
const { glows } = await loadJoinedShaders();
const module = device.createShaderModule({ code: glows });
const info = await module.getCompilationInfo();
for (const m of info.messages) console.log(m.type, `${m.lineNum}:${m.linePos}`, m.message);
for (const [vs, fs] of [["vs_fly", "fs_fly"], ["vs_wisp", "fs_wisp"], ["vs_ribbon", "fs_wisp"], ["vs_mote", "fs_mote"]]) {
  device.pushErrorScope("validation");
  device.pushErrorScope("internal");
  try {
    await device.createRenderPipelineAsync({
      layout: "auto", vertex: { module, entryPoint: vs },
      fragment: { module, entryPoint: fs, targets: [{ format: "bgra8unorm" }] },
      primitive: { topology: "triangle-strip" },
    });
    console.log(vs, "ok");
  } catch (e) { console.log(vs, "throw", e.message); }
  const a = await device.popErrorScope(), b = await device.popErrorScope();
  if (a) console.log(vs, "internal", a.message);
  if (b) console.log(vs, "validation", b.message);
}
process.exit(0);
