// Compute pass: displaces all visible clipmap + horizon-skirt vertices ONCE per
// frame using the exact same geometric wave field as ocean.wgsl & sea-surface.js.
// Both sea-transport (1/4-res) and sea-surface (full-res) read the resulting
// SeaVertex buffer, guaranteeing identical silhouettes and depths.
import { cascade_size } from "./spectrum.wgsl";
import {
  SeaMeshFrame, SeaPatch, SeaVertex,
  PATCH_QUADS, PATCH_VERTS_SIDE, PATCH_VERTS, SKIRT_RING,
  STITCH_NEG_X, STITCH_POS_X, STITCH_NEG_Z, STITCH_POS_Z, TAU,
  project_coast_point, shore_metrics, seabed_depth, set_envelope, breaker_warp,
  sea_footprint, sea_value_noise,
} from "./sea-common.wgsl";

@group(0) @binding(0) var<uniform> seaFrame: SeaMeshFrame;
@group(0) @binding(1) var<storage, read> modes: array<vec4f, 128>;
@group(0) @binding(2) var<storage, read> patches: array<SeaPatch>;
@group(0) @binding(3) var<storage, read_write> vertices: array<SeaVertex>;

const SKIRT_SCALES: array<f32, 9> = array<f32, 9>(
  1.0, 1.25, 1.75, 3.0, 6.5, 16.0, 45.0, 120.0, 260.0
);

fn patch_world_xz(sp: SeaPatch, ix: u32, iz: u32) -> vec2f {
  if (sp.flags.y == SKIRT_RING) {
    let t = f32(ix) / f32(PATCH_QUADS);
    let b = mix(sp.skirt_edge.xy, sp.skirt_edge.zw, t);
    let c = sp.origin_cell.xy;
    return c + (b - c) * SKIRT_SCALES[iz];
  }
  var sx = ix;
  var sz = iz;
  let m = sp.flags.x;
  if (((m & STITCH_NEG_Z) != 0u && iz == 0u) || ((m & STITCH_POS_Z) != 0u && iz == PATCH_QUADS)) {
    sx = sx & ~1u;
  }
  if (((m & STITCH_NEG_X) != 0u && ix == 0u) || ((m & STITCH_POS_X) != 0u && ix == PATCH_QUADS)) {
    sz = sz & ~1u;
  }
  return sp.origin_cell.xy + vec2f(f32(sx), f32(sz)) * sp.origin_cell.z;
}

// Exact geometric wave displacement matching ocean.wgsl (geometry = true)
// and src/sea-surface.js drawn(x, z). Sums cascade 0's 32 modes directly so
// there is zero dependency on wavesPass completing before compute dispatch.
fn geometric_wave_height(p: vec2f, footprint: mat2x2f) -> f32 {
  let metrics = shore_metrics(p);
  let offshore = max(0.0, metrics.x);
  let radial = metrics.yz;
  let inv_r = 1.0 / max(length(p - vec2f(58.0, 70.0)), 1.0);
  let theta = metrics.w / 62.0;
  let dr = 28.0 * cos(2.0 * theta + 0.8) + 21.0 * cos(3.0 * theta + 2.1) + 24.5 * cos(7.0 * theta + 4.5);
  let angular = vec2f(-metrics.z, metrics.y) * inv_r;
  let tangent = angular * 62.0;
  let along_coord = metrics.w;
  let depth = seabed_depth(offshore, along_coord);
  let shallows = exp(-offshore / 12.0);
  let refracted_distance = offshore + 9.0 * (1.0 - shallows);
  let distance_gradient = (radial - angular * dr) * (1.0 + 0.75 * shallows);
  let shoal = clamp(pow(3.7 / max(depth, 0.08), 0.25), 1.0, 2.6);
  let cap = 0.39 * depth + 0.012;
  let open_sea = smoothstep(8.0, 70.0, offshore);
  let shore_weight = 1.0 - open_sea * 0.65;
  let time = seaFrame.eye_time.w;
  var h = 0.0;

  // Breaking train
  {
    let k = 0.4;
    let along = seaFrame.swell.x / k;
    let across = sqrt(max(1.0 - along * along, 0.0));
    let grown = seaFrame.swell.w * set_envelope(along_coord, time) * shoal;
    let a = min(grown, cap);
    let breaking = smoothstep(0.75, 1.0, grown / cap);
    let psi = (-refracted_distance * across + along_coord * along) * k - seaFrame.swell.y * time + seaFrame.swell.z;
    let warp = breaker_warp(psi, 0.08 + 0.57 * breaking, 0.25 + 0.5 * breaking);
    let gradient = (-distance_gradient * across + tangent * along) * k;
    let projected = max(abs(dot(gradient, footprint[0])), abs(dot(gradient, footprint[1]))) * (1.0 + breaking);
    let retained = exp(-0.65 * projected * projected) * shore_weight;
    h += a * cos(warp.x) * retained;
  }

  // Two shorter shore swells (matches geometry=true: i = 1, 2)
  for (var i = 0; i < 2; i++) {
    let sk = seaFrame.shore_k[i];
    let st = seaFrame.shore_t[i];
    let kk = sk.x;
    let along = sk.y;
    let across = sk.z;
    let a = min(sk.w * shoal, cap);
    let phase = (-refracted_distance * across + along_coord * along) * kk - st.x;
    let gradient = (-distance_gradient * across + tangent * along) * kk;
    let projected = max(abs(dot(gradient, footprint[0])), abs(dot(gradient, footprint[1])));
    let retained = exp(-0.65 * projected * projected) * shore_weight;
    let c = cos(phase);
    h += (c + 0.18 * (c * c - 0.5)) * a * retained;
  }

  // Three open-ocean groundswells
  if (open_sea > 0.001) {
    for (var j = 0; j < 3; j++) {
      let gk = seaFrame.ground_k[j];
      let gg = seaFrame.ground_g[j];
      let kv = gk.xy;
      let amp = gk.w * open_sea;
      let phase = dot(kv, p) + gg.x;
      let projected = max(abs(dot(kv, footprint[0])), abs(dot(kv, footprint[1])));
      let retained = exp(-0.65 * projected * projected);
      let group = 0.35 + 1.1 * smoothstep(0.2, 0.8, sea_value_noise(p * gg.y + gg.zw));
      let s = sin(phase);
      h += (s + 0.18 * (s * s - 0.5)) * amp * group * retained;
    }
  }

  // Cascade 0 wind-sea (32 modes directly, damped by felt & filter_area)
  let felt = smoothstep(0.3, 3.5, depth);
  if (felt > 0.0) {
    let xx = dot(footprint[0], footprint[0]);
    let yy = dot(footprint[1], footprint[1]);
    let filter_area = 0.65 * max(xx, yy);
    let size = cascade_size(0);
    let k0 = TAU * 10.0 / size;
    let gain = felt * exp(-k0 * k0 * filter_area);
    if (gain > 0.001) {
      var sum = 0.0;
      for (var m = 0; m < 32; m++) {
        let mode = modes[m];
        sum += mode.z * cos(dot(mode.xy, p) + mode.w);
      }
      h += sum * gain;
    }
  }
  return h;
}

@compute @workgroup_size(64)
fn cs_main(@builtin(global_invocation_id) gid: vec3u) {
  let idx = gid.x;
  if (idx >= seaFrame.counts.y) { return; }
  let patch_idx = idx / PATCH_VERTS;
  let local_idx = idx - patch_idx * PATCH_VERTS;
  let ix = local_idx % PATCH_VERTS_SIDE;
  let iz = local_idx / PATCH_VERTS_SIDE;
  let sp = patches[patch_idx];
  let world_xz = patch_world_xz(sp, ix, iz);

  let eye = seaFrame.eye_time.xyz;
  let flat_rel = vec3f(world_xz.x - eye.x, -eye.y, world_xz.y - eye.z);
  let flat_dist = max(length(flat_rel), 1e-4);
  let flat_dir = flat_rel / flat_dist;

  var y = 0.0;
  var displacement = 0.0;
  if (sp.flags.y != SKIRT_RING) {
    displacement = smoothstep(0.10, 0.28, -flat_dir.y);
    if (displacement > 0.0) {
      let footprint = sea_footprint(
        flat_dir,
        flat_dist,
        seaFrame.forward_aspect.xyz,
        seaFrame.right_near.xyz,
        seaFrame.up_resy.xyz,
        seaFrame.up_resy.w,
      );
      y = geometric_wave_height(world_xz, footprint) * displacement;
    }
  }

  let world_pos = vec3f(world_xz.x, y, world_xz.y);
  let clip_pos = project_coast_point(
    world_pos,
    eye,
    seaFrame.forward_aspect.xyz,
    seaFrame.right_near.xyz,
    seaFrame.up_resy.xyz,
    seaFrame.forward_aspect.w,
    seaFrame.right_near.w,
    seaFrame.lean_jitter.xy,
    seaFrame.lean_jitter.zw,
  );
  // Previous-frame clip position for TSR motion vectors (tracks camera motion;
  // wave vertical motion is tiny at 60 Hz and well within TSR neighborhood clamp).
  let prev_clip = project_coast_point(
    world_pos,
    seaFrame.prev_eye_dt.xyz,
    seaFrame.prev_forward_aspect.xyz,
    seaFrame.prev_right_pad.xyz,
    seaFrame.prev_up_pad.xyz,
    seaFrame.prev_forward_aspect.w,
    seaFrame.right_near.w,
    seaFrame.prev_lean_pad.xy,
    seaFrame.prev_lean_pad.zw,
  );

  vertices[idx] = SeaVertex(vec4f(world_pos, displacement), clip_pos, prev_clip);
}
