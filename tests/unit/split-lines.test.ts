import { describe, expect, it } from "vitest"
import { changeSplit, SplitChange, splitInputs, splitState } from "#components/split-lines"

const none = { lines: [], nextKey: 0 }
const typed = (amounts: ReadonlyArray<string>) => amounts.map((amount, key) => ({ key, amount, categoryId: null, notes: "" }))

describe("split lines", () => {
  it("start with the whole amount on the chosen category", () => {
    const split = changeSplit(none, SplitChange.Started({ categoryId: "groceries" }), 5_000)
    expect(split.lines.map((l) => [l.amount, l.categoryId])).toEqual([
      ["50,00", "groceries"],
      ["0", null],
    ])
  })

  it("add a line with what is left, under a key never used before", () => {
    const started = changeSplit(none, SplitChange.Started({ categoryId: null }), 5_000)
    const [first, second] = started.lines
    const lowered = changeSplit(started, SplitChange.Changed({ key: first!.key, amount: "30" }), 5_000)
    const removed = changeSplit(lowered, SplitChange.Removed({ key: second!.key }), 5_000)
    const added = changeSplit(removed, SplitChange.Added(), 5_000)
    expect(added.lines.map((l) => l.amount)).toEqual(["30", "20,00"])
    expect(started.lines.map((l) => l.key)).not.toContain(added.lines[1]!.key)
  })

  it("are valid once two lines or more add up to the amount", () => {
    expect(splitState([], null)).toMatchObject({ splitting: false, valid: true })
    expect(splitState(typed(["30", "20"]), 5_000)).toMatchObject({ valid: true, remaining: 0 })
    expect(splitState(typed(["30", "10"]), 5_000)).toMatchObject({ valid: false, remaining: 1_000 })
    expect(splitState(typed(["50"]), 5_000).valid).toBe(false)
    expect(splitState(typed(["50", ""]), 5_000).valid).toBe(false)
    expect(splitState(typed(["0", "0"]), null).valid).toBe(false)
  })

  it("take the sign of an expense, a discount going the other way", () => {
    expect(splitState(typed(["55", "-5"]), 5_000).valid).toBe(true)
    expect(splitInputs(typed(["55", "-5"]), -1).map((l) => l.amount)).toEqual([-5_500, 500])
    expect(splitInputs(typed(["-30", "-20"])).map((l) => l.amount)).toEqual([-3_000, -2_000])
  })
})
