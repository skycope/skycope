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
  let radius = clamp(head.w*params.w*0.45/max(a.w,0.1),0.65,36.0);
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
  function collect(o,width,height) {
    const a=o.geometry.attributes, u=o.material.uniforms;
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
