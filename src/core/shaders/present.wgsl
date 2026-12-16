// Fullscreen presentation pass: tonemaps linear HDR output using Skycope's
// exact tone.wgsl curve, or renders diagnostic views (depth, visId, material,
// motion vectors) when debugMode > 0.
import { FrameUniforms } from "./common.wgsl";
import { tonemap } from "../../shaders/tone.wgsl";

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var hdrTex: texture_2d<f32>;
@group(0) @binding(2) var motionTex: texture_2d<f32>;
@group(0) @binding(3) var visTex: texture_2d<u32>;
@group(0) @binding(4) var depthTex: texture_depth_2d;
@group(0) @binding(5) var linearSampler: sampler;

struct PresentOut {
  @builtin(position) clip: vec4f,
  @location(0) uv: vec2f,
}

@vertex
fn vs_present(@builtin(vertex_index) vid: u32) -> PresentOut {
  var pos = array<vec2f, 3>(
    vec2f(-1.0, -1.0),
    vec2f(3.0, -1.0),
    vec2f(-1.0, 3.0),
  );
  let p = pos[vid];
  var out: PresentOut;
  out.clip = vec4f(p, 0.0, 1.0);
  out.uv = vec2f(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  return out;
}

@fragment
fn fs_present(in: PresentOut) -> @location(0) vec4f {
  let mode = frame.switches.z;
  let dims = textureDimensions(hdrTex);
  let px = vec2i(clamp(vec2i(in.uv * vec2f(dims)), vec2i(0), vec2i(dims) - vec2i(1)));

  if (mode == 0u) {
    let sample = textureSampleLevel(hdrTex, linearSampler, in.uv, 0.0);
    let prox = select(0.0, 1.0, sample.a > 0.0);
    let srgb = tonemap(sample.rgb, frame.canopyLight.w, prox);
    return vec4f(srgb, 1.0);
  }
  if (mode == 1u) {
    // Reverse-Z depth visualization (bright = close, black = sky).
    let d = textureLoad(depthTex, px, 0);
    let v = pow(saturate(d * 8.0), 0.45);
    return vec4f(vec3f(v), 1.0);
  }
  if (mode == 2u) {
    // Visibility ID hash visualization (each triangle/instance distinct hue).
    let vis = textureLoad(visTex, px, 0).r;
    if (vis == 0u) {
      return vec4f(0.05, 0.08, 0.14, 1.0);
    }
    var h = vis * 747796405u + 2891336453u;
    h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u;
    h = (h >> 22u) ^ h;
    let c = vec3f(f32(h & 255u), f32((h >> 8u) & 255u), f32((h >> 16u) & 255u)) / 255.0;
    return vec4f(c, 1.0);
  }
  if (mode == 3u) {
    // Motion vector & world-displacement visualization.
    let m = textureLoad(motionTex, px, 0);
    let uvVis = abs(m.xy) * 40.0;
    let dispVis = saturate(m.w * 2.5);
    return vec4f(saturate(uvVis.x), saturate(uvVis.y), dispVis, 1.0);
  }
  // mode == 4u: material class visualization.
  let vis = textureLoad(visTex, px, 0).r;
  if (vis == 0u) {
    return vec4f(0.25, 0.55, 0.90, 1.0); // sky
  }
  if ((vis & 0x80000000u) != 0u) {
    return vec4f(0.85, 0.72, 0.42, 1.0); // terrain
  }
  if ((vis & 0x40000000u) != 0u) {
    return vec4f(0.65, 0.65, 0.70, 1.0); // rock / high-tri
  }
  return vec4f(0.22, 0.76, 0.34, 1.0); // plant
}
