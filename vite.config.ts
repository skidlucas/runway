import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import { plugin as effectUi } from "effect/ui/html/HtmlServerVite"
import { defineConfig } from "vite"

export default defineConfig({
  build: {
    outDir: "dist/client",
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "effect", test: /node_modules\/effect\/dist\/(?!ui\/)/, priority: 3 },
            { name: "charts", test: /node_modules\/(@tanstack\/charts|d3-[a-z]+|internmap)\//, priority: 1 },
          ],
        },
      },
    },
  },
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
  plugins: [
    {
      // Dev only. Alchemy transforms the client entry while the optimizer is still starting, so the
      // entry's imports carry a provisional `?v=` that the optimizer replaces once its deps are ready.
      // A page imported later then gets the new one: a second copy of Effect, whose elements the
      // first copy's renderer rejects. Transforms wait for the optimizer's deps instead.
      name: "wait-for-deps-optimizer",
      apply: "serve",
      enforce: "pre",
      applyToEnvironment: (environment) => environment.name === "client",
      async transform() {
        const optimizer = "depsOptimizer" in this.environment ? this.environment.depsOptimizer : undefined
        if (optimizer === undefined) return
        const pending = () =>
          optimizer.initState !== "initialized" || Object.values(optimizer.metadata.discovered).some((dep) => dep.processing !== undefined)
        const giveUpAt = Date.now() + 60_000
        while (pending()) {
          if (Date.now() > giveUpAt) throw new Error("The dependency optimizer has not finished after a minute: restart the dev server.")
          await new Promise((resolve) => setTimeout(resolve, 10))
        }
      },
    },
    {
      name: "compile-hints",
      enforce: "post",
      applyToEnvironment: (environment) => environment.name === "client",
      writeBundle(options, bundle) {
        const atLoad = new Set<string>()
        const visit = (fileName: string) => {
          const chunk = bundle[fileName]
          if (atLoad.has(fileName) || chunk?.type !== "chunk") return
          atLoad.add(fileName)
          chunk.imports.forEach(visit)
        }
        for (const chunk of Object.values(bundle)) if (chunk.type === "chunk" && chunk.isEntry) visit(chunk.fileName)
        for (const fileName of atLoad) {
          const file = join(options.dir ?? "", fileName)
          writeFileSync(file, `//# allFunctionsCalledOnLoad\n${readFileSync(file, "utf8")}`)
          // The source map moves down by the line added above.
          if (existsSync(`${file}.map`)) {
            const map = JSON.parse(readFileSync(`${file}.map`, "utf8"))
            writeFileSync(`${file}.map`, JSON.stringify({ ...map, mappings: `;${map.mappings}` }))
          }
        }
      },
    },
    tailwindcss(),
    effectUi({ entry: "/src/entry.server.ts", serverOutDir: "dist/server" }),
  ],
})
