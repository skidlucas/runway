import tailwindcss from "@tailwindcss/vite"
import { plugin as effectUi } from "effect/ui/html/HtmlServerVite"
import { defineConfig } from "vite"

export default defineConfig({
  build: { outDir: "dist/client" },
  optimizeDeps: {
    // Dev only. The pages are rendered by the worker, so the browser's first imports are what
    // vite discovers: each one waits for a new optimizer run that waits for those same requests to
    // end, and the page never loads once the cache exists. Without discovery, the browser's
    // dependencies must all be listed here; one left out is served as is, unbundled.
    include: [
      "effect",
      "effect/ui",
      "effect/ui/html",
      "effect/ui/kit",
      "effect/http",
      "effect/rpc",
      "effect/reactivity",
      "@tanstack/charts",
      "@tanstack/charts/adapter/renderer",
      "@tanstack/charts/crosshair",
      "@tanstack/charts/scales/band",
      "@tanstack/charts/scales/linear",
      "@tanstack/charts/svg",
      "@tanstack/charts/svg/renderer",
      "@tanstack/charts/tooltip",
      "fflate",
      "papaparse",
      "sql.js",
    ],
    noDiscovery: true,
    // Dev only: under Alchemy the import URLs carry per-dep `?v=` hashes the optimizer then
    // refuses with a permanent 504, though its cache is up to date.
    ignoreOutdatedRequests: true,
  },
  plugins: [tailwindcss(), effectUi({ entry: "/src/entry.server.ts", serverOutDir: "dist/server" })],
})
