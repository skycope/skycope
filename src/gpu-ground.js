// Native terrain materials. Inputs are metres in the mirrored land scene.
// All colours are linear reflectances. Lighting, shadows, fog and the water
// depth test belong to the common land pass.
export const groundShader = /* wgsl */ `
// One filtered fetch per octave. The volume interpolates adjacent slices of
// the same field so vertical rock faces have the same grain as their tops.
fn soil_tex(q: vec2f) -> f32 {
  return textureSampleLevel(noiseTex, tiling, (q + 0.5) / 256.0, 0.0).r;
}
fn soil_noise(q: vec2f) -> f32 {
  let f = fract(q);
  return soil_tex(floor(q) + f*f*(3.0 - 2.0*f));
}
fn granite_noise(q: vec3f) -> f32 {
  // Rotate the lattice off the vertical and reuse the sky's 3D field.
  let r = q - dot(q,vec3f(0.6666667));
  return textureSampleLevel(noiseVolume,tiling,(r+0.5)/64.0,0.0).r;
}

// The surface gradient is independent of UVs, even across rock seams.
// Limit its slope at grazing angles, where a single quad can span metres.
fn soil_bump(n: vec3f, dx: vec3f, dy: vec3f, h: f32, strength: f32) -> vec3f {
  let r = cross(dy, n);
  let determinant = dot(dx, r);
  let g = dpdx(h)*r + dpdy(h)*cross(n, dx);
  let inv = sign(determinant) / max(1e-12, abs(determinant) + length(g)*0.8);
  return normalize(n - g*(inv*strength));
}

// Same warped wave phase, cusps and run-up as ocean.wgsl. The ocean's
// depth buffer ends at the waterline, but the last sheet keeps moving up
// the sand. Return coverage, foam, retained moisture and depth.
fn soil_swash(coast: vec2f, inland: f32, px: f32) -> vec4f {
  let time = scene.windTime.z;
  let swell = scene.swell;
  let delta = coast - vec2f(58.0, 70.0);
  let arc = atan2(delta.y, delta.x) * 62.0;
  let psi = arc*swell.x - swell.y*time + swell.z;
  let a = psi - 0.65*cos(psi);
  let u = fract(-(a + 0.75*sin(a + 0.75*sin(a))) / 6.2831853) / 0.82;
  let envelope = 0.72 + 0.19*sin(arc*0.032258-time*0.061+1.3)
    + 0.1*sin(arc*0.016129+time*0.023) + 0.12*sin(arc*0.112903-time*0.13+2.4);
  let reach = (1.2 + swell.w*6.0)*envelope*(1.0 + 0.2*cos(arc*0.693548 + 0.9*sin(arc*0.048387)));
  let rise = pow(min(u, 1.0), 0.65);
  let front = -0.6 + (reach+0.6)*sin(3.141593*rise);
  let depth = front - inland;
  let film = smoothstep(-0.02-px, 0.1+px, depth+0.13*(soil_noise(coast*4.6+time*0.27)-0.5));
  let retreat = smoothstep(0.4, 0.6, rise);
  let exposed = pow(1.0 - asin(clamp((inland+0.6)/(reach+0.6), 0.0, 1.0))/3.141593, 1.0/0.65);
  let age = max(0.0, u - exposed + select(0.0, 1.0/0.82, u < exposed))*0.82*6.2831853/max(0.001, swell.y);
  let retained = exp(-age/24.0)*(1.0-smoothstep(reach-0.12, reach+0.12, inland));
  var foam = 0.0;
  if (film > 0.0) {
    // Fragments of the breaking lip drain into shore-normal streaks.
    let streak = soil_noise(vec2f(arc*4.6, inland*0.8-time*0.26));
    let raft = soil_noise(vec2f(arc*1.6, inland*2.5+time*0.34));
    let lace = soil_tex(coast*29.0 + vec2f(streak, raft)*2.5);
    let flecks = mix(lace, 0.5, smoothstep(0.007, 0.025, px));
    let lip = 1.0-smoothstep(0.01, 0.055+px+0.16*streak, depth);
    let froth = smoothstep(0.49, 0.77, raft*0.45 + streak*0.26 + flecks*0.29);
    foam = film*max(lip*(0.56+0.41*flecks), froth*mix(0.80, 0.22, retreat));
  }
  return vec4f(film, foam, max(film, retained), max(depth, 0.0));
}

fn ground_surface(p: vec3f, n: vec3f, base: vec3f, mask: vec4f, extra: vec4f, wet: f32) -> Surface {
  let dx = dpdx(p);
  let dy = dpdy(p);
  let px = sqrt(max(dot(dx, dx), dot(dy, dy)));
  let coast = vec2f(p.x, -p.z);
  let inland = extra.w;
  let rock = mask.y;
  let litter = mask.z;
  let grass = mask.w;
  let relief = soil_noise(coast*0.78 + 8.2);
  let along = vec2f(dot(coast, vec2f(0.8, -0.6)), dot(coast, vec2f(0.6, 0.8)));
  let clump = soil_noise(along*3.7 + relief*1.6);
  let medium = 1.0 - smoothstep(0.014, 0.055, px);
  var fleck = 0.5;
  if (medium > 0.0) {
    fleck = mix(0.5, soil_noise(coast*13.0 + clump*1.3), medium);
  }
  let nearK = 1.0 - smoothstep(0.004, 0.017, px);
  var grain = 0.5;
  if (nearK > 0.0) {
    grain = mix(0.5, soil_tex(along*42.0 + fleck*2.7), nearK);
  }

  var col = base*(0.97 + (mask.x-0.5)*0.29 + (relief-0.5)*0.18 + (grain-0.5)*0.24);
  var h = (mask.x-0.5)*0.038 + (clump-0.5)*0.012 + (fleck-0.5)*0.004 + (grain-0.5)*0.002;
  var rough = 0.90;
  var water = 0.0;
  var foam = 0.0;

  if (inland < 10.0) {
    let sand = (1.0-rock)*(1.0-grass)*(1.0-smoothstep(5.0, 10.0, inland));
    // Asymmetric wind ridges. Sand collects on the sheltered face while
    // the crest exposes fine shell grit. Break up the pattern in patches.
    col *= mix(vec3f(1.0), vec3f(0.9,0.88,0.97),sand);
    let dry = sand*smoothstep(1.45, 3.5, inland)*medium;
    if (dry > 0.0) {
      let phase = along.y*43.0 + relief*12.0 + soil_noise(coast*1.8)*5.5;
      let wave = sin(phase + 0.45*sin(phase));
      let ridge = wave*dry*smoothstep(0.18, 0.58, mask.x+clump*0.22);
      h += ridge*0.0047;
      col *= 1.0 + ridge*0.061;
    }
    let shell = smoothstep(0.76, 0.94, grain)*sand;
    col = mix(col, vec3f(0.78, 0.74, 0.63), shell*0.51);
    col *= 1.0 - (1.0-smoothstep(0.09, 0.23, grain))*sand*0.35;
    h += shell*0.0019;
    // Stranded kelp accumulates in discontinuous drifts near high water.
    let wrack = (1.0-smoothstep(0.05, 0.45, abs(inland-4.2-(relief-0.5)*1.6)))
      * smoothstep(0.49, 0.74, 0.58*clump+0.42*fleck)*sand;
    col = mix(col, vec3f(0.115, 0.079, 0.043), wrack*0.74);
    h += wrack*0.009;
    if (inland < 5.0) {
      var sw = vec4f(0.0);
      if (inland < 4.5) { sw = soil_swash(coast, inland, px); }
      let soaked = max(sw.z, 1.0 - smoothstep(0.2, 2.9, inland+relief*0.48));
      water = sw.x;
      foam = sw.y;
      col *= 1.0 - soaked*mix(0.18, 0.43, smoothstep(0.5, 2.2, inland));
      col *= mix(vec3f(1.0), vec3f(0.79, 0.95, 1.0), water*smoothstep(0.0, 1.0, sw.w));
      rough = mix(rough, 0.24, soaked);
      rough = mix(rough, 0.065, water);
    }
  }

  if (inland > 3.0) {
    // The land mesh carries each plant's own litter and ground tint.
    // Use the same ridges for visible colour, pile relief and drainage.
    let zone = smoothstep(3.0, 8.0, inland)*(1.0-rock);
    let tuft = smoothstep(0.29, 0.72, clump*0.51 + fleck*0.28 + relief*0.21);
    let green = max(grass, max(extra.x*0.74, max(extra.y, litter*0.61)))*zone;
    let cover = green*(0.29 + 0.71*tuft);
    let moss = mix(vec3f(0.044, 0.073, 0.023), vec3f(0.148, 0.161, 0.069), relief);
    let mat = mix(moss, vec3f(0.054, 0.104, 0.039), extra.y);
    let meadow = mix(vec3f(0.59,0.94,0.87),vec3f(1.04,1.07,0.88),smoothstep(0.34,0.73,relief));
    col = mix(col, mat*(0.66 + 0.68*fleck), cover*0.62)*mix(vec3f(1.0),meadow,zone);
    col *= 1.0 + zone*((tuft-0.5)*0.26 + (fleck-0.5)*0.32);
    h += green*(0.044*(tuft-0.5) + 0.011*(fleck-0.5));
    if (nearK*zone > 0.0) {
      let straw = soil_tex(along*vec2f(12.0, 72.0) + clump*2.8);
      let strands = (straw-0.5)*green*(1.0-smoothstep(0.003, 0.009, px));
      col *= 1.0 + strands*0.49;
      h += strands*0.003;
      let leaves = smoothstep(0.63, 0.81, fleck*0.6+grain*0.4)*litter*nearK;
      col = mix(col, vec3f(0.24, 0.134, 0.048), leaves*0.81);
      h += leaves*0.005;
    }
    let mineral = mix(vec3f(0.125, 0.115, 0.098), vec3f(0.33, 0.31, 0.28), clump);
    col = mix(col, mineral*(0.75+0.5*fleck), rock);
    h += rock*(clump-0.5)*0.049;
  }

  // Rain collects preferentially in scours in the real terrain. Keep
  // its film off the spongy ground cover and already submerged sand.
  let pool = smoothstep(0.33, 0.81, extra.z + (0.5-mask.x)*0.57 + (0.5-clump)*0.24);
  let rain = wet*(1.0-grass*0.68)*(1.0-water);
  col *= 1.0-rain*(0.15+pool*0.23);
  rough = min(rough, mix(0.91, 0.48-pool*0.33, rain));
  col = mix(col, vec3f(0.775, 0.807, 0.814), foam);
  rough = mix(rough, 0.72, foam);
  let normal = soil_bump(n, dx, dy, h, 1.0-water*0.91-rain*pool*0.59);
  return Surface(col, normal, rough);
}

fn stone_surface(p: vec3f, n: vec3f, base: vec3f, wet: f32) -> Surface {
  let dx = dpdx(p);
  let dy = dpdy(p);
  let px = sqrt(max(dot(dx, dx), dot(dy, dy)));
  let up = max(n.y, 0.0);
  let q = vec3f(p.x, p.y, -p.z);
  let weather = granite_noise(q*0.81 + 7.3);
  let mid = granite_noise(q*2.83 + weather*0.67);
  let streak = soil_noise(q.xz*3.1 + vec2f(q.y*0.37, mid*0.48));
  let drip = smoothstep(0.49, 0.83, streak)*(1.0-smoothstep(0.17, 0.83, up));
  var pores = 0.5;
  if (px < 0.049) {
    pores = mix(granite_noise(q*12.4 + mid*0.85), 0.5, smoothstep(0.014, 0.049, px));
  }
  var crystal = 0.5;
  if (px < 0.012) {
    crystal = mix(granite_noise(q*52.0 + 11.0), 0.5, smoothstep(0.003, 0.012, px));
  }
  let feldspar = smoothstep(0.61, 0.81, crystal);
  let mica = 1.0-smoothstep(0.14, 0.31, crystal);
  let hue = mix(vec3f(0.82, 0.88, 0.96), vec3f(1.11, 0.99, 0.82), weather);
  var col = base*hue*(0.96+(weather-0.5)*0.55+(mid-0.5)*0.57+(pores-0.5)*0.22);
  col *= (1.0-drip*0.26)*(1.0+feldspar*0.24-mica*0.40);
  // Subparallel granite joints, irregular chipped margins, iron staining.
  let plane = dot(q, vec3f(0.63, 0.88, -0.27)) + mid*0.15 + pores*0.022;
  let dist = abs(fract(plane)-0.5);
  let fault = smoothstep(0.29, 0.62, weather*0.52 + mid*0.48);
  let fracture = fault*(1.0-smoothstep(0.0, 0.014+px, dist))*(0.014/(0.014+px));
  col *= 1.0-fracture*0.55;
  col *= mix(vec3f(1.0), vec3f(1.13, 0.95, 0.77), fault*(1.0-smoothstep(0.015, 0.12, dist)));
  let lichen = smoothstep(0.59, 0.71, 0.67*mid+0.33*pores)*smoothstep(0.23, 0.65, up)*smoothstep(0.67, 1.4, p.y);
  let crust = mix(vec3f(0.31, 0.336, 0.247), vec3f(0.44, 0.245, 0.079), smoothstep(0.53, 0.74, weather));
  col = mix(col, crust*(0.72+pores*0.52), lichen*0.63);
  let level = p.y + (mid-0.5)*0.22 + (pores-0.5)*0.064;
  let tide = 1.0-smoothstep(0.06, 0.39, level);
  let algae = tide*smoothstep(0.34, 0.65, weather + (pores-0.5)*0.35);
  col = mix(col, vec3f(0.078, 0.101, 0.045), algae*0.55);
  let film = max(tide, wet*(0.26+0.74*max(drip, up*(1.0-0.67*pores))));
  col *= 1.0-film*0.34;
  let rough = mix(0.82 + lichen*0.11 - feldspar*0.12, 0.19, film);
  let h = weather*0.055 + mid*0.046 + pores*0.014 + crystal*0.0016 - fracture*0.009 + lichen*0.002;
  return Surface(col, soil_bump(n, dx, dy, h, 1.35-film*0.45), rough);
}
`;
