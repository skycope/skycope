// Run with node scripts/hw/ocean-cache.mjs. This is an approximation study,
// not a GPU benchmark. No production module is modified.
import { createSea } from "../../src/sea-surface.js";
import { createWaveModes } from "../../src/wave-modes.js";
import { swellUniform } from "../../src/swell.js";
import { islandPoint, HOME_THETA, shoreDistance } from "../../src/terrain.js";

const W = 1549, H = 968, pitch = 0.30;
const scenes = [
  ["swim", 9, 1.2, Math.PI/2],
  ["boat", 14, 2.4, 0],
  ["back", 20, 1.5, Math.PI],
  ["beach", 1, 1.6, 0],
];
const quantile = (a,p) => a[Math.floor((a.length-1)*p)];
for (const [name, offshore, eye, turn] of scenes) {
  const origin = islandPoint(HOME_THETA,-offshore);
  const yaw = HOME_THETA + turn;
  const dx = Math.cos(yaw), dz = Math.sin(yaw);
  const points = [];
  let active = 0;
  // One ray per 8x8 screen tile, at its centre. Use the calm first hit.
  for (let j=4;j<H;j+=8) for (let i=4;i<W;i+=8) {
    const u=(i-W/2)/(H*.9), v=(j-H/2)/(H*.9);
    const down=Math.sin(pitch)+v*Math.cos(pitch);
    if (down/Math.hypot(1,u,v)<=.1) continue;
    const f=Math.cos(pitch)-v*Math.sin(pitch);
    const x=origin.x+eye*(dx*f-dz*u)/down;
    const z=origin.z+eye*(dz*f+dx*u)/down;
    if (shoreDistance(x,z)>=1.5) continue;
    active++;
    if (shoreDistance(x,z)<-2) points.push([x,z]);
  }
  for (const [side, move] of [[16,0],[eye > 2 ? 24 : 16,eye > 2 ? 11 : 6]]) {
    const cell=.125, size=side/cell+1;
    const x0=Math.floor((origin.x+move*dx)/cell)*cell-side/2;
    const z0=Math.floor((origin.z+move*dz)/cell)*cell-side/2;
    const grid=new Float32Array(size*size);
    const err=[];
    for (const seed of [1847,889]) {
      const modes=createWaveModes(seed), sea=createSea(seed,modes.data);
      for (const [t,wind] of [[0,[4,2]],[19,[12,-5]],[38,[-2,1]]]) {
        modes.update(t,wind);
        sea.set(t,swellUniform(seed,wind),wind);
        for(let b=0;b<size;b++) for(let a=0;a<size;a++)
          grid[b*size+a]=sea.drawn(x0+a*cell,z0+b*cell);
        for(const [x,z] of points) {
          const u=(x-x0)/cell,v=(z-z0)/cell;
          if(u<0||v<0||u>=size-1||v>=size-1)continue;
          const a=Math.floor(u),b=Math.floor(v),k=b*size+a;
          const left=u-a,up=v-b;
          const h=(1-up)*((1-left)*grid[k]+left*grid[k+1])
            +up*((1-left)*grid[k+size]+left*grid[k+size+1]);
          if(!Number.isFinite(h)) throw Error("interpolated land");
          err.push(Math.abs(h-sea.drawn(x,z))*1000);
        }
      }
    }
    err.sort((a,b)=>a-b);
    const hits=err.length/6;
    const round=x=>Math.round(x*100)/100;
    console.log({name,cell,move,grid:size*size,coveragePct:round(100*hits/active),
      localReuse:round(64*hits/grid.length),
      firstStepRatio:round(active/(active-hits+grid.length/64)),
      p95mm:round(quantile(err,.95)),p99mm:round(quantile(err,.99)),maxmm:round(err.at(-1))});
  }
}

// Separate wider test. Vary bearing, camera pitch and coast sector.
// No height sampling in this loop. Coverage is independent of wind and time.
for (const [width,height] of [[1549,968],[585,1266]]) {
  for (const [name, offshore, eye, turn] of scenes) {
    const ratios=[], fractions=[];
    for (let i=0;i<8;i++) for(const pitch of [.12,.30,.55]) for (const yaw of [0,1.8,3.6,5.4]) {
      const origin=islandPoint(HOME_THETA+i*Math.PI/4,-offshore);
      const dx=Math.cos(yaw), dz=Math.sin(yaw);
      const side=eye>2?24:16, move=eye>2?11:6;
      const x0=Math.floor((origin.x+move*dx)*8)/8-side/2;
      const z0=Math.floor((origin.z+move*dz)*8)/8-side/2;
      let hits=0,active=0;
      for(let y=8;y<height;y+=16) for(let x=8;x<width;x+=16) {
        const u=(x-width/2)/(height*.9),v=(y-height/2)/(height*.9);
        const down=Math.sin(pitch)+v*Math.cos(pitch);
        if(down/Math.hypot(1,u,v)<=.1)continue;
        const f=Math.cos(pitch)-v*Math.sin(pitch);
        const X=origin.x+eye*(dx*f-dz*u)/down,Z=origin.z+eye*(dz*f+dx*u)/down;
        const inland=shoreDistance(X,Z);
        if(inland>=1.5)continue;
        active++;
        if(inland < -2 && X>=x0 && X<x0+side && Z>=z0 && Z<z0+side)hits++;
      }
      ratios.push(active/(active-hits+(side*8+1)**2/256));
      fractions.push(hits/Math.max(active,1));
    }
    ratios.sort((a,b)=>a-b);
    fractions.sort((a,b)=>a-b);
    console.log({width,name,views:ratios.length,medianReuse:+quantile(ratios,.5).toFixed(2),
      minReuse:+ratios[0].toFixed(2),coverage:+quantile(fractions,.5).toFixed(3),slower:ratios.filter(r=>r<1).length});
  }
}
