import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"
import type { Payees } from "#server/services/payees"
import { Id, Ids, Name } from "../inputs.ts"
import { AppFailure, OpaqueDefect, returns } from "../rpc.ts"

export const PayeesRpcs = RpcGroup.make(
  Rpc.make("GetPayees", { payload: {}, success: returns<typeof Payees, "list">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("GetPayeeNames", { payload: {}, success: returns<typeof Payees, "names">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("RenamePayee", { payload: { id: Id, name: Name }, success: returns<typeof Payees, "rename">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("MergePayees", { payload: { sourceIds: Ids, targetId: Id }, success: returns<typeof Payees, "merge">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("DeleteUnusedPayees", { payload: {}, success: returns<typeof Payees, "deleteUnused">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("ResolvePayee", { payload: { name: Name }, success: Schema.String, error: AppFailure, defect: OpaqueDefect }),
)
