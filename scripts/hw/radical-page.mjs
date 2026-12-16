// After npm run build, node scripts/hw/radical-page.mjs [dist directory]
// Serve dist locally and open /radical.html?perf&farwater=1&seed=1847&minutes=750&weather=clear&magic=boat
import {readFileSync,writeFileSync} from 'node:fs';
import {pageKit,installProbe} from './lib.mjs';
import {islandPoint,HOME_THETA} from '../../src/terrain.js';

async function run(sites) {
  const log=document.createElement('pre');
  log.style.cssText='position:fixed;inset:5px auto auto 5px;z-index:1000000;color:white;background:#102030ef;padding:8px;max-width:94vw;white-space:pre-wrap;font:12px monospace';
  document.body.append(log);
  const say=t=>log.textContent+=t+'\n';
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  let error,kit,restore=()=>{};
  try {
    say('Render lab · local · frame ms / paired savings [IQR]');
    const request=GPUAdapter.prototype.requestDevice;
    GPUAdapter.prototype.requestDevice=async function(...args) {
      const device=await request.apply(this,args);
      device.addEventListener('uncapturederror',e=>{if(!error)say(error=e.error.message.slice(0,700))});
      return device;
    };
    for(let i=0;i<600 && window.skycope?.revealedAt===undefined&&!error;i++) await wait(100);
    const s=window.skycope;
    if(error||!s?.landscape||s.landscape.native) throw Error('Requires classic WebGPU + perf');
    s.budget.pin(0);
    pageKit();
    kit=window.__kit;
    await wait(3000);
    const lab=s.farWater;
    const savedSize=s.sizes.sea.join();
    const mats=[...new Set(['ground','trees','understory','rocks'].flatMap(k=>kit.partMaterials?.[k]??kit.parts()[k]))];
    const visible=mats.map(m=>m.visible);
    const set=mode=>{
      if(lab) lab.enabled=mode==='far';
      mats.forEach((m,i)=>m.visible=mode!=='hide'&&visible[i]);
    };
    restore=()=>set('base');
    const q=(a,p=.5)=>[...a].sort((x,y)=>x-y)[Math.floor((a.length-1)*p)].toFixed(2);
    say(s.gpu.gpu.adapterInfo?.vendor+' · sea '+s.sizes.sea+' · land '+s.sizes.land+' · '+mats.length+' static materials');
    const saved=window.labResults=[];
    for(const {name,x,z,yaw} of sites) {
      kit.place(x,z,yaw,.24,3.4);
      await wait(1550);
      await kit.pause();
      const modes=['base',...(lab?['far']:[]),'hide'];
      const rows=[];
      for(let i=-1;i<9;i++) {
        const row={};
        for(let j=0;j<modes.length;j++){
          const mode=modes[(i+1+j)%modes.length];
          set(mode);
          kit.step(3);
          const [ms,cpu]=await kit.bench(8);
          if(error||document.hidden||+document.querySelector('#sky').dataset.gpuErrors||s.sizes.sea.join()!=savedSize)throw Error('Invalid frame, visibility or size change');
          if(lab&&lab.active!==(mode==='far')) throw Error('Incorrect pass state');
          row[mode]={ms,cpu};
        }
        if(i>=0) rows.push(row);
        await wait(30);
      }
      restore();
      saved.push({name,rows});
      say(name+' base '+q(rows.map(r=>r.base.ms))+' CPU '+q(rows.map(r=>r.base.cpu)));
      for(const mode of modes.slice(1)) {
        const d=rows.map(r=>r.base.ms-r[mode].ms);
        say(mode+' '+q(rows.map(r=>r[mode].ms))+' saved '+q(d)+' ['+q(d,.25)+','+q(d,.75)+'] wins '+d.filter(v=>v>0).length+'/9');
      }
      kit.resume();
    }
    say('Complete');
  }catch(e){say(String(e))}finally{restore();kit?.resume()}
}
const sites=[['back',-1.2,-20,Math.PI],['swim',HOME_THETA,-7,Math.PI/2],['out',HOME_THETA,-14,0]].map(([name,t,d,r])=>({name,...islandPoint(t,d),yaw:Math.PI/2-t-r}));
const root=process.argv[2]??'dist';
const script='<script>('+installProbe.toString()+')({hooks:false});\n'+pageKit.toString()+'\n('+run.toString()+')('+JSON.stringify(sites)+');</script>';
writeFileSync(root+'/radical.html',readFileSync(root+'/index.html','utf8').replace('</body>',()=>script+'</body>'));
