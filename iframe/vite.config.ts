import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";

// The panel iframe runs in the EasyEDA Pro browser sandbox with NO Node globals.
// Vite externalizes `node:*` builtins by default; isomorphic-git / jsonjoy / memfs
// pull in `buffer`, `events`, `path` and reference the `Buffer` and `process`
// free-var. We alias those builtins to browser shims and inject the globals so the
// runtime never throws ReferenceError (the Buffer.allocUnsafe / process crashes that
// previously broke the panel).
export default defineConfig({
  plugins: [react(), viteSingleFile()],
  build: {
    target: "esnext",
    outDir: "../dist/iframe",
    emptyOutDir: true,
    assetsInlineLimit: 100000000,
  },
  resolve: {
    alias: {
      buffer: "buffer",
      "node:buffer": "buffer",
      "node:events": "events",
      "node:path": "path-browserify",
      "node:stream": "stream-browserify",
      "node:stream/web": "stream-browserify",
      "node:util": "util",
      // Our tiny local stubs for Node modules with no browser equivalent.
      "node:url": "/src/lib/url-stub.ts",
      "node:process": "/src/lib/process-stub.ts",
      "node:Buffer": "/src/lib/buffer-shim.ts",
    },
  },
  define: {
    // Ensure global identifiers exist for bundled deps that use `Buffer` / `process`
    // in a bare (free-var) way.
    "global.Buffer": "window.Buffer",
    "global.process": "window.process",
    "process.Buffer": "window.Buffer",
  },
  server: {
    port: 5174,
    strictPort: true,
  },
});
