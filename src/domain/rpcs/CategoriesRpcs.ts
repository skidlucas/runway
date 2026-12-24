import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"
import type { Categories } from "#server/services/categories"
import { Id, Ids, Name } from "../inputs.ts"
import { AppFailure, OpaqueDefect, returns } from "../rpc.ts"

const NullableId = Schema.NullOr(Id)

export const CategoriesRpcs = RpcGroup.make(
  Rpc.make("GetCategories", { payload: {}, success: returns<typeof Categories, "tree">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("CreateStarterCategories", { payload: {}, success: returns<typeof Categories, "createStarterSet">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("CreateCategoryGroup", {
    payload: { name: Name, isIncome: Schema.optional(Schema.Boolean) },
    success: returns<typeof Categories, "createGroup">(),
    error: AppFailure,
    defect: OpaqueDefect,
  }),
  Rpc.make("UpdateCategoryGroup", {
    payload: { id: Id, name: Schema.optional(Name), hidden: Schema.optional(Schema.Boolean) },
    success: returns<typeof Categories, "updateGroup">(),
    error: AppFailure,
    defect: OpaqueDefect,
  }),
  Rpc.make("DeleteCategoryGroup", {
    payload: { id: Id, reassignTo: NullableId },
    success: returns<typeof Categories, "deleteGroup">(),
    error: AppFailure,
    defect: OpaqueDefect,
  }),
  Rpc.make("CreateCategory", {
    payload: { groupId: Id, name: Name },
    success: returns<typeof Categories, "create">(),
    error: AppFailure,
    defect: OpaqueDefect,
  }),
  Rpc.make("UpdateCategory", {
    payload: { id: Id, name: Schema.optional(Name), hidden: Schema.optional(Schema.Boolean), groupId: Schema.optional(Id) },
    success: returns<typeof Categories, "update">(),
    error: AppFailure,
    defect: OpaqueDefect,
  }),
  Rpc.make("DeleteCategory", {
    payload: { id: Id, reassignTo: NullableId },
    success: returns<typeof Categories, "remove">(),
    error: AppFailure,
    defect: OpaqueDefect,
  }),
  Rpc.make("ReorderCategories", {
    payload: { order: Schema.Array(Schema.Struct({ groupId: Id, categoryIds: Ids })) },
    success: returns<typeof Categories, "reorder">(),
    error: AppFailure,
    defect: OpaqueDefect,
  }),
)
