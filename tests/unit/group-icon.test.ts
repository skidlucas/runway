import { expect, test } from "vitest"
import { groupIcon } from "#components/budget/group-icon"

const icon = (name: string, categories: ReadonlyArray<string> = []) => groupIcon({ name, categories: categories.map((c) => ({ name: c })) })
const tag = icon("Zzz")

test("a group's own name decides its icon", () => {
  const [home, daily, fun, savings] = ["Logement", "Quotidien", "Loisirs", "Épargne"].map((name) => icon(name))
  expect(new Set([home, daily, fun, savings, tag]).size).toBe(5)
  expect(icon("Maison & jardin", ["Restaurants", "Restaurants"])).toBe(home)
  expect(icon("EPARGNE long terme")).toBe(savings)
})

test("a name that says nothing leaves it to most of the categories", () => {
  expect(icon("Perso", ["Restaurants", "Cinéma", "Resto du midi"])).toBe(icon("Restaurants"))
  expect(icon("Perso", ["Divers"])).toBe(tag)
})

test("a short keyword only matches a whole word", () => {
  expect(icon("Donnees")).toBe(tag)
  expect(icon("Dons")).toBe(icon("Cadeaux"))
})

test("a group named with an emoji keeps it as its only icon", () => {
  expect(icon("🏠 Logement")).toBeNull()
})
