import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"
import type { RuleDto, Rules } from "#server/services/rules"
import { Id, Ids, RuleAction, RuleCondition, RuleOrigin, RulesOp } from "../inputs.ts"
import { AppFailure, dto, returns } from "../rpc.ts"

export const RuleInput = Schema.Struct({
  conditionsOp: RulesOp,
  conditions: Schema.Array(RuleCondition),
  actions: Schema.Array(RuleAction),
  enabled: Schema.optional(Schema.Boolean),
  origin: Schema.optional(RuleOrigin),
})

export const RulesRpcs = RpcGroup.make(
  Rpc.make("GetRules", { payload: {}, success: returns<typeof Rules, "list">(), error: AppFailure }),
  Rpc.make("CreateRule", {
    payload: { rule: RuleInput, applyNow: Schema.optional(Schema.Boolean) },
    success: dto<{ rule: RuleDto; applied: number }>(),
    error: AppFailure,
  }),
  Rpc.make("UpdateRule", { payload: { id: Id, rule: RuleInput }, success: returns<typeof Rules, "update">(), error: AppFailure }),
  Rpc.make("DeleteRule", { payload: { id: Id }, success: returns<typeof Rules, "remove">(), error: AppFailure }),
  Rpc.make("ReorderRules", { payload: { ids: Ids }, success: returns<typeof Rules, "reorder">(), error: AppFailure }),
  Rpc.make("ApplyRule", { payload: { id: Id }, success: returns<typeof Rules, "applyToUncategorized">(), error: AppFailure }),
  Rpc.make("GetRuleSuggestions", { payload: {}, success: returns<typeof Rules, "suggestions">(), error: AppFailure }),
)
