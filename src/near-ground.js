import * as THREE from "three";
import { groundHeight, shoreDistance, noise2, smoothstep } from "./terrain.js";
import { MATERIAL_HEX } from "./material-palette.js";
import { shoreClear } from "./ground-detail.js";
import { LOD_BAYER_GLSL } from "./instance-lod.js";

// The ground you could kneel on. Between the tufts and shrubs the ground
// mesh is paint; close to the cat that reads as a smooth slope. A carpet of
// small instanced clumps follows the camera instead: short grass where the
// sward is, low fynbos sprigs under the painted scrub, sour-fig fingers on
// the dune band, and fallen leaves lying flat in the litter under crowns. It
// is placed on a world-snapped grid (every cell's contents come from its own
// hash and the ground's baked masks), so nothing changes as the window moves:
// cells only enter and leave at its faded rim. Two windows: a dense one round
// the cat, a coarser one out to where the painted cover takes over.
//
// The CPU fills a cell when it enters a window (a row or column at a time);
// the vertex shader grows the clump from its few numbers. No textures.

export const NEAR_GROUND = {
  // cell (m), radius (m) and how far ahead of the cat the window sits (m):
  // a persistent base layer and an interleaved, denser foreground. Phones get
  // coarser cells and three blades per clump instead of five.
  desktopBlades: 5, lightBlades: 3,
  desktop: [
    { cell: 0.18, radius: 4.1, ahead: 1.0 },
    { cell: 0.29, radius: 8.0, ahead: 2.0 },
  ],
  light: [
    { cell: 0.26, radius: 4.0, ahead: 1.0 },
    { cell: 0.4, radius: 8.0, ahead: 2.0 },
  ],
};

// Instances per window: the grid's side, squared.
export function nearGroundInstances(light = false) {
  return (light ? NEAR_GROUND.light : NEAR_GROUND.desktop).map((w) => Math.ceil((2 * w.radius) / w.cell) ** 2);
}

export const NEAR_KIND = { none: -1, grass: 0, sprig: 1, fig: 2, litter: 3 };

const LITTER = [new THREE.Color(MATERIAL_HEX.litter), new THREE.Color(MATERIAL_HEX.dryThatch), new THREE.Color("#5b4a2f"), new THREE.Color("#3f3a24")];
const SPRIG = [new THREE.Color("#3d4a2c"), new THREE.Color("#4c5338"), new THREE.Color("#33402a"), new THREE.Color("#5a5236")];
const SHADE_HERB = new THREE.Color("#2e4a26");
const FIG = [new THREE.Color("#3f5a28"), new THREE.Color("#6a4a2a")];
const GRASS = new THREE.Color("#556b33");
const GRASS_FRESH = new THREE.Color("#6f8a3a"); // land-look
// The same palette for the core's carpet (src/core/cover.js).
export const NEAR_PALETTE = { LITTER, SPRIG, SHADE_HERB, FIG, GRASS, GRASS_FRESH };

function hash(x, z, k) {
  const n = Math.sin(x * 127.1 + z * 311.7 + k * 74.7) * 43758.5453;
  return n - Math.floor(n);
}

// What grows in one world cell: a kind, a jittered position on the ground
// and the clump's size and colour. Pure and seed-stable: a cell's contents
// depend only on the cell and the ground's masks (`field.sample`).
export function nearCell(field, ix, iz, cell, layer, out = {}) {
  const jx = hash(ix, iz, 1 + layer * 7), jz = hash(ix, iz, 2 + layer * 7);
  const x = (ix + 0.15 + jx * 0.7) * cell;
  const z = (iz + 0.15 + jz * 0.7) * cell;
  out.x = x;
  out.z = z;
  out.kind = NEAR_KIND.none;
  const inland = shoreDistance(x, z);
  // Nothing on the wet sand or within the swash's reach (ground-detail.js).
  if (inland < 4.5 || hash(ix, iz, 13 + layer * 7) >= shoreClear(x, z, inland, 4.5, 6.5)) return out;
  const m = field.sample(x, z);
  if (m.rocky > 0.45) return out;
  // Plants grow in clumps with gaps between them, not as an even sprinkle:
  // a patch field ~0.6 m across thins every kind but the fallen leaves.
  const patch = noise2(x * 1.7 + 31.7, z * 1.7 - 12.1) * 0.65 + noise2(x * 4.1 - 5.3, z * 4.1 + 8.8) * 0.35;
  // A closed sward has no gaps; thin cover breaks into clumps.
  const clumped = Math.max(smoothstep(0.34, 0.6, patch), smoothstep(0.45, 0.85, m.grass + m.moss * 0.5));
  // Dry dune grass thins out over the open sand of the dune band.
  const dune = (1 - smoothstep(2.5, 8, inland)) * smoothstep(1.6, 2.8, inland);
  const sandy = 1 - smoothstep(4, 9, inland);
  // Draw from the habitat mix without allocating a weights array for
  // every cell. The creeping mat sprouts fleshy leaves in its denser patches.
  const grass = Math.min(1, m.grass * 1.8 + m.moss * 1.2) * clumped
    * (1 - sandy * (1 - smoothstep(0.55, 0.72, patch) * smoothstep(0.3, 0.8, m.tufted)));
  const sprig = m.scrub * 0.85 * clumped + m.litter * 0.7 * Math.max(0.35, clumped);
  const fig = m.sourfig * smoothstep(0.32, 0.68, patch);
  // Fallen leaves gather in drifts (under plants, in hollows) and thin out
  // in the open, not an even confetti (photos 08, 26).
  const drift = smoothstep(0.2, 0.55, m.litter + (patch - 0.5) * 0.5);
  const total = grass + sprig + fig + m.litter * (1 - m.grass * 0.5) * 0.6 * drift;
  if (hash(ix, iz, 3 + layer * 7) >= Math.min(1, total) * (1 - m.rocky)) return out;
  const pick = hash(ix, iz, 4 + layer * 7) * total;
  const kind = pick < grass ? NEAR_KIND.grass : pick < grass + sprig ? NEAR_KIND.sprig
    : pick < grass + sprig + fig ? NEAR_KIND.fig : NEAR_KIND.litter;
  out.kind = kind;
  // land-look: grass grows in tussocks, not as an even sprinkle of blades.
  // Each grass cell's clump is drawn toward the nearest tussock centre on a
  // jittered ~0.5 m lattice, so the same instances bunch into tufts with
  // bare ground between them; tussocks are taller at the heart, and each
  // has its own tone (fresh green, sun-bleached, or gone to straw).
  let heart = 0, tussock = 0;
  if (kind === NEAR_KIND.grass) {
    const T = 0.5;
    const tx = Math.floor(x / T), tz = Math.floor(z / T);
    const cx = (tx + 0.3 + hash(tx, tz, 21) * 0.4) * T, cz = (tz + 0.3 + hash(tx, tz, 22) * 0.4) * T;
    const pull = 0.6 - 0.48 * smoothstep(0.25, 0.85, m.grass);
    out.x = x + (cx - x) * pull;
    out.z = z + (cz - z) * pull;
    heart = 1 - Math.min(1, Math.hypot(out.x - cx, out.z - cz) / (T * 0.45));
    tussock = hash(tx, tz, 23);
  }
  // Re-evaluate the actual soil triangle at the final root. Tussocks can
  // move across a triangle boundary, especially at the edge of a slope.
  const soil = kind === NEAR_KIND.grass && field.plane ? field.plane(out.x, out.z) : m;
  out.y = soil.height ?? groundHeight(out.x, out.z);
  out.yaw = hash(ix, iz, 5) * Math.PI * 2;
  out.seed = hash(ix, iz, 6 + layer);
  out.shade = m.shade;
  out.slopeX = soil.slopeX ?? 0;
  out.slopeZ = soil.slopeZ ?? 0;
  const v = 0.8 + hash(ix, iz, 8) * 0.4;
  const c = (out.colour ??= new THREE.Color());
  if (kind === NEAR_KIND.grass) {
    // The local tufts' own colour (forest.js coverFor), so the sward and
    // the tufts standing in it agree; straw on the dunes.
    c.copy(m.tint ?? GRASS).lerp(LITTER[1], dune * 0.6).multiplyScalar(v * 0.9);
    // land-look: each tussock its own tone; taller at its heart.
    if (tussock < 0.22) c.lerp(LITTER[1], 0.55);
    else if (tussock > 0.78) c.multiplyScalar(1.18).lerp(GRASS_FRESH, 0.25);
    out.size = (0.75 + hash(ix, iz, 9) * 0.6) * (0.6 + Math.min(1, m.grass + m.moss * 0.5) * 0.4) * (0.6 + clumped * 0.4) * (0.75 + heart * 0.6);
  } else if (kind === NEAR_KIND.sprig) {
    c.copy(SPRIG[Math.floor(hash(ix, iz, 10) * 4)]).multiplyScalar(v * 0.9);
    // In a crown's shade the herbs are a deeper, softer green, a little lower.
    const shaded = smoothstep(0.25, 0.7, m.shade) * smoothstep(0.05, 0.4, m.litter);
    c.lerp(SHADE_HERB, shaded * 0.6);
    out.size = (0.6 + hash(ix, iz, 9) * 0.6) * (0.6 + clumped * 0.4) * (1 - shaded * 0.2);
  } else if (kind === NEAR_KIND.fig) {
    c.copy(FIG[0]).lerp(FIG[1], hash(Math.floor(ix / 6), Math.floor(iz / 6), 11) ** 2).multiplyScalar(v);
    out.size = 0.7 + hash(ix, iz, 9) * 0.5;
  } else {
    // Fallen leaves darken fast: mostly litter brown, a few still pale.
    c.copy(LITTER[Math.floor(hash(ix, iz, 10) * 4)]).lerp(LITTER[1], hash(ix, iz, 12) ** 3 * 0.4).multiplyScalar(v * 0.75);
    out.size = 0.7 + hash(ix, iz, 9) * 0.6;
  }
  return out;
}

// The vertex stage: grows a clump of blades (or lays them flat as leaves)
// from the instance's numbers. Runs before three's own chunks, which then
// take ringPosition and ringNormal as the model-space vertex.
const RING_VERTEX_GLSL = /* glsl */ `
attribute vec4 ringA;   // x, y, z (coast metres, on the ground), yaw
attribute vec4 ringB;   // kind (+ 8 in the coarse window), size, seed, canopy shade
attribute vec4 ringTint; // RGB and packed ground slope (two signed bytes)
attribute vec4 blade;   // t along the blade, across (-1..1), azimuth, lean
attribute vec2 blade2;  // length scale, root radius
uniform vec3 ringInner; // the dense window's centre (x, z) and radius
uniform vec3 ringOuter; // the coarse window's
uniform vec3 ringEye;   // the camera, coast metres
varying float vRingCover;
vec3 ringPosition;
vec3 ringNormal;
float ringWind;
float bladeHash( float n ) { return fract( sin( n ) * 43758.5453 ); }
void ringSetup() {
  float coarse = step( 7.5, ringB.x );
  float kind = ringB.x - coarse * 8.0;
  vec2 base = ringA.xz;
  // Keep the same coarse stems right up to the lens. Only the finer
  // neighbours dissolve in, staggered by their fixed world-cell seed.
  vec3 windowSpec = coarse > 0.5 ? ringOuter : ringInner;
  float start = ( coarse > 0.5 ? 0.53 : 0.26 ) + 0.22 * ringB.z;
  float grow = 1.0 - smoothstep( start, 1.0, distance( base, windowSpec.xy ) / windowSpec.z );
  grow *= 1.0 - smoothstep( 8.5, 13.0, distance( base, ringEye.xz ) );
  if ( kind < 0.0 ) grow = 0.0;
  // A clump is never scaled by distance (the owner saw grass visibly grow
  // in as the camera neared): it dissolves by a screen-door dither at full
  // size (vRingCover, LOD_BAYER_GLSL), and only an unseen one collapses.
  vRingCover = grow;
  float size = grow > 0.0 ? ringB.y : 0.0;
  float seed = ringB.z;
  float t = blade.x;
  float across = blade.y;
  float az = blade.z + ringA.w;
  float lean = blade.w;
  float h = bladeHash( seed * 91.7 + blade.z * 3.1 );
  // Where along the organ its colour is taken (-1: at t), and how much of
  // a stem's browner tint it takes.
  float shadeT = -1.0;
  float stemTint = 0.0;
  vec3 out1 = vec3( cos( az ), 0.0, sin( az ) );
  vec3 side = vec3( -out1.z, 0.0, out1.x );
  vec3 up = vec3( 0.0, 1.0, 0.0 );
  float packedSlope = floor( ringTint.w * 65535.0 + 0.5 );
  vec2 slope = ( vec2( mod( packedSlope, 256.0 ), floor( packedSlope / 256.0 ) ) - 128.0 ) / 64.0;
  vec3 root = vec3( base.x, ringA.y, base.y ) + out1 * blade2.y * size;
  if ( kind > 2.5 ) {
    // Fallen leaf: a pointed oval lying on the ground, edges curling up,
    // turned its own way, a few millimetres of air under its tip.
    float len = ( 0.035 + h * 0.045 ) * size * blade2.x;
    // A rounded outline from five points: the base pair close at the
    // petiole, the widest pair a little past the middle.
    float lt = t < 0.01 ? 0.08 : t;
    float width = len * ( 0.3 + h * 0.16 ) * ( t < 0.01 ? 0.25 : t < 0.9 ? 1.0 : 0.0 );
    t = lt;
    vec3 axis = vec3( cos( az * 1.7 + h * 6.0 ), 0.0, sin( az * 1.7 + h * 6.0 ) );
    vec3 across3 = vec3( -axis.z, 0.0, axis.x );
    vec3 c = root + out1 * ( 0.02 + h * 0.05 ) * size;
    ringPosition = c + axis * ( t - 0.5 ) * len + across3 * across * width
      + up * ( 0.003 + across * across * width * 0.35 + t * t * len * 0.12 );
    ringPosition.y += dot( ringPosition.xz - base, slope );
    ringNormal = normalize( vec3( -slope.x, 1.0, -slope.y ) - across3 * across * 0.35 );
    ringWind = 0.0;
  } else if ( kind > 0.5 && kind < 1.5 ) {
    // A leafy sprig (fynbos): one stem, drawn, bowed under its own weight,
    // and leaflets springing alternately from it, the lower ones larger.
    // Organ 0 is the stem (a strip on its three nodes); organ k a leaflet
    // whose petiole straddles the stem's drawn midline 0.92, 0.72, 0.52
    // or 0.32 of the way up (on the strip, not the curve, so it touches).
    // The organ's index is its azimuth over the golden angle (clumpGeometry).
    float organ = floor( blade.z / 2.39996 + 0.5 );
    float hs = bladeHash( seed * 91.7 );
    float stemAz = ringA.w + hs * 6.2832;
    vec3 out0 = vec3( cos( stemAz ), 0.0, sin( stemAz ) );
    vec3 side0 = vec3( -out0.z, 0.0, out0.x );
    float stemH = ( 0.08 + hs * 0.07 ) * size;
    float stemBend = 0.15 + hs * 0.25;
    vec3 foot = vec3( base.x, ringA.y, base.y );
    foot.y += -0.007;
    vec3 node1 = foot + out0 * ( stemBend * stemH * 0.3025 ) + up * ( stemH * ( 0.55 - stemBend * 0.166375 ) );
    vec3 node2 = foot + out0 * ( stemBend * stemH ) + up * ( stemH * ( 1.0 - stemBend * 0.55 ) );
    if ( organ < 0.5 ) {
      vec3 mid = t < 0.3 ? foot : t < 0.8 ? node1 : node2;
      ringPosition = mid + side0 * across * 0.0016 * size * ( 1.0 - 0.6 * t );
      vec3 along = normalize( t < 0.3 ? node1 - foot : node2 - node1 );
      ringNormal = normalize( cross( along, side0 ) + side0 * across * 0.32 );
      shadeT = t * 0.6;
      stemTint = 1.0;
    } else {
      float s = 0.92 - 0.2 * ( organ - 1.0 );
      vec3 at = s < 0.55 ? mix( foot, node1, s / 0.55 ) : mix( node1, node2, ( s - 0.55 ) / 0.45 );
      float turn = mod( organ, 2.0 ) > 0.5 ? 1.0 : -1.0;
      float leafAz = stemAz + turn * ( 1.5708 + ( h - 0.5 ) * 0.7 ) + organ * 0.35;
      vec3 outL = vec3( cos( leafAz ), 0.0, sin( leafAz ) );
      vec3 acrossL = vec3( -outL.z, 0.0, outL.x );
      float len = ( 0.05 + h * 0.03 ) * size * ( 1.15 - 0.45 * s );
      float rise = 0.35 + h * 0.35;
      vec3 dir = outL * cos( rise ) + up * sin( rise );
      float width = len * ( 0.22 + h * 0.1 ) * ( t < 0.01 ? 0.18 : t < 0.9 ? 1.0 : 0.0 );
      ringPosition = at + dir * ( len * t ) - up * ( 0.35 * len * t * t ) + acrossL * across * width;
      vec3 along = normalize( dir - up * ( 0.7 * t ) );
      ringNormal = normalize( cross( along, acrossL ) + acrossL * across * 0.32 );
      shadeT = 0.35 + 0.65 * t;
    }
    ringPosition.y += dot( ringPosition.xz - base, slope );
    ringWind = 0.5;
  } else {
    // A blade (grass) or a fleshy finger (sour fig),
    // rising from the clump's root and arching out under its own weight.
    // Bury the base a few millimetres so the downhill edge cannot hover.
    root.y += dot( root.xz - base, slope ) - 0.007;
    float height = kind < 0.5 ? 0.08 + h * 0.15 : kind < 1.5 ? 0.09 + h * 0.1 : 0.06 + h * 0.05;
    height *= size * blade2.x;
    // Sour-fig leaves: fleshy fingers splayed from a creeping stem, curving
    // up at the tip.
    float bend = kind < 0.5 ? lean * 1.12 : kind < 1.5 ? 0.2 + lean * 0.4 : 0.55 + lean * 0.3;
    float width = kind < 0.5 ? 0.005 + h * 0.004 : kind < 1.5 ? 0.009 + h * 0.009 : 0.011 + h * 0.004;
    width *= kind < 0.5 ? 1.0 - t * 0.65 : 0.38 + 2.5 * t * (1.0 - t);
    float twist = ( h - 0.5 ) * 1.6 * t;
    vec3 across3 = side * cos( twist ) + out1 * sin( twist );
    ringPosition = root + out1 * ( bend * height * t * t ) + up * ( height * ( t - bend * 0.55 * t * t ) )
      + across3 * across * width;
    vec3 along = normalize( out1 * ( 2.0 * bend * t ) + up * ( 1.0 - bend * 1.1 * t ) );
    // The winding follows the blade, then crosses it. Slightly roll
    // the normals around the long axis to catch light along each edge.
    ringNormal = normalize( cross( along, across3 ) + across3 * across * 0.32 );
    ringWind = kind < 0.5 ? 1.0 : kind < 1.5 ? 0.5 : 0.25;
  }
  // Leaves on the ground are lit as the ground is, not darkened as the
  // root of a tuft.
  anchorHeight = kind > 2.5 ? ringA.y - 0.1 : ringA.y;
  canopyShade = ringB.w;
  // Colour along the organ: dark at the root, a dry straw tip on some grass
  // blades, figs reddening at the tips, leaves mottled.
  float k = 0.42 + 0.58 * smoothstep( 0.0, 0.6, shadeT < 0.0 ? t : shadeT );
  vec3 tint = ringTint.rgb * k * mix( vec3( 1.0 ), vec3( 0.85, 0.78, 0.6 ), stemTint );
  if ( kind < 0.5 ) tint = mix( tint, vec3( 0.36, 0.3, 0.17 ) * k, step( 0.62, h ) * smoothstep( 0.45, 1.0, t ) * 0.8 );
  else if ( kind > 1.5 && kind < 2.5 ) tint = mix( tint, vec3( 0.2, 0.06, 0.04 ), smoothstep( 0.6, 1.0, t ) * 0.5 );
  else if ( kind > 2.5 ) tint *= 0.8 + 0.4 * h;
  vColor.rgb = tint;
}
`;

// A clump: `blades` organs, each 5 vertices (two pairs and a tip, three
// triangles), round a common root.
export function clumpGeometry(blades = 3) {
  const bladeData = [];
  const blade2 = [];
  const indices = [];
  const golden = 2.39996;
  for (let b = 0; b < blades; b++) {
    const az = b * golden + 0.4 * Math.sin(b * 7.1);
    const lean = 0.12 + ((b * 0.618) % 1) * 0.5;
    const len = 0.75 + ((b * 0.382 + 0.2) % 1) * 0.5;
    const rootR = 0.008 + ((b * 0.77) % 1) * 0.02;
    const first = bladeData.length / 4;
    for (const [t, across] of [[0, -1], [0, 1], [0.55, -1], [0.55, 1], [1, 0]]) {
      bladeData.push(t, across, az, lean);
      blade2.push(len, rootR);
    }
    indices.push(first, first + 2, first + 1, first + 1, first + 2, first + 3, first + 2, first + 4, first + 3);
  }
  const geometry = new THREE.InstancedBufferGeometry();
  const count = bladeData.length / 4;
  // Positions are grown in the shader; this only sizes the buffers.
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(new Float32Array(count * 3).fill(1), 3));
  geometry.setAttribute("blade", new THREE.Float32BufferAttribute(bladeData, 4));
  geometry.setAttribute("blade2", new THREE.Float32BufferAttribute(blade2, 2));
  geometry.setIndex(indices);
  return geometry;
}

// One clump of `kind` grown on the CPU exactly as RING_VERTEX_GLSL grows it
// (flat ground, full cover, no wind): for the plant contact sheet
// (scripts/flora-sheet.mjs) and the census's stem rule
// (tests/qa-parts.test.js). Keep the two in step.
export function clumpForm(kind, { blades = NEAR_GROUND.desktopBlades, size = 1, seed = 0.37, yaw = 0, tint = [1, 1, 1] } = {}) {
  const source = clumpGeometry(blades);
  const bl = source.attributes.blade, b2 = source.attributes.blade2;
  const fract = (x) => x - Math.floor(x);
  const bladeHash = (n) => fract(Math.sin(n) * 43758.5453);
  const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const positions = [], colours = [];
  for (let v = 0; v < bl.count; v++) {
    let t = bl.getX(v);
    const across = bl.getY(v), az = bl.getZ(v) + yaw, lean = bl.getW(v);
    const h = bladeHash(seed * 91.7 + bl.getZ(v) * 3.1);
    const out1 = [Math.cos(az), 0, Math.sin(az)];
    const side = [-out1[2], 0, out1[0]];
    const root = [out1[0] * b2.getY(v) * size, 0, out1[2] * b2.getY(v) * size];
    let p;
    let shadeT = t, stemTint = 0;
    if (kind > 0.5 && kind < 1.5) {
      const organ = Math.floor(bl.getZ(v) / 2.39996 + 0.5);
      const hs = bladeHash(seed * 91.7);
      const stemAz = yaw + hs * 6.2832;
      const out0 = [Math.cos(stemAz), 0, Math.sin(stemAz)], side0 = [-out0[2], 0, out0[0]];
      const stemH = (0.08 + hs * 0.07) * size, stemBend = 0.15 + hs * 0.25;
      const foot = [0, -0.007, 0];
      const node1 = [0, 1, 2].map((k) => foot[k] + out0[k] * stemBend * stemH * 0.3025 + (k === 1 ? stemH * (0.55 - stemBend * 0.166375) : 0));
      const node2 = [0, 1, 2].map((k) => foot[k] + out0[k] * stemBend * stemH + (k === 1 ? stemH * (1 - stemBend * 0.55) : 0));
      if (organ < 0.5) {
        const mid = t < 0.3 ? foot : t < 0.8 ? node1 : node2;
        p = [0, 1, 2].map((k) => mid[k] + side0[k] * across * 0.0016 * size * (1 - 0.6 * t));
        shadeT = t * 0.6;
        stemTint = 1;
      } else {
        const s = 0.92 - 0.2 * (organ - 1);
        const at = s < 0.55 ? [0, 1, 2].map((k) => foot[k] + (node1[k] - foot[k]) * s / 0.55) : [0, 1, 2].map((k) => node1[k] + (node2[k] - node1[k]) * (s - 0.55) / 0.45);
        const turn = organ % 2 > 0.5 ? 1 : -1;
        const leafAz = stemAz + turn * (1.5708 + (h - 0.5) * 0.7) + organ * 0.35;
        const outL = [Math.cos(leafAz), 0, Math.sin(leafAz)], acrossL = [-outL[2], 0, outL[0]];
        const len = (0.05 + h * 0.03) * size * (1.15 - 0.45 * s);
        const rise = 0.35 + h * 0.35;
        const dir = [outL[0] * Math.cos(rise), Math.sin(rise), outL[2] * Math.cos(rise)];
        const width = len * (0.22 + h * 0.1) * (t < 0.01 ? 0.18 : t < 0.9 ? 1 : 0);
        p = [0, 1, 2].map((k) => at[k] + dir[k] * len * t - (k === 1 ? 0.35 * len * t * t : 0) + acrossL[k] * across * width);
        shadeT = 0.35 + 0.65 * t;
      }
    } else if (kind > 2.5) {
      const len = (0.035 + h * 0.045) * size * b2.getX(v);
      const lt = t < 0.01 ? 0.08 : t;
      const width = len * (0.3 + h * 0.16) * (t < 0.01 ? 0.25 : t < 0.9 ? 1 : 0);
      t = lt;
      const axis = [Math.cos(az * 1.7 + h * 6), 0, Math.sin(az * 1.7 + h * 6)];
      const a3 = [-axis[2], 0, axis[0]];
      const c = [root[0] + out1[0] * (0.02 + h * 0.05) * size, 0, root[2] + out1[2] * (0.02 + h * 0.05) * size];
      p = [0, 1, 2].map((k) => c[k] + axis[k] * (t - 0.5) * len + a3[k] * across * width);
      p[1] += 0.003 + across * across * width * 0.35 + t * t * len * 0.12;
    } else {
      root[1] -= 0.007;
      let height = kind < 0.5 ? 0.08 + h * 0.15 : kind < 1.5 ? 0.09 + h * 0.1 : 0.06 + h * 0.05;
      height *= size * b2.getX(v);
      const bend = kind < 0.5 ? lean * 1.12 : kind < 1.5 ? 0.2 + lean * 0.4 : 0.55 + lean * 0.3;
      let width = kind < 0.5 ? 0.005 + h * 0.004 : kind < 1.5 ? 0.009 + h * 0.009 : 0.011 + h * 0.004;
      width *= kind < 0.5 ? 1 - t * 0.65 : 0.38 + 2.5 * t * (1 - t);
      const twist = (h - 0.5) * 1.6 * t;
      const a3 = [0, 1, 2].map((k) => side[k] * Math.cos(twist) + out1[k] * Math.sin(twist));
      p = [0, 1, 2].map((k) => root[k] + out1[k] * (bend * height * t * t) + (k === 1 ? height * (t - bend * 0.55 * t * t) : 0) + a3[k] * across * width);
    }
    positions.push(...p);
    const k = 0.42 + 0.58 * smooth(0, 0.6, kind > 2.5 ? t : shadeT);
    const brown = [1 - 0.15 * stemTint, 1 - 0.22 * stemTint, 1 - 0.4 * stemTint];
    colours.push(tint[0] * k * brown[0], tint[1] * k * brown[1], tint[2] * k * brown[2]);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
  geometry.setIndex(Array.from(source.index.array));
  geometry.computeVertexNormals();
  source.dispose();
  return geometry;
}

// `patch(material)` applies forest.js's foliage shading; `field` is the
// ground's baked masks (forest.js addGround). Returns `setCat`, which the
// forest calls each frame; the windows follow the camera at draw time.
export function createNearGround(scene, field, patch, { light = false } = {}) {
  const makeMaterial = () => {
    const material = new THREE.MeshStandardMaterial({ name: "near-ground", color: 0xffffff, roughness: 0.7, vertexColors: true, side: THREE.DoubleSide });
    patch(material);
    const baseCompile = material.onBeforeCompile;
    const baseKey = material.customProgramCacheKey();
    material.customProgramCacheKey = () => `${baseKey}-near-ground-dither`;
    material.onBeforeCompile = (shader) => {
      baseCompile(shader);
      shader.vertexShader = shader.vertexShader
        .replace("attribute float anchorHeight;", "float anchorHeight;")
        .replace("attribute float canopyShade;", "float canopyShade;")
        .replace("attribute vec3 bendNormal;", "const vec3 bendNormal = vec3( 0.0, 1.0, 0.0 );")
        .replace("void main() {", `${RING_VERTEX_GLSL}\nvoid main() {`)
        .replace("#include <color_vertex>", "#include <color_vertex>\n  ringSetup();")
        .replace("#include <beginnormal_vertex>", "vec3 objectNormal = ringNormal;")
        .replace("#include <begin_vertex>", "vec3 transformed = ringPosition;")
        .replace("mvPosition.xyz += windOffset( mvPosition.xyz );", "mvPosition.xyz += windOffset( mvPosition.xyz ) * ringWind;");
      shader.fragmentShader = `varying float vRingCover;\n${LOD_BAYER_GLSL}\n` + shader.fragmentShader.replace(
        "#include <clipping_planes_fragment>",
        "#include <clipping_planes_fragment>\nif ( vRingCover < 1.0 && lodBayer( gl_FragCoord.xy ) >= vRingCover ) discard;",
      );
      shader.uniforms.ringInner = material.userData.ringInner;
      shader.uniforms.ringOuter = material.userData.ringOuter;
      shader.uniforms.ringEye = material.userData.ringEye;
    };
    return material;
  };
  const eye = { value: new THREE.Vector3() };
  const centres = [{ value: new THREE.Vector3() }, { value: new THREE.Vector3() }];
  const specs = light ? NEAR_GROUND.light : NEAR_GROUND.desktop;
  const windows = specs.map((spec, layer) => {
    const n = Math.ceil((2 * spec.radius) / spec.cell);
    // Half a cell for snapping and 21 cm for the maximum pull toward
    // a tussock. A cell entering/leaving the square must have zero cover.
    centres[layer].value.z = (n - 1) * spec.cell * 0.5 - 0.21;
    // Every cell of the window, by slot (CPU only).
    return { spec, layer, n, a: new Float32Array(n * n * 4), b: new Float32Array(n * n * 4).fill(-1), tint: new Uint16Array(n * n * 4), ox: null, oz: null, cx: 0, cz: 0 };
  });
  // Both windows draw as one mesh, with only the clumps that grow packed
  // in: open sand and rock cost nothing, and triangles follow the cover.
  const total = windows.reduce((sum, w) => sum + w.n * w.n, 0);
  const geometry = clumpGeometry(light ? NEAR_GROUND.lightBlades : NEAR_GROUND.desktopBlades);
  const attrA = new THREE.InstancedBufferAttribute(new Float32Array(total * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const attrB = new THREE.InstancedBufferAttribute(new Float32Array(total * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const attrT = new THREE.InstancedBufferAttribute(new Uint16Array(total * 4), 4, true).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("ringA", attrA);
  geometry.setAttribute("ringB", attrB);
  geometry.setAttribute("ringTint", attrT);
  // Nothing to draw until the first frame has shown where the camera is.
  // Zero instances issue no draw, and keep onBeforeRender (which learns
  // the camera) running.
  geometry.instanceCount = 0;
  const material = makeMaterial();
  Object.assign(material.userData, { ringInner: centres[0], ringOuter: centres[1], ringEye: eye });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  scene.add(mesh);
  const scratch = {};
  const slopeByte = (v) => Math.max(0, Math.min(255, Math.round(v * 64) + 128));
  const fill = (w, ix, iz) => {
    const slot = (((iz % w.n) + w.n) % w.n) * w.n + (((ix % w.n) + w.n) % w.n);
    const c = nearCell(field, ix, iz, w.spec.cell, w.layer, scratch);
    w.a[slot * 4] = c.x;
    w.a[slot * 4 + 1] = c.y ?? 0;
    w.a[slot * 4 + 2] = c.z;
    w.a[slot * 4 + 3] = c.yaw ?? 0;
    w.b[slot * 4] = c.kind;
    w.b[slot * 4 + 1] = c.size ?? 0;
    w.b[slot * 4 + 2] = c.seed ?? 0;
    w.b[slot * 4 + 3] = c.shade ?? 0;
    if (c.kind >= 0) {
      const i = slot * 4;
      w.tint[i] = Math.min(65535, c.colour.r * 65535);
      w.tint[i + 1] = Math.min(65535, c.colour.g * 65535);
      w.tint[i + 2] = Math.min(65535, c.colour.b * 65535);
      w.tint[i + 3] = slopeByte(c.slopeX) + 256 * slopeByte(c.slopeZ);
    }
  };
  const place = (w, cx, cz) => {
    const ox = Math.round(cx / w.spec.cell - w.n * 0.5);
    const oz = Math.round(cz / w.spec.cell - w.n * 0.5);
    if (ox === w.ox && oz === w.oz) return false;
    if (w.ox === null || Math.abs(ox - w.ox) >= w.n || Math.abs(oz - w.oz) >= w.n) {
      for (let iz = oz; iz < oz + w.n; iz++) for (let ix = ox; ix < ox + w.n; ix++) fill(w, ix, iz);
    } else {
      // Only cells that entered the window: new rows, then new columns.
      for (let iz = oz; iz < oz + w.n; iz++) {
        const newRow = iz < w.oz || iz >= w.oz + w.n;
        for (let ix = ox; ix < ox + w.n; ix++)
          if (newRow || ix < w.ox || ix >= w.ox + w.n) fill(w, ix, iz);
      }
    }
    w.ox = ox;
    w.oz = oz;
    return true;
  };
  // Pack the live clumps inside each window's disc (plus a cell of slack:
  // the disc's centre moves between repacks).
  const pack = () => {
    const pa = attrA.array, pb = attrB.array, pt = attrT.array;
    let live = 0;
    for (const w of windows) {
      const reach = (w.spec.radius + w.spec.cell * 1.5) ** 2;
      for (let slot = 0; slot < w.n * w.n; slot++) {
        if (w.b[slot * 4] < 0) continue;
        const dx = w.a[slot * 4] - w.cx, dz = w.a[slot * 4 + 2] - w.cz;
        if (dx * dx + dz * dz > reach) continue;
        for (let k = 0; k < 4; k++) {
          pa[live * 4 + k] = w.a[slot * 4 + k];
          pb[live * 4 + k] = w.b[slot * 4 + k];
          pt[live * 4 + k] = w.tint[slot * 4 + k];
        }
        pb[live * 4] += w.layer * 8;
        live++;
      }
    }
    for (const attr of [attrA, attrB, attrT]) {
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, live * attr.itemSize);
      attr.needsUpdate = true;
    }
    geometry.instanceCount = live;
  };
  let cat = [0, 0];
  const forward = new THREE.Vector2();
  const update = (position) => {
    // Coast metres: the land group mirrors z.
    const ex = position.x, ez = -position.z;
    eye.value.set(ex, position.y, ez);
    forward.set(cat[0] - ex, cat[1] - ez);
    if (forward.lengthSq() < 1e-4) forward.set(0, 1);
    forward.normalize();
    let moved = false;
    for (const w of windows) {
      const cx = cat[0] + forward.x * w.spec.ahead;
      const cz = cat[1] + forward.y * w.spec.ahead;
      if (place(w, cx, cz)) {
        moved = true;
        w.cx = cx;
        w.cz = cz;
      }
      centres[w.layer].value.x = cx;
      centres[w.layer].value.y = cz;
    }
    if (moved) pack();
  };
  // The forest supplies the live lens before drawing. Independent viewers
  // that only call setCat(x,z) can fall back to the last drawn lens.
  const lastCamera = { position: new THREE.Vector3(), seen: false };
  const remember = (renderer, s, camera) => {
    lastCamera.position.copy(camera.position);
    lastCamera.seen = true;
  };
  mesh.onBeforeRender = remember;
  return {
    windows,
    mesh,
    setCat(x, z, position = null) {
      cat[0] = x;
      cat[1] = z;
      if (position) update(position);
      else if (lastCamera.seen) update(lastCamera.position);
    },
  };
}
