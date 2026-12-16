import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import {
  octEncode, octDecode, pack2x16float, pack2x16snorm, pack4x8unorm, toF16, fromF16,
  FLAG_SWAY, FLAG_PLIANT, FLAG_MASS, FLAG_FOLIAGE,
} from "../src/core/pack.js";
import { evalSkySH, evaluateLighting } from "../src/core/lighting.js";
import { buildCameraMatrices, makeReverseZProjection, extractReverseZFrustumPlanes } from "../src/core/cameras.js";
import { REFERENCE_FOCAL, levelStart, fadeWidth, fadeWindow, createLodChunk, packChunk } from "../src/instance-lod.js";

// Plain-JS mirror of src/core/shaders/plant-motion.wgsl for wind-bound verification.
function smoothstep(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function fract(x) {
  return x - Math.floor(x);
}

function gustAtJS(px, pz, dirX, dirZ, gustTravel, breezeTime) {
  const along = px * dirX + pz * dirZ;
  const across = -px * dirZ + pz * dirX;
  const bendFront = 1.7 * Math.sin(across * 0.045 + breezeTime * 0.06);
  const front = Math.sin((along - gustTravel) * 0.16 + bendFront);
  const ripple = Math.sin((along - gustTravel * 1.15) * 0.41 + across * 0.12 - bendFront * 1.4);
  const g = Math.max(0, Math.min(1, 0.45 + front * 0.4 + ripple * 0.22));
  return g * g * 1.4;
}

function windOffsetJS(px, py, pz, anchorY, flags, m) {
  const h = Math.max(py - anchorY, 0);
  const bStr = m.breezeStrength;
  const bTime = m.breezeTime;
  const [dx, dz] = m.breezeDir;
  const gust = gustAtJS(px, pz, dx, dz, m.gustTravel, bTime);
  const sway = Math.sin(bTime * 0.8 + px * 0.11 + pz * 0.09);
  const bob = Math.sin(bTime * 2.3 + px * 0.9 + pz * 0.7 + h * 0.6);
  const amp = bStr * (0.25 + 0.75 * gust) * (1 + gust * 1.5);
  const leanCap = 0.12 + h * 0.02;
  const leanRaw = (sway * 0.7 + gust * 0.6) * h * h * 0.009 * amp;
  const lean = leanCap * Math.tanh(leanRaw / leanCap);
  const bobAmp = 0.1 * Math.tanh((bob * h * 0.02 * amp) / 0.1);
  let ox = dx * (lean + bobAmp);
  let oy = -0.25 * bobAmp;
  let oz = dz * (lean + bobAmp);

  if (flags & FLAG_PLIANT) {
    const blade = ((h * h) / (0.25 + h)) * (1 - smoothstep(1.2, 2.6, h));
    const lash = Math.sin(bTime * 2.7 + px * 1.3 + pz * 0.9) * (0.15 + 0.3 * gust);
    const slope = (blade * bStr * (0.12 + gust * 0.55 + lash)) / Math.max(h, 0.05);
    const rise = h / Math.sqrt(1 + slope * slope);
    ox += dx * (rise * slope);
    oz += dz * (rise * slope);
    oy += rise - h;
  }

  if (m.wakeFront[2] + m.wakeEcho[3] > 0) {
    const pdx = px - m.wakeSource[0];
    const pdz = pz + m.wakeSource[2];
    const pl = Math.hypot(pdx, pdz) + 1e-3;
    const fb = (pl - m.wakeFront[0]) / Math.max(m.wakeFront[1] * 2.5, 1e-4);
    let bow = Math.exp(-fb * fb) * Math.min(m.wakeFront[2] * 2, 1) * 0.045;
    const wb = (pl - m.wakeWave[0]) / Math.max(m.wakeWave[1] * 2, 1e-4);
    const back = (pl - m.wakeWave[0] + m.wakeWave[1] * 5) / Math.max(m.wakeWave[1] * 2.5, 1e-4);
    bow += (Math.exp(-wb * wb) - 0.35 * Math.exp(-back * back)) * m.wakeEcho[3] * 0.07;
    bow *= h / (0.5 + h);
    ox += (pdx / pl) * bow;
    oz += (pdz / pl) * bow;
    oy -= Math.abs(bow) * 0.25;
  }

  return [ox, oy, oz];
}

function windMarginJS(flags, flutter, unitRadius, hMax, effRadius, m) {
  if (!(flags & FLAG_SWAY)) return 0;
  const bStr = m.windOn ? m.breezeStrength : 0;
  const isActive = bStr > 0.001 ? 1 : 0;
  const leanMax = (0.12 + 0.02 * hMax + 0.1) * isActive;
  const pliantMax = flags & FLAG_PLIANT ? Math.min(hMax, 2.6) * isActive : 0;
  const flutterMax = flutter * (0.2 + bStr) * 2.0 * effRadius * (1 / Math.max(unitRadius, 0.1)) * isActive;
  const massMax = flags & FLAG_MASS ? effRadius * 0.4 : 0;
  const pushMax = (flags & FLAG_FOLIAGE) && hMax < 2.0 && m.catPush[3] > 0.001 ? 0.25 : 0;
  const wakeMax = m.wakeFront[2] + m.wakeEcho[3] > 0 ? 0.12 : 0;
  return leanMax + pliantMax + flutterMax + massMax + pushMax + wakeMax + 0.05;
}

test("octahedral normal & compact scalar packing round-trips accurately", () => {
  const dirs = [
    [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
    [0.57735, 0.57735, 0.57735], [-0.3, 0.8, -0.5196], [0.12, -0.98, 0.1587],
  ];
  for (const [x, y, z] of dirs) {
    const l = Math.hypot(x, y, z);
    const nx = x / l, ny = y / l, nz = z / l;
    const [dx, dy, dz] = octDecode(octEncode(nx, ny, nz));
    const err = Math.hypot(dx - nx, dy - ny, dz - nz);
    assert.ok(err < 2e-4, `oct error ${err} for (${nx},${ny},${nz})`);
  }
  assert.ok(Math.abs(fromF16(toF16(1.375)) - 1.375) < 1e-3);
  assert.equal(pack4x8unorm(1, 0, 0.5, 1), 0xff8000ff);
  const p2 = pack2x16float(0.5, 2.0);
  assert.equal(fromF16(p2 & 0xffff), 0.5);
  assert.equal(fromF16(p2 >>> 16), 2.0);
  const sn = pack2x16snorm(-1, 1);
  assert.equal((sn << 16) >> 16, -32767);
  assert.equal(sn >> 16, 32767);
});

test("Reverse-Z projection & Gribb-Hartmann frustum planes match exact clip bounds", () => {
  const proj = makeReverseZProjection(58, 1.6, 0.05, 230);
  const nearPt = new THREE.Vector4(0, 0, -0.05, 1).applyMatrix4(proj);
  const farPt = new THREE.Vector4(0, 0, -230, 1).applyMatrix4(proj);
  const midPt = new THREE.Vector4(0, 0, -10, 1).applyMatrix4(proj);
  assert.ok(Math.abs(nearPt.z / nearPt.w - 1) < 1e-5, "near plane maps to z=1");
  assert.ok(Math.abs(farPt.z / farPt.w - 0) < 1e-5, "far plane maps to z=0");
  assert.ok(midPt.z / midPt.w > 0 && midPt.z / midPt.w < 1, "mid depth strictly inside (0,1)");

  const cam = { eye: [73, 12, 49], azimuth: 0.9 - Math.PI / 4, pitch: -0.05, cat: [73, 10, 49] };
  const mats = buildCameraMatrices(cam, 1762, 1101);
  const planes = mats.frustumPlanes;
  const inside = (p) => planes.every((pl) => pl[0] * p[0] + pl[1] * p[1] + pl[2] * p[2] + pl[3] >= 0);

  // Point 10 m ahead along camera forward in coast space must be strictly inside.
  const fwd = [Math.sin(0.9) * Math.cos(-0.05), Math.sin(-0.05), Math.cos(0.9) * Math.cos(-0.05)];
  const ahead = [cam.eye[0] + fwd[0] * 10, cam.eye[1] + fwd[1] * 10, cam.eye[2] + fwd[2] * 10];
  const behind = [cam.eye[0] - fwd[0] * 10, cam.eye[1] - fwd[1] * 10, cam.eye[2] - fwd[2] * 10];
  const beyondFar = [cam.eye[0] + fwd[0] * 250, cam.eye[1] + fwd[1] * 250, cam.eye[2] + fwd[2] * 250];

  assert.equal(inside(ahead), true, "point ahead inside frustum");
  assert.equal(inside(behind), false, "point behind outside frustum");
  assert.equal(inside(beyondFar), false, "point beyond far outside frustum");
  // Verify extracted planes match direct helper (within f32 precision).
  const direct = extractReverseZFrustumPlanes(mats.viewProjUnjittered);
  for (let i = 0; i < 6; i++) {
    for (let c = 0; c < 4; c++) {
      assert.ok(Math.abs(direct[i][c] - planes[i][c]) < 1e-4, `plane ${i}[${c}] diff`);
    }
  }
});

test("evalSkySH matches Three.js SphericalHarmonics3.getIrradianceAt across directions", () => {
  const clear = evaluateLighting({ minutes: 750, weatherName: "clear" });
  const storm = evaluateLighting({ minutes: 750, weatherName: "storm" });
  assert.ok(clear.sunColor[0] > storm.sunColor[0], "clear noon has stronger direct sun than storm");
  assert.ok(storm.breezeStrength >= 1.49, "storm wind reaches full 1.5 breezeStrength");

  const sh = new THREE.SphericalHarmonics3();
  for (let i = 0; i < 9; i++) sh.coefficients[i].set(...clear.skySH[i]);
  const out = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i < 32; i++) {
    const phi = i * 2.39996;
    const y = -0.9 + (i / 31) * 1.8;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    n.set(Math.cos(phi) * r, y, Math.sin(phi) * r).normalize();
    sh.getIrradianceAt(n, out);
    const ours = evalSkySH([n.x, n.y, n.z], clear.skySH);
    for (let c = 0; c < 3; c++) {
      const ref = Math.max(0, out.getComponent(c));
      assert.ok(Math.abs(ours[c] - ref) < 2e-4, `SH mismatch dir ${i} ch ${c}: ${ours[c]} vs ${ref}`);
    }
  }
});

test("storm-safe wind margin strictly encloses gale sway, pliant bend, flutter, push, and wake bow", () => {
  const stormMotion = {
    breezeStrength: 1.5,
    breezeTime: 0,
    gustTravel: 0,
    windOn: 1,
    breezeDir: [Math.cos(0.4), Math.sin(0.4)],
    catPush: [10, 10, 0.4, 1.0],
    wakeSource: [10, 0, -10, 0.5],
    wakeFront: [3.0, 0.6, 1.0, 0.5],
    wakeWave: [3.0, 0.6, 2.0, 1.0],
    wakeEcho: [3.0, 0.6, 1.0, 1.0],
  };

  const configs = [
    { name: "tall tree shoot", flags: FLAG_SWAY | FLAG_FOLIAGE, flutter: 0.05, unitR: 1.0, hBase: 18, scale: 0.8 },
    { name: "pliant reed", flags: FLAG_SWAY | FLAG_PLIANT | FLAG_FOLIAGE, flutter: 0.06, unitR: 0.8, hBase: 0, scale: 1.5 },
    { name: "shrub mass", flags: FLAG_SWAY | FLAG_MASS | FLAG_FOLIAGE, flutter: 0.023, unitR: 1.0, hBase: 0, scale: 1.2 },
    { name: "blade", flags: FLAG_SWAY | FLAG_PLIANT | FLAG_FOLIAGE, flutter: 0.08, unitR: 0.9, hBase: 0, scale: 0.9 },
  ];

  for (const cfg of configs) {
    const effR = cfg.unitR * cfg.scale;
    const hMax = cfg.hBase + effR;
    const margin = windMarginJS(cfg.flags, cfg.flutter, cfg.unitR, hMax, effR, stormMotion);
    for (let t = 0; t < 30; t++) {
      stormMotion.breezeTime = t * 0.73;
      stormMotion.gustTravel = t * 4.5;
      const px = 10 + (t % 5) * 0.7;
      const py = cfg.hBase + effR;
      const pz = 10 + Math.floor(t / 5) * 0.7;
      const [ox, oy, oz] = windOffsetJS(px, py, pz, 0, cfg.flags, stormMotion);
      const flutterDisp = cfg.flutter * (0.2 + stormMotion.breezeStrength) * 2.0 * cfg.scale;
      const pushDisp = (cfg.flags & FLAG_FOLIAGE) && py < 0.65 ? 0.24 : 0;
      const totalDisp = Math.hypot(ox, oy, oz) + flutterDisp + pushDisp;
      assert.ok(
        totalDisp < margin,
        `${cfg.name} at t=${t}: displacement ${totalDisp.toFixed(3)} m exceeded storm margin ${margin.toFixed(3)} m`,
      );
    }
  }
});

test("GPU LOD and cross-fade window formula matches src/instance-lod.js bit-for-bit", () => {
  const levels = [
    { px: Infinity, grow: 1 },
    { px: 117, grow: 1.12 },
    { px: 58.6, grow: 1.2 },
    { px: 16, grow: 1.9 },
    { px: 1.5, grow: 1 }, // terminator level (kept=0)
  ];
  const lodScale = 1.04;
  const size = 0.45;
  const r = 0.45;

  for (const d of [0.5, 2, 6, 7.2, 8.5, 14, 15.5, 35, 55, 120, 500, 620]) {
    const positions = new Float32Array([d, 0, 0]);
    const matrix = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, d, 0, 0, 1]);
    const chunk = createLodChunk({
      positions,
      radii: new Float32Array([r]),
      sizes: new Float32Array([size]),
      kept: new Uint8Array([0b01111]),
      fields: [{ name: "matrix", size: 16, data: matrix }],
      levels,
    });
    chunk.outputs = levels.map(() => ({ matrix: new Float32Array(16), fade: new Float32Array(4) }));
    packChunk(chunk, [0, 0, 0], lodScale);

    const dEdge = d - r;
    for (let l = 0; l < 4; l++) {
      const start = l === 0 ? 0 : (2 * size * REFERENCE_FOCAL * lodScale) / levels[l].px;
      const inW = l > 0 ? Math.max(1, start * 0.125) : 0;
      const nextStart = (2 * size * REFERENCE_FOCAL * lodScale) / levels[l + 1].px;
      const outW = Math.max(1, nextStart * 0.125);
      const gpuIn = l === 0 ? 1 : Math.max(0, Math.min(1, (dEdge - (start - inW)) / Math.max(inW, 1e-3)));
      const gpuOut = Math.max(0, Math.min(1, (dEdge - (nextStart - outW)) / Math.max(outW, 1e-3)));
      const gpuActive = gpuIn > gpuOut;

      let refIn = 0, refOut = 0, refActive = false;
      if (chunk.counts[l] > 0) {
        [refIn, refOut] = fadeWindow(chunk.outputs[l].fade.subarray(0, 4), d);
        refActive = refIn > refOut;
      }
      assert.equal(gpuActive, refActive, `active mismatch at d=${d}, level=${l}`);
      if (gpuActive) {
        assert.ok(Math.abs(gpuIn - refIn) < 1e-5, `lodIn mismatch at d=${d}, l=${l}: ${gpuIn} vs ${refIn}`);
        assert.ok(Math.abs(gpuOut - refOut) < 1e-5, `lodOut mismatch at d=${d}, l=${l}: ${gpuOut} vs ${refOut}`);
      }
    }
  }
});
