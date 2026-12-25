import { Cause, Context, Effect, Fiber, Layer, Scope, Semaphore } from "effect"
import { HttpClient } from "effect/http"
import { RpcClient, type RpcClientError, type RpcSerialization } from "effect/rpc"
import { UiRpc } from "effect/ui"
import { AppRpcs } from "#domain/rpcs/AppRpcs"
import { AppUi } from "#components/app-ui"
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
        // The RPC client reads the body whatever the status: a 401 would pass for an unreadable answer.
        Effect.updateService(HttpClient.HttpClient, HttpClient.filterStatusOk),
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
      if (typeof call !== "function") return call
      return (...args: ReadonlyArray<unknown>) => {
        // Messages are chosen from a `UiRpcError`, which the Commands and queries only make further out.
        const answer = UiRpc.wrap((call as (...args: ReadonlyArray<unknown>) => Effect.Effect<unknown, unknown>)(...args))
        return skip.has(tag) ? answer : answer.pipe(Effect.tapCause((cause) => (Cause.hasInterruptsOnly(cause) ? Effect.void : report(Cause.squash(cause)))))
      }
    },
  })

// These writes change rows already on screen: they reach the server one at a time, in the order they
// were made, whichever screen made them. Sent side by side, two calls can be handled in either order:
// a double click on the cleared mark could leave the operation cleared. A Command's `queue` mode can't
// do it, as it only orders the runs of one Command in one component: an amount typed just before
// "Tout remettre à zéro" would then be written after it.
// A new operation shows before it is written: an edit made meanwhile must reach the server after it.
//
// They also look done before they are: leaving the page meanwhile interrupts its Commands, which must not
// undo the write. It goes on by itself, then has the next page's data reloaded.
const IN_ORDER = new Set<string | symbol>([
  "SetBudgetAmount",
  "MoveBudget",
  "FillBudget",
  "CreateTransaction",
  "UpdateTransaction",
  "SetTransactionsCleared",
  "SetTransactionsCategory",
  "DeleteTransactions",
  "SkipSchedule",
  "PostSchedule",
])

const inOrder = (api: Client, lane: Semaphore.Semaphore, reload: Effect.Effect<void>) =>
  new Proxy(api, {
    get: (target, tag) => {
      const call = Reflect.get(target, tag)
      return typeof call !== "function" || !IN_ORDER.has(tag)
        ? call
        : (...args: ReadonlyArray<unknown>) =>
            Effect.uninterruptibleMask((restore) =>
              Effect.gen(function* () {
                const write = yield* Effect.forkDetach(
                  Effect.interruptible(lane.withPermit((call as (...args: ReadonlyArray<unknown>) => Effect.Effect<unknown, unknown>)(...args))),
                )
                return yield* restore(Fiber.join(write)).pipe(Effect.onInterrupt(() => Effect.forkDetach(Fiber.await(write).pipe(Effect.andThen(reload)))))
              }),
            )
    },
  })

/** Every server call, for the Commands. A failure is toasted here, so a page only handles successes. */
export class Api extends Context.Service<Api, Client>()("data/Api") {
  static readonly layer = Layer.effect(
    Api,
    Effect.gen(function* () {
      const toasts = yield* Toasts
      const ui = yield* AppUi
      const lane = yield* Semaphore.make(1)
      return inOrder(reporting(yield* Connection, toasts.failed, REPORTED_INLINE), lane, ui.request({ _tag: "ReloadData" }))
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
