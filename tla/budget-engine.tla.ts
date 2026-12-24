// Model: conservation of money in computeBudget (real code, src/domain/budget-engine.ts), two months,
// at most three changed inputs. Budget cells on the income category are allowed: the engine must ignore them.
// For every month: toBudget + buffered + Σ available of expense categories
//   = Σ over months so far of (income + expense activity).
import { computeBudget } from "../src/domain/budget-engine.ts"

type Month = "2026-01" | "2026-02"
type Cat = "food" | "rent" | "salary"
const MONTHS: Month[] = ["2026-01", "2026-02"]
const CATS = [
  { id: "food", isIncome: false },
  { id: "rent", isIncome: false },
  { id: "salary", isIncome: true },
]

let budget: Record<Month, Record<Cat, number>> = { "2026-01": { food: 0, rent: 0, salary: 0 }, "2026-02": { food: 0, rent: 0, salary: 0 } }
let carry: Record<Month, Record<Cat, boolean | null>> = {
  "2026-01": { food: null, rent: null, salary: null },
  "2026-02": { food: null, rent: null, salary: null },
}
let activity: Record<Month, Record<Cat, number>> = { "2026-01": { food: 0, rent: 0, salary: 0 }, "2026-02": { food: 0, rent: 0, salary: 0 } }
let buffered: Record<Month, number> = { "2026-01": 0, "2026-02": 0 }
let steps = 0

export const setBudget = (m: Month, c: Cat, amount: -1 | 1 | 2) => {
  if (steps >= 3) return
  steps++
  budget = { ...budget, [m]: { ...budget[m], [c]: amount } }
}
export const setCarryover = (m: Month, c: Cat, on: boolean) => {
  if (steps >= 3) return
  steps++
  carry = { ...carry, [m]: { ...carry[m], [c]: on } }
}
export const spend = (m: Month, c: Cat, amount: -2 | 1 | 3) => {
  if (steps >= 3) return
  steps++
  activity = { ...activity, [m]: { ...activity[m], [c]: amount } }
}
export const hold = (m: Month, amount: 1 | 2) => {
  if (steps >= 3) return
  steps++
  buffered = { ...buffered, [m]: amount }
}

export const moneyIsConserved = () => {
  const r = computeBudget(
    {
      categories: CATS,
      activity: new Map(MONTHS.map((m) => [m, new Map(Object.entries(activity[m]))])),
      budgeted: new Map(
        MONTHS.map((m) => [
          m,
          new Map(
            Object.entries(budget[m]).flatMap(([c, amount]) => {
              const flag = carry[m][c as Cat]
              // a budgets row exists once a cell was budgeted or its carryover set
              return amount !== 0 || flag !== null ? [[c, { amount, carryover: flag ?? false }] as const] : []
            }),
          ),
        ]),
      ),
      buffered: new Map(MONTHS.map((m) => [m, buffered[m]])),
    },
    "2026-02",
  )
  let flow = 0
  for (const m of MONTHS) {
    for (const c of CATS) flow += activity[m][c.id as Cat]
    const bm = r.get(m)!
    let held = 0
    for (const c of CATS) if (!c.isIncome) held += bm.categories.get(c.id)!.available
    if (bm.toBudget + bm.buffered + held !== flow) return false
  }
  return true
}
