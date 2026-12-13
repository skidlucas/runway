import { AccountsRpcs } from "#domain/rpcs/AccountsRpcs"
import { runRpc } from "../runtime.ts"
import { Accounts } from "../services/accounts.ts"

export const AccountsHandlers = AccountsRpcs.toLayer({
  GetAccounts: () => runRpc(Accounts.use((s) => s.list)),
  CreateAccount: (input) => runRpc(Accounts.use((s) => s.create(input))),
  UpdateAccount: ({ id, ...patch }) => runRpc(Accounts.use((s) => s.update(id, patch))),
  SetAccountClosed: ({ id, closed }) => runRpc(Accounts.use((s) => s.setClosed(id, closed))),
  DeleteAccount: ({ id }) => runRpc(Accounts.use((s) => s.remove(id))),
  ReorderAccounts: ({ ids }) => runRpc(Accounts.use((s) => s.reorder(ids))),
  ReconcileAccount: ({ id, statementBalance }) => runRpc(Accounts.use((s) => s.reconcile(id, statementBalance))),
})
