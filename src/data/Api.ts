import { Cause, Context, Effect, Layer } from "effect"
import { RpcClient, type RpcClientError } from "effect/rpc"
import { AppRpcs } from "#domain/rpcs/AppRpcs"
import { Toasts } from "#components/toast"

type Client = RpcClient.FromGroup<typeof AppRpcs, RpcClientError.RpcClientError>

const client = RpcClient.make(AppRpcs).pipe(Effect.provide(RpcClient.layerProtocolHttp({ url: "/rpc" })))

// Searches show their failure in their own list instead, and so does the duplicates count of an import; the daily schedule sync retries quietly.
const REPORTED_INLINE = new Set<string | symbol>(["SearchCoins", "SearchSymbols", "SearchCommunes", "SyncSchedules", "CountDuplicates"])

const reporting = (api: Client, report: (error: unknown) => Effect.Effect<void>, skip: ReadonlySet<string | symbol> = new Set()) =>
  new Proxy(api, {
    get: (target, tag) => {
      const call = Reflect.get(target, tag)
      return typeof call !== "function" || skip.has(tag)
        ? call
        : (...args: ReadonlyArray<unknown>) =>
            (call as (...args: ReadonlyArray<unknown>) => Effect.Effect<unknown, unknown>)(...args).pipe(
              Effect.tapCause((cause) => (Cause.hasInterruptsOnly(cause) ? Effect.void : report(Cause.squash(cause)))),
            )
    },
  })

/** Every server call, for the Commands. A failure is toasted here, so a page only handles successes. */
export class Api extends Context.Service<Api, Client>()("data/Api") {
  static readonly layer = Layer.effect(
    Api,
    Effect.gen(function* () {
      const toasts = yield* Toasts
      return reporting(yield* client, toasts.failed, REPORTED_INLINE)
    }),
  )
}

/**
 * The same calls for the queries, which also say when data fails to load: a screen would otherwise
 * stay on its skeleton or its error state without telling why.
 */
export class QueryApi extends Context.Service<QueryApi, Client>()("data/QueryApi") {
  static readonly layer = Layer.effect(
    QueryApi,
    Effect.gen(function* () {
      const toasts = yield* Toasts
      return reporting(yield* client, toasts.loadFailed)
    }),
  )
}
