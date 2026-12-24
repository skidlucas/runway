import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"
import type { AccountDto } from "#server/services/accounts"
import { AccountKind, Cents, Day, Id, Ids, Name } from "../inputs.ts"
import { AppFailure, OpaqueDefect, dto } from "../rpc.ts"

export const AccountsRpcs = RpcGroup.make(
  Rpc.make("GetAccounts", { payload: {}, success: dto<ReadonlyArray<AccountDto>>(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("CreateAccount", {
    payload: {
      name: Name,
      kind: AccountKind,
      offBudget: Schema.Boolean,
      startingBalance: Cents,
      startingDate: Schema.optional(Day),
    },
    success: Schema.String,
    error: AppFailure,
    defect: OpaqueDefect,
  }),
  Rpc.make("UpdateAccount", {
    payload: {
      id: Id,
      name: Schema.optional(Name),
      kind: Schema.optional(AccountKind),
      offBudget: Schema.optional(Schema.Boolean),
      inForecast: Schema.optional(Schema.Boolean),
      inNetWorth: Schema.optional(Schema.Boolean),
    },
    error: AppFailure,
    defect: OpaqueDefect,
  }),
  Rpc.make("SetAccountClosed", { payload: { id: Id, closed: Schema.Boolean }, error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("DeleteAccount", { payload: { id: Id }, error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("ReorderAccounts", { payload: { ids: Ids }, error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("ReconcileAccount", {
    payload: { id: Id, statementBalance: Cents },
    success: Schema.Struct({ adjustment: Schema.Number }),
    error: AppFailure,
    defect: OpaqueDefect,
  }),
)
