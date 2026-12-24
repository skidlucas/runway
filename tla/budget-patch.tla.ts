// Model: does the budget patch shown before the server answers match what the server computes after the
// same edit? Real code: computeBudget (src/domain/budget-engine.ts), withBudgetChanges (src/lib/budget-changes.ts).
// Transcribed by hand, to edit when they change: Budget.move / setAmount / setCarryover (refusing income
// categories) and Budget.month's mapping (src/server/services/budget.ts), patchBudgetMove / patchBudgetAmount
// (src/lib/queries.ts), the move dialog (src/components/budget/move-money.tsx).
// One month, two expense categories and one income category, fixed activity, at most two edits.
import { computeBudget } from "../src/domain/budget-engine.ts"
import { withBudgetChanges } from "../src/lib/budget-changes.ts"

type Expense = "food" | "rent"
type Cat = Expense | "salary"
type Target = { kind: "category"; id: Cat } | { kind: "toBudget" }

const MONTH = "2026-01"
const TREE = [
  {
    id: "exp",
    isIncome: false,
    categories: [
      { id: "food", isIncome: false },
      { id: "rent", isIncome: false },
    ],
  },
  { id: "inc", isIncome: true, categories: [{ id: "salary", isIncome: true }] },
] as const
// Signed activity: food was overspent by 1, salary brought 3.
const ACTIVITY: Record<Cat, number> = { food: -1, rent: 0, salary: 3 }

// The `budgets` table for MONTH (rows of income categories included: the server stores whatever it is sent).
let cells: Record<Cat, number> = { food: 0, rent: 0, salary: 0 }
let carryover: Record<Cat, boolean> = { food: false, rent: false, salary: false }
let edits = 0
// What the client showed right after its last optimistic patch, null before any edit.
let patched: Dto | null = null

type Dto = {
  toBudget: number
  budgeted: number
  available: number
  overspentCount: number
  groups: Array<{ id: string; budgeted: number; available: number; categories: Array<{ id: string; isIncome: boolean; budgeted: number; available: number }> }>
}

// Budget.month, restricted to the fields withBudgetChanges claims to keep right.
const serverMonth = (c: Record<Cat, number>): Dto => {
  const months = computeBudget(
    {
      categories: TREE.flatMap((g) => g.categories.map((x) => ({ id: x.id, isIncome: x.isIncome }))),
      activity: new Map([[MONTH, new Map(Object.entries(ACTIVITY))]]),
      budgeted: new Map([[MONTH, new Map(Object.entries(c).map(([id, amount]) => [id, { amount, carryover: carryover[id as Cat] }]))]]),
    },
    MONTH,
  )
  const current = months.get(MONTH)!
  let overspentCount = 0
  const groups = TREE.map((g) => {
    const categories = g.categories.map((x) => {
      const cell = current.categories.get(x.id)
      const row = { id: x.id, isIncome: x.isIncome, budgeted: cell?.budgeted ?? 0, available: cell?.available ?? 0 }
      if (!x.isIncome && row.available < 0) overspentCount++
      return row
    })
    return {
      id: g.id,
      budgeted: categories.reduce((a, x) => a + x.budgeted, 0),
      available: categories.reduce((a, x) => a + x.available, 0),
      categories,
    }
  })
  return { toBudget: current.toBudget, budgeted: current.totalBudgeted, available: current.totalAvailable, overspentCount, groups }
}

const asFullDto = (d: Dto) =>
  ({
    month: MONTH,
    income: 0,
    spent: 0,
    fromLastMonth: 0,
    lastMonthOverspent: 0,
    buffered: 0,
    uncategorized: { count: 0, amount: 0 },
    ...d,
    groups: d.groups.map((g) => ({
      ...g,
      name: g.id,
      isIncome: g.id === "inc",
      hidden: false,
      spent: 0,
      plannedTotal: 0,
      categories: g.categories.map((x) => ({
        ...x,
        name: x.id,
        hidden: false,
        spent: 0,
        carryIn: 0,
        carryover: false,
        average3: 0,
        lastMonthBudgeted: 0,
        planned: null,
      })),
    })),
  }) as Parameters<typeof withBudgetChanges>[0]

const pick = (d: Dto): Dto => ({
  toBudget: d.toBudget,
  budgeted: d.budgeted,
  available: d.available,
  overspentCount: d.overspentCount,
  groups: d.groups.map((g) => ({
    id: g.id,
    budgeted: g.budgeted,
    available: g.available,
    categories: g.categories.map((x) => ({ id: x.id, isIncome: x.isIncome, budgeted: x.budgeted, available: x.available })),
  })),
})

const patch = (changes: Map<string, number>) => {
  patched = pick(withBudgetChanges(asFullDto(serverMonth(cells)), changes))
}

const cellAvailable = (id: Cat) =>
  serverMonth(cells)
    .groups.flatMap((g) => g.categories)
    .find((x) => x.id === id)?.available ?? 0

const isIncome = (id: Cat) => id === "salary"

// Budget.move's write, once its checks have passed.
const move = (from: Target, to: Target, amount: number) => {
  const next = { ...cells }
  if (from.kind === "category") next[from.id] -= amount
  if (to.kind === "category") next[to.id] += amount
  cells = next
}

/** The move dialog opened on an expense row (`self`); its picker leaves out the row itself and income categories. */
export const moveMoney = (mode: "cover" | "transfer", self: Expense, other: Cat | "toBudget", amount: 1 | 2) => {
  if (edits >= 2) return
  if (other === self || (other !== "toBudget" && isIncome(other))) return
  // AvailableMenu offers "Transférer" only while the row has money available.
  if (mode === "transfer" && !(cellAvailable(self) > 0)) return
  const selfT: Target = { kind: "category", id: self }
  const otherT: Target = other === "toBudget" ? { kind: "toBudget" } : { kind: "category", id: other }
  const from = mode === "cover" ? otherT : selfT
  const to = mode === "cover" ? selfT : otherT
  // patchBudgetMove
  const changes = new Map<string, number>()
  if (from.kind === "category") changes.set(from.id, -amount)
  if (to.kind === "category") changes.set(to.id, (changes.get(to.id) ?? 0) + amount)
  patch(changes)
  move(from, to, amount)
  edits++
}

/** A budgeted cell typed on an expense row (BudgetedCell); income rows have no editable cell. */
export const setAmount = (category: Expense, amount: 0 | 1 | 2) => {
  if (edits >= 2) return
  if (amount === cells[category]) return // BudgetedCell skips an unchanged amount
  // patchBudgetAmount
  const current =
    serverMonth(cells)
      .groups.flatMap((g) => g.categories)
      .find((x) => x.id === category)?.budgeted ?? 0
  patch(new Map([[category, amount - current]]))
  cells = { ...cells, [category]: amount }
  edits++
}

/** Any call to the moveBudget server function, the UI's or not: income categories are refused before any write. */
export const moveBudget = (from: Cat | "toBudget", to: Cat | "toBudget", amount: 1 | 2) => {
  if (edits >= 2) return
  if (from === to) return
  if ((from !== "toBudget" && isIncome(from)) || (to !== "toBudget" && isIncome(to))) return
  move(
    from === "toBudget" ? { kind: "toBudget" } : { kind: "category", id: from },
    to === "toBudget" ? { kind: "toBudget" } : { kind: "category", id: to },
    amount,
  )
  patched = null
  edits++
}

/** setBudgetAmount / setBudgetCarryover called for any category: income ones are refused. */
export const setBudgetCell = (category: Cat, amount: 0 | 1, carry: boolean) => {
  if (edits >= 2 || isIncome(category)) return
  cells = { ...cells, [category]: amount }
  carryover = { ...carryover, [category]: carry }
  patched = null
  edits++
}

/** The budget calls never write a budget on an income category: the engine would ignore it. */
export const incomeHasNoBudget = () => cells.salary === 0 && !carryover.salary

/** The screen right after an edit shows what the server computes for it (the refresh then changes nothing). */
export const patchMatchesServer = () => patched === null || JSON.stringify(patched) === JSON.stringify(pick(serverMonth(cells)))
