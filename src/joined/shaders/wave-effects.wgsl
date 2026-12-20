// Actor-side water surface interactions & bow-slap spray (src/joined/wave-effects.js):
//   1. Surface quads (vs_surface / fs_surface), depth-tested against land, cat and sea:
//      - Kind 0 (cat-wade): white open-lace break round wading legs/chest on wave hit,
//        plus two trails of lacy foam streaming behind the legs during backwash (ref 18).
//      - Kind 1 (cat-swim): smooth glassy V-wake & thin concentric rings with NO foam
//        (refs 40, 41).
//      - Kind 2 (boat-hull): small wooden boat's low white bow curl peeling outward
//        into open lace along the hull (refs 37, 38) + windward beam-sea hull foam.
//      - Kind 3 (boat-surf): wake crossing breaking surf crests, synced to swell clock.
//   2. Bow-slap spray (vs_boat_spray / fs_boat_spray):
//      - Deterministic torn sheets, strings and crisp backlit drops thrown forward-
//        outward from the wooden boat's bow on each "boat-slap" wave hit (refs 38, 39).
//
// Drawn inside the sea's existing surface pass (linear HDR, depth compare greater,
// depth write false, motion writeMask 0): zero extra render passes.

const FX_HEADER: u32 = 10u;
const FX_SURF_OFFSET: u32 = 10u;
const FX_SURF_STRIDE: u32 = 6u;
const FX_SLAP_OFFSET: u32 = 34u; // 10 + 4 * 6
const FX_SLAP_STRIDE: u32 = 3u;
const BOAT_HALF: f32 = 2.3;

@group(0) @binding(0) var<storage, read> fx: array<vec4f>;

fn fx_hash_u(a: u32) -> u32 {
  var x = a;
  x ^= x >> 16u; x *= 0x7feb352du;
  x ^= x >> 15u; x *= 0x846ca68bu;
  x ^= x >> 16u;
  return x;
}

fn fx_rnd(base: u32, salt: u32) -> f32 {
  return f32(fx_hash_u(base ^ (salt * 0x9e3779b9u)) >> 8u) / 16777216.0;
}

fn fx_hash2(p: vec2f) -> f32 {
  return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453);
}

fn fx_noise(p: vec2f) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(fx_hash2(i), fx_hash2(i + vec2f(1.0, 0.0)), f.x),
    mix(fx_hash2(i + vec2f(0.0, 1.0)), fx_hash2(i + vec2f(1.0, 1.0)), f.x),
    f.y,
  );
}

// Open cellular foam lace (Plateau walls around clear water holes, ref 18).
// `fw` is world/local pixel footprint from fwidth to prevent half-pixel shimmer.
fn foam_lace(p: vec2f, density: f32, fw: f32) -> f32 {
  let warp = (vec2f(fx_noise(p * 0.55 + 3.1), fx_noise(p * 0.55 + 17.7)) - 0.5) * 1.4;
  let q = p + warp;
  let n1 = fx_noise(q * 1.85);
  let n2 = fx_noise(q * 3.9 + 7.3);
  let ridge1 = abs(n1 - 0.5);
  let ridge2 = abs(n2 - 0.5);
  let wallW = mix(0.045, 0.28, density * density);
  let aa = clamp(fw * 1.1, 0.025, 0.22);
  let w1 = 1.0 - smoothstep(wallW - aa, wallW + aa, ridge1);
  let w2 = 1.0 - smoothstep(wallW * 0.8 - aa, wallW * 0.8 + aa, ridge2);
  let net = max(w1, w2 * 0.72);
  let closed = smoothstep(0.68, 0.98, density);
  let mean = clamp(density * 0.72, 0.0, 1.0);
  let fadeAa = smoothstep(0.18, 0.55, fw);
  return mix(mix(net, 1.0, closed * 0.82), mean, fadeAa) * smoothstep(0.03, 0.14, density);
}

// Wooden boat waterline half-breadth (matches src/boat-forms.js / wake.wgsl).
fn boat_half_breadth(s: f32) -> f32 {
  if (s <= 0.0) { return 0.606 - 0.23 * s * s; }
  return 0.606 * pow(max(1.0 - s * s, 1e-5), 0.9);
}

// ============================================================================
// 1. Water-surface interactions (cat wade foam, cat swim V/rings, boat lace)
// ============================================================================

struct SurfOut {
  @builtin(position) pos: vec4f,
  @location(0) local: vec2f,                // metres in actor frame (along, across)
  @location(1) worldPos: vec3f,             // coast metres
  @location(2) @interpolate(flat) idx: u32, // surface record index
}

@vertex
fn vs_surface(@builtin(vertex_index) vid: u32, @builtin(instance_index) inst: u32) -> SurfOut {
  var o: SurfOut;
  o.pos = vec4f(0.0, 0.0, -2.0, 1.0);
  o.local = vec2f(0.0);
  o.worldPos = vec3f(0.0);
  o.idx = inst;

  let base = FX_SURF_OFFSET + inst * FX_SURF_STRIDE;
  let r0 = fx[base];      // cx, waterY, cz, heading
  let r1 = fx[base + 1u]; // halfLen, halfWidth, kind, intensity
  if (r1.w <= 0.004) { return o; }

  let corner = array<vec2f, 6>(
    vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0),
    vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
  )[vid];
  let along = corner.x * r1.x;
  let across = corner.y * r1.y;
  let fwd = vec2f(sin(r0.w), cos(r0.w));
  let side = vec2f(fwd.y, -fwd.x);
  let xz = vec2f(r0.x, r0.z) + fwd * along + side * across;
  let world = vec3f(xz.x, r0.y + 0.006, xz.y);

  let viewProj = mat4x4f(fx[0], fx[1], fx[2], fx[3]);
  var clip = viewProj * vec4f(world, 1.0);
  if (clip.w <= 0.05) { return o; }
  // Slight reverse-Z bias toward the eye so the ribbon clears the sea mesh
  // while still letting the cat's body/legs and foreground rocks occlude it.
  let bias = select(0.032, 0.018, r1.z < 1.5);
  clip.z = min(clip.z * clip.w / max(clip.w - bias, 1e-3), clip.w);

  o.pos = clip;
  o.local = vec2f(along, across);
  o.worldPos = world;
  return o;
}

@fragment
fn fs_surface(in: SurfOut) -> @location(0) vec4f {
  // Derivatives in uniform control flow BEFORE any conditional discard.
  let fwLocal = clamp(max(length(dpdx(in.local)), length(dpdy(in.local))), 0.004, 0.6);

  let base = FX_SURF_OFFSET + in.idx * FX_SURF_STRIDE;
  let r0 = fx[base];
  let r1 = fx[base + 1u];
  let r2 = fx[base + 2u];
  let r3 = fx[base + 3u];
  let r4 = fx[base + 4u];
  let r5 = fx[base + 5u];

  let time = fx[4].x;
  let night = fx[4].y;
  let foamLight = fx[6].rgb;
  let sunDir = fx[7].xyz;
  let eye = fx[8].xyz;
  let skyLight = fx[9].rgb;
  let kind = u32(r1.z + 0.5);
  let intensity = r1.w;
  let q = in.local; // (along, across) in metres

  // Soft edge fade at quad boundary so no rectangular edge ever shows.
  let boxUv = abs(q) / max(r1.xy, vec2f(0.05));
  let quadFade = (1.0 - smoothstep(0.76, 1.0, boxUv.x)) * (1.0 - smoothstep(0.76, 1.0, boxUv.y));

  var colour = foamLight;
  var alpha = 0.0;

  if (kind == 0u) {
    // ---- Cat wading: white break round legs/chest + two backwash foam trails ----
    let waveHit = r2.x;
    let backwash = r2.y;
    let flowLocal = r2.zw; // unit flow direction in cat frame (along, across)
    let flowSide = vec2f(-flowLocal.y, flowLocal.x);

    var density = 0.0;

    // 1. White foam collar breaking round the chest & body when wave front hits.
    if (waveHit > 0.02) {
      let chest = q - vec2f(0.11, 0.0);
      let dChest = length(vec2f(chest.x * 0.9, chest.y * 1.45));
      let ringR = 0.08 + (1.0 - waveHit) * 0.16;
      let collar = exp(-abs(dChest - ringR) * 14.0) * smoothstep(0.02, 0.07, dChest);
      let crestFoam = exp(-dChest * 8.0) * smoothstep(-0.08, 0.12, dot(chest, -flowLocal));
      density = max(density, (collar * 0.85 + crestFoam * 0.72) * waveHit);
    }

    // 2. Collars round each immersed leg + two trails of foam behind the legs in backwash.
    let paws = array<vec2f, 4>(r3.xy, r3.zw, r4.xy, r4.zw);
    let depths = array<f32, 4>(r5.x, r5.y, r5.z, r5.w);
    for (var j = 0u; j < 4u; j++) {
      let dep = depths[j];
      if (dep <= 0.005) { continue; }
      let wet = smoothstep(0.005, 0.045, dep);
      let dp = q - paws[j];
      let d = length(dp);
      // Small white break collar right round the leg.
      let legRing = exp(-max(d - 0.024, 0.0) * 26.0) * smoothstep(0.012, 0.028, d);
      density = max(density, legRing * wet * (0.28 + 0.62 * waveHit + 0.35 * backwash));

      // Downstream backwash foam trail (two left/right wakes behind the legs).
      if (backwash > 0.04) {
        let u = dot(dp, flowLocal);
        let v = dot(dp, flowSide);
        if (u > -0.02 && u < 0.75) {
          let trailW = 0.026 + max(u, 0.0) * 0.16;
          let core = exp(-(v * v) / (trailW * trailW))
            * smoothstep(-0.015, 0.035, u)
            * exp(-max(u, 0.0) / (0.14 + 0.32 * backwash));
          density = max(density, core * wet * backwash * 0.85);
        }
      }
    }

    let lace = foam_lace(in.worldPos.xz * 4.5 - vec2f(time * 0.15, time * 0.12), density, fwLocal * 4.5);
    alpha = lace * intensity * quadFade * mix(0.65, 0.92, density);
    colour = foamLight * (0.94 + 0.12 * lace);
  } else if (kind == 1u) {
    // ---- Cat swimming (refs 40, 41): smooth glassy V & thin rings, ZERO foam ----
    let speed = r2.x;
    let swim = r2.y;
    let stroke = r2.z;
    let vDir = normalize(eye - in.worldPos);
    let fresnel = 0.06 + 0.62 * pow(1.0 - max(vDir.y, 0.0), 4.0);
    let aa = clamp(fwLocal * 1.4, 0.006, 0.06);

    var rippleH = 0.0;
    var slope = vec2f(0.0);

    // Smooth V-wake peeling cleanly from the chest (u = +0.16 -> astern u < 0.16).
    let behind = 0.18 - q.x;
    if (behind > 0.0 && behind < 1.35) {
      let armX = 0.075 + behind * 0.42;
      let distArm = abs(abs(q.y) - armX);
      let bandW = 0.028 + behind * 0.038;
      let envV = exp(-(distArm * distArm) / (bandW * bandW))
        * smoothstep(0.0, 0.12, behind)
        * exp(-behind / (0.45 + 0.4 * speed));
      let waveV = sin(distArm * 36.0 - time * 5.0);
      let smoothKeep = 1.0 - smoothstep(0.02, 0.07, aa);
      rippleH += envV * (0.65 + 0.35 * waveV * smoothKeep) * smoothstep(0.04, 0.35, speed + 0.12);
      slope += vec2f(-0.35, sign(q.y)) * envV * waveV * smoothKeep;
    }

    // Two thin expanding concentric rings (ref 40, 41).
    let rDist = length(q - vec2f(0.04, 0.0));
    for (var k = 0u; k < 2u; k++) {
      let cyc = fract(time * 0.52 + f32(k) * 0.5 + stroke * 0.25);
      let front = 0.14 + cyc * 0.78;
      let dr = abs(rDist - front);
      let ringW = max(0.014 + cyc * 0.018, aa * 1.1);
      let envR = (1.0 - smoothstep(ringW * 0.4, ringW * 2.2, dr))
        * smoothstep(0.0, 0.12, cyc)
        * (1.0 - smoothstep(0.55, 1.0, cyc));
      rippleH += envR * 0.62;
      slope += normalize(q + vec2f(1e-4)) * envR * sign(rDist - front);
    }

    // Specular sky + sun glint on the smooth ripple crests — NEVER opaque white foam!
    let nRip = normalize(vec3f(-slope.x * 0.38, 1.0, -slope.y * 0.38));
    let halfV = normalize(sunDir + vDir);
    let sunSpec = pow(max(dot(nRip, halfV), 0.0), 48.0) * (1.0 - night) * 0.95;
    let glint = clamp(rippleH * (0.28 + 0.55 * fresnel) + sunSpec * rippleH, 0.0, 0.65);
    colour = mix(skyLight * 1.25, foamLight * 1.35, clamp(sunSpec * 0.8 + 0.25, 0.0, 1.0));
    alpha = glint * swim * intensity * quadFade * 0.62;
  } else if (kind == 2u) {
    // ---- Boat hull: low white bow curl peeling into lace + beam-sea foam (refs 37, 38) ----
    let bowCurl = r2.x;
    let beamFoam = r2.y;
    let beamSide = r2.z; // +1 starboard, -1 port
    let speed = r2.w;
    let slapPulse = r3.x;
    let chop = r3.y;

    let s = clamp(q.x / BOAT_HALF, -1.0, 1.0);
    let halfB = boat_half_breadth(s);
    let sideDist = abs(q.y) - halfB;
    let endDist = abs(q.x) - BOAT_HALF;
    let edge = select(max(sideDist, endDist), length(vec2f(endDist, max(sideDist, 0.0))), endDist > 0.0);
    let oe = max(edge, 0.0);
    // Keep outside the timber hull interior.
    let outside = smoothstep(-0.04, 0.03, edge);

    // 1. The bow's foam (photos 37, 38): a thick torn white fold each side
    // of the stem, hugging the forward flanks and streaked along the motion,
    // peeling aft into open lace. Nothing ahead of the stem but a thin rim,
    // and no band at a fixed distance (that drew rings round the forefoot).
    let fore = smoothstep(0.05, 0.96, s);
    let flank = 1.0 - smoothstep(-0.12, 0.04, endDist); // beside the hull, not out ahead
    let side = select(-1.0, 1.0, q.y > 0.0);
    let hullU = q.x * 1.4 + time * (0.8 + speed * 1.1);
    let hullV = oe * 4.2;
    let foldW = (0.05 + 0.13 * bowCurl + 0.06 * slapPulse) * mix(0.35, 1.0, smoothstep(0.2, 0.95, s))
      * (0.55 + 0.9 * fx_noise(vec2f(hullU * 0.9, side * 7.0 + 3.0)));
    let fold = exp(-oe / foldW) * smoothstep(0.1, 0.85, s) * flank * outside;
    // Streaks along the flow, broken into torn patches.
    let streak = fx_noise(vec2f(hullU * 0.7, oe * 30.0 + side * 9.0)) * 0.65 + fx_noise(vec2f(hullU * 2.4 + side * 5.0, oe * 11.0)) * 0.35;
    let torn = smoothstep(0.32, 0.72, streak);
    // The peel: lace spreading aft and out along the flanks only.
    let peelOut = (1.0 - fore) * (0.18 + 0.22 * min(speed, 2.2)) * (0.7 + 0.6 * fx_noise(vec2f(hullU * 0.5, side * 13.0)));
    let peel = exp(-max(oe - peelOut, 0.0) / 0.12) * smoothstep(-0.75, 0.2, s) * (1.0 - smoothstep(0.55, 0.95, s)) * flank * outside;
    let stemRim = exp(-oe / 0.04) * smoothstep(0.85, 1.0, s) * outside;
    let stemFold = fold;
    let curlDensity = clamp((fold * mix(0.3, 1.0, torn) + peel * 0.55 + stemRim * 0.6) * (bowCurl + slapPulse * 0.55), 0.0, 1.0);

    // 2. Windward hull foam on a beam sea (Item 5).
    let onWindward = smoothstep(-0.15, 0.35, q.y * beamSide);
    let beamReach = 0.14 + 0.34 * beamFoam + 0.14 * chop;
    let beamBand = exp(-oe / beamReach) * outside * onWindward * smoothstep(-0.92, -0.55, s) * (1.0 - smoothstep(0.88, 1.05, s));
    let beamDensity = clamp(beamBand * beamFoam * (0.85 + 0.3 * sin(q.x * 2.1 - time * 2.6)), 0.0, 1.0);

    let totalDensity = max(curlDensity, beamDensity);
    let lace = foam_lace(vec2f(hullU, hullV), totalDensity, fwLocal * 2.2);
    // Thick white fold right at the stem crest, open lace peeling aft along the hull.
    let solidFold = smoothstep(0.55, 0.95, stemFold * torn * (bowCurl + slapPulse * 0.5));
    let cov = clamp(max(lace, solidFold * 0.88), 0.0, 1.0);
    alpha = cov * intensity * quadFade * mix(0.68, 0.94, totalDensity);
    colour = foamLight * (0.95 + 0.12 * solidFold);
  } else {
    // ---- Boat wake crossing the surf (kind 3) ----
    let surfCross = r2.x;
    let breaking = r2.y;
    let swellPhase = r2.z;
    let speed = r2.w;

    // Stern wake wedge intersecting breaking surf crests.
    let behind = clamp(r1.x - q.x, 0.0, r1.x * 2.0);
    let wedgeW = 0.45 + behind * 0.36;
    let xNorm = abs(q.y) / wedgeW;
    let arms = exp(-((xNorm - 0.82) * (xNorm - 0.82)) * 9.0) * 0.85;
    let core = exp(-(xNorm * xNorm) * 2.2) * 0.65;
    let crest = 0.55 + 0.45 * cos(q.x * 0.85 + swellPhase);
    let density = clamp(max(arms, core) * surfCross * (0.55 + 0.55 * breaking) * crest * smoothstep(0.0, 0.7, behind), 0.0, 1.0);
    let lace = foam_lace(in.worldPos.xz * 1.9 + vec2f(time * 0.12, -time * 0.18), density, fwLocal * 1.9);
    alpha = lace * intensity * quadFade * mix(0.55, 0.88, density);
    colour = foamLight * (0.92 + 0.14 * breaking);
  }

  if (alpha < 0.004) { discard; }
  return vec4f(colour, alpha);
}

// ============================================================================
// 2. Boat bow-slap spray (torn sheets, curving strings, crisp drops, refs 38, 39)
// ============================================================================

struct SprayOut {
  @builtin(position) pos: vec4f,
  @location(0) c: vec2f,
  @location(1) @interpolate(flat) streak: vec4f, // hs.xy, widthRatio, ageNorm
  @location(2) @interpolate(flat) look: vec4f,   // alpha, glint, clump, seed
  @location(3) @interpolate(flat) flight: vec4f, // flightDir.xy, backlit, storm
}

@vertex
fn vs_boat_spray(@builtin(vertex_index) vid: u32, @builtin(instance_index) inst: u32) -> SprayOut {
  var o: SprayOut;
  o.pos = vec4f(0.0, 0.0, -2.0, 1.0);
  o.c = vec2f(0.0);
  o.streak = vec4f(0.0, 0.0, 1.0, 0.0);
  o.look = vec4f(0.0);
  o.flight = vec4f(0.0, -1.0, 0.0, 0.0);

  let viewProj = mat4x4f(fx[0], fx[1], fx[2], fx[3]);
  let time = fx[4].x;
  let night = fx[4].y;
  let storm = fx[4].z;
  let pixelScale = fx[4].w;
  let view = fx[5]; // w, h, maxSpritePx, outScale
  let sunDir = fx[7].xyz;
  let eye = fx[8].xyz;

  // Locate which bow-slap hit owns this instance.
  var slap = 0u;
  for (var n = 1u; n < 4u; n++) {
    let s2 = fx[FX_SLAP_OFFSET + n * FX_SLAP_STRIDE + 2u];
    if (s2.y > 0.0 && f32(inst) >= s2.x) { slap = n; }
  }
  let sBase = FX_SLAP_OFFSET + slap * FX_SLAP_STRIDE;
  let s0 = fx[sBase];      // x, y, z, hitTime
  let s1 = fx[sBase + 1u]; // fwdX, fwdZ, strength, speed
  let s2 = fx[sBase + 2u]; // firstSlot, count, seed, 0
  if (s2.y <= 0.0) { return o; }

  let k = inst - u32(s2.x);
  if (f32(k) >= s2.y) { return o; }

  let hitSeed = fx_hash_u(u32(s2.z * 65535.0) ^ (slap * 40503u + 17u));
  let base = fx_hash_u(hitSeed ^ (k * 2246822519u + 9u));
  let strength = s1.z;
  let boatSpeed = max(s1.w, 0.0);
  let fwd = normalize(s1.xy + vec2f(1e-5, 0.0));
  let right = vec2f(fwd.y, -fwd.x);
  // Throw outward-forward to both port & starboard (refs 38, 39).
  let sideSign = select(-1.0, 1.0, (k & 1u) != 0u);
  let isSheet = f32(k) >= s2.y * 0.62;

  let flare = mix(0.45, 1.15, fx_rnd(base, 1u));
  let spreadAng = (fx_rnd(base, 2u) - 0.5) * select(0.55, 0.42, isSheet);
  let outDir = normalize(fwd * (0.52 + 0.25 * fx_rnd(base, 3u)) + right * sideSign * flare);
  let ca = cos(spreadAng);
  let sa = sin(spreadAng);
  let dir = vec2f(outDir.x * ca - outDir.y * sa, outDir.x * sa + outDir.y * ca);

  let alongBow = (fx_rnd(base, 4u) - 0.5) * 0.55;
  let acrossBow = sideSign * (0.14 + 0.16 * fx_rnd(base, 5u));
  let origin = vec3f(
    s0.x + fwd.x * alongBow + right.x * acrossBow,
    s0.y + 0.02,
    s0.z + fwd.y * alongBow + right.y * acrossBow,
  );
  let horiz = select(
    mix(0.45, 1.65 + 1.45 * strength, fx_rnd(base, 6u)),
    mix(0.35, 1.15 + 0.95 * strength, fx_rnd(base, 6u)),
    isSheet,
  );
  let up = select(
    mix(0.65, 1.65 + 1.55 * strength, fx_rnd(base, 7u)),
    mix(0.55, 1.25 + 1.15 * strength, fx_rnd(base, 7u)),
    isSheet,
  );
  let velocity = vec3f(
    dir.x * horiz + fwd.x * boatSpeed * 0.45,
    up,
    dir.y * horiz + fwd.y * boatSpeed * 0.45,
  );
  var size = select(
    exp(mix(log(0.008), log(0.024), fx_rnd(base, 8u))),
    exp(mix(log(0.032), log(0.11 + 0.05 * strength), fx_rnd(base, 8u))),
    isSheet,
  );
  let seed = fx_rnd(base, 9u);
  let birth = s0.w + fx_rnd(base, 10u) * 0.14;
  let floorY = s0.y - 0.02;

  let clump = smoothstep(0.012, 0.045, size);
  let kd = mix(0.45, 0.9, clump) + 2.5 * smoothstep(0.09, 0.2, size);
  let grav = 9.8;
  let life = mix(0.85, 1.45, seed) * mix(1.0, 1.25, clump);
  let t = time - birth;
  if (t <= 0.0 || t >= life) { return o; }
  let ageNorm = clamp(t / life, 0.0, 1.0);
  let att = exp(-kd * t);
  let travel = (1.0 - att) / kd;
  var p = origin + velocity * travel;
  p.y -= grav * (t - travel) / kd;
  if (p.y <= floorY) { return o; }
  size *= 1.0 + clump * t * 1.9;
  var alpha = mix(0.92, 0.88, clump) * (1.0 - smoothstep(life * mix(0.6, 0.28, clump), life, t));
  let flash = abs(fract(seed * 17.3 + t * 2.0) - 0.5);
  let glint = (1.0 - smoothstep(0.0, 0.17, flash)) * (1.0 - clump * 0.65);
  alpha *= smoothstep(0.0, 0.012 + 0.18 * size, p.y - floorY);
  alpha *= 1.0 - 0.55 * smoothstep(0.09, 0.36, size);

  let clip = viewProj * vec4f(p, 1.0);
  if (clip.w <= 0.05) { return o; }
  var px = pixelScale * size / clip.w;
  alpha *= clamp(px * view.w, 0.0, 1.0);
  px = min(px, view.z);
  var vel = velocity * att;
  vel.y -= grav * travel;
  let back = viewProj * vec4f(p - vel * 0.02, 1.0);
  let streak = (clip.xy / clip.w - back.xy / max(back.w, 1e-4)) * 0.5 * view.xy;
  let streakLen = length(streak);
  let len = min(streakLen, view.z - max(px, 1.0));
  let sprite = clamp(max(px, 1.0) + len, 1.0, view.z);
  alpha *= mix(sqrt(max(px, 1.0) / (max(px, 1.0) + max(len, 0.0))), 1.0, 0.35);
  if (alpha < 0.004) { return o; }

  var fdir = vec2f(0.0, -1.0);
  if (streakLen > 0.3) {
    fdir = (streak / streakLen) * vec2f(1.0, -1.0);
  } else {
    let ang = seed * 6.283185;
    fdir = vec2f(cos(ang), sin(ang));
  }
  let toPart = normalize(p - eye);
  let backlit = smoothstep(0.15, 0.92, dot(toPart, sunDir)) * (1.0 - night);

  let corner = array<vec2f, 6>(
    vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0),
    vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
  )[vid];
  o.pos = vec4f(clip.xy + corner * (sprite / view.xy) * clip.w, clip.z, clip.w);
  o.c = vec2f(corner.x, -corner.y);
  let hsDir = select(fdir, (streak / max(streakLen, 1e-5)) * vec2f(1.0, -1.0), streakLen > 1e-4);
  o.streak = vec4f(hsDir * max(len, 0.0) / sprite, max(px, 1.0) / sprite, ageNorm);
  o.look = vec4f(alpha, glint, clump, seed);
  o.flight = vec4f(fdir, backlit, storm);
  return o;
}

@fragment
fn fs_boat_spray(in: SprayOut) -> @location(0) vec4f {
  let c = in.c;
  let hs = in.streak.xy;
  let h = clamp(dot(c + hs, hs) / max(dot(hs, hs) * 2.0, 1e-5), 0.0, 1.0);
  let q = (c + hs - 2.0 * hs * h) / in.streak.z;
  let fw = clamp(max(length(dpdx(q)), length(dpdy(q))), 0.022, 0.32);
  let r = dot(q, q);
  if (r >= 1.0) { discard; }

  let light = fx[6].rgb;
  let sheetsOn = fx[8].w;
  let glint = in.look.y;
  let clump = in.look.z;
  let seed = in.look.w;
  let age = in.streak.w;
  let fdir = in.flight.xy;
  let backlit = in.flight.z;
  let storm = in.flight.w;

  let u = dot(q, fdir);
  let v = dot(q, vec2f(-fdir.y, fdir.x));

  // Crisp glassy droplet (photo 39).
  let qDrop = vec2f(u * 0.9, v * 1.12);
  let rDrop = dot(qDrop, qDrop);
  let dropEdge = 1.0 - smoothstep(1.0 - fw * 2.4, 1.0, rDrop);
  let rim = smoothstep(0.22, 0.80, rDrop);
  let dropCore = mix(vec3f(0.46, 0.62, 0.72), vec3f(0.14, 0.22, 0.28), backlit * 0.72);
  let dropColour = light * (dropCore + rim * (0.68 + 0.58 * backlit) + glint * (1.0 - q.y) * 1.85);
  let dropAlpha = dropEdge * (0.28 + 0.64 * rim + glint * 0.12);

  // Torn sheet & curving strings (photos 36, 38).
  var sheetAlpha = dropAlpha;
  var sheetColour = dropColour;
  if (clump > 0.005 && sheetsOn > 0.5) {
    let bow = (fract(seed * 17.31) - 0.5) * 0.75;
    let vC = v + bow * (u * u - 0.35);
    let envW = mix(0.42, 0.90, smoothstep(-0.85, 0.45, u));
    let envR = (vC * vC) / (envW * envW) + u * u * 0.82;
    let env = 1.0 - smoothstep(0.58, 1.0, envR);

    let warp = (fx_noise(vec2f(u * 2.8 + seed * 7.1, vC * 3.2 + seed * 53.0)) - 0.5) * 1.35;
    let nA = fx_noise(vec2f(u * 2.1 + warp * 0.45 + seed * 23.0, vC * 4.4 + warp * 0.65 + seed * 11.0));
    let nB = fx_noise(vec2f(u * 4.6 + seed * 41.0, vC * 7.4 + warp * 0.5 + seed * 29.0));
    let bead = fx_noise(vec2f(u * 9.0 + seed * 61.0, vC * 4.8 + seed * 13.0));

    let breakup = smoothstep(0.12, 0.88, age);
    let thick = mix(0.165, 0.052, breakup) * (0.62 + 0.55 * smoothstep(-0.5, 0.55, u));
    let pinch = mix(0.0, 0.145 * (1.0 - bead), breakup);
    let dStr = min(abs(nA - 0.5) + pinch, abs(nB - 0.5) * 1.28 + pinch * 1.3 + 0.025);
    let aaW = clamp(fw * 0.65, 0.022, 0.16);
    let web = 1.0 - smoothstep(thick - aaW, thick + aaW, dStr);

    let gPos = vec2f(u * 4.2 + seed * 13.0, vC * 4.2 + seed * 29.0);
    let cId = floor(gPos);
    let cF = fract(gPos) - 0.5;
    let j = vec2f(fx_hash2(cId + seed * 17.0), fx_hash2(cId + seed * 43.0)) - 0.5;
    let dd = length(cF - j * 0.55);
    let dRad = (0.10 + 0.11 * fx_hash2(cId + seed * 7.0)) * (0.55 + 0.45 * breakup);
    let sat = (1.0 - smoothstep(dRad - aaW * 1.4, dRad + aaW * 0.6, dd))
      * step(0.44 - 0.18 * breakup, fx_hash2(cId + seed * 31.0));

    let sheet = clamp(max(web, sat), 0.0, 1.0) * env;
    let rimEdge = smoothstep(thick * 0.35, thick + aaW, dStr) * web;
    let dense = smoothstep(thick, 0.0, dStr) * (1.0 - breakup * 0.62);
    let glassTint = mix(vec3f(0.56, 0.70, 0.76), vec3f(0.16, 0.25, 0.30), backlit * 0.68);
    let stormGreen = vec3f(0.22, 0.58, 0.56) * (0.75 + 0.55 * backlit);
    let thinCol = mix(glassTint, stormGreen, storm * (1.0 - breakup) * 0.55);
    let foamCol = vec3f(0.92, 0.95, 0.98) + rimEdge * (0.24 + 0.42 * backlit) + glint * 0.5;
    sheetColour = light * mix(thinCol, foamCol, clamp(dense * 0.72 + rimEdge * 0.55 + sat * 0.35, 0.0, 1.0));
    sheetAlpha = sheet * mix(0.62, 0.94, clamp(dense + rimEdge * 0.5 + sat * 0.4, 0.0, 1.0));
  }

  var a = mix(dropAlpha * 0.9, sheetAlpha, clump) * in.look.x;
  a *= mix(0.6, 1.0, a);
  if (a < 0.004) { discard; }
  return vec4f(mix(dropColour, sheetColour, clump), a);
}
