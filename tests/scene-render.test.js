import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { createSceneLayer } from "../src/scene-render.js";
import { CAT_SKY } from "../src/cat-ground.js";

// worlds: the land layer's side of a scene (src/scene-render.js), with a
// stand-in renderer: going in hides the island and sets its light aside;
// coming out puts every drawable and every light value back exactly.

function fakeRenderer() {
  const clear = new THREE.Color(0, 0, 0);
  let alpha = 0;
  const calls = [];
  return {
    calls,
    toneMappingExposure: 1.37,
    domElement: { height: 900 },
    info: { programs: [], render: { triangles: 0, calls: 0 }, reset() {} },
    properties: { get: () => ({}) },
    getClearColor: (c) => c.copy(clear),
    getClearAlpha: () => alpha,
    setClearColor(c, a) { clear.copy(c); alpha = a; },
    setRenderTarget(t) { calls.push(["target", t]); },
    render(scene, camera) { calls.push(["render", scene, camera]); },
    compile() {},
  };
}

function islandScene() {
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x8fb0b8, 0.0032);
  scene.environmentIntensity = 2.4;
  const land = new THREE.Group();
  land.scale.z = -1;
  const forest = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  const hiddenAlready = new THREE.Group();
  hiddenAlready.visible = false;
  const catBody = new THREE.Group();
  const catPrints = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial());
  const wisp = new THREE.Points();
  land.add(forest, hiddenAlready, catBody, catPrints, wisp);
  const sun = new THREE.DirectionalLight(0xffe9c2, 2.5);
  sun.position.set(40, 60, -20);
  sun.target.position.set(23, 0, -35);
  sun.shadow.intensity = 1;
  const motes = new THREE.Points();
  scene.add(land, sun, sun.target, motes);
  const camera = new THREE.PerspectiveCamera(58, 1.6, 0.05, 230);
  return { scene, land, sun, camera, forest, hiddenAlready, catBody, catPrints, wisp, motes };
}

const state = (r, s) => JSON.stringify({
  visible: [s.forest, s.hiddenAlready, s.catBody, s.catPrints, s.wisp, s.motes].map((o) => o.visible),
  children: s.land.children.map((o) => o.uuid),
  sun: [s.sun.color.toArray(), s.sun.intensity, s.sun.position.toArray(), s.sun.target.position.toArray(), s.sun.shadow.intensity],
  env: s.scene.environmentIntensity,
  exposure: r.toneMappingExposure,
  fog: [s.scene.fog.color.toArray(), s.scene.fog.density],
  catSky: CAT_SKY.value.toArray(),
  clear: [r.getClearColor(new THREE.Color()).toArray(), r.getClearAlpha()],
});

test("a scene in the land layer hides the island and puts it all back exactly", () => {
  const r = fakeRenderer();
  const s = islandScene();
  CAT_SKY.value.setRGB(0.31, 0.42, 0.55);
  const updates = [];
  const cat = { update: (...args) => updates.push(args), renderShadow: () => {} };
  const layer = createSceneLayer({
    renderer: r, scene: s.scene, land: s.land, camera: s.camera, sun: s.sun, cat,
    catParts: new Set([s.catBody, s.catPrints]),
    msaa: { target: null, resolve() {} }, profiler: { render: (fn) => fn() }, shadows: { catPass: false }, canvas: { dataset: {} },
  });
  const before = state(r, s);
  const root = new THREE.Group();
  let drawn = 0;
  const world = {
    id: "test", root,
    rig: { key: { direction: [0.2, 1, 0.1], colour: [1, 0.8, 0.5], intensity: 0.4 }, sky: [0.01, 0.012, 0.02], environment: 0.02, exposure: 1, fog: { colour: [0.01, 0.01, 0.02], density: 0.08 }, background: [0.005, 0.004, 0.006], lamp: { x: 1, y: 2, z: 3, power: 2 } },
    draw: () => drawn++,
  };
  layer.enter(world);
  assert.equal(root.parent, s.land);
  assert.deepEqual([s.forest, s.wisp, s.motes].map((o) => o.visible), [false, false, false]);
  assert.deepEqual([s.catBody, s.catPrints].map((o) => o.visible), [true, true]);
  assert.equal(s.sun.shadow.intensity, 0);
  assert.equal(r.getClearAlpha(), 1);
  layer.render({ time: 1, dt: 1 / 60, view: { x: 2, y: 1.5, z: -3, azimuth: 0.3, pitch: -0.2 }, pose: { x: 2, y: 0, z: 0 }, surface: () => 0, onStep: () => 0 });
  assert.equal(drawn, 1);
  assert.equal(updates.length, 1);
  const light = updates[0][5];
  assert.equal(light.night, 1);
  assert.ok(light.lamp && light.lamp.w === 2, "the wisp lights the coat");
  assert.ok(r.calls.some((c) => c[0] === "render" && c[1] === s.scene));
  assert.equal(s.sun.intensity, 0.4);
  assert.notEqual(state(r, s), before);
  layer.leave();
  assert.equal(root.parent, null);
  assert.equal(state(r, s), before, "every drawable's visibility and every light value as before");
  // Twice in a row, or a leave without an enter, changes nothing more.
  layer.leave();
  assert.equal(state(r, s), before);
});
