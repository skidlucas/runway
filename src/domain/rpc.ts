import { Schema } from "effect"

/** Every RPC fails with this: a French message the UI shows as is. */
export class AppFailure extends Schema.TaggedError<AppFailure>()("AppFailure", { message: Schema.String }) {}

/**
 * The success of an RPC, typed by the server's own DTO and sent as plain JSON. Nothing is
 * validated at runtime: the server and the browser ship from one build, as with the server
 * functions this replaced.
 */
export const dto = <A>(): Schema.Codec<A, unknown> => Schema.Unknown as unknown as Schema.Codec<A, unknown>
