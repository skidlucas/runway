import { expect, test } from "vitest"
import { comingOverdraft } from "#data/forecast"
import type { Forecast } from "#data/types"

const forecast = (balanceToday: number, ...ahead: ReadonlyArray<number>) =>
  ({
    balanceToday,
    days: [
      { date: "2026-12-01", kind: "past", balance: -500 },
      { date: "2026-12-02", kind: "today", balance: balanceToday },
      ...ahead.map((balance, i) => ({ date: `2026-12-0${i + 3}`, kind: "future", balance })),
    ],
  }) as unknown as Forecast

test("a coming overdraft is the first day below zero, even if the month ends above it", () => {
  expect(comingOverdraft(forecast(1_000, 200, -300, 4_000))).toBe("2026-12-04")
})

test("nothing is announced for an account that stays above zero, or is already below it", () => {
  expect(comingOverdraft(forecast(1_000, 0, 500))).toBeUndefined()
  expect(comingOverdraft(forecast(-100, -200))).toBeUndefined()
})
