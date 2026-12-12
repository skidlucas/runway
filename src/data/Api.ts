import { Cause, Context, Effect, Layer } from "effect"
import { RpcClient, type RpcClientError } from "effect/rpc"
import { AppRpcs } from "#domain/rpcs/AppRpcs"
import { Toasts } from "#components/toast"

type Client = RpcClient.FromGroup<typeof AppRpcs, RpcClientError.RpcClientError>

const client = RpcClient.make(AppRpcs).pipe(Effect.provide(RpcClient.layerProtocolHttp({ url: "/rpc" })))

/** Every server call, for the Commands: each one reports its own failure. */
export class Api extends Context.Service<Api, Client>()("data/Api") {
  static readonly layer = Layer.effect(Api, client)
}

/**
 * The same calls for the queries, which also say when data fails to load: a screen would otherwise
 * stay on its skeleton or its error state without telling why.
 */
export class QueryApi extends Context.Service<QueryApi, Client>()("data/QueryApi") {
  static readonly layer = Layer.effect(
    QueryApi,
    Effect.gen(function* () {
      const api = yield* client
      const toasts = yield* Toasts
      return new Proxy(api, {
        get: (target, tag) => {
          const call = Reflect.get(target, tag)
          return typeof call !== "function"
            ? call
            : (...args: ReadonlyArray<unknown>) =>
                (call as (...args: ReadonlyArray<unknown>) => Effect.Effect<unknown, unknown>)(...args).pipe(
                  Effect.tapCause((cause) => (Cause.hasInterruptsOnly(cause) ? Effect.void : toasts.loadFailed(Cause.squash(cause)))),
                )
        },
      })
    }),
  )
}
