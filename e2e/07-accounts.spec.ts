import { expect, type Page, test } from "@playwright/test"
import { amountInput, formatMoney, parseAmount } from "../src/domain/money"
import { accountBalance, accountLink, holdCommands, open, openAccount, pickInCommand, waitForToast } from "./helpers"

test.describe.configure({ mode: "serial" })

const newOperation = async (page: Page, amount: string, payee: { query: string; option: string | RegExp }, category?: string) => {
  await page.getByRole("button", { name: "Opération", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Nouvelle opération" })
  await dialog.getByLabel("Montant").fill(amount)
  await pickInCommand(page, dialog.getByRole("button", { name: "Bénéficiaire" }), payee.query, payee.option)
  if (category) await pickInCommand(page, dialog.getByRole("button", { name: "Catégorie" }), category, new RegExp(`^${category}`))
  await dialog.getByRole("button", { name: "Ajouter" }).click()
  await waitForToast(page, "Opération ajoutée")
}

test("a transfer to savings moves money between the two accounts", async ({ page }) => {
  const checking = await accountBalance(page, "Compte courant")
  const savings = await accountBalance(page, "Livret A")

  await openAccount(page, "Compte courant")
  await newOperation(page, "150", { query: "Livret", option: "Livret A" })
  const sent = page.getByTestId("tx-row").filter({ hasText: "Livret A" }).filter({ hasText: "−150,00 €" })
  await expect(sent).toContainText("Virement")

  await openAccount(page, "Livret A")
  await expect(page.getByTestId("tx-row").filter({ hasText: "Compte courant" }).filter({ hasText: "+150,00 €" })).toHaveCount(1)
  expect(await accountBalance(page, "Compte courant")).toBe(checking - 150_00)
  expect(await accountBalance(page, "Livret A")).toBe(savings + 150_00)
})

test("splits an operation across two categories", async ({ page }) => {
  await openAccount(page, "Compte courant")
  await newOperation(page, "50", { query: "Grand Marché", option: "Créer « Grand Marché »" }, "Courses")
  const row = page.getByTestId("tx-row").filter({ hasText: "Grand Marché" })
  await row.hover()
  await row.getByRole("button", { name: /^Actions/ }).click()
  await page.getByRole("menuitem", { name: "Ventiler…" }).click()

  const editor = page.getByRole("dialog", { name: "Modifier l'opération" })
  await editor.getByRole("button", { name: "Ventiler" }).click()
  await editor.getByLabel("Montant ligne 1").fill("-30")
  await editor.getByPlaceholder("Note", { exact: true }).first().fill("part courses")
  await editor.getByLabel("Montant ligne 2").fill("-20")
  await pickInCommand(page, editor.getByRole("button", { name: "Catégorie", exact: true }), "Restaurants", /^Restaurants/)
  await editor.getByPlaceholder("Note", { exact: true }).last().fill("part resto")
  await expect(editor).toContainText("Équilibrée")
  await editor.getByRole("button", { name: "Enregistrer" }).click()
  await waitForToast(page, "Opération modifiée")

  await row.getByRole("button", { name: "Ventilée (2)" }).click()
  const lines = page.getByRole("table", { name: "Opérations" }).getByRole("row")
  await expect(lines.filter({ hasText: "part courses" })).toContainText("Courses")
  await expect(lines.filter({ hasText: "part courses" })).toContainText("−30,00 €")
  await expect(lines.filter({ hasText: "part resto" })).toContainText("Restaurants")
  await expect(lines.filter({ hasText: "part resto" })).toContainText("−20,00 €")
  await expect(row).toContainText("−50,00 €")
})

test("enters an operation already split across two categories", async ({ page }) => {
  const balance = await accountBalance(page, "Compte courant")
  await openAccount(page, "Compte courant")
  await page.getByRole("button", { name: "Opération", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Nouvelle opération" })
  const add = dialog.getByRole("button", { name: "Ajouter", exact: true })
  await dialog.getByLabel("Montant").fill("60")
  await pickInCommand(page, dialog.getByRole("button", { name: "Bénéficiaire" }), "Hypermarché", "Créer « Hypermarché »")
  await pickInCommand(page, dialog.getByRole("button", { name: "Catégorie" }), "Courses", /^Courses/)
  await dialog.getByRole("button", { name: "Ventiler" }).click()

  await dialog.getByLabel("Montant ligne 1").fill("46,37")
  await expect(dialog).toContainText("Reste 13,63 € à répartir")
  await expect(add).toBeDisabled()
  await dialog.getByLabel("Montant ligne 2").fill("13,63")
  await pickInCommand(page, dialog.getByRole("button", { name: "Catégorie", exact: true }), "Restaurants", /^Restaurants/)
  await expect(dialog).toContainText("Équilibrée")

  // A transfer can't be split: the form says why instead of sending it.
  await pickInCommand(page, dialog.getByRole("button", { name: "Hypermarché" }), "Livret", "Livret A")
  await expect(dialog).toContainText("Un virement ne peut pas être ventilé")
  await expect(add).toBeDisabled()
  await pickInCommand(page, dialog.getByRole("button", { name: "Livret A" }), "Hypermarché", "Créer « Hypermarché »")
  await add.click()
  await waitForToast(page, "Opération ajoutée")
  await expect(dialog).toHaveCount(0)

  const row = page.getByTestId("tx-row").filter({ hasText: "Hypermarché" })
  await expect(row).toContainText("−60,00 €")
  await row.getByRole("button", { name: "Ventilée (2)" }).click()
  const lines = page.getByRole("table", { name: "Opérations" }).getByRole("row")
  await expect(lines.filter({ hasText: "−46,37 €" })).toContainText("Courses")
  await expect(lines.filter({ hasText: "−13,63 €" })).toContainText("Restaurants")
  expect(await accountBalance(page, "Compte courant")).toBe(balance - 60_00)
})

test("a double click on the cleared mark leaves the operation as it was, even when the first click reaches the server late", async ({ page }) => {
  await openAccount(page, "Compte courant")
  const rows = page.getByRole("table", { name: "Opérations" }).getByTestId("tx-row")
  const index = await rows.evaluateAll((all) => all.findIndex((row) => row.querySelector('button[aria-label="Non pointée"]:not([disabled])') !== null))
  expect(index).toBeGreaterThanOrEqual(0)
  const mark = rows.nth(index).getByRole("button", { name: /pointée$/i })

  const release = await holdCommands(page, ["SetTransactionsCleared"], 1)
  await mark.click()
  await expect(mark).toHaveAccessibleName("Pointée")
  await mark.click()
  await expect(mark).toHaveAccessibleName("Non pointée")
  await release(2)

  await openAccount(page, "Compte courant")
  await expect(mark).toHaveAccessibleName("Non pointée")
})

test("reconciles against a statement and books the difference", async ({ page }) => {
  await openAccount(page, "Compte courant")
  await page.getByRole("button", { name: "Rapprocher" }).click()
  const dialog = page.getByRole("dialog", { name: "Rapprocher Compte courant" })
  const statement = dialog.getByLabel("Solde du relevé")
  // The field starts on the cleared balance: a statement 1 € above it leaves a 1 € gap to book.
  const cleared = parseAmount(await statement.inputValue())
  expect(cleared).not.toBeNull()
  await statement.fill(amountInput(cleared! + 1_00))
  await expect(dialog).toContainText(`Écart de ${formatMoney(1_00)} : un ajustement sera créé`)
  await dialog.getByRole("button", { name: "Rapprocher" }).click()
  await waitForToast(page, `Compte rapproché · ajustement de ${formatMoney(1_00)}`)

  await expect(page.getByRole("button", { name: "Rapprochée" }).first()).toBeVisible()
  await open(page, "/accounts")
  await expect(accountLink(page, "Compte courant")).toContainText("rapproché le")
})

test("closes an account, then deletes it after confirming", async ({ page }) => {
  await open(page, "/accounts?new=true")
  const create = page.getByRole("dialog", { name: "Nouveau compte" })
  await create.getByLabel("Nom").fill("Compte vacances")
  await create.getByLabel("Solde actuel").fill("0")
  await create.getByRole("button", { name: "Créer" }).click()
  await waitForToast(page, "Compte créé")
  await expect(page).toHaveURL(/\/accounts\/[^/?]+$/)

  await page.getByRole("button", { name: "Actions du compte" }).click()
  await page.getByRole("menuitem", { name: "Clôturer le compte" }).click()
  await waitForToast(page, "Compte mis à jour")
  await open(page, "/accounts")
  await expect(page.getByRole("region", { name: "Clôturés" })).toContainText("Compte vacances")
  await expect(page.getByRole("region", { name: "Budget", exact: true })).not.toContainText("Compte vacances")

  await accountLink(page, "Compte vacances").click()
  await page.getByRole("button", { name: "Actions du compte" }).click()
  await page.getByRole("menuitem", { name: "Supprimer le compte" }).click()
  const confirm = page.getByRole("dialog", { name: /^Supprimer « Compte vacances »/ })
  await confirm.getByRole("button", { name: "Annuler" }).click()
  await expect(confirm).toHaveCount(0)
  await page.getByRole("button", { name: "Actions du compte" }).click()
  await page.getByRole("menuitem", { name: "Supprimer le compte" }).click()
  await page.getByTestId("confirm-dialog-confirm").click()
  await waitForToast(page, "Compte supprimé")
  await expect(page).toHaveURL(/\/accounts$/)
  await expect(page.getByRole("main").getByText("Compte vacances")).toHaveCount(0)
})

test("edits an account from its sidebar link's right click menu", async ({ page }) => {
  await open(page, "/budget")
  const sidebar = page.getByRole("complementary").first()
  await sidebar.getByRole("link", { name: /^Compte courant/ }).click({ button: "right" })
  await page.getByRole("menuitem", { name: "Modifier le compte" }).click()
  const dialog = page.getByRole("dialog", { name: "Modifier le compte" })
  await expect(dialog.getByLabel("Nom")).toHaveValue("Compte courant")
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
  await expect(page).toHaveURL(/\/budget/)
})
