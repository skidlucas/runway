import { describe, expect, it } from "vitest"
import { type HeldTransaction, type OperationReading, pairRows, type PlannedSchedule, rowAction, type RowToPair, toCapturedRows } from "#domain/capture"

const TODAY = "2026-12-30"

const reading = (over: Partial<OperationReading> = {}): OperationReading => ({
  day: 30,
  month: 12,
  year: null,
  amount: -12.5,
  currency: "EUR",
  payee: "Carrefour",
  label: "CB CARREFOUR",
  pending: false,
  ...over,
})

describe("toCapturedRows", () => {
  const dates = (today: string, ...readings: Array<Partial<OperationReading>>) => toCapturedRows(readings.map(reading), today).rows.map((r) => r.date)

  it("gives a date without a year the closest one to today", () => {
    expect(dates(TODAY, { day: 29, month: 12 }, { day: 2, month: 1 })).toEqual(["2026-12-29", "2027-01-02"])
    expect(dates("2027-01-03", { day: 29, month: 12 }, { day: 2, month: 1 })).toEqual(["2026-12-29", "2027-01-02"])
  })

  it("keeps the year on screen, and no date that does not exist", () => {
    expect(dates(TODAY, { day: 2, month: 1, year: 2026 }, { day: 2, month: 1, year: 26 }, { day: 31, month: 2 }, { day: null })).toEqual([
      "2026-01-02",
      "2026-01-02",
      null,
      null,
    ])
  })

  it("counts the lines it cannot record", () => {
    const { rows, unreadable } = toCapturedRows([reading(), reading({ amount: null }), reading({ amount: 0 }), reading({ currency: "USD" })], TODAY)
    expect(rows).toEqual([{ date: TODAY, amount: -1250, payee: "Carrefour", label: "CB CARREFOUR", pending: false }])
    expect(unreadable).toBe(3)
  })
})

const row = (id: string, date: string | null, over: Partial<RowToPair> = {}): RowToPair => ({
  id,
  date,
  amount: -500,
  pending: false,
  transferAccountId: null,
  choice: "auto",
  ...over,
})
const tx = (id: string, date: string, over: Partial<HeldTransaction> = {}): HeldTransaction => ({
  id,
  accountId: "current",
  date,
  amount: -500,
  cleared: false,
  reconciled: false,
  transferAccountId: null,
  ...over,
})
const schedule = (id: string, nextDate: string, over: Partial<PlannedSchedule> = {}): PlannedSchedule => ({
  id,
  accountId: "current",
  payeeId: null,
  amount: -500,
  nextDate,
  autoPost: false,
  active: true,
  ...over,
})
const payees = [{ id: "to-savings", transferAccountId: "savings" }]

const review = (
  rows: RowToPair[],
  held: { transactions?: HeldTransaction[]; schedules?: PlannedSchedule[]; accountId?: string } = {},
): Record<string, unknown> => {
  const matches = pairRows(rows, { accountId: "current", today: TODAY, transactions: [], schedules: [], payees, ...held })
  return Object.fromEntries(
    rows.map((r) => {
      const action = rowAction(r, matches.get(r.id)!, TODAY)
      return [r.id, action.kind === "clear" ? `clear ${action.id}` : "reason" in action ? action.reason : action.kind]
    }),
  )
}

describe("pairRows and rowAction", () => {
  it("adds what is new, clears what was waiting for the bank, and leaves the rest", () => {
    const transactions = [tx("waiting", "2026-12-27"), tx("done", "2026-12-29", { amount: -700, cleared: true })]
    expect(review([row("a", "2026-12-29"), row("b", "2026-12-29", { amount: -700 }), row("c", "2026-12-29", { amount: -900 })], { transactions })).toEqual({
      a: "clear waiting",
      b: "duplicate",
      c: "add",
    })
    expect(review([row("a", "2026-12-29", { pending: true })], { transactions })).toEqual({ a: "duplicate" })
  })

  it("compares only the same account, amount and four days around", () => {
    const transactions = [tx("other", "2026-12-20", { accountId: "savings" }), tx("far", "2026-12-15"), tx("near", "2026-12-16")]
    expect(review([row("a", "2026-12-20")], { transactions })).toEqual({ a: "clear near" })
    expect(review([row("a", "2026-12-20", { amount: 500 })], { transactions })).toEqual({ a: "add" })
  })

  it("uses each operation once", () => {
    expect(review([row("a", "2026-12-29"), row("b", "2026-12-29")], { transactions: [tx("coffee", "2026-12-29")] })).toEqual({
      a: "clear coffee",
      b: "add",
    })
  })

  it("makes as many pairs as possible, even when the closest one would leave a row out", () => {
    const transactions = [tx("t4", "2026-12-04"), tx("t8", "2026-12-08")]
    expect(review([row("d5", "2026-12-05"), row("d1", "2026-12-01")], { transactions })).toEqual({ d5: "clear t8", d1: "clear t4" })
  })

  it("prefers the closest date, then the operation still to clear", () => {
    const sameDay = [tx("cleared", "2026-12-20", { cleared: true }), tx("open", "2026-12-20")]
    expect(review([row("a", "2026-12-20")], { transactions: sameDay })).toEqual({ a: "clear open" })
    const further = [tx("cleared", "2026-12-20", { cleared: true }), tx("open", "2026-12-21")]
    expect(review([row("a", "2026-12-20")], { transactions: further })).toEqual({ a: "duplicate" })
  })

  it("leaves to the others what a future, undated, skipped or added row could have matched", () => {
    const transactions = [tx("t", TODAY)]
    const rest = (first: RowToPair) => review([first, row("b", "2026-12-28")], { transactions })
    expect(rest(row("a", "2026-12-31"))).toEqual({ a: "future", b: "clear t" })
    expect(rest(row("a", null))).toEqual({ a: "date", b: "clear t" })
    expect(rest(row("a", TODAY, { choice: "skip" }))).toEqual({ a: "user", b: "clear t" })
    expect(rest(row("a", TODAY, { choice: "add" }))).toEqual({ a: "add", b: "clear t" })
  })

  it("keeps the operation chosen by hand, and asks again once it no longer fits", () => {
    const transactions = [tx("near", "2026-12-29"), tx("far", "2026-12-26")]
    const chosen = row("a", "2026-12-29", { choice: { clear: "far" } })
    expect(review([chosen, row("b", "2026-12-29")], { transactions })).toEqual({ a: "clear far", b: "clear near" })
    expect(review([{ ...chosen, amount: -600 }], { transactions })).toEqual({ a: "targetChanged" })
  })

  it("leaves a payment to an automatic schedule, not to a manual or a stopped one", () => {
    expect(review([row("a", "2026-12-29")], { schedules: [schedule("s", "2027-01-01", { autoPost: true })] })).toEqual({ a: "scheduled" })
    expect(review([row("a", "2026-12-29")], { schedules: [schedule("s", "2027-01-01")] })).toEqual({ a: "add" })
    expect(review([row("a", "2026-12-29")], { schedules: [schedule("s", "2027-01-01", { autoPost: true, active: false })] })).toEqual({ a: "add" })
  })

  it("sees a planned transfer from both accounts", () => {
    const schedules = [schedule("s", "2026-12-30", { payeeId: "to-savings", autoPost: true })]
    expect(review([row("out", "2026-12-29")], { schedules })).toEqual({ out: "scheduled" })
    expect(review([row("in", "2026-12-29", { amount: 500 })], { schedules, accountId: "savings" })).toEqual({ in: "scheduled" })
    expect(review([row("in", "2026-12-29")], { schedules, accountId: "savings" })).toEqual({ in: "add" })
  })

  it("stops a transfer whose other side is already recorded on its own", () => {
    const transactions = [tx("there", "2026-12-28", { accountId: "savings", amount: 500 })]
    expect(review([row("a", "2026-12-29", { transferAccountId: "savings" })], { transactions })).toEqual({ a: "otherSide" })
    expect(review([row("a", "2026-12-29", { transferAccountId: "savings", choice: "add" })], { transactions })).toEqual({ a: "otherSide" })
    expect(review([row("a", "2026-12-29")], { transactions })).toEqual({ a: "add" })
  })
})
