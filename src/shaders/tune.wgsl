// Owner's colour tuning (?tune=1, src/joined/tune.js). Neutral or off: the
// input comes back untouched. t = Resolve.tune: [0].x on; [1].rgb gain
// before the tone curve (exposure, white balance, tint); [2] contrast,
// saturation, vibrance; [3] black point, white point, both on the encoded
// picture.
// [0].yzw: scales on the print curve, its toe and its vibrance (tone.wgsl).
export fn tune_photo(t: array<vec4f, 4>) -> vec3f {
  return select(vec3f(1.0), t[0].yzw, t[0].x > 0.5);
}

export fn tune_pre(hdr: vec3f, t: array<vec4f, 4>) -> vec3f {
  if (t[0].x < 0.5) { return hdr; }
  return hdr * t[1].xyz;
}

export fn tune_post(srgb: vec3f, t: array<vec4f, 4>) -> vec3f {
  if (t[0].x < 0.5) { return srgb; }
  var c = srgb;
  let y = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  let top = max(c.r, max(c.g, c.b));
  let chroma = (top - min(c.r, min(c.g, c.b))) / max(top, 1e-4);
  c = vec3f(y) + (c - vec3f(y)) * (t[2].y + t[2].z * (1.0 - chroma));
  c = vec3f(0.46) + (c - vec3f(0.46)) * t[2].x;
  c = (c - vec3f(t[3].x)) / (1.0 - t[3].x);
  c = c / t[3].y;
  let over = max(c - vec3f(0.8), vec3f(0.0));
  c = min(c, vec3f(0.8)) + 0.2 * over / (0.2 + over);
  return clamp(c, vec3f(0.0), vec3f(1.0));
}
