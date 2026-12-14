// See docs/review/performance-pass.md for the baseline extraction command.
import * as T from "three";
import {createForest} from "../src/forest.js";
import {createForest as old} from "../src/forest-baseline-temp.js";
import {groundHeight} from "../src/terrain.js";
const cam=new T.PerspectiveCamera(58,1.6,.05,230), fr=new T.Frustum(), vp=new T.Matrix4();
function setup(fn){
 const land=new T.Group();land.scale.z=-1;
 const forest=fn(land,1847);land.updateMatrixWorld(true);
 return {forest,meshes:land.userData.lodChunks.flatMap(c=>c.meshes.filter(Boolean)),tri:0,draws:0,cost:[]};
}
const views=[setup(old),setup(createForest)];
for(let i=0;i<720;i++){
 const t=i/60,x=44+1.8*t,z=80-1.3*t,y=groundHeight(x,z)+1.7;
 cam.position.set(x,y,-z);cam.lookAt(x+Math.sin(t),y-.23,-z-Math.cos(t));cam.updateMatrixWorld();
 fr.setFromProjectionMatrix(vp.multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse));
 for(const b of views.reverse()){
  const start=performance.now();b.forest.updateLod(cam.position);
  for(const m of b.meshes) if(m.visible&&fr.intersectsObject(m)){b.draws++;b.tri+=m.count*(m.geometry.index?.count??m.geometry.attributes.position.count)/3}
  if(i>=60)b.cost.push(performance.now()-start);
 }
}
for(const b of views){b.cost.sort((a,b)=>a-b);console.log(b.tri,b.draws,b.cost[330],b.cost[627])}
