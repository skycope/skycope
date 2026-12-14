// npm run build && node scripts/hw/cache-page.mjs && node scripts/hw/serve.mjs 5343 dist
// Open http://127.0.0.1:5343/cache-test.html?perf&wavecache=1&seed=1847&weather=clear&minutes=750
// Use a temporary browser profile. This drives the real game and normal saves.
import { readFileSync, writeFileSync } from "node:fs";
import { installProbe, pageKit } from "./lib.mjs";
import { HOME_THETA, islandPoint } from "../../src/terrain.js";

async function run(sites) {
  const log = document.createElement('pre');
  log.style.cssText = 'position:fixed;inset:12px auto auto 12px;z-index:2147483647;padding:16px;background:#081923ee;color:#e3fffc;font:14px/1.6 monospace;white-space:pre-wrap;max-width:90vw';
  document.body.append(log);
  const sleep = n => new Promise(resolve => setTimeout(resolve,n));
  const say = s => log.textContent += s + "\n";
  const quantile = (a,p) => [...a].sort((a,b)=>a-b)[Math.floor((a.length-1)*p)].toFixed(2);
  let kit;
  try {
    say('Wave cache A/B · stay on this tab');
    for(let i=0;i<900 && window.skycope?.revealedAt === undefined;i++) await sleep(100);
    const s = window.skycope;
    if (!s?.landscape || s.landscape.native || !s.cacheLab) throw Error('Requires classic + ?perf&wavecache=1 and a working GPU');
    await sleep(5000);
    pageKit();
    kit = window.__kit;
    s.budget.pin(0);
    const results = [];
    window.cacheResults = results;
    say('Water pixels ' + s.sizes.sea.join(' × ') + ' · Q0 · ms/frame');
    for (const {name,x,z,yaw} of sites) {
      kit.place(x,z,yaw,.30,3.4);
      await sleep(1700);
      await kit.pause();
      const pairs=[];
      for(let r=0;r<13;r++) {
        if(document.hidden) throw Error('Tab hidden, repeat the run');
        const pair = {};
        for (const on of r%2 ? [true,false] : [false,true]) {
          s.cacheLab.enabled=on;
          kit.step(3);
          const [ms,cpu] = await kit.bench(8);
          if (s.cacheLab.active !== on) throw Error('Grid did not toggle at '+name);
          if (Number(document.querySelector('[data-gpu-errors]')?.dataset.gpuErrors)>0) throw Error('GPU validation error');
          pair[on?'grid':'base']={ms,cpu,eye:[s.flight.x,s.flight.y,s.flight.z]};
        }
        if(r) pairs.push(pair);
        await sleep(25);
      }
      const d=pairs.map(p=>p.grid.ms-p.base.ms);
      results.push({name,pairs});
      say(name+'  '+quantile(pairs.map(p=>p.base.ms),.5)+' → '+quantile(pairs.map(p=>p.grid.ms),.5)
        +'  paired Δ '+quantile(d,.5)+'  IQR ['+quantile(d,.25)+', '+quantile(d,.75)+']  wins '+d.filter(x=>x<0).length+'/12');
      kit.resume();
    }
    say('Done. Raw pairs in window.cacheResults. Negative Δ favours grid.');
  } catch(e) {
    say(String(e));
  } finally {
    kit?.resume();
  }
}

const sites = [
  ["Across water", 10, Math.PI/2],
  ["Island facing", 20, Math.PI],
  ["Open water", 14, 0],
].map(([name,d,turn])=>({name,...islandPoint(HOME_THETA,-d),yaw:Math.PI/2-HOME_THETA-turn}));
const html = readFileSync('dist/index.html','utf8');
const script = '<script>('+installProbe.toString()+')({hooks:false});\n'+pageKit.toString()+'\n('+run.toString()+')('+JSON.stringify(sites)+');</script>';
writeFileSync('dist/cache-test.html',html.replace('</body>',()=>script+'</body>'));
