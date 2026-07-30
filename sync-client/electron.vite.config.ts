import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import react from "@vitejs/plugin-react";

// Main/preload are built as CJS (.cjs) regardless of the project's "type": "module" — Electron's
// built-in `electron` module doesn't reliably expose named exports (BrowserWindow, Tray, ...) when
// loaded as ESM under Electron's bundled Node, so CJS avoids that interop problem entirely.
const cjsOutput = {
  rollupOptions: {
    output: {
      format: "cjs" as const,
      entryFileNames: "[name].cjs",
    },
  },
};

export default defineConfig({
  main: {
    build: cjsOutput,
    plugins: [externalizeDepsPlugin()],
  },
  preload: {
    build: cjsOutput,
    plugins: [externalizeDepsPlugin()],
  },
  renderer: {
    root: "src/renderer",
    plugins: [react()],
  },
});
