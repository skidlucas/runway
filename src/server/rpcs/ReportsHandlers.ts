import { ReportsRpcs } from "#domain/rpcs/ReportsRpcs"
import { runRpc } from "../runtime.ts"
import { Dashboards } from "../services/dashboards.ts"
import { Reports } from "../services/reports.ts"

export const ReportsHandlers = ReportsRpcs.toLayer({
  GetAccountsTotal: ({ months }) => runRpc(Reports.use((r) => r.accountsTotal(months))),
  GetCashFlow: ({ months }) => runRpc(Reports.use((r) => r.cashFlow(months))),
  GetSpendingComparison: () => runRpc(Reports.use((r) => r.spendingComparison)),
  GetCategorySpending: ({ months }) => runRpc(Reports.use((r) => r.categorySpending(months))),
  GetDashboards: () => runRpc(Dashboards.use((d) => d.list)),
  CreateDashboard: ({ name }) => runRpc(Dashboards.use((d) => d.create(name))),
  SaveDashboard: ({ id, name, widgets }) =>
    runRpc(
      Dashboards.use((d) =>
        d.save(id, { ...(name === undefined ? {} : { name }), ...(widgets === undefined ? {} : { widgets }) }),
      ),
    ),
  DeleteDashboard: ({ id }) => runRpc(Dashboards.use((d) => d.remove(id))),
})
