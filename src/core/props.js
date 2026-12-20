// The island's landmarks (places.js: lighthouse and cottage, beacon,
// milkwood, wreck, landing boat, rock pool) in the core: their near
// geometry baked once into one static triangle list in coast metres, drawn
// into the visibility buffer and the sun's map, and shaded by
// shade-props.wgsl in the kit's materials (place-kit.js).
//
//   packProps(seed) → { vertices: Uint32Array (PROP_VERTEX_WORDS a vertex),
//                       indices: Uint32Array, places: [{ id, first, single,
//                       double, centre, radius }], tris }
//   createPropsPass(device, packed, shaders, { frameUniformBuf, shadowFrameBuf })
//
// Vis id: bits 31, 30 and 29 set, the triangle below (2^29 triangles).
import * as THREE from "three";
import { createPlaces } from "../places.js";
import { buildHomeLantern, homeLanternSite } from "../place-home.js";
import { octEncode, pack4x8unorm } from "./pack.js";

export const PROP_VERTEX_WORDS = 6;
export const PROP_VIS_TAG = 0xe0000000;

// The kit's materials by their program key (place-kit.js extend()); the
// index is the shader's material id.
export const PROP_MATERIALS = ["limewash", "rubble", "iron", "timber", "rust", "bark", "soil", "glow", "foliage", "lichen", "net", "other"];
const MATERIAL_ID = Object.fromEntries(PROP_MATERIALS.map((k, i) => [k, i]));
const TWO_SIDED = new Set(["foliage", "lichen", "net"]);

function materialKey(m) {
  const key = m.customProgramCacheKey?.call(m) ?? "";
  return key.startsWith("places-") ? key.slice(7) : "other";
}

// Every drawn mesh of a place's near level. Hidden levels (a cross-fade's
// far crown) and the shader warmers (scaled to nothing) are left out.
function nearMeshes(root) {
  const out = [];
  const walk = (o) => {
    if (!o.visible) return;
    if (o.isLOD) {
      if (o.levels[0]) walk(o.levels[0].object);
      return;
    }
    if ((o.isMesh || o.isInstancedMesh) && !Array.isArray(o.material)) {
      const m = o.material;
      if (m.isMeshStandardMaterial && !m.transparent && Math.abs(o.matrixWorld.determinant()) > 1e-9) out.push(o);
    }
    for (const c of o.children) walk(c);
  };
  walk(root);
  return out;
}

// land: the island's group, if the places should paint its ground (and
// share its forest uniforms); they are taken off it again once baked.
export function packProps(seed, { groundHeight = null, land = null, forest = null, milkwood = false } = {}) {
  const host = land ?? new THREE.Group();
  const places = createPlaces(host, seed, { shared: host.userData?.forestShared, milkwood });
  // boat: the joined frame's boat is afloat from the start (joined/boat-life.js),
  // so its upturned hull is not packed on the logs.
  places.boatHull?.launch();
  // The landmarks are solid to the walker (landscape.js merges the same
  // lists): trunks, made tiles, body solids and the pool's still water.
  if (forest?.obstacles) {
    const o = forest.obstacles;
    o.trunks.push(...places.obstacles.trunks);
    o.domes.push(...places.obstacles.domes);
    o.blockers = [...(o.blockers ?? []), ...places.blockers];
    o.waters = places.obstacles.waters;
  }
  // The home lantern on the beach (place-home.js), sited as landscape.js
  // sites it, packed as one more place after the layout's.
  const trunks = forest?.obstacles ? forest.obstacles.trunks : places.obstacles.trunks;
  const domes = forest?.obstacles ? forest.obstacles.domes : places.obstacles.domes;
  const homeSite = homeLanternSite({ trunks, domes });
  const home = buildHomeLantern(homeSite);
  home.lod.near.position.set(homeSite.x, 0, homeSite.z);
  for (const o of home.lod.near.children) if (o.material?.emissiveIntensity !== undefined && o.material.emissive.getHex() !== 0) o.material.customProgramCacheKey = () => "places-glow";
  const homeLod = new THREE.LOD();
  homeLod.addLevel(home.lod.near, 0);
  places.group.add(homeLod);
  // Solid to the walker, as landscape.js makes it.
  forest?.obstacles?.trunks.push(...home.surfaces.trunks);
  host.updateMatrixWorld(true);
  // Their feet's contact shade into the ground field, as landscape.js does.
  if (land && forest?.groundContact) forest.groundContact(land, [places.group]);
  const verts = [];
  const tris = []; // [place, twoSided, i0, i1, i2]
  // A child of the places' root is a place's LOD, or the extra after it.
  const layoutOf = new Map();
  let lodCount = -1;
  for (const c of places.group.children) {
    if (c.isLOD) lodCount++;
    layoutOf.set(c, Math.max(0, lodCount));
  }
  const placeOf = (o) => {
    let p = o;
    while (p && p.parent !== places.group) p = p.parent;
    return layoutOf.get(p) ?? 0;
  };
  const v3 = new THREE.Vector3();
  const n3 = new THREE.Vector3();
  const m4 = new THREE.Matrix4();
  const im = new THREE.Matrix4();
  const nm = new THREE.Matrix3();
  const col = new THREE.Color();
  const vc = new THREE.Color();
  for (const mesh of nearMeshes(places.group)) {
    const key = materialKey(mesh.material);
    const matId = MATERIAL_ID[key] ?? MATERIAL_ID.other;
    const twoSided = TWO_SIDED.has(key) || mesh.material.side === THREE.DoubleSide;
    const g = mesh.geometry;
    const pos = g.attributes.position;
    const nor = g.attributes.normal;
    const colour = g.attributes.color;
    const weep = g.attributes.placeWeep;
    const shade = g.attributes.canopyShade;
    const index = g.index;
    const total = index ? index.count : pos.count;
    const start = g.drawRange.start;
    const end = Math.min(total, start + g.drawRange.count);
    const instances = mesh.isInstancedMesh ? mesh.count : 1;
    const base = mesh.material.color ?? new THREE.Color(1, 1, 1);
    const pi = placeOf(mesh);
    for (let k = 0; k < instances; k++) {
      m4.copy(mesh.matrixWorld);
      if (mesh.isInstancedMesh) {
        mesh.getMatrixAt(k, im);
        m4.multiply(im);
      }
      if (Math.abs(m4.determinant()) < 1e-12) continue;
      nm.getNormalMatrix(m4);
      const flip = m4.determinant() < 0;
      const instColour = mesh.isInstancedMesh && mesh.instanceColor ? new THREE.Color().fromArray(mesh.instanceColor.array, k * 3) : null;
      const instShade = shade?.isInstancedBufferAttribute ? shade.getX(k) : null;
      const first = verts.length;
      for (let i = 0; i < pos.count; i++) {
        v3.fromBufferAttribute(pos, i).applyMatrix4(m4);
        if (nor) n3.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize();
        else n3.set(0, 1, 0);
        col.copy(base);
        if (colour && mesh.material.vertexColors && !colour.isInstancedBufferAttribute) col.multiply(vc.setRGB(colour.getX(i), colour.getY(i), colour.getZ(i)));
        if (instColour) col.multiply(instColour);
        const ground = groundHeight ? groundHeight(v3.x, v3.z) : 0;
        const above = Math.max(0, Math.min(1, (v3.y - ground) / 4));
        const w = weep && !weep.isInstancedBufferAttribute ? weep.getX(i) : 0;
        const s = instShade ?? (shade && !shade.isInstancedBufferAttribute ? shade.getX(i) : 0);
        verts.push([v3.x, v3.y, v3.z, octEncode(n3.x, n3.y, n3.z),
          pack4x8unorm(Math.sqrt(Math.max(0, col.r)), Math.sqrt(Math.max(0, col.g)), Math.sqrt(Math.max(0, col.b)), matId / 255),
          pack4x8unorm(Math.min(1, Math.max(0, w)), Math.min(1, Math.max(0, s)), above, 0)]);
      }
      for (let t = start; t + 2 < end; t += 3) {
        const a = index ? index.getX(t) : t, b = index ? index.getX(t + 1) : t + 1, c = index ? index.getX(t + 2) : t + 2;
        tris.push(flip ? [pi, twoSided ? 1 : 0, first + a, first + c, first + b] : [pi, twoSided ? 1 : 0, first + a, first + b, first + c]);
      }
    }
  }
  // One range per place, its single-sided triangles first.
  tris.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const indices = new Uint32Array(tris.length * 3);
  tris.forEach((t, i) => { indices[i * 3] = t[2]; indices[i * 3 + 1] = t[3]; indices[i * 3 + 2] = t[4]; });
  const vertices = new Uint32Array(verts.length * PROP_VERTEX_WORDS);
  const f32 = new Float32Array(vertices.buffer);
  verts.forEach((v, i) => {
    const o = i * PROP_VERTEX_WORDS;
    f32[o] = v[0];
    f32[o + 1] = v[1];
    f32[o + 2] = v[2];
    vertices[o + 3] = v[3];
    vertices[o + 4] = v[4];
    vertices[o + 5] = v[5];
  });
  const placesOut = [];
  let i = 0;
  while (i < tris.length) {
    const pi = tris[i][0];
    const first = i;
    let single = 0, double = 0;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (; i < tris.length && tris[i][0] === pi; i++) {
      if (tris[i][1]) double++; else single++;
      for (let c = 2; c < 5; c++) for (let a = 0; a < 3; a++) { const x = verts[tris[i][c]][a]; if (x < lo[a]) lo[a] = x; if (x > hi[a]) hi[a] = x; }
    }
    const centre = lo.map((l, a) => (l + hi[a]) / 2);
    const radius = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2;
    const id = pi === lodCount ? "home" : places.layout[pi]?.id ?? `place-${pi}`;
    placesOut.push({ id, first: first * 3, single: single * 3, double: double * 3, centre, radius });
  }
  // What the gifts' light needs of the places (land-magic.js, waking.js).
  const lights = {
    pois: places.pois.map(({ id, x, z, r }) => ({ id, x, z, r })),
    crown: places.crown,
    beacon: places.beacon,
    lamps: places.lamps.map((l) => ({ ...l })),
    wakingAnchors: places.wakingAnchors,
    blockers: places.blockers.filter((b) => b.k === 2).map((b) => ({ ...b })),
    home: { site: homeSite, lamp: { ...home.lamp } },
  };
  home.dispose();
  places.dispose();
  return { vertices, indices, places: placesOut, tris: tris.length, domes: places.obstacles?.domes ?? [], lights };
}

// planes: the frame's six frustum planes (coast; inside where n.p + w >= 0).
function sphereVisible(planes, c, r) {
  for (const p of planes) if (p[0] * c[0] + p[1] * c[1] + p[2] * c[2] + p[3] < -r) return false;
  return true;
}

export function createPropsPass(device, packed, shaders, { frameUniformBuf, shadowFrameBuf }) {
  const U = globalThis.GPUBufferUsage;
  const memEntries = [];
  const buffer = (label, data, desc) => {
    const buf = device.createBuffer({ label, size: Math.max(16, data.byteLength), usage: U.STORAGE | U.COPY_DST, mappedAtCreation: true });
    new Uint32Array(buf.getMappedRange()).set(data);
    buf.unmap();
    memEntries.push({ name: label, kind: "buffer", bytes: data.byteLength, scope: "static", desc });
    return buf;
  };
  const vertexBuf = buffer("propVertices", packed.vertices, `${packed.vertices.length / PROP_VERTEX_WORDS} landmark vertices x 24 B`);
  const indexBuf = buffer("propIndices", packed.indices, `${packed.tris} landmark triangles x 12 B`);
  const mod = (label, code) => device.createShaderModule({ label, code });
  const visModule = mod("vis-props", shaders.visProps);
  const visPipe = (cullMode) => device.createRenderPipeline({
    label: `core-vis-props-${cullMode}`, layout: "auto",
    vertex: { module: visModule, entryPoint: "vs_props" },
    fragment: { module: visModule, entryPoint: "fs_props", targets: [{ format: "r32uint" }, { format: "r32uint" }] },
    primitive: { topology: "triangle-list", frontFace: "cw", cullMode },
    depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "greater" },
  });
  const visSingle = visPipe("back");
  const visDouble = visPipe("none");
  const shadowPipe = (cullMode) => device.createRenderPipeline({
    label: `core-shadow-props-${cullMode}`, layout: "auto",
    vertex: { module: visModule, entryPoint: "vs_props_shadow" },
    primitive: { topology: "triangle-list", frontFace: "cw", cullMode },
    depthStencil: { format: "depth16unorm", depthWriteEnabled: true, depthCompare: "less", depthBiasSlopeScale: cullMode === "back" ? 1.85 : 0 },
  });
  const shadowSingle = shadowPipe("back");
  const shadowDouble = shadowPipe("none");
  const group = (pipe, frameBuf) => device.createBindGroup({
    layout: pipe.getBindGroupLayout(0),
    entries: [frameBuf, vertexBuf, indexBuf].map((b, binding) => ({ binding, resource: { buffer: b } })),
  });
  const visGroups = [group(visSingle, frameUniformBuf), group(visDouble, frameUniformBuf)];
  const shadowGroups = [group(shadowSingle, shadowFrameBuf), group(shadowDouble, shadowFrameBuf)];
  const shadeModule = mod("shade-props", shaders.shadeProps);
  let shadePipeline = null;
  function buildShade(derivScale) {
    shadePipeline = device.createComputePipeline({
      label: "core-shade-props", layout: "auto",
      compute: { module: shadeModule, entryPoint: "cs_shade_props", constants: { 7301: derivScale } },
    });
  }
  buildShade(1);
  let visible = packed.places;
  const draws = (pass, single, double, groups, list) => {
    pass.setPipeline(single);
    pass.setBindGroup(0, groups[0]);
    for (const p of list) if (p.single) pass.draw(p.single, 1, p.first);
    pass.setPipeline(double);
    pass.setBindGroup(0, groups[1]);
    for (const p of list) if (p.double) pass.draw(p.double, 1, p.first + p.single);
  };
  return {
    memEntries,
    buffers: { vertexBuf, indexBuf },
    places: packed.places,
    rebuild(derivScale) { buildShade(derivScale); },
    shadeGroup(t) {
      return device.createBindGroup({
        layout: shadePipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: frameUniformBuf } },
          { binding: 1, resource: t.visView },
          { binding: 2, resource: { buffer: t.tileListsBuf } },
          { binding: 3, resource: { buffer: vertexBuf } },
          { binding: 4, resource: { buffer: indexBuf } },
          { binding: 5, resource: t.shadowView },
          { binding: 6, resource: t.shadowSampler },
          { binding: 7, resource: t.hdrView },
          { binding: 8, resource: t.motionView },
          { binding: 9, resource: t.groundColorView },
          { binding: 10, resource: t.groundSampler },
          { binding: 11, resource: t.groundFieldView },
          { binding: 30, resource: t.bounceVolumeView },
          { binding: 31, resource: t.bounceSampler },
          { binding: 12, resource: t.surfaceVolumeView },
          { binding: 13, resource: t.barkVolView },
          { binding: 14, resource: t.tilingSampler },
          { binding: 15, resource: t.volMipSampler },
        ],
      });
    },
    // The places in the view (the frame's frustum planes).
    cull(planes) { visible = packed.places.filter((p) => sphereVisible(planes, p.centre, p.radius)); return visible.length; },
    draw(pass) { if (visible.length) draws(pass, visSingle, visDouble, visGroups, visible); },
    // Every place: the sun's map reaches past the view.
    drawShadow(pass) { draws(pass, shadowSingle, shadowDouble, shadowGroups, packed.places); },
    shade(pass, bg, dispatchBuf, offset) {
      pass.setPipeline(shadePipeline);
      pass.setBindGroup(0, bg);
      pass.dispatchWorkgroupsIndirect(dispatchBuf, offset);
    },
    dispose() {
      vertexBuf.destroy();
      indexBuf.destroy();
    },
  };
}
