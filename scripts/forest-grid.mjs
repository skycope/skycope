// Offline sensitivity test. Substitute the default chunk width in an isolated
// copy so explicit per-species overrides and real placement stay intact.
import {readFileSync, writeFileSync, unlinkSync} from "node:fs";
import {execFileSync} from "node:child_process";
const src = readFileSync("src/forest.js","utf8");
const bench = readFileSync("scripts/forest-cost.mjs","utf8");
if (!src.includes("const CHUNK = 20;")) throw Error("Check forest chunk default");
for (const width of [10,15,20,25,30,40]) {
  const name = "forest-trial-"+process.pid+"-"+width+".js";
  const file = "src/"+name;
  writeFileSync(file,src.replace("const CHUNK = 20;", "const CHUNK = "+width+";"),{flag:"wx"});
  try {
    const code=bench.replace("../src/forest.js","./src/"+name).replace("../src/terrain.js","./src/terrain.js");
    console.log(width,execFileSync(process.execPath,["--input-type=module","-", process.argv[2] || "1847"],{input:code,encoding:"utf8"}));
  } finally { unlinkSync(file); }
}
