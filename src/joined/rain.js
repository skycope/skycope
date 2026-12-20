// Rain in the joined frame: the live game's streaks and splashes
// (src/precipitation.js, as three's classic path draws them: the game's
// default, ?renderer=unified aside), with the same drops, places, shelter,
// colour and opacity.
//
// Live moves up to 700 drops on the CPU in an 18 x 13 x 18 m box that
// follows the eye, culls them below the ground and under cover (tree crowns
// and boulders, sampled per 1 m column), and draws each as a capsule from
// where it is to where it was a shutter ago. Splashes land on open ground
// at up to 36 a second and fade in 0.45 s.
//
// Here each drop's position is a pure function of its traits (live's own,
// from the same seeded stream), the clock and the wind's drift, so the
// vertex shader does the whole loop. The CPU keeps the drift and clock,
// spawns the few splashes as live does, and keeps a 32 x 32 ring of 1 m
// columns round the eye (ground height at the corner, up to four covers),
// filling only the columns the eye walks into.
//
// Drawn after the resolve, over the output, with no jitter and outside the
// history (rain through the rebuild's history smeared into a veil). Live
// blends its flat colours over the tonemapped, sRGB-encoded land (no tone
// curve, no fog), so this does too; each fragment tests the land's (and
// sea's) depth (shaders/rain.wgsl). Nothing is encoded while it is not
// raining.
import { seededRandom } from "../random.js";
import { groundHeight } from "../terrain.js";
import { CAMERA_FOV_DEG, CAMERA_NEAR } from "../core/cameras.js";

export const RAIN_DROPS = 700; // live: 320 on the light budget
export const RAIN_GRID = 32; // ring of 1 m columns (a power of two)
export const RAIN_IMPACTS = 32;
const U_FLOATS = 36;
const COVERS = 4;
const SLOT_FLOATS = 12; // ground, count, -, - | tops x4 | cumulative transmission x4
const NONE = -2147483648;

const wrap = (v, r) => v - r * Math.floor(v / r);

// Live's traits, in its order: [x, y, z, fall (7-11 m/s), shelter threshold].
export function rainTraits(seed, count = RAIN_DROPS) {
  const random = seededRandom(seed ^ 0x65abef11);
  const out = new Float32Array(count * 8);
  for (let i = 0; i < count; i++) {
    const t = [random(), random(), random(), 7 + random() * 4, random()];
    out.set([t[0], t[1], t[2], t[3], t[4], 0, 0, 0], i * 8);
  }
  return { traits: out, random };
}

// Covers over a coast point (live precipitation.js sampleShelter): porous
// crowns projected downwind onto the floor, boulder tops that stop rain.
// Returns [{ top, transmission }], unsorted.
export function createShelter({ crowns = null, domes = [] } = {}) {
  // Boulders bucketed by 8 m cell (live scans them all per column).
  const domeCells = new Map();
  for (const rock of domes) {
    const x1 = rock.x0 + rock.nx * rock.cell, z1 = rock.z0 + rock.nz * rock.cell;
    for (let cx = Math.floor(rock.x0 / 8); cx <= Math.floor(x1 / 8); cx++) {
      for (let cz = Math.floor(rock.z0 / 8); cz <= Math.floor(z1 / 8); cz++) {
        const key = `${cx},${cz}`;
        if (!domeCells.has(key)) domeCells.set(key, []);
        domeCells.get(key).push(rock);
      }
    }
  }
  return function coversAt(x, z, wind, out) {
    out.length = 0;
    const cx = Math.floor(x / 8), cz = Math.floor(z / 8);
    const referenceY = groundHeight(x, z) + 0.05;
    if (crowns) {
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
        const list = crowns.get(`${cx + dx},${cz + dz}`);
        if (!list) continue;
        for (const crown of list) {
          const top = crown.y + crown.r * 0.5;
          const ox = x - crown.x - wind[0] * Math.max(0, top - referenceY) * 0.045;
          const oz = z - crown.z - wind[1] * Math.max(0, top - referenceY) * 0.045;
          const radial = (ox * ox + oz * oz) / (crown.r * crown.r);
          if (radial < 1) out.push({ top, transmission: 0.28 + radial * 0.65 });
        }
      }
    }
    for (const rock of domeCells.get(`${cx},${cz}`) ?? []) {
      const i = Math.floor((x - rock.x0) / rock.cell), j = Math.floor((z - rock.z0) / rock.cell);
      if (i >= 0 && j >= 0 && i < rock.nx && j < rock.nz) {
        const top = rock.heights[j * rock.nx + i];
        if (Number.isFinite(top)) out.push({ top, transmission: 0 });
      }
    }
    return out;
  };
}

// A column's covers as the shader reads them: tops high to low and the
// transmission below each (the product of every cover above). Beyond four,
// the lowest take the fourth's top (exact above it).
export function packColumn(covers, out, at) {
  covers.sort((a, b) => b.top - a.top);
  const n = Math.min(COVERS, covers.length);
  let cum = 1;
  for (let k = 0; k < COVERS; k++) {
    out[at + 4 + k] = -1e9;
    out[at + 8 + k] = 1;
  }
  for (let k = 0; k < covers.length; k++) {
    cum *= covers[k].transmission;
    const slot = Math.min(k, COVERS - 1);
    if (k < COVERS) out[at + 4 + slot] = covers[k].top;
    out[at + 8 + slot] = cum;
  }
  out[at + 1] = n;
}

// Transmission at height y from a packed column (the shader's shelter()).
export function columnTransmission(data, at, y) {
  let t = 1;
  for (let k = 0; k < COVERS; k++) if (y < data[at + 4 + k]) t = data[at + 8 + k];
  return t;
}

// Unjittered view-projection in coast metres (core/cameras.js
// unjitteredPose with the infinite reverse-Z projection), into `out`.
export function rainViewProj(cam, aspect, out) {
  const sinA = Math.sin(cam.azimuth), cosA = Math.cos(cam.azimuth);
  const hx = (sinA + cosA) * Math.SQRT1_2, hz = (cosA - sinA) * Math.SQRT1_2;
  const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
  // three's lookAt in world space (z mirrored): z axis = -look.
  let zx = -hx * cp, zy = -sp, zz = hz * cp;
  const zl = Math.hypot(zx, zy, zz) || 1; zx /= zl; zy /= zl; zz /= zl;
  // x = up × z
  let xx = zz, xy = 0, xz = -zx;
  const xl = Math.hypot(xx, xz) || 1; xx /= xl; xz /= xl;
  // y = z × x
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  const f = 1 / Math.tan((CAMERA_FOV_DEG * Math.PI) / 360);
  const ex = cam.eye[0], ey = cam.eye[1], ez = cam.eye[2];
  // Rows of the coast view: (r.x, r.y, -r.z, -(r_c . eye_c)), r_c = (r.x, r.y, -r.z).
  const fa = f / aspect;
  out[0] = fa * xx; out[4] = fa * xy; out[8] = -fa * xz; out[12] = -fa * (xx * ex + xy * ey - xz * ez);
  out[1] = f * yx; out[5] = f * yy; out[9] = -f * yz; out[13] = -f * (yx * ex + yy * ey - yz * ez);
  out[2] = 0; out[6] = 0; out[10] = 0; out[14] = CAMERA_NEAR;
  out[3] = -zx; out[7] = -zy; out[11] = zz; out[15] = zx * ex + zy * ey - zz * ez;
  return out;
}

// One drop, as the shader places it (and live's loop): null when culled.
export function dropAt(traits, i, s, groundAt, shelterAt) {
  const t0 = traits[i * 8], t1 = traits[i * 8 + 1], t2 = traits[i * 8 + 2], fall = traits[i * 8 + 3], t4 = traits[i * 8 + 4];
  const [ox, oy, oz] = s.origin;
  const x = ox - 9 + wrap(t0 * 18 + s.drift[0] - ox + 9, 18);
  const z = oz - 9 + wrap(t2 * 18 + s.drift[1] - oz + 9, 18);
  const y = oy - 2 + wrap(t1 * 13 - s.clock * fall - oy + 2, 13);
  const dx = x - ox, dz = z - oz, dy = y - oy;
  if (dx * dx + dz * dz + dy * dy > 81) return null;
  if (y <= Math.max(0, groundAt(x, z)) + 0.01 || t4 >= shelterAt(x, z, y)) return null;
  const shutter = 0.009 + 0.008 * t4 + Math.min(8, s.rain) * 0.0007;
  return { head: [x, y, z], tail: [x - s.wind[0] * shutter * 0.45, y + fall * shutter, z - s.wind[1] * shutter * 0.45] };
}

export function createRain(device, { shader, core, packed, seed = 1847, canvasFormat = "bgra8unorm", output }) {
  const BU = globalThis.GPUBufferUsage;
  const { traits, random } = rainTraits(seed);
  const coversAt = createShelter({ crowns: packed.rainCrowns ?? null, domes: packed.obstacles?.domes ?? [] });

  const traitBuf = device.createBuffer({ label: "joined-rain-traits", size: traits.byteLength, usage: BU.STORAGE | BU.COPY_DST });
  device.queue.writeBuffer(traitBuf, 0, traits);
  const grid = new Float32Array(RAIN_GRID * RAIN_GRID * SLOT_FLOATS);
  const keys = new Int32Array(RAIN_GRID * RAIN_GRID * 2).fill(NONE);
  const gridBuf = device.createBuffer({ label: "joined-rain-columns", size: grid.byteLength, usage: BU.STORAGE | BU.COPY_DST });
  const impacts = new Float32Array(RAIN_IMPACTS * 4).fill(-1e9); // born long ago
  const impactBuf = device.createBuffer({ label: "joined-rain-impacts", size: impacts.byteLength, usage: BU.STORAGE | BU.COPY_DST });
  device.queue.writeBuffer(impactBuf, 0, impacts);
  const u = new Float32Array(U_FLOATS);
  const uBuf = device.createBuffer({ label: "joined-rain", size: U_FLOATS * 4, usage: BU.UNIFORM | BU.COPY_DST });

  const module = device.createShaderModule({ label: "joined-rain", code: shader });
  const over = { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" };
  const pipeline = device.createRenderPipeline({
    label: "joined-rain",
    layout: "auto",
    vertex: { module, entryPoint: "vs_rain" },
    fragment: { module, entryPoint: "fs_rain", targets: [{ format: canvasFormat, blend: { color: over, alpha: { srcFactor: "zero", dstFactor: "one", operation: "add" } } }] },
    primitive: { topology: "triangle-strip" },
  });
  let group = null, groupKey = null;
  function bindGroup() {
    const { depthTex } = core.textures;
    if (depthTex === groupKey) return group;
    groupKey = depthTex;
    group = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: uBuf } },
        { binding: 1, resource: { buffer: traitBuf } },
        { binding: 2, resource: { buffer: gridBuf } },
        { binding: 3, resource: { buffer: impactBuf } },
        { binding: 5, resource: depthTex.createView() },
      ],
    });
    return group;
  }

  const state = { clock: 0, drift: [0, 0], credit: 0, next: 0, wind: [NaN, NaN], active: 0, on: false };
  const covers = [];
  const slotOf = (cx, cz) => ((cz & (RAIN_GRID - 1)) * RAIN_GRID + (cx & (RAIN_GRID - 1)));
  function fillColumn(cx, cz, wind) {
    const s = slotOf(cx, cz), at = s * SLOT_FLOATS;
    keys[s * 2] = cx; keys[s * 2 + 1] = cz;
    grid[at] = groundHeight(cx, cz);
    grid[at + 2] = 0; grid[at + 3] = 0;
    packColumn(coversAt(cx + 0.5, cz + 0.5, wind, covers), grid, at);
  }
  // CPU twins of the shader's lookups (for the splashes).
  function groundAt(x, z) {
    const cx = Math.floor(x), cz = Math.floor(z), fx = x - cx, fz = z - cz;
    const g00 = grid[slotOf(cx, cz) * SLOT_FLOATS], g10 = grid[slotOf(cx + 1, cz) * SLOT_FLOATS];
    const g01 = grid[slotOf(cx, cz + 1) * SLOT_FLOATS], g11 = grid[slotOf(cx + 1, cz + 1) * SLOT_FLOATS];
    return (g00 * (1 - fx) + g10 * fx) * (1 - fz) + (g01 * (1 - fx) + g11 * fx) * fz;
  }
  const shelterAt = (x, z, y) => columnTransmission(grid, slotOf(Math.floor(x), Math.floor(z)) * SLOT_FLOATS, y);

  // The columns the box can reach (and the corners past it), filled as the
  // eye walks into them; all of them again when the wind turns.
  function keepColumns(ox, oz, wind) {
    const wx = Math.round(wind[0]), wz = Math.round(wind[1]);
    if (wx !== state.wind[0] || wz !== state.wind[1]) { state.wind[0] = wx; state.wind[1] = wz; keys.fill(NONE); }
    let dirty = false;
    const x0 = Math.floor(ox - 9), x1 = Math.floor(ox + 9) + 1, z0 = Math.floor(oz - 9), z1 = Math.floor(oz + 9) + 1;
    for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
      const s = slotOf(cx, cz);
      if (keys[s * 2] === cx && keys[s * 2 + 1] === cz) continue;
      fillColumn(cx, cz, wind);
      dirty = true;
    }
    if (dirty) device.queue.writeBuffer(gridBuf, 0, grid);
  }

  const vp = new Float32Array(16);
  return {
    state,
    get active() { return state.on ? state.active : 0; },
    groundAt,
    shelterAt,
    keepColumns,
    // camera: the frame's camera; lighting: the core's (rain, wind);
    // atmosphere: the sea's record (ambient, light, beam: live's brightness).
    update({ dt, camera, lighting, atmosphere, size }) {
      const rain = lighting.rain ?? 0;
      const wind = lighting.wind ?? [0, 0];
      const elapsed = Math.max(0, Math.min(0.1, dt));
      state.clock += elapsed;
      state.drift[0] = wrap(state.drift[0] + wind[0] * elapsed * 0.45, 18);
      state.drift[1] = wrap(state.drift[1] + wind[1] * elapsed * 0.45, 18);
      state.on = rain > 0.02;
      if (!state.on) { state.credit = 0; return; }
      const [ox, oy, oz] = camera.eye;
      keepColumns(ox, oz, wind);
      // Splashes, as live spawns them.
      if (rain > 0.1) {
        state.credit += elapsed * Math.min(36, rain * 5);
        let wrote = false;
        while (state.credit >= 1) {
          state.credit--;
          const x = ox + (random() - 0.5) * 18, z = oz + (random() - 0.5) * 18;
          const y = groundHeight(x, z);
          if (y < 0 || random() > shelterAt(x, z, y + 0.05)) continue;
          const k = state.next++ % RAIN_IMPACTS;
          impacts[k * 4] = x; impacts[k * 4 + 1] = y; impacts[k * 4 + 2] = z; impacts[k * 4 + 3] = state.clock;
          random(); // live draws each splash's strength (unused by its drawing)
          wrote = true;
        }
        if (wrote) device.queue.writeBuffer(impactBuf, 0, impacts);
      }
      // Live's brightness: the sky's peak plus a fifth of the sun through cloud.
      const amb = atmosphere.ambient, sunRgb = atmosphere.light;
      const beam = atmosphere.ocean?.[3] ?? 1;
      const brightness = Math.max(amb[0], amb[1], amb[2]) + Math.max(sunRgb[0], sunRgb[1], sunRgb[2]) * beam * 0.2;
      const intensity = Math.min(0.44, 0.17 + rain * 0.03) * Math.min(1, Math.max(0.12, brightness));
      state.active = Math.floor(RAIN_DROPS * Math.min(1, rain / 5));
      rainViewProj(camera, size[0] / size[1], vp);
      u.set(vp, 0);
      u[16] = ox; u[17] = oy; u[18] = oz; u[19] = state.clock;
      u[20] = state.drift[0]; u[21] = state.drift[1]; u[22] = state.active; u[23] = intensity;
      u[24] = wind[0]; u[25] = wind[1]; u[26] = Math.min(8, rain) * 0.0007; u[27] = Math.min(1, Math.max(0.1, brightness));
      u[28] = output[0]; u[29] = output[1]; u[30] = size[0]; u[31] = size[1];
      // gl_PointSize's scale: 500 / tan(fov / 2), in the land's pixels.
      u[32] = CAMERA_NEAR; u[33] = RAIN_IMPACTS; u[34] = 500 / Math.tan((CAMERA_FOV_DEG * Math.PI) / 360); u[35] = 0;
      device.queue.writeBuffer(uBuf, 0, u);
    },
    // After the resolve, over the output.
    encode(encoder, targetView) {
      if (!state.on) return;
      const pass = encoder.beginRenderPass({ label: "joined-rain", colorAttachments: [{ view: targetView, loadOp: "load", storeOp: "store" }] });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup());
      pass.draw(4, state.active + RAIN_IMPACTS);
      pass.end();
    },
    dispose() { traitBuf.destroy(); gridBuf.destroy(); impactBuf.destroy(); uBuf.destroy(); },
  };
}
