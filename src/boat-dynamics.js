import { shoreDistance, shoreRadius, groundHeight, ISLAND } from "./terrain.js";
import { seabedDepth, shoreAlong } from "./sea-surface.js";

// The fisherman's boat on the water, without any drawing: a small clinker
// rowing boat's motion in coast metres (x right, z out, heading φ along
// (sin φ, cos φ)). Pure, so node tests can sail it for minutes.
//
// Who drives it: the wisp. While the cat is aboard the little light flies
// a few metres ahead of the bow and tows it on a thread of light (boat.js
// draws the thread and moves the wisp). Here that is a force on the stem
// toward where the cat wants to go, so the boat carries its way, turns
// with its stern swinging out, and pulls itself round from a standstill.
// Water resists sideways far more than lengthways (the keel), the sea's own
// flow carries it (the swell's orbital motion, the bores in the surf), and
// it pitches, rolls and heaves on the real swell (sea-surface.js), sampled
// at the bow, stern and either side.
//
// It stops against boulders and landmarks (a bump, a little rebound),
// grounds on sand (the keel slides up the beach and holds), cannot cross
// land, and past `outerSoft` the sea turns it gently home: no tow carries it
// beyond `outer`.

export const BOAT = {
  length: 4.6,
  beam: 1.55,
  // Keel bottom below the waterline amidships, and how far the keel rises
  // toward bow and stern (rocker).
  draft: 0.22,
  rocker: 0.1,
  mass: 240,
  // The wisp's pull on the stem (N): an easy glide, and hurrying.
  tow: 80,
  hurry: 190,
  // Offshore metres (−shoreDistance): the sea starts to turn it home, and
  // the farthest it goes. The whale ranges 95–120 m out.
  outerSoft: 118,
  outer: 138,
};

// The hull's outline for contact, in the boat's frame: [along, across,
// keel height above the keel's lowest point].
const HALF = BOAT.length / 2;
const INERTIA = BOAT.mass * BOAT.length * BOAT.length / 14;
const CONTACT = [
  [HALF, 0, 0.12],
  [HALF * 0.62, 0.55, 0.12],
  [HALF * 0.62, -0.55, 0.12],
  [0, 0.74, 0.14],
  [0, -0.74, 0.14],
  [-HALF * 0.62, 0.68, 0.12],
  [-HALF * 0.62, -0.68, 0.12],
  [-HALF, 0.5, 0.1],
  [-HALF, -0.5, 0.1],
  [0, 0, 0],
  [HALF * 0.5, 0, 0.03],
  [-HALF * 0.5, 0, 0.03],
];
// Where the swell is sampled for heave, pitch and roll: a 3 × 3 grid over
// the waterplane (along ±u, across ±v), as the water pass draws the
// surface. boat.js hands the same nine heights to the hull's shader, which
// cuts the hull where the water meets it.
export const WATER_GRID = { u: HALF * 0.85, v: 0.7 };

// sea: createSea (sea-surface.js). bed(x, z): the seabed, sand or boulder
// top under the water (walker.bed). solids: walker.solids (blockers.js).
export function createBoatDynamics({ sea, bed, solids = null } = {}) {
  const s = {
    x: 0,
    z: 0,
    heading: 0,
    // Velocity over the ground (world) and yaw rate (rad/s).
    vx: 0,
    vz: 0,
    r: 0,
    // Force at the bow, in newtons. The same direction feeds the tow light.
    towX: 0,
    towZ: 0,
    // Surge and sway through the water (boat frame), for the wake and feel.
    u: 0,
    v: 0,
    // Heave (the waterline's height at the hull's middle), pitch (bow up +)
    // and roll (starboard down +), with their rates.
    y: 0,
    vy: 0,
    pitch: 0,
    vp: 0,
    roll: 0,
    vr: 0,
    // The sea's surface under the hull as a plane: level at (x, z) and its
    // slope; and the nine heights it was fitted to (WATER_GRID: row by row
    // from astern, port to starboard), taken at the hull's current pose.
    level: 0,
    slopeX: 0,
    slopeZ: 0,
    water: new Float64Array(9),
    // Support includes dry ground. Only the sea can clip timber or make a wake.
    waterline: new Float32Array(9).fill(-1),
    immersion: 0,
    // How hard the swell and wind are working the boat (0…1), breaking
    // water at the bow (0…1), and contact: grounded on sand (0…1), the
    // last bump's strength and when (seconds since).
    chop: 0,
    breaking: 0,
    // Wave-interaction state (all on the shared swell clock):
    //   bowCurl: low white bow wave peeling into hull lace (0..1, refs 37, 38)
    //   beamFoam: foam along the windward hull on a beam sea (0..1)
    //   beamSide: +1 starboard / -1 port (which side faces the beam sea)
    //   surfCross: wake crossing the breaking surf belt (0..1)
    //   bowSlapAge / bowSlapStrength: last bow slap into a swell (ref 39)
    bowCurl: 0,
    beamFoam: 0,
    beamSide: 1,
    surfCross: 0,
    bowSlapAge: 99,
    bowSlapStrength: 0,
    grounded: 0,
    bowGrounded: false,
    bump: 0,
    bumpAge: 99,
    // Offshore metres at the hull's middle.
    offshore: 0,
    clock: 0,
  };
  const events = [];
  const good = { x: 0, z: 0, heading: 0 };
  // The last targets of heave, pitch and roll (for the water's own rate).
  const lastTarget = { y: NaN, p: NaN, r: NaN, bowW: NaN };
  // Scratch, reused every step.
  const water = { level: 0, fx: 0, fz: 0, breaking: 0 };

  function levelAt(x, z) {
    const b = bed(x, z);
    const w = sea ? sea.at(x, z, b) : STILL;
    water.level = Number.isFinite(w.level) ? w.level : b;
    water.fx = w.flowX;
    water.fz = w.flowZ;
    water.breaking = w.breaking;
    return water.level;
  }


  function place(x, z, heading = s.heading) {
    s.x = x;
    s.z = z;
    s.heading = heading;
    s.vx = s.vz = s.r = s.u = s.v = s.towX = s.towZ = 0;
    s.bowGrounded = false;
    s.slopeX = s.slopeZ = s.chop = s.breaking = 0;
    s.bowCurl = s.beamFoam = s.surfCross = s.bowSlapStrength = 0;
    s.beamSide = 1;
    s.bowSlapAge = 99;
    s.vy = s.vp = s.vr = 0;
    s.y = levelAt(x, z);
    s.level = s.y;
    lastTarget.y = lastTarget.p = lastTarget.r = lastTarget.bowW = NaN;
    s.pitch = s.roll = 0;
    s.grounded = 0;
    good.x = x;
    good.z = z;
    good.heading = heading;
  }

  // A boat-frame point to world (x, z).
  const pt = { x: 0, z: 0 };
  function local(u, v, x = s.x, z = s.z, h = s.heading) {
    const fx = Math.sin(h), fz = Math.cos(h);
    pt.x = x + fx * u + fz * v;
    pt.z = z + fz * u - fx * v;
    return pt;
  }

  // Whether the base surface at (x, z) is a boulder (or a landmark's tile)
  // rather than the sand or seabed.
  function rocky(x, z, b) {
    const inland = shoreDistance(x, z);
    const sand = inland < 0 ? Math.max(groundHeight(x, z), -seabedDepth(-inland, shoreAlong(x, z))) : groundHeight(x, z);
    return b > sand + 0.03;
  }

  // One contact pass at a candidate pose: the deepest point in the bed or a
  // solid, its outward normal (world, horizontal) and kind. Returns depth
  // (m, ≤ 0 when clear).
  const contact = { depth: 0, nx: 0, nz: 0, rock: false, bow: false, lever: 0 };
  // The candidate stays intact when a sand contact needs a comparison
  // against the original pose in the same trough.
  const resting = { ...contact };
  function probe(x, z, h, keelY, contactOut = contact) {
    const fx = Math.sin(h), fz = Math.cos(h);
    contactOut.depth = 0;
    contactOut.rock = false;
    contactOut.bow = false;
    for (let i = 0; i < CONTACT.length; i++) {
      const c = CONTACT[i];
      const u = c[0], v = c[1], lift = c[2];
      const px = x + fx * u + fz * v, pz = z + fz * u - fx * v;
      const rockerLift = BOAT.rocker * (u / HALF) * (u / HALF);
      const keel = keelY + lift + rockerLift;
      const b = bed(px, pz);
      let depth = b - keel;
      // Never onto the land itself, whatever its height.
      const inland = shoreDistance(px, pz);
      if (inland > -0.4) depth = Math.max(depth, 0.05 + (inland + 0.4) * 0.5);
      // Nor broadside up a flat beach: its middle keeps a hull's breadth off.
      else if (i === 9 && inland > -1.7) depth = Math.max(depth, 0.05 + (inland + 1.7) * 0.5);
      let isRock = depth > 0 && rocky(px, pz, b);
      let nx = 0, nz = 0;
      if (depth > 0) {
        const e = 0.18;
        nx = bed(px - e, pz) - bed(px + e, pz);
        nz = bed(px, pz - e) - bed(px, pz + e);
      }
      // Landmarks in the water (a wreck's ribs, a jetty): their solids.
      if (solids && i < 9 && solids.touches(px, keelY + 0.5, pz, 0.32)) {
        const hit = solids.hit;
        // How far inside its reach (deeper the nearer): the contact rule
        // compares depths, so a constant here would let the hull through.
        const d = 0.32 - hit.d;
        if (d > depth) {
          depth = d;
          nx = hit.nx;
          nz = hit.nz;
          isRock = true;
        }
      }
      if (depth > contactOut.depth) {
        const n = Math.hypot(nx, nz);
        // No horizontal gradient (flat bed): push back toward open water.
        if (n < 1e-5) {
          nx = px - ISLAND.x;
          nz = pz - ISLAND.z;
        }
        const m = Math.hypot(nx, nz) || 1;
        contactOut.depth = depth;
        contactOut.nx = nx / m;
        contactOut.nz = nz / m;
        contactOut.rock = isRock;
        contactOut.bow = u > HALF * 0.5;
        // Signed moment arm along the normal, positive for starboard yaw.
        contactOut.lever = (pz - z) * contactOut.nx - (px - x) * contactOut.nz;
      }
    }
    return contactOut.depth;
  }

  // input: { dir: [x, z] world direction the cat wants (or null), throttle
  // 0…1, hurry, moor: { x, z, heading } to hold station at (or null) }.
  function step(dt, input = {}) {
    if (!(dt > 0)) return s;
    const n = Math.min(8, Math.ceil(dt / (1 / 60)));
    const h = Math.min(dt, 0.2) / n;
    for (let i = 0; i < n; i++) substep(h, input);
    return s;
  }

  function substep(dt, { dir = null, throttle = 0, hurry = false, moor = null, load = 0, tether = null, brake = 0 } = {}) {
    s.clock += dt;
    s.bumpAge += dt;
    s.bowSlapAge += dt;
    const fx = Math.sin(s.heading), fz = Math.cos(s.heading);
    const sx = fz, sz = -fx;
    // The water at the hull's middle: its flow carries the boat.
    const mid = levelAt(s.x, s.z);
    let flowX = water.fx, flowZ = water.fz;
    s.breaking += (water.breaking - s.breaking) * Math.min(1, dt * 4);
    // The swell's flow is strong in the surf; a hull feels it a little less
    // than a floating cat (it spans several of its metres).
    flowX *= 0.8;
    flowZ *= 0.8;
    s.offshore = -shoreDistance(s.x, s.z);
    // Past the soft limit the sea sets toward home.
    const outward = smooth(BOAT.outerSoft, BOAT.outer, s.offshore);
    const rx = s.x - ISLAND.x, rz = s.z - ISLAND.z;
    const rr = Math.hypot(rx, rz) || 1;
    const ox = rx / rr, oz = rz / rr;
    flowX -= ox * outward * 0.9;
    flowZ -= oz * outward * 0.9;

    // The tow: the wisp's pull on the stem, toward where the cat wants to go.
    let tx = 0, tz = 0;
    if (dir && throttle > 0) {
      let dx = dir[0], dz = dir[1];
      const dl = Math.hypot(dx, dz);
      if (dl > 1e-6) {
        dx /= dl;
        dz /= dl;
        // There is no turning moment exactly astern. Bias the tow toward
        // the shorter turn, keeping the existing swing through dead centre.
        const astern = smooth(0.72, 1, -(dx * fx + dz * fz));
        if (astern > 0) {
          const side = dx * sx + dz * sz;
          const sign = Math.abs(side) < 0.08 ? (s.r < 0 ? -1 : 1) : Math.sign(side);
          const turn = sign * astern * 0.92;
          dx += sx * turn;
          dz += sz * turn;
          const inv = 1 / Math.sqrt(dx * dx + dz * dz);
          dx *= inv;
          dz *= inv;
        }
        // Outward past the soft limit, the thread will not pull.
        const out = Math.max(0, dx * ox + dz * oz);
        const pull = (hurry ? BOAT.hurry : BOAT.tow) * Math.min(1, throttle) * (1 - outward * out);
        tx = dx * pull;
        tz = dz * pull;
      }
    }
    // The thread takes a fraction of a second to tighten. Ease the force
    // vector itself so reversing the helm cannot instantly reverse torque.
    const k = 1 - Math.exp(-dt * (throttle > 0 ? 12 : 10));
    s.towX += (tx - s.towX) * k;
    s.towZ += (tz - s.towZ) * k;
    tx = s.towX;
    tz = s.towZ;
    // On its painter: the line pulls the stem toward what it is made fast
    // to once it comes taut (a stiff spring with damping, never a push), and
    // the stem fends off the post. Left to itself the boat drifts on the
    // wind (its topsides' windage) and lies to its line, bow to the post.
    let driftX = 0, driftZ = 0;
    if (tether) {
      const stemX = s.x + fx * (HALF + 0.02), stemZ = s.z + fz * (HALF + 0.02);
      const lx = tether.x - stemX, lz = tether.z - stemZ;
      const d = Math.hypot(lx, lz) || 1e-6;
      const ux = lx / d, uz = lz / d;
      const stretch = d - tether.length;
      const away = -(s.vx * ux + s.vz * uz);
      if (stretch > 0) {
        const pull = Math.min(900, stretch * 700 + Math.max(0, away) * 260);
        tx += ux * pull;
        tz += uz * pull;
      }
      if (tether.post && d < 0.45) {
        tx -= ux * (0.45 - d) * 900;
        tz -= uz * (0.45 - d) * 900;
      }
      if (!dir && sea?.wind) {
        const w = sea.wind;
        const ws = Math.hypot(w[0], w[1]);
        // ~0.7 N per (m/s)²: a 6 m/s breeze leans on it with 25 N.
        const gust = 0.85 + 0.15 * Math.sin(s.clock * 0.37) * Math.sin(s.clock * 0.13 + 1.1);
        driftX = w[0] * ws * 0.7 * gust;
        driftZ = w[1] * ws * 0.7 * gust;
      }
    }
    // Held at a mooring: a soft spring to station and to its heading.
    let moorTorque = 0;
    if (moor) {
      const mx = moor.x - s.x, mz = moor.z - s.z;
      tx += mx * 40 - s.vx * 60;
      tz += mz * 40 - s.vz * 60;
      moorTorque = wrap(moor.heading - s.heading) * 60;
    }

    // Through the water.
    const wx = s.vx - flowX, wz = s.vz - flowZ;
    const wu = wx * fx + wz * fz;
    const wv = wx * sx + wz * sz;
    s.u = wu;
    s.v = wv;
    // Lengthways it slips through; sideways the keel holds it.
    const du = -(14 * wu + 22 * wu * Math.abs(wu));
    const dv = -(260 * wv + 420 * wv * Math.abs(wv));
    // Grounded: the sand holds it.
    const hold = 1 + s.grounded * 30;
    const Fx = tx + driftX + (du * fx + dv * sx) * hold;
    const Fz = tz + driftZ + (du * fz + dv * sz) * hold;
    s.vx += (Fx / BOAT.mass) * dt;
    s.vz += (Fz / BOAT.mass) * dt;
    // Yaw: the tow's side pull on the stem swings the bow round (and the
    // stern out), the keel's lateral resistance aft of midships keeps it
    // running straight, and the water damps the turn.
    const towSide = tx * sx + tz * sz;
    const inertia = BOAT.mass * BOAT.length * BOAT.length / 14;
    const yaw = towSide * HALF * 0.95 + dv * -0.35 - 160 * s.r - 260 * s.r * Math.abs(s.r) + moorTorque - s.r * s.grounded * 400;
    s.r += (yaw / inertia) * dt;
    s.r = clamp(s.r, -1.2, 1.2);

    if (brake > 0) {
      const drag = Math.exp(-1.5 * dt * clamp(brake, 0, 1));
      s.vx *= drag;
      s.vz *= drag;
    }
    // Move, then resolve contact with the bed, boulders and landmarks.
    let nx = s.x + s.vx * dt;
    let nz = s.z + s.vz * dt;
    let nh = wrap(s.heading + s.r * dt);
    // Hard outer limit.
    const off = -shoreDistance(nx, nz);
    if (off > BOAT.outer) {
      const dx = nx - ISLAND.x, dz = nz - ISLAND.z;
      const d = Math.hypot(dx, dz) || 1;
      const back = (off - BOAT.outer) / d;
      nx -= dx * back;
      nz -= dz * back;
      const vo = s.vx * ox + s.vz * oz;
      if (vo > 0) {
        s.vx -= ox * vo;
        s.vz -= oz * vo;
      }
    }
    const keelY = mid - BOAT.draft + 0.02 * load;
    // Contact never moves the hull by itself. A candidate pose that is no
    // deeper in the bed or a solid than where the hull already lies is
    // taken (the water falling away in a trough sets the keel down where
    // it is; backing off a rock is always allowed). One that goes further
    // in loses the velocity into the obstacle and slides along it, or stays
    // put. (It used to be pushed out along the normal, up to 0.3 m four
    // times in one substep: over a sunken boulder in a swell the boat
    // jumped a hull's width sideways every second or so.)
    // (Open water needs one hull sweep: the old pose is probed only when
    // the new one touches. A keel barely in may settle 2 mm further a
    // substep, so it slides over an uneven bottom; one already 6 cm in
    // goes no deeper, or it would creep up the beach.)
    let depth = probe(nx, nz, nh, keelY);
    const was = depth > 0.005 ? probe(s.x, s.z, s.heading, keelY, resting) : 0;
    const limit = was + (was < 0.06 ? 0.002 : 0);
    let groundedNow = 0;
    let bowNow = false;
    let rockDepth = 0;
    if (depth > 0.005 && depth <= limit) {
      if (contact.rock) rockDepth = depth;
      else {
        groundedNow = 1;
        bowNow = contact.bow;
      }
    } else if (depth > 0.005) {
      const cnx = contact.nx, cnz = contact.nz;
      const rock = contact.rock;
      bowNow = contact.bow;
      // Resolve the velocity of the point that struck, not just the
      // centre. A glancing blow pivots the hull around the obstacle.
      const arm = rock ? contact.lever : 0;
      const vn = s.vx * cnx + s.vz * cnz + arm * s.r;
      if (vn < 0) {
        const impact = -vn;
        // Rock: a bump and a small rebound. Sand: the keel slides and stops.
        const impulse = impact * (rock ? 1.18 : 1) / (1 / BOAT.mass + arm * arm / INERTIA);
        s.vx += cnx * impulse / BOAT.mass;
        s.vz += cnz * impulse / BOAT.mass;
        s.r = clamp(s.r + arm * impulse / INERTIA, -1.2, 1.2);
        if (rock && impact > 0.15 && s.bumpAge > 0.4) {
          s.bump = Math.min(1, impact / 1.6);
          s.bumpAge = 0;
          events.push({ type: "bump", gain: s.bump });
        }
        if (!rock && impact > 0.25 && s.grounded < 0.2) events.push({ type: "ground", gain: Math.min(1, impact / 1.4) });
      }
      if (!rock) groundedNow = 1;
      // Along the obstacle with this step's turn, then without it; else
      // turning where it lies; else where it was.
      const mx = nx - s.x, mz = nz - s.z;
      const into = Math.min(0, mx * cnx + mz * cnz);
      const tx2 = nx - cnx * into, tz2 = nz - cnz * into;
      if (into < 0 && probe(tx2, tz2, nh, keelY) <= limit) {
        nx = tx2;
        nz = tz2;
      } else if (into < 0 && probe(tx2, tz2, s.heading, keelY) <= limit) {
        nx = tx2;
        nz = tz2;
        nh = s.heading;
        s.r *= 0.3;
      } else if (probe(s.x, s.z, nh, keelY) <= limit) {
        nx = s.x;
        nz = s.z;
      } else {
        nx = s.x;
        nz = s.z;
        nh = s.heading;
        s.r *= 0.3;
      }
      depth = probe(nx, nz, nh, keelY);
      if (contact.rock) rockDepth = depth;
    }
    s.grounded += (groundedNow - s.grounded) * Math.min(1, dt * (groundedNow ? 8 : 2));
    s.bowGrounded = bowNow && groundedNow > 0;
    s.x = nx;
    s.z = nz;
    s.heading = nh;
    good.x = nx;
    good.z = nz;
    good.heading = nh;

    // Heave, pitch and roll on the swell: the plane through the nine
    // heights by least squares (the grid is symmetric, so its mean, and
    // the first moments along and across).
    const g = sampleWater(s.x, s.z, s.heading);
    let mean = 0, mu = 0, mv = 0, rough = 0;
    for (let i = 0; i < 9; i++) {
      const gu = (Math.floor(i / 3) - 1), gv = (i % 3) - 1;
      mean += g[i];
      mu += g[i] * gu;
      mv += g[i] * gv;
    }
    mean /= 9;
    const along = mu / (6 * WATER_GRID.u);
    const across = -mv / (6 * WATER_GRID.v);
    // What the plane misses (short, steep water): chop.
    for (let i = 0; i < 9; i++) {
      const gu = (Math.floor(i / 3) - 1), gv = (i % 3) - 1;
      rough += Math.abs(g[i] - (mean + along * gu * WATER_GRID.u - across * gv * WATER_GRID.v));
    }
    // Aground in a trough, it rests on the sand rather than sinking into it.
    // (And lying on a rock the swell dropped it onto, it is held up by it.)
    const targetY = Math.max(mean + Math.min(0.5, rockDepth), bed(s.x, s.z) + BOAT.draft - 0.03);
    const fx2 = Math.sin(s.heading), fz2 = Math.cos(s.heading);
    // The plane of the sea under the hull, in world slope terms (`across`
    // rises to port).
    s.level = targetY;
    s.slopeX = along * fx2 - across * fz2;
    s.slopeZ = along * fz2 + across * fx2;
    const steep = Math.abs(along) * HALF * 2 + Math.abs(across) * 3 + rough * 1.5;
    s.chop += (clamp(steep, 0, 1) - s.chop) * Math.min(1, dt * 2);
    // Heels a little out of a turn, squats a touch with speed.
    const heel = clamp(-s.u * s.r * 0.12, -0.12, 0.12);
    const sit = -s.grounded * 0.04;
    const targetP = Math.atan(along) * 0.85 + clamp(s.u * 0.012, -0.02, 0.03) + sit;
    const windHeel = (driftX * sx + driftZ * sz) * 0.0009;
    const targetR = Math.atan(across) * 0.8 + heel + windHeel;
    // Damped against the water's own motion (the hull's relative velocity),
    // so it rides a rising swell without lagging below it.
    const rate = Number.isFinite(lastTarget.y) ? clamp((targetY - lastTarget.y) / dt, -3, 3) : 0;
    const rateP = Number.isFinite(lastTarget.p) ? clamp((targetP - lastTarget.p) / dt, -3, 3) : 0;
    const rateR = Number.isFinite(lastTarget.r) ? clamp((targetR - lastTarget.r) / dt, -3, 3) : 0;
    lastTarget.y = targetY;
    lastTarget.p = targetP;
    lastTarget.r = targetR;
    s.vy += (32 * (targetY - s.y) - 7 * (s.vy - rate)) * dt;
    s.y += s.vy * dt;
    s.vp += (24 * (targetP - s.pitch) - 5.5 * (s.vp - rateP)) * dt;
    s.pitch += s.vp * dt;
    s.vr += (15 * (targetR - s.roll) - 2.4 * (s.vr - rateR)) * dt;
    s.roll += s.vr * dt;
    // Bow slap into a swell, bow curl, beam-sea hull foam and wake crossing
    // the surf — all computed directly from the 3x3 swell grid on this clock.
    const bowW = s.water[7];
    const bowWRate = Number.isFinite(lastTarget.bowW) ? clamp((bowW - lastTarget.bowW) / dt, -4, 4) : 0;
    lastTarget.bowW = bowW;
    const wetHull = smooth(0.05, 0.25, s.immersion);
    const bowVy = s.vy + WATER_GRID.u * s.vp;
    // Relative vertical closing speed: bow dropping into a rising crest plus
    // forward way driving the stem into an oncoming upward wave slope.
    const closing = (bowWRate - bowVy) + Math.max(0, s.u) * Math.max(0, along) * 0.9;
    const headInto = clamp(s.u / 1.3, 0, 1.3) + smooth(0.03, 0.22, along) * 0.8;
    const seaEnergy = s.chop + s.breaking * 0.9 + rough * 1.4;
    if (wetHull > 0.3 && closing > 0.14 && headInto > 0.22 && seaEnergy > 0.16 && s.bowSlapAge > 0.75) {
      const slapStr = clamp((closing - 0.10) * (0.55 + 0.55 * headInto) * (0.5 + 0.85 * seaEnergy), 0.12, 1.35);
      s.bowSlapAge = 0;
      s.bowSlapStrength = slapStr;
      events.push({
        type: "bow-slap",
        x: s.x + fx2 * WATER_GRID.u,
        y: bowW,
        z: s.z + fz2 * WATER_GRID.u,
        strength: slapStr,
        speed: s.u,
        fx: fx2,
        fz: fz2,
      });
    }
    const targetCurl = clamp(
      smooth(0.32, 1.75, s.u) * 0.75
      + clamp(along * 2.2, 0, 0.45) * smooth(0.1, 0.8, s.u)
      + Math.exp(-s.bowSlapAge * 2.4) * s.bowSlapStrength * 0.55,
      0,
      1,
    ) * wetHull;
    s.bowCurl += (targetCurl - s.bowCurl) * Math.min(1, dt * 6);
    const rawBeam = clamp(
      (Math.abs(across) * 4.5 + Math.abs(s.vr) * 0.9 + Math.abs(s.v) * 0.65) * (0.5 + 0.8 * s.chop + 0.5 * s.breaking),
      0,
      1,
    ) * wetHull;
    s.beamFoam += (rawBeam - s.beamFoam) * Math.min(1, dt * 4.5);
    if (Math.abs(across) > 0.015) s.beamSide = across > 0 ? -1 : 1;
    const surfZone = smooth(28, 6, s.offshore);
    const targetSurf = clamp(surfZone * (0.3 + 0.7 * s.breaking) * smooth(0.15, 1.2, Math.hypot(s.u, s.v) + 0.25 * s.chop), 0, 1) * wetHull;
    s.surfCross += (targetSurf - s.surfCross) * Math.min(1, dt * 3);
    // Never NaN out to the renderer: fall back to the last good pose.
    if (![s.x, s.z, s.heading, s.vx, s.vz, s.r, s.y, s.vy, s.pitch, s.vp, s.roll, s.vr].every(Number.isFinite)) {
      place(good.x, good.z, good.heading);
    }
  }

  // The water over the 3 × 3 grid round a pose, into s.water.
  function sampleWater(x, z, heading, pose = s) {
    let immersed = 0;
    const fx = Math.sin(heading), fz = Math.cos(heading);
    for (let i = 0; i < 9; i++) {
      const u = (Math.floor(i / 3) - 1) * WATER_GRID.u, v = ((i % 3) - 1) * WATER_GRID.v;
      const px = x + fx * u + fz * v, pz = z + fz * u - fx * v;
      let level = sea?.drawn?.(px, pz);
      if (!Number.isFinite(level)) {
        const ground = bed(px, pz);
        level = sea ? sea.at(px, pz, ground).level : STILL.level;
        if (!Number.isFinite(level)) {
          s.water[i] = ground;
          s.waterline[i] = -1; // below the keel, never interpolate infinities
          continue;
        }
      }
      s.water[i] = level;
      s.waterline[i] = level;
      const keel = pose.y + u * pose.pitch - BOAT.draft + BOAT.rocker * (u / HALF) ** 2;
      immersed += Math.max(0, Math.min(1, (level - keel) / BOAT.draft));
    }
    s.immersion = immersed / 9;
    return s.water;
  }

  // A shove (a cat landing aboard): drops the hull and rocks it.
  function nudge(down = 0.15, roll = 0, pitch = 0) {
    s.vy -= down;
    s.vr += roll;
    s.vp += pitch;
  }

  return { state: s, events, contact, place, step, nudge, sampleWater, local: (u, v) => ({ ...local(u, v) }), probe: (x, z, h) => probe(x, z, h, levelAt(x, z) - BOAT.draft) };
}

const STILL = { level: 0, flowX: 0, flowZ: 0, breaking: 0 };

function clamp(v, a, b) {
  return Math.min(b, Math.max(a, v));
}
function smooth(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
function wrap(a) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

// Whether the bed at (x, z) is a boulder (or a landmark's tile) rather than
// the sand or the seabed.
export function rockyAt(x, z, b) {
  const inland = shoreDistance(x, z);
  const sand = inland < 0 ? Math.max(groundHeight(x, z), -seabedDepth(-inland, shoreAlong(x, z))) : groundHeight(x, z);
  return b > sand + 0.03;
}

// Where the boat waits off a beach point (x, z): the nearest spot seaward
// of it with water enough under the whole keel, no boulder or landmark
// solid within `margin` metres of the hull, and (given `from`, the boat's
// logs) a straight run from there that passes over no boulder or solid, so
// its launch glides clear. Bow toward the beach, as if its painter were
// made fast ashore. Prefers straight out and close in; null if none.
// `clear`: water under the keel at mean level, enough for the swell's
// troughs (to ~0.4 m below the mean in a fresh breeze); with less, the keel
// touched the sand in each trough, and the bed shoved the boat out past
// its painter.
export function findMooring(x, z, bed, { clear = 0.18, solids = null, from = null, margin = 2.5 } = {}) {
  const theta = Math.atan2(z - ISLAND.z, x - ISLAND.x);
  const candidates = [];
  for (let off = 4; off <= 20; off += 0.5)
    for (let turn = -0.4; turn <= 0.4001; turn += 0.02) candidates.push([off + Math.abs(turn) * 60, off, theta + turn]);
  candidates.sort((a, b) => a[0] - b[0]);
  const blocked = (qx, qz) => rockyAt(qx, qz, bed(qx, qz)) || (solids && solids.touches(qx, 0.5, qz, 0.35));
  for (const [, off, a] of candidates) {
    const r = shoreRadius(a) + off;
    const px = ISLAND.x + Math.cos(a) * r, pz = ISLAND.z + Math.sin(a) * r;
    const heading = Math.atan2(-Math.cos(a), -Math.sin(a));
    const fx = Math.sin(heading), fz = Math.cos(heading);
    let ok = true;
    for (const u of [-HALF - 1, -HALF, -HALF / 2, 0, HALF / 2, HALF, HALF + 0.8]) {
      for (const v of [-1.1, 0, 1.1]) {
        const qx = px + fx * u + fz * v, qz = pz + fz * u - fx * v;
        if (bed(qx, qz) > -BOAT.draft - clear || shoreDistance(qx, qz) > -1) ok = false;
      }
      if (!ok) break;
    }
    // Clear water round it.
    for (let u = -HALF - margin; ok && u <= HALF + margin + 1e-6; u += 1)
      for (let v = -0.8 - margin; v <= 0.8 + margin + 1e-6; v += 1) {
        if (blocked(px + fx * u + fz * v, pz + fz * u - fx * v)) {
          ok = false;
          break;
        }
      }
    // And a clear run from the logs (past their own few metres).
    if (ok && from) {
      const dx = px - from.x, dz = pz - from.z;
      const L = Math.hypot(dx, dz) || 1;
      const sx = -dz / L, sz = dx / L;
      for (let t = 3; ok && t <= L; t += 0.5)
        for (const v of [-1, 0, 1]) {
          const qx = from.x + (dx / L) * t + sx * v, qz = from.z + (dz / L) * t + sz * v;
          if (blocked(qx, qz)) {
            ok = false;
            break;
          }
        }
    }
    if (ok) return { x: px, z: pz, heading };
  }
  return null;
}
