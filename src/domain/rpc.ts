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
 * What `JSON.stringify` would send: no undefined fields, null in place of an undefined array item
 * or result. The RPC's JSON codec rejects any undefined instead, so a call returning nothing would
 * fail after its write. A value without undefined comes back as is, with no copy.
 */
const withoutUndefined = (value: unknown): unknown => {
  if (value === undefined) return null
  if (Array.isArray(value)) {
    let copy: Array<unknown> | undefined
    for (let i = 0; i < value.length; i++) {
      const next = withoutUndefined(value[i])
      if (next !== value[i]) (copy ??= value.slice())[i] = next
    }
    return copy ?? value
  }
  if (value === null || typeof value !== "object") return value
  let copy: Record<string, unknown> | undefined
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined) {
      copy ??= { ...value }
      delete copy[key]
      continue
    }
    const next = withoutUndefined(item)
    if (next !== item) (copy ??= { ...value })[key] = next
  }
  return copy ?? value
}

/**
 * The success of an RPC, typed by the server's own DTO and sent as plain JSON. Nothing is
 * validated at runtime: the server and the browser ship from one build, as with the server
 * functions this replaced.
 */
export const dto = <A>(): Schema.Codec<A, unknown> =>
  Schema.Unknown.pipe(
    Schema.decodeTo(Schema.Unknown, SchemaTransformation.transform<unknown, unknown>({ decode: (value) => value, encode: withoutUndefined })),
  ) as unknown as Schema.Codec<A, unknown>

type Returned<F> = F extends (...args: never) => Effect.Effect<infer A, infer _E, infer _R>
  ? A
  : F extends Effect.Effect<infer A, infer _E, infer _R>
    ? A
    : F

/** The DTO a server service member returns, as the success of the RPC that calls it. */
export const returns = <S, K extends keyof Context.Service.Shape<S>>(): Schema.Codec<Returned<Context.Service.Shape<S>[K]>, unknown> =>
  dto<Returned<Context.Service.Shape<S>[K]>>()

