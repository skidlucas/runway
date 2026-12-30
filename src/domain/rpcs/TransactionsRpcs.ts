import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"
import type { Entries } from "#server/services/entries"
import type { Receipts } from "#server/services/receipts"
import type { Transactions } from "#server/services/transactions"
import { Cents, Day, Id, Ids, Month, Name, Notes, PayeeInput, ReceiptFile, SearchText } from "../inputs.ts"
import { MAX_CAPTURED_ROWS } from "../capture.ts"
import { AppFailure, OpaqueDefect, returns } from "../rpc.ts"

const NullableId = Schema.NullOr(Id)

const SplitInput = Schema.Struct({
  amount: Cents,
  categoryId: NullableId,
  notes: Schema.optional(Schema.NullOr(Notes)),
})

export const TxCursorInput = Schema.Struct({ date: Day, createdAt: Schema.String, id: Id, balance: Schema.NullOr(Schema.Int) })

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
  after: Schema.optional(TxCursorInput),
})

export const TransactionsRpcs = RpcGroup.make(
  Rpc.make("ListTransactions", { payload: TxFilterInput, success: returns<typeof Transactions, "list">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("CreateTransaction", {
    payload: {
      id: Schema.optional(Id),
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
    defect: OpaqueDefect,
  }),
  Rpc.make("ReadReceipt", {
    payload: { file: ReceiptFile, today: Day, lists: Schema.optional(Schema.Boolean) },
    success: returns<typeof Receipts, "read">(),
    error: AppFailure,
    defect: OpaqueDefect,
  }),
  Rpc.make("RecordCapture", {
    payload: {
      accountId: Id,
      entries: Schema.Array(
        Schema.Struct({
          id: Id,
          date: Day,
          amount: Cents,
          payee: PayeeInput,
          categoryId: NullableId,
          cleared: Schema.Boolean,
          importedPayee: Name,
          splits: Schema.optional(Schema.Array(SplitInput)),
        }),
      ).check(Schema.isMaxLength(MAX_CAPTURED_ROWS, { message: `Plus de ${MAX_CAPTURED_ROWS} opérations : découpe la capture` })),
      clear: Schema.Array(Schema.Struct({ id: Id, date: Day, amount: Cents })).check(Schema.isMaxLength(MAX_CAPTURED_ROWS)),
    },
    success: returns<typeof Entries, "recordMany">(),
    error: AppFailure,
    defect: OpaqueDefect,
  }),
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
    defect: OpaqueDefect,
  }),
  Rpc.make("DeleteTransactions", { payload: { ids: Ids }, success: returns<typeof Transactions, "remove">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("RestoreTransactions", { payload: { undoId: Id }, success: returns<typeof Transactions, "restore">(), error: AppFailure, defect: OpaqueDefect }),
  Rpc.make("SetTransactionsCleared", {
    payload: { ids: Ids, cleared: Schema.Boolean },
    success: returns<typeof Transactions, "setCleared">(),
    error: AppFailure,
    defect: OpaqueDefect,
  }),
  Rpc.make("SetTransactionsCategory", {
    payload: { ids: Ids, categoryId: NullableId },
    success: returns<typeof Transactions, "setCategory">(),
    error: AppFailure,
    defect: OpaqueDefect,
  }),
)
