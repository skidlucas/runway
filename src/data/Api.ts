import { Cause, Context, Effect, Layer, Scope } from "effect"
import type { HttpClient } from "effect/http"
import { RpcClient, type RpcClientError, type RpcSerialization } from "effect/rpc"
import { AppRpcs } from "#domain/rpcs/AppRpcs"
import { Toasts } from "#components/toast"

export type Client = RpcClient.FromGroup<typeof AppRpcs, RpcClientError.RpcClientError>

/**
 * How a client for the server's calls is made: over HTTP in the browser. While a page renders on
 * the server, its calls run in the same isolate instead, with a client made for that render.
 */
export class RpcConnect extends Context.Service<RpcConnect, Effect.Effect<Client, never, Scope.Scope>>()("data/RpcConnect") {
  static readonly http = Layer.effect(
    RpcConnect,
    Effect.map(Effect.context<HttpClient.HttpClient | RpcSerialization.RpcSerialization>(), (context) =>
      RpcClient.make(AppRpcs).pipe(
        Effect.provide(RpcClient.layerProtocolHttp({ url: "/rpc" })),
        Effect.provideContext(Context.omit(Scope.Scope)(context) as Context.Context<HttpClient.HttpClient | RpcSerialization.RpcSerialization>),
      ),
    ),
  )
}

class Connection extends Context.Service<Connection, Client>()("data/Connection") {
  static readonly layer = Layer.effect(
    Connection,
    Effect.gen(function* () {
      const connect = yield* RpcConnect
      return yield* connect
    }),
  )
}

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
      return reporting(yield* Connection, toasts.failed, REPORTED_INLINE)
    }),
  ).pipe(Layer.provide(Connection.layer))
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
      return reporting(yield* Connection, toasts.loadFailed)
    }),
  ).pipe(Layer.provide(Connection.layer))
}
