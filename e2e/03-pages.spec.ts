import { expect, test } from "@playwright/test"
import { amountIn, cents, open, visible } from "./helpers"

// The fixture's dates are fixed (March to October 2026): these checks hold whatever today is.

test("the forecast reconciles today's balance with the projection", async ({ page }) => {
  await open(page, "/forecast")
  const main = page.getByRole("main")
  await expect(main.getByRole("group", { name: "Aujourd'hui" })).toBeVisible()
  await expect(main.getByText(/Solde projeté au/)).toBeVisible()
  await expect(main.getByText("Solde projeté jour par jour")).toBeVisible()
  const projected = await amountIn(main.getByRole("group", { name: /Solde projeté au/ }))
  // The budget header shows the same end-of-month projection.
  await open(page, "/budget")
  await expect(page.getByTestId("chip-end-of-month")).toHaveText(/€/)
  expect(cents(await page.getByTestId("chip-end-of-month").innerText())).toBe(projected)
})

test("the forecast steps through the next twelve months, never before the current one", async ({ page }) => {
  await open(page, "/forecast")
  const header = page.locator("header")
  const previous = header.getByRole("button", { name: "Mois précédent" })
  const next = header.getByRole("button", { name: "Mois suivant" })
  await expect(previous).toBeDisabled()
  await expect(page.getByRole("main").getByRole("group", { name: "Aujourd'hui" })).toBeVisible()

  await next.click()
  await expect(page).toHaveURL(/month=\d{4}-\d{2}/)
  await expect(previous).toBeEnabled()
  await expect(page.getByRole("main").getByRole("group", { name: /^Au 1/ })).toBeVisible()
  await expect(page.getByRole("main").getByText("Échéances du mois").first()).toBeVisible()

  for (let i = 1; i < 12; i++) await next.click()
  await expect(next).toBeDisabled()
})

test("a forecast left open past midnight is read again for the new day", async ({ page }) => {
  await open(page, "/forecast")
  await expect(page.getByText("Aujourd'hui", { exact: true }).first()).toBeVisible()
  const read = page.waitForRequest((request) => (request.postData() ?? "").includes('"GetForecast"'))
  await page.clock.setFixedTime(Date.now() + 86_400_000)
  await page.evaluate(() => window.dispatchEvent(new Event("focus")))
  await read
})

test("the forecast opens on the first budget account, in the order set on the accounts page", async ({ page }) => {
  // The forecast's account tabs list the budget accounts in the accounts page order, then "Tous".
  await open(page, "/forecast")
  const tabs = page.getByRole("tablist", { name: "Compte" })
  const [first, second] = await tabs.getByRole("tab").allTextContents()
  expect(second).not.toBe("Tous")
  await expect(tabs.getByRole("tab", { name: first! })).toHaveAttribute("aria-selected", "true")

  await open(page, "/accounts")
  // The list moves before the server answers; leaving the page too early would lose the new order.
  const orderSaved = () => page.waitForResponse((response) => (response.request().postData() ?? "").includes('"ReorderAccounts"'))
  const rows = page.getByRole("region", { name: "Budget", exact: true }).getByTestId("account-row")
  const row = (name: string) => rows.filter({ has: page.getByRole("link", { name: new RegExp(`^${name}\\s`) }) })
  let saved = orderSaved()
  await row(second!).getByRole("button", { name: "Monter" }).click()
  await expect(rows.first()).toContainText(second!)
  await saved
  await open(page, "/forecast")
  await expect(tabs.getByRole("tab", { name: second! })).toHaveAttribute("aria-selected", "true")

  await open(page, "/accounts")
  saved = orderSaved()
  await row(second!).getByRole("button", { name: "Descendre" }).click()
  await expect(rows.first()).toContainText(first!)
  await saved
})

test("insights chart a year of spending and break it down by payee", async ({ page }) => {
  await open(page, "/insights")
  const chart = visible(page.getByRole("img", { name: "Toutes les dépenses par mois" }))
  // The bars are plain SVG paths drawn by the chart library, with no role of their own.
  const bars = chart.locator(".ts-chart__bar-y path")
  await expect(bars).toHaveCount(12)
  // A month without spending draws an empty bar, which can't be hovered: the fixture stops in October.
  await bars.filter({ visible: true }).last().hover()
  await expect(visible(page.getByRole("status").filter({ hasText: "Total" }))).toBeVisible()
  await expect(visible(page.getByText(/Par bénéficiaire/)).first()).toBeVisible()
  // No AI key in the e2e server: the page says the written analysis is off.
  await expect(visible(page.getByText(/analyse rédigée par l.IA n.est pas activée/)).first()).toBeVisible()
})

test("the command palette navigates", async ({ page }) => {
  await open(page, "/budget")
  await page.getByRole("button", { name: "Ouvrir la palette de commandes" }).click()
  await page.getByPlaceholder("Aller à, créer, chercher…").fill("Patrimoine")
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/\/wealth/)
})

test("the dashboard starts with default widgets and keeps the ones added", async ({ page }) => {
  await open(page, "/dashboard")
  const widgets = page.getByTestId("dashboard-widget")
  await expect(widgets).toHaveCount(6)
  await expect(page.getByRole("region", { name: "Total des comptes" })).toContainText("€")

  await page.getByRole("button", { name: "Modifier" }).click()
  await page.getByRole("button", { name: "Ajouter un widget" }).click()
  await page.getByRole("menuitem", { name: "Patrimoine net" }).click()
  await expect(widgets).toHaveCount(7)
  await expect(page.getByRole("region", { name: "Patrimoine net" })).toContainText("€")
  await page.getByRole("button", { name: "Ajouter un widget" }).click()
  await page.getByRole("menuitem", { name: "Âge de l'argent" }).click()
  await expect(page.getByTestId("age-of-money")).toHaveText(/^\d+ jours?$/)
  await page.getByRole("button", { name: "Réglages de Âge de l'argent" }).click()
  await page.getByRole("menuitem", { name: "Retirer" }).click()
  await page.getByRole("button", { name: "Terminer" }).click()

  await open(page, "/dashboard")
  await expect(widgets).toHaveCount(7)
  await page.getByRole("button", { name: "Modifier" }).click()
  await page.getByRole("button", { name: "Réglages de Patrimoine net" }).last().click()
  await page.getByRole("menuitem", { name: "Retirer" }).click()
  await expect(widgets).toHaveCount(6)
})

test("a saved view becomes a tab of the insights page", async ({ page }) => {
  await open(page, "/insights?months=6")
  await page.getByRole("button", { name: "Enregistrer la vue" }).click()
  const dialog = page.getByRole("dialog", { name: "Enregistrer la vue" })
  await dialog.getByLabel("Nom").fill("Six mois")
  await dialog.getByRole("button", { name: "Enregistrer", exact: true }).click()
  const tabs = page.getByRole("tablist", { name: "Vues enregistrées" })
  await expect(tabs.getByRole("tab", { name: "Six mois" })).toHaveAttribute("aria-selected", "true")
  await tabs.getByRole("tab", { name: "Exploration" }).click()
  await expect(page).not.toHaveURL(/months=6/)
  await tabs.getByRole("tab", { name: "Six mois" }).click()
  await expect(page).toHaveURL(/months=6/)
  await tabs.getByRole("button", { name: "Supprimer la vue Six mois" }).click()
  await page.getByTestId("confirm-dialog-confirm").click()
  await expect(tabs).toHaveCount(0)
})

test("a server call rejected for its input shows a generic message, without the server's details", async ({ page }) => {
  await open(page, "/budget")
  let body = ""
  await page.route(/\/rpc\/?$/, async (route) => {
    const sent = route.request().postData() ?? ""
    if (!sent.includes('"GetBudgetMonth"')) return route.continue()
    const response = await route.fetch({ postData: sent.replace(/"month":"\d{4}-\d{2}"/g, '"month":"pas-un-mois"') })
    body = await response.text()
    await route.fulfill({ response, body })
  })
  await page.getByRole("button", { name: "Mois suivant" }).first().click()
  await expect(page.getByRole("status").filter({ hasText: "Une erreur inattendue est survenue" })).toBeVisible()
  expect(body).not.toMatch(/stack|Expected|issues|node_modules|\.ts:\d/)
})
