import { Effect } from "effect"
import { InsightsRpcs } from "#domain/rpcs/InsightsRpcs"
import { runRpc } from "../runtime.ts"
import { Ai } from "../services/ai.ts"
import { Categorizer } from "../services/categorize.ts"
import { Insights } from "../services/insights.ts"

export const InsightsHandlers = InsightsRpcs.toLayer({
  GetInsightView: (query) => runRpc(Insights.use((s) => s.view(query))),
  GetFindings: () => runRpc(Insights.use((s) => s.findings)),
  GetAiAnalysis: () => runRpc(Insights.use((s) => s.analysis)),
  InterpretQuestion: ({ question }) => runRpc(Insights.use((s) => s.interpret(question))),
  GetSavedViews: () => runRpc(Insights.use((s) => s.savedViews)),
  SaveView: ({ name, config }) => runRpc(Insights.use((s) => s.saveView(name, config))),
  DeleteView: ({ id }) => runRpc(Insights.use((s) => s.deleteView(id))),
  GetAiStatus: () => runRpc(Ai.use((a) => Effect.succeed(a.status))),
  SuggestCategories: ({ ids }) => runRpc(Categorizer.use((c) => c.suggest(ids))),
})
