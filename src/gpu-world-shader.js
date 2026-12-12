import { groundShader } from "./gpu-ground.js";
import { catShader } from "./gpu-cat.js";
import { plantShader } from "./gpu-plants.js";

// HDR RGB and linear ray distance (metres) travel together to the ocean.
// Depth32 is private to rasterization. Empty pixels have zero distance.
export const worldShader = /* wgsl */ `
diagnostic(off, derivative_uniformity);
struct Scene {
  projection: mat4x4f, sunProjection: mat4x4f,
  eye: vec4f, sun: vec4f, key: vec4f, sky: vec4f, bounce: vec4f,
  haze: vec4f, windTime: vec4f, cat: vec4f, face: vec4f,
  inner: vec4f, outer: vec4f, swell: vec4f, wisp: vec4f, glow: vec4f,
  farProjection: mat4x4f, lamp: vec4f, wave: vec4f, crest: vec4f, tail: vec4f,
}
struct ObjectData {
  model:mat4x4f, tint:vec4f, props:vec4f, emission:vec4f, params:vec4f
}
struct Surface { color:vec3f, normal:vec3f, rough:f32 }
@group(0) @binding(0) var<uniform> scene:Scene;
@group(0) @binding(1) var<uniform> obj:ObjectData;
@group(0) @binding(2) var<storage,read> bones:array<mat4x4f>;
@group(0) @binding(3) var leaves:texture_2d<f32>;
@group(0) @binding(4) var tiling:sampler;
@group(0) @binding(5) var noiseTex:texture_2d<f32>;
@group(1) @binding(0) var shadows:texture_depth_2d;
@group(1) @binding(1) var shadowSampler:sampler_comparison;
${plantShader}
${groundShader}
${catShader}
struct Vertex {
  @location(0) pos:vec4f, @location(1) norm:vec4f, @location(2) color:vec4f,
  @location(3) extra:vec4f, @location(4) aux:vec4f,
  @location(5) a:vec4f, @location(6) b:vec4f, @location(7) c:vec4f, @location(8) d:vec4f,
  @location(9) tint:vec4f, @location(10) lod:vec4f, @location(11) bend:vec4f
}
struct Pixel {
  @builtin(position) clip:vec4f, @location(0) world:vec3f, @location(1) n:vec3f,
  @location(2) base:vec4f, @location(3) extra:vec4f, @location(4) aux:vec4f,
  @location(5) local:vec3f, @location(6) fades:vec2f
}
fn vertex(v:Vertex, shadow:bool)->Pixel {
  var o:Pixel;
  let k=obj.props.x;
  o.clip=vec4f(2,2,2,1);
  o.fades=vec2f(1,0);
  var p=v.pos.xyz;
  var n=v.norm.xyz;
  var model=obj.model;
  o.local=p;
  o.base=v.color*obj.tint;
  o.extra=v.extra;
  o.aux=v.aux;
  if(k==8.0) {
    let tuft=grow_clump(v.extra,v.aux.xy,v.a,v.b,v.c,scene.inner.xyz,scene.outer.xyz,scene.eye.xyz);
    p=tuft.position; n=tuft.normal; o.base=vec4f(tuft.color,1); o.fades.x=tuft.fade;
    model=mat4x4f(vec4f(1,0,0,0),vec4f(0,1,0,0),vec4f(0,0,1,0),vec4f(0,0,0,1));
  } else if(k==7.0) {
    let idx=vec4u(v.aux);
    let skin=bones[idx.x]*v.color.x+bones[idx.y]*v.color.y+bones[idx.z]*v.color.z+bones[idx.w]*v.color.w;
    p=(skin*vec4f(p,1)).xyz; n=(skin*vec4f(n,0)).xyz;
    o.base=vec4f(1);
  } else if(obj.props.y>0.0) {
    model=model*mat4x4f(v.a,v.b,v.c,v.d);
    let dist=distance(model[3].xyz,scene.eye.xyz);
    if(v.lod.y!=0.0){o.fades.x=saturate((dist-v.lod.x)/abs(v.lod.y));}
    if(v.lod.z>0.0){o.fades.y=saturate(1.0+(dist-v.lod.z)/max(v.lod.w,0.001));}
    if(o.fades.x<=o.fades.y){return o;}
    o.base=vec4f(o.base.rgb*v.tint.rgb*(1.0-0.48*v.bend.w),o.base.w);
    if(k==1.0){let taper=mix(1.0,v.bend.x,saturate(p.y+0.5));p=vec3f(p.x*taper,p.y,p.z*taper);}
  }
  let basis=mat3x3f(model[0].xyz,model[1].xyz,model[2].xyz);
  let scale2=vec3f(dot(basis[0],basis[0]),dot(basis[1],basis[1]),dot(basis[2],basis[2]));
  o.n=normalize(basis*(n/max(scale2,vec3f(0.00000001))));
  var w=(model*vec4f(p,1)).xyz;
  if(k>=1.0 && k<=4.0){
    let root=vec3f(model[3].x,v.tint.w,model[3].z);
    w=plant_motion(w,p,root,v.aux.xy,k);
    if(k>1.0 && dot(v.bend.xyz,v.bend.xyz)>0.25){o.n=normalize(mix(o.n,v.bend.xyz,0.42));}
  }
  o.world=w;
  o.clip=scene.projection*vec4f(w,1);
  if(k==9.0){o.clip=scene.farProjection*vec4f(w,1);o.clip.z=o.clip.w*0.999999;}
  if(shadow){o.clip=scene.sunProjection*vec4f(w,1);}
  return o;
}
@vertex fn vs(v:Vertex)->Pixel{return vertex(v,false);}
@vertex fn vsShadow(v:Vertex)->Pixel{return vertex(v,true);}
fn cutout(i:Pixel)->vec3f {
  let noise=fract(52.982*fract(dot(floor(i.clip.xy),vec2f(0.06711056,0.00583715))));
  if(noise>=i.fades.x || noise<i.fades.y){discard;}
  if(obj.props.x==4.0){
    let leaf=textureSample(leaves,tiling,i.extra.xy);
    if(leaf.w<0.37){discard;}
    return leaf.rgb;
  }
  return vec3f(1);
}
@fragment fn fsShadow(i:Pixel){_ = cutout(i);}
fn shade(p:vec3f,n:vec3f)->f32{
  let m=scene.sunProjection*vec4f(p+n*0.013,1);
  let uv=m.xy*vec2f(0.5,-0.5)+0.5;
  let border=max(abs(m.x),abs(m.y));
  if(border>=1.0){return 1.0;}
  let texel=0.66/vec2f(textureDimensions(shadows));
  let z=m.z-0.00022;
  let light=0.25*(textureSampleCompareLevel(shadows,shadowSampler,uv+texel,z)
    +textureSampleCompareLevel(shadows,shadowSampler,uv-texel,z)
    +textureSampleCompareLevel(shadows,shadowSampler,uv+vec2f(texel.x,-texel.y),z)
    +textureSampleCompareLevel(shadows,shadowSampler,uv+vec2f(-texel.x,texel.y),z));
  return mix(light,1.0,smoothstep(0.8,1.0,border));
}
struct LandPixel { @location(0) hdr:vec4f, @location(1) coverage:vec4f }
@fragment fn fs(i:Pixel)->LandPixel{
  let k=obj.props.x;
  let p=i.world;
  let toEye=scene.eye.xyz-p;
  let dist=max(length(toEye),0.001);
  let v=toEye/dist;
  var n=normalize(i.n);
  let foliage=(k>=2.0 && k<=4.0)||k==8.0;
  if(foliage && dot(n,v)<0.0){n=-n;}
  let wet=scene.sky.w;
  var mat=Surface(i.base.rgb*cutout(i),n,obj.props.z);
  if(k==5.0){mat=ground_surface(p,n,mat.color,i.extra,i.aux,wet);}
  if(k==6.0){mat=stone_surface(p,n,mat.color,wet);}
  if(k==7.0){
    mat.color=cat_face(i.extra,i.local,scene.cat.w*scene.bounce.w,scene.face);
    mat.rough=select(0.8,0.15,i.extra.w>0.5 && i.extra.w<1.5);
  }
  if(k==9.0){
    let farShade=0.56+0.26*max(dot(n,scene.sun.xyz),0.0)+n.y*0.06;
    return LandPixel(vec4f(scene.haze.rgb*farShade,dist),vec4f(1,0,0,0));
  }
  if(foliage && dist<0.8 && smoothstep(0.1,0.8,dist)<fract(i.clip.x*0.133+i.clip.y*0.371)){discard;}
  n=mat.normal;
  let l=scene.sun.xyz;
  let nl=dot(n,l);
  let sh=shade(p,n);
  let sun=scene.key.rgb*sh;
  let up=0.5+0.5*n.y;
  // Cool skylight fills the shade. The lower hemisphere receives a
  // warm diffuse bounce, strongest on faces turned toward the sand.
  var indirect=mix(scene.bounce.rgb*vec3f(1.12,1.0,0.87),scene.sky.rgb,up*up);
  indirect*=0.73+0.27*sh;
  if(foliage){
    let back=0.18+0.55*pow(saturate(dot(v,-l)),4.0);
    indirect+=sun*max(-nl,0.0)*back*vec3f(1.15,1.05,0.57);
  }
  if(k==7.0){indirect+=scene.sky.rgb*(0.15+0.44*pow(1.0-saturate(dot(n,v)),3.0));}
  let halfDir=normalize(v+l);
  let rough=clamp(mat.rough,0.13,1.0);
  let gloss=2.0/(rough*rough*rough*rough);
  let spec=(0.035+0.28*pow(1.0-saturate(dot(n,v)),5.0))*pow(saturate(dot(n,halfDir)),gloss)*(gloss+2.0)*0.125;
  var color=mat.color*indirect+(mat.color+spec)*sun*max(nl,0.0);
  if(k==5.0 || k==6.0){
    let d=p-scene.cat.xyz;
    let at=d.xz+scene.sun.xz*0.16/max(0.25,scene.sun.y);
    let touch=exp(-dot(d.xz,d.xz)*15.0);
    color*=1.0-(touch*0.47+0.31*exp(-dot(at,at)*14.0)*sh)*exp(-abs(d.y)*5.0);
  }
  let dw=scene.wisp.xyz-p;
  color+=mat.color*scene.glow.rgb*scene.wisp.w*0.13/(0.05+dot(dw,dw));
  let dl=scene.lamp.xyz-p;
  color+=mat.color*vec3f(1,0.54,0.19)*scene.lamp.w/(0.24+dot(dl,dl));
  if(scene.wave.w>0.0){
    let delta=length(p-scene.wave.xyz)-scene.crest.w;
    let front=exp(-abs(delta)/select(max(0.1,scene.tail.x),0.21,delta>0.0));
    color+=scene.crest.rgb*scene.wave.w*front*(mat.color+0.12);
  }
  color+=obj.emission.rgb;
  let haze=dist*scene.haze.w;
  color=mix(scene.haze.rgb,color,exp(-haze*(haze+0.23)));
  return LandPixel(vec4f(max(color,vec3f(0)),dist),vec4f(1,0,0,0));
}
`;
