import { groundHeight } from "./terrain.js";

// One batch for rain, impacts and airborne spray. The coverage attachment
// reserves red for geometry. G/B carry premultiplied cool/warm light and
// alpha stores opacity so drops also composite over the later ocean pass.
const shader = /* wgsl */ `
struct Frame { vp: mat4x4f, }
@group(0) @binding(0) var<uniform> frame: Frame;
struct Varying {
  @builtin(position) position: vec4f,
  @location(0) local: vec2f,
  @location(1) light: vec3f,
}
@vertex fn vs(@builtin(vertex_index) index:u32, @location(0) head:vec4f,
              @location(1) tail:vec4f, @location(2) params:vec4f) -> Varying {
  let uv = vec2f(f32((index >> 1u) & 1u), f32(index & 1u))*2.0-1.0;
  let a = frame.vp*vec4f(head.xyz,1);
  let b = frame.vp*vec4f(tail.xyz,1);
  let delta = (a.xy/max(a.w,0.01)-b.xy/max(b.w,0.01))*params.zw*0.5;
  let axis = normalize(delta+vec2f(0.00001,0.0));
  let radius = clamp(head.w*params.w*0.45/max(a.w,0.1),select(0.65,3.0,params.x<0.0),36.0);
  var out:Varying;
  let offset = axis*(uv.x*radius+(uv.x-1.0)*min(length(delta),54.0)*0.5)
             + vec2f(-axis.y,axis.x)*uv.y*radius;
  out.position = vec4f(a.xy+offset*2.0*a.w/params.zw,a.zw);
  out.local = uv;
  out.light = vec3f(params.xy,tail.w*smoothstep(0.1,0.6,a.w));
  return out;
}
@fragment fn fs(i:Varying) -> @location(1) vec4f {
  let r = dot(i.local,i.local);
  // Firelight adds energy to the warm channel without obscuring the
  // water or changing the underlying depth and silhouette coverage.
  if (i.light.x < 0.0) {
    let light = (exp(-42.0*r)+0.15*exp(-5.5*r))*i.light.z;
    return vec4f(0.0,0.0,light,0.0);
  }
  let opacity = (1.0-smoothstep(0.12,1.0,r))*i.light.z*(0.76+0.24*i.local.x);
  return vec4f(0,i.light.xy*opacity,opacity);
}`;

export function createSprayPass(device, uniforms, samples, buffer) {
  const module = device.createShaderModule({code:shader, label:"rain and spray"});
  const blend = {srcFactor:"one", dstFactor:"one-minus-src-alpha"};
  let pipeline, group;
  const ready = device.createRenderPipelineAsync({
    layout:"auto",
    vertex:{module,entryPoint:"vs",buffers:[{
      arrayStride:48, stepMode:"instance",
      attributes:[0,1,2].map(i=>({shaderLocation:i, offset:16*i, format:"float32x4"})),
    }]},
    primitive:{topology:"triangle-strip"},
    fragment:{module,entryPoint:"fs",targets:[
      {format:"rgba16float",writeMask:0},
      {format:"rgba8unorm",writeMask:14,blend:{color:blend,alpha:blend}},
    ]},
    depthStencil:{format:"depth32float",depthCompare:"less",depthWriteEnabled:false},
    multisample:{count:samples},
  }).then(p=>{
    pipeline=p;
    group=device.createBindGroup({layout:p.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:uniforms}}]});
  });
  const data = new Float32Array(16384*12);
  const instances = buffer(data.byteLength,GPUBufferUsage.VERTEX);
  let used=0;
  function particle(x,y,z,size,alpha,w,h,glow) {
    if(used>=data.length || alpha<0.004)return;
    const j=used;
    data[j]=data[j+4]=x; data[j+1]=data[j+5]=y; data[j+2]=data[j+6]=z;
    data[j+3]=size; data[j+7]=alpha;
    data[j+8]=glow?-1:1;data[j+9]=0;data[j+10]=w;data[j+11]=h;
    used+=12;
  }
  // Reuse the simulation's seeds and live controller. All three groups
  // answer calls. Only the escort trails the running cat.
  function fireflies(a,u,w,h) {
    const escort=u.escort.value,home=u.home.value,eye=u.roam.value;
    const trail=u.trail.value,t=u.time.value,call=u.call.value,sleep=u.sleep.value;
    const born=u.born.value;
    for(let i=0;i<a.trait.count;i++){
      const seed=a.trait.getX(i),r=a.trait.getY(i),lift=a.trait.getZ(i);
      const kind=a.kind.getX(i),blink=a.kind.getY(i);
      let x,y,z,weight=1;
      if(kind===0){
        weight=Math.min(1,(0.12+0.26*u.gather.value-blink)/0.06);
        if(weight<=0)continue;
        const angle=seed*6.283+t*(0.22+0.38*r)*(seed*13.7%1>0.5?1:-1);
        const rad=escort.w*(0.3+r*1.1)*(1-0.75*sleep)*(1-0.35*call)+trail.z*r;
        x=escort.x+Math.cos(angle)*rad-trail.x*(0.1+r*r*1.3);
        z=escort.z+Math.sin(angle)*rad-trail.y*(0.1+r*r*1.3);
        y=escort.y+(lift*1.4-0.25+0.18*Math.sin(t*0.9+seed*31))*(1-sleep)+sleep*lift*0.12;
      }else if(kind===1){
        const angle=seed*6.283+t*0.055*(r-0.5);
        x=home.x+Math.cos(angle)*home.w*Math.sqrt(r);
        z=home.z+Math.sin(angle)*home.w*Math.sqrt(r);
        y=home.y+0.6+lift*u.homeSpan.value*0.73+0.24*Math.sin(t+seed*24);
      }else{
        x=seed*36+Math.sin(t*0.05+lift*9)*4;
        z=r*36+Math.cos(t*0.04+seed*7)*4;
        x-=36*Math.round((x-eye.x)/36);z-=36*Math.round((z-eye.z)/36);
        weight=Math.max(0,1-((x-eye.x)**2+(z-eye.z)**2)/324);
        if(weight<=0)continue;
        y=0.4+lift*lift*3.2+Math.sin(t*0.6+seed*40)*0.25;
      }
      const ground=groundHeight(x,-z);
      y=kind===2?ground+y:Math.max(y,ground+0.12);
      if(born.w<20){
        const age=born.w-1.2-5*(kind===0?0.6+0.4*seed:kind===1?0.5*seed:0.3+0.5*seed);
        if(age<0)continue;
        const k=Math.min(1,age/2.8),travel=k*k*(3-2*k);
        x=born.x+(x-born.x)*travel;y=born.y+(y-born.y)*travel;z=born.z+(z-born.z)*travel;
        weight*=Math.min(1,age*3);
      }
      const pulse=Math.max(0,Math.sin(t*(0.9+r*0.7)+blink*6.283))**6;
      particle(x,y,z,0.064,weight*u.level.value*(0.21+pulse+call)*(.36+.64*u.night.value),w,h,true);
    }
  }
  function collect(o,width,height) {
    const a=o.geometry.attributes, u=o.material.uniforms;
    if(a.kind && a.trait && u?.escort)return fireflies(a,u,width,height);
    if(a.trait && u?.waveSource){
      const eye=u.eye.value, drift=u.drift.value,sun=u.sunDir.value;
      const wave=u.wave.value,source=u.waveSource.value,t=u.time.value;
      // Keep large seeds and the embers caught by the waking front.
      for(let i=0;i<a.position.count;i++){
        const size=a.trait.getX(i),phase=a.trait.getY(i);
        if(size<1.18 && wave.z<=0)continue;
        let x=a.position.getX(i)+drift.x+0.6*Math.sin(t*0.37+phase)-eye.x;
        let z=a.position.getZ(i)+drift.z+0.6*Math.cos(t*0.29+phase*0.8)-eye.z;
        let y=a.position.getY(i)+drift.y+0.36*Math.sin(t*0.53+phase*1.7)-eye.y;
        x-=14*Math.round(x/14);z-=14*Math.round(z/14);y-=4.9*Math.floor((y+0.6)/4.9);
        const d2=x*x+y*y+z*z;
        if(d2>49 || d2<0.09)continue;
        const facing=Math.max(0,(x*sun.x+y*sun.y+z*sun.z)/Math.sqrt(d2));
        let power=(0.018+0.34*facing**8)*size;
        if(wave.z>0 && phase*0.37%1<0.35){
          const age=(wave.x-Math.hypot(x+eye.x-source.x,z+eye.z-source.z))/Math.max(wave.y,0.1);
          if(age>0 && age<3){
            power+=wave.z*Math.sin(Math.PI*age/3);
            y+=1-Math.exp(-age*1.2);
          }
        }
        power*=Math.min(1,(49-d2)/20,(y+0.6)*3,(4.3-y)*3);
        particle(x+eye.x,y+eye.y,z+eye.z,0.009*size,power,width,height,true);
      }
      return;
    }
    if(a.puff){
      const m=o.instanceMatrix.array,b=o.matrixWorld.elements;
      for(let i=0;i<o.count;i++){
        const j=i*16,x=m[j+12],y=m[j+13],z=m[j+14];
        particle(b[0]*x+b[4]*y+b[8]*z+b[12],b[1]*x+b[5]*y+b[9]*z+b[13],
          b[2]*x+b[6]*y+b[10]*z+b[14],m[j],a.puff.getX(i),width,height,false);
      }
      return;
    }
    const rain=o.isLineSegments && u?.intensity;
    const impact=o.isPoints && a.age && u?.brightness;
    const spray=o.isPoints && a.birth && a.velocity && u?.dustTime;
    if (!rain && !impact && !spray) return;
    const water=spray && o.material.defines?.WATER !== undefined;
    const count=Math.min(a.position.count,o.geometry.drawRange.count);
    for(let i=0;i<count && used<data.length;i+=rain?2:1) {
      let x=a.position.getX(i), y=a.position.getY(i), z=a.position.getZ(i);
      let tx=x, ty=y, tz=z, size, alpha, warm=0;
      if(rain) {
        tx=a.position.getX(i+1); ty=a.position.getY(i+1); tz=a.position.getZ(i+1);
        size=0.002;
        alpha=u.intensity.value;
      } else if(impact) {
        const age=a.age.getX(i);
        size=0.014+age*0.036;
        alpha=(1-age)*u.brightness.value*0.45;
      } else {
        const t=u.dustTime.value-a.birth.getX(i);
        const seed=a.birth.getY(i);
        const life=water ? 1+0.6*seed : 0.55+seed*0.5;
        if(t<=0 || t>=life) continue;
        size=water ? a.birth.getZ(i) : 0.003+seed*0.002;
        const drag=water ? 0.45+Math.min(4,size*10) : 3;
        const g=water?9.8:4;
        const decay=Math.exp(-drag*t), travel=(1-decay)/drag;
        const vx=a.velocity.getX(i), vy=a.velocity.getY(i), vz=a.velocity.getZ(i);
        x+=vx*travel; y+=vy*travel-g*(t-travel)/drag; z+=vz*travel;
        if(water && y<a.birth.getW(i)) continue;
        tx=x-vx*decay*0.016; ty=y-(vy*decay-g*travel)*0.016; tz=z-vz*decay*0.016;
        // The emitting systems live under the mirrored coast root.
        z=-z; tz=-tz;
        alpha=(1-t/life)*(water?0.83:0.55)/(1+size*6);
        warm=water?0:1;
      }
      const j=used;
      data[j]=x; data[j+1]=y; data[j+2]=z; data[j+3]=size;
      data[j+4]=tx; data[j+5]=ty; data[j+6]=tz; data[j+7]=alpha;
      data[j+8]=1-warm; data[j+9]=warm; data[j+10]=width; data[j+11]=height;
      used+=12;
    }
  }
  function draw(pass) {
    if(!used) return;
    device.queue.writeBuffer(instances,0,data,0,used);
    pass.setPipeline(pipeline);
    pass.setBindGroup(0,group);
    pass.setVertexBuffer(0,instances);
    pass.draw(4,used/12);
    used=0;
  }
  return {ready,collect,draw};
}
