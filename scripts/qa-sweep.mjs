// The visual QA sweep: one command that drives the real game over CDP
// through a fixed shot list and writes labelled contact sheets and short
// filmstrips, so a reviewer can scan the whole game in a few minutes.
//
//   node scripts/qa-sweep.mjs <outDir> [--only wisp,noon,dusk,lowsun,storm,storm-dusk,magic] [--match text]
//        [--batch-seconds 300] [--run-seconds 540]
//        [--seed 1847] [--port 5345] [--cdp 9477] [--size 960x600] [--part 2/3]
//
// It starts its own dev server and its own headless Chrome (one at a time,
// killed after each batch) and stops both when done. Stills land in
// <outDir>/shots/<batch>/, sheets in <outDir>/sheets/ (sheet-*.jpg: 12
// stills each; strip-*.jpg: filmstrips, one row per shot, time left to
// right). <outDir>/index.json lists every shot with its sheet and cell.
//
// Shots cover every census class (tests/qa-census.js) up close and in
// motion: each animal at three distances and reacting, every landmark,
// every vegetation and rock class at paw distance / mid / far and on a
// constant-speed approach (pop-in), the cat's coat and shadow in sun,
// shade and dusk, the tide pool, wading and swimming, surf on rocks,
// reflections at low sun from four bearings, the far islands, a hill run,
// an orbit and a fast turn, the magic effects at night and the wisp's
// trail; at noon and dusk, in clear weather and a storm.
import { spawn, execSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ISLAND, islandPoint, shoreDistance, HOME_THETA } from '../src/terrain.js';

const args = process.argv.slice(2);
const out = path.resolve(args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1]?.startsWith('--') !== true) ?? args[0] ?? 'qa-sweep');
const arg = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1]; };
const only = arg('only', null)?.split(',') ?? null;
const match = arg('match', null);
const SEED = Number(arg('seed', 1847));
const PORT = Number(arg('port', 5345));
const CDP = Number(arg('cdp', 9477));
const [W, H] = String(arg('size', '960x600')).split('x').map(Number);
const PART = arg('part', null)?.split('/').map(Number) ?? null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const NOON = 750, DUSK = 1105, LOW = 1080, NIGHT = 1320;

// --- the page side -----------------------------------------------------------
const HELPERS = `(() => {
  const s = skycope, w = s.walker, L = s.landscape;
  const land = L.scene.children.find((c) => c.userData && c.userData.lodChunks);
  window.qa = {
    time(m) { const sl = document.querySelector('#time'); if (sl && +sl.value !== m) { sl.value = m; sl.dispatchEvent(new Event('input')); } },
    // The cat at (x, z) facing heading; the camera behind it on yaw at el, dist.
    put(x, z, heading, yaw, el, dist, free) {
      const c = w.cat, cam = w.camera;
      s.keys.clear();
      w.freeCamera(Boolean(free));
      c.x = x; c.z = z; c.y = w.surface(x, z); c.speed = 0; c.vy = 0; c.air = 0; c.sit = 0; c.idle = 0;
      c.heading = heading; cam.yaw = yaw; cam.elevation = el; cam.distance = dist; cam.targetY = c.y;
    },
    // The cat d metres from (sx, sz) on bearing b, the view through it to the subject.
    look(sx, sz, d, b, el, dist, free) {
      const x = sx + Math.sin(b) * d, z = sz + Math.cos(b) * d;
      const yaw = Math.atan2(sx - x, sz - z);
      this.put(x, z, yaw, yaw, el, dist, free);
    },
    keys(list) { s.keys.clear(); for (const k of list) s.keys.add(k); s.lastInput = performance.now(); },
    sites() {
      const W = L.wildlife, at = (o) => o && ({ x: o.x, z: o.z });
      const classes = {};
      for (const chunk of (land ? land.userData.lodChunks : [])) {
        const mesh = chunk.meshes.find(Boolean); if (!mesh) continue;
        const e = (classes[mesh.name] ??= []);
        if (e.length < 400) { const i = Math.floor(chunk.count / 2); e.push({ x: chunk.positions[i * 3], y: chunk.positions[i * 3 + 1], z: chunk.positions[i * 3 + 2], r: chunk.radii[i], n: chunk.count }); }
      }
      const domes = L.obstacles.domes.filter((d) => d.r > 0.8 && d.heights).map((d) => ({ x: d.x, z: d.z, r: d.r })).sort((a, b) => b.r - a.r).slice(0, 80);
      return {
        penguins: at(W.penguins.centre), seals: at(W.seals.rock), tortoise: at(W.tortoise.tortoise), oyster: at(W.oystercatchers.birds && W.oystercatchers.birds[0]),
        whale: at(W.whale.whale), pup: at(W.seals.seals.find((q) => q.player)), pois: L.pois.map((p) => ({ id: p.id, x: p.x, z: p.z, r: p.r })), home: at(L.home), classes, domes,
        wisp: s.magic && s.magic.wisp ? { p: s.magic.wisp.position, visible: s.magic.wisp.visible } : null,
      };
    },
    state() { const c = w.cat, cam = w.camera; return { x: +c.x.toFixed(2), y: +c.y.toFixed(2), z: +c.z.toFixed(2), water: +c.water.toFixed(2), swim: +c.swim.toFixed(2), cam: [+cam.x.toFixed(2), +cam.y.toFixed(2), +cam.z.toFixed(2)], fps: document.querySelector('#landscape')?.dataset.meshGpuMs ?? '' }; },
  };
  // The chrome off the pictures: panels and hints.
  const style = document.createElement('style');
  style.textContent = '.hint, .notes-panel, .time-panel, .weather-panel, #fps, .photo-bar { opacity: 0 !important; }';
  document.head.appendChild(style);
  return true;
})()`;

// --- the shot list -----------------------------------------------------------
const seaward = (t) => Math.atan2(Math.cos(t), Math.sin(t));
const landward = (t) => seaward(t) + Math.PI;
const along = (t) => seaward(t) + Math.PI / 2;
const P = (t, inland) => islandPoint(t, inland);
const HOME = HOME_THETA;
const js = (v) => JSON.stringify(v);

function shots(sites, batch) {
  const list = [];
  const still = (sheet, name, setup, o = {}) => list.push({ sheet, name, setup, wait: 1800, ...o });
  const strip = (name, setup, frames, every, keys, o = {}) => list.push({ sheet: 'strip', name, setup, wait: 1400, strip: { frames, every, keys }, ...o });
  const look = (s, d, b, el, dist, free = false) => `qa.look(${s.x}, ${s.z}, ${d}, ${b}, ${el}, ${dist}, ${free})`;
  const put = (p, heading, yaw, el, dist, free = false) => `qa.put(${p.x}, ${p.z}, ${heading}, ${yaw}, ${el}, ${dist}, ${free})`;
  const inlandOf = (s) => Math.atan2(ISLAND.x - s.x, ISLAND.z - s.z); // bearing from s toward the island's middle
  const poi = (id) => sites.pois.find((p) => p.id === id);
  // Three distances on a subject: paw distance, a few metres, across the way.
  const series = (sheet, name, s, b, o = {}) => {
    still(sheet, `${name} paw`, look(s, o.near ?? 0.7, b, 0.14, 0.75, true), o);
    still(sheet, `${name} 3 m`, look(s, o.mid ?? 2.6, b, 0.2, 2.2), o);
    still(sheet, `${name} 9 m`, look(s, o.far ?? 8, b, 0.24, 4), o);
  };
  const beach = P(HOME, 2.5), forest = P(HOME, 22), fynbos = P(HOME - 0.6, 12), hill = P(HOME + 0.8, 45);
  const landRocks = sites.domes.filter((d) => shoreDistance(d.x, d.z) > 4).slice(0, 2);
  const shoreRocks = sites.domes.filter((d) => { const q = shoreDistance(d.x, d.z); return q > -3 && q < 1.5; }).slice(0, 2);

  if (batch.kind === 'day') {
    const tag = batch.id;
    // -- The cat itself: coat and shadow, sun, shade, wet.
    still('cat', 'cat side, sun', put(P(HOME, 3), along(HOME), along(HOME) + 1.2, 0.12, 1.25));
    still('cat', 'cat front, sun', put(P(HOME, 3), landward(HOME), seaward(HOME), 0.15, 1.2));
    still('cat', 'cat from above (its shadow)', put(P(HOME, 4), along(HOME), along(HOME) + 0.6, 0.9, 2.2));
    still('cat', 'cat against the sun', put(P(HOME, 4), along(HOME), Math.PI, 0.08, 1.6));
    still('cat', 'cat in forest shade', put(forest, landward(HOME), landward(HOME) + 1.2, 0.14, 1.3));
    still('cat', 'cat under the milkwood', put({ x: poi('milkwood').x + 3, z: poi('milkwood').z + 3 }, 0, 1.2, 0.14, 1.4));
    still('cat', 'cat in fynbos (plants against the coat)', put(fynbos, along(HOME), along(HOME) + 1.0, 0.16, 1.4));
    still('cat', 'cat on a boulder', landRocks[0] ? put(landRocks[0], 0.6, 1.8, 0.2, 1.8) : put(beach, 0, 0, 0.2, 2));
    still('cat', 'cat wading (ankle deep)', put(P(HOME, -1.2), along(HOME), along(HOME) + 0.6, 0.18, 1.6));
    still('cat', 'cat wading (belly deep)', put(P(HOME, -3.2), along(HOME), along(HOME) + 0.6, 0.18, 1.6));
    still('cat', 'cat swimming', put(P(HOME, -9), seaward(HOME), landward(HOME) + 0.5, 0.2, 1.8));
    still('cat', 'cat swimming, from above', put(P(HOME, -9), seaward(HOME), landward(HOME), 0.8, 2.6));
    strip('cat walks into the sea and swims', put(P(HOME, 1.5), seaward(HOME), seaward(HOME) + 0.5, 0.2, 2.4), 8, 1100, ['w']);
    strip('cat runs through the wash along the shore', put(P(HOME, -0.6), along(HOME), along(HOME) + 0.5, 0.2, 2.4), 6, 450, ['w', 'shift']);
    strip('cat comes out and shakes', put(P(HOME, -6), landward(HOME), landward(HOME) + 0.6, 0.2, 2.2), 8, 1300, ['w']);
    // -- The tide pool.
    const pool = poi('pool');
    series('pool', 'tide pool', pool, inlandOf(pool), { near: 2.3, mid: 4, far: 9 });
    still('pool', 'cat standing in the pool', `qa.put(${pool.x}, ${pool.z}, 0.5, 2.0, 0.3, 1.6)`);
    still('pool', 'cat in the pool, low', `qa.put(${pool.x + 0.5}, ${pool.z}, 0.5, 2.0, 0.1, 1.2)`);
    still('pool', 'pool from above', `qa.put(${pool.x + 0.3}, ${pool.z + 0.3}, 0.5, 2.0, 1.1, 3)`);
    strip('cat walks through the tide pool', `qa.put(${pool.x - 1.4}, ${pool.z}, ${Math.PI / 2}, ${Math.PI / 2 + 0.9}, 0.28, 1.9)`, 6, 700, ['w']);
    // -- Animals: three distances, then reacting.
    const pb = inlandOf(sites.penguins);
    series('animals', 'penguins', sites.penguins, pb, { near: 3.2, mid: 5, far: 10 });
    still('animals', 'penguins against the cat (scale)', look(sites.penguins, 2.2, pb + 1.2, 0.1, 1.3, true));
    // Side-on from 6 m, the cat standing in the colony: both at one distance.
    still('animals', 'penguin and cat side-on', `qa.put(${sites.penguins.x}, ${sites.penguins.z}, ${pb + Math.PI / 2}, ${pb}, 0.07, 5.5)`, { wait: 900 });
    still('animals', 'penguin and cat side-on, other side', `qa.put(${sites.penguins.x + 1}, ${sites.penguins.z + 1}, ${pb + Math.PI / 2}, ${pb + Math.PI}, 0.07, 5.5)`, { wait: 900 });
    const sb = inlandOf(sites.seals);
    series('animals', 'seals on their rock', sites.seals, sb, { near: 5, mid: 7, far: 12 });
    if (sites.tortoise) series('animals', 'tortoise', sites.tortoise, 0.8, { near: 0.8, mid: 2.2, far: 5 });
    if (sites.oyster) series('animals2', 'oystercatchers', sites.oyster, inlandOf(sites.oyster), { near: 3, mid: 5, far: 9 });
    still('animals2', 'seal pup in the surf', look(sites.pup ?? sites.seals, 9, inlandOf(sites.seals), 0.14, 2.2));
    still('animals2', 'gulls and crabs on the home beach', put(P(HOME + 0.1, 1.2), along(HOME), along(HOME), 0.1, 2.2));
    still('animals2', 'gulls on the home beach, other way', put(P(HOME - 0.1, 1.2), along(HOME) + Math.PI, along(HOME) + Math.PI, 0.1, 2.2));
    still('animals2', 'butterflies over the fynbos', put(fynbos, landward(HOME), landward(HOME), 0.12, 2.4));
    still('animals2', 'whale water (seaward from its point)', look(P(Math.atan2(sites.whale.z - ISLAND.z, sites.whale.x - ISLAND.x), 1.5), 3, Math.atan2(ISLAND.x - sites.whale.x, ISLAND.z - sites.whale.z), 0.1, 2.5));
    still('animals2', 'sea birds and dolphins (seaward, wide)', put(P(HOME, 2), seaward(HOME), seaward(HOME), 0.06, 3));
    strip('cat runs through the penguins (they flee to the sea)', look(sites.penguins, 9, pb, 0.26, 3), 8, 800, ['w', 'shift']);
    strip('penguins in the water (after the flush)', look(sites.penguins, 1, pb, 0.2, 3.4), 6, 1500, []);
    strip('cat walks up to the seals (they slide in)', look(sites.seals, 11, sb, 0.24, 3), 8, 1100, ['w']);
    strip('seals in the water, from their rock', look(sites.seals, 0.5, sb, 0.3, 3.4), 6, 1800, []);
    if (sites.oyster) strip('oystercatchers flush', look(sites.oyster, 7, inlandOf(sites.oyster), 0.22, 2.8), 6, 700, ['w', 'shift']);
    if (sites.tortoise) strip('tortoise as the cat arrives', look(sites.tortoise, 4, 0.8, 0.2, 2), 6, 800, ['w']);
    strip('whale watch (30 s)', look(P(Math.atan2(sites.whale.z - ISLAND.z, sites.whale.x - ISLAND.x), 1.5), 3, Math.atan2(ISLAND.x - sites.whale.x, ISLAND.z - sites.whale.z), 0.08, 2.5), 6, 5000, []);
    // -- Landmarks: wide, close, paw distance.
    for (const p of sites.pois) {
      const b = inlandOf(p) + 0.5;
      still('places', `${p.id} wide`, look(p, (p.r ?? 6) + 9, b, 0.3, 6));
      still('places', `${p.id} close`, look(p, (p.r ?? 6) * 0.55 + 2, b, 0.22, 3));
    }
    still('places2', 'home lantern', look(sites.home, 2.5, 0.5, 0.2, 2));
    for (const p of sites.pois) still('places2', `${p.id} at paw distance (its base)`, look(p, Math.max(1.2, (p.r ?? 6) * 0.32), inlandOf(p) - 0.8, 0.1, 1.0, true));
    still('places2', 'lighthouse top (floating lantern room?)', look(poi('lighthouse'), 9, inlandOf(poi('lighthouse')) + 0.5, 0.06, 2.4), { tilt: 0.9 });
    still('places2', 'boat on its logs, side', look(poi('boat'), 4.2, inlandOf(poi('boat')) + 1.5, 0.12, 2));
    still('places2', 'wreck from the sand, low', look(poi('wreck'), 6, inlandOf(poi('wreck')) + 2.2, 0.07, 2.2));
    still('places2', 'milkwood crown from under it', look(poi('milkwood'), 2.5, 2.2, 0.06, 1.6));
    // -- Vegetation, rock and ground classes at three distances.
    const classes = ['wood', 'shoots', 'blades', 'turf', 'reeds', 'fronds', 'needles', 'shrubs', 'succulents', 'flowers', 'ground-detail', 'rock'];
    const pick = (name) => {
      const e = sites.classes[name];
      if (!e?.length) return null;
      // On land, well inland of the swash, the most populous chunk's middle instance.
      return [...e].filter((q) => shoreDistance(q.x, q.z) > 3).sort((a, b2) => b2.n - a.n)[0] ?? e[0];
    };
    for (const [i, name] of classes.entries()) {
      const c = pick(name);
      if (c) series(i < 4 ? 'plants' : i < 8 ? 'plants2' : 'plants3', name, c, inlandOf(c) + Math.PI, { near: 0.6, mid: 2.4, far: 7 });
    }
    // A trunk at 1 m, side-lit and against the light (bark across segment rings).
    {
      const t = (sites.classes.wood ?? []).filter((q) => shoreDistance(q.x, q.z) > 8 && q.r > 0.5).sort((a, b2) => b2.r - a.r)[0];
      if (t) {
        still('ground', 'trunk at 1 m', look(t, 1.3, inlandOf(t) + Math.PI, 0.12, 0.9, true));
        still('ground', 'trunk at 1 m, other side', look(t, 1.3, inlandOf(t), 0.12, 0.9, true));
        still('ground', 'trunk at 3 m, looking up', look(t, 3, inlandOf(t) + 1.5, 0.08, 1.6), { tilt: 0.5 });
      }
    }
    still('ground', 'dry sand at paw height', put(P(HOME, 4), along(HOME), along(HOME), 0.07, 1.1));
    still('ground', 'wet sand and the swash line', put(P(HOME, 0.6), along(HOME), along(HOME), 0.1, 1.4));
    still('ground', 'dune scrub floor', put(P(HOME, 8), landward(HOME), landward(HOME), 0.1, 1.3));
    still('ground', 'forest floor', put(forest, landward(HOME), landward(HOME), 0.1, 1.3));
    still('ground', 'forest, eye level', put(forest, landward(HOME), landward(HOME), 0.25, 3.4));
    still('ground', 'forest canopy against the sun (translucency)', put(forest, Math.PI, Math.PI, 0.06, 2.2), { tilt: 0.5 });
    still('ground', 'thin grass against the sun', put(fynbos, Math.PI, Math.PI, 0.07, 1.4));
    still('ground', 'hill overview', put(hill, seaward(HOME + 0.8), seaward(HOME + 0.8), 0.6, 7));
    still('ground', 'grass slope (terrain close)', put(P(HOME + 0.8, 30), landward(HOME + 0.8), landward(HOME + 0.8), 0.1, 1.4));
    for (const [i, r] of landRocks.entries()) series('rocks', `boulder ${i + 1}`, r, inlandOf(r) + Math.PI, { near: r.r + 0.5, mid: r.r + 2.5, far: r.r + 8 });
    for (const [i, r] of shoreRocks.entries()) series('rocks', `shore rock ${i + 1} (waterline)`, r, inlandOf(r), { near: r.r + 0.8, mid: r.r + 3, far: r.r + 8 });
    if (shoreRocks[0]) strip('surf on a shore rock', look(shoreRocks[0], shoreRocks[0].r + 3, inlandOf(shoreRocks[0]), 0.16, 2.4), 8, 900, []);
    strip('swash on the home beach', put(P(HOME, 1.2), seaward(HOME), seaward(HOME) + 0.7, 0.14, 2.2), 8, 900, []);
    // -- Pop-in: constant-speed approaches.
    strip('approach: beach to forest at a run (pop-in)', put(P(HOME, 3), landward(HOME), landward(HOME), 0.22, 3), 10, 700, ['w', 'shift']);
    strip('approach: across the fynbos at a run (pop-in)', put(P(HOME - 0.6, 6), landward(HOME - 0.6), landward(HOME - 0.6), 0.2, 3), 10, 700, ['w', 'shift']);
    if (landRocks[0]) strip('approach: a boulder from 30 m (rock lod)', look(landRocks[0], 30, inlandOf(landRocks[0]) + Math.PI, 0.18, 3), 8, 800, ['w', 'shift']);
    strip('retreat: back out of the forest (lod retreat)', put(forest, seaward(HOME), seaward(HOME), 0.25, 3.4), 8, 800, ['w', 'shift']);
    strip('hill run, uphill', put(P(HOME + 0.8, 14), landward(HOME + 0.8), landward(HOME + 0.8), 0.25, 3), 8, 800, ['w', 'shift']);
    strip('hill run, downhill', put(hill, seaward(HOME + 0.8), seaward(HOME + 0.8), 0.25, 3), 8, 800, ['w', 'shift']);
    strip('camera orbit round the cat', put(P(HOME, 6), along(HOME), along(HOME), 0.25, 3), 8, 350, [], { each: 'skycope.walker.orbit(0.42, 0)' });
    strip('fast turn (reverse at a run)', put(P(HOME, 5), along(HOME), along(HOME), 0.25, 3), 8, 260, ['w', 'shift'], { at: { 3: "qa.keys(['s','shift'])" } });
    strip('run past trunks', put(P(HOME + 0.3, 16), landward(HOME + 0.3), landward(HOME + 0.3), 0.25, 3), 8, 450, ['w', 'shift']);
    strip('run through the wreck (camera)', look(poi('wreck'), 9, inlandOf(poi('wreck')) + Math.PI, 0.26, 3), 8, 450, ['w', 'shift']);
    // -- Water: reflections from four bearings, the far islands.
    for (const [i, t] of [0, Math.PI / 2, Math.PI, -Math.PI / 2].entries()) {
      const th = HOME + t;
      still('water', `from the sea toward land, bearing ${i + 1} (reflections)`, put(P(th, -14), landward(th), landward(th), 0.1, 2.4));
      still('water', `along the shore, bearing ${i + 1} (land over water)`, put(P(th, -2.5), along(th), along(th), 0.08, 2.4));
      still('water', `out to sea, bearing ${i + 1} (far islands)`, put(P(th, 4), seaward(th), seaward(th), 0.05, 2.6));
    }
    void tag;
  }
  if (batch.kind === 'magic') {
    const night = { minutes: NIGHT };
    const pool = poi('pool');
    still('magic', 'home lantern, night', look(sites.home, 3, 0.5, 0.2, 2.2), night);
    still('magic', 'fireflies at the milkwood', look(poi('milkwood'), 9, 2.2, 0.2, 3.4), night);
    still('magic', 'fireflies, close', look(poi('milkwood'), 3, 2.2, 0.12, 1.8), night);
    still('magic', 'lighthouse lamp and beams', look(poi('lighthouse'), 24, inlandOf(poi('lighthouse')) + 0.5, 0.1, 4), { ...night, tilt: 0.35 });
    still('magic', 'lamp light on the land, close', look(poi('lighthouse'), 8, inlandOf(poi('lighthouse')) + 0.5, 0.25, 3.4), night);
    still('magic', 'tideglow on the wet sand (paw prints)', put(P(HOME, 0.8), along(HOME), along(HOME) + 0.6, 0.3, 2.4), night);
    still('magic', 'tideglow in the wash', put(P(HOME, -1.5), along(HOME), along(HOME) + 0.6, 0.25, 2.4), night);
    still('magic', 'sea folk: the pool lit from below', look(pool, 3.4, inlandOf(pool), 0.4, 2.6), night);
    still('magic', 'the boat lantern', look(poi('boat'), 6, inlandOf(poi('boat')) + 1.2, 0.2, 3), night);
    still('magic', 'beacon cairn', look(poi('beacon'), 7, inlandOf(poi('beacon')), 0.2, 3), night);
    still('magic', 'stars over the sea', put(P(HOME, 2), seaward(HOME), seaward(HOME), 0.06, 3), { ...night, tilt: 0.5 });
    still('magic', 'wreck furnace ember', look(poi('wreck'), 5, inlandOf(poi('wreck')) - 0.2, 0.25, 3), night);
    strip('glowing paw prints along the wet sand', put(P(HOME, 0.9), along(HOME), along(HOME) + 0.5, 0.3, 2.4), 6, 700, ['w'], night);
    strip('fireflies round the cat (10 s)', look(poi('milkwood'), 4, 2.2, 0.16, 2.2), 6, 1700, [], night);
    strip('lighthouse beam sweep', look(poi('lighthouse'), 22, inlandOf(poi('lighthouse')) + 0.5, 0.12, 4), 6, 800, [], { ...night, tilt: 0.3 });
    still('magic2', 'dusk: fireflies and lamp coming up', look(poi('milkwood'), 9, 2.2, 0.2, 3.4), { minutes: DUSK + 25 });
    still('magic2', 'dusk: lighthouse', look(poi('lighthouse'), 22, inlandOf(poi('lighthouse')) + 0.5, 0.12, 4), { minutes: DUSK + 25, tilt: 0.3 });
    still('magic2', 'night: cat close (coat by lamplight)', look(sites.home, 1.2, 0.5, 0.12, 1.2), night);
    still('magic2', 'night: penguins', look(sites.penguins, 6, inlandOf(sites.penguins), 0.2, 3), night);
    still('magic2', 'night: forest', put(forest, landward(HOME), landward(HOME), 0.25, 3.4), night);
    still('magic2', 'night: seaward (moon path)', put(P(HOME, 2), seaward(HOME), seaward(HOME), 0.2, 3.4), night);
  }
  if (batch.kind === 'wisp') {
    // A fresh game at night: the star falls and the light leads.
    strip('the wisp from the start (0–24 s)', 'void 0', 8, 3000, [], { minutes: NIGHT, wisp: true });
    strip('wisp burst (as fast as frames come)', 'void 0', 10, 1, [], { minutes: NIGHT, wisp: true, close: true });
    strip('wisp burst while following', 'void 0', 10, 1, ['w'], { minutes: NIGHT, wisp: true });
    strip('following the wisp (10 s at a walk)', 'void 0', 10, 1000, ['w'], { minutes: NIGHT, wisp: true, steer: true });
    strip('the wisp close (its trail)', 'void 0', 8, 400, [], { minutes: NIGHT, wisp: true, close: true });
    strip('the wisp by day', 'void 0', 6, 1000, ['w'], { minutes: NOON, wisp: true, steer: true });
  }
  return list.filter((s) => !match || s.name.includes(match));
}

const BATCHES = [
  { id: 'noon', kind: 'day', query: 'weather=clear', minutes: NOON },
  { id: 'dusk', kind: 'day', query: 'weather=clear', minutes: LOW, lean: true },
  { id: 'lowsun', kind: 'day', query: 'weather=clear', minutes: 1175, lean: true, keep: /^(from the sea toward land|along the shore|out to sea|cat side|cat against|hill overview|shore rock 1 \(waterline\) 9|surf on a shore rock|swash on the home beach)/ },
  { id: 'storm', kind: 'day', query: 'weather=storm', minutes: NOON, lean: true },
  { id: 'storm-dusk', kind: 'day', query: 'weather=storm', minutes: LOW, lean: true, veryLean: true },
  { id: 'magic', kind: 'magic', query: 'weather=clear&magic=all', minutes: NIGHT },
  { id: 'wisp', kind: 'wisp', query: 'weather=clear', minutes: NIGHT },
].filter((b) => !only || only.includes(b.id));
// The storm and dusk repeats keep the shots where weather and light matter.
const LEAN = /^(cat side|cat front|cat from above|cat against|cat in forest|cat wading \(belly|cat swimming$|tide pool 3|cat standing in the pool|penguins 3|penguins against|seals on their rock 3|tortoise 3|oystercatchers 3|lighthouse wide|wreck wide|milkwood wide|boat wide|pool wide|beacon wide|shoots 3|turf 3|shrubs 3|flowers 3|wood 3|rock 3|forest, eye|forest canopy|thin grass|hill overview|boulder 1 3|shore rock 1|from the sea toward land|along the shore|out to sea|dry sand|wet sand)/;
const LEAN_STRIPS = /^(cat walks into the sea|cat runs through the wash|surf on a shore rock|swash on the home beach|approach: beach to forest|cat walks through the tide pool|seals in the water)/;
const VERY_LEAN = /^(cat side|cat swimming$|penguins 3|lighthouse wide|forest, eye|hill overview|shore rock 1 \(waterline\) 3|from the sea toward land, bearing [13]|out to sea, bearing 1)/;

// --- chrome and the dev server ---------------------------------------------------
function memory() {
  try {
    const free = Number(/(\d+)%/.exec(execSync('memory_pressure | tail -1').toString())?.[1] ?? 100);
    return free;
  } catch { return 100; }
}
async function waitForMemory() {
  for (let i = 0; i < 20; i++) {
    const free = memory();
    if (free >= 25) return free;
    console.log(`  memory free ${free}%: waiting`);
    await sleep(60000);
  }
  throw new Error('memory stayed under 25% free');
}
async function chromeOpen(profile) {
  await waitForMemory();
  const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
    '--headless=new', '--enable-unsafe-webgpu', `--remote-debugging-port=${CDP}`, '--no-first-run', `--user-data-dir=${profile}`,
    `--window-size=${W},${H}`, '--hide-scrollbars', '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--allow-file-access-from-files',
  ], { stdio: 'ignore' });
  let targets = [];
  for (let i = 0; i < 100; i++) {
    try { targets = await (await fetch(`http://127.0.0.1:${CDP}/json`)).json(); if (targets.some((t) => t.type === 'page')) break; } catch { /* not up yet */ }
    await sleep(200);
  }
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0;
  const pending = new Map();
  const errors = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 240));
    if (m.method === 'Runtime.exceptionThrown') errors.push(String(m.params.exceptionDetails.exception?.description).slice(0, 240));
  });
  const send = (method, params = {}) => new Promise((r, reject) => {
    const i = ++id;
    const timer = setTimeout(() => { pending.delete(i); reject(new Error(`${method} did not answer in 25 s`)); }, 25000);
    pending.set(i, (m) => { clearTimeout(timer); r(m); });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  const evaluate = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? 'eval failed');
    return r.result?.result?.value;
  };
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false, screenWidth: 1440, screenHeight: 900 });
  return { chrome, send, evaluate, errors, close: async () => { try { ws.close(); } catch { /* closed */ } try { process.kill(chrome.pid); } catch { /* gone */ } await sleep(800); } };
}

await mkdir(path.join(out, 'sheets'), { recursive: true });
console.log(`memory free ${memory()}%`);
const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port', String(PORT), '--host', '127.0.0.1', '--strictPort'], { stdio: 'ignore' });
const stop = () => { try { process.kill(vite.pid); } catch { /* gone */ } };
process.on('exit', stop);
for (let i = 0; i < 100; i++) { try { await fetch(`http://127.0.0.1:${PORT}/`); break; } catch { await sleep(200); } }

// Safety: this script owns a dev server and a Chrome. It stops both on any
// exit, leaves when its parent does (an agent cut off mid-run left them
// running for hours), gives each batch a time limit (the sheets are still
// written from what was shot) and the whole run a hard one.
const BATCH_LIMIT = Number(arg('batch-seconds', 300)) * 1000;
const RUN_LIMIT = Number(arg('run-seconds', 540)) * 1000;
let chromeNow = null;
const cleanup = () => { try { if (chromeNow) process.kill(chromeNow.pid, 'SIGKILL'); } catch { /* gone */ } stop(); };
process.on('exit', cleanup);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => { cleanup(); process.exit(130); });
const parent = process.ppid;
setInterval(() => { if (process.ppid !== parent || process.ppid === 1) { console.log('parent gone: stopping'); cleanup(); process.exit(1); } }, 2000).unref();
setTimeout(() => { console.log(`run limit ${RUN_LIMIT / 1000} s reached: stopping`); cleanup(); process.exit(2); }, RUN_LIMIT).unref();

const index = [];
for (const batch of BATCHES) {
  const dir = path.join(out, 'shots', batch.id);
  await mkdir(dir, { recursive: true });
  const page = await chromeOpen(path.join(out, '.chrome'));
  chromeNow = page.chrome;
  const t0 = Date.now();
  try {
    await page.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/?perf&seed=${SEED}&${batch.query}&minutes=${batch.minutes}` });
    let ready = false;
    for (let i = 0; i < 240 && !ready; i++) { try { ready = await page.evaluate('!!(window.skycope && skycope.walker && skycope.landscape)'); } catch { /* loading */ } if (!ready) await sleep(250); }
    if (!ready) throw new Error(`the game did not start for ${batch.id}`);
    await sleep(3500);
    await page.evaluate(HELPERS);
    const sites = await page.evaluate('qa.sites()');
    let list = shots(sites, batch);
    if (batch.keep) list = list.filter((s) => batch.keep.test(s.name));
    else if (batch.lean) list = list.filter((s) => (s.strip ? LEAN_STRIPS : batch.veryLean ? VERY_LEAN : LEAN).test(s.name));
    if (batch.veryLean && !batch.keep) list = list.filter((s) => !s.strip || /^(surf on a shore rock|cat walks into the sea)/.test(s.name));
    // --part 1/3: a third of the batch's shots (a long batch in several short runs).
    if (PART) { const [k, n] = PART; const size = Math.ceil(list.length / n); list = list.slice((k - 1) * size, k * size); }
    console.log(`${batch.id}: ${list.length} shots`);
    const snap = async (file) => {
      const r = await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 80 });
      await writeFile(file, Buffer.from(r.result.data, 'base64'));
    };
    let n = 0;
    for (const s of list) {
      if (Date.now() - t0 > BATCH_LIMIT) { console.log(`  batch limit ${BATCH_LIMIT / 1000} s reached after ${n} of ${list.length} shots`); break; }
      const minutes = s.minutes ?? batch.minutes;
      const base = `${PART ? `p${PART[0]}-` : ''}${String(++n).padStart(3, '0')}-${s.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase().replace(/^-|-$/g, '')}`;
      try {
        await page.evaluate(`qa.time(${minutes}); ${s.setup};`);
        // (A look up: the boom's elevation cannot go under the cat, so tilt the view.)
        if (s.tilt) await page.evaluate(`skycope.walker.lookAt({ x: skycope.walker.cat.x + Math.sin(skycope.walker.camera.yaw) * 12, y: skycope.walker.cat.y + ${s.tilt} * 14, z: skycope.walker.cat.z + Math.cos(skycope.walker.camera.yaw) * 12 }, 0.9)`);
        else await page.evaluate('skycope.walker.lookAt(null)');
        await sleep(s.wait);
        if (!s.strip) {
          await snap(path.join(dir, `${base}.jpg`));
          index.push({ batch: batch.id, sheet: s.sheet, name: s.name, files: [`shots/${batch.id}/${base}.jpg`], state: await page.evaluate('qa.state()') });
        } else {
          const files = [];
          if (s.wisp) await page.evaluate(`(() => { const w = skycope.magic.wisp, c = skycope.walker.cat, cam = skycope.walker.camera; if (!w || !w.visible) return; cam.yaw = Math.atan2(w.position[0] - c.x, w.position[2] - c.z); ${s.close ? 'cam.distance = 1.2; cam.elevation = 0.1;' : ''} })()`);
          if (s.strip.keys.length) await page.evaluate(`qa.keys(${js(s.strip.keys)})`);
          for (let f = 0; f < s.strip.frames; f++) {
            if (s.at?.[f]) await page.evaluate(s.at[f]);
            if (s.each) await page.evaluate(s.each);
            if (s.steer) await page.evaluate('(() => { const w = skycope.magic.wisp, c = skycope.walker.cat, cam = skycope.walker.camera; if (w && w.visible) cam.yaw = Math.atan2(w.position[0] - c.x, w.position[2] - c.z); })()');
            await sleep(s.strip.every);
            const file = path.join(dir, `${base}-${f}.jpg`);
            await snap(file);
            files.push(`shots/${batch.id}/${base}-${f}.jpg`);
          }
          await page.evaluate('skycope.keys.clear()');
          index.push({ batch: batch.id, sheet: 'strip', name: s.name, every: s.strip.every, files, state: await page.evaluate('qa.state()') });
        }
      } catch (e) {
        console.log(`  ${s.name}: ${String(e.message).split('\n')[0]}`);
      }
    }
    if (page.errors.length) console.log(`  console errors: ${[...new Set(page.errors)].slice(0, 5).join(' | ')}`);
    // The sheets, laid out and photographed by the same Chrome.
    const mine = index.filter((e) => e.batch === batch.id);
    const groups = new Map();
    for (const e of mine.filter((q) => q.sheet !== 'strip')) { if (!groups.has(e.sheet)) groups.set(e.sheet, []); groups.get(e.sheet).push(e); }
    const sheets = [];
    for (const [name, entries] of groups)
      for (let i = 0; i < entries.length; i += 12) sheets.push({ file: `sheet-${batch.id}${PART ? `-p${PART[0]}` : ''}-${name}${entries.length > 12 ? `-${i / 12 + 1}` : ''}.jpg`, title: `${batch.id} · ${name}`, rows: null, cells: entries.slice(i, i + 12) });
    const strips = mine.filter((q) => q.sheet === 'strip');
    for (let i = 0; i < strips.length; i += 3) sheets.push({ file: `strip-${batch.id}${PART ? `-p${PART[0]}` : ''}-${String(i / 3 + 1).padStart(2, '0')}.jpg`, title: `${batch.id} · filmstrips`, rows: strips.slice(i, i + 3) });
    for (const sheet of sheets) {
      const cw = sheet.rows ? 320 : 480, ch = Math.round(cw * H / W);
      const cell = (src, label) => `<figure><img src="file://${path.join(out, src)}" width="${cw}" height="${ch}"><figcaption>${label}</figcaption></figure>`;
      const body = sheet.rows
        ? sheet.rows.map((r) => `<h2>${r.name} <small>(${r.files.length} frames, ${r.every} ms apart)</small></h2><div class="row">${r.files.map((f, k) => cell(f, `${k + 1}`)).join('')}</div>`).join('')
        : `<div class="grid">${sheet.cells.map((c, k) => { c.cell = k + 1; c.sheetFile = sheet.file; return cell(c.files[0], `${k + 1} · ${c.name}`); }).join('')}</div>`;
      if (sheet.rows) for (const r of sheet.rows) r.sheetFile = sheet.file;
      const width = sheet.rows ? Math.max(...sheet.rows.map((r) => r.files.length)) * cw : 4 * cw;
      const html = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#111;color:#eee;font:13px/1.2 -apple-system,sans-serif;width:${width}px}h1{font-size:15px;margin:0;padding:5px 8px;background:#000}h2{font-size:13px;margin:0;padding:4px 8px;background:#222}small{color:#aaa;font-weight:normal}.grid{display:grid;grid-template-columns:repeat(4,${cw}px)}.row{display:flex}figure{margin:0;position:relative;line-height:0}figcaption{position:absolute;left:0;bottom:0;background:rgba(0,0,0,.62);padding:2px 5px;line-height:1.25;font-size:${sheet.rows ? 11 : 12}px}</style><h1>${sheet.title} · seed ${SEED}</h1>${body}`;
      const file = path.join(out, 'sheets', sheet.file.replace('.jpg', '.html'));
      await writeFile(file, html);
      await page.send('Page.navigate', { url: `file://${file}` });
      await sleep(900);
      const height = await page.evaluate('document.documentElement.scrollHeight');
      const r = await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 72, captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 } });
      await writeFile(path.join(out, 'sheets', sheet.file), Buffer.from(r.result.data, 'base64'));
    }
    console.log(`  ${sheets.length} sheets (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  } catch (e) {
    console.log(`  ${batch.id} failed: ${String(e.message).split('\n')[0]}`);
  } finally {
    await page.close();
    chromeNow = null;
  }
  await writeFile(path.join(out, `index-${batch.id}${PART ? `-p${PART[0]}` : ''}.json`), JSON.stringify(index.filter((e) => e.batch === batch.id), null, 1));
}
stop();
console.log(`sheets in ${path.join(out, 'sheets')}`);
process.exit(0);
