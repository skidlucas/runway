// Production build of a checkout of the app, as `alchemy deploy` builds it: Vite with the
// Cloudflare plugin Alchemy injects. Takes the checkout's root, so one copy of the benchmark
// measures any version of the app. Usage: node scripts/bench/build.mjs <root>
import { readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"

export const COMPATIBILITY_DATE = "2026-09-25"

/** Imports a package from the checkout's own node_modules, through its `import` export. */
export const importFrom = (root, name, subpath = ".") => {
  const dir = join(root, "node_modules", name)
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))
  const exported = pkg.exports?.[subpath] ?? pkg.main
  const file = typeof exported === "string" ? exported : (exported.import ?? exported.default)
  return import(pathToFileURL(join(dir, typeof file === "string" ? file : file.default)).href)
}

/** True for an Effect UI checkout, which Alchemy deploys with `Website.EffectUI` instead of `Website.Vite`. */
const isEffectUI = (root) => readFileSync(join(root, "vite.config.ts"), "utf8").includes("effect/ui/html/HtmlServerVite")

/** The Vite plugins Alchemy adds to the app's own config when it deploys the checkout. */
const deployPlugins = async (root) => {
  if (isEffectUI(root)) {
    const { makeEffectUICloudflareTarget } = await importFrom(root, "@alchemy.run/frontend-frameworks", "./effect-ui/cloudflare")
    return makeEffectUICloudflareTarget({ compatibilityDate: COMPATIBILITY_DATE }).vitePlugins({ root })
  }
  const { default: cloudflare } = await importFrom(root, "@alchemy.run/cloudflare-runtime", "./vite")
  return [cloudflare({ compatibilityDate: COMPATIBILITY_DATE })]
}

export const build = async (root) => {
  const vite = await importFrom(root, "vite")
  // Read by Alchemy's framework plugins: the app's own config must not add a second Cloudflare plugin.
  process.env.ALCHEMY_CLOUDFLARE_VITE_INJECTED = "1"
  const previous = process.cwd()
  process.chdir(root)
  try {
    const builder = await vite.createBuilder({ root, logLevel: "warn", plugins: await deployPlugins(root) }, null)
    await builder.buildApp()
  } finally {
    process.chdir(previous)
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  await build(resolve(process.argv[2] ?? "."))
}
