import { groundHeight, ISLAND } from "./terrain.js";
import { CAT_SCALE, STAND_HEIGHT, HEAD } from "./cat-rig.js";
import { ISLAND_WORLD } from "./world.js";
import { createBlockers, primitiveDistance, smoothMin, STICK } from "./blockers.js";

// The cat's movement and the camera that follows it, in coast metres (x
// right, z toward the home horizon; heading φ points along (sin φ, cos φ)).
// The renderer's azimuth is φ − 45° (the coast frame is the world frame
// turned by 45°), so the WebGPU sky/sea and the Three.js layer share this
// camera exactly as they shared the old flight state.

const WALK_SPEED = 0.95;
const RUN_SPEED = 3.4;
const GRAVITY = 9.8;
const JUMP_SPEED = 4.1;
const JUMP_BUFFER = 0.13;
const LEDGE_GRACE = 0.085;
const DRY_FLOW = [0, 0];
const CAT_RADIUS = 0.12 * CAT_SCALE;
// Where the body meets solids: a sphere of CAT_RADIUS this far above the
// paws (chest height, from the leg).
const BODY_Y = STAND_HEIGHT * CAT_SCALE * 0.6;
// A second, narrower contact at skull height keeps the muzzle out of
// trunks and vertical walls while still letting a cat nose over a low step.
const HEAD_FORWARD = HEAD[2] * CAT_SCALE;
const HEAD_Y = (STAND_HEIGHT + HEAD[1]) * CAT_SCALE;
const HEAD_RADIUS = 0.065 * CAT_SCALE;
const LOOK_LIFT = 0.13;
// The body, not just its centre, meets a rock: points along the chest to the
// chin and at the shoulders, [forward, right] in metres. A point may be
// higher than the paws by a step plus a climbable slope to it; any higher
// and the chest would be in the rock.
const PROBES = [[0.04, 0], [0.09, 0], [0.14, 0], [0.2, 0], [0.12, 0.05], [0.12, -0.05]].map(([f, s]) => [
  f * CAT_SCALE,
  s * CAT_SCALE,
  hyp(f, s) * CAT_SCALE,
]);
// How far a probe may stand above the paws beyond the slope to it (m).
const STEP_UP = 0.11;
const CLIMB = 0.75;
// A cat steps up onto a stone this high (m) at a walk or a run, and down off
// one this high, without a hop. (Was 12 cm up and down, with the stone's
// height over the sand, not the step, deciding: a 15 cm stone stopped the
// cat dead for a quarter second, then it hopped clean over it and dropped
// off the far side.) A rock face higher than STEP within STEP_RUN ahead and
// steeper than STEEP is a wall.
const STEP = 0.15;
const STEP_DOWN = 0.16;
const STEP_RUN = 0.1;
const STEEP = 1.6;
// Seeing a stone coming: its face looked for along the way the cat wants to
// go, out to `reach` m (more at speed: reach × (1 + speed / RUN_SPEED)), at
// `samples` (shares of that); a head-on hop leaves from within `hop` +
// `hopRun` × speed m of the face.
const LOOK = { reach: 0.55, samples: [0.35, 0.7, 1], hop: 0.18, hopRun: 0.12 };
// Walking straight at a rock it can reach, a cat hops up rather than stopping.
const HOP_REACH = 0.7;
// In the sea. The cat wades until the water reaches its back, then floats
// with its back just under the surface and paddles: slowly, as cats do.
// Water drags at its legs as it deepens. Past the kelp it turns back.
const LEG = STAND_HEIGHT * CAT_SCALE;
const FLOAT = 0.02;
const SWIM_SPEED = 0.5;
const SWIM_SPRINT = 0.78;
export const SWIM_LIMIT = 24;

// The follow camera's boom: distance (m) and elevation (rad) the player
// starts from, and the range the wheel zooms through. (Closer than it was,
// 3.0 m: the cat was a fifth of the screen's height, a small shape in the
// middle of the landscape; the shot frames its own breadth round that, see
// FRAMING. Not lower: at 0.27 the horizon left the upper third of the frame,
// tests/loading-screen.test.js.)
export const CAMERA = { distance: 2.6, elevation: 0.32, min: 1.1, max: 8 };
// boat: the follow camera's range afloat (distance m, elevation rad).
export const BOAT_VIEW = { distance: 7.2, elevation: 0.2, min: 4.5, max: 14, low: 0.07, high: 0.7 };
// Photo mode frees the camera further round, lower, higher and wider.
const FREE = { min: 0.7, max: 14, low: 0.02, high: 1.4 };
// The rig's springs (critically damped, rad/s): how quickly the view follows
// a drag or the swing behind the cat, a zoom, and the pivot on the cat.
const RIG = { turn: 12, zoom: 8, pivot: 14, pivotY: 6, floor: 9 };
// The follow shot's breadth: the boom's length as a share of the player's
// distance, eased slowly in as the cat sits down and out as it gets up.
const FRAMING = { sit: -0.12, rate: 0.7, accel: 0.12 };
// The boom's clearance, in two parts (see placeCamera).
// The slope: the least elevation at which the boom clears the ground and the
// rocks under it, sampled at `samples` points from the cat out to the lens,
// by a pad from `groundNear` beside the cat to `ground` at the lens. The
// boom is aimed at least that high: on a hill it rises with the hill behind
// the cat, and nothing else answers the ground.
// The solids and trunks: a fan of booms tilted up from that one by `tilts`
// (rad) is sampled at the same points. A boom is stopped short where its
// line to the cat would pass through a solid or a trunk (within `sight`,
// growing to `sightFar` at the lens), smoothly over `band` metres, or the
// lens's end within `trunk` of a trunk (over `trunkBand`), so the limit
// moves as continuously as the obstacles do. A wall alongside the boom does
// not stop it (the lens body keeps off that, see LENS). Each tilt costs
// its shortening (`length`) and its tilt (`tilt`); the boom is their
// soft-min blend (`softness`).
// The joined page's slope view (walker.slopeView): the lens keeps this far
// over the ground under it (m; walking, running), and the look tilts by
// `share` of the grade ahead over `reach` m, at most `max` rad, eased at
// `rate` per s so bumps do not pump it.
const SLOPE_VIEW = { ground: 0.8, runGround: 0.55, share: 0.3, reach: 2.5, max: 0.15, rate: 1.6 };
const BOOM = { samples: 8, tilts: [0, 0.3, 0.65, 1.05], top: 1.35, groundNear: 0.05, ground: 0.45, sight: 0.04, sightFar: 0.1, band: 0.12, trunk: 0.4, trunkFollow: 0.1, trunkBand: 0.15, runGround: 0.3, runTop: 0.75, length: 2.4, tilt: 1.0, softness: 0.18, lead: 0.25, followTilt: 0.3, min: 0.9 };
// How the arm and the tilts follow what the solve asks. In: at once, on a
// fast spring of bounded acceleration (m/s², rad/s²). Out again: only once
// the solve has let go by more than a dead band (`armBand`, share; `tiltBand`,
// rad) for `hold` seconds, then at one slow rate. So a string of trunks, a
// rock or a hummock is one move in and one out, never a pump. A flick of the
// boom (m/s at the lens past `flick`, which the follow never reaches) may
// draw in faster still (`sweep`, `sweepRate`), so a slab swung across the
// cat is not left between.
const ARM = { in: 7, out: 1.6, inAccel: 30, outAccel: 3, sweep: 40, sweepRate: 2, flick: 4, tiltUp: 5, tiltDown: 1.6, tiltUpAccel: 6, tiltDownAccel: 1.5, hold: 0.9, armBand: 0.05, armIn: 0.02, tiltBand: 0.035, tiltIn: 0.01 };
// The lens itself: a small body that moves from where it was toward where
// the boom puts it in steps (m) no wall can slip between, sliding along any
// solid or trunk it meets (never closer than `hard`), and kept `pad` off
// them over a soft `band`, the field blended over `blend` where two are
// near alike. What that changes reaches the lens on springs (`rate` rad/s,
// `accel` m/s²). It never jumps and never ends a frame inside.
// squeezeIn, squeezeOut: how fast (1/s) a lens squeezed by leaves is drawn in along its line, and any squeezed lens let back out.
const LENS = { hard: 0.14, last: 0.06, pad: 0.3, band: 0.25, step: 0.08, blend: 0.3, rate: 18, accel: 20, near: 0.6, climb: 1.5, squeezeIn: 10, squeezeOut: 3 };
// A stick hides the cat for a moment as the boom passes it; only when it
// goes on hiding it, with the cat standing still for `still` seconds, does
// the boom draw in for it. How quickly that builds and fades (1/s).
const DWELL = { still: 1.2, build: 1.3, fade: 3 };
// The swing behind the cat: how long its travel is eased over (s), the
// dead band (rad) and the share of the swing left when the cat walks back
// toward the camera; and the hand-back after a ceremony: rate (1/s) and at
// most m/s and rad/s.
const SWING = { byTravel: true, travel: 0.35, dead: 0.06, back: 0.25, homeRate: 1.4, home: 2, homeTilt: 0.35 };
// The rig's constants, for the camera's QA to try variants on (never written
// by the game).
export const CAMERA_TUNING = { RIG, FRAMING, BOOM, ARM, LENS, DWELL, SWING };
// The cat's head, which the boom pivots on, above its paws (m).
const PIVOT = 0.26 * CAT_SCALE;
// The body's footing: the support under its middle, chest, hips and flanks
// ([forward, left] m; the points cat.js tilts and lifts the body by), which
// the drawn body and the camera's pivot follow. The surface steps at a
// stone's rim (a tile's outline stands up out of the sand; its outer cells
// are flat-topped), so a point sample of it lifted the body 8 cm and tipped
// it 4° in one frame as the cat walked onto a pebble. Each sample here
// follows the surface exactly while one surface carries it (the land, or
// the inside of one stone's tile, however steep); where that changes (onto
// or off a stone, from one stone to another) or over a tile's outer,
// flat-topped cells, the change (the step) is taken up and let out again on
// a critically damped spring (`rate` rad/s, at most `accel` m/s²), so the
// body flows over a stone and never lags inside a hill. A sample that
// jumps `far` m (a cut) starts again.
const FOOT = { rate: 11, accel: 7, far: 0.5 };
const FOOT_AT = [[0, 0], [0.13, 0], [-0.13, 0], [0, 0.05], [0, -0.05]].map(([f, s]) => [f * CAT_SCALE, s * CAT_SCALE]);
// Step turns (radians) tried when the cat brushes a wall (see update).
const SKEW = [0.3, 0.6, -0.3, -0.6];

// sea (sea-surface.js) gives the water level; wake (wake.js) takes the
// cat's trail through it. world (world.js): the land under the cat, the
// island unless a scene supplies its own.
export function createWalker(obstacles, sea = null, wake = null, world = ISLAND_WORLD) {
  // worlds: the terrain's questions go to the world provider. (The island's
  // are terrain.js's own functions, under the names they always had here.)
  const { ground: groundHeight, shore: shoreDistance, seabed } = world;
  const grid = spatialGrid(obstacles);
  // Plant crowns (forest.js canopies: { x, y, z, r }) the follow camera's
  // lens keeps out of when `crowns` is on (the joined page; live leaves it
  // off): a 4 m hash of each crown, built at first use.
  const crownRt = { on: false, cells: null };
  const CROWN_CELL = 4;
  const CROWN_SHARE = 0.8; // of the sphere: the leaves thin toward its edge
  function crownCells() {
    if (crownRt.cells) return crownRt.cells;
    const cells = new Map();
    for (const c of obstacles.canopies ?? []) {
      const r = c.r * CROWN_SHARE;
      for (let i = Math.floor((c.x - r) / CROWN_CELL); i <= Math.floor((c.x + r) / CROWN_CELL); i++) {
        for (let j = Math.floor((c.z - r) / CROWN_CELL); j <= Math.floor((c.z + r) / CROWN_CELL); j++) {
          const k = i * 65536 + j;
          let list = cells.get(k);
          if (!list) cells.set(k, (list = []));
          list.push(c);
        }
      }
    }
    return (crownRt.cells = cells);
  }
  // Distance from (x, y, z) to the nearest crown's surface (Infinity: none).
  function crownDistance(x, y, z) {
    const list = crownCells().get(Math.floor(x / CROWN_CELL) * 65536 + Math.floor(z / CROWN_CELL));
    if (!list) return Infinity;
    let best = Infinity;
    for (const c of list) {
      const d = Math.sqrt((x - c.x) ** 2 + (y - c.y) ** 2 + (z - c.z) ** 2) - c.r * CROWN_SHARE;
      if (d < best) best = d;
    }
    return best;
  }
  // Still water the places hold (the pool, place-kit.js stillWater): the
  // cat wades in it as in the sea, and the wake ripples it, not the sea.
  const stills = obstacles.waters ?? [];
  wake?.still?.(stills);
  // solid: the landmarks' walls, towers, timbers and limbs (places.js).
  const solids = createBlockers(obstacles.blockers ?? [], obstacles.bodies ?? []);
  const cat = {
    x: 0,
    z: 0,
    y: 0,
    heading: 0,
    speed: 0,
    turn: 0,
    gaitAmp: 0,
    running: false,
    vy: 0,
    air: 0,
    airPitch: 0,
    sit: 0,
    sleepy: 0,
    idle: 0,
    look: 0,
    lookUp: 0,
    tilt: 0,
    swish: 0,
    meowing: 0,
    onRock: false,
    // Water: the surface over the cat, how deep it is there, how much the
    // cat wades (0…1 of its leg) and floats, its slope for rolling on the
    // waves, the body height (in the bind pose) the coat is wet to, and the
    // shake that throws the water off afterwards (0 idle, then 0…1).
    waterY: -Infinity,
    water: 0,
    wade: 0,
    swim: 0,
    waterSlope: [0, 0],
    // The water's velocity past the cat (its flow less the cat's own
    // motion), and how fast the water is rising round it (m/s).
    flow: [0, 0],
    rising: 0,
    // Wave-front hit intensity (0..1, decays over ~1.4 s) and seaward backwash
    // intensity (0..1) while wading, driven on the same wave clock as swash/spray.
    waveHit: 0,
    backwash: 0,
    soak: -1,
    shake: 0,
    dryFor: 0,
    shaken: true,
    // The support under the body (FOOT): at its middle, chest, hips, left
    // and right flank (m, `at`), flowing over a stone's rim; and how far the
    // middle's is from the surface there (`y`, m: the body is drawn that much
    // off cat.y while it catches up with a step).
    footing: { y: 0, at: new Float64Array(5) },
  };
  // The footing's samples: where each was, the surface there, and the step
  // it is still taking up ({ x, v }, m).
  // (here(): where the surface under the cat was last looked up, and what.)
  const under = { x: NaN, z: NaN, h: 0, g: 0, inland: 0, ride: null };
  const foot = { live: false, g: new Float64Array(5), on: FOOT_AT.map(() => null), edge: FOOT_AT.map(() => false), x: new Float64Array(5), z: new Float64Array(5), raw: new Float64Array(5), lag: FOOT_AT.map(() => ({ x: 0, v: 0 })) };
  const camera = {
    yaw: 0,
    elevation: CAMERA.elevation,
    distance: CAMERA.distance,
    x: 0,
    y: 0,
    z: 0,
    targetY: 0,
    azimuth: 0,
    pitch: 0,
    pointer: [0.5, 0.5],
    // The arm's current length as a share of the boom (the player's
    // distance, framed), and how far it is tilted up (rad) to see over
    // something behind the cat.
    arm: 1,
    lift: 0,
  };
  // The camera rig, in stages, each frame (updateCamera):
  //   1. aim: the boom the viewer and the follow want (yaw, elevation,
  //      distance). Drags, zooms, the swing behind the cat, photo mode, the
  //      ceremonies and the watch drift all move the aim, never the camera;
  //   2. the view: yaw, elevation and distance follow the aim on critically
  //      damped springs (camera.yaw etc. are these current values), and the
  //      follow shot's breadth eases in while the cat sits (FRAMING);
  //   3. the pivot: the cat's head, followed on springs (a step or a hop does
  //      not jolt the view);
  //   4. the boom: one clearance solve against the ground, rocks, trunks and
  //      landmarks (solveBoom) gives the arm's length and tilt, which vary
  //      as continuously as the obstacles move; the arm and tilt follow it
  //      with bounded acceleration, in faster than out. Vegetation is not
  //      solid (the plants near the lens and between it and the cat thin
  //      out in their shader), and a stick is passed rather than lunged at;
  //   5. the lens: a small body that moves to where the boom puts it and
  //      slides along whatever solid, trunk or ground it meets on the way
  //      (moveLens): never inside anything, never a jump;
  //   6. look: azimuth and pitch from the lens to the pivot.
  // Writing camera.yaw (or elevation, distance) from outside is a cut: the
  // rig jumps there (tests, review fixtures, QA scripts).
  const aim = { yaw: 0, elevation: CAMERA.elevation, distance: CAMERA.distance };
  const rig = {
    yaw: { x: 0, v: 0 }, elevation: { x: 0, v: 0 }, distance: { x: 0, v: 0 },
    px: { x: 0, v: 0 }, py: { x: 0, v: 0 }, pz: { x: 0, v: 0 },
    arm: { x: 1, v: 0 }, tilt: { x: 0, v: 0 }, floor: { x: 0, v: 0 }, slope: { x: 0, v: 0 },
    // What the arm, the tilt and the slope are held at (see ARM, `hold`).
    armGoal: { goal: 1, clear: 0, free: false }, tiltGoal: { goal: 0, clear: 0, free: false }, slopeGoal: { goal: 0, clear: 0, free: false },
    // The follow shot's breadth (a share of the distance), and how much a
    // stick has gone on hiding the cat (0…1, see DWELL).
    frame: { x: 1, v: 0 }, dwell: 0,
    // Stage 5: the lens body, the offset it makes from the boom's point
    // (followed on springs), and the lens; `placed` false after a cut.
    body: { x: 0, y: 0, z: 0 }, ox: { x: 0, v: 0 }, oy: { x: 0, v: 0 }, oz: { x: 0, v: 0 },
    lens: { x: 0, y: 0, z: 0 }, placed: false,
    // How far the look has turned toward `look` (0…1), and its last point.
    look: { x: 0, v: 0 }, lookAt: null,
    // boat: how far the rig is the boat's (0 ashore … 1 afloat), eased, so
    // the pivot's height and the look's lift do not step at the hop aboard
    // or ashore.
    afloat: 0,
    // The cat's ground velocity, eased (SWING.travel), and where it was.
    travel: { x: 0, z: 0, px: 0, pz: 0 },
    // The slope view's look tilt (rad), eased.
    grade: { x: 0, v: 0 }, slopeView: false,
    // How far out along the line from the pivot the lens may go where it
    // is squeezed (1: all the way), eased so the lens never jumps.
    squeeze: { x: 1, v: 0 },
    // What the rig last wrote to camera.yaw, elevation, distance, targetY.
    wrote: [NaN, NaN, NaN, NaN],
    // For the camera's QA (tests/qa-camera.js): the pivot, the boom's point
    // before the floor and its height after (written each frame, read never).
    at: { tx: 0, ty: 0, tz: 0, bx: 0, by: 0, bz: 0, fy: 0 },
  };
  // The boom solve's answer and scratch (no allocation per frame).
  const boom = { len: 1, tilt: 0, stick: 1 };
  const fan = { trunks: [], tops: new Float64Array(512), sticks: new Uint8Array(512), field: { slab: Infinity, stick: Infinity }, len: new Float64Array(BOOM.tilts.length), stick: new Float64Array(BOOM.tilts.length), tilt: new Float64Array(BOOM.tilts.length), cost: new Float64Array(BOOM.tilts.length) };
  let target = null;
  // Running state kept in one object, not closure variables: a closure's
  // number is re-boxed on every write (an allocation a frame each).
  const rt = { jumpUntil: -1, ledgeUntil: -1, blocked: 0, lastDrag: -10, clock: 0, escape: 0, escapeUntil: -1, pinX: 0, pinZ: 0, pinned: 0, wavePushX: 0, wavePushZ: 0, waveHitAt: -10, wavePushOn: false };
  // Where the aim is easing to when it is not simply following: the slow
  // drift of sitting to watch the sky. { yaw, elevation, distance, rate }
  let goal = null;
  // The boom easing back to where a ceremony found it (see `settleTo`).
  let homing = null;
  let free = false;
  // A point the view turns partly toward ({ x, y, z, share }), or null.
  let look = null;
  // Preserve the world bearing of a held direction as the boom turns.
  // A new direction, or a manual orbit, steers relative to the new view.
  let inputYaw = 0, heldX = 0, heldZ = 0;
  let last = null;
  const lastWater = { level: -Infinity, flowX: 0, flowZ: 0, breaking: 0 };
  // The last rock face the body met: outward normal, when, which way round
  // the cat is going, and how long it has pushed straight at it.
  // (`ahead`: how far ahead its face is, m; 0 once the body meets it.)
  const wall = { x: 0, z: 0, at: -10, side: 1, top: -Infinity, headOn: 0, ahead: 0 };
  const events = [];
  // boat: the fisherman's boat (boat.js), when it is afloat: its deck is
  // walkable surface, and while the cat is aboard it moves the cat, takes
  // the input and frames the camera.
  let ride = null;

  home();

  return {
    cat,
    camera,
    events,
    surface,
    surfaceAt, // sound: what is under a paw (deck, a place's tile, rock, ground)
    // boat: the surface without the boat's deck (seabed, sand, boulders).
    bed: base,
    solids,
    world, // worlds: the land this walker stands on (world.js)
    // The camera rig's insides, for tests/qa-camera.js (read only).
    probe: { rig, aim, boom, state: () => ({ homing, free, goal, look }), solve: (tx, ty, tz, yaw, elevation, distance, sticks = 0) => solveBoom(tx, ty, tz, yaw, elevation, distance, sticks, { len: 1, tilt: 0, stick: 1 }), fan, lensGround: (x, z) => lensGround(x, z), trunksNear: (x, z, r) => { const n = grid.trunksNear(x, z, r); return grid.found.slice(0, n); }, march: (p, x, y, z) => march(p, x, y, z), field: (x, y, z, slabs) => lensField(x, y, z, slabs) },
    // boat: boat.js attaches itself ({ deck(x, z), carries(cat), update(dt,
    // input, cat, yaw) → true while it has the cat, view }); null detaches.
    set ride(r) {
      ride = r;
    },
    get ride() {
      return ride;
    },
    // The follow camera keeps its lens out of plant crowns (joined page).
    // The lens higher over the ground under it and the look tilted with the
    // ground ahead (SLOPE_VIEW); off in the live game.
    get slopeView() {
      return rig.slopeView;
    },
    set slopeView(v) {
      rig.slopeView = !!v;
    },
    get crowns() {
      return crownRt.on;
    },
    set crowns(v) {
      crownRt.on = !!v;
    },
    // Toggle wading wave-front push & backwash tug (jf.catWavePush).
    get wavePush() {
      return rt.wavePushOn;
    },
    set wavePush(v) {
      rt.wavePushOn = !!v;
      if (!rt.wavePushOn) { rt.wavePushX = rt.wavePushZ = 0; }
    },
    // The water over (x, z): { level (−∞ where dry), flow }.
    water(x, z) {
      return waterAt(x, z, surface(x, z));
    },
    home,
    walkTo(x, z) {
      // Collision recovery resets rt.blocked, so also track actual
      // progress toward a tap. Give a detour room to finish before giving up.
      target = { x, z, best: Infinity, deadline: rt.clock + 5 };
      rt.blocked = 0;
    },
    meow() {
      cat.meowing = 0.9;
      cat.idle = Math.min(cat.idle, 2);
    },
    // The viewer turns the aim; the view follows it on its springs, so a
    // drag's uneven pointer steps and a wheel's notches come out smooth.
    orbit(dx, dy) {
      goal = null;
      homing = null;
      aim.yaw += dx;
      heldX = heldZ = 0;
      aim.elevation = free ? clamp(aim.elevation + dy, FREE.low, FREE.high) : clamp(aim.elevation + dy, 0.06, 1.2);
      if (!free) rt.lastDrag = rt.clock;
    },
    zoom(factor) {
      homing = null;
      if (free) {
        aim.distance = clamp(aim.distance * factor, FREE.min, FREE.max);
        return;
      }
      // boat: afloat it may draw further back.
      const afloat = ride && ride.carries(cat);
      aim.distance = clamp(aim.distance * factor, afloat ? BOAT_VIEW.min : CAMERA.min, afloat ? BOAT_VIEW.max : CAMERA.max);
    },
    // Photo mode (and the ceremonies): orbit and zoom range wider; off
    // again, the aim comes back inside the follow camera's range and the
    // view eases there from wherever it was.
    freeCamera(on) {
      // When a shot takes the controls it starts from the picture on screen.
      // A queued zoom or drag would otherwise offset the whole shot.
      if (on && !free) {
        aim.yaw = camera.yaw;
        aim.elevation = camera.elevation;
        aim.distance = camera.distance;
      }
      free = Boolean(on);
      goal = null;
      homing = null;
      if (!free) {
        aim.elevation = clamp(aim.elevation, 0.06, 1.2);
        aim.distance = clamp(aim.distance, CAMERA.min, CAMERA.max);
        rt.lastDrag = rt.clock;
      }
    },
    // A shot that yields to the player hands the boom back where it found
    // it: the follow camera eases to that elevation and distance (the yaw is
    // the player's) at a shot's own rates, until a drag or a wheel takes
    // over. Without it a ceremony's high wide shot stayed for good: the
    // boat's launch was then watched from straight overhead.
    settleTo(view) {
      homing = view && !free ? { elevation: clamp(view.elevation, 0.06, 1.2), distance: clamp(view.distance, CAMERA.min, CAMERA.max) } : null;
    },
    // Turn the view partly (`share` 0…1) toward a point (coast x, y, z),
    // keeping the cat in the frame; null turns back to the cat.
    lookAt(point, share = 0.5) {
      look = point ? { x: point.x, y: point.y, z: point.z, share } : null;
    },
    // A clear shot of `subject` ({ x, z, y0, y1 }: its foot and top) past
    // the cat: the boom (yaw, elevation, distance) near the one asked for
    // whose lens is clear of rock, trunks, solids and plant crowns
    // (`canopies`: [{ x, y, z, r }]), that sees the subject's foot, middle
    // and top past them, and fits the cat and the top in the frame
    // (`fov`, vertical, radians). Returns { yaw, elevation, distance,
    // look: { x, y, z } (where to turn the view), score (0 clean) }.
    frameShot({ subject, yaw, elevation, distance, canopies = [], fov = 1.0 }) {
      return frameShot(subject, yaw, elevation, distance, canopies, fov);
    },
    // Sitting to watch: drift slowly to frame `view` ({ yaw, elevation,
    // distance }), or null to stop wherever it has got to.
    watch(view) {
      if (free) return;
      goal = view ? { yaw: aim.yaw + wrap(view.yaw - aim.yaw), elevation: view.elevation, distance: view.distance, rate: 0.11 } : null;
      if (!view) rt.lastDrag = rt.clock;
    },
    // input: move [right, forward] in camera terms (−1…1), run, jump (edge).
    // cameraDt is the camera's own clock: it keeps easing while time is
    // paused for a photo.
    update(dt, input, interest, cameraDt = dt) {
      rt.clock += dt;
      const mx = input.move[0], mz = input.move[1];
      if (input.held || mx || mz) target = null;
      if (input.held) rt.jumpUntil = rt.escapeUntil = -1;
      // Resolve steering once for the cat and the boat. A turning camera
      // must not drag a held steering vector around with the hull.
      if ((heldX === 0 && heldZ === 0) || Math.abs(mx - heldX) + Math.abs(mz - heldZ) > 0.5 || camera.yaw !== rig.wrote[0] || rt.clock - rt.lastDrag < 0.32) {
        inputYaw = camera.yaw;
      }
      heldX = mx;
      heldZ = mz;
      const wasAboard = ride?.aboard;
      if (ride && ride.update(dt, input, cat, inputYaw)) {
        target = null;
        rt.jumpUntil = rt.ledgeUntil = rt.escapeUntil = wall.at = -1;
        rt.blocked = rt.pinned = 0;
        foot.live = false;
        stepFooting(dt);
        if (!wasAboard && ride.aboard && !free) {
          aim.distance = Math.max(aim.distance, BOAT_VIEW.distance);
          aim.elevation = Math.max(aim.elevation, BOAT_VIEW.elevation);
        }
        updateCamera(cameraDt, false);
        return cat;
      }
      const forwardX = Math.sin(inputYaw);
      const forwardZ = Math.cos(inputYaw);
      let dirX = forwardX * mz + forwardZ * mx;
      let dirZ = forwardZ * mz - forwardX * mx;
      let want = Math.min(1, hyp(dirX, dirZ));
      let run = input.run;
      if (target) {
        const tx = target.x - cat.x;
        const tz = target.z - cat.z;
        const d = hyp(tx, tz);
        if (d < 0.18 || rt.clock > target.deadline) target = null;
        else {
          if (d < target.best - 0.1) {
            target.best = d;
            target.deadline = rt.clock + 5;
          }
          dirX = tx;
          dirZ = tz;
          want = Math.min(1, d / 0.5);
          run = run || d > 7;
        }
      }
      // Against a rock, walk round it: the wanted direction loses its part
      // into the rock, and straight at it picks a side and keeps to it. A
      // low enough rock met head-on is hopped onto instead.
      let hop = false;
      // A stone too high to step onto is seen coming (lookAhead) and walked
      // round, or hopped onto from where the hop reaches its top, rather
      // than run into: the body stopped dead with its chest in the rock and
      // was shoved sideways along it.
      if (want > 0.01 && cat.air === 0 && cat.swim < 0.5 && rt.clock - wall.at > 1e-6) {
        const len = hyp(dirX, dirZ);
        lookAhead(dirX / len, dirZ / len, LOOK.reach * (1 + Math.abs(cat.speed) / RUN_SPEED));
      }
      if (want > 0.01 && rt.clock - wall.at < 0.3) {
        const len = hyp(dirX, dirZ);
        const wx = dirX / len;
        const wz = dirZ / len;
        const into = wx * wall.x + wz * wall.z;
        if (into < 0) {
          let tx = wx - wall.x * into;
          let tz = wz - wall.z * into;
          const across = hyp(tx, tz);
          if (across > 0.3) wall.side = Math.sign(tx * wall.z - tz * wall.x) || wall.side;
          const reach = wall.top - cat.y;
          // (Head on counts from within a hop's reach of the face.)
          wall.headOn = across < 0.45 ? (wall.ahead < LOOK.hop + LOOK.hopRun * Math.abs(cat.speed) ? wall.headOn + dt : wall.headOn) : 0;
          if (across < 0.45 && reach > 0.05 && reach < HOP_REACH && cat.air === 0) {
            // (Seen coming, at once from within reach: after the body met
            // it, once pushed at it a moment.)
            hop = wall.headOn > (wall.ahead > 0 ? 0 : 0.12);
          } else {
            if (across < 0.3) {
              tx = wall.z * wall.side;
              tz = -wall.x * wall.side;
            }
            const t = hyp(tx, tz);
            dirX = tx / t;
            dirZ = tz / t;
          }
        } else wall.headOn = 0;
      }
      // Never pinned: held against something for a third of a second (a
      // trunk dead ahead, a pocket between boulders, a keel), the cat looks
      // for the nearest way that is open, either side of where it wants to
      // go, and heads that way for a moment; with none open, it hops.
      // (Pinned also when each frame's step goes somewhere but the cat gets
      // nowhere: jittering in a corner between a step and a wall, where
      // the skewed tries each move it a hair and back; it stood 3 s at the
      // lighthouse's door steps with W held.)
      // (Longer than a pivot to slide round a trunk, where the cat stands
      // still on purpose for half a second.)
      if (want > 0.3 && rt.clock >= rt.escapeUntil && cat.air === 0 && cat.swim < 0.5 && hyp(cat.x - rt.pinX, cat.z - rt.pinZ) < 0.06) rt.pinned += dt;
      else {
        rt.pinX = cat.x;
        rt.pinZ = cat.z;
        rt.pinned = 0;
      }
      if (want > 0.01 && (rt.blocked > 0.35 || rt.pinned > 0.8) && cat.air === 0 && cat.swim < 0.5) {
        rt.pinned = 0;
        const base = Math.atan2(dirX, dirZ);
        let found = NaN;
        for (let k = 1; k <= 8 && found !== found; k++)
          for (let side = 0; side < 2; side++) {
            const a = base + (side ? -wall.side : wall.side) * k * (Math.PI / 8);
            if (canStep(a, Math.max(0.005, WALK_SPEED * 0.6 * dt)) && canStep(a, 0.08)) {
              found = a;
              break;
            }
          }
        if (found === found) {
          rt.escape = found;
          rt.escapeUntil = rt.clock + 0.7;
          wall.side = Math.sign(wrap(found - base)) || wall.side;
        } else hop = true;
        rt.blocked = 0;
      }
      if (rt.clock < rt.escapeUntil && want > 0.01) {
        dirX = Math.sin(rt.escape);
        dirZ = Math.cos(rt.escape);
      }
      // Turn toward the wanted direction; a cat pivots rather than reversing.
      // Turning eases in and out (angular velocity, not snapped headings),
      // and a cat slows to turn sharply.
      // A shake stops the cat where it stands.
      if (cat.shake > 0) want = 0;
      let wantedTurn = 0;
      if (want > 0.01) {
        const diff = wrap(Math.atan2(dirX, dirZ) - cat.heading);
        const rate = (run ? 5.5 : 3.8) * (1 - cat.swim * 0.55);
        wantedTurn = clamp(diff * 6, -rate, rate);
        want *= Math.max(0, Math.cos(diff)) ** 0.8;
      }
      cat.turn += (wantedTurn - cat.turn) * Math.min(1, dt * 9);
      cat.heading = wrap(cat.heading + cat.turn * dt);
      // Water drags at the legs; afloat, the cat paddles.
      const drag = 1 - 0.55 * smooth(0.04, LEG, cat.water);
      const topSpeed = lerp((run ? RUN_SPEED : WALK_SPEED) * drag, run ? SWIM_SPRINT : SWIM_SPEED, cat.swim);
      const accel = (cat.air > 0 ? 1 : run ? 7 : 4) * lerp(drag, 0.35, cat.swim);
      // Speed eases toward the target: quick to start, softer to stop.
      const targetSpeed = want * topSpeed;
      const rate = targetSpeed > cat.speed ? accel : accel * 1.4;
      cat.speed += clamp((targetSpeed - cat.speed) * Math.min(1, dt * 5), -rate * dt, rate * dt);
      if (Math.abs(cat.speed) < 0.01 && want === 0) cat.speed = 0;
      cat.running = cat.speed > 1.7;

      // A press just before landing or while standing up should still
      // launch. Only walking off a ledge gives grace, never a second leap.
      if (input.jump && !input.held && !wasAboard) {
        rt.jumpUntil = rt.clock + (cat.sit >= 0.5 ? 0.24 : JUMP_BUFFER);
        cat.idle = 0;
      }
      const jump = rt.clock <= rt.jumpUntil;
      let launch = false;
      if ((jump || hop) && (cat.air === 0 || rt.clock <= rt.ledgeUntil) && cat.sit < 0.5 && cat.shake === 0) {
        rt.jumpUntil = rt.ledgeUntil = -1;
        // Afloat, only a scramble: enough to haul out onto a rock.
        cat.vy = JUMP_SPEED * lerp(1, 0.78, cat.swim);
        // A hop onto a rock goes only as high as it needs to.
        if (hop && !jump) {
          // Escaping a pin may have no measured wall (or a stale one).
          const rise = wall.top - cat.y;
          if (rise > 0) cat.vy = Math.min(cat.vy, Math.sqrt(2 * GRAVITY * (rise + 0.12)));
          cat.speed = Math.max(cat.speed, 1.1);
          wall.headOn = 0;
        }
        // (Airborne once this frame's step is taken, on the ground's rules:
        // taken on the air's, the step toward a stone stopped dead on the
        // frame the cat left the ground.)
        launch = true;
        events.push({ type: "jump" });
      }

      // Move, sliding along whatever blocks the way.
      // Speed is distance along the ground. Project the stride onto the
      // hill so steep descents don't cover twice the distance per beat.
      const fx = Math.sin(cat.heading), fz = Math.cos(cat.heading);
      let step = cat.speed * dt;
      const grounded = cat.air === 0 && !cat.onRock && cat.swim < 0.5;
      if (grounded && step !== 0) {
        const span = 0.16;
        const grade = (groundHeight(cat.x + fx * span, cat.z + fz * span) - hereGround()) / span;
        step /= Math.sqrt(1 + grade * grade);
      }
      const sx = fx * step;
      const sz = fz * step;
      // Against a rock, slide along its outline (only the part of the step
      // into it is lost), so the cat brushes past instead of juddering.
      let moved = step === 0 || tryMove(cat.x + sx, cat.z + sz);
      if (!moved && rt.clock === wall.at) {
        const into = sx * wall.x + sz * wall.z;
        if (into < 0) moved = tryMove(cat.x + sx - wall.x * into, cat.z + sz - wall.z * into);
      }
      if (!moved) moved = tryMove(cat.x + sx, cat.z) || tryMove(cat.x, cat.z + sz);
      // solid: still pressed in (a wall met at a shallow angle the normal
      // misjudged by a few degrees): turn the step a little either way,
      // so a cat brushing a wall slides along it and is never pinned.
      for (let k = 0; !moved && k < SKEW.length && Math.abs(step) > 1e-4; k++) {
        const a = cat.heading + SKEW[k] * wall.side;
        moved = tryMove(cat.x + Math.sin(a) * step * 0.8, cat.z + Math.cos(a) * step * 0.8);
      }
      // Getting out of a pin: the cat steps the open way while it is still
      // turning to face it (a sidestep), at a walk.
      if (!moved && rt.clock < rt.escapeUntil && cat.air === 0) {
        const heading = cat.heading;
        const d = Math.max(Math.abs(step), WALK_SPEED * 0.6 * dt);
        cat.heading = rt.escape;
        moved = tryMove(cat.x + Math.sin(rt.escape) * d, cat.z + Math.cos(rt.escape) * d);
        cat.heading = heading;
        if (moved) cat.speed = Math.max(cat.speed, WALK_SPEED * 0.6);
      }
      if (!moved && Math.abs(step) > 1e-4) {
        rt.blocked += dt;
        // In the air, momentum carries on once the body clears the rim.
        if (cat.air === 0) cat.speed *= 0.5;
      } else rt.blocked = 0;
      if (launch) cat.air = Math.max(cat.air, 0.001);
      // The swell carries a floating cat back and forth (and the broken
      // bores carry it in); while wading, a wave front pushes briefly and
      // backwash tugs at the legs — damped whenever the player steers so it
      // never takes control away for more than a moment.
      if (cat.water > 0.02 && cat.air === 0 && last) {
        // The old carry, unchanged; the wave front's brief shove rides on top
        // of it, weakened while the player steers (off in the live game).
        const push = (cat.swim + (1 - cat.swim) * 0.3 * cat.wade) * dt;
        let px = last.flowX * push;
        let pz = last.flowZ * push;
        if (rt.wavePushOn) {
          const control = 1 - 0.7 * want;
          px += rt.wavePushX * control * dt;
          pz += rt.wavePushZ * control * dt;
        }
        if (px !== 0 || pz !== 0) tryMove(cat.x + px, cat.z + pz, true);
      }
      // Brief wave-front impulse decays within ~0.35 s.
      const pushDecay = Math.exp(-dt * 5.0);
      rt.wavePushX *= pushDecay;
      rt.wavePushZ *= pushDecay;
      if (Math.abs(rt.wavePushX) < 1e-4) rt.wavePushX = 0;
      if (Math.abs(rt.wavePushZ) < 1e-4) rt.wavePushZ = 0;

      // Water: the level here, and its slope for the body to roll with.
      const bed = here();
      // (sea.at reuses one result object: copy it before sampling again.)
      const water = (last = Object.assign(lastWater, waterAt(cat.x, cat.z, bed)));
      // Keep the flotation floor independent of leg contact. A leap
      // across a pool should not wet the coat or produce a midair splash.
      const floor = Math.max(bed, water.level - LEG - FLOAT);
      // Use this step's paw position so even a shallow landing has a
      // finite splash height on the exact frame that emits the event.
      const dy = (cat.vy - 0.5 * GRAVITY * dt) * dt;
      const depth = Math.max(0, water.level - (cat.air > 0 ? Math.max(floor, cat.y + dy) : floor));
      if (depth > 0) {
        // Over the sand, never a rock top: the film over a boulder beside
        // the cat read as a steep slope and tilted its waterline through
        // the body.
        const e = 0.25;
        const sx = waterAt(cat.x + e, cat.z, groundHeight(cat.x + e, cat.z)).level;
        const sz = waterAt(cat.x, cat.z + e, groundHeight(cat.x, cat.z + e)).level;
        cat.waterSlope[0] = Number.isFinite(sx) ? clamp((sx - water.level) / e, -0.3, 0.3) : 0;
        cat.waterSlope[1] = Number.isFinite(sz) ? clamp((sz - water.level) / e, -0.3, 0.3) : 0;
      } else cat.waterSlope[0] = cat.waterSlope[1] = 0;
      const moving = cat.air > 0 ? 0 : cat.speed;
      cat.flow[0] = (depth > 0 ? water.flowX : 0) - Math.sin(cat.heading) * moving;
      cat.flow[1] = (depth > 0 ? water.flowZ : 0) - Math.cos(cat.heading) * moving;
      cat.rising += ((dt > 0 ? (depth - cat.water) / dt : 0) - cat.rising) * Math.min(1, dt * 12);
      const entering = depth > 0.03 && cat.water <= 0.03;
      cat.water = depth;
      cat.waterY = depth > 0 ? water.level : -Infinity;
      cat.wade += (Math.min(1, depth / LEG) - cat.wade) * Math.min(1, dt * 10);
      cat.swim += (smooth(0.22, 0.3, depth) - cat.swim) * Math.min(1, dt * 4);
      // Wading wave-front impact & backwash state on the shared wave clock.
      cat.waveHit = Math.max(0, cat.waveHit - dt * 0.72);
      if (depth > 0.015 && cat.swim < 0.5 && cat.air === 0) {
        const rush = hyp(water.flowX, water.flowZ);
        // Seaward unit direction from island centre (positive dot => backwash).
        const rx = cat.x - ISLAND.x, rz = cat.z - ISLAND.z;
        const rr = hyp(rx, rz) || 1;
        const seawardFlow = (water.flowX * rx + water.flowZ * rz) / rr;
        const bw = clamp(seawardFlow / 0.45, 0, 1) * smooth(0.012, 0.08, depth);
        cat.backwash += (bw - cat.backwash) * Math.min(1, dt * 8);
        // A rising bore/wave front hits wading legs or chest.
        if (rush > 0.1 && (cat.rising > 0.032 || (water.breaking > 0.35 && seawardFlow < -0.1)) && rt.clock - rt.waveHitAt > 1.05) {
          const effDepth = Math.max(depth, Math.max(cat.rising, 0) * 0.2);
          const strength = clamp(
            (Math.max(cat.rising, 0) / 0.14) * 0.55 + (rush / 0.75) * 0.35 + water.breaking * 0.45,
            0.18,
            1.35,
          ) * (0.35 + 0.65 * smooth(0.008, 0.06, effDepth));
          if (strength > 0.08) {
            rt.waveHitAt = rt.clock;
            cat.waveHit = Math.max(cat.waveHit, Math.min(1, strength));
            // Only a front running up the beach shoves: never out to sea.
            if (rt.wavePushOn && seawardFlow < 0) {
              const imp = Math.min(0.65, (0.22 + 0.38 * strength) * (0.45 + 0.55 * cat.wade));
              rt.wavePushX = (water.flowX / rush) * imp;
              rt.wavePushZ = (water.flowZ / rush) * imp;
            }
            events.push({
              type: "wave-hit",
              x: cat.x,
              y: water.level,
              z: cat.z,
              strength,
              flowX: water.flowX,
              flowZ: water.flowZ,
              breaking: water.breaking,
            });
          }
        }
      } else {
        cat.backwash += (0 - cat.backwash) * Math.min(1, dt * 8);
      }
      if (entering && cat.air === 0 && Math.abs(cat.speed) > 1.2) events.push({ type: "splash", speed: Math.abs(cat.speed) });

      // Vertical: stick to the ground (or float), or fly a ballistic arc.
      if (cat.air > 0) {
        // Integrate the arc exactly. Semi-implicit Euler used to shave
        // almost 7 cm off a 30 Hz jump, changing which ledges were reachable.
        cat.vy -= GRAVITY * dt;
        // solid: a leap stops under a limb or a seal, not inside it (but
        // one that starts against a solid, out of a hull, goes on).
        const rising = dy > 0 && !solids.touches(cat.x, cat.y + BODY_Y, cat.z, CAT_RADIUS);
        cat.y += dy;
        if (rising && solids.touches(cat.x, cat.y + BODY_Y, cat.z, CAT_RADIUS)) {
          cat.y -= dy;
          cat.vy = 0;
        }
        if (cat.y <= floor && cat.vy < 0) {
          cat.y = floor;
          events.push({ type: water.level > floor + 0.03 ? "splash" : "land", speed: -cat.vy });
          cat.vy = 0;
          cat.air = 0;
        }
      } else if (!grounded && floor < cat.y - STEP_DOWN) {
        // Stepped off a rock.
        rt.ledgeUntil = rt.clock + LEDGE_GRACE;
        cat.vy = 0;
        cat.air = 0.001;
      } else cat.y = floor;
      const airborne = cat.air > 0 ? Math.max(0, cat.y - floor) : 0;
      cat.air = cat.air > 0 ? Math.max(0.001, airborne) : 0;
      cat.airPitch = cat.air > 0 ? clamp(cat.vy * 0.08, -0.3, 0.3) : 0;
      cat.onRock = bed > hereGround() + 0.03;
      stepFooting(dt);

      // The coat wets up to the waterline and dries over a minute or so.
      // Out of the water, a soaked cat stops and shakes it off.
      if (depth > 0) cat.soak = Math.max(cat.soak, clamp((water.level - cat.y - LEG) / CAT_SCALE, -0.2, 0.16));
      cat.soak = Math.max(-1, cat.soak - dt * (cat.soak > -0.2 ? 0.0035 : 0.05));
      if (depth > 0.1) cat.shaken = false;
      cat.dryFor = depth > 0.005 ? 0 : cat.dryFor + dt;
      if (!cat.shaken && cat.dryFor > 0.7 && cat.air === 0 && cat.soak > -0.13) {
        cat.shaken = true;
        cat.shake = 0.001;
        events.push({ type: "shake" });
      }
      if (cat.shake > 0) {
        cat.shake += dt / 1.1;
        if (cat.shake >= 1) {
          cat.shake = 0;
          cat.soak -= 0.04;
        }
      }
      // The wake: the body's waterline once it floats, churn from legs
      // running through the shallows.
      if (wake) {
        const immersion = Math.max(cat.swim, smooth(0.14, 0.26, depth)) * (cat.air > 0 ? 0 : 1);
        const speed = Math.abs(cat.speed);
        const churn = smooth(0.4, 1.6, speed) * smooth(0.03, 0.12, depth) * 0.7;
        const strength = Math.max(immersion * (0.45 + 0.55 * Math.min(1, speed / 0.6)), churn);
        wake.body.half = 0.2 * CAT_SCALE * lerp(0.6, 1, cat.swim);
        wake.body.trailBack = 0; // boat: (the boat drops its trail from the transom)
        wake.body.flow = depth > 0 ? cat.flow : DRY_FLOW;
        wake.move(cat.x, cat.z, cat.heading, immersion, speed, cat.air > 0 ? 0 : strength, lerp(0.09, 0.075, cat.swim) * CAT_SCALE);
      }

      // How much the legs are stepping (the gait itself lives in cat.js).
      const pace = Math.max(Math.abs(cat.speed), Math.abs(cat.turn) * 0.1);
      cat.gaitAmp += (smooth(0, 0.18, pace) - cat.gaitAmp) * Math.min(1, dt * 8);

      // Idle: sit down after a few seconds, grow sleepy after half a minute.
      // Nor does a cat settle down in the water.
      const active = want > 0.01 || cat.air > 0 || Math.abs(cat.speed) > 0.05 || depth > 0.02 || cat.shake > 0;
      cat.idle = active ? 0 : cat.idle + dt;
      const sitting = cat.idle > 4 ? 1 : 0;
      cat.sit += (sitting - cat.sit) * Math.min(1, dt * (sitting ? 1.6 : 5));
      cat.sleepy += ((cat.idle > 30 ? 0.55 : 0) - cat.sleepy) * Math.min(1, dt * 0.5);

      // Head: leads into turns, glances round when idle, watches whatever
      // is interesting (a butterfly, a crab), and looks up to meow.
      let look = clamp(cat.turn * 0.12, -0.6, 0.6);
      if (cat.idle > 1) look += Math.sin(rt.clock * 0.37) * Math.sin(rt.clock * 0.13 + 1) * 0.8;
      let lookUp = 0;
      if (interest) {
        const ix = interest.x - cat.x;
        const iz = interest.z - cat.z;
        const d = hyp(ix, iz);
        if (d < 5) {
          look = wrap(Math.atan2(ix, iz) - cat.heading);
          lookUp = clamp(Math.atan2(interest.y - cat.y - 0.3, d), -0.4, 0.8);
        }
      }
      cat.meowing = Math.max(0, cat.meowing - dt);
      if (cat.meowing > 0) lookUp += Math.sin((cat.meowing / 0.9) * Math.PI) * 0.35;
      cat.look += (look - cat.look) * Math.min(1, dt * 5);
      cat.lookUp += (lookUp - cat.lookUp) * Math.min(1, dt * 5);
      cat.tilt += ((cat.sit > 0.8 ? Math.sin(rt.clock * 0.21) * 0.25 : 0) - cat.tilt) * Math.min(1, dt * 2);
      cat.swish += ((interest && interest.near ? 1 : input.rain ? 0.6 : 0) - cat.swish) * Math.min(1, dt * 1.5);

      updateCamera(cameraDt, want > 0.01);
      return cat;
    },
  };

  function home() {
    ride?.release?.();
    heldX = heldZ = 0;
    rt.lastDrag = -10;
    look = rig.lookAt = null;
    settle(rig.look, 0);
    events.length = 0;
    // Just up the beach below the original view, walking along the sand.
    const p = world.spawn;
    cat.x = p.x;
    cat.z = p.z;
    cat.y = surface(p.x, p.z);
    cat.heading = p.heading;
    cat.speed = cat.turn = cat.gaitAmp = cat.airPitch = 0;
    cat.running = false;
    wall.at = rt.escapeUntil = rt.jumpUntil = rt.ledgeUntil = -1;
    wall.headOn = rt.blocked = rt.pinned = 0;
    cat.air = 0;
    cat.vy = 0;
    cat.idle = 0;
    cat.sit = cat.sleepy = cat.look = cat.lookUp = cat.tilt = cat.swish = cat.meowing = 0;
    cat.waveHit = cat.backwash = 0;
    rt.wavePushX = rt.wavePushZ = 0;
    rt.waveHitAt = -10;
    cat.soak = -1;
    cat.dryFor = 0;
    cat.onRock = false;
    cat.swim = cat.wade = cat.water = cat.rising = 0;
    cat.flow[0] = cat.flow[1] = cat.waterSlope[0] = cat.waterSlope[1] = 0;
    cat.waterY = -Infinity;
    cat.shake = 0;
    cat.shaken = true;
    stepFooting(0, true);
    last = null;
    target = null;
    camera.yaw = cat.heading - 0.54;
    camera.elevation = CAMERA.elevation;
    camera.distance = CAMERA.distance;
    camera.targetY = cat.y;
    goal = null;
    cut();
    placeCamera(0);
  }

  function tryMove(nx, nz, drift = false) {
    const fx = Math.sin(cat.heading), fz = Math.cos(cat.heading);
    const hx = HEAD_FORWARD * fx, hz = HEAD_FORWARD * fz;
    if (trunkBlocks(nx, nz, CAT_RADIUS, 0, 0) ||
        trunkBlocks(nx + hx, nz + hz, HEAD_RADIUS, hx, hz)) return false;
    // Out past the kelp is too far for a cat.
    const inland = shoreDistance(nx, nz);
    if (inland < -SWIM_LIMIT) return false;
    const ground = groundHeight(nx, nz);
    const next = surface(nx, nz, inland, ground);
    // Rises are measured from where the cat is: afloat, a boulder's top
    // above the water needs a scramble.
    const rise = next - (cat.air > 0 || cat.swim > 0.5 ? cat.y : here());
    if (drift && rise > 0.02) return false;
    const run = hyp(nx - cat.x, nz - cat.z) || 1e-4;
    // Stones are stepped onto (STEP); a boulder's steep flank needs a jump.
    const rock = next - ground > 0.03 && rise > 0.003;
    // (The slope over at least 6 cm: a rock tile is bilinear in 6 cm cells,
    // so over a slow step's millimetres its facets read as walls; a cat
    // pinned on a boulder top could not creep off it that way.)
    let climb = rise / run;
    if (cat.air === 0 && run < 0.06 && rock) {
      const k = 0.06 / run;
      climb = (surface(cat.x + (nx - cat.x) * k, cat.z + (nz - cat.z) * k) - (next - rise)) / 0.06;
    }
    if (cat.air > 0) {
      if (rise > 0.02) return false;
    } else if (rock && climb > STEEP) {
      // Steep here: a step if the face is no higher than STEP within a
      // short stride, a wall if it goes on up.
      const k = STEP_RUN / run;
      if (Math.max(rise, surface(cat.x + (nx - cat.x) * k, cat.z + (nz - cat.z) * k) - (next - rise)) > STEP) return false;
    }
    if (!bodyClear(nx, nz, next - rise, fx, fz)) return false;
    // solid: walls, the tank, the stem and the milkwood's resting limbs.
    const feet = cat.air > 0 || cat.swim > 0.5 ? Math.max(cat.y, next) : next;
    if (solidBlocks(nx, feet + BODY_Y, nz, CAT_RADIUS, 0, 0) ||
        solidBlocks(nx + hx, feet + HEAD_Y, nz + hz, HEAD_RADIUS, hx, hz)) return false;
    cat.x = nx;
    cat.z = nz;
    return true;
  }

  // The body's footing (FOOT), after the cat has moved. On the ground a
  // change of the surface under a sample beyond what a slope could make is
  // taken up by that sample's lag, which then eases out; in the air, afloat,
  // after a cut, or on the boat nothing is taken up (the lag only eases).
  function stepFooting(dt, reset = false) {
    const sin = Math.sin(cat.heading), cos = Math.cos(cat.heading);
    const take = foot.live && cat.air === 0 && cat.swim < 0.5 && dt > 0;
    for (let i = 0; i < FOOT_AT.length; i++) {
      const f = FOOT_AT[i][0], l = FOOT_AT[i][1];
      const x = cat.x + sin * f + cos * l, z = cat.z + cos * f - sin * l;
      // (surface(), with the stone's tile kept: what carries the sample, its
      // top bilinear or an outer cell's flat top, or the land. The middle's
      // is the one under the cat.)
      let h;
      const r = grid.domeSupport(x, z);
      if (i === 0) h = here();
      else {
        // (Within a few metres of the cat, inland of the sea, no seabed.)
        const inland = under.inland > 1 ? under.inland : shoreDistance(x, z);
        // (The land at the hips and the right flank from the chest's and
        // left flank's, mirrored about the middle: the land is smooth over
        // a body's length, so that is within millimetres, and two terrain
        // lookups a frame fewer.)
        const g = i === 2 || i === 4 ? 2 * under.g - foot.g[i - 1] : groundHeight(x, z);
        foot.g[i] = g;
        h = Math.max(g, r);
        if (inland < 0) h = Math.max(h, seabed(x, z, inland));
        if (ride) h = Math.max(h, ride.deck(x, z));
      }
      const on = r >= h - 1e-6 ? grid.on : null;
      const flat = on !== null && grid.edge;
      const lag = foot.lag[i];
      const moved = hyp(x - foot.x[i], z - foot.z[i]);
      if (reset || moved > FOOT.far) settle(lag, 0);
      // A change of what carries it, or over a tile's outer cells, is a
      // step: taken up. Over one surface the body follows it exactly.
      else if (take && (on !== foot.on[i] || flat || foot.edge[i])) lag.x -= h - foot.raw[i];
      if (dt > 0 && (lag.x !== 0 || lag.v !== 0)) {
        glide(lag, 0, FOOT.rate, FOOT.accel, dt);
        // (Done to well under a millimetre: settled.)
        if (Math.abs(lag.x) < 1e-4 && Math.abs(lag.v) < 1e-3) settle(lag, 0);
      }
      foot.x[i] = x;
      foot.z[i] = z;
      foot.raw[i] = h;
      foot.on[i] = on;
      foot.edge[i] = flat;
      cat.footing.at[i] = h + lag.x;
    }
    cat.footing.y = foot.lag[0].x;
    foot.live = true;
  }

  // The surface under the cat (surface(cat.x, cat.z)), looked up once for
  // as long as the cat stays where it is (see `under`).
  function here() {
    if (cat.x !== under.x || cat.z !== under.z || ride !== under.ride || ride) {
      under.x = cat.x;
      under.z = cat.z;
      under.ride = ride;
      under.g = groundHeight(cat.x, cat.z);
      under.inland = shoreDistance(cat.x, cat.z);
      under.h = surface(cat.x, cat.z, under.inland, under.g);
    }
    return under.h;
  }
  // The land under the cat (groundHeight(cat.x, cat.z)), likewise.
  function hereGround() {
    here();
    return under.g;
  }

  // Compare a probe with its previous position at the same heading.
  // If a turn or landing started inside a solid, allow movement back out.
  function trunkBlocks(x, z, radius, hx, hz) {
    if (grid.clearOfTrunks(x, z, radius)) return false;
    const t = grid.trunk;
    const away = hyp(x - t.x, z - t.z);
    if (away > hyp(cat.x + hx - t.x, cat.z + hz - t.z)) return false;
    wall.x = away > 1e-6 ? (x - t.x) / away : -Math.sin(cat.heading);
    wall.z = away > 1e-6 ? (z - t.z) / away : -Math.cos(cat.heading);
    wall.top = Infinity;
    wall.at = rt.clock;
    wall.ahead = 0;
    return true;
  }

  function solidBlocks(x, y, z, radius, hx, hz) {
    if (!solids.touches(x, y, z, radius)) return false;
    const h = solids.hit;
    if (h.d >= primitiveDistance(h.prim, cat.x + hx, y, cat.z + hz) - 1e-4) return false;
    wall.x = h.nx;
    wall.z = h.nz;
    wall.top = h.top;
    wall.at = rt.clock;
    wall.ahead = 0;
    return true;
  }

  // A stone along (ux, uz) within `reach` m that the cat could not step onto
  // (a face higher than STEP, or one the chest would meet: tryMove's rules,
  // from the ground just before it): remembered as the wall (its normal from
  // the stone's centre, its top, how far `ahead`).
  // Stones' tiles only (a landmark's made tiles and solids are met by the
  // body). Nothing allocates; a few tile lookups a frame, and the terrain
  // only where a stone is.
  function lookAhead(ux, uz, reach) {
    let lo = 0;
    for (let k = 0; k < LOOK.samples.length; k++) {
      const t = LOOK.samples[k] * reach;
      if (!standsUp(cat.x + ux * t, cat.z + uz * t)) {
        lo = t;
        continue;
      }
      // Where the stone begins (to a centimetre or so).
      let a = lo, b = t;
      for (let i = 0; i < 5; i++) {
        const m = (a + b) / 2;
        if (standsUp(cat.x + ux * m, cat.z + uz * m)) b = m;
        else a = m;
      }
      // Stepping onto it there, from the ground before it: the rules tryMove
      // will apply (the step, then the body).
      const x = cat.x + ux * (b + 0.03), z = cat.z + uz * (b + 0.03);
      const bx = cat.x + ux * (b - 0.03), bz = cat.z + uz * (b - 0.03);
      const feet = Math.max(groundHeight(bx, bz), rockAt(bx, bz));
      const h = rockAt(x, z);
      if (h - feet > STEP) {
        const dome = grid.domeAt(x, z);
        if (!dome || dome.gradient) return;
        const nx = x - dome.x, nz = z - dome.z, n = hyp(nx, nz) || 1;
        wall.x = nx / n;
        wall.z = nz / n;
        wall.top = dome.top;
        wall.at = rt.clock;
      } else if (bodyClear(x, z, feet, ux, uz)) return;
      wall.ahead = b;
      return;
    }
  }
  // Whether a stone stands out of the land at (x, z) (the terrain only
  // looked up where there is a stone).
  function standsUp(x, z) {
    const r = rockAt(x, z);
    return r > -Infinity && r - groundHeight(x, z) > 0.02;
  }
  // The stones' surface at (x, z) (−∞ off them).
  function rockAt(x, z) {
    return grid.domeHeight(x, z);
  }

  // Whether a step of `d` metres heading `a` is open (tryMove's rules),
  // moving nothing.
  function canStep(a, d) {
    const x = cat.x, z = cat.z, heading = cat.heading;
    const wx = wall.x, wz = wall.z, wt = wall.top, wa = wall.at, wd = wall.ahead;
    cat.heading = a;
    const ok = tryMove(x + Math.sin(a) * d, z + Math.cos(a) * d);
    cat.x = x;
    cat.z = z;
    cat.heading = heading;
    wall.x = wx; wall.z = wz; wall.top = wt; wall.at = wa; wall.ahead = wd;
    return ok;
  }

  // Whether the chest and shoulders fit at (x, z), paws at height `feet`.
  // A blocking rock is remembered as the wall to slide along and walk round.
  function bodyClear(x, z, feet, sin, cos) {
    const step = cat.air > 0 || cat.swim > 0.5 ? 0.03 : STEP_UP;
    // Ashore (every probe inland of the sea's seabed) and off the boat, only
    // a stone or a made tile can stand above the slope of the land (the land
    // itself never blocks, below): those are looked at first, and the land
    // only under one that does. (The same answer; the terrain was most of
    // the walker's cost here.)
    here();
    const ashore = !ride && under.inland > hyp(x - cat.x, z - cat.z) + 0.5;
    for (let k = 0; k < PROBES.length; k++) {
      const probe = PROBES[k], f = probe[0], s = probe[1], d = probe[2];
      const px = x + sin * f + cos * s;
      const pz = z + cos * f - sin * s;
      if (ashore && grid.domeHeight(px, pz) <= feet + step + CLIMB * d) continue;
      const h = surface(px, pz);
      if (h <= feet + step + CLIMB * d) continue;
      // A continuous slope can rise above a horizontal chest probe.
      // Only the part sticking out of that slope can be a rock face.
      if (h <= groundHeight(px, pz) + 0.001) continue;
      // The rock's outward normal: from its centre, which turns smoothly
      // as the cat goes round (the height field's gradient is ragged at
      // the rim).
      // A wall, a hull or a log (a tile marked `gradient`): the way its
      // own surface falls away, round the probe.
      const dome = grid.domeAt(px, pz);
      let nx;
      let nz;
      if (dome?.gradient) {
        nx = nz = 0;
        for (let k = 0; k < 8; k++) {
          const a = (k / 8) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
          const fall = h - Math.max(groundHeight(px + ca * 0.3, pz + sa * 0.3), tileHeight(dome.tile, px + ca * 0.3, pz + sa * 0.3));
          nx += ca * fall;
          nz += sa * fall;
        }
        // Its top here (a tile's highest point is the cottage roof, not
        // the wall in front of the cat).
        wall.top = h;
      } else if (dome) {
        nx = px - dome.x;
        nz = pz - dome.z;
        wall.top = dome.top;
      } else {
        const e = 0.1;
        nx = surface(px - e, pz) - surface(px + e, pz);
        nz = surface(px, pz - e) - surface(px, pz + e);
        wall.top = h;
      }
      const n = hyp(nx, nz) || 1;
      wall.x = nx / n;
      wall.z = nz / n;
      wall.at = rt.clock;
      wall.ahead = 0;
      return false;
    }
    return true;
  }

  // Walkable height: the ground mesh, the top of a boulder, or under the
  // sea the seabed the water pass draws (ocean.wgsl seabed_depth), which the
  // land mesh fades out above.
  function surface(x, z, inland = shoreDistance(x, z), ground = groundHeight(x, z)) {
    const h = base(x, z, inland, ground);
    // boat: its deck, where it floats.
    return ride ? Math.max(h, ride.deck(x, z)) : h;
  }

  // sound: what is under a paw at (x, z), for footsteps and prints:
  // { on: "deck" | "tile" (a place's made surface, place-kit heightTile) |
  // "rock" (a boulder or a crevice bridge) | "seabed" | "ground", height,
  // tile } — the same winner surface() picks, with its name.
  function surfaceAt(x, z) {
    const g = groundHeight(x, z);
    const d = grid.domeHeight(x, z);
    const tile = d > -Infinity ? grid.domeAt(x, z)?.tile ?? null : null;
    const inland = shoreDistance(x, z);
    const bed = seabed(x, z, inland);
    const deck = ride ? ride.deck(x, z) : -Infinity;
    const height = Math.max(g, d, bed, deck);
    const on = deck > -Infinity && deck >= height ? "deck" : tile && d >= height && d > g + 0.03 ? (tile.gradient ? "tile" : "rock") : bed > g ? "seabed" : "ground";
    return { on, height, tile: on === "tile" || on === "rock" ? tile : null };
  }

  function base(x, z, inland = shoreDistance(x, z), ground = groundHeight(x, z)) {
    let h = Math.max(ground, grid.domeHeight(x, z));
    if (inland < 0) h = Math.max(h, seabed(x, z, inland));
    return h;
  }

  function waterAt(x, z, bed) {
    const w = sea ? sea.at(x, z, bed, true) : NO_WATER;
    // A pool over the point stands above the sea there: its level, no swell.
    for (const s of stills) if (s.level > w.level && s.contains(x, z)) return s.at(x, z);
    return w;
  }

  // The rig jumps to where camera.yaw, elevation, distance and targetY say
  // and the cat is: no springing from wherever it was.
  function cut() {
    aim.yaw = camera.yaw;
    aim.elevation = camera.elevation;
    aim.distance = camera.distance;
    settle(rig.yaw, camera.yaw);
    settle(rig.elevation, camera.elevation);
    settle(rig.distance, camera.distance);
    settle(rig.px, cat.x);
    settle(rig.pz, cat.z);
    // (The pivot's height from targetY only when that was written too: a cut
    // that moved the cat and set only the yaw left the pivot springing up a
    // hill from wherever the cat was before, the boom tilted for it.)
    settle(rig.py, camera.targetY !== rig.wrote[3] ? camera.targetY : cat.y);
    // (Arm, tilt, floor, breadth and lens placed at once on the next placeCamera.)
    rig.placed = false;
    rig.dwell = 0;
  }

  function updateCamera(dt, moving) {
    // Where the cat is going: its ground velocity, eased over SWING.travel s
    // (a jump of metres, a teleport, starts it again).
    if (dt > 0) {
      const vx = (cat.x - rig.travel.px) / dt, vz = (cat.z - rig.travel.pz) / dt;
      const k = hyp(vx, vz) > 20 ? 1 : 1 - Math.exp(-dt / SWING.travel);
      rig.travel.x += ((hyp(vx, vz) > 20 ? 0 : vx) - rig.travel.x) * k;
      rig.travel.z += ((hyp(vx, vz) > 20 ? 0 : vz) - rig.travel.z) * k;
    }
    rig.travel.px = cat.x;
    rig.travel.pz = cat.z;
    // A write from outside (a test, a review fixture, a QA script) is a cut.
    if (camera.yaw !== rig.wrote[0] || camera.elevation !== rig.wrote[1] || camera.distance !== rig.wrote[2] || camera.targetY !== rig.wrote[3]) cut();
    const afloat = ride && ride.carries(cat) && !free && !goal;
    // 1. Aim.
    if (goal) {
      const k = 1 - Math.exp(-dt * goal.rate);
      aim.yaw += wrap(goal.yaw - aim.yaw) * k;
      aim.elevation += (goal.elevation - aim.elevation) * k;
      aim.distance += (goal.distance - aim.distance) * k;
    } else if (afloat) {
      // boat: swing round behind the boat's heading slowly (the viewer's
      // drag wins for a while), only once the bow has come round toward
      // where the cat is steering: sooner would drag the steering with it.
      const v = ride.view;
      homing = null;
      if (rt.clock - rt.lastDrag > 2.5) {
        const rate = (0.45 + 0.5 * Math.min(1, Math.abs(v.speed) / 1.5)) * smooth(0.5, 0.95, v.align ?? 1);
        aim.yaw += clamp(wrap(v.heading - aim.yaw) * rate, -0.85, 0.85) * dt;
      }
      aim.distance = clamp(aim.distance, BOAT_VIEW.min, BOAT_VIEW.max);
      aim.elevation = clamp(aim.elevation, BOAT_VIEW.low, BOAT_VIEW.high);
    } else {
      if (!free && (aim.distance > CAMERA.max || aim.distance < CAMERA.min)) aim.distance = clamp(aim.distance, CAMERA.min, CAMERA.max);
      if (homing && !free) {
        // (At most SWING.home m/s and rad/s: at 3.2 m/s the hand-back from
        // the lighthouse's 14 m was a lunge at the cat.)
        const k = 1 - Math.exp(-dt * SWING.homeRate);
        const de = homing.elevation - aim.elevation, dd = homing.distance - aim.distance;
        aim.elevation += clamp(de * k, -SWING.homeTilt * dt, SWING.homeTilt * dt);
        aim.distance += clamp(dd * k, -SWING.home * dt, SWING.home * dt);
        if (Math.abs(de) < 0.004 && Math.abs(dd) < 0.02) homing = null;
      }
      // Swing round behind the cat while it walks, unless the viewer is
      // steering the camera themselves: toward where the cat is going (its
      // travel over the last moment, SWING.travel s, not its heading, which
      // turns back and forth as it slides along a wall or is pinned in a
      // corner), past a dead band, and hardly at all when it walks back
      // toward the camera (which way round is then a coin toss).
      if (moving && !free && rt.clock - rt.lastDrag > 1.2) {
        const travel = SWING.byTravel && cat.swim < 0.5;
        const speed = travel ? hyp(rig.travel.x, rig.travel.z) : Math.abs(cat.speed);
        const toward = travel ? Math.atan2(rig.travel.x, rig.travel.z) : cat.heading;
        let turn = wrap(toward - aim.yaw);
        turn = Math.sign(turn) * Math.max(0, Math.abs(turn) - SWING.dead);
        const back = 1 - (1 - SWING.back) * smooth(1.9, 2.9, Math.abs(turn));
        aim.yaw += clamp(turn * 1.65, -1.35, 1.35) * Math.min(1, speed / WALK_SPEED) * back * dt;
      }
    }
    // 2. The view follows the aim (afloat, more calmly).
    const calm = afloat ? 0.5 : 1;
    camera.yaw = spring(rig.yaw, rig.yaw.x + wrap(aim.yaw - rig.yaw.x), RIG.turn * calm, dt);
    camera.elevation = spring(rig.elevation, aim.elevation, RIG.turn * calm, dt);
    camera.distance = spring(rig.distance, aim.distance, RIG.zoom * calm, dt);
    // Keep the aim's yaw beside the view's (both unwrapped), so a long
    // orbit never makes the spring take the long way round.
    aim.yaw = camera.yaw + wrap(aim.yaw - camera.yaw);
    // The follow shot's breadth: wider at a run and in the open, closer when
    // the cat stands a while or walks among trees. A shot the player or a
    // ceremony has set up (photo mode, the watch drift, the hand-back, the
    // boat) is left as it is.
    // (Once there were more reasons: wider at a run, closer among trees and
    // after standing a while. Each zoomed the shot as the cat started and
    // stopped and as trunks came within 5 m and left, with nothing on screen
    // to say why. One is left, which the player sees: the cat sits.)
    const breadth = !free && !goal && !afloat && !homing ? 1 + FRAMING.sit * cat.sit : 1;
    if (dt === 0 || !rig.placed) settle(rig.frame, breadth);
    else glide(rig.frame, breadth, FRAMING.rate, FRAMING.accel, dt);
    placeCamera(dt, afloat);
  }

  // Stages 3–6 (see the rig above). dt 0 places everything at once.
  function placeCamera(dt, afloat = false) {
    const v = afloat ? ride.view : null;
    // 3. Pivot: the cat's head (afloat, the boat, its heave heavily
    // softened so the swell does not shake the view). A jump of metres
    // (home, a teleport) is a cut.
    const cx = afloat ? v.x : cat.x;
    const cz = afloat ? v.z : cat.z;
    const cy = afloat ? v.y : cat.y + cat.footing.y;
    if (dt === 0 || hyp(cx - rig.px.x, cz - rig.pz.x) > 3) {
      settle(rig.px, cx);
      settle(rig.pz, cz);
      settle(rig.py, cy);
      rig.placed = false;
    }
    const tx = spring(rig.px, cx, afloat ? RIG.pivot * 0.3 : RIG.pivot, dt);
    const tz = spring(rig.pz, cz, afloat ? RIG.pivot * 0.3 : RIG.pivot, dt);
    camera.targetY = spring(rig.py, cy, afloat ? 1.2 : RIG.pivotY, dt);
    const placing = dt === 0 || !rig.placed;
    rig.afloat = placing ? (afloat ? 1 : 0) : rig.afloat + ((afloat ? 1 : 0) - rig.afloat) * (1 - Math.exp(-dt * 3));
    const ty = camera.targetY + PIVOT + (0.35 - PIVOT) * rig.afloat;
    // 4. The boom: its clearance here and now. (Not also where the cat and
    // the swing would be a moment on: that drew the arm in for things the
    // cat then walked past.) First the slope: aimed at least as high as
    // clears the ground behind the cat, held (ARM).
    const yaw = camera.yaw;
    const distance = camera.distance * rig.frame.x;
    // (Running: what the cat runs past is let go by, see solveBoom and
    // slopeElevation, and the boom is never lifted past BOOM.runTop: on a
    // steep run down, the lens rides the floor over the hill behind instead
    // of looking down from overhead.)
    const running = afloat || free ? 0 : smooth(1.2, 2, hyp(rig.travel.x, rig.travel.z));
    const need = slopeElevation(tx, ty, tz, yaw, camera.elevation + rig.slope.x, distance, running);
    const lift = Math.max(0, Math.min(need, lerp(BOOM.top, Math.max(camera.elevation, BOOM.runTop), running)) - camera.elevation);
    if (placing) {
      rig.slopeGoal.goal = lift;
      settle(rig.slope, lift);
    } else {
      const goal = holdGoal(rig.slopeGoal, lift, dt, ARM.tiltIn, ARM.tiltBand, true);
      const up = smooth(-0.02, 0.02, goal - rig.slope.x);
      glide(rig.slope, goal, lerp(ARM.tiltDown, ARM.tiltUp, up), lerp(ARM.tiltDownAccel, ARM.tiltUpAccel, up), dt);
    }
    const elevation = camera.elevation + Math.max(0, rig.slope.x);
    const sticks = smooth(0.25, 0.85, rig.dwell);
    const held = free || goal !== null || afloat || cat.idle > DWELL.still || cat.swim > 0.5;
    solveBoom(tx, ty, tz, yaw, elevation, distance, sticks, boom, held, running);
    const stick = boom.stick;
    // A swinging boom is also solved where the swing will have taken it
    // BOOM.lead s on, so it draws in before it sweeps into a wall, not
    // after. (Only the swing: what the cat walks toward or past is met as
    // it comes.)
    if (!placing && Math.abs(rig.yaw.v) * BOOM.lead > 0.02) {
      const len = boom.len, tilt = boom.tilt;
      solveBoom(tx, ty, tz, yaw + rig.yaw.v * BOOM.lead, elevation, distance, sticks, boom, held, running);
      boom.len = Math.min(len, boom.len);
      boom.tilt = Math.max(tilt, boom.tilt);
    }
    // A stick that goes on hiding the cat builds up its weight (DWELL), but
    // only once the cat has stood still a moment (DWELL.still s): walking,
    // every trunk it passes lies on the boom behind it until the lens goes
    // by, two or three seconds, and the arm drew in and out again for each.
    const hidden = cat.idle > DWELL.still || afloat ? smooth(0.05, 0.35, 1 - stick) : 0;
    rig.dwell = placing ? 0 : rig.dwell + (hidden - rig.dwell) * (1 - Math.exp(-dt * (hidden > rig.dwell ? DWELL.build : DWELL.fade)));
    if (placing) {
      rig.armGoal.goal = boom.len;
      rig.tiltGoal.goal = boom.tilt;
      settle(rig.arm, boom.len);
      settle(rig.tilt, boom.tilt);
    } else {
      // In at once, out only after the hold; a fast swing may draw in as
      // fast as it sweeps. (Only a swing faster than following ever turns
      // the boom: a flick.)
      const len = holdGoal(rig.armGoal, boom.len, dt, ARM.armIn, ARM.armBand, false);
      const tilt = holdGoal(rig.tiltGoal, boom.tilt, dt, ARM.tiltIn, ARM.tiltBand, true);
      const sweep = Math.max(0, Math.abs(rig.yaw.v) * distance * Math.cos(elevation) - ARM.flick);
      const inward = smooth(-0.03, 0.03, rig.arm.x - len);
      glide(rig.arm, len, lerp(ARM.out, ARM.in + ARM.sweepRate * sweep, inward), lerp(ARM.outAccel, ARM.inAccel + ARM.sweep * sweep, inward) / Math.max(distance, 0.5), dt);
      const up = smooth(-0.02, 0.02, tilt - rig.tilt.x);
      glide(rig.tilt, tilt, lerp(ARM.tiltDown, ARM.tiltUp, up), lerp(ARM.tiltDownAccel, ARM.tiltUpAccel, up), dt);
    }
    const e = elevation + rig.tilt.x;
    const reach = rig.arm.x * distance;
    const x = tx - Math.sin(yaw) * Math.cos(e) * reach;
    const z = tz - Math.cos(yaw) * Math.cos(e) * reach;
    let y = ty + Math.sin(e) * reach;
    // The ground (and boulders) below the lens: a floor that follows the
    // ground under the lens on a spring (so bumps do not jog it), and a
    // harder one close to the ground; never toward the sea surface.
    const ground = lensGround(x, z);
    const floorAt = ground > -Infinity ? ground + (afloat ? 0.6 : lensClearance(running)) : afloat ? 1.1 : 0.9;
    if (placing) settle(rig.floor, floorAt);
    const floor = spring(rig.floor, floorAt, RIG.floor, dt);
    // (A soft max: the lens settles onto the floor and lifts off it without
    // a kink in its path.)
    const at = rig.at;
    at.tx = tx; at.ty = ty; at.tz = tz; at.bx = x; at.by = y; at.bz = z;
    // (The near floor steps at a boulder's rim, and this is the boom's end,
    // not yet where the lens is: it lifts the lens at no more than LENS.climb.
    // Where the lens itself goes, moveLens keeps it above the ground.)
    const close = placing ? ground + 0.25 : Math.min(ground + 0.25, rig.lens.y + LENS.climb * dt);
    y = Math.max(softMax(y, floor, 0.25), close, 0.9);
    at.fy = y;
    // 5. The lens moves there as a body.
    moveLens(x, y, z, placing, tx, ty, tz, dt);
    rig.placed = true;
    camera.arm = rig.arm.x;
    camera.lift = rig.tilt.x;
    // 6. Look at the pivot, or (a ceremony) between it and the subject,
    // so both are in the frame (`look`, eased in and out on a spring).
    const dx = tx - camera.x;
    const dz = tz - camera.z;
    let azimuth = Math.atan2(dx, dz);
    let pitch = Math.atan2(ty - camera.y, hyp(dx, dz)) + LOOK_LIFT * (1 - 0.4 * rig.afloat);
    if (rig.slopeView) {
      // The grade where the cat is heading, over a stride long enough that
      // single stones do not count; none while it stands or swims.
      const moving = smooth(0.15, 0.6, hyp(rig.travel.x, rig.travel.z)) * (1 - rig.afloat);
      const hx = Math.sin(cat.heading), hz = Math.cos(cat.heading), R = SLOPE_VIEW.reach;
      const grade = (groundHeight(cat.x + hx * R, cat.z + hz * R) - groundHeight(cat.x, cat.z)) / R;
      const goal = placing ? 0 : clamp(Math.atan(grade) * SLOPE_VIEW.share, -SLOPE_VIEW.max, SLOPE_VIEW.max) * moving;
      if (placing) settle(rig.grade, 0);
      pitch += spring(rig.grade, goal, SLOPE_VIEW.rate, dt);
    }
    const share = spring(rig.look, look ? look.share : 0, 3, dt);
    if (look) {
      // The wide shot may choose a different line past an obstacle.
      // Ease its actual focal point, even when the look weight is already 1.
      if (!rig.lookAt || share < 0.001) rig.lookAt = { ...look };
      const k = 1 - Math.exp(-dt * 3.5);
      rig.lookAt.x += (look.x - rig.lookAt.x) * k;
      rig.lookAt.y += (look.y - rig.lookAt.y) * k;
      rig.lookAt.z += (look.z - rig.lookAt.z) * k;
    }
    if (share > 1e-4 && rig.lookAt) {
      const p = rig.lookAt;
      const lx = p.x - camera.x, lz = p.z - camera.z;
      azimuth += wrap(Math.atan2(lx, lz) - azimuth) * share;
      pitch += (Math.atan2(p.y - camera.y, hyp(lx, lz)) - pitch) * share;
    }
    camera.azimuth = azimuth - Math.PI / 4;
    camera.pitch = pitch;
    rig.wrote[0] = camera.yaw;
    rig.wrote[1] = camera.elevation;
    rig.wrote[2] = camera.distance;
    rig.wrote[3] = camera.targetY;
  }

  // The slope (BOOM): the least elevation (rad) at which a boom of
  // `distance` from the pivot along `yaw` clears the ground and rocks under
  // it, by a pad from BOOM.groundNear beside the cat to BOOM.ground at the
  // lens. Each sample's height is exact for a boom at `elevation` (the one
  // last aimed), which is near enough; the most of them moves as
  // continuously as the ground does. Pure.
  function lensClearance(running) {
    return rig.slopeView ? lerp(SLOPE_VIEW.ground, SLOPE_VIEW.runGround, running) : lerp(BOOM.ground, BOOM.runGround, running);
  }
  function slopeElevation(tx, ty, tz, yaw, elevation, distance, running = 0) {
    const bx = -Math.sin(yaw), bz = -Math.cos(yaw);
    const N = BOOM.samples;
    const run = distance * Math.cos(Math.min(elevation, BOOM.top));
    let need = -Math.PI / 2;
    for (let m = 1; m <= N; m++) {
      const s = m / N;
      // (The land and its rocks, not a landmark's made tiles: the boom
      // tilted up over the cottage's roof as if it were a hill. Those are
      // solids, which the arm answers.)
      const px = tx + bx * run * s, pz = tz + bz * run * s;
      const inland = shoreDistance(px, pz);
      if (inland <= -1) continue;
      // At a run (`running` 0…1), a rock counts only where it would hide
      // the cat (between it and the lens's last metre, a hand's clearance);
      // one the lens itself passes over is the floor's, for the moment it
      // takes: the boom lifted for every boulder and beach rock run past.
      let g = groundHeight(px, pz);
      if (inland < 0) g = Math.max(g, seabed(px, pz, inland));
      const rock = grid.rockHeight(px, pz);
      let clear = g + BOOM.groundNear + (lensClearance(running) - BOOM.groundNear) * s;
      if (rock > g) clear = Math.max(clear, running > 0.5 && s > 0.75 ? -Infinity : rock + lerp(BOOM.groundNear + (BOOM.ground - BOOM.groundNear) * s, BOOM.sight + (BOOM.sightFar - BOOM.sight) * s, running));
      const rise = (clear - ty) / (distance * s);
      const e = Math.asin(rise < -1 ? -1 : rise > 1 ? 1 : rise);
      if (e > need) need = e;
    }
    return Math.min(need, BOOM.top);
  }

  // The boom's clearance solve against solids and trunks (BOOM): into
  // `out`, the share of `distance` the arm may reach (len), how far to tilt
  // it up (tilt, rad), and how much of the boom sticks alone would leave
  // (stick, for the dwell). `sticks` (0…1) is how much the sticks count. The
  // ground is the slope's (slopeElevation), not this. Pure: reads the
  // world, moves nothing.
  function solveBoom(tx, ty, tz, yaw, elevation, distance, sticks, out, held = false, running = 0) {
    const bx = -Math.sin(yaw), bz = -Math.cos(yaw);
    const N = BOOM.samples;
    const run = distance * Math.cos(Math.min(elevation, BOOM.top));
    // The trunks and solids near it, gathered once.
    const margin = BOOM.trunk + BOOM.trunkBand + 0.3;
    const nt = grid.trunksNear(tx + (bx * run) / 2, tz + (bz * run) / 2, run / 2 + margin);
    let trunks = 0;
    const ll = run * run || 1;
    for (let i = 0; i < nt && trunks < 512; i++) {
      const t = grid.found[i];
      // (Only those within reach of the line under the fan.)
      const ox = t.x - tx, oz = t.z - tz;
      const f = Math.min(1, Math.max(0, (ox * bx + oz * bz) * run / ll));
      const qx = ox - bx * run * f, qz = oz - bz * run * f;
      const reach = t.r + margin;
      if (qx * qx + qz * qz > reach * reach) continue;
      fan.trunks[trunks] = t;
      fan.tops[trunks] = trunkTop(t);
      // (At a run every trunk is passed, as a stick is: it crosses the line
      // to the cat for a moment and is gone; the lens body slides by it.)
      fan.sticks[trunks++] = 2 * t.r < STICK || running > 0.5 ? 1 : 0;
    }
    solids.gatherBoom(tx, tz, tx + bx * run, tz + bz * run, margin);
    const tilts = BOOM.tilts;
    let best = Infinity;
    // (Following the cat on foot, the boom tilts at most BOOM.followTilt over
    // a wall or a trunk, and otherwise draws in: tilted further it swooped
    // up to look straight down on the cat at every corner of the cottage.
    // A held shot and the boat have the whole fan.)
    const most = held ? Infinity : running > 0.5 ? 0 : BOOM.followTilt;
    for (let j = 0; j < tilts.length; j++) {
      const e = Math.min(elevation + tilts[j], Math.max(elevation, BOOM.top));
      if (tilts[j] > most) {
        fan.len[j] = 1; fan.stick[j] = 1; fan.tilt[j] = e - elevation; fan.cost[j] = Infinity;
        continue;
      }
      const ch = Math.cos(e) * distance, sh = Math.sin(e) * distance;
      let slab = 1, stick = 1;
      for (let k = 1; k <= N; k++) {
        const s = k / N;
        const u = ch * s;
        const x = tx + bx * u, y = ty + sh * s, z = tz + bz * u;
        // Clearances as shares of the band (1: not limited at all): only the
        // line of sight (BOOM.sight); the lens body keeps off the rest.
        // (A pad of 0.4 m at the lens, as once, pulled the arm in all the
        // way for a wall alongside the cat, and in and out for every trunk
        // passed within half a metre of the lens.)
        const pad = BOOM.sight + (BOOM.sightFar - BOOM.sight) * s;
        const band = BOOM.band;
        solids.field(x, y, z, Math.max(pad, BOOM.trunk) + Math.max(band, BOOM.trunkBand), fan.field);
        let qSlab = (fan.field.slab - pad) / band;
        let qStick = (fan.field.stick - pad) / band;
        // (Written out: this loop runs a few thousand times a frame, and a
        // number returned from a call that is not inlined is an allocation.)
        for (let i = 0; i < trunks; i++) {
          const t = fan.trunks[i];
          const ox = x - t.x, oz = z - t.z;
          let d = Math.sqrt(ox * ox + oz * oz) - t.r;
          const above = y - fan.tops[i];
          if (above > 0) {
            const h = d > 0 ? d : 0;
            d = Math.sqrt(h * h + above * above);
          }
          // (A held shot, `held`: at the lens's end a trunk keeps the arm
          // BOOM.trunk off it, so a shot the cat sits or a ceremony holds is
          // not of bark. Following, the lens body slides by it instead: a
          // pad there drew the arm in and out for every tree it passed.)
          const q = k >= N - 1 && running <= 0.5 ? (d - Math.max(pad, held ? BOOM.trunk : BOOM.trunkFollow)) / Math.max(band, BOOM.trunkBand) : (d - pad) / band;
          if (fan.sticks[i] && (k < N - 1 || running > 0.5)) { if (q < qStick) qStick = q; }
          else if (q < qSlab) qSlab = q;
        }
        // A stick is passed, but not with the lens: near the lens's end it
        // keeps the arm off as a slab does.
        if (k >= N - 1 && running <= 0.5 && qStick < qSlab) qSlab = qStick;
        // At none left the boom stops just short of here; from a band clear
        // it is not limited at all; smoothly in between.
        const at = s * 0.9;
        let q = qSlab < 0 ? 0 : qSlab > 1 ? 1 : qSlab;
        const a = at + (1 - at) * q * q * (3 - 2 * q);
        if (a < slab) slab = a;
        q = qStick < 0 ? 0 : qStick > 1 ? 1 : qStick;
        const b = at + (1 - at) * q * q * (3 - 2 * q);
        if (b < stick) stick = b;
      }
      const len = Math.min(slab, 1 + (stick - 1) * sticks);
      fan.len[j] = len;
      fan.stick[j] = stick;
      fan.tilt[j] = e - elevation;
      fan.cost[j] = BOOM.length * (1 - len) + BOOM.tilt * (e - elevation);
        if (fan.cost[j] < best) best = fan.cost[j];
    }
    // The tilt is the soft-min blend; the length is the fan's own at that
    // tilt (between its two nearest booms), so the two always agree.
    let w = 0, tilt = 0;
    for (let j = 0; j < tilts.length; j++) {
      // (Zero for a boom `softness` worse than the best: the plain boom,
      // when clear, is exactly the plain boom.)
      const q = Math.max(0, 1 - (fan.cost[j] - best) / BOOM.softness);
      const k = q * q;
      w += k;
      tilt += k * fan.tilt[j];
    }
    tilt /= w;
    let len = fan.len[0], stick = fan.stick[0];
    for (let j = 1; j < tilts.length; j++) {
      if (fan.tilt[j] <= fan.tilt[j - 1] + 1e-9 || tilt < fan.tilt[j - 1]) continue;
      const f = Math.min(1, (tilt - fan.tilt[j - 1]) / (fan.tilt[j] - fan.tilt[j - 1]));
      len = lerp(fan.len[j - 1], fan.len[j], f);
      stick = lerp(fan.stick[j - 1], fan.stick[j], f);
    }
    out.len = Math.max(len, Math.min(1, BOOM.min / Math.max(distance, 1e-3)));
    out.tilt = tilt;
    out.stick = stick;
    return out;
  }

  // Stage 5: the lens body goes out from the pivot to the boom's point
  // (x, y, z) in steps no solid can slip between, sliding along whatever it
  // meets, and is eased off anything within its pad. What that did to the
  // boom's point (the offset) reaches the lens through a spring of bounded
  // acceleration, so bark or a rib met at a run bends the lens's path
  // without a jolt, while the boom itself (the player's swing) reaches it
  // undelayed. Last, whatever the spring has not yet caught up is slid out
  // from the body: the lens never ends a frame inside. A cut takes the
  // offset at once.
  function moveLens(x, y, z, placing, tx, ty, tz, dt) {
    const B = rig.body;
    // (Out from the pivot along the boom each frame, not on from where it
    // was: from where it was, it could be left snagged in a pocket of the
    // wreck's timbers metres behind the cat, and then let go in one frame.)
    B.x = tx; B.y = ty; B.z = tz;
    march(B, x, y, z, LENS.hard, true);
    keepOff(B, LENS.pad, LENS.band);
    const ox = B.x - x, oy = B.y - y, oz = B.z - z;
    if (placing) {
      settle(rig.ox, ox);
      settle(rig.oy, oy);
      settle(rig.oz, oz);
    } else {
      glide(rig.ox, ox, LENS.rate, LENS.accel, dt);
      glide(rig.oy, oy, LENS.rate, LENS.accel, dt);
      glide(rig.oz, oz, LENS.rate, LENS.accel, dt);
    }
    // (From the body, which is clear and on the boom's side of everything,
    // out to where the springs put the lens, in steps, sliding: so the
    // lens can lag into a pad but never through a wall.)
    const L = rig.lens;
    let ex = x + rig.ox.x, ey = y + rig.oy.x, ez = z + rig.oz.x;
    // Never under the ground (sliding under a limb could press it down).
    const ground = lensGround(ex, ez);
    if (ey < ground + 0.2) ey = ground + 0.2;
    L.x = B.x; L.y = B.y; L.z = B.z;
    march(L, ex, ey, ez, LENS.last);
    // Squeezed where there is no room (a crown's skirt down to the ground):
    // back along the line to the pivot only as far as it takes; with no
    // room anywhere on it, the least buried point no nearer than LENS.near
    // (once it went all the way to the pivot: the view from inside the
    // cat's head, flicking out and back frame to frame).
    const sx = L.x, sy = L.y, sz = L.z;
    let bf = 1;
    if (lensField(L.x, L.y, L.z) < LENS.hard * 0.5 || L.y < lensGround(L.x, L.z) + 0.1) {
      const len = Math.sqrt((sx - tx) ** 2 + (sy - ty) ** 2 + (sz - tz) ** 2);
      const low = Math.min(1, LENS.near / Math.max(len, 1e-6));
      let best = -Infinity;
      for (let k = 0; k <= 16; k++) {
        const f = 1 - k / 16;
        const x = tx + (sx - tx) * f, y = ty + (sy - ty) * f, z = tz + (sz - tz) * f;
        const room = Math.min(lensField(x, y, z) - LENS.hard * 0.5, (y - lensGround(x, z) - 0.1) * 4);
        if (room >= 0) { bf = f; best = Infinity; break; }
        if (room > best && f >= low) { best = room; bf = f; }
      }
    }
    // (Let out slowly: drawn in and let out at once, the squeeze flickered
    // in and out every few frames under a crown on a slope, the lens
    // jumping 2 m each way. Drawn in at once for a wall, a trunk or the
    // ground, never into one; for leaves only, quickly but smoothly.)
    let soft = false;
    if (bf < rig.squeeze.x && crownRt.on) {
      crownRt.on = false;
      soft = lensField(sx, sy, sz) >= LENS.hard * 0.5 && sy >= lensGround(sx, sz) + 0.1;
      crownRt.on = true;
    }
    if (placing || (bf < rig.squeeze.x && !soft)) settle(rig.squeeze, bf);
    else spring(rig.squeeze, bf, bf < rig.squeeze.x ? LENS.squeezeIn : LENS.squeezeOut, dt);
    const sq = Math.min(1, rig.squeeze.x);
    if (sq < 0.999) {
      L.x = tx + (sx - tx) * sq;
      L.y = ty + (sy - ty) * sq;
      L.z = tz + (sz - tz) * sq;
      const g = lensGround(L.x, L.z);
      if (L.y < g + 0.1) L.y = g + 0.1;
    }
    camera.x = L.x;
    camera.y = L.y;
    camera.z = L.z;
  }

  // Move `p` to (x, y, z) in steps no slab can slip between (longer where
  // none is near), sliding along any it meets. A stick on the way is passed
  // (as the boom passes it); the end is pushed off sticks and slabs alike.
  // Out from the pivot (`near`), the body is only as wide as its distance
  // from where it started allows (up to LENS.hard): a cat in a gap narrower
  // than the lens, between the cottage's wall and its tank, still has a
  // clear line out to the boom. And a march that stops getting nearer (in a
  // pocket, where each step into the wall is pushed back out and only the
  // slide up the pocket was left: the lens climbed over the cat's head)
  // stops where it is.
  function march(p, x, y, z, last = LENS.hard, near = false) {
    const sx = p.x, sy = p.y, sz = p.z;
    let best = Infinity, stalled = 0;
    for (let i = 0; i < 60; i++) {
      const dx = x - p.x, dy = y - p.y, dz = z - p.z;
      const left = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (left < 1e-6) break;
      if (left < best - 0.01) {
        best = left;
        stalled = 0;
      } else if (++stalled >= 3) break;
      const out = near ? Math.sqrt((p.x - sx) ** 2 + (p.y - sy) ** 2 + (p.z - sz) ** 2) : Infinity;
      const hard = Math.min(LENS.hard, 0.02 + 0.5 * out);
      const d = lensField(p.x, p.y, p.z, true);
      const step = Math.min(left, Math.max(LENS.step, d - hard));
      p.x += (dx / left) * step;
      p.y += (dy / left) * step;
      p.z += (dz / left) * step;
      keepOff(p, hard, 0, true);
      if (step === left) break;
    }
    keepOff(p, last, 0);
  }

  // Push `p` out along the field's gradient: to at least `pad` (band 0,
  // repeated to settle in a corner), or once onto a soft max over `band`.
  function keepOff(p, pad, band, slabs = false) {
    for (let k = 0; k < (band > 0 ? 1 : 3); k++) {
      const d = lensField(p.x, p.y, p.z, slabs);
      if (d >= pad + band) return;
      const want = band > 0 ? softMax(d, pad, band) : pad;
      const e = 0.01;
      const gx = lensField(p.x + e, p.y, p.z, slabs) - lensField(p.x - e, p.y, p.z, slabs);
      const gy = lensField(p.x, p.y + e, p.z, slabs) - lensField(p.x, p.y - e, p.z, slabs);
      const gz = lensField(p.x, p.y, p.z + e, slabs) - lensField(p.x, p.y, p.z - e, slabs);
      const g = Math.sqrt(gx * gx + gy * gy + gz * gz);
      const push = want - d;
      // A true distance has a gradient of length 1. Far longer, the field
      // steps here (a crown's cells, each its own height): its way out is
      // straight up or down, never across the step.
      if (g > 3 * e) {
        p.y += (gy < 0 ? -1 : 1) * push;
        continue;
      }
      if (!(g > 1e-9)) return;
      p.x += (gx / g) * push;
      p.y += (gy / g) * push;
      p.z += (gz / g) * push;
    }
  }

  // The lens's distance to the nearest solid or trunk (a trunk's stem up
  // to trunkTop, rounded over its top).
  // (A smooth minimum over them all, so the push off two near alike, two
  // ribs or a trunk and a wall, turns smoothly from one to the other.)
  function lensField(x, y, z, slabs = false) {
    let best = solids.smoothDistance(x, y, z, 1, LENS.blend, slabs);
    const n = grid.trunksNear(x, z, 1);
    for (let i = 0; i < n; i++) {
      const t = grid.found[i];
      if (slabs && 2 * t.r < STICK) continue;
      let d = hyp(x - t.x, z - t.z) - t.r;
      const top = trunkTop(t);
      if (y > top) d = hyp(Math.max(d, 0), y - top);
      best = smoothMin(best, d, LENS.blend);
    }
    // A crown is soft: the boom slides round or over it as round a trunk,
    // but a twig (slabs: the march's own thin-solid pass) never stops it.
    if (crownRt.on && !slabs) {
      const c = crownDistance(x, y, z);
      if (c < Infinity) best = Number.isFinite(best) ? smoothMin(best, c, LENS.blend) : c;
    }
    return best;
  }

  // What the lens must stay above at (x, z): the land and its rocks
  // ashore; at sea nothing (−∞), never the sea surface. Not the boat's deck:
  // the hull is a solid like any other to the boom, which tilts up over it.
  function lensGround(x, z) {
    const inland = shoreDistance(x, z);
    return inland > -1 ? base(x, z, inland) : -Infinity;
  }

  // The ceremony framing search (see the API's frameShot). Pure: reads
  // the world, moves nothing.
  function frameShot(subject, yaw0, el0, dist0, canopies, fov) {
    const tx = cat.x, tz = cat.z, ty = cat.y + PIVOT;
    const shot = { len: 1, tilt: 0, stick: 1 };
    const near = canopies.filter((c) => Math.abs(c.x - tx) < dist0 + 30 + c.r && Math.abs(c.z - tz) < dist0 + 30 + c.r);
    const sy0 = subject.y0, sy1 = subject.y1;
    const points = [
      { x: subject.x, y: sy0 + Math.min(0.4, (sy1 - sy0) * 0.2), z: subject.z },
      { x: subject.x, y: (sy0 + sy1) / 2, z: subject.z },
      { x: subject.x, y: sy1, z: subject.z },
    ];
    // How many crowns a segment passes through (each counted once).
    const crowns = (ax, ay, az, bx, by, bz) => {
      let n = 0;
      const ex = bx - ax, ey = by - ay, ez = bz - az;
      const ll = ex * ex + ey * ey + ez * ez || 1;
      for (const c of near) {
        const t = clamp(((c.x - ax) * ex + (c.y - ay) * ey + (c.z - az) * ez) / ll, 0, 1);
        const qx = ax + ex * t - c.x, qy = ay + ey * t - c.y, qz = az + ez * t - c.z;
        if (qx * qx + qy * qy + qz * qz < c.r * c.r * 0.8) n++;
      }
      return n;
    };
    // How much of a sight line the land, the landmarks and the trunks hide.
    const blocked = (ax, ay, az, bx, by, bz) => {
      let cost = 0;
      for (let i = 1; i < 12; i++) {
        const t = i / 12;
        const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
        if (ay + (by - ay) * t < lensGround(x, z) + 0.05) { cost += 2; break; }
      }
      // (The subject's own solids may end the line, within its radius.)
      const f = solids.trace(ax, ay, az, bx, by, bz, 0.05);
      if (f < 0.999 && hyp(ax + (bx - ax) * f - subject.x, az + (bz - az) * f - subject.z) > (subject.r ?? 1)) cost += 2;
      const n = grid.trunksNear((ax + bx) / 2, (az + bz) / 2, hyp(bx - ax, bz - az) / 2 + 1);
      for (let i = 0; i < n; i++) {
        const tr = grid.found[i];
        const ex = bx - ax, ez = bz - az;
        const ll = ex * ex + ez * ez || 1;
        const t = clamp(((tr.x - ax) * ex + (tr.z - az) * ez) / ll, 0.02, 0.98);
        const qx = ax + ex * t - tr.x, qz = az + ez * t - tr.z;
        if (qx * qx + qz * qz < tr.r * tr.r * 1.2 && ay + (by - ay) * t < trunkTop(tr)) { cost += 1.5; break; }
      }
      return cost + Math.min(3, crowns(ax, ay, az, bx, by, bz)) * 0.6;
    };
    let best = null;
    for (const dy of [0, 0.3, -0.3, 0.6, -0.6, 0.95, -0.95, 1.4, -1.4])
      for (const de of [0, 0.12, 0.26, -0.06])
        for (const kd of [1, 0.75, 1.3, 0.55]) {
          // All remaining penalties are non-negative. Skip the collision
          // traces entirely when this shot already loses on composition.
          let score = Math.abs(dy) * 0.8 + Math.abs(de) * 1.5 + Math.abs(Math.log(kd)) * 0.8;
          if (best && score >= best.score) continue;
          const yaw = yaw0 + dy;
          const elevation = clamp(el0 + de, 0.04, 1.1);
          const distance = clamp(dist0 * kd, 2.5, FREE.max);
          // (The boom as the rig would solve it, sticks counted: a held shot.)
          const lifted = Math.max(elevation, slopeElevation(tx, ty, tz, yaw, elevation, distance));
          solveBoom(tx, ty, tz, yaw, lifted, distance, 1, shot, true);
          shot.tilt += lifted - elevation;
          const e = elevation + shot.tilt, reach = shot.len * distance;
          const lx = tx - Math.sin(yaw) * Math.cos(e) * reach;
          const lz = tz - Math.cos(yaw) * Math.cos(e) * reach;
          const ground = lensGround(lx, lz);
          const ly = Math.max(ty + Math.sin(e) * reach, ground + 0.45, 0.9);
          score += (1 - shot.len) * 4 + shot.tilt * 1.5;
          if (best && score >= best.score) continue;
          // The lens in a crown, beside a trunk, in a solid.
          for (const c of near) {
            const d = hyp(hyp(lx - c.x, lz - c.z), ly - c.y);
            if (d < c.r) score += 2 + (1 - d / c.r) * 2;
          }
          const n = grid.trunksNear(lx, lz, 1);
          for (let i = 0; i < n; i++) if (hyp(lx - grid.found[i].x, lz - grid.found[i].z) < grid.found[i].r + 0.5 && ly < trunkTop(grid.found[i])) score += 2;
          if (solids.distance(lx, ly, lz, 1) < 0.5) score += 3;
          if (best && score >= best.score) continue;
          // The subject seen past everything (its top counts most).
          for (let i = 0; i < points.length; i++) score += blocked(lx, ly, lz, points[i].x, points[i].y, points[i].z) * (i === 2 ? 1.2 : 0.8);
          // The cat seen too (plants on that line fold away; not trunks or rock).
          score += (blocked(lx, ly, lz, tx, ty, tz) - Math.min(3, crowns(lx, ly, lz, tx, ty, tz)) * 0.6) * 1.5;
          // Cat and top both in the frame: the angle between them, from the lens.
          const top = points[2];
          const toCat = Math.atan2(ty - 0.15 - ly, hyp(tx - lx, tz - lz));
          const toTop = Math.atan2(top.y - ly, hyp(top.x - lx, top.z - lz));
          const span = Math.abs(toTop - toCat);
          if (span > fov * 0.8) score += (span - fov * 0.8) * 6;
          const across = Math.abs(wrap(Math.atan2(top.x - lx, top.z - lz) - Math.atan2(tx - lx, tz - lz)));
          if (across > fov * 0.6) score += (across - fov * 0.6) * 6;
          if (!best || score < best.score) best = { yaw, elevation, distance, score, lens: { x: lx, y: ly, z: lz } };
        }
    // Turn the view to the middle of the cat and the subject's top (by
    // angle), so both sit in the frame.
    // (The bisector of the directions from the lens to the cat and to the
    // subject's top: a midpoint in space put a near cat out of the bottom
    // of the frame, and aiming two-thirds up left the lighthouse's lantern
    // above it; the search keeps their span inside the frame.)
    const L = best.lens;
    const fx = subject.x, fy = sy1, fz = subject.z;
    const dc = hyp(hyp(tx - L.x, tz - L.z), ty - 0.1 - L.y) || 1;
    const ds = hyp(hyp(fx - L.x, fz - L.z), fy - L.y) || 1;
    const ux = (tx - L.x) / dc + (fx - L.x) / ds, uy = (ty - 0.1 - L.y) / dc + (fy - L.y) / ds, uz = (tz - L.z) / dc + (fz - L.z) / ds;
    const u = hyp(hyp(ux, uz), uy) || 1;
    best.look = { x: L.x + (ux / u) * 20, y: L.y + (uy / u) * 20, z: L.z + (uz / u) * 20 };
    return best;
  }

  // How high a trunk stands as a solid: the stem carries on up into the
  // crown, to about 80% of the tree's height (from its girth; see
  // obstaclesFor in forest.js); above it, only leaves and twigs, which
  // fold out of the view (forest.js FOLD_GLSL). Cached on the trunk.
  function trunkTop(t) {
    if (t.top === undefined) t.top = groundHeight(t.x, t.z) + 0.8 * Math.max(1.5, (t.r - 0.02) / 0.034);
    return t.top;
  }
}

// solid: the ground and every boulder and landmark top on it, for things
// that must stay above them (fireflies.js); no walker needed.
export function surfaceOf(obstacles, world = ISLAND_WORLD) {
  const grid = spatialGrid({ trunks: [], domes: obstacles.domes ?? [] });
  const ground = world.ground;
  return (x, z) => Math.max(ground(x, z), grid.domeHeight(x, z));
}

// The surface of one height tile (a boulder's dome, a landmark's tile) at
// (x, z), bilinear within its cells; −∞ off it. The one implementation:
// animal-forms.js and everything standing on rocks use it too.
export function tileHeight(d, x, z) {
  const u = (x - d.x0) / d.cell;
  const v = (z - d.z0) / d.cell;
  const i = Math.floor(u);
  const j = Math.floor(v);
  if (i < 0 || j < 0 || i >= d.nx - 1 || j >= d.nz - 1) return -Infinity;
  const h = d.heights;
  const k = j * d.nx + i;
  const h00 = h[k], h10 = h[k + 1], h01 = h[k + d.nx], h11 = h[k + d.nx + 1];
  const fu = u - i;
  const fv = v - j;
  if (h00 > -Infinity && h10 > -Infinity && h01 > -Infinity && h11 > -Infinity)
    return (h00 * (1 - fu) + h10 * fu) * (1 - fv) + (h01 * (1 - fu) + h11 * fu) * fv;
  return Math.max(h00, h10, h01, h11);
}

// Whether (x, z) is in a cell of tile d whose four corners all have
// heights (tileHeight is bilinear there; elsewhere it is flat-topped).
function fullCell(d, x, z) {
  const i = Math.floor((x - d.x0) / d.cell);
  const j = Math.floor((z - d.z0) / d.cell);
  const h = d.heights;
  const k = j * d.nx + i;
  return h[k] > -Infinity && h[k + 1] > -Infinity && h[k + d.nx] > -Infinity && h[k + d.nx + 1] > -Infinity;
}

// Bridges the crevices between touching rocks that are narrower than a cat
// (a morphological closing of their joint surface, radius CREVICE): each
// group of overlapping tiles gets one more tile holding only the bridges.
// Without it a cat that dropped into such a slot could neither walk nor
// jump out. Returns the tiles with the bridges added.
const CREVICE = 0.3;
export function bridgeCrevices(domes, cell = 0.1) {
  const groups = [];
  const seen = new Set();
  const overlaps = (a, b) => Math.abs(a.x - b.x) < a.r + b.r && Math.abs(a.z - b.z) < a.r + b.r;
  for (const d of domes) {
    if (seen.has(d)) continue;
    const group = [d];
    seen.add(d);
    for (let i = 0; i < group.length; i++)
      for (const e of domes) if (!seen.has(e) && overlaps(group[i], e)) { seen.add(e); group.push(e); }
    if (group.length > 1) groups.push(group);
  }
  const out = [...domes];
  const k = Math.ceil(CREVICE / cell);
  for (const group of groups) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const d of group) { x0 = Math.min(x0, d.x - d.r); x1 = Math.max(x1, d.x + d.r); z0 = Math.min(z0, d.z - d.r); z1 = Math.max(z1, d.z + d.r); }
    const nx = Math.ceil((x1 - x0) / cell) + 1, nz = Math.ceil((z1 - z0) / cell) + 1;
    if (nx * nz > 4e6) continue;
    const h = new Float32Array(nx * nz);
    for (let j = 0; j < nz; j++)
      for (let i = 0; i < nx; i++) {
        const x = x0 + i * cell, z = z0 + j * cell;
        let y = groundHeight(x, z);
        for (const d of group) if (Math.abs(x - d.x) <= d.r && Math.abs(z - d.z) <= d.r) y = Math.max(y, tileHeight(d, x, z));
        h[j * nx + i] = y;
      }
    // Closing: dilate (max) then erode (min) over a square of ±k cells,
    // separably.
    const pass = (src, op, alongX) => {
      const dst = new Float32Array(src.length);
      for (let j = 0; j < nz; j++)
        for (let i = 0; i < nx; i++) {
          let v = src[j * nx + i];
          for (let s = -k; s <= k; s++) {
            const ii = alongX ? i + s : i, jj = alongX ? j : j + s;
            if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) continue;
            v = op(v, src[jj * nx + ii]);
          }
          dst[j * nx + i] = v;
        }
      return dst;
    };
    const closed = pass(pass(pass(pass(h, Math.max, true), Math.max, false), Math.min, true), Math.min, false);
    const fill = new Float32Array(nx * nz);
    let any = false;
    for (let i = 0; i < fill.length; i++) {
      // Only real crevices: filled well above what is there, between rock.
      fill[i] = closed[i] > h[i] + 0.12 ? closed[i] : -Infinity;
      if (fill[i] > -Infinity) any = true;
    }
    if (!any) continue;
    out.push({ x0, z0, cell, nx, nz, heights: fill, x: (x0 + x1) / 2, z: (z0 + z1) / 2, r: Math.max(x1 - x0, z1 - z0) / 2, bridge: true });
  }
  return out;
}

// Trunks and boulder domes bucketed in 4 m cells.
function spatialGrid({ trunks, domes }) {
  const cell = 4;
  const cells = new Map();
  const add = (kind, o, r) => {
    for (let i = Math.floor((o.x - r) / cell); i <= Math.floor((o.x + r) / cell); i++)
      for (let j = Math.floor((o.z - r) / cell); j <= Math.floor((o.z + r) / cell); j++) {
        const key = i * 4096 + j;
        if (!cells.has(key)) cells.set(key, { trunks: [], domes: [] });
        cells.get(key)[kind].push(o);
      }
  };
  for (const t of trunks) add("trunks", t, t.r + 0.3);
  // Each rock's own top, for how far up it is to hop.
  const tops = new Map(domes.map((d) => [d, d.heights.reduce((m, h) => Math.max(m, h), -Infinity)]));
  for (const d of domes) add("domes", d, d.r + 0.1);
  let found = null;
  const hit = { x: 0, z: 0, top: 0, gradient: false, tile: null };
  // trunksNear: its results, and a stamp per query so each trunk is listed once.
  const foundTrunks = [];
  const marks = new Map();
  let stamp = 0;
  // (The last cell asked for is kept: most lookups in a frame fall in the
  // cat's own.)
  let lastKey = NaN, lastCell;
  const at = (x, z) => {
    const key = Math.floor(x / cell) * 4096 + Math.floor(z / cell);
    if (key !== lastKey) {
      lastKey = key;
      lastCell = cells.get(key);
    }
    return lastCell;
  };
  return {
    // Trunks within `radius` of (x, z) (whole cells; may include a few
    // more), into `found`, each once; returns how many. No allocation.
    found: foundTrunks,
    trunksNear(x, z, radius) {
      stamp++;
      let n = 0;
      for (let i = Math.floor((x - radius) / cell); i <= Math.floor((x + radius) / cell); i++)
        for (let j = Math.floor((z - radius) / cell); j <= Math.floor((z + radius) / cell); j++) {
          const c = cells.get(i * 4096 + j);
          if (c) for (const t of c.trunks) if (marks.get(t) !== stamp) { marks.set(t, stamp); foundTrunks[n++] = t; }
        }
      return n;
    },
    // Whether a body of `radius` at (x, z) is clear of every trunk; when it
    // is not, `trunk` is the one in the way.
    trunk: null,
    clearOfTrunks(x, z, radius) {
      const c = at(x, z);
      if (!c) return true;
      for (const t of c.trunks)
        if (hyp(x - t.x, z - t.z) < t.r + radius) {
          this.trunk = t;
          return false;
        }
      return true;
    },
    // The highest rock here, not counting the made tiles (`gradient`: a
    // wall, a roof, a hull, a log), for the slope the camera answers.
    rockHeight(x, z) {
      const c = at(x, z);
      let best = -Infinity;
      if (!c) return best;
      for (const d of c.domes) {
        if (d.gradient) continue;
        const y = tileHeight(d, x, z);
        if (y > best) best = y;
      }
      return best;
    },
    // The highest rock surface here (bilinear within each rock's tile).
    domeHeight(x, z) {
      const c = at(x, z);
      let best = -Infinity;
      found = null;
      if (!c) return best;
      for (const d of c.domes) {
        const y = tileHeight(d, x, z);
        if (y > best) {
          best = y;
          found = d;
        }
      }
      return best;
    },
    // The highest rock surface here, as domeHeight; and the tile it is
    // (`on`, or null), and whether (x, z) is in one of its outer cells,
    // which have no bilinear top (`edge`: tileHeight takes their highest
    // corner, so the surface steps at each).
    on: null,
    edge: false,
    domeSupport(x, z) {
      const y = this.domeHeight(x, z);
      this.on = found;
      this.edge = found !== null && !fullCell(found, x, z);
      return y;
    },
    // The rock whose surface that is: { x, z (its centre), top, gradient,
    // and the tile itself } (one object, reused).
    domeAt(x, z) {
      if (this.domeHeight(x, z) === -Infinity) return null;
      hit.x = found.x;
      hit.z = found.z;
      hit.top = tops.get(found);
      hit.gradient = Boolean(found.gradient);
      hit.tile = found;
      return hit;
    },
  };
}

// How a paw print and a footstep sound: 0 rock, 1 wet sand, 2 dry sand,
// 3 dune scrub, 4 forest floor, 5 water.
// (The island's; a scene's walker answers with its world's `kind`.)
export function surfaceKind(x, z, onRock, inWater = false) {
  return ISLAND_WORLD.kind(x, z, onRock, inWater);
}

const NO_WATER = { level: -Infinity, flowX: 0, flowZ: 0, breaking: 0 };

// A critically damped spring, s = { x, v }, toward `target` at angular
// frequency `omega` (rad/s): exact for any dt, so it moves the same at 30
// and 120 fps; no overshoot, no allocation. Returns the new x.
export function spring(s, target, omega, dt) {
  if (!(dt > 0)) return s.x;
  const y = s.x - target;
  const c = s.v + omega * y;
  const e = Math.exp(-omega * dt);
  s.x = target + (y + c * dt) * e;
  s.v = (s.v - omega * c * dt) * e;
  return s.x;
}
// A critically damped spring (as `spring`) whose acceleration is bounded by
// `limit`: a goal that moves fast is followed without a jolt. Integrated in
// fixed 1/240 s steps, so it moves the same at 30, 60 and 120 fps.
// (Never past the target: where the bound would let it overshoot, the
// speed toward the target is held to what the bound can stop in the
// distance left, so a held arm or tilt arrives once and does not swing back.)
export function glide(s, target, omega, limit, dt) {
  if (!(dt > 0)) return s.x;
  const n = Math.ceil(dt * 240 - 1e-6);
  const h = dt / n;
  for (let i = 0; i < n; i++) {
    const a = clamp(omega * omega * (target - s.x) - 2 * omega * s.v, -limit, limit);
    s.v += a * h;
    const gap = target - s.x;
    const stop = Math.sqrt(2 * limit * Math.abs(gap));
    if (gap > 0 ? s.v > stop : gap < 0 ? s.v < -stop : false) s.v = gap > 0 ? stop : -stop;
    s.x += s.v * h;
  }
  return s.x;
}
// max(a, b), rounded over a band `k` wide so a path that meets the larger
// one turns smoothly onto it (never below the max, at most k/4 above).
function softMax(a, b, k) {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + h * h * k * 0.25;
}
function settle(s, x) {
  s.x = x;
  s.v = 0;
}
// What a held quantity is to follow (ARM): `want` further in (`up`: higher,
// else lower) by more than `inBand` is taken at once; further out by more
// than `outBand` only once it has stayed so for ARM.hold seconds, and then
// followed out as far as it goes until something asks in again. h = { goal,
// clear (s it has been out), free (let go) }. Returns the goal.
function holdGoal(h, want, dt, inBand, outBand, up) {
  const inward = up ? want - h.goal : h.goal - want;
  if (inward > inBand || (inward > 0 && !h.free)) {
    h.goal = want;
    h.clear = 0;
    h.free = false;
  } else if (h.free) {
    if (inward < 0) h.goal = want;
  } else if (-inward > outBand) {
    h.clear += dt;
    if (h.clear >= ARM.hold) {
      h.free = true;
      h.goal = want;
    }
  } else h.clear = 0;
  return h.goal;
}

// Math.hypot allocates on every call; the walker calls this hundreds of
// times a frame.
function hyp(a, b) {
  return Math.sqrt(a * a + b * b);
}
function lerp(a, b, t) {
  return a + (b - a) * t;
}
function clamp(v, a, b) {
  return Math.min(b, Math.max(a, v));
}
function wrap(a) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}
function smooth(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
