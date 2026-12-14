import { faunaKinds, WORLD_SCALE } from "./animal-forms.js";
import * as THREE from "three";
import { seededRandom } from "./random.js";
import { ISLAND } from "./terrain.js";

// Wildlife as a handful of instanced meshes animated on the CPU (a few
// hundred matrices a frame) with wingbeats in the vertex shader:
// - kelp gulls soaring in loose thermals over the island, flapping now and then;
// - Cape cormorants, black and fast, skimming the sea far out in long,
//   ragged skeins that string out, bunch up and undulate as they go;
// - a dolphin pod porpoising offshore, clipped at the sea surface so only
//   the arcs above water show (the WebGPU sea is drawn underneath).
// Coordinates are coast metres; the land group mirrors z like forest.js.
export function createFauna(group, seed) {
  const random = seededRandom(seed ^ 0x51ed270b);
  const shared = { time: { value: 0 } };
  const gulls = flock(group, shared, {
    count: 26,
    // A kelp gull: ~0.6 m long, 1.3–1.4 m across (life size).
    body: 0.5,
    span: 1.35,
    colour: [0.86, 0.87, 0.86],
    wing: [0.62, 0.64, 0.66],
    tip: [0.05, 0.05, 0.06],
    flapRate: 13,
  });
  const cormorants = flock(group, shared, {
    count: 96,
    // A Cape cormorant: ~0.63 m long, about a metre across.
    body: 0.54,
    span: 1.0,
    colour: [0.03, 0.03, 0.035],
    wing: [0.04, 0.04, 0.045],
    tip: [0.02, 0.02, 0.02],
    flapRate: 20,
  });
  const dolphins = pod(group);

  const gullPaths = Array.from({ length: gulls.count }, () => ({
    centre: new THREE.Vector2(
      ISLAND.x + (random() - 0.5) * 120,
      ISLAND.z + (random() - 0.5) * 120,
    ),
    radius: 8 + random() * 22,
    height: 14 + random() * 26,
    speed: (0.15 + random() * 0.12) * (random() < 0.5 ? -1 : 1),
    phase: random() * Math.PI * 2,
    drift: random() * 100,
    flapBias: random(),
  }));
  // Cormorants: a few skeins, each following its leader along a wandering
  // offshore circuit 150-400 m from the beach. Birds keep uneven spacing
  // and side offsets, and each skein's line rises and falls in a slow wave
  // travelling back along it, all low over the water.
  const skeins = [];
  for (let n = 0, s = 0; n < cormorants.count; s++) {
    const size = Math.min(cormorants.count - n, 12 + Math.floor(random() * 22));
    const spacing = 1.4 + random() * 1.2;
    const birds = [];
    let along = 0;
    for (let k = 0; k < size; k++) {
      birds.push({
        along,
        side: (random() - 0.5) * 3.5,
        lift: random() * 1.3,
        glide: random(),
      });
      along += spacing * (0.6 + random() * 0.8);
    }
    skeins.push({
      first: n,
      birds,
      angle: random() * Math.PI * 2,
      radius: 215 + random() * 230,
      speed: (13 + random() * 4) * (random() < 0.5 ? -1 : 1),
      height: 0.6 + random() * 1.6,
      phase: random() * 100,
    });
    n += size;
  }

  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  // The birds are modelled at life size (span, body) and drawn at the
  // island's scale, like every animal (QA-07: they were drawn at life size,
  // a third small). The dolphins keep their own (their arc is cut to the
  // sea plane at this size).
  const scale = new THREE.Vector3(1, 1, 1);
  const birdScale = new THREE.Vector3(WORLD_SCALE, WORLD_SCALE, WORLD_SCALE);
  const euler = new THREE.Euler(0, 0, 0, "YXZ");
  // Hoisted: no allocation per bird or dolphin per frame.
  const drift = new THREE.Vector2();
  const forward = new THREE.Vector2();

  // boat: how far the pod has come over to ride a boat's bow (0…1), eased,
  // and the clock it last updated on.
  const bow = { w: 0, last: 0 };

  function place(mesh, index, x, y, z, rotation, size = scale) {
    position.set(x, y, z);
    quaternion.setFromEuler(rotation);
    matrix.compose(position, quaternion, size);
    mesh.setMatrixAt(index, matrix);
  }
  return {
    // afloat: magic.afloat (boat.js) or null: a boat under way within reach
    // of the pod draws it over to ride its bow wave.
    update(time, wind, night, afloat = null) {
      shared.time.value = time;
      // Birds roost at night.
      const visible = night < 0.7;
      gulls.mesh.visible = visible;
      cormorants.mesh.visible = visible;
      if (visible) {
        drift.set(wind[0], -wind[1]).multiplyScalar(0.6);
        for (let i = 0; i < gulls.count; i++) {
          const g = gullPaths[i];
          const a = g.phase + time * g.speed;
          // Thermals drift downwind and wander; the bird banks into the turn.
          const cx = g.centre.x + Math.sin(time * 0.013 + g.drift) * 30 + drift.x * Math.sin(time * 0.01);
          const cz = g.centre.y + Math.cos(time * 0.011 + g.drift) * 30 + drift.y * Math.sin(time * 0.01);
          const x = cx + Math.cos(a) * g.radius;
          const z = cz + Math.sin(a) * g.radius;
          const y = g.height + Math.sin(time * 0.2 + g.drift) * 3;
          const heading = Math.atan2(-Math.sin(a) * Math.sign(g.speed), Math.cos(a) * Math.sign(g.speed));
          // Bank towards the centre at the turn's centripetal acceleration.
          const bank = Math.atan(g.speed * Math.abs(g.speed) * g.radius / 9.81);
          euler.set(Math.sin(time * 0.3 + g.drift) * 0.08, heading, bank);
          place(gulls.mesh, i, x, y, z, euler, birdScale);
          // Mostly soaring: flap in short bursts.
          const burst = THREE.MathUtils.smoothstep(Math.sin(time * 0.35 + g.drift * 7) + g.flapBias * 0.2, 0.65, 0.79);
          gulls.flap.setX(i, burst);
        }
        gulls.mesh.instanceMatrix.needsUpdate = true;
        gulls.flap.needsUpdate = true;
        for (const skein of skeins) {
          const dir = Math.sign(skein.speed);
          for (let k = 0; k < skein.birds.length; k++) {
            const b = skein.birds[k];
            // Where the leader was when it passed the spot this bird is at.
            const t = time - b.along / Math.abs(skein.speed);
            const radius = skein.radius + Math.sin(t * 0.011 + skein.phase) * 40
              + b.side + Math.sin(b.along * 0.045 + time * 0.23 + skein.phase) * 5;
            const a = skein.angle + (t * skein.speed) / skein.radius;
            const x = ISLAND.x + Math.cos(a) * radius;
            const z = ISLAND.z + Math.sin(a) * radius;
            const y = Math.max(0.5, skein.height + b.lift + Math.sin(b.along * 0.06 - time * 0.9 + skein.phase) * 0.7);
            // Tangent to the circuit, in the direction of travel.
            const tx = -Math.sin(a) * dir;
            const tz = Math.cos(a) * dir;
            euler.set(0, Math.atan2(tx, tz), Math.sin(time * 0.5 + b.along) * 0.06);
            place(cormorants.mesh, skein.first + k, x, y, z, euler, birdScale);
            // Steady beats, with the odd short glide.
            cormorants.flap.setX(skein.first + k, 1 - THREE.MathUtils.smoothstep(Math.sin(time * 0.4 + b.glide * 40), 0.9, 0.96));
          }
        }
        cormorants.mesh.instanceMatrix.needsUpdate = true;
        cormorants.flap.needsUpdate = true;
      }
      // Dolphins: each surfaces on its own breathing cycle, travelling along
      // the pod's slow circuit round the island.
      const podAngle = time * 0.012 + 1.3;
      // boat: the pod comes to a boat making way within 45 m of it, and
      // goes back to its circuit when the boat stops or leaves.
      const dtBow = Math.min(0.1, Math.max(0, time - bow.last));
      bow.last = time;
      let wantBow = 0;
      if (afloat && afloat.speed > 0.5) {
        const px = ISLAND.x + Math.cos(podAngle) * 108, pz = ISLAND.z + Math.sin(podAngle) * 108;
        if (Math.hypot(afloat.x - px, afloat.z - pz) < 45 || bow.w > 0.3) wantBow = 1;
      }
      bow.w += (wantBow - bow.w) * Math.min(1, dtBow * (wantBow ? 0.35 : 0.2));
      if (bow.w < 1e-3) bow.w = 0;
      const bfx = afloat ? Math.sin(afloat.heading) : 0, bfz = afloat ? Math.cos(afloat.heading) : 1;
      // Compact the visible pod. Submerged dolphins need neither an
      // instance upload nor vertex transforms followed by clipping.
      let surfacing = 0;
      for (let i = 0; i < dolphins.count; i++) {
        const lane = (i % 3) - 1;
        const cycle = (time * 0.22 + i * 0.37) % 1;
        if (cycle >= 0.35) continue;
        const t = podAngle - i * 0.012;
        const radius = 108 + lane * 3 + Math.sin(i * 2.1) * 2;
        const x = ISLAND.x + Math.cos(t) * radius;
        const z = ISLAND.z + Math.sin(t) * radius;
        forward.set(-Math.sin(t), Math.cos(t));
        // An arc: rise, leap, dive, then a long stretch underwater.
        const phase = cycle * (Math.PI / 0.35);
        const leap = Math.sin(phase);
        const along = (cycle - 0.175) * 6;
        // Begin and end with the whole animal submerged even at full
        // pitch. The sea plane now reveals each snout and tail gradually.
        const y = leap * 1.87 - 1.17;
        // Nose up leaving the water, nose down re-entering (+x rotation dips +z).
        const pitch = -Math.cos(phase) * 0.9;
        let yaw = -Math.atan2(forward.y, forward.x) + Math.PI / 2;
        let dx = x + forward.x * along, dz = z + forward.y * along;
        // boat: riding the bow: in turn either side of the stem, a few
        // metres ahead, surfacing to breathe on the same cycles.
        if (bow.w > 0 && afloat) {
          const side = (i % 2 ? 1 : -1) * (0.9 + (i % 3) * 0.6);
          const ahead = 2.6 + (i % 4) * 1.3 + Math.sin(time * 0.7 + i) * 0.6;
          const bx = afloat.x + bfx * ahead + bfz * side, bz = afloat.z + bfz * ahead - bfx * side;
          const w = bow.w * bow.w * (3 - 2 * bow.w);
          dx += (bx - dx) * w;
          dz += (bz - dz) * w;
          yaw += Math.atan2(Math.sin(afloat.heading - yaw), Math.cos(afloat.heading - yaw)) * w;
        }
        euler.set(pitch, yaw, 0);
        place(dolphins.mesh, surfacing++, dx, y, dz, euler);
      }
      dolphins.mesh.count = surfacing;
      dolphins.mesh.visible = surfacing > 0;
      if (surfacing) {
        dolphins.mesh.instanceMatrix.clearUpdateRanges();
        dolphins.mesh.instanceMatrix.addUpdateRange(0, surfacing * 16);
        dolphins.mesh.instanceMatrix.needsUpdate = true;
      }
    },
    dispose() {
      for (const m of [gulls.mesh, cormorants.mesh, dolphins.mesh]) {
        m.geometry.dispose();
        m.material.dispose();
        m.dispose();
      }
    },
  };

  function flock(parent, uniforms, spec) {
    const geometry = birdGeometry(spec);
    const flap = new THREE.InstancedBufferAttribute(new Float32Array(spec.count), 1);
    geometry.setAttribute("flapping", flap);
    const phases = new Float32Array(spec.count).map(() => random() * 6.28);
    geometry.setAttribute("phase", new THREE.InstancedBufferAttribute(phases, 1));
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.8,
      side: THREE.DoubleSide,
    });
    material.userData.faunaKind = faunaKinds.flock;
    material.userData.flapRate = spec.flapRate;
    material.customProgramCacheKey = () => `flock-${spec.flapRate}`;
    material.onBeforeCompile = (shader) => {
      shader.uniforms.time = uniforms.time;
      shader.vertexShader = shader.vertexShader
        .replace(
          "void main() {",
          `uniform float time;
          attribute float flapping;
          attribute float phase;
          attribute float span;
          void main() {`,
        )
        .replace(
          "#include <beginnormal_vertex>",
          `#include <beginnormal_vertex>
          // Flexion lags at the wrist. Rotate the lighting normal and
          // the wing together, preserving the span through a beat.
          float beat = sin( time * ${spec.flapRate.toFixed(1)} + phase - abs( span ) * 1.1 );
          float angle = sign( span ) * mix( 0.12 + 0.04 * sin( time * 0.7 + phase ), beat * 0.75, flapping );
          float cs = cos( angle ), sn = sin( angle );
          mat2 flex = mat2( cs, sn, -sn, cs );
          objectNormal.xy = flex * objectNormal.xy;`,
        )
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
          transformed.xy = flex * transformed.xy;`,
        );
    };
    const mesh = new THREE.InstancedMesh(geometry, material, spec.count);
    mesh.frustumCulled = false;
    // No shadows: the sun's shadow map only re-renders when the sun or the
    // cat moves on, so a moving bird's shadow would be left behind.
    parent.add(mesh);
    return { mesh, flap, count: spec.count };
  }

  function pod(parent) {
    const geometry = dolphinGeometry();
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.35,
      metalness: 0,
      side: THREE.DoubleSide,
      // Only the parts above the sea surface are drawn.
      clippingPlanes: [new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)],
    });
    const count = 7;
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.frustumCulled = false;
    parent.add(mesh);
    return { mesh, count };
  }
}

// A gull/cormorant silhouette facing +z: a spindle body, a tail fan, and two
// swept wings in two segments each (the "span" attribute drives the beat).
function birdGeometry(spec) {
  const positions = [];
  const colours = [];
  const spans = [];
  const push = (p, c, s) => {
    positions.push(...p);
    colours.push(...c);
    spans.push(s);
  };
  const L = spec.body;
  const S = spec.span;
  const tri = (a, b, c, colour, sa = 0, sb = 0, sc = 0) => {
    push(a, colour, sa);
    push(b, colour, sb);
    push(c, colour, sc);
  };
  const body = spec.colour;
  // Body: a diamond-section spindle.
  const nose = [0, 0, L * 0.55];
  const tail = [0, 0, -L * 0.45];
  const ring = [
    [L * 0.08, 0, 0],
    [0, L * 0.07, 0],
    [-L * 0.08, 0, 0],
    [0, -L * 0.08, 0],
  ];
  for (let i = 0; i < 4; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % 4];
    tri(nose, a, b, i === 3 || i === 2 ? body : body.map((v) => v * 0.92));
    tri(tail, b, a, body);
  }
  // Tail fan.
  tri([0, 0, -L * 0.35], [L * 0.12, 0, -L * 0.62], [-L * 0.12, 0, -L * 0.62], spec.wing);
  // Wings: inner (arm) and outer (hand) panels, swept back.
  for (const side of [-1, 1]) {
    const root0 = [side * L * 0.06, 0.01, L * 0.12];
    const root1 = [side * L * 0.06, 0.01, -L * 0.12];
    const elbow0 = [side * S * 0.25, 0.02, L * 0.1];
    const elbow1 = [side * S * 0.25, 0.02, -L * 0.14];
    const tip = [side * S * 0.5, 0.0, -L * 0.25];
    tri(root0, elbow0, root1, spec.wing, 0, side * 0.25, 0);
    tri(root1, elbow0, elbow1, spec.wing, 0, side * 0.25, side * 0.25);
    tri(elbow0, tip, elbow1, spec.tip, side * 0.25, side * 0.5, side * 0.25);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colours.map((c) => Math.pow(c, 2.2)), 3));
  geometry.setAttribute("span", new THREE.Float32BufferAttribute(spans, 1));
  geometry.computeVertexNormals();
  return geometry;
}

// A common dolphin: a lathed body (beak, melon, tapering tail stock) with a
// dorsal fin, flippers and flukes. Dark grey back, pale belly.
function dolphinGeometry() {
  const profile = [];
  const length = 2.2;
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    const r =
      t < 0.08
        ? 0.04 + t * 0.6
        : 0.25 * Math.pow(Math.sin(Math.PI * Math.min(1, (t - 0.02) / 0.98)), 0.7) * (1 - t * 0.55) + 0.02;
    profile.push(new THREE.Vector2(r, (0.5 - t) * length));
  }
  const body = new THREE.LatheGeometry(profile.reverse(), 12);
  body.rotateX(Math.PI / 2);
  const fin = new THREE.BufferGeometry();
  fin.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(
      [
        0, 0.13, 0.15, 0, 0.13, -0.3, 0, 0.49, -0.35,
        // flukes
        0, 0, -1.05, 0.38, 0, -1.25, 0.12, 0, -1.05,
        0, 0, -1.05, -0.12, 0, -1.05, -0.38, 0, -1.25,
        // flippers
        0.18, -0.1, 0.35, 0.45, -0.22, 0.05, 0.2, -0.12, 0.15,
        -0.18, -0.1, 0.35, -0.2, -0.12, 0.15, -0.45, -0.22, 0.05,
      ],
      3,
    ),
  );
  const merged = mergeTo(body, fin);
  const p = merged.attributes.position;
  const colours = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const back = THREE.MathUtils.smoothstep(p.getY(i), -0.08, 0.1);
    const c = 0.35 + (0.012 - 0.35) * back;
    colours.set([c * 0.95, c, c * 1.05], i * 3);
  }
  merged.setAttribute("color", new THREE.BufferAttribute(colours, 3));

  return merged;
}

function mergeTo(a, b) {
  b.computeVertexNormals();
  const merged = new THREE.BufferGeometry();
  for (const name of ["position", "normal"]) {
    const pa = a.attributes[name].array;
    const pb = b.attributes[name].array;
    const all = new Float32Array(pa.length + pb.length);
    all.set(pa);
    all.set(pb, pa.length);
    merged.setAttribute(name, new THREE.BufferAttribute(all, 3));
  }
  const index = Array.from(a.index.array);
  for (let i = 0; i < b.attributes.position.count; i++) index.push(a.attributes.position.count + i);
  merged.setIndex(index);
  return merged;
}
