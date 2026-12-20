import * as THREE from "three";
import { groundHeight, shoreDistance, islandPoint, ISLAND, HOME_START, HOME_THETA } from "./terrain.js";
import { cylinder } from "./blockers.js";
import { part, merge, sweep, srgb, staticMesh, prop } from "./place-kit.js";
import { haloMesh, hurricaneLantern } from "./place-shore.js";
import { lampCatch, flameFlicker } from "./waking.js";

// The home lantern (story-and-wow.md shot 1): a storm lantern hung from a
// driftwood post on the home beach, cold until the fallen star and the cat
// light it together. It is the first light, the lesson: from then on it
// is a warm point on the beach, the way home, seen from the hilltop. Built
// through the prop contract (place-kit.js prop()); about 300 triangles,
// two draws (wood and tin, the globe) and a halo by night.
//
//   homeLanternSite(obstacles) → { x, z, ground, facing } in coast metres
//   buildHomeLantern(site) → prop() plus { lamp: { x, y, z }, update(...) }

export { HOME_START };
// How far from the start it stands, and how high the lamp hangs.
// Its light on the land (land-magic.js slot 3): `core` the flame's soft
// radius, so the light falls off as a lamp's does, bright on the sand under
// it and the cat beside it, a tenth of that three metres out; `reach` only
// windows it out (2.6 to 10 m).
export const HOME_LANTERN = { distance: 8, post: 1.15, lamp: 0.82, colour: [1.0, 0.55, 0.2], reach: 2.6, core: 0.4, power: 3.0 };

const DRIFTWOOD = srgb("#80786c");
const TIN = srgb("#26241f");
const GLASS = srgb("#3a3d36");

// A clear, level patch of sand 8 m from the cat's start, ahead of it (so
// the first view looks over it), on the beach above the swash, clear of
// rock and trunk. Pure: obstacles is walker.js's { trunks, domes }.
export function homeLanternSite(obstacles = { trunks: [], domes: [] }, { ground = groundHeight, start = HOME_START } = {}) {
  const turns = [0.18, -0.12, 0.42, -0.36, 0.7, -0.62, 1.0, -0.9];
  const clear = (x, z) => {
    for (const d of obstacles.domes ?? []) if (Math.hypot(x - d.x, z - d.z) < (d.r ?? 1) + 1.1) return false;
    for (const t of obstacles.trunks ?? []) if (Math.hypot(x - t.x, z - t.z) < (t.r ?? 0.2) + 0.9) return false;
    return true;
  };
  const level = (x, z) => {
    const h = ground(x, z);
    return Math.max(...[[0.6, 0], [-0.6, 0], [0, 0.6], [0, -0.6]].map(([dx, dz]) => Math.abs(ground(x + dx, z + dz) - h))) < 0.22;
  };
  for (const pass of [0, 1])
    for (const turn of turns) {
      const a = start.heading + turn;
      const x = start.x + Math.sin(a) * HOME_LANTERN.distance;
      const z = start.z + Math.cos(a) * HOME_LANTERN.distance;
      const inland = shoreDistance(x, z);
      if (inland < 2.2 || inland > 14) continue;
      if (!clear(x, z)) continue;
      if (pass === 0 && !level(x, z)) continue;
      return { x, z, ground: ground(x, z), facing: a };
    }
  // (Never expected: every candidate fouled.) Straight ahead, a little inland.
  const p = islandPoint(HOME_THETA + 0.1, 4);
  return { x: p.x, z: p.z, ground: ground(p.x, p.z), facing: start.heading };
}

// Where the star lands: on the open sand a few metres short of the lantern
// and to one side, in plain view from the start (beyond it, the slope's
// scrub hides it), so the light can be seen lifting and then going to it.
export function homeLandingPoint(site, start = HOME_START) {
  const a = Math.atan2(start.x - site.x, start.z - site.z) - 0.6;
  for (const r of [3.4, 2.8, 2.2]) {
    const x = site.x + Math.sin(a) * r;
    const z = site.z + Math.cos(a) * r;
    if (shoreDistance(x, z) > 0.8) return { x, z };
  }
  return { x: site.x + 1.5, z: site.z };
}

// The prop. Local frame: the post at the site; y absolute (coast metres).
export function buildHomeLantern(site, { light = false } = {}) {
  const wood = [];
  const tin = [];
  const g = site.ground;
  const lean = 0.06;
  const base = new THREE.Vector3(0, g - 0.3, 0);
  const top = new THREE.Vector3(lean * 0.6, g + HOME_LANTERN.post, lean * 0.3);
  wood.push(part(sweep([base, top.clone().lerp(base, 0.5).add(new THREE.Vector3(0.02, 0, -0.01)), top], [0.075, 0.064, 0.05], 6), { colour: DRIFTWOOD }));
  // The arm, toward the sea side, and the lantern hung from it.
  const out = Math.atan2(ISLAND.x - site.x, ISLAND.z - site.z) + Math.PI;
  const ax = Math.sin(out) * 0.3, az = Math.cos(out) * 0.3;
  const ARM = 0.024;
  const armStart = top.clone().add(new THREE.Vector3(0, -0.09, 0));
  const arm = new THREE.Vector3(top.x + ax, top.y - 0.05, top.z + az);
  wood.push(part(sweep([armStart, arm], [0.03, ARM], 4), { colour: DRIFTWOOD }));
  // The tin (a vented cap, the font below, four guard wires, the bail and
  // its chain): the boat's hurricane lantern, hung from the arm's underside
  // a little in from its end, its globe HOME_LANTERN.lamp above the sand.
  const hook = arm.clone().lerp(armStart, 0.1);
  hook.y -= ARM;
  const { centre: lamp, globe: glass } = hurricaneLantern(tin, hook, { hang: hook.y - (g + HOME_LANTERN.lamp), segments: 8, colour: TIN });
  const frame = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
  const timber = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
  timber.customProgramCacheKey = () => "places-timber";
  // The globe: salt-hazed glass, cold; lit, the flame behind it warms it
  // from inside (emissive), a small live thing by day and a lamp by night.
  const globeMaterial = new THREE.MeshStandardMaterial({ color: GLASS, roughness: 0.25, metalness: 0, emissive: new THREE.Color(...HOME_LANTERN.colour), emissiveIntensity: 0 });
  const globe = new THREE.Mesh(glass.geometry, globeMaterial);
  glass.matrix.decompose(globe.position, globe.quaternion, globe.scale);
  globe.castShadow = false;
  globe.matrixAutoUpdate = false;
  globe.updateMatrix();
  const near = new THREE.Group();
  near.add(staticMesh(merge(wood), timber, { cast: !light }), staticMesh(merge(tin), frame, { cast: !light }), globe);
  const world = { x: site.x + lamp.x, y: lamp.y, z: site.z + lamp.z };
  const halos = haloMesh([{ x: world.x, y: world.y, z: world.z, size: 1.3, colour: HOME_LANTERN.colour }]);
  return {
    ...prop({
      lod: { near, cullDistance: 160 },
      surfaces: {
        trunks: [{ x: site.x, z: site.z, r: 0.09 }],
        solids: [cylinder(site.x, site.z, 0.09, g - 0.3, g + HOME_LANTERN.post, { body: false })],
      },
      lights: [{ kind: "lantern", ...world, size: 1.3, colour: HOME_LANTERN.colour, reach: HOME_LANTERN.reach, power: HOME_LANTERN.power, flicker: true }],
      affordances: [{ id: "home-lantern", kind: "sit-near", ...world, y: g, r: 2, hint: "a cold lantern on a driftwood post" }],
    }),
    extra: halos.mesh,
    lamp: world,
    // lit: magic.levels.home (0…1); since: seconds since it was lit (its
    // wick catches), or Infinity; night 0…1.
    update({ time = 0, lit = 0, since = Infinity, night = 0 }) {
      const caught = lit > 0 ? lampCatch(since) * Math.min(1, lit * 1.4) : 0;
      const flicker = flameFlicker(time); // (the pool on the sand breathes with it, land-magic.js)
      globeMaterial.emissiveIntensity = caught * flicker * (0.55 + 1.6 * night);
      halos.update(time, caught * smooth(0.05, 0.5, night));
      return caught;
    },
    dispose() {
      near.traverse((o) => o.geometry?.dispose());
      frame.dispose();
      timber.dispose();
      globeMaterial.dispose();
      halos.dispose();
    },
  };
}

function smooth(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
