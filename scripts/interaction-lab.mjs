// A paired colony experiment. Both treatments see the same cat trajectory.
// Only the current colony participates in the walker's solids.
import { Group } from "three";
import { createForest } from "../src/forest.js";
import { createPlaces } from "../src/places.js";
import { buildHomeLantern, homeLanternSite } from "../src/place-home.js";
import { createWalker } from "../src/walker.js";
import { createWildlife } from "../src/wildlife.js";
import { createSea } from "../src/sea-surface.js";
import { createWaveModes } from "../src/wave-modes.js";
import { swellUniform } from "../src/swell.js";
import { createBoatRide } from "../src/boat-ride.js";
import { HULL } from "../src/boat-forms.js";

const hz = Number(process.env.HZ ?? 30);
const angle = Number(process.env.ANGLE ?? 180);
const seeds = process.argv.slice(2).map(Number);
if (!seeds.length) seeds.push(1847, 1, 99999, 2, 3, 4, 5, 6, 7, 8, 9, 10, 128, 30, 889, 948, 988, 755);

function run(seed) {
  const land = new Group();
  const { obstacles } = createForest(land, seed);
  const places = createPlaces(land, seed, { shared: land.userData.forestShared });
  obstacles.trunks.push(...places.obstacles.trunks);
  obstacles.domes.push(...places.obstacles.domes);
  obstacles.blockers = places.blockers;
  const home = buildHomeLantern(homeLanternSite(obstacles), { light: false });
  obstacles.trunks.push(...home.surfaces.trunks);
  places.blockers.push(...home.surfaces.solids);
  const landmark = places.layout.find(p => p.id === "boat");
  const current = createWildlife(land, seed, { obstacles, boatPlace: landmark });
  const control = createWildlife(new Group(), seed, { obstacles });
  obstacles.bodies = current.bodies;
  const modes = createWaveModes(seed);
  const sea = createSea(seed, modes.data);
  const wind = [4, 2], swell = swellUniform(seed, wind);
  const walker = createWalker(obstacles, sea, null);
  const r = createBoatRide({ landmark, sea, bed: walker.bed, solids: walker.solids });
  walker.ride = r;
  r.attachHull(places.boatHull);
  r.wake();
  const { cat, camera } = walker;
  const yaw = landmark.facing + angle * Math.PI / 180;
  cat.x = landmark.x - 3 * Math.sin(yaw);
  cat.z = landmark.z - 3 * Math.cos(yaw);
  cat.y = walker.surface(cat.x, cat.z);
  cat.heading = camera.yaw = yaw;
  camera.targetY = cat.y;
  let push = null, float = null;
  const arms = [control, current].map(wild => ({
    wild, lane: Infinity, launching: Infinity, afloat: Infinity,
    birds: wild.penguins.birds.length,
    // How far the colony lives from the boat, and how many birds are within
    // 15 m of it when the run ends (the beach must keep its animals).
    colony: Math.hypot(wild.penguins.centre.x - landmark.x, wild.penguins.centre.z - landmark.z),
    near: 0,
  }));
  for (let i = 0; i < 18 * hz; i++) {
    const time = i / hz;
    modes.update(time, wind);
    sea.set(time, swell, wind);
    walker.update(1 / hz, { move: [0, time > 40 / 60 && time < 185 / 60 ? 1 : 0] });
    if (r.ride.state === "launching") push ??= time;
    if (r.afloat) float ??= time;
    for (const arm of arms) {
      const slipway = arm.wild === current && !r.afloat ? r.launcher : null;
      arm.wild.update({ dt: 1 / hz, time, wind, night: 0, pose: cat, water: walker.water, eye: camera, slipway, hull: arm.wild === current ? r.hull : null });
      for (const b of arm.wild.penguins.birds) {
        const radius = 0.17 * b.size;
        if (!r.afloat) arm.lane = Math.min(arm.lane, r.launcher.clearance(b.x, b.z) - radius);
        if (push === null) continue;
        const p = r.afloat ? r.state : r.ride.pose;
        const dx = b.x - p.x, dz = b.z - p.z;
        const fx = Math.sin(p.heading), fz = Math.cos(p.heading);
        // Signed planar distance to a simplified oriented hull footprint.
        const u = Math.abs(dx * fx + dz * fz) - HULL.half;
        const v = Math.abs(dx * fz - dz * fx) - HULL.beam / 2;
        const d = Math.min(0, Math.max(u, v)) + Math.hypot(Math.max(u, 0), Math.max(v, 0)) - radius;
        const phase = r.afloat ? "afloat" : "launching";
        arm[phase] = Math.min(arm[phase], d);
      }
    }
  }
  for (const arm of arms) {
    arm.near = arm.wild.penguins.birds.filter(b => Math.hypot(b.x - landmark.x, b.z - landmark.z) < 15).length;
    arm.wild.dispose();
    delete arm.wild;
  }
  return { seed, hz, angle, push, float, control: arms[0], current: arms[1] };
}
for (const seed of seeds) console.log(JSON.stringify(run(seed), (_, v) =>
  typeof v === "number" ? Number(v.toFixed(3)) : v));
