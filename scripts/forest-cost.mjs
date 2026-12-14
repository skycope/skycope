// Main-pass workload only. Compare the same packed plants to the original
// shared sphere across four bearings per location, without rendering.
import * as T from "three";
import { createForest } from "../src/forest.js";
import { HOME_START, groundHeight } from "../src/terrain.js";
import assert from "node:assert/strict";
const land = new T.Group();
land.scale.z = -1;
const forest = createForest(land, Number(process.argv[2] || 1847));
land.updateMatrixWorld(true);
const camera = new T.PerspectiveCamera(58,1.6,.05,230);
const frustum = new T.Frustum(), vp = new T.Matrix4();
const chunks = land.userData.lodChunks;
const original = chunks.map(c => {
  const center = new T.Vector3(...c.min).lerp(new T.Vector3(...c.max),.5);
  let r = 0;
  const grow = Math.max(...c.levels.map(l => l.grow));
  for (let i=0;i<c.count;i++) r = Math.max(r, new T.Vector3().fromArray(c.positions,3*i).distanceTo(center)+c.radii[i]*grow);
  return new T.Sphere(center,r+1.5).applyMatrix4(land.matrixWorld);
});
let old = 0, next = 0, draws = 0, kept = 0;
for (const [x,z] of [[HOME_START.x,HOME_START.z],[85,47],[58,70],[54,18],[35,55]]) {
  const y = groundHeight(x,z)+1.7;
  camera.position.set(x,y,-z);
  forest.updateLod(camera.position);
  for(let j=0;j<4;j++){
    const a = j*Math.PI/2;
    camera.lookAt(x+Math.sin(a),y-.23,-z-Math.cos(a));
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    chunks.forEach((c,i)=>{
      c.meshes.forEach((m,l)=>{
        if (!m?.visible || !m.count) return;
        const tris = (m.geometry.index?.count ?? m.geometry.attributes.position.count)*m.count/3;
        if (frustum.intersectsSphere(original[i])) {old += tris; draws++;}
        if (frustum.intersectsObject(m)) {next += tris; kept++;}
        if (j) return;
        for(let k=0;k<m.count;k++){
          // (Rows code source row and level: levels sharing a geometry share a mesh.)
          const code = c.plan.rows[l][k]-1, L = c.levels.length, id = Math.floor(code/L);
          const p = new T.Vector3().fromArray(c.positions,id*3);
          assert.ok(p.distanceTo(m.boundingSphere.center)+c.radii[id]*c.levels[code%L].grow+1.5 <= m.boundingSphere.radius+1e-5);
        }
      });
    });
  }
}
console.log({old,next,draws,kept,savedPercent:100*(1-next/old)});
