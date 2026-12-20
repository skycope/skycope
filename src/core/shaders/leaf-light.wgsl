// Light in a leaf (SHADE_LEAF_LIGHT; shade-foliage.wgsl calls these).
//
// Sky's photos 04, 06, 08, 09 and 10: with the sun behind, each leaf glows
// through its blade in its own colour (lime, gold, red), brightest at the
// thin margin, the midrib and veins darker, the stems dark. With the sun in
// front, a waxy face with a soft shine, a paler underside, and a small
// change of tone from leaf to leaf. Felted silver leaves (pale, grey-green)
// are matt, hardly glow, and catch a soft sheen of hairs at the edge.
// Inside a bush the light falls away into warm, dark depth.
//
// Where a pixel lies in its leaf comes from the leaf's profile
// (plant-forms.js leafProfile: x across the blade, -1 to 1; y along it, 0
// at the petiole to 1 at the tip; y = -1 on twigs), or for the cut-out
// shrub sprays from the shoot map's own alpha and colour.

export struct LeafSpot {
  margin: f32, // 1 at the thin edge of the blade
  rib: f32,    // 1 on the midrib
  vein: f32,   // 1 on a side vein
  along: f32,  // 0 petiole .. 1 tip (0.5 unknown)
  stem: f32,   // 1 on twig or stem: no light through it
  known: f32,  // 1 where the pixel has leaf coordinates
}

export fn leaf_spot_none() -> LeafSpot {
  return LeafSpot(0.0, 0.0, 0.0, 0.5, 0.0, 0.0);
}

// Is the edge from profile a to b part of the leaf's outline? Outline
// vertices sit off the midrib (x != 0); the petiole and tip (y = 0 or 1, on
// the midrib) join them. An edge across the blade joins opposite sides.
fn leaf_outline(a: vec2f, b: vec2f) -> bool {
  let aEnd = a.x == 0.0 && (a.y <= 0.0 || a.y >= 1.0);
  let bEnd = b.x == 0.0 && (b.y <= 0.0 || b.y >= 1.0);
  return a.x * b.x > 0.0 || (aEnd && b.x != 0.0) || (bEnd && a.x != 0.0);
}

// Leaf space measured in half-widths: a leaf is taken as five half-widths
// long (shoot leaves run four to six, strap blades about seven).
const LEAF_ASPECT: f32 = 5.0;

fn cross2(a: vec2f, b: vec2f) -> f32 {
  return a.x * b.y - a.y * b.x;
}

// Half-widths from the pixel (barycentrics `b`) to the nearest outline edge
// of its triangle (profiles `p0..p2`), in leaf space; 1e3 if it has none.
export fn leaf_edge_distance(p0: vec2f, p1: vec2f, p2: vec2f, b: vec3f) -> f32 {
  let s = vec2f(1.0, LEAF_ASPECT);
  let q0 = p0 * s;
  let q1 = p1 * s;
  let q2 = p2 * s;
  let area2 = abs(cross2(q1 - q0, q2 - q0));
  var d = 1e3;
  if (leaf_outline(p1, p2)) { d = min(d, b.x * area2 / max(length(q2 - q1), 1e-6)); }
  if (leaf_outline(p2, p0)) { d = min(d, b.y * area2 / max(length(q0 - q2), 1e-6)); }
  if (leaf_outline(p0, p1)) { d = min(d, b.z * area2 / max(length(q1 - q0), 1e-6)); }
  return d;
}

// A leaf pixel at leaf-space `p` (x: half-widths from the midrib, y: 0
// petiole to 1 tip), `edge` half-widths inside the outline, where one pixel
// spans `px` half-widths. The margin is never much thinner than a pixel;
// midrib and veins fade before they would alias.
export fn leaf_spot_profile(p: vec2f, edge: f32, px: f32) -> LeafSpot {
  let t = clamp(p.y, 0.0, 1.0);
  let xm = abs(p.x);
  let mw = max(0.08, 1.2 * px);
  let margin = (1.0 - smoothstep(0.0, mw, edge)) * (1.0 - smoothstep(0.2, 0.45, px));
  let rw = max(0.05 * (1.0 - 0.6 * t), 0.9 * px);
  let rib = (1.0 - smoothstep(rw * 0.35, rw, xm)) * (1.0 - smoothstep(0.07, 0.16, px)) * smoothstep(0.0, 0.06, t);
  // Side veins leave the midrib angled toward the tip, seven a side.
  let spacing = LEAF_ASPECT / 7.0;
  let dv = abs(fract((t * LEAF_ASPECT - 0.6 * xm) / spacing + 0.5) - 0.5) * spacing;
  let vw = max(0.06 * spacing, 0.7 * px);
  let vein = (1.0 - smoothstep(vw * 0.4, vw, dv)) * smoothstep(1.2 * rw, 2.5 * rw, xm) * smoothstep(0.0, 2.0 * mw, edge)
    * (1.0 - smoothstep(0.09, 0.18, px));
  return LeafSpot(margin, rib, vein * 0.75, t, 0.0, 1.0);
}

// The cut-out shrub sprays (plant-forms.js shootMap): the alpha ramp at the
// leaflet's edge is its margin, the warm stem strokes are stems.
export fn leaf_spot_cutout(texel: vec4f) -> LeafSpot {
  let margin = 1.0 - smoothstep(0.4, 0.85, texel.a);
  let stem = smoothstep(1.12, 1.3, texel.r / max(texel.g, 1e-3));
  return LeafSpot(margin * (1.0 - stem), 0.0, 0.0, 0.5, stem, 1.0);
}

fn luma(c: vec3f) -> f32 {
  return dot(c, vec3f(0.3, 0.55, 0.15));
}

// How felted (silver, matt) a leaf of this colour is: pale and grey.
export fn leaf_felt(albedo: vec3f) -> f32 {
  let hi = max(albedo.r, max(albedo.g, albedo.b));
  let lo = min(albedo.r, min(albedo.g, albedo.b));
  let sat = (hi - lo) / max(hi, 1e-4);
  return (1.0 - smoothstep(0.2, 0.38, sat)) * smoothstep(0.06, 0.16, luma(albedo));
}

// The face of the leaf as seen: a paler, greyer underside, a paler midrib
// and margin. (Leaf-to-leaf tone is in the vertex colours.)
export fn leaf_face(albedo: vec3f, spot: LeafSpot, under: f32) -> vec3f {
  let l = luma(albedo);
  var c = mix(albedo, vec3f(l) * vec3f(1.08, 1.1, 0.95), under * 0.2) * (1.0 + 0.12 * under);
  // Photos 16, 17: the thin yellowish margin and the midrib read even
  // without sun.
  c *= (1.0 + 0.26 * spot.rib + 0.06 * spot.vein) * mix(vec3f(1.0), vec3f(1.32, 1.26, 0.92), spot.margin);
  return c;
}

// The colour the sun comes through in: the leaf's own, richer and nearer
// the light (green goes lime, red goes red-orange), warming toward the tip;
// thick midrib and veins hold it back, the thin margin lets it through.
export fn leaf_transmit(albedo: vec3f, spot: LeafSpot, felt: f32) -> vec3f {
  let hi = max(albedo.r, max(albedo.g, albedo.b));
  let c = albedo / max(hi, 1e-4);
  var t = c * sqrt(c);
  let green = smoothstep(0.0, 0.09, albedo.g - albedo.r);
  t = vec3f(t.r + 0.32 * green * t.g, t.g, t.b * mix(1.0, 0.6, green));
  t *= mix(vec3f(1.0), vec3f(1.1, 0.96, 0.78), spot.along * spot.along * 0.5);
  let strength = clamp(hi * 1.45, 0.0, 0.44) * (1.0 - 0.85 * felt);
  let thick = mix(1.0, 0.38, spot.rib) * mix(1.0, 0.62, spot.vein) * (1.0 + 0.7 * spot.margin) * (1.0 - spot.stem);
  return t * strength * thick;
}

// Light out of the lit margin: a thin bright line round a leaf with the sun
// behind it (paler than the blade: the edge scatters more than it filters).
// `behind`: sun behind the leaf, `forward`: the sun near the line of sight.
export fn leaf_rim(transmit: vec3f, albedo: vec3f, spot: LeafSpot, felt: f32, behind: f32, forward: f32) -> vec3f {
  let lit = smoothstep(0.0, 0.35, behind + 0.4 * forward);
  let t = mix(transmit, vec3f(luma(transmit)) * vec3f(1.15, 1.08, 0.85), 0.35);
  let hairs = vec3f(luma(albedo)) * vec3f(1.05, 1.03, 0.95) * felt * 0.6;
  return (t * (1.0 - felt) + hairs) * spot.margin * lit * (0.45 + 1.1 * forward);
}

// A felted leaf's soft sheen of hairs toward its silhouette, from sun and sky.
export fn leaf_felt_sheen(albedo: vec3f, felt: f32, ndv: f32) -> vec3f {
  return vec3f(luma(albedo)) * felt * 0.55 * pow(1.0 - saturate(ndv), 3.0);
}

// Sky light deep in a plant, `depth` 0 at its outer tips to 1 at its foot,
// has come through leaves: filtered by their colour toward a warm olive.
export fn leaf_depth_filter(transmit: vec3f, depth: f32) -> vec3f {
  let hi = max(transmit.r, max(transmit.g, transmit.b));
  let tint = mix(transmit / max(hi, 1e-4), vec3f(0.95, 0.78, 0.5), 0.5);
  return mix(vec3f(1.0), tint * 0.72, 0.65 * depth * depth);
}

// ---------------------------------------------------------------- shoots
// Shrub shoots (shrub-shoots.js) carry, beside their albedo, each leaf's
// facing across and along its card, how deep it sits in the shoot and how
// thin it is. The shading lights leaf by leaf from these in place of the
// card's own normal and the spray's depth.
export struct ShootLeaf { n: vec3f, depth: f32, thin: f32 }

// data: the shoot-data texel. tU, tV: the card's u and v directions in
// world space (from the triangle), v: toward the eye.
export fn shoot_leaf(data: vec4f, tU: vec3f, tV: vec3f, v: vec3f) -> ShootLeaf {
  let nx = data.r * 2.0 - 1.0;
  let ny = data.g * 2.0 - 1.0;
  let nz = sqrt(max(1.0 - nx * nx - ny * ny, 0.0));
  let front = normalize(cross(tU, tV));
  // From behind the card the leaf shows its other face.
  let s = select(-1.0, 1.0, dot(front, v) >= 0.0);
  let n = normalize(s * (nx * tU + ny * tV + nz * front));
  return ShootLeaf(n, data.b, data.a);
}

// Sun through one leaf of a shoot (photos 04, 06, 09, 29). The light
// that comes through is the leaf's own colour made richer: green to lime,
// yellow to gold, coral to orange-red. It is strongest where the blade
// is thin (between the veins, at the margin), held back by the midrib and
// veins (the data's thinness), and darker where other leaves lie between
// it and the sun (depth). A bright rim runs along the thin margin with the
// sun behind. behind: sun behind the leaf; glow: sun just beyond it.
// Returns light to add, already over pi.
export fn shoot_through(albedo: vec3f, leaf: ShootLeaf, sun: vec3f, behind: f32, glow: f32) -> vec3f {
  let hi = max(albedo.r, max(albedo.g, albedo.b));
  let c = albedo / max(hi, 1e-4);
  var t = c * c;
  let green = smoothstep(0.0, 0.08, albedo.g - albedo.r);
  t = vec3f(t.r + 0.38 * green * t.g, t.g, t.b * mix(0.8, 0.45, green));
  let strength = clamp(hi * 1.6, 0.12, 0.62);
  let thin = leaf.thin * leaf.thin * 1.45;
  let cover = 1.0 - 0.85 * smoothstep(0.15, 0.9, leaf.depth);
  let k = strength * thin * cover * behind * (0.55 + 2.6 * glow);
  let rim = smoothstep(0.8, 0.98, leaf.thin) * behind * cover * (0.1 + 1.3 * glow);
  let rimColour = mix(t, vec3f(1.0, 0.95, 0.72), 0.45) * 0.55;
  return sun * (t * k + rimColour * rim) * 0.31831;
}
