import * as THREE from "three";
import { groundHeight } from "./terrain.js";
import { box, capsule, cylinder, setCapsule } from "./blockers.js";
import { seededRandom } from "./random.js";
import { part, merge, sweep, lathe, place, smooth01, srgb, staticMesh, glowMaterial, prop, NET_ORDER } from "./place-kit.js";
import { heightTile, discTile, timberTile, stillWater } from "./place-kit.js";
import { POOL } from "./place-rocks.js";
import { HULL, hullPoint as boatPoint, halfBreadth, outerColour } from "./boat-forms.js";
import { restPose } from "./boat-launch.js";

// The smaller places: a fisherman's upturned boat with its gear and a
// lantern that burns at night; the trig beacon on the summit cairn; and a
// tidal rock pool in a granite shelf, alive with anemones, urchins,
// starfish and klipfish.
//
// Local frames: x, z relative to the place's centre; y absolute.

const frameOf = (φ) => {
  const fx = Math.sin(φ), fz = Math.cos(φ), rx = Math.cos(φ), rz = -Math.sin(φ);
  return { fx, fz, rx, rz, at: (u, v) => [u * fx + v * rx, u * fz + v * rz] };
};

// ---- The fisherman's boat ----------------------------------------------------

const ANTIFOUL = srgb("#6e3426");
const DRIFTWOOD = srgb("#80786c");
const LANTERN = new THREE.Color(3.2, 1.75, 0.6);

// The two driftwood logs the upturned boat rests on (coast x, y, z; their
// radius LOG_R): the prop draws and tiles them, and the launch
// (boat-ride.js) slides the hull over them, not through them.
export const LOG_R = 0.12;
export function boatLogs(p) {
  const { at } = frameOf(p.facing);
  const ground = (x, z) => groundHeight(p.x + x, p.z + z);
  const { point } = restFrame(p);
  // Under the gunwale at each log's station.
  const gunwale = (s) => Math.min(point(s, 1, -1)[1], point(s, 1, 1)[1]);
  return [-0.62, 0.55].map((s) => [-1.3, -0.4, 0.4, 1.3].map((v) => {
    const [x, z] = at(s * HULL.half + v * 0.12, v);
    return { x: p.x + x, y: Math.max(ground(x, z) + 0.06, gunwale(s) - LOG_R - 0.01), z: p.z + z };
  }));
}

// The upturned hull's frame on its logs (boat-launch.js restPose, in the
// place's local x, z): the afloat boat's own hull form (boat-forms.js),
// so the two are one boat and nothing changes shape or jumps when the
// cat pushes it off. point(s, t, side) → local [x, y, z]; toHull(q) the
// inverse, for painting.
function restFrame(p) {
  const rest = restPose(p);
  const m = new THREE.Matrix4().compose(new THREE.Vector3(0, rest.y, 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(-rest.pitch, rest.heading, -rest.roll, "YXZ")), new THREE.Vector3(1, 1, 1));
  const inv = m.clone().invert();
  const v = new THREE.Vector3();
  const q = [0, 0, 0];
  return {
    point(s, t, side) {
      boatPoint(s, t, side, q);
      v.set(q[0], q[1], q[2]).applyMatrix4(m);
      return [v.x, v.y, v.z];
    },
    toHull(x, y, z) {
      return v.set(x, y, z).applyMatrix4(inv);
    },
  };
}
// The girth (0 keel … 1 gunwale) at which the skin at station s is
// `across` out from the centreline, or at height y (hull frame).
function girthAt(s, value, axis) {
  const q = [0, 0, 0];
  let lo = 0, hi = 1;
  for (let i = 0; i < 22; i++) {
    const mid = (lo + hi) / 2;
    boatPoint(s, mid, 1, q);
    if (q[axis] < value) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export function buildBoat(p, materials, { light = false, seed = 1 } = {}) {
  const random = seededRandom((seed ^ 0xb0a7) >>> 0 || 1);
  const { fx, fz, rx, rz, at } = frameOf(p.facing);
  const ground = (x, z) => groundHeight(p.x + x, p.z + z);
  const anchor = (q) => ground(q.x, q.z);
  const wood = [], woodFar = [], paint = [], net = [], glow = [];
  // boat: the hull (and the oar across it) is its own mesh, so it can leave
  // when the boat gift launches it (boat.js); hullFar its far level.
  const hullParts = [], hullFar = [];
  const trunks = [];
  const lowTiles = [];
  // solid: the hull and traps the camera keeps out of (blockers.js).
  const blockers = [];
  const L = 2 * HULL.half;
  // The upturned hull on its logs: the afloat boat's own skin and paint,
  // in the pose the launch starts from (restFrame).
  const frame = restFrame(p);
  const hullPoint = frame.point;
  const hull = (ns, nt) => {
    const positions = [], index = [];
    for (const side of [-1, 1]) {
      const o = positions.length / 3;
      for (let i = 0; i <= ns; i++)
        for (let j = 0; j <= nt; j++) positions.push(...hullPoint(-1 + (2 * i) / ns, j / nt, side));
      for (let i = 0; i < ns; i++)
        for (let j = 0; j < nt; j++) {
          const a = o + i * (nt + 1) + j, b = a + 1, c = a + nt + 1, d = c + 1;
          if (side > 0) index.push(a, b, c, b, d, c);
          else index.push(a, c, b, b, c, d);
        }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    g.setIndex(index);
    g.computeVertexNormals();
    return g;
  };
  const hullColour = (q, n, out) => {
    const h = frame.toHull(q.x, q.y, q.z);
    const s = Math.max(-1, Math.min(1, h.z / HULL.half));
    const t = girthAt(s, h.y, 1);
    return outerColour(t, Math.min(HULL.strakes - 1, Math.floor(t * HULL.strakes)), h.y, s, out);
  };
  // Darker where the gunwale nears the sand.
  const shadeUnder = (q) => 0.4 * (1 - smooth01(anchor(q) + 0.05, anchor(q) + 0.45, q.y));
  hullParts.push(part(hull(light ? 18 : 28, light ? 18 : 30), { colour: hullColour, shade: shadeUnder, anchor })); // boat:
  hullFar.push(part(hull(10, 6), { colour: hullColour, anchor })); // boat:
  // Transom: a flat board closing the stern.
  {
    const positions = [];
    const n = 8;
    for (let j = 0; j < n; j++) {
      const t0 = j / n, t1 = (j + 1) / n;
      const p0 = hullPoint(-1, t0, -1), p1 = hullPoint(-1, t0, 1), p2 = hullPoint(-1, t1, -1), p3 = hullPoint(-1, t1, 1);
      positions.push(...p0, ...p2, ...p1, ...p1, ...p2, ...p3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    g.computeVertexNormals();
    hullParts.push(part(g, { colour: hullColour, anchor })); // boat:
  }
  // Keel strip along the top, stem at the bow.
  {
    const pts = [];
    for (let k = 0; k <= 10; k++) {
      const [x, y, z] = hullPoint(-1 + k / 5, 0, 1);
      pts.push(new THREE.Vector3(x, y + 0.03, z));
    }
    hullParts.push(part(sweep(pts, pts.map(() => [0.035, 0.05]), 4), { colour: ANTIFOUL })); // boat:
  }
  // Two driftwood logs it rests on.
  for (const log of boatLogs(p)) {
    const pts = log.map((q) => new THREE.Vector3(q.x - p.x, q.y, q.z - p.z));
    wood.push(part(sweep(pts, [0.12, 0.13, 0.12, 0.1], light ? 6 : 8), { colour: DRIFTWOOD, anchor }));
    // Wedge the bearer on uneven sand. Its upper contact is set by
    // the gunwale, which can leave the downhill log hanging in air.
    for (const i of [1, 2]) {
      const q = pts[i], base = ground(q.x, q.z);
      if (q.y - base <= LOG_R) continue;
      const foot = new THREE.Vector3(q.x, base - 0.09, q.z);
      const chock = part(sweep([foot, q], [0.17, 0.105], 6), { colour: DRIFTWOOD, anchor });
      wood.push(chock);
      woodFar.push(chock);
    }
    // solid: the cat walked through the logs' ends; now it steps up on them.
    lowTiles.push(timberTile(log, LOG_R));
    woodFar.push(part(sweep(pts, [0.12, 0.13, 0.12, 0.1], 4), { colour: DRIFTWOOD, anchor }));
  }
  // (Oars, a rope coil and orange floats were cut: clutter round the boat
  // that read as props, not gear.)
  // Crayfish traps: a slatted base ring, netting, a top hoop and the
  // entrance funnel; one stacked on another.
  const trap = (u, v, lift, tilt) => {
    const [x, z] = at(u, v);
    // Sat on the slope of the sand, not level on its centre point (the
    // downhill side of the ring floated a hand clear on a steep beach).
    const gx = ground(x + 0.3, z) - ground(x - 0.3, z), gz = ground(x, z + 0.3) - ground(x, z - 0.3);
    const up = new THREE.Vector3(-gx / 0.6, 1, -gz / 0.6).normalize();
    const y = ground(x, z) - 0.02 + lift;
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), up)
      .multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, random() * Math.PI, tilt)));
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(1, 1, 1));
    wood.push(part(new THREE.CylinderGeometry(0.42, 0.42, 0.06, 14, 1, false), { matrix: m.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0.03, 0)), colour: DRIFTWOOD, anchor }));
    paint.push(part(new THREE.TorusGeometry(0.4, 0.014, 4, 18), { matrix: m.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0.42, 0)).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2)), colour: srgb("#3b3a36") }));
    net.push(part(lathe([[0.41, 0.05], [0.41, 0.42], [0.14, 0.44], [0.1, 0.3]], 14), { matrix: m, colour: srgb("#2c3a34") }));
    // solid: a coarse trap in the far level too: they vanished at 40 m.
    woodFar.push(part(lathe([[0.42, 0.0], [0.41, 0.42], [0.12, 0.44]], 6), { matrix: m, colour: srgb("#2c3a34"), anchor }));
    // solid: a trap to hop onto or jump over (a stack of two to stop at).
    lowTiles.push(discTile(p.x + x, p.z + z, 0.42, y + 0.45));
    if (lift === 0) blockers.push(cylinder(p.x + x, p.z + z, 0.44, y - 0.1, y + 0.95, { body: false, liftOver: true }));
  };
  trap(-0.3, -2.0, 0, 0);
  trap(-0.3, -2.0, 0.47, 0.06);
  trap(1.0, -2.3, 0, 0.05);
  // The lantern: a hurricane lamp hung from a driftwood post.
  const [lx, lz] = at(-1.9, 1.2);
  const postBase = new THREE.Vector3(lx, ground(lx, lz) - 0.3, lz);
  const postTop = new THREE.Vector3(lx + 0.05, ground(lx, lz) + 1.55, lz + 0.03);
  wood.push(part(sweep([postBase, postTop.clone().lerp(postBase, 0.5), postTop], [0.07, 0.06, 0.05], 6), { colour: DRIFTWOOD, anchor }));
  const [ax, az] = at(-1.9 + 0.32, 1.2);
  const ARM = 0.025;
  const armStart = postTop.clone().add(new THREE.Vector3(0, -0.1, 0));
  const armEnd = new THREE.Vector3(ax, postTop.y - 0.06, az);
  wood.push(part(sweep([armStart, armEnd], [0.03, ARM], 4), { colour: DRIFTWOOD }));
  // Hung from the arm's underside a little in from its end, its globe
  // 0.42 m under the post's top.
  const hook = armEnd.clone().lerp(armStart, 0.1);
  hook.y -= ARM;
  const lantern = hurricaneLantern(paint, hook, { hang: hook.y - (postTop.y - 0.42) });
  const lamp = lantern.centre;
  glow.push(part(lantern.globe.geometry, { matrix: lantern.globe.matrix, colour: LANTERN }));
  trunks.push({ x: p.x + lx, z: p.z + lz, r: 0.1 });
  // The lamp's pool of light on the sand and the boat's flank: a small
  // ground-hugging disc, additive, fading with distance from the lamp.
  const pool = lightPool(lamp, 3.2, ground);
  pool.place(p.x, p.z);

  const near = new THREE.Group();
  near.add(staticMesh(merge(wood), materials.timber), staticMesh(merge(paint), materials.limewash), Object.assign(staticMesh(merge(net), materials.net), { renderOrder: NET_ORDER }), staticMesh(merge(glow), materials.glow, { cast: false }));
  const far = new THREE.Group();
  far.add(staticMesh(merge(woodFar), materials.timber));
  // boat: the hull's meshes, near and far.
  const hullNear = staticMesh(merge(hullParts), materials.timber), hullFarMesh = staticMesh(merge(hullFar), materials.timber);
  near.add(hullNear);
  far.add(hullFarMesh);
  const hullBlockers = [];
  // The upturned hull to the camera: two capsules along the keel, as wide
  // as the beam and topped at the keel (the cat stands on it by the tile).
  {
    const keelPoint = (s) => {
      const [x, y, z] = hullPoint(s, 0, 1);
      return { x: p.x + x, y: y - 0.72, z: p.z + z };
    };
    hullBlockers.push(capsule(keelPoint(-0.6), keelPoint(0), 0.72, { body: false, liftOver: true }), capsule(keelPoint(0), keelPoint(0.55), 0.72, { body: false, liftOver: true })); // boat:
    blockers.push(...hullBlockers);
  }
  // The hull's back to stand on; a cat will.
  const domes = [heightTile(p.x, p.z, L / 2 + 0.3, 0.08, (x, z) => {
    const lx2 = x - p.x, lz2 = z - p.z;
    const u = lx2 * fx + lz2 * fz, v = lx2 * rx + lz2 * rz;
    const s = u / (L / 2);
    if (Math.abs(s) > 1) return -Infinity;
    if (Math.abs(v) > halfBreadth(s)) return -Infinity;
    // The skin where it is |v| out from the keel line, upturned.
    return hullPoint(s, girthAt(s, Math.abs(v), 0), 1)[1] + 0.02;
  })];
  return prop({
    // solid: no cull. Gone at 80 m, the hull popped out of the cove in
    // plain view; its far level is one draw of a few hundred triangles.
    lod: { near, far, farDistance: 40 },
    surfaces: { trunks, tiles: [...domes, ...lowTiles], solids: blockers },
    // boat: launch() takes the hull off its logs for good (boat.js then
    // draws the boat): its meshes hide, its camera solids sink out of
    // reach (static blockers cannot be removed) and its standing tile goes.
    hull: {
      launch() {
        hullNear.visible = hullFarMesh.visible = false;
        for (const c of hullBlockers) setCapsule(c, c.ax, -100, c.az, c.bx, -100, c.bz, 0.01);
        domes[0].heights.fill(-Infinity);
      },
    },
    lights: [{ kind: "lantern", x: p.x + lamp.x, y: lamp.y, z: p.z + lamp.z, size: 1.5, colour: [1.0, 0.6, 0.24], flicker: true }],
    // waking.js: the boat's gift is kindled in its lantern on the post.
    waking: [p.x + lamp.x, lamp.y, p.z + lamp.z],
    extra: pool.mesh,
    update({ time, lit }) {
      pool.update(time, lit);
    },
  });
}

const POOL_VERTEX = /* glsl */ `
varying float vFall;
uniform vec3 lamp;
void main() {
  vec4 world = modelMatrix * vec4( position, 1.0 );
  float d = length( world.xyz - lamp );
  vFall = 1.0 / ( 1.0 + d * d * 2.4 ) * ( 1.0 - smoothstep( 0.8, 3.1, length( world.xz - lamp.xz ) ) );
  gl_Position = projectionMatrix * viewMatrix * world;
}`;
const POOL_FRAGMENT = /* glsl */ `
uniform vec3 glowColour;
uniform float strength;
varying float vFall;
void main() {
  gl_FragColor = vec4( glowColour * vFall * strength, 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// A pool of lamplight on the ground round `lamp` (local coast x, z; y
// absolute): a small grid draped 3 cm over the sand, in the land group.
function lightPool(lamp, radius, ground) {
  const n = 12;
  const positions = [];
  const index = [];
  for (let j = 0; j <= n; j++)
    for (let i = 0; i <= n; i++) {
      const x = lamp.x + (i / n - 0.5) * 2 * radius, z = lamp.z + (j / n - 0.5) * 2 * radius;
      positions.push(x, ground(x, z) + 0.035, z);
      if (i < n && j < n) {
        const a = j * (n + 1) + i;
        index.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2);
      }
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  const uniforms = { lamp: { value: new THREE.Vector3() }, strength: { value: 0 } };
  const material = glowMaterial({ colour: [1.0, 0.55, 0.2], vertex: POOL_VERTEX, fragment: POOL_FRAGMENT, uniforms });
  material.polygonOffset = true;
  material.polygonOffsetFactor = -2;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 9;
  mesh.visible = false;
  return {
    mesh,
    place(px, pz) {
      // Into the land group's coordinates: offset by the place's centre.
      mesh.position.set(px, 0, pz);
      mesh.updateMatrix();
      mesh.updateMatrixWorld(true);
      uniforms.lamp.value.set(px + lamp.x, lamp.y, -(pz + lamp.z));
    },
    update(time, lit) {
      mesh.visible = lit > 0.01;
      uniforms.strength.value = lit * (0.55 + 0.04 * Math.sin(time * 13) + 0.03 * Math.sin(time * 31));
    },
  };
}

// ---- The trig beacon -----------------------------------------------------------

// A South African trig beacon: a white concrete pillar 1.2 m tall with
// four black sheet-iron vanes on a short pole, on a cairn of angular
// local granite laid in three steps (35 cm risers: a cat's hop each), so
// the cairn is a staircase to the island's highest seat. It carries no
// lamp.
export const CAIRN = { steps: 3, rise: 0.35, base: 1.5, inset: 0.48 };

export function buildBeacon(p, materials, { light = false, seed = 1 } = {}) {
  const random = seededRandom((seed ^ 0xbeac0) >>> 0 || 1);
  const φ = p.facing;
  const { at } = frameOf(φ);
  const ground = (x, z) => groundHeight(p.x + x, p.z + z);
  let lo = Infinity, hi = -Infinity;
  for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) {
    const g = ground(...at((i / 4) * CAIRN.base, (j / 4) * CAIRN.base));
    lo = Math.min(lo, g); hi = Math.max(hi, g);
  }
  const g0 = ground(0, 0);
  const rubble = [], rubbleFar = [], white = [], vanes = [];
  const GRANITE = srgb("#a39a8c");
  const tread = [];
  // Each step: a ring of blocky stones round its edge on a core of the
  // same, the next step set back by `inset`.
  for (let k = 0; k < CAIRN.steps; k++) {
    const half = CAIRN.base - k * CAIRN.inset;
    const top = g0 + (k + 1) * CAIRN.rise;
    const bottom = k === 0 ? lo - 0.3 : top - CAIRN.rise - 0.05;
    tread.push({ half, top });
    // The core: hidden but for the tread between this step's stones and
    // the next step.
    rubble.push(part(new THREE.BoxGeometry(half * 2 - 0.3, top - 0.02 - bottom, half * 2 - 0.3), { matrix: frame(at, 0, (top - 0.02 + bottom) / 2, 0, φ), colour: GRANITE.clone().multiplyScalar(0.92), anchor: (q) => ground(q.x, q.z) }));
    rubbleFar.push(part(new THREE.BoxGeometry(half * 2, top - bottom, half * 2), { matrix: frame(at, 0, (top + bottom) / 2, 0, φ), colour: GRANITE }));
    const per = Math.max(2, Math.round((half * 2) / 0.55));
    for (let s = 0; s < 4; s++)
      for (let i = 0; i < per; i++) {
        const along = -half + ((i + 0.5) / per) * half * 2;
        const [u, v] = [[along, half - 0.22], [half - 0.22, -along], [-along, -half + 0.22], [-half + 0.22, along]][s];
        const j = random();
        const w = (half * 2) / per - 0.04 - j * 0.09;
        const h = top - bottom - random() * 0.07;
        rubble.push(part(new THREE.BoxGeometry(w, h, 0.44 + random() * 0.06), {
          matrix: frame(at, u, bottom + h / 2 + (random() - 0.5) * 0.02, v, φ + (s + 1) * Math.PI / 2 + (random() - 0.5) * 0.16, (random() - 0.5) * 0.09),
          colour: GRANITE.clone().multiplyScalar(0.72 + random() * 0.45),
          anchor: (q) => ground(q.x, q.z),
        }));
      }
  }
  const top = g0 + CAIRN.steps * CAIRN.rise;
  // The pillar: tapering a little, a bronze survey disc let into its top.
  const pillar = lathe([[0.17, top - 0.05], [0.17, top + 0.06], [0.15, top + 0.08], [0.13, top + 1.2], [0.0, top + 1.21]], 4, Math.PI / 4);
  white.push(part(pillar, { matrix: place(0, 0, 0, { yaw: φ }), colour: srgb("#d4d0c6"), weep: (q) => 0.6 * smooth01(top + 0.6, top + 1.2, q.y) }));
  vanes.push(part(new THREE.CylinderGeometry(0.03, 0.03, 0.9, 6), { matrix: place(0, top + 1.6, 0), colour: srgb("#1d1b1a") }));
  for (let k = 0; k < 4; k++) {
    const a = φ + (k * Math.PI) / 2;
    vanes.push(part(new THREE.BoxGeometry(0.012, 0.5, 0.32), { matrix: place(Math.sin(a) * 0.19, top + 1.75, Math.cos(a) * 0.19, { yaw: a }), colour: srgb("#161514") }));
  }
  const near = new THREE.Group();
  near.add(staticMesh(merge(rubble), materials.rubble), staticMesh(merge(white), materials.limewash), staticMesh(merge(vanes), materials.rust));
  const far = new THREE.Group();
  far.add(staticMesh(merge(rubbleFar), materials.rubble), staticMesh(part(lathe([[0.17, top], [0.13, top + 1.2], [0, top + 1.21]], 4, Math.PI / 4), { matrix: place(0, 0, 0, { yaw: φ }), colour: srgb("#d4d0c6") }), materials.limewash));

  // The steps to stand on; the pillar to walk round.
  const { fx, fz, rx, rz } = frameOf(φ);
  const tile = heightTile(p.x, p.z, CAIRN.base * 1.5, 0.06, (x, z) => {
    const lx = x - p.x, lz = z - p.z;
    const u = lx * fx + lz * fz, v = lx * rx + lz * rz;
    let h = -Infinity;
    for (const t of tread) if (Math.abs(u) <= t.half && Math.abs(v) <= t.half) h = t.top;
    return h;
  });
  const [sx, sz] = at(CAIRN.base - 2 * CAIRN.inset - 0.25, 0);
  return prop({
    lod: { near, far, farDistance: 45 },
    surfaces: {
      trunks: [{ x: p.x, z: p.z, r: 0.2 }],
      tiles: [tile],
      solids: [
        box(p.x, p.z, φ, CAIRN.base, CAIRN.base, lo - 0.4, g0 + CAIRN.rise, { body: false }),
        box(p.x, p.z, φ, CAIRN.base - CAIRN.inset, CAIRN.base - CAIRN.inset, lo - 0.4, g0 + 2 * CAIRN.rise, { body: false }),
        box(p.x, p.z, φ, CAIRN.base - 2 * CAIRN.inset, CAIRN.base - 2 * CAIRN.inset, lo - 0.4, top, { body: false }),
        cylinder(p.x, p.z, 0.2, top, top + 2.1, { body: false, above: true }),
      ],
    },
    affordances: [
      { id: "beacon-top", kind: "sit-near", x: p.x + sx, y: top, z: p.z + sz, r: 0.6, facing: φ, hint: "the cairn is a staircase" },
    ],
  });
}

// A transform in a place's (u, v) frame: `at` from frameOf, yaw about y,
// a little roll.
function frame(at, u, y, v, yaw, roll = 0) {
  const [x, z] = at(u, v);
  return place(x, y, z, { yaw, roll });
}

// ---- The rock pool ---------------------------------------------------------------

export function buildPool(p, materials, { light = false, seed = 1 } = {}) {
  const random = seededRandom((seed ^ 0x9001) >>> 0 || 1);
  const ground = (x, z) => groundHeight(p.x + x, p.z + z);
  let gmax = -Infinity, gmin = Infinity;
  for (let a = 0; a < 16; a++) for (const r of [0, 1.5, 3]) {
    const h = ground(Math.cos(a / 16 * 6.283) * r, Math.sin(a / 16 * 6.283) * r);
    gmax = Math.max(gmax, h);
    gmin = Math.min(gmin, h);
  }
  const shelf = gmax + 0.48; // top of the granite shelf
  const floor = gmax + 0.12; // the basin's floor
  const level = shelf - 0.07; // still water
  const wob = (a, k) => Math.sin(a * 3 + k) * 0.18 + Math.sin(a * 5 + k * 2.3) * 0.1 + Math.sin(a * 9 + k) * 0.05;
  const basinR = (a) => POOL.basin + wob(a, 1.3);
  // The basin is a bowl, not a tub: 0.29 m of water in the middle (a cat
  // swims there), shelving to 0.15 m under the wall (it wades).
  const floorAt = (r, a) => floor + 0.14 * smooth01(0.3, 1, r / (basinR(a) - 0.12));
  const outerR = (a) => POOL.shelf + wob(a, 4.1) * 1.2;
  // Height of the shelf at (r, a): the floor, the basin wall, the worn top,
  // and the outer flank running down under the sand.
  // The rim is not a moulded tub: two joint cracks run across it (granite
  // splits along its sheeting joints) and on the sea side the water has
  // worn a spill notch down nearly to its level.
  const gsx = ground(0.5, 0) - ground(-0.5, 0), gsz = ground(0, 0.5) - ground(0, -0.5);
  const seaward = Math.atan2(-gsz, -gsx);
  const cracks = [seaward + 1.9 + random() * 0.4, seaward - 2.0 - random() * 0.5];
  const angular = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  const cut = (r, a) => {
    const rb = basinR(a);
    if (r < rb - 0.05) return 0;
    let d = 0;
    const notch = angular(a, seaward) * r;
    d = Math.max(d, (shelf - level + 0.015) * (1 - smooth01(0.16, 0.34, notch)));
    for (const c of cracks) d = Math.max(d, 0.13 * (1 - smooth01(0.02, 0.07, angular(a, c) * r)));
    return d * smooth01(rb - 0.05, rb + 0.08, r);
  };
  const height = (r, a) => {
    const rb = basinR(a), ro = outerR(a);
    if (r < rb - 0.12) return floorAt(r, a);
    const foot = floorAt(rb - 0.12, a);
    if (r < rb + 0.12) return foot + (shelf - cut(r, a) - foot) * smooth01(rb - 0.12, rb + 0.12, r);
    if (r < ro - 0.5) return shelf + Math.sin(a * 7 + r * 3) * 0.04 + Math.sin(a * 13 + r * 5) * 0.025 + Math.sin(a * 23 - r * 7) * 0.012 - 0.06 * smooth01(rb, ro, r) - cut(r, a);
    return shelf - 0.06 - cut(r, a) + (gmin - 0.35 - shelf) * smooth01(ro - 0.5, ro + 0.25, r);
  };
  // The shelf: a polar grid from the basin wall outward, with extra spokes
  // either side of each crack and the notch so they stay sharp.
  const radial = light ? 40 : 64, rings = 14;
  const spokes = [];
  for (let j = 0; j < radial; j++) spokes.push((j / radial) * Math.PI * 2);
  const wrap = (a) => ((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  for (const c of cracks) for (const d of [-0.025, -0.012, 0, 0.012, 0.025]) spokes.push(wrap(c + d));
  for (const d of [-0.11, -0.07, -0.035, 0, 0.035, 0.07, 0.11]) spokes.push(wrap(seaward + d));
  spokes.sort((x, y) => x - y);
  const positions = [], index = [];
  for (let i = 0; i <= rings; i++)
    for (let j = 0; j < spokes.length; j++) {
      const a = spokes[j];
      const rb = basinR(a) - 0.2, ro = outerR(a) + 0.3;
      const r = rb + (ro - rb) * (i / rings) ** 0.9;
      positions.push(Math.cos(a) * r, height(r, a), Math.sin(a) * r);
    }
  const n = spokes.length;
  for (let i = 0; i < rings; i++)
    for (let j = 0; j < n; j++) {
      const a = i * n + j, b = i * n + ((j + 1) % n), c = a + n, d = b + n;
      index.push(a, b, c, b, d, c);
    }
  const shelfGeometry = new THREE.BufferGeometry();
  shelfGeometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  shelfGeometry.setIndex(index);
  shelfGeometry.computeVertexNormals();
  const stone = [part(shelfGeometry, { colour: srgb("#6f6962"), anchor: (q) => ground(q.x, q.z), shade: (q) => 0.4 * (1 - smooth01(floor, shelf, q.y)) })];

  // The basin floor: sand in the hollows, crusts of pink coralline algae
  // on the rock, tufts of green sea lettuce.
  const floorPositions = [];
  const floorIndex = [];
  const fr = 10, fa = light ? 32 : 48;
  floorPositions.push(0, floorAt(0, 0) + 0.01, 0);
  for (let i = 1; i <= fr; i++)
    for (let j = 0; j < fa; j++) {
      const a = (j / fa) * Math.PI * 2;
      const r = (basinR(a) - 0.05) * (i / fr);
      floorPositions.push(Math.cos(a) * r, floorAt(r, a) + 0.01 + Math.sin(a * 4 + r * 5) * 0.012, Math.sin(a) * r);
    }
  for (let j = 0; j < fa; j++) floorIndex.push(0, 1 + ((j + 1) % fa), 1 + j);
  for (let i = 1; i < fr; i++)
    for (let j = 0; j < fa; j++) {
      const a = 1 + (i - 1) * fa + j, b = 1 + (i - 1) * fa + ((j + 1) % fa), c = a + fa, d = b + fa;
      floorIndex.push(a, b, c, b, d, c);
    }
  const floorGeometry = new THREE.BufferGeometry();
  floorGeometry.setAttribute("position", new THREE.Float32BufferAttribute(floorPositions, 3));
  floorGeometry.setIndex(floorIndex);
  floorGeometry.computeVertexNormals();
  const coralline = srgb("#7d5a5a"), sandy = srgb("#7a705c"), lettuce = srgb("#37552a"), dark = srgb("#38342f");
  const life = [part(floorGeometry, {
    colour: (q, n, out) => {
      const k1 = Math.sin(q.x * 11.1 + q.z * 4.3) + Math.sin(q.z * 13.7 - q.x * 3.7) + Math.sin(q.x * 23.0 + q.z * 19.0) * 0.4;
      const k2 = Math.sin(q.x * 17.3 - q.z * 13.1) * 0.5 + Math.sin(q.z * 7.3 + q.x * 2.0 + 1.2);
      const wall = smooth01(0.55, 0.95, Math.hypot(q.x, q.z) / POOL.basin);
      out.copy(dark).lerp(sandy, smooth01(0.2, -0.6, k1) * (1 - wall)).lerp(coralline, smooth01(0.3, 1.2, k1) * 0.7).lerp(lettuce, smooth01(0.8, 1.3, k2) * 0.6);
      // Seen through the water column: bluer and darker.
      out.multiply(new THREE.Color(0.72, 0.86, 0.88));
    },
    shade: 0.3,
  })];
  // Anemones, urchins and starfish on the floor and the basin wall.
  const scatter = (count, fn) => {
    for (let i = 0; i < count; i++) {
      const a = random() * Math.PI * 2;
      const edge = random() < 0.6;
      const r = (basinR(a) - 0.05) * (edge ? 0.75 + random() * 0.2 : random() * 0.7);
      fn(Math.cos(a) * r, floorAt(r, a) + 0.01, Math.sin(a) * r, a, i);
    }
  };
  scatter(light ? 7 : 11, (x, y, z, a, i) => {
    const colour = [srgb("#6e1a20"), srgb("#3a5a36"), srgb("#8c5a66"), srgb("#5e2a22")][i % 4];
    const s = 0.45 + random() * 0.4;
    const m = place(x, y, z, { yaw: random() * 6, sx: s, sy: s, sz: s });
    life.push(part(lathe([[0.05, 0], [0.055, 0.05], [0.06, 0.07], [0.03, 0.075], [0.001, 0.07]], 10), { matrix: m, colour }));
    for (let k = 0; k < 12; k++) {
      const t = (k / 12) * Math.PI * 2;
      const tip = new THREE.Vector3(Math.cos(t) * 0.1, 0.1 + (k % 2) * 0.02, Math.sin(t) * 0.1).applyMatrix4(m);
      const root = new THREE.Vector3(Math.cos(t) * 0.04, 0.07, Math.sin(t) * 0.04).applyMatrix4(m);
      life.push(part(sweep([root, tip], [0.012 * s, 0.004 * s], 3), { colour: colour.clone().lerp(srgb("#d9a0a8"), 0.25) }));
    }
  });
  scatter(light ? 8 : 12, (x, y, z) => {
    const urchin = new THREE.IcosahedronGeometry(0.05, 1);
    const pos = urchin.attributes.position;
    for (let k = 0; k < pos.count; k++) {
      const v = new THREE.Vector3().fromBufferAttribute(pos, k);
      const spike = (Math.sin(k * 12.9898) * 43758.5453) % 1;
      v.multiplyScalar(1 + Math.abs(spike) * 0.9);
      v.y *= 0.75;
      pos.setXYZ(k, v.x, v.y, v.z);
    }
    life.push(part(urchin, { matrix: place(x, y + 0.03, z), colour: random() < 0.5 ? srgb("#2b1b33") : srgb("#3b4a2a") }));
  });
  scatter(light ? 4 : 6, (x, y, z, a, i) => {
    const arms = 5, positions2 = [];
    const R = 0.07 + random() * 0.05, r0 = R * 0.38;
    for (let k = 0; k < arms; k++) {
      const t0 = (k / arms) * Math.PI * 2, t1 = t0 + Math.PI / arms, t2 = t0 + (2 * Math.PI) / arms;
      const c = [0, 0.018, 0];
      const p0 = [Math.cos(t0) * R, 0.004, Math.sin(t0) * R];
      const p1 = [Math.cos(t1) * r0, 0.01, Math.sin(t1) * r0];
      const p2 = [Math.cos(t2) * R, 0.004, Math.sin(t2) * R];
      positions2.push(...c, ...p1, ...p0, ...c, ...p2, ...p1);
    }
    const star = new THREE.BufferGeometry();
    star.setAttribute("position", new THREE.Float32BufferAttribute(positions2, 3));
    star.computeVertexNormals();
    life.push(part(star, { matrix: place(x, y, z, { yaw: random() * 6 }), colour: [srgb("#b9531d"), srgb("#6a2a5e"), srgb("#c27a2a")][i % 3] }));
  });
  // Limpets and a few periwinkles on the shelf top.
  for (let i = 0; i < (light ? 10 : 22); i++) {
    const a = random() * Math.PI * 2;
    const r = basinR(a) + 0.2 + random() * (outerR(a) - basinR(a) - 0.6);
    const y = height(r, a);
    life.push(part(new THREE.ConeGeometry(0.035, 0.025, 7), { matrix: place(Math.cos(a) * r, y + 0.01, Math.sin(a) * r), colour: srgb("#7d776a") }));
  }

  // Still, clear water.
  const waterPositions = [0, level, 0];
  const wa = light ? 32 : 48;
  for (let j = 0; j < wa; j++) {
    const a = (j / wa) * Math.PI * 2;
    const r = basinR(a) + 0.06;
    waterPositions.push(Math.cos(a) * r, level, Math.sin(a) * r);
  }
  const waterIndex = [];
  for (let j = 0; j < wa; j++) waterIndex.push(0, 1 + ((j + 1) % wa), 1 + j);
  const water = new THREE.BufferGeometry();
  water.setAttribute("position", new THREE.Float32BufferAttribute(waterPositions, 3));
  water.setIndex(waterIndex);
  water.computeVertexNormals();
  // The same water as a body the walker wades in and the wake ripples: its
  // edge is the drawn film's.
  const still = stillWater({ id: p.id, x: p.x, z: p.z, level, outline: (a) => basinR(a) + 0.06, ripples: materials.ripples });

  // Klipfish: small, mottled, darting.
  const fishCount = light ? 3 : 5;
  const fishGeometry = new THREE.BufferGeometry();
  fishGeometry.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0.06, 0.012, 0.006, 0, -0.012, 0.006, 0, 0, 0.012, 0.005, 0, -0.004, 0.0, 0, 0, -0.05, 0.016, 0.004, -0.065, -0.016, 0.004, -0.065], 3));
  fishGeometry.setIndex([0, 1, 3, 0, 3, 2, 0, 4, 1, 0, 2, 4, 1, 5, 3, 3, 5, 2, 1, 4, 5, 2, 5, 4, 5, 6, 7, 5, 7, 6]);
  fishGeometry.computeVertexNormals();
  const fishMaterial = materials.limewash;
  const fish = new THREE.InstancedMesh(fishGeometry, fishMaterial, fishCount);
  fishGeometry.setAttribute("color", new THREE.Float32BufferAttribute(new Array(8).fill(0).flatMap(() => [0.34, 0.3, 0.2]), 3));
  fish.frustumCulled = false;
  const swimmers = Array.from({ length: fishCount }, (_, i) => ({
    a: random() * 6.28, r: 0.4 + random() * 0.8, speed: 0.3 + random() * 0.4, dart: 0, phase: random() * 10, dir: random() < 0.5 ? 1 : -1, y: floor + 0.06 + random() * 0.15, i,
  }));
  const o = new THREE.Object3D();

  const near = new THREE.Group();
  near.add(staticMesh(merge(stone), materials.rubble), staticMesh(merge(life), materials.limewash, { cast: false }), fish);
  near.add(staticMesh(water, materials.water, { cast: false, receive: false }));
  const far = new THREE.Group();
  far.add(staticMesh(part(shelfGeometry.clone(), { colour: srgb("#6f6962"), anchor: (q) => ground(q.x, q.z) }), materials.rubble));

  const domes = [heightTile(p.x, p.z, POOL.shelf + 0.9, 0.08, (x, z) => {
    const lx = x - p.x, lz = z - p.z;
    const r = Math.hypot(lx, lz), a = Math.atan2(lz, lx);
    if (r > outerR(a) + 0.2) return -Infinity;
    return height(r, a);
  })];
  let last = 0;
  return prop({
    // waking.js: the sea folk's light, under the still water over the
    // basin's floor.
    waking: [p.x, floor + 0.12, p.z],
    // solid: culled where the fog has the shelf (it popped at 70 m).
    lod: { near, far, farDistance: 30, cullDistance: 115 },
    // solid: the camera keeps above the pool's still water (it slid under
    // the surface and saw it as a flat green board).
    surfaces: { tiles: domes, waters: [still], solids: [cylinder(p.x, p.z, POOL.basin + 0.15, floor - 0.3, level + 0.05, { body: false })] },
    affordances: (() => {
      // The rim on the landward side, looking into the water: where a cat
      // sits still and the anemones and klipfish come back.
      const a = seaward + Math.PI, r = basinR(a) + 0.35;
      return [{ id: "pool-rim", kind: "sit-near", x: p.x + Math.cos(a) * r, y: height(r, a), z: p.z + Math.sin(a) * r, r: 0.9, facing: Math.atan2(-Math.cos(a), -Math.sin(a)), hint: "anemones close as a paw comes near" }];
    })(),
    update({ time, eye, pose }) {
      if (!eye || Math.hypot(eye[0] - p.x, eye[2] - p.z) > 22) return;
      const dt = Math.min(0.1, Math.max(0, time - last));
      last = time;
      // A cat at the rim scatters them to the far side.
      const cx = pose ? pose.x - p.x : 99, cz = pose ? pose.z - p.z : 99;
      const near2 = Math.hypot(cx, cz) < POOL.basin + 0.8;
      const away = Math.atan2(-cz, -cx);
      for (const f of swimmers) {
        f.phase -= dt;
        if (f.phase < 0) {
          f.dart = 1;
          f.phase = 1.5 + Math.sin(f.i * 7 + time) * 1.2 + 1.3;
          f.dir = Math.sin(time * 3.1 + f.i) > 0 ? 1 : -1;
        }
        f.dart = Math.max(0, f.dart - dt * 2.5);
        const speed = f.speed * (0.15 + f.dart * 3);
        f.a += (speed / f.r) * f.dir * dt;
        if (near2) f.a += Math.sin(away - f.a) * dt * 2;
        const rr = Math.min(f.r, basinR(f.a) - 0.25);
        o.position.set(Math.cos(f.a) * rr, Math.max(f.y, floorAt(rr, f.a) + 0.045), Math.sin(f.a) * rr);
        o.rotation.set(0, -f.a - (f.dir > 0 ? 0 : Math.PI), Math.sin(time * 9 + f.i) * 0.15 * (0.3 + f.dart));
        o.updateMatrix();
        fish.setMatrixAt(f.i, o.matrix);
      }
      fish.instanceMatrix.needsUpdate = true;
    },
  });
}

// A hurricane lantern (a glass globe in a wire guard under a vented cap, on
// a tin font), hung by its bail on a short chain from `hook`, the underside
// of whatever it hangs from, `hang` metres above the globe's middle. The
// boat's lamp and the home lantern are both this one form.
//
// Every piece is placed from one column of stations up the lamp's axis, so
// each meets the next by construction rather than by tuned offsets (the
// boat's lamp was built from its own numbers and came out as three pieces
// 5 to 10 cm apart): the font's top is the globe's foot, the cap's rim its
// shoulder, the guard wires run from the font's rim to the cap's, the bail
// stands on the cap's crown and the chain runs from the bail to the hook.
// Tin parts go into `tin`; returns the lamp's centre and its globe (a
// geometry and matrix, for the caller's glass or glow).
// (The wires stand at the cap's rim, inside the font's and just clear of
// the glass.)
const LAMP = { globe: 0.1, shoulder: 0.12, font: 0.06, cap: 0.08, crown: 0.035, wire: 0.1, bail: 0.06, gauge: 0.006 };
export function hurricaneLantern(tin, hook, { hang = 0.42, segments = 10, colour = srgb("#26241f") } = {}) {
  const L = LAMP;
  // The stations, up from the globe's middle.
  const foot = -L.shoulder, shoulder = L.shoulder - 0.01;
  const crown = shoulder + L.cap;
  const bailMiddle = crown - 0.002 + L.bail + L.gauge;
  const bailTop = bailMiddle + L.bail + L.gauge;
  // (Never hung so close that the bail would pass through the hook.)
  const drop = Math.max(hang, bailTop + 0.01);
  const x = hook.x, y = hook.y - drop, z = hook.z;
  tin.push(part(new THREE.CylinderGeometry(L.globe * 1.05, L.globe, L.font, segments), { matrix: place(x, y + foot - L.font / 2, z), colour }));
  tin.push(part(new THREE.CylinderGeometry(L.crown, L.globe, L.cap, segments), { matrix: place(x, y + shoulder + L.cap / 2, z), colour }));
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + 0.4;
    const length = shoulder - foot + 0.02;
    tin.push(part(new THREE.CylinderGeometry(0.005, 0.005, length, 3, 1, true), { matrix: place(x + Math.cos(a) * L.wire, y + (shoulder + foot) / 2, z + Math.sin(a) * L.wire), colour }));
  }
  // (The bail is an upright loop, as a carrying handle hangs: lying flat it
  // was a ring round the chain that touched nothing.)
  tin.push(part(new THREE.TorusGeometry(L.bail, L.gauge, 3, segments), { matrix: place(x, y + bailMiddle, z), colour }));
  // The chain, from inside the bail's top to inside the hook.
  const chain = drop - bailTop + 0.008;
  tin.push(part(new THREE.CylinderGeometry(0.004, 0.004, chain, 3, 1, true), { matrix: place(x, y + bailTop - 0.004 + chain / 2, z), colour }));
  return {
    centre: new THREE.Vector3(x, y, z),
    globe: { geometry: new THREE.SphereGeometry(L.globe * 0.95, segments, 7), matrix: place(x, y, z, { sy: L.shoulder / (L.globe * 0.95) }) },
  };
}

// Lantern halos: a soft camera-facing glow round each lamp, flickering a
// little; additive, so it brightens the dark round it and nothing else.
const HALO_VERTEX = /* glsl */ `
attribute vec4 halo;
attribute vec3 haloColour;
uniform float time;
varying vec2 vUv2;
varying vec3 vColour;
void main() {
  vUv2 = position.xy;
  vec3 centre = halo.xyz;
  vec3 toEye = normalize( cameraPosition - centre );
  vec3 right = vec3( viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0] );
  vec3 up = vec3( viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1] );
  float flick = 0.88 + 0.08 * sin( time * 13.0 + halo.x ) + 0.05 * sin( time * 31.0 + halo.z );
  vColour = haloColour * flick;
  float d = length( cameraPosition - centre );
  // land-magic: small and pulled toward the eye, so the glow never cuts
  // into the post, the hull or the sand round the lamp.
  float s = halo.w * 0.5 * ( 1.0 + d * 0.015 );
  gl_Position = projectionMatrix * viewMatrix * vec4( centre + toEye * min( 0.6, d * 0.3 ) + ( right * position.x + up * position.y ) * s, 1.0 );
}`;
const HALO_FRAGMENT = /* glsl */ `
uniform float strength;
varying vec2 vUv2;
varying vec3 vColour;
void main() {
  float r2 = dot( vUv2, vUv2 );
  float glow = exp( -r2 * 40.0 ) * 2.0 + exp( -r2 * 9.0 ) * 0.45 + exp( -r2 * 2.5 ) * 0.12;
  gl_FragColor = vec4( vColour * glow * strength * ( 1.0 - smoothstep( 0.6, 1.0, r2 ) ), 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function haloMesh(list) {
  const quad = new THREE.PlaneGeometry(2, 2);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = quad.index;
  geometry.setAttribute("position", quad.attributes.position);
  geometry.setAttribute("halo", new THREE.InstancedBufferAttribute(new Float32Array(list.flatMap((h) => [h.x, h.y, -h.z, h.size])), 4));
  geometry.setAttribute("haloColour", new THREE.InstancedBufferAttribute(new Float32Array(list.flatMap((h) => h.colour)), 3));
  geometry.instanceCount = list.length;
  const uniforms = { time: { value: 0 }, strength: { value: 0 } };
  const material = glowMaterial({ vertex: HALO_VERTEX, fragment: HALO_FRAGMENT, uniforms });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.renderOrder = 12;
  mesh.visible = false;
  return {
    mesh,
    update(time, lit) {
      mesh.visible = lit > 0.01;
      uniforms.time.value = time;
      uniforms.strength.value = lit * 0.75;
    },
    dispose() {
      quad.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}
