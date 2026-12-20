// Plants part round the cat, stay pressed where it has just been, and swing
// back up behind it: live's forest.js pushAt, writing the core's motion
// state (catPush, catTrail, pushBounds) instead of three's uniforms.
import { release } from "../forest.js";

const FAR = [1e9, 1e9, -1e9, -1e9];

export function createPlantPush() {
  let head = 0;
  const age = [9, 9, 9], from = [0, 0, 0];
  return {
    // cat: { x, z, air } in coast metres, or null when none is drawn.
    update(motion, dt, cat) {
      const push = motion.catPush, points = motion.catTrail;
      const strength = cat && !(cat.air > 0.05) ? 1 : 0;
      push[3] += (strength - push[3]) * (1 - Math.exp(-Math.min(0.1, dt) * 12));
      if (push[3] < 1e-3 && !strength) push[3] = 0;
      if (cat) { push[0] = cat.x; push[1] = cat.z; }
      // A new trail point every 30 cm the cat moves while it presses.
      if (push[3] > 0.05 && Math.hypot(push[0] - points[head][0], push[1] - points[head][1]) > 0.3) {
        head = (head + 1) % points.length;
        points[head] = [push[0], push[1], 0, 0];
        age[head] = 0;
        from[head] = push[3];
      }
      const b = push[3] > 0 ? [push[0], push[1], push[0], push[1]] : FAR.slice();
      for (let i = 0; i < points.length; i++) {
        age[i] += dt;
        const p = points[i];
        p[3] = from[i] * release(age[i]);
        if (p[3] === 0) continue;
        b[0] = Math.min(b[0], p[0]); b[1] = Math.min(b[1], p[1]);
        b[2] = Math.max(b[2], p[0]); b[3] = Math.max(b[3], p[1]);
      }
      const reach = push[2];
      motion.pushBounds = [b[0] - reach, b[1] - reach, b[2] + reach, b[3] + reach];
    },
  };
}
