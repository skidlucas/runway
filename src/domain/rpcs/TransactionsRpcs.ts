import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"
import type { Entries } from "#server/services/entries"
import type { Receipts } from "#server/services/receipts"
import type { Transactions } from "#server/services/transactions"
import { Cents, Day, Id, Ids, Month, Notes, PayeeInput, ReceiptFile, SearchText } from "../inputs.ts"
import { AppFailure, returns } from "../rpc.ts"

const NullableId = Schema.NullOr(Id)

const SplitInput = Schema.Struct({
  amount: Cents,
  categoryId: NullableId,
  notes: Schema.optional(Schema.NullOr(Notes)),
})

export const TxFilterInput = Schema.Struct({
  accountId: Schema.optional(Id),
  categoryId: Schema.optional(Id),
  payeeId: Schema.optional(Id),
  month: Schema.optional(Month),
  from: Schema.optional(Day),
  to: Schema.optional(Day),
  search: Schema.optional(SearchText),
  uncategorized: Schema.optional(Schema.Boolean),
  limit: Schema.optional(Schema.Int),
  after: Schema.optional(Schema.Struct({ date: Day, createdAt: Schema.String, id: Id, balance: Schema.NullOr(Schema.Int) })),
})

export const TransactionsRpcs = RpcGroup.make(
  Rpc.make("ListTransactions", { payload: TxFilterInput, success: returns<typeof Transactions, "list">(), error: AppFailure }),
  Rpc.make("CreateTransaction", {
    payload: {
      accountId: Id,
      date: Day,
      amount: Cents,
      payee: PayeeInput,
      categoryId: Schema.optional(NullableId),
      notes: Schema.optional(Schema.NullOr(Notes)),
      cleared: Schema.optional(Schema.Boolean),
      splits: Schema.optional(Schema.Array(SplitInput)),
    },
    success: returns<typeof Entries, "record">(),
    error: AppFailure,
  }),
  Rpc.make("ReadReceipt", { payload: { file: ReceiptFile, today: Day }, success: returns<typeof Receipts, "read">(), error: AppFailure }),
  Rpc.make("UpdateTransaction", {
    payload: {
      id: Id,
      accountId: Schema.optional(Id),
      date: Schema.optional(Day),
      amount: Schema.optional(Cents),
      payee: Schema.optional(PayeeInput),
      categoryId: Schema.optional(NullableId),
      notes: Schema.optional(Schema.NullOr(Notes)),
      cleared: Schema.optional(Schema.Boolean),
      splits: Schema.optional(Schema.NullOr(Schema.Array(SplitInput))),
    },
    success: returns<typeof Entries, "amend">(),
    error: AppFailure,
  }),
  Rpc.make("DeleteTransactions", { payload: { ids: Ids }, success: returns<typeof Transactions, "remove">(), error: AppFailure }),
  Rpc.make("RestoreTransactions", { payload: { undoId: Id }, success: returns<typeof Transactions, "restore">(), error: AppFailure }),
  Rpc.make("SetTransactionsCleared", {
    payload: { ids: Ids, cleared: Schema.Boolean },
    success: returns<typeof Transactions, "setCleared">(),
    error: AppFailure,
  }),
  Rpc.make("SetTransactionsCategory", {
    payload: { ids: Ids, categoryId: NullableId },
    success: returns<typeof Transactions, "setCategory">(),
    error: AppFailure,
  }),
)
