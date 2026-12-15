import * as THREE from "three";
import { CAT_SKY } from "./cat-ground.js";
import { prewarmWork, runPrewarm } from "./prewarm.js";

// worlds: a scene drawn in the land layer in place of the island
// (scene-host.js; landscape.js enterScene, renderScene, leaveScene).
//
// The island is hidden, not torn down: every drawable under the land group
// and the scene but the cat's own (body, contact shadow, prints, dust,
// spray) and the sun is made invisible, and the scene's root goes under the
// land group (coast metres, z mirrored as the island's). Nothing of the
// island is updated while it is away: no vegetation, wildlife, fireflies,
// motes, weather, shadows or lens pass. The island's light (the sun, the
// sky light, the cat's fill, fog, exposure, clear colour) is set aside and
// the scene's rig used in its place, through the same lights and uniforms,
// so no material changes program going in or coming out; leaving puts every
// value back exactly.
export function createSceneLayer({ renderer, scene, land, camera, sun, cat, catParts, msaa, profiler, shadows, canvas, perf = false }) {
  let away = null;
  const sunDirection = new THREE.Vector3(0, 1, 0);
  const lampPoint = new THREE.Vector3();
  const lamp = new THREE.Vector4();
  const look = { direction: new THREE.Vector3(), right: new THREE.Vector3(), up: new THREE.Vector3(), target: new THREE.Vector3() };
  let counted = 0;

  return {
    get world() {
      return away?.world ?? null;
    },
    enter(world) {
      if (away) this.leave();
      const hidden = [];
      for (const o of land.children) if (o.visible && !catParts.has(o)) { o.visible = false; hidden.push(o); }
      for (const o of scene.children) if (o.visible && o !== land && o !== sun && o !== sun.target) { o.visible = false; hidden.push(o); }
      away = {
        world,
        hidden,
        saved: {
          sunColour: sun.color.clone(),
          sunIntensity: sun.intensity,
          sunPosition: sun.position.clone(),
          targetPosition: sun.target.position.clone(),
          shadowIntensity: sun.shadow.intensity,
          environment: scene.environmentIntensity,
          exposure: renderer.toneMappingExposure,
          fogColour: scene.fog.color.clone(),
          fogDensity: scene.fog.density,
          catSky: CAT_SKY.value.clone(),
          clear: renderer.getClearColor(new THREE.Color()),
          clearAlpha: renderer.getClearAlpha(),
        },
      };
      // The island's sun map is frozen while away and covers the island:
      // nothing here samples it (a uniform, so no program changes).
      sun.shadow.intensity = 0;
      const bg = world.rig?.background ?? [0, 0, 0];
      renderer.setClearColor(new THREE.Color().setRGB(bg[0], bg[1], bg[2]), 1);
      land.add(world.root);
      counted = 0;
    },
    leave() {
      if (!away) return;
      const { world, hidden, saved } = away;
      land.remove(world.root);
      for (const o of hidden) o.visible = true;
      sun.color.copy(saved.sunColour);
      sun.intensity = saved.sunIntensity;
      sun.position.copy(saved.sunPosition);
      sun.target.position.copy(saved.targetPosition);
      sun.shadow.intensity = saved.shadowIntensity;
      scene.environmentIntensity = saved.environment;
      renderer.toneMappingExposure = saved.exposure;
      scene.fog.color.copy(saved.fogColour);
      scene.fog.density = saved.fogDensity;
      CAT_SKY.value.copy(saved.catSky);
      renderer.setClearColor(saved.clear, saved.clearAlpha);
      away = null;
    },
    // Compile the scene's programs a slice at a time in idle moments, with
    // the island's lights (the same ones the scene will be drawn with).
    warm(root, { idle, sliceMs = 2 } = {}) {
      const holder = new THREE.Scene();
      return runPrewarm(prewarmWork(root), {
        idle,
        sliceMs,
        programs: () => renderer.info.programs.length,
        linked: (materials) => materials.every((m) => renderer.properties.get(m).currentProgram?.isReady?.() ?? true),
        compile(object) {
          holder.children = [object];
          renderer.setRenderTarget(msaa.target);
          try { renderer.compile(holder, camera, scene); } finally { renderer.setRenderTarget(null); holder.children = []; }
        },
      });
    },
    // One frame of the scene: the camera from the walker's view (as the
    // island's render places it), the rig on the cat's lights, the cat, and
    // one render of the scene into the multisampled buffer.
    render({ time, dt, view, pose, surface, onStep }) {
      const { world } = away;
      const rig = world.rig ?? {};
      const sinA = Math.sin(view.azimuth);
      const cosA = Math.cos(view.azimuth);
      const hx = (sinA + cosA) * Math.SQRT1_2;
      const hz = (cosA - sinA) * Math.SQRT1_2;
      camera.position.set(view.x, view.y, -view.z);
      const cp = Math.cos(view.pitch);
      look.direction.set(hx * cp, Math.sin(view.pitch), -hz * cp);
      look.right.set(hz, 0, hx);
      look.up.crossVectors(look.right, look.direction);
      look.target.copy(camera.position).add(look.direction);
      camera.lookAt(look.target);
      camera.updateMatrixWorld();
      const pixelScale = renderer.domElement.height / (2 * Math.tan((camera.fov * Math.PI) / 360));
      world.draw?.({ time, dt, camera, pose, pixelScale });
      // The rig: its key light on the cat as the sun, its fill as the sky.
      const key = rig.key ?? { direction: [0, 1, 0], colour: [1, 1, 1], intensity: 0 };
      sunDirection.set(key.direction[0], key.direction[1], -key.direction[2]).normalize();
      sun.target.position.set(pose.x, pose.y, -pose.z);
      sun.position.copy(sun.target.position).addScaledVector(sunDirection, 20);
      sun.color.setRGB(key.colour[0], key.colour[1], key.colour[2]);
      sun.intensity = key.intensity;
      scene.environmentIntensity = rig.environment ?? 0;
      renderer.toneMappingExposure = rig.exposure ?? 1;
      const sky = rig.sky ?? [0, 0, 0];
      CAT_SKY.value.setRGB(sky[0], sky[1], sky[2]);
      const fog = rig.fog ?? { colour: [0, 0, 0], density: 0 };
      scene.fog.color.setRGB(fog.colour[0], fog.colour[1], fog.colour[2]);
      scene.fog.density = fog.density;
      // A light carried near the cat (the wisp): the coat's lamp, in view space.
      let catLamp = null;
      if (rig.lamp && rig.lamp.power > 0) {
        lampPoint.set(rig.lamp.x, rig.lamp.y, -rig.lamp.z).applyMatrix4(camera.matrixWorldInverse);
        catLamp = lamp.set(lampPoint.x, lampPoint.y, lampPoint.z, rig.lamp.power);
      }
      cat.update(pose, dt, time, surface, onStep, {
        night: rig.night ?? 1,
        bounce: rig.bounce ?? sky,
        direct: rig.direct ?? 0,
        sun: sunDirection,
        sunX: sunDirection.x,
        sunZ: -sunDirection.z,
        eye: camera.position,
        pixelScale,
        wind: [0, 0],
        rain: 0,
        aboard: false,
        lamp: catLamp,
      }, null);
      profiler.render(() => {
        renderer.info.reset();
        shadows.catPass = true;
        try { cat.renderShadow(renderer, scene); } finally { shadows.catPass = false; }
        renderer.setRenderTarget(msaa.target);
        renderer.render(scene, camera);
        msaa.resolve();
        renderer.setRenderTarget(null);
      });
      // `?perf` QA: the scene's cost, once a second.
      if (perf && counted++ % 60 === 0) {
        canvas.dataset.sceneTriangles = String(renderer.info.render.triangles);
        canvas.dataset.sceneDrawCalls = String(renderer.info.render.calls);
      }
    },
  };
}
