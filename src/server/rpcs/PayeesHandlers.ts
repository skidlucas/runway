import { Effect } from "effect"
import { PayeesRpcs } from "#domain/rpcs/PayeesRpcs"
import { runRpc } from "../runtime.ts"
import { Payees } from "../services/payees.ts"

export const PayeesHandlers = PayeesRpcs.toLayer({
  GetPayees: () => runRpc(Payees.use((s) => s.list)),
  GetPayeeNames: () => runRpc(Payees.use((s) => s.names)),
  RenamePayee: ({ id, name }) => runRpc(Payees.use((s) => s.rename(id, name))),
  MergePayees: ({ sourceIds, targetId }) => runRpc(Payees.use((s) => s.merge(sourceIds, targetId))),
  DeleteUnusedPayees: () => runRpc(Payees.use((s) => s.deleteUnused)),
  ResolvePayee: ({ name }) => runRpc(Payees.use((s) => s.resolveNames([name])).pipe(Effect.map((ids) => ids.get(name) ?? ""))),
})
