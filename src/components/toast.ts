import { Context, Effect, Layer, Queue, Schema, Stream } from "effect"
import { Command, Component, Subscription, UiRpc, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { writes } from "#domain/written"
import { AppFailure } from "#domain/rpc"
import { UNEXPECTED_ERROR } from "#server/errors"
import { X } from "./icons.ts"
import { IconButton } from "./ui.ts"

export const Toast = Schema.Struct({
  id: Schema.Number,
  message: Schema.String,
  tone: Schema.Literals(["default", "error"]),
  /** An undo offer: the toast's button restores what `undoId` names. */
  undoId: Schema.optional(Schema.String),
})
export type Toast = typeof Toast.Type

export interface ToastOptions {
  readonly tone?: Toast["tone"]
  readonly undoId?: string
  readonly duration?: number
}

/** What to tell the user about a failed server call, or null when they were signed out: the page leaves for the login. */
export const failureMessage = (error: unknown): string | null => {
  if (error instanceof AppFailure) return error.message
  if (error instanceof UiRpc.UiRpcError) {
    if (error.status === 401) {
      if (typeof window !== "undefined" && window.location.pathname !== "/login") window.location.assign("/login")
      return null
    }
    return error.kind === "TransportError" ? "Connexion au serveur impossible" : UNEXPECTED_ERROR
  }
  // A call the server refused before running it: its defect is already the generic message.
  if (typeof error === "string" && error !== "") return error
  return UNEXPECTED_ERROR
}

interface Timer {
  handle: ReturnType<typeof setTimeout> | null
  remaining: number
  startedAt: number
  held: boolean
  waitsForDialog: boolean
}

/**
 * The toasts on screen, with their countdowns. A toast being read or reached with the keyboard
 * keeps the rest of its time until it is let go. So does an undo offer hidden behind an open dialog,
 * so that it outlives the dialog; a plain notice runs out unseen rather than pile up for when it closes.
 */
export const makeToastStore = () => {
  let toasts: ReadonlyArray<Toast> = []
  let nextId = 1
  let dialogOpen = false
  const timers = new Map<number, Timer>()
  const listeners = new Set<() => void>()
  const emit = () => {
    for (const listener of listeners) listener()
  }
  const runOrPause = (id: number) => {
    const timer = timers.get(id)
    if (!timer) return
    const held = timer.held || (dialogOpen && timer.waitsForDialog)
    if (held && timer.handle) {
      clearTimeout(timer.handle)
      timer.handle = null
      timer.remaining -= Date.now() - timer.startedAt
    } else if (!held && !timer.handle) {
      timer.startedAt = Date.now()
      timer.handle = setTimeout(() => dismiss(id), timer.remaining)
    }
  }
  const dismiss = (id: number) => {
    const handle = timers.get(id)?.handle
    if (handle) clearTimeout(handle)
    timers.delete(id)
    toasts = toasts.filter((t) => t.id !== id)
    emit()
  }
  const show = (message: string, options: ToastOptions = {}) => {
    // A server render keeps no toast: it would be shared by every request.
    if (typeof window === "undefined") return
    const id = nextId++
    const tone = options.tone ?? "default"
    toasts = [...toasts, { id, message, tone, ...(options.undoId ? { undoId: options.undoId } : {}) }]
    emit()
    timers.set(id, {
      handle: null,
      remaining: options.duration ?? (tone === "error" ? 6000 : 3500),
      startedAt: 0,
      held: false,
      waitsForDialog: options.undoId !== undefined && tone !== "error",
    })
    runOrPause(id)
  }
  return {
    show,
    dismiss,
    // Several widgets failing together for the same reason make one toast.
    showOnce: (message: string, options: ToastOptions) => {
      if (!toasts.some((t) => t.message === message)) show(message, options)
    },
    hold: (id: number, held: boolean) => {
      const timer = timers.get(id)
      if (!timer) return
      timer.held = held
      runOrPause(id)
    },
    setDialogOpen: (open: boolean) => {
      if (open === dialogOpen) return
      dialogOpen = open
      for (const id of timers.keys()) runOrPause(id)
      emit()
    },
    state: () => ({ toasts, dialogOpen }),
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}

// An open dialog or sheet. Popovers, such as the pickers, are not modal and leave toasts alone.
const MODAL = '[role="dialog"][aria-modal="true"]'

export class Toasts extends Context.Service<
  Toasts,
  {
    readonly show: (message: string, options?: ToastOptions) => Effect.Effect<void>
    /** A failed server call, unless it signed the user out. */
    readonly failed: (error: unknown) => Effect.Effect<void>
    readonly loadFailed: (error: unknown) => Effect.Effect<void>
    readonly dismiss: (id: number) => Effect.Effect<void>
    readonly hold: (id: number, held: boolean) => Effect.Effect<void>
    readonly changes: Stream.Stream<{ readonly toasts: ReadonlyArray<Toast>; readonly dialogOpen: boolean }>
  }
>()("components/Toasts") {
  static readonly layer = Layer.sync(Toasts, () => {
    const store = makeToastStore()
    return Toasts.of({
      show: (message, options) => Effect.sync(() => store.show(message, options)),
      failed: (error) =>
        Effect.sync(() => {
          const message = failureMessage(error)
          if (message !== null) store.show(message, { tone: "error" })
        }),
      loadFailed: (error) =>
        Effect.sync(() => {
          const message = failureMessage(error)
          if (message !== null) store.showOnce(`Chargement impossible : ${message}`, { tone: "error" })
        }),
      dismiss: (id) => Effect.sync(() => store.dismiss(id)),
      hold: (id, held) => Effect.sync(() => store.hold(id, held)),
      changes: Stream.callback((queue) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            const push = () => void Queue.offerUnsafe(queue, store.state())
            push()
            const unsubscribe = store.subscribe(push)
            // Toasts sit above dialogs: on a phone they would cover a dialog's own buttons.
            // A closed dialog keeps its popup in the page, inside a hidden wrapper: only a displayed one counts.
            const watch = new MutationObserver(() =>
              store.setDialogOpen([...document.querySelectorAll<HTMLElement>(MODAL)].some((dialog) => dialog.checkVisibility())),
            )
            watch.observe(document.body, { childList: true, subtree: true, attributeFilter: ["aria-modal"] })
            return () => {
              unsubscribe()
              watch.disconnect()
            }
          }),
          (stop) => Effect.sync(stop),
        ),
      ),
    })
  })
}

/** Shows a toast from an `update`: `$.run(toast("Compte créé"))`. */
export class ShowToast extends Command.Service<ShowToast>()("components/ShowToast", {
  args: {
    message: Schema.String,
    tone: Schema.optional(Schema.Literals(["default", "error"])),
    undoId: Schema.optional(Schema.String),
    duration: Schema.optional(Schema.Number),
  },
}) {
  static readonly layer = this.toLayer(
    Toasts.useSync(
      (toasts) =>
        ({ message, tone, undoId, duration }) =>
          toasts.show(message, { ...(tone ? { tone } : {}), ...(undoId ? { undoId } : {}), ...(duration ? { duration } : {}) }),
    ),
  )
}

export const toast = (message: string, tone?: Toast["tone"]) => ShowToast.make(tone ? { message, tone } : { message })

/**
 * Shows a toast, then sends `next`. For a toast followed by a page change: a toast run alongside the
 * navigation is dropped when the change of page removes the component that ran it.
 */
export const toastThen = <M>(message: string, next: M) => toast(message).pipe(Command.as(next))

/** A toast whose "Annuler" button restores the deleted operations `undoId` names. */
export const undoToast = (message: string, undoId: string) => ShowToast.make({ message, undoId, duration: 8000 })

/** Reports a failed Command from an `update`, unless it signed the user out. */
export class ShowFailure extends Command.Service<ShowFailure>()("components/ShowFailure", {
  args: { error: Schema.Unknown },
}) {
  static readonly layer = this.toLayer(
    Toasts.useSync(
      (toasts) =>
        ({ error }) =>
          toasts.failed(error),
    ),
  )
}

export const showFailure = (error: unknown) => ShowFailure.make({ error })

class HoldToast extends Command.Service<HoldToast>()("components/HoldToast", {
  args: { id: Schema.Number, held: Schema.Boolean },
}) {
  static readonly layer = this.toLayer(
    Toasts.useSync(
      (toasts) =>
        ({ id, held }) =>
          toasts.hold(id, held),
    ),
  )
}

class DismissToast extends Command.Service<DismissToast>()("components/DismissToast", { args: { id: Schema.Number } }) {
  static readonly layer = this.toLayer(
    Toasts.useSync(
      (toasts) =>
        ({ id }) =>
          toasts.dismiss(id),
    ),
  )
}

/** Restores the deleted operations an undo offer names. The app provides it: only it knows how. */
export class UndoToast extends Command.Service<UndoToast>()("components/UndoToast", {
  args: { undoId: Schema.String },
  invalidates: () => writes("transactions", "schedules"),
}) {}

const ToasterMessage = UiSchema.TaggedEnum({
  ChangedToasts: { toasts: Schema.Array(Toast), dialogOpen: Schema.Boolean },
  HeldToast: { id: Schema.Number, held: Schema.Boolean },
  ClickedClose: { id: Schema.Number },
  ClickedUndo: { id: Schema.Number, undoId: Schema.String },
})

/**
 * One live region that is always there: screen readers often skip a region that appears already
 * filled, which would hide the undo offer of a deletion. On a phone it sits above the floating "+"
 * button, the next tap when entering operations in a row. While a dialog is open only errors show,
 * as they usually say why it is still open.
 */
const ToasterNoDeps = Html.component({
  name: "Toaster",
  model: Schema.Struct({ toasts: Schema.Array(Toast), dialogOpen: Schema.Boolean }),
  message: ToasterMessage,
}).make({
  init: () => ({ toasts: [], dialogOpen: false }),
  update: {
    ChangedToasts: (_, model) => model,
    HeldToast: ($, { id, held }) => $.run(HoldToast.make({ id, held })),
    ClickedClose: ($, { id }) => $.run(DismissToast.make({ id })),
    ClickedUndo: ($, { id, undoId }) => $.run(UndoToast.make({ undoId })).run(DismissToast.make({ id })),
  },
  subscriptions: () => [
    Subscription.make("toasts", Stream.unwrap(Toasts.useSync((toasts) => toasts.changes)).pipe(Stream.map((state) => ToasterMessage.ChangedToasts(state)))),
  ],
  view: (h, model) =>
    h.div
      .attr("role", "status")
      .class("pointer-events-none fixed bottom-4 right-4 z-[60] flex flex-col gap-2 max-md:bottom-[calc(140px+env(safe-area-inset-bottom))] max-md:left-4")
      .children(
        (model.dialogOpen ? model.toasts.filter((t) => t.tone === "error") : model.toasts).map((t) =>
          h.div
            .key(String(t.id))
            .on("pointerenter", ToasterMessage.HeldToast({ id: t.id, held: true }))
            .on("pointerleave", ToasterMessage.HeldToast({ id: t.id, held: false }))
            .on("focusin", ToasterMessage.HeldToast({ id: t.id, held: true }))
            .on("focusout", ({ within }) => (within ? undefined : ToasterMessage.HeldToast({ id: t.id, held: false })))
            .class(
              "animate-pop pointer-events-auto flex min-w-[260px] max-w-[420px] items-center gap-3 rounded-[10px] border bg-elevated px-3.5 py-2.5 shadow-[var(--shadow-popup)]",
              t.tone === "error" ? "border-negative/40 text-negative" : "border-line-strong text-fg",
            )
            .children(
              h.span.class("flex-1").children(t.message),
              t.undoId !== undefined &&
                h.button
                  .attr("type", "button")
                  .class("font-medium text-accent-fg")
                  .on("click", ToasterMessage.ClickedUndo({ id: t.id, undoId: t.undoId }))
                  .children("Annuler"),
              IconButton(h, { label: "Fermer", icon: X, size: "sm" }).on("click", ToasterMessage.ClickedClose({ id: t.id })),
            ),
        ),
      ),
})

export const Toaster = ToasterNoDeps.pipe(Component.provide(Layer.mergeAll(HoldToast.layer, DismissToast.layer)))

/** The toast Commands any component may issue, over the app's one `Toasts`. */
export const ToastCommands = Layer.mergeAll(ShowToast.layer, ShowFailure.layer)
