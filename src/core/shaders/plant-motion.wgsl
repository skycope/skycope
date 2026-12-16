// Exact WGSL twin of src/forest.js vertex deformation (taper, MASS crown shear,
// per-leaf flutter, GUST_GLSL, WIND_GLSL with PLIANT + wake-bow, and PUSH_GLSL
// with 3-point damped-spring cat trail). Shared by visibility vertex shaders
// and the deferred shading pass (current + previous frame for motion vectors).
import {
  MotionState, InstanceData, SetInfo,
  FLAG_SWAY, FLAG_PLIANT, FLAG_TAPER, FLAG_MASS, FLAG_FOLIAGE, CULL_WIND,
  unpack_quat, quat_rotate
} from "./common.wgsl";

export struct DeformedVertex {
  pos: vec3f,
  flip: f32,
  glint: f32,
}

export fn gust_at(p: vec2f, motion: MotionState) -> f32 {
  let dir = motion.windDir.xy;
  let along = dot(p, dir);
  let across = dot(p, vec2f(-dir.y, dir.x));
  let run = motion.windParams.z;
  let t = motion.windParams.y;
  let bendFront = 1.7 * sin(across * 0.045 + t * 0.06);
  let front = sin((along - run) * 0.16 + bendFront);
  let ripple = sin((along - run * 1.15) * 0.41 + across * 0.12 - bendFront * 1.4);
  let g = clamp(0.45 + front * 0.4 + ripple * 0.22, 0.0, 1.0);
  return g * g * 1.4;
}

export fn wind_offset(p: vec3f, anchorY: f32, flags: u32, motion: MotionState) -> vec3f {
  let h = max(p.y - anchorY, 0.0);
  let bStr = motion.windParams.x;
  let bTime = motion.windParams.y;
  let dir = motion.windDir.xy;
  let gust = gust_at(p.xz, motion);
  let sway = sin(bTime * 0.8 + p.x * 0.11 + p.z * 0.09);
  let bob = sin(bTime * 2.3 + p.x * 0.9 + p.z * 0.7 + h * 0.6);
  let amp = bStr * (0.25 + 0.75 * gust) * (1.0 + gust * 1.5);
  let leanCap = 0.12 + h * 0.02;
  let leanRaw = (sway * 0.7 + gust * 0.6) * h * h * 0.009 * amp;
  let lean = leanCap * tanh(leanRaw / leanCap);
  let bobRaw = bob * h * 0.02 * amp;
  let bobAmp = 0.1 * tanh(bobRaw / 0.1);
  var offset = vec3f(dir.x, 0.0, dir.y) * lean
             + vec3f(dir.x, -0.25, dir.y) * bobAmp;

  if ((flags & FLAG_PLIANT) != 0u) {
    let blade = h * h / (0.25 + h) * (1.0 - smoothstep(1.2, 2.6, h));
    let lash = sin(bTime * 2.7 + p.x * 1.3 + p.z * 0.9) * (0.15 + 0.3 * gust);
    let slope = blade * bStr * (0.12 + gust * 0.55 + lash) / max(h, 0.05);
    let rise = h * inverseSqrt(1.0 + slope * slope);
    offset.x += dir.x * (rise * slope);
    offset.z += dir.y * (rise * slope);
    offset.y += rise - h;
  }

  // Waking-wave radial bow (forest.js:540-551).
  if (motion.wakeFront.z + motion.wakeEcho.w > 0.0) {
    let pd = p.xz - vec2f(motion.wakeSource.x, -motion.wakeSource.z);
    let pl = length(pd) + 1e-3;
    let fb = (pl - motion.wakeFront.x) / max(motion.wakeFront.y * 2.5, 1e-4);
    var bow = exp(-fb * fb) * min(motion.wakeFront.z * 2.0, 1.0) * 0.045;
    let wb = (pl - motion.wakeWave.x) / max(motion.wakeWave.y * 2.0, 1e-4);
    let back = (pl - motion.wakeWave.x + motion.wakeWave.y * 5.0) / max(motion.wakeWave.y * 2.5, 1e-4);
    bow += (exp(-wb * wb) - 0.35 * exp(-back * back)) * motion.wakeEcho.w * 0.07;
    bow *= h / (0.5 + h);
    offset.x += (pd.x / pl) * bow;
    offset.z += (pd.y / pl) * bow;
    offset.y -= abs(bow) * 0.25;
  }

  return offset;
}

export fn cat_push_offset(p: vec3f, rootXZ: vec2f, anchorY: f32, motion: MotionState) -> vec3f {
  if (rootXZ.x < motion.pushBounds.x || rootXZ.y < motion.pushBounds.y ||
      rootXZ.x > motion.pushBounds.z || rootXZ.y > motion.pushBounds.w) {
    return vec3f(0.0);
  }
  let reach = motion.catPush.z;
  if (reach <= 0.0) {
    return vec3f(0.0);
  }
  let above = max(p.y - anchorY, 0.0);
  let away = rootXZ - motion.catPush.xy;
  let d = length(away) + 1e-4;
  var shove = (away / d) * (motion.catPush.w * (1.0 - smoothstep(reach * 0.3, reach, d)));

  let b0 = rootXZ - motion.catTrail0.xy;
  let l0 = length(b0) + 1e-4;
  shove += (b0 / l0) * (motion.catTrail0.w * (1.0 - smoothstep(reach * 0.3, reach, l0)));

  let b1 = rootXZ - motion.catTrail1.xy;
  let l1 = length(b1) + 1e-4;
  shove += (b1 / l1) * (motion.catTrail1.w * (1.0 - smoothstep(reach * 0.3, reach, l1)));

  let b2 = rootXZ - motion.catTrail2.xy;
  let l2 = length(b2) + 1e-4;
  shove += (b2 / l2) * (motion.catTrail2.w * (1.0 - smoothstep(reach * 0.3, reach, l2)));

  let amount = length(shove);
  shove *= min(1.0, 1.0 / max(amount, 1e-4));
  let lower = smoothstep(0.0, 0.25, above) * (1.0 - smoothstep(0.35, 0.65, above));
  return vec3f(
    shove.x * lower * reach * 0.55,
    -min(amount, 1.0) * lower * above * 0.35,
    shove.y * lower * reach * 0.55,
  );
}

// The gust underside flip of a triangle's three leaf vertices, exactly as
// deform_instance_vertex computes it, without the rest of the deformation.
// The gust and glint belong to the plant, so they are evaluated once.
export fn leaf_flips(fl0: vec2f, fl1: vec2f, fl2: vec2f, inst: InstanceData, setInfo: SetInfo, motion: MotionState, cullFlags: u32) -> vec3f {
  let windOn = (cullFlags & CULL_WIND) != 0u && motion.windParams.w > 0.5;
  if (setInfo.flutter <= 0.0 || !windOn) {
    return vec3f(0.0);
  }
  let rootXZ = vec2f(inst.px, inst.pz);
  let glint = fract(sin(dot(rootXZ, vec2f(12.9898, 78.233))) * 43758.5453);
  let bTime = motion.windParams.y;
  let bStr = motion.windParams.x;
  let lx = vec3f(fl0.x, fl1.x, fl2.x);
  let leafPhase = lx * 6.2832 + glint * 37.0;
  let leafRate = 3.0 + lx * 2.5 + glint * 1.5;
  let flap = sin(bTime * leafRate + leafPhase) * 0.7
           + sin(bTime * leafRate * 2.37 + leafPhase * 1.9) * 0.3;
  return smoothstep(0.55, 1.25, gust_at(rootXZ, motion))
       * min(1.0, bStr * 1.5)
       * smoothstep(vec3f(0.15), vec3f(0.85), flap);
}

// Evaluates exact coast-space deformed position for a mesh vertex on an instance.
export fn deform_instance_vertex(
  localPos: vec3f,
  localNorm: vec3f,
  leafFlutter: vec2f,
  inst: InstanceData,
  setInfo: SetInfo,
  grow: f32,
  motion: MotionState,
  cullFlags: u32,
) -> DeformedVertex {
  let rootXZ = vec2f(inst.px, inst.pz);
  let glint = fract(sin(dot(rootXZ, vec2f(12.9898, 78.233))) * 43758.5453);
  var p = localPos;
  let flags = setInfo.flags;
  let windOn = (cullFlags & CULL_WIND) != 0u && motion.windParams.w > 0.5;

  // Wood segment taper (forest.js:1769-1773).
  if ((flags & FLAG_TAPER) != 0u) {
    let taper = unpack2x16float(inst.taper_setId).x;
    let taperPast = 0.7 * inst.sx / max(inst.sy, 1e-5);
    let t = clamp((localPos.y + 0.5 - taperPast) / max(1.0 - 2.0 * taperPast, 1e-4), 0.0, 1.0);
    let s = mix(1.0, taper, t);
    p = vec3f(p.x * s, p.y, p.z * s);
  }

  // Shrub mass crown shear (forest.js:1774-1780).
  if ((flags & FLAG_MASS) != 0u) {
    let crown = dot(localPos.xz, vec2f(glint, fract(glint * 13.7)) - 0.5);
    p.y *= 1.0 + crown * 0.36;
  }

  // Per-leaf flutter (forest.js:1788-1796).
  var flip = 0.0;
  if (setInfo.flutter > 0.0 && windOn) {
    let leafPhase = leafFlutter.x * 6.2832 + glint * 37.0;
    let leafRate = 3.0 + leafFlutter.x * 2.5 + glint * 1.5;
    let bTime = motion.windParams.y;
    let bStr = motion.windParams.x;
    let flap = sin(bTime * leafRate + leafPhase) * 0.7
             + sin(bTime * leafRate * 2.37 + leafPhase * 1.9) * 0.3;
    let leafAmp = setInfo.flutter * (0.2 + bStr);
    p += localNorm * (flap * leafFlutter.y * leafAmp);
    flip = smoothstep(0.55, 1.25, gust_at(rootXZ, motion))
         * min(1.0, bStr * 1.5)
         * smoothstep(0.15, 0.85, flap);
  }

  // Instance transform (scale * grow, quaternion rotation, coast translation).
  let q = unpack_quat(inst.qx_qy, inst.qz_qw);
  let scaled = p * vec3f(inst.sx, inst.sy, inst.sz) * grow;
  var world = vec3f(inst.px, inst.py, inst.pz) + quat_rotate(q, scaled);

  // Wind sway + pliant bend + waking-wave bow + cat push trail.
  if ((flags & FLAG_SWAY) != 0u && windOn) {
    world += wind_offset(world, inst.anchorY, flags, motion);
    if ((flags & FLAG_FOLIAGE) != 0u) {
      world += cat_push_offset(world, rootXZ, inst.anchorY, motion);
    }
  }

  return DeformedVertex(world, flip, glint);
}
