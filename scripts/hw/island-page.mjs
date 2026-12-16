// Build, then node scripts/hw/island-page.mjs. Serve dist locally.
// /island.html?perf&seed=1847&minutes=750&weather=clear&magic=boat
import {readFileSync,writeFileSync} from 'node:fs';
import {pageKit,installProbe} from './lib.mjs';
import {islandPoint} from '../../src/terrain.js';

async function run(sites) {
  const log=document.createElement('pre');
  log.style.cssText='position:fixed;inset:5px auto auto 5px;z-index:1000000;color:white;background:#102030ef;padding:8px;white-space:pre-wrap;font:12px monospace';
  document.body.append(log);
  const say=t=>log.textContent+=t+'\n';
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  let kit,restore=()=>{};
  try {
    say('Island lab · frozen near scene · ms per draw of scene');
    for(let i=0;i<600 && window.skycope?.revealedAt===undefined;i++) await wait(100);
    const s=window.skycope,L=s.landscape,R=L.renderer;
    if(L.native||!R) throw Error('Requires classic + perf');
    s.budget.pin(0);
    pageKit();
    kit=window.__kit;
    await wait(2800);
    const parts=kit.parts();
    const mats=['ground','trees','understory','rocks'].flatMap(k=>parts[k]);
    const old=mats.map(m=>[m.onBeforeCompile,m.customProgramCacheKey,m.visible,m.customProgramCacheKey()]);
    const debug=R.debug.onShaderError;
    let err,target;
    R.debug.onShaderError=(gl,p,v,f)=>err=gl.getProgramInfoLog(p)+gl.getShaderInfoLog(f)+gl.getShaderInfoLog(v);
    const original=R.render;
    R.render=function(scene,...args){
      if(scene===L.scene) target=this.getRenderTarget();
      return original.call(this,scene,...args);
    };
    const cuts=new Set();
    function set(mode){
      mats.forEach((m,i)=>{
        const [compile,key,visible,cache]=old[i];
        m.visible=visible&&mode!=='hide'&&!parts[mode]?.includes(m);
        m.customProgramCacheKey=key;
        m.onBeforeCompile=compile;
        if(mode==='flat'||mode==='solid'){
          m.customProgramCacheKey=()=>cache+'|island-'+mode;
          m.onBeforeCompile=function(shader,r){
            compile.call(this,shader,r);
            const src=shader.fragmentShader;
            const cut=mode==='flat'?/#include <alphatest_fragment>/:/void\s+main\s*\(\s*\)\s*\{/;
            if(!cut.test(src)) throw Error('missing hook '+m.name);
            cuts.add(m.name);
            shader.fragmentShader=src.replace(cut,'$&\n gl_FragColor=vec4(.26,.43,.28,1.);return;\n');
          };
        }
        m.needsUpdate=true;
      });
    }
    const auto=R.autoClear,shadow=R.shadowMap.autoUpdate;
    restore=()=>{
      set('base');R.render=original;R.debug.onShaderError=debug;
      R.shadowMap.autoUpdate=shadow;R.autoClear=auto;R.setRenderTarget(null);
    };
    const q=(a,p=.5)=>[...a].sort((x,y)=>x-y)[Math.floor((a.length-1)*p)].toFixed(2);
    say(s.gpu.gpu.adapterInfo?.vendor+' land '+s.sizes.land+' · '+mats.map(m=>m.name));
    const modes=['base','solid','flat','trees','understory','ground','rocks','hide'];
    for(const {name,x,z,yaw} of sites) {
      kit.place(x,z,yaw,.24,3.4);
      await wait(1600);
      await kit.pause();
      kit.step(4);
      if(!target) throw Error('No near scene target');
      R.shadowMap.autoUpdate=false;
      R.autoClear=true;
      const draw=()=>{
        R.setRenderTarget(target);
        R.info.reset();
        R.render(L.scene,L.camera);
        R.setRenderTarget(null);
      };
      const gl=R.getContext(),pixel=new Uint8Array(4);
      const drain=()=>gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
      const rows=[];
      for(let i=-2;i<8;i++){
        const row={};
        for(let j=0;j<modes.length;j++){
          const mode=modes[(i+2+(i%2?-j:j)+8)%8];
          set(mode);
          draw();draw();drain();
          const t=performance.now();
          for(let k=0;k<8;k++)draw();
          const cpu=(performance.now()-t)/8;
          drain();
          const ms=(performance.now()-t)/8;
          if(err||gl.getError()||document.hidden||gl.isContextLost())throw Error(err||'Invalid replay');
          const {calls,triangles}=R.info.render;
          row[mode]={ms,cpu,calls,triangles};
        }
        if(i>=0)rows.push(row);
        await wait(15);
      }
      say(name+' '+target.width+'x'+target.height+' '+target.samples+'x MSAA · '+cuts.size+' shader names');
      for(const mode of modes){
        const d=rows.map(r=>r.base.ms-r[mode].ms);
        const {calls,triangles}=rows[0][mode];
        say(mode+' '+q(rows.map(r=>r[mode].ms))+' CPU '+q(rows.map(r=>r[mode].cpu))+' saved '+q(d)+' ['+q(d,.25)+','+q(d,.75)+'] '+calls+' draws '+triangles+' tri');
      }
      set('base');R.autoClear=auto;R.shadowMap.autoUpdate=shadow;
      kit.resume();
    }
    say('Complete');
  }catch(e){say(String(e).slice(0,500))}finally{restore();kit?.resume()}
}
const sites=[{name:'back',...islandPoint(-1.2,-20),yaw:1.2-Math.PI/2},{name:'forest',x:85,z:59,yaw:.9}];
const root=process.argv[2]??'dist';
const script='<script>('+installProbe.toString()+')({hooks:false});\n'+pageKit.toString()+'\n('+run.toString()+')('+JSON.stringify(sites)+');</script>';
writeFileSync(root+'/island.html',readFileSync(root+'/index.html','utf8').replace('</body>',()=>script+'</body>'));
