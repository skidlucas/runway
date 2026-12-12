import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"
import type { Dashboards } from "#server/services/dashboards"
import type { Reports } from "#server/services/reports"
import { DashboardWidget, Id, MonthCount, Name } from "../inputs.ts"
import { AppFailure, returns } from "../rpc.ts"

const Months = { months: MonthCount }

export const ReportsRpcs = RpcGroup.make(
  Rpc.make("GetAccountsTotal", { payload: Months, success: returns<typeof Reports, "accountsTotal">(), error: AppFailure }),
  Rpc.make("GetCashFlow", { payload: Months, success: returns<typeof Reports, "cashFlow">(), error: AppFailure }),
  Rpc.make("GetSpendingComparison", { payload: {}, success: returns<typeof Reports, "spendingComparison">(), error: AppFailure }),
  Rpc.make("GetCategorySpending", { payload: Months, success: returns<typeof Reports, "categorySpending">(), error: AppFailure }),
  Rpc.make("GetDashboards", { payload: {}, success: returns<typeof Dashboards, "list">(), error: AppFailure }),
  Rpc.make("CreateDashboard", { payload: { name: Name }, success: returns<typeof Dashboards, "create">(), error: AppFailure }),
  Rpc.make("SaveDashboard", {
    payload: { id: Id, name: Schema.optional(Name), widgets: Schema.optional(Schema.Array(DashboardWidget)) },
    success: returns<typeof Dashboards, "save">(),
    error: AppFailure,
  }),
  Rpc.make("DeleteDashboard", { payload: { id: Id }, success: returns<typeof Dashboards, "remove">(), error: AppFailure }),
)
