import { createSpray, SPLASH } from "./cat-ground.js";
import { shoreAlong } from "./sea-surface.js";
import { ISLAND, shoreDistance } from "./terrain.js";

// The swash, shared by the beach (forest.js ground) and the rock surf here:
// GLSL twin of set_envelope, breaker_warp and swash in ocean.wgsl, driven by
// the same swell uniform (src/swell.js) and clock. Keep them in step.
// swash() returns (film, foam density, wetness of the sand, film depth).
export const SWASH_GLSL = /* glsl */ `
uniform vec4 swell;
uniform float nightGlow;
float shoreAlong( vec2 p ) {
  vec2 d = p - vec2( 58.0, 70.0 );
  return atan( d.y, d.x ) * 62.0;
}
float swashEnvelope( float along, float time ) {
  return 0.72 + 0.19 * sin( along * 0.032258 - time * 0.061 + 1.3 ) + 0.1 * sin( along * 0.016129 + time * 0.023 ) + 0.12 * sin( along * 0.112903 - time * 0.13 + 2.4 );
}
float breakerTheta( float psi, float beta, float q ) {
  float psi1 = psi - beta * cos( psi );
  float theta = psi1 + q * sin( psi1 );
  return psi1 + q * sin( theta );
}
// The breaking train's phase at the waterline, unwrapped: it falls by 2π per wave.
float swashPhase( float along, float time ) {
  return breakerTheta( along * swell.x - swell.y * time + swell.z, 0.65, 0.75 );
}
vec4 swash( float along, float inland, float time, float pixel ) {
  float s = fract( -swashPhase( along, time ) / 6.283185 );
  float cusps = 1.0 + 0.2 * cos( along * 0.693548 + 0.9 * sin( along * 0.048387 ) );
  float reach = ( 1.2 + swell.w * 6.0 ) * swashEnvelope( along, time ) * cusps;
  float u = s / 0.82;
  float rise = pow( min( u, 1.0 ), 0.65 );
  float front = u < 1.0 ? -0.6 + ( reach + 0.6 ) * sin( 3.141593 * rise ) : -0.6;
  // The film's edge, widened by the pixel so it never steps.
  float film = 1.0 - smoothstep( front - 0.1 - pixel, front + 0.02 + pixel, inland );
  float edge = smoothstep( front - 0.5, front - 0.02, inland ) * film;
  float backwash = smoothstep( 0.4, 0.6, rise );
  float foam = film * mix( max( edge * 0.95, 0.6 - 0.25 * rise ), 0.5 * ( 1.0 - min( u, 1.0 ) ) + edge * 0.25, backwash );
  float markDistance = ( inland - reach ) / 0.09;
  float mark = exp( -markDistance * markDistance ) * backwash * max( 1.0 - u, 0.0 ) * 0.7;
  foam = max( foam, mark );
  float y = clamp( ( inland + 0.6 ) / ( reach + 0.6 ), 0.0, 1.0 );
  float exposed = pow( 1.0 - asin( y ) / 3.141593, 1.0 / 0.65 );
  float period = 6.283185 / max( swell.y, 0.001 );
  // Last retreat includes the preceding bore, so moisture survives phase wrap.
  float age = max( u - exposed + ( u < exposed ? 1.0 / 0.82 : 0.0 ), 0.0 ) * 0.82 * period;
  float wet = max( film, exp( -age / 24.0 ) * ( 1.0 - smoothstep( reach - 0.12, reach + 0.12, inland ) ) );
  return vec4( film, foam, wet, max( front - inland, 0.0 ) );
}
vec2 swashHash( vec2 p ) {
  vec3 q = fract( p.xyx * vec3( 0.1031, 0.1030, 0.0973 ) );
  q += dot( q, q.yzx + 33.33 );
  return fract( ( q.xx + q.yz ) * q.zy );
}
float swashValue( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  vec2 u = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( swashHash( i ).x, swashHash( i + vec2( 1.0, 0.0 ) ).x, u.x ),
    mix( swashHash( i + vec2( 0.0, 1.0 ) ).x, swashHash( i + vec2( 1.0, 1.0 ) ).x, u.x ), u.y );
}
// The bore's leading edge: a roll of froth a hand's width deep riding the
// front of the film, its back edge torn into scallops. sw is swash();
// coverage in 0–1, averaged once the roll is finer than the pixel.
// Keep in step with swash_line in ocean.wgsl.
float swashLine( float along, float inland, vec4 sw, float time, float pixel ) {
  if ( sw.x < 0.01 || sw.w > 0.3 ) return 0.0;
  float width = 0.04 + 0.1 * sw.y;
  float fine = mix( swashValue( vec2( along * 37.0, inland * 9.0 - time * 0.8 ) + 3.0 ), 0.5, smoothstep( 0.01, 0.03, pixel ) );
  float scallop = swashValue( vec2( along * 3.1, inland * 1.3 - time * 0.4 ) ) * 0.5
    + swashValue( vec2( along * 11.0, inland * 5.0 ) + 7.0 ) * 0.3 + fine * 0.2;
  float soft = max( pixel * 1.2, 0.006 );
  float back = width * ( 0.35 + 1.1 * scallop );
  float body = 1.0 - smoothstep( back - soft, back + soft, sw.w );
  float clots = mix( 0.72 + 0.28 * fine, 1.0, 1.0 - smoothstep( 0.0, 0.02 + pixel, sw.w ) );
  return sw.x * body * clots * smoothstep( 0.1, 0.4, sw.y + 0.2 );
}
// Foam as in foam_cover (ocean.wgsl): Plateau walls between warped bubble
// seeds, fat and closing into a raft where the foam is fresh, beaded threads
// where it has aged; translucent where thin. Keep the two in step.
float swashLace( vec2 q, float local, float cellsPerPixel, float fray, float tear ) {
  float bead = smoothstep( 0.15, 0.75, fray );
  float width = mix( 0.025, 0.4, local * local * local ) * ( 0.15 + 1.2 * bead );
  float closed = smoothstep( 0.6, 1.0, local );
  float mean = mix( min( width * ( 2.3 - 1.4 * width ), 1.0 ), 1.0, closed * 0.9 );
  if ( cellsPerPixel > 0.6 ) return mean;
  vec2 base = floor( q );
  float nearest = 8.0;
  float second = 8.0;
  float seed = 0.0;
  for ( int j = -1; j <= 1; j++ ) for ( int i = -1; i <= 1; i++ ) {
    vec2 cell = base + vec2( float( i ), float( j ) );
    vec2 h = swashHash( cell );
    vec2 d = cell + 0.2 + h * 0.6 - q;
    float r = dot( d, d );
    second = min( second, max( r, nearest ) );
    if ( r < nearest ) { nearest = r; seed = h.x; }
  }
  float gap = sqrt( second ) - sqrt( nearest ) + ( tear - 0.5 ) * 0.28 + ( fray - 0.5 ) * 0.05;
  float cellWidth = width * ( 0.6 + 0.8 * fract( seed * 13.7 ) ) + clamp( ( closed - seed ) * 3.0, 0.0, 1.0 ) * 1.2;
  float soft = 0.03 + cellsPerPixel * 1.1;
  float wall = ( 1.0 - smoothstep( cellWidth - soft, cellWidth + soft, gap ) ) * min( 1.0, ( cellWidth + 0.006 ) / soft );
  return mix( wall, mean, smoothstep( 0.25, 0.6, cellsPerPixel ) );
}
float swashFoam( vec2 qIn, float density, float time, float pixelIn ) {
  // Nothing to lace (the clumps multiply density): skip every lookup.
  if ( density < 0.007 ) return 0.0;
  vec2 q = qIn * 1.6 + vec2( time * 0.01, -time * 0.03 );
  float pixel = pixelIn * 1.6;
  vec2 w = q + ( vec2( swashValue( q * 0.25 + 3.1 ), swashValue( q * 0.25 + 17.7 ) ) - 0.5 ) * 2.4;
  float clump = swashValue( w * 0.5 + vec2( time * 0.02, 0.0 ) ) * 0.6 + swashValue( w * 1.7 + 5.0 ) * 0.4;
  float fray = 0.5;
  float tear = 0.5;
  if ( pixel * 6.1 < 0.8 ) {
    fray = mix( swashValue( w * 6.1 + 2.2 ), 0.5, smoothstep( 0.3, 0.8, pixel * 6.1 ) );
    if ( pixel * 19.0 < 0.8 ) tear = mix( swashValue( w * 19.0 + 4.4 ), 0.5, smoothstep( 0.3, 0.8, pixel * 19.0 ) );
  }
  float local = clamp( density * ( 0.08 + 2.0 * clump * clump ) * ( 0.7 + 0.6 * fray ), 0.0, 1.0 );
  if ( local < 0.02 ) return 0.0;
  vec2 bend = pixel * 2.6 < 0.8 ? vec2( swashValue( w * 2.3 + 1.3 ), swashValue( w * 2.3 + 8.9 ) ) - 0.5 : vec2( 0.0 );
  float lace = swashLace( w * 2.6 + bend * 1.1, local, pixel * 2.6, fray, tear );
  float opacity = mix( 0.45, 0.93, smoothstep( 0.3, 0.95, local ) ) * ( 0.62 + 0.38 * tear );
  return lace * opacity * smoothstep( 0.02, 0.12, local );
}
// Little bubbles, a few millimetres to a few centimetres: bright rims round
// clear centres with a pinpoint highlight, each living a few seconds before
// it pops and another rises. Sizes are heavy-tailed (many tiny, a few big),
// each sits anywhere in its cell and may cross into the next (the two
// nearest cells on each axis are searched), and they gather where the foam
// clumps. Two layers, each turned and at a non-integer scale, so no
// lattice shows. They average away once smaller than a pixel. Returns
// (coverage, highlight).
vec2 swashBubbles( vec2 p, float time, float pixel, float gate ) {
  vec2 result = vec2( 0.0 );
  // No froth, no bubbles: skip the search on sand the swash has left.
  if ( gate <= 0.0 ) return result;
  float scale = 34.0;
  mat2 turn = mat2( 0.8, 0.6, -0.6, 0.8 );
  for ( int layer = 0; layer < 2; layer++ ) {
    // Even this layer's largest bubbles are below a pixel: so are the rest.
    if ( pixel * scale > 1.0 ) break;
    float fl = float( layer );
    float clump = swashValue( p * ( 2.3 + fl ) + fl * 5.1 );
    float share = gate * ( 0.04 + 0.5 * clump * clump * clump );
    vec2 q = turn * p * scale + fl * 17.0;
    vec2 base = floor( q - 0.5 );
    for ( int j = 0; j < 2; j++ ) for ( int i = 0; i < 2; i++ ) {
      vec2 cell = base + vec2( float( i ), float( j ) );
      vec2 h = swashHash( cell + fl * 31.0 );
      vec2 k = swashHash( cell * 1.7 + 11.0 + fl );
      float life = fract( h.y * 7.0 + time * ( 0.12 + 0.3 * h.x ) );
      if ( k.x > share || life > 0.75 ) continue;
      float r = ( 0.08 + 0.42 * pow( k.y, 4.0 ) ) * ( 1.0 - 0.3 * life );
      float footprint = pixel * scale / ( 2.0 * r );
      if ( footprint > 0.8 ) continue;
      vec2 d = q - ( cell + 0.5 + ( h - 0.5 ) * 0.9 );
      float dist = length( d );
      float hollow = smoothstep( 0.28, 0.45, r );
      float rim = smoothstep( r * 0.6 * hollow, r * 0.9 * hollow + 0.001, dist ) * ( 1.0 - smoothstep( r, r * 1.12, dist ) );
      float glint = 1.0 - smoothstep( 0.0, r * 0.22, length( d + r * vec2( 0.35, -0.35 ) ) );
      float resolved = 1.0 - smoothstep( 0.35, 0.8, footprint );
      result += vec2( rim * mix( 0.6, 0.85, hollow ), glint ) * resolved;
    }
    scale *= 1.93;
    turn = turn * mat2( 0.28, 0.96, -0.96, 0.28 );
  }
  return min( result, vec2( 1.0 ) );
}
`;

// Spray where the sea meets a boulder: each rock that straddles the
// waterline takes every broken swell on its seaward face and throws it up in
// a burst of torn sheets, drops and mist that climbs the face, spills over
// the top and rains back into the sea. The size of each hit varies from wave
// to wave, and grows with the set, the rock and how far out it stands (a
// rock high on the beach only sees the swash). Between swells the wind chop
// slaps it. The water pass draws the rest (ocean.wgsl, rocks.wgsl): the
// rings, the foam collar and the calm lee. Timed on the swash clock (swash
// above, ocean.wgsl), so the spray flies as the collar surges. Coast metres,
// in the land group; lit by the shared foamLight.
export function createSurf(group, rocks, shared, { light = false } = {}) {
  const sections = [];
  for (const rock of rocks) {
    const cy = rock.position.y;
    const sy = rock.scale.y;
    if (cy + sy * 0.75 < 0.05 || cy - sy * 0.75 > 0.02) continue;
    const t = Math.min(0.95, Math.abs(cy) / sy);
    const radius = ((rock.scale.x + rock.scale.z) / 2) * 0.86 * Math.sqrt(1 - t * t);
    if (radius < 0.12) continue;
    const dx = rock.position.x - ISLAND.x;
    const dz = rock.position.z - ISLAND.z;
    const d = Math.hypot(dx, dz) || 1;
    sections.push({
      x: rock.position.x,
      z: rock.position.z,
      r: radius,
      top: Math.max(0.1, cy + sy),
      seaward: [dx / d, dz / d],
      along: shoreAlong(rock.position.x, rock.position.z),
      inland: shoreDistance(rock.position.x, rock.position.z),
      phase: Math.random() * 6.28,
      wave: null,
      slap: Math.random() * 3,
    });
  }
  if (!sections.length) return { update() {}, dispose() {} };
  const spray = createSpray(group, { grains: light ? 3072 : 8192, maxPixels: light ? 48 : 96 });
  const gain = light ? 0.6 : 1;
  const swell = shared.swell.value;
  let last = null;
  const hash = (a, b) => fract(Math.sin(a * 12.9898 + b * 78.233) * 43758.5453);

  // One wave's hit: strength 0…1 of a big one.
  // lod: 1 up close; further off, fewer and bigger particles cover the
  // same spray.
  const hit = (time, rock, strength, level, lod) => {
    const g = gain * SPLASH.gain * (0.35 + rock.r) * strength * lod;
    const grow = 1 / Math.sqrt(lod);
    const [sx, sz] = rock.seaward;
    const face = Math.atan2(sz, sx);
    const floor = level - 0.02;
    // Water the face stops dead shoots up it and over the top, faster the
    // bigger the wave; round the flanks it wraps past, low and wide; and
    // mist hangs over the rock as the rest falls. [count, sizes, upward and
    // outward speeds, arc round the face, launch spread]
    for (const [n, size, up, out, arc, flank, delay] of [
      [250, [0.06, 0.2], [2 + 2.6 * strength, 3.2 + 3.4 * strength], [0.3, 0.8 + 0.8 * strength], 1.0, false, 0.25],
      [500, [0.006, 0.02], [1.8 + 2.4 * strength, 3.4 + 4 * strength], [0.3, 1.2 + 1.2 * strength], 1.0, false, 0.3],
      [120, [0.05, 0.15], [0.7, 1.4 + 1.6 * strength], [0.5, 1.4 + 0.9 * strength], 0.7, true, 0.35],
      [250, [0.006, 0.018], [0.7, 1.6 + 1.8 * strength], [0.5, 1.6 + 1.1 * strength], 0.7, true, 0.35],
      [30, [0.25, 0.5], [1.2, 2.4 + 2.4 * strength], [0.1, 0.5], 1.0, false, 0.4],
    ]) {
      const count = Math.round(n * g);
      // A breaker hits the nose first. Adjacent drops launch in sheets
      // from a shared patch, peeling around the sides a moment later.
      // Batch the fine spray instead of allocating a burst per particle.
      const packets = Math.min(count, Math.ceil(10 + 16 * rock.r * lod));
      for (let k = 0; k < packets; k++) {
        const u = 2 * (k + Math.random()) / packets - 1;
        const angle = flank ? Math.sign(u) * (1.12 + Math.abs(u) * arc) : u * arc;
        const a = face + angle;
        const nx = Math.cos(a), nz = Math.sin(a);
        const deflect = flank ? 0.85 : 0.42;
        const crest = 1 - 0.42 * u * u;
        const arrival = Math.min(0.32, rock.r * (1 - Math.cos(angle)) / 3.2);
        const spill = rock.top - level < up[1] * up[1] * 0.036;
        const inward = spill ? 0.92 : 0.25;
        spray.burst(time + arrival, {
          x: rock.x + nx * rock.r, y: level, z: rock.z + nz * rock.r,
          n: Math.floor((k + 1) * count / packets) - Math.floor(k * count / packets),
          dir: [nx * deflect - sx * inward, nz * deflect - sz * inward],
          spread: flank ? 0.34 : 0.55,
          speed: out, up: [up[0] * crest, up[1] * crest],
          size: [size[0] * grow, size[1] * grow],
          radius: Math.min(0.12, 0.02 + rock.r / packets),
          floor, delay: delay * 0.52,
        });
      }
    }
  };
  // The chop slapping the face: a small throw at one point.
  const slap = (time, rock, strength, level, lod) => {
    const [sx, sz] = rock.seaward;
    const a = Math.atan2(sz, sx) + (Math.random() * 2 - 1) * 1.4;
    const at = { x: rock.x + Math.cos(a) * rock.r, y: level, z: rock.z + Math.sin(a) * rock.r, dir: [Math.cos(a), Math.sin(a)], radius: 0.08, floor: level - 0.02 };
    const g = gain * SPLASH.gain * strength * (0.5 + rock.r) * lod;
    spray.burst(time, { ...at, n: 45 * g, spread: 0.9, speed: [0.1, 0.6], up: [0.6, 1.4 + strength], size: [0.006, 0.018], delay: 0.08 });
    spray.burst(time, { ...at, n: 12 * g, spread: 0.7, speed: [0.05, 0.4], up: [0.5, 1 + strength * 0.8], size: [0.03, 0.08], delay: 0.08 });
  };

  return {
    // `?perf` QA: the rocks that throw spray, and their last hit.
    sections,
    // eye: the camera (coast metres). water(x, z) → { level }.
    update(time, eye, pixelScale, water) {
      const dt = last === null ? 0 : clamp(time - last, 0, 0.1);
      last = time;
      for (const rock of sections) {
        // Far off, the spray is too small to be worth its particles.
        const dx = rock.x - eye[0], dz = rock.z - eye[2];
        const distance2 = dx * dx + dz * dz;
        if (distance2 > 3600) { rock.wave = null; continue; }
        const far = Math.sqrt(distance2);
        const cycle = -breakerTheta(rock.along * swell.x - swell.y * time + swell.z, 0.65, 0.75) + 0.4;
        const wave = Math.floor(cycle / 6.283185);
        const fresh = dt > 0 && rock.wave !== null && wave === rock.wave + 1;
        rock.wave = wave;
        const lod = clamp(12 / far, 0.2, 1);
        // The set and the swash's reach up the beach (swash above).
        const envelope = 0.72 + 0.19 * Math.sin(rock.along * 0.032258 - time * 0.061 + 1.3) + 0.1 * Math.sin(rock.along * 0.016129 + time * 0.023) + 0.12 * Math.sin(rock.along * 0.112903 - time * 0.13 + 2.4);
        const reach = (1.2 + swell.w * 6) * envelope;
        const exposure = 1 - smooth(-1.5, reach, rock.inland - rock.r);
        if (exposure <= 0) continue;
        const sample = () => {
          const at = water(rock.x + rock.seaward[0] * (rock.r + 0.15), rock.z + rock.seaward[1] * (rock.r + 0.15)).level;
          return Number.isFinite(at) ? at : 0;
        };
        if (fresh) {
          // Some swells hit hard, most modestly.
          const size = Math.pow(hash(wave, rock.phase), 1.3);
          const strength = exposure * (0.4 + 0.6 * size) * clamp(swell.w / 0.17, 0.6, 1.4) * envelope;
          rock.hit = { time, strength };
          hit(time, rock, strength, sample(), lod);
        }
        rock.slap -= dt;
        if (rock.slap < 0 && rock.inland < rock.r) {
          rock.slap = 0.6 + Math.random() * 1.6;
          slap(time, rock, exposure * (0.35 + Math.random() * 0.6), sample(), lod);
        }
      }
      spray.update(time, shared.foamLight.value, pixelScale);
    },
    dispose() {
      spray.dispose();
    },
  };
}

function breakerTheta(psi, beta, q) {
  const psi1 = psi - beta * Math.cos(psi);
  const theta = psi1 + q * Math.sin(psi1);
  return psi1 + q * Math.sin(theta);
}

function fract(v) {
  return v - Math.floor(v);
}

function clamp(v, a, b) {
  return Math.min(b, Math.max(a, v));
}

function smooth(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
