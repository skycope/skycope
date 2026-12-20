// The six joined views. Forest, storm, shore and seaback are the core's
// cat-follow cameras (src/core/cameras.js). Boat is the sea lab's boat
// camera (src/sea-lab.js: 1.45 m over the water off the island, with a
// boat and swimmer wake). Night is seaback after dark with the tideglow and
// the lighthouse lamp awake (the sea lab's night). Every view's time and
// weather go through the core's lighting (src/core/lighting.js), so the
// land, sky and sea share one sun.
import { createCameras } from "../core/cameras.js";
import { ISLAND, islandPoint } from "../terrain.js";

export const VIEW_ORDER = ["forest", "storm", "shore", "boat", "seaback", "night"];

const coastBearingToAzimuth = (dx, dz) => Math.atan2(dx, dz) - Math.PI / 4;

export function createViews(obstacles) {
  const core = createCameras(obstacles);
  // The sea lab's boat looked out to sea (that lab draws no land). Here it
  // looks back at the island, with its boat-and-swimmer wake ahead of it.
  const boatPt = islandPoint(-1.7, -14);
  const boatEye = [boatPt.x + 2.0, 1.45, boatPt.z + 2.5];
  const toIsland = [ISLAND.x - boatEye[0], ISLAND.z - boatEye[2]];
  const toLen = Math.hypot(toIsland[0], toIsland[1]);
  const ahead = { x: boatEye[0] + (toIsland[0] / toLen) * 7 - 3, z: boatEye[2] + (toIsland[1] / toLen) * 7 + 2 };
  return {
    forest: { ...core.forest },
    storm: { ...core.storm },
    shore: { ...core.shore },
    boat: {
      name: "boat",
      label: "Boat (clear, 12:30)",
      weather: "clear",
      minutes: 750,
      eye: boatEye,
      cat: [boatEye[0], 0, boatEye[2]],
      azimuth: coastBearingToAzimuth(toIsland[0] + 0.25 * toIsland[1], toIsland[1] - 0.25 * toIsland[0]),
      pitch: -0.1,
      wakeAt: ahead,
    },
    seaback: { ...core.seaback },
    // The sea lab's open view (src/sea-lab.js): open sea to the horizon from
    // 5.5 m up. Not in VIEW_ORDER (benches and keys stay the six).
    open: {
      name: "open",
      label: "Open sea (clear, 13:30)",
      weather: "clear",
      minutes: 810,
      eye: [-12.0, 5.5, -26.0],
      cat: [-12.0, 0, -26.0],
      azimuth: coastBearingToAzimuth(-0.8, -0.6),
      pitch: -0.14,
    },
    // Along the coast from low over the water (Sky's flicker pictures, 17 Dec):
    // far kelp beds, the island's reflection, the horizon. QA only.
    coastwater: {
      name: "coastwater",
      label: "Along the coast, low (clear, 13:30)",
      weather: "clear",
      minutes: 810,
      eye: [47.6, 1.2, -10.0],
      cat: [47.6, 0, -10.0],
      azimuth: 40 * Math.PI / 180,
      pitch: -0.07,
    },
    night: {
      ...core.seaback,
      name: "night",
      label: "Night (clear, 22:00, tideglow + lamp)",
      minutes: 1320,
      magicGifts: ["tideglow", "lamp"],
    },
  };
}

export { ISLAND };
