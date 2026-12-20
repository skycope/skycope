import { RockSea } from "./rocks.wgsl";

// The cat in the sea (src/wake.js packs it, one row of texels): the collar
// of froth where its body cuts the surface and the bow wave it pushes, the
// churned trail it leaves (froth along the flanks, bubbles down the middle,
// spreading and thinning as it ages), the ripples each stroke sends out,
// whose overlapping rings behind a moving cat make its V, tiny collars round
// wading legs, and the rings and froth of every splash. Everything is gated
// by one bounding circle, so the rest of the sea pays a single texel load.
// Returned as a RockSea so it joins the rocks' foam, lace, bubbles and the
// night's bioluminescence.

const TRAIL: i32 = 28;
const PAWS: i32 = 31;
const RINGS: i32 = 35;
const FLOW: i32 = 51;

export fn cat_near(p: vec2f, wake: texture_2d<f32>) -> bool {
  let bound = textureLoad(wake, vec2i(2, 0), 0);
  let d = p - bound.xy;
  return bound.z > 0.0 && dot(d, d) < bound.z * bound.z;
}

// Outward ripple packet at distance r from its source: capillary-gravity
// waves (~15 cm) leaving at c, fading by the footprint. Adds to out.
fn ripple(out: ptr<function, RockSea>, q: vec2f, front: f32, width: f32, amp: f32, k: f32, pixel: f32) {
  // Reject before the square root, and include the envelope's derivative
  // in the normal so the reflected sky bends on both sides of each crest.
  let extent = front + 3.0 * width;
  let r2 = dot(q, q);
  if (r2 > extent * extent) { return; }
  let r = sqrt(max(r2, 1e-6));
  let y = (r - front) / max(width, 0.001);
  if (abs(y) > 3.0) { return; }
  let a = amp * exp(-y * y);
  let keep = exp(-0.65 * (k * pixel) * (k * pixel));
  let phase = k * (r - front);
  let h = a * cos(phase) * keep;
  (*out).height += h;
  (*out).slope -= q / r * (a * k * sin(phase) * keep + h * 2.0 * y / width);
  (*out).variance += 0.5 * (a * k) * (a * k) * (1.0 - keep * keep);
}

// 1D value noise for the waterline's unevenness (never a regular fringe).
fn wk_hash1(n: f32) -> f32 { return fract(sin(n * 127.1) * 43758.5453); }
fn wk_noise1(x: f32) -> f32 {
  let i = floor(x);
  let f = fract(x);
  return mix(wk_hash1(i), wk_hash1(i + 1.0), f * f * (3.0 - 2.0 * f));
}

// Enter gently and decay before the next packet starts. Wrapping a live
// ring from its outer edge to its source made the reflection jump.
fn pulse(phase: f32) -> f32 {
  return smoothstep(0.0, 0.12, phase) * (1.0 - smoothstep(0.45, 1.0, phase));
}

export fn cat_sea(p: vec2f, pixel: f32, time: f32, wake: texture_2d<f32>) -> RockSea {
  var out: RockSea;
  out.edge = 99.0;
  let flow_bound = textureLoad(wake, vec2i(FLOW, 0), 0);
  if (flow_bound.z <= 0.0) { return out; }
  let centre = vec2f(textureLoad(wake, vec2i(PAWS, 0), 0).w, textureLoad(wake, vec2i(PAWS + 1, 0), 0).w);
  let delta = p - centre;
  if (dot(delta, delta) > flow_bound.z * flow_bound.z) { return out; }
  let body = textureLoad(wake, vec2i(0, 0), 0);
  let motion = textureLoad(wake, vec2i(1, 0), 0);
  let counts = textureLoad(wake, vec2i(2, 0), 0);
  let speed = max(motion.x, 0.0);
  let radius = max(motion.z, 0.008);
  // The water past the cat: its own motion, or a wash running by a cat
  // standing still. Froth and furrows follow it downstream.
  let flow = flow_bound.xy;
  let rush = length(flow);
  // A cat paddling at its own pace leaves no white water (photo 40): a
  // smooth V from the chest and a few rings. Froth comes only when water
  // rushes past it, a wash through the shallows or a surge, not a swim;
  // nor bubbles: their pale streaks read as white lines along the flanks.
  let churned = smoothstep(0.85, 1.7, rush);
  var foam = 0.0;
  var bubbles = 0.0;

  // The trail, segment by segment from the cat backward.
  let head = textureLoad(wake, vec2i(3, 0), 0);
  var prev = select(head.xy, body.xy, body.w > 0.01);
  var prev_age = select(max(time - head.z, 0.0), 0.0, body.w > 0.01);
  let n = clamp(i32(motion.w), 0, TRAIL);
  for (var i = 0; i < n; i++) {
    let t = textureLoad(wake, vec2i(3 + i, 0), 0);
    let age = time - t.z;
    if (age < 0.0 || t.w <= 0.0) { continue; }
    let seg = t.xy - prev;
    let h = clamp(dot(p - prev, seg) / max(dot(seg, seg), 1e-6), 0.0, 1.0);
    let d = length(p - prev - seg * h);
    let a = mix(prev_age, age, h);
    let width = radius * (1.0 + a * 0.5) + 0.03;
    let x = d / width;
    if (x < 3.0) {
      let fade = exp(-a / 3.2) * t.w;
      // Churned at the flanks where the legs work, paler down the middle.
      let flank = exp(-(x - 0.85) * (x - 0.85) * 5.0);
      foam = max(foam, fade * max(flank * 0.62, exp(-x * x * 1.5) * 0.35) * churned);
      bubbles = max(bubbles, fade * exp(-x * x) * mix(0.03, 0.85, churned));
    }
    // Each point's ripples; together they draw the wake's V. Millimetres
    // high: steeper, their crests caught the sky as long white lines.
    if (age < 4.5) {
      let front = 0.32 * age + radius;
      ripple(&out, p - t.xy, front, 0.1 + 0.12 * age, 0.0042 * t.w * exp(-age / 2.2) * sqrt(0.25 / (0.25 + front)), 26.0, pixel);
    }
    prev = t.xy;
    prev_age = age;
  }

  // The body where it cuts the water: a capsule from rump to chest.
  if (body.w > 0.01) {
    let fwd = vec2f(sin(body.z), cos(body.z));
    let side = vec2f(fwd.y, -fwd.x);
    let q = p - body.xy;
    let u = dot(q, fwd);
    let v = dot(q, side);
    let half = motion.y;
    let cu = clamp(u, -half, half);
    let off = vec2f(u - cu, v);
    let edge = length(off) - radius;
    let out_edge = max(edge, 0.0);
    // Froth clinging at the contact line, fatter with speed.
    let cling = exp(-out_edge / (0.025 + rush * 0.05)) * smoothstep(-0.03, 0.0, edge) * body.w;
    foam = max(foam, cling * 0.85 * churned);
    bubbles = max(bubbles, cling * mix(0.05, 0.75, churned));
    // Bow wave: water heaped before the chest, drawn down along the flanks.
    let ahead = smoothstep(-0.3, 0.6, (u - half * 0.4) / (radius + 0.1)) * 1.15 - 0.15; // barely drawn down behind: a ring of slope all round read as a white outline
    // It grows with speed: a trot through the shallows heaps water high.
    let bump = exp(-out_edge / (0.11 + 0.03 * min(speed, 2.0))) * min(speed, 2.2) * 0.016 * body.w * ahead;
    let dir = (fwd * off.x + side * off.y) / max(length(off), 0.001);
    out.height += bump;
    out.slope -= dir * bump / 0.08 * step(0.0, edge);
    // The V (photo 40): two arms spreading from the chest at about 32
    // degrees, each a short train of fine ripples (a few centimetres,
    // longer as they spread), broken along their length, gone a couple of
    // body lengths behind. Shape only, read in the reflections, and gentle:
    // a single tall ridge here caught the sun as a hard white line.
    let behind = half * 0.8 - u;
    if (behind > 0.0 && speed > 0.05) {
      let reach = 0.6 + 3.0 * min(speed, 1.2);
      let arm = radius * 0.8 + behind * 0.62;
      let w = 0.11 + behind * 0.16;
      let off_arm = abs(v) - arm;
      let y = off_arm / w;
      if (abs(y) < 3.0) {
        let s_v = select(-1.0, 1.0, v >= 0.0);
        let brk = 0.35 + 0.65 * wk_noise1(behind * 6.0 + s_v * 13.0 - time * 0.9);
        let fade_v = exp(-behind / reach) * smoothstep(0.0, 0.1, behind) * smoothstep(0.05, 0.35, speed) * body.w;
        let a = 0.005 * sqrt(min(speed, 1.2) / 0.5) * fade_v * brk;
        let k = 6.2832 / (0.15 + 0.09 * behind);
        let keep = exp(-0.65 * (k * pixel) * (k * pixel));
        let env = exp(-y * y);
        let phase = k * off_arm - time * 9.0;
        let h = a * env * cos(phase) * keep;
        // d/d|v|; the arm moves out 0.62 m per metre behind (d/d(behind) = -0.62 g).
        let g = a * keep * (-2.0 * y / w * env * cos(phase) - env * k * sin(phase));
        out.height += h;
        out.slope += side * (g * s_v) + fwd * (0.62 * g);
        out.variance += 0.5 * (a * env * k) * (a * env * k) * (1.0 - keep * keep);
      }
    }
    // A small bow ripple: a few soft crescents running ahead of the chest.
    let bow = q - fwd * (half + radius * 0.6);
    let br = length(bow);
    let bow_ahead = smoothstep(-0.1, 0.5, dot(bow, fwd) / max(br, 0.001));
    if (bow_ahead > 0.0 && speed > 0.05 && br < 0.5) {
      let kb = 6.2832 / 0.07;
      let ab = 0.0028 * sqrt(min(speed, 1.2) / 0.5) * smoothstep(0.05, 0.35, speed) * body.w * bow_ahead
        * exp(-br / 0.2) * smoothstep(0.0, 0.06, br) * (0.55 + 0.45 * wk_noise1(atan2(bow.y, bow.x) * 3.0 + time * 0.7));
      let keep_b = exp(-0.65 * (kb * pixel) * (kb * pixel));
      let ph = kb * br - time * 8.0;
      out.height += ab * cos(ph) * keep_b;
      out.slope += bow / max(br, 0.001) * ab * (-kb * sin(ph)) * keep_b;
      out.variance += 0.5 * (ab * kb) * (ab * kb) * (1.0 - keep_b * keep_b);
    }
    // Paddling stirs a small, lively chop round the body.
    // Same phase as the forepaws. Two fans peel away from the shoulders.
    for (var j=0; j<2; j++) {
      let signSide = 2.0*f32(j)-1.0;
      let stroke = fract(flow_bound.w + f32(j)*0.5 + 0.08);
      let origin = fwd*(half*0.78-stroke*min(speed,1.6)*0.32)+side*signSide*radius;
      let fan = body.w*pulse(stroke)*smoothstep(-0.08,0.09,v*signSide);
      // Faint, broken and peeling back from the shoulder, never a full
      // bright ring round the cat (it read as an outline at a low eye).
      let qo = q - origin;
      let peel = smoothstep(0.12, -0.12, dot(qo, fwd)) * (0.2 + 0.8 * wk_noise1(atan2(qo.y, qo.x) * 3.0 + f32(j) * 5.0 + floor(flow_bound.w) * 1.7));
      ripple(&out,qo,0.045+stroke*0.42,0.065,0.006*fan*peel,41.0,pixel);
      let curl = length(q-origin-side*signSide*stroke*0.16);
      bubbles = max(bubbles,fan*exp(-curl*11.0)*mix(0.05,1.0,churned));
      foam = max(foam,fan*exp(-abs(curl-0.078)*29.0)*0.75*churned);
    }
    out.occlusion = exp(-out_edge / 0.1) * 0.5 * body.w;
    out.edge = edge;
  }

  // Legs standing in the shallows: a collar of white water where each cuts
  // the surface, water heaped in front of it and drawn down behind, a
  // furrow of froth trailing it at speed, and a little V of ripples.
  let downstream = select(-vec2f(sin(body.z), cos(body.z)), flow / max(rush, 1e-4), rush > 0.02);
  let across = vec2f(downstream.y, -downstream.x);
  let pace = min(rush, 2.5);
  for (var j = 0; j < 4; j++) {
    let paw = textureLoad(wake, vec2i(PAWS + j, 0), 0);
    if (paw.z <= 0.005) { continue; }
    let q = p - paw.xy;
    let edge = length(q) - 0.025;
    if (edge > 0.9) { continue; }
    let wet = smoothstep(0.0, 0.03, paw.z);
    let cling = exp(-max(edge, 0.0) / (0.02 + pace * 0.03 + min(pace, 0.6) * 0.05)) * wet;
    // A paw wading slowly rings the water; a white collar needs a rush.
    let collar = mix(0.12, 1.0, smoothstep(0.3, 1.2, pace));
    foam = max(foam, cling * (0.55 + 0.25 * min(pace, 1.0)) * collar);
    bubbles = max(bubbles, cling * 0.7 * collar);
    // Downstream of the leg (u > 0), a froth furrow widening as it goes.
    let u = dot(q, downstream);
    let v = dot(q, across);
    let w = 0.02 + max(u, 0.0) * 0.28;
    let furrow = exp(-v * v / (w * w)) * exp(-max(u, 0.0) / (0.06 + 0.2 * pace)) * smoothstep(-0.02, 0.03, u) * smoothstep(0.08, 0.6, pace) * wet;
    foam = max(foam, furrow * 0.7);
    bubbles = max(bubbles, furrow * 0.8);
    let heap = exp(-max(edge, 0.0) / 0.05) * (pace + min(pace, 0.6)) * 0.008 * wet * clamp(-u / 0.04, -1.0, 1.0);
    out.height += heap;
    out.slope -= q / max(length(q), 0.001) * heap / 0.05 * step(0.0, edge);
    let stroke = fract(time * 2.3 + f32(j) * 0.37);
    ripple(&out, q, 0.05 + stroke * 0.3, 0.05, (0.0015 + 0.003 * pace) * min(paw.z * 20.0, 1.0) * pulse(stroke), 55.0, pixel);
  }

  // Splashes: rings running outward and a burst of froth.
  let m = clamp(i32(counts.w), 0, 16);
  for (var k = 0; k < m; k++) {
    let s = textureLoad(wake, vec2i(RINGS + k, 0), 0);
    let age = time - s.z;
    if (age < 0.0 || age > 3.0 || s.w <= 0.0) { continue; }
    let q = p - s.xy;
    let front = 0.4 * age;
    let spread = 0.05 + 0.22 * sqrt(age) * (0.5 + s.w * 0.5);
    // Most pixels in the shared wake disk miss this individual splash.
    let extent = max(front + 3.0 * (0.04 + 0.1 * age), spread * 3.0);
    let q2 = dot(q, q);
    if (q2 > extent * extent) { continue; }
    // A paddle's weak ring is faint and broken round its circle (photo 40).
    let soft = smoothstep(0.6, 1.0, s.w);
    let around = atan2(q.y, q.x);
    let broken = mix(0.15 + 0.6 * wk_noise1(around * 2.5 + f32(k) * 7.3 + s.z * 3.1), 1.0, soft);
    ripple(&out, q, front, 0.04 + 0.1 * age, 0.009 * s.w * exp(-age / 1.1) * sqrt(0.1 / (0.1 + front)) * broken, 50.0, pixel);
    let r2 = q2 / (spread * spread);
    let burst = exp(-age / (0.7 + 0.3 * min(s.w, 2.0))) * min(s.w, 1.2) * exp(-r2);
    // Froth pushed out to the first crest as it leaves.
    // Water driven out of the impact cavity rises in a short crown
    // before collapsing back. Its gradient bends reflections while the
    // white rim disperses into the longer, fine capillary train.
    let radius_now = sqrt(max(q2, 1e-6));
    let crown = smoothstep(0.0, 0.045, age) * (1.0 - smoothstep(0.08, 0.32, age));
    let width = max(0.026 + age * 0.025, pixel);
    let rim_distance = (radius_now - front - 0.025) / width;
    let ridge = exp(-rim_distance * rim_distance);
    let rim = exp(-age / 0.5) * s.w * ridge * 0.76;
    let lift = 0.018 * crown * min(s.w, 1.6) * ridge * mix(0.2, 1.0, soft);
    let dip = 0.014 * crown * burst;
    out.height += lift - dip;
    out.slope += q * 2.0 * (dip / (spread * spread) - lift * rim_distance / (width * radius_now));
    // A paddle's ring (weak) is ripples only: white only from a real
    // splash, or it drew a white outline round a swimming cat.
    let white = soft;
    foam = max(foam, min(1.0, burst * 0.82 + rim) * white);
    bubbles = max(bubbles, burst * mix(0.06, 1.0, white));
  }

  out.foam = min(foam, 1.0);
  out.bubbles = min(bubbles, 1.0);
  // Finer lace than the surf's: a cat's froth is small bubbles.
  out.lace = p * 2.6;
  return out;
}

// ---- boat: the fisherman's boat in the water (src/boat.js packs it). ------
// Its own texels (52…63), inside the same bounding circle as the cat's: the
// froth clinging round its waterline, the bow wave it pushes and the
// quarter wave at its transom, and along its path the Kelvin wake (feathered
// divergent crests strongest on the cusp lines 19.5° either side, the
// transverse waves between them, both the length a wave travelling with the
// boat must have, g/U²) over a churned, fading band of bubbles and foam.
// The hull itself, for the rest of the water: what the mirror sees of its
// topsides, the dark body under the surface, and its shadow on the sand.
const BOAT: i32 = 52;
const BOAT_PATH: i32 = 55;
const BOAT_HALF: f32 = 2.3;
// The waterline's half-breadth along the hull (boat-forms.js WATERPLANE).
fn hull_breadth(s: f32) -> f32 {
  if (s <= 0.0) { return 0.606 - 0.23 * s * s; }
  return 0.606 * pow(max(1.0 - s * s, 1e-5), 0.9);
}

export struct Hull {
  // x, z, heading, the waterline's height (below -50: no hull here).
  pose: vec4f,
  // Speed through the water, sideways, chop, heave rate.
  motion: vec4f,
  // 1 inside the boat's bounding circle; points on its path.
  near: f32,
  count: f32,
};

export fn boat_hull(p: vec2f, wake: texture_2d<f32>) -> Hull {
  var h: Hull;
  h.pose = vec4f(0.0, 0.0, 0.0, -100.0);
  let bound = textureLoad(wake, vec2i(BOAT, 0), 0);
  let d = p - bound.xy;
  if (bound.z <= 0.0 || dot(d, d) > bound.z * bound.z) { return h; }
  h.near = 1.0;
  h.count = bound.w;
  h.pose = textureLoad(wake, vec2i(BOAT + 1, 0), 0);
  h.motion = textureLoad(wake, vec2i(BOAT + 2, 0), 0);
  return h;
}

// Into the hull's frame: (along, across), starboard +.
fn hull_local(p: vec2f, hull: Hull) -> vec2f {
  let fwd = vec2f(sin(hull.pose.z), cos(hull.pose.z));
  let q = p - hull.pose.xy;
  return vec2f(dot(q, fwd), dot(q, vec2f(fwd.y, -fwd.x)));
}

// Metres outside the waterline (negative inside).
fn hull_edge(q: vec2f) -> f32 {
  let s = clamp(q.x / BOAT_HALF, -1.0, 1.0);
  let side = abs(q.y) - hull_breadth(s);
  let end = abs(q.x) - BOAT_HALF;
  if (end > 0.0) { return length(vec2f(end, max(side, 0.0))); }
  return max(side, end);
}

// Inside the hull's waterline: the boat is dry there, whatever the sea
// beneath it does (the joined frame draws the hull first; live draws it over).
export fn hull_dry(p: vec2f, hull: Hull) -> bool {
  return hull.pose.w > -50.0 && hull_edge(hull_local(p, hull)) < -0.02;
}

export fn boat_sea(p: vec2f, pixel: f32, time: f32, wake: texture_2d<f32>, hull: Hull) -> RockSea {
  return boat_sea_parts(p, pixel, time, wake, hull, true, true);
}

// boat_sea with its two halves switchable: the water at the hull (`at_hull`)
// and the wake along its path (`along_path`). The sea mesh's wake surface
// runs each only where its triangle's corners say it can reach
// (sea-displace.wgsl vertex_wake_bits).
export fn boat_sea_parts(p: vec2f, pixel: f32, time: f32, wake: texture_2d<f32>, hull: Hull, at_hull: bool, along_path: bool) -> RockSea {
  var out: RockSea;
  out.edge = 99.0;
  var foam = 0.0;
  var bubbles = 0.0;
  let speed = max(hull.motion.x, 0.0);
  let chop = hull.motion.z;
  let fwd = vec2f(sin(hull.pose.z), cos(hull.pose.z));
  let side = vec2f(fwd.y, -fwd.x);
  if (at_hull && hull.pose.w > -50.0) {
    let q = hull_local(p, hull);
    let e = hull_edge(q);
    let oe = max(e, 0.0);
    let s = clamp(q.x / BOAT_HALF, -1.0, 1.0);
    // Froth at the waterline: a thin lace at rest, a white collar under way
    // and when the swell works it.
    // Where the lace is and is not: patches along the hull that drift aft
    // and change, so the rim is torn, never a regular fringe.
    let along = q.x * 3.1 + select(0.0, 17.0, q.y > 0.0);
    let patchy = smoothstep(0.25, 0.8, wk_noise1(along - time * 0.35) * 0.65 + wk_noise1(along * 2.7 + time * 0.9) * 0.35);
    let width = (0.03 + 0.05 * min(speed, 2.0) + 0.05 * chop) * (0.6 + 0.8 * wk_noise1(along * 1.7 + 5.0));
    let cling = exp(-oe / width) * smoothstep(-0.05, 0.0, e);
    let worked = 0.3 * min(speed / 1.5, 1.0) + 0.3 * chop + 0.4 * min(abs(hull.motion.w), 0.5);
    foam = cling * (0.16 * patchy + worked * mix(0.5, 1.0, patchy));
    bubbles = cling * 0.6 * mix(0.4, 1.0, patchy);
    // The water climbs the planking a little (the meniscus) and the hull
    // shades it: a soft dark line where wood meets water, uneven along it.
    let meniscus = exp(-oe / 0.025) * step(0.0, e) * (0.004 + 0.003 * wk_noise1(along * 2.3 + time * 0.6));
    out.height += meniscus;
    // Water heaped against the stem and the forward flanks, drawn down
    // amidships, and the quarter wave rising off the transom.
    let push = min(speed, 2.5);
    let fore = smoothstep(0.15, 0.95, s);
    let aft = 1.0 - smoothstep(-1.0, -0.6, s);
    let reach = 0.15 + 0.14 * push;
    let falloff = exp(-oe / reach);
    let heap = (fore * 0.026 - (1.0 - fore) * (1.0 - aft) * 0.008 + aft * 0.012) * push * push * falloff;
    let outward = normalize(side * select(-1.0, 1.0, q.y > 0.0) + fwd * (max(s - 0.4, 0.0) * 2.0 - max(-s - 0.85, 0.0) * 5.0));
    out.height += heap;
    out.slope -= outward * heap / reach * step(0.0, e);
    out.slope -= outward * meniscus / 0.025;
    // The bow wave breaks white once it is going.
    let bow = fore * exp(-oe / (0.08 + 0.16 * push)) * smoothstep(0.5, 1.5, speed);
    foam = max(foam, bow * 0.85);
    bubbles = max(bubbles, bow);
    // Small rings lapping off the hull as the swell lifts and drops it.
    let lap = 0.0035 + 0.006 * chop + 0.006 * min(abs(hull.motion.w), 0.4);
    // Out of step along the hull, so they leave it in broken arcs.
    let cycle = fract(time * 0.45 + wk_noise1(along * 0.9) * 0.8);
    if (oe < 1.76 && speed < 1.2) {
      ripple(&out, outward * (oe + 0.3), 0.3 + cycle * 1.4, 0.12, lap * pulse(cycle) * (1.0 - smoothstep(0.3, 1.2, speed)), 30.0, pixel);
    }
    // The hull hides part of the sky from the water at its side.
    out.occlusion = max(exp(-oe / 0.25) * 0.55, exp(-oe / (0.05 + 0.09 * wk_noise1(along * 1.3 + 2.0 + time * 0.2))) * step(0.0, e));
    out.edge = e;
  }
  // The wake: the nearest point on the boat's path, how far astern it was
  // left and how far to one side of it this water lies.
  let n = select(0, clamp(i32(hull.count), 0, 9), along_path);
  if (n > 0) {
    let first = textureLoad(wake, vec2i(BOAT_PATH, 0), 0);
    let afloat = hull.pose.w > -50.0;
    var prev = select(first.xy, hull.pose.xy - fwd * 2.2, afloat);
    var prev_age = select(max(time - first.z, 0.0), 0.0, afloat);
    var prev_strength = select(first.w, min(speed / 1.5, 1.5), afloat);
    var walked = 0.0;
    var best = 1e9;
    var a = 0.0;
    var d = 0.0;
    var age = 0.0;
    var strength = 0.0;
    var dir = -fwd;
    for (var i = 0; i < n; i++) {
      let t = textureLoad(wake, vec2i(BOAT_PATH + i, 0), 0);
      let seg = t.xy - prev;
      let len = length(seg);
      if (len > 0.01) {
        let sd = seg / len;
        let h = clamp(dot(p - prev, sd), 0.0, len);
        let off = p - prev - sd * h;
        let dist = dot(off, off);
        if (dist < best) {
          best = dist;
          let k = h / len;
          a = walked + h;
          d = dot(off, vec2f(-sd.y, sd.x));
          age = mix(prev_age, max(time - t.z, 0.0), k);
          strength = mix(prev_strength, t.w, k);
          dir = sd;
        }
        walked += len;
      }
      prev = t.xy;
      prev_age = max(time - t.z, 0.0);
      prev_strength = t.w;
    }
    // Beyond the last point astern the wake has gone.
    let u = max(strength * 1.5, 0.05);
    // Beyond a clamped path endpoint, lateral distance alone is zero
    // along the entire centreline. Taper the overhang over a handspan
    // instead of painting a streak right through the hull and out ahead.
    let overhang2 = max(best - d * d, 0.0);
    let ends = 1.0 - smoothstep(0.0, 0.09 + a * a * 0.006, overhang2);
    let fade = ends * exp(-age / 6.0) * min(strength * 1.4, 1.2) * (1.0 - smoothstep(walked - 1.5, walked + 0.5, a));
    // Nothing reaches past three widths of the cusp crests or of the band.
    let x = abs(d);
    if (fade > 0.002 && x < max(0.75 + 0.624 * a, 1.8 + 0.36 * a)) {
      let wedge = 0.354 * a + 0.35;
      let cross = select(-1.0, 1.0, d > 0.0) * vec2f(-dir.y, dir.x);
      // Divergent crests at 50° to the track: k = g / (U cos θ)².
      let kd = clamp(9.81 / (u * u * 0.413), 2.0, 9.0);
      let phase_d = kd * (a * 0.643 + x * 0.766);
      let cq = (x - 0.354 * a) / (0.25 + 0.09 * a);
      let cusp = exp(-cq * cq) * smoothstep(0.0, 0.6, a);
      let amp_d = 0.045 * fade * min(u / 1.2, 1.4) / sqrt(1.0 + a * 0.25);
      let keep_d = exp(-0.65 * (kd * pixel) * (kd * pixel));
      out.height += amp_d * cusp * cos(phase_d) * keep_d;
      out.slope -= (dir * 0.643 + cross * 0.766) * (amp_d * cusp * kd * sin(phase_d) * keep_d);
      out.variance += 0.5 * (amp_d * cusp * kd) * (amp_d * cusp * kd) * (1.0 - keep_d * keep_d);
      // Transverse waves across the track, inside the wedge.
      let kt = clamp(9.81 / (u * u), 1.8, 8.0);
      let phase_t = kt * a;
      let between = (1.0 - smoothstep(wedge * 0.6, wedge, x)) * smoothstep(0.2, 1.2, a);
      let amp_t = amp_d * 0.55;
      let keep_t = exp(-0.65 * (kt * pixel) * (kt * pixel));
      out.height += amp_t * between * cos(phase_t) * keep_t;
      out.slope -= dir * (amp_t * between * kt * sin(phase_t) * keep_t);
      // The churned band astern: bubbles and foam widening and thinning,
      // and a little white on the divergent crests close behind at speed.
      let w = 0.6 + 0.12 * a;
      let band = exp(-(x / w) * (x / w)) * exp(-age / 30.0) * min(fade * 1.07143, 1.0);
      foam = max(foam, band * (0.75 - 0.3 * smoothstep(0.3, 0.8, x / w)));
      bubbles = max(bubbles, band * 0.9);
      let caps = pow(max(cos(phase_d), 1e-4), 6.0) * cusp * smoothstep(1.0, 2.2, u) * exp(-a / 4.0) * fade;
      foam = max(foam, caps * 0.5);
      // The bow wave's foam trailing out along the arms of the V, broken
      // into crests and thinning as it spreads.
      let aq = (x - 0.354 * a) / (0.1 + 0.035 * a);
      let crest = max(cos(phase_d), 0.0);
      let arm = exp(-aq * aq) * crest * crest;
      foam = max(foam, arm * fade * smoothstep(0.4, 1.2, u) * exp(-age / 6.0) * 0.8);
      bubbles = max(bubbles, arm * fade * exp(-age / 3.0) * 0.5);
    }
  }
  out.foam = min(foam, 1.0);
  out.bubbles = min(bubbles, 1.0);
  out.lace = p * 2.2;
  return out;
}

// The topsides in the mirror: an elliptic cylinder over the waterline up
// to the gunwale. Returns (cover, height up the topsides 0…1, outward
// normal x, z).
export fn hull_mirror(p: vec3f, r: vec3f, hull: Hull) -> vec4f {
  if (hull.pose.w < -50.0 || r.y <= 0.0) { return vec4f(0.0); }
  let fwd = vec2f(sin(hull.pose.z), cos(hull.pose.z));
  let side = vec2f(fwd.y, -fwd.x);
  let axes = vec2f(2.3, 0.64);
  let o = hull_local(p.xz, hull) / axes;
  let dd = vec2f(dot(r.xz, fwd), dot(r.xz, side)) / axes;
  let a = dot(dd, dd);
  let b = dot(o, dd);
  let c = dot(o, o) - 1.0;
  let disc = b * b - a * c;
  if (c < 0.0 || disc <= 0.0 || b >= 0.0 || a < 1e-6) { return vec4f(0.0); }
  let t = (-b - sqrt(disc)) / a;
  let hit = o + dd * t;
  let rise = p.y + r.y * t - hull.pose.w;
  let free = 0.47 + 0.09 * hit.x * hit.x;
  if (rise > free) { return vec4f(0.0); }
  let n = normalize(hit / axes);
  let normal = n.x * fwd + n.y * side;
  return vec4f(1.0 - smoothstep(free - 0.03, free, rise), clamp(rise / free, 0.0, 1.0), normal);
}

// The topsides' light: blue paint, a cream boot-top at the water, the
// pale rubbing strake and the varnished gunwale.
export fn hull_radiance(m: vec4f, light: vec3f, sun: vec3f, sky: vec3f) -> vec3f {
  var albedo = vec3f(0.021, 0.1, 0.19);
  if (m.y < 0.07) { albedo = vec3f(0.62, 0.58, 0.48); }
  if (m.y > 0.74 && m.y < 0.8) { albedo = vec3f(0.55, 0.5, 0.4); }
  if (m.y > 0.9) { albedo = vec3f(0.13, 0.07, 0.035); }
  let n = vec3f(m.z, 0.0, m.w);
  return albedo * (sun * max(dot(n, light), 0.0) * 0.3183 + sky * 0.55);
}

// The body under the water: the lower half of an ellipsoid (2.3 × 0.62 ×
// 0.25 m). Returns (cover, distance along the ray, depth of the hit).
export fn hull_sunk(p: vec3f, r: vec3f, hull: Hull) -> vec3f {
  if (hull.pose.w < -50.0) { return vec3f(0.0); }
  let fwd = vec2f(sin(hull.pose.z), cos(hull.pose.z));
  let side = vec2f(fwd.y, -fwd.x);
  let axes = vec3f(2.3, 0.25, 0.62);
  let q = hull_local(p.xz, hull);
  let o = vec3f(q.x, p.y - hull.pose.w, q.y) / axes;
  let d = vec3f(dot(r.xz, fwd), r.y, dot(r.xz, side)) / axes;
  let a = dot(d, d);
  let b = dot(o, d);
  let c = dot(o, o) - 1.0;
  let disc = b * b - a * c;
  if (disc <= 0.0 || b >= 0.0) { return vec3f(0.0); }
  let t = (-b - sqrt(disc)) / a;
  if (t <= 0.0) { return vec3f(0.0); }
  return vec3f(smoothstep(0.0, 0.02 * a, disc), t, max(hull.pose.w - (p.y + r.y * t), 0.0));
}

// The hull's shadow on the sand: 0 under it, 1 in the open. `bed` is the
// sand's point and depth, `up` the way back to the sun through the water.
export fn hull_shade(bed: vec2f, depth: f32, up: vec3f, hull: Hull) -> f32 {
  if (hull.pose.w < -50.0) { return 1.0; }
  let rise = depth + hull.pose.w;
  let s = bed + up.xz * (rise / max(up.y, 0.15));
  let e = hull_edge(hull_local(s, hull));
  let soft = 0.06 + 0.05 * rise;
  return mix(0.08, 1.0, smoothstep(-soft, soft, e));
}

// ---- Other bodies in the water: seals, penguins, the whale (src/wake.js
// `source`, animal-forms.js waterMark). Their own gate (texel 64), so a
// seal off the rocks does not widen the cat's circle. Each source: the
// froth where its body cuts the surface and the water it heaps ahead, a
// short churned trail, and from each trail point rings sized to the body
// (a penguin's are the cat's, a seal's longer, a whale's a slow swell of
// rings); a big body smooths the water it has passed through (a whale's
// "footprint"). Then the rings of entries, surfacings and footfalls.
// At most SOURCES * SOURCE_TRAIL segments for a pixel inside every
// source's circle at once; a pixel outside the gate pays one load.
const MOVERS: i32 = 64;
const SOURCES: i32 = 4;
const SOURCE_TRAIL: i32 = 6;
const MOVER_STRIDE: i32 = 9;
const MOVER_RINGS: i32 = 101;
const SOURCE_RINGS: i32 = 8;

export fn movers_near(p: vec2f, wake: texture_2d<f32>) -> bool {
  let gate = textureLoad(wake, vec2i(MOVERS, 0), 0);
  let d = p - gate.xy;
  return gate.z > 0.0 && dot(d, d) < gate.z * gate.z;
}

// A body of size r's ripples (wake.js sourceRipple): wavenumber, speed.
fn source_k(r: f32) -> f32 {
  return clamp(4.2 / max(r, 0.02), 2.2, 50.0);
}
fn source_speed(k: f32) -> f32 {
  return max(0.3, 0.5 * sqrt(9.81 / k));
}

export fn movers_sea(p: vec2f, pixel: f32, time: f32, wake: texture_2d<f32>) -> RockSea {
  var out: RockSea;
  out.edge = 99.0;
  var foam = 0.0;
  var bubbles = 0.0;
  var calm = 0.0;
  let gate = textureLoad(wake, vec2i(MOVERS, 0), 0);
  let packed = i32(gate.w);
  let n = clamp(packed % 16, 0, SOURCES);
  let m = clamp(packed / 16, 0, SOURCE_RINGS);
  for (var s = 0; s < n; s++) {
    let base = MOVERS + 1 + s * MOVER_STRIDE;
    let bound = textureLoad(wake, vec2i(base + 2, 0), 0);
    let bd = p - bound.xy;
    if (bound.z <= 0.0 || dot(bd, bd) > bound.z * bound.z) { continue; }
    let pose = textureLoad(wake, vec2i(base, 0), 0);
    let shape = textureLoad(wake, vec2i(base + 1, 0), 0);
    let speed = max(shape.x, 0.0);
    let half = max(shape.y, 0.0);
    let radius = max(shape.z, 0.02);
    let k = source_k(radius);
    let c = source_speed(k);
    let life = min(9.0, 3.0 * sqrt(max(radius, 0.1) / 0.1));
    let tau = 1.6 + radius * 2.5;
    // Big bodies smooth the water behind them; a penguin's is nothing.
    let slick = clamp((radius - 0.35) / 1.0, 0.0, 1.0);
    let count = clamp(i32(shape.w), 0, SOURCE_TRAIL);
    let head = textureLoad(wake, vec2i(base + 3, 0), 0);
    var prev = select(head.xy, pose.xy, pose.w > 0.02);
    var prev_age = select(max(time - head.z, 0.0), 0.0, pose.w > 0.02);
    for (var i = 0; i < count; i++) {
      let t = textureLoad(wake, vec2i(base + 3 + i, 0), 0);
      let age = time - t.z;
      if (age < 0.0 || t.w <= 0.0) { continue; }
      // A full trail's oldest point fades as its successor comes due.
      let keep = select(1.0, 1.0 - bound.w, i == SOURCE_TRAIL - 1);
      let seg = t.xy - prev;
      let h = clamp(dot(p - prev, seg) / max(dot(seg, seg), 1e-6), 0.0, 1.0);
      let d = length(p - prev - seg * h);
      let a = mix(prev_age, age, h);
      let width = radius * (1.0 + a * 0.4) + 0.03;
      let x = d / width;
      if (x < 3.0) {
        let fade = exp(-a / tau) * t.w * mix(1.0, keep, h);
        let flank = exp(-(x - 0.85) * (x - 0.85) * 5.0);
        foam = max(foam, fade * max(flank * 0.45, exp(-x * x * 1.5) * 0.25) * (1.0 - slick * 0.7));
        bubbles = max(bubbles, fade * exp(-x * x) * 0.7);
        calm = max(calm, slick * exp(-a / (tau * 3.0)) * exp(-x * x * 0.7) * t.w * keep * 0.75);
      }
      if (age < life) {
        let front = c * age + radius;
        let amp = (0.16 / k) * t.w * keep * exp(-age / (life * 0.35)) * sqrt(radius / (radius + c * age));
        ripple(&out, p - t.xy, front, radius * 0.6 + 0.06 * age, amp, k, pixel);
      }
      prev = t.xy;
      prev_age = age;
    }
    // The body where it cuts the water: a capsule along its heading.
    if (pose.w > 0.02) {
      let fwd = vec2f(sin(pose.z), cos(pose.z));
      let side = vec2f(fwd.y, -fwd.x);
      let q = p - pose.xy;
      let u = dot(q, fwd);
      let v = dot(q, side);
      let cu = clamp(u, -half, half);
      let off = vec2f(u - cu, v);
      let edge = length(off) - radius;
      let oe = max(edge, 0.0);
      let reach = 0.03 + radius * 0.12 + min(speed, 2.5) * 0.04;
      let cling = exp(-oe / reach) * smoothstep(-0.05, 0.0, edge) * pose.w;
      foam = max(foam, cling * (0.3 + 0.4 * min(speed / 1.2, 1.0)) * (1.0 - slick * 0.5));
      bubbles = max(bubbles, cling * 0.6);
      // Water heaped before the head, drawn down along the flanks.
      let ahead = smoothstep(-0.3, 0.6, (u - half * 0.4) / (radius + 0.1)) * 1.6 - 0.6;
      let rise = min(speed, 2.5) * (0.01 + radius * 0.03) * pose.w;
      let bump = exp(-oe / (radius * 0.6 + 0.05)) * rise * ahead;
      let dir = (fwd * off.x + side * off.y) / max(length(off), 0.001);
      out.height += bump;
      out.slope -= dir * bump / (radius * 0.6 + 0.05) * step(0.0, edge);
      out.occlusion = max(out.occlusion, exp(-oe / (0.1 + radius * 0.2)) * 0.4 * pose.w);
      out.edge = min(out.edge, edge);
    }
  }
  // Rings: an entry, a surfacing, a foot in the wash.
  for (var j = 0; j < m; j++) {
    let r = textureLoad(wake, vec2i(MOVER_RINGS + j, 0), 0);
    let size = max(r.w, 0.02);
    let age = time - r.z;
    let k = source_k(size);
    let c = source_speed(k);
    let life = min(9.0, 3.0 * sqrt(max(size, 0.1) / 0.1));
    if (age < 0.0 || age > life) { continue; }
    let q = p - r.xy;
    let front = c * age + size * 0.5;
    let width = size * 0.5 + 0.08 * age;
    let spread = size * (1.0 + sqrt(age));
    let extent = max(front + 3.0 * width, spread * 3.0);
    let q2 = dot(q, q);
    if (q2 > extent * extent) { continue; }
    ripple(&out, q, front, width, (0.18 / k) * exp(-age / (life * 0.35)) * sqrt(size / (size + c * age)), k, pixel);
    let burst = exp(-age / (0.5 + size)) * exp(-q2 / (spread * spread));
    foam = max(foam, burst * 0.7);
    bubbles = max(bubbles, burst);
  }
  out.foam = min(foam, 1.0);
  out.bubbles = min(bubbles, 1.0);
  out.shelter = min(calm, 0.85);
  out.lace = p * 2.4;
  return out;
}
