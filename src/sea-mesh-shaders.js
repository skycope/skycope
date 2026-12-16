// Vite/browser shader bundle for src/sea-mesh.js.
// Node tests pass resolved WGSL strings directly to createSeaMesh() so
// src/sea-mesh.js stays bundler-free and runnable in plain Node.
import displace from "./shaders/sea-displace.wgsl";
import transport from "./shaders/sea-transport.wgsl";
import surface from "./shaders/sea-surface.wgsl";
import skyBg from "./shaders/sea-sky-bg.wgsl";

export const SEA_MESH_SHADERS = { displace, transport, surface, skyBg };
