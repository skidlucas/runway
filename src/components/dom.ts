import { Effect, Schema, Stream } from "effect"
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
 * Marks its element `data-away` while the page scrolls down, until it scrolls up or reaches an end:
 * a floating button then leaves the rows it covers.
 */
export const AwayOnScrollDown = Mount.make("components/AwayOnScrollDown", {}, (node: HTMLElement) => {
  let last = window.scrollY
  const onScroll = () => {
    const y = window.scrollY
    const atEnd = y <= 0 || y + window.innerHeight >= document.documentElement.scrollHeight - 8
    if (!atEnd && Math.abs(y - last) < 8) return
    node.toggleAttribute("data-away", !atEnd && y > last)
    last = y
  }
  return Effect.sync(() => window.addEventListener("scroll", onScroll, { passive: true })).pipe(
    Effect.andThen(Effect.never),
    Effect.ensuring(Effect.sync(() => window.removeEventListener("scroll", onScroll))),
  )
})

/** A touch belongs to the element it started on. Given up, it enters the ones it slides over, as a mouse does. */
export const SlidingTouch = Mount.make("components/SlidingTouch", {}, (node: HTMLElement) => {
  const onDown = (event: PointerEvent) => {
    if (event.target instanceof Element && event.target.hasPointerCapture(event.pointerId)) event.target.releasePointerCapture(event.pointerId)
  }
  return Effect.sync(() => node.addEventListener("pointerdown", onDown)).pipe(
    Effect.andThen(Effect.never),
    Effect.ensuring(Effect.sync(() => node.removeEventListener("pointerdown", onDown))),
  )
})

/** Emits on each press that lands outside the element. */
export const PressOutside = Mount.makeStream("components/PressOutside", {}, (node: HTMLElement) =>
  Stream.fromEventListener<PointerEvent>(document, "pointerdown").pipe(Stream.filter((event) => !node.contains(event.target as Node))),
)

/** Keeps the selected tab of a list that scrolls sideways in view, when it appears and when another is picked. */
export const SelectedTabInView = Mount.make("components/SelectedTabInView", {}, (node: HTMLElement) => {
  const reveal = () => {
    const tab = node.querySelector<HTMLElement>('[aria-selected="true"]')
    if (!tab || node.scrollWidth <= node.clientWidth) return
    const [list, box] = [node.getBoundingClientRect(), tab.getBoundingClientRect()]
    if (box.left < list.left || box.right > list.right) node.scrollLeft += box.left + box.width / 2 - (list.left + list.width / 2)
  }
  const observer = new MutationObserver(reveal)
  return Effect.sync(() => {
    reveal()
    observer.observe(node, { subtree: true, attributeFilter: ["aria-selected"] })
  }).pipe(Effect.andThen(Effect.never), Effect.ensuring(Effect.sync(() => observer.disconnect())))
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

// The last few elements focused outside a menu, most recent first. A context menu closes as soon
// as one of its items is picked, so a dialog opened by that item mounts after its trigger is no
// longer marked open, and it may already have focused one of its own fields.
const recentFocus: Array<HTMLElement> = []
if (typeof document !== "undefined") {
  document.addEventListener(
    "focusin",
    (event) => {
      if (!(event.target instanceof HTMLElement) || event.target.closest("[role=menu]") !== null) return
      recentFocus.unshift(event.target)
      recentFocus.length = Math.min(recentFocus.length, 4)
    },
    true,
  )
}

/**
 * Puts the focus back where a dialog was opened from when that was an item of a menu or a popover:
 * the item is gone by the time the dialog closes, so the dialog alone would drop the focus on the
 * page. The return target is the menu's or popover's trigger, which the kit marks with
 * `data-popup-open` while its popup is open, or else the last element focused outside a menu.
 * Mount it on the dialog's popup.
 */
export const ReturnFocusToOpener = Mount.make("components/ReturnFocusToOpener", {}, (node: HTMLElement) => {
  const opener =
    [...document.querySelectorAll<HTMLElement>("[data-popup-open]")].find((el) => !node.contains(el)) ??
    recentFocus.find((el) => el.isConnected && !node.contains(el))
  return Effect.never.pipe(
    Effect.ensuring(
      Effect.sync(() => {
        if (!opener) return
        setTimeout(() => {
          const active = document.activeElement
          if ((active === null || active === document.body) && opener.isConnected) opener.focus({ preventScroll: true })
        }, 0)
      }),
    ),
  )
})

/**
 * Moves the focus to the page's main region when its element goes away while holding the focus,
 * such as an error message whose retry button succeeds: the browser would drop it on the page.
 */
export const KeepFocusOnPage = Mount.make("components/KeepFocusOnPage", {}, (node: HTMLElement) => {
  let focused = false
  const onFocusIn = () => {
    focused = true
  }
  // The browser also reports a focusout, with no next target, when it removes the focused element.
  const onFocusOut = (event: FocusEvent) => {
    if (event.relatedTarget !== null) focused = node.contains(event.relatedTarget as Node)
  }
  return Effect.sync(() => {
    node.addEventListener("focusin", onFocusIn)
    node.addEventListener("focusout", onFocusOut)
  }).pipe(
    Effect.andThen(Effect.never),
    Effect.ensuring(
      Effect.sync(() => {
        node.removeEventListener("focusin", onFocusIn)
        node.removeEventListener("focusout", onFocusOut)
        if (!focused) return
        setTimeout(() => {
          const active = document.activeElement
          if (active === null || active === document.body) document.getElementById("main")?.focus({ preventScroll: true })
        }, 0)
      }),
    ),
  )
})
