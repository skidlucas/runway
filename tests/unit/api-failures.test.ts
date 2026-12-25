import { Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { RpcSerialization } from "effect/rpc"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AppUi } from "#components/app-ui"
import { failureMessage, Toasts } from "#components/toast"
import { Api, QueryApi, RpcConnect } from "#data/Api"
import { UNEXPECTED_ERROR } from "#server/errors"

/** What each failed call tells the user when every request to the server ends as `fetch` does. */
const messages = async (fetch: () => Promise<Response>) => {
  const told: Array<string | null> = []
  const tell = (error: unknown) => Effect.sync(() => void told.push(failureMessage(error)))
  const toasts = Layer.succeed(Toasts, { failed: tell, loadFailed: tell } as unknown as Toasts["Service"])
  const connect = RpcConnect.http.pipe(
    Layer.provide([
      FetchHttpClient.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch as typeof globalThis.fetch))),
      RpcSerialization.layerJson,
    ]),
  )
  await Effect.runPromise(
    Effect.gen(function* () {
      const api = yield* Api
      const queries = yield* QueryApi
      yield* Effect.exit(api.SeedDemo({}))
      yield* Effect.exit(queries.GetAccounts({}))
      // Kept quiet by `Api`: the end of an import reports it itself.
      yield* Effect.exit(api.SyncSchedules({ timeZone: "Europe/Paris" }).pipe(Effect.tapError(tell)))
    }).pipe(Effect.provide(Layer.mergeAll(Api.layer, QueryApi.layer).pipe(Layer.provide([connect, toasts, AppUi.layer])))),
  )
  return told
}

describe("a failed server call", () => {
  beforeEach(() => {
    const location = { origin: "http://localhost", pathname: "/login", assign: vi.fn() }
    vi.stubGlobal("location", location)
    vi.stubGlobal("window", { location })
  })
  afterEach(() => vi.unstubAllGlobals())

  it("says the server can't be reached when the network is down", async () => {
    const message = "Connexion au serveur impossible"
    expect(await messages(() => Promise.reject(new TypeError("Failed to fetch")))).toEqual([message, message, message])
  })

  it.each([
    ["an error", 500],
    ["something else than a result", 200],
  ])("stays generic when the server answers with %s", async (_, status) => {
    expect(await messages(async () => new Response("<html></html>", { status }))).toEqual([UNEXPECTED_ERROR, UNEXPECTED_ERROR, UNEXPECTED_ERROR])
  })

  it("says nothing when the session ended, as the page leaves for the login", async () => {
    expect(await messages(async () => new Response("Unauthorized", { status: 401 }))).toEqual([null, null, null])
  })
})
