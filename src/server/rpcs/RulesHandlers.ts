import { Effect } from "effect"
import { RulesRpcs } from "#domain/rpcs/RulesRpcs"
import { runRpc } from "../runtime.ts"
import { Rules } from "../services/rules.ts"

export const RulesHandlers = RulesRpcs.toLayer({
  GetRules: () => runRpc(Rules.use((s) => s.list)),
  CreateRule: ({ rule: input, applyNow }) =>
    runRpc(
      Effect.gen(function* () {
        const rules = yield* Rules
        const rule = yield* rules.create(input)
        const applied = applyNow ? yield* rules.applyToUncategorized(rule.id) : 0
        return { rule, applied }
      }),
    ),
  UpdateRule: ({ id, rule }) => runRpc(Rules.use((s) => s.update(id, rule))),
  DeleteRule: ({ id }) => runRpc(Rules.use((s) => s.remove(id))),
  ReorderRules: ({ ids }) => runRpc(Rules.use((s) => s.reorder(ids))),
  ApplyRule: ({ id }) => runRpc(Rules.use((s) => s.applyToUncategorized(id))),
  GetRuleSuggestions: () => runRpc(Rules.use((s) => s.suggestions)),
})
