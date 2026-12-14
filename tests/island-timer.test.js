import test from "node:test";
import assert from "node:assert/strict";
import { createIslandTimer, passReport } from "../src/island-timer.js";

test("unsupported timestamps allocate nothing", () => {
  assert.equal(createIslandTimer({features:new Set()}), null);
});

test("timestamps pack only scheduled passes and skip outstanding readbacks", async t => {
  for (const [key,value] of Object.entries({
    GPUBufferUsage:{QUERY_RESOLVE:1,COPY_SRC:2,MAP_READ:4,COPY_DST:8},GPUMapMode:{READ:1}
  })) {
    const old = Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{value,configurable:true});
    t.after(()=>old ? Object.defineProperty(globalThis,key,old) : delete globalThis[key]);
  }
  let complete, destroyed = 0, unmapped = 0;
  const resource = {destroy(){destroyed++;}};
  const device = {
    features:new Set(["timestamp-query"]),
    createQuerySet:()=>resource,
    createBuffer:()=>({...resource,
      mapAsync:()=>new Promise(r=>{complete=r;}),
      getMappedRange:()=>new BigUint64Array([1n,1000001n,4n,4n,9n,3000009n]).buffer,
      unmap(){unmapped++;}
    })
  };
  const timer = createIslandTimer(device);
  const sizes = [];
  const encoder = { resolveQuerySet(q,from,n){sizes.push(n);},
    copyBufferToBuffer(a,b,c,d,size){assert.equal(size,sizes.at(-1)*8);} };
  function frame(shadow) {
    timer.begin();
    if (shadow) {timer.writes("sun");timer.writes("cat");}
    timer.writes("surface");
    timer.encode(encoder);
    timer.submitted();
  }
  frame(true);
  for(let i=0;i<4;i++)frame(false);
  assert.equal(timer.stats.busy,1);
  complete();
  await new Promise(setImmediate);
  for(let i=0;i<4;i++)frame(false);
  complete();
  await new Promise(setImmediate);
  assert.deepEqual(sizes,[6,2]);
  assert.equal(unmapped,2);
  assert.deepEqual(timer.stats.samples,[
    {frame:0,sunMs:1,catMs:0,surfaceMs:3},
    {frame:8,sunMs:null,catMs:null,surfaceMs:1}
  ]);
  for(let i=0;i<4;i++)frame(true);
  timer.dispose();
  complete();
  await new Promise(setImmediate);
  assert.equal(destroyed,3);
  assert.equal(timer.stats.samples.length,2);
});

test("pass statistics exclude missing samples but keep real zero durations", () => {
  const rows = passReport({samples:[{frame:0,sunMs:null},{frame:4,sunMs:0},{frame:8,sunMs:4}]},[{water:3}]);
  assert.deepEqual(rows,[
    {group:"island",pass:"sunMs",samples:2,p50Ms:0,p95Ms:4,maxMs:4},
    {group:"atmosphere",pass:"water",samples:1,p50Ms:3,p95Ms:3,maxMs:3}
  ]);
  assert.deepEqual(passReport(null,undefined),[]);
});
