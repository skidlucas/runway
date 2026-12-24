import { expect, test } from "@playwright/test"
import { amountIn, cents, open, visible, waitForToast } from "./helpers"

test.describe.configure({ mode: "serial" })

test("adds a manual asset and switches its retained value", async ({ page }) => {
  await open(page, "/wealth")
  const netWorth = visible(page.getByTestId("net-worth"))
  await expect(netWorth).toHaveText(/€/)
  const before = cents(await netWorth.innerText())

  await page.getByRole("button", { name: "Ajouter un bien" }).first().click()
  const dialog = page.getByRole("dialog", { name: "Ajouter un bien" })
  await dialog.getByLabel("Nom").fill("Rolex Submariner")
  await dialog.getByRole("combobox", { name: "Type" }).click()
  await page.getByRole("option", { name: "Montre" }).click()
  await dialog.getByLabel("Prix d'achat").fill("6800")
  await dialog.getByLabel("Date d'achat").fill("2015-03-10")
  await dialog.getByRole("radiogroup", { name: "Valeur retenue dans le total" }).getByRole("radio", { name: "Achat" }).click()
  await dialog.getByRole("button", { name: "Ajouter" }).click()

  await expect(page.getByTestId("asset-row").filter({ hasText: "Rolex Submariner" })).toBeVisible()
  await expect.poll(async () => cents(await netWorth.innerText())).toBe(before + 6_800_00)

  const detail = visible(page.getByTestId("asset-detail"))
  await expect(detail).toContainText("Rolex Submariner")
  await detail.getByLabel("Montant de l'estimation").fill("10 200")
  await detail.getByRole("button", { name: "Ajouter" }).click()
  await expect(detail).toContainText("Saisie manuelle")

  await detail.getByRole("button", { name: /Estimée/ }).click()
  await expect(detail).toContainText("Valeur retenue · estimée")
  await expect.poll(async () => cents(await netWorth.innerText())).toBe(before + 10_200_00)
})

test("edits an asset from its row's right click menu", async ({ page }) => {
  await open(page, "/wealth")
  await page.getByTestId("asset-row").filter({ hasText: "Rolex Submariner" }).click({ button: "right" })
  await page.getByRole("menuitem", { name: "Modifier" }).click()
  const dialog = page.getByRole("dialog", { name: "Modifier « Rolex Submariner »" })
  await expect(dialog).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
})

test("the sidebar sums assets by type and opens the page on that type", async ({ page }) => {
  await open(page, "/budget")
  const sidebar = page.getByRole("complementary").first()
  await expect(sidebar.getByRole("link", { name: /^Montres/ })).toContainText("10 200 €")
  await sidebar.getByRole("link", { name: /^Montres/ }).click()
  await expect(page).toHaveURL(/\/wealth\?type=watch/)
  await expect(page.getByTestId("asset-row")).toHaveCount(1)
  await page.getByRole("tab", { name: "Tout" }).click()
  await expect(page).not.toHaveURL(/type=/)
  await expect(page.getByTestId("net-worth")).toBeVisible()

  await sidebar.getByRole("link", { name: "Ajouter un bien" }).click()
  await expect(page.getByRole("dialog", { name: "Ajouter un bien" })).toBeVisible()
})

test("adds a loan, takes it off the net worth and edits its schedule", async ({ page }) => {
  await open(page, "/wealth")
  const netWorth = visible(page.getByTestId("net-worth"))
  await expect(netWorth).toHaveText(/€/)
  const before = cents(await netWorth.innerText())

  await page.getByRole("button", { name: "Ajouter un bien" }).first().click()
  const dialog = page.getByRole("dialog", { name: "Ajouter un bien" })
  await dialog.getByLabel("Nom").fill("Crédit test")
  await dialog.getByRole("combobox", { name: "Type" }).click()
  await page.getByRole("option", { name: "Emprunt" }).click()
  await dialog.getByLabel("Capital emprunté").fill("100000")
  await dialog.getByLabel("Taux annuel (%)").fill("0")
  await dialog.getByLabel("Durée (années)").fill("10")
  await dialog.getByLabel("Date de 1re échéance").fill("2020-02-01")
  await dialog.getByRole("button", { name: "Ajouter" }).click()

  // 100 000 € over 120 months at 0 %: 833,33 € less owed each month since 2020.
  const row = page.getByTestId("asset-row").filter({ hasText: "Crédit test" })
  await expect(row).toContainText("Tableau d'amortissement")
  const owed = await amountIn(row)
  expect(owed).toBeLessThan(0)
  expect(owed).toBeGreaterThan(-100_000_00)
  // Both amounts show whole euros: their rounding can differ by one.
  await expect.poll(async () => Math.abs(cents(await netWorth.innerText()) - (before + owed))).toBeLessThanOrEqual(1_00)

  // Deferring the first installment leaves one installment more owed today (the row shows whole euros).
  await row.click()
  await visible(page.getByTestId("asset-detail")).getByRole("button", { name: "Tableau d'amortissement" }).click()
  const schedule = page.getByRole("dialog", { name: "Tableau d'amortissement" })
  await expect(schedule.getByTestId("loan-row")).toHaveCount(120)
  await schedule.getByRole("button", { name: /^Actions de l'échéance de février 2020$/i }).click()
  await page.getByRole("menuitem", { name: "Intérêts seuls" }).click()
  await expect(schedule.getByTestId("loan-row").first()).toContainText("Intérêts seuls")
  await expect.poll(async () => Math.abs((await amountIn(row)) - (owed - 833_33))).toBeLessThan(100)
  await expect(schedule.getByTestId("loan-row")).toHaveCount(121)

  // Doubling the payment from March 2020 on repays the loan in about half the time.
  await schedule.getByRole("button", { name: /^Actions de l'échéance de mars 2020$/i }).click()
  await page.getByRole("menuitem", { name: "Nouvelle mensualité à partir d'ici…" }).click()
  const step = page.getByRole("dialog", { name: "Nouvelle mensualité à partir de mars 2020" })
  await step.getByLabel("Mensualité").fill("1666,67")
  await step.getByRole("button", { name: "Appliquer" }).click()
  await expect(step).toBeHidden()
  await expect(schedule.getByTestId("loan-row").nth(1)).toContainText("Nouvelle mensualité")
  await expect(schedule.getByTestId("loan-row")).toHaveCount(61)
  await page.keyboard.press("Escape")

  await visible(page.getByTestId("asset-detail")).getByRole("button", { name: "Actions du bien" }).click()
  await page.getByRole("menuitem", { name: "Supprimer" }).click()
  await page.getByTestId("confirm-dialog-confirm").click()
  await waitForToast(page, "Bien supprimé")
  await expect.poll(async () => cents(await netWorth.innerText())).toBe(before)
})

test("counts only the part owned of an asset bought together", async ({ page }) => {
  await open(page, "/wealth")
  const netWorth = visible(page.getByTestId("net-worth"))
  await expect(netWorth).toHaveText(/€/)
  const before = cents(await netWorth.innerText())

  await page.getByRole("button", { name: "Ajouter un bien" }).first().click()
  const dialog = page.getByRole("dialog", { name: "Ajouter un bien" })
  await dialog.getByLabel("Nom").fill("Voiture à deux")
  await dialog.getByRole("combobox", { name: "Type" }).click()
  await page.getByRole("option", { name: "Véhicule" }).click()
  await dialog.getByLabel("Part détenue (%)").fill("50")
  await dialog.getByLabel("Prix d'achat").fill("20000")
  await dialog.getByRole("radiogroup", { name: "Valeur retenue dans le total" }).getByRole("radio", { name: "Achat" }).click()
  await dialog.getByRole("button", { name: "Ajouter" }).click()

  const row = page.getByTestId("asset-row").filter({ hasText: "Voiture à deux" })
  await expect(row).toContainText("50 %")
  await expect(row).toContainText("10 000 €")
  await expect.poll(async () => cents(await netWorth.innerText())).toBe(before + 10_000_00)
  await expect(page.getByTestId("asset-row").filter({ hasText: "Rolex Submariner" })).not.toContainText("%")

  await row.click()
  const detail = visible(page.getByTestId("asset-detail"))
  await expect(detail).toContainText("sur 20 000 € au total")
  await detail.getByRole("button", { name: "Actions du bien" }).click()
  await page.getByRole("menuitem", { name: "Supprimer" }).click()
  await page.getByTestId("confirm-dialog-confirm").click()
  await waitForToast(page, "Bien supprimé")
  await expect.poll(async () => cents(await netWorth.innerText())).toBe(before)
})

test("follows an account left out of the net worth apart", async ({ page }) => {
  await open(page, "/wealth")
  const netWorth = visible(page.getByTestId("net-worth"))
  await expect(netWorth).toHaveText(/€/)
  const before = cents(await netWorth.innerText())

  await open(page, "/accounts?new=true")
  const create = page.getByRole("dialog", { name: "Nouveau compte" })
  await create.getByLabel("Nom").fill("AV Zoé")
  await create.getByLabel("Solde actuel").fill("5000")
  await create.getByRole("button", { name: "Créer" }).click()
  await waitForToast(page, "Compte créé")
  await page.getByRole("button", { name: "Actions du compte" }).click()
  await page.getByRole("menuitem", { name: "Modifier le compte" }).click()
  const edit = page.getByRole("dialog", { name: "Modifier le compte" })
  await edit.getByRole("switch", { name: "Compté dans le patrimoine" }).click()
  await edit.getByRole("button", { name: "Enregistrer" }).click()
  await waitForToast(page, "Compte modifié")

  await open(page, "/wealth")
  await expect(visible(page.getByRole("region", { name: "Hors patrimoine" }))).toContainText("AV Zoé")
  await expect(visible(page.getByRole("region", { name: "Hors patrimoine" }))).toContainText("5 000 €")
  await expect.poll(async () => cents(await netWorth.innerText())).toBe(before)

  await open(page, "/accounts")
  await page
    .getByRole("link", { name: /AV Zoé/ })
    .first()
    .click()
  await page.getByRole("button", { name: "Actions du compte" }).click()
  await page.getByRole("menuitem", { name: "Supprimer le compte" }).click()
  await page.getByTestId("confirm-dialog-confirm").click()
  await waitForToast(page, "Compte supprimé")
})

test("the N key opens a new operation on a page that keeps its closed dialogs", async ({ page }) => {
  await open(page, "/wealth")
  await page.keyboard.press("n")
  await expect(page.getByRole("dialog", { name: "Nouvelle opération" })).toBeVisible()
})
