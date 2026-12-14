import { smoothstep } from "./terrain.js";
import { ISLAND_WORLD } from "./world.js";

// A paw lands: a print in the ground and a step you can hear.
// Returns the surface kind (walker.surfaceKind), which the cat uses to
// decide whether sand flies.
export function landPaw(state, leg, x, z, heading, front, { side = 1, speed = 0, pace = speed } = {}, silent = false) {
  const cat = state.walker.cat;
  if (state.boat?.ride?.aboard) return silent || state.sound.step(10, cat.running, leg.startsWith("l") ? -0.15 : 0.15, { exact: true, front }), 0; // boat: paws on the deck leave no prints (sound: a hollow knock)
  const ground = state.walker.surface;
  // worlds: the terrain the walker stands on (world.js; the island's own).
  const world = state.walker.world ?? ISLAND_WORLD;
  const onRock = ground(x, z) > world.ground(x, z) + 0.03;
  // A paw set down in the water splashes instead of printing.
  const depth = state.walker.water(x, z).level - ground(x, z);
  const kind = world.kind(x, z, onRock, depth > 0.008);
  if (kind === 5) {
    state.pawWet = 1;
    // Rings and froth as big as the splash: deeper and faster, bigger.
    state.wake.ring(x, z, Math.min(2.5, 0.3 + depth * 6 + pace * 0.5));
    if (!silent) state.sound.step(kind, cat.running, leg.startsWith("l") ? -0.15 : 0.15, { x, z, front, depth, speed }); // sound: shallows plip, or a slosh belly deep
    return kind;
  }
  const inland = world.shore(x, z);
  const e = 0.03;
  const y = ground(x, z);
  // Seabed bared for a moment by a wave trough: the water comes back over
  // it, and a print drawn there would show as a dark square on the sea.
  if (y < 0.02 && inland < 0) {
    state.pawWet = 1;
    return kind;
  }
  const nx = ground(x - e, z) - ground(x + e, z);
  const nz = ground(x, z - e) - ground(x, z + e);
  const n = Math.hypot(nx, 2 * e, nz);
  const wet = 1 - smoothstep(0.6, 2, inland);
  // Wet sand wets the paws; each step elsewhere dries them a little.
  state.pawWet = kind === 1 ? 1 : state.pawWet * 0.88;
  state.landscape.addPrint({
    time: state.time,
    x,
    y,
    z,
    heading,
    front,
    side,
    normal: [nx / n, (2 * e) / n, nz / n],
    strength: kind === 0 ? state.pawWet * 0.9 : [0, 1, 0.9, 0.55, 0.3][kind],
    wet,
    // Dry sand crumbles; wet sand and soil hold a crisp edge.
    soft: [0, 0.1, 1, 0.7, 0.5][kind] * (1 - wet * 0.8),
    speed,
    rock: kind === 0,
  });
  if (!silent) state.sound.step(kind, cat.running, leg.startsWith("l") ? -0.15 : 0.15, { x, z, front, under: state.walker.surfaceAt?.(x, z) }); // sound: what is really under the paw (src/sound/surface.js)
  return kind;
}
