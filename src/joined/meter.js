// The camera's meter: mean log luminance of the HDR frame (land and sea at
// full weight, sky a third, centre-weighted), eased over about a second on
// the GPU, and the exposure it asks for folded into the resolve's gains in
// place, so nothing waits on a readback. The CPU eye (lighting.js landEV)
// still sets the base; the meter only moves it by `share` of the way to the
// frame's own key, within [-EV_DOWN, +EV_UP].

const EV_UP = 1.5;
const EV_DOWN = 0.75;
// The key the meter holds a frame to, in log2 of HDR luminance before the
// tone gain: the open noon views' own mean (shore -2.5, scrub -2.7; the
// forest at noon reads -4.8, in tree shade at 18:10 -5.9), so open views
// are left as they are.
export const METER_KEY = -2.6;

const WGSL = /* wgsl */ `
struct Params { dt: f32, share: f32, key: f32, snap: f32, up: f32, down: f32, pad0: f32, pad1: f32 };
@group(0) @binding(0) var hdr: texture_2d<f32>;
@group(0) @binding(1) var<uniform> P: Params;
// state: [ev applied, metered mean log2, weight sum, frames]
@group(0) @binding(2) var<storage, read_write> state: array<f32, 4>;
// The resolve's uniform block as words: tone_gain_rgb at 16..18.
@group(0) @binding(3) var<storage, read_write> resolve: array<f32, 24>;
var<workgroup> sumL: array<f32, 256>;
var<workgroup> sumW: array<f32, 256>;

@compute @workgroup_size(16, 16)
fn main(@builtin(local_invocation_index) li: u32, @builtin(local_invocation_id) lid: vec3u) {
  let dim = vec2f(textureDimensions(hdr));
  var l = 0.0;
  var w = 0.0;
  for (var j = 0u; j < 4u; j++) {
    for (var i = 0u; i < 4u; i++) {
      let cell = vec2f(f32(lid.x * 4u + i), f32(lid.y * 4u + j)) + 0.5;
      let uv = cell / 64.0;
      let px = vec2i(clamp(uv * dim, vec2f(0.0), dim - 1.0));
      let c = textureLoad(hdr, px, 0);
      let y = dot(c.rgb, vec3f(0.2126, 0.7152, 0.0722));
      let r = uv - 0.5;
      let wt = (1.0 - 1.2 * dot(r, r)) * select(1.0, 0.33, c.a <= 0.0);
      // Glints and the sun's disc do not move a meter that averages logs much,
      // but a clamp keeps one hot pixel from moving it at all.
      l += wt * log2(clamp(y, 1e-4, 16.0));
      w += wt;
    }
  }
  sumL[li] = l;
  sumW[li] = w;
  workgroupBarrier();
  for (var s = 128u; s > 0u; s >>= 1u) {
    if (li < s) { sumL[li] += sumL[li + s]; sumW[li] += sumW[li + s]; }
    workgroupBarrier();
  }
  if (li == 0u) {
    let mean = sumL[0] / max(sumW[0], 1e-6);
    let want = clamp(P.share * (P.key - mean), -P.down, P.up);
    // Eye and camera settle over about a second; a cut takes it at once.
    let k = select(1.0 - exp(-P.dt / 0.9), 1.0, P.snap > 0.5 || state[3] < 1.0);
    let ev = state[0] + (want - state[0]) * k;
    state[0] = ev;
    state[1] = mean;
    state[2] = sumW[0];
    state[3] = state[3] + 1.0;
    let g = exp2(ev);
    resolve[16] *= g;
    resolve[17] *= g;
    resolve[18] *= g;
  }
}
`;

export function createMeter(device) {
  const BU = globalThis.GPUBufferUsage;
  const module = device.createShaderModule({ label: "joined-meter", code: WGSL });
  const pipeline = device.createComputePipeline({ label: "joined-meter", layout: "auto", compute: { module, entryPoint: "main" } });
  const params = device.createBuffer({ label: "joined-meter-params", size: 32, usage: BU.UNIFORM | BU.COPY_DST });
  const state = device.createBuffer({ label: "joined-meter-state", size: 16, usage: BU.STORAGE | BU.COPY_SRC | BU.COPY_DST });
  const data = new Float32Array(8);
  let groups = null, groupKey = null, groupBuf = null;
  return {
    // share 0: the meter still reads (and reports) but leaves the gains.
    encode(encoder, hdrView, resolveBuffer, { dt, share, snap }) {
      data.set([dt, share, METER_KEY, snap ? 1 : 0, EV_UP, EV_DOWN, 0, 0]);
      device.queue.writeBuffer(params, 0, data);
      if (groupKey !== hdrView || groupBuf !== resolveBuffer) {
        groupKey = hdrView; groupBuf = resolveBuffer;
        groups = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
          { binding: 0, resource: hdrView },
          { binding: 1, resource: { buffer: params } },
          { binding: 2, resource: { buffer: state } },
          { binding: 3, resource: { buffer: resolveBuffer } },
        ] });
      }
      const pass = encoder.beginComputePass({ label: "joined-meter" });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, groups);
      pass.dispatchWorkgroups(1);
      pass.end();
    },
    // { ev, mean } after the GPU is done (tests, captures).
    async read() {
      const out = device.createBuffer({ size: 16, usage: BU.MAP_READ | BU.COPY_DST });
      const e = device.createCommandEncoder();
      e.copyBufferToBuffer(state, 0, out, 0, 16);
      device.queue.submit([e.finish()]);
      await out.mapAsync(1);
      const [ev, mean, weight, frames] = new Float32Array(out.getMappedRange().slice(0));
      out.unmap(); out.destroy();
      return { ev, mean, weight, frames };
    },
  };
}
