import { Layer } from "effect"
import { UiRpc } from "effect/ui"
import { AccountsRpcs } from "#domain/rpcs/AccountsRpcs"
import { reads } from "#domain/written"
import { Accounts } from "../services/Accounts.ts"

export class GetAccounts extends UiRpc.QueryService<GetAccounts>()("accounts/GetAccounts", {
  group: AccountsRpcs,
  client: Accounts,
  tag: "GetAccounts",
  staleTime: "5 minutes",
  tags: reads("accounts"),
}) {
  static readonly live = this.layer.pipe(Layer.provide(Accounts.layer))
}
