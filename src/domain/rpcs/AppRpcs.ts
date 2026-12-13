import { AccountsRpcs } from "./AccountsRpcs.ts"
import { BudgetRpcs } from "./BudgetRpcs.ts"
import { CategoriesRpcs } from "./CategoriesRpcs.ts"
import { DataRpcs } from "./DataRpcs.ts"
import { InsightsRpcs } from "./InsightsRpcs.ts"
import { PayeesRpcs } from "./PayeesRpcs.ts"
import { PlanningRpcs } from "./PlanningRpcs.ts"
import { ReportsRpcs } from "./ReportsRpcs.ts"
import { RulesRpcs } from "./RulesRpcs.ts"
import { TransactionsRpcs } from "./TransactionsRpcs.ts"
import { WealthRpcs } from "./WealthRpcs.ts"

export const AppRpcs = AccountsRpcs.merge(
  BudgetRpcs,
  CategoriesRpcs,
  DataRpcs,
  InsightsRpcs,
  PayeesRpcs,
  PlanningRpcs,
  ReportsRpcs,
  RulesRpcs,
  TransactionsRpcs,
  WealthRpcs,
)
