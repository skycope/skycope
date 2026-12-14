import { groundHeight, shoreDistance, HOME_START } from "./terrain.js";
import { seabedDepth, shoreAlong } from "./sea-surface.js";

// worlds: the ground a walker stands on (docs/review/worlds-study.md 7d).
//
// A world provider answers the questions the walker, its camera boom and
// its footing ask of the land, so the same cat and camera can walk the
// island or an enclosed scene (the roots, the sea below) without either
// knowing which:
//
//   id                     which world ("island", "roots", ...)
//   ground(x, z)           the terrain's height (m), boulders not included
//   shore(x, z)            signed distance inland from the waterline (m):
//                          negative at sea; an enclosed scene with no sea
//                          answers a large positive number everywhere
//   seabed(x, z, inland)   the seabed's height where inland < 0, else −∞
//   kind(x, z, onRock, inWater)
//                          how a paw print and a footstep sound (walker.js
//                          surfaceKind: 0 rock, 1 wet sand, 2 dry sand,
//                          3 dune scrub, 4 forest floor, 5 water)
//   spawn                  { x, z, heading }: where the cat starts (home())
//
// The obstacles (trunks, domes, blockers incl. `roof` ceilings, bodies,
// waters) stay the walker's first argument, as they always were; a scene
// carries its own on `obstacles`.
//
// The island is the default everywhere, and is its terrain functions
// themselves, not wrappers: nothing on the island changes, bit for bit.
export const ISLAND_WORLD = Object.freeze({
  id: "island",
  ground: groundHeight,
  shore: shoreDistance,
  seabed(x, z, inland) {
    return inland < 0 ? -seabedDepth(-inland, shoreAlong(x, z)) : -Infinity;
  },
  kind(x, z, onRock, inWater = false) {
    if (inWater) return 5;
    if (onRock) return 0;
    const inland = shoreDistance(x, z);
    if (inland < 1.7) return 1;
    if (inland < 6) return 2;
    if (inland < 11) return 3;
    return 4;
  },
  spawn: HOME_START,
});

// Fills in what an enclosed scene's provider leaves out: no sea (the shore
// far inland everywhere, no seabed), footsteps on rock.
export function enclosedWorld(provider) {
  return {
    shore: () => 1e3,
    seabed: () => -Infinity,
    kind: (x, z, onRock, inWater = false) => (inWater ? 5 : 0),
    ...provider,
  };
}
