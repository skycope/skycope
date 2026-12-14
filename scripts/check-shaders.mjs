// vgpu check accepts one entry. Passing a list silently checks only the first.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const cli = fileURLToPath(new URL("../node_modules/vgpu/bin/vgpu.js", import.meta.url));
for (const name of ["sky-table", "clouds", "sky", "water", "waves", "foam", "wave-grid"]) {
  const path = resolve("src/shaders", name + ".wgsl");
  const run = spawnSync(process.execPath, [cli, "check", "--require-validation", path],
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (run.error) throw run.error;
  let report;
  try {
    report = JSON.parse(run.stdout);
  } catch {
    console.error(run.stderr, run.stdout.slice(0, 1000));
    throw new Error("Missing shader report for " + name);
  }
  if (run.status !== 0 || resolve(report.entry) !== path || !report.validation?.attempted || !report.validation.ok) {
    console.error(run.stderr, report.diagnostics, report.validation);
    throw new Error("Failed shader validation for " + name);
  }
  console.log("Validated " + name);
}
