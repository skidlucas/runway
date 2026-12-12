import { Effect, Layer, Option } from "effect"
import { Query, UiRpc } from "effect/ui"
import { AppRpcs } from "#domain/rpcs/AppRpcs"
import { TxCursorInput } from "#domain/rpcs/TransactionsRpcs"
import { reads } from "#domain/written"
import { QueryApi } from "./Api.ts"

const staleTime = "5 minutes"
const rpc = { group: AppRpcs, client: QueryApi, staleTime } as const

export class GetAccounts extends UiRpc.QueryService<GetAccounts>()("data/GetAccounts", {
  ...rpc,
  tag: "GetAccounts",
  tags: reads("accounts"),
}) {}

export class GetCategories extends UiRpc.QueryService<GetCategories>()("data/GetCategories", {
  ...rpc,
  tag: "GetCategories",
  tags: reads("categories"),
}) {}

/** Payees with their usage counts, which read every transaction. */
export class GetPayees extends UiRpc.QueryService<GetPayees>()("data/GetPayees", { ...rpc, tag: "GetPayees", tags: reads("payees") }) {}

export class GetPayeeNames extends UiRpc.QueryService<GetPayeeNames>()("data/GetPayeeNames", {
  ...rpc,
  tag: "GetPayeeNames",
  tags: reads("payeeNames"),
}) {}

export class GetBudgetMonth extends UiRpc.QueryService<GetBudgetMonth>()("data/GetBudgetMonth", {
  ...rpc,
  tag: "GetBudgetMonth",
  tags: reads("budget"),
}) {}

export class GetAgeOfMoney extends UiRpc.QueryService<GetAgeOfMoney>()("data/GetAgeOfMoney", {
  ...rpc,
  tag: "GetAgeOfMoney",
  tags: reads("ageOfMoney"),
}) {}

export class GetRules extends UiRpc.QueryService<GetRules>()("data/GetRules", { ...rpc, tag: "GetRules", tags: reads("rules") }) {}

export class GetRuleSuggestions extends UiRpc.QueryService<GetRuleSuggestions>()("data/GetRuleSuggestions", {
  ...rpc,
  tag: "GetRuleSuggestions",
  tags: reads("ruleSuggestions"),
}) {}

export class GetForecast extends UiRpc.QueryService<GetForecast>()("data/GetForecast", {
  ...rpc,
  tag: "GetForecast",
  tags: reads("forecast"),
}) {}

export class GetUpcoming extends UiRpc.QueryService<GetUpcoming>()("data/GetUpcoming", {
  ...rpc,
  tag: "GetUpcoming",
  tags: reads("upcoming"),
}) {}

export class GetScheduledRows extends UiRpc.QueryService<GetScheduledRows>()("data/GetScheduledRows", {
  ...rpc,
  tag: "GetScheduledRows",
  tags: reads("scheduledRows"),
}) {}

export class GetSchedules extends UiRpc.QueryService<GetSchedules>()("data/GetSchedules", {
  ...rpc,
  tag: "GetSchedules",
  tags: reads("schedules"),
}) {}

export class GetScheduleSuggestions extends UiRpc.QueryService<GetScheduleSuggestions>()("data/GetScheduleSuggestions", {
  ...rpc,
  tag: "GetScheduleSuggestions",
  tags: reads("scheduleSuggestions"),
}) {}

export class GetInsightView extends UiRpc.QueryService<GetInsightView>()("data/GetInsightView", {
  ...rpc,
  tag: "GetInsightView",
  tags: reads("insightView"),
}) {}

export class GetFindings extends UiRpc.QueryService<GetFindings>()("data/GetFindings", {
  ...rpc,
  tag: "GetFindings",
  tags: reads("findings"),
}) {}

export class GetSavedViews extends UiRpc.QueryService<GetSavedViews>()("data/GetSavedViews", {
  ...rpc,
  tag: "GetSavedViews",
  tags: reads("savedViews"),
}) {}

export class GetWealth extends UiRpc.QueryService<GetWealth>()("data/GetWealth", { ...rpc, tag: "GetWealth", tags: reads("wealth") }) {}

/** The assets of the wealth overview, without the accounts and their history. */
export class GetWealthAssets extends UiRpc.QueryService<GetWealthAssets>()("data/GetWealthAssets", {
  ...rpc,
  tag: "GetWealthAssets",
  tags: reads("wealthAssets"),
}) {}

/** A coin's daily prices over the last year and hourly ones over 7 days, from D1: the detail slices them by period. */
export class GetCoinHistory extends UiRpc.QueryService<GetCoinHistory>()("data/GetCoinHistory", {
  ...rpc,
  tag: "GetCoinHistory",
  tags: reads("coinHistory"),
}) {}

export class GetDashboards extends UiRpc.QueryService<GetDashboards>()("data/GetDashboards", {
  ...rpc,
  tag: "GetDashboards",
  tags: reads("dashboards"),
}) {}

export class GetAccountsTotal extends UiRpc.QueryService<GetAccountsTotal>()("data/GetAccountsTotal", {
  ...rpc,
  tag: "GetAccountsTotal",
  tags: reads("accountsTotal"),
}) {}

export class GetCashFlow extends UiRpc.QueryService<GetCashFlow>()("data/GetCashFlow", {
  ...rpc,
  tag: "GetCashFlow",
  tags: reads("cashFlow"),
}) {}

export class GetSpendingComparison extends UiRpc.QueryService<GetSpendingComparison>()("data/GetSpendingComparison", {
  ...rpc,
  tag: "GetSpendingComparison",
  tags: reads("spendingComparison"),
}) {}

export class GetCategorySpending extends UiRpc.QueryService<GetCategorySpending>()("data/GetCategorySpending", {
  ...rpc,
  tag: "GetCategorySpending",
  tags: reads("categorySpending"),
}) {}

/** Whether AI is set up: it only changes with the deployment's settings. */
export class GetAiStatus extends UiRpc.QueryService<GetAiStatus>()("data/GetAiStatus", {
  ...rpc,
  staleTime: "Infinity",
  tag: "GetAiStatus",
  tags: reads("aiStatus"),
}) {}

const TX_PAGE = 200
const ListTransactionsSchemas = UiRpc.schemas({ group: AppRpcs, tag: "ListTransactions" })
const { limit: _limit, after: _after, ...TxFilterFields } = ListTransactionsSchemas.args.fields

/** A register's operations, 200 at a time from the newest. */
export class ListTransactions extends Query.InfiniteService<ListTransactions>()("data/ListTransactions", {
  args: TxFilterFields,
  page: ListTransactionsSchemas.success,
  items: (page) => page.rows,
  key: (row) => row.id,
  error: ListTransactionsSchemas.error,
  cursor: TxCursorInput,
  next: (last, pages) => {
    const loaded = pages.reduce((n, page) => n + page.rows.length, 0)
    return last.next && loaded < (pages[0].total ?? 0) ? Option.some(last.next) : Option.none()
  },
  staleTime,
  tags: reads("transactions"),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* QueryApi
      return (filter, after) =>
        UiRpc.wrap(api.ListTransactions({ ...filter, limit: TX_PAGE, ...(Option.isSome(after) ? { after: after.value } : {}) }))
    }),
  )
}

/** Every query of the app, over one client that reports its load failures. */
export const QueriesLive = Layer.mergeAll(
  GetAccounts.layer,
  GetCategories.layer,
  GetPayees.layer,
  GetPayeeNames.layer,
  GetBudgetMonth.layer,
  GetAgeOfMoney.layer,
  GetRules.layer,
  GetRuleSuggestions.layer,
  GetForecast.layer,
  GetUpcoming.layer,
  GetScheduledRows.layer,
  GetSchedules.layer,
  GetScheduleSuggestions.layer,
  GetInsightView.layer,
  GetFindings.layer,
  GetSavedViews.layer,
  GetWealth.layer,
  GetWealthAssets.layer,
  GetCoinHistory.layer,
  GetDashboards.layer,
  GetAccountsTotal.layer,
  GetCashFlow.layer,
  GetSpendingComparison.layer,
  GetCategorySpending.layer,
  GetAiStatus.layer,
  ListTransactions.layer,
).pipe(Layer.provide(QueryApi.layer))
