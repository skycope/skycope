// The fisherman's boat in the joined frame: live's small clinker rowing boat
// (boat-forms.js: hull, frames, thwarts, oars, rope, float, the lantern on
// its bent pole) drawn by shaders/actor-boat.wgsl into the core's hdr,
// motion and depth, before the cat and the sea, like the animals.
//
// The boat's life stays live's: whoever moves it (boat-dynamics.js through
// boat-ride.js in play, or boat-waves.js's cruise in the boat view) hands
// this a pose ({ x, y, z, heading, pitch, roll }, coast metres, y the design
// waterline amidships) each frame; it is composed exactly as boat.js does
// (Euler YXZ: -pitch, heading, -roll) and the lantern swings plumb behind
// the hull's motion as live's does. The sea does the rest from the packed
// wake row (wake.js boat(...)): the hull's water, its shadow on the bed, its
// mirror, and the dry inside (wake.wgsl hull_dry).
//
// Cost: one pipeline, one draw of ~13k triangles, only while a pose is set
// and the hull is within 400 m of the eye. Nothing otherwise.
import * as THREE from "three";
import { buildBoatForms, buildPost, LANTERN } from "../boat-forms.js";
import { WATER_GRID } from "../boat-dynamics.js";
import { flameFlicker } from "../waking.js";

const VERTEX_FLOATS = 12;
const U_FLOATS = 16 * 4 + 4 * 11;
const ROPE_VERTICES = 20 * 4 * 6;

// Is a sphere (coast centre, radius) possibly on screen for a joined
// camera ({ eye, azimuth, pitch }, cameras.js)? A cone of 52° half-angle
// round the view (the frame's half diagonal is ~45°).
const VIEW_COS = Math.cos((52 * Math.PI) / 180);
export function inView(camera, x, y, z, r) {
  const eye = camera?.eye;
  if (!eye || !Number.isFinite(camera.azimuth)) return true;
  const dx = x - eye[0], dy = y - eye[1], dz = z - eye[2];
  const d = Math.hypot(dx, dy, dz);
  if (d <= r) return true;
  const cp = Math.cos(camera.pitch ?? 0);
  const hx = (Math.sin(camera.azimuth) + Math.cos(camera.azimuth)) * Math.SQRT1_2, hz = (Math.cos(camera.azimuth) - Math.sin(camera.azimuth)) * Math.SQRT1_2;
  const c = (dx * hx * cp + dy * Math.sin(camera.pitch ?? 0) + dz * hz * cp) / d;
  return Math.acos(Math.max(-1, Math.min(1, c))) < Math.acos(VIEW_COS) + Math.asin(Math.min(1, r / d));
}

function smooth01(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// Interleave the forms (pos+skin, normal+piece, colour) for the shader.
export function packBoatVertices(forms, pieces = [[forms.hull, 0], [forms.lamp, 1], [forms.glass, 2]]) {
  const count = pieces.reduce((n, [g]) => n + g.attributes.position.count, 0);
  const out = new Float32Array(count * VERTEX_FLOATS);
  let o = 0;
  for (const [g, piece] of pieces) {
    const P = g.attributes.position, N = g.attributes.normal, C = g.attributes.color, S = g.attributes.skin;
    if (g.index) throw new Error("boat forms: indexed geometry not expected");
    const at = g.userData.offset ?? [0, 0, 0];
    for (let i = 0; i < P.count; i++, o += VERTEX_FLOATS) {
      out[o] = P.getX(i) + at[0]; out[o + 1] = P.getY(i) + at[1]; out[o + 2] = P.getZ(i) + at[2]; out[o + 3] = S ? S.getX(i) : 1;
      out[o + 4] = N.getX(i); out[o + 5] = N.getY(i); out[o + 6] = N.getZ(i); out[o + 7] = piece;
      out[o + 8] = C ? C.getX(i) : 0.2; out[o + 9] = C ? C.getY(i) : 0.2; out[o + 10] = C ? C.getZ(i) : 0.2; out[o + 11] = 1;
    }
  }
  return { data: out, count };
}

export function createBoatActor(device, { shader, core }) {
  const U = globalThis.GPUBufferUsage, S = globalThis.GPUShaderStage;
  const forms = buildBoatForms({ light: false });
  const packed = packBoatVertices(forms);
  forms.hull.computeBoundingSphere();
  const radius = forms.hull.boundingSphere.radius + 0.6;
  for (const g of Object.values(forms)) g.dispose();

  let verts = device.createBuffer({ label: "actor-boat-verts", size: packed.data.byteLength, usage: U.STORAGE | U.COPY_DST });
  device.queue.writeBuffer(verts, 0, packed.data);
  // The cove's mooring post (boat-forms.js buildPost), packed after the
  // boat in coast metres: setPost once the ride has found the cove.
  const postAt = { count: 0, x: 0, z: 0 };
  const uBuf = device.createBuffer({ label: "actor-boat-u", size: U_FLOATS * 4, usage: U.UNIFORM | U.COPY_DST });
  const u = new Float32Array(U_FLOATS);
  const cmp = device.createSampler({ compare: "less-equal", minFilter: "linear", magFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });

  const module = device.createShaderModule({ label: "actor-boat", code: shader });
  const VF = S.VERTEX | S.FRAGMENT;
  const layout = device.createBindGroupLayout({
    label: "actor-boat",
    entries: [
      { binding: 0, visibility: VF, buffer: { type: "uniform" } },
      { binding: 1, visibility: VF, buffer: { type: "uniform" } },
      { binding: 2, visibility: S.VERTEX, buffer: { type: "read-only-storage" } },
      { binding: 3, visibility: S.FRAGMENT, texture: { sampleType: "depth", viewDimension: "2d-array" } },
      { binding: 4, visibility: S.FRAGMENT, sampler: { type: "comparison" } },
    ],
  });
  const HDR = "rgba16float";
  const pipe = device.createRenderPipeline({
    label: "actor-boat",
    layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
    vertex: { module, entryPoint: "vs_boat" },
    fragment: { module, entryPoint: "fs_boat", targets: [{ format: HDR }, { format: HDR }] },
    // Thin parts (oar blades, the float's rope, the lantern's cage) are
    // seen from both sides; the shader turns the normal to the eye.
    primitive: { topology: "triangle-list", cullMode: "none" },
    depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "greater" },
  });
  const ropePipe = device.createRenderPipeline({
    label: "actor-boat-rope",
    layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
    vertex: { module, entryPoint: "vs_rope" },
    fragment: { module, entryPoint: "fs_boat", targets: [{ format: HDR }, { format: HDR }] },
    primitive: { topology: "triangle-list", cullMode: "none" },
    depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "greater" },
  });

  // Pose and the lantern's swing (boat.js render).
  const euler = new THREE.Euler(0, 0, 0, "YXZ");
  const quat = new THREE.Quaternion();
  const one = new THREE.Vector3(1, 1, 1);
  const pos = new THREE.Vector3();
  const hull = new THREE.Matrix4();
  const hullPrev = new THREE.Matrix4();
  const lamp = new THREE.Matrix4();
  const lampPrev = new THREE.Matrix4();
  const pivotM = new THREE.Matrix4();
  const swingM = new THREE.Matrix4();
  const swingE = new THREE.Euler();
  const pivot = new THREE.Vector3(...LANTERN.pivot);
  const swing = { x: 0, z: 0, vx: 0, vz: 0 };
  const flame = new THREE.Vector3();
  const state = { on: false, drawn: false, posed: false, fade: 0, lamp: [0, 0, 0, 0], centre: [0, 0, 0], post: false, rope: false };

  // The post in the cove, its foot `bottom` (world y) in the bed.
  function setPost(x, bottom, z, seed = 1) {
    const g = buildPost(bottom, seed);
    const flat = g.index ? g.toNonIndexed() : g;
    flat.userData.offset = [x, 0, z];
    const post = packBoatVertices(null, [[flat, 3]]);
    g.dispose();
    if (flat !== g) flat.dispose();
    const data = new Float32Array(packed.data.length + post.data.length);
    data.set(packed.data, 0);
    data.set(post.data, packed.data.length);
    verts.destroy();
    verts = device.createBuffer({ label: "actor-boat-verts", size: data.byteLength, usage: U.STORAGE | U.COPY_DST });
    device.queue.writeBuffer(verts, 0, data);
    Object.assign(postAt, { count: post.count, x, z });
    key = null;
  }

  // pose: { x, y, z, heading, pitch, roll } or null (no boat this frame).
  // rope: the painter ({ on, a, b, sag, water[11] }, boat-life.js) or null.
  // post: draw the cove's post (in play).
  function update(dt, { pose, camera, time = 0, night = 0, rope = null, post = false }) {
    state.drawn = false;
    const eye = camera?.eye;
    state.post = post && postAt.count > 0 && (!eye || Math.hypot(postAt.x - eye[0], postAt.z - eye[2]) < 400) && inView(camera, postAt.x, 0.3, postAt.z, 1.2);
    state.rope = !!(pose && rope?.on && state.post);
    if (state.rope) {
      u[88] = rope.a[0]; u[89] = rope.a[1]; u[90] = rope.a[2]; u[91] = rope.sag;
      u[92] = rope.b[0]; u[93] = rope.b[1]; u[94] = rope.b[2];
      u.set(rope.water, 96);
    }
    if (!pose) { state.posed = false; if (state.post) device.queue.writeBuffer(uBuf, 0, u); return; }
    euler.set(-(pose.pitch ?? 0), pose.heading, -(pose.roll ?? 0));
    quat.setFromEuler(euler);
    pos.set(pose.x, pose.y, pose.z);
    if (state.posed) { hullPrev.copy(hull); lampPrev.copy(lamp); }
    hull.compose(pos, quat, one);
    // The lantern hangs plumb, swinging behind the boat's motion.
    const h = Math.min(0.05, Math.max(0, dt));
    swing.vx += (-40 * (swing.x - (pose.pitch ?? 0)) - 2.2 * swing.vx) * h;
    swing.vz += (-40 * (swing.z - (pose.roll ?? 0)) - 2.2 * swing.vz) * h;
    swing.x += swing.vx * h;
    swing.z += swing.vz * h;
    swingE.set(swing.x, 0, swing.z);
    lamp.copy(hull).multiply(pivotM.makeTranslation(pivot.x, pivot.y, pivot.z)).multiply(swingM.makeRotationFromEuler(swingE));
    if (!state.posed) { hullPrev.copy(hull); lampPrev.copy(lamp); state.posed = true; }
    // The flame (coast) and its strength: lit from dusk, small by day.
    flame.set(0, -LANTERN.drop - 0.05, 0).applyMatrix4(lamp);
    const strength = (0.18 + 0.82 * smooth01(0.02, 0.35, night)) * 0.92 * flameFlicker(time);
    state.lamp[0] = flame.x; state.lamp[1] = flame.y; state.lamp[2] = flame.z; state.lamp[3] = strength;
    state.centre[0] = pose.x; state.centre[1] = pose.y; state.centre[2] = pose.z;
    // Too far to matter (past the sea's own detail), no draw.
    // Out of view, or too far to matter (past the sea's own detail): no draw.
    if ((eye && Math.hypot(pose.x - eye[0], pose.z - eye[2]) > 400 + radius) || !inView(camera, pose.x, pose.y, pose.z, radius + (state.rope ? 2.5 : 0))) {
      state.rope = false;
      if (state.post) device.queue.writeBuffer(uBuf, 0, u);
      return;
    }
    u.set(hull.elements, 0);
    u.set(hullPrev.elements, 16);
    u.set(lamp.elements, 32);
    u.set(lampPrev.elements, 48);
    // The globe glows amber; by day only faintly, its form readable.
    u[64] = (0.7 * strength + 0.06) * (0.3 + 0.7 * smooth01(0.02, 0.35, night));
    u[65] = state.fade;
    // Way on (forward speed), for the bow wave up the stem.
    u[66] = smooth01(0.2, 1.2, pose.u ?? 0);
    // The sea under it (boat-dynamics' nine heights), as boat.js's grid.
    const wl = pose.waterline;
    if (wl && wl[0] > -50) {
      u.set(wl, 68);
      u[80] = pose.x; u[81] = pose.z; u[82] = Math.sin(pose.heading); u[83] = Math.cos(pose.heading);
      u[84] = WATER_GRID.u; u[85] = WATER_GRID.v; u[86] = 1;
    } else u[86] = 0;
    device.queue.writeBuffer(uBuf, 0, u);
    state.drawn = true;
  }

  let key = null, group = null, targets = null;
  function encode(encoder) {
    if (!state.on || !(state.drawn || state.post)) return;
    const tex = core.textures;
    if (key !== tex.depthTex) {
      key = tex.depthTex;
      group = device.createBindGroup({ layout, entries: [
        { binding: 0, resource: { buffer: core.buffers.frameUniforms } },
        { binding: 1, resource: { buffer: uBuf } },
        { binding: 2, resource: { buffer: verts } },
        { binding: 3, resource: tex.shadowTex.createView({ dimension: "2d-array" }) },
        { binding: 4, resource: cmp },
      ] });
      targets = { hdr: tex.hdrTex.createView(), motion: tex.motionTex.createView(), depth: tex.depthTex.createView() };
    }
    const pass = encoder.beginRenderPass({
      label: "actor-boat",
      colorAttachments: [
        { view: targets.hdr, loadOp: "load", storeOp: "store" },
        { view: targets.motion, loadOp: "load", storeOp: "store" },
      ],
      depthStencilAttachment: { view: targets.depth, depthLoadOp: "load", depthStoreOp: "store" },
    });
    pass.setPipeline(pipe);
    pass.setBindGroup(0, group);
    if (state.drawn) pass.draw(packed.count);
    if (state.post) pass.draw(postAt.count, 1, packed.count);
    if (state.rope) {
      pass.setPipeline(ropePipe);
      pass.draw(ROPE_VERTICES);
    }
    pass.end();
  }

  return {
    state, update, encode, setPost, vertexCount: packed.count,
    dispose() { verts.destroy(); uBuf.destroy(); },
  };
}
