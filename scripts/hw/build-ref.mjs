// Production build of a git ref (or the working tree: WORK) under a base
// path, for scripts/hw/serve.mjs:
//   node scripts/hw/build-ref.mjs <ref|WORK> <name> <outRoot>
// writes <outRoot>/<name> built with --base /<name>/.
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, symlinkSync, existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const [ref, name, outRoot] = process.argv.slice(2);
const out = resolve(outRoot, name);
let src = ROOT;
if (ref !== "WORK") {
  src = resolve(outRoot, "src-" + name);
  rmSync(src, { recursive: true, force: true });
  mkdirSync(src, { recursive: true });
  execFileSync("sh", ["-c", `git archive ${ref} | tar -x -C "${src}"`], { cwd: ROOT });
  if (!existsSync(join(src, "node_modules"))) symlinkSync(join(ROOT, "node_modules"), join(src, "node_modules"));
  // Optional 4th argument: a commit range whose src/tests diff is applied
  // on top (an experiment branch cut from an older base), e.g. A..B.
  const range = process.argv[5];
  if (range) execFileSync("sh", ["-c", `git diff ${range} -- src tests | patch -p1 -d "${src}"`], { cwd: ROOT, stdio: "inherit" });
}
rmSync(out, { recursive: true, force: true });
execFileSync(process.execPath, [join(ROOT, "node_modules/vite/bin/vite.js"), "build", "--base", `/${name}/`, "--outDir", out, "--logLevel", "error", ...(process.env.HW_NOMINIFY ? ["--minify", "false"] : [])], { cwd: src, stdio: "inherit" });
console.log(`built ${ref} -> ${out}`);
