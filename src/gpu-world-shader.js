import { faunaShader } from "./gpu-fauna.js";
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
  catProjection: mat4x4f, horizonSun:vec4f, horizonAway:vec4f,
  extinction:vec4f, islands:array<vec4f,5>, litHaze:vec4f,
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
@group(0) @binding(7) var noiseVolume:texture_3d<f32>;
@group(0) @binding(6) var leafSampler:sampler;
@group(1) @binding(2) var catDepth:texture_depth_2d;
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
${faunaShader}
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
    let comb=cat_groom(vec2f(v.pos.w,v.norm.w));
    o.base=vec4f(comb,1);
    o.aux=vec4f((skin*vec4f(comb,0.0)).xyz,0.0);
  } else if(k>=20.0 && k<=25.0){
    let body=fauna_pose(k,v);
    p=body.p; n=body.n;
    model=model*mat4x4f(vec4f(v.a.xyz,0),vec4f(v.b.xyz,0),vec4f(v.c.xyz,0),v.d);
    o.extra=vec4f(v.norm.xyz,v.a.w);
    o.base.w=v.b.w;
  } else if(obj.props.y>0.0) {
    model=model*mat4x4f(v.a,v.b,v.c,v.d);
    if(k==6.0){o.aux.w=v.tint.w;}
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
    if(k>1.0 && dot(v.bend.xyz,v.bend.xyz)>0.25){o.n=normalize(mix(o.n,v.bend.xyz*vec3f(1,1,-1),0.42));}
  }
  o.world=w;
  o.clip=scene.projection*vec4f(w,1);
  if(k==9.0){o.clip=scene.farProjection*vec4f(w,1);o.clip.z=mix(o.clip.w,o.clip.z,0.0003);}
  if(shadow){
    o.clip=scene.sunProjection*vec4f(w,1);
    if(k==7.0){
      let q=scene.catProjection*vec4f(w,1);
      o.clip=vec4f(q.xy*2.0-1.0,q.z,1.0);
    }
  }
  return o;
}
@vertex fn vs(v:Vertex)->Pixel{return vertex(v,false);}
@vertex fn vsShadow(v:Vertex)->Pixel{return vertex(v,true);}
// Stagger the four MSAA samples across a transition. Neighbouring levels
// use the same pattern so they divide the pixel instead of punching holes.
fn lod_mask(i:Pixel, samples:f32, closeFade:f32)->u32 {
  if(i.fades.x>=1.0 && i.fades.y<=0.0 && closeFade>=1.0){return 15u;}
  let noise=fract(52.982*fract(dot(floor(i.clip.xy),vec2f(0.06711056,0.00583715))));
  let lo=u32(clamp(ceil(i.fades.y*samples-noise),0.0,samples));
  let hi=u32(clamp(ceil(i.fades.x*closeFade*samples-noise),0.0,samples));
  if(hi<=lo){discard;}
  return (1u<<hi)-(1u<<lo);
}
// Only the outer edge gets partial coverage. Leaf interiors always
// write depth. A narrow footprint avoids transparent-looking crowns.
fn cutout(i:Pixel)->vec4f {
  if(obj.props.x==4.0){
    let leaf=textureSample(leaves,leafSampler,i.extra.xy);
    let edge=clamp(fwidth(leaf.w)*0.4,0.035,0.17);
    return vec4f(leaf.rgb,smoothstep(0.37-edge,0.37+edge,leaf.w));
  }
  if(obj.props.x==2.0 && i.extra.z>0.5){
    let q=abs(i.extra.xy);
    let shape=dot(q,q)+1.36*q.x*q.y;
    let edge=clamp(fwidth(shape)*0.45,0.01,0.15);
    return vec4f(vec3f(1.0),1.0-smoothstep(0.85-edge,0.85+edge,shape));
  }
  return vec4f(1);
}
@fragment fn fsShadow(i:Pixel){
  _ = lod_mask(i,1.0,1.0);
  if(cutout(i).w<0.5){discard;}
}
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
// The moving cat has a tight, separate map. Both maps shadow direct
// light only, so the penumbra retains the colour of the sky.
fn cat_visibility(p:vec3f,n:vec3f,ownSkin:bool)->f32{
  if(scene.tail.w<0.5 || distance(scene.cat.xyz,p)>4.5){return 1.0;}
  let q=scene.catProjection*vec4f(p+n*select(0.002,0.007,ownSkin),1.0);
  let uv=vec2f(q.x,1.0-q.y);
  if(any(uv<=vec2f(0.0)) || any(uv>=vec2f(1.0)) || q.z>=1.0){return 1.0;}
  let z=q.z-select(0.00015,0.00055,ownSkin);
  let d=vec2f(0.83,0.39)/vec2f(textureDimensions(catDepth));
  let e=vec2f(-d.y,d.x);
  return 0.25*(textureSampleCompareLevel(catDepth,shadowSampler,uv+d,z)
    +textureSampleCompareLevel(catDepth,shadowSampler,uv-d,z)
    +textureSampleCompareLevel(catDepth,shadowSampler,uv+e,z)
    +textureSampleCompareLevel(catDepth,shadowSampler,uv-e,z));
}

fn sun_side(view:vec3f)->f32{
  let l=normalize(scene.sun.xz+vec2f(0.00001));
  return pow(saturate(0.5-0.5*dot(normalize(view.xz+vec2f(0.00001)),l)),2.5);
}

fn island_colour(i:Pixel,n:vec3f,v:vec3f,dist:f32)->vec3f{
  let tag=u32(i.extra.z);
  let info=scene.islands[min(tag/4u,4u)];
  let biome=tag%4u;
  let p=i.world.xz+info.y*1.37;
  let height=i.world.y;
  let patchiness=soil_noise(p/38.0);
  let detail=1.0-smoothstep(3.0,7.0,dist*scene.extinction.w);
  let crown=mix(0.5,soil_noise(p/11.0),detail);
  let granite=mix(vec3f(0.14,0.146,0.155),vec3f(0.38,0.31,0.245),patchiness);
  var paint=mix(vec3f(0.013,0.048,0.028),vec3f(0.068,0.133,0.049),crown);
  if(biome==1u){paint=mix(vec3f(0.065,0.082,0.044),vec3f(0.26,0.24,0.11),patchiness);}
  if(biome==2u){paint=granite*(0.82+0.36*crown);}
  if(biome==3u){paint=mix(vec3f(0.52,0.41,0.26),paint,smoothstep(0.32,0.67,height/max(1.0,info.x))*crown);}
  paint=mix(paint,granite,smoothstep(0.52,0.84,1.0-n.y+patchiness*0.21));
  paint=mix(vec3f(0.082,0.081,0.075),paint,smoothstep(1.2,4.0+patchiness*3.0,height));
  paint=mix(vec3f(0.57,0.62,0.64),paint,smoothstep(0.05,0.8,height));
  let lit=paint*(scene.key.rgb*saturate(dot(n,scene.sun.xyz))*(0.61+0.39*crown)+scene.sky.rgb*(0.58+0.42*n.y));
  let air=mix(scene.horizonAway.rgb,scene.horizonSun.rgb,sun_side(v));
  let transmit=exp(-dist*scene.extinction.rgb);
  return lit*transmit+air*(1.0-transmit);
}
struct LandPixel { @location(0) hdr:vec4f, @location(1) coverage:vec4f, @builtin(sample_mask) mask:u32 }
@fragment fn fs(i:Pixel)->LandPixel{
  let k=obj.props.x;
  let p=i.world;
  let toEye=scene.eye.xyz-p;
  let dist=max(length(toEye),0.001);
  let v=toEye/dist;
  var n=normalize(i.n);
  let foliage=(k>=2.0 && k<=4.0)||k==8.0;
  if(foliage && dot(n,v)<0.0){n=-n;}
  let texel=cutout(i);
  let lens=select(1.0,smoothstep(0.085,0.32,dist),foliage);
  let samples=lod_mask(i,scene.eye.w,lens*texel.w);
  let wet=scene.sky.w;
  var mat=Surface(i.base.rgb*texel.rgb,n,obj.props.z);
  if(k==5.0){mat=ground_surface(p,n,mat.color,i.extra,i.aux,wet);}
  if(k==6.0){mat=stone_surface(p,n,mat.color,wet);}
  if(k==7.0){
    mat.color=cat_face(i.extra,i.local,scene.cat.w*scene.bounce.w,scene.face,i.base.xyz);
    mat.rough=select(0.8,0.15,i.extra.w>0.5 && i.extra.w<1.5);
  }
  if(k>=20.0 && k<=25.0){mat=fauna_skin(k,i,mat);}
  if(k==9.0){
    if(p.y<0.0){discard;}
    return LandPixel(vec4f(island_colour(i,n,v,dist),dist),vec4f(1,0,0,0),samples);
  }
  if(k==1.0){
    let bark=soil_noise(p.xz*24.0+p.y*1.8);
    let grain=soil_noise(p.xz*77.0+p.y*5.5+bark);
    let moss=smoothstep(0.45,0.8,soil_noise(p.xz*2.2+p.y)*0.7+grain*0.3);
    mat.color=mix(mat.color*vec3f(1.27,1.09,0.97),vec3f(0.071,0.108,0.043),moss*0.42);
    mat.color*=0.72+bark*0.40+grain*0.24;
  }
  if(k==6.0){
    // Damp grit, accumulated sand and a narrow sheltered strip beside
    // the stone. The anchor is the actual terrain at the rock centre.
    let grit=soil_noise(p.xz*21.0+p.y*13.0);
    let edge=p.y-i.aux.w+(grit-0.5)*0.062;
    let toe=1.0-smoothstep(-0.05,0.20,edge);
    let sand=vec3f(0.43,0.32,0.19)*(0.57+grit*0.76);
    mat.color=mix(mat.color,sand,toe*smoothstep(0.14,0.32,p.y)*0.55);
    mat.color*=1.0-0.31*toe;
  }
  n=mat.normal;
  let l=scene.sun.xyz;
  let nl=dot(n,l);
  let sh=shade(p,n)*cat_visibility(p,n,k==7.0);
  let day=1.0-scene.tail.y;
  let altitude=smoothstep(0.04,0.48,l.y)*day;
  let sun=scene.key.rgb*sh*mix(vec3f(1.0),vec3f(1.035,1.0,0.975),altitude);
  let up=0.5+0.5*n.y;
  // Cool skylight fills the shade. The lower hemisphere receives a
  // warm diffuse bounce, strongest on faces turned toward the sand.
  var indirect=mix(scene.bounce.rgb*vec3f(1.12,1.0,0.87),scene.sky.rgb,up*(1.33-0.33*up));
  // Overcast retains a broad bright side. Bounce from the beach warms
  // the shadow under the cat, filtered emerald light fills the trees.
  let diffuseSky=0.86+0.22*up+0.19*dot(n,l);
  indirect*=mix(1.0,diffuseSky,day);
  let returned=mix(vec3f(1.18,0.96,0.81),vec3f(0.72,1.1,0.76),scene.tail.z);
  indirect+=scene.bounce.rgb*returned*(0.15+0.27*(1.0-sh))*day;
  // Diffuse canopy transmission and sand bounce open the undersides.
  if(foliage || k==1.0){
    indirect+=scene.sky.rgb*(0.26+0.18*(1.0-sh));
    // Diffuse transmission from the sky remains when a cloud hides the sun.
    indirect+=scene.sky.rgb*vec3f(0.82,1.02,0.74)*day*(0.45-0.28*abs(n.y));
    if(foliage){
      let flush=soil_noise(p.xz*0.31+p.y*0.12);
      let pigment=mix(vec3f(0.65,1.07,1.045),vec3f(1.14,1.17,0.83),smoothstep(0.22,0.82,flush));
      let green=smoothstep(0.0,0.032,mat.color.g-mat.color.b);
      mat.color*=mix(vec3f(1.0),pigment,green);
    }
  }
  if(foliage){
    let back=0.27+0.86*pow(saturate(dot(v,-l)),4.0);
    indirect+=sun*max(-nl,0.0)*back*vec3f(1.15,1.05,0.57);
  }

  let halfDir=normalize(v+l);
  let rough=clamp(mat.rough,0.13,1.0);
  let gloss=2.0/(rough*rough*rough*rough);
  let spec=(0.035+0.28*pow(1.0-saturate(dot(n,v)),5.0))*pow(saturate(dot(n,halfDir)),gloss)*(gloss+2.0)*0.125;
  var color=mat.color*indirect+(mat.color+spec)*sun*max(nl,0.0);
  // Cool sky reflected at grazing angles on wet granite and wet sand.
  if(k==6.0 || k==5.0){
    let fresnel=0.036+0.57*pow(1.0-saturate(dot(n,v)),5.0);
    color+=scene.sky.rgb*fresnel*(1.0-smoothstep(0.16,0.68,rough))*up;
  }
  if(k==7.0){
    color=cat_lighting(i.extra,i.aux.xyz,mat.color,n,v,l,sun,indirect,scene.sky.rgb,scene.bounce.w,scene.face,i.local);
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
  // A broad cloud deck is a large area light. Hold the texture of dark
  // materials without raising the white point of sand or sky.
  let cloudFill=day*(1.0-smoothstep(0.04,0.38,scene.key.g));
  color*=1.0+cloudFill*0.55*(1.0-smoothstep(0.045,0.30,color.g));
  // Integrate two slanting bands of moving canopy light along the visible
  // ray. The analytic integral avoids ray marching and screen-space streaks.
  let woods=scene.tail.z*(1.0-smoothstep(36.0,88.0,dist));
  if(woods>0.0){
    let axis=vec3f(0.86,0.0,0.51);
    let slant=axis-vec3f(0.0,dot(axis,l)/max(0.32,l.y),0.0);
    let phase=dot(p,slant)*1.34+scene.windTime.z*0.16;
    let sweep=dot(v,slant)*min(dist,22.0)*0.67;
    let avg=sin(max(abs(sweep),0.0001))/max(abs(sweep),0.0001);
    let beam=0.5+0.5*cos(phase+sweep)*avg;
    let mist=woods*(1.0-exp(-dist*0.081))*(0.2+0.8*pow(saturate(dot(-v,l)),3.0));
    let tint=mix(vec3f(1.0,0.72,0.34),vec3f(0.14,0.62,1.0),scene.tail.y);
    color+=tint*mist*beam*beam*(0.052+0.24*scene.key.g);
    color+=tint*woods*mat.color*pow(0.5+0.5*cos(phase),6.0)*(0.06+0.22*sh);
  }
  let air=mix(scene.haze.rgb,scene.litHaze.rgb,sun_side(v));
  let haze=max(dist-2.0,0.0)*scene.haze.w;
  let transmission=exp(-haze*(0.24+0.88*haze)*vec3f(0.87,1.0,1.16));
  color=color*transmission+air*(1.0-transmission);
  // The mesh ends in a row of triangles 1.5 m out. Carry an optical
  // weight to the sea pass that is already zero before that boundary.
  var weight=1.0;
  if(k==5.0 && i.aux.w<0.25){
    weight=round(255.0*smoothstep(-1.24,0.12,i.aux.w+0.18*(soil_noise(p.xz*3.3)-0.5)))/255.0;
  }
  return LandPixel(vec4f(max(color,vec3f(0)),dist)*weight,vec4f(weight,0,0,0),samples);
}
`;
