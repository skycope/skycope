// Reuse the world stream. Animal geometry carries sculpted part weights
// and paint masks. The matrix is affine, so its unused last row can
// carry wetness and sea level without allocating another vertex buffer.
export function packFaunaVertex(a, i, data, j) {
  if (a.span) {
    data[j + 12] = a.span.getX(i);
    return;
  }
  for (let c = 0; c < 4; c++) {
    data[j + 12 + c] = a.part.getComponent(i, c);
    data[j + 16 + c] = a.tags.getComponent(i, c);
  }
}

export function packFaunaInstance(o, i, data, j) {
  const a = o.geometry.attributes;
  data[j + 3] = a.wet?.getX(i) ?? 0;
  data[j + 7] = a.waterline?.getX(i) ?? -1e4;
  if (a.flapping) {
    data[j + 16] = a.flapping.getX(i);
    data[j + 17] = a.phase.getX(i);
    data[j + 18] = o.material.userData.flapRate;
    return;
  }
  for (let c = 0; c < 4; c++) {
    data[j + 16 + c] = a.pose.getComponent(i, c);
    data[j + 20 + c] = a.pose2?.getComponent(i, c) ?? 0;
    data[j + 24 + c] = a.pose3?.getComponent(i, c) ?? 0;
  }
}

// The same rest-space pivots as each animal's WebGL deformation. Skin
// coordinates stay on the unposed body so a marking follows its joint.
export const faunaShader = /* wgsl */ `
struct AnimalPose { p: vec3f, n: vec3f }

fn animal_x(a:f32) -> mat3x3f {
  let c=cos(a); let s=sin(a);
  return mat3x3f(vec3f(1,0,0),vec3f(0,c,s),vec3f(0,-s,c));
}
fn animal_y(a:f32) -> mat3x3f {
  let c=cos(a); let s=sin(a);
  return mat3x3f(vec3f(c,0,-s),vec3f(0,1,0),vec3f(s,0,c));
}
fn animal_z(a:f32) -> mat3x3f {
  let c=cos(a); let s=sin(a);
  return mat3x3f(vec3f(c,s,0),vec3f(-s,c,0),vec3f(0,0,1));
}
fn joint(body:AnimalPose, pivot:vec3f, rotation:mat3x3f, weight:f32) -> AnimalPose {
  let p=mix(body.p, pivot+rotation*(body.p-pivot), weight);
  let n=normalize(mix(body.n, rotation*body.n, weight));
  return AnimalPose(p,n);
}

fn fauna_pose(k:f32, v:Vertex) -> AnimalPose {
  var b=AnimalPose(v.pos.xyz,v.norm.xyz);
  let t=scene.windTime.z;
  let part=v.extra;
  let a=v.tint;
  let d=v.lod;
  let e=v.bend;
  let s=sign(part.y);

  if(k==20.0) {
    // Penguin: opposite feet, swimming strokes, tail and preening.
    let ph=a.w+select(3.14159,0.0,part.z>0.0);
    b.p.y+=max(0.0,sin(ph))*d.x*0.03*abs(part.z);
    b.p.z-=cos(ph)*d.x*0.035*abs(part.z);
    if(abs(part.y)>0.01) {
      let beat=d.y*sin(t*11.0+a.w);
      b=joint(b,vec3f(s*0.098,0.395,0.0),animal_z(s*(a.z+beat-0.08))*animal_x(-beat*0.4),abs(part.y));
    }
    if(part.w>0.01) {
      b=joint(b,vec3f(0,0.1,-0.07),animal_x(-0.25*d.x*sin(a.w*2.0)),part.w);
    }
    if(part.x>0.01) {
      let jitter=d.z*sin(t*23.0)*0.12;
      b=joint(b,vec3f(0,0.43,0.01),animal_y(a.x+jitter)*animal_x(-a.y),saturate(part.x));
    }
  } else if(k==21.0) {
    // Seal: breathing, fore-flipper gait, sculling and spine flexion.
    let breath=1.0+sin(t*1.3+e.y)*0.012*(1.0-smoothstep(0.0,0.6,abs(b.p.z-0.1)));
    b.p*=vec3f(breath,breath,1);
    if(abs(part.z)>0.01) {
      let h=sign(part.z);
      let scull=e.x*sin(t*5.0+h*1.6)*0.5;
      let scratch=max(0.0,d.y*h)*(0.9+0.25*sin(t*14.0));
      b=joint(b,vec3f(h*0.05,0.08,-0.56),animal_y(-h*(scull+scratch*1.6))*animal_x(-scratch*0.9),abs(part.z));
    }
    if(part.w>0.01) {
      b=joint(b,vec3f(0,0.15,-0.2),animal_y(e.x*sin(t*5.0)*0.22),part.w);
    }
    if(abs(part.y)>0.01) {
      let stride=sin(d.z)*s*d.w;
      let wave=max(0.0,d.x*s)*(1.0+0.2*sin(t*3.0));
      b=joint(b,vec3f(s*0.16,0.12,0.36),animal_z(s*wave*1.3)*animal_x(stride*0.5)*animal_y(-s*e.x*0.6),abs(part.y));
    }
    b=joint(b,vec3f(0,0.06,-0.12),animal_x(-e.z),smoothstep(0.0,0.4,-b.p.z));
    b=joint(b,vec3f(0,0.06,0.12),animal_x(-a.z),smoothstep(0.0,0.4,b.p.z));
    b.p.x+=a.w*b.p.z*b.p.z*0.6;
    b.n=normalize(b.n+vec3f(0,0,-a.w*b.p.z*1.2*b.n.x));
    if(part.x>0.001) {
      let neck=vec3f(a.w*0.16,0.06+cos(a.z)*0.22+sin(a.z)*0.4,0.12+cos(a.z)*0.4-sin(a.z)*0.22);
      b=joint(b,neck,animal_y(a.x)*animal_x(-a.y),saturate(part.x));
    }
  } else if(k==22.0) {
    // Whale: two stock joints propagate the stroke out into the flukes.
    let bend=a.x+a.y;
    b=joint(b,vec3f(0,0.1,-2.6),animal_x(bend*0.45),smoothstep(0.0,0.5,part.x));
    b=joint(b,vec3f(0,0.15,-4.8),animal_x(bend*0.55),smoothstep(0.4,1.0,part.x));
    b=joint(b,vec3f(0,0.2,-6.7),animal_x(a.x*0.5),part.z);
    if(abs(part.y)>0.01) {
      b=joint(b,vec3f(s*1.35,-0.75,2.0),animal_y(s*a.z)*animal_z(s*a.z*0.4),abs(part.y));
    }
  } else if(k==23.0) {
    // Tortoise: alternate the diagonal feet and fold under the rim.
    if(part.x>0.01) {
      let chew=d.y*sin(t*9.0)*0.08;
      b=joint(b,vec3f(0,0.05,0.1),animal_y(a.y)*animal_x(-a.z-chew),saturate(part.x));
      b.p-=vec3f(0,0.01,0.085)*a.x*part.x;
    }
    if(abs(part.y)>0.01) {
      let front=sign(part.z);
      let ph=a.w+select(3.14159,0.0,s*front>0.0);
      b.p+=vec3f(0,max(0.0,sin(ph))*0.012,cos(ph)*0.018)*d.x*abs(part.y);
      let hip=vec3f(s*0.06,0.045,front*0.07);
      b.p=mix(b.p,hip,a.x*abs(part.y)*0.65);
    }
  } else if(k==24.0) {
    // Oystercatcher: probing on the sand, feet tucked up in flight.
    if(abs(part.z)>0.01) {
      let ph=a.z+select(3.14159,0.0,part.z>0.0);
      let ankle=saturate((0.15-b.p.y)/0.13)*a.w*(1.0-d.x);
      b.p+=vec3f(0,max(0.0,sin(ph))*0.028,-cos(ph)*0.055)*ankle;
      b=joint(b,vec3f(sign(part.z)*0.022,0.15,0),animal_x(1.3),abs(part.z)*d.x);
    }
    if(abs(part.y)>0.01) {
      let beat=sin(d.y-saturate((0.068-b.p.z)/0.265)*0.64)*0.9*d.x;
      let shoulder=vec3f(s*0.045,0.227,0.055);
      let fan=1.0+d.x*0.85;
      b.p.x=shoulder.x+(b.p.x-shoulder.x)*fan;
      b.n.x/=fan;
      b=joint(b,shoulder,animal_z(s*(beat+0.2*d.x))*animal_y(-s*1.45*d.x),abs(part.y));
    }
    if(part.x>0.01) {
      b=joint(b,vec3f(0,0.25,0.07),animal_y(a.y)*animal_x(-a.x),saturate(part.x));
    }
  } else {
    // Gulls and cormorants: the wrist trails the shoulder on each beat.
    let beat=sin(t*a.z+a.y-abs(part.x)*1.1);
    let angle=sign(part.x)*mix(0.12+0.04*sin(t*0.7+a.y),beat*0.75,a.x);
    b=joint(b,vec3f(0),animal_z(angle),1.0);
  }
  return b;
}

// Filter each boundary in screen pixels. These patterns stay continuous
// across the coarse and fine versions of the surface-net mesh.
fn marking(edge:f32, value:f32) -> f32 {
  let w=max(fwidth(value),0.00001);
  return smoothstep(edge-w,edge+w,value);
}
fn fur_color(rgb:vec3f) -> vec3f { return pow(rgb,vec3f(2.2)); }

fn penguin_paint(p:vec3f,n:vec3f,tags:vec4f) -> vec3f {
  let black=fur_color(vec3f(0.071,0.078,0.088));
  let white=fur_color(vec3f(0.86,0.86,0.84));
  let angle=abs(atan2(p.x,p.z+0.01));
  let maskRadius=length(vec3f(p.x*1.15,p.y-0.503,(p.z-0.072)*1.05));
  let pink=length(vec3f(abs(p.x)-0.033,p.y-0.532,p.z-0.075));
  let arch=(1.0-marking(0.065,maskRadius))*marking(-0.014,p.z);
  let throat=(1.0-marking(0.478,p.y))*marking(0.02,p.z)*(1.0-marking(0.9,angle));
  var head=mix(black,white,max(arch,throat)*marking(0.049,maskRadius));
  head=mix(head,fur_color(vec3f(0.78,0.45,0.45)),(1.0-marking(0.0075,pink))*marking(0.028,maskRadius));

  let bandY=0.392-0.075*pow(min(angle,1.0)/0.9,2.0);
  let band=(1.0-marking(0.013,abs(p.y-bandY)))*(1.0-marking(1.02,angle));
  let flank=marking(0.985,angle)*(1.0-marking(1.16,angle))*(1.0-marking(0.37,p.y))*marking(0.06,p.y);
  let spots=marking(0.86,granite_noise(p*vec3f(36,30,36)+3.0))*
      (1.0-marking(0.34,p.y))*marking(0.12,p.y)*(1.0-marking(0.8,angle));
  let belly=(1.0-marking(1.32,angle))*(1.0-max(max(band,flank),spots));
  let front=mix(fur_color(vec3f(0.5,0.5,0.48)),white,marking(0.06,p.y));
  var c=mix(mix(black,front,belly),head,smoothstep(0.445,0.462,p.y));

  let under=(1.0-marking(-0.25,sign(p.x)*n.x))*(1.0-marking(0.5,n.z));
  let flipper=mix(black,mix(fur_color(vec3f(0.32)),white,marking(0.24,p.y)),under);
  c=mix(c,flipper,smoothstep(0.35,0.65,tags.z));
  let feather=p*vec3f(145,42,130);
  let grain=(granite_noise(feather)-0.5)*(1.0-smoothstep(0.5,2.0,length(fwidth(feather))));
  c*=1.0+grain*0.23;
  let foot=mix(fur_color(vec3f(0.09,0.08,0.08)),fur_color(vec3f(0.42,0.3,0.3)),marking(0.18,grain));
  c=mix(c,foot,smoothstep(0.35,0.65,tags.y));
  let bill=mix(black,fur_color(vec3f(0.42)),marking(0.117,p.z)*(1.0-marking(0.13,p.z)));
  c=mix(c,bill,smoothstep(0.35,0.65,tags.x));
  return mix(c,fur_color(vec3f(0.14,0.05,0.03)),step(0.5,tags.w));
}

fn seal_paint(p:vec3f,n:vec3f,tags:vec4f) -> vec3f {
  let under=(1.0-smoothstep(-0.5,0.2,n.y))*(1.0-smoothstep(0.12,0.32,p.y));
  let throat=smoothstep(0.45,0.75,p.z)*(1.0-smoothstep(-0.6,0.05,n.y+0.2));
  var c=mix(fur_color(vec3f(0.25,0.19,0.14)),fur_color(vec3f(0.5,0.42,0.33)),max(under,throat));
  let grizzle=granite_noise(p*vec3f(40,40,14))*0.6+
    mix(granite_noise(p*vec3f(185,160,35)),0.5,smoothstep(0.003,0.015,length(fwidth(p))))*0.4;
  c*=0.82+0.36*grizzle;
  c=mix(c,fur_color(vec3f(0.42,0.34,0.26)),smoothstep(0.82,0.9,p.z)*0.7);
  c=mix(c,fur_color(vec3f(0.07,0.06,0.055)),smoothstep(0.4,0.7,tags.x));
  c=mix(c,fur_color(vec3f(0.12,0.09,0.07)),smoothstep(0.896,0.91,p.z));
  return mix(c,fur_color(vec3f(0.02,0.018,0.018)),step(0.5,tags.z));
}

fn whale_paint(p:vec3f,n:vec3f) -> vec3f {
  let belly=(1.0-smoothstep(-0.85,-0.4,n.y))*marking(0.62,granite_noise(p*0.45+2.0));
  let skin=mix(fur_color(vec3f(0.045,0.047,0.055)),fur_color(vec3f(0.7,0.72,0.72)),belly);
  let crest=smoothstep(0.35,0.8,n.y)*smoothstep(4.0,4.6,p.z);
  let brow=(1.0-smoothstep(0.25,0.5,abs(abs(p.x)-1.0)))*smoothstep(0.2,0.7,p.y)*
      smoothstep(3.2,3.7,p.z)*(1.0-smoothstep(4.2,4.6,p.z));
  let chin=smoothstep(5.2,6.0,p.z)*(1.0-smoothstep(-0.6,-0.2,p.y));
  let lumps=granite_noise(p*3.2)*0.7+granite_noise(p*9.0)*0.3;
  let callus=smoothstep(2.6,3.4,p.z)*max(max(crest,brow),chin)*marking(0.45,lumps);
  let crust=mix(fur_color(vec3f(0.86,0.8,0.66)),fur_color(vec3f(0.8,0.62,0.42)),smoothstep(0.45,0.55,lumps)*0.5);
  return mix(skin,crust,callus);
}

fn tortoise_paint(p:vec3f,tags:vec4f) -> vec3f {
  let straw=fur_color(vec3f(0.78,0.62,0.3));
  let dark=fur_color(vec3f(0.11,0.08,0.05));
  let top=smoothstep(0.035,0.05,p.y);
  // Find the two nearest scutes. Their difference marks the seam.
  let uv=vec2f(atan2(p.x,p.y-0.02)*2.2,p.z*22.0);
  var first=9.0;
  var second=9.0;
  var cell=vec2f(0);
  for(var y=-1;y<=1;y++){
    for(var x=-1;x<=1;x++){
      let tile=floor(uv)+vec2f(f32(x),f32(y));
      let offset=vec2f(soil_tex(tile),soil_tex(tile+51.0))-0.5;
      let d=length(uv-tile-0.5-offset*0.35);
      if(d<first) {second=first; first=d; cell=tile;}
      else {second=min(second,d);}
    }
  }
  var shell=mix(straw,dark,(1.0-smoothstep(0.18,0.3,first))*0.85);
  shell=mix(shell,fur_color(vec3f(0.86,0.48,0.18)),smoothstep(0.32,0.5,first)*0.35*soil_tex(cell+13.0));
  shell=mix(dark,shell,marking(0.06,second-first));
  let bars=step(0.5,fract(atan2(p.x,p.z)*5.0));
  shell=mix(shell,mix(straw,dark,bars),(1.0-smoothstep(0.04,0.055,p.y))*top);
  let underside=mix(fur_color(vec3f(0.82,0.72,0.5)),dark,(1.0-smoothstep(0.03,0.06,length(p.xz*vec2f(1.2,0.8))))*0.6);
  let skin=fur_color(vec3f(0.62,0.5,0.3))*(0.8+0.4*granite_noise(p*400.0));
  let c=mix(mix(underside,shell,top),skin,smoothstep(0.4,0.6,tags.y+tags.z));
  let eye=length(vec3f(abs(p.x)-0.015,p.y-0.075,p.z-0.19));
  return mix(c,fur_color(vec3f(0.03)),(1.0-marking(0.004,eye))*tags.y);
}

fn oyster_paint(p:vec3f,tags:vec4f) -> vec3f {
  let barb=granite_noise(p*vec3f(225,175,38));
  var c=mix(fur_color(vec3f(0.069,0.075,0.082)),fur_color(vec3f(0.115,0.122,0.14)),tags.w)*(0.8+0.4*barb);
  c=mix(c,fur_color(vec3f(0.88,0.22,0.1)),step(0.5,tags.x));
  c=mix(c,fur_color(vec3f(0.86,0.55,0.55)),step(0.5,tags.y));
  let iris=marking(0.0031,length(p.yz-vec2f(0.298,0.137)));
  return mix(c,fur_color(vec3f(0.02)+iris*vec3f(0.73,0.12,0.07)),tags.z);
}

fn fauna_skin(k:f32,i:Pixel,base:Surface) -> Surface {
  if(k==25.0) { return base; }
  let p=i.local;
  let n=normalize(i.extra.xyz);
  let tags=i.aux;
  let wet=saturate(i.extra.w);
  let level=i.base.w;
  var skin=vec3f(1);
  var gloss=0.3;
  var eye=0.0;
  if(k==20.0) {
    skin=penguin_paint(p,n,tags);
    gloss=0.25; eye=tags.w;
  } else if(k==21.0) {
    skin=seal_paint(p,n,tags);
    gloss=0.22; eye=tags.z;
  } else if(k==22.0) {
    skin=whale_paint(p,n);
    gloss=0.18;
  } else if(k==23.0) {
    skin=tortoise_paint(p,tags);
  } else if(k==24.0) {
    skin=oyster_paint(p,tags);
    eye=tags.z;
  }
  // Preserve the submerged body for the depth-aware water composite.
  // The simulated waterline only marks the recent wet edge on the fur.
  let film=(1.0-smoothstep(0.0,0.04,abs(i.world.y-level)))*step(-1000.0,level);
  let reflectance=base.color*skin*mix(1.0,0.55,wet);
  let rough=mix(mix(base.rough,gloss,wet),0.14,eye);
  return Surface(mix(reflectance,reflectance*0.6+0.02,film),base.normal,rough);
}
`;
