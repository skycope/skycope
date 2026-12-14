// Static server for interleaved A/B builds on one origin and port:
//   node scripts/hw/serve.mjs 5343 dist a=/path/to/build-a b=/path/to/build-b
// "/" serves the first directory; "/a/" and "/b/" serve the named builds
// (each built with `vite build --base /a/ --outDir ...`). `no-store`, so a
// tab never mixes two builds through the HTTP cache.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, resolve } from "node:path";

const [port, root, ...named] = process.argv.slice(2);
const mounts = named.map((s) => s.split("=")).map(([name, dir]) => ["/" + name + "/", resolve(dir)]);
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".ico": "image/x-icon", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".bin": "application/octet-stream" };
createServer(async (req, res) => {
  let path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  let dir = resolve(root);
  for (const [prefix, target] of mounts) if (path.startsWith(prefix)) { dir = target; path = path.slice(prefix.length - 1); }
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
}).listen(Number(port), "127.0.0.1", () => console.log(`serving ${root} + ${mounts.map((m) => m[0]).join(" ")} on ${port}`));
