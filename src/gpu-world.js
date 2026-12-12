import { createSprayPass } from "./gpu-spray.js";
import * as THREE from "three";
import { catFace, catVertex } from "./gpu-cat.js";
import { worldShader } from "./gpu-world-shader.js";
import { shoreDistance } from "./terrain.js";

const kinds = {wood:1, shoots:2, blades:2, flowers:2, succulents:2, turf:3, shrubs:4,
  ground:5, rock:6, "near-ground":8};
const identity = new THREE.Matrix4();
const stride = 28;
const layout = (start, count, stepMode) => ({
  arrayStride: count*16, stepMode,
  attributes: Array.from({length: count}, (_, i) => ({shaderLocation:start+i, offset:i*16, format:"float32x4"})),
});

// Pack once per shared geometry. Forest chunks share vertex attributes and
// index buffers, only their per-instance windows change as the camera moves.
export function packVertices(g, k) {
  const a = g.attributes, p = a.position;
  const data = new Float32Array(p.count * 20);
  for (let i=0, j=0; i<p.count; i++, j+=20) {
    data[j]=p.getX(i); data[j+1]=p.getY(i); data[j+2]=p.getZ(i);
    data[j+4]=a.normal?.getX(i) ?? 0;
    data[j+5]=a.normal?.getY(i) ?? 1;
    data[j+6]=a.normal?.getZ(i) ?? 0;
    data[j+8]=a.color?.getX(i) ?? 1;
    data[j+9]=a.color?.getY(i) ?? 1;
    data[j+10]=a.color?.getZ(i) ?? 1;
    data[j+11]=1;
    if(k===5) {
      for(let b=0;b<4;b++) data[j+12+b]=a.groundMask.getComponent(i,b);
      for(let b=0;b<3;b++) data[j+16+b]=a.groundMask2.getComponent(i,b);
      data[j+19]=shoreDistance(data[j],data[j+2]);
      const shade=1-(a.canopyShade?.getX(i) ?? 0)*0.47;
      for(let b=8;b<11;b++) data[j+b]*=shade;
    } else if(k===7) {
      catVertex(g,i,data,j+12);
      for(let b=0;b<4;b++) {
        data[j+8+b]=a.skinWeight.getComponent(i,b);
        data[j+16+b]=a.skinIndex.getComponent(i,b);
      }
    } else if(k===8) {
      for(let b=0;b<4;b++) data[j+12+b]=a.blade.getComponent(i,b);
      data[j+16]=a.blade2.getX(i); data[j+17]=a.blade2.getY(i);
    } else {
      data[j+12]=a.uv?.getX(i) ?? 0; data[j+13]=a.uv?.getY(i) ?? 0;
      data[j+16]=a.leafFlutter?.getX(i) ?? 0; data[j+17]=a.leafFlutter?.getY(i) ?? 0;
    }
  }
  return data;
}

export function packInstances(o, data, from, to) {
  const a=o.geometry.attributes;
  for(let i=from;i<to;i++){
    const j=i*stride;
    if(a.ringA){
      for(let c=0;c<4;c++){
        data[j+c]=a.ringA.getComponent(i,c);
        data[j+4+c]=a.ringB.getComponent(i,c);
        data[j+8+c]=a.ringTint.getComponent(i,c);
      }
      continue;
    }
    for(let c=0;c<16;c++) data[j+c]=o.instanceMatrix.array[i*16+c];
    for(let c=0;c<3;c++){
      data[j+16+c]=o.instanceColor?.getComponent(i,c) ?? 1;
      data[j+24+c]=a.bendNormal?.getComponent(i,c) ?? 0;
    }
    if(a.taper) data[j+24]=a.taper.getX(i);
    data[j+19]=a.anchorHeight?.getX(i) ?? data[j+13];
    if(a.lodFade) for(let c=0;c<4;c++) data[j+20+c]=a.lodFade.getComponent(i,c);
    data[j+27]=a.canopyShade?.getX(i) ?? 0;
  }
}

// Rasterize into a sampleable HDR target on the same GPUDevice and queue
// as the sky/ocean graph. No CPU readback or copy between canvas contexts.
export function createGpuWorld(device, {scene, camera, sun, archipelago, cat, shared, light}) {
  const U=GPUBufferUsage, T=GPUTextureUsage;
  const resources=new Set();
  const own=r=>{resources.add(r);return r;};
  function buffer(size,usage,data){
    const b=own(device.createBuffer({size:Math.ceil(size/4)*4,usage:usage|U.COPY_DST,mappedAtCreation:!!data}));
    if(data){new Uint8Array(b.getMappedRange()).set(new Uint8Array(data.buffer,data.byteOffset,data.byteLength));b.unmap();}
    return b;
  }
  const draws=new Float32Array(4096*64), frame=new Float32Array(128);
  const objects=buffer(draws.byteLength,U.UNIFORM);
  const uniforms=buffer(frame.byteLength,U.UNIFORM);
  const skeleton=buffer(256*64,U.STORAGE);
  const single=buffer(stride*4,U.VERTEX);
  const samples = light ? 1 : 4;
  const shadowSize=light?1024:2048;
  const shadow=own(device.createTexture({size:[shadowSize,shadowSize],format:"depth32float",usage:T.RENDER_ATTACHMENT|T.TEXTURE_BINDING})).createView();
  let leaves;
  scene.traverse(o=>{if(o.material?.name==="shrubs") leaves=o.material.map;});
  function map(image,format,channels){
    const t=own(device.createTexture({size:[image.width,image.height],format,usage:T.TEXTURE_BINDING|T.COPY_DST}));
    device.queue.writeTexture({texture:t},image.data,{bytesPerRow:image.width*channels},[image.width,image.height]);
    return t.createView();
  }
  const both=GPUShaderStage.VERTEX|GPUShaderStage.FRAGMENT;
  const bind=device.createBindGroupLayout({entries:[
    {binding:0,visibility:both,buffer:{type:"uniform"}},
    {binding:1,visibility:both,buffer:{type:"uniform",hasDynamicOffset:true}},
    {binding:2,visibility:GPUShaderStage.VERTEX,buffer:{type:"read-only-storage"}},
    {binding:3,visibility:GPUShaderStage.FRAGMENT,texture:{}},
    {binding:4,visibility:GPUShaderStage.FRAGMENT,sampler:{}},
    {binding:5,visibility:GPUShaderStage.FRAGMENT,texture:{}},
  ]});
  const shade=device.createBindGroupLayout({entries:[
    {binding:0,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:"depth"}},
    {binding:1,visibility:GPUShaderStage.FRAGMENT,sampler:{type:"comparison"}},
  ]});
  const group=device.createBindGroup({layout:bind,entries:[
    {binding:0,resource:{buffer:uniforms}},{binding:1,resource:{buffer:objects,size:128}},
    {binding:2,resource:{buffer:skeleton}},{binding:3,resource:map(leaves.image,"rgba8unorm",4)},
    {binding:4,resource:device.createSampler({minFilter:"linear",magFilter:"linear",addressModeU:"repeat",addressModeV:"repeat"})},
    {binding:5,resource:map(shared.surfaceField.value.image,"r8unorm",1)},
  ]});
  const shadeGroup=device.createBindGroup({layout:shade,entries:[
    {binding:0,resource:shadow},{binding:1,resource:device.createSampler({compare:"less-equal",minFilter:"linear",magFilter:"linear"})},
  ]});
  const module=device.createShaderModule({label:"island geometry",code:worldShader});
  const buffers=[layout(0,5,"vertex"),layout(5,7,"instance")];
  function compile(depth){
    return device.createRenderPipelineAsync({
      label:depth?"island shadows":"island surfaces",
      layout:device.createPipelineLayout({bindGroupLayouts:depth?[bind]:[bind,shade]}),
      vertex:{module,entryPoint:depth?"vsShadow":"vs",buffers},
      fragment:{module,entryPoint:depth?"fsShadow":"fs",targets:depth?[]:[{format:"rgba16float"},{format:"rgba8unorm",writeMask:1}]},
      multisample:{count:depth ? 1 : samples},
      depthStencil:{format:"depth32float",depthWriteEnabled:true,depthCompare:"less"},
    });
  }
  let main,cast;
  const spray=createSprayPass(device,uniforms,samples,buffer);
  const ready=Promise.all([compile(false),compile(true),spray.ready]).then(r=>{[main,cast]=r;});
  const frustum=new THREE.Frustum(), sunlight=new THREE.Frustum();
  const vp=new THREE.Matrix4(), lightVP=new THREE.Matrix4();
  const depthRange=new THREE.Matrix4().makeScale(1,1,0.5).setPosition(0,0,0.5);
  const geometry=new WeakMap(), instanced=new WeakMap();
  const list=[], info={render:{triangles:0,calls:0}};
  let view, coverage, depth, width, height, count, refresh = true;
  const attachments = [], textures = [];
  function releaseTargets() {
    for (const t of textures) t.destroy();
    textures.length = attachments.length = 0;
  }
  function resize(w,h) {
    if (width === w && height === h) return;
    width = w;
    height = h;
    releaseTargets();
    function create(format, sampleCount, usage = 0) {
      const t = device.createTexture({size:[w,h], format, sampleCount, usage:T.RENDER_ATTACHMENT | usage});
      textures.push(t);
      return t.createView();
    }
    function color(format) {
      const resolved = create(format, 1, T.TEXTURE_BINDING);
      const msaa = samples > 1;
      attachments.push({
        view: msaa ? create(format, samples) : resolved,
        resolveTarget: msaa ? resolved : undefined,
        loadOp: "clear", storeOp: msaa ? "discard" : "store", clearValue: [0,0,0,0],
      });
      return resolved;
    }
    view = color("rgba16float");
    coverage = color("rgba8unorm");
    depth = create("depth32float", samples);
  }
  function vertexBuffer(g,k){
    const p=g.attributes.position;
    let entry=geometry.get(p);
    if(!entry){
      const data=packVertices(g,k);
      const ix=g.index?.array;
      entry={v:buffer(data.byteLength,U.VERTEX,data),version:p.version,
        index:ix?buffer(ix.byteLength,U.INDEX,ix):null,format:ix instanceof Uint32Array?"uint32":"uint16"};
      geometry.set(p,entry);
    }else if(p.version!==entry.version){
      device.queue.writeBuffer(entry.v,0,packVertices(g,k));
      entry.version=p.version;
    }
    return entry;
  }
  function instances(o,n){
    const a=o.geometry.attributes,attr=a.ringA??o.instanceMatrix;
    if(!attr)return single;
    let item=instanced.get(o);
    if(!item){
      const data=new Float32Array(attr.count*stride);
      item={data,buffer:buffer(data.byteLength,U.VERTEX),version:-1};
      instanced.set(o,item);
    }
    const version=attr.version+(o.instanceColor?.version??0);
    if(item.version!==version){
      const range=attr.updateRanges.length===1 ? attr.updateRanges[0] : null;
      const from=item.version<0||!range?0:Math.floor(range.start/attr.itemSize);
      const to=item.version<0||!range?n:Math.min(n,Math.ceil((range.start+range.count)/attr.itemSize));
      if(to>from) {
        packInstances(o,item.data,from,to);
        device.queue.writeBuffer(item.buffer,from*stride*4,item.data,from*stride,(to-from)*stride);
      }
      attr.clearUpdateRanges();
      o.instanceColor?.clearUpdateRanges();
      for(const name of ["anchorHeight","canopyShade","bendNormal","taper","lodFade","ringB","ringTint"])a[name]?.clearUpdateRanges();
      item.version=version;
    }
    return item.buffer;
  }
  function visit(o){
    if(o.isPoints || o.isLineSegments) return spray.collect(o,width,height);
    if(o.isLOD && o.autoUpdate)o.update(camera);
    if(!o.isMesh || !(o.layers.mask&1))return;
    const g=o.geometry,a=g.attributes,m=o.material;
    if(!a.position?.count || !m.visible || Array.isArray(m))return;
    const k=o.isSkinnedMesh?7:a.island?9:(kinds[m.name]??0);
    if(k===7 && o.renderOrder!==10)return;
    if(k===8){
      o.onBeforeRender(null,scene,camera);
      m.userData.ringInner.value.toArray(frame,68);
      m.userData.ringOuter.value.toArray(frame,72);
    }
    if(m.isShaderMaterial && !k || m.isMeshDepthMaterial || m.isMeshLambertMaterial && m.blendSrc===THREE.DstColorFactor)return;
    const n=o.isInstancedMesh?o.count:k===8?g.instanceCount:1;
    if(!n || !Number.isFinite(n))return;
    const visible=k===9||!o.frustumCulled||frustum.intersectsObject(o);
    const shadowed=refresh && o.castShadow && k!==7 && sunlight.intersectsObject(o);
    if(!visible&&!shadowed)return;
    const start=g.drawRange.start;
    const length=Math.min(g.drawRange.count,(g.index?.count??a.position.count)-start);
    if(length<=0||count*64>=draws.length)return;
    const id=count++,offset=id*64;
    const row=list[id]??={};
    row.mesh=vertexBuffer(g,k);
    row.inst=instances(o,n);
    row.n=n;row.start=start;row.length=length;
    row.visible=visible;row.casts=shadowed;
    if(k===7){
      o.skeleton.update();
      device.queue.writeBuffer(skeleton,0,o.skeleton.boneMatrices);
      // Bone matrices include the current root transform (identity bind).
      identity.toArray(draws,offset);
    }else o.matrixWorld.toArray(draws,offset);
    draws[offset+16]=m.color?.r??1;draws[offset+17]=m.color?.g??1;draws[offset+18]=m.color?.b??1;
    draws[offset+19]=1;draws[offset+20]=k;draws[offset+21]=o.isInstancedMesh?1:0;
    draws[offset+22]=m.roughness??0.78;
    const e=m.emissiveIntensity??0;
    draws[offset+24]=(m.emissive?.r??0)*e;
    draws[offset+25]=(m.emissive?.g??0)*e;
    draws[offset+26]=(m.emissive?.b??0)*e;
  }
  const dynamic=new Uint32Array(1);
  function draw(encoder,shadowPass){
    const pass=encoder.beginRenderPass({
      colorAttachments:shadowPass ? [] : attachments,
      depthStencilAttachment:{view:shadowPass?shadow:depth,depthLoadOp:"clear",depthClearValue:1,depthStoreOp:shadowPass?"store":"discard"},
    });
    pass.setPipeline(shadowPass?cast:main);
    if(!shadowPass)pass.setBindGroup(1,shadeGroup);
    let last=null;
    for(let i=0;i<count;i++){
      const row=list[i];
      if(!(shadowPass?row.casts:row.visible))continue;
      dynamic[0]=i*256;pass.setBindGroup(0,group,dynamic);
      const mesh=row.mesh;
      if(mesh!==last){
        pass.setVertexBuffer(0,mesh.v);
        if(mesh.index)pass.setIndexBuffer(mesh.index,mesh.format);
        last=mesh;
      }
      pass.setVertexBuffer(1,row.inst);
      if(mesh.index)pass.drawIndexed(row.length,row.n,row.start);
      else pass.draw(row.length,row.n,row.start);
      info.render.calls++;
      info.render.triangles+=row.length*row.n/3;
    }
    if(!shadowPass) spray.draw(pass);
    pass.end();
  }
  function render({time,wind,rain,pose,wet,magic,shadows,night,moteWave,gifts,skyFlash}) {
    info.render.calls=info.render.triangles=count=0;
    scene.updateMatrixWorld();
    vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(vp);
    vp.premultiply(depthRange).toArray(frame);
    refresh=refresh||shadows.pending;
    if(refresh){
      sun.shadow.updateMatrices(sun);
      const c=sun.shadow.camera;
      lightVP.multiplyMatrices(c.projectionMatrix,c.matrixWorldInverse);
      sunlight.setFromProjectionMatrix(lightVP);
      lightVP.premultiply(depthRange).toArray(frame,16);
      shadows.pending=false;
    }
    camera.position.toArray(frame,32);
    const a=archipelago.uniforms;
    a.sunDirection.value.toArray(frame,36);
    a.sunLight.value.toArray(frame,40);
    for(let i=40;i<43;i++)frame[i]/=Math.PI;
    a.skyLight.value.toArray(frame,44);
    a.bounceLight.value.toArray(frame,48);
    for(let i=44;i<51;i++)frame[i]*=(1+night*4)*(1+skyFlash);
    frame[47]=wet;
    const catUniforms=cat.debug.uniforms;
    frame[51]=catUniforms.catWet.value;
    shared.hazeAway.value.toArray(frame,52);frame[55]=scene.fog.density;
    frame.set([wind[0],wind[1],time,Math.min(1,rain/5),pose.x,pose.y,-pose.z,1],56);
    catFace(catUniforms,frame,64);
    shared.swell.value.toArray(frame,76);
    const w=magic?.wisp;
    frame[83]=0;
    if(w?.visible){
      frame.set([w.position[0],w.position[1],-w.position[2],w.glow],80);
      frame.set(w.colour,84);
    }
    frame[107] = frame[111] = 0;
    if (gifts.lamp?.strength) {
      const lamp = gifts.lamp;
      frame.set([lamp.x, lamp.y, -lamp.z, lamp.strength], 104);
    }
    if (moteWave) {
      frame.set([moteWave.x, moteWave.y, moteWave.z, moteWave.presence],108);
      frame.set([...moteWave.tint, moteWave.radius],112);
      frame[116] = moteWave.tail;
    }
    const far=archipelago.camera;
    vp.multiplyMatrices(far.projectionMatrix,far.matrixWorldInverse).premultiply(depthRange).toArray(frame,88);
    archipelago.scene.updateMatrixWorld();
    archipelago.scene.traverseVisible(visit);
    scene.traverseVisible(visit);
    device.queue.writeBuffer(uniforms,0,frame);
    if(count)device.queue.writeBuffer(objects,0,draws,0,count*64);
    const encoder=device.createCommandEncoder({label:"island"});
    if(refresh)draw(encoder,true);
    draw(encoder,false);
    device.queue.submit([encoder.finish()]);
    refresh=false;
  }
  return {ready,resize,render,info,get view(){return view;},get coverage(){return coverage;},get height(){return height;},
    dispose(){releaseTargets();for(const r of resources)r.destroy();resources.clear();}};
}
