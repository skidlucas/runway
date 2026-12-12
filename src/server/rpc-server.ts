import { Layer } from "effect"
import { AccountsRpcs } from "#domain/rpcs/AccountsRpcs"
import { BudgetRpcs } from "#domain/rpcs/BudgetRpcs"
import { CategoriesRpcs } from "#domain/rpcs/CategoriesRpcs"
import { DataRpcs } from "#domain/rpcs/DataRpcs"
import { InsightsRpcs } from "#domain/rpcs/InsightsRpcs"
import { PayeesRpcs } from "#domain/rpcs/PayeesRpcs"
import { PlanningRpcs } from "#domain/rpcs/PlanningRpcs"
import { ReportsRpcs } from "#domain/rpcs/ReportsRpcs"
import { RulesRpcs } from "#domain/rpcs/RulesRpcs"
import { TransactionsRpcs } from "#domain/rpcs/TransactionsRpcs"
import { WealthRpcs } from "#domain/rpcs/WealthRpcs"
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
