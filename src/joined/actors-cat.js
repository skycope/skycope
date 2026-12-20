// The cat in the joined frame. Behaviour and pose are the game's own: the
// walker (walker.js) moves it and cat.js poses its skeleton, LOD, wetness
// and shadow camera, exactly as landscape.js drives them. Only the drawing
// is new (shaders/actor-cat.wgsl), into the core's hdr, motion and depth,
// before the sea:
//
//   1. the cat's own sun map (256², the coarse mesh), when the sun is up
//   2. its shadow and contact on the ground: multiplies the land's hdr
//      inside a scissor round the patch (cat-ground.js createContactShadow)
//   3. the see-through silhouette's mask, where plants or ground hide it
//   4. the coat (per pixel near, painted per vertex farther), with motion
//   5. the fur shells, blended
//   6. after the resolve: the silhouette's colour over the mask, in display
//      space as the live game draws it (toneMapped false, blended over the
//      tonemapped, sRGB-encoded land)
//
// The cat lives in coast metres under an unmirrored group, so its bone
// matrices are coast space, the core's space.
import * as THREE from "three";
import { createCat } from "../cat.js";
import { CAT_SCALE, HEAD, HEAD_SCALE } from "../cat-rig.js"; // traces:
import { CAT_SKY } from "../cat-ground.js"; // traces:
import { CAT_SEA } from "../cat-coat.js"; // traces:
import { landPaw } from "../paw-contact.js"; // traces:
import { LOFT, MUZZLE, NOSE, NOSE_RADII } from "../cat-body.js";
import { createWalker } from "../walker.js";
import { ISLAND_WORLD } from "../world.js";
import { createSea } from "../sea-surface.js";
import { createWaveModes } from "../wave-modes.js";
import { createWake } from "../wake.js";
import { swellUniform } from "../swell.js";
import { evalSkySH } from "../core/lighting.js";
import { buildCameraMatrices, CAMERA_FOV_DEG } from "../core/cameras.js";
import { SAND_TINT } from "../land-field.js";

const FLOATS_PER_VERTEX = 32;
const U_FLOATS = 80;
const CAT_MAP = 256;
const IDLE = { move: [0, 0], run: false, jump: false };
// After a move (a view change, a teleport) the cat stands this long at the
// new spot before it is drawn: its paws planted, springs at rest, afloat in
// deep water, as a cat that has been there a while (cat.js and walker.js
// carry both from frame to frame).
const SETTLE = { seconds: 1.5, dt: 1 / 30 };
const smooth = (x, a, b) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const v3 = (a) => `vec3f(${a.map((x) => x.toFixed(6)).join(", ")})`;

// Offset of every coat noise field (metres): which tufts part where.
const COAT_SEED = [0.37, -0.21, 0.53];

export function catShaderHeader() {
  return `
const CAT_HEAD = ${v3(HEAD)};
const CAT_HEAD_SCALE: f32 = ${HEAD_SCALE.toFixed(6)};
const CAT_MUZZLE: f32 = ${MUZZLE.toFixed(6)};
const CAT_NOSE = ${v3(NOSE)};
const CAT_NOSE_RADII = ${v3(NOSE_RADII)};
const CAT_LOFT: f32 = ${LOFT.toFixed(6)};
const CAT_COAT_SEED = ${v3(COAT_SEED)};
`;
}

// Bind-pose vertex data, one CatVertex (8 vec4) per vertex.
export function packCatVertices(g) {
  const a = g.attributes;
  const n = a.position.count;
  const out = new Float32Array(n * FLOATS_PER_VERTEX);
  const put = (attr, i, o, size) => { for (let c = 0; c < size; c++) out[o + c] = attr.getComponent(i, c); };
  for (let i = 0; i < n; i++) {
    const o = i * FLOATS_PER_VERTEX;
    put(a.position, i, o, 3);
    put(a.normal, i, o + 4, 3);
    put(a.skinIndex, i, o + 8, 4);
    put(a.skinWeight, i, o + 12, 4);
    put(a.coat, i, o + 16, 4);
    put(a.region, i, o + 20, 4);
    put(a.furInfo, i, o + 24, 4);
    put(a.comb, i, o + 28, 3);
  }
  return out;
}

// Build the cat with the game's code, and a walker to stand it on the
// island (obstacles: the forest's, as the core packs it).
export function createCatActor(device, { shader, core, obstacles, seed = 1847, canvasFormat = "bgra8unorm" }) {
  const U = globalThis.GPUBufferUsage, T = globalThis.GPUTextureUsage, S = globalThis.GPUShaderStage;
  const group = new THREE.Group();
  const sunLight = new THREE.DirectionalLight(0xffffff, 1); // traces: whiskerLight reads the scene's sun
  group.add(sunLight); // traces:
  const cat = createCat(group, { sync: true, drawsWhiskers: true }); // traces:
  const debug = cat.root.userData.debug;
  const uniforms = debug.uniforms;
  // The game bakes the per-vertex coat with WebGL (cat.js renderShadow);
  // here it is baked on the GPU below. cat.js only asks that it exists.
  uniforms.catBodyColours.value = true;
  uniforms.catShellColours.value = true;
  const skinned = debug.meshes[0];
  const shellMesh = debug.meshes[1];
  const skeleton = skinned.skeleton;
  const lods = debug.lods;
  const contact = group.children.find((o) => o.material?.uniforms?.catBody);
  // traces: cat.js's own three.js objects for prints, dust, splash and whiskers.
  const printGlow = group.children.find((o) => o.isInstancedMesh && o !== cat.prints.mesh && o.geometry === cat.prints.mesh.geometry) ?? null;
  const dustPoints = group.children.find((o) => o.isPoints && o.geometry?.attributes?.birth && !o.material?.defines?.WATER) ?? null;
  const splashPoints = group.children.find((o) => o.isPoints && o.geometry?.attributes?.birth && o.material?.defines?.WATER !== undefined) ?? null;
  let whiskerLines = null;
  // The see-through silhouette's material: cat.js sets its colour each frame.
  let ghostMat = null;
  cat.root.traverse((o) => {
    if (o.material?.depthFunc === THREE.GreaterDepth && o.material.transparent) ghostMat = o.material;
    if (o.isLineSegments) whiskerLines = o;
  });
  const headBone = skeleton.bones.find((bone) => bone.name === "head") ?? null;
  const traceObjects = { prints: cat.prints, printGlow, dustPoints, splashPoints, whiskerLines, headBone, legs: debug.legs };

  const modes = createWaveModes(seed);
  const sea = createSea(seed, modes.data);
  const wake = createWake();
  // The island as the game's walker knows it, with the spawn movable: the
  // game's own teleport (walker.home) then places the cat anywhere.
  const spot = { x: 0, z: 0, heading: 0 };
  const world = { ...ISLAND_WORLD, get spawn() { return spot; } };
  const walker = createWalker(obstacles, sea, wake, world);
  // traces: paw contact state (paw-contact.js) for prints, dust and shallow splashes.
  const pawState = { walker, wake, pawWet: 0, time: 0, landscape: { addPrint: (p) => cat.prints.add(p) } };
  const onStep = (leg, x, z, heading, front, gait, silent = true) => landPaw(pawState, leg, x, z, heading, front, gait, silent);
  let wind = [4, 2];
  let swell = swellUniform(seed, wind);
  // The walker's sea runs on the frame's clock, so a swimming cat rides the
  // waves the joined sea draws.
  let clock = 0;
  const tick = (t) => { clock = t; modes.update(t, wind); sea.set(t, swell, wind); wake.tick(t); };

  // ---- GPU resources ----
  const buffer = (size, usage, data) => {
    const b = device.createBuffer({ size: Math.ceil(size / 4) * 4, usage: usage | U.COPY_DST });
    if (data) device.queue.writeBuffer(b, 0, data);
    return b;
  };
  const meshes = {};
  for (const name of ["mid", "far"]) {
    const g = lods[name];
    const data = packCatVertices(g);
    const index = Uint32Array.from(g.index.array);
    meshes[name] = {
      geometry: g,
      verts: buffer(data.byteLength, U.STORAGE, data),
      index: buffer(index.byteLength, U.INDEX, index),
      count: index.length,
      vertexCount: g.attributes.position.count,
      baked: buffer(g.attributes.position.count * 16, U.STORAGE),
    };
  }
  const boneCount = skeleton.bones.length;
  const bones = buffer(boneCount * 64, U.STORAGE);
  const prevBones = buffer(boneCount * 64, U.STORAGE);
  const boneData = new Float32Array(boneCount * 16);
  const prevData = new Float32Array(boneCount * 16);
  let havePrev = false;
  const catU = buffer(U_FLOATS * 4, U.UNIFORM);
  const u = new Float32Array(U_FLOATS);
  const catMapTex = device.createTexture({ label: "cat-map", size: [CAT_MAP, CAT_MAP], format: "depth32float", usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING });
  const catMapView = catMapTex.createView();
  const dummyDepth = device.createTexture({ label: "cat-dummy-depth", size: [1, 1], format: "depth32float", usage: T.TEXTURE_BINDING | T.RENDER_ATTACHMENT });
  const dummyView = dummyDepth.createView();
  const cmp = device.createSampler({ compare: "less-equal", minFilter: "linear", magFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });

  const module = device.createShaderModule({ label: "actor-cat", code: catShaderHeader() + shader });
  const VF = S.VERTEX | S.FRAGMENT;
  const layout = device.createBindGroupLayout({
    label: "actor-cat",
    entries: [
      { binding: 0, visibility: VF, buffer: { type: "uniform" } },
      { binding: 1, visibility: VF, buffer: { type: "uniform" } },
      { binding: 2, visibility: S.VERTEX, buffer: { type: "read-only-storage" } },
      { binding: 3, visibility: S.VERTEX, buffer: { type: "read-only-storage" } },
      { binding: 4, visibility: S.VERTEX, buffer: { type: "read-only-storage" } },
      { binding: 5, visibility: S.VERTEX, buffer: { type: "read-only-storage" } },
      { binding: 6, visibility: S.FRAGMENT, texture: { sampleType: "depth", viewDimension: "2d-array" } },
      { binding: 7, visibility: VF, sampler: { type: "comparison" } },
      { binding: 8, visibility: VF, texture: { sampleType: "depth" } },
      { binding: 9, visibility: S.FRAGMENT, texture: { sampleType: "uint" } },
      { binding: 10, visibility: S.FRAGMENT, texture: { sampleType: "depth" } },
    ],
  });
  const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
  const front = { topology: "triangle-list", cullMode: "back", frontFace: "cw" };
  const alphaBlend = {
    color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
    alpha: { srcFactor: "zero", dstFactor: "one", operation: "add" },
  };
  const mk = (label, vs, fs, targets, depth, primitive = front) => device.createRenderPipeline({
    label: `actor-cat-${label}`, layout: pipelineLayout,
    vertex: { module, entryPoint: vs },
    fragment: fs ? { module, entryPoint: fs, targets } : undefined,
    primitive,
    depthStencil: depth,
  });
  const HDR = "rgba16float";
  const pipes = {
    cast: mk("cast", "vs_cast", null, [], { format: "depth32float", depthWriteEnabled: true, depthCompare: "less" }, { topology: "triangle-list", cullMode: "none" }),
    ground: mk("ground", "vs_ground", "fs_ground", [{
      format: HDR,
      blend: { color: { srcFactor: "dst", dstFactor: "zero", operation: "add" }, alpha: { srcFactor: "zero", dstFactor: "one", operation: "add" } },
    }], undefined, { topology: "triangle-list" }),
    ghost: mk("ghost", "vs_ghost", "fs_ghost", [{ format: "r8unorm" }],
      { format: "depth32float", depthWriteEnabled: false, depthCompare: "less" }),
    body: mk("body", "vs_body", "fs_body", [{ format: HDR }, { format: HDR }, { format: "r8unorm" }],
      { format: "depth32float", depthWriteEnabled: true, depthCompare: "greater" }),
    shell: mk("shell", "vs_shell", "fs_shell", [{ format: HDR, blend: alphaBlend }, { format: HDR, writeMask: 0 }, { format: "r8unorm", writeMask: 0 }],
      { format: "depth32float", depthWriteEnabled: false, depthCompare: "greater" }),
  };

  // The silhouette's colour over its mask, after the resolve (display space).
  const ghostModule = device.createShaderModule({ label: "actor-cat-ghost-show", code: /* wgsl */ `
    @group(0) @binding(0) var mask: texture_2d<f32>;
    @group(0) @binding(1) var lin: sampler;
    struct G { colour: vec4f, size: vec4f } // rgb: colour (sRGB-encoded), a: opacity; xy: output size
    @group(0) @binding(2) var<uniform> g: G;
    @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
      var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
      return vec4f(p[i], 0.0, 1.0);
    }
    @fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
      // A thin outline over a faint fill: a filled pale shape read as a
      // hole in the leaves (Sky, 18 Dec).
      let uv = pos.xy / g.size.xy;
      let m = textureSampleLevel(mask, lin, uv, 0.0).r;
      if (m < 0.004) { discard; }
      let px = 1.5 / g.size.xy;
      let around = min(min(textureSampleLevel(mask, lin, uv + vec2f(px.x, 0.0), 0.0).r, textureSampleLevel(mask, lin, uv - vec2f(px.x, 0.0), 0.0).r),
                       min(textureSampleLevel(mask, lin, uv + vec2f(0.0, px.y), 0.0).r, textureSampleLevel(mask, lin, uv - vec2f(0.0, px.y), 0.0).r));
      let rim = clamp((m - around) * 2.5, 0.0, 1.0);
      return vec4f(g.colour.rgb, g.colour.a * m * (0.12 + 0.88 * rim));
    }` });
  const ghostShow = device.createRenderPipeline({
    label: "actor-cat-ghost-show", layout: "auto",
    vertex: { module: ghostModule, entryPoint: "vs" },
    fragment: { module: ghostModule, entryPoint: "fs", targets: [{ format: canvasFormat, blend: alphaBlend }] },
    primitive: { topology: "triangle-list" },
  });
  const ghostU = buffer(32, U.UNIFORM);
  const ghostData = new Float32Array(8);
  const linear = device.createSampler({ minFilter: "linear", magFilter: "linear" });
  const encode8 = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

  // Bake the coat per vertex, once (bakeShellColours, COAT_FILTERED).
  {
    const bake = device.createComputePipeline({ label: "actor-cat-bake", layout: "auto", compute: { module, entryPoint: "cs_bake" } });
    const enc = device.createCommandEncoder({ label: "actor-cat-bake" });
    const pass = enc.beginComputePass();
    pass.setPipeline(bake);
    for (const m of Object.values(meshes)) {
      pass.setBindGroup(0, device.createBindGroup({ layout: bake.getBindGroupLayout(0), entries: [
        { binding: 11, resource: { buffer: m.verts } }, { binding: 12, resource: { buffer: m.baked } },
      ] }));
      pass.dispatchWorkgroups(Math.ceil(m.vertexCount / 64));
    }
    pass.end();
    device.queue.submit([enc.finish()]);
  }

  // Bind groups follow the core's textures (they change on resize).
  let groups = null, groupsKey = null, maskTex = null;
  function bindGroups() {
    const tex = core.textures;
    if (groups && groupsKey === tex.depthTex) return groups;
    groupsKey = tex.depthTex;
    maskTex?.destroy();
    maskTex = device.createTexture({ label: "cat-ghost-mask", size: [core.width, core.height], format: "r8unorm", usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING });
    const frameBuf = core.buffers.frameUniforms;
    const sun = tex.shadowTex.createView({ dimension: "2d-array" });
    const vis = tex.visTex.createView();
    const make = (m, catMap, sceneDepth) => device.createBindGroup({ layout, entries: [
      { binding: 0, resource: { buffer: frameBuf } },
      { binding: 1, resource: { buffer: catU } },
      { binding: 2, resource: { buffer: m.verts } },
      { binding: 3, resource: { buffer: bones } },
      { binding: 4, resource: { buffer: prevBones } },
      { binding: 5, resource: { buffer: m.baked } },
      { binding: 6, resource: sun },
      { binding: 7, resource: cmp },
      { binding: 8, resource: catMap },
      { binding: 9, resource: vis },
      { binding: 10, resource: sceneDepth },
    ] });
    groups = {
      cast: make(meshes.far, dummyView, dummyView),
      ground: make(meshes.far, catMapView, tex.depthTex.createView()),
      mid: make(meshes.mid, catMapView, dummyView),
      far: make(meshes.far, catMapView, dummyView),
      hdr: tex.hdrTex.createView(),
      motion: tex.motionTex.createView(),
      depth: tex.depthTex.createView(),
      mask: maskTex.createView(),
    };
    groups.show = device.createBindGroup({ layout: ghostShow.getBindGroupLayout(0), entries: [
      { binding: 0, resource: groups.mask }, { binding: 1, resource: linear },
      { binding: 2, resource: { buffer: ghostU } },
    ] });
    return groups;
  }

  // ---- Placing and stepping the cat ----
  // driven: the walker owns the cat (joined.html walks it); otherwise the
  // view's cat point places it. hold: neither (QA puts it somewhere).
  const state = {
    visible: false, placedAt: null, input: IDLE, ghostLevel: 1, shells: true, ghost: true, ground: true,
    swimShadow: true,
    hold: false, driven: false, forceWet: null, scissor: null, bodyMesh: "mid", baked: 0, shellCount: 0, castOn: false,
  };

  const sunV = new THREE.Vector3(), eyeV = new THREE.Vector3();
  // The light cat.update was last given (a settle reuses it).
  let light = {
    night: 0, bounce: [0, 0, 0], direct: 1, sun: sunV.set(0.4, 0.8, 0.4).normalize(), sunX: 0.4, sunZ: 0.4, eye: eyeV,
    pixelScale: 900, wind: [4, 2], rain: 0, aboard: false, lamp: null,
  };
  let pose = walker.cat;
  let advanced = false;

  // Moves the cat, as the game moves it home (walker.home: its state, the
  // follow camera cut), then lets it settle there. view: { yaw, elevation,
  // distance } for the follow camera (default: behind the cat).
  function place(x, z, heading, view = null) {
    spot.x = x; spot.z = z; spot.heading = heading;
    walker.home();
    const cam = walker.camera;
    cam.yaw = view?.yaw ?? heading;
    if (view?.elevation != null) cam.elevation = view.elevation;
    if (view?.distance != null) cam.distance = view.distance;
    // cat.js plants each paw where it last stood and moves stray paws one
    // at a time: after a move of metres the legs reached back to the old
    // spot. Plant them afresh under the body.
    for (const leg of debug.legs) {
      leg.plant = leg.settle = null;
      leg.lastW = leg.underAt = leg.lastPrint = leg.lastPhase = undefined;
      leg.stance = true;
      leg.swing = leg.drop = leg.settleDist = 0;
      leg.under = false;
    }
    // Stand still at the new spot a while (the sea held at this moment).
    pawState.pawWet = 0; // traces:
    tick(clock);
    for (let t = 0; t < SETTLE.seconds; t += SETTLE.dt) {
      const p = walker.update(SETTLE.dt, IDLE, null);
      cat.update(p, SETTLE.dt, clock, walker.surface, () => 1, light, wake);
    }
    walker.events.length = 0; // traces:
    pose = walker.cat;
    state.placedAt = [x, z, heading];
    havePrev = false;
  }

  // One step of the walker (the frame's clock, the page's keys). The frame
  // calls it first when the walker owns the cat, as its camera follows.
  // Optional swellNow/windNow lock the walker's sea to the exact wave clock
  // of the sea mesh, swash and spray; optional waveHits receives cat hits.
  function advance(dt, time, swellNow = null, windNow = null, waveHits = null) {
    if (windNow) wind = windNow;
    if (swellNow) swell = swellNow;
    tick(time);
    pose = walker.update(dt, state.input, null);
    // traces: handle walker landing, plunge and wave-hit events as main.js does.
    pawState.time = time;
    for (const event of walker.events.splice(0)) {
      if (event.type === "splash") {
        const strength = Math.min(1.5, event.speed / 3);
        wake.ring(pose.x, pose.z, 0.6 + strength);
        cat.splash(time, strength, pose.waterY);
        if (waveHits && Number.isFinite(pose.waterY)) {
          waveHits.record({
            kind: "cat-splash",
            x: pose.x,
            y: pose.waterY,
            z: pose.z,
            time,
            strength,
            dx: Math.sin(pose.heading),
            dz: Math.cos(pose.heading),
            radius: 0.22,
            sourceId: "cat",
          });
        }
      } else if (event.type === "wave-hit") {
        if (waveHits) {
          const fl = Math.hypot(event.flowX, event.flowZ) || 1;
          waveHits.record({
            kind: "cat-wave",
            x: event.x,
            y: event.y,
            z: event.z,
            time,
            strength: event.strength,
            dx: event.flowX / fl,
            dz: event.flowZ / fl,
            radius: 0.2,
            sourceId: "cat",
          });
        }
      } else if (event.type === "land") {
        let kind = 2;
        const sin = Math.sin(pose.heading), cos = Math.cos(pose.heading);
        for (const front of [true, false])
          for (const side of [-1, 1]) {
            const across = side * 0.03 * CAT_SCALE;
            const along = (front ? 0.12 : -0.1) * CAT_SCALE;
            kind = onStep(
              side < 0 ? "l" : "r",
              pose.x + cos * across + sin * along,
              pose.z - sin * across + cos * along,
              pose.heading, front, { side: -side, speed: 1 }, true,
            );
          }
        cat.land(time, Math.min(1.5, event.speed / 3), kind, walker.surface);
      }
    }
    advanced = true;
  }

  // The follow camera (walker.placeCamera) as a core camera.
  function followCamera() {
    const c = walker.camera, p = walker.cat;
    return { eye: [c.x, c.y, c.z], azimuth: c.azimuth, pitch: c.pitch, cat: [p.x, p.y, p.z], yaw: p.heading };
  }

  // view: { cat: [x, y, z], yaw } or no cat; camera: the core camera
  // ({ eye, azimuth, pitch }); lighting: core lighting; size: internal.
  function update(dt, { view, camera, lighting, time, size, outputHeight, output = null, swell: swellNow = null, waveHits = null }) {
    state.visible = state.driven || !!(view?.cat && Number.isFinite(view.yaw));
    if (!state.visible) { advanced = false; return; }
    if (swellNow) {
      swell = swellNow;
      if (lighting.wind) wind = lighting.wind;
    } else if (lighting.wind && (lighting.wind[0] !== wind[0] || lighting.wind[1] !== wind[1])) {
      wind = lighting.wind;
      swell = swellUniform(seed, wind);
    }
    if (!state.driven && !state.hold) {
      const want = [view.cat[0], view.cat[2], view.yaw];
      const p = state.placedAt;
      if (!p || Math.hypot(p[0] - want[0], p[1] - want[1]) > 0.5 || Math.abs(p[2] - want[2]) > 0.3) {
        clock = time;
        place(...want, view);
      }
    }
    if (!advanced) advance(dt, time, swell, wind, waveHits);
    advanced = false;
    // The light, as landscape.js passes it (coast frame: the sun's z flips).
    const sw = lighting.sunWorld;
    sunV.set(sw[0], sw[1], -sw[2]);
    eyeV.set(camera.eye[0], camera.eye[1], camera.eye[2]);
    const cover = lighting.cover ?? 0;
    const beamFloor = 0.07 * (1 - smooth(cover, 0.6, 0.95));
    const beam = beamFloor + (1 - beamFloor) * (1 - smooth(cover, 0.35, 0.95));
    const skyUp = evalSkySH([0, 1, 0], lighting.skySH);
    const lowSun = smooth(sw[1], 0.12, 0.38);
    // The ground under the cat returns light to its coat (landscape.js
    // catBounce): sand-coloured, open sky (the joined frame has no canopy
    // field for the cat yet).
    const albedo = SAND_TINT.map((t) => 0.3 * t);
    const bounce = [0, 1, 2].map((i) => albedo[i] * (lighting.sunColor[i] * Math.max(sw[1], 0) / Math.PI * lowSun + skyUp[i] / Math.PI) * 0.3);
    const pixelScale = outputHeight / (2 * Math.tan((CAMERA_FOV_DEG * Math.PI) / 360));
    light = {
      night: lighting.night, bounce, direct: smooth(sw[1], 0, 0.3) * beam,
      sun: sunV, sunX: sunV.x, sunZ: sunV.z, eye: eyeV, pixelScale,
      wind: lighting.wind ?? [0, 0], rain: lighting.rain ?? 0, aboard: false, lamp: null,
    };
    // traces: feed live sky, sun and foam light to cat.js (whiskerLight & splash).
    sunLight.color.setRGB(lighting.sunColor[0], lighting.sunColor[1], lighting.sunColor[2]);
    sunLight.intensity = 1;
    CAT_SKY.value.setRGB(skyUp[0], skyUp[1], skyUp[2]);
    if (lighting.foamLight) CAT_SEA.foam.value.setRGB(lighting.foamLight[0], lighting.foamLight[1], lighting.foamLight[2]);
    pawState.time = time;
    cat.update(pose, dt, time, walker.surface, onStep, light, wake);
    // QA: a soaked coat without waiting for rain (cat.js dries it otherwise).
    if (state.forceWet != null) uniforms.catWet.value = state.forceWet;
    cat.root.updateWorldMatrix(true, true);
    skeleton.update();
    if (havePrev) prevData.set(boneData);
    boneData.set(skeleton.boneMatrices.subarray(0, boneCount * 16));
    if (!havePrev) { prevData.set(boneData); havePrev = true; }
    device.queue.writeBuffer(bones, 0, boneData);
    device.queue.writeBuffer(prevBones, 0, prevData);

    // Which mesh and coat cat.js chose (its LOD rules).
    state.bodyMesh = skinned.geometry === lods.far ? "far" : "mid";
    state.baked = skinned.material === debug.materials.coat ? 0 : 1;
    state.shellCount = shellMesh.geometry.instanceCount;
    state.castOn = uniforms.catShadowOn.value > 0.5;

    // Uniforms (CatU in actor-cat.wgsl).
    u.fill(0);
    u.set([uniforms.catTime.value, uniforms.catBlink.value, uniforms.catPupil.value, uniforms.catEyeshine.value], 0);
    u.set([uniforms.catGaze.value.x, uniforms.catGaze.value.y, uniforms.catJaw.value, uniforms.catWet.value], 4);
    const w = uniforms.catWind.value;
    u.set([w.x, w.y, w.z, uniforms.catGroundY.value], 8);
    const b = uniforms.catBounce.value;
    u.set([b.r, b.g, b.b, uniforms.catShadowOn.value], 12);
    u.set([uniforms.shellCount.value, uniforms.furLength.value, uniforms.catPixelAngle.value, uniforms.catSoak.value], 16);
    const wa = uniforms.catWater.value;
    u.set([wa.x, wa.y, wa.z, wa.w], 20);
    u.set([state.baked, state.ghost ? 1 : 0, state.ghostLevel, state.shellCount], 24);
    u.set(uniforms.catShadowMatrix.value.elements, 32);
    // The ground patch (contact.place laid its grid there).
    const cp = contact.geometry.attributes.position;
    const ca = cp.array, cs = cp.itemSize;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0, o = 0; i < cp.count; i++, o += cs) {
      const x = ca[o], y = ca[o + 1], z = ca[o + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    const local = contact.material.uniforms;
    u.set([(x0 + x1) / 2, (z0 + z1) / 2, Math.max(x1 - x0, 1e-3), local.catScale.value], 48);
    const cb = local.catBody.value;
    u.set([cb.x, cb.y, cb.z, cb.w], 52);
    local.catPaws.value.forEach((pw, i) => u.set([pw.x, pw.y, pw.z, pw.w], 56 + i * 4));
    u.set([local.shadowSpan.value, lum(skyUp), lum(lighting.sunColor), 0], 72);
    const ha = camera.azimuth, cpit = Math.cos(camera.pitch);
    const hx = (Math.sin(ha) + Math.cos(ha)) * Math.SQRT1_2, hz = (Math.cos(ha) - Math.sin(ha)) * Math.SQRT1_2;
    // eyeFwd.w carries the soft underwater sand shadow weight (ref 41) when wading/swimming.
    const swimShadow = state.swimShadow && pose.water > 0.01 ? smooth(pose.water, 0.01, 0.14) : 0;
    u.set([hx * cpit, Math.sin(camera.pitch), hz * cpit, swimShadow], 76);
    device.queue.writeBuffer(catU, 0, u);

    // Scissor round the ground patch, in internal pixels.
    const m = buildCameraMatrices(camera, size[0], size[1]).viewProjUnjittered;
    let sx0 = Infinity, sx1 = -Infinity, sy0 = Infinity, sy1 = -Infinity, behind = false;
    for (const x of [x0, x1]) for (const z of [z0, z1]) for (const y of [y0 - 0.1, y1 + 0.1]) {
      const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
      if (cw <= 0.05) { behind = true; continue; }
      const nx = (m[0] * x + m[4] * y + m[8] * z + m[12]) / cw;
      const ny = (m[1] * x + m[5] * y + m[9] * z + m[13]) / cw;
      const px = (nx * 0.5 + 0.5) * size[0], py = (0.5 - ny * 0.5) * size[1];
      sx0 = Math.min(sx0, px); sx1 = Math.max(sx1, px); sy0 = Math.min(sy0, py); sy1 = Math.max(sy1, py);
    }
    // The cat's box on the output (bones ± 15 cm), for the silhouette.
    {
      let bx0 = Infinity, bx1 = -Infinity, by0 = Infinity, by1 = -Infinity, bz0 = Infinity, bz1 = -Infinity;
      for (const bone of skeleton.bones) {
        const e = bone.matrixWorld.elements;
        bx0 = Math.min(bx0, e[12]); bx1 = Math.max(bx1, e[12]); by0 = Math.min(by0, e[13]); by1 = Math.max(by1, e[13]); bz0 = Math.min(bz0, e[14]); bz1 = Math.max(bz1, e[14]);
      }
      const [ow, oh] = output ?? [Math.round(outputHeight * size[0] / size[1]), outputHeight];
      let gx0 = Infinity, gx1 = -Infinity, gy0 = Infinity, gy1 = -Infinity, cut = false;
      for (const x of [bx0 - 0.15, bx1 + 0.15]) for (const y of [by0 - 0.15, by1 + 0.15]) for (const z of [bz0 - 0.15, bz1 + 0.15]) {
        const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
        if (cw <= 0.05) { cut = true; continue; }
        const px = ((m[0] * x + m[4] * y + m[8] * z + m[12]) / cw * 0.5 + 0.5) * ow;
        const py = (0.5 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / cw * 0.5) * oh;
        gx0 = Math.min(gx0, px); gx1 = Math.max(gx1, px); gy0 = Math.min(gy0, py); gy1 = Math.max(gy1, py);
      }
      const a = Math.max(0, Math.floor(gx0)), c = Math.max(0, Math.floor(gy0));
      const bx = Math.min(ow, Math.ceil(gx1)), by = Math.min(oh, Math.ceil(gy1));
      state.ghostRect = cut ? null : bx > a && by > c ? [a, c, bx - a, by - c] : [0, 0, 1, 1];
    }
    if (behind) state.scissor = [0, 0, size[0], size[1]];
    else {
      const a = Math.max(0, Math.floor(sx0 - 2)), c = Math.max(0, Math.floor(sy0 - 2));
      const bx = Math.min(size[0], Math.ceil(sx1 + 2)), by = Math.min(size[1], Math.ceil(sy1 + 2));
      state.scissor = bx > a && by > c ? [a, c, bx - a, by - c] : null;
    }
  }

  // In the core's encoder, after its shading, before the sea.
  function encode(encoder) {
    if (!state.visible) return;
    const g = bindGroups();
    if (state.castOn) {
      const pass = encoder.beginRenderPass({
        label: "actor-cat-map", colorAttachments: [],
        depthStencilAttachment: { view: catMapView, depthLoadOp: "clear", depthClearValue: 1, depthStoreOp: "store" },
      });
      const m = meshes.far;
      pass.setPipeline(pipes.cast);
      pass.setBindGroup(0, g.cast);
      pass.setIndexBuffer(m.index, "uint32");
      pass.drawIndexed(m.count);
      pass.end();
    }
    if (state.ground && state.scissor) {
      const pass = encoder.beginRenderPass({
        label: "actor-cat-ground",
        colorAttachments: [{ view: g.hdr, loadOp: "load", storeOp: "store" }],
      });
      pass.setPipeline(pipes.ground);
      pass.setBindGroup(0, g.ground);
      pass.setScissorRect(...state.scissor);
      pass.draw(3);
      pass.end();
    }
    const far = meshes.far;
    {
      // The silhouette's mask (cleared when off, so nothing shows).
      const pass = encoder.beginRenderPass({
        label: "actor-cat-ghost",
        colorAttachments: [{ view: g.mask, loadOp: "clear", clearValue: [0, 0, 0, 0], storeOp: "store" }],
        depthStencilAttachment: { view: g.depth, depthLoadOp: "load", depthStoreOp: "store" },
      });
      // Never through the boat's timber (live's markSolid): none aboard.
      if (state.ghost && !state.inBoat) {
        pass.setPipeline(pipes.ghost);
        pass.setBindGroup(0, g.far);
        pass.setIndexBuffer(far.index, "uint32");
        pass.drawIndexed(far.count);
      }
      pass.end();
    }
    const pass = encoder.beginRenderPass({
      label: "actor-cat",
      colorAttachments: [
        { view: g.hdr, loadOp: "load", storeOp: "store" },
        { view: g.motion, loadOp: "load", storeOp: "store" },
        { view: g.mask, loadOp: "load", storeOp: "store" },
      ],
      depthStencilAttachment: { view: g.depth, depthLoadOp: "load", depthStoreOp: "store" },
    });
    const body = meshes[state.bodyMesh];
    pass.setPipeline(pipes.body);
    pass.setBindGroup(0, g[state.bodyMesh]);
    pass.setIndexBuffer(body.index, "uint32");
    pass.drawIndexed(body.count);
    if (state.shells && state.shellCount > 0) {
      pass.setPipeline(pipes.shell);
      pass.setBindGroup(0, g.far);
      pass.setIndexBuffer(far.index, "uint32");
      pass.drawIndexed(far.count, state.shellCount);
    }
    pass.end();
  }

  // After the resolve, onto the output: the silhouette in display space, at
  // the live game's colour (cat.js dims it with the light) and opacity.
  function encodeGhost(encoder, targetView, output) {
    if (!state.visible || !state.ghost || state.inBoat || !groups || !ghostMat) return;
    const c = ghostMat.color;
    ghostData.set([encode8(c.r), encode8(c.g), encode8(c.b), ghostMat.opacity, output[0], output[1], 0, 0]);
    device.queue.writeBuffer(ghostU, 0, ghostData);
    const pass = encoder.beginRenderPass({ label: "actor-cat-ghost-show", colorAttachments: [{ view: targetView, loadOp: "load", storeOp: "store" }] });
    pass.setPipeline(ghostShow);
    pass.setBindGroup(0, groups.show);
    if (state.ghostRect) pass.setScissorRect(...state.ghostRect);
    pass.draw(3);
    pass.end();
  }

  return {
    cat, walker, wake, sea, state, traceObjects, update, encode, encodeGhost, place, advance, followCamera,
    // Tests: this frame's and last frame's bone matrices, the packed meshes.
    probe: { boneData, prevData, meshes },
    // QA: walk forward (1), still (0); soak and wetness are the game's.
    set walk(v) { state.input = v ? { move: [0, v], run: false, jump: false } : IDLE; },
    dispose() {
      for (const m of Object.values(meshes)) { m.verts.destroy(); m.index.destroy(); m.baked.destroy(); }
      bones.destroy(); prevBones.destroy(); catU.destroy(); catMapTex.destroy(); dummyDepth.destroy();
      maskTex?.destroy(); ghostU.destroy();
    },
  };
}
