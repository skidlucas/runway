// Serves a production build of a checkout in workerd (Miniflare), with a fresh local D1 that
// has the checkout's migrations. Usage: node scripts/bench/serve.mjs <root> <port> [--no-build]
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join, relative, resolve } from "node:path"
import { build, COMPATIBILITY_DATE, importFrom } from "./build.mjs"

export const PASSWORD = "bench-password-0123"

const migrate = async (d1, root) => {
  const dir = join(root, "drizzle")
  for (const migration of readdirSync(dir).sort()) {
    const file = join(dir, migration, "migration.sql")
    if (!existsSync(file)) continue
    const statements = readFileSync(file, "utf8")
      .split("--> statement-breakpoint")
      .map((s) => s.trim())
      .filter(Boolean)
    await d1.batch(statements.map((s) => d1.prepare(s)))
  }
}

/** Every module of the server output, which workerd loads as one bundle. */
const modulesOf = (dir) => {
  const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && /\.m?js$/.test(f.name))
  return Object.fromEntries(
    files.map((f) => {
      const path = join(f.parentPath, f.name)
      return [relative(dir, path), { type: "esm", contents: readFileSync(path, "utf8") }]
    }),
  )
}

/** The module that exports the Worker's `fetch`: the only one at the top of the server output. */
const entryOf = (modules) => {
  const [entry, ...others] = Object.keys(modules).filter((name) => !name.includes("/"))
  if (!entry || others.length > 0) throw new Error(`Expected one entry module, found ${[entry, ...others].join(", ")}`)
  return entry
}

export const serve = async (root, port) => {
  const { Miniflare } = await importFrom(root, "miniflare")
  const serverDir = join(root, "dist/server")
  const modules = modulesOf(serverDir)
  const mf = new Miniflare({
    host: "127.0.0.1",
    port,
    workers: [
      {
        config: {
          name: "runway-bench",
          compatibilityDate: COMPATIBILITY_DATE,
          compatibilityFlags: ["nodejs_compat"],
          manifest: { mainModule: entryOf(modules), modulesRoot: serverDir, modules },
          env: {
            DB: { type: "d1", id: "bench" },
            APP_PASSWORD: { type: "text", value: PASSWORD },
            SESSION_SECRET: { type: "text", value: "bench-session-secret-0123456789abcdef0123456789" },
          },
          assets: { directory: join(root, "dist/client"), hasUserWorker: true },
        },
      },
    ],
  })
  const url = await mf.ready
  await migrate(await mf.getD1Database("DB"), root)
  return {
    url,
    close: () => mf.dispose(),
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const root = resolve(process.argv[2] ?? ".")
  if (!process.argv.includes("--no-build")) await build(root)
  const server = await serve(root, Number(process.argv[3] ?? 3300))
  console.log(`bench server ready at ${server.url}`)
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => void server.close().then(() => process.exit(0)))
}
