// Camera presets matching scripts/hw/ab.mjs, scripts/hw/toggle.mjs and
// scripts/hw/budget.mjs, plus exact Reverse-Z WebGPU coast-space view-projection
// matrices and frustum plane extraction.
import * as THREE from "three";
import { ISLAND, groundHeight } from "../terrain.js";
import { CAT_SCALE } from "../cat-rig.js";
import { surfaceOf } from "../walker.js";

export const CAMERA_FOV_DEG = (2 * Math.atan(0.5 / 0.9) * 180) / Math.PI; // ~58.109° (landscape.js:103)
export const CAMERA_NEAR = 0.05;
export const CAMERA_FAR = 230.0;
const LOOK_LIFT = 0.13; // walker.js:28
const PIVOT = 0.26 * CAT_SCALE; // walker.js:99
const HOME_THETA = Math.atan2(-ISLAND.z, 6 - ISLAND.x);

// 16-phase Halton (2, 3) sub-pixel jitter sequence in [-0.5, 0.5] pixels,
// ready for a future temporal reconstruction pass sitting on top of the core.
function halton(index, base) {
  let f = 1, r = 0, i = index;
  while (i > 0) {
    f /= base;
    r += f * (i % base);
    i = Math.floor(i / base);
  }
  return r;
}

export const HALTON_16 = haltonSequence(16);

// n-phase Halton (2, 3) jitter in [-0.5, 0.5] pixels. A resolve that draws
// 1/k of the output's pixels wants about 8k phases.
export function haltonSequence(n) {
  return Array.from({ length: n }, (_, i) => [halton(i + 1, 2) - 0.5, halton(i + 1, 3) - 0.5]);
}

// Matches __kit.shore in scripts/hw/ab.mjs:37-42.
function shorePoint(surface, theta, inland) {
  const cx = ISLAND.x, cz = ISLAND.z;
  let r = 20;
  while (r < 140 && surface(cx + Math.cos(theta) * r, cz + Math.sin(theta) * r) > 0.05) r += 0.25;
  r -= inland;
  return {
    x: cx + Math.cos(theta) * r,
    z: cz + Math.sin(theta) * r,
    out: Math.atan2(Math.cos(theta), Math.sin(theta)),
    along: Math.atan2(-Math.sin(theta), Math.cos(theta)),
  };
}

// Matches __kit.place + walker.js placeCamera (settled boom, zero swing).
function placeCamera(surface, x, z, yaw, elevation = 0.22, distance = 4.2) {
  const catY = Math.max(surface(x, z), 0);
  const ty = catY + PIVOT;
  const camX = x - Math.sin(yaw) * Math.cos(elevation) * distance;
  const camZ = z - Math.cos(yaw) * Math.cos(elevation) * distance;
  const gLens = surface(camX, camZ);
  const floorAt = gLens > -Infinity ? gLens + 0.45 : 0.9;
  const camY = Math.max(ty + Math.sin(elevation) * distance, floorAt, 0.9);
  const dx = x - camX;
  const dz = z - camZ;
  const azimuth = Math.atan2(dx, dz) - Math.PI / 4;
  const pitch = Math.atan2(ty - camY, Math.hypot(dx, dz)) + LOOK_LIFT;
  return {
    cat: [x, catY, z],
    eye: [camX, camY, camZ],
    yaw,
    elevation,
    distance,
    azimuth,
    pitch,
  };
}

// Builds the fixed camera presets for an island (with its real boulder surfaces).
export function createCameras(obstacles = null) {
  const surface = obstacles ? surfaceOf(obstacles) : groundHeight;
  const shoreP = shorePoint(surface, HOME_THETA - 0.7, 3);
  const seabackP = shorePoint(surface, -1.2, -20);

  return {
    // scripts/hw/ab.mjs:28 & budget.mjs:27
    forest: {
      name: "forest",
      label: "Forest (clear, 12:30)",
      weather: "clear",
      minutes: 750,
      ...placeCamera(surface, 73, 49, 0.9, 0.22, 4.2),
    },
    // scripts/hw/ab.mjs:31 & budget.mjs:31
    storm: {
      name: "storm",
      label: "Storm (15 m/s gale, 12:30)",
      weather: "storm",
      minutes: 750,
      ...placeCamera(surface, 73, 49, 0.9, 0.22, 4.2),
    },
    // scripts/hw/ab.mjs:29 & toggle.mjs:28
    shore: {
      name: "shore",
      label: "Shore (clear, 12:30)",
      weather: "clear",
      minutes: 750,
      ...placeCamera(surface, shoreP.x, shoreP.z, shoreP.along, 0.22, 4.0),
    },
    // scripts/hw/toggle.mjs:24 & budget.mjs:32
    seaback: {
      name: "seaback",
      label: "Sea-Back (clear, 17:30)",
      weather: "clear",
      minutes: 1050,
      ...placeCamera(surface, seabackP.x, seabackP.z, seabackP.out + Math.PI, 0.2, 3.4),
    },
  };
}

// Builds WebGPU Reverse-Z perspective matrix (near -> z=1, far -> z=0, [0, 1] clip Z).
// far = Infinity gives the infinite form (depth = near / distance along the
// view axis), the one the sea uses: the joined frame draws both into one depth.
export function makeReverseZProjection(fovDeg, aspect, near, far, jitterNdcX = 0, jitterNdcY = 0) {
  const f = 1 / Math.tan((fovDeg * Math.PI) / 360);
  const finite = Number.isFinite(far);
  const m = new THREE.Matrix4();
  // Column-major elements (matches WGSL mat4x4f).
  m.fromArray([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    -jitterNdcX, -jitterNdcY, finite ? near / (far - near) : 0, -1,
    0, 0, finite ? (near * far) / (far - near) : near, 0,
  ]);
  return m;
}

// Builds the coast-space view-projection matrices matching src/landscape.js:406-508
// (`land.scale.z = -1` folded into the coast->world Z mirror column).
// perf: the unjittered part (the three.js camera, view, inverse, culling
// planes) is kept for the last pose and aspect asked: the joined frame asks
// twice a frame for one camera (the cat's scissor, then the core), and a
// still camera asks the same every frame. Same arithmetic, same numbers.
let poseMemo = null;
function unjitteredPose(cam, aspect) {
  const m = poseMemo;
  if (m && m.e0 === cam.eye[0] && m.e1 === cam.eye[1] && m.e2 === cam.eye[2] && m.azimuth === cam.azimuth && m.pitch === cam.pitch && m.aspect === aspect) return m;
  const sinA = Math.sin(cam.azimuth);
  const cosA = Math.cos(cam.azimuth);
  const hx = (sinA + cosA) * Math.SQRT1_2;
  const hz = (cosA - sinA) * Math.SQRT1_2;
  const cp = Math.cos(cam.pitch);

  // Three.js world-space camera pose (landscape.js:497-508).
  const eyeWorld = new THREE.Vector3(cam.eye[0], cam.eye[1], -cam.eye[2]);
  const lookDir = new THREE.Vector3(hx * cp, Math.sin(cam.pitch), -hz * cp);
  const targetWorld = eyeWorld.clone().add(lookDir);

  const threeCam = new THREE.PerspectiveCamera(CAMERA_FOV_DEG, aspect, CAMERA_NEAR, CAMERA_FAR);
  threeCam.position.copy(eyeWorld);
  threeCam.lookAt(targetWorld);
  threeCam.updateMatrixWorld(true);

  const viewWorld = threeCam.matrixWorldInverse;
  // Fold Z-mirror S_z = diag(1, 1, -1, 1) on the right so input positions stay in coast space.
  const viewCoast = viewWorld.clone();
  const ve = viewCoast.elements;
  ve[8] = -ve[8]; ve[9] = -ve[9]; ve[10] = -ve[10]; ve[11] = -ve[11];

  // Drawing uses the infinite far plane; 230 m (landscape.js:106) survives only
  // as the culling plane, taken from the finite matrix.
  const projUnjittered = makeReverseZProjection(CAMERA_FOV_DEG, aspect, CAMERA_NEAR, Infinity, 0, 0);
  const projCull = makeReverseZProjection(CAMERA_FOV_DEG, aspect, CAMERA_NEAR, CAMERA_FAR, 0, 0);

  const viewProjUnjittered = new THREE.Matrix4().multiplyMatrices(projUnjittered, viewCoast);
  const invViewProjUnjittered = viewProjUnjittered.clone().invert();
  const cullViewProj = new THREE.Matrix4().multiplyMatrices(projCull, viewCoast);

  poseMemo = {
    e0: cam.eye[0], e1: cam.eye[1], e2: cam.eye[2], azimuth: cam.azimuth, pitch: cam.pitch, aspect,
    viewCoast,
    eyeWorld: [eyeWorld.x, eyeWorld.y, eyeWorld.z],
    viewProjUnjittered: new Float32Array(viewProjUnjittered.elements),
    invViewProjUnjittered: new Float32Array(invViewProjUnjittered.elements),
    cullViewProj: new Float32Array(cullViewProj.elements),
    frustumPlanes: extractReverseZFrustumPlanes(cullViewProj.elements),
  };
  return poseMemo;
}

export function buildCameraMatrices(cam, width, height, jitterPx = [0, 0]) {
  const aspect = width / Math.max(1, height);
  const pose = unjitteredPose(cam, aspect);

  const jx = (jitterPx[0] * 2) / Math.max(1, width);
  const jy = (-jitterPx[1] * 2) / Math.max(1, height);
  const projJittered = makeReverseZProjection(CAMERA_FOV_DEG, aspect, CAMERA_NEAR, Infinity, jx, jy);
  const viewProj = new THREE.Matrix4().multiplyMatrices(projJittered, pose.viewCoast);

  return {
    viewProj: new Float32Array(viewProj.elements),
    viewProjUnjittered: pose.viewProjUnjittered.slice(),
    invViewProjUnjittered: pose.invViewProjUnjittered.slice(),
    cullViewProj: pose.cullViewProj.slice(),
    frustumPlanes: pose.frustumPlanes.map((p) => p.slice()),
    eyeCoast: cam.eye.slice(),
    eyeWorld: pose.eyeWorld.slice(),
    jitterNdc: [jx, jy],
    fovDeg: CAMERA_FOV_DEG,
    near: CAMERA_NEAR,
    far: CAMERA_FAR,
    aspect,
  };
}

// Gribb-Hartmann frustum plane extraction for Reverse-Z WebGPU [0, 1] clip Z.
// Returns 6 normalized inward-pointing planes [nx, ny, nz, d] (dot(n,p)+d >= 0 inside).
export function extractReverseZFrustumPlanes(m) {
  // Row r of column-major matrix m is (m[r], m[4+r], m[8+r], m[12+r]).
  const row = (r) => [m[r], m[4 + r], m[8 + r], m[12 + r]];
  const r0 = row(0), r1 = row(1), r2 = row(2), r3 = row(3);
  const raw = [
    [r3[0] + r0[0], r3[1] + r0[1], r3[2] + r0[2], r3[3] + r0[3]], // left:   x + w >= 0
    [r3[0] - r0[0], r3[1] - r0[1], r3[2] - r0[2], r3[3] - r0[3]], // right:  w - x >= 0
    [r3[0] + r1[0], r3[1] + r1[1], r3[2] + r1[2], r3[3] + r1[3]], // bottom: y + w >= 0
    [r3[0] - r1[0], r3[1] - r1[1], r3[2] - r1[2], r3[3] - r1[3]], // top:    w - y >= 0
    [r3[0] - r2[0], r3[1] - r2[1], r3[2] - r2[2], r3[3] - r2[3]], // near:   w - z >= 0 (RevZ: z <= w)
    [r2[0],         r2[1],         r2[2],         r2[3]],         // far:    z >= 0     (RevZ: z >= 0)
  ];
  return raw.map(([a, b, c, d]) => {
    const inv = 1 / (Math.hypot(a, b, c) || 1);
    return [a * inv, b * inv, c * inv, d * inv];
  });
}
