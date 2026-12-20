// Bounced light on the graphics chip: the volume the shading passes read,
// and the small pass that fills it from the built transfers when the light
// changes (bounce-update.wgsl). The build itself is bounce.js, in a worker.
import { BOUNCE_LAYERS, keyBlend } from "./bounce.js";
import { evalSkySH } from "./lighting.js";

export function createBounceGpu(device, { shader, nx = 128, layers = BOUNCE_LAYERS }) {
  const T = globalThis.GPUTextureUsage;
  const B = globalThis.GPUBufferUsage;
  const volume = device.createTexture({
    label: "bounceVolume", size: [nx, nx, layers * 2], dimension: "3d", format: "rgba16float",
    usage: T.TEXTURE_BINDING | T.STORAGE_BINDING,
  });
  const ground = device.createTexture({
    label: "bounceGround", size: [nx, nx], format: "rgba16float",
    usage: T.TEXTURE_BINDING | T.STORAGE_BINDING,
  });
  const sampler = device.createSampler({
    label: "bounceSampler", magFilter: "linear", minFilter: "linear",
    addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge", addressModeW: "clamp-to-edge",
  });
  const params = device.createBuffer({ label: "bounceParams", size: 64, usage: B.UNIFORM | B.COPY_DST });
  const pf = new Float32Array(16);
  const pu = new Uint32Array(pf.buffer);
  const pipeline = shader ? device.createComputePipeline({
    label: "bounce-update", layout: "auto",
    compute: { module: device.createShaderModule({ label: "bounce-update", code: shader }), entryPoint: "cs_bounce_update" },
  }) : null;

  let built = null; // { keys, K, layers, nx, group, buffers }
  let last = null;
  const state = {
    volumeView: volume.createView({ dimension: "3d" }),
    groundView: ground.createView(),
    sampler,
    get ready() { return !!built; },
    bytes: nx * nx * layers * 2 * 8 + nx * nx * 8,
    // result: bounce.js buildBounce's (or the worker's) keyData, staticData, keys, K.
    upload(result) {
      if (!pipeline) return;
      if (result.nx !== nx || result.layers !== layers) throw new Error(`bounce: built ${result.nx}x${result.layers}, volume ${nx}x${layers}`);
      const make = (label, data) => {
        const buf = device.createBuffer({ label, size: data.byteLength, usage: B.STORAGE | B.COPY_DST });
        device.queue.writeBuffer(buf, 0, data.buffer, data.byteOffset, data.byteLength);
        return buf;
      };
      built?.buffers.forEach((b) => b.destroy());
      const keyBuf = make("bounceKeys", result.keyData);
      const staticBuf = make("bounceStatic", result.staticData);
      const group = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: params } },
          { binding: 1, resource: { buffer: keyBuf } },
          { binding: 2, resource: { buffer: staticBuf } },
          { binding: 3, resource: volume.createView({ dimension: "3d" }) },
          { binding: 4, resource: ground.createView() },
        ],
      });
      built = { keys: result.keys, K: result.K, group, buffers: [keyBuf, staticBuf] };
      state.bytes = nx * nx * layers * 2 * 8 + nx * nx * 8 + result.keyData.byteLength + result.staticData.byteLength;
      last = null;
    },
    // The frame's bounce uniform (frame.bounce) for a lighting state; marks
    // the update pass due when the light has changed. fade: 0..1.
    prepare(lighting, fade) {
      if (!built || fade <= 0) return [0, 0, 0, 0];
      const G = evalSkySH([0, -1, 0], lighting.skySH);
      const skyUp = evalSkySH([0, 1, 0], lighting.skySH);
      const s = lighting.sunWorld;
      const [k0, k1, t] = keyBlend(built.keys, [s[0], s[1], -s[2]]);
      const sig = [...lighting.sunColor, ...skyUp, k0, k1, t];
      if (!last || sig.some((v, i) => Math.abs(v - last[i]) > 1e-4 * Math.max(1, Math.abs(v)))) {
        last = sig;
        pf.set([lighting.sunColor[0], lighting.sunColor[1], lighting.sunColor[2], t, skyUp[0], skyUp[1], skyUp[2], 0], 0);
        pu.set([nx, nx, layers, built.K, k0, k1, 0, 0], 8);
        device.queue.writeBuffer(params, 0, pf);
        state.pending = true;
      }
      return [G[0], G[1], G[2], fade];
    },
    pending: false,
    encode(encoder) {
      if (!state.pending) return;
      state.pending = false;
      const pass = encoder.beginComputePass({ label: "bounce-update" });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, built.group);
      pass.dispatchWorkgroups(Math.ceil(nx / 8), Math.ceil(nx / 8), layers);
      pass.end();
    },
    destroy() {
      volume.destroy();
      ground.destroy();
      params.destroy();
      built?.buffers.forEach((b) => b.destroy());
    },
  };
  return state;
}
