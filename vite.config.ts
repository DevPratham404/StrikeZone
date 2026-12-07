import { defineConfig } from "vite";

export default defineConfig({
  // Rapier ships its own ESM entry with a direct `.wasm` import. Pre-bundling it
  // breaks the WASM/JS bridge in dev, so let Vite serve the package natively.
  optimizeDeps: {
    exclude: ["@dimforge/rapier3d"],
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      "/ws": {
        target: "ws://127.0.0.1:8080",
        ws: true,
      },
      "/rooms": {
        target: "http://127.0.0.1:8080",
      },
    },
  },
  preview: {
    proxy: {
      "/ws": {
        target: "ws://127.0.0.1:8080",
        ws: true,
      },
      "/rooms": {
        target: "http://127.0.0.1:8080",
      },
    },
  },
  build: {
    target: "es2022",
    sourcemap: true,
    // Three.js + Rapier's JS bridge land in one vendor chunk (~850 kB raw /
    // ~190 kB gzip). WASM is emitted separately. Raise the warning threshold
    // until manual vendor chunking is worth the added config.
    chunkSizeWarningLimit: 1000,
  },
});
