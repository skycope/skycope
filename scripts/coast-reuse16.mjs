// Can a 15 Hz island layer cover four 60 Hz views? Terrain-only upper bound.
// Rasterize the actual 0.5 m terrain triangles at the lab's land resolution.
// Compare each new visible point with the previous capture. No GPU or DOM.
import {GROUND, ISLAND, islandPoint, groundHeight} from '../src/terrain.js';
import assert from 'node:assert/strict';
import {vegetationLayout} from '../src/vegetation.js';
const W=1857,H=1045,F=.9*H,N=GROUND.segments, stride=N+1;
const vertices=new Float32Array(stride*stride*3);
for(let i=0;i<=N;i++) for(let j=0;j<=N;j++){
  const x=ISLAND.x+(i/N-.5)*GROUND.size,z=ISLAND.z+(j/N-.5)*GROUND.size;
  const k=3*(j*stride+i);
  vertices[k]=x; vertices[k+1]=groundHeight(x,z); vertices[k+2]=z;
}
// Optional perforated crown and trunk proxies. Real seed locations and
// heights, synthetic silhouettes. These stress depth discontinuities only.
const trees=process.argv.includes('--trees')?vegetationLayout(1847).filter(t=>t.kind==='tree'):[];
for(const t of trees) t.base=groundHeight(t.x,t.z);
function addTrees(buffer,width,side,lift,u,v) {
  for(const t of trees) {
    const dx=t.x-eye.x-v*side,dz=t.z-eye.z+u*side;
    const f=dx*u+dz*v;
    // Fixed plane parallel to the reference view. Intersect each new ray
    // in world space to keep the same holes through camera rotation.
    const x0=dx*v-dz*u, y0=t.base-2-lift;
    if(f<5)continue;
    const center=width/2+F*x0/(f*C-(y0+t.height*.5)*S);
    const radius=F*t.height*1.2/f;
    const top=H/2-F*((y0+t.height)*C+f*S)/(f*C-(y0+t.height)*S);
    const bottom=H/2-F*(y0*C+f*S)/(f*C-y0*S);
    for(let px=Math.max(0,Math.floor(center-radius));px<=Math.min(width-1,center+radius);px++){
      const r=(px-width/2)/F;
      for(let py=Math.max(0,Math.floor(top-3));py<=Math.min(H-1,bottom+3);py++){
        const up=(H/2-py)/F;
        const rx=u*(C+up*S)+v*r,rz=v*(C+up*S)-u*r;
        const d=(dx*fx+dz*fz)/(rx*fx+rz*fz);
        const k=py*width+px;
        if(d<=0||(buffer[k]&&buffer[k]<d))continue;
        const h=(d*(up*C-S)-y0)/t.height;
        if(h<0||h>1)continue;
        const x=((d*rx-dx)*fz-(d*rz-dz)*fx)/t.height;
        if(Math.abs(x)>.016||h>.68){
          if((x/.28)**2+((h-.72)/.28)**2>1)continue;
          if(Math.sin(x*103+t.seed)+Math.cos(h*94)+Math.sin(x*47+h*53)<-.65)continue;
        }
        buffer[k]=d;
      }
    }
  }
}
const projected=new Float64Array(vertices.length);
const pad=Number(process.argv[2]??0);
assert.ok(Number.isInteger(pad)&&pad>=0&&pad<=400);
const depth=new Float32Array(W*H), ref=new Float32Array((W+2*pad)*H);
const layers=process.argv.includes('--layers');
if(layers) assert.ok(trees.length,'--layers requires --trees');
const canopy=layers?new Float32Array(ref.length):null;
const theta=-1.2,eye=islandPoint(theta,-20),baseYaw=-Math.PI/2-theta;
const pitch=.15,C=Math.cos(pitch),S=Math.sin(pitch);
const fx=Math.sin(baseYaw),fz=Math.cos(baseYaw);
function render(side,lift,turn,buffer){
  const margin=buffer===ref?pad:0, width=W+margin*2;
  const u=Math.sin(baseYaw+turn),v=Math.cos(baseYaw+turn);
  buffer.fill(0);
  for(let i=0;i<vertices.length;i+=3){
    const x=vertices[i]-eye.x-v*side, z=vertices[i+2]-eye.z+u*side,y=vertices[i+1]-2-lift;
    const f=x*u+z*v,d=f*C-y*S;
    projected[i]=width/2+F*(x*v-z*u)/d;
    projected[i+1]=H/2-F*(y*C+f*S)/d;
    projected[i+2]=d;
  }
  function tri(a,b,c){
    if(vertices[a+1]<0 && vertices[b+1]<0 && vertices[c+1]<0)return;
    const da=projected[a+2],db=projected[b+2],dc=projected[c+2];
    if(Math.min(da,db,dc)<.05)return;
    const ax=projected[a],ay=projected[a+1],bx=projected[b],by=projected[b+1],cx=projected[c],cy=projected[c+1];
    const x0=Math.max(0,Math.ceil(Math.min(ax,bx,cx))),x1=Math.min(width-1,Math.floor(Math.max(ax,bx,cx)));
    const y0=Math.max(0,Math.ceil(Math.min(ay,by,cy))),y1=Math.min(H-1,Math.floor(Math.max(ay,by,cy)));
    const det=(bx-ax)*(cy-ay)-(by-ay)*(cx-ax);
    if(Math.abs(det)<1e-9)return;
    for(let py=y0;py<=y1;py++)for(let px=x0;px<=x1;px++){
      const l=((px-ax)*(cy-ay)-(py-ay)*(cx-ax))/det;
      const m=((py-ay)*(bx-ax)-(px-ax)*(by-ay))/det;
      if(l<0||m<0||l+m>1)continue;
      const d=1/((1-l-m)/da+l/db+m/dc),k=py*width+px;
      if(2+lift-d*(S+(py-H/2)*C/F)<0)continue;
      if(!buffer[k]||buffer[k]>d)buffer[k]=d;
    }
  }
  for(let j=0;j<N;j++)for(let i=0;i<N;i++){
    const a=(j*stride+i)*3,b=a+3,c=a+3*stride;
    tri(a,b,c);tri(c,b,c+3);
  }
  addTrees(layers && buffer===ref ? canopy : buffer,width,side,lift,u,v);
}
// Inverse warp without access to the new depth. A pure rotation gives
// the first UV. Two translation refinements sample only the old linear
// depth. Fail closed on sky or a discontinuity. Ground truth below scores
// the result only after the algorithm has made its prediction.
function warp(side,lift,turn) {
  const u=Math.sin(baseYaw+turn),v=Math.cos(baseYaw+turn);
  const offsetX=side*(v*fz+u*fx), offsetZ=side*(v*fx-u*fz);
  const offsetY=lift*C+offsetZ*S, offsetD=offsetZ*C-lift*S;
  let hit=0,miss=0,wrong=0,leak=0,tiles=0;
  const blocks=new Uint8Array(Math.ceil(W/16)*Math.ceil(H/16));
  for(let k=0;k<W*H;k++) {
    const px=k%W,py=Math.floor(k/W);
    const r=(px-W/2)/F,up=(H/2-py)/F;
    const f=C+up*S, y=up*C-S;
    const x=u*f+v*r,z=v*f-u*r;
    const forward=x*fx+z*fz;
    const rx=x*fz-z*fx, ry=y*C+forward*S, rd=forward*C-y*S;
    let d=0;
    for(let layer=0;layer<(layers?2:1);layer++){
      const source=layer===0?ref:canopy;
      let inv=0,last=0;
      for(let i=0;i<3;i++) {
        const a=Math.round(W/2+F*(rx+offsetX*inv)/(rd+offsetD*inv))+pad;
        const b=Math.round(H/2-F*(ry+offsetY*inv)/(rd+offsetD*inv));
        const old=a<0||a>=W+2*pad||b<0||b>=H?0:source[b*(W+2*pad)+a];
        last=inv;
        inv=old>offsetD && old>0?rd/(old-offsetD):0;
        if(!inv) break;
      }
      if(inv>0 && Math.abs(last-inv)<.01*inv) d=Math.max(d,inv);
    }
    const accepted=d>0;
    const truth=depth[k];
    if(!truth && !accepted) continue;
    if(!truth) leak++;
    else if(!accepted) miss++;
    else if(Math.abs(truth*d-1)>.01) wrong++;
    else {hit++;continue}
    const t=(py>>4)*Math.ceil(W/16)+(px>>4);
    if(!blocks[t]) {tiles++;blocks[t]=1}
  }
  return {hit,miss,wrong,leak,tiles};
}
// Forward project each valid texel to a single pixel and keep the closest.
// The typed array emulates an atomic minimum on positive linear depth.
const splats=new Float32Array(W*H);
function forwardWarp(side,lift,turn) {
  const u=Math.sin(baseYaw+turn),v=Math.cos(baseYaw+turn);
  splats.fill(0);
  for(const source of layers?[ref,canopy]:[ref]){
    for(let k=0;k<source.length;k++){
      const d=source[k];
      if(!d) continue;
      const r=(k%(W+pad*2)-pad-W/2)*d/F,up=(H/2-Math.floor(k/(W+pad*2)))*d/F;
      const f=d*C+up*S, y=up*C-d*S-lift;
      const x=fx*f+fz*r-v*side,z=fz*f-fx*r+u*side;
      const forward=x*u+z*v,dist=forward*C-y*S;
      if(dist<=0) continue;
      const px=Math.round(W/2+F*(x*v-z*u)/dist),py=Math.round(H/2-F*(y*C+forward*S)/dist);
      if(px<0||py<0||px>=W||py>=H)continue;
      const index=py*W+px;
      if(!splats[index]||dist<splats[index])splats[index]=dist;
    }
  }
  let hit=0,miss=0,wrong=0,leak=0;
  for(let i=0;i<splats.length;i++){
    if(!depth[i]){ if(splats[i])leak++; }
    else if(!splats[i])miss++;
    else if(Math.abs(depth[i]-splats[i])>.01*depth[i])wrong++;
    else hit++;
  }
  return {hit,miss,wrong,leak};
}
function compare(side,lift,turn){
  render(side,lift,turn,depth);
  const u=Math.sin(baseYaw+turn),v=Math.cos(baseYaw+turn);
  let n=0,out=0,missing=0,parallax=0,shadeMiss=0;
  // Cost ceiling if a cheap fresh visibility pass supplies the current
  // depth. Count only pixels with matching depth in all four taps so
  // that bilinear colour would not pull in a different surface.
  const width=W+2*pad;
  const matches=(image,i,d)=>Math.abs(image[i]-d)<=.01*d &&
    Math.abs(image[i+1]-d)<=.01*d && Math.abs(image[i+width]-d)<=.01*d &&
    Math.abs(image[i+width+1]-d)<=.01*d;
  for(let k=0;k<depth.length;k++){
    const d=depth[k]; if(!d)continue;
    n++;
    const right=(k%W-W/2)*d/F,up=(H/2-Math.floor(k/W))*d/F;
    const f=d*C+up*S, y=up*C-d*S+lift;
    const x=u*f+v*(right+side),z=v*f-u*(right+side);
    const forward=x*fx+z*fz,old=forward*C-y*S;
    const px=W/2+F*(x*fz-z*fx)/old,py=H/2-F*(y*C+forward*S)/old;
    const x0=Math.floor(px)+pad,y0=Math.floor(py),corner=y0*width+x0;
    if(x0<0||x0>=width-1||y0<0||y0>=H-1||
      !(matches(ref,corner,old)||(layers&&matches(canopy,corner,old))))shadeMiss++;
    const a=Math.round(px),b=Math.round(py);
    if(a< -pad||a>=W+pad||b<0||b>=H){out++;continue}
    const p=b*(W+pad*2)+a+pad;
    if(Math.abs(ref[p]-old)>.01*old && (!layers||Math.abs(canopy[p]-old)>.01*old))missing++;
    // Error of a rotation-only remap that ignores the camera translation.
    const moved=side*(v*fx-u*fz), rd=old-moved*C+lift*S;
    const rx=W/2+F*(x*fz-z*fx-side*(v*fz+u*fx))/rd;
    const ry=H/2-F*((y-lift)*C+(forward-moved)*S)/rd;
    if(Math.hypot(rx-px,ry-py)>1)parallax++;
  }
  assert.ok(n>1000);
  return {pixels:n,shadeMiss,edge:out,depthMismatch:missing,rotationError:parallax,...warp(side,lift,turn),forward:forwardWarp(side,lift,turn)};
}
render(0,0,0,ref);
for(const [label,side,lift,yaw] of [['control',0,0,0],['drift',.04,.02,0],['boat',.25,.07,2],['turn',.25,.07,9],['fast',.5,.15,15]]){
  const r=compare(side,lift,yaw*Math.PI/180);
  if(label==='control')assert.equal(r.edge+r.depthMismatch+r.rotationError+r.miss+r.wrong+r.leak+r.forward.miss+r.forward.wrong+r.forward.leak,0);
  console.log(label,JSON.stringify(r));
}
