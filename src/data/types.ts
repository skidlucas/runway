import type { Rpc, RpcGroup } from "effect/rpc"
import type { AppRpcs } from "#domain/rpcs/AppRpcs"

type Rpcs = RpcGroup.Rpcs<typeof AppRpcs>

/** What an RPC answers, by its tag: the shape pages read from its query. */
export type Out<Tag extends Rpcs["_tag"]> = Rpc.Success<Rpc.ExtractTag<Rpcs, Tag>>
/** What an RPC takes, by its tag. */
export type In<Tag extends Rpcs["_tag"]> = Rpc.Payload<Rpc.ExtractTag<Rpcs, Tag>>

export type AccountItem = Out<"GetAccounts">[number]
export type CategoryGroup = Out<"GetCategories">[number]
export type CategoryItem = CategoryGroup["categories"][number]
export type PayeeName = Out<"GetPayeeNames">[number]
export type TxPage = Out<"ListTransactions">
export type TxRow = TxPage["rows"][number]
export type ScheduledRow = Out<"GetScheduledRows">["rows"][number]
export type ScheduleItem = Out<"GetSchedules">[number]
export type Recorded = Out<"UpdateTransaction">
export type ScheduleSuggestion = Out<"GetScheduleSuggestions">[number]
export type Forecast = Out<"GetForecast">
export type InsightView = Out<"GetInsightView">
export type InsightBar = InsightView["bars"][number]
export type Findings = Out<"GetFindings">
export type SavedView = Out<"GetSavedViews">[number]
export type Payee = Out<"GetPayees">[number]
export type Upcoming = Out<"GetUpcoming">
export type Dashboard = Out<"GetDashboards">[number]
export type CashFlow = Out<"GetCashFlow">
export type WealthOverview = Out<"GetWealth">
export type WealthItem = WealthOverview["items"][number]
export type CoinHistory = Out<"GetCoinHistory">
export type RefreshResult = Out<"RefreshValuations">
export type RuleItem = Out<"GetRules">[number]
export type RuleSuggestionItem = Out<"GetRuleSuggestions">[number]
