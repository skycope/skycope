import { Vector3 } from "three";

export const SHADOW_SIZE = 2048;
export const SHADOW_SLICES = 8;
const BLEND_FRAMES = 4;
const TEXEL = 64 / SHADOW_SIZE;

// World light axes, with the coast Z reflection folded into the columns.
// Only the translation across the light is rounded, never the depth.
export function sunMatrix(sunWorld, x, z) {
  const light = new Vector3(...sunWorld).normalize();
  const right = new Vector3(light.z, 0, -light.x);
  if (right.lengthSq() < 1e-12) right.set(1, 0, 0);
  right.normalize();
  const up = new Vector3().crossVectors(light, right);
  const center = new Vector3(x, 0, -z);
  const snap = (axis) => Math.round(center.dot(axis) / TEXEL) * TEXEL;
  return new Float32Array([
    right.x / 32, up.x / 32, -light.x / 159, 0,
    right.y / 32, up.y / 32, -light.y / 159, 0,
    -right.z / 32, -up.z / 32, light.z / 159, 0,
    -snap(right) / 32, -snap(up) / 32, (84 + center.dot(light)) / 159, 1,
  ]);
}

export function shadowAnchor(camera, last) {
  const yaw = camera.azimuth + Math.PI / 4;
  const x = camera.cat[0] + 8 * Math.sin(yaw);
  const z = camera.cat[2] + 8 * Math.cos(yaw);
  if (last && Math.abs(x - last.x) <= 9 && Math.abs(z - last.z) <= 9) return last;
  return { x: Math.round(x / 10) * 10, z: Math.round(z / 10) * 10 };
}

// A job owns its matrix and layer until all its draws have been encoded.
// During the dissolve both layers are read-only. Recheck the latest request
// afterwards so a continuously moving sun cannot starve a refresh.
export function createShadowCache() {
  let anchor = null, front = null, back = null, previous = null;
  let slice = 0, blend = 1, requested = false;
  return {
    requestRefresh() {
      requested = true;
      return SHADOW_SLICES + BLEND_FRAMES - 1;
    },
    update(camera, sun, enabled, force = false) {
      anchor = shadowAnchor(camera, anchor);
      if (!enabled) {
        requested = false;
        back = previous = null;
        blend = 1;
        return { anchor, draw: null };
      }
      const { x, z } = anchor;
      const [sx, sy, sz] = sun;
      const delta = front ? Math.hypot(sx - front.sun[0], sy - front.sun[1], sz - front.sun[2]) : Infinity;
      const jump = !front || force || delta > 0.035 || Math.hypot(x - front.x, z - front.z) > 20;
      const t = Math.max(0, Math.min(1, (sy - 0.05) / 0.35));
      const threshold = 1 / (200 * (6 - 5 * t * t * (3 - 2 * t)));
      let draw = null;
      if (jump || (!back && !previous && (requested || front.x !== x || front.z !== z || delta >= threshold))) {
        requested = false;
        // Reuse the exact light basis on a walk within the sun dead band.
        const direction = !jump && delta < threshold ? front.sun : sun.slice();
        back = { x, z, sun: direction, matrix: sunMatrix(direction, x, z), layer: front ? 1 - front.layer : 0 };
        slice = 0;
      }
      if (back) {
        draw = { map: back, first: slice === 0, bundle: jump ? 0 : slice + 1 };
        slice++;
        if (jump || slice === SHADOW_SLICES) {
          previous = jump ? null : front;
          front = back;
          back = null;
          blend = jump ? 1 : 0;
        }
      }
      if (previous) {
        blend += 1 / BLEND_FRAMES;
        if (blend >= 1) previous = null;
      }
      return { draw, front, previous, blend, anchor };
    },
  };
}
