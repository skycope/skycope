// The joined frame's only contact with the sea. Everything here wraps
// src/sea-mesh.js and the sea shaders from outside, so Neon's rewrite of
// those files can drop in unchanged. What it does, and why each piece
// exists (each is a seam that the sea's own code should take over later):
//
// 1. joinSeaShader: the surface and sky-bg shaders end in `tonemap(...)`
//    into one LDR colour. In the joined frame the resolve tone-maps once, so
//    the shader's tonemap is swapped for a pass-through that keeps linear
//    HDR (and remembers the proximity it was given), and a new fragment
//    entry adds the motion output, in the core's sign (uvPrev - uvCurr),
//    from the sea's own camera fields (same projection as the core's, see
//    tests/joined-math.test.js). Works on resolved, unminified WGSL.
// 2. createJoinedTarget: a vgpu Target over the core's hdr, motion and depth
//    textures, always loading them, so the sea draws over the shaded land
//    with the land's depth and writes HDR and motion into the same images.
// 3. wrapFrame: a vgpu Frame stand-in handed to seaMesh.encode(). It seeds
//    the transport pass's depth (loads instead of clearing), drops the sea's
//    own sky-bg draw (the joined frame draws its own, so the sky has a switch
//    of its own) and appends the sky-bg to the surface pass.
//
// The sea is not changed: its depth test is "greater" against the land's
// depth, so hidden sea never reaches the fragment stage.

const TONE_RE = /fn (\w*tonemap)\(hdr: vec3f, adapt: f32, proximity: f32\) -> vec3f \{/;
const FRAGMENT_RE = /@fragment\s+fn (\w+)\(((?:[^()]|\([^()]*\))*)\)\s*->\s*((?:@location\(\d+\)\s*)?)([\w<>]+)\s*\{/g;

// Alpha conventions in the joined hdr target (read by the resolve):
//   a > 0        land (core): distance in metres, proximity 1
//   a == 0       core sky
//   -1 <= a < 0  sky-bg: proximity -a
//   a <= -2      sea: proximity -a - 2
const SEA_ALPHA = "-(2.0 + joined_local)";
const SKY_ALPHA = "-max(joined_local, 0.0001)";

function stripIo(params) {
  return params.replace(/@(location|builtin|interpolate)\([^)]*\)\s*/g, "").trim();
}

function swapTone(src) {
  const m = src.match(TONE_RE);
  if (!m) throw new Error("joinSeaShader: no tonemap(hdr, adapt, proximity) definition found");
  const name = m[1];
  const renamed = src.replace(m[0], `fn ${name}_ldr_unused(hdr: vec3f, adapt: f32, proximity: f32) -> vec3f {`);
  return `${renamed}
// joined frame: the resolve tone-maps once; the sea keeps linear HDR.
var<private> joined_local: f32 = 0.0;
fn ${name}(hdr: vec3f, adapt: f32, proximity: f32) -> vec3f {
  joined_local = proximity;
  return max(hdr, vec3f(0.0));
}
`;
}

function demoteFragments(src) {
  let inner = null;
  const out = src.replace(FRAGMENT_RE, (all, name, params, loc, ret) => {
    if (name === "fs_main") {
      inner = { params: stripIo(params), ret };
      return `fn fs_main_joined_inner(${stripIo(params)}) -> ${ret} {`;
    }
    return `fn ${name}(${params}) -> ${loc}${ret} {`;
  });
  if (!inner) throw new Error("joinSeaShader: no @fragment fn fs_main found");
  return { src: out, inner };
}

const SEA_ENTRY = (vsOut, land = false) => `
struct JoinedSeaOut {
  @location(0) hdr: vec4f,
  @location(1) motion: vec4f,
};
// projectCoastPoint (src/sea-mesh-grid.js) without jitter: NDC xy and depth.
fn joined_sea_ndc(p: vec3f, eye: vec3f, f: vec3f, r: vec3f, u: vec3f, aspect: f32, lean: vec2f) -> vec3f {
  let d = p - eye;
  let z = max(dot(d, f), 1e-4);
  return vec3f((1.8 / aspect) * dot(d, r) / z - 2.0 * lean.x / aspect, 1.8 * dot(d, u) / z - 2.0 * lean.y, 0.05 / z);
}
@fragment
fn fs_main(in: ${vsOut}) -> JoinedSeaOut {
  ${land ? "let land_a = joined_land_alpha(in.pos, in.world_pos);\n  if (max(land_a.x, max(land_a.y, land_a.z)) < 0.004) { discard; }" : "let land_a = vec3f(1.0);"}
  let c = fs_main_joined_inner(in);
  let a = joined_sea_ndc(in.world_pos, seaFrame.eye_time.xyz, seaFrame.forward_aspect.xyz, seaFrame.right_near.xyz,
    seaFrame.up_resy.xyz, seaFrame.forward_aspect.w, seaFrame.lean_jitter.xy);
  let b = joined_sea_ndc(in.world_pos, seaFrame.prev_eye_dt.xyz, seaFrame.prev_forward_aspect.xyz, seaFrame.prev_right_pad.xyz,
    seaFrame.prev_up_pad.xyz, seaFrame.prev_forward_aspect.w, seaFrame.prev_lean_pad.xy);
  // Camera motion only: wave heave is not in the vector yet (design section 3).
  let motion = vec4f((b.x - a.x) * 0.5, (a.y - b.y) * 0.5, b.z - a.z, 0.0);
  // The land shows through tinted (fs_land_mul, per channel); the water's
  // own colour already holds its seabed seen through it (bed_colour), so
  // weighting that by the per-channel absorption (red highest) counted the
  // sand twice in red: a brown stain on the wet band, the cat's shadow red.
  let land_w = ${land ? "vec3f(dot(land_a, vec3f(0.2126, 0.7152, 0.0722)))" : "land_a"};
  return JoinedSeaOut(vec4f(max(c.rgb, vec3f(0.0)) * land_w, ${SEA_ALPHA}), motion);
}
${land ? `@fragment
fn fs_land_mul(in: ${vsOut}) -> @location(0) vec4f {
  return vec4f(1.0 - joined_land_alpha(in.pos, in.world_pos), 1.0);
}` : ""}
`;

const SKY_ENTRY = `
struct JoinedSkyOut {
  @location(0) hdr: vec4f,
  @location(1) motion: vec4f,
};
fn joined_view_ray(uv: vec2f, aspect: f32, pointer: vec2f, azimuth: f32, pitch: f32) -> vec3f {
  let screen = (vec2f(uv.x, 1.0 - uv.y) - 0.5) * vec2f(aspect, 1.0);
  let lean = (pointer - 0.5) * vec2f(0.014, 0.009);
  let heading = vec3f(sin(azimuth), 0.0, cos(azimuth));
  let right = vec3f(heading.z, 0.0, -heading.x);
  let forward = heading * cos(pitch) + vec3f(0.0, 1.0, 0.0) * sin(pitch);
  return normalize(forward * 0.9 + right * (screen.x + lean.x) + cross(forward, right) * (screen.y + lean.y));
}
fn joined_view_uv(ray: vec3f, aspect: f32, pointer: vec2f, azimuth: f32, pitch: f32) -> vec2f {
  let lean = (pointer - 0.5) * vec2f(0.014, 0.009);
  let heading = vec3f(sin(azimuth), 0.0, cos(azimuth));
  let right = vec3f(heading.z, 0.0, -heading.x);
  let forward = heading * cos(pitch) + vec3f(0.0, 1.0, 0.0) * sin(pitch);
  let up = cross(forward, right);
  let screen = vec2f(dot(ray, right), dot(ray, up)) * 0.9 / max(dot(ray, forward), 1e-4) - lean;
  return vec2f(screen.x / aspect + 0.5, 0.5 - screen.y);
}
// The background over the 16 x 16 pixel tiles where the land left sky
// (sky-tiles.wgsl), one instance per tile: each run of open tiles along a
// row is one quad, drawn by the instance of its first tile; the rest get a
// zero-area quad. The same uv at every pixel as the full-screen triangle, so
// the same picture; tiles with no sky are never touched by the pass.
@group(0) @binding(41) var skyTiles: texture_2d<u32>;
@vertex
fn vs_sky_tiles(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> JOINED_VS_OUT {
  let grid = textureDimensions(skyTiles);
  let tile = vec2u(ii % grid.x, ii / grid.x);
  let none = JOINED_VS_OUT(vec4f(2.0, 2.0, 0.0, 1.0), vec2f(0.0));
  if (textureLoad(skyTiles, tile, 0).r == 0u) { return none; }
  if (tile.x > 0u && textureLoad(skyTiles, tile - vec2u(1u, 0u), 0).r != 0u) { return none; }
  var end = tile.x + 1u;
  while (end < grid.x && textureLoad(skyTiles, vec2u(end, tile.y), 0).r != 0u) { end++; }
  var corners = array<vec2f, 6>(vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(0.0, 1.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0), vec2f(0.0, 1.0));
  let c = corners[vi];
  let px = vec2f(mix(f32(tile.x), f32(end), c.x), f32(tile.y) + c.y) * 16.0;
  let uv = min(px, atmosphere.resolution) / atmosphere.resolution;
  return JOINED_VS_OUT(vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0), uv);
}
@fragment
fn fs_main(@location(0) uv: vec2f) -> JoinedSkyOut {
  let c = fs_main_joined_inner(uv);
  let aspect = atmosphere.resolution.x / atmosphere.resolution.y;
  let ray = joined_view_ray(uv, aspect, atmosphere.pointer, atmosphere.flight.w, atmosphere.pitch);
  // atmosphere.previous: last frame's azimuth, pitch and pointer. A direction
  // only rotates with the camera, so the sky moves by the turn alone.
  let uv_prev = joined_view_uv(ray, aspect, atmosphere.previous.zw, atmosphere.previous.x, atmosphere.previous.y);
  return JoinedSkyOut(vec4f(max(c.rgb, vec3f(0.0)), ${SKY_ALPHA}), vec4f(uv_prev - uv, 0.0, 0.0));
}
`;

// The sea's analytic boulders hide water by painting sky (rock_hides): right
// when the land was a separate layer drawn over the sea, wrong here, where
// the land's real boulders hide the water by depth and the analytic shapes
// stick out past the meshes as sky-coloured patches. Calls become false.
const HIDES_CALL = /(?<!fn )\b\w*rock_hides\(/g;
const NO_HIDES = `
fn joined_rock_hides_off(eye: vec3f, ray: vec3f, distance: f32, slots: vec2u, grid: texture_2d<u32>, rocks: texture_2d<f32>) -> bool {
  return false;
}
`;

// Land blend (coast and rock buckets; src/sea-mesh.js `landBlend`): the
// water over the land as the live water does it (ocean.wgsl, unified path):
// path = land distance - water distance along the ray, per-channel
// transmission exp(-path * (3.1, 1.05, 0.76)) times (1 - Fresnel), faded in
// over a rim of 1.6 pixel footprints (6 mm to 4.2 cm). a = fade * (1 - T):
// fs_main writes water * a (added), fs_land_mul writes 1 - a (multiplied).
// The vertex stage moves the water 4.2 cm toward the eye so fragments just
// behind the land survive the depth test and the rim can fade them.
const VERTEX_RE = /@vertex\s+fn vs_main\(((?:[^()]|\([^()]*\))*)\)\s*->\s*(\w+)\s*\{/;
// How thick the water must be before it mirrors fully (m). Over the sand a
// film that thin is no water to the eye; over a swimming body it is the sea
// at its waterline, so near the cat (wake row texels 0, 1: body x, z,
// heading, immersion; speed, half length, radius) it mirrors from a few mm.
const FILM_SEA = `
fn joined_film(xz: vec2f) -> f32 { return 0.05; }
`;
const FILM_WAKE = `
fn joined_film(xz: vec2f) -> f32 {
  let body = catWake[0u];
  if (body.w <= 0.01) { return 0.05; }
  let motion = catWake[1u];
  let fwd = vec2f(sin(body.z), cos(body.z));
  let q = xz - body.xy;
  let u = dot(q, fwd);
  let off = vec2f(u - clamp(u, -motion.y, motion.y), dot(q, vec2f(fwd.y, -fwd.x)));
  let near = 1.0 - smoothstep(0.03, 0.14, length(off) - max(motion.z, 0.008));
  return mix(0.05, 0.004, near * body.w);
}
`;
function landPieces(src, vsOut, wake = false) {
  const foot = src.match(/fn (\w*sea_footprint)\(/)?.[1];
  if (!foot) throw new Error("joinSeaShader: sea_footprint not found for the land blend");
  const shore = src.match(/fn (\w*shore_metrics)\(/)?.[1];
  const bed = src.match(/fn (\w*seabed_depth)\(/)?.[1];
  if (!shore || !bed) throw new Error("joinSeaShader: shore_metrics / seabed_depth not found for the land blend");
  const vm = src.match(VERTEX_RE);
  if (!vm) throw new Error("joinSeaShader: @vertex fn vs_main not found for the land blend");
  const params = vm[1];
  const names = stripIo(params).split(",").map((p) => p.split(":")[0].trim()).filter(Boolean);
  const out = src.replace(vm[0], `fn vs_main_joined_inner(${stripIo(params)}) -> ${vm[2]} {`);
  return out + (wake ? FILM_WAKE : FILM_SEA) + `
@group(0) @binding(40) var landDepthTex: texture_depth_2d;
@vertex
fn vs_main(${params}) -> ${vm[2]} {
  var o = vs_main_joined_inner(${names.join(", ")});
  o.pos.z = min(o.pos.z * o.pos.w / max(o.pos.w - 0.042, 1e-3), o.pos.w);
  return o;
}
fn joined_land_alpha(pos: vec4f, p: vec3f) -> vec3f {
  let rel = p - seaFrame.eye_time.xyz;
  let dist = max(length(rel), 1e-4);
  let dir = rel / dist;
  let fwd = seaFrame.forward_aspect.xyz;
  let dims = vec2i(textureDimensions(landDepthTex));
  let d = textureLoad(landDepthTex, clamp(vec2i(pos.xy), vec2i(0), dims - 1), 0);
  if (d <= 0.0) { return vec3f(1.0); }
  let land = (seaFrame.right_near.w / d) / max(dot(dir, fwd), 1e-3);
  let path = land - dist;
  let fp = ${foot}(dir, dist, fwd, seaFrame.right_near.xyz, seaFrame.up_resy.xyz, seaFrame.up_resy.w);
  let rim = clamp(max(length(fp[0]), length(fp[1])) * 1.6, 0.006, 0.042);
  let incidence = clamp(-dir.y, 0.0, 1.0);
  // The mirror grows with the water's thickness over its first 5 cm: a film
  // lying flush with the sand (the swash zone) must not show as opaque water
  // at grazing angles (it did, cut to a sawtooth by the mesh's inland culling).
  let mirror = 0.98 * pow(1.0 - incidence, 5.0) * smoothstep(0.0, joined_film(p.xz), path);
  let t = exp(-max(path, 0.0) * vec3f(3.1, 1.05, 0.76)) * (1.0 - mirror);
  // Over deeper land the water turns opaque (its own seabed shading), well
  // before the island's ground mesh ends underwater in a stepped edge that
  // see-through water would show.
  let landY = seaFrame.eye_time.y + dir.y * land;
  // Only the ground, at or under the sea's own seabed, goes opaque: what
  // stands above that bed (a penguin's feet, a seal's flank, a stone) stays
  // seen through the water (photo 41), not cut flat at the surface.
  let hit = seaFrame.eye_time.xyz + dir * land;
  let bm = ${shore}(hit.xz);
  let bedY = -${bed}(max(0.0, bm.x), bm.w);
  let deep = smoothstep(0.02, 0.12, -landY) * (1.0 - smoothstep(0.04, 0.12, landY - bedY));
  return mix(smoothstep(-rim, rim, path) * (1.0 - t), vec3f(1.0), deep);
}
`;
}

// The wake bucket under the land blend: its shader already samples 16
// textures (the core limit), so landDepthTex would be the 17th. The wake row
// (src/wake.js, 128 x vec4f) moves from a texture to a storage buffer of the
// same binding and name; wake.wgsl's functions keep their shape, their
// texture parameter becomes an unused u32 and each read indexes the buffer.
// Only this joined copy changes: live's paths keep the texture.
const WAKE_DECL = /(@group\(0\)\s*@binding\(\d+\)\s*)var\s+catWake\s*:\s*texture_2d<f32>\s*;/;
const WAKE_LOAD = /textureLoad\(wake,\s*vec2i\(([^()]*),\s*0\),\s*0\)/g;
function wakeFromBuffer(src) {
  const decl = src.match(WAKE_DECL);
  if (!decl) throw new Error("joinSeaShader: catWake texture not found for the wake buffer");
  let out = src.replace(WAKE_DECL, "@@WAKE_DECL@@");
  out = out.replace(/\bcatWake\b/g, "0u");
  out = out.replace("@@WAKE_DECL@@", `${decl[1]}var<storage, read> catWake: array<vec4f>;`);
  out = out.replace(/\bwake\s*:\s*texture_2d<f32>/g, "wake: u32");
  out = out.replace(WAKE_LOAD, "catWake[u32($1)]");
  if (/textureLoad\(wake\b|textureDimensions\(wake\b/.test(out)) throw new Error("joinSeaShader: a wake read was not rewritten");
  return out;
}

// Keep joined-only lighting compiled out of the standalone sea.
function joinedWater(src) {
  return src.replace(/(const \w*JOINED_WATER: bool = )false/, "$1true");
}

// kind: "surface" (open, coast, rock, wake) or "skyBg". The joined entry
// keeps the name fs_main (draws may ask for it by name); the original body
// becomes fs_main_joined_inner.
export function joinSeaShader(wgsl, kind) {
  const wake = kind === "surfaceLandWake";
  if (wake) { wgsl = wakeFromBuffer(wgsl); kind = "surfaceLand"; }
  wgsl = joinedWater(wgsl);
  const unhidden = HIDES_CALL.test(wgsl) ? wgsl.replace(HIDES_CALL, "joined_rock_hides_off(") + NO_HIDES : wgsl;
  HIDES_CALL.lastIndex = 0;
  const toned = swapTone(unhidden);
  const { src, inner } = demoteFragments(toned);
  if (kind === "skyBg") {
    // The resolver may rename the vertex output struct: take it from vs_main.
    const vsOut = src.match(/fn vs_main\((?:[^()]|\([^()]*\))*\)\s*->\s*(\w+)/)?.[1];
    if (!vsOut) throw new Error("joinSeaShader: sky background vs_main not found");
    return src + SKY_ENTRY.replaceAll("JOINED_VS_OUT", vsOut);
  }
  const land = kind === "surfaceLand";
  const vsOut = inner.params.split(":")[1]?.trim();
  if (!vsOut) throw new Error("joinSeaShader: fs_main has no VsOut parameter");
  if (!new RegExp(`struct ${vsOut}\\s*\\{[^}]*world_pos`).test(src)) {
    throw new Error(`joinSeaShader: ${vsOut} has no world_pos`);
  }
  return (land ? landPieces(src, vsOut, wake) : src) + SEA_ENTRY(vsOut, land);
}

// Resolved sea shader set ({displace, transport, surfaceOpen, surfaceCoast,
// surfaceRock, surface, depthSeed, skyBg}) -> the joined set. Displace
// and the depth seed are untouched.
export function joinSeaShaders(shaders, { landBlend = false } = {}) {
  const near = landBlend ? "surfaceLand" : "surface";
  return {
    ...shaders,
    transport: shaders.transport && joinedWater(shaders.transport),
    surfaceOpen: shaders.surfaceOpen && joinSeaShader(shaders.surfaceOpen, "surface"),
    surfaceCoast: shaders.surfaceCoast && joinSeaShader(shaders.surfaceCoast, near),
    surfaceRock: shaders.surfaceRock && joinSeaShader(shaders.surfaceRock, near),
    surface: joinSeaShader(shaders.surface, landBlend ? "surfaceLandWake" : "surface"),
    skyBg: joinSeaShader(shaders.skyBg, "skyBg"),
  };
}

let identitySeed = 0x6a0000;
function facet(texture, format, size) {
  return {
    format,
    gpu: texture,
    view: texture.createView(),
    size,
    sampleCount: 1,
    resourceIdentity: { kind: "texture", id: identitySeed++ },
    createView: (d) => texture.createView(d),
  };
}

// A vgpu Target over the core's screen images. getTextures() returns the
// core's current { hdrTex, motionTex, depthTex, width, height }; facets are
// rebuilt when the core resizes.
export function createJoinedTarget(getTextures) {
  let key = null;
  let colors = null;
  let depth = null;
  let size = [1, 1];
  const identity = { kind: "render-target", id: identitySeed++ };
  function sync() {
    const t = getTextures();
    if (t.hdrTex === key) return;
    key = t.hdrTex;
    size = [t.width, t.height];
    colors = [facet(t.hdrTex, "rgba16float", size), facet(t.motionTex, "rgba16float", size)];
    depth = facet(t.depthTex, "depth32float", size);
  }
  return {
    get gpu() { sync(); return colors[0].gpu; },
    get size() { sync(); return size; },
    get texelSize() { sync(); return [1 / size[0], 1 / size[1]]; },
    get color() { sync(); return colors[0]; },
    get colors() { sync(); return colors; },
    get depth() { sync(); return depth; },
    get format() { return "rgba16float"; },
    get sampleCount() { return 1; },
    clearColor: [0, 0, 0, 0],
    get resourceIdentity() { return identity; },
    resize() {},
    onDestroy() { return () => {}; },
    read() { throw new Error("joined target: read the core's textures instead"); },
    readFloats() { throw new Error("joined target: read the core's textures instead"); },
    renderPassDescriptor() {
      sync();
      return {
        label: "joined-sea-surface",
        colorAttachments: colors.map((c) => ({ view: c.view, loadOp: "load", storeOp: "store" })),
        depthStencilAttachment: { view: depth.view, depthLoadOp: "load", depthStoreOp: "store" },
      };
    },
  };
}

// The transport target with its depth loaded (seeded from the land) rather
// than cleared. Colours still clear to 0 (the valid-weight convention).
function seededTarget(transportTarget) {
  return new Proxy(transportTarget, {
    get(t, prop) {
      if (prop === "renderPassDescriptor") {
        return (opts = {}) => {
          const d = t.renderPassDescriptor({ ...opts, preserve: false });
          const ds = { ...d.depthStencilAttachment, depthLoadOp: "load" };
          delete ds.depthClearValue;
          return { ...d, depthStencilAttachment: ds };
        };
      }
      const v = Reflect.get(t, prop, t);
      return typeof v === "function" ? v.bind(t) : v;
    },
  });
}

// Wraps a vgpu frame for seaMesh.encode(). opts:
//   transportTarget, output: the sea's transport target and the joined target
//   seeded: transport depth was seeded this frame (load it)
//   surface: draw the sea's surface buckets
//   transport: run the transport pass
//   afterSurface(pass): extra draws at the end of the surface pass (sky-bg)
//   timed(name, target): optional timer wrapper ({ target, timer })
export function wrapFrame(f, { transportTarget, output, seeded, surface = true, transport = true, afterSurface = null }) {
  return {
    pass(opts, body) {
      const target = opts.target ?? opts;
      if (target === transportTarget) {
        if (!transport) return;
        const t = seeded ? seededTarget(transportTarget) : transportTarget;
        const o = seeded ? { ...opts, target: t, clearDepth: undefined } : opts;
        if (seeded) delete o.clearDepth;
        f.pass(o, body);
        return;
      }
      if (target === output) {
        const o = { ...opts };
        delete o.clear;
        delete o.clearDepth;
        o.clear = false;
        f.pass(o, (p) => {
          const filtered = {
            draw(drawable, callOpts) {
              const label = String(drawable.label ?? "");
              if (label.includes("sky-bg")) return; // the joined frame draws its own
              // The sea's own depth seed copies the land's depth into the
              // pass's depth; here that depth already is the land's (and is
              // the attachment, so it cannot also be sampled).
              if (label.includes("depth-seed")) return;
              if (!surface) return;
              p.draw(drawable, callOpts);
            },
            bundles: (...b) => p.bundles(...b),
            occlusion: (...a) => p.occlusion(...a),
            get target() { return p.target; },
          };
          body(filtered);
          afterSurface?.(p);
        });
        return;
      }
      f.pass(opts, body);
    },
  };
}
