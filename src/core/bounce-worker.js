// Builds the bounced light off the main thread (bounce.js buildBounce).
import { buildBounce } from "./bounce.js";

self.onmessage = (e) => {
  const result = buildBounce({ ...e.data, options: { ...(e.data.options ?? {}), progress: null } });
  const { keyData, staticData, keys, K, nx, nz, layers, top, ms } = result;
  self.postMessage({ keyData, staticData, keys, K, nx, nz, layers, top, ms }, [keyData.buffer, staticData.buffer]);
};
