import { describe, expect, it } from "vitest"
import { captureRequest, isBlocked, reviewRow, type ReviewData, type ReviewRow, reviewRows, toggledChoice } from "#components/capture-rows"
import type { AccountItem, PayeeName, RuleItem, ScheduleItem, TxRow } from "#data/types"
import type { CapturedRow } from "#domain/capture"

const TODAY = "2026-12-30"

const captured = (over: Partial<CapturedRow> = {}): CapturedRow => ({
  date: "2026-12-29",
  amount: -4_218,
  payee: "Carrefour",
  label: "CB CARREFOUR MARKET",
  pending: false,
  ...over,
})
const row = (id: string, over: Partial<CapturedRow> = {}, typed: Partial<ReviewRow> = {}): ReviewRow => ({ ...reviewRow(captured(over), id), ...typed })

const account = (id: string, name: string, offBudget = false) => ({ id, name, offBudget, closed: false }) as AccountItem
const payee = (id: string, name: string, over: Partial<PayeeName> = {}): PayeeName =>
  ({ id, name, transferAccountId: null, lastCategoryId: null, lastUsed: null, ...over }) as PayeeName
const rule = (conditions: RuleItem["conditions"], actions: RuleItem["actions"]) =>
  ({ id: "rule", conditionsOp: "and", conditions, actions, enabled: true }) as RuleItem
const tx = (id: string, over: Partial<TxRow> = {}) =>
  ({
    id,
    accountId: "current",
    accountName: "Courant",
    date: "2026-12-28",
    amount: -4_218,
    cleared: false,
    reconciled: false,
    transferAccountId: null,
    payeeName: "Carrefour",
    ...over,
  }) as TxRow
const schedule = (over: Partial<ScheduleItem> = {}) =>
  ({ id: "schedule", accountId: "current", payeeId: null, amount: -4_218, nextDate: "2026-12-30", autoPost: false, active: true, ...over }) as ScheduleItem

const data = (over: Partial<ReviewData> = {}): ReviewData => ({
  accountId: "current",
  today: TODAY,
  accounts: [account("current", "Courant"), account("savings", "Livret"), account("broker", "Bourse", true)],
  payees: [
    payee("carrefour", "Carrefour", { lastCategoryId: "groceries" }),
    payee("market", "Marché", { lastCategoryId: "market" }),
    payee("to-savings", "Livret", { transferAccountId: "savings" }),
    payee("to-current", "Courant", { transferAccountId: "current" }),
  ],
  rules: [],
  transactions: [],
  schedules: [],
  ...over,
})
const review = (r: ReviewRow, over: Partial<ReviewData> = {}) => reviewRows([r], data(over))[0]!

describe("a captured row before it is recorded", () => {
  it("takes a known payee and the category last used with it, or offers a new one", () => {
    expect(review(row("a"))).toMatchObject({ payee: { kind: "id", id: "carrefour" }, categoryId: "groceries", action: { kind: "add" } })
    expect(review(row("a", { payee: "Cultura" }))).toMatchObject({ payee: { kind: "name", name: "Cultura" }, categoryId: null })
    expect(review(row("a", { payee: null }))).toMatchObject({ payee: { kind: "none" }, categoryId: null })
  })

  it("follows a rule before the payee's habits, and a choice made by hand before both", () => {
    const rules = [
      rule(
        [{ field: "imported_payee", op: "contains", value: "market" }],
        [
          { type: "set_payee", payeeId: "market" },
          { type: "set_category", categoryId: "ruled" },
        ],
      ),
    ]
    expect(review(row("a"), { rules })).toMatchObject({ payee: { kind: "id", id: "market" }, categoryId: "ruled" })
    const chosen = row("a", {}, { payee: { kind: "id", id: "carrefour", name: "Carrefour" }, category: { id: null } })
    expect(review(chosen, { rules })).toMatchObject({ payee: { kind: "id", id: "carrefour" }, categoryId: null })
    const account = [rule([{ field: "account", op: "is", value: "savings" }], [{ type: "set_category", categoryId: "saved" }])]
    expect(review(row("a"), { rules: account }).categoryId).toBe("groceries")
    expect(review(row("a"), { rules: account, accountId: "savings" }).categoryId).toBe("saved")
  })

  it("has no category for a transfer that stays in the budget", () => {
    const to = (accountId: string) => row("a", {}, { payee: { kind: "transfer", accountId, name: "" }, category: { id: "groceries" } })
    expect(review(to("savings"))).toMatchObject({ categoryLocked: true, categoryId: null })
    expect(review(to("broker"))).toMatchObject({ categoryLocked: false, categoryId: "groceries" })
  })

  it("takes the payee of a schedule to confirm by hand, seen from either account", () => {
    const schedules = [schedule({ payeeId: "to-savings" })]
    expect(review(row("a"), { schedules })).toMatchObject({ payee: { kind: "transfer", accountId: "savings" }, action: { kind: "add" } })
    const received = row("a", { amount: 4_218 })
    expect(review(received, { schedules, accountId: "savings" })).toMatchObject({ payee: { kind: "transfer", accountId: "current" } })
    const typed = row("a", {}, { payee: { kind: "none" } })
    expect(review(typed, { schedules }).payee).toEqual({ kind: "none" })
    const there = [tx("there", { accountId: "savings", amount: 4_218 })]
    expect(review(row("a"), { schedules, transactions: there }).action).toEqual({ kind: "blocked", reason: "otherSide" })
  })

  it("names the action its checkbox asks for", () => {
    const choice = (r: ReviewRow, over: Partial<ReviewData> = {}) => toggledChoice("a", [r], data(over))
    expect(choice(row("a"))).toBe("skip")
    expect(choice(row("a", {}, { choice: "skip" }))).toBe("auto")
    expect(choice(row("a", {}, { choice: "skip" }), { transactions: [tx("t")] })).toEqual({ clear: "t" })
    expect(choice(row("a"), { transactions: [tx("t", { cleared: true })] })).toBe("add")
    expect(choice(row("a"), { schedules: [schedule({ autoPost: true })] })).toBe("add")
  })

  it("waits for a split that adds up", () => {
    const lines = (second: string) => [
      { key: 0, amount: "-30", categoryId: "groceries", notes: "" },
      { key: 1, amount: second, categoryId: null, notes: "" },
    ]
    expect(isBlocked(review(row("a", {}, { lines: lines("-10") })))).toBe(true)
    expect(isBlocked(review(row("a", {}, { lines: lines("-12,18") })))).toBe(false)
    expect(isBlocked(review(row("a", {}, { lines: lines("-12,18"), payee: { kind: "transfer", accountId: "savings", name: "" } })))).toBe(true)
    expect(isBlocked(review(row("a", {}, { lines: lines("-10"), choice: "skip" })))).toBe(false)
  })

  it("sends what is shown: rows to add, operations to clear, and nothing else", () => {
    const rows = [
      row("new", { payee: "Cultura", label: "CULTURA", pending: true }),
      row("clear", { amount: -100 }),
      row("skip", { amount: -200 }, { choice: "skip" }),
    ]
    const transactions = [tx("t", { amount: -100 })]
    expect(captureRequest(reviewRows(rows, data({ transactions })), "current")).toEqual({
      accountId: "current",
      entries: [
        { id: "new", date: "2026-12-29", amount: -4_218, payee: { kind: "name", name: "Cultura" }, categoryId: null, cleared: false, importedPayee: "CULTURA" },
      ],
      clear: [{ id: "t", date: "2026-12-28", amount: -100 }],
    })
  })
})
