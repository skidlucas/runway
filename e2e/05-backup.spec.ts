import { readFile } from "node:fs/promises"
import { expect, type Page, test } from "@playwright/test"
import { open, visible, waitForToast } from "./helpers"

test.describe.configure({ mode: "serial" })

const accountBalances = async (page: Page) => {
  await open(page, "/accounts")
  return page.getByRole("main").getByRole("link").filter({ hasText: /€/ }).allInnerTexts()
}

const exportFile = async (page: Page, format: string) => {
  await open(page, "/settings/data")
  const download = page.waitForEvent("download")
  await page
    .getByRole("group", { name: format })
    .getByRole("button", { name: /^Exporter/ })
    .click()
  return (await download).path()
}

type ImportFile = { name: string; mimeType: string; buffer: Buffer }

/** From the data page: picks `file`, asks to replace everything with it and confirms. */
const startReplacing = async (page: Page, file: ImportFile) => {
  await page.getByTestId("import-file").setInputFiles(file)
  const dialog = page.getByRole("dialog", { name: /^Importer/ })
  await dialog.getByRole("radio", { name: "Tout remplacer" }).click()
  await dialog.getByTestId("confirm-import").click()
  await page.getByTestId("confirm-dialog-confirm").click()
  return dialog
}

const replaceWith = async (page: Page, file: ImportFile) => {
  await open(page, "/settings/data")
  await startReplacing(page, file)
  await waitForToast(page, /importées?/)
}

test("a JSON backup restores accounts, wealth and saved views", async ({ page }) => {
  const balances = await accountBalances(page)
  await open(page, "/wealth")
  const netWorth = await visible(page.getByTestId("net-worth")).innerText()

  const path = await exportFile(page, "JSON complet")
  const buffer = await readFile(path)
  expect(JSON.parse(buffer.toString())).toMatchObject({ format: "runway-backup" })

  await open(page, "/settings/data")
  await page.getByTestId("import-file").setInputFiles({ name: "sauvegarde.json", mimeType: "application/json", buffer })
  const dialog = page.getByRole("dialog")
  await expect(dialog).toContainText("Sauvegarde Runway détectée")
  await expect(dialog).toContainText("Patrimoine et vues enregistrées")
  await dialog.getByRole("radio", { name: "Tout remplacer" }).click()
  await dialog.getByTestId("confirm-import").click()
  const download = page.waitForEvent("download")
  await page.getByTestId("confirm-dialog-confirm").click()
  await waitForToast(page, /importées?/)

  const before = await download
  expect(before.suggestedFilename()).toMatch(/^runway-sauvegarde-avant-import-.*\.json$/)
  expect(JSON.parse((await readFile(await before.path())).toString())).toEqual({ ...JSON.parse(buffer.toString()), exportedAt: expect.any(String) })
  expect(await accountBalances(page)).toEqual(balances)
  await open(page, "/wealth")
  await expect(page.getByTestId("asset-row").filter({ hasText: "Rolex Submariner" })).toBeVisible()
  await expect(visible(page.getByTestId("net-worth"))).toHaveText(netWorth)
})

test("an Actual export re-imports with the same balances", async ({ page }) => {
  const balances = await accountBalances(page)
  const path = await exportFile(page, "Format Actual")
  await replaceWith(page, { name: "export.zip", mimeType: "application/zip", buffer: await readFile(path) })
  expect(await accountBalances(page)).toEqual(balances)
})

/** Fails the server calls naming `command` once `when` is reached, until the returned function is called. */
const failCommand = async (page: Page, command: string, when: Promise<void> = Promise.resolve()) => {
  await page.route(/\/rpc\/?$/, async (route) => {
    if (!(route.request().postData() ?? "").includes(`"${command}"`)) return route.continue()
    await when
    await route.abort()
  })
  return () => page.unroute(/\/rpc\/?$/)
}

const backupFile = async (page: Page) => ({
  name: "sauvegarde.json",
  mimeType: "application/json",
  buffer: await readFile(await exportFile(page, "JSON complet")),
})

test("a replacement cut short is completed by running it again, without wiping twice", async ({ page }) => {
  const balances = await accountBalances(page)
  const file = await backupFile(page)
  await open(page, "/settings/data")
  const restoreNetwork = await failCommand(page, "ImportTransactions")
  const dialog = await startReplacing(page, file)
  await expect(dialog).toContainText("L'import s'est arrêté avant la fin")
  await expect(dialog.getByRole("radio", { name: "Fusionner" })).toBeChecked()

  await restoreNetwork()
  await dialog.getByTestId("confirm-import").click()
  await waitForToast(page, /importées?/)
  expect(await accountBalances(page)).toEqual(balances)
})

test("a replacement cut short after leaving the page says how to complete it", async ({ page }) => {
  const balances = await accountBalances(page)
  const file = await backupFile(page)
  await open(page, "/settings")
  await page.getByRole("link", { name: "Données", exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/data$/)
  let cut = () => {}
  const restoreNetwork = await failCommand(page, "ImportTransactions", new Promise<void>((resolve) => (cut = resolve)))
  const importing = page.waitForRequest((request) => (request.postData() ?? "").includes('"ImportTransactions"'))
  await startReplacing(page, file)
  await importing
  await page.goBack()
  await expect(page.getByRole("dialog")).toHaveCount(0)
  cut()
  await waitForToast(page, "Réimporte le même fichier en mode « Fusionner »")

  await restoreNetwork()
  await open(page, "/settings/data")
  await page.getByTestId("import-file").setInputFiles(file)
  await page.getByRole("dialog").getByTestId("confirm-import").click()
  await waitForToast(page, /importées?/)
  expect(await accountBalances(page)).toEqual(balances)
})

test("nothing is wiped when the backup made before a replacement fails", async ({ page }) => {
  const balances = await accountBalances(page)
  const file = await backupFile(page)
  await open(page, "/settings/data")
  const restoreNetwork = await failCommand(page, "ExportTransactions")
  const dialog = await startReplacing(page, file)
  await waitForToast(page, "Connexion au serveur impossible")
  await expect(dialog.getByRole("radio", { name: "Tout remplacer" })).toBeChecked()

  await restoreNetwork()
  expect(await accountBalances(page)).toEqual(balances)
})
