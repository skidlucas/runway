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

/** Focuses its field and selects its text once, when it appears already open for editing. */
export const FocusSelectOnMount = Mount.make("components/FocusSelectOnMount", {}, (node: HTMLInputElement) =>
  Effect.sync(() => {
    node.focus()
    node.select()
  }).pipe(Effect.andThen(Effect.never)),
)

/** Scrolls its element to the middle of its scrolling box once, when it appears. */
export const CenterOnMount = Mount.make("components/CenterOnMount", {}, (node: HTMLElement) =>
  Effect.sync(() => node.scrollIntoView({ block: "center" })).pipe(Effect.andThen(Effect.never)),
)

const menuOpen = () => document.querySelector('[role="menu"]') !== null

/**
 * A long press opens a row's menu under the finger. Chrome on Android then sends no click when
 * the finger lifts, but other browsers do, and it would pick the menu item under the finger.
 * Cancelling the end of a touch that opened a menu stops that click. Mount it once, on the app.
 */
export const NoClickAfterLongPress = Mount.make("components/NoClickAfterLongPress", {}, () => {
  let openedBefore = false
  const onStart = () => {
    openedBefore = menuOpen()
  }
  const onEnd = (event: TouchEvent) => {
    if (!openedBefore && menuOpen() && event.cancelable) event.preventDefault()
  }
  return Effect.sync(() => {
    document.addEventListener("touchstart", onStart, { capture: true, passive: true })
    document.addEventListener("touchend", onEnd, { capture: true, passive: false })
  }).pipe(
    Effect.andThen(Effect.never),
    Effect.ensuring(
      Effect.sync(() => {
        document.removeEventListener("touchstart", onStart, { capture: true })
        document.removeEventListener("touchend", onEnd, { capture: true })
      }),
    ),
  )
})

/**
 * A link that moves the focus to the element its `#id` names. The router takes over in-page links,
 * so the browser's own move to the anchor never happens.
 */
export const FocusAnchorOnClick = Mount.make("components/FocusAnchorOnClick", {}, (node: HTMLAnchorElement) => {
  const onClick = (event: MouseEvent) => {
    const target = document.getElementById(node.hash.slice(1))
    if (!target) return
    event.preventDefault()
    target.focus()
  }
  return Effect.sync(() => node.addEventListener("click", onClick)).pipe(
    Effect.andThen(Effect.never),
    Effect.ensuring(Effect.sync(() => node.removeEventListener("click", onClick))),
  )
})
