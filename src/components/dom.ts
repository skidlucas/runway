import { Effect, Schema } from "effect"
import { Command, Component, Mount, type Renderer } from "effect/ui"
import { HtmlCommand } from "effect/ui/html"

const ScrollToId = Command.make("components/ScrollToId", { args: { id: Schema.String } }, ({ id }) =>
  Effect.sync(() => {
    document.getElementById(id)?.scrollIntoView({ block: "nearest" })
  }),
)

/** Keeps the element with this id in view, such as the option the keyboard moved to. */
export const scrollToId = (id: string) => ScrollToId.make({ id }).pipe(Command.asNoop)

/**
 * Focuses the element of `ref` once the render of the same update is drawn, so it can be an element
 * that update creates, such as a field replacing a button.
 */
export const focusRef = <N extends HTMLElement>(ref: Renderer.Ref<N>) => HtmlCommand.focus(ref, () => Component.noop)

/** Focuses a field once drawn, with its text selected so typing replaces it. */
export const focusSelected = <N extends HTMLInputElement | HTMLTextAreaElement>(ref: Renderer.Ref<N>) =>
  HtmlCommand.select(ref, () => Component.noop)

/** Scrolls its element to the middle of its scrolling box once, when it appears. */
export const CenterOnMount = Mount.make("components/CenterOnMount", {}, (node: HTMLElement) =>
  Effect.sync(() => node.scrollIntoView({ block: "center" })).pipe(Effect.andThen(Effect.never)),
)
