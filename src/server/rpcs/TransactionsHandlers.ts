import { TransactionsRpcs } from "#domain/rpcs/TransactionsRpcs"
import { runRpc } from "../runtime.ts"
import { Entries } from "../services/entries.ts"
import { Receipts } from "../services/receipts.ts"
import { Transactions } from "../services/transactions.ts"

export const TransactionsHandlers = TransactionsRpcs.toLayer({
  ListTransactions: (filter) => runRpc(Transactions.use((s) => s.list(filter))),
  CreateTransaction: (input) => runRpc(Entries.use((s) => s.record(input))),
  ReadReceipt: (input) => runRpc(Receipts.use((s) => s.read(input))),
  RecordCapture: (input) => runRpc(Entries.use((s) => s.recordMany(input))),
  UpdateTransaction: ({ id, ...patch }) => runRpc(Entries.use((s) => s.amend(id, patch))),
  DeleteTransactions: ({ ids }) => runRpc(Transactions.use((s) => s.remove(ids))),
  RestoreTransactions: ({ undoId }) => runRpc(Transactions.use((s) => s.restore(undoId))),
  SetTransactionsCleared: ({ ids, cleared }) => runRpc(Transactions.use((s) => s.setCleared(ids, cleared))),
  SetTransactionsCategory: ({ ids, categoryId }) => runRpc(Transactions.use((s) => s.setCategory(ids, categoryId))),
})
