/// <reference types="vitest/config" />
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const outDir = fileURLToPath(new URL("../vscode-extension/media/editor", import.meta.url));

/** Builds a single index.js + index.css (+ the codicon font) that the extension's webview loads. */
export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Relative asset URLs: the webview serves media/editor from a vscode-resource origin, not "/".
  base: "./",
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  build: {
    outDir,
    emptyOutDir: true,
    target: "es2022",
    cssCodeSplit: false,
    modulePreload: false,
    sourcemap: false,
    rollupOptions: {
      input: fileURLToPath(new URL("./src/main.tsx", import.meta.url)),
      output: {
        entryFileNames: "index.js",
        assetFileNames: (asset) => (asset.names.some((n) => n.endsWith(".css")) ? "index.css" : "[name][extname]"),
        inlineDynamicImports: true,
      },
    },
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    // The extension host's controller is tested here too, on a stand-in for the VS Code API.
    alias: { vscode: fileURLToPath(new URL("./src/host/vscodeStub.ts", import.meta.url)) },
  },
});
