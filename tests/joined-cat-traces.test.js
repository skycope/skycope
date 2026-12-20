// Unit tests for src/joined/cat-traces.js and shaders/cat-traces.wgsl (no GPU):
//  - Shader parses cleanly with all 10 entry points, disjoint bindings, core limits
//  - traceViewProj matches core/cameras.js unjittered matrix across views
//  - After a recorded walk, run, jump, landing, swim and shake, the packed
//    instances for prints, kicked sand, water splashes and whiskers match
//    cat.js's own Three.js buffers bit-for-bit
//  - Night bioluminescent glow activates on wet sand at night and stays off by day
//  - Nothing is encoded or uploaded when the cat stands on rock (prints/dust/splash),
//    or across all four traces when idle/switched off
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { resolveShader, reflectSource } from "@vgpu/wgsl/runtime";
import { buildIslandCoreData } from "../src/core/pack.js";
import { buildCameraMatrices } from "../src/core/cameras.js";
import { evaluateLighting } from "../src/core/lighting.js";
import { groundHeight, shoreDistance, ISLAND, islandPoint } from "../src/terrain.js";
import { createViews, VIEW_ORDER } from "../src/joined/views.js";
import { createCatActor } from "../src/joined/actors-cat.js";
import {
  createCatTraces, traceViewProj, packActivePrints, packActiveDust, packActiveSplash, packWhiskers,
  PRINT_STRIDE, PARTICLE_STRIDE, WHISKER_STRIDE,
} from "../src/joined/cat-traces.js";
import { loadJoinedShaders } from "../src/joined/shaders-node.js";

// Ensure WebGPU flag globals exist in Node without a GPU.
globalThis.GPUBufferUsage ??= {
  MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8,
  INDEX: 16, VERTEX: 32, UNIFORM: 64, STORAGE: 128, INDIRECT: 256, QUERY_RESOLVE: 512,
};
globalThis.GPUTextureUsage ??= {
  COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16,
};
globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };

const SEED = 1847;
const INNER = [1246, 779];
const OUTPUT = [1762, 1101];

function createMockDevice() {
  const writes = [];
  const passes = [];
  const makeView = (label) => ({ label });
  const device = {
    writes,
    passes,
    clearLog() { writes.length = 0; passes.length = 0; },
    createBuffer(desc) { return { label: desc.label ?? "buf", size: desc.size, destroy() {} }; },
    createTexture(desc) { return { label: desc.label ?? "tex", createView: () => makeView(desc.label), destroy() {} }; },
    createSampler(desc) { return { label: desc?.label ?? "sampler" }; },
    createShaderModule(desc) { return { label: desc.label }; },
    createBindGroupLayout(desc) { return { label: desc.label, entries: desc.entries }; },
    createPipelineLayout(desc) { return { layouts: desc.bindGroupLayouts }; },
    createRenderPipeline(desc) {
      return {
        label: desc.label,
        getBindGroupLayout: () => ({ label: `${desc.label}-bgl` }),
      };
    },
    createComputePipeline(desc) {
      return {
        label: desc.label,
        getBindGroupLayout: () => ({ label: `${desc.label}-bgl` }),
      };
    },
    createBindGroup(desc) { return { layout: desc.layout, entries: desc.entries }; },
    createCommandEncoder(desc) {
      return {
        label: desc?.label ?? "enc",
        beginComputePass() {
          return { setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, end() {} };
        },
        beginRenderPass(pdesc) {
          const rec = { label: pdesc.label, draws: [], scissor: null, pipelines: [] };
          passes.push(rec);
          let curPipe = null;
          return {
            setPipeline(p) { curPipe = p.label; rec.pipelines.push(curPipe); },
            setBindGroup() {},
            setIndexBuffer() {},
            setScissorRect(x, y, w, h) { rec.scissor = [x, y, w, h]; },
            draw(verts, insts = 1) { rec.draws.push({ pipe: curPipe, verts, insts }); },
            drawIndexed(count, insts = 1) { rec.draws.push({ pipe: curPipe, count, insts }); },
            end() {},
          };
        },
        finish() { return {}; },
      };
    },
    queue: {
      writeBuffer(buf, offset, data, dataOffset = 0, size = undefined) {
        writes.push({ label: buf.label, offset, dataOffset, size: size ?? data.length });
      },
      submit() {},
    },
  };
  return device;
}

function createMockCore(device) {
  const depthTex = device.createTexture({ label: "core-depth" });
  const hdrTex = device.createTexture({ label: "core-hdr" });
  const motionTex = device.createTexture({ label: "core-motion" });
  const visTex = device.createTexture({ label: "core-vis" });
  const shadowTex = device.createTexture({ label: "core-shadow" });
  const frameUniforms = device.createBuffer({ label: "core-frame-u", size: 2048 });
  return {
    width: INNER[0],
    height: INNER[1],
    textures: { depthTex, hdrTex, motionTex, visTex, shadowTex },
    buffers: { frameUniforms },
  };
}

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

test("cat-traces shader parses cleanly with all entry points and disjoint core bindings", async () => {
  const { wgsl } = await resolveShader({
    entry: fileURLToPath(new URL("../src/joined/shaders/cat-traces.wgsl", import.meta.url)),
    validate: "off",
  });
  const info = reflectSource(wgsl);
  const text = JSON.stringify(info);
  for (const ep of [
    "vs_print", "fs_print", "vs_print_glow", "fs_print_glow",
    "vs_dust", "fs_dust", "vs_splash", "fs_splash", "vs_whisker", "fs_whisker",
  ]) {
    assert.ok(text.includes(ep), `missing entry point ${ep}`);
  }
  const seen = new Set();
  let storageCount = 0, textureCount = 0;
  for (const b of info.bindings ?? []) {
    const key = `${b.group}:${b.binding}`;
    assert.ok(!seen.has(key), `duplicate binding ${key} (${b.name})`);
    seen.add(key);
    if (b.addressSpace === "storage") storageCount++;
    if (b.kind === "texture") textureCount++;
  }
  assert.ok(storageCount <= 8, `storage buffers ${storageCount} exceeds core limit 8`);
  assert.ok(textureCount <= 16, `sampled textures ${textureCount} exceeds core limit 16`);

  // Also verify shaders-node.js loads catTraces cleanly.
  const all = await loadJoinedShaders();
  assert.equal(typeof all.catTraces, "string");
  assert.ok(all.catTraces.includes("vs_print") && all.catTraces.includes("vs_whisker"));
});

test("traceViewProj matches core/cameras.js unjittered view-projection across views", () => {
  const views = createViews(null);
  const out = new Float32Array(16);
  for (const name of VIEW_ORDER) {
    const cam = views[name];
    const want = buildCameraMatrices(cam, INNER[0], INNER[1]).viewProjUnjittered;
    traceViewProj(cam, INNER[0] / INNER[1], out);
    for (let i = 0; i < 16; i++) {
      assert.ok(
        Math.abs(out[i] - want[i]) < 1e-5 * Math.max(1, Math.abs(want[i])),
        `${name}[${i}]: ${out[i]} vs ${want[i]}`,
      );
    }
  }
});

test("drawn instances match cat.js buffers across walk, run, jump, landing, swim and shake", () => {
  const packed = buildIslandCoreData(SEED);
  const views = createViews(packed.obstacles);
  const device = createMockDevice();
  const core = createMockCore(device);
  const catActor = createCatActor(device, { shader: "", core, obstacles: packed.obstacles, seed: SEED });
  const traces = createCatTraces(device, { shader: "", core, catActor, output: OUTPUT });
  const targetView = { label: "canvas" };

  let time = 10;
  const dt = 1 / 60;
  const dayLight = evaluateLighting({ minutes: 750, weatherName: "clear", shelter: 0, seed: SEED });
  const nightLight = evaluateLighting({ minutes: 1320, weatherName: "clear", shelter: 0, seed: SEED });
  const stormLight = evaluateLighting({ minutes: 750, weatherName: "storm", shelter: 0, seed: SEED });

  catActor.state.driven = true;
  const shore = views.shore;
  const yaw = shore.yaw;
  const rx = Math.cos(yaw), rz = -Math.sin(yaw);
  const seaDir = shoreDistance(shore.cat[0] + rx, shore.cat[2] + rz) < shoreDistance(shore.cat[0] - rx, shore.cat[2] - rz) ? 1 : -1;

  const stepOne = (input, lighting = dayLight) => {
    time += dt;
    catActor.state.input = input;
    catActor.advance(dt, time);
    const camera = { ...shore, ...catActor.followCamera() };
    catActor.update(dt, { view: camera, camera, lighting, time, size: INNER, outputHeight: OUTPUT[1], output: OUTPUT });
    device.clearLog();
    traces.update({ camera, lighting, size: INNER, output: OUTPUT });
    const enc = device.createCommandEncoder({ label: "test" });
    traces.encodePrints(enc);
    traces.encodePost(enc, targetView, [0, 0]);
    return camera;
  };

  const assertPrintsMatch = (label, lighting = dayLight) => {
    const mesh = catActor.traceObjects.prints.mesh;
    const printTime = mesh.material.uniforms.printTime.value;
    const printNight = catActor.traceObjects.printGlow.material.uniforms.printNight.value;
    const mats = mesh.instanceMatrix.array;
    const life = mesh.geometry.attributes.printLife.array;
    const shape = mesh.geometry.attributes.printShape.array;
    const expected = [];
    for (let i = 0; i < mesh.count; i++) {
      const i4 = i * 4;
      const born = life[i4], strength = life[i4 + 1], wet = life[i4 + 2], rock = life[i4 + 3];
      const age = printTime - born;
      if (age <= 0 || strength <= 0) continue;
      const span = rock > 0.5 ? 18 : 110 + (10 - 110) * wet * (1 - rock);
      const fade = strength * smoothstep(0, 0.08, age) * (1 - smoothstep(span * 0.45, span, age));
      const glow = printNight > 0.01
        ? printNight * wet * (1 - rock) * strength * smoothstep(0, 0.05, age) * (Math.exp(-age * 1.4) * 0.8 + Math.exp(-age * 0.25) * 0.2)
        : 0;
      if (fade > 0.001 || glow > 0.003) expected.push(i);
    }
    assert.equal(traces.state.activePrintSlots, expected.length, `${label}: print count`);
    const packed = traces.probe.printData;
    for (let k = 0; k < expected.length; k++) {
      const i = expected[k];
      const dst = k * PRINT_STRIDE;
      for (let m = 0; m < 16; m++) assert.equal(packed[dst + m], mats[i * 16 + m], `${label} print ${k} mat[${m}]`);
      for (let c = 0; c < 4; c++) {
        assert.equal(packed[dst + 16 + c], life[i * 4 + c], `${label} print ${k} life[${c}]`);
        assert.equal(packed[dst + 20 + c], shape[i * 4 + c], `${label} print ${k} shape[${c}]`);
      }
    }
    // No Three.js updateRanges leak.
    assert.equal(mesh.instanceMatrix.updateRanges.length, 0);
    assert.equal(mesh.geometry.attributes.printLife.updateRanges.length, 0);
    assert.equal(mesh.geometry.attributes.printShape.updateRanges.length, 0);
  };

  const assertParticlesMatch = (label, points, packed, active, isWater) => {
    const tNow = points.material.uniforms.dustTime.value;
    const pos = points.geometry.attributes.position.array;
    const vel = points.geometry.attributes.velocity.array;
    const birth = points.geometry.attributes.birth.array;
    const expected = [];
    if (points.visible) {
      for (let i = 0; i < points.geometry.drawRange.count; i++) {
        const i4 = i * 4;
        const born = birth[i4], seed = birth[i4 + 1], size = birth[i4 + 2];
        const t = tNow - born;
        const life = isWater ? (1 + 0.6 * seed) * (1 + 0.3 * smoothstep(0.012, 0.045, size)) : 0.55 + seed * 0.5;
        if (t > 0 && t < life) expected.push(i);
      }
    }
    assert.equal(active, expected.length, `${label}: particle count`);
    for (let k = 0; k < expected.length; k++) {
      const i = expected[k];
      const dst = k * PARTICLE_STRIDE;
      assert.equal(packed[dst], pos[i * 3], `${label} p${k} x`);
      assert.equal(packed[dst + 1], pos[i * 3 + 1], `${label} p${k} y`);
      assert.equal(packed[dst + 2], pos[i * 3 + 2], `${label} p${k} z`);
      assert.equal(packed[dst + 4], vel[i * 3], `${label} p${k} vx`);
      assert.equal(packed[dst + 5], vel[i * 3 + 1], `${label} p${k} vy`);
      assert.equal(packed[dst + 6], vel[i * 3 + 2], `${label} p${k} vz`);
      for (let c = 0; c < 4; c++) assert.equal(packed[dst + 8 + c], birth[i * 4 + c], `${label} p${k} birth[${c}]`);
    }
    assert.equal(points.geometry.attributes.position.updateRanges.length, 0);
  };

  // 1. Walk on dry sand -> prints + whiskers.
  catActor.place(shore.cat[0], shore.cat[2], yaw, { yaw, elevation: 0.28, distance: 2.2 });
  for (let i = 0; i < 90; i++) stepOne({ move: [0, 1], run: false, jump: false });
  assert.ok(traces.state.activePrints >= 6, `expected prints after walk, got ${traces.state.activePrints}`);
  assert.equal(traces.state.activeGlow, 0, "no bioluminescent glow by day");
  assert.ok(traces.state.printScissor, "print scissor should be set");
  assertPrintsMatch("dry-walk");

  // Whiskers match cat.js LineSegments exactly.
  const wl = catActor.traceObjects.whiskerLines;
  const wantSegs = wl.geometry.attributes.position.count / 2;
  assert.equal(traces.state.activeWhiskers, wantSegs);
  assert.ok(wantSegs >= 100, `expected >= 100 whisker segments, got ${wantSegs}`);
  const wPos = wl.geometry.attributes.position.array;
  const wCol = wl.geometry.attributes.color.array;
  for (let s = 0; s < wantSegs; s++) {
    const o = s * WHISKER_STRIDE;
    const v0 = s * 2, v1 = v0 + 1;
    assert.equal(traces.probe.whiskerData[o], wPos[v0 * 3]);
    assert.equal(traces.probe.whiskerData[o + 1], wPos[v0 * 3 + 1]);
    assert.equal(traces.probe.whiskerData[o + 2], wPos[v0 * 3 + 2]);
    assert.equal(traces.probe.whiskerData[o + 3], wCol[v0 * 4 + 3]);
    assert.equal(traces.probe.whiskerData[o + 4], wPos[v1 * 3]);
    assert.equal(traces.probe.whiskerData[o + 5], wPos[v1 * 3 + 1]);
    assert.equal(traces.probe.whiskerData[o + 6], wPos[v1 * 3 + 2]);
    assert.equal(traces.probe.whiskerData[o + 7], wCol[v1 * 4 + 3]);
  }
  const dayWhiskerR = traces.probe.postUData[40];

  // 2. Run on dry sand -> kicked sand (dust) + prints.
  for (let i = 0; i < 60; i++) stepOne({ move: [0, 1], run: true, jump: false });
  assert.ok(traces.state.activeDust > 0, `expected kicked sand while running, got ${traces.state.activeDust}`);
  assertParticlesMatch("run-dust", catActor.traceObjects.dustPoints, traces.probe.dustData, traces.state.activeDust, false);
  const dustPass = device.passes.find((p) => p.label === "cat-traces-post");
  assert.ok(dustPass?.draws.some((d) => d.pipe === "cat-traces-dust" && d.insts === traces.state.activeDust));

  // 3. Jump and landing on dry sand -> landing prints + landing dust burst.
  stepOne({ move: [0, 1], run: true, jump: true });
  let wasAir = false, landed = false;
  for (let i = 0; i < 120; i++) {
    stepOne({ move: [0, 1], run: true, jump: false });
    if (catActor.walker.cat.air > 0.02) wasAir = true;
    if (wasAir && catActor.walker.cat.air === 0) { landed = true; break; }
  }
  assert.ok(landed, "cat should have jumped and landed");
  // Advance 2 frames so newly spawned landing grains have t > 0 and prints fade in.
  stepOne({ move: [0, 0], run: false, jump: false });
  stepOne({ move: [0, 0], run: false, jump: false });
  assert.ok(traces.state.activeDust > 0, "expected landing dust burst");
  assertParticlesMatch("land-dust", catActor.traceObjects.dustPoints, traces.probe.dustData, traces.state.activeDust, false);
  assertPrintsMatch("land-prints");

  // 4. Walk on wet sand (inland ~1.25 m, clear of boulders) as a wave recedes at night -> wet prints + bioluminescent glow.
  let wx = shore.cat[0], wz = shore.cat[2];
  for (let s = 0; s < 40 && shoreDistance(wx, wz) > 1.3; s++) { wx += rx * seaDir * 0.15; wz += rz * seaDir * 0.15; }
  const clearWetSand = (x, z, h) => {
    for (let d = 0; d <= 2.5; d += 0.5) {
      const px = x + Math.sin(h) * d, pz = z + Math.cos(h) * d;
      const inl = shoreDistance(px, pz);
      if (inl < 0.8 || inl > 1.7) return false;
      if (catActor.walker.surface(px, pz) > groundHeight(px, pz) + 0.02) return false;
    }
    return true;
  };
  let wetYaw = yaw;
  for (let s = 0; s < 40 && !clearWetSand(wx, wz, wetYaw); s++) {
    wx += Math.sin(yaw) * 0.5; wz += Math.cos(yaw) * 0.5;
    for (let k = 0; k < 20 && shoreDistance(wx, wz) > 1.4; k++) { wx += rx * seaDir * 0.1; wz += rz * seaDir * 0.1; }
    for (let k = 0; k < 20 && shoreDistance(wx, wz) < 1.1; k++) { wx -= rx * seaDir * 0.1; wz -= rz * seaDir * 0.1; }
  }
  // Advance clock slightly if a swell crest is currently washing over the spot.
  catActor.place(wx, wz, wetYaw, { yaw: wetYaw, elevation: 0.24, distance: 2.2 });
  for (let i = 0; i < 420 && traces.state.activeGlow === 0; i++) {
    // Walk slowly in place / back and forth on wet sand until the swash draws back.
    const fwd = (Math.floor(i / 60) % 2 === 0) ? 1 : -1;
    stepOne({ move: [0, fwd], run: false, jump: false }, nightLight);
  }
  const pm = catActor.traceObjects.prints.mesh;
  const wc = catActor.walker.cat;
  const wd = catActor.walker.water(wc.x, wc.z).level - catActor.walker.surface(wc.x, wc.z);
  const lastLife = pm.count > 0 ? Array.from(pm.geometry.attributes.printLife.array.subarray((pm.count - 1) * 4, pm.count * 4)) : [];
  assert.ok(
    traces.state.activeGlow > 0,
    `expected night bioluminescent print glow on wet sand, got ${traces.state.activeGlow} (night=${nightLight.night}, printNight=${catActor.traceObjects.printGlow?.material.uniforms.printNight.value}, inland=${shoreDistance(wc.x, wc.z).toFixed(2)}, waterDepth=${wd.toFixed(3)}, amp=${wc.gaitAmp.toFixed(2)}, speed=${wc.speed.toFixed(2)}, splash=${traces.state.activeSplash}, count=${pm.count}, lastLife=${JSON.stringify(lastLife)}, time=${time.toFixed(2)})`,
  );
  const nightPrintPass = device.passes.find((p) => p.label === "cat-traces-prints");
  assert.ok(nightPrintPass?.draws.some((d) => d.pipe === "cat-traces-print-glow"), "expected glow draw at night");
  assertPrintsMatch("night-wet-walk", nightLight);
  // Whiskers must be significantly dimmer at night and in storm than in clear noon sun.
  const nightWhiskerR = traces.probe.postUData[40];
  // 0.4: the clear-day sky fill is 0.6 of the sun (lighting.js
  // DAY_SKY_SCALE), so whiskers in noon shade are dimmer; night is unchanged.
  assert.ok(nightWhiskerR < dayWhiskerR * 0.4, `night whiskers (${nightWhiskerR}) should dim vs day (${dayWhiskerR})`);
  stepOne({ move: [0, 0], run: false, jump: false }, stormLight);
  const stormWhiskerR = traces.probe.postUData[40];
  // 1.6: under cloud the eye opens for the land (core/lighting.js LAND_EYE), so the
  // rain's even light lands near a clear noon's; it must not far outshine the sun.
  assert.ok(stormWhiskerR < dayWhiskerR * 1.6, `rain whiskers (${stormWhiskerR}) should not outshine day (${dayWhiskerR})`);

  // Wade / swim in deeper water -> splash points populate and match.
  const intoSeaYaw = Math.atan2(rx * seaDir, rz * seaDir);
  catActor.place(wx + rx * seaDir * 2.5, wz + rz * seaDir * 2.5, intoSeaYaw, { yaw: intoSeaYaw, elevation: 0.2, distance: 2.2 });
  let peakSplash = 0;
  for (let i = 0; i < 90; i++) {
    stepOne({ move: [0, 1], run: true, jump: false }, dayLight);
    if (traces.state.activeSplash > peakSplash) {
      peakSplash = traces.state.activeSplash;
      assertParticlesMatch("swim-splash", catActor.traceObjects.splashPoints, traces.probe.splashData, traces.state.activeSplash, true);
    }
  }
  assert.ok(peakSplash > 0, `expected water splashes while swimming/wading, got ${peakSplash}`);

  // Climb out of belly-deep sea water onto dry sand and verify the shake bursts flying drops.
  const shoreTheta = Math.atan2(shore.cat[2] - ISLAND.z, shore.cat[0] - ISLAND.x);
  // Pick a boulder-free angle near shoreTheta to wade straight out of the sea.
  let shakeTheta = shoreTheta;
  for (let k = 0; k < 20; k++) {
    const t = shoreTheta + k * 0.04;
    let ok = true;
    for (let inl = -2.5; inl <= 2.5; inl += 0.5) {
      const pt = islandPoint(t, inl);
      if (catActor.walker.surface(pt.x, pt.z) > groundHeight(pt.x, pt.z) + 0.02) { ok = false; break; }
    }
    if (ok) { shakeTheta = t; break; }
  }
  // A shake needs soak > -0.13: 0.126 m of water at stand height 0.22 (walker LEG 0.308); 1.5 m out reaches only 0.116.
  const seaPt = islandPoint(shakeTheta, -2.4);
  const outSeaYaw = Math.atan2(ISLAND.x - seaPt.x, ISLAND.z - seaPt.z);
  catActor.place(seaPt.x, seaPt.z, outSeaYaw, { yaw: outSeaYaw, elevation: 0.2, distance: 1.8 });
  for (let i = 0; i < 20; i++) stepOne({ move: [0, 0], run: false, jump: false }, dayLight);
  let shook = false, shakeSplash = 0;
  for (let i = 0; i < 720; i++) {
    const ashore = shoreDistance(catActor.walker.cat.x, catActor.walker.cat.z) > 2.2;
    stepOne({ move: [0, ashore ? 0 : 1], run: false, jump: false }, dayLight);
    if (catActor.walker.cat.shake >= 0.3) {
      shook = true;
      shakeSplash = traces.state.activeSplash;
      assertParticlesMatch("shake-splash", catActor.traceObjects.splashPoints, traces.probe.splashData, traces.state.activeSplash, true);
      break;
    }
  }
  assert.ok(shook, `cat should shake after leaving the water (inland=${shoreDistance(catActor.walker.cat.x, catActor.walker.cat.z).toFixed(2)}, soak=${catActor.walker.cat.soak?.toFixed(2)}, dryFor=${catActor.walker.cat.dryFor?.toFixed(2)}, shaken=${catActor.walker.cat.shaken})`);
  assert.ok(shakeSplash > 0, `expected flying drops during shake, got ${shakeSplash}`);

  // 5. Switches independently disable each trace with zero upload and zero draw.
  traces.state.prints = false;
  traces.state.dust = false;
  traces.state.splash = false;
  traces.state.whiskers = false;
  stepOne({ move: [0, 1], run: true, jump: false }, dayLight);
  assert.equal(traces.state.activePrints, 0);
  assert.equal(traces.state.activeGlow, 0);
  assert.equal(traces.state.activeDust, 0);
  assert.equal(traces.state.activeSplash, 0);
  assert.equal(traces.state.activeWhiskers, 0);
  assert.equal(device.writes.length, 0, "no GPU buffer upload when all switches are off");
  assert.equal(device.passes.length, 0, "no render pass when all switches are off");

  traces.dispose();
  catActor.dispose();
});

test("nothing is encoded when the cat stands on rock", () => {
  const packed = buildIslandCoreData(SEED);
  const views = createViews(packed.obstacles);
  const device = createMockDevice();
  const core = createMockCore(device);
  const catActor = createCatActor(device, { shader: "", core, obstacles: packed.obstacles, seed: SEED });
  const traces = createCatTraces(device, { shader: "", core, catActor, output: OUTPUT });
  const targetView = { label: "canvas" };
  const lighting = evaluateLighting({ minutes: 750, weatherName: "clear", shelter: 0, seed: SEED });

  // Find a real dry boulder top on the island (surface > groundHeight + 0.1, inland > 2).
  let rockSpot = null;
  for (const d of packed.obstacles.domes) {
    for (let j = 0; j < d.nz && !rockSpot; j++) {
      for (let i = 0; i < d.nx; i++) {
        const h = d.heights[j * d.nx + i];
        if (!Number.isFinite(h)) continue;
        const x = d.x0 + (i + 0.5) * d.cell;
        const z = d.z0 + (j + 0.5) * d.cell;
        if (shoreDistance(x, z) > 2 && h > groundHeight(x, z) + 0.15) {
          rockSpot = { x, z };
          break;
        }
      }
    }
    if (rockSpot) break;
  }
  assert.ok(rockSpot, "expected at least one dry boulder dome on the island");

  catActor.state.driven = true;
  catActor.place(rockSpot.x, rockSpot.z, 0, { yaw: 0, elevation: 0.25, distance: 2.5 });
  let time = 5;
  const dt = 1 / 60;
  // Stand still on rock for several frames (past dust/splash first-frame compile flag).
  for (let i = 0; i < 10; i++) {
    time += dt;
    catActor.state.input = { move: [0, 0], run: false, jump: false };
    catActor.advance(dt, time);
    const camera = { ...views.shore, ...catActor.followCamera() };
    catActor.update(dt, { view: camera, camera, lighting, time, size: INNER, outputHeight: OUTPUT[1], output: OUTPUT });
    device.clearLog();
    traces.update({ camera, lighting, size: INNER, output: OUTPUT });
    const enc = device.createCommandEncoder({ label: "rock" });
    traces.encodePrints(enc);
    traces.encodePost(enc, targetView, [0, 0]);
  }
  // Prints, dust and splashes must all be completely inactive with zero print pass and zero uploads.
  assert.equal(traces.state.activePrints, 0, "no prints on dry rock");
  assert.equal(traces.state.activeGlow, 0, "no print glow on dry rock");
  assert.equal(traces.state.activeDust, 0, "no dust standing on rock");
  assert.equal(traces.state.activeSplash, 0, "no splash standing on rock");
  assert.ok(!device.passes.some((p) => p.label === "cat-traces-prints"), "no print pass encoded on rock");
  assert.ok(!device.writes.some((w) => w.label === "cat-traces-prints" || w.label === "cat-traces-dust" || w.label === "cat-traces-splash"), "no print/dust/splash upload on rock");

  // With whiskers off as well, literally zero passes and zero uploads are encoded.
  traces.state.whiskers = false;
  time += dt;
  catActor.advance(dt, time);
  const camera = { ...views.shore, ...catActor.followCamera() };
  catActor.update(dt, { view: camera, camera, lighting, time, size: INNER, outputHeight: OUTPUT[1], output: OUTPUT });
  device.clearLog();
  traces.update({ camera, lighting, size: INNER, output: OUTPUT });
  const enc = device.createCommandEncoder({ label: "rock-none" });
  traces.encodePrints(enc);
  traces.encodePost(enc, targetView, [0, 0]);
  assert.equal(device.writes.length, 0, "zero buffer writes when standing on rock with no active trace");
  assert.equal(device.passes.length, 0, "zero render passes when standing on rock with no active trace");

  traces.dispose();
  catActor.dispose();
});
