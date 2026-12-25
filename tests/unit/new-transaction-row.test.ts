import { describe, expect, it } from "vitest"
import { withNewRow } from "#lib/new-transaction-row"
import type { TxPage, TxRow } from "#server/services/transactions"

const row = (id: string, date: string, amount: number, balance: number | null = null): TxRow => ({
  id,
  accountId: "checking",
  accountName: "Courant",
  offBudget: false,
  date,
  amount,
  payeeId: null,
  payeeName: null,
  transferAccountId: null,
  categoryId: null,
  categoryName: null,
  notes: null,
  cleared: false,
  reconciled: false,
  transferId: null,
  isParent: false,
  parentId: null,
  importedPayee: null,
  scheduleId: null,
  balance,
})

const page = (rows: ReadonlyArray<TxRow>, more = false): TxPage => ({
  rows: [...rows],
  total: more ? 300 : rows.length,
  children: {},
  next: more ? { date: "2026-10-01", createdAt: "", id: "z", balance: null } : null,
})

const shown = (result: TxPage) => result.rows.map((r) => [r.id, r.balance])

describe("a new operation in a register", () => {
  const account = page([row("b", "2026-10-04", -20, 70), row("a", "2026-10-02", -10, 90)])

  it("goes above the operations of its day, and moves the running balances from there up", () => {
    const today = withNewRow(account, { accountId: "checking" }, row("new", "2026-10-04", -5))
    expect(shown(today)).toEqual([
      ["new", 65],
      ["b", 70],
      ["a", 90],
    ])
    expect(today.total).toBe(3)
    expect(shown(withNewRow(account, { accountId: "checking" }, row("new", "2026-10-03", -5)))).toEqual([
      ["b", 65],
      ["new", 85],
      ["a", 90],
    ])
  })

  it("shows as the first operation of the account, or as its oldest", () => {
    expect(shown(withNewRow(page([]), { accountId: "checking" }, row("new", "2026-10-04", 40)))).toEqual([["new", 40]])
    expect(shown(withNewRow(account, { accountId: "checking" }, row("new", "2026-09-01", 40)))).toEqual([
      ["b", 110],
      ["a", 130],
      ["new", 40],
    ])
  })

  it("has no running balance among the operations of every account", () => {
    const all = page([row("a", "2026-10-02", -10)])
    expect(shown(withNewRow(all, {}, row("new", "2026-10-04", -5)))).toEqual([
      ["new", null],
      ["a", null],
    ])
  })

  it("waits for the server in another account, a filtered register, or below the operations loaded", () => {
    const added = row("new", "2026-10-04", -5)
    expect(withNewRow(account, { accountId: "savings" }, added)).toBe(account)
    for (const filter of [{ search: "pain" }, { month: "2026-10" }, { categoryId: "food" }, { uncategorized: true }]) {
      expect(withNewRow(account, { accountId: "checking", ...filter }, added)).toBe(account)
    }
    const partial = page(account.rows, true)
    expect(withNewRow(partial, { accountId: "checking" }, row("new", "2026-09-01", -5))).toBe(partial)
  })
})
