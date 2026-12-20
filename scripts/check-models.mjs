// Model checks the TLA-ts models in tla/ (see the README), all at once. A model passes only when the checker
// explored every state and found no violated property: a run that skipped an action fails too.
import { spawn, spawnSync } from "node:child_process"
import { readdirSync } from "node:fs"

// Run through bunx rather than installed: tla brings TypeScript 6, whose `tsc` could then take the place of
// the project's TypeScript 7 in node_modules/.bin.
const TLA = "tla@0.0.22"
const TIMEOUT_MS = 10 * 60 * 1000
const wanted = process.argv.slice(2)
const models = readdirSync("tla")
  .filter((file) => file.endsWith(".tla.ts") && (wanted.length === 0 || wanted.some((name) => file.includes(name))))
  .map((file) => `tla/${file}`)

if (models.length === 0) {
  console.error(`No model matches ${wanted.join(" ")}`)
  process.exit(1)
}

// Fetches tla once, so the parallel runs below don't all download it at the same time.
spawnSync("bunx", [TLA, "-version"], { stdio: "ignore" })

const check = (model) =>
  new Promise((resolve) => {
    const started = Date.now()
    // -noTE: write no trace files next to the model.
    const run = spawn("bunx", [TLA, model, "-noTE"], { timeout: TIMEOUT_MS })
    let output = ""
    run.stdout.on("data", (chunk) => (output += chunk))
    run.stderr.on("data", (chunk) => (output += chunk))
    run.on("error", (error) => (output += String(error)))
    run.on("close", (code) => {
      const seconds = Math.round((Date.now() - started) / 1000)
      const states = [...output.matchAll(/([\d,]+) distinct states found/g)].at(-1)?.[1] ?? "?"
      // tla-ts lists the exported functions it could not turn into actions ("tla-ts calls no …") and still exits 0.
      const passed = code === 0 && output.includes("No error has been found") && !output.includes("tla-ts calls no ")
      resolve({ model, passed, output, summary: `${model}: ${states} states, ${seconds}s` })
    })
  })

const results = await Promise.all(models.map(check))
for (const result of results) {
  console.log(`${result.passed ? "ok  " : "FAIL"} ${result.summary}`)
  if (!result.passed) console.log(result.output)
}
process.exit(results.every((result) => result.passed) ? 0 : 1)
