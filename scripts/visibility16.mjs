// Main-pass experiment. Same cameras as lod-cost.mjs, same packed rows.
// Keep static data GPU-resident and stream 32-bit IDs grouped by shared draw.
import * as T from 'three';
import assert from 'node:assert/strict';
import { createForest } from '../src/forest.js';
import { fadeWindow } from '../src/instance-lod.js';
import { HOME_START, groundHeight } from '../src/terrain.js';

const seed = Number(process.argv[2] ?? 1847);
const land = new T.Group();
land.scale.z = -1;
const forest = createForest(land, seed);
land.updateMatrixWorld(true);
const camera = new T.PerspectiveCamera(58, 1.6, .05, 230);
const frustum = new T.Frustum(), vp = new T.Matrix4();
const chunks = land.userData.lodChunks;
let allocated = 0;
const bins = new Map();
for (const c of chunks) {
  c.baseID = allocated;
  allocated += c.count * c.levels.length;
  c.targets = c.meshes.map(m => {
    if (!m) return null;
    const g = m.geometry;
    assert.equal(m.material.transparent,false, 'order-dependent material requires sorting');
    assert.equal(g.drawRange.start,0);
    assert.equal(g.drawRange.count,Infinity);
    const attrs = Object.entries(g.attributes).filter(([,a])=>!a.isInstancedBufferAttribute)
      .map(([name,a])=>name+'='+a.id).join(';');
    const key = [m.material.id,attrs,g.index?.id,g.drawRange.start,g.drawRange.count].join('/');
    if (!bins.has(key)) bins.set(key,{capacity:0,triangles:(g.index?.count??g.attributes.position.count)/3});
    const b = bins.get(key);
    b.capacity += m.instanceMatrix.count;
    return b;
  });
}
for (const b of bins.values()) b.ids = new Uint32Array(b.capacity);
const totals = { draws:0, rows:0, triangles:0, afterFrustum:0, emitted:0, groups:0, activeRows:0 };
const sphere = new T.Sphere();
function compact(verify) {
  for (const b of bins.values()) b.count = b.expected = 0;
  const eye = camera.position;
  for (const c of chunks) {
    const L = c.levels.length;
    for (let l=0;l<L;l++) {
      const m = c.meshes[l];
      if (!m?.visible || !m.count || !frustum.intersectsObject(m)) continue;
      const b = c.targets[l], fade = c.outputs[l].fade, rows = c.plan.rows[l];
      if (verify) {
        totals.draws++;
        totals.rows += m.count;
        totals.triangles += m.count*b.triangles;
      }
      next: for(let k=0;k<m.count;k++) {
        const code = rows[k]-1, j = Math.floor(code/L);
        const x=c.positions[j*3], y=c.positions[j*3+1], z=-c.positions[j*3+2];
        // Same envelope as fitPackedBounds including sway, held shadow growth.
        const r = c.radii[j]*c.extent[l]+1.501;
        const d2 = (eye.x-x)**2+(eye.y-y)**2+(eye.z-z)**2;
        const start = Math.max(0,fade[k*4]-.001), end = fade[k*4+2]+.001;
        const dead = d2 < start*start || (fade[k*4+2]>0 && d2>end*end);
        if (verify) {
          assert.ok(code>=0 && j<c.count);
          for (let axis=0;axis<3;axis++)
            assert.equal(m.instanceMatrix.array[16*k+12+axis],c.positions[j*3+axis]);
          sphere.center.set(x,y,z);
          sphere.radius=r;
          if (frustum.intersectsSphere(sphere)) {
            totals.afterFrustum += b.triangles;
            if (!dead) b.expected++;
          }
          if (dead) {
            const [a,o] = fadeWindow(fade.subarray(k*4,k*4+4),Math.sqrt(d2));
            assert.ok(a<=o);
          }
        }
        if (dead) continue;
        for (let i=0;i<6;i++) {
          const p=frustum.planes[i], n=p.normal;
          if (x*n.x + y*n.y + z*n.z + p.constant < -r) continue next;
        }
        b.ids[b.count++] = c.baseID+code;
      }
    }
  }
  if (verify) for (const b of bins.values()) {
    assert.equal(b.count,b.expected);
    if (!b.count) continue;
    assert.ok(b.count<=b.ids.length);
    totals.groups++;
    totals.activeRows += b.count;
    totals.emitted += b.count*b.triangles;
  }
}
const times=[];
for (const [x,z] of [[HOME_START.x,HOME_START.z],[85,47],[58,70],[54,18],[35,55]]) {
  const y=groundHeight(x,z)+1.7;
  camera.position.set(x,y,-z);
  forest.updateLod(camera.position,1);
  for(let j=0;j<4;j++){
    const a=j*Math.PI/2;
    camera.lookAt(x+Math.sin(a),y-.23,-z-Math.cos(a));
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    compact(true);
    for (let t=0;t<12;t++) {
      const start=performance.now();
      compact(false);
      if(t>=4) times.push(performance.now()-start);
    }
  }
}
times.sort((a,b)=>a-b);
console.log({seed,allocated,sourceRows:chunks.reduce((n,c)=>n+c.count,0),bins:bins.size,...totals,
  median:times[79],p95:times[151],streamBytesPerView:totals.activeRows*4/20});
