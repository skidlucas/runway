// Measures a running production server of the app (see serve.mjs) the same way for any version:
// what ships (build output), what the server spends per page, how fast pages load and hydrate in
// Chromium, and how long two interactions take. Writes one JSON file.
// Usage: node scripts/bench/measure.mjs <root> <baseUrl> <label> [runs]
import { readdirSync, readFileSync, statSync, writeFileSync, mkdirSync } from "node:fs"
import { join, resolve } from "node:path"
import { gzipSync } from "node:zlib"
import { importFrom } from "./build.mjs"
import { PASSWORD } from "./serve.mjs"

const [rootArg, baseUrl, label, runsArg] = process.argv.slice(2)
if (!rootArg || !baseUrl || !label) throw new Error("Usage: measure.mjs <root> <baseUrl> <label> [runs]")
const root = resolve(rootArg)
const RUNS = Number(runsArg ?? 7)
const PAGES = ["/budget", "/accounts", "/register", "/dashboard", "/forecast", "/schedules", "/insights", "/wealth", "/settings/categories"]

const median = (values) => {
  const sorted = values.toSorted((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}
const round = (n) => Math.round(n * 10) / 10

const filesOf = (dir, pattern) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile() && pattern.test(f.name))
    .map((f) => join(f.parentPath, f.name))

const sizeOf = (files) => ({
  files: files.length,
  raw: files.reduce((n, f) => n + statSync(f).size, 0),
  gzip: files.reduce((n, f) => n + gzipSync(readFileSync(f)).length, 0),
})

const buildSizes = () => ({
  clientJs: sizeOf(filesOf(join(root, "dist/client"), /\.m?js$/)),
  clientCss: sizeOf(filesOf(join(root, "dist/client"), /\.css$/)),
  worker: sizeOf(filesOf(join(root, "dist/server"), /\.m?js$/)),
})

const { chromium } = await importFrom(root, "@playwright/test")
const browser = await chromium.launch()
const desktop = { viewport: { width: 1440, height: 900 }, locale: "fr-FR", timezoneId: "Europe/Paris" }

const hydrated = (page) => page.locator("html[data-hydrated='true']").waitFor({ timeout: 30_000 })

const login = async () => {
  const context = await browser.newContext(desktop)
  const page = await context.newPage()
  await page.goto(`${baseUrl}/login`)
  await hydrated(page)
  await page.getByLabel("Mot de passe").fill(PASSWORD)
  await page.getByRole("button", { name: "Entrer" }).click()
  await page.waitForURL(/\/budget/)
  await page.goto(`${baseUrl}/settings/data`)
  await hydrated(page)
  await page.getByRole("button", { name: "Charger des données de démonstration" }).click()
  await page.getByRole("status").filter({ hasText: "Démo chargée" }).waitFor({ timeout: 60_000 })
  await page.goto(`${baseUrl}/accounts`)
  await hydrated(page)
  const register = await page
    .getByRole("main")
    .getByRole("link")
    .filter({ hasText: /opération/ })
    .first()
    .getAttribute("href")
  const state = await context.storageState()
  await context.close()
  return { state, register }
}

const { state, register } = await login()
const urlOf = (path) => `${baseUrl}${path === "/register" ? register : path}`
const cookie = state.cookies.map((c) => `${c.name}=${c.value}`).join("; ")

// Server time per page: the whole HTML document, fetched as the browser would on a page load.
const ssr = async () => {
  const result = {}
  for (const path of PAGES) {
    const times = []
    let bytes = 0
    for (let i = 0; i < RUNS * 3 + 2; i++) {
      const start = performance.now()
      const response = await fetch(urlOf(path), { headers: { cookie }, redirect: "manual" })
      const body = await response.text()
      if (response.status !== 200) throw new Error(`${path}: ${response.status}`)
      // The first requests warm the isolate up.
      if (i >= 2) times.push(performance.now() - start)
      bytes = Buffer.byteLength(body)
    }
    result[path] = {
      ms: round(median(times)),
      htmlBytes: bytes,
      htmlGzip: gzipSync(Buffer.from(await (await fetch(urlOf(path), { headers: { cookie } })).text())).length,
    }
  }
  return result
}

// A page load with an empty cache: navigation timings, the moment the app is interactive
// (`data-hydrated`), and what the browser downloaded.
const pageLoad = async (path, cpuSlowdown) => {
  const context = await browser.newContext({ ...desktop, storageState: state })
  const page = await context.newPage()
  if (cpuSlowdown > 1) {
    const cdp = await context.newCDPSession(page)
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpuSlowdown })
  }
  const start = Date.now()
  await page.goto(urlOf(path))
  await hydrated(page)
  const hydratedAt = Date.now() - start
  const timing = await page.evaluate(() => {
    const [nav] = performance.getEntriesByType("navigation")
    const resources = performance.getEntriesByType("resource")
    const scripts = resources.filter((r) => r.initiatorType === "script" || /\.m?js(\?|$)/.test(r.name))
    return {
      ttfb: nav.responseStart,
      domContentLoaded: nav.domContentLoadedEventEnd,
      load: nav.loadEventEnd,
      jsTransferred: scripts.reduce((n, r) => n + r.transferSize, 0),
      jsRequests: scripts.length,
      requests: resources.length + 1,
    }
  })
  await context.close()
  return { ...timing, hydrated: hydratedAt }
}

const pageLoads = async (cpuSlowdown) => {
  const result = {}
  for (const path of PAGES) {
    console.log(`  ${path}`)
    const runs = []
    for (let i = 0; i < RUNS; i++) runs.push(await pageLoad(path, cpuSlowdown))
    result[path] = Object.fromEntries(Object.keys(runs[0]).map((key) => [key, runs[0][key] === null ? null : round(median(runs.map((r) => r[key])))]))
  }
  return result
}

// Interactions in a warm page, timed in the page from the input to the DOM showing its result.
const interactions = async () => {
  const context = await browser.newContext({ ...desktop, storageState: state })
  const page = await context.newPage()
  const budgetEdit = []
  const registerOpen = []
  const entryDialog = []
  for (let i = 0; i < RUNS; i++) {
    await page.goto(`${baseUrl}/budget`)
    await hydrated(page)
    // The cell button reads "Budget Courses : 0,00 €" and opens the input "Budget Courses".
    const button = page.getByRole("button", { name: /^Budget .+ : / }).first()
    const category = (await button.getAttribute("aria-label")).split(" : ")[0]
    await button.click()
    const input = page.getByRole("textbox", { name: category, exact: true })
    const amount = String(100 + i)
    await input.fill(amount)
    await page.evaluate(() => {
      window.__benchStart = undefined
      addEventListener("keydown", (e) => e.key === "Enter" && (window.__benchStart ??= performance.now()), { capture: true, once: true })
    })
    await input.press("Enter")
    budgetEdit.push(
      await page.evaluate(
        ({ category, amount }) =>
          new Promise((done) => {
            const shown = () =>
              [...document.querySelectorAll("[aria-label]")].some((el) => el.getAttribute("aria-label").startsWith(`${category} : ${amount},00`))
            const check = () => (shown() ? done(performance.now() - window.__benchStart) : requestAnimationFrame(check))
            check()
          }),
        { category, amount },
      ),
    )

    await page.goto(`${baseUrl}/accounts`)
    await hydrated(page)
    const link = page
      .getByRole("main")
      .getByRole("link")
      .filter({ hasText: /opération/ })
      .first()
    registerOpen.push(
      await link.evaluate(async (anchor) => {
        const start = performance.now()
        anchor.click()
        await new Promise((done) => {
          const check = () => (document.querySelectorAll("[data-testid='tx-row']").length > 0 ? done() : requestAnimationFrame(check))
          check()
        })
        return performance.now() - start
      }),
    )

    const add = page.getByRole("button", { name: "Opération", exact: true })
    entryDialog.push(
      await add.evaluate(async (button) => {
        const start = performance.now()
        button.click()
        await new Promise((done) => {
          const check = () => (document.querySelector("[role='dialog']") ? done() : requestAnimationFrame(check))
          check()
        })
        return performance.now() - start
      }),
    )
  }
  await context.close()
  return {
    budgetEdit: round(median(budgetEdit)),
    registerOpen: round(median(registerOpen)),
    entryDialog: round(median(entryDialog)),
  }
}

const step = async (name, run) => {
  console.log(`measuring ${name}`)
  return run()
}
const result = {
  label,
  at: new Date().toISOString(),
  runs: RUNS,
  build: buildSizes(),
  ssr: await step("ssr", ssr),
  load: await step("page loads", () => pageLoads(1)),
  loadSlowCpu: await step("page loads at 4x CPU", () => pageLoads(4)),
  interactions: await step("interactions", interactions),
}
await browser.close()
mkdirSync(join(import.meta.dirname, "results"), { recursive: true })
const out = join(import.meta.dirname, "results", `${label}.json`)
writeFileSync(out, JSON.stringify(result, null, 2))
console.log(`wrote ${out}`)
