// Static server for interleaved A/B builds on one origin and port:
//   node scripts/hw/serve.mjs 5343 dist <buildsRoot>
// "/" serves the first directory; "/<name>/" serves <buildsRoot>/<name>
// (built by scripts/hw/build-ref.mjs with --base /<name>/), looked up per
// request so builds can be added while it runs. `no-store`, so a tab never
// mixes two builds through the HTTP cache.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, extname, resolve } from "node:path";

const [port, root, builds] = process.argv.slice(2);
// Exits with its parent, and after HW_SERVE_MS (2 h) regardless.
const parent = process.ppid;
setInterval(() => { if (process.ppid !== parent || process.ppid === 1) process.exit(0); }, 2000).unref();
setTimeout(() => process.exit(0), Number(process.env.HW_SERVE_MS ?? 7200000)).unref();
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".ico": "image/x-icon", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".bin": "application/octet-stream" };
createServer(async (req, res) => {
  let path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  let dir = resolve(root);
  const first = path.split("/")[1];
  if (builds && first && !first.includes(".") && existsSync(join(resolve(builds), first, "index.html"))) {
    dir = join(resolve(builds), first);
    path = path.slice(first.length + 1) || "/";
  }
  if (path.endsWith("/")) path += "index.html";
  const file = join(dir, path);
  if (!file.startsWith(dir)) { res.writeHead(403).end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" });
    res.end(body);
  } catch {
    res.writeHead(404).end("not found");
  }
}).listen(Number(port), "127.0.0.1", () => console.log(`serving ${root} and builds in ${builds} on ${port}`));
