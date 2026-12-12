import tailwindcss from "@tailwindcss/vite"
import { plugin as effectUi } from "effect/ui/html/HtmlServerVite"
import { defineConfig } from "vite"

export default defineConfig({
  build: { outDir: "dist/client" },
  optimizeDeps: {
    include: ["effect", "effect/ui", "effect/ui/html", "effect/ui/kit", "effect/http", "effect/rpc", "effect/reactivity"],
    // Dev only: under Alchemy the import URLs carry per-dep `?v=` hashes the optimizer then
    // refuses with a permanent 504, though its cache is up to date.
    ignoreOutdatedRequests: true,
  },
  plugins: [tailwindcss(), effectUi({ entry: "/src/entry.server.ts", serverOutDir: "dist/server" })],
})
