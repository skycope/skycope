// Included by the land vertex programs. Only scene.windTime.xy and the
// near-ground instance records are in coast coordinates (+z north).
// The colour and depth passes should use the same displaced positions.
export const plantShader = /* wgsl */ `
struct Clump {
  position: vec3f,
  normal: vec3f,
  color: vec3f,
  fade: f32,
}

// xy is a unit direction in Three's xz plane. z is a wind load shared by
// crowns and grasses. Use phase speeds independent of instantaneous wind
// speed so a tiny change in the weather cannot teleport a front.
fn plant_wind(p: vec2f) -> vec3f {
  let wind = vec2f(scene.windTime.x, -scene.windTime.y);
  let speed = length(wind);
  let dir = wind / max(speed, 0.1);
  let along = dot(p, dir);
  let across = dot(p, vec2f(-dir.y, dir.x));
  let time = scene.windTime.z;
  let bend = sin(across * 0.11 + time * 0.16);
  let front = sin(along * 0.18 + bend * 1.2 - time * 0.78);
  let ripple = sin(along * 0.5 + across * 0.17 - bend - time * 2.4);
  let gust = clamp(0.54 + 0.35 * front + 0.21 * ripple, 0.0, 1.0);
  let load = min(1.45, speed * 0.13) * (0.17 + 0.83 * gust * gust);
  return vec3f(dir, load);
}

// Lean away from the cat at the root, never at individual tips. This
// keeps a whole spray together as the cat pushes past. At the centre the
// soft denominator prevents the direction snapping left to right.
fn plant_brush(root: vec3f, height: f32) -> vec2f {
  let away = root.xz - scene.cat.xz;
  let d2 = dot(away, away);
  if (d2 >= 0.1936 || scene.cat.w <= 0.0) { return vec2f(0.0); }
  let abovePaws = root.y + height - scene.cat.y;
  let reach = 1.0 - smoothstep(0.26, 0.64, abs(abovePaws));
  let weight = scene.cat.w * reach * (1.0 - smoothstep(0.0225, 0.1936, d2));
  return away * (weight * inverseSqrt(d2 + 0.0036));
}

// Rotate the upright part downwind, preserving its length even when
// pressed flat. The displacement is zero at the soil.
fn plant_bend(height: f32, lean: vec2f) -> vec3f {
  let rise = height * inverseSqrt(1.0 + dot(lean, lean));
  return vec3f(lean.x * rise, rise - height, lean.y * rise);
}

fn plant_motion(world: vec3f, localPos: vec3f, anchor: vec3f, flutter: vec2f, kind: f32) -> vec3f {
  let h = world.y - anchor.y;
  if (kind < 0.5 || h <= 0.0) { return world; }
  let time = scene.windTime.z;
  let wind = plant_wind(world.xz);
  let dir = wind.xy;
  let load = wind.z;
  // Branches and leaves sample one continuous displacement field so that
  // branch junctions and attached shoots move as one at every LOD.
  let sway = sin(time * 1.03 + dot(world.xz, vec2f(0.23, -0.17)) - h * 0.32);
  let slope = min(h * 0.0085, 0.043) * load * (0.8 + 0.45 * sway);
  var lean = dir * slope;
  if (kind >= 1.5) {
    let phase = flutter.x * 6.283185 + dot(anchor.xz, vec2f(13.2, 9.6));
    let flap = sin(time * (4.1 + 2.6 * fract(flutter.x)) + phase);
    let hinge = clamp(flutter.y, 0.0, 1.0);
    let across = vec2f(-dir.y, dir.x);
    let flex = select(0.035, select(0.64, 0.22, kind > 3.5), kind > 2.5);
    let low = h / (0.21 + h) * (1.0 - smoothstep(1.3, 2.7, h));
    let wet = clamp(scene.windTime.w, 0.0, 1.0);
    lean += dir * (flex * low * load * (1.0 + 0.28 * sway));
    lean += across * (hinge * flap * (0.12 + load) * (1.0 - wet * 0.3) * 0.012 / max(0.12, h));
    if (h < 0.7) {
      lean += plant_brush(anchor, h) * (0.9 * smoothstep(0.0, 0.14, h));
    }
    if (kind > 3.5) {
      // Slightly asymmetric crown and rain-laden shoot tips. The stems
      // have a zero hinge, so forks remain attached through the motion.
      let spread = world.xz - anchor.xz;
      let tilt = sin(dot(anchor.xz, vec2f(2.36, -4.7)) + dot(localPos.xz, vec2f(3.0, 1.6)));
      let droop = hinge * min(h, 0.65) * (0.08 * tilt - 0.047 * wet);
      return world + plant_bend(h, lean) + vec3f(spread.x * 0.06 * hinge * tilt, droop, spread.y * 0.06 * hinge * tilt);
    }
  }
  return world + plant_bend(h, lean);
}

// Instance packing matches near-ground.js. Keep coverage distinct from
// size: a blade dissolves as a window passes, never changes its shape.
fn grow_clump(blade: vec4f, blade2: vec2f, ringA: vec4f, ringB: vec4f, ringTint: vec4f,
              inner: vec3f, outer: vec3f, eye: vec3f) -> Clump {
  let coarse = ringB.x > 7.5;
  let kind = ringB.x - select(0.0, 8.0, coarse);
  let base = ringA.xz;
  let origin = vec3f(base.x, ringA.y, -base.y);
  // The coarse layer persists under the fine layer. Match ringSetup()
  // and vary where each stem dissolves without changing its height.
  let windowSpec = select(inner, outer, coarse);
  let start = select(0.26, 0.53, coarse) + 0.22 * ringB.z;
  var fade = 1.0 - smoothstep(start, 1.0, distance(base, windowSpec.xy) / windowSpec.z);
  fade *= 1.0 - smoothstep(8.5, 13.0, distance(origin.xz, eye.xz));
  let up = vec3f(0.0, 1.0, 0.0);
  if (fade <= 0.0 || kind < 0.0 || ringB.y <= 0.0) {
    return Clump(origin, up, ringTint.rgb, 0.0);
  }

  let size = ringB.y;
  let t = blade.x;
  let edge = blade.y;
  let az = blade.z + ringA.w;
  let h = fract(sin(ringB.z * 91.7 + blade.z * 3.1) * 43758.5453);
  let radial = vec2f(cos(az), -sin(az));
  let root = radial * (blade2.y * size);
  // The two slope bytes are packed into a single normalized ushort.
  let packedSlope = u32(round(ringTint.w * 65535.0));
  let gradient = (vec2f(f32(packedSlope & 255u), f32(packedSlope >> 8u)) - 128.0) / vec2f(64.0, -64.0);
  let brightness = (0.42 + 0.58 * smoothstep(0.0, 0.6, t)) * (1.0 - 0.38 * ringB.w);
  var tint = ringTint.rgb * brightness;

  if (kind > 2.5) {
    // Litter lies on the tangent plane, with a lifted tip and curled edges.
    let len = (0.035 + h * 0.045) * size * blade2.x;
    let width = len * (0.3 + h * 0.16) * select(1.0, 0.25, t < 0.01);
    let spin = az * 1.7 + h * 6.0;
    let axis = vec2f(cos(spin), -sin(spin));
    let side = vec2f(axis.y, -axis.x);
    let offset = root + radial * ((0.02 + h * 0.05) * size)
               + axis * ((max(t, 0.08) - 0.5) * len) + side * (edge * width);
    let lift = dot(offset, gradient) + 0.003 + edge * edge * width * 0.35 + t * t * len * 0.12;
    let n = -gradient - side * (edge * 0.35);
    return Clump(origin + vec3f(offset.x, lift, offset.y), normalize(vec3f(n.x, 1.0, n.y)),
                 tint * (0.8 + 0.4 * h), fade);
  }

  // Grass, broad sprigs and fleshy sour-fig fingers share a twisted
  // ribbon. The same bend influences the tangent and the vertex position.
  var height = 0.08 + h * 0.15;
  var bend = blade.w * 1.12;
  var width = (0.005 + h * 0.004) * (1.0 - t * 0.65);
  var compliance = 1.0;
  if (kind < 0.5) {
    tint = mix(tint, vec3f(0.36, 0.3, 0.17) * brightness, step(0.62, h) * smoothstep(0.45, 1.0, t) * 0.8);
  } else {
    let fig = kind > 1.5;
    height = select(0.09 + h * 0.1, 0.06 + h * 0.05, fig);
    bend = select(0.2 + blade.w * 0.4, 0.55 + blade.w * 0.3, fig);
    width = select(0.009 + h * 0.009, 0.011 + h * 0.004, fig) * (0.38 + 2.5 * t * (1.0 - t));
    compliance = select(0.5, 0.25, fig);
    if (fig) { tint = mix(tint, vec3f(0.2, 0.06, 0.04), smoothstep(0.6, 1.0, t) * 0.5); }
  }
  height *= size * blade2.x;
  let twist = (h - 0.5) * 1.6 * t;
  let side = vec2f(radial.y, -radial.x) * cos(twist) + radial * sin(twist);
  let offset = root + radial * (bend * height * t * t) + side * (edge * width);
  let rise = height * (t - bend * 0.55 * t * t);
  let wind = plant_wind(origin.xz);
  let lean = (wind.xy * (0.56 * wind.z) + plant_brush(origin, height) * 1.55) * (compliance * t);
  let motion = plant_bend(rise, lean);
  let y = dot(root, gradient) - 0.007 + rise;
  let pos = origin + vec3f(offset.x, y, offset.y) + motion;
  let tangent = radial * (2.0 * bend * t) + lean;
  let along = vec3f(tangent.x, 1.0 - bend * 1.1 * t, tangent.y);
  let across = vec3f(side.x, 0.0, side.y);
  let n = normalize(cross(across, along) + across * (edge * 0.32));
  return Clump(pos, n, tint, fade);
}
`;

// Build the shoot texture once. Weight RGB by leaf coverage so transparent
// border texels cannot bleed grey into the canopy as the camera recedes.
export function leafMipmaps(image) {
  const levels = [image];
  while (image.width > 1 || image.height > 1) {
    const width = Math.max(1, image.width >> 1), height = Math.max(1, image.height >> 1);
    const data = new Uint8Array(width * height * 4), src = image.data;
    for (let y = 0; y < height; ++y) for (let x = 0; x < width; ++x) {
      const a = (y * image.width + x) * 8, b = image.width > 1 ? a + 4 : a;
      const c = image.height > 1 ? a + image.width * 4 : a, d = c + b - a;
      const aa = src[a+3], ab = src[b+3], ac = src[c+3], ad = src[d+3];
      const sum = aa + ab + ac + ad, offset = (y * width + x) * 4;
      for (let i = 0; i < 3; ++i) {
        data[offset+i] = sum ? Math.round((src[a+i]*aa + src[b+i]*ab + src[c+i]*ac + src[d+i]*ad) / sum) : 155;
      }
      data[offset+3] = Math.round(sum * .25);
    }
    image = {data, width, height};
    levels.push(image);
  }
  return levels;
}
