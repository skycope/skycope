import { capsule, setCapsule } from "./blockers.js";
import { shoreDistance, groundHeight, ISLAND } from "./terrain.js";
import { createBoatDynamics, findMooring, BOAT } from "./boat-dynamics.js";
import { seabedDepth, shoreAlong } from "./sea-surface.js";
import { deckHeight, STATION, HULL, sheer, halfBreadth } from "./boat-forms.js";
import { createLaunch, touchesUpturned, bareSand } from "./boat-launch.js";
import { boatLogs, LOG_R } from "./place-shore.js";
import { timberHeight } from "./place-kit.js";

// The boat's life, without any drawing (boat.js draws it): asleep on its
// logs until the `boat` gift wakes; then ready, still on its logs, until
// the cat pushes at it or hops onto it; the launch (it rocks, rolls over off
// its logs and scrapes down the sand into the water, boat-launch.js); then
// afloat, waiting on its painter (made fast to a post in the cove, or to an
// anchor where it was left) for the cat. The cat boards by swimming or wading up to it and pushing
// at it, or jumping beside it; aboard, the walker's input steers it (the
// wisp tows it, boat-dynamics.js), the cat stands at the bow with its front
// paws on the breasthook or sits on the bow sheets once it has stopped.
// It leaves by jumping (space; not where it is too far to swim back) or
// hops out over the bow when the bow runs up on sand. Left near the shore
// the boat waits where it is; left adrift, it finds its way to the nearest
// beach and waits there.
//
// States: asleep → ready → launching → waiting ⇄ boarding → aboard →
// waiting|adrift.
//
// The walker (walker.js) calls `update(dt, input, cat)` every frame and
// hands the cat over while it returns true; `deck(x, z)` is walkable.

export const RIDE = {
  // Seconds: the launch (about; it ends when the water takes it), the hop
  // aboard, how long the bow must sit on the sand before the cat hops out.
  launch: 8,
  hop: 0.55,
  beach: 0.7,
  // How fast the cat walks along the boards to its station (m/s).
  walk: 1.1,
  // How close the cat must be to the hull to board (m).
  reach: 0.45,
  // Farther out than this the cat will not jump overboard (it could not
  // swim back): SWIM_LIMIT less a margin.
  jumpLimit: 20,
  // Left farther out than this, the boat makes for the beach.
  adrift: 12,
  // The painter: metres of line from the stem head, and how far shoreward
  // of the stem the cove's post stands.
  painter: 1.7,
  post: 1.35,
};

const H = HULL.half;

// landmark: the boat's place ({ x, z, facing }, places.js layout); bed:
// walker.bed; sea; solids: walker.solids; magic: the shared record.
// Where the boat was left, per seed (beside the quest's `skycope.gifts.<seed>`).
export const BOAT_KEY = "skycope.boat.";

// seed + storage (localStorage by default): remember where it was left
// across reloads; without a seed nothing is stored.
export function createBoatRide({ landmark, sea, bed, solids = null, magic = null, swimLimit = 24, seed = null, storage = defaultStorage() }) {
  const dyn = createBoatDynamics({ sea, bed, solids });
  const s = dyn.state;
  // The cove: clear of boulders and solids, reached from the logs by a clear
  // glide (findMooring), with fallbacks that relax the margins.
  const cove = findMooring(landmark.x, landmark.z, bed, { solids, from: landmark })
    ?? findMooring(landmark.x, landmark.z, bed, { solids, from: landmark, margin: 1.2 })
    ?? findMooring(landmark.x, landmark.z, bed)
    ?? { x: landmark.x, z: landmark.z, heading: landmark.facing };
  const moor = { x: cove.x, z: cove.z, heading: cove.heading };
  // The cove's mooring post: ahead of the bow (the bow faces the beach).
  const post = { x: cove.x + Math.sin(cove.heading) * (H + RIDE.post), z: cove.z + Math.cos(cove.heading) * (H + RIDE.post) };
  post.bed = bed(post.x, post.z);
  // What the painter is made fast to: { x, z, y (the ring or the seabed),
  // length, post }, or null while the cat has the boat.
  let tether = null;
  const coveTether = () => ({ x: post.x, z: post.z, y: 0.45, length: RIDE.painter, post: true });
  // Left elsewhere: an anchor a little ahead of the bow, on the bottom.
  const anchorTether = (x, z, heading) => {
    const ax = x + Math.sin(heading) * (H + 1.6), az = z + Math.cos(heading) * (H + 1.6);
    if (Math.hypot(x - cove.x, z - cove.z) < 0.6) return coveTether();
    return { x: ax, z: az, y: bed(ax, az), length: 2.1, post: false };
  };
  // The launch slides on the bare sand and seabed and over the two logs it
  // lay on (place-shore.js), not through them; not on its own upturned
  // hull's walk tile (the glide from them is clear of boulders,
  // findMooring).
  const logs = boatLogs(landmark).map((pts) => timberHeight(pts, LOG_R));
  const sand = bareSand;
  const overLogs = (x, z) => Math.max(logs[0](x, z), logs[1](x, z));
  const launcher = createLaunch({ landmark, to: cove, bed: sand, logs: overLogs, water: (x, z) => (sea?.drawn ? sea.drawn(x, z) : sea ? sea.at(x, z, bed(x, z)).level : -Infinity) });
  const pose = { x: landmark.x, y: 0, z: landmark.z, heading: landmark.facing, pitch: 0, roll: Math.PI, vx: 0, vz: 0, phase: "rock", floating: false };
  const events = [];
  const ride = {
    state: "asleep",
    // Seconds into the current state.
    t: 0,
    // 0…1 through the launch, and the hull's pose along it (boat.js
    // draws it there).
    launch: 0,
    pose,
    // The cat's hop aboard / ashore: from (x, y, z) to the station.
    hop: { x: 0, y: 0, z: 0, heading: 0 },
    // While the cat is aboard: which way it wants to go (world), how hard.
    want: [0, 0],
    throttle: 0,
    hurry: false,
    // Seconds the boat has been still with the cat aboard.
    still: 0,
    beached: 0,
    // How long the deck is ignored after a jump out (clearing the gunwale).
    clearFor: 0,
    // The camera's view of it (walker.js boatCamera).
    view: { x: 0, y: 0, z: 0, heading: 0, speed: 0, align: 1 },
    target: null,
    // Seconds since the cat last left (wildlife, the wisp).
    leftAt: -Infinity,
  };
  dyn.place(moor.x, moor.z, moor.heading);
  // Where it was last left, if that is still somewhere it can float.
  const key = seed === null ? null : BOAT_KEY + seed;
  const left = readLeft();

  const fwd = () => [Math.sin(s.heading), Math.cos(s.heading)];
  // A boat-frame point (x across, z along) to world coast (x, z).
  const world = { x: 0, z: 0 };
  function toWorld(x, z) {
    const fx = Math.sin(s.heading), fz = Math.cos(s.heading);
    world.x = s.x + fx * z + fz * x;
    world.z = s.z + fz * z - fx * x;
    return world;
  }
  // World (x, z) to the boat frame, ignoring pitch and roll.
  const local = { x: 0, z: 0 };
  function toLocal(x, z) {
    const fx = Math.sin(s.heading), fz = Math.cos(s.heading);
    const dx = x - s.x, dz = z - s.z;
    local.z = dx * fx + dz * fz;
    local.x = dx * fz - dz * fx;
    return local;
  }
  // The deck's height in the world at boat-frame (x, z), riding the hull's
  // heave, pitch and roll.
  function deckWorld(lx, lz) {
    const h = deckHeight(lx, lz);
    if (h === -Infinity) return h;
    return s.y + h + lz * Math.tan(s.pitch) - lx * Math.tan(s.roll);
  }

  function afloat() {
    return ride.state !== "asleep" && ride.state !== "ready" && ride.state !== "launching";
  }

  let hullBody, prop;
  // Where the cat is aboard (boat frame; h: its height on the boards, eased
  // over the thwarts): at its station unless it has just come over the side.
  const seat = { x: STATION.x, z: STATION.z, h: deckHeight(STATION.x, STATION.z) };
  const moving = { x: 0, z: 0, heading: 0, vx: 0, vz: 0 };
  const api = {
    attachHull(hull) {
      if (hullBody) return;
      prop = hull;
      hullBody = capsule(pose, pose, 0.62, { body: false, live: false, liftOver: true });
      solids.addBody(hullBody);
    },
    ride,
    dynamics: dyn,
    state: s,
    events,
    cove,
    moor,
    post,
    // The painter's far end, or null (boat.js draws the line).
    get tether() {
      return tether;
    },
    launcher,
    get afloat() {
      return afloat();
    },
    // The hull where it is and how it moves, once it does (launching or
    // afloat), for whoever must keep out of its way (penguins.js); null on
    // its logs. One record, rewritten in place.
    get hull() {
      if (ride.state === "asleep" || ride.state === "ready") return null;
      const p = afloat() ? s : pose;
      moving.x = p.x;
      moving.z = p.z;
      moving.heading = p.heading;
      moving.vx = p.vx;
      moving.vz = p.vz;
      return moving;
    },
    get aboard() {
      return ride.state === "aboard" || ride.state === "boarding";
    },
    toWorld: (x, z) => ({ ...toWorld(x, z) }),
    // Sail toward a tapped point (coast metres).
    sailTo(x, z) {
      ride.target = { x, z, best: Infinity, deadline: ride.t + 9 };
    },
    // Teleporting home releases the controls without creating a jump.
    release() {
      if (api.aboard) castOff();
    },
    // Walkable deck (world coast metres), or −∞ off the boat.
    deck(x, z) {
      if (!afloat() || ride.clearFor > 0) return -Infinity;
      const dx = x - s.x, dz = z - s.z;
      if (dx * dx + dz * dz > (H + 0.4) * (H + 0.4)) return -Infinity;
      toLocal(x, z);
      return deckWorld(local.x, local.z);
    },
    carries(cat) {
      return ride.state === "aboard" || ride.state === "boarding";
    },
    get view() {
      return ride.view;
    },
    // Wake the boat: ready on its logs for the cat to launch (a ceremony)
    // or straight onto its mooring (awake at load).
    wake(now = true) {
      if (ride.state !== "asleep") return;
      if (now) {
        ride.state = "ready";
        ride.t = 0;
        ride.launch = 0;
      } else {
        ride.state = "waiting";
        if (left) {
          moor.x = left.x;
          moor.z = left.z;
          moor.heading = left.heading;
        }
        dyn.place(moor.x, moor.z, moor.heading);
        tether = left ? anchorTether(moor.x, moor.z, moor.heading) : coveTether();
      }
    },
    // The launch now (the cat's push; also for QA).
    launch() {
      if (ride.state !== "ready" && ride.state !== "asleep") return;
      launcher.pose(0, pose);
      ride.state = "launching";
      ride.t = 0;
      ride.launch = 0;
      events.push({ type: "knock", gain: 1 });
    },
    // The walker's hook, every frame. input: { move: [right, forward],
    // run, jump } in camera terms; yaw: the camera's heading (to turn the
    // move into a world direction). Returns true while it has the cat.
    update(dt, input, cat, yaw = s.heading) {
      const carried = advance(dt, input, cat, yaw);
      // Publish the collision shape before walking and framing this tick.
      if (hullBody && (ride.state === "launching" || afloat())) {
        if (!hullBody.live) prop?.launch();
        const p = afloat() ? s : pose;
        const hx = Math.sin(p.heading) * 1.6, hz = Math.cos(p.heading) * 1.6;
        setCapsule(hullBody, p.x - hx, p.y + 0.1, p.z - hz, p.x + hx, p.y + 0.1, p.z + hz, 0.62);
        hullBody.body = ride.state === "launching";
        if (ride.state === "launching" && cat) shoulder(cat, dt);
        hullBody.lens = !api.aboard;
        hullBody.live = true;
      }
      return carried;
    },
  };

  function advance(dt, input, cat, yaw) {
    events.length = 0;
    ride.t += dt;
    ride.clearFor = Math.max(0, ride.clearFor - dt);
    if (ride.state === "asleep") {
      if (magic?.isAwake?.("boat")) api.wake(Number.isFinite(magic.wakeAt?.boat) && magic.wakeAt.boat > -Infinity);
      if (ride.state === "asleep") return false;
    }
    // The cat's wish, as a world direction.
    const mx = input?.move?.[0] ?? 0, mz = input?.move?.[1] ?? 0;
    const sinY = Math.sin(yaw), cosY = Math.cos(yaw);
    let wx = sinY * mz + cosY * mx;
    let wz = cosY * mz - sinY * mx;
    if (ride.state === "ready") {
      // Ready on its logs: the cat's push, or a hop onto it, launches it.
      if (cat && touchesUpturned(landmark, cat, wx, wz) && (cat.air === 0 || cat.y > bed(landmark.x, landmark.z) + 0.5)) {
        api.launch();
        // A cat on top is tipped off as it stirs.
        if (cat.y > bed(cat.x, cat.z) + 0.35) {
          cat.heading = Math.atan2(cat.x - landmark.x, cat.z - landmark.z);
          cat.vy = 2.4;
          cat.air = 0.001;
          cat.speed = 1.1;
        } else {
          // One that pushed it springs back out from under: the hull is
          // about to roll over where it stands and slide past (filmed, the
          // gunwale came down through the cat). Out to its own side of the
          // keel, never down the beach ahead of the slide.
          const fx = Math.sin(landmark.facing), fz = Math.cos(landmark.facing);
          const v = (cat.x - landmark.x) * fz - (cat.z - landmark.z) * fx;
          const u = (cat.x - landmark.x) * fx + (cat.z - landmark.z) * fz;
          const side = v >= 0 ? 1 : -1;
          const end = clamp(u / H, -1, 1) * 0.5;
          cat.heading = Math.atan2(fz * side + fx * end, -fx * side + fz * end);
          cat.vy = 2.3;
          cat.air = 0.001;
          cat.speed = 1.7;
        }
      }
      return false;
    }
    if (ride.state === "launching") {
      launcher.pose(ride.t, pose);
      const run = Math.hypot(cove.x - landmark.x, cove.z - landmark.z) || 1;
      ride.launch = Math.min(1, Math.max(ride.t / RIDE.launch, Math.hypot(pose.x - landmark.x, pose.z - landmark.z) / run));
      if (pose.phase === "slide" && ride.t - dt < 2.6 && ride.t >= 2.6) events.push({ type: "scrape", gain: 1 });
      if (pose.phase === "slide") dyn.sampleWater(pose.x, pose.z, pose.heading, pose);
      if (pose.floating) {
        // The water has it: on its way, on its painter.
        ride.state = "waiting";
        ride.t = 0;
        ride.launch = 1;
        dyn.place(pose.x, pose.z, pose.heading);
        s.vx = pose.vx;
        s.vz = pose.vz;
        s.y = pose.y;
        s.pitch = pose.pitch;
        s.vy = pose.vy;
        s.vp = pose.vp;
        s.u = s.vx * Math.sin(s.heading) + s.vz * Math.cos(s.heading);
        tether = coveTether();
        events.push({ type: "launch", gain: 1 });
      }
      return false;
    }
    // A tapped point on the sea, until the keys take over or it is reached.
    if (mx || mz || input?.held) ride.target = null;
    let brake = 0;
    if (ride.target && ride.state === "aboard") {
      const tx = ride.target.x - s.x, tz = ride.target.z - s.z;
      const d = Math.hypot(tx, tz);
      // Slow the tow progressively rather than coasting at full speed
      // past the tap. Stop retrying a point tucked behind a headland.
      const closing = (tx * s.vx + tz * s.vz) / Math.max(0.01, d);
      brake = clamp((closing - Math.max(0, d - 0.9)) * 1.5, 0, 1);
      if (d < 1 || ride.t > ride.target.deadline) ride.target = null;
      else {
        if (d < ride.target.best - 0.15) {
          ride.target.best = d;
          ride.target.deadline = ride.t + 9;
        }
        const pull = clamp((d - 0.7) / 3, 0.15, 1) / d;
        wx = tx * pull;
        wz = tz * pull;
      }
    }
    const wl = Math.hypot(wx, wz);
    if (wl > 1) {
      wx /= wl;
      wz /= wl;
    }

    if (ride.state === "waiting" || ride.state === "adrift") {
      // Board: pushing at the hull from the water or the sand beside
      // it, or jumping when close.
      const near = cat.air === 0 && hullGap(cat.x, cat.z) < RIDE.reach;
      const pushing = wl > 0.3 && (wx * (s.x - cat.x) + wz * (s.z - cat.z)) > 0;
      if (near && ride.clearFor === 0 && (pushing || input?.jump)) {
        // Cast off: the painter comes aboard with the cat.
        tether = null;
        ride.state = "boarding";
        ride.t = 0;
        // Over the gunwale where it is, onto the boards just inside; it
        // walks forward to its station from there (holdCat). (It used to
        // fly from wherever it was to the bow in one leap: from amidships,
        // two metres sideways through the air.)
        const from = toLocal(cat.x, cat.z);
        const side = Math.sign(from.x);
        seat.x = clamp(from.x, -0.18, 0.18);
        seat.z = clamp(from.z, -H * 0.55, STATION.z);
        if (deckHeight(seat.x, seat.z) === -Infinity) {
          seat.x = STATION.x;
          seat.z = STATION.z;
        }
        seat.h = deckHeight(seat.x, seat.z);
        const end = toWorld(seat.x, seat.z);
        const distance = Math.hypot(end.x - cat.x, end.z - cat.z);
        Object.assign(ride.hop, {
          x: cat.x, y: cat.y, z: cat.z, heading: cat.heading,
          duration: clamp(distance / 3.2, 0.42, 0.9),
          side,
        });
        events.push({ type: "jump" });
      }
    }

    if (ride.state === "boarding") {
      stepBoat(dt, null, 0, false, null);
      const k = Math.min(1, ride.t / ride.hop.duration);
      const st = toWorld(seat.x, seat.z);
      const endY = deckWorld(seat.x, seat.z);
      const e = k * k * (3 - 2 * k);
      cat.x = ride.hop.x + (st.x - ride.hop.x) * e;
      cat.z = ride.hop.z + (st.z - ride.hop.z) * e;
      const rise = endY - ride.hop.y;
      const base = ride.hop.y + rise * k;
      const peak = Math.max(1.225 * ride.hop.duration ** 2, 0.3 + Math.max(0, rise) * 0.52);
      const arc = 4 * peak * k * (1 - k);
      cat.y = base + arc;
      cat.air = k < 1 ? Math.max(0.001, arc) : 0;
      cat.vy = (rise + 4 * peak * (1 - 2 * k)) / ride.hop.duration;
      cat.sit *= Math.exp(-12 * dt);
      cat.sleepy = 0;
      cat.airPitch = clamp(cat.vy * 0.08, -0.3, 0.3);
      cat.heading = lerpAngle(ride.hop.heading, s.heading, e);
      cat.speed = k < 1 ? 1 : 0;
      dryCat(cat);
      if (k >= 1) {
        ride.state = "aboard";
        ride.t = 0;
        ride.still = 0;
        cat.air = 0;
        cat.vy = 0;
        // The hull dips and rocks under the cat landing in it.
        const side = ride.hop.side;
        dyn.nudge(0.28, 0.45 * side, 0.15);
        events.push({ type: "board", gain: 1 });
      }
      updateView();
      return true;
    }

    if (ride.state !== "aboard") ride.throttle = 0;
    if (ride.state === "aboard") {
      ride.want[0] = wx;
      ride.want[1] = wz;
      ride.throttle = Math.min(1, wl);
      ride.hurry = Boolean(input?.run);
      stepBoat(dt, wl > 0.05 ? ride.want : null, ride.throttle, ride.hurry, null, brake);
      const speed = Math.hypot(s.vx, s.vz);
      ride.still = wl > 0.05 || speed > 0.25 ? 0 : ride.still + dt;
      holdCat(cat, dt, wl > 0.05);
      // Hop out over the bow when it has run up the sand (unless backing
      // off it), or jump out on request.
      ride.beached = s.bowGrounded && !(wl > 0.05 && wx * Math.sin(s.heading) + wz * Math.cos(s.heading) < -0.3) ? ride.beached + dt : 0;
      if (ride.beached > RIDE.beach) leave(cat, fwd(), true);
      else if (input?.jump) {
        if (s.offshore < Math.min(RIDE.jumpLimit, swimLimit - 3) || s.bowGrounded) {
          // Over the side the cat is steering toward, else toward the shore.
          let dx = wx, dz = wz;
          if (wl < 0.05) {
            dx = ISLAND.x - s.x;
            dz = ISLAND.z - s.z;
          }
          leave(cat, [dx, dz], false);
        } else {
          cat.meowing = 0.9;
          events.push({ type: "refuse" });
        }
      }
      updateView();
      return ride.state === "aboard";
    }

    // Waiting or adrift: held at the mooring, or making for the beach.
    if (ride.state === "adrift") {
      home[0] = ISLAND.x - s.x;
      home[1] = ISLAND.z - s.z;
      stepBoat(dt, home, 0.4, false, null);
      if (s.offshore < 9) {
        setMoor(s.x, s.z, s.heading);
        ride.state = "waiting";
        ride.t = 0;
      }
    } else stepBoat(dt, null, 0, false, null);
    updateView();
    return false;
  }

  // The launching hull shoulders the cat aside: a standing cat is no match
  // for a boat coming over onto its keel or sliding down the sand. Out
  // across the keel to the side it is on, as fast as a cat sidesteps and no
  // faster (the walker's own solids only stop the cat walking in; they do
  // not move it when the solid moves).
  function shoulder(cat, dt) {
    if (cat.y > pose.y + 1.2) return;
    const fx = Math.sin(pose.heading), fz = Math.cos(pose.heading);
    const dx = cat.x - pose.x, dz = cat.z - pose.z;
    const u = dx * fx + dz * fz, v = dx * fz - dz * fx;
    if (Math.abs(u) > H + 0.35) return;
    // Its plan, wider while it is on its beam ends.
    const half = halfBreadth(clamp(u / H, -1, 1)) + 0.3 + 0.45 * Math.abs(Math.sin(pose.roll));
    const inside = half - Math.abs(v);
    if (inside <= 0) return;
    const move = Math.min(inside, 3 * dt) * (v >= 0 ? 1 : -1);
    cat.x += fz * move;
    cat.z -= fx * move;
  }

  function setMoor(x, z, heading) {
    moor.x = x;
    moor.z = z;
    moor.heading = heading;
    tether = anchorTether(x, z, heading);
    if (!key || !storage) return;
    try {
      storage.setItem(key, JSON.stringify({ x: +x.toFixed(2), z: +z.toFixed(2), heading: +heading.toFixed(3) }));
    } catch {
      // Private mode or full: it simply starts at the cove next time.
    }
  }

  function readLeft() {
    if (!key || !storage) return null;
    try {
      const v = JSON.parse(storage.getItem(key) ?? "null");
      if (!v || ![v.x, v.z, v.heading].every(Number.isFinite)) return null;
      const off = -shoreDistance(v.x, v.z);
      if (off < 1 || off > RIDE.jumpLimit + 2) return null;
      if (dyn.probe(v.x, v.z, v.heading) > 0.05) return null;
      return v;
    } catch {
      return null;
    }
  }

  // Distance from (x, z) to the hull's outline (0 inside).
  function hullGap(x, z) {
    toLocal(x, z);
    const sl = clamp(local.z / H, -1, 1);
    const du = Math.max(0, Math.abs(local.z) - H);
    const dv = Math.max(0, Math.abs(local.x) - halfBreadth(sl));
    return Math.hypot(du, dv);
  }

  // Reused every frame: no allocation.
  const control = { dir: null, throttle: 0, hurry: false, moor: null, load: 0, tether: null };
  const home = [0, 0];
  function stepBoat(dt, dir, throttle, hurry, mooring, brake = 0) {
    control.brake = brake;
    control.dir = dir;
    control.throttle = throttle;
    control.hurry = hurry;
    control.moor = mooring;
    control.load = ride.state === "aboard" ? 1 : 0;
    control.tether = ride.state === "waiting" ? tether : null;
    dyn.step(dt, control);
    for (const e of dyn.events) events.push(e);
    dyn.events.length = 0;
  }

  function updateView() {
    const v = ride.view;
    // Frame a little ahead of the cat: the boat's middle and its bow.
    const p = toWorld(0, H * 0.3);
    v.x = p.x;
    v.z = p.z;
    v.y = s.y + 0.3;
    v.heading = s.heading;
    v.speed = s.u;
    // How far the bow points where the cat steers (1 when not steering).
    v.align = ride.throttle > 0.05 ? ride.want[0] * Math.sin(s.heading) + ride.want[1] * Math.cos(s.heading) : 1;
  }

  // Aboard: the cat stands at the station, riding the deck; a cat that has
  // decided it is captain. The pose fields follow walker.js's.
  function holdCat(cat, dt, steering) {
    // Standing, front paws up on the breasthook; sitting, a step back so
    // all four are on the bow sheets.
    const sz = STATION.z - 0.05 * clamp(cat.sit, 0, 1);
    // From where it came aboard it walks to its station along the boards,
    // stepping over the thwarts (its height eased, not stepped).
    const gx = STATION.x - seat.x, gz = sz - seat.z;
    const gap = Math.hypot(gx, gz);
    const walking = gap > 0.02;
    if (walking) {
      const step = Math.min(gap, RIDE.walk * dt) / gap;
      seat.x += gx * step;
      seat.z += gz * step;
    }
    const board = deckHeight(seat.x, seat.z);
    seat.h += clamp(board - seat.h, -1.6 * dt, 1.6 * dt);
    if (!walking) seat.h = board;
    const st = toWorld(seat.x, seat.z);
    cat.x = st.x;
    cat.z = st.z;
    cat.y = deckWorld(seat.x, seat.z) + seat.h - board;
    // Faces the bow (walking to it, the way it is going); the head turns
    // into the wind of its going and to whatever is off the bow.
    cat.heading = walking && gap > 0.15 ? s.heading + Math.atan2(gx, gz) : s.heading;
    cat.speed = walking ? RIDE.walk : 0;
    cat.turn = s.r * 0.6;
    cat.air = 0;
    cat.vy = 0;
    cat.airPitch = 0;
    cat.running = false;
    dryCat(cat);
    // Paws shift as the boat heels and pitches.
    const work = clamp(Math.abs(s.vr) * 0.6 + Math.abs(s.vp) * 0.5, 0, 1);
    cat.gaitAmp += (work * 0.35 - cat.gaitAmp) * Math.min(1, dt * 4);
    // Stands while under way; sits once the boat has been still a while.
    cat.idle = ride.still;
    const sitting = ride.still > 4 ? 1 : 0;
    cat.sit += (sitting - cat.sit) * Math.min(1, dt * (sitting ? 1.2 : 4));
    cat.sleepy += ((ride.still > 40 ? 0.5 : 0) - cat.sleepy) * Math.min(1, dt * 0.4);
    const ahead = steering ? clamp(wrap(Math.atan2(ride.want[0], ride.want[1]) - s.heading), -1, 1) : 0;
    const look = wrap(ahead) * 0.6 + clamp(s.r * 0.5, -0.4, 0.4) + (ride.still > 2 ? Math.sin(ride.t * 0.31) * Math.sin(ride.t * 0.11 + 1) * 0.7 : 0);
    cat.look += (look - cat.look) * Math.min(1, dt * 3);
    const up = steering ? 0.15 : 0.05;
    cat.lookUp += (up - cat.lookUp) * Math.min(1, dt * 3);
    // Balance: the head counters the roll.
    cat.tilt += (clamp(s.roll * 0.8, -0.3, 0.3) - cat.tilt) * Math.min(1, dt * 4);
    cat.swish = 0;
    cat.meowing = Math.max(0, (cat.meowing ?? 0) - dt);
  }

  function dryCat(cat) {
    cat.waterY = -Infinity;
    cat.water = 0;
    cat.wade = 0;
    cat.swim = 0;
    if (cat.waterSlope) cat.waterSlope[0] = cat.waterSlope[1] = 0;
    if (cat.flow) cat.flow[0] = cat.flow[1] = 0;
    cat.rising = 0;
    cat.onRock = false;
  }

  // Out of the boat: a leap over the bow or the side, handed back to the
  // walker's ballistic flight.
  function leave(cat, dir, overBow) {
    let [dx, dz] = dir;
    const l = Math.hypot(dx, dz) || 1;
    dx /= l;
    dz /= l;
    if (!overBow) {
      // Over the gunwale nearest that way.
      const f = fwd();
      const side = dx * f[1] - dz * f[0] > 0 ? 1 : -1;
      const along = clamp(dx * f[0] + dz * f[1], -0.4, 0.6);
      const sx = f[1] * side, sz = -f[0] * side;
      dx = sx + f[0] * along;
      dz = sz + f[1] * along;
      const m = Math.hypot(dx, dz) || 1;
      dx /= m;
      dz /= m;
    }
    // Carry the boat's horizontal velocity through takeoff. With too
    // little lateral speed the stern can catch the cat before it lands.
    const jumpSpeed = overBow ? 1.7 : 2.05;
    const vx = dx * jumpSpeed + s.vx, vz = dz * jumpSpeed + s.vz;
    cat.heading = Math.atan2(vx, vz);
    cat.speed = Math.hypot(vx, vz);
    cat.turn = 0;
    cat.vy = 3.6;
    cat.air = 0.001;
    cat.sit = 0;
    cat.idle = 0;
    ride.clearFor = 0.7;
    ride.leftAt = ride.t;
    ride.beached = 0;
    events.push({ type: "leave", gain: 1 });
    dyn.nudge(-0.12, -0.3 * Math.sign(dx * Math.cos(s.heading) - dz * Math.sin(s.heading)), 0);
    castOff();
  }

  function castOff() {
    ride.target = null;
    ride.throttle = ride.beached = 0;
    ride.want[0] = ride.want[1] = 0;
    if (s.offshore > RIDE.adrift && !s.bowGrounded) ride.state = "adrift";
    else {
      setMoor(s.x, s.z, s.heading);
      ride.state = "waiting";
    }
    ride.t = 0;
  }

  return api;
}

function defaultStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function clamp(v, a, b) {
  return Math.min(b, Math.max(a, v));
}
function wrap(a) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}
function lerpAngle(a, b, t) {
  return a + wrap(b - a) * t;
}
export { BOAT, sheer, shoreDistance, groundHeight };
