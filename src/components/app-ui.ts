import { Context, Effect, Layer, PubSub, Schema, Stream } from "effect"
import { Command } from "effect/ui"

/** What a new operation starts with, from where it was asked: a register, a budget category. */
export const EntryDefaults = Schema.Struct({ accountId: Schema.optional(Schema.String), categoryId: Schema.optional(Schema.String) })
export type EntryDefaults = typeof EntryDefaults.Type

export type AppUiRequest =
  | { readonly _tag: "OpenPalette" }
  | { readonly _tag: "OpenEntry"; readonly defaults: EntryDefaults }
  | { readonly _tag: "ReloadData" }

/**
 * Requests to the app's shell from anywhere in a page: the shell owns the command palette and the
 * new operation dialog, which every page can open, and outlives the pages, so it can reload their
 * data after work that ended once its page was gone.
 */
export class AppUi extends Context.Service<
  AppUi,
  { readonly request: (request: AppUiRequest) => Effect.Effect<void>; readonly requests: Stream.Stream<AppUiRequest> }
>()("components/AppUi") {
  static readonly layer = Layer.effect(
    AppUi,
    Effect.gen(function* () {
      const hub = yield* PubSub.unbounded<AppUiRequest>()
      return AppUi.of({ request: (request) => PubSub.publish(hub, request).pipe(Effect.asVoid), requests: Stream.fromPubSub(hub) })
    }),
  )
}

export class OpenEntry extends Command.Service<OpenEntry>()("components/OpenEntry", { args: EntryDefaults.fields }) {
  static readonly layer = this.toLayer(AppUi.useSync((ui) => (defaults) => ui.request({ _tag: "OpenEntry", defaults })))
}

export class OpenPalette extends Command.Service<OpenPalette>()("components/OpenPalette", {}) {
  static readonly layer = this.toLayer(AppUi.useSync((ui) => () => ui.request({ _tag: "OpenPalette" })))
}

export const AppUiCommands = Layer.mergeAll(OpenEntry.layer, OpenPalette.layer)
