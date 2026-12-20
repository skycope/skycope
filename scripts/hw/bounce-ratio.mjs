// on/off brightness ratio as a picture: grey = same, blue = darker, orange = brighter.
//   node scripts/hw/bounce-ratio.mjs <off.png> <on.png> <out.png>
import { readFileSync, writeFileSync } from "node:fs";
import { PNG } from "pngjs";
const [a, b, out] = process.argv.slice(2);
const A = PNG.sync.read(readFileSync(a)), B = PNG.sync.read(readFileSync(b));
const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const o = new PNG({ width: A.width, height: A.height });
for (let i = 0; i < A.data.length; i += 4) {
  const la = 0.2126 * lin(A.data[i]) + 0.7152 * lin(A.data[i + 1]) + 0.0722 * lin(A.data[i + 2]) + 1e-4;
  const lb = 0.2126 * lin(B.data[i]) + 0.7152 * lin(B.data[i + 1]) + 0.0722 * lin(B.data[i + 2]) + 1e-4;
  const r = Math.log2(lb / la); // -1..1 -> blue..orange
  const t = Math.max(-1, Math.min(1, r));
  o.data[i] = 128 + 127 * Math.max(t, 0) - 100 * Math.max(-t, 0);
  o.data[i + 1] = 128 + 60 * Math.max(t, 0) - 60 * Math.max(-t, 0);
  o.data[i + 2] = 128 - 100 * Math.max(t, 0) + 127 * Math.max(-t, 0);
  o.data[i + 3] = 255;
}
writeFileSync(out, PNG.sync.write(o));
