import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"
import type { Ai } from "#server/services/ai"
import type { Categorizer } from "#server/services/categorize"
import type { Insights } from "#server/services/insights"
import { Id, Ids, InsightQuery, Name, Notes } from "../inputs.ts"
import { AppFailure, OpaqueDefect, returns } from "../rpc.ts"

export const InsightsRpcs = RpcGroup.make(
  Rpc.make("GetInsightView", { payload: InsightQuery, success: returns<typeof Insights, "view">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("GetFindings", { payload: {}, success: returns<typeof Insights, "findings">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("GetAiAnalysis", { payload: {}, success: returns<typeof Insights, "analysis">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("InterpretQuestion", { payload: { question: Notes }, success: returns<typeof Insights, "interpret">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("GetSavedViews", { payload: {}, success: returns<typeof Insights, "savedViews">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("SaveView", {
    payload: { name: Name, config: InsightQuery },
    success: returns<typeof Insights, "saveView">(),
    error: AppFailure,
    defect: OpaqueDefect,
  }),
  Rpc.make("DeleteView", { payload: { id: Id }, success: returns<typeof Insights, "deleteView">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("GetAiStatus", { payload: {}, success: returns<typeof Ai, "status">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("SuggestCategories", {
    payload: { ids: Schema.optional(Ids) },
    success: returns<typeof Categorizer, "suggest">(),
    error: AppFailure,
    defect: OpaqueDefect,
  }),
)
