// A small software rasteriser for plant forms, in Node (no GPU): z-buffered
// triangles, vertex colour times instance tint, one sun and a sky fill,
// double-sided, perspective-correct, optional alpha-tested texture (the
// shrubs' cutout). Used by scripts/flora-sheet.mjs (the contact sheets) and
// scripts/flora-gate.mjs (silhouette coverage). Writes PNG through pngjs.
import * as THREE from "three";
import fs from "node:fs";
import { PNG } from "pngjs";

export class Image {
  constructor(w, h, bg = [0.55, 0.6, 0.64]) {
    this.w = w;
    this.h = h;
    this.rgb = new Float32Array(w * h * 3);
    for (let i = 0; i < w * h; i++) this.rgb.set(bg, i * 3);
  }
  set(x, y, c) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    this.rgb.set(c, (y * this.w + x) * 3);
  }
  blit(src, ox, oy, scale = 1) {
    for (let y = 0; y < src.h * scale; y++)
      for (let x = 0; x < src.w * scale; x++) {
        const k = (Math.floor(y / scale) * src.w + Math.floor(x / scale)) * 3;
        this.set(ox + x, oy + y, [src.rgb[k], src.rgb[k + 1], src.rgb[k + 2]]);
      }
  }
  rect(x0, y0, w, h, c) {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) this.set(x, y, c);
  }
  writePNG(file) {
    const png = new PNG({ width: this.w, height: this.h });
    for (let i = 0; i < this.w * this.h; i++) {
      for (let k = 0; k < 3; k++) png.data[i * 4 + k] = Math.max(0, Math.min(255, Math.round(this.rgb[i * 3 + k] * 255)));
      png.data[i * 4 + 3] = 255;
    }
    fs.writeFileSync(file, PNG.sync.write(png));
  }
}

// 3×5 glyphs, rows top to bottom.
const GLYPHS = {
  A: "010101111101101", B: "110101110101110", C: "011100100100011", D: "110101101101110", E: "111100110100111",
  F: "111100110100100", G: "011100101101011", H: "101101111101101", I: "111010010010111", J: "001001001101010",
  K: "101101110101101", L: "100100100100111", M: "101111111101101", N: "110101101101101", O: "010101101101010",
  P: "110101110100100", Q: "010101101110011", R: "110101110101101", S: "011100010001110", T: "111010010010010",
  U: "101101101101111", V: "101101101101010", W: "101101111111101", X: "101101010101101", Y: "101101010010010",
  Z: "111001010100111", 0: "111101101101111", 1: "010110010010111", 2: "110001010100111", 3: "110001010001110",
  4: "101101111001001", 5: "111100110001110", 6: "011100111101111", 7: "111001010010010", 8: "111101111101111",
  9: "111101111001110", " ": "000000000000000", ".": "000000000000010", ",": "000000000010100", ":": "000010000010000",
  "-": "000000111000000", "/": "001001010100100", "#": "101111101111101", "(": "010100100100010", ")": "010001001001010",
  "%": "101001010100101", "=": "000111000111000", "+": "000010111010000", ">": "100010001010100", "<": "001010100010001",
  _: "000000000000111", "?": "110001010000010", "*": "000101010101000",
};
export function text(img, x, y, s, colour = [1, 1, 1], scale = 2) {
  let cx = x;
  for (const ch of String(s).toUpperCase()) {
    const g = GLYPHS[ch] ?? GLYPHS["?"];
    for (let r = 0; r < 5; r++)
      for (let c = 0; c < 3; c++)
        if (g[r * 3 + c] === "1") img.rect(cx + c * scale, y + r * scale, scale, scale, colour);
    cx += 4 * scale;
  }
  return cx;
}

const SUN = new THREE.Vector3(-0.45, 0.8, 0.4).normalize();
const toSRGB = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

// items: [{ geometry, matrix, tint: [r, g, b] (linear), map (DataTexture), alphaTest }]
// camera: a THREE camera (its matrices are updated here).
// Returns an Image of w × h (rendered at `ss`× and box-filtered), and the
// coverage mask (share of samples drawn per pixel) for the gate.
export function render(items, camera, w, h, { ss = 2, bg = [0.55, 0.6, 0.64], exposure = 2.2, ground = null } = {}) {
  const W = w * ss, H = h * ss;
  const colour = new Float32Array(W * H * 3);
  const depth = new Float32Array(W * H).fill(Infinity);
  for (let i = 0; i < W * H; i++) colour.set(bg, i * 3);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix?.();
  const viewProj = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const eye = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
  const ortho = camera.isOrthographicCamera;
  const forward = new THREE.Vector3(0, 0, -1).transformDirection(camera.matrixWorld);
  const v = new THREE.Vector4(), p = new THREE.Vector3(), n = new THREE.Vector3(), nm = new THREE.Matrix3();
  for (const item of items) {
    const g = item.geometry;
    if (!g.attributes.normal) g.computeVertexNormals();
    const pos = g.attributes.position, nor = g.attributes.normal, col = g.attributes.color, uv = g.attributes.uv;
    const count = pos.count;
    const sx = new Float32Array(count), sy = new Float32Array(count), sw = new Float32Array(count), sz = new Float32Array(count);
    const wp = new Float32Array(count * 3), wn = new Float32Array(count * 3);
    nm.getNormalMatrix(item.matrix);
    for (let i = 0; i < count; i++) {
      p.fromBufferAttribute(pos, i).applyMatrix4(item.matrix);
      wp.set([p.x, p.y, p.z], i * 3);
      n.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize();
      wn.set([n.x, n.y, n.z], i * 3);
      v.set(p.x, p.y, p.z, 1).applyMatrix4(viewProj);
      sw[i] = v.w;
      sx[i] = (v.x / v.w * 0.5 + 0.5) * W;
      sy[i] = (1 - (v.y / v.w * 0.5 + 0.5)) * H;
      sz[i] = v.z / v.w;
    }
    const tint = item.tint ?? [1, 1, 1];
    const tex = item.map?.image;
    const index = g.index ? g.index.array : Array.from({ length: count }, (_, i) => i);
    for (let t = 0; t + 2 < index.length; t += 3) {
      const a = index[t], b = index[t + 1], c = index[t + 2];
      if (sw[a] <= 0.001 || sw[b] <= 0.001 || sw[c] <= 0.001) continue;
      const area = (sx[b] - sx[a]) * (sy[c] - sy[a]) - (sx[c] - sx[a]) * (sy[b] - sy[a]);
      if (Math.abs(area) < 1e-9) continue;
      const x0 = Math.max(0, Math.floor(Math.min(sx[a], sx[b], sx[c]))), x1 = Math.min(W - 1, Math.ceil(Math.max(sx[a], sx[b], sx[c])));
      const y0 = Math.max(0, Math.floor(Math.min(sy[a], sy[b], sy[c]))), y1 = Math.min(H - 1, Math.ceil(Math.max(sy[a], sy[b], sy[c])));
      if (x0 > x1 || y0 > y1) continue;
      const iwa = 1 / sw[a], iwb = 1 / sw[b], iwc = 1 / sw[c];
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const px = x + 0.5, py = y + 0.5;
          let l0 = ((sx[b] - px) * (sy[c] - py) - (sx[c] - px) * (sy[b] - py)) / area;
          let l1 = ((sx[c] - px) * (sy[a] - py) - (sx[a] - px) * (sy[c] - py)) / area;
          let l2 = 1 - l0 - l1;
          if (l0 < 0 || l1 < 0 || l2 < 0) continue;
          const z = l0 * sz[a] + l1 * sz[b] + l2 * sz[c];
          const k = y * W + x;
          if (z >= depth[k]) continue;
          // Perspective-correct weights.
          let q0 = l0 * iwa, q1 = l1 * iwb, q2 = l2 * iwc;
          const s = q0 + q1 + q2;
          q0 /= s; q1 /= s; q2 /= s;
          if (tex && uv) {
            const u = q0 * uv.getX(a) + q1 * uv.getX(b) + q2 * uv.getX(c);
            const vv = q0 * uv.getY(a) + q1 * uv.getY(b) + q2 * uv.getY(c);
            const tx = Math.min(tex.width - 1, Math.max(0, Math.floor(u * tex.width)));
            const ty = Math.min(tex.height - 1, Math.max(0, Math.floor(vv * tex.height)));
            const o = (ty * tex.width + tx) * 4;
            if (tex.data[o + 3] / 255 < (item.alphaTest ?? 0.5)) continue;
          }
          depth[k] = z;
          let nx = q0 * wn[a * 3] + q1 * wn[b * 3] + q2 * wn[c * 3];
          let ny = q0 * wn[a * 3 + 1] + q1 * wn[b * 3 + 1] + q2 * wn[c * 3 + 1];
          let nz = q0 * wn[a * 3 + 2] + q1 * wn[b * 3 + 2] + q2 * wn[c * 3 + 2];
          const nl = Math.hypot(nx, ny, nz) || 1;
          nx /= nl; ny /= nl; nz /= nl;
          // Face the viewer (double-sided).
          const wx = q0 * wp[a * 3] + q1 * wp[b * 3] + q2 * wp[c * 3];
          const wy = q0 * wp[a * 3 + 1] + q1 * wp[b * 3 + 1] + q2 * wp[c * 3 + 1];
          const wz = q0 * wp[a * 3 + 2] + q1 * wp[b * 3 + 2] + q2 * wp[c * 3 + 2];
          const vx = ortho ? -forward.x : eye.x - wx, vy = ortho ? -forward.y : eye.y - wy, vz = ortho ? -forward.z : eye.z - wz;
          if (nx * vx + ny * vy + nz * vz < 0) { nx = -nx; ny = -ny; nz = -nz; }
          const lambert = Math.max(0, nx * SUN.x + ny * SUN.y + nz * SUN.z);
          const sky = 0.5 + 0.5 * ny;
          const light = 0.85 * lambert + 0.35 * sky;
          let r = tint[0], gg = tint[1], bb = tint[2];
          if (col) {
            r *= q0 * col.getX(a) + q1 * col.getX(b) + q2 * col.getX(c);
            gg *= q0 * col.getY(a) + q1 * col.getY(b) + q2 * col.getY(c);
            bb *= q0 * col.getZ(a) + q1 * col.getZ(b) + q2 * col.getZ(c);
          }
          if (tex && uv) {
            const u = q0 * uv.getX(a) + q1 * uv.getX(b) + q2 * uv.getX(c);
            const vv = q0 * uv.getY(a) + q1 * uv.getY(b) + q2 * uv.getY(c);
            const o = (Math.min(tex.height - 1, Math.floor(vv * tex.height)) * tex.width + Math.min(tex.width - 1, Math.floor(u * tex.width))) * 4;
            r *= tex.data[o] / 230; gg *= tex.data[o + 1] / 230; bb *= tex.data[o + 2] / 230;
          }
          colour[k * 3] = toSRGB(Math.min(1, r * light * exposure));
          colour[k * 3 + 1] = toSRGB(Math.min(1, gg * light * exposure));
          colour[k * 3 + 2] = toSRGB(Math.min(1, bb * light * exposure));
        }
    }
  }
  const img = new Image(w, h, bg);
  const cover = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0, c = 0;
      for (let j = 0; j < ss; j++)
        for (let i = 0; i < ss; i++) {
          const k = (y * ss + j) * W + x * ss + i;
          r += colour[k * 3]; g += colour[k * 3 + 1]; b += colour[k * 3 + 2];
          if (depth[k] < Infinity) c++;
        }
      const s = ss * ss;
      img.rgb.set([r / s, g / s, b / s], (y * w + x) * 3);
      cover[y * w + x] = c / s;
    }
  img.cover = cover;
  return img;
}

// The bounding sphere of a set of items in world space.
export function bounds(items) {
  const box = new THREE.Box3();
  const p = new THREE.Vector3();
  for (const { geometry, matrix } of items) {
    const pos = geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) box.expandByPoint(p.fromBufferAttribute(pos, i).applyMatrix4(matrix));
  }
  return box;
}

// A camera framing `box` from direction `dir` (from the target to the eye).
export function frame(box, dir, { fov = 30, aspect = 1, fill = 0.9 } = {}) {
  const centre = box.getCenter(new THREE.Vector3());
  const radius = box.getSize(new THREE.Vector3()).length() / 2 || 1;
  const distance = radius / Math.sin((fov * Math.PI) / 360) / fill;
  const camera = new THREE.PerspectiveCamera(fov, aspect, distance * 0.01, distance * 10);
  const d = dir.clone().normalize();
  camera.position.copy(centre).addScaledVector(d, distance);
  if (Math.abs(d.y) > 0.99) camera.up.set(0, 0, -1);
  camera.lookAt(centre);
  return camera;
}
