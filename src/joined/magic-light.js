// The gifts' light on the land for the joined frame: src/land-magic.js's
// update, packed into the core's MagicLight block (common.wgsl) instead of
// Three uniforms. Pure: no GPU. Positions out are Three world (coast z
// negated), as the core's shading and live's GLSL take them.
//
// Block layout (floats): on 0, glow 4..19, glowColour 20..35, lamp 36,
// beam 40, sheen 44, wakeSource 48, wakeFront 52, wakeColour 56, wakeTint 60,
// wakeShape 64, wakeWave 68, wakeEcho 72, wakeCat 76..83, glass 84, home 88.
import { PRINT_MAGIC } from "../cat-ground.js";
import { CAT_SCALE } from "../cat-rig.js";
import { nearestLights } from "../land-magic.js";
import { WAKE_LIGHT, wakingAt, frontArrival, waveAt, WAVE_ZERO, practicalLevel, lampCatch, lampSpin, flameFlicker } from "../waking.js";

export const MAGIC_LIGHT_FLOATS = 92;
const LAMP_PERIOD = 12;
const ASLEEP = { fireflies: 0, tideglow: 0, lamp: 0, stars: 0, seafolk: 0, boat: 0, home: 0, finale: 0 };
// Lamp glass lit with the lighthouse: the warm of the island's lamps (exposed linear units).
const GLASS = [1.0, 0.62, 0.3];

const smooth = (x, a, b) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// lamps: the island's lamps ({ x, y, z, colour, reach, power }, coast m);
// practicals: each keepsake's small steady light and the home lantern's
// pool; beacon: the lighthouse lamp; home: the home lantern's globe.
export function createMagicLight({ lamps = [], practicals = [], beacon = null, home = null } = {}) {
  const block = new Float32Array(MAGIC_LIGHT_FLOATS);
  // The core's MotionState wake fields (plants bow and glints catch as the
  // light passes: plant-motion.wgsl, shade-terrain.wgsl).
  const motion = { wakeSource: [0, -1000, 0, 1], wakeFront: [0, 1, 0, 0], wakeWave: [0, 1, 1, 0], wakeEcho: [0, 1, 0, 0] };
  let beamAngle = 0;
  let lastClock = null;
  const near = [];
  const slot = { light: null, fade: 0, k: 0 };
  const state = {
    lamp: { lit: 0, angle: 0, strength: 0, x: beacon?.x ?? 0, y: beacon?.y ?? 0, z: beacon?.z ?? 0 },
    lampLights: 0,
    home: 0,
    waking: null,
    wave: WAVE_ZERO,
    catLight: 0,
    on: false,
  };
  const set4 = (o, a, b, c, d) => { block[o] = a; block[o + 1] = b; block[o + 2] = c; block[o + 3] = d; };

  // magic: the shared record (magic.js). pose: the cat { x, y, z, heading }.
  // flies: the fireflies' light ({ centre, radius, light, home, homeRadius,
  // homeLight }) or null. pixelAngle: radians per shown pixel.
  function update({ magic = null, time = 0, dt = 0, night = 0, pose = null, flies = null, reduced = false, afloat = false, pixelAngle = 0.001 }) {
    const levels = magic?.levels ?? ASLEEP;
    const clock = magic?.clock ?? time;
    const step = lastClock === null ? 0 : Math.max(0, Math.min(0.25, clock - lastClock));
    lastClock = clock;
    block.fill(0);
    let on = 0;

    // The lighthouse lamp catches, then its beams turn once every 12 s.
    const lampLevel = levels.lamp ?? 0;
    const since = magic?.waking?.gift === "lamp" ? magic.waking.age : clock - (magic?.wakeAt?.lamp ?? Infinity);
    const caught = lampLevel > 0 ? lampCatch(since) * Math.min(1, lampLevel * 1.6) : 0;
    beamAngle = (beamAngle + step * ((Math.PI * 2) / LAMP_PERIOD) * lampSpin(since) * (lampLevel > 0 ? 1 : 0)) % (Math.PI * 2);
    const lamp = state.lamp;
    lamp.lit = caught;
    lamp.angle = beamAngle;
    lamp.strength = caught * (0.18 + 0.82 * night);
    state.lampLights = caught * (0.2 + 0.4 * smooth(night, 0.02, 0.3));
    if (beacon && caught > 0) {
      set4(36, beacon.x, beacon.y, -beacon.z, lamp.strength);
      set4(40, Math.cos(beamAngle), Math.sin(beamAngle), 70, 0);
      on = 1;
    }
    if (state.lampLights > 0) {
      const k = state.lampLights * 2.2;
      set4(84, GLASS[0] * k, GLASS[1] * k, GLASS[2] * k, 0);
      on = 1;
    }

    // 0: the fireflies round the cat; 1: the milkwood's crown, their home.
    if (flies && flies.light > 0) {
      set4(4, flies.centre[0], flies.centre[1], -flies.centre[2], flies.radius);
      set4(20, 0.95 * flies.light, 0.88 * flies.light, 0.45 * flies.light, flies.radius);
      on = 1;
    }
    if (flies && flies.homeLight > 0) {
      set4(8, flies.home[0], flies.home[1], -flies.home[2], flies.homeRadius);
      set4(24, 0.95 * flies.homeLight, 0.86 * flies.homeLight, 0.42 * flies.homeLight, flies.homeRadius);
      on = 1;
    }
    // 2: the wisp.
    const wisp = magic?.wisp;
    if (wisp?.visible && wisp.glow > 0) {
      const k = wisp.glow * (0.04 + 0.2 * night);
      set4(12, wisp.position[0], wisp.position[1], -wisp.position[2], 1.5);
      set4(28, wisp.colour[0] * k, wisp.colour[1] * k, wisp.colour[2] * k, 1.5);
      on = 1;
    }
    // 3: the nearest lit practical (a lamp, a keepsake's light, the home
    // lantern's pool), handed over between lights rather than popped.
    let best = null, bestK = 0, bestD = Infinity;
    if (pose) {
      if (state.lampLights > 0 && lamps.length) {
        nearestLights(lamps, pose.x, pose.z, near, 1);
        const l = lamps[near[0]];
        best = l;
        bestK = state.lampLights * (l.power ?? 0.7) * (0.25 + 0.75 * night);
        bestD = (l.x - pose.x) ** 2 + (l.z - pose.z) ** 2;
      }
      const nightGate = smooth(night, 0.05, 0.4);
      for (const p of practicals) {
        if (p.gift === "boat" && afloat) continue;
        const lvl = levels[p.gift] ?? 0;
        if (lvl <= 0 || nightGate <= 0) continue;
        const handover = magic?.waking?.gift === p.gift ? practicalLevel(magic.waking.age) : 1;
        const k = lvl * handover * nightGate * p.power;
        const d = (p.x - pose.x) ** 2 + (p.z - pose.z) ** 2;
        if (k > 0.003 && d < bestD) [best, bestK, bestD] = [p, k, d];
      }
    }
    if (slot.light && best && best !== slot.light) {
      const held = slot.light;
      const heldD = (held.x - (pose?.x ?? 0)) ** 2 + (held.z - (pose?.z ?? 0)) ** 2;
      const heldLit = lamps.includes(held) ? state.lampLights > 0 : (levels[held.gift] ?? 0) > 0;
      if (heldLit && bestD > heldD * 0.64) [best, bestK] = [held, slot.k ?? bestK];
    }
    const fadeStep = Math.min(1, Math.max(0, dt) * 4);
    if (best && best === slot.light) slot.fade = Math.min(1, slot.fade + fadeStep);
    else if (slot.light && slot.fade > 0) slot.fade = Math.max(0, slot.fade - fadeStep);
    else { slot.light = best; slot.fade = reduced ? 1 : fadeStep; }
    if (best === slot.light) slot.k = bestK;
    const shown = slot.light;
    if (shown && slot.fade > 0) {
      const flicker = shown.core ? flameFlicker(time, reduced) : 1;
      const k = (slot.k ?? 0) * slot.fade * flicker;
      set4(16, shown.x, shown.y, -shown.z, shown.reach ?? 3.5);
      set4(32, shown.colour[0] * k, shown.colour[1] * k, shown.colour[2] * k, shown.core ?? shown.reach ?? 3.5);
      on = 1;
    }

    // The home lantern's globe: its wick catches when lit, and it breathes.
    const homeLevel = levels.home ?? 0;
    const homeSince = magic?.waking?.gift === "home" ? magic.waking.age : clock - (magic?.wakeAt?.home ?? Infinity);
    state.home = homeLevel > 0 ? lampCatch(homeSince) * Math.min(1, homeLevel * 1.4) : 0;
    if (home && state.home > 0) {
      set4(88, home.x, home.y, -home.z, state.home * flameFlicker(time, reduced) * (0.2 + 1.7 * night));
      on = 1;
    }

    // The kindled light of a waking.
    const waking = magic?.waking;
    const spec = waking ? WAKE_LIGHT[waking.gift] : null;
    const w = spec ? wakingAt(waking.age, spec, night, reduced) : null;
    state.waking = w;
    motion.wakeFront[0] = 0; motion.wakeFront[2] = 0; motion.wakeFront[3] = 0;
    if (w && w.radius > 0 && w.inside + w.front + w.glint > 1e-4) {
      set4(48, waking.x, waking.y, -waking.z, spec.core);
      set4(52, w.radius, w.width, w.front, w.glint);
      set4(56, spec.tint[0] * w.inside, spec.tint[1] * w.inside, spec.tint[2] * w.inside, spec.ripple ?? 0);
      set4(60, spec.tint[0], spec.tint[1], spec.tint[2], spec.up ?? 0);
      set4(64, spec.body ?? spec.reach, 0, 0, 0);
      motion.wakeSource = [waking.x, waking.y, -waking.z, spec.core];
      motion.wakeFront = [w.radius, w.width, w.front, w.glint];
      on = 1;
    }
    // The wave crossing the island.
    const v = spec ? waveAt(waking.age, spec, night, reduced) : WAVE_ZERO;
    state.wave = v;
    motion.wakeWave = [0, 1, 1, 0];
    motion.wakeEcho = [0, 1, 0, 0];
    if (v.strength + v.echoStrength > 1e-4) {
      set4(48, waking.x, waking.y, -waking.z, spec.core);
      set4(60, spec.tint[0], spec.tint[1], spec.tint[2], block[63]);
      set4(68, v.radius, v.lead, v.tail, v.strength);
      set4(72, v.echo, 2.5 + 0.02 * v.echo, v.echoStrength, v.presence);
      motion.wakeSource = [waking.x, waking.y, -waking.z, spec.core];
      motion.wakeWave = [v.radius, v.lead, v.tail, v.strength];
      motion.wakeEcho = [v.echo, 2.5 + 0.02 * v.echo, v.echoStrength, v.presence];
      on = 1;
    }
    // The cat shadows the kindled light on the ground, by night.
    let catLight = 0;
    if (w && pose && w.inside > 0) {
      const dx = pose.x - waking.x, dy = (pose.y ?? 0) - waking.y, dz = pose.z - waking.z;
      const d2 = dx * dx + dy * dy + dz * dz, a2 = spec.core * spec.core;
      catLight = Math.sqrt(d2) < w.radius ? w.inside * (a2 / (d2 + a2)) : 0;
    }
    const shadow = night * smooth(catLight, 0.02, 0.12);
    if (shadow > 0) {
      const fx = Math.sin(pose.heading ?? 0) * 0.17 * CAT_SCALE, fz = Math.cos(pose.heading ?? 0) * 0.17 * CAT_SCALE;
      const y = (pose.y ?? 0) + 0.22 * CAT_SCALE;
      set4(76, pose.x + fx, y, -(pose.z + fz), shadow);
      set4(80, pose.x - fx, y, -(pose.z - fz), 0);
    }
    state.catLight = catLight;

    // The cat's prints answer the tideglow alone, flashing once as its
    // waking's front crosses them (cat-traces.js reads PRINT_MAGIC).
    let printFlash = 0;
    if (waking?.gift === "tideglow" && pose && !reduced) {
      const tCat = frontArrival(Math.hypot(pose.x - waking.x, pose.z - waking.z), spec);
      if (Number.isFinite(tCat)) printFlash = 0.6 * Math.exp(-((waking.age - tCat) ** 2) / 0.3);
    }
    PRINT_MAGIC.level.value = 0.4 * (levels.tideglow ?? 0) + printFlash;
    PRINT_MAGIC.night.value = night;
    PRINT_MAGIC.colour.value.setRGB(...WAKE_LIGHT.tideglow.tint);

    // Starlight: a cool sheen on the night land, and dew.
    const stars = (levels.stars ?? 0) * smooth(night, 0.3, 0.9);
    if (stars > 0) {
      set4(44, 0.0035 * stars, 0.0052 * stars, 0.011 * stars, stars);
      on = 1;
    }
    set4(0, on, time, pixelAngle, 0);
    state.on = on > 0;
    return state;
  }

  return { block, motion, state, update };
}
