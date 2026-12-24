import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"
import type { Budget } from "#server/services/budget"
import { Cents, Id, Ids, Month, MonthCount } from "../inputs.ts"
import { AppFailure, OpaqueDefect, returns } from "../rpc.ts"

export const FillMode = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("copyLastMonth") }),
  Schema.Struct({ kind: Schema.Literal("average"), months: MonthCount }),
  Schema.Struct({ kind: Schema.Literal("zero") }),
  Schema.Struct({ kind: Schema.Literal("spent") }),
  Schema.Struct({ kind: Schema.Literal("planned") }),
])

export const MoveTarget = Schema.Union([Schema.Struct({ kind: Schema.Literal("category"), id: Id }), Schema.Struct({ kind: Schema.Literal("toBudget") })])

export const BudgetRpcs = RpcGroup.make(
  Rpc.make("GetBudgetMonth", { payload: { month: Month }, success: returns<typeof Budget, "month">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("GetAgeOfMoney", { payload: { month: Month }, success: returns<typeof Budget, "ageOfMoney">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("SetBudgetAmount", {
    payload: { month: Month, categoryId: Id, amount: Cents },
    success: returns<typeof Budget, "setAmount">(),
    error: AppFailure,
    defect: OpaqueDefect,
  }),
  Rpc.make("SetBudgetCarryover", {
    payload: { month: Month, categoryId: Id, carryover: Schema.Boolean },
    success: returns<typeof Budget, "setCarryover">(),
    error: AppFailure,
    defect: OpaqueDefect,
  }),
  Rpc.make("FillBudget", {
    payload: { month: Month, mode: FillMode, categoryIds: Schema.optional(Ids) },
    success: returns<typeof Budget, "fill">(),
    error: AppFailure,
    defect: OpaqueDefect,
  }),
  Rpc.make("MoveBudget", {
    payload: { month: Month, from: MoveTarget, to: MoveTarget, amount: Cents },
    success: returns<typeof Budget, "move">(),
    error: AppFailure,
    defect: OpaqueDefect,
  }),
)
