import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { createForest } from "../src/forest.js";
import { createWildlife } from "../src/wildlife.js";
import { islandPoint, shoreDistance, groundHeight as groundHeightAt } from "../src/terrain.js";

// The island's animals build without WebGL (geometry is meshed in place when
// there are no workers) and behave toward a scripted cat: they notice it,
// get out of its way, and come back once it has gone.
const land = new THREE.Group();
land.scale.z = -1;
const forest = createForest(land, 1847);
// A calm sea at y = 0 offshore, dry land.
const water = (x, z) => ({ level: shoreDistance(x, z) < 0 ? 0 : -Infinity });

function world() {
  const group = new THREE.Group();
  const wild = createWildlife(group, 1847, { obstacles: forest.obstacles });
  const pose = { x: -500, z: -500, y: 0, speed: 0, air: 0, sit: 0, swim: 0 };
  let time = 0;
  const events = [];
  const run = (seconds, move = () => {}) => {
    for (let i = 0; i < seconds * 30; i++) {
      time += 1 / 30;
      move(time);
      wild.update({ dt: 1 / 30, time, night: 0, wind: [3, 1], pose, water, eye: { x: pose.x, y: 2, z: pose.z } });
      events.push(...wild.events);
    }
  };
  return { group, wild, pose, run, events };
}

function finiteMatrices(group) {
  group.traverse((o) => {
    if (!o.isInstancedMesh) return;
    for (const v of o.instanceMatrix.array) assert.ok(Number.isFinite(v), `${o.material.customProgramCacheKey?.()} matrix finite`);
  });
}

test("every encounter has a place, and the animals build within budget", () => {
  const { wild, group } = world();
  assert.deepEqual(wild.pois.map((p) => p.id).sort(), ["oystercatchers", "penguins", "seals", "tortoise"]);
  for (const p of wild.pois) for (const v of [p.x, p.z, p.r]) assert.ok(Number.isFinite(v), p.id);
  let triangles = 0;
  group.traverse((o) => {
    if (o.isInstancedMesh && o.geometry.attributes.part) {
      triangles += (o.geometry.index.count / 3) * o.count;
      assert.ok(o.geometry.userData.ready, "geometry built");
    }
  });
  assert.ok(triangles < 60000, `all animals ${triangles} triangles`);
});

test("penguins shuffle off from a cat, then come home", () => {
  const { wild, pose, run, events, group } = world();
  const p = wild.penguins;
  run(5);
  assert.ok(p.birds.every((b) => b.mode === "colony"));
  // The cat walks into the middle of the colony.
  pose.speed = 0.9;
  run(12, (t) => {
    const k = Math.min(1, (t - 5) / 10);
    pose.x = p.centre.x + 12 * (1 - k);
    pose.z = p.centre.z;
  });
  pose.speed = 0;
  const moved = p.birds.filter((b) => b.mode !== "colony" || Math.hypot(b.x - b.home.x, b.z - b.home.z) > 0.6);
  assert.ok(moved.length >= 3, `${moved.length} penguins got out of the way`);
  assert.ok(events.some((e) => e.type === "honk" || e.type === "threat"), "an alarm call");
  for (const b of p.birds) {
    if (b.mode !== "sea" && b.mode !== "flee" && b.mode !== "back") assert.ok(shoreDistance(b.x, b.z) > -0.5, "standing birds stay on land");
    assert.ok(Math.hypot(b.x - pose.x, b.z - pose.z) > 1.2, "none under the cat's paws");
  }
  // The cat goes away; within two minutes they are all home again.
  pose.x = p.centre.x + 40;
  pose.z = p.centre.z + 30;
  run(120);
  const home = p.birds.filter((b) => b.mode === "colony" || b.mode === "outing" || b.mode === "sea");
  assert.ok(home.length >= p.birds.length - 1, `${home.length}/${p.birds.length} back`);
  finiteMatrices(group);
});

test("seals slide into the sea from a cat and haul out after", () => {
  const { wild, pose, run, events } = world();
  const s = wild.seals;
  const hauled = s.seals.filter((x) => !x.player);
  run(3);
  assert.ok(hauled.every((x) => x.state === "haul"));
  pose.x = s.rock.x + Math.cos(0.3) * 3;
  pose.z = s.rock.z + Math.sin(0.3) * 3;
  pose.y = 0.6;
  run(8);
  assert.ok(hauled.every((x) => x.state === "swim" || x.state === "leap"), hauled.map((x) => x.state).join());
  assert.ok(events.some((e) => e.type === "splash" && e.source === "seals"), "a splash");
  for (const x of hauled) if (x.state === "swim") assert.ok(shoreDistance(x.x, x.z) < 0, "in the sea");
  pose.x = s.rock.x - 60;
  pose.z = s.rock.z - 60;
  pose.y = 0;
  run(150);
  assert.ok(hauled.filter((x) => x.state === "haul").length >= hauled.length - 1, hauled.map((x) => x.state).join());
});

test("the whale stays offshore and blows", () => {
  const { wild, pose, run, events, group } = world();
  const w = wild.whale.whale;
  ({ x: pose.x, z: pose.z } = islandPoint(w.along, 1.5));
  run(240, () => assert.ok(shoreDistance(w.x, w.z) < -80, "offshore"));
  assert.ok(events.filter((e) => e.type === "blow").length >= 2, "blows");
  finiteMatrices(group);
});

test("the tortoise withdraws from a pounce and comes out again", () => {
  const { wild, pose, run, events } = world();
  const t = wild.tortoise.tortoise;
  run(2);
  pose.x = t.x + 0.8;
  pose.z = t.z;
  pose.air = 0.2;
  run(1);
  assert.ok(t.in > 0.9, "in its shell");
  assert.ok(events.some((e) => e.type === "hiss"));
  pose.air = 0;
  pose.x = t.x + 10;
  run(25);
  assert.ok(t.in < 0.1, "out again");
});

// solid: penguins stand on sand or a low flat stone, never up a boulder
// (they walked up the flanks in a stutter of hops and stood on the tops).
test("penguins never climb the boulders", () => {
  const { wild, pose, run } = world();
  const p = wild.penguins;
  let worst = 0, where = "";
  const check = () => {
    for (const b of p.birds) {
      // (Afloat, or standing at the sea's edge on a submerged ledge.)
      if (b.swim > 0.5 || b.y < 0.15) continue;
      const up = b.y - groundHeightAt(b.x, b.z);
      if (up > worst) { worst = up; where = `${b.mode} at ${b.x.toFixed(1)},${b.z.toFixed(1)} home ${b.home.x.toFixed(1)},${b.home.z.toFixed(1)} speed ${b.speed.toFixed(2)} vy ${b.vy.toFixed(2)}`; }
    }
  };
  run(5, check);
  pose.speed = 1.6;
  for (const [dx, dz] of [[12, 0], [-12, 0], [0, 12], [0, -12]])
    run(10, (t) => {
      pose.x = p.centre.x + dx * (1 - ((t % 10) / 10));
      pose.z = p.centre.z + dz * (1 - ((t % 10) / 10));
      check();
    });
  pose.x = p.centre.x + 40;
  run(60, check);
  assert.ok(worst < 0.4, `a penguin stood ${worst.toFixed(2)} m above the sand: ${where}`);
});

test("flushed oystercatchers stay paired and land without snapping down", () => {
  const { wild, pose, run, events } = world();
  const [a, b] = wild.oystercatchers.birds;
  pose.x = a.x;
  pose.z = a.z;
  pose.speed = 1;
  run(1 / 30);
  assert.equal(events.filter((e) => e.type === "flush").length, 1);
  assert.equal(a.state, "fly");
  assert.equal(b.state, "fly");
  assert.ok(Math.hypot(a.target.x - b.target.x, a.target.z - b.target.z) < 5);
  let prev = a.y;
  let airborne = false;
  run(12, () => {
    assert.ok(Math.abs(a.y - prev) < 0.15, `jump of ${a.y - prev}m`);
    prev = a.y;
    if (a.fly > 0.95 && a.y > 1.5) airborne = true;
  });
  assert.ok(airborne);
  assert.equal(a.state, "forage");
  assert.equal(b.state, "forage");
  assert.equal(a.y, groundHeightAt(a.x, a.z));
});

test("the dolphin pod submits only surfacing members with smooth outward normals", async () => {
  const { createFauna } = await import("../src/fauna.js");
  const group = new THREE.Group();
  const fauna = createFauna(group, 1847);
  const pod = group.children.find((m) => m.material.clippingPlanes?.length);
  const { normal, position } = pod.geometry.attributes;
  assert.ok(pod.geometry.index.count > position.count);
  for (let i = 0; i < position.count; i++) {
    // Cross-section of the body, excluding the projecting flippers.
    if (Math.abs(position.getZ(i)) > 0.1 || Math.abs(position.getX(i)) > 0.3) continue;
    assert.ok(position.getX(i) * normal.getX(i) + position.getY(i) * normal.getY(i) > 0);
  }
  for (let i = 0; i < 300; i++) {
    const time = i / 30;
    fauna.update(time, [0, 0], 0);
    let count = 0;
    for (let j = 0; j < 7; j++) if ((time * 0.22 + j * 0.37) % 1 < 0.35) count++;
    assert.equal(pod.count, count);
  }
  fauna.dispose();
});

test("a boat beside the colony keeps the colony: only the launch corridor is given up", async () => {
  const { createLaunch } = await import("../src/boat-launch.js");
  const { wild, pose } = world();
  const { centre } = wild.penguins;
  // The boat lies in the middle of the colony (an 18 m exclusion round it
  // once moved every bird 30–40 m down the shore: seeds 889 and 755).
  const other = createWildlife(new THREE.Group(), 1847, { obstacles: forest.obstacles, boatPlace: centre });
  assert.equal(other.penguins.birds.length, wild.penguins.birds.length);
  assert.ok(Math.hypot(other.penguins.centre.x - centre.x, other.penguins.centre.z - centre.z) < 0.01, "the colony stays on its beach");
  const slipway = createLaunch({ landmark: { ...centre, facing: 0 }, to: { x: centre.x, z: centre.z + 8 }, bed: () => 0, water: () => -Infinity });
  const inside = other.penguins.birds.filter((b) => slipway.clearance(b.home.x, b.home.z) < 0).length;
  assert.ok(inside > 0, "some nests lie in the corridor");
  pose.x = centre.x + 40;
  pose.z = centre.z;
  other.update({ dt: 1 / 30, time: 0, night: 0, wind: [3, 1], pose, water, slipway });
  for (const b of other.penguins.birds) {
    assert.ok(slipway.clearance(b.home.x, b.home.z) >= 0.9, `nest ${b.i} left in the corridor`);
    assert.ok(slipway.clearance(b.x, b.z) >= 0.35, `bird ${b.i} left in the corridor`);
    // Moved no further than the corridor is wide.
    assert.ok(Math.hypot(b.home.x - centre.x, b.home.z - centre.z) < 12, `nest ${b.i} still by the boat`);
  }
  other.dispose();
  wild.dispose();
});

test("birds see a moving hull coming, step out of its way and come home", () => {
  const { wild, pose } = world();
  const { centre, birds } = wild.penguins;
  pose.x = centre.x + 40;
  pose.z = centre.z;
  // A hull driven through the middle of the colony at a slide's pace, then gone.
  const hull = { x: 0, z: 0, heading: 0, vx: 0, vz: 1.2 };
  const gapTo = (b) => {
    const u = Math.abs(b.z - hull.z) - 2.3, v = Math.abs(b.x - hull.x) - 0.78;
    return Math.hypot(Math.max(u, 0), Math.max(v, 0)) + Math.min(0, Math.max(u, v)) - 0.17 * b.size;
  };
  let worst = Infinity, stepped = 0;
  for (let i = 0; i < 30 * 14; i++) {
    hull.x = centre.x;
    hull.z = centre.z - 9 + (i / 30) * 1.2;
    wild.update({ dt: 1 / 30, time: i / 30, night: 0, wind: [3, 1], pose, water, hull });
    for (const b of birds) worst = Math.min(worst, gapTo(b));
    if (i === 30 * 8) stepped = birds.filter((b) => b.mode === "away").length;
  }
  assert.ok(stepped > 0, "birds in its path walked aside");
  assert.ok(worst > 0, `a bird was run through by ${(-worst).toFixed(2)} m`);
  for (let i = 0; i < 30 * 40; i++) wild.update({ dt: 1 / 30, time: 14 + i / 30, night: 0, wind: [3, 1], pose, water, hull: null });
  // (Some will have gone to sea on an outing of their own by now.)
  for (const b of birds) {
    assert.ok(b.mode !== "away" && b.mode !== "flee", `bird ${b.i} never came back (${b.mode})`);
    if (b.mode === "colony") assert.ok(Math.hypot(b.x - b.home.x, b.z - b.home.z) < 1, `bird ${b.i} is not home`);
  }
  assert.ok(birds.filter((b) => b.mode === "colony").length >= birds.length / 2);
  wild.dispose();
});

test("even an existing colony yields to the swept path before launch", async () => {
  const { createLaunch } = await import("../src/boat-launch.js");
  const { wild, pose } = world();
  const { centre, birds } = wild.penguins;
  const slipway = createLaunch({ landmark: { ...centre, facing: 0 },
    to: { x: centre.x, z: centre.z + 8 }, bed: () => 0, water: () => -Infinity });
  // Adversarial layout. Check that steering and pair separation cannot
  // move any bird from outside to inside the reserved footprint.
  const distance = b => slipway.clearance(b.x, b.z);
  const previous = birds.map(distance);
  assert.ok(previous.some(d => d < 0));
  pose.x = centre.x + 3;
  pose.z = centre.z;
  for (let i = 0; i < 300; i++) {
    wild.update({ dt: 1 / 30, time: i / 30, night: 0, wind: [3,1], pose, water, slipway });
    birds.forEach((b, j) => {
      const d = distance(b);
      assert.ok(d >= Math.min(0.35, previous[j]) - 1e-6, `bird ${j} at ${i}`);
      previous[j] = d;
    });
  }
  wild.dispose();
});

// Floating seals (17 Dec): swimmers rode on the surface after bolting, and
// swam where the drawn bed was 0.3 m under them. On a swell that moves, every
// swimmer's waterline is the sea's own height under it, its body sits in the
// water (not on it, outside a leap or a porpoising arc), and nothing goes
// through the bed the cat walks on.
test("swimmers sit in the sea they are drawn in, from the rock to open water", async () => {
  const { islandGround } = await import("../src/footing.js");
  const group = new THREE.Group();
  const wild = createWildlife(group, 1847, { obstacles: forest.obstacles });
  let time = 0;
  const swell = (x, z) => ({ level: shoreDistance(x, z) < 0 ? 0.12 * Math.sin(0.35 * x + 0.2 * z - 1.3 * time) : -Infinity });
  const s = wild.seals;
  const p = wild.penguins;
  const pose = { x: s.rock.x + Math.cos(0.3) * 3, z: s.rock.z + Math.sin(0.3) * 3, y: 0.6, speed: 0, air: 0, sit: 0, swim: 0 };
  let swum = 0, worst = 0;
  const fails = [];
  const check = (who, i, x, y, z, wl, free, state = "") => {
    if (wl < -1e3) return;
    swum++;
    const level = swell(x, z).level;
    const off = Math.abs(wl - level);
    worst = Math.max(worst, off);
    if (off > 0.03) fails.push(`${who} ${i} waterline ${wl.toFixed(3)} vs sea ${level.toFixed(3)}`);
    if (!free && y > level + 0.05) fails.push(`${who} ${i} on the water: body ${(y - level).toFixed(2)} m above it`);
    if (!free && y > islandGround(x, z) + 0.08 && y > level - 0.3 && level - islandGround(x, z) < 0.3) fails.push(`${who} ${i} hovering ${(y - islandGround(x, z)).toFixed(2)} m over the sand in shallow water (${state})`);
    if (y < islandGround(x, z) - 0.05) fails.push(`${who} ${i} through the bed by ${(islandGround(x, z) - y).toFixed(2)} m`);
  };
  // A seal diving off the rock (splash-swim-sheet, 18 Dec) lands in water
  // deep enough to take the plunge, with a splash.
  const was = new Map(), landings = [];
  let splashes = [];
  for (let f = 0; f < 90 * 30; f++) {
    time += 1 / 30;
    if (f === 30 * 30) { pose.x = s.rock.x - 60; pose.z = s.rock.z - 60; pose.y = 0; }
    wild.update({ dt: 1 / 30, time, night: 0, wind: [3, 1], pose, water: swell, eye: { x: pose.x, y: 2, z: pose.z } });
    for (const e of wild.events) if (e.type === "splash" && e.source === "seals") splashes.push(time);
    for (const q of s.seals) {
      if (was.get(q.i) === "leap" && q.state !== "leap") landings.push({ i: q.i, t: time, depth: swell(q.x, q.z).level - islandGround(q.x, q.z), into: q.state });
      was.set(q.i, q.state);
    }
    for (const q of s.seals) check("seal", q.i, q.x, q.y, q.z, q.waterline, q.arc || q.state === "leap", `${q.state} at ${time.toFixed(1)} s`);
    const wl = p.mesh?.geometry.attributes.waterline?.array, m = p.mesh?.instanceMatrix.array;
    if (wl) for (let i = 0; i < p.mesh.count; i++) check("penguin", i, m[i * 16 + 12], m[i * 16 + 13], m[i * 16 + 14], wl[i], false);
  }
  assert.ok(swum > 1000, `swimmers seen (${swum})`);
  for (const l of landings) {
    if (!(l.depth > 0.45)) fails.push(`seal ${l.i} dived into ${l.depth.toFixed(2)} m of water`);
    if (!splashes.some((t) => t >= l.t - 0.2 && t <= l.t + 0.5)) fails.push(`seal ${l.i} dived in without a splash`);
  }
  assert.deepEqual(fails.slice(0, 8), [], `${fails.length} faults; worst waterline ${worst.toFixed(3)}`);
});
