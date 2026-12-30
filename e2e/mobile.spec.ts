import { expect, type Locator, type Page, test } from "@playwright/test"
import { formatMoney } from "../src/domain/money"
import { amountIn, CAPTURE_IMAGE, capturedRow, cents, holdCommands, inDays, open, pickInCommand, readAsCapture, visible, waitForToast } from "./helpers"

const tabs = [
  { name: "Accueil", url: /\/forecast/ },
  { name: "Budget", url: /\/budget/ },
  { name: "Compte", url: /\/accounts\/[^/?]+$/ },
  { name: "Échéances", url: /\/schedules/ },
  { name: "Plus", url: /\/more/ },
]

test("the tab bar reaches every section without horizontal scroll", async ({ page }) => {
  await open(page, "/budget")
  const nav = page.getByRole("navigation", { name: "Navigation" })
  for (const tab of tabs) {
    await nav.getByRole("link", { name: tab.name }).click()
    await expect(page).toHaveURL(tab.url)
    await expect(page.getByRole("main")).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  }
  await page.getByRole("link", { name: /Patrimoine/ }).click()
  await expect(page).toHaveURL(/\/wealth/)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test("the main tabs open without waiting for the server", async ({ page }) => {
  const asked: string[] = []
  page.on("request", (request) => asked.push(...Array.from((request.postData() ?? "").matchAll(/"tag":"(\w+)"/g), (match) => match[1]!)))
  await open(page, "/wealth")
  await expect.poll(() => asked, { timeout: 10_000 }).toEqual(expect.arrayContaining(["ListTransactions", "GetSchedules", "GetBudgetMonth"]))
  await page.waitForLoadState("networkidle")
  asked.length = 0
  const nav = page.getByRole("navigation", { name: "Navigation" })
  await nav.getByRole("link", { name: "Accueil" }).click()
  await expect(page.getByRole("region", { name: "Solde du mois" })).toBeVisible()
  await nav.getByRole("link", { name: "Compte" }).click()
  await expect(page.getByLabel("Rechercher une opération")).toBeVisible()
  await nav.getByRole("link", { name: "Échéances" }).click()
  await expect(page.getByText("Dépenses récurrentes par mois")).toBeVisible()
  await nav.getByRole("link", { name: "Budget" }).click()
  await expect(page.getByRole("main").getByRole("button", { name: /^Courses/ })).toBeVisible()
  expect(asked).toEqual([])
})

test("the account header switches to the other accounts", async ({ page }) => {
  await open(page, "/accounts")
  await page
    .getByRole("main")
    .getByRole("link", { name: /^Compte courant/ })
    .click()
  await page.getByRole("button", { name: "Changer de compte : Compte courant" }).click()
  await page.getByRole("navigation", { name: "Comptes" }).getByRole("link", { name: "Toutes les opérations" }).click()
  await expect(page).toHaveURL(/\/accounts\/all/)
  await expect(page.getByRole("navigation", { name: "Comptes" })).toHaveCount(0)
  await page.getByRole("button", { name: "Changer de compte : Toutes les opérations" }).click()
  await page.getByRole("navigation", { name: "Comptes" }).getByRole("link", { name: "Gérer les comptes" }).click()
  await expect(page).toHaveURL(/\/accounts$/)
})

test("the budget shows one to-budget chip and category rows", async ({ page }) => {
  await open(page, "/budget")
  await expect(visible(page.getByTestId("to-budget"))).toHaveCount(1)
  await expect(page.getByRole("main").getByText("Courses", { exact: true })).toBeVisible()
})

test("moves money from a category that is not overspent", async ({ page }) => {
  await open(page, "/budget")
  const restaurants = page.getByRole("main").getByRole("button", { name: /^Restaurants/ })
  const before = await restaurants.textContent()
  await page
    .getByRole("main")
    .getByRole("button", { name: /^Courses/ })
    .click()
  await visible(page.getByRole("button", { name: "Transférer…" })).click()
  const dialog = page.getByRole("dialog", { name: "Transférer depuis Courses" })
  await dialog.getByLabel("Montant").fill("10")
  await pickInCommand(page, dialog.getByRole("button", { name: "Une catégorie" }), "Restaurants", /^Restaurants/)
  const release = await holdCommands(page, ["MoveBudget"])
  await dialog.getByRole("button", { name: "Valider" }).click()
  await expect(dialog).toHaveCount(0)
  await expect(restaurants).not.toHaveText(before ?? "")
  const moved = await restaurants.textContent()
  await release(1)
  await waitForToast(page, "Budget mis à jour")
  await page.reload()
  await expect(restaurants).toHaveText(moved ?? "")
})

test("a budget amount shows at once, and is kept when the page is left before the server answers", async ({ page }) => {
  await open(page, "/budget")
  const restaurants = page.getByRole("main").getByRole("button", { name: /^Restaurants/ })
  await restaurants.click()
  const dialog = page.getByRole("dialog", { name: "Restaurants" })
  await dialog.getByLabel("Budget du mois").fill("123")
  const release = await holdCommands(page, ["SetBudgetAmount"])
  await dialog.getByRole("button", { name: "Enregistrer" }).click()
  await expect(dialog).toHaveCount(0)
  await expect(restaurants).toContainText("123")
  const nav = page.getByRole("navigation", { name: "Navigation" })
  await nav.getByRole("link", { name: "Échéances" }).click()
  await expect(page.getByRole("main").getByRole("heading", { name: "Échéances", exact: true })).toBeVisible()
  await release(1)
  await nav.getByRole("link", { name: "Budget" }).click()
  await expect(restaurants).toContainText("123")
  await page.reload()
  await expect(restaurants).toContainText("123")
})

test("wealth opens an asset in a sheet", async ({ page }) => {
  await open(page, "/wealth")
  // The backup spec replaced everything with an Actual export: only accounts are left.
  const account = page.getByRole("main").getByRole("button", { name: /^Compte courant/ })
  const value = await amountIn(account)
  await account.click()
  await expect(visible(page.getByTestId("asset-detail"))).toContainText("Valeur retenue")
  await expect(visible(page.getByTestId("asset-detail"))).toContainText(formatMoney(value, { decimals: 0 }))
})

test("enters an expense from the keypad", async ({ page }) => {
  await open(page, "/budget")
  await page.getByRole("button", { name: "Nouvelle opération" }).click()
  const sheet = page.getByRole("dialog", { name: "Nouvelle opération" })
  for (const key of ["1", "2", ",", "4", "0"]) await sheet.getByRole("button", { name: key, exact: true }).click()
  await expect(sheet).toContainText("12,40 €")
  await pickInCommand(page, sheet.getByRole("button", { name: "Choisir" }).first(), "Fleuriste", "Créer « Fleuriste »")
  await expect(sheet.getByRole("button", { name: "Depuis une photo" })).toHaveCount(0)
  await sheet.getByLabel("Note").fill("Pivoines")
  await sheet.getByRole("button", { name: "Ajouter", exact: true }).click()
  await waitForToast(page, "Opération ajoutée")
  await expect(sheet).toHaveCount(0)

  // The account tab opens the operations of the main account.
  await page.getByRole("navigation", { name: "Navigation" }).getByRole("link", { name: "Compte" }).click()
  await expect(page.getByRole("button", { name: "Changer de compte : Compte courant" })).toBeVisible()
  // Searching the note finds it: the note was saved with the operation.
  await page.getByLabel("Rechercher une opération").fill("Pivoines")
  await expect(page.getByRole("main").getByRole("button", { name: /^Fleuriste/ })).toBeVisible()
  await expect(page.getByRole("main").getByText("−12,40 €", { exact: true })).toBeVisible()
})

test("records the operations read on a capture", async ({ page }) => {
  await readAsCapture(page, [
    capturedRow({ amount: -14_62, payee: "Crêperie du Phare", label: "CB CREPERIE" }),
    capturedRow({ date: inDays(-1), amount: -5_38, payee: "Glacier du Phare", label: "CB GLACIER" }),
  ])
  await open(page, "/budget")
  await page.getByRole("button", { name: "Nouvelle opération" }).click()
  await page.getByRole("dialog", { name: "Nouvelle opération" }).locator("input[type=file]").setInputFiles(CAPTURE_IMAGE)
  const review = page.getByRole("dialog", { name: "2 opérations lues" })
  await expect(review.getByRole("button", { name: "Ajouter 2 opérations" })).toBeEnabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)

  await review.getByRole("checkbox", { name: /^Glacier du Phare/ }).click()
  await expect(review).toContainText("1 ligne décochée")
  await review.getByRole("button", { name: "Annuler" }).click()
  const confirm = page.getByRole("dialog", { name: "Abandonner la relecture ?" })
  await confirm.getByRole("button", { name: "Annuler" }).click()
  await expect(confirm).toHaveCount(0)

  await review.getByRole("button", { name: /^Corriger Crêperie/ }).click()
  await pickInCommand(page, review.getByRole("button", { name: "Catégorie" }), "Restaurants", /^Restaurants/)
  await review.getByRole("button", { name: "Ajouter 1 opération" }).click()
  await waitForToast(page, "1 opération ajoutée")
  await expect(review).toHaveCount(0)
  await page.getByRole("navigation", { name: "Navigation" }).getByRole("link", { name: "Compte" }).click()
  await page.getByLabel("Rechercher une opération").fill("du Phare")
  await expect(page.getByRole("main").getByRole("button", { name: /^Crêperie du Phare/ })).toBeVisible()
  await expect(page.getByRole("main").getByRole("button", { name: /^Glacier du Phare/ })).toHaveCount(0)
})

test("the + button adds what the page shows: to the open account, or a schedule", async ({ page }) => {
  await open(page, "/accounts")
  const other = page.getByRole("region", { name: "Budget", exact: true }).getByTestId("account-row").nth(1).getByRole("link")
  const name = (await other.locator("span").nth(1).innerText()).trim()
  await other.click()
  await expect(page.getByRole("button", { name: `Changer de compte : ${name}` })).toBeVisible()
  await page.getByRole("button", { name: "Nouvelle opération" }).click()
  const sheet = page.getByRole("dialog", { name: "Nouvelle opération" })
  await expect(sheet.getByRole("combobox")).toContainText(name)

  // In a browser's shorter page, the keypad stays whole and the button above it takes over.
  await page.setViewportSize({ width: 390, height: 620 })
  await expect(sheet.getByRole("button", { name: "Effacer" })).toBeInViewport({ ratio: 1 })
  await expect(sheet.getByRole("button", { name: "OK", exact: true })).toBeVisible()
  await expect(sheet.getByRole("button", { name: "Ajouter", exact: true })).toBeHidden()
  await sheet.getByRole("button", { name: "Annuler" }).click()

  await open(page, "/forecast")
  await page.getByRole("tab", { name, exact: true }).click()
  await expect(page).toHaveURL(/account=/)
  await page.getByRole("button", { name: "Nouvelle opération" }).click()
  await expect(sheet.getByRole("combobox")).toContainText(name)
  await sheet.getByRole("button", { name: "Annuler" }).click()

  await open(page, "/schedules")
  await page.getByRole("button", { name: "Ajouter une échéance" }).click()
  await expect(page.getByRole("dialog", { name: "Nouvelle échéance" })).toBeVisible()
})

test("the account header keeps the balance and the cleared balance in view while the operations scroll", async ({ page }) => {
  await open(page, "/accounts")
  await page
    .getByRole("main")
    .getByRole("link", { name: /^Compte courant/ })
    .click()
  const header = page.locator("header").filter({ hasText: "Compte courant" })
  await expect(header).toContainText(/Pointé\s+[−-]?[\d\s]+,\d\d\s€/)
  await page.mouse.wheel(0, 2000)
  await expect(header).toBeInViewport()
  await expect(header).toContainText("Pointé")
})

test("swiping an operation clears it, which moves the cleared balance", async ({ page }) => {
  await open(page, "/accounts")
  await page
    .getByRole("main")
    .getByRole("link", { name: /^Compte courant/ })
    .click()
  const header = page.locator("header").filter({ hasText: "Compte courant" })
  const clearedBalance = async () => cents((await header.getByText(/^Pointé/).innerText()).replace("Pointé", ""))
  const before = await clearedBalance()
  await page.getByLabel("Rechercher une opération").fill("Fleuriste")
  const row = page.getByRole("main").getByRole("button", { name: /^Fleuriste/ })
  const clear = page.getByRole("button", { name: "Pointer", exact: true })
  await expect(clear).toHaveCount(1)
  const box = await row.boundingBox()
  if (!box) throw new Error("Fleuriste row not laid out")
  // A real finger, through the DevTools protocol: the row follows pointer events, which synthetic touch events don't produce.
  const y = box.y + box.height / 2
  const cdp = await page.context().newCDPSession(page)
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: box.x + box.width - 10, y }] })
  for (const x of [box.x + box.width - 60, box.x + box.width - 140, box.x + box.width - 220])
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] })
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
  await cdp.detach()
  await clear.click()
  await expect.poll(clearedBalance).toBe(before - 1240)
})

/** Holds a real finger on `target`, through the DevTools protocol: Playwright has no long press. */
const longPress = async (page: Page, target: Locator) => {
  // What Playwright checks before a click: the finger must land on the target, not on a page still settling.
  await expect
    .poll(() =>
      target.evaluate((el) => {
        const r = el.getBoundingClientRect()
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
        return hit !== null && el.contains(hit)
      }),
    )
    .toBe(true)
  const box = await target.boundingBox()
  if (!box) throw new Error("target not laid out")
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const cdp = await page.context().newCDPSession(page)
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] })
  await page.waitForTimeout(700)
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
  await cdp.detach()
}

test("a long press opens a row's menu without opening the row", async ({ page }) => {
  await open(page, "/budget")
  await longPress(page, page.getByRole("main").getByRole("button", { name: /^Courses/ }))
  await expect(page.getByRole("menuitem", { name: "Remettre à zéro" })).toBeVisible()
  await expect(page.locator('[role="dialog"]')).toHaveCount(0)
  await page.getByRole("menuitem", { name: "Gestion de la catégorie" }).click()
  await expect(page.getByRole("menuitem", { name: "Modifier…" })).toBeVisible()
  await page.keyboard.press("Escape")
  await page.keyboard.press("Escape")
  await expect(page.getByRole("menu")).toHaveCount(0)

  await longPress(page, page.getByRole("main").getByText("Quotidien", { exact: true }))
  await page.getByRole("menuitem", { name: "Ajouter une catégorie…" }).click()
  await expect(page.getByRole("dialog", { name: "Nouvelle catégorie dans Quotidien" })).toBeVisible()
  await page.keyboard.press("Escape")

  await open(page, "/wealth")
  await longPress(page, page.getByRole("main").getByRole("button", { name: /^Compte courant/ }))
  await page.getByRole("menuitem", { name: "Voir les opérations" }).click()
  await expect(page).toHaveURL(/\/accounts\/[^/?]+$/)

  // Cleared by the swipe of the previous test.
  const header = page.locator("header").filter({ hasText: "Compte courant" })
  const clearedBalance = async () => cents((await header.getByText(/^Pointé/).innerText()).replace("Pointé", ""))
  const before = await clearedBalance()
  const rows = page.getByRole("main").getByRole("listitem")
  const search = page.getByLabel("Rechercher une opération")

  // The search takes the first row away while a finger holds it.
  const first = await rows.first().boundingBox()
  if (!first) throw new Error("First row not laid out")
  const cdp = await page.context().newCDPSession(page)
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: first.x + first.width / 2, y: first.y + first.height / 2 }] })
  await search.fill("Fleuriste")
  await page.waitForTimeout(700)
  await cdp.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] })
  await cdp.detach()
  await expect(rows).toHaveCount(1)
  await expect(page.getByRole("menu")).toHaveCount(0)

  await longPress(page, page.getByRole("main").getByRole("button", { name: /^Fleuriste/ }))
  await page.getByRole("menuitem", { name: "Dépointer" }).click()
  await expect.poll(clearedBalance).toBe(before + 1240)
  await expect(page.locator('[role="dialog"]')).toHaveCount(0)
})

test("toasts wait for an open dialog to close instead of covering its buttons", async ({ page }) => {
  await open(page, "/accounts")
  await page
    .getByRole("main")
    .getByRole("link", { name: /^Compte courant/ })
    .click()
  await page.getByRole("button", { name: "Nouvelle opération" }).click()
  const sheet = page.getByRole("dialog", { name: "Nouvelle opération" })
  for (const key of ["0", ",", "0", "3"]) await sheet.getByRole("button", { name: key, exact: true }).click()
  await sheet.getByLabel("Note").fill("Toast sous la fenêtre")
  await sheet.getByRole("button", { name: "Ajouter", exact: true }).click()
  await waitForToast(page, "Opération ajoutée")
  // The next entry starts from the "+" button: the toast leaves it uncovered.
  const fab = page.getByRole("button", { name: "Nouvelle opération" })
  expect(
    await fab.evaluate((el) => {
      const r = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + 4))
    }),
  ).toBe(true)

  // Opened while the toast is still up: the toast steps aside, then the undo offer shows once the dialog is gone.
  await page
    .getByRole("main")
    .getByRole("button", { name: /^Toast sous la fenêtre/ })
    .click()
  const editor = page.getByRole("dialog", { name: "Modifier l'opération" })
  await expect(editor).toBeVisible()
  // Checked once, not retried: the toast would end up gone on its own. And a CSS locator, as an
  // open dialog hides the rest of the page from role queries.
  expect(await page.locator('[role="status"]', { hasText: "Opération ajoutée" }).isVisible()).toBe(false)
  await editor.getByRole("button", { name: "Supprimer" }).click({ timeout: 1000 })
  await expect(editor).toHaveCount(0)
  await waitForToast(page, "1 opération supprimée")
  await expect(page.getByRole("status").getByRole("button", { name: "Annuler" })).toBeVisible()
})

test("a schedule booked at opening shows on the tabs loaded before it", async ({ page }) => {
  const payee = `Kiné ${Date.now()}`
  await open(page, "/schedules")
  await page.getByRole("button", { name: "Ajouter une échéance" }).click()
  const dialog = page.getByRole("dialog", { name: "Nouvelle échéance" })
  await dialog.getByLabel("Nom").fill(payee)
  await dialog.getByLabel("Montant").fill("50")
  await pickInCommand(page, dialog.getByRole("button", { name: "Bénéficiaire" }), payee, new RegExp(payee))
  await dialog.getByLabel("Première date", { exact: true }).fill(inDays(0))
  await dialog.getByRole("switch").first().click()
  await dialog.getByRole("button", { name: "Enregistrer" }).click()
  await waitForToast(page, "Échéance créée")

  // The worst order: the tabs' data is read before the booking, and arrives after it.
  let read = () => {}
  let booked = () => {}
  const tabsRead = new Promise<void>((resolve) => (read = resolve))
  const scheduleBooked = new Promise<void>((resolve) => (booked = resolve))
  await page.route(/\/rpc\/?$/, async (route) => {
    const body = route.request().postData() ?? ""
    if (body.includes('"SyncSchedules"')) {
      await tabsRead
      await route.fulfill({ response: await route.fetch() })
      booked()
    } else if (body.includes('"ListTransactions"')) {
      const response = await route.fetch()
      read()
      await scheduleBooked
      await route.fulfill({ response })
    } else await route.continue()
  })
  await open(page, "/forecast")
  await scheduleBooked
  await page.getByRole("navigation", { name: "Navigation" }).getByRole("link", { name: "Compte" }).click()
  // Only a booked operation opens from its row: one still planned shows the same name and amount.
  await expect(page.getByRole("main").getByRole("button", { name: new RegExp(`^${payee}`) })).toBeVisible()
})

test("a new operation shows at once, and can be edited, while the server is slow", async ({ page }) => {
  const payee = `Lent ${Date.now()}`
  await open(page, "/accounts")
  await page
    .getByRole("main")
    .getByRole("link", { name: /^Compte courant/ })
    .click()
  const add = page.getByRole("button", { name: "Nouvelle opération" })
  const sheet = page.getByRole("dialog", { name: "Nouvelle opération" })
  const row = page.getByRole("main").getByRole("button", { name: new RegExp(`^${payee}`) })
  await add.click()
  for (const key of ["1", ",", "2", "0"]) await sheet.getByRole("button", { name: key, exact: true }).click()
  await pickInCommand(page, sheet.getByRole("button", { name: "Choisir" }).first(), payee, `Créer « ${payee} »`)
  const release = await holdCommands(page, ["CreateTransaction", "UpdateTransaction"])
  await sheet.getByRole("button", { name: "Ajouter", exact: true }).click()
  await expect(sheet).toHaveCount(0)
  await expect(row).toBeVisible()

  // The next one can be entered meanwhile, from an empty form.
  await add.click()
  await expect(sheet.locator('[aria-live="polite"]')).toContainText("0 €")
  await sheet.getByRole("button", { name: "Annuler" }).click()
  await expect(row).toBeVisible()

  await row.click()
  const editor = page.getByRole("dialog", { name: "Modifier l'opération" })
  await editor.getByLabel("Montant").fill("-3,40")
  await editor.getByRole("button", { name: "Enregistrer" }).click()
  await release(2)
  await expect(editor).toHaveCount(0)

  await page.reload()
  await expect(row).toHaveCount(1)
  await expect(page.getByRole("main").getByRole("listitem").filter({ hasText: payee })).toContainText("−3,40 €")
})

test("an operation the server did not save comes back in its form", async ({ page }) => {
  const payee = `Perdu ${Date.now()}`
  await open(page, "/accounts")
  await page
    .getByRole("main")
    .getByRole("link", { name: /^Compte courant/ })
    .click()
  const add = page.getByRole("button", { name: "Nouvelle opération" })
  const sheet = page.getByRole("dialog", { name: "Nouvelle opération" })
  const row = page.getByRole("main").getByRole("button", { name: new RegExp(`^${payee}`) })
  let fail = () => {}
  const held = new Promise<void>((resolve) => (fail = resolve))
  await page.route(/\/rpc\/?$/, async (route) => {
    if (!(route.request().postData() ?? "").includes('"CreateTransaction"')) return route.continue()
    await held
    await route.abort()
  })
  await add.click()
  for (const key of ["5", ",", "6", "0"]) await sheet.getByRole("button", { name: key, exact: true }).click()
  await pickInCommand(page, sheet.getByRole("button", { name: "Choisir" }).first(), payee, `Créer « ${payee} »`)
  await sheet.getByLabel("Note").fill("À ne pas perdre")
  await sheet.getByRole("button", { name: "Ajouter", exact: true }).click()
  await expect(row).toBeVisible()

  // Another one is being typed when the failure comes: it stays on screen, the failed one follows it.
  await add.click()
  await sheet.getByRole("button", { name: "9", exact: true }).click()
  fail()
  await waitForToast(page, "Connexion au serveur impossible")
  await expect(sheet).toHaveCount(1)
  await expect(sheet.locator('[aria-live="polite"]')).toContainText("9 €")
  await sheet.getByRole("button", { name: "Annuler" }).click()

  await expect(sheet.locator('[aria-live="polite"]')).toContainText("5,60 €")
  await expect(sheet.getByRole("button", { name: payee })).toBeVisible()
  await expect(sheet.getByLabel("Note")).toHaveValue("À ne pas perdre")
  await page.unroute(/\/rpc\/?$/)
  await sheet.getByRole("button", { name: "Ajouter", exact: true }).click()
  await waitForToast(page, "Opération ajoutée")
  await page.reload()
  await expect(row).toHaveCount(1)
})

test("an edit the server did not save comes back in its editor", async ({ page }) => {
  const payee = `Édité ${Date.now()}`
  await open(page, "/accounts")
  await page
    .getByRole("main")
    .getByRole("link", { name: /^Compte courant/ })
    .click()
  const sheet = page.getByRole("dialog", { name: "Nouvelle opération" })
  await page.getByRole("button", { name: "Nouvelle opération" }).click()
  await sheet.getByRole("button", { name: "8", exact: true }).click()
  await pickInCommand(page, sheet.getByRole("button", { name: "Choisir" }).first(), payee, `Créer « ${payee} »`)
  await sheet.getByRole("button", { name: "Ajouter", exact: true }).click()
  await waitForToast(page, "Opération ajoutée")

  const row = page.getByRole("main").getByRole("button", { name: new RegExp(`^${payee}`) })
  const line = page.getByRole("main").getByRole("listitem").filter({ hasText: payee })
  const editor = page.getByRole("dialog", { name: "Modifier l'opération" })
  let fail = () => {}
  const held = new Promise<void>((resolve) => (fail = resolve))
  await page.route(/\/rpc\/?$/, async (route) => {
    if (!(route.request().postData() ?? "").includes('"UpdateTransaction"')) return route.continue()
    await held
    await route.abort()
  })
  await row.click()
  await editor.getByLabel("Montant").fill("-9,10")
  await editor.getByLabel("Note").fill("À garder")
  await editor.getByRole("button", { name: "Enregistrer" }).click()
  await expect(editor).toHaveCount(0)
  await expect(line).toContainText("−9,10 €")

  // The same operation is open again when the failure comes: that editor stays, the failed edit follows it.
  await row.click()
  await editor.getByLabel("Montant").fill("-1")
  fail()
  await waitForToast(page, "Connexion au serveur impossible")
  await expect(editor.getByLabel("Montant")).toHaveValue("-1")
  await editor.getByRole("button", { name: "Annuler" }).click()

  await expect(editor.getByLabel("Montant")).toHaveValue("-9,10")
  await expect(editor.getByLabel("Note")).toHaveValue("À garder")
  await page.unroute(/\/rpc\/?$/)
  await editor.getByRole("button", { name: "Enregistrer" }).click()
  await waitForToast(page, "Opération modifiée")
  await expect(editor).toHaveCount(0)
  await page.reload()
  await expect(line).toContainText("−9,10 €")
})

test("a double tap books one late schedule, and moves it on at once", async ({ page }) => {
  await open(page, "/schedules")
  const names = [`Loyer A ${Date.now()}`, `Loyer B ${Date.now()}`]
  for (const name of names) {
    await page.getByRole("button", { name: "Ajouter une échéance" }).click()
    const dialog = page.getByRole("dialog", { name: "Nouvelle échéance" })
    await dialog.getByLabel("Nom").fill(name)
    await dialog.getByLabel("Montant").fill("50")
    await dialog.getByLabel("Première date", { exact: true }).fill(inDays(-1))
    await dialog.getByRole("button", { name: "Enregistrer" }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByTestId("schedule-row").filter({ hasText: name })).toBeVisible()
  }
  let posts = 0
  page.on("request", (request) => {
    if ((request.postData() ?? "").includes('"PostSchedule"')) posts++
  })
  const late = page
    .getByRole("region", { name: "En retard" })
    .getByTestId("schedule-row")
    .filter({ hasText: /Loyer [AB]/ })
  await expect(late).toHaveCount(2)
  const release = await holdCommands(page, ["PostSchedule"])
  await late.first().getByRole("button", { name: "Enregistrer" }).dblclick()
  await expect(late).toHaveCount(1)
  await release(1)
  await waitForToast(page, "Opération enregistrée")
  await page.reload()
  await expect(late).toHaveCount(1)
  expect(posts).toBe(1)
})

test("a schedule's dialog closes without waiting for the page to reload its data", async ({ page }) => {
  await open(page, "/schedules")
  const name = `Assurance ${Date.now()}`
  await page.getByRole("button", { name: "Ajouter une échéance" }).click()
  const dialog = page.getByRole("dialog", { name: "Nouvelle échéance" })
  await dialog.getByLabel("Nom").fill(name)
  await dialog.getByLabel("Montant").fill("50")
  const release = await holdCommands(page, ["GetSchedules"])
  await dialog.getByRole("button", { name: "Enregistrer" }).click()
  // Well under the 5 seconds a dialog may wait for that data.
  await expect(dialog).toHaveCount(0, { timeout: 2_000 })
  await release(1)
  await expect(page.getByTestId("schedule-row").filter({ hasText: name })).toBeVisible()
})

test("splits an operation while entering it on a phone", async ({ page }) => {
  await open(page, "/accounts")
  await page
    .getByRole("main")
    .getByRole("link", { name: /^Compte courant/ })
    .click()
  await page.getByRole("button", { name: "Nouvelle opération" }).click()
  const sheet = page.getByRole("dialog", { name: "Nouvelle opération" })
  for (const key of ["3", "0"]) await sheet.getByRole("button", { name: key, exact: true }).click()
  await sheet.getByLabel("Note").fill("Courses du samedi")
  await sheet.getByRole("button", { name: "Ventiler" }).click()
  await sheet.getByLabel("Montant ligne 1").fill("20")
  await expect(sheet).toContainText("Reste 10,00 € à répartir")
  await expect(sheet.getByRole("button", { name: "Ajouter", exact: true })).toBeDisabled()
  await sheet.getByLabel("Montant ligne 2").fill("10")
  await expect(sheet).toContainText("Équilibrée")
  await sheet.getByRole("button", { name: "Ajouter", exact: true }).click()
  await waitForToast(page, "Opération ajoutée")
  await expect(sheet).toHaveCount(0)

  await page.getByLabel("Rechercher une opération").fill("Courses du samedi")
  await expect(page.getByRole("main").getByText("−30,00 €", { exact: true })).toBeVisible()
  await expect(page.getByRole("main").getByRole("button", { name: /^Courses du samedi.*Ventilée/ })).toBeVisible()
})
