// Main-pass triangles and draws per instance set on forest-cost.mjs's 20
// views (5 places, 4 bearings), without rendering: the packed meshes the
// frustum keeps. With a baseline module (a copy of an older forest.js, e.g.
// `git show <rev>:src/forest.js > src/forest-baseline-temp.js`, its
// instance-lod import pointed at a copy of that revision's), both side by
// side.
//   node scripts/lod-cost.mjs [seed] [--base src/forest-baseline-temp.js] [--scale 1] [--class]
import * as T from "three";
import { createForest } from "../src/forest.js";
import { HOME_START, groundHeight } from "../src/terrain.js";
const args = process.argv.slice(2);
const arg = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1]; };
const seed = Number(args.find((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--")) ?? 1847);
const scale = Number(arg("scale", 1));
const base = arg("base", null);
// --class: group by material (comparable with revisions that named no sets).
const byClass = args.includes("--class");

export const VIEWS = [[HOME_START.x, HOME_START.z], [85, 47], [58, 70], [54, 18], [35, 55]];

function measure(create) {
  const land = new T.Group();
  land.scale.z = -1;
  const forest = create(land, seed);
  land.updateMatrixWorld(true);
  const camera = new T.PerspectiveCamera(58, 1.6, 0.05, 230);
  const frustum = new T.Frustum(), vp = new T.Matrix4();
  const sets = new Map();
  for (const [x, z] of VIEWS) {
    const y = groundHeight(x, z) + 1.7;
    camera.position.set(x, y, -z);
    forest.updateLod(camera.position, scale);
    for (let j = 0; j < 4; j++) {
      const a = (j * Math.PI) / 2;
      camera.lookAt(x + Math.sin(a), y - 0.23, -z - Math.cos(a));
      camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      for (const c of land.userData.lodChunks) {
        const name = byClass ? c.meshes.find(Boolean).name : (c.levels.set ?? c.meshes.find(Boolean).name).replace(/#\d+$/, "");
        const s = sets.get(name) ?? { tris: 0, draws: 0, instances: 0, small: 0 };
        sets.set(name, s);
        for (const m of c.meshes) {
          if (!m?.visible || !m.count || !frustum.intersectsObject(m)) continue;
          s.tris += ((m.geometry.index?.count ?? m.geometry.attributes.position.count) * m.count) / 3;
          s.draws++;
          s.instances += m.count;
          if (m.count < 16) s.small++;
        }
      }
    }
  }
  return sets;
}

const now = measure(createForest);
const before = base ? measure((await import(new URL(`../${base}`, import.meta.url))).createForest) : null;
const k = (n) => (n / 1000).toFixed(0).padStart(6) + "k";
const total = (sets) => [...sets.values()].reduce((t, s) => ({ tris: t.tris + s.tris, draws: t.draws + s.draws }), { tris: 0, draws: 0 });
console.log(`set            ${before ? "tris before  draws  " : ""}tris now  draws   (20 views, scale ${scale})`);
for (const [name, s] of [...now].sort((a, b) => b[1].tris - a[1].tris)) {
  const b = before?.get(name);
  console.log(`${name.padEnd(14)} ${before ? `${k(b?.tris ?? 0)} ${String(b?.draws ?? 0).padStart(6)}  ` : ""}${k(s.tris)} ${String(s.draws).padStart(6)} (${s.small} under 16)`);
}
const tn = total(now), tb = before && total(before);
console.log(`${"total".padEnd(14)} ${tb ? `${k(tb.tris)} ${String(tb.draws).padStart(6)}  ` : ""}${k(tn.tris)} ${String(tn.draws).padStart(6)}${tb ? `   (${(100 * (tn.tris / tb.tris - 1)).toFixed(1)}% tris, ${(100 * (tn.draws / tb.draws - 1)).toFixed(1)}% draws)` : ""}`);
