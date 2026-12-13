import { AppRpcs } from "#domain/rpcs/AppRpcs"
import { Layer } from "effect"
import { AccountsHandlers } from "./rpcs/AccountsHandlers.ts"
import { BudgetHandlers } from "./rpcs/BudgetHandlers.ts"
import { CategoriesHandlers } from "./rpcs/CategoriesHandlers.ts"
import { DataHandlers } from "./rpcs/DataHandlers.ts"
import { InsightsHandlers } from "./rpcs/InsightsHandlers.ts"
import { PayeesHandlers } from "./rpcs/PayeesHandlers.ts"
import { PlanningHandlers } from "./rpcs/PlanningHandlers.ts"
import { ReportsHandlers } from "./rpcs/ReportsHandlers.ts"
import { RulesHandlers } from "./rpcs/RulesHandlers.ts"
import { TransactionsHandlers } from "./rpcs/TransactionsHandlers.ts"
import { WealthHandlers } from "./rpcs/WealthHandlers.ts"

export { AppRpcs }

export const AppHandlers = Layer.mergeAll(
  AccountsHandlers,
  BudgetHandlers,
  CategoriesHandlers,
  DataHandlers,
  InsightsHandlers,
  PayeesHandlers,
  PlanningHandlers,
  ReportsHandlers,
  RulesHandlers,
  TransactionsHandlers,
  WealthHandlers,
)
