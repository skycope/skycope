// The census's pop-in rule on its own (tests/qa-census.js popIn): every
// instance set's levels, what each drops and how big the dropped are on
// screen, and the findings.
//   node scripts/lod-popin.mjs [seed] [--rows]
import { buildWorld } from "../tests/qa-world.js";
import { popIn } from "../tests/qa-census.js";
const seed = Number(process.argv.find((a, i) => i > 1 && !a.startsWith("--")) ?? 1847);
const { rows, findings } = popIn(buildWorld(seed));
if (process.argv.includes("--rows")) console.table(rows);
for (const f of findings) console.log(`severity ${f.severity}  ${f.message}`);
if (!findings.length) console.log("no pop-in findings");
