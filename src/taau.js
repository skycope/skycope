import * as THREE from "three";

// taau: temporal upscaling for the land layer (prototype, `?taau=1`).
// The scene is drawn at a share of the canvas's pixels with the projection
// jittered by a sub-pixel Halton offset each frame; its colour and depth
// are resolved at that size, and one full-size pass reprojects last
// frame's full-size result by depth (camera motion only), clips it to the
// new samples' neighbourhood (variance box in YCoCg and alpha), rejects
// what was hidden last frame, and blends. History carries premultiplied
// colour and alpha (the canvas is transparent over the sea and sky).
//
// Nothing is allocated unless the switch is on (taauOptions() is null).
//
//   ?taau=1            on, half the pixels, the land's MSAA as today
//   &taaupx=0.33       share of the canvas's pixels drawn each frame
//   &taaumsaa=0|2|4    samples under TAAU (default: the budget's)
//   &taauout=display   canvas at the display's full size (main.js)
export function taauOptions() {
  if (typeof location === "undefined") return null;
  const p = new URLSearchParams(location.search);
  const on = p.get("taau");
  if (!on || on === "0") return null;
  const num = (k, d) => (p.has(k) && Number.isFinite(Number(p.get(k))) ? Number(p.get(k)) : d);
  return {
    share: Math.min(1, Math.max(0.05, num("taaupx", 0.5))),
    samples: p.has("taaumsaa") ? num("taaumsaa", 2) : null,
    output: p.get("taauout") ?? "today",
    // Tunables (live: landscape.taau.params).
    params: {
      blend: num("taaublend", 0.1), // the newest frame's weight where a sample lands on the pixel
      gamma: num("taaugamma", 1.25), // the variance box's half-width in sigmas
      kernel: num("taaukernel", 1.2), // Gaussian falloff of a sample's weight, per output pixel²
      disocclusion: num("taaudis", 0.06), // relative depth change that counts as newly seen
      motion: num("taaumotion", 0.02), // extra newest-frame weight per output pixel of motion
      sharpen: num("taausharp", 0), // a light sharpen on the way to the canvas
      jitter: num("taaujitter", 1), // 0: no jitter (a test of what it brings)
      off: 0, // 1: the current frame only, upscaled by the same filter (no history)
      // Cost probes: 0 skips that step (the image is then wrong).
      blitDepth: 1, blitStencil: 0, resolvePass: 1, presentPass: 1,
    },
  };
}

// Halton(2, 3), 16 points, centred: input-pixel offsets in (-0.5, 0.5).
const HALTON = Array.from({ length: 16 }, (_, i) => {
  const h = (b, n) => { let f = 1, r = 0; n += 1; while (n > 0) { f /= b; r += f * (n % b); n = Math.floor(n / b); } return r; };
  return [h(2, i) - 0.5, h(3, i) - 0.5];
});

const VERTEX = /* glsl */ `
void main() { gl_Position = vec4( position.xy, 0.0, 1.0 ); }`;

const RESOLVE = /* glsl */ `
precision highp float;
precision highp sampler2D;
uniform sampler2D tColour, tDepth, tPrevDepth, tHistory;
layout( location = 0 ) out highp vec4 outColor;
uniform vec2 inSize, outSize, jitter;
uniform mat4 invProj, rel, prevProj;
uniform vec2 prevDepth;
uniform float reset, blend, gamma, kernel, disocclusion, motion, off;

vec3 toYCoCg( vec3 c ) { return vec3( dot( c, vec3( 0.25, 0.5, 0.25 ) ), dot( c, vec3( 0.5, 0.0, -0.5 ) ), dot( c, vec3( -0.25, 0.5, -0.25 ) ) ); }
vec3 fromYCoCg( vec3 c ) { return vec3( c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z ); }

// Catmull-Rom from five bilinear taps (sharp history resampling).
vec4 catmullRom( sampler2D tex, vec2 uv, vec2 size ) {
  vec2 pos = uv * size;
  vec2 tc = floor( pos - 0.5 ) + 0.5;
  vec2 f = pos - tc;
  vec2 w0 = f * ( -0.5 + f * ( 1.0 - 0.5 * f ) );
  vec2 w1 = 1.0 + f * f * ( -2.5 + 1.5 * f );
  vec2 w2 = f * ( 0.5 + f * ( 2.0 - 1.5 * f ) );
  vec2 w3 = f * f * ( -0.5 + 0.5 * f );
  vec2 w12 = w1 + w2;
  vec2 t0 = ( tc - 1.0 ) / size, t3 = ( tc + 2.0 ) / size, t12 = ( tc + w2 / w12 ) / size;
  vec4 r = texture( tex, vec2( t12.x, t0.y ) ) * ( w12.x * w0.y )
    + texture( tex, vec2( t0.x, t12.y ) ) * ( w0.x * w12.y )
    + texture( tex, t12 ) * ( w12.x * w12.y )
    + texture( tex, vec2( t3.x, t12.y ) ) * ( w3.x * w12.y )
    + texture( tex, vec2( t12.x, t3.y ) ) * ( w12.x * w3.y );
  float ws = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
  return r / ws;
}

float linearDepth( float d, vec2 coef ) { return coef.y / ( ( d * 2.0 - 1.0 ) + coef.x ); }

void main() {
  vec2 uv = gl_FragCoord.xy / outSize;
  vec2 q = uv * inSize; // this pixel's centre, in input pixels
  ivec2 c0 = ivec2( floor( q + jitter ) );
  ivec2 top = ivec2( inSize ) - 1;
  float scale = outSize.y / inSize.y;
  vec4 sum = vec4( 0.0 ), m1 = vec4( 0.0 ), m2 = vec4( 0.0 );
  float wsum = 0.0, wmax = 0.0, closest = 1.0;
  // The nearest sample and its four edge neighbours (a cross: five
  // fetches, not nine; the box and the filter both come from these).
  const ivec2 CROSS[5] = ivec2[5]( ivec2( 0, 0 ), ivec2( 1, 0 ), ivec2( -1, 0 ), ivec2( 0, 1 ), ivec2( 0, -1 ) );
  for ( int i = 0; i < 5; i++ ) {
    ivec2 t = clamp( c0 + CROSS[ i ], ivec2( 0 ), top );
    vec4 s = texelFetch( tColour, t, 0 );
    s.rgb = toYCoCg( s.rgb );
    vec2 d = ( vec2( t ) + 0.5 - jitter - q ) * scale;
    float w = exp( -kernel * dot( d, d ) );
    sum += s * w; wsum += w; wmax = max( wmax, w );
    m1 += s; m2 += s * s;
    closest = min( closest, texelFetch( tDepth, t, 0 ).r );
  }
  vec4 now = sum / wsum;
  if ( off > 0.5 ) { outColor = vec4( fromYCoCg( now.rgb ), now.a ); return; }
  vec4 mean = m1 / 5.0;
  vec4 sigma = sqrt( max( m2 / 5.0 - mean * mean, 0.0 ) );
  // Reproject this pixel by its (nearest) depth: camera motion only.
  vec4 view = invProj * vec4( uv * 2.0 - 1.0, closest * 2.0 - 1.0, 1.0 );
  view /= view.w;
  vec4 p = closest >= 1.0 ? vec4( normalize( view.xyz ), 0.0 ) : vec4( view.xyz, 1.0 );
  vec4 pc = prevProj * ( rel * p );
  vec2 puv = pc.xy / pc.w * 0.5 + 0.5;
  bool outside = pc.w <= 0.0 || any( lessThan( puv, vec2( 0.0 ) ) ) || any( greaterThan( puv, vec2( 1.0 ) ) );
  // Disocclusion: nothing at this depth there last frame (2×2 nearest).
  float fresh = 0.0;
  if ( closest < 1.0 && !outside ) {
    float dp = texelFetch( tPrevDepth, clamp( ivec2( puv * inSize ), ivec2( 0 ), top ), 0 ).r;
    float lin = dp >= 1.0 ? 1e6 : linearDepth( dp, prevDepth );
    // (Nearer last frame by more than the tolerance: this was hidden.)
    fresh = smoothstep( disocclusion, 2.0 * disocclusion, ( pc.w - lin ) / pc.w );
  }
  vec4 history = catmullRom( tHistory, puv, outSize );
  history.rgb = toYCoCg( history.rgb );
  // Clip toward the box centre (variance box, YCoCg and alpha).
  vec4 lo = min( mean - gamma * sigma, now ), hi = max( mean + gamma * sigma, now );
  vec4 centre = 0.5 * ( lo + hi ), extent = 0.5 * ( hi - lo ) + 1e-4;
  vec4 v = history - centre;
  vec4 a = abs( v / extent );
  float m = max( max( a.x, a.y ), max( a.z, a.w ) );
  if ( m > 1.0 ) history = centre + v / m;
  float speed = length( ( puv - uv ) * outSize );
  float k = clamp( blend * wmax + motion * speed, 0.0, 1.0 );
  if ( outside || reset > 0.5 ) k = 1.0;
  k = max( k, fresh );
  vec4 result = mix( history, now, k );
  outColor = vec4( max( fromYCoCg( result.rgb ), 0.0 ), clamp( result.a, 0.0, 1.0 ) );
}`;

// History to the canvas, with a light 4-neighbour sharpen (premultiplied,
// so colour stays within alpha).
const PRESENT = /* glsl */ `
precision highp float;
uniform sampler2D tHistory;
uniform float sharpen;
layout( location = 0 ) out highp vec4 outColor;
void main() {
  ivec2 p = ivec2( gl_FragCoord.xy );
  ivec2 top = textureSize( tHistory, 0 ) - 1;
  vec4 c = texelFetch( tHistory, p, 0 );
  if ( sharpen > 0.0 ) {
    vec4 n = texelFetch( tHistory, clamp( p + ivec2( 1, 0 ), ivec2( 0 ), top ), 0 )
      + texelFetch( tHistory, clamp( p - ivec2( 1, 0 ), ivec2( 0 ), top ), 0 )
      + texelFetch( tHistory, clamp( p + ivec2( 0, 1 ), ivec2( 0 ), top ), 0 )
      + texelFetch( tHistory, clamp( p - ivec2( 0, 1 ), ivec2( 0 ), top ), 0 );
    vec4 lo = min( c, n * 0.25 ), hi = max( c, n * 0.25 );
    c = clamp( c + sharpen * ( 4.0 * c - n ), vec4( 0.0 ), vec4( 1.0 ) );
    c.rgb = min( c.rgb, vec3( c.a ) );
  }
  outColor = c;
}`;

export function createTaau(renderer, options) {
  const gl = renderer.getContext();
  const most = gl.getParameter(gl.MAX_SAMPLES);
  const params = options.params;
  const state = { outW: 0, outH: 0, inW: 0, inH: 0, samples: 0, frame: 0, fbo: null, colour: null, depth: null, msaaTarget: null, reset: true };
  const resolved = [0, 1].map(() => null);
  const history = [0, 1].map(() => null);
  const prev = { view: new THREE.Matrix4(), proj: new THREE.Matrix4(), valid: false };
  const saved = { camera: new THREE.Matrix4(), cameraInv: new THREE.Matrix4(), far: new THREE.Matrix4(), farInv: new THREE.Matrix4() };
  const jitter = new THREE.Vector2();
  const invProj = new THREE.Matrix4(), rel = new THREE.Matrix4();

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const uniforms = {
    tColour: { value: null }, tDepth: { value: null }, tPrevDepth: { value: null }, tHistory: { value: null },
    inSize: { value: new THREE.Vector2() }, outSize: { value: new THREE.Vector2() }, jitter: { value: jitter },
    invProj: { value: invProj }, rel: { value: rel }, prevProj: { value: prev.proj }, prevDepth: { value: new THREE.Vector2() },
    reset: { value: 1 }, blend: { value: 0.1 }, gamma: { value: 1 }, kernel: { value: 1 }, disocclusion: { value: 0.05 }, motion: { value: 0 }, off: { value: 0 },
  };
  const pass = (fragmentShader, u) => {
    const material = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: u, vertexShader: VERTEX, fragmentShader, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    const scene = new THREE.Scene();
    scene.matrixWorldAutoUpdate = false;
    scene.add(mesh);
    return { scene, material };
  };
  const resolvePass = pass(RESOLVE, uniforms);
  const presentUniforms = { tHistory: { value: null }, sharpen: { value: 0 } };
  const presentPass = pass(PRESENT, presentUniforms);
  const flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const releaseMsaa = () => {
    if (state.fbo) gl.deleteFramebuffer(state.fbo);
    if (state.colour) gl.deleteRenderbuffer(state.colour);
    if (state.depth) gl.deleteRenderbuffer(state.depth);
    state.fbo = state.colour = state.depth = null;
    state.msaaTarget?.dispose();
    state.msaaTarget = null;
  };
  const release = () => {
    releaseMsaa();
    for (let i = 0; i < 2; i++) {
      resolved[i]?.depthTexture?.dispose(); resolved[i]?.dispose(); resolved[i] = null;
      history[i]?.dispose(); history[i] = null;
    }
  };
  const fboOf = (target) => { renderer.initRenderTarget(target); return renderer.properties.get(target).__webglFramebuffer; };

  function allocate() {
    release();
    const { inW, inH, outW, outH, samples } = state;
    for (let i = 0; i < 2; i++) {
      const depthTexture = new THREE.DepthTexture(inW, inH, THREE.UnsignedInt248Type);
      depthTexture.format = THREE.DepthStencilFormat;
      depthTexture.minFilter = depthTexture.magFilter = THREE.NearestFilter;
      const r = new THREE.WebGLRenderTarget(inW, inH, { depthBuffer: true, stencilBuffer: true, depthTexture, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
      // RGBA8 holding the sRGB-encoded, tone-mapped colour as drawn (a blit
      // needs the drawn buffer's format exactly). Without MSAA the scene is
      // drawn straight into it: flagged XR so three tone-maps and encodes
      // into it as onto the canvas, the storage held to plain RGBA8.
      r.texture.colorSpace = THREE.SRGBColorSpace;
      r.texture.internalFormat = "RGBA8";
      r.isXRRenderTarget = true;
      resolved[i] = r;
      history[i] = new THREE.WebGLRenderTarget(outW, outH, { depthBuffer: false, type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
      fboOf(resolved[i]);
    }
    // With MSAA, the scene is drawn into this external multisampled buffer
    // (as landscape.js createMsaa), then resolved to the textures by a blit.
    if (samples) {
      const storage = (format) => {
        const buffer = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
        if (samples) gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, inW, inH);
        else gl.renderbufferStorage(gl.RENDERBUFFER, format, inW, inH);
        return buffer;
      };
      state.colour = storage(gl.RGBA8);
      state.depth = storage(gl.DEPTH24_STENCIL8);
      gl.bindRenderbuffer(gl.RENDERBUFFER, null);
      state.fbo = gl.createFramebuffer();
      renderer.state.bindFramebuffer(gl.FRAMEBUFFER, state.fbo);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, state.colour);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, state.depth);
      renderer.state.bindFramebuffer(gl.FRAMEBUFFER, null);
      const target = new THREE.WebGLRenderTarget(inW, inH, { depthBuffer: true, stencilBuffer: true });
      target.texture.colorSpace = THREE.SRGBColorSpace;
      target.isXRRenderTarget = true;
      renderer.setRenderTargetFramebuffer(target, state.fbo);
      state.msaaTarget = target;
    }
    state.reset = true;
  }

  const api = {
    options, params, state,
    get width() { return state.inW; },
    get height() { return state.inH; },
    // Bytes held beyond today's layer: the multisampled buffer at the
    // drawn size, two resolved colour + depth pairs, two RGBA16F histories.
    get bytes() {
      const inPx = state.inW * state.inH, outPx = state.outW * state.outH;
      return inPx * 8 * state.samples + inPx * 8 * 2 + outPx * 8 * 2;
    },
    // `width`/`height`: the canvas (output); `samples`: MSAA under TAAU.
    set(outW, outH, samples) {
      samples = Math.min(options.samples ?? samples, most);
      const f = Math.sqrt(options.share);
      const inW = Math.max(1, Math.round(outW * f)), inH = Math.max(1, Math.round(outH * f));
      if (outW === state.outW && outH === state.outH && inW === state.inW && inH === state.inH && samples === state.samples) return;
      Object.assign(state, { outW, outH, inW, inH, samples });
      allocate();
    },
    reset() { state.reset = true; },
    // Jitters the cameras' projections for this frame; returns the target
    // to draw the scene into. (Call end() after the scene is drawn.)
    begin(camera, far) {
      const [hx, hy] = HALTON[state.frame % HALTON.length];
      jitter.set(hx * params.jitter, hy * params.jitter);
      saved.camera.copy(camera.projectionMatrix); saved.cameraInv.copy(camera.projectionMatrixInverse);
      saved.far.copy(far.projectionMatrix); saved.farInv.copy(far.projectionMatrixInverse);
      // A sample at texel i is taken at i + 0.5 − jitter (input pixels).
      for (const c of [camera, far]) {
        c.projectionMatrix.elements[8] += (2 * jitter.x) / state.inW;
        c.projectionMatrix.elements[9] += (2 * jitter.y) / state.inH;
        c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
      }
      return state.msaaTarget ?? resolved[state.frame % 2];
    },
    end(camera, far) {
      camera.projectionMatrix.copy(saved.camera); camera.projectionMatrixInverse.copy(saved.cameraInv);
      far.projectionMatrix.copy(saved.far); far.projectionMatrixInverse.copy(saved.farInv);
      const cur = resolved[state.frame % 2], old = resolved[(state.frame + 1) % 2];
      if (state.msaaTarget) {
        renderer.state.setScissorTest(false);
        renderer.state.bindFramebuffer(gl.READ_FRAMEBUFFER, state.fbo);
        renderer.state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fboOf(cur));
        gl.blitFramebuffer(0, 0, state.inW, state.inH, 0, 0, state.inW, state.inH, gl.COLOR_BUFFER_BIT | (params.blitDepth ? gl.DEPTH_BUFFER_BIT : 0) | (params.blitStencil ? gl.STENCIL_BUFFER_BIT : 0), gl.NEAREST);
        renderer.state.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
        renderer.state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      }
      // camera.matrixWorld is the view's inverse: rel = previous view × current view⁻¹.
      invProj.copy(saved.cameraInv);
      if (!prev.valid) { prev.view.copy(camera.matrixWorldInverse); prev.proj.copy(saved.camera); }
      rel.multiplyMatrices(prev.view, camera.matrixWorld);
      const e = prev.proj.elements;
      uniforms.prevDepth.value.set(e[10], e[14]);
      uniforms.tColour.value = cur.texture;
      uniforms.tDepth.value = cur.depthTexture;
      uniforms.tPrevDepth.value = old.depthTexture;
      const read = history[(state.frame + 1) % 2], write = history[state.frame % 2];
      uniforms.tHistory.value = read.texture;
      uniforms.inSize.value.set(state.inW, state.inH);
      uniforms.outSize.value.set(state.outW, state.outH);
      uniforms.reset.value = state.reset || !prev.valid ? 1 : 0;
      for (const k of ["blend", "gamma", "kernel", "disocclusion", "motion", "off"]) uniforms[k].value = params[k];
      const autoClear = renderer.autoClear;
      renderer.autoClear = false;
      renderer.setRenderTarget(write);
      if (params.resolvePass) renderer.render(resolvePass.scene, flat);
      presentUniforms.tHistory.value = write.texture;
      presentUniforms.sharpen.value = params.sharpen;
      renderer.setRenderTarget(null);
      if (params.presentPass) renderer.render(presentPass.scene, flat);
      renderer.autoClear = autoClear;
      prev.view.copy(camera.matrixWorldInverse);
      prev.proj.copy(saved.camera);
      prev.valid = true;
      state.reset = false;
      state.frame++;
    },
    dispose() {
      release();
      geometry.dispose();
      resolvePass.material.dispose();
      presentPass.material.dispose();
    },
  };
  return api;
}
