import { env } from "./env"
import { Cause, Effect, Exit, type Layer, ManagedRuntime, Option } from "effect"
import { AppFailure } from "#domain/rpc"
import { makeAppLayer } from "./app-layer"
import { clientError, ExternalError, Invalid, NotFound, UNEXPECTED_ERROR, userMessageOf } from "./errors"

export type AppServices = Layer.Success<ReturnType<typeof makeAppLayer>>

// The D1 binding and secrets are stable for the life of the isolate, so one runtime is reused.
let runtime: ManagedRuntime.ManagedRuntime<AppServices, never> | undefined

const getRuntime = () => {
  runtime ??= ManagedRuntime.make(makeAppLayer(env))
  return runtime
}

/**
 * What the browser may read of a failure: business errors keep their French message, anything
 * else is logged and replaced by a generic message.
 */
const userMessage = (cause: Cause.Cause<unknown>): string => {
  const failure = Option.getOrUndefined(Cause.findErrorOption(cause))
  // The user only sees a French summary: the provider's own error (revoked key, rate limit,
  // HTTP status) and database failures have to reach the Workers logs.
  if (failure instanceof ExternalError) console.warn(`[${failure.service}] ${failure.message}`, failure.cause)
  else if (!(failure instanceof NotFound || failure instanceof Invalid)) console.error(Cause.pretty(cause))
  return userMessageOf(failure) ?? UNEXPECTED_ERROR
}

/** Runs an effect outside the RPC server, such as the session checks. */
export const runApp = async <A, E>(effect: Effect.Effect<A, E, AppServices>): Promise<A> => {
  const exit = await getRuntime().runPromiseExit(effect)
  if (Exit.isSuccess(exit)) return exit.value
  throw clientError(userMessage(exit.cause))
}

/** Runs an RPC handler with the app's services; every failure reaches the browser as an `AppFailure`. */
export const runRpc = <A, E>(effect: Effect.Effect<A, E, AppServices>): Effect.Effect<A, AppFailure> =>
  getRuntime().contextEffect.pipe(
    Effect.flatMap((context) => Effect.provideContext(effect, context)),
    // A call the browser gave up on stays an interruption, which logs no error.
    Effect.catchCause((cause) => (Cause.hasInterruptsOnly(cause) ? Effect.interrupt : Effect.fail(new AppFailure({ message: userMessage(cause) })))),
  )
