import tailwindcss from "@tailwindcss/vite"
import { plugin as effectUi } from "effect/ui/html/HtmlServerVite"
import { defineConfig } from "vite"

export default defineConfig({
  build: { outDir: "dist/client" },
  optimizeDeps: {
    include: ["effect", "effect/ui", "effect/ui/html", "effect/http", "effect/rpc", "effect/reactivity"],
    ignoreOutdatedRequests: true,
  },
  plugins: [tailwindcss(), effectUi({ entry: "/src/entry.server.ts", serverOutDir: "dist/server" })],
})
