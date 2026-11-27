/// <reference types="vitest/config" />
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  server: {
    // The Fastify admin API (ui/src) listens here by default (HYSHYS_UI_PORT).
    proxy: { "/api": "http://127.0.0.1:8788" },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      output: {
        // Only the Docs page uses the markdown renderer.
        manualChunks(id) {
          if (/node_modules\/(react-markdown|remark-|rehype-|mdast-|hast-|micromark|unified|unist-|vfile|devlop|decode-named|character-entities|property-information|space-separated|comma-separated|trim-lines|trough|bail|is-plain-obj|ccount|escape-string|markdown-table|longest-streak|zwitch|html-url|estree-util|style-to-|inline-style)/.test(id)) {
            return "markdown";
          }
        },
      },
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
  },
});
