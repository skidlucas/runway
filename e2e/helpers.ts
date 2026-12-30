import { expect, type Locator, type Page } from "@playwright/test"
import type { CapturedRow } from "../src/domain/capture"
import { addDays, DEFAULT_TIME_ZONE, todayIn } from "../src/domain/dates"

export const E2E_PASSWORD = "e2e-password"

/** Waits until React has hydrated the server-rendered page (the root sets `data-hydrated`). */
export const hydrated = (page: Page) => expect(page.locator("html")).toHaveAttribute("data-hydrated", "true", { timeout: 30_000 })

/**
 * Navigates and waits for hydration: the dev server compiles each route on first visit, and an
 * interaction before React attaches its handlers would be lost.
 */
export const open = async (page: Page, path: string) => {
  await page.goto(path)
  await hydrated(page)
}

/** "1 457,50 €" / "−42,50 €" → cents. */
export const cents = (text: string) => {
  const cleaned = text
    .replace(/[\s  €]/g, "")
    .replace("−", "-")
    .replace(",", ".")
  return Math.round(Number(cleaned) * 100)
}

/** A whole amount as the app prints it, "1 457,50 €", "−42 €" or "+3,00 €", and nothing else. */
const AMOUNT = /^[+−-]?\d{1,3}([\s  ]\d{3})*(,\d\d)?[\s  ]€$/

/** The amount shown inside `scope` (a row, a card…), in cents. */
export const amountIn = async (scope: Locator) => cents(await scope.getByText(AMOUNT).first().innerText())

/** The browser runs on Europe/Paris (playwright.config.ts): days are computed there, not on the host clock. */
export const inDays = (n: number) => addDays(todayIn(DEFAULT_TIME_ZONE), n)

/** Several components render a desktop and a mobile variant: only one is visible. */
export const visible = (locator: Locator) => locator.locator("visible=true")

export const waitForToast = (page: Page, text: string | RegExp) => expect(page.getByRole("status").filter({ hasText: text })).toBeVisible()

export const pickInCommand = async (page: Page, trigger: Locator, query: string, option: string | RegExp) => {
  await trigger.click()
  await page.keyboard.type(query)
  await page.getByRole("option", { name: option }).click()
}

/** The register row of an account, from the accounts page. */
export const accountLink = (page: Page, name: string) => page.getByRole("main").getByRole("link", { name: new RegExp(`^${name}\\s`) })

export const accountBalance = async (page: Page, name: string) => {
  await open(page, "/accounts")
  return amountIn(accountLink(page, name))
}

export const openAccount = async (page: Page, name: string) => {
  await open(page, "/accounts")
  await accountLink(page, name).click()
  await expect(page.getByRole("table", { name: "Opérations" }).or(page.getByText("Aucune opération sur ce compte."))).toBeVisible()
}

/**
 * Holds back the server calls whose body names one of `commands`, the first `count` of them, until the returned
 * `release` is called, which resolves once `answers` of them (held or sent after) have been answered.
 */
export const holdCommands = async (page: Page, commands: ReadonlyArray<string>, count = Number.POSITIVE_INFINITY) => {
  let letThrough = () => {}
  const held = new Promise<void>((resolve) => (letThrough = resolve))
  let seen = 0
  let answered = 0
  const named = (body: string | null) => commands.some((command) => (body ?? "").includes(`"${command}"`))
  page.on("requestfinished", (request) => {
    if (/\/rpc\/?$/.test(request.url()) && named(request.postData())) answered++
  })
  await page.route(/\/rpc\/?$/, async (route) => {
    if (named(route.request().postData()) && seen++ < count) await held
    await route.continue()
  })
  return async (answers: number) => {
    letThrough()
    await expect.poll(() => answered).toBe(answers)
    await page.unroute(/\/rpc\/?$/)
  }
}

type RpcRequest = { readonly id: number; readonly tag: string }

/** Answers the calls to `tag` with `value` instead of the server: the e2e server has no AI key. */
const answer = (page: Page, tag: string, value: unknown) =>
  page.route(/\/rpc\/?$/, async (route) => {
    const request = route.request().postDataJSON() as RpcRequest | null
    if (request?.tag !== tag) return route.fallback()
    await route.fulfill({ json: [{ _tag: "Exit", requestId: request.id, exit: { _tag: "Success", value } }] })
  })

export const capturedRow = (row: Partial<CapturedRow>): CapturedRow => ({ date: inDays(0), amount: -10_00, payee: null, label: "CB", pending: false, ...row })

/** Makes any image dropped on the entry form read as a capture showing `rows`. */
export const readAsCapture = async (page: Page, rows: ReadonlyArray<CapturedRow>, unreadable = 0) => {
  await answer(page, "GetAiStatus", { provider: "openai", model: "test", analysis: true, classification: null })
  await answer(page, "ReadReceipt", { kind: "operations", rows, unreadable })
}

export const CAPTURE_IMAGE = "tests/fixtures/receipt-cart.jpg"
