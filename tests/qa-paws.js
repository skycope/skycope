// Independent of the clock, animal movement and camera left by earlier scans.
// Walk along the strand while successive waves cover and uncover the paw pads.
import * as THREE from 'three';
import { createWalker } from '../src/walker.js';
import { createSea } from '../src/sea-surface.js';
import { createWaveModes } from '../src/wave-modes.js';
import { swellUniform } from '../src/swell.js';
import { createWake } from '../src/wake.js';
import { createCat } from '../src/cat.js';
import { HOME_THETA, islandPoint } from '../src/terrain.js';
import { landPaw } from '../src/paw-contact.js';

export function strandWalk(seed, obstacles = { trunks: [], domes: [] }) {
  const wind = [4, 2], dt = 1/30;
  const modes = createWaveModes(seed), sea = createSea(seed, modes.data);
  const wake = createWake(), swell = swellUniform(seed,wind);
  const walker = createWalker(obstacles,sea,wake);
  const model = createCat(new THREE.Group(), { sync:true });
  const light = {night:0, direct:1, sun:new THREE.Vector3(.3,.8,.3), sunX:.3, sunZ:.3, eye:new THREE.Vector3(), pixelScale:900, wind, rain:0, aboard:false, lamp:null};
  const log = { contacts:0, prints:0, sounds:0, splashes:0 };
  let marked, heard;
  const state = { walker, wake, pawWet:0,
    landscape:{ addPrint(p){ marked = p.strength > 0; } },
    sound:{ step(kind){ heard = kind; } }
  };
  const onStep = (...args) => {
    marked = false;
    heard = null;
    const kind = landPaw(state,...args);
    if (kind === 1) {
      log.contacts++;
      if (marked) log.prints++;
      if (heard === 1) log.sounds++;
    }
    if (kind === 5 && heard === 5) log.splashes++;
    return kind;
  };
  const start = islandPoint(HOME_THETA,1.12);
  const end = islandPoint(HOME_THETA+.065,1.12);
  const heading = Math.atan2(end.x-start.x,end.z-start.z);
  try {
    for (let f=0; f<30*24; f++) {
      const t=state.time=(f+1)*dt;
      modes.update(t,wind); sea.set(t,swell,wind); wake.tick(t);
      if (f%120===0) {
        Object.assign(walker.cat,{...start,y:walker.surface(start.x,start.z),heading,speed:0,turn:0,vy:0,air:0,swim:0,wade:0,water:0});
        walker.camera.yaw=heading;
      }
      const cat=walker.update(dt,{move:[0,1],run:false,jump:false},null);
      model.update(cat,dt,t,walker.surface,onStep,light,wake);
    }
    return log;
  } finally { model.dispose(); }
}
