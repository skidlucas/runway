import type { Context, Effect } from "effect"
import { Schema, SchemaTransformation } from "effect"
import { UNEXPECTED_ERROR } from "#server/errors"

/** Every RPC fails with this: a French message the UI shows as is. */
export class AppFailure extends Schema.TaggedError<AppFailure>()("AppFailure", { message: Schema.String }) {}

/**
 * What reaches the browser when the server can't run a call, such as a payload that fails its
 * schema: the generic message, never the schema's report, which names fields and expected types.
 */
export const OpaqueDefect = Schema.String.pipe(
  Schema.decodeTo(Schema.Unknown, SchemaTransformation.transform<unknown, string>({ decode: (message) => message, encode: () => UNEXPECTED_ERROR })),
)

/**
 * The success of an RPC, typed by the server's own DTO and sent as plain JSON. Nothing is
 * validated at runtime: the server and the browser ship from one build, as with the server
 * functions this replaced.
 */
export const dto = <A>(): Schema.Codec<A, unknown> => Schema.Unknown as unknown as Schema.Codec<A, unknown>

type Returned<F> = F extends (...args: never) => Effect.Effect<infer A, infer _E, infer _R>
  ? A
  : F extends Effect.Effect<infer A, infer _E, infer _R>
    ? A
    : F

/** The DTO a server service member returns, as the success of the RPC that calls it. */
export const returns = <S, K extends keyof Context.Service.Shape<S>>(): Schema.Codec<Returned<Context.Service.Shape<S>[K]>, unknown> =>
  dto<Returned<Context.Service.Shape<S>[K]>>()

