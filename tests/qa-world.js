// The whole game, built without a browser, for the QA census
// (tests/qa-census.js, scripts/qa-scan.mjs): everything landscape.js puts in
// the scene for one seed, wired the way main.js wires it (the walker sees
// the forest, the landmarks, the home lantern and the animals' bodies; the
// sea runs on its own clock), so a class-wide rule can be checked on every
// thing the game creates rather than on the ones somebody remembered.
import * as THREE from 'three';
import { createForest } from '../src/forest.js';
import { createPlaces } from '../src/places.js';
import { createWildlife } from '../src/wildlife.js';
import { createFauna } from '../src/fauna.js';
import { createCritters } from '../src/critters.js';
import { createCat } from '../src/cat.js';
import { createWisp } from '../src/wisp.js';
import { createBoat } from '../src/boat.js';
import { createMotes } from '../src/motes.js';
import { createFireflies } from '../src/fireflies.js';
import { createJellies } from '../src/boat-jellies.js';
import { homeLanternSite, buildHomeLantern } from '../src/place-home.js';
import { createWalker, surfaceOf } from '../src/walker.js';
import { createSea } from '../src/sea-surface.js';
import { createWaveModes } from '../src/wave-modes.js';
import { swellUniform } from '../src/swell.js';
import { createWake } from '../src/wake.js';
import { shoreDistance } from '../src/terrain.js';

export const SEEDS = [1847, 1, 42, 128, 755, 889, 2026];

// One world per seed. `keep` caches it (a world is ~350 MB of geometry, so
// the scan builds, checks and drops them one at a time by default).
const cache = new Map();
export function buildWorld(seed, { keep = false, wind = [4, 2] } = {}) {
  if (cache.has(seed)) return cache.get(seed);
  const scene = new THREE.Scene();
  const land = new THREE.Group();
  land.name = 'land';
  const forest = createForest(land, seed, {});
  const places = createPlaces(land, seed, { shared: land.userData.forestShared });
  forest.obstacles.trunks.push(...places.obstacles.trunks);
  forest.obstacles.domes.push(...places.obstacles.domes);
  forest.obstacles.blockers = places.blockers;
  forest.obstacles.waters = places.obstacles.waters;
  const homeSite = homeLanternSite(forest.obstacles);
  const home = buildHomeLantern(homeSite, {});
  home.lod.near.position.set(homeSite.x, 0, homeSite.z);
  home.lod.near.name = 'home-lantern';
  land.add(home.lod.near);
  if (home.extra) land.add(home.extra);
  forest.obstacles.trunks.push(...home.surfaces.trunks);
  places.blockers.push(...home.surfaces.solids);
  const fauna = createFauna(land, seed);
  const cat = createCat(land, { sync: true });
  const critters = createCritters(land, seed, forest.obstacles.flowers, forest.obstacles);
  const boatPlace = places.layout.find((p) => p.id === 'boat') ?? null;
  const wildlife = createWildlife(land, seed, { obstacles: forest.obstacles, boatPlace, lantern: homeSite });
  forest.obstacles.bodies = wildlife.bodies;
  const wisp = createWisp(land, {});
  const boat = boatPlace ? createBoat(land, { shared: land.userData.forestShared, landmark: boatPlace, hull: places.boatHull, seed }) : null;
  scene.add(land);
  const motes = createMotes(scene, seed);
  const surface = surfaceOf(forest.obstacles);
  const fireflies = createFireflies(scene, seed, { crown: places.crown, surface });
  const jellies = createJellies(land, seed, {});
  // The sea and the walker, as main.js makes them.
  const modes = createWaveModes(seed);
  const sea = createSea(seed, modes.data);
  const wake = createWake();
  const walker = createWalker(forest.obstacles, sea, wake);
  const swell = swellUniform(seed, wind);
  const tick = (t) => { modes.update(t, wind); sea.set(t, swell, wind); wake.tick(t); };
  tick(0);
  // The water the animals are given (landscape.js passes walker.water).
  const water = (x, z) => walker.water(x, z);
  const calm = (x, z) => ({ level: shoreDistance(x, z) < 0 ? 0 : -Infinity });
  const world = { seed, scene, land, forest, places, home: { site: homeSite, ...home }, fauna, cat, critters, wildlife, wisp, boat, boatPlace, motes, fireflies, jellies, sea, wake, walker, tick, water, calm, surface, obstacles: forest.obstacles };
  if (keep) cache.set(seed, world);
  return world;
}

export function dropWorld(seed) {
  cache.delete(seed);
}

// Put the cat somewhere, standing still, with the camera behind it.
export function placeCat(walker, x, z, heading = 0) {
  const { cat, camera } = walker;
  cat.x = x; cat.z = z; cat.y = walker.surface(x, z);
  cat.heading = heading; camera.yaw = heading;
  cat.speed = cat.vy = cat.air = cat.turn = 0; cat.sit = cat.idle = 0;
  cat.swim = cat.wade = cat.water = 0;
}

// One frame of everything that moves, in landscape.js's order: the sea's
// clock, the cat, then the animals, given the cat as their `pose`.
// input: { move: [right, forward], run, jump }. Returns the world's clock.
export function stepWorld(world, dt, input = IDLE, { night = 0, wind = [4, 2], water = world.water } = {}) {
  world.time = (world.time ?? 0) + dt;
  const time = world.time;
  world.tick(time);
  const { walker } = world;
  const cat = walker.update(dt, input, null);
  const eye = walker.camera;
  world.fauna.update(time, wind, night, null);
  world.places.update({ time, night, wind, eye: [eye.x, eye.y, eye.z], pose: cat });
  world.critters.update(dt, time, cat, night);
  world.wildlife.update({ dt, time, night, wind, pose: cat, water, wake: world.wake, eye });
  return time;
}
const IDLE = { move: [0, 0], run: false, jump: false };
