import { expect, test } from "vitest"
import { balanceScale, spread } from "#pages/forecast/balance-scale"

test("the axis holds every balance between a few round amounts", () => {
  for (const values of [[1_201_816, 1_097_915], [284_000, 1_200], [0, 0], [50_000], [-12_345, 98_000], [-90_000, -1_000], [123_456_789, 100_000_000]]) {
    const { min, max, ticks } = balanceScale(values)
    expect(min).toBeLessThanOrEqual(Math.min(...values))
    expect(max).toBeGreaterThanOrEqual(Math.max(...values))
    expect(max).toBeGreaterThan(min)
    expect(ticks.length).toBeGreaterThanOrEqual(3)
    expect(ticks.length).toBeLessThanOrEqual(6)
    expect([ticks[0], ticks.at(-1)]).toEqual([min, max])
  }
})

test("a balance that hardly moves sits in the middle, never over a negative axis", () => {
  const { min, max } = balanceScale([500_000, 500_500])
  const height = (500_000 - min) / (max - min)
  expect(height).toBeGreaterThan(0.25)
  expect(height).toBeLessThan(0.75)
  expect(balanceScale([100, 200]).min).toBe(0)
})

test("an overdrawn month shows zero", () => {
  expect(balanceScale([-90_000, -1_000]).ticks).toContain(0)
  expect(balanceScale([-12_345, 98_000]).ticks).toContain(0)
})

test("labels too close to one already kept are left out", () => {
  expect(spread([22, 0, 30, 25, 28], 2)).toEqual([22, 0, 30, 25, 28])
  expect(spread([22, 0, 30, 25, 28], 2, { slot: 22, gap: 9 })).toEqual([22, 0])
})
