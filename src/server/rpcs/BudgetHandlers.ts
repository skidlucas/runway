import { BudgetRpcs } from "#domain/rpcs/BudgetRpcs"
import { runRpc } from "../runtime.ts"
import { Budget } from "../services/budget.ts"

export const BudgetHandlers = BudgetRpcs.toLayer({
  GetBudgetMonth: ({ month }) => runRpc(Budget.use((s) => s.month(month))),
  GetAgeOfMoney: ({ month }) => runRpc(Budget.use((s) => s.ageOfMoney(month))),
  SetBudgetAmount: ({ month, categoryId, amount }) => runRpc(Budget.use((s) => s.setAmount(month, categoryId, amount))),
  SetBudgetCarryover: ({ month, categoryId, carryover }) => runRpc(Budget.use((s) => s.setCarryover(month, categoryId, carryover))),
  FillBudget: ({ month, mode, categoryIds }) => runRpc(Budget.use((s) => s.fill(month, mode, categoryIds))),
  MoveBudget: ({ month, from, to, amount }) => runRpc(Budget.use((s) => s.move(month, from, to, amount))),
})
