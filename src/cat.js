import * as THREE from "three";
import { CAT_SCALE, HEAD_SCALE, PAW_LIFT, STAND_HEIGHT, TAIL_BONES, TAIL_LENGTH, TAIL_ROOT, createRig, neutralFoot, solveLeg } from "./cat-rig.js";
import { buildCatGeometry, MUZZLE } from "./cat-body.js";
import { bakeShellColours, catUniforms, coatMaterial, ghostMaterial, CAT_SEA } from "./cat-coat.js";
import { CAT_SKY, createContactShadow, createDust, createPawPrints, createSpray, SPLASH } from "./cat-ground.js";

export { SPLASH };

// A brown mackerel tabby. One seamless skinned body (cat-body.js) on a
// skeleton with a flexing spine, rolling shoulder blades, three-bone legs,
// a hinged jaw, swivelling ears and a jointed tail (cat-rig.js), a coat lit
// as fur with instanced shells (cat-coat.js), and its shadow, prints and
// kicked-up sand on the ground (cat-ground.js).
//
// The cat lives in coast metres inside the z-mirrored land group. Its local
// +z is forward, +y up; rotation.y is the coast heading φ (forward = sin φ,
// cos φ in coast x, z). Body-frame distances are cat-sized and scaled by
// CAT_SCALE; everything on the ground is in coast metres.
//
// Draws: the coat, one instanced draw for all fur shells, the see-through
// silhouette, whiskers, the cat's shadow map, its ground shadow, prints and
// sand: eight in all (the old cat took ~63).

const S = CAT_SCALE;
const SHADOW_LAYER = 3;
// Gait phase offsets: a lateral-sequence walk (LH, LF, RH, RF), a trot
// (diagonal pairs together) and a rotary gallop (pairs landing close).
const WALK = { lh: 0, lf: 0.25, rh: 0.5, rf: 0.75 };
const TROT = { lh: 0, rf: 1.0, rh: 0.5, lf: 0.5 };
const GALLOP = { lh: 0, rh: 0.1, lf: 0.5, rf: 0.6 };
// Swimming: a dog paddle in diagonal pairs, as swimming quadrupeds use.
const PADDLE = { lf: 0, rh: 0.08, rf: 0.5, lh: 0.58 };
// Postures (body frame, before scaling): the height of the mid-back over
// the ground, the body's pitch, where the paws rest [x, z], and how the
// spine curls (radians the chest bends forward and the pelvis tucks under).
const POSTURE = {
  stand: { height: STAND_HEIGHT, pitch: 0 },
  // Sitting: haunches on the ground, the back rounded (pelvis steep, chest
  // upright), front legs straight under the shoulders.
  sit: { height: 0.138, pitch: 0.72, chest: 0.16, hips: 0.32, front: [0.026, 0.155], hind: [0.05, 0.045] },
  // Lying (a sphinx): belly on the ground, forearms flat along it with the
  // paws under the chin, hind legs folded beside the belly.
  lie: { height: 0.062, pitch: 0.03, front: [0.024, 0.19], hind: [0.045, -0.07] },
  // Stalking: low, the rump a touch higher than the shoulders.
  crouch: { height: 0.15, pitch: -0.07 },
};
// How far ahead of its standing place a forepaw's stride is centred (model m).
const GAIT_CENTRE = 0.045;
const lerp = THREE.MathUtils.lerp;
const smooth = THREE.MathUtils.smoothstep;
// The steepest a planted sole lies (rad from level).
const SOLE = 0.6, SOLE_COS = Math.cos(SOLE), SOLE_SIN = Math.sin(SOLE);
const clamp = THREE.MathUtils.clamp;

// drawsWhiskers: false when nothing draws the three.js whisker lines (the
// joined frame): their state still runs, their geometry is not rebuilt.
export function createCat(parent, { light = false, sync = typeof Worker === "undefined", drawsWhiskers = true } = {}) {
  const uniforms = catUniforms();
  const rig = createRig();
  // Bone inverses from the bind pose, before anything moves.
  const skeleton = new THREE.Skeleton(rig.list);
  const b = rig.bones;
  const bind = Object.fromEntries(rig.list.map((bone) => [bone.name, bone.position.clone()]));

  const root = new THREE.Group();
  root.name = "cat";
  root.rotation.order = "YXZ";
  root.scale.setScalar(S);
  root.add(rig.root);
  parent.add(root);

  const coat = coatMaterial(uniforms);
  const coatFar = coatMaterial(uniforms, { baked: true });
  // Farther still the body itself swaps to the coarse mesh (a third of the
  // triangles), painted from the coarse mesh's own bake.
  const coatFarthest = coatMaterial({ ...uniforms, catBodyColours: uniforms.catShellColours }, { baked: true });
  const fur = coatMaterial(uniforms, { shell: true });
  const ghost = ghostMaterial();
  // The cat draws in the transparent pass, after the (fading) ground and
  // rocks, and marks its pixels in the stencil buffer, so the silhouette
  // shows only where something covers it.
  const coats = [coat, coatFar, coatFarthest, fur];
  for (const material of coats)
    Object.assign(material, {
      transparent: true,
      stencilWrite: true,
      stencilRef: 1,
      stencilFunc: THREE.AlwaysStencilFunc,
      stencilZPass: THREE.ReplaceStencilOp,
    });
  fur.depthWrite = false;
  const depth = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  const meshes = [];
  // Dev: the lab's benchmark toggles parts to attribute cost; QA captures
  // can hold the lids open (blink: 0) and find it from the scene graph
  // (scripts/cat-qa.mjs; `healed` counts frames the springs were reset).
  const debug = { meshes, shells: null, blink: null, healed: 0, uniforms, legs: rig.legs };
  root.userData.debug = debug;
  let shellGeometry = null;
  let caster;
  // A shell at 100% of strand length has zero coverage. Stop one
  // layer earlier, keeping the other layers at their original depths.
  const maxShells = light ? 3 : 4;
  uniforms.shellCount.value = maxShells + 1;

  let lods = null;
  let baked = null;
  let shadowFrame = 0;
  const shadowPosition = new THREE.Vector3(Infinity, Infinity, Infinity);
  let still = false;
  function attach(geometries) {
    lods = geometries;
    debug.lods = lods;
    debug.materials = { coat, coatFar, coatFarthest, fur };
    const bindMatrix = new THREE.Matrix4();
    const skinned = (g, material, order) => {
      const mesh = new THREE.SkinnedMesh(g, material);
      mesh.bind(skeleton, bindMatrix);
      mesh.frustumCulled = false;
      mesh.renderOrder = order;
      mesh.receiveShadow = true;
      root.add(mesh);
      meshes.push(mesh);
      return mesh;
    };
    skinned(lods.mid, coat, 10);
    // Shells share the coarse mesh's buffers: under fuzz its sub-mm chord
    // error is invisible, and every shell costs a skinned pass.
    shellGeometry = new THREE.InstancedBufferGeometry();
    shellGeometry.index = lods.far.index;
    for (const [name, attribute] of Object.entries(lods.far.attributes)) shellGeometry.setAttribute(name, attribute);
    shellGeometry.instanceCount = maxShells;
    skinned(shellGeometry, fur, 11);
    skinned(lods.far, ghost, 20).receiveShadow = false;
    // The shadow map sees only this coarse copy.
    caster = skinned(lods.far, depth, 0);
    caster.layers.set(SHADOW_LAYER);
  }
  const toGeometry = ({ attributes, index }) => {
    const geometry = new THREE.BufferGeometry();
    for (const [name, { array, itemSize }] of Object.entries(attributes)) geometry.setAttribute(name, new THREE.BufferAttribute(array, itemSize));
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    geometry.computeBoundingSphere();
    return geometry;
  };
  let disposed = false, worker = null;
  // A blocked module worker must not leave an invisible playable cat.
  function buildHere() {
    worker?.terminate();
    worker = null;
    if (!disposed && !lods) attach(buildCatGeometry(createRig(), { light }));
  }
  if (sync) buildHere();
  else {
    try {
      worker = new Worker(new URL("./cat-worker.js", import.meta.url), { type: "module" });
      worker.onerror = worker.onmessageerror = buildHere;
      worker.onmessage = ({ data }) => {
        worker?.terminate();
        worker = null;
        if (!disposed && !lods) attach(Object.fromEntries(Object.entries(data).map(([lod, g]) => [lod, toGeometry(g)])));
      };
      worker.postMessage({ light });
    } catch {
      buildHere();
    }
  }

  const whisk = whiskers(drawsWhiskers);
  b.head.add(whisk.lines);

  // The cat's own shadow map: a small orthographic view from the sun, fit
  // round the cat. The scene's shadow map is static, so the cat carries its
  // own for the ground and for shadowing itself.
  const shadowSize = light ? 192 : 256;
  const shadowTarget = new THREE.WebGLRenderTarget(shadowSize, shadowSize, {
    depthTexture: new THREE.DepthTexture(shadowSize, shadowSize),
    depthBuffer: true,
  });
  const reach = 0.46 * S;
  // Deep enough for the long shadow a low sun throws across the sand.
  const shadowCamera = new THREE.OrthographicCamera(-reach, reach, reach, -reach, 0.05, 10.05);
  shadowCamera.layers.set(SHADOW_LAYER);
  uniforms.catShadowMap.value = shadowTarget.depthTexture;
  const shadowBias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

  const contact = createContactShadow(parent, uniforms);
  contact.local.catScale.value = S;
  const prints = createPawPrints(parent);
  const dust = createDust(parent);
  // The phone gets a smaller pool, smaller clumps on screen and fewer drops.
  const splash = createSpray(parent, { grains: light ? 2560 : 6144, maxPixels: light ? 40 : 72 });
  const budget = light ? 0.55 : 1;

  const temp = new THREE.Vector3();
  const local = new THREE.Vector3();
  const inverse = new THREE.Matrix4();
  const toCoast = new THREE.Matrix4();
  const worldPoint = new THREE.Vector3();
  const centre = new THREE.Vector3();
  const up = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const quat2 = new THREE.Quaternion();
  const basis = new THREE.Matrix4();
  const X = new THREE.Vector3();
  const Y = new THREE.Vector3();
  const Z = new THREE.Vector3();
  const state = {
    // Eased ground support under the body (see update).
    settle: {},
    gait: 0,
    blinkTimer: 2,
    blinkT: 0,
    blinkLen: 0.16,
    lie: 0,
    crouch: 0,
    dip: 0,
    dipV: 0,
    lastAir: 0,
    airVel: 0,
    lastAirVel: 0,
    lastSpeed: 0,
    weight: 0,
    weightV: 0,
    lastHeight: 0,
    lastLift: 0,
    lastPitch: 0,
    breath: 0,
    exertion: 0,
    pouch: 0,
    pouchV: 0,
    wet: 0,
    yawn: 0,
    yawned: false,
    gaze: new THREE.Vector2(),
    gazeTarget: new THREE.Vector2(),
    gazeTimer: 1,
    ears: [1, -1].map((side) => ({ side, swivel: 0, target: 0, timer: 1 + Math.random() * 3, flick: 0 })),
    tailElev: new Float32Array(TAIL_BONES).fill(-0.3),
    tailSide: new Float32Array(TAIL_BONES),
    tailElevV: new Float32Array(TAIL_BONES),
    tailSideV: new Float32Array(TAIL_BONES),
    // The paddle stroke's phase (0…1).
    stroke: 0,
    // Bow spray owed (particles), and seconds since the belly was last in
    // the water (for the water streaming off afterwards).
    bow: 0,
    drip: 0,
    // Spray owed to the water rushing past the legs, and the wait before
    // the next wash front can break on the cat.
    surge: 0,
    hitCool: 0,
    dunked: 99,
    // The last water level the cat was in: it floats on this while `swim`
    // eases out, after the water under it has gone (a wave drawn back, or
    // walking out up a steep beach), when pose.waterY is already −∞.
    waterLevel: 0,
  };
  // Springs and integrators that carry state from frame to frame. A single
  // non-finite input (once: the float height on −∞ water) used to poison
  // them for good: the tail, the belly pouch and the front legs (through the
  // shoulder blades' feedback) vanished for the rest of the visit. Anything
  // non-finite is put back to rest at the start of every frame.
  const SPRINGS = { lastSpeed: 0, weight: 0, weightV: 0, dip: 0, dipV: 0, lastAir: 0, airVel: 0, lastAirVel: 0, lastHeight: 0, lastLift: 0, lastPitch: 0, breath: 0, exertion: 0, pouch: 0, pouchV: 0, wet: 0, stroke: 0, gait: 0, lie: 0, crouch: 0, bow: 0, drip: 0, surge: 0 };
  function heal() {
    let healed = false;
    for (const key in SPRINGS)
      if (!Number.isFinite(state[key])) {
        state[key] = SPRINGS[key];
        healed = true;
      }
    for (const key in state.settle) if (!Number.isFinite(state.settle[key])) delete state.settle[key];
    for (let i = 0; i < TAIL_BONES; i++)
      if (!(Number.isFinite(state.tailElev[i]) && Number.isFinite(state.tailSide[i]) && Number.isFinite(state.tailElevV[i]) && Number.isFinite(state.tailSideV[i]))) {
        state.tailElev[i] = -0.3;
        state.tailSide[i] = state.tailElevV[i] = state.tailSideV[i] = 0;
        healed = true;
      }
    for (const ear of state.ears)
      if (!(Number.isFinite(ear.swivel) && Number.isFinite(ear.flick))) {
        ear.swivel = ear.flick = 0;
        healed = true;
      }
    if (!(Number.isFinite(state.gaze.x) && Number.isFinite(state.gaze.y))) state.gaze.set(0, 0);
    for (const leg of rig.legs) {
      if (leg.lastUpper !== undefined && !Number.isFinite(leg.lastUpper)) leg.lastUpper = undefined;
      if (leg.scapLift !== undefined && !Number.isFinite(leg.scapLift)) leg.scapLift = 0;
      if (leg.plant && !(Number.isFinite(leg.plant.x) && Number.isFinite(leg.plant.z) && Number.isFinite(leg.plant.fromX) && Number.isFinite(leg.plant.fromZ))) leg.plant = null;
    }
    if (healed) debug.healed++;
  }
  const tailP = Array.from({ length: TAIL_BONES + 1 }, () => new THREE.Vector3());
  const tailN = Array.from({ length: TAIL_BONES + 1 }, () => new THREE.Vector3(1, 0, 0));
  const tailRoot = new THREE.Vector3(...TAIL_ROOT).sub(b.spine.position).sub(b.hips.position);
  let firstFrame = true;

  // Whiskers are unlit lines: lit here as fine pale hairs under the same
  // sun and sky as the coat (irradiance × albedo / π, the sun at a glancing
  // half). By moonlight they had shone at a third of noon's brightness.
  let sunLight = null;
  const lum = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  function whiskerLight(light) {
    if (!sunLight) {
      let top = parent;
      while (top.parent) top = top.parent;
      top.traverse((o) => {
        if (!sunLight && o.isDirectionalLight) sunLight = o;
      });
    }
    const sun = sunLight ? lum(sunLight.color) * sunLight.intensity : 3;
    return (0.8 / Math.PI) * (sun * light.direct * 0.5 + lum(CAT_SKY.value));
  }

  return {
    root,
    coats,
    prints,
    debug,
    get ready() {
      return meshes.length > 0;
    },
    // pose: from walker.js. ground(x, z) → height; onStep(leg, x, z,
    // heading, front, { side, speed }) fires as each paw lands and returns
    // the surface kind (walker.surfaceKind). light: see landscape.js.
    // wake (wake.js): where the paws stand in the water, and splash rings.
    update(pose, dt, time, ground, onStep, light, wake = null) {
      if (firstFrame) {
        parent.updateMatrixWorld(true);
        firstFrame = false;
      }
      uniforms.catTime.value = time;
      heal();
      const step = Math.min(dt, 1 / 30);
      still = pose.gaitAmp < 0.02 && pose.air === 0 && Math.abs(pose.turn) < 0.05;
      const speed = Math.abs(pose.speed);
      const aboard = !!light.aboard;
      // In flight the back extends as the hind paws leave the ground.
      // Keep the running cycle out of the ballistic part of the jump.
      const airborne = smooth(pose.air, 0, 0.12);
      const amp = pose.gaitAmp * (1 - airborne);
      const { x, z, heading } = pose;
      const sin = Math.sin(heading);
      const cos = Math.cos(heading);
      // Water: afloat (swim), how deep the legs are in it (wade), and the
      // shake that throws it off afterwards.
      const inWater = Number.isFinite(pose.waterY);
      if (inWater) state.waterLevel = pose.waterY;
      const swim = pose.swim ?? 0;
      const wade = (pose.wade ?? 0) * (1 - swim);
      const shaking = pose.shake ?? 0;
      const effort = clamp(speed / 0.7, 0, 1);
      state.stroke = (state.stroke + lerp(1.15, 2.1, effort) * step * smooth(swim, 0.02, 0.3)) % 1;
      if (wake?.body) wake.body.stroke = state.stroke;
      const strokeC = state.stroke * Math.PI * 2;
      // Splashes. Each scales with how fast the cat moves (m/s), how deep
      // the water is where it strikes (m) and, once out of the sea, how wet
      // its coat is and how long since it left: a paw strike throws a crown
      // of drops and torn sheets, a paw lifted out flicks water after it, a
      // chest ploughing through the shallows throws a bow spray to both
      // sides, and a soaked cat streams water from belly and legs as it comes
      // out. Water thrown forward keeps some of the body's speed.
      const g = SPLASH.gain * budget;
      splash.landed = wake ? (lx, lz, strength, delay) => wake.ring(lx, lz, strength, 0, delay) : null;
      const fwd = [sin, cos];
      const level = inWater ? pose.waterY : -1e4;
      // Whether a paw throws water at all goes with how hard it hits: a
      // walking paw (under ~0.5 m/s) slips in and only rings the surface;
      // drops leave at a trot and the sheets and crown only at a run.
      const throwing = smooth(speed, 0.55, 1.9);
      const strike = (px, pz, depth) => {
        // Ankle-deep to belly-deep.
        const deep = clamp(depth / 0.08, 0.15, 2.5);
        wake?.ring(px, pz, 0.3 + 0.25 * throwing * Math.min(deep, 1));
        if (throwing <= 0) return;
        const carry = [sin * speed * 0.35, cos * speed * 0.35];
        const at = { x: px, y: level, z: pz, dir: fwd, carry, floor: level - 0.01, radius: 0.03 };
        splash.burst(time, { ...at, n: g * 40 * speed * throwing * Math.sqrt(deep), spread: 1.7, speed: [0.12 + 0.1 * speed, 0.4 + 0.45 * speed], up: [0.5 + 0.3 * speed, 0.9 + 0.6 * speed + 0.25 * deep], size: [0.004, 0.012] });
        // Sheets torn off by the leg, thicker the deeper and faster it goes.
        const hard = throwing * throwing;
        splash.burst(time, { ...at, n: g * 10 * speed * hard * Math.min(deep, 1.6), spread: 1.2, speed: [0.1 + 0.1 * speed, 0.3 + 0.3 * speed], up: [0.35 + 0.25 * speed, 0.7 + 0.5 * speed + 0.2 * deep], size: [0.02, 0.05 + 0.02 * speed], delay: 0.04 });
        // The crown: water heaped up round the leg where it went in.
        splash.burst(time, { ...at, n: g * 5 * speed * hard * Math.min(deep, 1.5), spread: 2.2, speed: [0.05, 0.2 + 0.15 * speed], up: [0.2, 0.45 + 0.3 * speed], size: [0.04, 0.08 + 0.03 * speed], radius: 0.04 });
      };
      // A paw pulled out of the water drags a little up with it and, at a
      // run, flicks it back off the toes.
      const pullOut = (px, pz) => {
        if (throwing <= 0) return;
        const at = { x: px, y: level, z: pz, carry: [sin * speed * 0.5, cos * speed * 0.5], floor: level - 0.01, radius: 0.02 };
        splash.burst(time, { ...at, n: g * 9 * speed * throwing, dir: [-sin, -cos], spread: 1.1, speed: [0.05, 0.1 + 0.3 * speed], up: [0.25 + 0.2 * speed, 0.5 + 0.45 * speed], size: [0.004, 0.012] });
        if (speed > 1) splash.burst(time, { ...at, n: g * 3 * smooth(speed, 1, 3), dir: [-sin, -cos], spread: 0.7, speed: [0.2, 0.2 + 0.25 * speed], up: [0.4 + 0.2 * speed, 0.6 + 0.35 * speed], size: [0.02, 0.04] });
      };
      uniforms.catWater.value.set(inWater ? pose.waterY : -100, pose.waterSlope?.[0] ?? 0, -(pose.waterSlope?.[1] ?? 0), inWater ? 1 : 0);
      uniforms.catWaterAt.value.set(x, -z);
      uniforms.catWaterDepth.value = inWater ? pose.water ?? 0 : 0;
      uniforms.catSoak.value = pose.soak ?? -1;

      // Postures blend: standing → sitting → lying (loaf) after a long
      // idle; a stalking crouch when something small moves nearby.
      state.lie += ((pose.sit > 0.95 && pose.sleepy > 0.3 ? 1 : 0) - state.lie) * Math.min(1, step * 0.6);
      const sitW = pose.sit * (1 - state.lie);
      const lieW = pose.sit * state.lie;
      const standW = 1 - pose.sit;
      state.crouch += ((pose.swish > 0.6 && speed < 0.5 && pose.sit < 0.3 && pose.air === 0 ? 1 : 0) - state.crouch) * Math.min(1, step * 2.5);
      const crouch = state.crouch * standW;

      // Gait blends with speed: a lateral-sequence walk, a trot, then a
      // rotary gallop. Stride lengthens and each foot spends less of the
      // cycle on the ground.
      const trot = smooth(speed, 1.0, 1.8);
      const gallop = smooth(speed, 2.3, 3.2);
      // A galloping cat takes quick strides (~3 a second) its legs can
      // reach: the spine's flexing lengthens them, not longer legs.
      // Turning on the spot, the paws travel round the body at the turn
      // rate times their distance from its middle: that sets the pace, in
      // short steps, so a planted paw is never dragged round (it was, at
      // up to 3.6 m/s).
      const pivotSpeed = Math.abs(pose.turn) * 0.13 * S;
      const pivot = smooth(pivotSpeed - speed, 0, 0.15);
      const stride = lerp(lerp(0.34, 0.62, trot), 0.8, gallop) * S * lerp(1, 0.75, crouch) * lerp(1, 0.55, pivot);
      const duty = lerp(lerp(0.64, 0.46, trot), 0.34, gallop);
      const pace = Math.max(speed, pivotSpeed);
      state.gait = (state.gait + (pace / stride) * dt) % 1;
      const cycle = state.gait * Math.PI * 2;
      // The gallop's spine: stretched long as the front paws reach to land
      // (+1), gathered, back arched and hind paws under the chest, in the
      // flight before the hind paws land (−1).
      const ext = Math.cos((state.gait - 0.47) * Math.PI * 2) * gallop * amp + airborne * 0.42;
      state.exertion += ((pose.running ? 1 : 0) - state.exertion) * Math.min(1, step * (pose.running ? 0.15 : 0.04));

      // Landing: the legs take the impact and the body dips, then recovers.
      state.airVel = step > 0 ? (pose.air - state.lastAir) / step : 0;
      if (state.lastAir > 0.005 && pose.air === 0) state.dipV = Math.min(state.dipV, -0.4 - Math.min(3, -state.lastAirVel || 0) * 0.35);
      state.lastAirVel = state.airVel;
      state.lastAir = pose.air;
      state.dipV += (-220 * state.dip - 18 * state.dipV) * step;
      state.dip = clamp(state.dip + state.dipV * step, -0.05, 0.02);

      // Ground under the front and hind feet sets pitch and height.
      const span = 0.13 * S;
      // Round rocks the samples jump (onto a rim, off a ledge): each is held
      // near the ground under the body's middle, and the support they give
      // eases, so the body flows over a boulder instead of snapping.
      // (The walker's footing when it gives one, walker.js FOOT: the same
      // points, followed over a stone's rim rather than stepping there. A
      // point sample of the surface lifted the body 8 cm and tipped it 4° in
      // one frame as the cat walked onto a pebble.)
      const foot = pose.footing?.at;
      const g0 = foot ? foot[0] : ground(x, z);
      // Allow a continuous steep hillside, but a single paw reaching
      // over a drop should not tip the whole animal over the brink.
      const near = (g) => clamp(g, g0 - 1.42 * span, g0 + 1.42 * span);
      const gf = near(foot ? foot[1] : ground(x + sin * span, z + cos * span));
      const gh = near(foot ? foot[2] : ground(x - sin * span, z - cos * span));
      const gl = near(foot ? foot[3] : ground(x + cos * 0.05 * S, z - sin * 0.05 * S));
      const gr = near(foot ? foot[4] : ground(x - cos * 0.05 * S, z + sin * 0.05 * S));
      const ease = (key, target, rate) => {
        if (!(key in state.settle)) state.settle[key] = target;
        return (state.settle[key] += (target - state.settle[key]) * Math.min(1, step * rate));
      };
      // In the air the support is the flight itself: follow it closely.
      // Carry the root with the actual flight arc. Sampling the ledge below
      // a jumping cat used to pull it down as each foot cleared the rim.
      // Follow the mean slope without lagging the feet on a steep run.
      const floorOffset = clamp((gf + gh) * 0.5 - g0, -0.035 * S, 0.05 * S) * (1 - airborne);
      const support = pose.y + (pose.footing?.y ?? 0) + ease("support", floorOffset, 18);
      const slopePitch = ease("pitch", Math.atan2(gf - gh, 2 * span) * (1 - airborne), 16) * (1 - lieW * 0.5);
      const roll = ease("roll", Math.atan2(gl - gr, 0.1 * S) * (1 - airborne), 14) * 0.5;
      // The body dips as each foot takes weight, sways toward the
      // supporting side, leans into turns, and rocks nose-to-tail at a
      // gallop.
      // At a gallop it runs low, and rides highest in the gathered flight.
      const bob = amp * (-Math.abs(Math.sin(cycle)) * lerp(0.006, 0.012, trot) * (1 - gallop) + (Math.cos((state.gait - 0.93) * Math.PI * 2) * 0.012 - 0.024) * gallop - 0.008 * trot * (1 - gallop));
      const sway = amp * Math.sin(cycle) * 0.04 * (1 - trot);
      const lean = clamp(-pose.turn * speed * 0.05, -0.25, 0.25);
      // Nose up as the hind legs drive, down as the front legs take the weight.
      const rock = Math.sin((state.gait - 0.05) * Math.PI * 2) * 0.07 * gallop * amp;
      const posturePitch = POSTURE.sit.pitch * sitW + POSTURE.lie.pitch * lieW + POSTURE.crouch.pitch * crouch;
      // A sitting cat holds itself upright whatever it sits on (a slope, the
      // edge of a thwart with its forepaws on the boards below).
      // Stopping, the body's weight carries on a moment over the forelegs
      // and settles back; setting off, it sits back on the haunches as the
      // hind legs drive. A damped spring on the change of speed: a few
      // hundredths of a radian, quiet.
      const speedRate = step > 0 ? clamp((speed - state.lastSpeed) / step, -6, 6) : 0;
      state.lastSpeed = speed;
      state.weightV += (-90 * state.weight - 11 * state.weightV - speedRate * 0.6 * standW) * step;
      state.weight = clamp(state.weight + state.weightV * step, -0.05, 0.05);
      let pitch = slopePitch * (1 - sitW * 0.9) + posturePitch + pose.airPitch + rock - state.weight;
      const bodyHeight = lerp(lerp(STAND_HEIGHT, POSTURE.crouch.height, crouch), 0, pose.sit) + POSTURE.sit.height * sitW + POSTURE.lie.height * lieW;
      const baseGround = support - pose.air;
      let height = baseGround + (bodyHeight + bob + state.dip) * S + pose.air;
      // Afloat: the back just under the surface, rump low and chin high,
      // riding the waves' slope, bobbing and rolling a little with each
      // stroke.
      let bodyRoll = (roll + sway + lean) * (1 - pose.sit);
      if (swim > 0.001) {
        const slopeX = pose.waterSlope?.[0] ?? 0;
        const slopeZ = pose.waterSlope?.[1] ?? 0;
        const along = Math.atan(slopeX * sin + slopeZ * cos) * 0.7;
        const across = Math.atan(slopeX * cos - slopeZ * sin) * 0.7;
        const floatY = state.waterLevel - 0.078 * S + Math.sin(strokeC * 2) * 0.004 * S + pose.air;
        height = lerp(height, floatY, swim);
        pitch = lerp(pitch, 0.2 - effort * 0.05 + along, swim);
        bodyRoll = lerp(bodyRoll, across + Math.sin(strokeC) * 0.05 + lean * 0.5, swim);
      }
      // The shake rolls through the whole body, head first.
      const shakeT = shaking * 1.1;
      const shakeWave = (lag) => Math.sin((shakeT - lag) * Math.PI * 2 * 5.5);
      const shakeEnv = (a, b) => (shaking > 0 ? Math.sin(Math.PI * clamp((shaking - a) / (b - a), 0, 1)) : 0);
      const shakeHead = shakeEnv(0, 0.4);
      const shakeBody = shakeEnv(0.15, 0.78);
      const shakeTail = shakeEnv(0.45, 1);
      bodyRoll += shakeWave(0.03) * 0.09 * shakeBody;
      // Sitting settles back onto the haunches; the front paws stay put.
      const shift = (0.03 * sitW - 0.005 * lieW) * S;
      const lunge = shift + state.weight * 0.25 * S;
      root.position.set(x + sin * lunge, height, z + cos * lunge);
      root.rotation.set(-pitch, heading, bodyRoll);

      // Spine: bends into turns (a cat turns its whole length), flexes and
      // extends at a gallop, the hips and shoulders roll alternately at a
      // walk, the pelvis tucks under to sit, and a stalking cat wiggles its
      // rump before it pounces.
      const bend = clamp(pose.turn * 0.075, -0.24, 0.24) * standW;
      const flex = ext * 0.24 + Math.sin(cycle * 2) * 0.02 * trot * (1 - gallop) * amp;
      const walkRoll = Math.sin(cycle) * 0.05 * amp * (1 - trot);
      const wiggle = crouch * Math.max(0, Math.sin(time * 0.9)) * Math.sin(time * 11) * 0.09;
      // Paddling works the spine a little: shoulders and hips roll in turn.
      const paddleRoll = Math.sin(strokeC) * 0.07 * swim;
      b.chest.rotation.set(-flex * 0.6 + POSTURE.sit.chest * sitW, bend, -walkRoll * 0.7 - paddleRoll + shakeWave(0.02) * 0.32 * shakeBody);
      // Flexing shortens the back and stretching lengthens it.
      b.hips.position.copy(bind.hips).setZ(bind.hips.z - ext * 0.022);
      b.chest.position.copy(bind.chest).setZ(bind.chest.z + ext * 0.01);
      b.hips.rotation.set(flex - POSTURE.sit.hips * sitW - 0.05 * lieW + Math.sin(strokeC * 2) * 0.03 * swim, -bend * 0.8, walkRoll + wiggle + paddleRoll - shakeWave(0.06) * 0.26 * shakeBody);
      // Breathing: slow at rest, deeper after running, and quick when purring.
      state.breath += step * Math.PI * 2 * lerp(0.33, 1.1, state.exertion);
      const breath = Math.sin(state.breath) * lerp(0.012, 0.03, state.exertion) + (pose.sit > 0.9 && pose.idle > 8 ? Math.sin(time * 150) * 0.002 : 0);
      b.ribs.scale.set(1 + breath, 1 + breath * 1.4, 1);
      // The belly pouch lags the body's bounce.
      const rise = step > 0 ? (height - (state.lastHeight || height)) / step : 0;
      const accel = step > 0 ? clamp((rise - state.lastLift) / step, -40, 40) : 0;
      state.pouchV += (-150 * state.pouch - 7 * state.pouchV - accel * 0.02) * step;
      state.pouch = clamp(state.pouch + state.pouchV * step, -0.007, 0.007);
      b.pouch.position.copy(bind.pouch).setY(bind.pouch.y + state.pouch - 0.004 * lieW);
      b.pouch.rotation.z = sway * 0.6;

      // Head: leads into turns, watches, and floats steady while the body
      // bobs. Low and forward when stalking; resting low in a loaf.
      const chestPitch = pitch - (-flex * 0.6);
      // Running, the neck reaches forward and the head drops level with
      // the back, the face turned ahead; the head stays steady as the body
      // rocks beneath it.
      const run = Math.max(gallop, trot * 0.45) * amp;
      const lookW = 1 - gallop * 0.7;
      // Swimming, the head is held high, chin clear of the water.
      b.neck.rotation.set(
        chestPitch * lerp(0.85, 1, gallop) - pose.lookUp * lookW - bob * 3 + run * 0.5 - 0.08 * amp * (1 - gallop) + 0.32 * crouch + 0.12 * lieW - swim * 0.32,
        clamp(pose.look, -0.9, 0.9) - bend * 0.8 + shakeWave(0) * 0.22 * shakeHead,
        pose.tilt - (sway + lean) * 0.8 + shakeWave(0) * 0.6 * shakeHead,
      );
      b.head.rotation.set(-0.12 * crouch - run * 0.2, clamp(pose.look - b.neck.rotation.y, -0.3, 0.3) * 0.4, 0);
      // Jaw: open to meow, and one long yawn on settling down to sleep.
      if (state.lie > 0.5 && !state.yawned) {
        state.yawned = true;
        state.yawn = 2.2;
      }
      if (state.lie < 0.1) state.yawned = false;
      state.yawn = Math.max(0, state.yawn - step);
      const meow = pose.meowing > 0 ? Math.sin((pose.meowing / 0.9) * Math.PI) : 0;
      const yawn = state.yawn > 0 ? Math.sin((state.yawn / 2.2) * Math.PI) : 0;
      const jaw = Math.max(meow * 0.32, yawn * 0.62);
      b.jaw.rotation.x = jaw;
      uniforms.catJaw.value = jaw;

      // Ears swivel on their own, toward whatever is heard, flick now and
      // then, prick forward to watch something or face ahead at a run (only
      // a little laid back in the wind of it), and flatten back in rain and
      // to yawn.
      const flat = Math.max(smooth(speed, 2, 3.4) * 0.15, (light.rain ?? 0) * 0.5, jaw * 1.2, state.wet * 0.2, swim * 0.4, shakeHead * 0.5);
      for (const ear of state.ears) {
        ear.timer -= step;
        if (ear.timer < 0) {
          ear.timer = 1.5 + Math.random() * 4;
          ear.target = Math.random() < 0.6 ? 0 : Math.random() * 0.9 - 0.2;
          if (Math.random() < 0.3) ear.flick = 1;
        }
        const alert = pose.swish;
        // Running, both ears turn to face ahead.
        const ahead = Math.max(alert, smooth(speed, 1.5, 3));
        ear.swivel += ((ear.target * (1 - ahead) - alert * 0.1) - ear.swivel) * Math.min(1, step * 6);
        ear.flick *= Math.exp(-step * 18);
        const bone = ear.side > 0 ? b.earL : b.earR;
        const flap = shakeWave(0.01) * shakeHead * 0.5;
        bone.rotation.set(-flat * 0.55 + alert * 0.12 - ear.flick * 0.25, ear.side * (ear.swivel + flat * 0.7), ear.side * (flat * 0.45 + ear.flick * 0.2) + flap);
      }

      // Whiskers.
      whisk.update(step, time, {
        alert: pose.swish,
        back: smooth(speed, 0.8, 3) + pose.air * 2 + jaw,
        turn: b.neck.rotation.y + heading,
        height: height + b.neck.rotation.x * 0.05,
        sniff: pose.swish * (1 - amp),
        light: whiskerLight(light),
      });

      // Eyes: blink every few seconds (twice now and then), slow-blink
      // when content, droop when sleepy and close in a loaf. Glances between
      // saccades; the slit pupil opens in the dark.
      state.blinkTimer -= step;
      if (state.blinkTimer < 0) {
        state.blinkLen = state.blinkT = pose.sit > 0.9 && Math.random() < 0.3 ? 0.9 : 0.16;
        state.blinkTimer = 1.5 + Math.random() * 4.5;
        if (Math.random() < 0.2) state.blinkTimer = state.blinkLen + 0.14;
      }
      state.blinkT = Math.max(0, state.blinkT - step);
      // A quick close and slower release. Keep the chosen duration through
      // the entire blink, including the second half of a slow blink.
      const progress = 1 - state.blinkT / state.blinkLen;
      const blink = smooth(progress, 0, 0.36) * (1 - smooth(progress, 0.44, 1));
      uniforms.catBlink.value = debug.blink ?? Math.min(1, Math.max(blink, pose.sleepy * (1 + state.lie * 0.9), yawn * 0.8, (light.rain ?? 0) * 0.25));
      uniforms.catPupil.value = pupilResponse(uniforms.catPupil.value, light, step);
      uniforms.catEyeshine.value = light.night;
      // boat: the boat's lantern ([x, y, z] view space, w), or none.
      if (light.lamp) uniforms.catLamp.value.copy(light.lamp);
      else uniforms.catLamp.value.w = 0;
      // The see-through silhouette is unlit: keep it as dim as the scene.
      ghost.color.setRGB(0.95, 0.85, 0.7).multiplyScalar(0.12 + 0.88 * (1 - light.night) * (0.4 + 0.6 * light.direct));
      state.gazeTimer -= step;
      if (state.gazeTimer < 0) {
        state.gazeTimer = 0.4 + Math.random() * 2.2;
        state.gazeTarget.set((Math.random() - 0.5) * 0.18, (Math.random() - 0.5) * 0.08);
      }
      const leftover = clamp(pose.look - b.neck.rotation.y - b.head.rotation.y, -0.4, 0.4);
      state.gaze.x += (state.gazeTarget.x + leftover * 0.5 - state.gaze.x) * Math.min(1, step * 25);
      state.gaze.y += (state.gazeTarget.y + pose.lookUp * 0.2 - state.gaze.y) * Math.min(1, step * 25);
      uniforms.catGaze.value.copy(state.gaze);

      // Coat: rain soaks it slowly; it dries more slowly still. Wind and
      // the cat's own speed ruffle the shells.
      state.wet = clamp(state.wet + step * ((light.rain ?? 0) > 0.2 ? 0.04 * light.rain : -0.004), 0, 1);
      uniforms.catWet.value = state.wet;
      const wind = light.wind ?? [0, 0];
      const windScale = Math.min(1.5, Math.hypot(wind[0], wind[1]) / 6);
      const wl = Math.hypot(wind[0], wind[1]) || 1;
      uniforms.catWind.value.set(
        ((wind[0] * cos - wind[1] * sin) / wl) * windScale,
        0,
        ((wind[0] * sin + wind[1] * cos) / wl) * windScale - speed * 0.25,
      );

      root.updateMatrixWorld(true);

      // Legs. Feet are placed in coast metres (the parent's frame). In
      // stance a paw stays exactly where it landed; in swing it arcs to
      // where it will be under the hip at mid-stance, so nothing slides,
      // even in turns. At a walk the hind paw lands in the front paw's
      // print on its side, as cats' do ("direct register").
      const stanceReach = stride * duty * 0.5;
      // The vertical velocity crosses zero continuously at the apex.
      // Height above the changing terrain can reverse in mid-air.
      const descent = 1 - smooth(pose.vy ?? state.airVel, -1.4, 1.4);
      toCoast.copy(parent.matrixWorld).invert();
      let legIndex = -1;
      for (const leg of rig.legs) {
        legIndex++;
        const { spec } = leg;
        const offset = lerp(lerp(WALK[spec.name], TROT[spec.name], trot), GALLOP[spec.name], gallop);
        const q = (state.gait + offset) % 1;
        // Neutral paw position for the current posture (body frame).
        const [sx0, sz0] = neutralFoot(spec);
        const sitAt = spec.front ? POSTURE.sit.front : POSTURE.sit.hind;
        const lieAt = spec.front ? POSTURE.lie.front : POSTURE.lie.hind;
        // The faster it goes, the closer its paws come to one line.
        const footX = (sx0 * lerp(1, 0.55, Math.max(gallop, trot * 0.4)) * standW + sitAt[0] * spec.side * sitW + lieAt[0] * spec.side * lieW) * S;
        const footZ = ((sz0 + (crouch * (spec.front ? 0.015 : 0.02))) * standW + sitAt[1] * sitW + lieAt[1] * lieW) * S - shift;
        const nx = root.position.x + sin * footZ + cos * footX;
        const nz = root.position.z + cos * footZ - sin * footX;
        if (!leg.plant) leg.plant = { x: nx, z: nz, fromX: nx, fromZ: nz };
        const stance = q < duty;
        let wx, wz;
        let lift = 0;
        leg.swing = 0;
        if (pose.air > 0.01 || aboard) {
          // A moving deck carries planted feet. In flight, prepare the
          // next plant under the body instead of trailing metres behind.
          const reach = spec.front && !aboard ? 0.045 * S * descent * smooth(speed, 0, 1) : 0;
          wx = leg.plant.x = nx + sin * reach;
          wz = leg.plant.z = nz + cos * reach;
          leg.stance = true;
          leg.settle = null;
        } else if (amp < 0.04) {
          // Stopped (or sitting down): a paw left out of place is picked up
          // and set down where it belongs, one paw at a time, the farthest
          // first, rather than slid across the ground.
          // (A paw caught mid-swing finishes its step from where it is.)
          if (!leg.stance && !leg.settle && leg.lastW) leg.settle = { t: 0.3, fromX: leg.lastW.x, fromZ: leg.lastW.z };
          leg.settleDist = Math.hypot(nx - leg.plant.x, nz - leg.plant.z);
          if (!leg.settle && leg.settleDist > 0.009 * S && !rig.legs.some((l) => l.settle) && rig.legs.every((l) => (l.settleDist ?? 0) <= leg.settleDist)) {
            leg.settle = { t: 0, fromX: leg.plant.x, fromZ: leg.plant.z };
          }
          if (leg.settle) {
            const st = leg.settle;
            st.t = Math.min(1, st.t + step / (pose.sit > 0.05 ? 0.3 : 0.2));
            const e = st.t * st.t * (3 - 2 * st.t);
            leg.plant.x = st.fromX + (nx - st.fromX) * e;
            leg.plant.z = st.fromZ + (nz - st.fromZ) * e;
            lift = Math.sin(Math.PI * st.t) * 0.016 * S;
            leg.swing = Math.sin(Math.PI * st.t) * 0.5;
            leg.stance = st.t >= 1;
            if (st.t >= 1) leg.settle = null;
          } else if (leg.settleDist > 0.009 * S) {
            // Waiting its turn: planted where it is.
            leg.stance = true;
          } else {
            // (Within a centimetre: eased, too little to read as a slide.)
            const k = Math.min(1, step * 1.5);
            leg.plant.x += (nx - leg.plant.x) * k;
            leg.plant.z += (nz - leg.plant.z) * k;
            leg.stance = true;
          }
          wx = leg.plant.x;
          wz = leg.plant.z;
        } else if (stance) {
          leg.settle = null;
          leg.settleDist = 0;
          if (!leg.stance) {
            // Touchdown: a print, a footstep, perhaps a spray of sand.
            leg.stance = true;
            if (amp > 0.25 && swim < 0.5) {
              const kind = onStep(spec.name, leg.plant.x, leg.plant.z, heading, spec.front, { side: spec.side, speed: gallop + trot * 0.4, pace: speed });
              if (kind === 2 && speed > 1.3) dust.spray(time, leg.plant.x, ground(leg.plant.x, leg.plant.z), leg.plant.z, -sin, -cos, Math.round(4 + speed * 3), 0.6 + speed * 0.35);
              // Every paw set down in the shallows splashes, more the faster
              // and deeper it goes.
              if (kind === 5 && inWater) strike(leg.plant.x, leg.plant.z, pose.waterY - ground(leg.plant.x, leg.plant.z));
              if (spec.front) leg.lastPrint = { x: leg.plant.x, z: leg.plant.z };
            }
          }
          wx = leg.plant.x;
          wz = leg.plant.z;
        } else {
          if (leg.stance) {
            leg.plant.fromX = leg.plant.x;
            leg.plant.fromZ = leg.plant.z;
            leg.stance = false;
          }
          leg.settle = null;
          leg.settleDist = 0;
          const t = (q - duty) / (1 - duty);
          leg.swingT = t;
          // Set down ahead of where the neutral paw will be at mid-stance:
          // along the body's travel, and round it in a turn.
          const ahead = (stanceReach * amp) / Math.max(pace, 1e-3);
          const omega = pose.turn;
          const vx = sin * speed + omega * (cos * footZ - sin * footX);
          const vz = cos * speed + omega * (-sin * footZ - cos * footX);
          // Standing, a forepaw rests behind the shoulder, under the elbow;
          // walking, its stance is centred under the shoulder joint, so it
          // reaches ahead of it and leaves the ground before the leg is
          // stretched past its length (it used to drag forward, half lifted,
          // at the end of every stance).
          const centre = spec.front ? GAIT_CENTRE * S * amp * standW : 0;
          leg.plant.x = nx + vx * ahead + sin * centre;
          leg.plant.z = nz + vz * ahead + cos * centre;
          if (!spec.front && trot < 0.3) {
            const front = rig.legs.find((l) => l.spec.front && l.spec.side === spec.side);
            const print = front.lastPrint;
            if (print && Math.hypot(print.x - leg.plant.x, print.z - leg.plant.z) < 0.07 * S) {
              leg.plant.x = print.x;
              leg.plant.z = print.z;
            }
          }
          // Paw lifts back and up first, then reaches and sets down softly.
          const e = t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t);
          wx = leg.plant.fromX + (leg.plant.x - leg.plant.fromX) * e;
          wz = leg.plant.fromZ + (leg.plant.z - leg.plant.fromZ) * e;
          // In water a cat high-steps, lifting each paw clear.
          // Galloping, the front paws fold up toward the chest and the hind
          // paws kick up behind, pads to the sky.
          lift = Math.sin(Math.PI * Math.pow(t, 0.8)) * lerp(lerp(0.028, 0.055, trot), spec.front ? 0.085 : 0.07, gallop) * S * Math.min(1, amp * 2) * (1 + smooth(wade, 0.05, 0.5) * 1.8);
          leg.swing = Math.sin(Math.PI * Math.min(1, t * 1.3)) * Math.min(1, amp * 2);
        }
        leg.lastW = leg.lastW ?? { x: 0, z: 0 };
        leg.lastW.x = wx;
        leg.lastW.z = wz;
        let gy = ground(wx, wz);
        // A paw in its swing does not drop as the ground under it steps
        // down (off a stone's far rim): the drop is taken up and let out over
        // the rest of the swing. (A step up it rises to at once: never into
        // the stone.)
        const bare = gy;
        if (leg.swingT >= 0 && !leg.stance && leg.underAt) {
          const moved = Math.hypot(wx - leg.underAt.x, wz - leg.underAt.z);
          const d = bare - leg.underAt.y;
          if (d < -(1.5 * moved + 0.005)) leg.drop -= d + 1.5 * moved;
          leg.drop *= Math.exp(-step * 18);
          gy += leg.drop;
        } else leg.drop = 0;
        leg.underAt = leg.underAt ?? { x: 0, y: 0, z: 0 };
        leg.underAt.x = wx;
        leg.underAt.y = bare;
        leg.underAt.z = wz;
        leg.swingT = -1;
        // The shoulder blade rides the swing of the arm, and rises over the
        // leg that bears weight.
        if (leg.scapula) {
          const weight = leg.stance ? 1 : 0;
          leg.scapLift = (leg.scapLift ?? 0) + (weight - (leg.scapLift ?? 0)) * Math.min(1, step * 10);
          // (At a gallop the blade swings with the arm, adding to its reach.)
          // (Capped: past that the blade's top would lift through the back.)
          leg.scapula.rotation.x = clamp(-((leg.lastUpper ?? leg.restUpper) - leg.restUpper) * lerp(0.3, 0.5, gallop), -0.14, 0.14 + 0.16 * gallop) * (1 - pose.sit);
          leg.scapula.position.copy(bind[leg.scapula.name]).setY(bind[leg.scapula.name].y + (leg.scapLift - 0.5) * 0.006 * amp);
          leg.scapula.updateMatrixWorld(true);
        }
        const upperParent = leg.upper.parent;
        inverse.copy(upperParent.matrixWorld).invert();
        let flexLeg = leg.swing * (spec.front ? lerp(1.3, 1.9, gallop) : lerp(0.55, 1.2, gallop));
        if (pose.air > 0.01) {
          // In the air: pushing off, the hind legs trail and the front tuck;
          // coming down, the front legs reach for the ground.
          const reachDown = spec.front ? lerp(-0.12, -0.19, descent) : lerp(-0.18, -0.11, descent);
          const reachFwd = spec.front ? lerp(-0.01, 0.05, descent) : lerp(-0.07, 0.03, descent);
          local.set(0, reachDown, reachFwd);
          flexLeg = spec.front ? lerp(1.3, 0.2, descent) : lerp(-0.1, 0.6, descent);
        } else {
          temp.set(wx, gy + PAW_LIFT * S + lift, wz);
          // A paw left behind past the leg's reach peels straight up where it
          // stands (heel first) instead of being dragged after the body.
          const [a, b, c] = spec.bones;
          const reach = 0.9 * (a + b + c) * S;
          leg.upper.getWorldPosition(worldPoint).applyMatrix4(toCoast);
          const flat = (temp.x - worldPoint.x) ** 2 + (temp.z - worldPoint.z) ** 2;
          if (amp > 0.04 && standW > 0.5 && flat + (temp.y - worldPoint.y) ** 2 > reach * reach && flat < reach * reach) temp.y = Math.max(temp.y, worldPoint.y - Math.sqrt(reach * reach - flat));
          local.copy(temp).applyMatrix4(parent.matrixWorld).applyMatrix4(inverse).sub(leg.upper.position);
        }
        // Paddling: each paw circles under the body, pulling down and back
        // with the toes spread, then curling up and forward to reach again.
        // Treading water, the circles are smaller.
        if (swim > 0.001) {
          const th = ((((state.stroke + PADDLE[spec.name]) % 1) + 1) % 1) * Math.PI * 2;
          const circle = lerp(0.6, 1, effort);
          const recover = Math.max(0, -Math.sin(th));
          if (spec.front) temp.set(-spec.side * 0.004, -0.118 - 0.045 * Math.sin(th) * circle, 0.04 + 0.06 * Math.cos(th) * circle);
          else temp.set(-spec.side * 0.004, -0.14 - 0.04 * Math.sin(th) * circle, -0.02 + 0.065 * Math.cos(th) * circle);
          local.lerp(temp, swim);
          flexLeg = lerp(flexLeg, recover * (spec.front ? 1.25 : 0.75), swim);
          // Each front stroke reaching forward stirs the surface ahead.
          const phase = th / (Math.PI * 2);
          if (spec.front && wake && swim > 0.6 && leg.lastPhase !== undefined && leg.lastPhase < 0.92 && phase >= 0.92) {
            const ahead = 0.2 * S;
            const px = x + sin * ahead + cos * spec.side * 0.04 * S;
            const pz = z + cos * ahead - sin * spec.side * 0.04 * S;
            // Photo 40: a paddling cat throws no water, only thin rings and a V.
            wake.ring(px, pz, 0.25 + effort * 0.35);
          }
          leg.lastPhase = phase;
        }
        // Sitting and lying, the hind hocks lie flat on the ground, heel
        // back; lying, the forearms do too, wrist back.
        if (!spec.front) flexLeg = lerp(flexLeg, spec.lean - (Math.PI / 2 - pitch - 0.12), sitW + lieW * 0.9);
        else flexLeg = lerp(flexLeg, spec.lean - (Math.PI / 2 - pitch - 0.45), lieW);
        const solved = solveLeg(leg, local.x, local.z, local.y, flexLeg);
        leg.lastUpper = solved.upperAngle;
        // Planted paws lie flat on the ground, on slopes and rock too.
        leg.upper.updateMatrixWorld(true);
        const planted = (leg.stance ? 1 : 1 - leg.swing) * (pose.air > 0.01 ? 0 : 1) * (1 - swim);
        if (planted > 0.01) {
          const e = 0.03;
          up.set(ground(wx - e, wz) - ground(wx + e, wz), 2 * e, ground(wx, wz - e) - ground(wx, wz + e)).normalize();
          // (No steeper than SOLE: on a stone's rim the samples straddle the
          // step and the "slope" there is a wall, which stood a sole on its
          // edge and flipped it 90° in a frame as the paw settled.)
          if (up.y < SOLE_COS) {
            const k = SOLE_SIN / (Math.hypot(up.x, up.z) || 1);
            up.set(up.x * k, SOLE_COS, up.z * k);
          }
          // (And it turns to a new slope over a few frames, not in one.)
          if (!leg.sole) leg.sole = up.clone();
          else leg.sole.lerp(up, Math.min(1, step * 14)).normalize();
          up.copy(leg.sole);
          // Coast → the cat's frame → the paw's parent frame.
          up.applyQuaternion(quat.copy(root.quaternion).invert());
          basis.copy(root.matrixWorld).invert().multiply(leg.foot.matrixWorld);
          quat.setFromRotationMatrix(basis).invert();
          up.applyQuaternion(quat);
          temp.set(0, 1, 0).applyQuaternion(leg.paw.quaternion);
          quat2.setFromUnitVectors(temp, up);
          quat.identity().slerp(quat2, planted);
          leg.paw.quaternion.premultiply(quat);
        }
        leg.pawWorld = leg.pawWorld ?? new THREE.Vector3();
        leg.paw.getWorldPosition(leg.pawWorld).applyMatrix4(toCoast);
        // Wading legs cut the water; a paw lifted out drips, one put back
        // in splashes.
        const p = leg.pawWorld;
        const pawDepth = inWater ? pose.waterY - p.y : -1;
        if (wake) wake.paw(legIndex, p.x, p.z, swim > 0.5 ? 0 : clamp(pawDepth, 0, 0.3));
        const under = pawDepth > 0;
        // (A paw going in splashes at touchdown, above.)
        if (leg.under && !under && inWater && swim < 0.5 && pose.air === 0) pullOut(p.x, p.z);
        leg.under = under;
      }

      // Tail: each segment's angles are a damped spring toward a pose that
      // reads the cat's mood: carried high with a hooked tip at a walk,
      // lower and streaming at a run, low and twitching at the tip when
      // stalking, up for balance in the air, wrapped round the paws when
      // sitting and round the body in a loaf. The body's own motion drives
      // it: a turn leaves the tail behind, a bounce or a landing makes it
      // whip, and looser springs toward the tip let motion flow down it.
      const swish = pose.swish;
      tailP[0].copy(tailRoot);
      const seg = TAIL_LENGTH / TAIL_BONES;
      const lift2 = step > 0 ? (height - (state.lastHeight || height)) / step : 0;
      const liftAccel = step > 0 ? (lift2 - state.lastLift) / step : 0;
      state.lastLift = lift2;
      state.lastHeight = height;
      // How fast the pelvis tips (nose up, or the rump tucking under): the
      // tail's inertia holds its line in the world against it, instead of
      // swinging rigidly with the hips.
      const pelvis = pitch - flex;
      const pitchRate = step > 0 ? (pelvis - state.lastPitch) / step : 0;
      state.lastPitch = pelvis;
      const moving = smooth(amp, 0.1, 0.6);
      b.hips.updateMatrixWorld(true);
      const hipsToCoast = inverse.multiplyMatrices(toCoast, b.hips.matrixWorld);
      for (let i = 0; i < TAIL_BONES; i++) {
        const s = i / TAIL_BONES;
        // Walking: carried in a loose S, rising off the rump, easing level
        // through the middle and the tip curling up again (not a raised pole).
        const carried = 0.25 + smooth(s, 0, 0.35) * 0.7 - smooth(s, 0.35, 0.7) * 0.45 + smooth(s, 0.62, 1) * 0.8;
        // At a gallop: out behind, a little low at the root, curving up
        // toward the tip.
        const streaming = lerp(0.15 - s * 0.1, -0.02 + smooth(s, 0.2, 1) * 0.38, gallop);
        // Standing: hanging low in a relaxed curve, the tip hooked up.
        const resting = -1.1 + smooth(s, 0.45, 1) * 1.4;
        const stalking = -0.45 + smooth(s, 0.2, 0.6) * 0.3;
        let up2 = lerp(resting, lerp(carried, streaming, smooth(speed, 1.6, 3)), moving);
        up2 = lerp(up2, stalking, crouch);
        // Sitting: down to the floor, then along it (the body is pitched up,
        // so level in the world is about −pitch here).
        // Each bound pumps the tail, the wave running down to the tip.
        const pump = Math.sin(cycle - s * 2.4) * 0.16 * s * gallop * amp;
        // Walking, each step sends a slow wave up and down its length.
        const ripple = Math.sin(cycle * 2 - s * 4.5) * 0.12 * s * amp * (1 - gallop) * (1 - pose.sit);
        const floorE = -pitch + 0.02;
        const down = lerp(-1.05, floorE, smooth(s, 0.05, 0.25));
        let targetE = lerp(up2, down, pose.sit) + pose.air * 1.4 / S;
        // Wading, the tail is held high and dry; afloat it streams out
        // level behind as a rudder.
        // Galloping, the tail holds its line as the pelvis tucks and tips.
        targetE += wade * 0.6 * (1 - s * 0.5) + pump + ripple + (rock - flex) * 0.8 * gallop;
        targetE = lerp(targetE, -pitch + 0.06 - s * 0.05, swim);
        const sway = Math.sin(time * (0.9 + swish * 2.5) - s * 2.6) * s * s * (0.22 + swish * 0.55) * (1 - crouch);
        const twitch = crouch * smooth(s, 0.75, 1) * Math.sin(time * 13) * 0.5 * (0.5 + 0.5 * Math.sin(time * 1.3));
        const gaitSway = Math.sin(cycle - Math.PI * s) * 0.16 * amp * (1 - gallop) * s + 0.14 * s * gallop * amp;
        let targetS = sway + twitch + gaitSway + sitW * s * 2.3 + lieW * s * 3.2;
        targetS = lerp(targetS, Math.sin(strokeC - s * 3) * 0.1 * s - pose.turn * 0.25 * s, swim);
        targetS += Math.sin((shakeT - 0.5 - s * 0.15) * Math.PI * 2 * 5.5) * 0.45 * s * shakeTail;
        if (step > 0) {
          const k = lerp(110, 16, s);
          const c = 2 * Math.sqrt(k) * 0.4;
          state.tailSide[i] -= pose.turn * step * (0.25 + s * 0.6);
          state.tailElev[i] += pitchRate * step * (0.3 + s * 0.5);
          state.tailElevV[i] += (k * (targetE - state.tailElev[i]) - c * state.tailElevV[i] - clamp(liftAccel, -40, 40) * s * 0.6) * step;
          state.tailSideV[i] += (k * (targetS - state.tailSide[i]) - c * state.tailSideV[i]) * step;
          state.tailElev[i] += state.tailElevV[i] * step;
          state.tailSide[i] += state.tailSideV[i] * step;
        }
        const dir = (e, sd) => temp.set(Math.sin(sd) * Math.cos(e), Math.sin(e), -Math.cos(sd) * Math.cos(e));
        tailP[i + 1].copy(tailP[i]).addScaledVector(dir(state.tailElev[i], state.tailSide[i]), seg);
        // The ground pushes the tail up rather than letting it sink in.
        worldPoint.copy(tailP[i + 1]).applyMatrix4(hipsToCoast);
        let floor = ground(worldPoint.x, worldPoint.z) + 0.013 * S;
        if (swim > 0.3) floor = Math.max(floor, pose.waterY - 0.012 * S);
        if (worldPoint.y < floor) {
          const push = Math.min(0.6, (floor - worldPoint.y) / (seg * S));
          state.tailElev[i] += push;
          state.tailElevV[i] = Math.max(0, state.tailElevV[i]);
          tailP[i + 1].copy(tailP[i]).addScaledVector(dir(state.tailElev[i], state.tailSide[i]), seg);
        }
      }
      // Bones along the spine, with parallel-transported frames (so the
      // tail never twists).
      for (let i = 0; i <= TAIL_BONES; i++) {
        const a = tailP[Math.max(0, i - 1)];
        const c = tailP[Math.min(TAIL_BONES, i + 1)];
        Z.subVectors(a, c).normalize();
        const n = i === 0 ? tailN[0].set(1, 0, 0) : tailN[i].copy(tailN[i - 1]);
        n.addScaledVector(Z, -n.dot(Z)).normalize();
        X.copy(n);
        Y.crossVectors(Z, X);
        basis.makeBasis(X, Y, Z);
        const bone = rig.tail[i];
        bone.position.copy(tailP[i]);
        bone.quaternion.setFromRotationMatrix(basis);
      }

      // The cat's shadow: a view from the sun fit round the cat.
      const sun = light.sun;
      const direct = light.direct;
      contact.mesh.visible = whisk.lines.visible = Boolean(lods);
      uniforms.catShadowOn.value = lods && direct > 0.02 && sun && sun.y > 0.02 ? 1 : 0;
      b.chest.getWorldPosition(centre);
      if (sun) {
        shadowCamera.position.copy(centre).addScaledVector(sun, 2);
        shadowCamera.up.set(0, 1, 0);
        if (Math.abs(sun.y) > 0.98) shadowCamera.up.set(1, 0, 0);
        shadowCamera.lookAt(centre);
        shadowCamera.updateMatrixWorld();
        uniforms.catShadowMatrix.value.multiplyMatrices(shadowBias, shadowCamera.projectionMatrix).multiply(shadowCamera.matrixWorldInverse);
      }
      uniforms.catGroundY.value = baseGround;
      if (light.bounce) uniforms.catBounce.value.setRGB(light.bounce[0], light.bounce[1], light.bounce[2]);
      // Ground patch: round the cat, stretched away from the sun.
      const altitude = Math.max(0.12, Math.asin(clamp(sun?.y ?? 1, -1, 1)));
      const length = Math.min(3 * S, (0.3 * S) / Math.tan(altitude));
      const hx = light.sunX ?? 0;
      const hz = light.sunZ ?? 0;
      const hl = Math.hypot(hx, hz) || 1;
      contact.place(
        x - (hx / hl) * length * 0.5,
        z - (hz / hl) * length * 0.5,
        Math.ceil((0.9 * S + length) * 10) / 10,
        ground, aboard,
      );
      contact.local.catBody.value.set(x - sin * 0.01, z - cos * 0.01, heading, Math.max(0, (1 - pose.air * 6) * lerp(1, 1.4, pose.sit) * (1 - swim)));
      rig.legs.forEach((leg, i) => {
        const p = leg.pawWorld;
        contact.local.catPaws.value[i].set(p.x, p.z, pose.air > 0.01 ? 1 : Math.max(0, p.y - ground(p.x, p.z) - PAW_LIFT * S * 0.5));
      });
      contact.local.shadowSpan.value = reach * 2;

      // Fewer shells as the cat gets smaller on screen.
      if (shellGeometry && light.eye) {
        const d = light.eye.distanceTo(centre);
        // One at play distance (each shell is a skinned, blended pass).
        const count = this.debug.shells ?? Math.round(clamp(7.4 - d * 2, 1, maxShells));
        const body = meshes[0];
        // Beyond ~2 m the stripes span a few pixels: paint the body per vertex.
        // Beyond ~2.6 m the coarse mesh's chords are under a pixel beneath
        // the fur, and its savings pay for the third shell.
        const perVertex = body.material === coat ? d > 2.3 : d > 2.0;
        const coarse = body.geometry === lods.far ? d > 2.45 : d > 2.65;
        const ready = uniforms.catBodyColours.value;
        body.material = perVertex && ready ? (coarse ? coatFarthest : coatFar) : coat;
        body.geometry = perVertex && ready && coarse ? lods.far : lods.mid;
        shellGeometry.instanceCount = count;
        uniforms.catPixelAngle.value = 1 / (light.pixelScale ?? 500);
        uniforms.shellCount.value = count + 1;
      }
      // The shake flings water off the coat, tangent to the roll.
      if (shaking > 0 && Math.max(shakeHead, shakeBody) > 0.3) {
        const along = lerp(0.2, -0.15, shaking) * S;
        const cx = x + sin * along;
        const cz = z + cos * along;
        const side = shakeWave(0) > 0 ? 1 : -1;
        const sx = cx + cos * side * 0.07 * S;
        const sz = cz - sin * side * 0.07 * S;
        splash.burst(time, { x: sx, y: height + 0.02 * S, z: sz, n: g * 9 * Math.max(shakeHead, shakeBody), dir: [cos * side, -sin * side], spread: 0.6, speed: [0.7, 1.9], up: [0.2, 1.1], size: [0.003, 0.011], radius: 0.06 * S, floor: Math.max(level, ground(sx, sz)) });
      }
      // Ploughing: the chest through the shallows throws a bow spray to both
      // sides, a sheet at speed.
      const depth = pose.water ?? 0;
      if (inWater && swim < 0.5 && pose.air === 0) {
        const plough = smooth(depth, 0.03, 0.2) * smooth(speed, 0.6, 2.2);
        state.bow += g * 120 * plough * speed * step;
        const n = Math.floor(state.bow);
        if (n > 0) {
          state.bow -= n;
          for (const side of [-1, 1]) {
            const bx = x + sin * 0.13 * S + cos * side * 0.045 * S;
            const bz = z + cos * 0.13 * S - sin * side * 0.045 * S;
            const at = { x: bx, y: level, z: bz, dir: [sin * 0.6 + cos * side * 0.8, cos * 0.6 - sin * side * 0.8], carry: [sin * speed * 0.55, cos * speed * 0.55], floor: level - 0.01, radius: 0.03 };
            const up = [0.3 + 0.2 * speed + depth, 0.6 + 0.45 * speed + depth * 2];
            splash.burst(time, { ...at, n: n * 0.35, spread: 0.6, speed: [0.2 + 0.15 * speed, 0.4 + 0.4 * speed], up, size: [0.005, 0.015], delay: step });
            splash.burst(time, { ...at, n: n * 0.15, spread: 0.45, speed: [0.2 + 0.1 * speed, 0.35 + 0.3 * speed], up, size: [0.02, 0.05], delay: step });
            splash.burst(time, { ...at, n: n * 0.05, spread: 0.5, speed: [0.1, 0.3 + 0.2 * speed], up: [0.2, 0.4 + 0.3 * speed + depth], size: [0.04, 0.08], delay: step });
          }
        }
      } else state.bow = 0;
      // A wash running past the legs piles up against them and throws
      // spray down the flow; the front of each wash breaks on the cat as it
      // arrives. Driven by the water's own rush, not the cat's stride (the
      // strikes and the bow spray cover that).
      if (inWater && swim < 0.5 && pose.air === 0 && pose.flow) {
        const [fx, fz] = pose.flow;
        const rush = Math.hypot(fx + sin * speed, fz + cos * speed);
        const past = Math.hypot(fx, fz);
        const down = past > 0.01 ? [fx / past, fz / past] : fwd;
        state.surge += g * 480 * smooth(rush, 0.06, 0.45) * smooth(depth, 0.008, 0.05) * rush * step;
        for (; state.surge >= 1; state.surge--) {
          const paw = rig.legs[Math.floor(Math.random() * 4)].pawWorld;
          if (!paw) break;
          const at = { x: paw.x - down[0] * 0.02, y: level, z: paw.z - down[1] * 0.02, dir: down, floor: level - 0.01, radius: 0.02, n: 1 };
          splash.burst(time, Math.random() < 0.75
            ? { ...at, spread: 1.3, speed: [0.05, 0.25 + 0.6 * rush], up: [0.3, 0.6 + 1.8 * rush], size: [0.006, 0.016] }
            : { ...at, spread: 1, speed: [0.05, 0.2 + 0.4 * rush], up: [0.25, 0.5 + 1.2 * rush], size: [0.03, 0.07] });
        }
        state.hitCool -= step;
        if (pose.rising > 0.035 && state.hitCool <= 0) {
          state.hitCool = 1.15;
          // Restrained on calm ripples, stronger when a real bore/wave front hits.
          const s = clamp((pose.rising / 0.14) * 0.65 + (rush / 0.85) * 0.5, 0.22, 1.35);
          const bx = x - down[0] * 0.05 * S;
          const bz = z - down[1] * 0.05 * S;
          const at = { x: bx, y: level, z: bz, dir: down, spread: 1.5, radius: 0.12 * S, floor: level - 0.01 };
          splash.burst(time, { ...at, n: g * (16 + 75 * s), speed: [0.1, 0.35 + 0.55 * s], up: [0.35, 0.75 + 1.2 * s], size: [0.005, 0.015] });
          splash.burst(time, { ...at, n: g * (4 + 18 * s), speed: [0.05, 0.28 + 0.38 * s], up: [0.28, 0.6 + 0.95 * s], size: [0.025, 0.065], delay: 0.045 });
          if (wake) wake.ring(bx, bz, 0.5 + 0.8 * s);
        }
      } else state.surge = 0;
      // Coming out: water streams off the belly and legs, fast at first,
      // then a slow drip while the coat is soaked. Drips keep the cat's
      // speed and land on the sea or the sand below.
      const belly = height - 0.07 * S;
      state.dunked = inWater && pose.waterY > belly ? 0 : state.dunked + step;
      const wetness = smooth(pose.soak ?? -1, -0.2, 0.05);
      if (wetness > 0 && state.dunked > 0 && pose.sit < 0.5) {
        state.drip += g * wetness * (140 * Math.exp(-state.dunked / 0.9) + 10 * Math.exp(-state.dunked / 8)) * step;
        const carry = [sin * speed * 0.95, cos * speed * 0.95];
        for (; state.drip >= 1; state.drip--) {
          let dx, dy, dz;
          if (Math.random() < 0.7) {
            // Under the belly and chest.
            const u = (Math.random() * 0.3 - 0.14) * S;
            const v = (Math.random() - 0.5) * 0.1 * S;
            dx = x + sin * u + cos * v;
            dz = z + cos * u - sin * v;
            dy = belly + Math.random() * 0.02 * S;
          } else {
            // Down a leg.
            const leg = rig.legs[Math.floor(Math.random() * 4)].pawWorld;
            if (!leg) continue;
            dx = leg.x;
            dz = leg.z;
            dy = lerp(leg.y, belly, Math.random());
          }
          const floor = Math.max(level, ground(dx, dz));
          if (dy <= floor) continue;
          const big = Math.random() < 0.12;
          splash.burst(time, { x: dx, y: dy, z: dz, n: 1, speed: [0, 0.05], up: [-0.1, 0.05], carry, size: big ? [0.015, 0.025] : [0.004, 0.01], floor, delay: step });
        }
      } else state.drip = 0;
      prints.update(time, light.night ?? 0);
      dust.update(time, 0.35 + direct * 0.9 + (1 - light.night) * 0.2, light.pixelScale ?? 500);
      splash.update(time, CAT_SEA.foam.value, light.pixelScale ?? 500);
    },
    // A hard landing sprays sand round the paws.
    land(time, strength, kind, ground) {
      if (kind !== 2 && kind !== 3) return;
      for (const leg of rig.legs) {
        const p = leg.pawWorld;
        if (!p) continue;
        for (let k = 0; k < 2; k++) {
          const a = Math.random() * Math.PI * 2;
          dust.spray(time, p.x, ground(p.x, p.z), p.z, Math.cos(a), Math.sin(a), Math.round(3 + strength * 3), 0.4 + strength * 0.25);
        }
      }
    },
    // Plunging into the water: a crown of spray round the body and a
    // column thrown up where it went in.
    splash(time, strength, level) {
      if (!Number.isFinite(level)) return;
      const p = root.position;
      const g = SPLASH.gain * budget;
      const at = { x: p.x, y: level, z: p.z, radius: 0.14 * S, floor: level - 0.01 };
      splash.burst(time, { ...at, n: g * (50 + 130 * strength), speed: [0.4, 0.9 + 1.2 * strength], up: [0.8, 1.6 + 1.8 * strength], size: [0.005, 0.018] });
      splash.burst(time, { ...at, n: g * (12 + 30 * strength), speed: [0.3, 0.6 + 0.8 * strength], up: [0.6, 1.2 + 1.4 * strength], size: [0.02, 0.05], delay: 0.05 });
      splash.burst(time, { ...at, radius: 0.05 * S, n: g * (8 + 20 * strength), speed: [0, 0.2], up: [1.2, 1.8 + 1.6 * strength], size: [0.02, 0.045], delay: 0.12 });
    },
    // Renders the cat's shadow map. Called by the landscape before the
    // frame.
    renderShadow(renderer) {
      if (!meshes.length) return;
      if (!baked) {
        baked = { mid: bakeShellColours(renderer, lods.mid), far: bakeShellColours(renderer, lods.far) };
        uniforms.catShellColours.value = baked.far.texture;
        uniforms.catBodyColours.value = baked.mid.texture;
      }
      if (uniforms.catShadowOn.value < 0.5) return;
      // A still cat (breathing, twitching) needs its shadow redrawn less often.
      shadowFrame = (shadowFrame + 1) % 3;
      if (still && shadowFrame !== 0 && shadowCamera.position.distanceToSquared(shadowPosition) < 1e-6) return;
      shadowPosition.copy(shadowCamera.position);
      const target = renderer.getRenderTarget();
      // Only the coarse depth caster belongs to this pass. Render it as
      // its own root so the island is neither visited nor matrix-updated
      // twice. Refresh the skeleton first, including the new tail pose.
      root.updateWorldMatrix(true, true);
      renderer.setRenderTarget(shadowTarget);
      try {
        renderer.render(caster, shadowCamera);
      } finally {
        renderer.setRenderTarget(target);
      }
    },
    dispose() {
      disposed = true;
      worker?.terminate();
      if (lods) Object.values(lods).forEach((g) => g.dispose());
      shellGeometry?.dispose();
      coat.dispose();
      coatFar.dispose();
      coatFarthest.dispose();
      fur.dispose();
      ghost.dispose();
      depth.dispose();
      whisk.dispose();
      shadowTarget.dispose();
      if (baked) Object.values(baked).forEach((t) => t.dispose());
      contact.dispose();
      prints.dispose();
      dust.dispose();
      splash.dispose();
    },
  };
}

// A stable physiological response: subdued daylight opens pupils too, and
// a time-step-independent approach avoids a jump when preview light changes.
export function pupilResponse(current, light, dt) {
  const darkness = Math.max(light.night, 1 - clamp(light.direct, 0, 1));
  // A slit by day, but one that reads at a glance, not a pinprick.
  const target = lerp(0.18, 0.66, darkness);
  return current + (target - current) * (1 - Math.exp(-Math.max(dt, 0) / 0.35));
}

// Whiskers: four rows a side from the whisker pads, two brows over each
// eye, and a few on the cheeks. Each is a bent line rebuilt every frame in
// the head's frame, fading toward its fine tip. The pads fan them forward
// when the cat is interested and flatten them back when it runs; each side
// twitches on its own, a sniff flutters them, and the tips lag behind quick
// head turns and bend back in the airflow.
function whiskers(drawn = true) {
  const SEGMENTS = 5;
  const strands = [];
  for (const side of [-1, 1]) {
    for (let row = 0; row < 4; row++)
      for (let k = 0; k < 3; k++)
        strands.push({
          side,
          root: new THREE.Vector3(side * (0.0105 + k * 0.0022), -0.0198 - row * 0.0026, 0.0435 + MUZZLE - k * 0.0025).multiplyScalar(HEAD_SCALE),
          spread: 0.85 + row * 0.12 + k * 0.05,
          droop: -0.1 - row * 0.1 + k * 0.03,
          length: (0.068 - row * 0.005 - k * 0.004) * HEAD_SCALE,
          phase: Math.random() * 6.28,
          alpha: 0.32,
        });
    for (let k = 0; k < 2; k++)
      strands.push({ side, root: new THREE.Vector3(side * (0.013 + k * 0.005), 0.0155, 0.033).multiplyScalar(HEAD_SCALE), spread: 0.9 + k * 0.25, droop: 0.6, length: 0.022 - k * 0.005, phase: Math.random() * 6.28, alpha: 0.16 });
    strands.push({ side, root: new THREE.Vector3(side * 0.036, -0.004, 0.012).multiplyScalar(HEAD_SCALE), spread: 1.35, droop: 0.1, length: 0.02, phase: Math.random() * 6.28, alpha: 0.2 });
  }
  const vertices = strands.length * SEGMENTS * 2;
  const positions = new Float32Array(vertices * 3);
  const colours = new Float32Array(vertices * 4);
  for (let w = 0; w < strands.length; w++)
    for (let k = 0; k < SEGMENTS; k++)
      for (let e = 0; e < 2; e++) {
        const t = (k + e) / SEGMENTS;
        colours.set([1, 1, 1, strands[w].alpha * (1 - t * 0.85)], ((w * SEGMENTS + k) * 2 + e) * 4);
      }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute("color", new THREE.BufferAttribute(colours, 4));
  const lines = new THREE.LineSegments(
    geometry,
    new THREE.LineBasicMaterial({ color: new THREE.Color(0.9, 0.88, 0.82), vertexColors: true, transparent: true, depthWrite: false }),
  );
  lines.frustumCulled = false;
  lines.renderOrder = 12;
  const twitch = { "-1": 0, 1: 0 };
  const timer = { "-1": 1, 1: 2.5 };
  let lag = 0;
  let lastTurn = null;
  const bounce = { x: 0, v: 0 };
  const swing = { x: 0, v: 0 };
  let lastHeight = null;
  let lastRise = 0;
  const p = new THREE.Vector3();
  const q = new THREE.Vector3();
  const build = (time, mood) => {
    let o = 0;
    for (const w of strands) {
      const key = String(w.side);
      const flutter = Math.sin(time * 30 + w.phase) * 0.14 * mood.sniff;
      const drift = Math.sin(time * (0.8 + w.phase * 0.07) + w.phase) * 0.07 + Math.sin(time * 2.1 + w.phase * 1.7) * 0.025;
      const fan = w.spread - mood.alert * 0.45 + mood.back * 0.7 + twitch[key] + flutter + drift;
      const breath = Math.sin(time * 1.3 + w.phase * 0.2) * 0.008 + Math.sin(time * 0.9 + w.phase) * 0.004;
      q.copy(w.root);
      for (let k = 1; k <= SEGMENTS; k++) {
        const t = k / SEGMENTS;
        const bend = fan + t * t * (mood.back * 0.5 + w.side * (lag + swing.x) * 1.5);
        const s = w.length / SEGMENTS;
        p.set(
          q.x + w.side * Math.sin(bend) * s,
          q.y + (w.droop * 0.07 * (1 - mood.alert * 0.4) - t * 0.025 + (bounce.x + breath) * t * 2) / SEGMENTS,
          q.z + Math.cos(bend) * s - 0.01 / SEGMENTS,
        );
        q.toArray(positions, o);
        p.toArray(positions, o + 3);
        o += 6;
        q.copy(p);
      }
    }
    geometry.attributes.position.needsUpdate = true;
  };
  build(0, { alert: 0, back: 0, sniff: 0 });
  return {
    lines,
    update(dt, time, mood) {
      for (const key of ["-1", "1"]) {
        timer[key] -= dt;
        if (timer[key] < 0) {
          timer[key] = 1 + Math.random() * 3.5;
          twitch[key] = -0.45 - Math.random() * 0.3;
        }
        twitch[key] *= Math.exp(-dt * 3.5);
      }
      // (Never let one bad frame stick: see heal() in createCat.)
      if (!Number.isFinite(mood.turn) || !Number.isFinite(mood.height)) return;
      if (![lag, bounce.x, bounce.v, swing.x, swing.v, lastRise].every(Number.isFinite)) lag = bounce.x = bounce.v = swing.x = swing.v = lastRise = 0;
      if (lastTurn === null) lastTurn = mood.turn;
      if (lastHeight === null) lastHeight = mood.height;
      const turnRate = dt > 0 ? Math.atan2(Math.sin(mood.turn - lastTurn), Math.cos(mood.turn - lastTurn)) / dt : 0;
      lastTurn = mood.turn;
      lag += (clamp(-turnRate * 0.12, -0.5, 0.5) - lag) * Math.min(1, dt * 8);
      const rise = dt > 0 ? (mood.height - lastHeight) / dt : 0;
      const accel = dt > 0 ? clamp((rise - lastRise) / dt, -30, 30) : 0;
      lastHeight = mood.height;
      lastRise = rise;
      if (dt > 0) {
        bounce.v += (-260 * bounce.x - 9 * bounce.v - accel * 0.4) * dt;
        bounce.x += bounce.v * dt;
        swing.v += (-180 * swing.x - 8 * swing.v - turnRate * 4) * dt;
        swing.x += swing.v * dt;
      }
      lines.material.color.setRGB(0.95, 0.93, 0.86).multiplyScalar(mood.light);
      if (drawn) build(time, mood);
    },
    dispose() {
      geometry.dispose();
      lines.material.dispose();
    },
  };
}

