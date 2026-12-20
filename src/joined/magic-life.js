// The island's gifts in the joined frame: live's shared record (magic.js)
// and live's story (journey.js: the fallen star, the wisp leading the cat
// from light to light, each keepsake waking its gift), run on the joined
// frame's walker. The land's light (magic-light.js), the sea's and sky's
// (sea-sky-magic.js through world.js) and the prints all read the record.
//
// QA: `force` wakes gifts at load ("all" or a list, as live's ?magic=);
// wakeNow(gift) plays a gift's waking at its keepsake without the story.
import { createMagic, LEVELS } from "../magic.js";
import { createJourney, createWakingQA } from "../journey.js";
import { WAKE_LIGHT, createWaking, wakingSource } from "../waking.js";
import { HOME_LANTERN } from "../place-home.js";
import { groundHeight } from "../terrain.js";
import { createMagicLight } from "./magic-light.js";

// Anything asked of it is a no-op (the story's cards and lines are page UI).
const quiet = () => new Proxy({}, { get: () => () => {} });

export function createMagicLife({ seed, walker, obstacles, lights, boat = null, force = [], story = true, now = () => performance.now() / 1000 }) {
  const forced = force.includes("all") ? LEVELS : force;
  const magic = createMagic({ force: forced });
  const home = lights?.home ? { x: lights.home.site.x, z: lights.home.site.z, lamp: lights.home.lamp } : null;
  const surface = (x, z) => walker.surface(x, z);
  // Each keepsake's small steady light (landscape.js practicals).
  const practicals = [
    ["tideglow", WAKE_LIGHT.tideglow.tint, 1.6, 0.35],
    ["seafolk", WAKE_LIGHT.seafolk.tint, 2.2, 0.45],
  ].map(([gift, colour, reach, power]) => {
    const at = wakingSource(gift, { pois: lights?.pois ?? [], blockers: lights?.blockers ?? [], anchors: lights?.wakingAnchors, surface: gift === "seafolk" ? surface : groundHeight });
    return at && { x: at[0], y: at[1] + (gift === "seafolk" ? 0.25 : 0), z: at[2], colour, reach, power, gift };
  }).filter(Boolean);
  if (home) practicals.push({ ...home.lamp, colour: HOME_LANTERN.colour, reach: HOME_LANTERN.reach, core: HOME_LANTERN.core, power: HOME_LANTERN.power, gift: "home" });
  const light = createMagicLight({ lamps: lights?.lamps ?? [], practicals, beacon: lights?.beacon ?? null, home: home?.lamp ?? null });

  // The parts of live's main.js state the story reads.
  const boatState = { lantern: null, ride: boat?.ride ?? null };
  const state = {
    seed, magic, walker, boat: boatState, time: 0, date: new Date(), sound: null, thread: null,
    celestial: null, skyEvents: null,
    landscape: {
      home, pois: lights?.pois ?? [], places: { crown: lights?.crown ?? null }, obstacles: { ...obstacles, blockers: lights?.blockers ?? [] },
      wakingPlaces: { crown: lights?.crown ?? null, beacon: lights?.beacon ?? null, anchors: lights?.wakingAnchors ?? null },
      camera: { fov: 58 }, wisp: null, interest: null,
    },
  };
  const journey = story ? createJourney({
    state, card: quiet(), findLine: quiet(), now,
    sky: { run: () => {}, running: () => false, live: () => {}, nowMinutes: () => 0, liveMinutes: () => 0 },
    storage: null,
  }) : null;
  let attached = false;
  let tickAt = 0;

  // live's `?perf` QA (skycope.waking): play(gift), freeze(gift, age), clear().
  const qa = createWakingQA(state);
  // The home lantern has no keepsake place: its waking is at its globe.
  function wakeNow(gift, age = 0, frozen = false) {
    if (gift !== "home") return frozen ? qa.freeze(gift, age) : qa.play(gift);
    qa.clear();
    magic.wake("home", { quiet: true });
    magic.wakeAt.home = magic.clock - age;
    return (magic.waking = home ? createWaking("home", [home.lamp.x, home.lamp.y, home.lamp.z], { age, frozen }) : null);
  }

  return {
    magic,
    light,
    journey,
    practicals,
    home,
    wakeNow,
    waking: qa,
    // Per frame, after the walker: dt scene seconds, realDt wall seconds.
    // celestial: the sky's (world.js); lantern: the boat's [x, y, z, k] or null.
    // pose: where the cat stands when the walker does not drive it (the fixed views).
    // flies: the fireflies' light, or a function giving it once the record has stepped.
    update(dt, realDt, { time, celestial, night, lantern = null, afloat = false, flies = null, pixelAngle, driven = true, pose = null }) {
      state.time = time;
      state.celestial = celestial;
      boatState.lantern = lantern;
      if (journey && driven) {
        if (!attached) {
          journey.attach();
          journey.meet(2);
          attached = true;
        }
        journey.update(realDt, { celestial, interest: null, blocked: false, trying: false });
        tickAt += realDt;
        if (tickAt >= 0.25) { tickAt = 0; journey.tick(); }
      }
      magic.update(dt, time, realDt);
      const cat = walker.cat;
      return light.update({
        magic, time, dt, night, pose: driven ? { x: cat.x, y: cat.y, z: cat.z, heading: cat.heading } : pose,
        flies: typeof flies === "function" ? flies() : flies, afloat, pixelAngle,
      });
    },
    // The record as the sea and sky take it (world.atmosphereFor): the
    // land's own lamp, so the beam on the land and on the sea are one.
    seaMagic(lantern = null) {
      return { record: magic, lamp: lights?.beacon ? light.state.lamp : null, lantern };
    },
    // Anything awake or waking (else the fixed views keep their own fixture).
    get active() { return !!magic.waking || LEVELS.some((g) => magic.levels[g] > 0); },
    get holdsCat() { return journey?.holdsCat ?? false; },
    get timeScale() { return journey?.timeScale ?? 1; },
  };
}
