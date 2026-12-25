import { expect, type Page, test } from "@playwright/test"
import { firstDay, formatDayInput, formatDayLong, monthOf } from "../src/domain/dates"
import { holdCommands, hydrated, inDays, open, pickInCommand, visible, waitForToast } from "./helpers"

test.describe.configure({ mode: "serial" })

test("starts from an empty budget with the starter categories", async ({ page }) => {
  await open(page, "/budget")
  await page.getByRole("button", { name: "Créer les catégories types" }).click()
  await expect(page.getByRole("table", { name: "Budget du mois" })).toBeVisible()
  await expect(page.getByRole("button", { name: /^Budget Courses/ })).toBeVisible()
})

test("creates an account with its opening balance", async ({ page }) => {
  await open(page, "/accounts?new=true")
  const dialog = page.getByRole("dialog", { name: "Nouveau compte" })
  await dialog.getByLabel("Nom").fill("Compte joint")
  await dialog.getByLabel("Solde actuel").fill("1500")
  await dialog.getByRole("button", { name: "Créer" }).click()
  await waitForToast(page, "Compte créé")
  await expect(page).toHaveURL(/\/accounts\/[^/?]+$/)
  await open(page, "/accounts")
  await expect(page.getByRole("link", { name: /Compte joint 1 opération 1 500,00 €/ })).toBeVisible()
})

test("enters an expense and updates the balance", async ({ page }) => {
  await open(page, "/accounts")
  await page
    .getByRole("main")
    .getByRole("link", { name: /Compte joint/ })
    .click()
  await page.getByRole("button", { name: "Opération", exact: true }).click()

  const dialog = page.getByRole("dialog", { name: "Nouvelle opération" })
  await dialog.getByLabel("Montant").fill("42,50")
  await pickInCommand(page, dialog.getByRole("button", { name: "Bénéficiaire" }), "Boulangerie", "Créer « Boulangerie »")
  await pickInCommand(page, dialog.getByRole("button", { name: "Catégorie" }), "Courses", /^Courses/)
  // The e2e server has no AI key: reading a document is not offered.
  await expect(dialog.getByRole("button", { name: /Déposer une facture/ })).toHaveCount(0)
  const release = await holdCommands(page, ["CreateTransaction"])
  await dialog.getByRole("button", { name: "Ajouter" }).click()

  // Shown before the server answers, with the balance that follows.
  const row = page.getByTestId("tx-row").filter({ hasText: "Boulangerie" })
  await expect(dialog).toHaveCount(0)
  await expect(row).toContainText("Courses")
  await expect(row).toContainText("−42,50 €")
  await expect(row).toContainText("1 457,50 €")
  await release(1)
  await expect(page.getByRole("main").getByRole("group", { name: "Aujourd'hui" })).toContainText("1 457,50 €")
})

test("Tab from the amount opens the payee search, then the category search while it is empty", async ({ page }) => {
  await open(page, "/accounts")
  await page
    .getByRole("main")
    .getByRole("link", { name: /Compte joint/ })
    .click()
  await page.getByRole("button", { name: "Opération", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Nouvelle opération" })
  await dialog.getByLabel("Montant").fill("7")
  await page.keyboard.press("Tab")
  await page.keyboard.type("Primeur")
  await page.getByRole("option", { name: "Créer « Primeur »" }).click()
  await expect(dialog.getByRole("button", { name: "Primeur" })).toBeFocused()
  await page.keyboard.press("Tab")
  await page.keyboard.type("Courses")
  await page.keyboard.press("Enter")
  await expect(dialog.getByRole("button", { name: "Courses" })).toBeFocused()
  // The category is filled: Tab moves on instead of opening it again.
  await page.keyboard.press("Shift+Tab")
  await page.keyboard.press("Tab")
  await expect(page.getByRole("option")).toHaveCount(0)
  await expect(dialog.getByRole("button", { name: "Courses" })).toBeFocused()
  await page.keyboard.press("Escape")
})

test("Enter after a few letters picks the payee they match instead of creating one", async ({ page }) => {
  await open(page, "/accounts")
  await page
    .getByRole("main")
    .getByRole("link", { name: /Compte joint/ })
    .click()
  // A slow list of payees must not leave "Créer" as the only choice, which Enter would then pick.
  const release = await holdCommands(page, ["GetPayeeNames"])
  await page.getByRole("button", { name: "Opération", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Nouvelle opération" })
  await dialog.getByLabel("Montant").fill("3")
  await page.keyboard.press("Tab")
  await page.keyboard.type("Boulang")
  await expect(page.getByText("Chargement…")).toBeVisible()
  await release(1)
  await expect(page.getByRole("option").last()).toHaveText("Créer « Boulang »")
  await page.keyboard.press("Enter")
  await expect(dialog.getByRole("button", { name: "Boulangerie" })).toBeFocused()
  await page.keyboard.press("Escape")
})

test("budgets a category from the month view", async ({ page }) => {
  await open(page, "/budget")
  const toBudget = visible(page.getByTestId("to-budget"))
  await expect(toBudget).toContainText("1 500,00 €")

  // The write is held back: the row and what is left to budget must not wait for the server.
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  const isBudgetWrite = (body: string | null) => body?.includes('"SetBudgetAmount"') ?? false
  await page.route(/\/rpc\/?$/, async (route) => {
    if (isBudgetWrite(route.request().postData())) await held
    await route.continue()
  })
  await page.getByRole("button", { name: /^Budget Courses/ }).click()
  await page.getByRole("textbox", { name: "Budget Courses" }).fill("200")
  await page.getByRole("textbox", { name: "Budget Courses" }).press("Enter")

  const courses = page.getByRole("row").filter({ has: page.getByRole("link", { name: "Courses", exact: true }) })
  const available = courses.getByRole("button", { name: "Disponible Courses" })
  await expect(courses).toContainText("200,00 €")
  await expect(available).toHaveText("157,50 €")
  await expect(toBudget).toContainText("1 300,00 €")

  const saved = page.waitForResponse((response) => /\/rpc\/?$/.test(response.url()) && isBudgetWrite(response.request().postData()))
  release()
  await saved
  await page.unroute(/\/rpc\/?$/)
  await page.reload()
  await hydrated(page)
  await expect(available).toHaveText("157,50 €")
  await expect(toBudget).toContainText("1 300,00 €")

  // An operator first applies to the amount already budgeted instead of replacing it.
  const budgeted = page.getByRole("button", { name: /^Budget Courses/ })
  await budgeted.click()
  await page.getByRole("textbox", { name: "Budget Courses" }).fill("+50")
  await page.getByRole("textbox", { name: "Budget Courses" }).press("Escape")
  await expect(budgeted).toHaveText("200,00 €")
  await budgeted.click()
  await page.getByRole("textbox", { name: "Budget Courses" }).fill("+50")
  await page.getByRole("textbox", { name: "Budget Courses" }).press("Enter")
  await expect(budgeted).toHaveText("250,00 €")
  await expect(available).toHaveText("207,50 €")
  await budgeted.click()
  await page.getByRole("textbox", { name: "Budget Courses" }).fill("-50")
  await page.getByRole("textbox", { name: "Budget Courses" }).press("Enter")
  await expect(budgeted).toHaveText("200,00 €")
  await expect(toBudget).toContainText("1 300,00 €")
})

test("shows what a schedule needs in the budget and budgets it", async ({ page }) => {
  await open(page, "/schedules")
  await page.getByRole("button", { name: "Nouvelle échéance" }).first().click()
  const dialog = page.getByRole("dialog", { name: "Nouvelle échéance" })
  await dialog.getByLabel("Nom").fill("Box")
  await dialog.getByLabel("Montant").fill("30")
  await pickInCommand(page, dialog.getByRole("button", { name: "Catégorie" }), "Internet", /^Internet/)
  await dialog.getByLabel("Première date", { exact: true }).fill(inDays(0))
  await dialog.getByLabel("Fin (optionnel)").fill(inDays(70))
  await dialog.getByRole("button", { name: "Enregistrer" }).click()
  await waitForToast(page, "Échéance créée")
  await expect(page.getByTestId("schedule-row").filter({ hasText: "Box" })).toContainText(/reste \d+ × 30,00\s€/)

  await open(page, "/budget")
  await page.getByRole("button", { name: /^Prévu Internet : 30,00\s€/ }).click()
  await page.getByRole("button", { name: /^Budgéter 30,00\s€/ }).click()
  await expect(page.getByRole("button", { name: /^Budget Internet/ })).toHaveText(/^30,00\s€$/)
})

const openJointAccount = async (page: Page) => {
  await open(page, "/accounts")
  await page
    .getByRole("main")
    .getByRole("link", { name: /Compte joint/ })
    .click()
  await expect(page.getByTestId("tx-row").first()).toBeVisible()
}

test("deletes an operation and brings it back from the toast", async ({ page }) => {
  await openJointAccount(page)
  const row = page.getByTestId("tx-row").filter({ hasText: "Boulangerie" })
  await row.hover()
  await row.getByRole("button", { name: "Actions" }).click()
  await page.getByRole("menuitem", { name: "Supprimer" }).click()
  const deleted = page.getByRole("status").filter({ hasText: "1 opération supprimée" })
  await expect(deleted).toBeVisible()
  await expect(row).toHaveCount(0)
  await deleted.getByRole("button", { name: "Annuler" }).click()
  await waitForToast(page, "Suppression annulée")
  await expect(row).toContainText("−42,50 €")
})

test("deletes a selection without asking and brings it back from the toast", async ({ page }) => {
  await openJointAccount(page)
  const row = page.getByTestId("tx-row").filter({ hasText: "Boulangerie" })
  await row.getByRole("checkbox", { name: "Sélectionner" }).click()
  await page.getByRole("button", { name: "Supprimer", exact: true }).click()
  const deleted = page.getByRole("status").filter({ hasText: "1 opération supprimée" })
  await expect(row).toHaveCount(0)
  await deleted.getByRole("button", { name: "Annuler" }).click()
  await waitForToast(page, "Suppression annulée")
  await expect(row).toContainText("−42,50 €")
})

test("opens a category's and an operation's actions with a right click", async ({ page }) => {
  await open(page, "/budget")
  const courses = page.getByTestId("category-row-Courses")
  await courses.click({ button: "right" })
  await expect(page.getByRole("menuitem", { name: "Remettre à zéro" })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("menu")).toHaveCount(0)

  // A text field keeps the browser's own menu, for copy and paste.
  await page.getByRole("button", { name: /^Budget Courses/ }).click()
  await page.getByRole("textbox", { name: "Budget Courses" }).click({ button: "right" })
  // Our menu would take the focus, which closes the field.
  await expect(page.getByRole("textbox", { name: "Budget Courses" })).toBeFocused()
  await expect(page.getByRole("menu")).toHaveCount(0)
  await page.getByRole("textbox", { name: "Budget Courses" }).press("Escape")

  await courses.click({ button: "right" })
  await page.getByRole("menuitem", { name: "Voir les opérations" }).click()
  await expect(page).toHaveURL(/\/accounts\/all\?.*categoryId=/)

  const row = page.getByTestId("tx-row").filter({ hasText: "Boulangerie" })
  await row.click({ button: "right" })
  await page.getByRole("menuitem", { name: "Supprimer" }).click()
  const deleted = page.getByRole("status").filter({ hasText: "1 opération supprimée" })
  await expect(row).toHaveCount(0)
  await deleted.getByRole("button", { name: "Annuler" }).click()
  await waitForToast(page, "Suppression annulée")
  await expect(row).toContainText("−42,50 €")
})

test("manages categories and groups from the budget's right click menus", async ({ page }) => {
  await open(page, "/budget")
  const categoryOrder = () => page.locator("[data-testid^='category-row-']").evaluateAll((rows) => rows.map((r) => r.getAttribute("data-testid")!.slice(13)))
  const manage = async (name: string, action: string) => {
    await page.getByTestId(`category-row-${name}`).click({ button: "right" })
    await page.getByRole("menuitem", { name: "Gestion de la catégorie" }).click()
    await page.getByRole("menuitem", { name: action }).click()
  }

  await page
    .getByRole("row")
    .filter({ hasText: /^Quotidien/ })
    .click({ button: "right" })
  await page.getByRole("menuitem", { name: "Ajouter une catégorie…" }).click()
  const create = page.getByRole("dialog", { name: "Nouvelle catégorie dans Quotidien" })
  await create.getByLabel("Nom").fill("Cadeaux")
  await create.getByRole("button", { name: "Créer" }).click()
  await waitForToast(page, "Catégorie créée")
  await expect.poll(categoryOrder).toEqual(expect.arrayContaining(["Santé", "Cadeaux"]))
  const before = await categoryOrder()
  expect(before.indexOf("Cadeaux")).toBe(before.indexOf("Santé") + 1)

  await manage("Cadeaux", "Monter")
  await expect.poll(async () => (await categoryOrder()).indexOf("Cadeaux")).toBe(before.indexOf("Santé"))

  await manage("Cadeaux", "Modifier…")
  const edit = page.getByRole("dialog", { name: "Modifier la catégorie" })
  await edit.getByLabel("Nom").fill("Fêtes")
  await edit.getByRole("combobox", { name: "Groupe" }).click()
  await page.getByRole("option", { name: "Loisirs" }).click()
  await edit.getByRole("button", { name: "Enregistrer" }).click()
  await expect(edit).toHaveCount(0)
  await expect(page.getByTestId("category-row-Cadeaux")).toHaveCount(0)
  await expect(page.getByTestId("category-row-Fêtes")).toBeVisible()

  await page
    .getByRole("row")
    .filter({ hasText: /^Loisirs/ })
    .click({ button: "right" })
  await page.getByRole("menuitem", { name: "Renommer le groupe…" }).click()
  const rename = page.getByRole("dialog", { name: "Renommer le groupe" })
  await rename.getByLabel("Nom").fill("Détente")
  await rename.getByLabel("Nom").press("Enter")
  await expect(page.getByRole("row").filter({ hasText: /^Détente/ })).toBeVisible()

  await manage("Fêtes", "Supprimer…")
  await page.getByTestId("confirm-dialog-confirm").click()
  await waitForToast(page, "Supprimé")
  await expect(page.getByTestId("category-row-Fêtes")).toHaveCount(0)
})

test("plans an operation dated after today as a schedule, outside today's balance", async ({ page }) => {
  await openJointAccount(page)
  await page.getByRole("button", { name: "Opération", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Nouvelle opération" })
  await dialog.getByLabel("Montant").fill("10")
  await pickInCommand(page, dialog.getByRole("button", { name: "Bénéficiaire" }), "Pressing", "Créer « Pressing »")
  await dialog.getByLabel("Date").fill(inDays(3))
  await expect(dialog.getByText("Sera créée comme échéance")).toBeVisible()
  await dialog.getByRole("button", { name: "Créer l'échéance" }).click()
  await waitForToast(page, "Échéance créée pour le")

  await expect(page.getByRole("main").getByRole("group", { name: "Aujourd'hui" })).toContainText("1 457,50 €")
  await expect(page.getByTestId("tx-row").filter({ hasText: "Pressing" })).toHaveCount(0)
  const line = page.getByTestId("scheduled-row").filter({ hasText: "Pressing" })
  await expect(line).toContainText("Échéance")
  await expect(line).toContainText("−10,00 €")
})

test("moves an operation to another day from the register, and into a schedule after today", async ({ page }) => {
  await openJointAccount(page)
  await page.getByRole("button", { name: "Opération", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Nouvelle opération" })
  await dialog.getByLabel("Montant").fill("5")
  await pickInCommand(page, dialog.getByRole("button", { name: "Bénéficiaire" }), "Cordonnier", "Créer « Cordonnier »")
  await dialog.getByRole("button", { name: "Ajouter" }).click()
  await waitForToast(page, "Opération ajoutée")

  const row = page.getByTestId("tx-row").filter({ hasText: "Cordonnier" })
  const yesterday = inDays(-1)
  await row.getByTitle(formatDayLong(inDays(0))).click()
  await page.getByRole("dialog").getByLabel("Date").fill(formatDayInput(yesterday))
  await page.keyboard.press("Enter")
  await expect(page.getByRole("dialog")).toHaveCount(0)

  await row.getByTitle(formatDayLong(yesterday)).click()
  await expect(page.getByRole("dialog").getByLabel("Date")).toHaveValue(formatDayInput(yesterday))
  await page
    .getByRole("dialog")
    .getByLabel("Date")
    .fill(formatDayInput(inDays(3)))
  await page.keyboard.press("Enter")
  await waitForToast(page, "Opération transformée en échéance du")
  await expect(row).toHaveCount(0)
  await expect(page.getByTestId("scheduled-row").filter({ hasText: "Cordonnier" })).toContainText("−5,00 €")
})

test("plans a one-off schedule and shows it in the register and the account forecast", async ({ page }) => {
  await open(page, "/schedules")
  await page.getByRole("button", { name: "Nouvelle échéance" }).first().click()
  const dialog = page.getByRole("dialog", { name: "Nouvelle échéance" })
  await dialog.getByLabel("Nom").fill("Dentiste")
  await dialog.getByLabel("Montant").fill("60")
  await dialog.getByRole("combobox", { name: "Fréquence" }).click()
  await page.getByRole("option", { name: "Une seule fois" }).click()
  await expect(dialog.getByText("Fin (optionnel)")).toHaveCount(0)
  await dialog.getByLabel("Date", { exact: true }).fill(inDays(2))
  await dialog.getByRole("button", { name: "Enregistrer" }).click()
  await waitForToast(page, "Échéance créée")

  await openJointAccount(page)
  const line = page.getByTestId("scheduled-row").filter({ hasText: "Dentiste" })
  await expect(line).toContainText("Échéance")
  await expect(line).toContainText("−60,00 €")
  await page.getByLabel("Rechercher une opération").fill("Pressing")
  await expect(line).toHaveCount(0)
  await page.getByLabel("Rechercher une opération").fill("")

  await open(page, "/forecast")
  const tabs = page.getByRole("tablist", { name: "Compte" })
  await expect(tabs.getByRole("tab", { name: "Compte joint" })).toHaveAttribute("aria-selected", "true")
  await expect(page.getByText(/Seules les échéances et les opérations déjà saisies sont comptées/)).toBeVisible()
  await expect(tabs.getByRole("tab").last()).toHaveText("Tous")
  await tabs.getByRole("tab", { name: "Tous" }).click()
  await expect(page).toHaveURL(/account=all/)
  await expect(page.getByText("Comptes inclus : Compte joint")).toBeVisible()
})

test("edits an operation's payee, category and amount in place, and opens its actions, from the register", async ({ page }) => {
  await openJointAccount(page)
  await page.getByRole("button", { name: "Opération", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Nouvelle opération" })
  await dialog.getByLabel("Montant").fill("7")
  await pickInCommand(page, dialog.getByRole("button", { name: "Bénéficiaire" }), "Fleuriste", "Créer « Fleuriste »")
  await dialog.getByRole("button", { name: "Ajouter" }).click()
  await waitForToast(page, "Opération ajoutée")

  const row = page.getByTestId("tx-row").filter({ hasText: "Fleuriste" })
  await pickInCommand(page, row.getByRole("button", { name: "Fleuriste", exact: true }), "Jardinerie", "Créer « Jardinerie »")
  const renamed = page.getByTestId("tx-row").filter({ hasText: "Jardinerie" })
  await expect(renamed).toHaveCount(1)
  await expect(renamed.getByRole("button", { name: "Jardinerie", exact: true })).toBeFocused()

  await pickInCommand(page, renamed.getByRole("button", { name: "À catégoriser", exact: true }), "Courses", /^Courses/)
  await expect(renamed.getByRole("button", { name: "Courses", exact: true })).toBeVisible()

  await renamed.getByRole("button", { name: "−7,00 €", exact: true }).click()
  await expect(renamed.getByLabel("Montant")).toBeFocused()
  await renamed.getByLabel("Montant").fill("-9")
  await page.keyboard.press("Enter")
  await expect(renamed.getByRole("button", { name: "−9,00 €", exact: true })).toBeFocused()

  await renamed.hover()
  await renamed.getByRole("button", { name: /^Actions Jardinerie/ }).click()
  await expect(page.getByRole("menu")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("menu")).toHaveCount(0)
  await expect(renamed.getByRole("button", { name: /^Actions Jardinerie/ })).toBeFocused()
})

test("saves the short date typed just before pressing Enter", async ({ page }) => {
  await openJointAccount(page)
  await page.getByRole("button", { name: "Opération", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Nouvelle opération" })
  await dialog.getByLabel("Montant").fill("3")
  await pickInCommand(page, dialog.getByRole("button", { name: "Bénéficiaire" }), "Kiosque", "Créer « Kiosque »")
  await dialog.getByLabel("Date").fill("1")
  await dialog.getByLabel("Date").press("Enter")
  await expect(dialog).toHaveCount(0)
  await expect(
    page
      .getByTestId("tx-row")
      .filter({ hasText: "Kiosque" })
      .getByTitle(formatDayLong(firstDay(monthOf(inDays(0))))),
  ).toBeVisible()
})

test("keeps an amount on screen while another budget change refreshes the month before it is saved", async ({ page }) => {
  await open(page, "/budget")
  const budgeted = page.getByRole("button", { name: /^Budget Transport/ })
  const release = await holdCommands(page, ["SetBudgetAmount"])
  await budgeted.click()
  await page.getByRole("textbox", { name: "Budget Transport" }).fill("80")
  await page.getByRole("textbox", { name: "Budget Transport" }).press("Enter")
  await expect(budgeted).toHaveText("80,00 €")

  // Saved while the amount is held back: a refresh of the month now would read it without the amount.
  const carried = page.waitForResponse((response) => /\/rpc\/?$/.test(response.url()) && (response.request().postData() ?? "").includes('"SetBudgetCarryover"'))
  await page.getByRole("button", { name: /^Disponible Santé/ }).click()
  await page.getByRole("switch", { name: "Reporter le dépassement" }).click()
  await carried
  await page.keyboard.press("Escape")
  await expect(budgeted).toHaveText("80,00 €")

  await release(1)
  await open(page, "/budget")
  await expect(budgeted).toHaveText("80,00 €")
  const sante = page.getByRole("row").filter({ has: page.getByRole("link", { name: "Santé", exact: true }) })
  await expect(sante.getByTitle("Le dépassement est reporté sur le mois suivant")).toBeVisible()
})

test("empties the month after the amounts typed just before, even while the server is slow", async ({ page }) => {
  await open(page, "/budget")
  const budgeted = page.getByRole("button", { name: /^Budget Transport/ })
  const input = page.getByRole("textbox", { name: "Budget Transport" })

  // The second amount waits behind the first one, which is held back: the reset must wait behind both.
  const release = await holdCommands(page, ["SetBudgetAmount", "FillBudget"])
  for (const amount of ["100", "150"]) {
    await budgeted.click()
    await input.fill(amount)
    await input.press("Enter")
  }
  await page.getByRole("button", { name: "Remplir le budget" }).click()
  await page.getByRole("menuitem", { name: "Tout remettre à zéro" }).click()
  await release(3)
  await waitForToast(page, /mises? à jour/)

  await open(page, "/budget")
  await expect(budgeted).toHaveText("0,00 €")
})
