// One-time bake of the ground's mid-distance detail: a 4 m tile of the
// octaves GROUND_COLOUR_GLSL draws per pixel between about 5 and 50 cycles a
// metre, which the 9 cm groundColor map cannot hold. Each channel is the
// live octave itself, so its mip chain is the live fade to the mean
// (dNoiseFade), filtered instead of sampled: nothing finer than a pixel
// sparkles. Read by shade-terrain.wgsl (SHADE_GROUND_MID).
//   R: granite strata, dNoise(coast * (5, 15))                 (mean 0.5)
//   G: sour fig fingers, f1 * 0.6 + f2 * 0.4 (16 and 37 /m)   (mean 0.5)
//   B: scrub speck band, (c2 0.26 + c3' 0.18 + sprig 0.2) / 0.64 (9.5, 21, 47 /m)
//   A: strandline wrack bits, smoothstep(0.55, 0.75, dNoise(coast * 28)) - 0.31 + 0.5
// Every octave has a whole number of lattice cells across the tile, on the
// same random lattice as d_noise (surfaceField), so the tile repeats seamlessly.

@group(0) @binding(0) var surfaceField: texture_2d<f32>;
@group(0) @binding(1) var dstTex: texture_storage_2d<rgba8unorm, write>;

const TILE: f32 = 4.0;

// d_noise on a lattice that wraps every `cells` cells.
fn tile_noise(u: vec2f, cells: vec2f, offset: vec2f) -> f32 {
  let p = u * cells + offset;
  let i = floor(p);
  let f = p - i;
  let s = f * f * (3.0 - 2.0 * f);
  let c = vec2i(cells);
  let o = vec2i(floor(offset));
  let base = vec2i(i) - o;
  let at = vec4i(
    (base.x % c.x + c.x) % c.x, (base.y % c.y + c.y) % c.y,
    ((base.x + 1) % c.x + c.x) % c.x, ((base.y + 1) % c.y + c.y) % c.y,
  ) + vec4i(o, o);
  let a = textureLoad(surfaceField, vec2i(at.x & 255, at.y & 255), 0).r;
  let b = textureLoad(surfaceField, vec2i(at.z & 255, at.y & 255), 0).r;
  let cc = textureLoad(surfaceField, vec2i(at.x & 255, at.w & 255), 0).r;
  let d = textureLoad(surfaceField, vec2i(at.z & 255, at.w & 255), 0).r;
  return mix(mix(a, b, s.x), mix(cc, d, s.x), s.y);
}

@compute @workgroup_size(8, 8)
fn cs_bake_ground_detail(@builtin(global_invocation_id) gid: vec3u) {
  let dims = textureDimensions(dstTex);
  if (gid.x >= dims.x || gid.y >= dims.y) {
    return;
  }
  let u = (vec2f(gid.xy) + 0.5) / vec2f(dims);

  let strata = tile_noise(u, vec2f(5.0, 15.0) * TILE, vec2f(0.0));

  let f1 = smoothstep(0.35, 0.65, tile_noise(u, vec2f(16.0 * TILE), vec2f(4.0)));
  let f2 = smoothstep(0.4, 0.6, tile_noise(u, vec2f(37.0 * TILE), vec2f(-2.0)));
  let fingers = f1 * 0.6 + f2 * 0.4;

  let c2 = tile_noise(u, vec2f(9.5 * TILE), vec2f(9.0));
  let c3 = smoothstep(0.3, 0.7, tile_noise(u, vec2f(21.0 * TILE), vec2f(5.0)));
  let sprig = smoothstep(0.38, 0.62, tile_noise(u, vec2f(47.0 * TILE), vec2f(1.0)));
  let speck = (c2 * 0.26 + c3 * 0.18 + sprig * 0.2) / 0.64;

  let bits = smoothstep(0.55, 0.75, tile_noise(u, vec2f(28.0 * TILE), vec2f(0.0)));

  textureStore(dstTex, vec2i(gid.xy), clamp(vec4f(strata, fingers, speck, bits - 0.31 + 0.5), vec4f(0.0), vec4f(1.0)));
}

// Seamless integer cell hash for periodic Voronoi leaf & twig layers.
fn floor_hash(c: vec2i, salt: u32) -> f32 {
  var x = bitcast<u32>(c.x) * 374761393u + bitcast<u32>(c.y) * 668265263u + salt * 2147483647u;
  x = (x ^ (x >> 13u)) * 1274126177u;
  return f32(x ^ (x >> 16u)) * (1.0 / 4294967296.0);
}

fn wrap_cell(i: i32, per: i32) -> i32 {
  return ((i % per) + per) % per;
}

// One periodic layer of small dry fallen milkwood leaves (pink-brown to rust,
// pointed ovals with midrib & curled-edge shadow) across a 2 m tile.
fn stamp_leaf_layer(
  u: vec2f,
  cells: i32,
  salt: u32,
  density: f32,
  sizeScale: f32,
  darkScale: f32,
  colIn: vec3f,
  hIn: f32,
) -> vec4f {
  var col = colIn;
  var h = hIn;
  let g = u * f32(cells);
  let cell = vec2i(floor(g));
  let f = fract(g);
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let c = vec2i(wrap_cell(cell.x + dx, cells), wrap_cell(cell.y + dy, cells));
      if (floor_hash(c, salt) > density) { continue; }
      let ctr = vec2f(f32(dx), f32(dy)) + 0.16 + 0.68 * vec2f(floor_hash(c, salt + 1u), floor_hash(c, salt + 2u));
      let df = f - ctr;
      let ang = floor_hash(c, salt + 3u) * 6.283185;
      let ca = cos(ang);
      let sa = sin(ang);
      let q = vec2f(ca * df.x - sa * df.y, sa * df.x + ca * df.y);
      let len = (0.34 + floor_hash(c, salt + 4u) * 0.24) * sizeScale;
      let aspect = 0.44 + floor_hash(c, salt + 5u) * 0.16;
      let ax = abs(q.x) / len;
      if (ax > 1.28) { continue; }
      let halfW = len * aspect * max(0.0, 1.0 - ax * ax * 0.92);
      let ay = abs(q.y);
      // Soft contact shadow ring immediately beneath the curled leaf edge.
      let shadowBand = (1.0 - smoothstep(halfW, halfW + 0.12 * sizeScale, ay)) * (1.0 - smoothstep(0.95, 1.22, ax));
      col *= 1.0 - shadowBand * 0.22;
      if (ax <= 1.0 && ay <= halfW + 0.04) {
        let cov = (1.0 - smoothstep(halfW * 0.72, halfW + 0.02, ay)) * (1.0 - smoothstep(0.86, 1.0, ax));
        if (cov > 0.01) {
          let tone = floor_hash(c, salt + 6u);
          let val = (0.76 + 0.48 * floor_hash(c, salt + 7u)) * darkScale;
          // Milkwood dry-leaf palette (photos 26, 27, 28): pink-brown, rose-umber,
          // warm cinnamon-rust, and occasional sun-bleached tan or dull olive-brown.
          var lc = vec3f(0.185, 0.105, 0.072);
          if (tone < 0.34) {
            lc = mix(vec3f(0.165, 0.095, 0.072), vec3f(0.225, 0.128, 0.095), tone / 0.34); // pink-brown
          } else if (tone < 0.68) {
            lc = mix(vec3f(0.205, 0.098, 0.056), vec3f(0.265, 0.132, 0.072), (tone - 0.34) / 0.34); // cinnamon-rust
          } else if (tone < 0.90) {
            lc = mix(vec3f(0.23, 0.165, 0.118), vec3f(0.30, 0.23, 0.175), (tone - 0.68) / 0.22); // dry bleached tan-rose
          } else {
            lc = vec3f(0.115, 0.088, 0.055); // dark decayed leaf
          }
          // Subtle midrib highlight and curled-edge shading.
          let vein = 1.0 + 0.12 * (1.0 - smoothstep(0.0, 0.04 * sizeScale, ay));
          let curl = 0.88 + 0.20 * (ay / max(halfW, 0.02));
          let leafH = clamp(0.35 + 0.45 * darkScale + 0.12 * (ay / max(halfW, 0.02)), 0.0, 1.0);
          col = mix(col, lc * val * vein * curl, cov * 0.94);
          h = mix(h, leafH, cov * 0.85);
        }
      }
    }
  }
  return vec4f(col, h);
}

// One periodic layer of fallen dark twigs on the forest floor.
fn stamp_twig_layer(u: vec2f, cells: i32, salt: u32, density: f32, colIn: vec3f, hIn: f32) -> vec4f {
  var col = colIn;
  var h = hIn;
  let g = u * f32(cells);
  let cell = vec2i(floor(g));
  let f = fract(g);
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let c = vec2i(wrap_cell(cell.x + dx, cells), wrap_cell(cell.y + dy, cells));
      if (floor_hash(c, salt) > density) { continue; }
      let ctr = vec2f(f32(dx), f32(dy)) + 0.2 + 0.6 * vec2f(floor_hash(c, salt + 1u), floor_hash(c, salt + 2u));
      let df = f - ctr;
      let ang = floor_hash(c, salt + 3u) * 3.141593;
      let axis = vec2f(cos(ang), sin(ang));
      let perp = vec2f(-axis.y, axis.x);
      let halfL = 0.34 + floor_hash(c, salt + 4u) * 0.34;
      let along = clamp(dot(df, axis), -halfL, halfL);
      let bend = (floor_hash(c, salt + 5u) - 0.5) * 0.45;
      let nearest = axis * along + perp * (along * along * bend);
      let d = length(df - nearest);
      let w = 0.022 + floor_hash(c, salt + 6u) * 0.026;
      let sh = (1.0 - smoothstep(w, w * 3.0, d)) * 0.32;
      col *= 1.0 - sh;
      let cov = 1.0 - smoothstep(w * 0.55, w, d);
      if (cov > 0.01) {
        let barkT = floor_hash(c, salt + 7u);
        let tc = mix(vec3f(0.085, 0.056, 0.038), vec3f(0.165, 0.125, 0.095), barkT);
        col = mix(col, tc, cov * 0.92);
        h = mix(h, 0.92, cov * 0.85);
      }
    }
  }
  return vec4f(col, h);
}

// One-time bake of a seamless 2.5 m forest-floor dry leaf litter & twig carpet
// (256^2 desktop / 128^2 phone, sqrt-encoded linear RGB, relief height in A).
@compute @workgroup_size(8, 8)
fn cs_bake_forest_floor(@builtin(global_invocation_id) gid: vec3u) {
  let dims = textureDimensions(dstTex);
  if (gid.x >= dims.x || gid.y >= dims.y) {
    return;
  }
  let u = (vec2f(gid.xy) + 0.5) / vec2f(dims);
  // Warm dark red-brown humus and crushed organic soil base (never bare yellow sand),
  // with low-frequency organic clumping across the 2.5 m tile to prevent repetition.
  let nMacro = tile_noise(u, vec2f(3.0), vec2f(7.0, 2.0));
  let n0 = tile_noise(u, vec2f(10.0), vec2f(3.0, 11.0));
  let n1 = tile_noise(u, vec2f(30.0), vec2f(17.0, 5.0));
  var state = vec4f(
    mix(vec3f(0.064, 0.040, 0.028), vec3f(0.118, 0.072, 0.050), n0 * 0.65 + n1 * 0.35),
    0.18 + n1 * 0.12,
  );
  let patchDark = 0.88 + 0.24 * nMacro;
  // Four dense overlapping dry-leaf carpets (4-7 cm milkwood leaves) + twigs.
  state = stamp_leaf_layer(u, 28, 101u, 0.92, 1.12, 0.72 * patchDark, state.rgb, state.a);
  state = stamp_leaf_layer(u, 35, 211u, 0.88, 1.02, 0.88 * patchDark, state.rgb, state.a);
  state = stamp_twig_layer(u, 9, 307u, 0.56, state.rgb, state.a);
  state = stamp_leaf_layer(u, 40, 409u, 0.84, 0.92, 1.04 * patchDark, state.rgb, state.a);
  state = stamp_leaf_layer(u, 58, 521u, 0.68, 0.80, 0.96 * patchDark, state.rgb, state.a);
  state = stamp_twig_layer(u, 14, 613u, 0.44, state.rgb, state.a);
  textureStore(dstTex, vec2i(gid.xy), vec4f(sqrt(max(state.rgb, vec3f(0.0))), clamp(state.a, 0.0, 1.0)));
}
