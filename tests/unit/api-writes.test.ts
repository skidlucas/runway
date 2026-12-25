import { Deferred, Effect, Fiber, Layer, Stream } from "effect"
import { expect, it } from "vitest"
import { AppUi } from "#components/app-ui"
import { Toasts } from "#components/toast"
import { Api, type Client, RpcConnect } from "#data/Api"

it("finishes the writes of a page that is left, in order, then reloads the data", async () => {
  const written: Array<string> = []
  const requests: Array<string> = []
  await Effect.runPromise(
    Effect.gen(function* () {
      const answer = yield* Deferred.make<void>()
      const reloaded = yield* Deferred.make<void>()
      const write = (name: string) => () =>
        Deferred.await(answer).pipe(
          Effect.andThen(
            Effect.sync(() => {
              written.push(name)
            }),
          ),
        )
      const client = { UpdateTransaction: write("edit"), SetBudgetAmount: write("budget") } as unknown as Client
      const ui = Layer.succeed(AppUi, {
        request: (request) =>
          Effect.sync(() => {
            requests.push(request._tag)
          }).pipe(
            Effect.andThen(() => (requests.length === 2 ? Deferred.succeed(reloaded, undefined) : Effect.void)),
            Effect.asVoid,
          ),
        requests: Stream.empty,
      })
      const layer = Api.layer.pipe(
        Layer.provide([Layer.succeed(RpcConnect, Effect.succeed(client)), Layer.succeed(Toasts, {} as unknown as Toasts["Service"]), ui]),
      )
      yield* Effect.gen(function* () {
        const api = yield* Api
        const edit = yield* Effect.forkChild(api.UpdateTransaction({ id: "a" }), { startImmediately: true })
        // Still behind the edit when the page is left: it has not reached the server at all.
        const budget = yield* Effect.forkChild(api.SetBudgetAmount({ month: "2026-10", categoryId: "c", amount: 1 }), { startImmediately: true })
        yield* Fiber.interrupt(edit)
        yield* Fiber.interrupt(budget)
        expect(written).toEqual([])
        yield* Deferred.succeed(answer, undefined)
        yield* Deferred.await(reloaded)
      }).pipe(Effect.provide(layer))
    }),
  )
  expect(written).toEqual(["edit", "budget"])
  expect(requests).toEqual(["ReloadData", "ReloadData"])
})
