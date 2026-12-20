// Small lights over the joined frame's finished picture (shaders/glows.wgsl):
// live's fireflies (src/fireflies.js: one instanced draw, flown on the GPU),
// the day's motes (src/motes.js),
// the wisp (src/wisp.js: its quads and ribbon) and the home lantern's halo.
// Nothing is drawn, and no pass is begun, while all three are dark.
import { fireflyTraits, createFlySteer } from "../fireflies.js";
import { traceViewProj } from "./cat-traces.js";
import { GIFTS } from "../magic.js";
import { WAKE_LIGHT, GIFT_COLOURS, wakingAt } from "../waking.js";
import { CAMERA_FOV_DEG, CAMERA_NEAR } from "../core/cameras.js";
import { ISLAND } from "../terrain.js";

const FLIES = 500; // a real night has a few hundred, not a wall of them
const GN = 128;
const SPAN = 200;
const TRAIL = 14;
const TRAIL_STEP = 1 / 60;
const U_FLOATS = 180;
const MOTES = 600;

const smooth = (x, a, b) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// crown: the milkwood's ({ x, z, radius, top, ground }, coast m); surface:
// the walker's ground with boulders and landmarks on it.
export function createGlows(device, { shader, core, seed, crown = null, surface, canvasFormat = "bgra8unorm" }) {
  const module = device.createShaderModule({ label: "joined-glows", code: shader });
  const blend = { color: { srcFactor: "one", dstFactor: "one", operation: "add" }, alpha: { srcFactor: "zero", dstFactor: "one", operation: "add" } };
  const layout = device.createBindGroupLayout({
    label: "joined-glows",
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
      { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } },
      { binding: 2, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } },
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth" } },
    ],
  });
  const pipeLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
  const pipe = (vs, fs, topology) => device.createRenderPipeline({
    label: `joined-glows-${vs}`, layout: pipeLayout,
    vertex: { module, entryPoint: vs },
    fragment: { module, entryPoint: fs, targets: [{ format: canvasFormat, blend }] },
    primitive: { topology },
  });
  const flyPipe = pipe("vs_fly", "fs_fly", "triangle-strip");
  const wispPipe = pipe("vs_wisp", "fs_wisp", "triangle-strip");
  const ribbonPipe = pipe("vs_ribbon", "fs_wisp", "triangle-strip");
  const motePipe = pipe("vs_mote", "fs_mote", "triangle-strip");

  const U = globalThis.GPUBufferUsage;
  const uBuf = device.createBuffer({ label: "joined-glows-u", size: U_FLOATS * 4, usage: U.UNIFORM | U.COPY_DST });
  const u = new Float32Array(U_FLOATS);
  const { traits, kinds } = fireflyTraits(seed, FLIES);
  const flyData = new Float32Array(FLIES * 8);
  for (let i = 0; i < FLIES; i++) {
    flyData.set(traits.subarray(i * 4, i * 4 + 4), i * 8);
    flyData[i * 8 + 4] = kinds[i * 2];
    flyData[i * 8 + 5] = kinds[i * 2 + 1];
  }
  const flyBuf = device.createBuffer({ label: "joined-glows-flies", size: flyData.byteLength, usage: U.STORAGE | U.COPY_DST });
  device.queue.writeBuffer(flyBuf, 0, flyData);
  // The ground under them, boulders included, so no light sits in a rock.
  const gx0 = ISLAND.x - SPAN / 2, gz0 = ISLAND.z - SPAN / 2, cell = SPAN / (GN - 1);
  const heights = new Float32Array(GN * GN);
  for (let j = 0; j < GN; j++)
    for (let i = 0; i < GN; i++) {
      let h = -2;
      for (let b = -1; b <= 1; b++)
        for (let a = -1; a <= 1; a++) h = Math.max(h, surface(gx0 + (i + a / 3) * cell, gz0 + (j + b / 3) * cell));
      heights[j * GN + i] = h;
    }
  const groundBuf = device.createBuffer({ label: "joined-glows-ground", size: heights.byteLength, usage: U.STORAGE | U.COPY_DST });
  device.queue.writeBuffer(groundBuf, 0, heights);

  let group = null;
  let groupKey = null;
  const syncGroup = () => {
    const tex = core.textures.depthTex;
    if (tex === groupKey) return;
    groupKey = tex;
    group = device.createBindGroup({
      layout,
      entries: [
        { binding: 0, resource: { buffer: uBuf } },
        { binding: 1, resource: { buffer: flyBuf } },
        { binding: 2, resource: { buffer: groundBuf } },
        { binding: 3, resource: tex.createView() },
      ],
    });
  };

  const steer = createFlySteer();
  // What the land reads to be lit by them (magic-light.js glow slots 0, 1).
  const flyLight = {
    light: 0, centre: [0, -100, 0], radius: 2.6,
    homeLight: 0, home: crown ? [crown.x, crown.ground + 2.2, crown.z] : [0, -500, 0], homeRadius: crown ? Math.min(7, crown.radius * 0.55) : 1,
  };
  const trail = new Float32Array(TRAIL * 4);
  const stamps = new Float64Array(TRAIL).fill(-Infinity);
  const head = { x: 0, y: -100, z: 0 };
  let lastSample = 0, lastTime = -Infinity;
  const vp = new Float32Array(16);
  const state = { flies: 0, wisp: false, lantern: 0, motes: false, drawn: false };
  const drift = [0, 0, 0];
  let moteClock = null;

  // Live wisp.js update: the trail sampled evenly in time, each point fading.
  function stepTrail(x, y, z, time) {
    const moved = Math.hypot(x - head.x, y - head.y, z - head.z);
    if (moved > 14 || time < lastTime || time - lastTime > 1) {
      for (let i = 0; i < TRAIL; i++) { trail.set([x, y, z, 0], i * 4); stamps[i] = -Infinity; }
      lastSample = Math.ceil(time / TRAIL_STEP) * TRAIL_STEP;
      lastTime = time;
      Object.assign(head, { x, y, z });
    }
    for (; lastSample <= time; lastSample += TRAIL_STEP) {
      const f = time > lastTime ? (lastSample - lastTime) / (time - lastTime) : 1;
      trail.copyWithin(8, 4, (TRAIL - 1) * 4);
      stamps.copyWithin(2, 1, TRAIL - 1);
      trail[4] = head.x + (x - head.x) * f;
      trail[5] = head.y + (y - head.y) * f;
      trail[6] = head.z + (z - head.z) * f;
      stamps[1] = lastSample;
    }
    lastTime = time;
    head.x = trail[0] = x; head.y = trail[1] = y; head.z = trail[2] = z;
    trail[3] = 1;
    for (let i = 1; i < TRAIL; i++) trail[i * 4 + 3] = Math.exp(-(time - stamps[i]) * 2.6);
  }

  // magic: the record; pose: the cat ({ x, y, z, air, sleepy }) or null;
  // homeGlow: the home lantern's halo (0 dark); lamp: its globe (coast).
  // Returns the fireflies' light for the land.
  // sunCoast: toward the sun (coast); sunLight: its light (0 by night);
  // wind: coast m/s; wave: the waking's wave on the land ({ radius, tail,
  // presence, x, y, z, tint }) or null.
  function update({ magic, dt, time, night, pose, camera, output, size, homeGlow = 0, lamp = null, sunCoast = [0, 1, 0], sunLight = [0, 0, 0], wind = [0, 0], wave = null }) {
    // Motes: the cloud drifts on the wind round the eye.
    const step = moteClock === null ? 0 : Math.min(0.1, Math.max(0, time - moteClock));
    moteClock = time;
    drift[0] += wind[0] * 0.35 * step;
    drift[2] += wind[1] * 0.35 * step;
    drift[1] = Math.sin(time * 0.05) * 0.4;
    u[156] = drift[0]; u[157] = drift[1]; u[158] = drift[2];
    u[160] = sunCoast[0]; u[161] = sunCoast[1]; u[162] = sunCoast[2];
    u[164] = sunLight[0]; u[165] = sunLight[1]; u[166] = sunLight[2];
    if (wave && wave.presence > 0) {
      const k = 0.8 + 1.5 * night;
      u[168] = wave.radius; u[169] = wave.tail; u[170] = wave.presence;
      u[172] = wave.x; u[173] = wave.y; u[174] = wave.z;
      u[176] = wave.tint[0] * k; u[177] = wave.tint[1] * k; u[178] = wave.tint[2] * k;
    } else u[170] = 0;
    state.motes = sunLight[0] + sunLight[1] + sunLight[2] > 0.02 || u[170] > 0;
    const levels = magic.levels;
    // Fireflies.
    const waking = magic.waking;
    const born = waking?.gift === "fireflies" ? waking : null;
    let level = levels.fireflies ?? 0;
    if (born) level = Math.max(level, smooth(born.age, 1.2, 2.0));
    state.flies = level > 0.002 ? level : 0;
    const f = 1 / Math.tan((CAMERA_FOV_DEG * Math.PI) / 360);
    if (state.flies) {
      const s = steer.step(dt, pose, magic.call);
      u[28] = level; u[29] = s.call; u[30] = s.sleep; u[31] = s.gather;
      u[32] = s.x; u[33] = s.y; u[34] = s.z; u[35] = s.spread;
      u[36] = s.vx * 0.55; u[37] = s.vz * 0.55; u[38] = s.scatter; u[39] = 0;
      const dark = 0.12 + 0.88 * night;
      flyLight.light = Math.min(0.24, level * dark * (0.06 + 0.12 * s.gather + 0.04 * Math.sin(time * 1.3) ** 2 + s.call * 0.2));
      flyLight.centre[0] = s.x; flyLight.centre[1] = s.y + 0.2; flyLight.centre[2] = s.z;
      flyLight.radius = 1.0 + s.spread * 0.35;
      flyLight.homeLight = Math.min(0.4, level * dark * (0.3 + 0.06 * Math.sin(time * 0.55)));
    } else {
      flyLight.light = 0;
      flyLight.homeLight = 0;
      steer.state.lastX = NaN;
    }
    if (crown) { u[40] = crown.x; u[41] = crown.ground; u[42] = crown.z; u[43] = crown.radius * 0.95; }
    else { u[41] = -500; u[43] = 1; }
    u[44] = camera.eye[0]; u[45] = camera.eye[1]; u[46] = camera.eye[2]; u[47] = crown ? crown.top - crown.ground : 8;
    if (born) { u[48] = born.x; u[49] = born.y; u[50] = born.z; u[51] = born.age; } else u[51] = 99;
    u[52] = gx0; u[53] = gz0; u[54] = SPAN; u[55] = GN;

    // The wisp, and the point it kindles in a keepsake for eight seconds.
    const w = magic.wisp;
    const spec = waking ? WAKE_LIGHT[waking.gift] : null;
    let kindled = 0;
    if (spec && waking.age < 8) {
      const peak = spec.day + (spec.night - spec.day) * night;
      kindled = peak > 0 ? (wakingAt(waking.age, spec, night).inside / peak) * (1 - smooth(waking.age, 6, 8)) : 0;
    }
    state.wisp = (Boolean(w?.visible) && w.glow > 0.004) || kindled > 0.004;
    if (state.wisp) {
      const [x, y, z] = w.position;
      u[56] = x; u[57] = y; u[58] = z; u[59] = w.visible ? w.glow : 0;
      u[60] = w.colour[0]; u[61] = w.colour[1]; u[62] = w.colour[2]; u[63] = w.streak ?? 0;
      if (kindled > 0.004) { u[64] = waking.x; u[65] = waking.y; u[66] = waking.z; u[67] = kindled; u[68] = spec.tint[0]; u[69] = spec.tint[1]; u[70] = spec.tint[2]; }
      else u[67] = 0;
      let n = 0;
      for (const gift of GIFTS) if (magic.isAwake?.(gift)) u.set(GIFT_COLOURS[gift], 132 + 4 * n++);
      u[71] = n;
      stepTrail(x, y, z, time);
      u.set(trail, 76);
    } else { u[59] = 0; u[67] = 0; }
    // The home lantern's halo, by night.
    state.lantern = lamp ? homeGlow * smooth(night, 0.05, 0.5) : 0;
    if (lamp) { u[72] = lamp.x; u[73] = lamp.y; u[74] = lamp.z; u[75] = state.lantern; }

    state.drawn = state.motes || state.flies > 0 || state.wisp || state.lantern > 0.001;
    if (state.drawn) {
      u.set(traceViewProj(camera, output[0] / output[1], vp), 0);
      u[16] = output[0]; u[17] = output[1]; u[18] = size[0]; u[19] = size[1];
      u[20] = CAMERA_NEAR; u[21] = time; u[22] = night; u[23] = f * 0.5 * output[1];
    }
    return flyLight;
  }

  // After the resolve, over the output (jitterNdc: this frame's, as the
  // depth it tests against was drawn with it).
  function encode(encoder, targetView, jitterNdc) {
    if (!state.drawn || !targetView) return;
    syncGroup();
    u[24] = (jitterNdc?.[0] ?? 0) * 0.5;
    u[25] = -(jitterNdc?.[1] ?? 0) * 0.5;
    device.queue.writeBuffer(uBuf, 0, u);
    const pass = encoder.beginRenderPass({ label: "joined-glows", colorAttachments: [{ view: targetView, loadOp: "load", storeOp: "store" }] });
    pass.setBindGroup(0, group);
    if (state.motes) { pass.setPipeline(motePipe); pass.draw(4, MOTES); }
    if (state.flies) { pass.setPipeline(flyPipe); pass.draw(4, FLIES); }
    if (state.wisp) {
      pass.setPipeline(ribbonPipe);
      pass.draw(TRAIL * 2);
    }
    if (state.wisp || state.lantern > 0.001) { pass.setPipeline(wispPipe); pass.draw(4, 10); }
    pass.end();
  }

  return {
    state, update, encode,
    dispose() { uBuf.destroy(); flyBuf.destroy(); groundBuf.destroy(); },
  };
}
