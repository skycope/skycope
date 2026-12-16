function baseline(occluders) {
  const cell = 6;
  const grid = new Map();
  for (const o of occluders) {
    const key = Math.floor(o.x / cell) * 4096 + Math.floor(o.z / cell);
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(o);
  }
  return (x, z) => {
    let visible = 1;
    const cx = Math.floor(x / cell);
    const cz = Math.floor(z / cell);
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++)
        for (const o of grid.get((cx + dx) * 4096 + cz + dz) ?? []) {
          const d2 = (x - o.x) ** 2 + (z - o.z) ** 2;
          if (d2 > o.r * o.r * 4) continue;
          visible *= 1 - o.k * Math.exp(-d2 / (o.r * o.r));
        }
    return 0.3 + 0.7 * visible;
  };
}

import * as THREE from "three";
import { writeFileSync, readFileSync, unlinkSync } from "node:fs";
import { occlusionField } from "../src/occlusion-index.js";
import { strictEqual } from "node:assert";
const temp = new URL('../src/ao-capture-'+process.pid+'.js',import.meta.url);
const src = readFileSync(new URL('../src/forest.js',import.meta.url),'utf8');
const calls = [];
try {
  writeFileSync(temp,src.replace('import { occlusionField }', 'import { occlusionField as indexed }') + `
    export const traces = [];
    function occlusionField(objects) {
      const query = indexed(objects);
      const capture = (name,items) => {
        const xy = [];
        traces.push({name,objects:items,xy});
        return (x,z) => { xy.push(x,z); return query[name](x,z); };
      };
      const plants = objects.filter(o=>!o.rock);
      const wood = plants.filter(o=>!o.foot);
      return {ground:capture('ground',objects),plants:capture('plants',plants),wood:capture('wood',wood)};
    }
  `);
  const {createForest,traces} = await import(temp.href);
  createForest(new THREE.Group(),Number(process.argv[2] ?? 1847),{});
  calls.push(...traces);
} finally { unlinkSync(temp); }
console.log('occluders, samples',calls.map(c=>[c.objects.length,c.xy.length/2]));
const reference = calls.map(({objects,xy})=>{
  const f = baseline(objects);
  return Float64Array.from({length:xy.length/2},(_,i)=>f(xy[2*i],xy[2*i+1]));
});
function run(n,check) {
  let sum=0;
  const start = performance.now();
  const index = n && occlusionField(calls[0].objects,n);
  calls.forEach(({objects,xy,name},j)=>{
    const f = n ? index[name] : baseline(objects);
    for(let i=0;i<xy.length;i+=2) {
      const v=f(xy[i],xy[i+1]); sum+=v;
      if(check) strictEqual(v,reference[j][i/2]);
    }
  });
  if(!sum) throw Error('no samples');
  return performance.now()-start;
}
const variants=[0,2,4,6], rows=[];
for(const n of variants) run(n,true);
for(let i=0;i<6;i++) {
  const row={};
  for(const n of i%2 ? [...variants].reverse() : variants) row[n]=+run(n,false).toFixed(1);
  rows.push(row);
}
console.table(rows);
