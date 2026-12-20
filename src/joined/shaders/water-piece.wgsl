// One flying piece of water, as a sprite's fragment: shared by the cat's
// splashes (cat-traces.wgsl) and the surf on the boulders (spray.js keeps a
// copy of this block between the markers; tests/wave-interactions.test.js
// checks the two match).
//
// Photos 35, 36, 38, 39: a splash is a few sheets that tear into strings and
// then into drops of very mixed sizes. Thin water is clear and tinted, the
// rolled rims and strings are white in front light and dark against the sun,
// a drop is a little lens. Nothing round or repeated: every piece's outline,
// holes and drops come from its own seed, and the holes open as it ages.
//
// q: the sprite's coordinates, unit radius (the streak capsule already folded
// in), h: 0 at the streak's tail to 1 at its head, s: the whole streak as
// x along -1..1 and y across in widths, fdir: the flight direction on
// screen, fw and fws: q and s per pixel, piece: (sheet 0..1, seed, age 0..1, glint),
// lit: (backlit 0..1, storm fan 0..1, streak length over width, crown: 0 none,
// 1 a sheet rooted at the water, 2 strings only, between them tearing). Returns colour (times light) and alpha.

// wp-begin
fn wp_hash(p: vec2f) -> f32 {
  return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453);
}

fn wp_noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let s = f * f * (3.0 - 2.0 * f);
  let a = wp_hash(i);
  let b = wp_hash(i + vec2f(1.0, 0.0));
  let c = wp_hash(i + vec2f(0.0, 1.0));
  let d = wp_hash(i + vec2f(1.0, 1.0));
  return mix(mix(a, b, s.x), mix(c, d, s.x), s.y);
}

export fn water_piece(q: vec2f, h: f32, s: vec2f, fdir: vec2f, fw: f32, fws: f32, piece: vec4f, lit: vec4f, light0: vec3f) -> vec4f {
  // The foam's light carries the sky's blue in full; foam on the sea sees
  // less of the sky and reads near white. Water in the air matches it.
  let light = mix(light0, vec3f(dot(light0, vec3f(0.2126, 0.7152, 0.0722))), 0.5);
  let sheetness = piece.x;
  let seed = piece.y;
  let age = piece.z;
  let glint = piece.w;
  let backlit = lit.x;
  let fan = lit.y;
  let aspect = clamp(lit.z, 1.0, 6.0);
  let u = dot(q, fdir);
  let v = dot(q, vec2f(-fdir.y, fdir.x));
  let s1 = seed * 37.0 + 1.3;
  // Never let the sprite's own round edge show.
  let quad = 1.0 - smoothstep(0.82, 1.0, length(q));

  // ---- A drop: a small lens, mixed sizes, thinner toward its tail.
  let dropSize = mix(0.38, 1.0, pow(wp_hash(vec2f(s1, 3.7)), 1.7));
  let taper = mix(0.6, 1.0, h);
  let rd = length(vec2f(u * 0.94, v * 1.06)) / (dropSize * taper * 0.8);
  let daa = clamp(fw * 1.4 / dropSize, 0.03, 0.5);
  let dropBody = 1.0 - smoothstep(1.0 - daa, 1.0, rd);
  let lens = smoothstep(0.3, 1.0, rd);
  // In front light: sky in the lens, brightest at the rim. Against the sun:
  // a dark bead with a bright sun-side edge (photo 36).
  let dropFront = vec3f(0.86, 0.885, 0.9) * (0.7 + 0.45 * lens);
  let dropBack = mix(vec3f(0.07, 0.085, 0.1), vec3f(1.5, 1.25, 0.9), lens * lens * smoothstep(0.0, 0.6, v + 0.3));
  let spot = 1.0 - smoothstep(0.0, 0.42, length(vec2f(u, v) / (dropSize * 0.8) - vec2f(0.25, 0.3)));
  let dropCol = mix(dropFront, dropBack, backlit) + glint * spot * vec3f(2.2);
  let dropA = dropBody * mix(0.7, 0.9, backlit) * quad;

  // ---- A torn sheet, laid along its whole streak (s: x along the flight
  // over the streak's length, y across in units of its width): a ribbon,
  // thick at the head and thinning to a tail, bent, perforated as it ages,
  // with thin rolled rims round the holes and drops flung off its front.
  let tear = smoothstep(0.04, 0.8, age);
  let su = s.x;
  let sv = s.y;
  let bend = (wp_hash(vec2f(s1, 1.7)) - 0.5) * 0.9;
  let w1 = wp_noise(vec2f(su * 1.8 * aspect + s1, sv * 1.8 - s1)) - 0.5;
  let w2 = wp_noise(vec2f(su * 1.8 * aspect - s1 * 0.7, sv * 1.8 + 11.0)) - 0.5;
  let ue = su + w1 * 0.3 / aspect + 0.04;
  let ve = sv + bend * (su * su - 0.3) + w2 * 0.45;
  let head = mix(0.5, 1.0, smoothstep(-0.9, 0.5, ue));
  let across = mix(0.78, 0.42, tear) * head * (0.75 + 0.45 * wp_hash(vec2f(s1, 9.1)));
  let envR = (ue * ue) / 0.8 + (ve * ve) / (across * across);
  let margin = 1.0 - envR;
  let aa = clamp(fws * 1.4, 0.02, 0.18);
  let inside = smoothstep(-aa, aa * 2.0, margin);
  // Holes, round in the picture whatever the streak's length; they open
  // from the torn edge inward as the piece ages.
  let hp = vec2f(ue * aspect, ve);
  let n = wp_noise(vec2f(hp.x * 1.9 + s1 * 1.3, hp.y * 1.9 - s1)) * 0.62 + wp_noise(vec2f(hp.x * 4.3 - s1, hp.y * 4.3 + s1 * 0.5)) * 0.38;
  let th = mix(0.16, 0.56, tear) + (1.0 - smoothstep(0.0, 0.5, margin)) * 0.16;
  let film = smoothstep(th - aa, th + aa, n);
  // The thin rolled rim round each hole; the leading edge rolls up too.
  let rim = (1.0 - smoothstep(0.0, 0.07 + aa, n - th)) + (1.0 - smoothstep(0.0, 0.3, margin)) * smoothstep(0.1, 0.8, ue) * 0.6;
  let rimW = clamp(rim, 0.0, 1.0) * film;
  // Aerated white only in the thick young middle.
  let foam = (1.0 - tear) * smoothstep(0.15, 0.6, margin) * smoothstep(0.45, 0.8, wp_noise(vec2f(hp.x * 2.6 + 5.0, hp.y * 2.6 + s1)));
  // Drops flung off past the front and sides.
  let gp = vec2f(hp.x * 2.8 + s1, hp.y * 2.8 - s1 * 0.5);
  let cid = floor(gp);
  let jit = vec2f(wp_hash(cid + s1), wp_hash(cid - s1)) - 0.5;
  let dr = (0.05 + 0.16 * pow(wp_hash(cid * 1.7 + s1), 2.5)) * (0.7 + 0.3 * tear);
  let flung = (1.0 - smoothstep(dr - aa, dr + aa, length(fract(gp) - 0.5 - jit * 0.5)))
    * step(0.7 - 0.25 * tear, wp_hash(cid * 2.3 + s1))
    * (1.0 - inside) * smoothstep(-0.9, -0.1, margin) * smoothstep(-0.2, 0.5, ue);
  // Thin water: clear, faintly tinted; a low sun shines through it (photo 35),
  // while the thick rims, strings and drops stand dark against it (photo 36).
  let glass = mix(vec3f(0.85, 0.87, 0.87), vec3f(0.74, 0.8, 0.77), fan);
  let white = vec3f(0.96, 0.965, 0.97);
  let filmCol = mix(mix(glass, white, 0.5), vec3f(1.3, 1.12, 0.82), backlit * 0.6);
  let thick = mix(white, vec3f(0.07, 0.07, 0.08), backlit * 0.85);
  let solid = clamp(rimW * 0.9 + foam, 0.0, 1.0);
  var sheetCol = mix(filmCol, thick, solid) + rimW * glint * vec3f(1.4);
  let flungCol = mix(white * 0.95, vec3f(0.1, 0.1, 0.11), backlit * 0.8);
  sheetCol = mix(sheetCol, flungCol, clamp(flung, 0.0, 1.0));
  var sheetA = (inside * film * (mix(0.3, 0.14, tear) * mix(1.0, 0.7, backlit) + rimW * 0.55 + foam * 0.45) + flung * 0.85) * quad;

  // ---- Strings: one to three curving ligaments along the flight, thick
  // and thin in beads, breaking into drops from the tail as the piece ages.
  // Some pieces are strings from the start; every sheet ends as strings.
  let stringy = clamp(smoothstep(0.4, 0.7, wp_hash(vec2f(s1, 2.9))) + smoothstep(0.35, 0.95, tear), 0.0, 1.0);
  var strA = 0.0;
  for (var j = 0; j < 3; j++) {
    let fj = f32(j);
    let hj = wp_hash(vec2f(s1 + fj * 7.7, 4.4));
    if (j > 0 && hj < 0.45) { continue; }
    let centre = (hj - 0.5) * 0.9 + (wp_hash(vec2f(s1, fj + 6.1)) - 0.5) * 1.6 * (su * su - 0.25)
      + (wp_noise(vec2f(su * aspect * 0.55 + s1 + fj * 3.0, fj)) - 0.5) * 0.3;
    let bead = wp_noise(vec2f(su * aspect * 3.2 + s1 * 2.0 + fj * 5.0, fj * 2.0));
    let wj = (0.07 + 0.1 * hj) * mix(0.45, 1.0, smoothstep(-0.9, 0.4, su)) * (0.55 + 0.9 * bead) * mix(1.0, 0.75, tear);
    let ends = 1.0 - smoothstep(0.62 + 0.25 * hj, 0.95, abs(su + 0.05));
    let gaps = smoothstep(tear * 0.75 - 0.04, tear * 0.75 + 0.04, bead + 0.15 * (su + 1.0) - 0.1);
    let saa = clamp(fws * 1.2, 0.015, 0.2);
    strA = max(strA, (1.0 - smoothstep(wj - saa, wj + saa, abs(sv - centre))) * ends * gaps);
  }
  let strCol = mix(white, vec3f(0.06, 0.06, 0.07), backlit * 0.88) + glint * vec3f(1.2);
  sheetCol = mix(sheetCol, strCol, stringy * strA);
  sheetA = mix(sheetA, strA * mix(0.88, 0.96, backlit) * quad, stringy);

  // ---- The cat's splash (photos 36, 39): for its first tenth of a second a
  // clump is a piece of one low crown, a wall standing on the water (su -1 at
  // the water, +1 at its top) as wide as its neighbours so the pieces join,
  // whole at the foot and torn along its upper edge into fingers; after that
  // it is only strings and drops. No outline, no floating pane.
  let crown = lit.w;
  if (crown > 0.5) {
    let rip = clamp(crown - 1.0, 0.0, 1.0);
    let fingers = smoothstep(0.35, 0.85, wp_noise(vec2f(sv * 2.6 + s1, s1 * 0.3)));
    let topEdge = mix(0.1, 0.95, fingers) - rip * 0.6 + (wp_noise(vec2f(sv * 9.0 - s1, 3.0)) - 0.5) * 0.18;
    let widthAt = mix(1.0, 0.75, smoothstep(-1.0, 1.0, su));
    let caa = clamp(fws * 1.4, 0.02, 0.2);
    let inWall = (1.0 - smoothstep(topEdge - caa, topEdge + caa, su))
      * (1.0 - smoothstep(widthAt - 0.3, widthAt, abs(sv)))
      * smoothstep(-1.0, -0.8, su);
    // Holes open only high up, near the torn edge.
    let hn = wp_noise(vec2f(sv * 3.4 + s1 * 1.3, su * 2.4 * aspect - s1));
    let holes = smoothstep(0.0, 0.5, su - topEdge + 0.75) * mix(0.3, 0.75, rip);
    let wall = inWall * smoothstep(holes - caa, holes + caa, hn);
    // The rolled rim just under the torn edge: white in front light, dark
    // against the sun; the thin wall below it glassy, lit through by a low sun.
    let rimC = (1.0 - smoothstep(0.0, 0.22, topEdge - su)) * wall;
    let wallCol = mix(mix(glass, white, 0.6), vec3f(1.3, 1.12, 0.82), backlit * 0.6);
    let cCol = mix(wallCol, thick, rimC * 0.9) + rimC * glint * vec3f(1.2);
    let cA = wall * (mix(0.42, 0.3, rip) * mix(1.0, 0.75, backlit) + rimC * 0.45);
    // Strings only once torn: no film between them.
    let sA = strA * mix(0.88, 0.96, backlit);
    let tearing = smoothstep(0.0, 1.0, rip);
    return vec4f(light * mix(cCol, strCol, tearing), mix(cA * (1.0 - tearing), sA, tearing));
  }

  let k = smoothstep(0.15, 0.45, sheetness);
  let a = mix(dropA, sheetA, k);
  let col = mix(dropCol, sheetCol, k);
  return vec4f(light * col, a);
}
// wp-end
