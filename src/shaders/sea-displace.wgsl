// Compute pass: displaces all visible clipmap + horizon-skirt vertices ONCE per
// frame, pre-evaluates the 6 broad analytical swells (breaking train, 3 shore
// swells, 3 groundswells) + offshore/depth per vertex, skips wave ALU on inland
// vertices, and writes per-vertex classification flags (`vertexFlags[]`) for
// watertight per-triangle bucket routing (OPEN / COAST / ROCK / WAKE) and
// conservative land-depth occlusion culling.
import { cascade_size } from "./spectrum.wgsl";
import { rock_slots, ROCK_SUPPORT } from "./rocks.wgsl";
import {
  SeaMeshFrame, SeaPatch, SeaVertex,
  PATCH_QUADS, PATCH_VERTS_SIDE, PATCH_VERTS, SKIRT_RING,
  STITCH_NEG_X, STITCH_POS_X, STITCH_NEG_Z, STITCH_POS_Z, TAU,
  SHORE_INLAND_CUTOFF, SHORE_TRANSPORT_CUTOFF,
  SW_ROCKS, SW_WAKES, SW_ROCK_TRANSPORT, sw_on,
  VF_INLAND, VF_COAST, VF_ROCK_COLLAR, VF_WAKE, VF_WAKE_HULL, VF_WAKE_TRAIL, VF_WAKE_CAT, VF_WAKE_MOVERS, VF_WAKE_MIRROR,
  project_coast_point, shore_metrics, seabed_depth, set_envelope, breaker_warp,
  sea_footprint, sea_value_noise,
} from "./sea-common.wgsl";

@group(0) @binding(0) var<uniform> seaFrame: SeaMeshFrame;
@group(0) @binding(1) var<storage, read> modes: array<vec4f, 128>;
@group(0) @binding(2) var<storage, read> patches: array<SeaPatch>;
@group(0) @binding(3) var<storage, read_write> vertices: array<SeaVertex>;
@group(0) @binding(4) var<storage, read_write> vertexFlags: array<u32>;
@group(0) @binding(5) var shoreRocks: texture_2d<f32>;
@group(0) @binding(6) var shoreGrid: texture_2d<u32>;
@group(0) @binding(7) var catWake: texture_2d<f32>;

const SKIRT_SCALES: array<f32, 9> = array<f32, 9>(
  1.0, 1.25, 1.75, 3.0, 6.5, 16.0, 45.0, 120.0, 260.0
);
const RGRID_CELLS: u32 = 100u;
const RLIST_MAX: u32 = 48u;
const ROCK_COLLAR_REACH: f32 = 3.5;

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

fn sphere_grazes_ray(origin: vec3f, ray: vec3f, dist: f32, sphere: vec4f, pad: f32) -> bool {
  let r = sphere.w + pad;
  let o = sphere.xyz - origin;
  let along = dot(o, ray);
  return along > -r && along < dist + pad && (dot(o, o) - along * along) < r * r;
}

// Conservative per-vertex rock collar + rock_hides occlusion check.
// When rockTransport is ON, only vertices within 3.5 m of a boulder waterline OR
// potentially behind a boulder silhouette (rock_hides) enter the full-res ROCK bucket.
fn vertex_needs_rock(
  p_xz: vec2f,
  eye: vec3f,
  flat_dir: vec3f,
  flat_dist: f32,
  cell_size: f32,
  rock_transport_on: bool,
) -> bool {
  let slots = rock_slots(p_xz, shoreGrid);
  if (slots.y == 0u) {
    if (cell_size < 2.0) { return false; }
    // On coarser rings (dx >= 2 m), check half-cell corners so a rock cell straddling
    // a triangle edge cannot be missed.
    let h = cell_size * 0.5;
    if (rock_slots(p_xz + vec2f(h, 0.0), shoreGrid).y == 0u
      && rock_slots(p_xz - vec2f(h, 0.0), shoreGrid).y == 0u
      && rock_slots(p_xz + vec2f(0.0, h), shoreGrid).y == 0u
      && rock_slots(p_xz - vec2f(0.0, h), shoreGrid).y == 0u) {
      return false;
    }
    return true;
  }
  if (!rock_transport_on || cell_size >= 4.0) { return true; }
  let pad = cell_size * 0.75 + 0.35;
  var words = vec4u(0u);
  let count = min(slots.y, RLIST_MAX);
  for (var s = 0u; s < count; s++) {
    if ((s & 7u) == 0u) {
      let texel = slots.x + (s >> 3u);
      words = textureLoad(shoreGrid, vec2i(i32(texel % RGRID_CELLS), i32(texel / RGRID_CELLS)), 0);
    }
    let n = i32((words[(s & 7u) >> 1u] >> ((s & 1u) * 16u)) & 0xffffu);
    let sphere = textureLoad(shoreRocks, vec2i(9, n), 0);
    // 1. Within rock_sea lapping/foam/shelter or sunk waterline collar?
    let reach = sphere.w + ROCK_COLLAR_REACH + pad;
    let d_xz = p_xz - sphere.xz;
    if (dot(d_xz, d_xz) < reach * reach) { return true; }
    // 2. Could eye ray hit this boulder before reaching this water vertex (rock_hides)?
    if (sphere_grazes_ray(eye, flat_dir, flat_dist, sphere, pad)) { return true; }
  }
  return false;
}

// Per-vertex wake check: which wake terms (wake.wgsl) can reach this vertex?
// Read from the same texels the wake surface reads, source by source: the
// boat's hull (its waterline, its topsides in the mirror, its shadow on the
// sand), each segment of its path out to the Kelvin wedge's edge while the
// wake there has not faded (the shader's own 0.002 gate), the cat's body,
// trail segments, ripples, splashes and paws, and each mover and ring. A
// triangle runs the wake surface if any corner is flagged, and each part
// there if any corner has its bit, so `pad` covers the farthest point of a
// triangle from its corners (stitched rows included).
// The CPU's patch sort (sea-mesh-grid.js wakeShapes) is a superset of this.
fn near_pt(p: vec2f, c: vec2f, r: f32) -> bool {
  let d = p - c;
  return dot(d, d) < r * r;
}

fn near_seg(p: vec2f, a: vec2f, b: vec2f, r: f32) -> bool {
  let ab = b - a;
  let h = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
  let d = p - a - ab * h;
  return dot(d, d) < r * r;
}

fn boat_wake_bits(p: vec2f, pad: f32, depth: f32, eye: vec3f, time: f32) -> u32 {
  let bound = textureLoad(catWake, vec2i(52, 0), 0);
  if (bound.z <= 0.0 || !near_pt(p, bound.xy, bound.z + pad)) { return 0u; }
  let pose = textureLoad(catWake, vec2i(53, 0), 0);
  let motion = textureLoad(catWake, vec2i(54, 0), 0);
  let afloat = pose.w > -50.0;
  let speed = max(motion.x, 0.0);
  var bits = 0u;
  if (afloat) {
    // Waterline froth, heaped water and lapping rings: 2.4 m past the hull
    // (wake.js's own reach). The shadow on the sand and the sunk hull: the
    // view and the sun each refract at most 1.13 m across per metre down
    // (2.26, and a fifth more for a bed deeper than here), the shadow's
    // edge 0.06 + 0.05 per metre soft.
    // Measured from the hull's centreline (2.3 m each way, 0.61 m abeam).
    let fwd_h = vec2f(sin(pose.z), cos(pose.z)) * 2.3;
    let reach = 0.61 + max(2.4 + 0.6 * min(abs(motion.x), 3.0), 2.8 * depth + 0.15);
    if (near_seg(p, pose.xy - fwd_h, pose.xy + fwd_h, reach + pad)) {
      bits = VF_WAKE_HULL;
    } else {
      // The topsides in the mirror: the reflected ray leaves p away from the
      // eye and rises at the view's slope e. A wave slope s (0.25 allowed)
      // turns its bearing by up to 2·e·s and lowers it by 2·s, so it can meet
      // the hull (2.4 m round its centre, about 1 m high with the swell) only
      // if the hull lies ahead along that bearing and, for a steep view, near.
      let ahead = p - eye.xz;
      let flat = max(length(ahead), 1e-3);
      let dir = ahead / flat;
      let tan_e = max(eye.y - pose.w, 0.0) / flat;
      let q = pose.xy - p;
      let along = dot(q, dir);
      let across = abs(q.x * dir.y - q.y * dir.x);
      let rise = select(1e6, 1.0 / (tan_e - 0.5), tan_e > 0.6);
      if (along > -2.4 - pad && along < rise + 2.4 + pad && across < 2.4 + pad + (0.1 + 0.5 * tan_e) * max(along, 0.0)) {
        bits = VF_WAKE_MIRROR;
      }
    }
  }
  let n = clamp(i32(bound.w), 0, 9);
  if (n == 0) { return bits; }
  let fwd = vec2f(sin(pose.z), cos(pose.z));
  let first = textureLoad(catWake, vec2i(55, 0), 0);
  var prev = select(first.xy, pose.xy - fwd * 2.2, afloat);
  var prev_age = select(max(time - first.z, 0.0), 0.0, afloat);
  var prev_strength = select(first.w, min(speed / 1.5, 1.5), afloat);
  var walked = 0.0;
  for (var i = 0; i < n; i++) {
    let t = textureLoad(catWake, vec2i(55 + i, 0), 0);
    let age = max(time - t.z, 0.0);
    let len = length(t.xy - prev);
    if (len > 0.01) {
      walked += len;
      // boat_sea's fade, at its largest along this segment.
      let str_max = max(prev_strength, t.w);
      let fade = exp(-min(prev_age, age) / 6.0) * min(str_max * 1.4, 1.2);
      if (fade > 0.002) {
        // How far across the track anything shows, at this segment's far
        // end (a): the cusp crests until their slope is under 0.002 and the
        // white on them under 0.003, the arms of the V and the churned band
        // until their froth is under 0.003,
        // the transverse waves inside the wedge; then the taper past the
        // path's ends.
        let a = walked;
        let u = max(str_max * 1.5, 0.05);
        let slope_amp = 0.045 * fade * min(u / 1.2, 1.4) * clamp(9.81 / (u * u * 0.413), 2.0, 9.0) / sqrt(1.0 + (a - len) * 0.25);
        let caps = select(0.0, 0.5 * fade * exp(-(a - len) / 4.0), u > 1.0);
        let cusp = 0.354 * a + sqrt(max(log(max(slope_amp / 0.002, caps / 0.003)), 0.0)) * (0.25 + 0.09 * a);
        let froth = sqrt(max(log(min(fade * 1.07143, 1.0) / 0.003), 0.0));
        let arms = 0.354 * a + froth * (0.1 + 0.035 * a);
        let band = froth * (0.6 + 0.12 * a);
        let reach = max(max(cusp, arms), max(band, 0.354 * a + 0.35)) + sqrt(0.09 + a * a * 0.006);
        if (near_seg(p, prev, t.xy, reach + pad)) { return bits | VF_WAKE_TRAIL; }
      }
    }
    prev = t.xy;
    prev_age = age;
    prev_strength = t.w;
  }
  return bits;
}

fn cat_needs_wake(p: vec2f, pad: f32, time: f32) -> bool {
  let flow_b = textureLoad(catWake, vec2i(51, 0), 0);
  if (flow_b.z <= 0.0) { return false; }
  let centre = vec2f(textureLoad(catWake, vec2i(31, 0), 0).w, textureLoad(catWake, vec2i(32, 0), 0).w);
  if (!near_pt(p, centre, flow_b.z + pad)) { return false; }
  let body = textureLoad(catWake, vec2i(0, 0), 0);
  let motion = textureLoad(catWake, vec2i(1, 0), 0);
  let counts = textureLoad(catWake, vec2i(2, 0), 0);
  let radius = max(motion.z, 0.008);
  // The body: froth, bow wave and the paddling fans off the shoulders.
  if (body.w > 0.01 && near_pt(p, body.xy, motion.y + radius + 1.2 + pad)) { return true; }
  // The trail: froth and bubbles 3 widths from each segment, each point's rings.
  let head = textureLoad(catWake, vec2i(3, 0), 0);
  var prev = select(head.xy, body.xy, body.w > 0.01);
  var prev_age = select(max(time - head.z, 0.0), 0.0, body.w > 0.01);
  let n = clamp(i32(motion.w), 0, 28);
  for (var i = 0; i < n; i++) {
    let t = textureLoad(catWake, vec2i(3 + i, 0), 0);
    let age = time - t.z;
    if (age < 0.0 || t.w <= 0.0) { continue; }
    if (exp(-min(prev_age, age) / 3.2) * t.w > 0.002) {
      let width = radius * (1.0 + max(prev_age, age) * 0.5) + 0.03;
      if (near_seg(p, prev, t.xy, 3.0 * width + pad)) { return true; }
    }
    if (age < 4.5 && near_pt(p, t.xy, 0.32 * age + radius + 3.0 * (0.08 + 0.09 * age) + pad)) { return true; }
    prev = t.xy;
    prev_age = age;
  }
  // Legs in the shallows.
  for (var j = 0; j < 4; j++) {
    let paw = textureLoad(catWake, vec2i(31 + j, 0), 0);
    if (paw.z > 0.005 && near_pt(p, paw.xy, 0.925 + pad)) { return true; }
  }
  // Splashes.
  let m = clamp(i32(counts.w), 0, 16);
  for (var k = 0; k < m; k++) {
    let s = textureLoad(catWake, vec2i(35 + k, 0), 0);
    let age = time - s.z;
    if (age < 0.0 || age > 3.0 || s.w <= 0.0) { continue; }
    let extent = max(0.4 * age + 3.0 * (0.04 + 0.1 * age), 3.0 * (0.05 + 0.22 * sqrt(age) * (0.5 + s.w * 0.5)));
    if (near_pt(p, s.xy, extent + pad)) { return true; }
  }
  return false;
}

fn movers_need_wake(p: vec2f, pad: f32, time: f32) -> bool {
  let gate = textureLoad(catWake, vec2i(64, 0), 0);
  if (gate.z <= 0.0 || !near_pt(p, gate.xy, gate.z + pad)) { return false; }
  let packed = i32(gate.w);
  let n_src = clamp(packed % 16, 0, 4);
  let n_rng = clamp(packed / 16, 0, 8);
  for (var s = 0; s < n_src; s++) {
    let sb = textureLoad(catWake, vec2i(65 + s * 9 + 2, 0), 0);
    if (sb.z > 0.0 && near_pt(p, sb.xy, sb.z + pad)) { return true; }
  }
  for (var j = 0; j < n_rng; j++) {
    let r = textureLoad(catWake, vec2i(101 + j, 0), 0);
    let size = max(r.w, 0.02);
    let age = time - r.z;
    let k = clamp(4.2 / size, 2.2, 50.0);
    let c = max(0.3, 0.5 * sqrt(9.81 / k));
    let life = min(9.0, 3.0 * sqrt(max(size, 0.1) / 0.1));
    if (age < 0.0 || age > life) { continue; }
    let extent = max(c * age + size * 0.5 + 3.0 * (size * 0.5 + 0.08 * age), 3.0 * size * (1.0 + sqrt(age)));
    if (near_pt(p, r.xy, extent + pad)) { return true; }
  }
  return false;
}

// The wake parts that reach this vertex (VF_WAKE_*), and VF_WAKE with any.
fn vertex_wake_bits(p_xz: vec2f, cell_size: f32, depth: f32, eye: vec3f) -> u32 {
  let pad = cell_size * 1.05 + 0.5;
  let time = seaFrame.eye_time.w;
  var bits = 0u;
  // Boat and cat share texel 2's circle.
  let gate = textureLoad(catWake, vec2i(2, 0), 0);
  if (gate.z > 0.0 && near_pt(p_xz, gate.xy, gate.z + pad)) {
    bits |= boat_wake_bits(p_xz, pad, depth, eye, time);
    if (cat_needs_wake(p_xz, pad, time)) { bits |= VF_WAKE_CAT; }
  }
  if (movers_need_wake(p_xz, pad, time)) { bits |= VF_WAKE_MOVERS; }
  return select(0u, bits | VF_WAKE, bits != 0u);
}

struct VertexSeaEval {
  geom_y: f32,
  swell_data: vec4f, // xy = broad slope, z = broad variance, w = broad height
  shore_meta: vec4f, // x = signed offshore, y = cellSize, z = depth, w = breaking swell cos
};

fn evaluate_vertex_sea(
  p: vec2f,
  metrics: vec4f,
  footprint: mat2x2f,
  cell_size: f32,
  do_geom: bool,
) -> VertexSeaEval {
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
  let return_strength = 0.2 * exp(-offshore / 18.0);
  let shoal = clamp(pow(3.7 / max(depth, 0.08), 0.25), 1.0, 2.6);
  let cap = 0.39 * depth + 0.012;
  let open_sea = smoothstep(8.0, 70.0, offshore);
  let shore_weight = 1.0 - open_sea * 0.65;
  let reflecting = return_strength > 0.01;
  let time = seaFrame.eye_time.w;

  // Vertex-level anti-aliasing floor: Rings 0..4 (dx <= 2 m) are well above Nyquist
  // for all 8-100 m analytical swells, so keep 100% exact swell slope/height there;
  // only transfer unresolved swell slope to variance on coarse far rings (dx > 2 m).
  // Cells widen with distance inside a ring too, so the floor has no step at ring
  // edges; 0.7 leaves 46 % of a swell at four vertices a wave and 4 % at two
  // (docs/review/perf/far-sea-grid.md).
  let v_cell = max(cell_size, length(p - seaFrame.eye_time.xz) * 0.0625);
  let v_floor = max(v_cell - 2.0, 0.0) * 0.7;

  var geom_h = 0.0;
  var s_height = 0.0;
  var s_slope = vec2f(0.0);
  var s_var = 0.0;
  var s_cos = 0.0;

  // 1. Breaking train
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
    let proj_px = max(abs(dot(gradient, footprint[0])), abs(dot(gradient, footprint[1]))) * (1.0 + breaking);
    let proj_v = max(proj_px, length(gradient) * v_floor * (1.0 + breaking));
    let ret_px = exp(-0.65 * proj_px * proj_px) * shore_weight;
    let ret_v = exp(-0.65 * proj_v * proj_v) * shore_weight;
    let c = cos(warp.x);
    s_cos = a * c;
    if (do_geom) {
      geom_h += s_cos * ret_px;
    }
    var h = s_cos;
    var sl = -a * sin(warp.x) * warp.y * gradient;
    if (reflecting) {
      let returning = (refracted_distance * across + along_coord * along) * k - seaFrame.swell.y * time + seaFrame.swell.z;
      let refl = return_strength * (1.0 - breaking) * a;
      h += refl * sin(returning);
      sl += refl * cos(returning) * (distance_gradient * across + tangent * along) * k;
    }
    s_height = h * ret_v;
    s_slope = sl * ret_v;
    let ak = a * k * (1.0 + breaking);
    s_var = ak * ak * (shore_weight - ret_v * ret_v / shore_weight) * 0.5;
  }

  // 2. Three shorter shore swells (geometry uses i=0,1; shading uses i=0,1,2)
  for (var i = 0; i < 3; i++) {
    let sk = seaFrame.shore_k[i];
    let st = seaFrame.shore_t[i];
    let kk = sk.x;
    let along = sk.y;
    let across = sk.z;
    let a = min(sk.w * shoal, cap);
    let gradient = (-distance_gradient * across + tangent * along) * kk;
    let proj_px = max(abs(dot(gradient, footprint[0])), abs(dot(gradient, footprint[1])));
    let proj_v = max(proj_px, length(gradient) * v_floor);
    let ret_px = exp(-0.65 * proj_px * proj_px) * shore_weight;
    let ret_v = exp(-0.65 * proj_v * proj_v) * shore_weight;
    if (ret_v > 0.005 || (do_geom && i < 2 && ret_px > 0.005)) {
      let phase = (-refracted_distance * across + along_coord * along) * kk - st.x;
      let s = sin(phase);
      let c = cos(phase);
      let h0 = c + 0.18 * (c * c - 0.5);
      if (do_geom && i < 2) {
        geom_h += h0 * a * ret_px;
      }
      if (ret_v > 0.005) {
        var h = h0;
        var sl = -s * (1.0 + 0.36 * c) * gradient;
        if (reflecting) {
          let returning = (refracted_distance * across + along_coord * along) * kk - st.x;
          let refl = return_strength * st.y;
          h += refl * sin(returning);
          sl += refl * cos(returning) * (distance_gradient * across + tangent * along) * kk;
        }
        s_height += h * a * ret_v;
        s_slope += sl * a * ret_v;
      }
    }
    s_var += (a * kk) * (a * kk) * (shore_weight - ret_v * ret_v / shore_weight) * 0.5;
  }

  // 3. Three open-ocean groundswells
  if (open_sea > 0.001) {
    for (var j = 0; j < 3; j++) {
      let gk = seaFrame.ground_k[j];
      let gg = seaFrame.ground_g[j];
      let kv = gk.xy;
      let f = gk.z;
      let amp = gk.w * open_sea;
      let proj_px = max(abs(dot(kv, footprint[0])), abs(dot(kv, footprint[1])));
      let proj_v = max(proj_px, f * v_floor);
      let ret_px = exp(-0.65 * proj_px * proj_px);
      let ret_v = exp(-0.65 * proj_v * proj_v);
      let group = 0.35 + 1.1 * smoothstep(0.2, 0.8, sea_value_noise(p * gg.y + gg.zw));
      if (ret_v > 0.005 || (do_geom && ret_px > 0.005)) {
        let phase = dot(kv, p) + gg.x;
        let s = sin(phase);
        let h0 = (s + 0.18 * (s * s - 0.5)) * amp * group;
        if (do_geom) {
          geom_h += h0 * ret_px;
        }
        if (ret_v > 0.005) {
          s_height += h0 * ret_v;
          s_slope += kv * cos(phase) * (1.0 + 0.36 * s) * amp * group * ret_v;
        }
      }
      s_var += (amp * group * f) * (amp * group * f) * (1.0 - ret_v * ret_v) * 0.5;
    }
  }

  // 4. Cascade 0 wind-sea for geometric displacement (32 modes directly)
  if (do_geom) {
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
        geom_h += sum * gain;
      }
    }
  }

  return VertexSeaEval(
    geom_h,
    vec4f(s_slope, s_var, s_height),
    vec4f(metrics.x, cell_size, depth, s_cos),
  );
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
  let is_skirt = sp.flags.y == SKIRT_RING;
  let cell_size = select(sp.origin_cell.z, 256.0, is_skirt);
  let flags = seaFrame.counts.z;

  var y = 0.0;
  var displacement = 0.0;
  var swell_data = vec4f(0.0);
  var shore_meta = vec4f(500.0, cell_size, 100.0, 0.0);
  var vflags = 0u;

  if (!is_skirt) {
    let metrics = shore_metrics(world_xz);
    let inland_skip = metrics.x < SHORE_TRANSPORT_CUTOFF - cell_size * 0.5 - 0.5;
    if (inland_skip) {
      // Wholly inland vertex on a straddling beach patch: skip all wave/swell ALU!
      shore_meta = vec4f(metrics.x, cell_size, 0.0, 0.0);
      vflags = VF_INLAND | VF_COAST;
    } else {
      let footprint = sea_footprint(
        flat_dir,
        flat_dist,
        seaFrame.forward_aspect.xyz,
        seaFrame.right_near.xyz,
        seaFrame.up_resy.xyz,
        seaFrame.up_resy.w,
      );
      displacement = smoothstep(0.10, 0.28, -flat_dir.y);
      let eval = evaluate_vertex_sea(world_xz, metrics, footprint, cell_size, displacement > 0.0);
      y = eval.geom_y * displacement;
      swell_data = eval.swell_data;
      shore_meta = eval.shore_meta;

      if (metrics.x < SHORE_INLAND_CUTOFF - 0.15) { vflags |= VF_INLAND; }
      if (metrics.x <= 28.0 + cell_size) { vflags |= VF_COAST; }
      if (sw_on(flags, SW_ROCKS) && metrics.x < ROCK_SUPPORT + cell_size) {
        if (vertex_needs_rock(world_xz, eye, flat_dir, flat_dist, cell_size, sw_on(flags, SW_ROCK_TRANSPORT))) {
          vflags |= VF_ROCK_COLLAR;
        }
      }
      if (sw_on(flags, SW_WAKES)) {
        vflags |= vertex_wake_bits(world_xz, cell_size, eval.shore_meta.z, eye);
      }
    }
  } else {
    // Horizon skirt (>= 512 m): swells are fully sub-pixel -> variance only.
    var v_var = 0.0;
    for (var j = 0; j < 3; j++) {
      let gk = seaFrame.ground_k[j];
      let af = gk.w * 0.9 * gk.z;
      v_var += af * af * 0.5;
    }
    swell_data = vec4f(0.0, 0.0, v_var, 0.0);
    shore_meta = vec4f(max(flat_dist - 87.0, 400.0), cell_size, 100.0, 0.0);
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

  // No per-vertex "hidden by land" flag. The land's depth holds leaves and
  // twigs as well as hills: three corners can each sit behind a leaf while the
  // water between them is in plain view, and dropping that triangle let the
  // sky show through the sea. The CPU drops patches behind the hill
  // (quadHiddenByIsland) and the depth test rejects hidden pixels.

  vertices[idx] = SeaVertex(
    vec4f(world_pos, displacement),
    clip_pos,
    prev_clip,
    swell_data,
    shore_meta,
  );
  vertexFlags[idx] = vflags;
}
