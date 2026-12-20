// One-time GPU compute baker for static world-space ground surfaces:
//   cs_bake_ground      -> groundColor (2048^2 desktop / 1024^2 phone, RGB=sqrt(albedo), A=roughness)
//   cs_bake_scrub       -> groundScrub (1024^2 / 512^2, RGB=sqrt(bushColor), A=bushCover)
//   cs_bake_ground_meta -> groundMeta  (1024^2 / 512^2, RG=dH/dx,dH/dz, B=lowCoverBase, A=rimDark)
import { TerrainVertex } from "./common.wgsl";
import { d_hash, d_noise, d_shore } from "./surface-common.wgsl";

struct BakeGroundParams {
  gridOrigin: vec4f,   // xy: terrain grid min xz, zw: span xz
  gridInfo: vec4f,     // x: segments (e.g. 380), y: nx (381), z: analyticalShore (0|1), w: unused
  groundRect: vec4f,   // xy: groundField origin, zw: 1 / groundField span
  texSize: vec4u,      // xy: dst width/height, z: hasGroundField (0|1), w: unused
}

@group(0) @binding(0) var<uniform> params: BakeGroundParams;
@group(0) @binding(1) var<storage, read> terrainVertices: array<TerrainVertex>;
@group(0) @binding(2) var surfaceField: texture_2d<f32>;
@group(0) @binding(3) var groundField: texture_2d<f32>;
@group(0) @binding(4) var tilingSampler: sampler;
@group(0) @binding(5) var linearSampler: sampler;
@group(0) @binding(6) var dstTex: texture_storage_2d<rgba8unorm, write>;

struct TerrainSample {
  baseCol: vec3f,
  mask0: vec4f,
  mask1: vec4f,
  inland: f32,
}

fn sample_terrain_grid(uv: vec2f, coast: vec2f) -> TerrainSample {
  let segs = params.gridInfo.x;
  let nx = u32(params.gridInfo.y);
  let gx = clamp(uv.x * segs, 0.0, segs - 1e-4);
  let gz = clamp(uv.y * segs, 0.0, segs - 1e-4);
  let ix = u32(floor(gx));
  let iz = u32(floor(gz));
  let fx = gx - f32(ix);
  let fz = gz - f32(iz);
  let ix1 = min(ix + 1u, nx - 1u);
  let iz1 = min(iz + 1u, nx - 1u);

  let v00 = terrainVertices[iz * nx + ix];
  let v10 = terrainVertices[iz * nx + ix1];
  let v01 = terrainVertices[iz1 * nx + ix];
  let v11 = terrainVertices[iz1 * nx + ix1];

  let w00 = (1.0 - fx) * (1.0 - fz);
  let w10 = fx * (1.0 - fz);
  let w01 = (1.0 - fx) * fz;
  let w11 = fx * fz;

  let c00 = vec3f(unpack2x16float(v00.colorRG), unpack2x16float(v00.colorB_shade).x);
  let c10 = vec3f(unpack2x16float(v10.colorRG), unpack2x16float(v10.colorB_shade).x);
  let c01 = vec3f(unpack2x16float(v01.colorRG), unpack2x16float(v01.colorB_shade).x);
  let c11 = vec3f(unpack2x16float(v11.colorRG), unpack2x16float(v11.colorB_shade).x);
  let baseCol = c00 * w00 + c10 * w10 + c01 * w01 + c11 * w11;

  let mask0 = unpack4x8unorm(v00.mask0) * w00 + unpack4x8unorm(v10.mask0) * w10
    + unpack4x8unorm(v01.mask0) * w01 + unpack4x8unorm(v11.mask0) * w11;
  let mask1 = unpack4x8unorm(v00.mask1) * w00 + unpack4x8unorm(v10.mask1) * w10
    + unpack4x8unorm(v01.mask1) * w01 + unpack4x8unorm(v11.mask1) * w11;
  let interpInland = v00.inland * w00 + v10.inland * w10 + v01.inland * w01 + v11.inland * w11;
  let inland = select(interpInland, d_shore(coast), params.gridInfo.z > 0.5);
  return TerrainSample(baseCol, mask0, mask1, inland);
}

// Evaluates static macro height and cover masks (used by cs_bake_ground_meta).
fn eval_static_height(coast: vec2f, uv: vec2f) -> vec2f {
  let ts = sample_terrain_grid(uv, coast);
  let mottled = ts.mask0.x;
  let rocky = ts.mask0.y;
  let litter = ts.mask0.z;
  let grassy = ts.mask0.w;
  let sourfig = ts.mask1.y;
  let inland = ts.inland;

  let dry = smoothstep(1.2, 3.0, inland) * (1.0 - smoothstep(6.0, 11.0, inland));
  let ripple = select(0.0, sin(dot(coast, vec2f(0.44, 0.9)) * 9.0 + d_noise(surfaceField, tilingSampler, coast * 0.8) * 6.0), dry > 0.0);
  let wet = 1.0 - smoothstep(0.1, 1.6, inland + (mottled - 0.5) * 0.8);

  var strata = 0.0;
  if (rocky > 0.01) {
    strata = d_noise(surfaceField, tilingSampler, coast * vec2f(2.0, 7.0)) * 0.6
      + d_noise(surfaceField, tilingSampler, coast * vec2f(5.0, 15.0)) * 0.4;
  }

  let floorGreen = select(
    0.0,
    litter * smoothstep(0.3, 0.6, d_noise(surfaceField, tilingSampler, coast * 0.85 + 5.0) * 0.7 + mottled * 0.3 + litter * 0.15),
    litter > 0.0,
  );

  var soilRelief = 0.0;
  let soilZone = smoothstep(4.0, 9.0, inland) * (1.0 - rocky);
  if (soilZone > 0.01) {
    let soilPatch = d_noise(surfaceField, tilingSampler, coast * 0.7 + 41.0) * 0.65
      + d_noise(surfaceField, tilingSampler, coast * 1.9 - 3.0) * 0.35;
    soilRelief = (soilPatch - 0.5) * 0.036 * soilZone;
  }

  var sward = 0.0;
  if (grassy > 0.02) {
    let tufts = d_noise(surfaceField, tilingSampler, coast * 2.7 + 7.0);
    let cover = smoothstep(0.1, 0.6, grassy);
    sward = cover * (0.25 + 0.5 * tufts);
  }

  var figCover = 0.0;
  var figRelief = 0.0;
  if (sourfig > 0.02) {
    let lobes = d_noise(surfaceField, tilingSampler, coast * 5.0 + 1.0);
    let matN = d_noise(surfaceField, tilingSampler, coast * 0.8 + 21.0) * 0.62
      + d_noise(surfaceField, tilingSampler, coast * 2.1 + 3.0) * 0.26
      + lobes * 0.12;
    let figEdge = mix(0.84, 0.66, sourfig);
    let figN = matN + (lobes - 0.5) * 0.06;
    figCover = smoothstep(figEdge - 0.015, figEdge + 0.075, figN) * smoothstep(0.02, 0.2, sourfig);
    figRelief = smoothstep(figEdge - 0.04, figEdge + 0.12, figN) * 0.016;
  }

  var herbCover = 0.0;
  if (floorGreen > 0.02) {
    let mat = smoothstep(0.05, 0.4, floorGreen) * (1.0 - figCover) * (1.0 - rocky);
    let density = mat * (0.35 + 0.5 * smoothstep(0.2, 0.8, floorGreen + (d_noise(surfaceField, tilingSampler, coast * 3.1 + 2.0) - 0.5) * 0.6));
    herbCover = density * 0.55 * mat;
  }

  let lowCover = max(figCover, herbCover * 0.4);
  let detailHeight = 0.002 + ripple * 0.006 * dry * (1.0 - grassy) * (1.0 - lowCover)
    + mottled * 0.03 * (1.0 - wet) + rocky * strata * 0.08 + sward * 0.02
    + figRelief + soilRelief;
  return vec2f(detailHeight, lowCover);
}

// Pass 1: Static ground albedo (sqrt-encoded linear RGB) & base roughness (A).
@compute @workgroup_size(8, 8)
fn cs_bake_ground(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= params.texSize.x || gid.y >= params.texSize.y) {
    return;
  }
  let uv = (vec2f(gid.xy) + 0.5) / vec2f(params.texSize.xy);
  let coast = params.gridOrigin.xy + uv * params.gridOrigin.zw;
  let ts = sample_terrain_grid(uv, coast);

  var col = ts.baseCol;
  if (params.texSize.z > 0u) {
    let gfUv = (coast - params.groundRect.xy) * params.groundRect.zw;
    let groundContact = textureSampleLevel(groundField, linearSampler, gfUv, 0.0).g;
    col *= 1.0 - 0.18 * groundContact;
  }

  let mottled = ts.mask0.x;
  let rocky = ts.mask0.y;
  let litter = ts.mask0.z;
  let grassy = ts.mask0.w;
  let sourfig = ts.mask1.y;
  let inland = ts.inland;

  let dry = smoothstep(1.2, 3.0, inland) * (1.0 - smoothstep(6.0, 11.0, inland));
  let ripple = select(0.0, sin(dot(coast, vec2f(0.44, 0.9)) * 9.0 + d_noise(surfaceField, tilingSampler, coast * 0.8) * 6.0), dry > 0.0);
  let wet = 1.0 - smoothstep(0.1, 1.6, inland + (mottled - 0.5) * 0.8);

  // Mean grain = 0.5 baked here; live micro-detail modulates around 0.5 when near eye.
  col *= 0.69 + 0.5 * mix(0.48, 0.14, wet) + (mottled - 0.5) * 0.35;
  col *= 1.0 + ripple * 0.06 * dry;

  // Damp band above swash.
  var damp = 0.0;
  if (inland > 1.0 && inland < 4.8) {
    damp = smoothstep(1.0, 1.8, inland)
      * (1.0 - smoothstep(2.4, 4.0, inland + (d_noise(surfaceField, tilingSampler, coast * 0.45) - 0.5) * 1.6));
  }
  col *= mix(vec3f(1.0), vec3f(0.8, 0.8, 0.82), damp);

  // Strandline wrack (macro band + far mean bits/shells).
  var strandWrack = 0.0;
  if (inland > 2.65 && inland < 6.55) {
    let strand = inland - (4.6 + (d_noise(surfaceField, tilingSampler, coast * 0.22) - 0.5) * 2.4);
    strandWrack = exp(-strand * strand * 9.0)
      * smoothstep(0.4, 0.62, d_noise(surfaceField, tilingSampler, coast * 0.35 + 21.0));
  }
  if (strandWrack > 0.01) {
    col = mix(col, vec3f(0.13, 0.1, 0.06), strandWrack * 0.31 * 0.52);
    col = mix(col, vec3f(0.78, 0.74, 0.68), strandWrack * 0.08 * 0.6);
  }

  // Wet sand pore darkening.
  col = mix(col, col * vec3f(0.74, 0.72, 0.7), wet);

  // Exposed granite strata & lichen (matching GROUND_COLOUR_GLSL:987-992).
  if (rocky > 0.01) {
    // The (5, 15) octave is finer than a 9 cm texel: its mean here, the
    // octave itself from the tiling detail tile at shade time.
    let strata = d_noise(surfaceField, tilingSampler, coast * vec2f(2.0, 7.0)) * 0.6 + 0.5 * 0.4;
    var granite = mix(vec3f(0.16, 0.15, 0.14), vec3f(0.34, 0.32, 0.29), strata);
    granite = mix(granite, vec3f(0.32, 0.3, 0.12), smoothstep(0.62, 0.72, d_noise(surfaceField, tilingSampler, coast * 5.0)) * 0.6);
    col = mix(col, granite, rocky);
  }

  // Leaf litter blend (mean grain = 0.5 -> 0.7 + 0.5*0.6 = 1.0).
  col = mix(col, vec3f(0.17, 0.12, 0.08), litter * 0.55);

  // Living shade floor mask.
  let floorGreen = select(
    0.0,
    litter * smoothstep(0.3, 0.6, d_noise(surfaceField, tilingSampler, coast * 0.85 + 5.0) * 0.7 + mottled * 0.3 + litter * 0.15),
    litter > 0.0,
  );

  // Inland soil patches.
  let soilZone = smoothstep(4.0, 9.0, inland) * (1.0 - rocky);
  if (soilZone > 0.01) {
    let soilPatch = d_noise(surfaceField, tilingSampler, coast * 0.7 + 41.0) * 0.65
      + d_noise(surfaceField, tilingSampler, coast * 1.9 - 3.0) * 0.35;
    col *= mix(vec3f(1.0), mix(vec3f(0.72, 0.68, 0.62), vec3f(1.2, 1.14, 1.04), smoothstep(0.3, 0.75, soilPatch)), soilZone);
  }

  // Sward macro tufts (mean strokes = 0.5).
  if (grassy > 0.02) {
    let tufts = d_noise(surfaceField, tilingSampler, coast * 2.7 + 7.0);
    let cover = smoothstep(0.1, 0.6, grassy);
    col *= mix(1.0, 0.72 + 0.15 + tufts * 0.3, cover);
  }

  // Sour fig creeping mats on the dune band (mean fingers = 0.5).
  var figCover = 0.0;
  if (sourfig > 0.02) {
    let lobes = d_noise(surfaceField, tilingSampler, coast * 5.0 + 1.0);
    let matN = d_noise(surfaceField, tilingSampler, coast * 0.8 + 21.0) * 0.62
      + d_noise(surfaceField, tilingSampler, coast * 2.1 + 3.0) * 0.26
      + lobes * 0.12;
    let figEdge = mix(0.84, 0.66, sourfig);
    let figN = matN + (lobes - 0.5) * 0.06;
    figCover = smoothstep(figEdge - 0.015, figEdge + 0.075, figN) * smoothstep(0.02, 0.2, sourfig);
    var fig = mix(
      vec3f(0.045, 0.07, 0.024),
      vec3f(0.1, 0.052, 0.03),
      smoothstep(0.62, 0.85, d_noise(surfaceField, tilingSampler, coast * 0.9 + 8.0)),
    );
    fig *= 0.9 * (0.6 + lobes * 0.8) * 0.85;
    // Far mean bloom (crisp magenta dots added live near eye).
    fig = mix(fig, vec3f(0.5, 0.05, 0.28), 0.015);
    col *= 1.0 - smoothstep(figEdge - 0.1, figEdge, matN) * (1.0 - figCover) * 0.15 * sourfig;
    col = mix(col, fig, figCover);
  }

  // Shade floor herb mat mean (individual 3 cm pennywort leaves added live near eye).
  if (floorGreen > 0.02) {
    let mat = smoothstep(0.05, 0.4, floorGreen) * (1.0 - figCover) * (1.0 - rocky);
    let density = mat * (0.35 + 0.5 * smoothstep(0.2, 0.8, floorGreen + (d_noise(surfaceField, tilingSampler, coast * 3.1 + 2.0) - 0.5) * 0.6));
    let herbCover = density * 0.55 * mat;
    col = mix(col, vec3f(0.062, 0.078, 0.036), herbCover);
  }

  var rough = mix(mix(0.95, 0.9, rocky), 0.28, wet);
  rough = mix(rough, 0.55, damp);
  rough = mix(rough, 0.55, figCover);

  textureStore(dstTex, vec2i(gid.xy), vec4f(sqrt(max(col, vec3f(0.0))), rough));
}

// Pass 2: Static far fynbos/strandveld scrub cellular mosaic (1024^2 / 512^2).
// RGB = sqrt(bushColor), A = bushCoverRaw (multiplied by coverNear live).
@compute @workgroup_size(8, 8)
fn cs_bake_scrub(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= params.texSize.x || gid.y >= params.texSize.y) {
    return;
  }
  let uv = (vec2f(gid.xy) + 0.5) / vec2f(params.texSize.xy);
  let coast = params.gridOrigin.xy + uv * params.gridOrigin.zw;
  let ts = sample_terrain_grid(uv, coast);
  let scrub = ts.mask1.x;
  if (scrub <= 0.02) {
    textureStore(dstTex, vec2i(gid.xy), vec4f(0.0, 0.0, 0.0, 0.0));
    return;
  }

  let body = d_noise(surfaceField, tilingSampler, coast * 0.35 + 13.0) * 0.6
    + d_noise(surfaceField, tilingSampler, coast * 0.9 - 7.0) * 0.4;
  let density = clamp(scrub * (0.3 + body * 0.85), 0.0, 0.92);
  let c1 = d_noise(surfaceField, tilingSampler, coast * 4.2 + 2.0);
  let rotC = mat2x2f(vec2f(0.8, 0.6), vec2f(-0.6, 0.8)) * coast;
  let c2 = d_noise(surfaceField, tilingSampler, rotC * 9.5 + 9.0);
  let lobe = (d_noise(surfaceField, tilingSampler, coast * 2.2 + 17.0) - 0.5) * 0.5 + (c1 - 0.5) * 0.3;

  let bg = coast * 0.8;
  let bcell = floor(bg);
  let bf = fract(bg);
  var d1 = 9.0;
  var bushSize = 1.0;
  var bid = vec2f(0.0);
  for (var j = -1; j <= 1; j++) {
    for (var i = -1; i <= 1; i++) {
      let o = vec2f(f32(i), f32(j));
      let cid = bcell + o;
      if (d_hash(cid + 2.2) > density) {
        continue;
      }
      let rad = 0.45 + 0.42 * d_hash(cid + 8.1);
      let c = o + 0.2 + 0.6 * vec2f(d_hash(cid + 1.7), d_hash(cid + 4.3)) - bf;
      let squash = vec2f(1.0, 0.8 + 0.4 * d_hash(cid + 6.6));
      let d = length(c * squash) / rad + lobe;
      if (d < d1) {
        d1 = d;
        bid = cid;
        bushSize = rad;
      }
    }
  }

  let ragged = d1 + (c1 - 0.5) * 0.4 + (c2 - 0.5) * 0.3;
  let fringe = 0.3 / (1.25 * bushSize);
  // The sprigs' mean (0.5) through the live smoothstep(0.35, 0.75).
  let edgeAt = 1.0 - fringe * 0.316;
  let bushCover = (1.0 - smoothstep(edgeAt - fringe * 0.5 - 0.04, edgeAt + 0.04, ragged)) * smoothstep(0.02, 0.15, scrub);
  let dome = sqrt(max(0.0, 1.0 - d1 * d1));
  // c2 (9.5 /m) is finer than this map's 18 cm texel: baked at its mean, it
  // comes from the tiling detail tile at shade time (bake-ground-detail.wgsl).
  let speck = smoothstep(0.3, 0.7, c1) * 0.36 + 0.5 * 0.64;

  let kind = d_hash(bid + 5.5);
  var bush = vec3f(0.085, 0.07, 0.04);
  if (kind < 0.38) {
    bush = vec3f(0.06, 0.08, 0.032);
  } else if (kind < 0.66) {
    bush = vec3f(0.042, 0.062, 0.027);
  } else if (kind < 0.86) {
    bush = vec3f(0.068, 0.076, 0.052);
  }
  bush *= 0.8 + 0.4 * d_hash(bid + 9.9);
  bush *= (0.6 + 0.4 * dome) * (0.5 + speck);

  textureStore(dstTex, vec2i(gid.xy), vec4f(sqrt(max(bush, vec3f(0.0))), bushCover));
}

// Pass 3: Static macro ground height gradient (RG), lowCoverBase (B), scrub rimDark (A).
@compute @workgroup_size(8, 8)
fn cs_bake_ground_meta(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= params.texSize.x || gid.y >= params.texSize.y) {
    return;
  }
  let invSz = 1.0 / vec2f(params.texSize.xy);
  let uv = (vec2f(gid.xy) + 0.5) * invSz;
  let coast = params.gridOrigin.xy + uv * params.gridOrigin.zw;
  let stepM = params.gridOrigin.zw * invSz;

  let h0 = eval_static_height(coast, uv);
  let hx = eval_static_height(coast + vec2f(stepM.x, 0.0), min(uv + vec2f(invSz.x, 0.0), vec2f(1.0)));
  let hz = eval_static_height(coast + vec2f(0.0, stepM.y), min(uv + vec2f(0.0, invSz.y), vec2f(1.0)));

  let dhdx = (hx.x - h0.x) / max(stepM.x, 1e-4);
  let dhdz = (hz.x - h0.x) / max(stepM.y, 1e-4);

  // Scrub rim darkening around bush edges (baked so far shade-terrain skips 3x3 Voronoi).
  let ts = sample_terrain_grid(uv, coast);
  let scrub = ts.mask1.x;
  var rimDark = 1.0;
  if (scrub > 0.02) {
    let body = d_noise(surfaceField, tilingSampler, coast * 0.35 + 13.0) * 0.6
      + d_noise(surfaceField, tilingSampler, coast * 0.9 - 7.0) * 0.4;
    let density = clamp(scrub * (0.3 + body * 0.85), 0.0, 0.92);
    let c1 = d_noise(surfaceField, tilingSampler, coast * 4.2 + 2.0);
    let lobe = (d_noise(surfaceField, tilingSampler, coast * 2.2 + 17.0) - 0.5) * 0.5 + (c1 - 0.5) * 0.3;
    let bg = coast * 0.8;
    let bcell = floor(bg);
    let bf = fract(bg);
    var edgeD = 9.0;
    for (var j = -1; j <= 1; j++) {
      for (var i = -1; i <= 1; i++) {
        let o = vec2f(f32(i), f32(j));
        let cid = bcell + o;
        if (d_hash(cid + 2.2) > density) {
          continue;
        }
        let rad = 0.45 + 0.42 * d_hash(cid + 8.1);
        let c = o + 0.2 + 0.6 * vec2f(d_hash(cid + 1.7), d_hash(cid + 4.3)) - bf;
        let squash = vec2f(1.0, 0.8 + 0.4 * d_hash(cid + 6.6));
        edgeD = min(edgeD, length(c * squash) / rad + lobe);
      }
    }
    let scrubOn = smoothstep(0.02, 0.15, scrub);
    let rim = 1.0 - smoothstep(0.9, 1.5, edgeD);
    rimDark = 1.0 - rim * 0.3 * scrubOn;
  }

  let encX = 0.5 + clamp(dhdx * 2.0, -0.5, 0.5);
  let encZ = 0.5 + clamp(dhdz * 2.0, -0.5, 0.5);
  textureStore(dstTex, vec2i(gid.xy), vec4f(encX, encZ, clamp(h0.y, 0.0, 1.0), rimDark));
}

// The scrub's relief: each bush a dome with clumps on it (GROUND_COLOUR_GLSL
// bushDome). x: height in metres, y: how far inside a bush's outline.
fn scrub_height(coast: vec2f, uv: vec2f) -> vec2f {
  let scrub = sample_terrain_grid(uv, coast).mask1.x;
  if (scrub <= 0.02) { return vec2f(0.0); }
  let body = d_noise(surfaceField, tilingSampler, coast * 0.35 + 13.0) * 0.6
    + d_noise(surfaceField, tilingSampler, coast * 0.9 - 7.0) * 0.4;
  let density = clamp(scrub * (0.3 + body * 0.85), 0.0, 0.92);
  let c1 = d_noise(surfaceField, tilingSampler, coast * 4.2 + 2.0);
  let lobe = (d_noise(surfaceField, tilingSampler, coast * 2.2 + 17.0) - 0.5) * 0.5 + (c1 - 0.5) * 0.3;
  let bg = coast * 0.8;
  let bcell = floor(bg);
  let bf = fract(bg);
  var d1 = 9.0;
  var size = 1.0;
  for (var j = -1; j <= 1; j++) {
    for (var i = -1; i <= 1; i++) {
      let o = vec2f(f32(i), f32(j));
      let cid = bcell + o;
      if (d_hash(cid + 2.2) > density) { continue; }
      let rad = 0.45 + 0.42 * d_hash(cid + 8.1);
      let c = o + 0.2 + 0.6 * vec2f(d_hash(cid + 1.7), d_hash(cid + 4.3)) - bf;
      let d = length(c * vec2f(1.0, 0.8 + 0.4 * d_hash(cid + 6.6))) / rad + lobe;
      if (d < d1) { d1 = d; size = rad; }
    }
  }
  let on = smoothstep(0.02, 0.15, scrub);
  let dome = sqrt(max(0.0, 1.0 - d1 * d1));
  let cover = (1.0 - smoothstep(0.5, 1.0, d1 + (c1 - 0.5) * 0.4)) * on;
  return vec2f(cover * (dome * size * 0.18 + c1 * 0.03), (1.0 - smoothstep(0.8, 1.05, d1)) * on);
}

// Pass 4: scrub relief (RG = slope / 2 + 0.5, B = a bush's body, which the
// shading reads a step up-sun for the shadow the bush throws).
@compute @workgroup_size(8, 8)
fn cs_bake_scrub_relief(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= params.texSize.x || gid.y >= params.texSize.y) { return; }
  let inv = 1.0 / vec2f(params.texSize.xy);
  let uv = (vec2f(gid.xy) + 0.5) * inv;
  let coast = params.gridOrigin.xy + uv * params.gridOrigin.zw;
  let stepM = params.gridOrigin.zw * inv;
  let h = scrub_height(coast, uv);
  let hx = scrub_height(coast + vec2f(stepM.x, 0.0), uv + vec2f(inv.x, 0.0)).x - scrub_height(coast - vec2f(stepM.x, 0.0), uv - vec2f(inv.x, 0.0)).x;
  let hz = scrub_height(coast + vec2f(0.0, stepM.y), uv + vec2f(0.0, inv.y)).x - scrub_height(coast - vec2f(0.0, stepM.y), uv - vec2f(0.0, inv.y)).x;
  let slope = vec2f(hx, hz) / (2.0 * stepM);
  textureStore(dstTex, vec2i(gid.xy), vec4f(clamp(slope * 0.5 + 0.5, vec2f(0.0), vec2f(1.0)), h.y, 1.0));
}
