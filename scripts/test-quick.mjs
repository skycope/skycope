// The quick suite: every test file except the slow ones below, for each
// change. The full suite (`npm run test:data`, with BOAT_SWEEP=1 before a
// deploy) runs them all. A new file is quick until it is listed here; keep
// the whole run well under 30 s.
//   npm run test:quick
import { spawnSync } from "node:child_process";
import { globSync } from "node:fs";

// (Every file in tests/audio renders sound, and is slow too.)
// Walks and builds over whole islands (1 s or more a file).
const SLOW = [
  "animals-solid", "boat", "boat-film", "boat-waterline", "cat", "cat-rocks", "coastal", "interaction", "inventory", "joined-gpu", "launch-contact",
  "loading-screen", "movement", "paw-contact", "qa-parts", "solid", "sweep", "vegetation", "water-marks", "waking", "wildlife", "wisp",
];
const all = globSync("tests/**/*.test.js").sort();
const names = new Set(all.map((f) => f.split("/").pop().replace(".test.js", "")));
const gone = SLOW.filter((n) => !names.has(n));
if (gone.length) { console.error(`scripts/test-quick.mjs lists missing test files: ${gone.join(", ")}`); process.exit(1); }
const files = all.filter((f) => !SLOW.includes(f.split("/").pop().replace(".test.js", "")) && !f.includes("/audio/"));
console.log(`${files.length} of ${all.length} test files`);
process.exit(spawnSync(process.execPath, ["--test", "--test-concurrency=2", ...files], { stdio: "inherit" }).status ?? 1);
