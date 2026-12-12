import { Context, Layer } from "effect"
import { RpcClient, type RpcClientError } from "effect/rpc"
import { AccountsRpcs } from "#domain/rpcs/AccountsRpcs"

export class Accounts extends Context.Service<Accounts, RpcClient.FromGroup<typeof AccountsRpcs, RpcClientError.RpcClientError>>()(
  "accounts/Accounts",
) {
  static readonly layer = Layer.effect(Accounts, RpcClient.make(AccountsRpcs)).pipe(
    Layer.provide(RpcClient.layerProtocolHttp({ url: "/rpc" })),
  )
}
