import * as THREE from "three";

// Additive sun glare across land and sea. Rain lives in precipitation.js
// so solid surfaces and trees can actually occlude the drops.
export function createLens() {
  const scene = new THREE.Scene();
  scene.matrixWorldAutoUpdate = false;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const uniforms = {
    resolution: { value: new THREE.Vector2(1, 1) },
    sun: { value: new THREE.Vector3(0.5, 0.5, 0) },
    glareColour: { value: new THREE.Color(1, 0.95, 0.85) },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = position.xy * 0.5 + 0.5;
        gl_Position = vec4( position.xy, 0.0, 1.0 );
      }`,
    fragmentShader: /* glsl */ `
      uniform vec2 resolution;
      uniform vec3 sun;
      uniform vec3 glareColour;
      varying vec2 vUv;
      void main() {
        vec2 d = ( vUv - sun.xy ) * vec2( resolution.x / resolution.y, 1.0 );
        float r = length( d );
        vec3 add = glareColour * sun.z * ( exp( -r * 9.0 ) * 0.05 + exp( -r * 2.2 ) * 0.025 );
        gl_FragColor = vec4( add, 0.0 );
      }`,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    fog: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1e9;
  scene.add(mesh);
  const projected = new THREE.Vector3();
  return {
    scene,
    update({ camera, sunDirection, sunColour, sunVisible, width, height }) {
      uniforms.resolution.value.set(width, height);
      projected.copy(sunDirection).multiplyScalar(1000).add(camera.position).project(camera);
      const inFront = projected.z < 1 && projected.z > -1;
      // Glare fades as the sun leaves the frame.
      const off = Math.max(Math.abs(projected.x), Math.abs(projected.y));
      const strength = inFront ? sunVisible * (1 - THREE.MathUtils.smoothstep(off, 1.0, 1.6)) : 0;
      uniforms.sun.value.set(projected.x * 0.5 + 0.5, projected.y * 0.5 + 0.5, strength);
      const peak = Math.max(sunColour.r, sunColour.g, sunColour.b, 1e-6);
      uniforms.glareColour.value.setRGB(sunColour.r / peak, sunColour.g / peak, sunColour.b / peak);
      mesh.visible = strength > 0.001;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
