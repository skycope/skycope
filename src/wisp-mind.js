// The wisp's mind: a small star that has fallen onto the island and cannot
// climb home alone (story-and-wow.md). It falls in the first seconds, tries
// to rise and sinks back, and then leads the cat to the island's old
// lights by behaviour, never by arrow: it eases ahead and waits where it
// can be seen, drifts back toward the cat when it dawdles, comes back for a
// cat that wanders off, circles the cat when it sits (and sits with it at
// sunset), comes when it is meowed at, peeks at animals, looks up at a
// falling star, and dives into a light when it is lit. After each light it
// tries to rise again and gets a little higher (`reach`); after the last it
// stays up, over the summit. Pure (no three.js, no DOM): journey.js drives
// it each frame and wisp.js draws it.
//
// One body. Whatever its mind is doing, the light is a single point with a
// continuous position and velocity: each mode only says where it would like
// to be (`goal`) and how it moves there (MOTION: pace, acceleration,
// response). The goal is eased into an `aim`, the body pursues the aim with
// bounded speed and acceleration (critically damped as it arrives), and its
// idle life is a slow drift laid on the aim, never on the drawn point. The
// integration runs in fixed substeps of at most 1/120 s, so it moves the
// same at 30, 60 and 120 Hz. Ground, water, trunks, the landmarks' solids
// and the cat push on it as smooth fields, with a hard stop behind them.
// Only the fall and scripted flights place it, and they hand over their
// velocity when they end.
//
// Coast metres throughout. Over the sea it only goes where the cat can swim
// (inside SWIM_LIMIT).
import { groundHeight, shoreDistance, ISLAND } from "./terrain.js";
import { seededRandom } from "./random.js";
import { createRoutes } from "./wisp-route.js";
import { createBlockers, primitiveDistance } from "./blockers.js";

export const WISP = {
  // How high it waits while leading (inland, over the scrub, higher).
  wait: 1.25,
  waitHigh: 1.95,
  // How far ahead it waits for a walking / running cat, how near the cat
  // comes before it moves on, and how far the cat strays before it comes back.
  hop: 7,
  hopRun: 11,
  near: 4.5,
  stray: 16,
  // Seconds without the cat getting any closer before it gives up leading
  // and keeps the cat company instead (and tries again now and then).
  patience: 45,
  // Clearance from trunks, and how far inside the swim limit it keeps.
  clear: 0.35,
  sea: 3,
  // How high it climbs after each light, by how many are lit (0: the
  // first try, out of the sand; 6: every light, and it stays up).
  reach: [1.5, 3, 5, 6.5, 8, 10, 12],
  // The fall: how long it takes, and the beats after it lands.
  fall: 1.4,
  landed: 1.0,
};

// How it moves, by what it is doing: top speed (m/s), the most it
// accelerates (m/s²), how quickly it closes on its aim near the end (1/s;
// critically damped), how quickly the aim swings onto a new goal (rad/s;
// critically damped too), and how far it drifts about the aim (m).
const MOTION = {
  greet: { pace: 4.5, accel: 8, response: 2, aim: 6, drift: 0.12 },
  lead: { pace: 6, accel: 6, response: 1.4, aim: 4, drift: 0.12 },
  leadRun: { pace: 9, accel: 8, response: 1.5, aim: 4.5, drift: 0.1 },
  pinned: { pace: 3, accel: 5, response: 1.6, aim: 4.5, drift: 0.03 },
  fetch: { pace: 8, accel: 9, response: 1.8, aim: 6, drift: 0.1 },
  company: { pace: 4, accel: 6, response: 1.4, aim: 4.5, drift: 0.3 },
  tug: { pace: 5, accel: 6, response: 1.6, aim: 4.5, drift: 0.15 },
  circle: { pace: 3, accel: 5, response: 2, aim: 6, drift: 0.06 },
  sunset: { pace: 1.5, accel: 3, response: 1.4, aim: 4.5, drift: 0.03 },
  rise: { pace: 9, accel: 14, response: 3, aim: 12, drift: 0.05 },
  aloft: { pace: 1, accel: 2, response: 1, aim: 3, drift: 0.4 },
  answer: { pace: 10, accel: 14, response: 2.4, aim: 9, drift: 0.05 },
  peek: { pace: 5, accel: 6, response: 1.6, aim: 4.5, drift: 0.15 },
  gaze: { pace: 2, accel: 4, response: 1.4, aim: 4.5, drift: 0.05 },
  approach: { pace: 12, accel: 20, response: 3, aim: 12, drift: 0.03 },
  plunge: { pace: 10, accel: 30, response: 4.5, aim: 18, drift: 0 },
  gone: { pace: 2, accel: 20, response: 4, aim: 18, drift: 0 },
  emerge: { pace: 3, accel: 6, response: 1.6, aim: 6, drift: 0.05 },
};
// The integrator's step (s): every frame is cut into steps no longer.
const STEP = 1 / 120;
// The fields that keep it out of things: how far out each starts pushing
// (m), and how hard each pushes (m/s² at its band's inner edge).
const BAND = { ground: 0.15, trunk: 0.5, solid: 0.45, cat: 0.3 };
const PUSH = { ground: 48, trunk: 24, solid: 24, cat: 24 };
// The cat's body, as the light keeps clear of it: a sphere this far above
// its feet, this big.
const CAT = { y: 0.2, r: 0.42 };
// How high it is when it lifts out of the sand: just clear of the ground's push.
const SAND = 0.25;

const TAU = Math.PI * 2;
const NONE = [];
// Modes nothing interrupts (a meow, a meteor, an animal).
const BUSY = new Set(["dive", "fall", "landed", "rise", "reach", "aloft", "script"]);
// Modes that place it rather than steer it.
const PLACED = new Set(["hidden", "fall", "landed", "script"]);

// obstacles: { trunks: [{ x, z, r }], domes: [{ x, z, r, … }], blockers } (walker.js).
export function createWispMind({ seed = 1, obstacles = null, surface = groundHeight, swimLimit = 24 } = {}) {
  const random = seededRandom((seed ^ 0x3157a1) >>> 0);
  const world = obstacles ?? { trunks: [], domes: [] };
  const grid = obstacleGrid(world);
  // The landmarks' walls, timbers and towers (not the milkwood's leafy
  // crown: a light may go among leaves).
  const solids = createBlockers((world.blockers ?? []).filter((p) => p.k !== 3), []);
  const reach = swimLimit - WISP.sea;
  // The body: where it is drawn, and its velocity. The goal its mind wants,
  // and the aim it is steering for (the goal, eased).
  const body = { x: 0, y: -100, z: 0 };
  const vel = { x: 0, y: 0, z: 0 };
  const goal = { x: 0, y: 0, z: 0 };
  const aim = { x: 0, y: 0, z: 0 };
  const aimVel = { x: 0, y: 0, z: 0 };
  // How it moves now (MOTION, eased from one mode's to the next).
  const feel = { ...MOTION.greet };
  // Where it waits while leading.
  const perch = { x: 0, z: 0, set: false };
  const scratch = { x: 0, z: 0 };
  const phase = [random() * TAU, random() * TAU, random() * TAU, random() * TAU];
  let mode = "hidden";
  let modeAt = 0;
  // The mode just entered, until its case has seen it.
  let fresh = null;
  let clock = 0;
  let glow = 0;
  let flare = 0;
  let visible = false;
  // Leading: the best distance the cat has been from the target, and when.
  let best = Infinity;
  let bestAt = 0;
  let target = null;
  let lastTug = 0;
  // The fall (from, to, start clock) and the climb after a light (`reach`):
  // where it climbs from, how high, and what it goes back to after.
  const fallen = { from: { x: 0, y: 0, z: 0 }, to: { x: 0, y: 0, z: 0 }, seconds: WISP.fall, speed: 1, eye: null };
  const climb = { x: 0, z: 0, height: 0, stay: false, from: 0 };
  // A scripted flight (the ending's rise, a call down): fn(dt, clock) →
  // { x, y, z, glow, calm } each frame, or null when it is over.
  let script = null;
  let scriptThen = "lead";
  // Landed: the light it makes on landing (the embers), for the land layer.
  let landedAt = -Infinity;
  let orbit = random() * TAU;
  let lastPeek = -Infinity;
  let sitFor = 0;
  let perchBest = Infinity;
  let perchBestAt = 0;
  let reroute = 0;
  let tryingAt = -Infinity;
  // Waiting at the perch (0 on the way … 1 settled there), and how far it
  // has drifted back toward a cat that stands still (0 … 1).
  let settled = 0;
  let still = 0;
  let lookBack = 0;
  // Pinned: pressing on and going nowhere (a trunk, a keel), since when.
  const pinAt = { x: 0, z: 0 };
  let pinned = 0;
  const tugFrom = { x: 0, z: 0 };
  // Somewhere else placing it frame after frame (the boat's tow): when.
  let placedAt = -Infinity;
  const placedTo = { x: 0, y: 0, z: 0 };
  let lastDt = 1 / 60;
  // Gazing at a falling star: where it holds.
  const gazeAt = { x: 0, y: 0, z: 0 };
  // The way to the current target (routes.find), and how far along the cat is.
  const routes = createRoutes({ obstacles: world, surface, reach });
  let route = null;
  let routeFor = null;
  let routeAt = 0;
  let previous = "lead";
  // A ceremony's dive ({ x, y, z } of the keepsake) while one plays.
  const dive = { x: 0, y: 0, z: 0, at: 0 };
  let stage = "";
  let stageAt = 0;
  const setStage = (next) => {
    stage = next;
    stageAt = clock;
  };

  const set = (next) => {
    if (next === mode) return;
    if (mode !== "answer" && mode !== "peek" && mode !== "gaze") previous = mode;
    mode = next;
    modeAt = clock;
    fresh = next;
  };
  const since = () => clock - modeAt;
  // Put the body (and its aim) at (x, y, z) moving at k × (x, y, z) − from:
  // placed by a scripted flight or the boat, steering carries on from there.
  const put = (x, y, z, from = body, k = 0) => {
    vel.x = aimVel.x = (x - from.x) * k;
    vel.y = aimVel.y = (y - from.y) * k;
    vel.z = aimVel.z = (z - from.z) * k;
    body.x = aim.x = x;
    body.y = aim.y = y;
    body.z = aim.z = z;
    floorFelt = NaN;
  };
  // Outright, at rest (it was not drawn, or moved a long way).
  const jump = (x, y, z) => put(x, y, z);

  const mind = {
    // Where it is drawn, and its glow (0 hidden … ~1.6 flaring).
    position: body,
    // (The same point: there is nothing laid over the body.)
    body,
    get glow() {
      return glow;
    },
    get visible() {
      return visible;
    },
    get mode() {
      return mode;
    },
    // The dive's stage: "approach", "plunge", "gone" (the gift wakes as it
    // goes in), "emerge"; "" when not diving.
    get stage() {
      return mode === "dive" ? stage : "";
    },
    // Appear: rises out of the sand a few metres ahead of the cat.
    appear(cat) {
      if (mode !== "hidden") return;
      const ahead = 5.5;
      const p = keepInside(cat.x + Math.sin(cat.heading) * ahead, cat.z + Math.cos(cat.heading) * ahead);
      jump(p.x, surface(p.x, p.z) + SAND, p.z);
      vel.y = 1.6;
      visible = true;
      flare = 0.35;
      set("greet");
    },
    // The fall: out of the sky from `from` ({ x, y, z }, far up along a
    // fireball's track) to the sand at `to` ({ x, z }) in `seconds`, faster
    // and faster; then a moment gone (`landed`), then it lifts out of the
    // sand, tries to climb, gets to `WISP.reach[0]` and sinks back
    // ("rise"), and leads. `speed` < 1 (a call down): gentler, and it goes
    // straight to keeping company.
    // `eye` ({ x, y, z }, the lens): it comes down along the line the sky
    // draws its streak on (the direction from the eye turning evenly, the
    // distance closing), so the two are one falling star.
    fall(from, to, { seconds = WISP.fall, speed = 1, eye = null } = {}) {
      const p = keepInside(to.x, to.z);
      fallen.eye = eye ? { x: eye.x, y: eye.y, z: eye.z } : null;
      Object.assign(fallen.from, { x: from.x, y: from.y, z: from.z });
      fallen.to.x = p.x;
      fallen.to.z = p.z;
      fallen.to.y = surface(p.x, p.z) + (speed < 1 ? 0.7 : 0.12);
      fallen.seconds = seconds / Math.max(speed, 0.05);
      fallen.speed = speed;
      jump(from.x, from.y, from.z);
      visible = true;
      script = null;
      flare = 0;
      set("fall");
    },
    // The time the light landed (clock seconds), for the embers and the
    // sand puff; -Infinity before it has.
    get landedAt() {
      return landedAt;
    },
    get clock() {
      return clock;
    },
    // After a light: a climb to WISP.reach[lit] over 2.2 s, a hang, a slow
    // sink back (`lit`: lights lit, 0…6). With every light lit it does not
    // sink: it stays up ("aloft"), drifting over the summit.
    reach(lit) {
      if (mode === "hidden" || mode === "fall" || mode === "landed") return;
      const n = Math.max(0, Math.min(WISP.reach.length - 1, Math.round(lit)));
      climb.x = body.x;
      climb.z = body.z;
      climb.from = body.y - surface(body.x, body.z);
      climb.height = WISP.reach[n];
      climb.stay = n >= WISP.reach.length - 1;
      set("reach");
    },
    // Where it hovers once every light is lit: over (x, z), high.
    summit: null,
    // A scripted flight (see `script` above); `then`: the mode after it.
    fly(fn, then = "lead") {
      script = fn;
      scriptThen = then;
      visible = true;
      set("script");
    },
    // Gone from the island (home in the sky): nothing drawn, nothing led.
    away() {
      script = null;
      visible = false;
      glow = 0;
      set("hidden");
    },
    // The ceremony: dive into the keepsake at (x, y, z); `end()` lets it go.
    dive(x, y, z) {
      // Not met yet: it comes down out of the sky to do it.
      if (mode === "hidden") jump(x, y + 6, z);
      Object.assign(dive, { x, y, z, at: clock });
      visible = true;
      setStage("approach");
      set("dive");
    },
    end() {
      best = Infinity;
      bestAt = clock;
      perch.set = false;
      set("greet");
    },
    // Somewhere else moved it (the boat tows it while the cat is aboard):
    // carry on from there, so it does not slide back across the bay after.
    // Placed frame after frame, it carries the velocity it was moved with.
    place(x, y, z) {
      const steady = clock - placedAt < 0.15 && Math.hypot(x - placedTo.x, y - placedTo.y, z - placedTo.z) < 1;
      put(x, y, z, placedTo, steady ? 1 / lastDt : 0);
      Object.assign(placedTo, body);
      placedAt = clock;
    },
    // Back to before it met the cat (begin again).
    reset() {
      visible = false;
      glow = 0;
      jump(0, -100, 0);
      perch.set = false;
      set("hidden");
    },
    // dt: seconds (wall clock). ctx:
    //   cat         walker.cat
    //   target      { x, z } of where to lead, or null (nothing left: keep company)
    //   night       0 day … 1 night
    //   call        true on the frame the cat meows
    //   interest    an animal or critter near the cat ({ x, y, z, kind }), or null
    //   meteor      true while a falling star is in the sky
    //   sunset      the sun is going down (sit together)
    //   gifts       how many gifts are awake (it grows a little brighter)
    //   trying      the player is pressing to move
    update(dt, ctx) {
      dt = Math.min(Math.max(dt, 0), 0.1);
      clock += dt;
      if (dt > 0) lastDt = dt;
      const cat = ctx.cat;
      if (mode === "hidden" || !cat) {
        glow += (0 - glow) * Math.min(1, dt * 4);
        return mind;
      }
      if (ctx.target !== target) {
        target = ctx.target;
        best = Infinity;
        bestAt = clock;
        perch.set = false;
      }
      if (PLACED.has(mode)) return placed(dt, ctx);
      const catY = Number.isFinite(cat.y) ? cat.y : surface(cat.x, cat.z);
      const sitting = cat.sit > 0.85;
      sitFor = sitting ? sitFor + dt : 0;
      if (ctx.trying || Math.abs(cat.speed) > 0.05) tryingAt = clock;
      if (Math.abs(cat.speed) < 0.3 || Math.hypot(cat.x - pinAt.x, cat.z - pinAt.z) > 0.4) {
        pinAt.x = cat.x;
        pinAt.z = cat.z;
        pinned = 0;
      } else pinned += dt;
      still = Math.abs(cat.speed) < 0.15 ? still + dt : 0;
      // A cat that has sat a while (not one that has only just stopped).
      const longSit = sitFor > (ctx.sunset ? 3 : 10);
      let rest = 0.6 + 0.4 * (ctx.night ?? 0);
      let style = MOTION[mode] ?? MOTION.greet;
      // Drawn back toward the cat while leading (0 … 1), and settled at the perch.
      let back = 0;
      let waiting = 0;

      // Things that interrupt whatever it is doing.
      const free = !BUSY.has(mode);
      if (free && ctx.call) {
        set("answer");
        flare = Math.max(flare, 0.25);
      }
      if (free && mode !== "answer" && ctx.meteor && mode !== "gaze") set("gaze");
      if (free && mode !== "answer" && mode !== "gaze" && ctx.interest && isAnimal(ctx.interest.kind) && clock - lastPeek > 40 && mode !== "peek") {
        lastPeek = clock;
        set("peek");
      }
      // While leading, how the cat is getting on.
      let toTarget = Infinity;
      if (target) {
        toTarget = Math.hypot(target.x - cat.x, target.z - cat.z);
        if (toTarget < best - 2) {
          best = toTarget;
          bestAt = clock;
        }
      }
      const ignored = target && clock - bestAt > WISP.patience;

      const ran = mode;
      switch (mode) {
        case "greet": {
          // Comes to the cat, loops round it once, then sets off.
          orbit += dt * 2.4;
          goal.x = cat.x + Math.sin(orbit) * 1.3;
          goal.z = cat.z + Math.cos(orbit) * 1.3;
          goal.y = catY + 0.7;
          if (since() > 2.4) set(target ? "lead" : "company");
          break;
        }
        case "lead": {
          if (!target) {
            set("company");
            break;
          }
          if (longSit) {
            set(ctx.sunset ? "sunset" : "circle");
            break;
          }
          if (ignored) {
            set("company");
            lastTug = clock;
            best = toTarget;
            bestAt = clock - 10;
            break;
          }
          if (pinned > 1.5) {
            // The cat is stuck: it comes back, low, to the cat's free side
            // (behind it, away from what it is pushing on) and holds still.
            goal.x = cat.x - Math.sin(cat.heading) * 1.1 + Math.cos(cat.heading) * 0.5;
            goal.z = cat.z - Math.cos(cat.heading) * 1.1 - Math.sin(cat.heading) * 0.5;
            goal.y = catY + 0.45;
            style = MOTION.pinned;
            perch.set = false;
            break;
          }
          const running = cat.running || Math.abs(cat.speed) > 2;
          // Far from the keepsake it leads in longer hops (the way is long).
          const hopLength = (running ? WISP.hopRun : WISP.hop) + Math.min(4, Math.max(0, toTarget - 20) / 12);
          const toPerch = perch.set ? Math.hypot(perch.x - cat.x, perch.z - cat.z) : Infinity;
          // (With a route, the perch may stand off the straight line on purpose.)
          const perchToTarget = perch.set && !route ? Math.hypot(target.x - perch.x, target.z - perch.z) : -Infinity;
          const routeEnd = route ? Math.hypot(route[route.length - 2] - cat.x, route[route.length - 1] - cat.z) : Infinity;
          let high = 0;
          if (toTarget < 9 || (routeEnd < 3 && toTarget < 16)) {
            // Nearly there (or as near as the way goes): wait over the keepsake itself.
            perch.x = target.x;
            perch.z = target.z;
            perch.set = true;
            high = WISP.wait + 0.6;
          } else if (!perch.set || toPerch < WISP.near + (hopLength - WISP.hop) * 0.4 || (running && toPerch < WISP.near + 3) || perchToTarget > toTarget + 2) {
            // The cat has caught up (or the perch is behind it): on to the next.
            choosePerch(cat, target, hopLength, 0);
            flare = Math.max(flare, 0.12);
          } else if (clock - perchBestAt > 6 && clock - tryingAt < 2 && toPerch > WISP.near) {
            // The cat cannot get to it (a rock, a gully): another way round.
            choosePerch(cat, target, Math.min(hopLength, 6), ++reroute);
            flare = Math.max(flare, 0.2);
          } else if (toPerch > WISP.stray) {
            // Dawdling or wandering off: come back for the cat.
            set("fetch");
            break;
          }
          const nowToPerch = Math.hypot(perch.x - cat.x, perch.z - cat.z);
          if (nowToPerch < perchBest - 0.5) {
            perchBest = nowToPerch;
            perchBestAt = clock;
          }
          goal.x = perch.x;
          goal.z = perch.z;
          // Over the scrub and bushes inland it waits higher, where it shows.
          goal.y = surface(perch.x, perch.z) + (high || (shoreDistance(perch.x, perch.z) > 7 ? WISP.waitHigh : WISP.wait));
          // (It keeps ahead of a running cat, but does not dart about: it
          // is leading, not playing.)
          style = running ? MOTION.leadRun : MOTION.lead;
          // Settled at the perch: it drifts about there. A cat that stands
          // still a while: it drifts back toward it, slowly, hangs a moment
          // and goes back ("come on"), every nine seconds.
          const there = Math.hypot(body.x - perch.x, body.z - perch.z);
          waiting = there < 1.6 ? 1 : there > 3 ? 0 : -1;
          if (still > 4) {
            const s = ((still - 4) % 9) / 5;
            back = s < 1 ? Math.sin(Math.PI * s) ** 2 : 0;
          }
          // Far off, a slow brightening now and then, so it can be found.
          if (settled > 0.5 && nowToPerch > 6) flare = Math.max(flare, 0.3 * Math.max(0, Math.sin(clock * 1.1 + phase[2])) ** 14);
          break;
        }
        case "fetch": {
          // Back to the cat, a loop round it, then lead again.
          orbit += dt * 2.6;
          const d = Math.hypot(body.x - cat.x, body.z - cat.z);
          const r = 1.1 * smooth(3.2, 1.8, d);
          goal.x = cat.x + Math.sin(orbit) * r;
          goal.z = cat.z + Math.cos(orbit) * r;
          goal.y = catY + 0.75;
          if ((d < 2.2 && since() > 2.2) || since() > 8) {
            perch.set = false;
            set(target ? "lead" : "company");
          }
          break;
        }
        case "company": {
          // Nothing to lead to, or the cat would rather wander: stays near,
          // a little to one side and ahead, and now and then tugs toward
          // where it wants to go.
          if (longSit) {
            set(ctx.sunset ? "sunset" : "circle");
            break;
          }
          // (It changes sides now and then, gliding round, not jumping.)
          const a = cat.heading + 0.9 * Math.tanh(4 * Math.sin(clock * 0.21 + phase[1]));
          goal.x = cat.x + Math.sin(a) * 1.8;
          goal.z = cat.z + Math.cos(a) * 1.8;
          goal.y = catY + 0.85;
          rest *= target ? 0.75 : 0.85;
          if (target && clock - lastTug > 22) {
            lastTug = clock;
            set("tug");
          }
          // The cat sets off toward the keepsake after all: lead again.
          if (target && clock - bestAt < 1 && since() > 3) {
            perch.set = false;
            set("lead");
          }
          break;
        }
        case "tug": {
          // A few metres along the way to the keepsake and a pause there;
          // if the cat comes too, lead on from there, else back to it.
          if (fresh === "tug" && target) {
            choosePerch(cat, target, 4.5, 0);
            tugFrom.x = cat.x;
            tugFrom.z = cat.z;
          }
          const out = since() < 2.8 && target;
          goal.x = out ? perch.x : cat.x + Math.sin(cat.heading + 0.9) * 1.6;
          goal.z = out ? perch.z : cat.z + Math.cos(cat.heading + 0.9) * 1.6;
          goal.y = surface(goal.x, goal.z) + (out ? WISP.wait : 0.85);
          const followed = target && Math.hypot(cat.x - tugFrom.x, cat.z - tugFrom.z) > 2 && Math.hypot(perch.x - cat.x, perch.z - cat.z) < Math.hypot(perch.x - tugFrom.x, perch.z - tugFrom.z);
          if (followed) {
            best = toTarget;
            bestAt = clock;
            perch.set = false;
            set("lead");
          } else if (since() > 4.4) set("company");
          break;
        }
        case "circle": {
          // The cat sits: round and round it, slowly, at head height.
          if (!sitting) {
            set(previous === "company" ? "company" : "lead");
            break;
          }
          if (ctx.sunset) {
            set("sunset");
            break;
          }
          orbit += dt * 0.9;
          goal.x = cat.x + Math.sin(orbit) * 0.85;
          goal.z = cat.z + Math.cos(orbit) * 0.85;
          goal.y = catY + 0.5 + Math.sin(orbit * 2) * 0.08;
          // Now and then, a gentle "this way" while the cat sits on.
          if (target && since() > 9 && clock - lastTug > 24) {
            lastTug = clock;
            set("tug");
          }
          break;
        }
        case "sunset": {
          // Sitting together: settled beside the cat, low and soft.
          if (!sitting) {
            set(previous === "company" ? "company" : "lead");
            break;
          }
          const a = cat.heading + 1.4;
          goal.x = cat.x + Math.sin(a) * 0.62;
          goal.z = cat.z + Math.cos(a) * 0.62;
          goal.y = catY + 0.24 + Math.sin(clock * 0.8) * 0.03;
          rest *= 0.8;
          break;
        }
        case "rise":
        case "reach": {
          // Up, as far as it can (a little wobble, it is trying), a breath
          // at the top, and a slow sink back to where it waits.
          const t = since();
          const up = mode === "rise" ? 1.6 : 2.2;
          const hang = 0.6;
          const sink = 2.5;
          const top = climb.height;
          let h;
          if (t < up) h = climb.from + (top - climb.from) * easeOut(t / up);
          else if (t < up + hang || climb.stay) h = top;
          else h = top + (WISP.wait - top) * easeInOut(Math.min(1, (t - up - hang) / sink));
          const wobble = 0.1 * (1 - Math.min(1, t / up));
          goal.x = climb.x + Math.sin(t * 4.3) * wobble;
          goal.z = climb.z + Math.cos(t * 3.7) * wobble;
          goal.y = surface(climb.x, climb.z) + h;
          style = MOTION.rise;
          rest = 0.75 + 0.35 * Math.min(1, h / 12);
          if (climb.stay && t > up + hang) set("aloft");
          else if (!climb.stay && t > up + hang + sink) set(target ? "lead" : "company");
          break;
        }
        case "aloft": {
          // Every light lit: it stays up, high over the island, drifting to
          // the summit where it will go home from. Seen from anywhere.
          const s = mind.summit ?? target;
          const dx = s ? s.x - body.x : 0;
          const dz = s ? s.z - body.z : 0;
          const d = Math.hypot(dx, dz);
          const step = d > 1 ? 1.5 / d : 0;
          goal.x = body.x + dx * step;
          goal.z = body.z + dz * step;
          goal.y = Math.max(surface(goal.x, goal.z), 0) + WISP.reach[WISP.reach.length - 1];
          rest = 1.15;
          break;
        }
        case "answer": {
          // Meowed at: comes straight to the cat's face, brightens, loops
          // round its head, and goes back to what it was doing.
          orbit += dt * 4;
          const r = 0.7 * smooth(2.4, 1.2, Math.hypot(body.x - cat.x, body.z - cat.z));
          goal.x = cat.x + Math.sin(orbit) * r;
          goal.z = cat.z + Math.cos(orbit) * r;
          goal.y = catY + 0.6;
          if (since() > 2.6) set(previous === "hidden" ? "lead" : previous);
          break;
        }
        case "peek": {
          // An animal: a closer look, hovering over it, then back.
          const it = ctx.interest;
          if (!it || since() > 3.5) {
            set(previous);
            break;
          }
          goal.x = it.x;
          goal.z = it.z;
          goal.y = (Number.isFinite(it.y) ? it.y : surface(it.x, it.z)) + 1.4;
          break;
        }
        case "gaze": {
          // A falling star: it rises a little and holds still, looking up.
          if (!ctx.meteor && since() > 2.5) {
            set(previous);
            break;
          }
          if (fresh === "gaze") Object.assign(gazeAt, { x: body.x, y: body.y + 1.1, z: body.z });
          Object.assign(goal, gazeAt);
          rest *= 1.25;
          break;
        }
        case "dive": {
          // Up over the keepsake, then a plunge into it; gone a moment, then
          // out again carrying its gift (journey.js times the rest by `stage`).
          const t = clock - dive.at;
          goal.x = dive.x;
          goal.z = dive.z;
          if (stage === "approach") {
            goal.y = dive.y + 2.6;
            rest = 1.1;
            if ((t > 0.6 && Math.hypot(body.x - goal.x, body.y - goal.y, body.z - goal.z) < 0.8) || t > 3) setStage("plunge");
          } else if (stage === "plunge") {
            goal.y = dive.y;
            rest = 1.6;
            if (clock - stageAt > 0.45) setStage("gone");
          } else if (stage === "gone") {
            goal.y = dive.y;
            rest = 0;
            if (clock - stageAt > 2.1) {
              setStage("emerge");
              flare = 1.2;
            }
          } else {
            goal.y = dive.y + 1.8;
            rest = 1.4;
          }
          style = MOTION[stage];
          break;
        }
        default:
          break;
      }
      if (fresh === ran) fresh = null;
      // Settling and looking back ease in and out (never a step).
      if (waiting >= 0) settled += (waiting - settled) * (1 - Math.exp(-dt * 1.5));
      lookBack += (back * settled - lookBack) * (1 - Math.exp(-dt * 2));
      if (lookBack > 1e-3) {
        const bx = cat.x - goal.x;
        const bz = cat.z - goal.z;
        const bd = Math.hypot(bx, bz) || 1;
        const reachBack = Math.min(1.8, bd * 0.3) * lookBack;
        goal.x += (bx / bd) * reachBack;
        goal.z += (bz / bd) * reachBack;
        goal.y += 0.25 * lookBack;
      }
      steer(dt, cat, catY, style, settled * 0.35);
      return glowing(dt, ctx, rest, false);
    },
    // Distance from the wisp to (x, z), for tests and the thread.
    distanceTo(x, z) {
      return Math.hypot(body.x - x, body.z - z);
    },
    // Line of sight from (x, z) to the wisp, past trunks.
    seenFrom(x, z) {
      return grid.clearLine(x, z, body.x, body.z);
    },
  };

  // The placed modes: the fall, the beat after it, a scripted flight. The
  // body goes where it is put; its velocity is what that move implies (so
  // steering, when it takes over, carries on from it).
  function placed(dt, ctx) {
    let rest = 0;
    let calm = 0;
    let x = body.x;
    let y = body.y;
    let z = body.z;
    if (mode === "fall") {
      // Out of the sky, faster and faster (a falling star does not
      // wander), bright, and into the sand.
      const f = Math.min(1, since() / fallen.seconds);
      const e = fallen.speed < 1 ? f * f * (3 - 2 * f) : fallen.eye ? f : f * f;
      const p = { x: 0, y: 0, z: 0 };
      if (fallen.eye) alongSight(fallen.eye, fallen.from, fallen.to, e, p);
      else for (const k of ["x", "y", "z"]) p[k] = fallen.from[k] + (fallen.to[k] - fallen.from[k]) * e;
      ({ x, y, z } = p);
      rest = 0.6 + 0.4 * (ctx.night ?? 0);
      flare = fallen.speed < 1 ? 0.3 : 1.6 + 1.6 * f;
      if (f >= 1) {
        if (fallen.speed < 1) set("company");
        else {
          landedAt = clock;
          visible = false;
          glow = 0;
          flare = 0;
          set("landed");
        }
      }
    } else if (mode === "landed") {
      // A moment of nothing but the sea; then it lifts out of the sand.
      if (since() > WISP.landed) {
        visible = true;
        jump(body.x, surface(body.x, body.z) + SAND, body.z);
        Object.assign(climb, { x: body.x, z: body.z, from: SAND, height: WISP.reach[0], stay: false });
        set("rise");
      }
      return glowing(dt, ctx, 0, true);
    } else if (mode === "script") {
      const p = script?.(dt, clock);
      if (!p) {
        script = null;
        set(scriptThen);
        return glowing(dt, ctx, glow, true);
      }
      ({ x, y, z } = p);
      if (Number.isFinite(p.flare)) flare = p.flare;
      rest = p.glow ?? 1;
      calm = p.calm ?? 0.4;
    }
    // A scripted light still drifts a little (`calm`, 0 … 1).
    const d = drift(clock);
    x += d.x * 0.09 * calm;
    y += d.y * 0.09 * calm;
    z += d.z * 0.09 * calm;
    // (Its velocity is what the move implies, unless it was a leap.)
    const step = Math.hypot(x - body.x, y - body.y, z - body.z);
    put(x, y, z, body, dt > 0 && step < 3 ? 1 / dt : 0);
    return glowing(dt, ctx, rest, true);
  }

  // The one integrator. `style` (MOTION) is eased into `feel`; the goal is
  // eased into the aim with the drift laid on; the body is pursued toward
  // the aim (its desired velocity the most that can still stop in time,
  // its acceleration bounded); the fields push it out of things.
  function steer(dt, cat, catY, style, extraDrift) {
    const ease = 1 - Math.exp(-dt * 4);
    for (const key in style) feel[key] += (style[key] - feel[key]) * ease;
    const life = feel.drift + extraDrift;
    // Never a goal inside the cat.
    keepOffCat(goal, cat, catY, CAT.r + BAND.cat);
    const fields = mode !== "aloft";
    const into = mode === "dive";
    // Over a boulder on the way, not through it.
    if (fields && !into)
      for (let f = 0.2; f < 0.9; f += 0.2) goal.y = Math.max(goal.y, floorAt(body.x + (goal.x - body.x) * f, body.z + (goal.z - body.z) * f) + 0.3);
    const steps = Math.max(1, Math.ceil(dt / STEP - 1e-6));
    const h = dt / steps;
    const w = feel.aim;
    const gain = 4 * feel.response;
    for (let s = 1; s <= steps; s++) {
      const d = drift(clock - dt + s * h);
      // The aim: critically damped onto the goal, so a goal that jumps (a
      // new perch, a new mode) bends its path, never kinks it.
      aimVel.x += (w * w * (goal.x + d.x * life - aim.x) - 2 * w * aimVel.x) * h;
      aimVel.y += (w * w * (goal.y + d.y * life * 0.6 - aim.y) - 2 * w * aimVel.y) * h;
      aimVel.z += (w * w * (goal.z + d.z * life - aim.z) - 2 * w * aimVel.z) * h;
      aim.x += aimVel.x * h;
      aim.y += aimVel.y * h;
      aim.z += aimVel.z * h;
      const dx = aim.x - body.x;
      const dy = aim.y - body.y;
      const dz = aim.z - body.z;
      const dist = Math.hypot(dx, dy, dz);
      const want = Math.min(feel.pace, Math.sqrt(1.6 * feel.accel * dist), feel.response * dist);
      const k = dist > 1e-6 ? want / dist : 0;
      let ax = (dx * k - vel.x) * gain;
      let ay = (dy * k - vel.y) * gain;
      let az = (dz * k - vel.z) * gain;
      const a = Math.hypot(ax, ay, az);
      if (a > feel.accel) {
        const c = feel.accel / a;
        ax *= c;
        ay *= c;
        az *= c;
      }
      push.x = ax;
      push.y = ay;
      push.z = az;
      if (fields) {
        groundField(into, h);
        if (!into) {
          trunkField();
          solidField();
        }
        catField(cat, catY);
      }
      vel.x += push.x * h;
      vel.y += push.y * h;
      vel.z += push.z * h;
      body.x += vel.x * h;
      body.y += vel.y * h;
      body.z += vel.z * h;
      if (fields) stops(into);
    }
  }

  // Each field adds to `push` (m/s²): a spring pressing outward in its
  // band, and a damper taking out the speed into it.
  const push = { x: 0, y: 0, z: 0 };
  function field(nx, ny, nz, depth, band, strength) {
    if (depth <= 0) return;
    const w = Math.min(1.5, depth / band);
    const into = Math.min(0, vel.x * nx + vel.y * ny + vel.z * nz);
    const p = strength * w - into * 8 * Math.min(1, w);
    push.x += nx * p;
    push.y += ny * p;
    push.z += nz * p;
  }
  // The ground, the rocks and the sea (a little ahead too, where it is
  // going), felt over a tenth of a second: a boulder's edge is a step in
  // the surface, and must not be a step in the push.
  let floorFelt = NaN;
  function groundField(into, h) {
    const lift = into ? 0.06 : 0.1;
    const ahead = Math.max(floorAt(body.x, body.z), floorAt(body.x + vel.x * 0.25, body.z + vel.z * 0.25));
    floorFelt = Number.isFinite(floorFelt) && Math.abs(ahead - floorFelt) < 3 ? floorFelt + (ahead - floorFelt) * (1 - Math.exp(-h * 10)) : ahead;
    field(0, 1, 0, floorFelt + lift + BAND.ground - body.y, BAND.ground, PUSH.ground);
  }
  // A trunk is solid up to its top, rounded over it: the distance from the
  // body to its axis (and the way out, in `normal`), less its clearance.
  function trunkGap(t) {
    const dx = body.x - t.x;
    const dy = Math.max(0, body.y - t.top);
    const dz = body.z - t.z;
    const d = Math.hypot(dx, dy, dz);
    if (d > 1e-4) Object.assign(normal, { x: dx / d, y: dy / d, z: dz / d });
    else Object.assign(normal, { x: 1, y: 0, z: 0 });
    return d - t.r - WISP.clear;
  }
  function trunkField() {
    for (const t of grid.trunksAt(body.x, body.z)) {
      const gap = trunkGap(t);
      field(normal.x, normal.y, normal.z, BAND.trunk - gap, BAND.trunk, PUSH.trunk);
    }
  }
  function solidField() {
    const d = solids.distance(body.x, body.y, body.z, BAND.solid + 0.2);
    if (d >= BAND.solid) return;
    const n = solidNormal();
    field(n.x, n.y, n.z, BAND.solid - d, BAND.solid, PUSH.solid);
  }
  const normal = { x: 0, y: 1, z: 0 };
  // Out along n by `depth`, losing the speed into it.
  function shove(n, depth) {
    body.x += n.x * depth;
    body.y += n.y * depth;
    body.z += n.z * depth;
    const along = vel.x * n.x + vel.y * n.y + vel.z * n.z;
    if (along < 0) {
      vel.x -= n.x * along;
      vel.y -= n.y * along;
      vel.z -= n.z * along;
    }
  }
  function solidNormal() {
    const p = solids.hit.prim;
    const e = 0.04;
    const nx = primitiveDistance(p, body.x + e, body.y, body.z) - primitiveDistance(p, body.x - e, body.y, body.z);
    const ny = primitiveDistance(p, body.x, body.y + e, body.z) - primitiveDistance(p, body.x, body.y - e, body.z);
    const nz = primitiveDistance(p, body.x, body.y, body.z + e) - primitiveDistance(p, body.x, body.y, body.z - e);
    const l = Math.hypot(nx, ny, nz);
    if (l > 1e-6) Object.assign(normal, { x: nx / l, y: ny / l, z: nz / l });
    else Object.assign(normal, { x: 0, y: 1, z: 0 });
    return normal;
  }
  // The cat stands on the ground: a column rounded over its back, so the
  // light goes round it or over it, never under it.
  function catField(cat, catY) {
    const dx = body.x - cat.x;
    const dy = Math.max(0, body.y - (catY + CAT.y));
    const dz = body.z - cat.z;
    const d = Math.hypot(dx, dy, dz) || 1e-4;
    field(dx / d, dy / d, dz / d, CAT.r + BAND.cat - d, BAND.cat, PUSH.cat);
  }
  // Behind the fields, hard stops: never inside a trunk, a solid, below the
  // ground or past the swim limit.
  function stops(into) {
    if (!into) {
      for (const t of grid.trunksAt(body.x, body.z)) {
        const gap = trunkGap(t);
        if (gap < 0) shove(normal, -gap);
      }
      const d = solids.distance(body.x, body.y, body.z, 0.3);
      if (d < 0.05) shove(solidNormal(), 0.05 - d);
    }
    const p = keepInside(body.x, body.z);
    body.x = p.x;
    body.z = p.z;
    const floor = floorAt(body.x, body.z) + (into ? 0.03 : 0.05);
    if (body.y < floor) {
      body.y = floor;
      if (vel.y < 0) vel.y = 0;
    }
  }
  // The ground, a boulder's top, or a little over the sea.
  function floorAt(x, z) {
    return Math.max(surface(x, z), shoreDistance(x, z) < 0 ? 0.35 : -Infinity);
  }
  function keepOffCat(p, cat, catY, r) {
    const dx = p.x - cat.x;
    const dy = Math.max(0, p.y - (catY + CAT.y));
    const dz = p.z - cat.z;
    const d = Math.hypot(dx, dy, dz);
    if (d >= r) return;
    // (Right on it: over its head.)
    const k = d > 1e-3 ? r / d : 0;
    p.x = cat.x + dx * k;
    p.y = catY + CAT.y + (d > 1e-3 ? dy * k : r);
    p.z = cat.z + dz * k;
  }

  // Its idle life: a slow wander about the aim (unit-ish, under 0.3 Hz).
  const wander = { x: 0, y: 0, z: 0 };
  function drift(t) {
    wander.x = 0.6 * Math.sin(t * 1.31 + phase[0]) + 0.4 * Math.sin(t * 0.53 + phase[2]);
    wander.y = 0.5 * Math.sin(t * 1.73 + phase[1]) + 0.5 * Math.sin(t * 0.71 + phase[3]);
    wander.z = 0.6 * Math.cos(t * 1.13 + phase[2]) + 0.4 * Math.sin(t * 0.47 + phase[0]);
    return wander;
  }

  // Its glow: steady by day, more at night, a little brighter with each
  // light lit; flares decay.
  function glowing(dt, ctx, rest, isPlaced) {
    flare *= Math.exp(-dt * 1.6);
    const breathe = 1 + 0.06 * Math.sin(clock * 2.1 + phase[3]);
    const want = visible ? rest * (1 + 0.03 * (ctx.gifts ?? 0)) * breathe + flare : 0;
    glow += (want - glow) * (1 - Math.exp(-dt * (rest < 0.2 || isPlaced ? 6 : 3)));
    return mind;
  }

  // A spot hopLength further on from the cat toward the target, clear of
  // trunks and boulders, inside the swim limit, and with nothing between it
  // and the cat (so it can be seen waiting). Tries a fan of bearings,
  // straight on first; a reroute starts wider, on alternating sides.
  const FANS = [
    [0, 0.3, -0.3, 0.6, -0.6, 0.9, -0.9],
    [0.7, -0.7, 1.1, -1.1, 1.5, -1.5, 0],
    [-0.7, 0.7, -1.1, 1.1, -1.5, 1.5, 0],
  ];
  function choosePerch(cat, to, hopLength, attempt = 0) {
    // A walkable way to the target, found once per target (and again when
    // the cat strays from it or gets stuck); the perch is hopLength along it.
    if (attempt > 0) route = null;
    else if (!route || routeFor !== to || offRoute(cat)) {
      route = routes.find(cat.x, cat.z, to.x, to.z);
      routeFor = to;
      routeAt = 0;
    }
    if (route && attempt === 0 && perchAlong(cat, hopLength)) return;
    const dx = to.x - cat.x;
    const dz = to.z - cat.z;
    const d = Math.hypot(dx, dz) || 1;
    const base = Math.atan2(dx, dz);
    const length = Math.min(hopLength, d);
    let chosen = false;
    const fan = FANS[attempt === 0 ? 0 : 1 + (attempt % 2)];
    for (let pass = 0; pass < 2 && !chosen; pass++)
      for (const turn of fan) {
        const a = base + turn;
        let { x, z } = keepInside(cat.x + Math.sin(a) * length, cat.z + Math.cos(a) * length);
        ({ x, z } = clearOf(x, z, 0.6));
        if (!grid.clearLine(cat.x, cat.z, x, z)) continue;
        // The first pass also wants a way a cat can walk.
        if (pass === 0 && !walkable(cat.x, cat.z, x, z)) continue;
        perch.x = x;
        perch.z = z;
        chosen = true;
        break;
      }
    if (!chosen) {
      const p = keepInside(cat.x + (dx / d) * length * 0.5, cat.z + (dz / d) * length * 0.5);
      const q = clearOf(p.x, p.z, 0.6);
      perch.x = q.x;
      perch.z = q.z;
    }
    perch.set = true;
    perchBest = Math.hypot(perch.x - cat.x, perch.z - cat.z);
    perchBestAt = clock;
  }

  // The route's point nearest the cat, searched forward from the last.
  function nearestOnRoute(cat) {
    let best = routeAt;
    let bestD = Infinity;
    for (let i = routeAt; i < route.length / 2 && i < routeAt + 40; i++) {
      const d = Math.hypot(route[i * 2] - cat.x, route[i * 2 + 1] - cat.z);
      if (d < bestD) [best, bestD] = [i, d];
    }
    return { index: best, distance: bestD };
  }
  function offRoute(cat) {
    return nearestOnRoute(cat).distance > 6;
  }
  // The perch: hopLength along the route from the cat, drawn back until the
  // cat can see it. False if there is no such point.
  function perchAlong(cat, hopLength) {
    routeAt = nearestOnRoute(cat).index;
    const n = route.length / 2;
    let left = hopLength;
    let x = route[routeAt * 2];
    let z = route[routeAt * 2 + 1];
    const points = [];
    for (let i = routeAt + 1; i < n && left > 0; i++) {
      const nx = route[i * 2];
      const nz = route[i * 2 + 1];
      const seg = Math.hypot(nx - x, nz - z);
      const t = seg > left ? left / seg : 1;
      x += (nx - x) * t;
      z += (nz - z) * t;
      left -= seg * t;
      points.push(x, z);
    }
    for (let k = points.length / 2 - 1; k >= 0; k--) {
      const px = points[k * 2];
      const pz = points[k * 2 + 1];
      if (Math.hypot(px - cat.x, pz - cat.z) < 2.5) break;
      if (!grid.clearLine(cat.x, cat.z, px, pz)) continue;
      const p = clearOf(px, pz, 0.45);
      perch.x = p.x;
      perch.z = p.z;
      perch.set = true;
      perchBest = Math.hypot(perch.x - cat.x, perch.z - cat.z);
      perchBestAt = clock;
      return true;
    }
    return false;
  }

  // No step up a cat could not take (a boulder's flank, a bank) on the
  // straight way from (ax, az) to (bx, bz), and no deep water past reach.
  function walkable(ax, az, bx, bz) {
    // Room for a cat between trunks (fence posts, a thicket).
    if (!grid.clearLine(ax, az, bx, bz, 0.3)) return false;
    const length = Math.hypot(bx - ax, bz - az);
    const steps = Math.max(1, Math.ceil(length / 0.5));
    let h = surface(ax, az);
    for (let i = 1; i <= steps; i++) {
      const x = ax + ((bx - ax) * i) / steps;
      const z = az + ((bz - az) * i) / steps;
      if (shoreDistance(x, z) < -reach) return false;
      const next = surface(x, z);
      if (next - h > 0.32) return false;
      h = next;
    }
    return true;
  }

  // Inside the swim limit (pulled back toward the island).
  function keepInside(x, z) {
    const inland = shoreDistance(x, z);
    scratch.x = x;
    scratch.z = z;
    if (inland >= -reach) return scratch;
    const dx = ISLAND.x - x;
    const dz = ISLAND.z - z;
    const r = Math.hypot(dx, dz) || 1;
    const pull = -reach - inland;
    scratch.x = x + (dx / r) * pull;
    scratch.z = z + (dz / r) * pull;
    return scratch;
  }

  // Out of any trunk and boulder circle, for a place to wait.
  function clearOf(x, z, margin) {
    for (let pass = 0; pass < 3; pass++) {
      let moved = false;
      for (const o of grid.near(x, z)) {
        const r = o.r + margin;
        const dx = x - o.x;
        const dz = z - o.z;
        const d = Math.hypot(dx, dz);
        if (d >= r) continue;
        const n = d > 1e-4 ? 1 / d : 1;
        x = o.x + (d > 1e-4 ? dx : 1) * n * r;
        z = o.z + (d > 1e-4 ? dz : 0) * n * r;
        moved = true;
      }
      if (!moved) break;
    }
    scratch.x = x;
    scratch.z = z;
    return scratch;
  }

  return mind;
}

const easeOut = (t) => 1 - (1 - t) * (1 - t) * (1 - t);
const easeInOut = (t) => t * t * (3 - 2 * t);
// 0 at a, 1 at b (either way round), smooth between.
function smooth(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// The point at fraction f from a to b as seen from `eye`: its direction
// turning evenly (a great circle, as a meteor's head moves) and its
// distance closing evenly. Written into `out`.
function alongSight(eye, a, b, f, out) {
  const da = [a.x - eye.x, a.y - eye.y, a.z - eye.z];
  const db = [b.x - eye.x, b.y - eye.y, b.z - eye.z];
  const la = Math.hypot(...da) || 1;
  const lb = Math.hypot(...db) || 1;
  const ua = da.map((v) => v / la);
  const ub = db.map((v) => v / lb);
  const angle = Math.acos(Math.max(-1, Math.min(1, ua[0] * ub[0] + ua[1] * ub[1] + ua[2] * ub[2])));
  const s = Math.sin(angle);
  const ka = angle < 1e-6 ? 1 - f : Math.sin((1 - f) * angle) / s;
  const kb = angle < 1e-6 ? f : Math.sin(f * angle) / s;
  const r = la + (lb - la) * f;
  out.x = eye.x + (ua[0] * ka + ub[0] * kb) * r;
  out.y = eye.y + (ua[1] * ka + ub[1] * kb) * r;
  out.z = eye.z + (ua[2] * ka + ub[2] * kb) * r;
  return out;
}

function isAnimal(kind) {
  return kind === "penguin" || kind === "seal" || kind === "whale" || kind === "tortoise" || kind === "dassie" || kind === "gull";
}

// Trunks (with a rough top: the trunk-to-height ratio forest.js uses) and
// boulder domes, bucketed in 4 m cells.
function obstacleGrid({ trunks = [], domes = [] }) {
  const cell = 4;
  const cells = new Map();
  const empty = [];
  const add = (o, r) => {
    for (let i = Math.floor((o.x - r) / cell); i <= Math.floor((o.x + r) / cell); i++)
      for (let j = Math.floor((o.z - r) / cell); j <= Math.floor((o.z + r) / cell); j++) {
        const key = i * 4096 + j;
        let c = cells.get(key);
        if (!c) cells.set(key, (c = { trunks: [], all: [] }));
        c.all.push(o);
        if (o.top !== undefined) c.trunks.push(o);
      }
  };
  for (const t of trunks) {
    // Tall as its girth says (forest.js: r = height × 0.034 + 0.02), plus its crown.
    const height = Math.max(2, (t.r - 0.02) / 0.034);
    add({ x: t.x, z: t.z, r: t.r, top: groundHeight(t.x, t.z) + height * 1.05 }, t.r + 1);
  }
  for (const d of domes) add({ x: d.x, z: d.z, r: d.r }, d.r + 1);
  const at = (x, z) => cells.get(Math.floor(x / cell) * 4096 + Math.floor(z / cell));
  return {
    near(x, z) {
      return at(x, z)?.all ?? empty;
    },
    trunksAt(x, z) {
      return at(x, z)?.trunks ?? empty;
    },
    // Is the straight line (ax, az) → (bx, bz) clear of trunks?
    clearLine(ax, az, bx, bz, margin = 0) {
      const dx = bx - ax;
      const dz = bz - az;
      const length = Math.hypot(dx, dz);
      const steps = Math.max(1, Math.ceil(length / cell));
      const seen = new Set();
      for (let s = 0; s <= steps; s++) {
        const c = at(ax + (dx * s) / steps, az + (dz * s) / steps);
        if (!c) continue;
        for (const t of c.trunks) {
          if (seen.has(t)) continue;
          seen.add(t);
          // Closest approach of the segment to the trunk's centre.
          const u = length > 1e-6 ? Math.max(0, Math.min(1, ((t.x - ax) * dx + (t.z - az) * dz) / (length * length))) : 0;
          // Heading away from a trunk it starts beside is fine.
          if (u === 0 && margin > 0) continue;
          const px = ax + dx * u - t.x;
          const pz = az + dz * u - t.z;
          if (px * px + pz * pz < (t.r + margin) * (t.r + margin)) return false;
        }
      }
      return true;
    },
  };
}
