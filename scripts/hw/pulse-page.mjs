// npm run build && node scripts/hw/pulse-page.mjs && node scripts/hw/serve.mjs 5378 dist
// Open /pulse-test.html?perf&seed=1847&weather=clear&minutes=1290 in a fresh profile.
import { readFileSync, writeFileSync } from 'node:fs';
import { installProbe, pageKit } from './lib.mjs';

async function run() {
  const log = document.createElement('pre');
  log.style.cssText = 'position:fixed;inset:8px auto auto 8px;z-index:2147483647;background:#071a23ee;color:white;font:13px/1.5 monospace;padding:12px;white-space:pre-wrap;max-width:90vw';
  document.body.append(log);
  const say = line => log.textContent += line+'\n';
  const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms));
  const q = (values,p) => values.filter(Number.isFinite).sort((a,b)=>a-b)[Math.ceil(values.filter(Number.isFinite).length*p)-1]?.toFixed(1) ?? '-';
  try {
    say('Local test · first and repeat light wave');
    for(let i=0;i<900 && window.skycope?.revealedAt===undefined;i++) await sleep(100);
    const s=window.skycope;
    if (!s?.waking) throw Error('Requires ?perf and WebGPU');
    pageKit();
    s.budget.pin(0);
    const gift='tideglow';
    const source=s.waking.freeze(gift,0);
    const {x,z}=source;
    s.waking.clear();
    const yaw=Math.atan2(x-s.walker.cat.x,z-s.walker.cat.z);
    window.__kit.place(x-4*Math.sin(yaw),z-4*Math.cos(yaw),yaw,.25,3.4);
    await sleep(8500);
    say('Q0 · goal fps, frames · ms · interval p50/p95/max · CPU p95 · sky+sea GPU p95 · gaps >25ms');
    for (const phase of ['before','first','repeat']) {
      const hw=window.__hw, start=hw.frames.length;
      if (phase!=='before') s.waking.play(gift);
      await sleep(6000);
      const f=hw.frames.slice(start);
      if (document.hidden || f.length<2 || +document.querySelector('#sky').dataset.gpuErrors)
        throw Error('Invalid sample, check tab visibility and GPU');
      const intervals=f.slice(1).map((r,i)=>r[0]-f[i][0]);
      say([phase,[...new Set(f.map(r=>r[6]))].join(','),f.length,[.5,.95,1].map(p=>q(intervals,p)).join('/'),q(f.map(r=>r[1]),.95),
        q(f.map(r=>r[4]),.95),intervals.filter(d=>d>25).length].join('   '));
      s.waking.clear();
      await sleep(1200);
    }
    say('Finished');
  } catch (e) { say(String(e)); }
}
const html=readFileSync('dist/index.html','utf8');
const script='<script>('+installProbe.toString()+')({hooks:false});\n'+pageKit.toString()+'\n('+run.toString()+')();</script>';
writeFileSync('dist/pulse-test.html',html.replace('</body>',()=>script+'</body>'));
