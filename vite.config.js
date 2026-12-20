import { wgslVitePlugin } from "@vgpu/wgsl/loader-vite";
import { resolveShader } from "@vgpu/wgsl/runtime";
import { defineConfig } from "vite";

// `import x from "./a.wgsl?unminified"`: the resolved WGSL with its names
// intact, for code that rewrites shader text at load time (the joined frame's
// sea adapter, src/joined/sea-adapter.js). Nothing in the game imports this.
function wgslUnminified() {
  const SUFFIX = "?unminified";
  return {
    name: "skycope-wgsl-unminified",
    async load(id) {
      if (!id.endsWith(SUFFIX)) return null;
      const entry = id.slice(0, -SUFFIX.length);
      const resolved = await resolveShader({ entry, validate: "off", onDependency: (p) => this.addWatchFile(p) });
      return `export default ${JSON.stringify(resolved.wgsl)};`;
    },
  };
}

export default defineConfig({
  plugins: [wgslUnminified(), wgslVitePlugin({ minify: true })],
  build: {
    target: "es2022",
    // The lab pages are built only on request, never into the live site.
    ...(process.env.BUILD_CORE ? { rollupOptions: { input: { main: "index.html", core: "core.html", sea: "sea.html", joined: "joined.html" } } } : {}),
  },
});
