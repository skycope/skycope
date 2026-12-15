// Contact sheets of every plant form, in Node (software raster, no GPU).
//
//   node scripts/flora-sheet.mjs [seed] [--out dir] [--tag before]
//
// forms-*.png: every level of every plant set forest.js draws (taken from
// the built forest's own level tables, so nothing is missed), the milkwood
// shoot and the near-ground clumps. Per level: from the side, from above,
// three-quarter, all framed to fill the cell, and "as drawn": the form at
// the size on screen where that level begins (its `px`), pixel for pixel.
// plants.png: one whole plant of each kind grown by vegetation.js, as the
// cat sees it from 1.5 m at its eye height, framed close, from above, and at
// 8 m and 25 m with each organ at the level the game would draw it.
// Floating pieces ("diamonds") are what these are for.
import * as THREE from "three";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createForest } from "../src/forest.js";
import { createVegetation } from "../src/vegetation.js";
import { milkwoodShootGeometry } from "../src/place-milkwood.js";
import { clumpForm, NEAR_KIND } from "../src/near-ground.js";
import { shootMap } from "../src/plant-forms.js";
import { levelAt } from "../src/instance-lod.js";
import { Image, render, bounds, frame, text } from "./flora-raster.mjs";

const args = process.argv.slice(2);
const arg = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1]; };
const seed = Number(args.find((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--")) ?? 1847);
const outDir = arg("out", "docs/review/flora");
const tag = arg("tag", "now");
const only = arg("only", null);
fs.mkdirSync(outDir, { recursive: true });

const BG = [0.6, 0.66, 0.7];
const INK = [0.08, 0.09, 0.1];
const tris = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;
const I = new THREE.Matrix4();

// ---- The forest's own level tables ---------------------------------------
const land = new THREE.Group();
createForest(land, seed);
const sets = new Map();
for (const chunk of land.userData.lodChunks) {
  const name = (chunk.levels.set ?? "").replace(/#\d+$/, "");
  const s = sets.get(name) ?? { name, levels: chunk.levels, tints: [], sizes: [], chunks: [] };
  sets.set(name, s);
  s.chunks.push(chunk);
  const colour = chunk.fields.find((f) => f.name === "color")?.data;
  for (let i = 0; i < chunk.count; i += 7) {
    if (colour) s.tints.push([colour[i * 3], colour[i * 3 + 1], colour[i * 3 + 2]]);
    s.sizes.push(chunk.sizes[i]);
  }
}
const median = (list, k) => { const v = list.map((t) => t[k]).sort((a, b) => a - b); return v[Math.floor(v.length / 2)] ?? 1; };
const tintOf = (s) => (s.tints.length ? [0, 1, 2].map((k) => median(s.tints, k)) : [0.5, 0.5, 0.5]);
const shrubMap = shootMap();

// A form's rows: each distinct geometry among a set's levels.
function formRows(name, levels, tint, extra = {}) {
  const rows = [];
  const seen = new Set();
  levels.forEach((level, l) => {
    if (!level.geometry || seen.has(level.geometry)) return;
    if (level.keep && levels.slice(l).every((x) => x.keep && x.keep({ id: "x", position: new THREE.Vector3() }) === false) && l > 0 && levels[l - 1].geometry === level.geometry) return;
    seen.add(level.geometry);
    rows.push({ name, level: l, geometry: level.geometry, px: level.px, tint, ...extra });
  });
  return rows;
}

const FAMILIES = {
  foliage: ["shoots", "needles", "milkwood shoot", "blades"],
  flowers: ["bell", "spike", "daisy", "protea", "pincushion"],
  grasses: ["reeds", "turf", "near-ground"],
  others: ["fronds", "succulents", "shrubs"],
};
const rowsFor = (name) => {
  if (name === "milkwood shoot")
    return [
      { name, level: 0, geometry: milkwoodShootGeometry(7, 1), px: Infinity, tint: [0.05, 0.09, 0.03] },
      { name, level: 1, geometry: milkwoodShootGeometry(3, 0), px: 60, tint: [0.05, 0.09, 0.03] },
    ];
  if (name === "near-ground")
    return [
      { name: "near grass", level: 0, geometry: clumpForm(NEAR_KIND.grass, { tint: [0.13, 0.17, 0.06] }), px: Infinity, tint: [1, 1, 1] },
      { name: "near sprig", level: 0, geometry: clumpForm(NEAR_KIND.sprig, { tint: [0.05, 0.07, 0.03] }), px: Infinity, tint: [1, 1, 1] },
      { name: "near fig", level: 0, geometry: clumpForm(NEAR_KIND.fig, { tint: [0.06, 0.1, 0.02] }), px: Infinity, tint: [1, 1, 1] },
      { name: "near litter", level: 0, geometry: clumpForm(NEAR_KIND.litter, { tint: [0.12, 0.08, 0.04] }), px: Infinity, tint: [1, 1, 1] },
    ];
  const s = sets.get(name);
  if (!s) return [];
  return formRows(name, s.levels, tintOf(s), name === "shrubs" ? { map: shrubMap, alphaTest: 0.37 } : {});
};

function formSheet(family, names) {
  const C = 170, LABEL = 18;
  const rows = names.flatMap(rowsFor);
  const perRow = 2;
  const block = C * 4 + 12;
  const img = new Image(block * perRow + 12, (Math.ceil(rows.length / perRow)) * (C + LABEL + 10) + 40, BG);
  text(img, 12, 10, `${family}: every level, side / above / three-quarter / as drawn where it begins. seed ${seed}. ${tag}`, INK, 2);
  rows.forEach((row, i) => {
    const ox = 12 + (i % perRow) * block, oy = 40 + Math.floor(i / perRow) * (C + LABEL + 10);
    const item = { geometry: row.geometry, matrix: I, tint: row.tint, map: row.map, alphaTest: row.alphaTest };
    const box = bounds([item]);
    const views = [new THREE.Vector3(1, 0.12, 0), new THREE.Vector3(0.001, 1, 0.001), new THREE.Vector3(0.8, 0.6, 0.9)];
    views.forEach((dir, k) => img.blit(render([item], frame(box, dir), C, C, { ss: 3, bg: BG }), ox + k * C, oy + LABEL));
    // As drawn: the bounding diameter across `px` pixels.
    const radius = box.getSize(new THREE.Vector3()).length() / 2;
    const px = Math.min(C - 4, Number.isFinite(row.px) ? row.px : C - 4);
    const cam = frame(box, new THREE.Vector3(0.8, 0.35, 0.9), { fov: 30, fill: 1 });
    const small = Math.max(2, Math.round(px));
    const INSET = [BG[0] * 0.92, BG[1] * 0.92, BG[2] * 0.92];
    const r = render([item], cam, small, small, { ss: 4, bg: INSET });
    img.rect(ox + 3 * C, oy + LABEL, C, C, INSET);
    img.blit(r, ox + 3 * C + Math.floor((C - small) / 2), oy + LABEL + Math.floor((C - small) / 2));
    text(img, ox, oy + 2, `${row.name} L${row.level} ${tris(row.geometry)} TRI ${Number.isFinite(row.px) ? `FROM ${row.px.toFixed(0)}PX` : "NEAR"}`, INK, 2);
    void radius;
  });
  return img;
}

// ---- Whole plants -----------------------------------------------------------
const LISTS = ["wood", "leaves", "clusters", "turf", "fronds", "succulents", "needles", "reeds", "masses", "daisy", "protea", "pincushion", "spike", "bell"];
const SET_OF = { leaves: "blades", clusters: "shoots", turf: "turf", fronds: "fronds", succulents: "succulents", needles: "needles", reeds: "reeds", masses: "shrubs", daisy: "daisy", protea: "protea", pincushion: "pincushion", spike: "spike", bell: "bell" };
const veg = createVegetation(seed);
const all = { ...veg, ...veg.flowers };
const byPlant = new Map();
for (const list of LISTS)
  for (const organ of all[list]) {
    const id = organ.id.split(":").slice(0, -2).join(":");
    if (!byPlant.has(id)) byPlant.set(id, []);
    byPlant.get(id).push({ list, organ });
  }
const woodGeometry = new Map();
const woodFor = (taper, sides) => {
  const key = `${taper.toFixed(2)}:${sides}`;
  if (!woodGeometry.has(key)) woodGeometry.set(key, new THREE.CylinderGeometry(taper, 1, 1, sides, 1, true));
  return woodGeometry.get(key);
};
const BARK = [0.09, 0.07, 0.05];
// Each organ's draw item, at the level the game would draw it from `eye`
// (null eye: the nearest level).
function plantItems(parts, eye = null) {
  const items = [];
  const o = new THREE.Object3D();
  for (const { list, organ } of parts) {
    o.position.copy(organ.position);
    o.scale.copy(organ.scale);
    o.rotation.copy(organ.rotation);
    o.updateMatrix();
    const matrix = o.matrix.clone();
    const tint = organ.color ? [organ.color.r, organ.color.g, organ.color.b] : [1, 1, 1];
    if (list === "wood") {
      const r = organ.scale.x;
      const d = eye ? eye.distanceTo(organ.position) : 0;
      const pxw = d ? (2 * r * 974) / d : Infinity;
      if (pxw < 1) continue;
      items.push({ geometry: woodFor(organ.taper ?? 1, pxw > 20 ? 7 : pxw > 6 ? 5 : 3), matrix, tint: organ.color ? tint : BARK });
      continue;
    }
    const s = sets.get(SET_OF[list]);
    if (!s) continue;
    const levels = s.levels;
    let level = 0;
    if (eye) {
      const unit = levels[0].geometry.boundingSphere.radius + levels[0].geometry.boundingSphere.center.length();
      const size = levels.sizing === "own" ? unit * Math.max(organ.scale.x, organ.scale.y, organ.scale.z) : s.chunks[0].sizes[0];
      level = levelAt(eye.distanceTo(organ.position), levels, 1, size);
      const keep = levels[level].keep;
      if (keep && !keep(organ)) continue;
    }
    const L = levels[level];
    if (!L.geometry) continue;
    if (L.grow !== 1) matrix.multiply(new THREE.Matrix4().makeScale(L.grow, L.grow, L.grow));
    items.push({ geometry: L.geometry, matrix, tint, ...(list === "masses" ? { map: shrubMap, alphaTest: 0.37 } : {}) });
  }
  return items;
}

function pickPlants() {
  const want = [
    ["tree", (p, parts) => p.kind === "tree" && p.height > 4 && p.height < 7 && parts.some((x) => x.list === "clusters")],
    ["scrub tree", (p, parts) => p.kind === "tree" && p.height < 3 && parts.some((x) => x.list === "clusters")],
    ["shrub+bells", (p, parts) => p.kind === "shrub" && parts.some((x) => x.list === "bell")],
    ["protea", (p, parts) => p.kind === "protea" && parts.some((x) => x.list === "protea")],
    ["pincushion", (p, parts) => p.kind === "protea" && parts.some((x) => x.list === "pincushion")],
    ["aloe", (p, parts) => p.kind === "aloe" && parts.some((x) => x.list === "spike") && parts.some((x) => x.list === "wood")],
    ["restio", (p) => p.kind === "restio"],
    ["erica", (p, parts) => p.kind === "erica" && parts.some((x) => x.list === "bell")],
    ["daisies", (p) => p.kind === "daisies"],
    ["grass+stalks", (p, parts) => p.kind === "grass" && parts.some((x) => x.list === "leaves")],
    ["fern", (p) => p.kind === "fern"],
  ];
  const out = [];
  for (const [label, ok] of want) {
    const p = veg.layout.find((plant) => byPlant.has(plant.id) && ok(plant, byPlant.get(plant.id)));
    if (p) out.push({ label, plant: p, parts: byPlant.get(p.id) });
  }
  return out;
}

function plantSheet() {
  const C = Number(arg("cell", 230)), LABEL = 18;
  const pick = arg("plants", null)?.split(",");
  const plants = pickPlants().filter((p) => !pick || pick.includes(p.label));
  const cols = ["CAT EYE 1.5 M", "CLOSE", "ABOVE", "8 M", "25 M"];
  const img = new Image(cols.length * C + 24, plants.length * (C + LABEL + 8) + 40, BG);
  text(img, 12, 10, `whole plants, seed ${seed}. ${tag}. ${cols.join(" / ")}`, INK, 2);
  plants.forEach(({ label, plant, parts }, row) => {
    const oy = 40 + row * (C + LABEL + 8);
    const near = plantItems(parts);
    const box = bounds(near);
    const centre = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const ground = box.min.y;
    text(img, 12, oy + 2, `${label} (${plant.kind}, ${plant.height.toFixed(1)} M) ${near.reduce((t, i) => t + tris(i.geometry), 0)} TRI NEAR`, INK, 2);
    // The cat's eye: 1.5 m out, 0.28 m up, looking at the plant's lower middle.
    const look = new THREE.Vector3(centre.x, Math.min(centre.y, ground + 0.6), centre.z);
    const dir = new THREE.Vector3(0.75, 0, 0.66).normalize();
    const reach = Math.max(size.x, size.z) / 2;
    const catEye = (distance, fov = 58) => {
      const cam = new THREE.PerspectiveCamera(fov, 1, 0.02, 400);
      cam.position.copy(look).addScaledVector(dir, distance + reach * 0.5).setY(ground + 0.28);
      cam.lookAt(look);
      return cam;
    };
    const views = [
      [catEye(1.5), near],
      [frame(box, new THREE.Vector3(0.75, 0.25, 0.66)), near],
      [frame(box, new THREE.Vector3(0.001, 1, 0.001)), near],
    ];
    for (const d of [8, 25]) {
      const cam = new THREE.PerspectiveCamera(58 * Math.min(1, (size.length() * 1.4) / d), 1, 0.05, 400);
      cam.position.copy(centre).addScaledVector(dir, d).setY(ground + 1.7);
      cam.lookAt(centre);
      cam.updateMatrixWorld();
      // (Zoomed in to fill the cell, but each organ at the level its real
      // distance draws it.)
      views.push([cam, plantItems(parts, cam.position)]);
    }
    views.forEach(([cam, items], k) => img.blit(render(items, cam, C, C, { ss: 2, bg: BG }), 12 + k * C, oy + LABEL));
  });
  return img;
}

function save(img, name) {
  const png = path.join(outDir, `${name}.png`);
  img.writePNG(png);
  const jpg = path.join(outDir, `${name}.jpg`);
  execFileSync("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "82", png, "--out", jpg], { stdio: "ignore" });
  fs.unlinkSync(png);
  console.log(jpg, `${(fs.statSync(jpg).size / 1024).toFixed(0)} KB`);
}

for (const [family, names] of Object.entries(FAMILIES)) if (!only || only === family) save(formSheet(family, names), `${tag}-forms-${family}`);
if (!only || only === "plants") save(plantSheet(), `${tag}-plants${arg("plants", null) ? `-${arg("plants").replace(/[^a-z]+/g, "-")}` : ""}`);
