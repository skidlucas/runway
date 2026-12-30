import { expect, type Page, test } from "@playwright/test"
import { accountBalance, CAPTURE_IMAGE, capturedRow, holdCommands, inDays, openAccount, pickInCommand, readAsCapture, waitForToast } from "./helpers"

test.describe.configure({ mode: "serial" })

const ACCOUNT = "Compte courant"

const enter = async (page: Page, amount: string, payee: string) => {
  await openAccount(page, ACCOUNT)
  await page.getByRole("button", { name: "Opération", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Nouvelle opération" })
  await dialog.getByLabel("Montant").fill(amount)
  await pickInCommand(page, dialog.getByRole("button", { name: "Bénéficiaire" }), payee, `Créer « ${payee} »`)
  await pickInCommand(page, dialog.getByRole("button", { name: "Catégorie" }), "Restaurants", /^Restaurants/)
  await dialog.getByRole("button", { name: "Ajouter", exact: true }).click()
  await waitForToast(page, "Opération ajoutée")
}

const openCapture = async (page: Page, title: string) => {
  await openAccount(page, ACCOUNT)
  await page.getByRole("button", { name: "Opération", exact: true }).click()
  await page.getByRole("dialog", { name: "Nouvelle opération" }).locator("input[type=file]").setInputFiles(CAPTURE_IMAGE)
  const review = page.getByRole("dialog", { name: title })
  await expect(review).toBeVisible()
  return review
}

const bistro = capturedRow({ amount: -17_35, payee: "Bistro du Port", label: "CB BISTRO DU PORT" })
const grocer = capturedRow({ date: inDays(-1), amount: -23_41, payee: "Épicerie du Phare", label: "CB EPICERIE PHARE", pending: true })
const market = capturedRow({ date: inDays(-1), amount: -80_07, payee: "Halles du Quai", label: "CB HALLES QUAI" })
const undated = capturedRow({ date: null, amount: -6_60, payee: "Kiosque du Phare", label: "CB KIOSQUE" })
const upcoming = capturedRow({ date: inDays(3), amount: -31_90, payee: "Salle de Sport", label: "PRLV SALLE" })

test("records the operations read on a capture, once corrected, and clears the one already entered", async ({ page }) => {
  await enter(page, "17,35", "Bistro du Port")
  const balance = await accountBalance(page, ACCOUNT)
  await readAsCapture(page, [upcoming, bistro, grocer, market, undated], 1)
  const review = await openCapture(page, "5 opérations lues")
  const row = (name: string) => review.getByRole("listitem").filter({ hasText: name })

  await expect(review).toContainText("1 ligne illisible : à ajouter à la main")
  await expect(row("Bistro du Port")).toContainText("à pointer")
  await expect(row("Bistro du Port")).toContainText("non pointée")
  await expect(row("Salle de Sport")).toContainText("À ajouter une fois débitée.")
  await expect(row("Salle de Sport").getByRole("checkbox")).toBeDisabled()
  await expect(row("Épicerie du Phare")).toContainText("en attente")

  const submit = review.getByRole("button", { name: "Ajouter 3, pointer 1" })
  await expect(review).toContainText("1 ligne à compléter")
  await expect(review.getByRole("button", { name: "Ajouter 2, pointer 1" })).toBeDisabled()
  await row("Kiosque du Phare").getByRole("button", { name: "Compléter" }).click()
  await row("Kiosque du Phare").getByRole("textbox", { name: "Date" }).fill(inDays(-2).split("-").toReversed().join("/"))
  await page.keyboard.press("Tab")
  await expect(submit).toBeEnabled()

  await row("Épicerie du Phare")
    .getByRole("button", { name: /^Corriger/ })
    .click()
  await row("Épicerie du Phare").getByRole("textbox", { name: "Montant" }).fill("-24,41")
  await pickInCommand(page, row("Épicerie du Phare").getByRole("button", { name: "Catégorie" }), "Courses", /^Courses/)
  await expect(row("Épicerie du Phare")).toContainText("−24,41 €")

  await row("Halles du Quai")
    .getByRole("button", { name: /^Corriger/ })
    .click()
  await row("Halles du Quai").getByRole("button", { name: "Ventiler" }).click()
  await row("Halles du Quai").getByLabel("Montant ligne 1").fill("-50,07")
  await expect(submit).toBeDisabled()
  await row("Halles du Quai").getByLabel("Montant ligne 2").fill("-30")
  await pickInCommand(page, row("Halles du Quai").getByRole("button", { name: "Catégorie" }).last(), "Restaurants", /^Restaurants/)
  await submit.click()
  await waitForToast(page, "3 opérations ajoutées · 1 pointée")
  await expect(review).toHaveCount(0)

  const recorded = (name: string) => page.getByTestId("tx-row").filter({ hasText: name })
  await expect(recorded("Bistro du Port")).toHaveCount(1)
  await expect(recorded("Bistro du Port").getByRole("button", { name: "Pointée", exact: true })).toBeVisible()
  await expect(recorded("Épicerie du Phare")).toContainText("Courses")
  await expect(recorded("Épicerie du Phare").getByRole("button", { name: "Non pointée" })).toBeVisible()
  await expect(recorded("Halles du Quai")).toContainText("Ventilée (2)")
  await expect(recorded("Kiosque du Phare").getByRole("button", { name: "Pointée", exact: true })).toBeVisible()
  await expect(recorded("Salle de Sport")).toHaveCount(0)
  expect(await accountBalance(page, ACCOUNT)).toBe(balance - 24_41 - 80_07 - 6_60)
})

test("the same capture has nothing left to add, unless asked for", async ({ page }) => {
  await readAsCapture(page, [bistro, market])
  const review = await openCapture(page, "2 opérations lues")
  await expect(review.getByText("déjà là")).toHaveCount(2)
  await expect(review.getByRole("button", { name: "Rien à ajouter" })).toBeDisabled()
  await review.getByRole("checkbox", { name: /^Bistro du Port/ }).click()
  await expect(review).toContainText("Sera ajoutée quand même.")
  await expect(review.getByRole("button", { name: "Ajouter 1 opération" })).toBeEnabled()

  // Closing asks first once something was changed.
  await page.keyboard.press("Escape")
  const confirm = page.getByRole("dialog", { name: "Abandonner la relecture ?" })
  await expect(confirm).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(confirm).toHaveCount(0)
  await expect(review).toBeVisible()
  await review.getByRole("button", { name: "Annuler" }).last().click()
  await confirm.getByRole("button", { name: "Abandonner" }).click()
  await expect(review).toHaveCount(0)
})

test("an answer lost on the way is not recorded twice", async ({ page }) => {
  await readAsCapture(page, [capturedRow({ amount: -9_13, payee: "Librairie du Quai", label: "CB LIBRAIRIE" })])
  const review = await openCapture(page, "1 opération lue")
  let lost = 0
  await page.route(/\/rpc\/?$/, async (route) => {
    if (route.request().postDataJSON()?.tag !== "RecordCapture") return route.fallback()
    lost++
    await route.fetch()
    await route.abort()
  })
  await review.getByRole("button", { name: "Ajouter 1 opération" }).click()
  await expect(review.getByText("déjà là")).toBeVisible()
  await expect(review.getByRole("button", { name: "Rien à ajouter" })).toBeDisabled()
  expect(lost).toBe(1)
  await openAccount(page, ACCOUNT)
  await expect(page.getByTestId("tx-row").filter({ hasText: "Librairie du Quai" })).toHaveCount(1)
})

test("stays open and unchanged while the operations are being recorded", async ({ page }) => {
  await readAsCapture(page, [capturedRow({ amount: -7_77, payee: "Fleurs du Quai", label: "CB FLEURS" })])
  const review = await openCapture(page, "1 opération lue")
  const submit = review.getByRole("button", { name: "Ajouter 1 opération" })
  await expect(submit).toBeEnabled()
  const release = await holdCommands(page, ["RecordCapture"])
  await submit.click()
  await expect(review.getByRole("checkbox")).toBeDisabled()
  await page.keyboard.press("Escape")
  await expect(review).toBeVisible()
  await expect(page.getByRole("dialog", { name: "Abandonner la relecture ?" })).toHaveCount(0)
  await release(1)
  await waitForToast(page, "1 opération ajoutée")
  await expect(review).toHaveCount(0)
})

test("adds nothing until what is already recorded could be checked", async ({ page }) => {
  await readAsCapture(page, [capturedRow({ amount: -8_88, payee: "Cordonnier du Quai", label: "CB CORDONNIER" })])
  let failing = true
  await page.route(/\/rpc\/?$/, (route) => (failing && route.request().postDataJSON()?.tag === "GetRules" ? route.abort() : route.fallback()))
  const review = await openCapture(page, "1 opération lue")
  const warning = review.getByRole("alert").filter({ hasText: "Impossible de vérifier ce qui est déjà enregistré." })
  await expect(warning).toBeVisible()
  await expect(review.getByRole("button", { name: "Rien à ajouter" })).toBeDisabled()
  failing = false
  await warning.getByRole("button", { name: "Réessayer" }).click()
  await expect(warning).toHaveCount(0)
  const submit = review.getByRole("button", { name: "Ajouter 1 opération" })
  await expect(submit).toBeEnabled()

  // Another date is compared with other operations, which have to be loaded first.
  await review.getByRole("button", { name: /^Corriger Cordonnier/ }).click()
  const release = await holdCommands(page, ["ListTransactions"])
  await review.getByRole("textbox", { name: "Date" }).fill(inDays(-40).split("-").toReversed().join("/"))
  await page.keyboard.press("Tab")
  await expect(review.getByRole("button", { name: /^Ajouter/ })).toBeDisabled()
  await release(1)
  await expect(submit).toBeEnabled()
})
