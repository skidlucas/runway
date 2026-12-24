import { Schema } from "effect"
import type { View } from "effect/ui"
import { Html } from "effect/ui/html"
import { Dialog as KitDialog, Menu as KitMenu, Popover as KitPopover, Select as KitSelect } from "effect/ui/kit"
import { ReturnFocusToOpener } from "./dom.ts"
import { Check, ChevronDown, ChevronRight, X } from "./icons.ts"
import type { IconNode } from "./icons.ts"
import { Button, cx, Icon, IconButton, Kbd } from "./ui.ts"

type H<M> = Html.H<M>
type Content<M, R = never> = View.Input<M, R>

export const popupClass = "surface animate-pop rounded-[10px] border border-line-strong bg-elevated shadow-[var(--shadow-popup)] outline-none"

/**
 * The menu, select or popover a component has open: at most one at a time, named by the id its
 * view gives it, with the open submenu or nested select. A component keeps one such field and one
 * message to change it, whatever number of menus it draws.
 */
export const Overlay = Schema.NullOr(Schema.Struct({ id: Schema.String, sub: Schema.NullOr(Schema.String) }))
export type Overlay = typeof Overlay.Type

const opened = (id: string): Overlay => ({ id, sub: null })

// --- Dialogs -----------------------------------------------------------------------

/**
 * A modal dialog. The parent owns `open` and closes it on `onClose`: Escape, a click outside and
 * the close button all ask for it.
 */
export const Dialog = <M, R = never>(
  h: H<M>,
  options: {
    readonly key?: string
    readonly open: boolean
    readonly onClose: M
    readonly title: Content<M, R>
    readonly description?: Content<M, R>
    readonly width?: number
    readonly body?: Content<M, R>
    readonly footer?: Content<M, R>
    /** Leaves focus where it is when it opens, for a dialog opened while typing. */
    readonly keepFocus?: boolean
  },
) =>
  KitDialog(h, {
    key: options.key ?? "dialog",
    props: { open: options.open, ...(options.keepFocus ? { initialFocus: false } : {}) },
    onEmit: { RequestedOpen: () => undefined, RequestedClose: () => options.onClose, Settled: () => undefined },
    view: (dialog) =>
      (dialog.portal(h.div) ?? h.div.class("hidden")).children(
        dialog.backdrop(h.div.class("animate-fade fixed inset-0 z-50 bg-overlay")),
        dialog
          .popup(
            h.div
              .class("animate-pop fixed left-1/2 top-[12vh] z-50 flex max-h-[80vh] w-[calc(100vw-24px)] -translate-x-1/2 flex-col paper outline-none")
              .style({ maxWidth: `${options.width ?? 520}px` })
              .onMount(ReturnFocusToOpener({})),
          )
          .children(
            h.div
              .class("flex items-start gap-3 border-b border-line px-5 pb-3.5 pt-[18px]")
              .children(
                h.div
                  .class("flex min-w-0 flex-1 flex-col gap-1")
                  .children(
                    dialog.title(h.h2.class("display text-[19px] leading-tight")).children(options.title),
                    options.description ? dialog.description(h.p.class("text-muted")).children(options.description) : null,
                  ),
                dialog.close(IconButton(h, { label: "Fermer", icon: X, size: "sm", iconSize: 14 })),
              ),
            options.body ? h.div.class("min-h-0 overflow-y-auto").children(options.body) : null,
            options.footer ? h.div.class("flex items-center justify-between gap-2 border-t border-line px-5 py-3.5").children(options.footer) : null,
          ),
      ),
  })

/** Asks before a destructive or irreversible action. `body` holds extra choices (where to move what is deleted…). */
export const Confirm = <M, R = never>(
  h: H<M>,
  options: {
    readonly key?: string
    readonly open: boolean
    readonly onClose: M
    readonly onConfirm: M
    readonly title: Content<M, R>
    readonly description?: Content<M, R>
    readonly confirmLabel?: string
    readonly tone?: "danger" | "primary"
    readonly pending?: boolean
    readonly body?: Content<M, R>
  },
) =>
  Dialog(h, {
    key: options.key ?? "confirm",
    open: options.open,
    onClose: options.onClose,
    title: options.title,
    ...(options.description ? { description: options.description } : {}),
    width: 440,
    ...(options.body ? { body: options.body } : {}),
    footer: [
      h.span,
      h.div.class("flex gap-2").children(
        Button(h).on("click", options.onClose).children("Annuler"),
        Button(h, { variant: options.tone ?? "danger", loading: options.pending ?? false })
          .attr("data-testid", "confirm-dialog-confirm")
          .on("click", options.onConfirm)
          .children(options.confirmLabel ?? "Supprimer"),
      ),
    ],
  })

/** A full-screen sheet, used on phones for entry forms. */
export const Sheet = <M, R = never>(
  h: H<M>,
  options: { readonly key?: string; readonly open: boolean; readonly onClose: M; readonly title: string; readonly children: Content<M, R> },
) =>
  KitDialog(h, {
    key: options.key ?? "sheet",
    // Focuses the sheet itself, so a tap doesn't land the focus ring on its first button.
    props: { open: options.open, initialFocus: false },
    onEmit: { RequestedOpen: () => undefined, RequestedClose: () => options.onClose, Settled: () => undefined },
    view: (dialog) =>
      (dialog.portal(h.div) ?? h.div.class("hidden")).children(
        dialog
          .popup(h.div.class("animate-pop fixed inset-0 z-50 flex flex-col bg-bg outline-none").onMount(ReturnFocusToOpener({})))
          .children(dialog.title(h.h2.class("sr-only")).children(options.title), options.children),
      ),
  })

// --- Popover -----------------------------------------------------------------------

export type PopoverCloseReason = "close-press" | "close-watcher" | "escape-key" | "focus-out" | "outside-press" | "trigger-hover" | "trigger-press"

/** A panel anchored under its trigger. `trigger` is the button that opens it, with its children. */
export const Popover = <M, B extends View.PartTarget<"button">, R = never>(
  h: H<M>,
  options: {
    readonly id: string
    readonly overlay: Overlay
    readonly onOverlay: (overlay: Overlay) => M
    readonly trigger: B
    readonly align?: "start" | "center" | "end"
    readonly class?: string
    /**
     * The trigger's `id`, for a popover the app opens by itself: the kit only knows which trigger
     * to give the focus back to when one was pressed.
     */
    readonly triggerId?: string
    /** Told apart from the other ways to close, such as Escape from a click outside. */
    readonly onClose?: (reason: PopoverCloseReason) => M | undefined
    readonly children: Content<M, R>
  },
) =>
  KitPopover(h, {
    key: options.id,
    props: {
      open: options.overlay?.id === options.id,
      align: options.align ?? "start",
      sideOffset: 6,
      ...(options.triggerId === undefined ? {} : { triggerId: options.triggerId }),
    },
    onEmit: {
      RequestedOpen: () => options.onOverlay(opened(options.id)),
      RequestedClose: ({ reason }) => options.onClose?.(reason) ?? options.onOverlay(null),
      Settled: () => undefined,
    },
    view: (popover) =>
      h.div
        .class("contents")
        .children(
          popover.trigger({ element: options.trigger }),
          (popover.portal(h.div) ?? null)?.children(
            popover.positioner(h.div.class("z-50")).children(popover.popup(h.div.class(popupClass, options.class)).children(options.children)),
          ),
        ),
  })

/**
 * A popover repeated on every row of a table. Each popover is a component that loading the page
 * pays for, so until it is opened it is drawn as its plain trigger. `live` names the last one
 * opened, which stays mounted once closed: the focus can only go back to a trigger still there.
 */
export const RowPopover = <M, R = never>(
  h: H<M>,
  options: {
    readonly id: string
    readonly live: string | null
    readonly overlay: Overlay
    readonly onOverlay: (overlay: Overlay) => M
    readonly trigger: Html.Element<M, never, Html.EventsOf<"button">, HTMLButtonElement, "button">
    readonly align?: "start" | "center" | "end"
    readonly class?: string
    readonly children: Content<M, R>
  },
) =>
  options.live === options.id || options.overlay?.id === options.id
    ? Popover(h, options)
    : options.trigger.attrs({ "aria-haspopup": "dialog", "aria-expanded": "false" }).on("click", options.onOverlay(opened(options.id)))

// --- Menus -------------------------------------------------------------------------

/** An entry of a menu, with the message that picking it sends. */
export type MenuEntry<M> =
  | {
      readonly label: string
      readonly msg: M
      readonly icon?: IconNode
      readonly danger?: boolean
      readonly disabled?: boolean
      readonly shortcut?: string
    }
  | { readonly separator: true }
  | { readonly label: string; readonly icon?: IconNode; readonly items: ReadonlyArray<MenuEntry<M>> }

type Picked<M> = { readonly label: string; readonly msg: M; readonly disabled?: boolean }

const menuItemClass =
  "flex cursor-default items-center gap-2 rounded-[6px] px-2 py-1.5 outline-none data-[disabled]:opacity-40 data-[highlighted]:bg-hover max-md:min-h-[44px]"

// Item values are their place in the menu, which is all a pick needs to find the entry's message.
const valued = <M>(entries: ReadonlyArray<MenuEntry<M>>) =>
  entries.flatMap((entry, i) =>
    "separator" in entry ? [] : [{ value: String(i), label: entry.label, ...("disabled" in entry && entry.disabled ? { disabled: true } : {}) }],
  )

const pickedMsg = <M>(entries: ReadonlyArray<MenuEntry<M>>, value: string): M | undefined => {
  const entry = entries[Number(value)]
  return entry && "msg" in entry ? (entry as Picked<M>).msg : undefined
}

type MenuParts = Parameters<Parameters<typeof KitMenu>[1]["view"]>[0]

const menuContent = <M>(
  h: H<M>,
  menu: MenuParts,
  entries: ReadonlyArray<MenuEntry<M>>,
  options: { readonly id: string; readonly overlay: Overlay; readonly onOverlay: (overlay: Overlay) => M },
): Content<M> =>
  entries.map((entry, i) => {
    if ("separator" in entry) return menu.separator(h.div.key(`sep-${i}`).class("my-1 h-px bg-line"))
    const icon = entry.icon ? h.span.class("text-muted").children(Icon(h, entry.icon, { size: 13 })) : null
    if ("items" in entry) {
      const value = String(i)
      return KitMenu(h, {
        key: `sub-${i}`,
        props: { open: options.overlay?.id === options.id && options.overlay.sub === value, items: valued(entry.items), parentItem: value, alignOffset: -4 },
        onEmit: {
          RequestedOpen: () => options.onOverlay({ id: options.id, sub: value }),
          RequestedClose: ({ reason }) => options.onOverlay(reason === "item-press" ? null : opened(options.id)),
          Picked: ({ value: picked }) => pickedMsg(entry.items, picked),
          Highlighted: () => undefined,
          RequestedQuery: () => undefined,
          Settled: () => undefined,
        },
        view: (sub) =>
          h.div
            .class("contents")
            .children(
              menu
                .item({ element: sub.submenuTrigger(h.div.key(value).class(menuItemClass, "text-fg-2 data-[popup-open]:bg-hover")), value })
                .children(icon, h.span.class("flex-1").children(entry.label), Icon(h, ChevronRight, { size: 13, class: "text-faint" })),
              sub
                .positioner(h.div.class("z-50"))
                .children(sub.popup(h.div.class(popupClass, "min-w-[200px] p-1")).children(menuContent(h, sub, entry.items, options))),
            ),
      })
    }
    return menu
      .item({ element: h.div.key(String(i)).class(menuItemClass, entry.danger ? "text-negative" : "text-fg-2"), value: String(i) })
      .children(icon, h.span.class("flex-1").children(entry.label), entry.shortcut ? Kbd(h).children(entry.shortcut) : null)
  })

/** A menu of actions under its trigger, a button the caller draws with its label. */
export const Menu = <M, B extends View.PartTarget<"button">>(
  h: H<M>,
  options: {
    readonly id: string
    readonly overlay: Overlay
    readonly onOverlay: (overlay: Overlay) => M
    readonly trigger: B
    readonly items: ReadonlyArray<MenuEntry<M>>
    readonly align?: "start" | "end"
    /**
     * The `id` given to the trigger, for a menu that is open as it mounts: no press on its trigger
     * then tells the kit where to put the focus back when the menu closes.
     */
    readonly triggerId?: string
  },
) => {
  const open = options.overlay?.id === options.id
  return KitMenu(h, {
    key: options.id,
    props: {
      open,
      items: valued(options.items),
      align: options.align ?? "end",
      sideOffset: 6,
      ...(options.triggerId ? { triggerId: options.triggerId } : {}),
    },
    onEmit: {
      RequestedOpen: () => options.onOverlay(opened(options.id)),
      RequestedClose: () => options.onOverlay(null),
      Picked: ({ value }) => pickedMsg(options.items, value),
      Highlighted: () => undefined,
      RequestedQuery: () => undefined,
      Settled: () => undefined,
    },
    view: (menu) =>
      h.div.class("contents").children(
        menu.trigger({ element: options.trigger }),
        // Kept until the kit has closed it: it puts the focus back on the trigger only if the
        // popup is still there when it closes.
        open || menu.mounted
          ? menu
              .positioner(h.div.class("z-50"))
              .children(menu.popup(h.div.class(popupClass, "min-w-[200px] p-1")).children(menuContent(h, menu, options.items, options)))
          : null,
      ),
  })
}

/**
 * Marks a row as the target of a context menu, under the id its actions are looked up by. The kit only
 * takes a `<div>`: give it `tabindex="-1"` when a control inside already takes the focus.
 */
export type RowTrigger = <B extends View.PartTarget<"div">>(element: B, rowId: string) => ReturnType<B["attr"]>

/**
 * The actions of rows, opened at the pointer by a right click or a long press on a row. One menu
 * serves every row of a list: `rows` draws them, marking each with `trigger(element, id)`, and
 * `itemsFor` gives the actions of the row whose menu is open. Text fields in a row keep the
 * browser's own menu, for copy and paste.
 */
export const ContextMenu = <M, R = never>(
  h: H<M>,
  options: {
    readonly id: string
    readonly overlay: Overlay
    readonly onOverlay: (overlay: Overlay) => M
    readonly itemsFor: (rowId: string) => ReadonlyArray<MenuEntry<M>>
    readonly rows: (trigger: RowTrigger) => Content<M, R>
  },
) => {
  const prefix = `${options.id}:`
  const rowId = options.overlay?.id.startsWith(prefix) ? options.overlay.id.slice(prefix.length) : null
  const items = rowId === null ? [] : options.itemsFor(rowId)
  const menuId = rowId === null ? options.id : `${prefix}${rowId}`
  return KitMenu(h, {
    key: options.id,
    // Once closed, the kit keeps the row it opened on, so the focus can go back there.
    props: { open: rowId !== null, items: valued(items), ...(rowId === null ? {} : { triggerId: `${prefix}${rowId}` }) },
    onEmit: {
      // A row with nothing to offer opens no empty menu. A search or a refresh can also take the row away under a held finger.
      RequestedOpen: ({ triggerId }) =>
        triggerId?.startsWith(prefix) && options.itemsFor(triggerId.slice(prefix.length)).length > 0 ? options.onOverlay(opened(triggerId)) : undefined,
      RequestedClose: () => options.onOverlay(null),
      Picked: ({ value }) => pickedMsg(items, value),
      Highlighted: () => undefined,
      RequestedQuery: () => undefined,
      Settled: () => undefined,
    },
    view: (menu) =>
      h.div.class("contents").children(
        options.rows((element, id) => menu.contextTrigger(element.attr("id", `${prefix}${id}`)) as never),
        rowId === null && !menu.mounted
          ? null
          : menu
              .positioner(h.div.class("z-50"))
              .children(
                menu
                  .popup(h.div.class(popupClass, "min-w-[200px] p-1"))
                  .children(menuContent(h, menu, items, { id: menuId, overlay: options.overlay, onOverlay: options.onOverlay })),
              ),
      ),
  })
}

// --- Select ------------------------------------------------------------------------

export type SelectOption<T extends string> = { readonly value: T; readonly label: string; readonly hint?: string }
export type SelectOptions<T extends string> = ReadonlyArray<SelectOption<T> | { readonly group: string; readonly options: ReadonlyArray<SelectOption<T>> }>

// The placeholder's own choice, which clears the value.
const NONE = "\u0000"

/** The list opens under the trigger; an empty `value` shows the placeholder, also offered as a choice. */
export const Select = <M, T extends string>(
  h: H<M>,
  options: {
    readonly id: string
    readonly overlay: Overlay
    readonly onOverlay: (overlay: Overlay) => M
    readonly value: T | ""
    readonly onChange: (value: T | "") => M
    readonly options: SelectOptions<T>
    readonly placeholder?: string
    readonly disabled?: boolean
    /** As wide as its value instead of filling the row: for a select inside a sentence. */
    readonly fit?: boolean
    readonly class?: string
    readonly ariaLabel?: string
    /** The trigger's id, for a <label for>. */
    readonly triggerId?: string
  },
) => {
  const flat = options.options.flatMap((o) => ("group" in o ? o.options : [o]))
  const items = [...(options.placeholder === undefined ? [] : [{ value: NONE, label: options.placeholder }]), ...flat]
  const open = options.overlay?.id === options.id
  return KitSelect(h, {
    key: options.id,
    props: {
      open,
      items: items.map(({ value, label }) => ({ value, label })),
      value: options.value === "" ? (options.placeholder === undefined ? null : NONE) : options.value,
      ...(options.placeholder === undefined ? {} : { placeholder: options.placeholder }),
      ...(options.disabled ? { disabled: true } : {}),
      sideOffset: 6,
      alignItemWithTrigger: false,
    },
    onEmit: {
      RequestedOpen: () => options.onOverlay(opened(options.id)),
      RequestedClose: () => options.onOverlay(null),
      Picked: ({ value }) => (typeof value === "string" ? options.onChange(value === NONE ? "" : (value as T)) : undefined),
      Settled: () => undefined,
    },
    view: (select) => {
      const item = (o: SelectOption<string>) =>
        select
          .item({
            element: h.div
              .key(o.value)
              .class(
                "flex cursor-default select-none items-center gap-2 rounded-[6px] py-1.5 pl-2 pr-2.5 max-md:min-h-[44px] text-fg-2 outline-none data-[disabled]:opacity-40 data-[highlighted]:bg-hover data-[selected]:text-fg",
              ),
            value: o.value,
          })
          .children(
            h.span
              .class("flex w-[13px] shrink-0")
              .children(select.itemIndicator({ element: h.span.class("flex"), value: o.value })?.children(Icon(h, Check, { size: 13, class: "text-accent" }))),
            select.itemText(h.div.class("flex-1 truncate", o.value === NONE && "text-muted")).children(o.label),
            o.hint ? h.span.class("pl-3 text-[12px] text-faint").children(o.hint) : null,
          )
      return h.div.class("contents").children(
        select
          .trigger(
            h.button
              .attrs({ ...(options.triggerId ? { id: options.triggerId } : {}), ...(options.ariaLabel ? { "aria-label": options.ariaLabel } : {}) })
              .class(
                "flex h-8 min-w-0 items-center gap-2 rounded-[8px] border border-line-control bg-transparent pl-2.5 pr-2 text-left text-fg outline-none transition-colors hover:bg-hover focus-visible:border-accent-line data-[disabled]:opacity-50 data-[popup-open]:border-accent-line",
                options.fit ? "w-auto" : "w-full max-md:h-[44px]",
                options.class,
              ),
          )
          .children(
            select
              .value(h.span.class("min-w-0 flex-1 truncate data-[placeholder]:text-faint"))
              .children(select.placeholder ? (options.placeholder ?? "") : (flat.find((o) => o.value === options.value)?.label ?? "")),
            select.icon(h.span.class("flex text-faint")).children(Icon(h, ChevronDown, { size: 14 })),
          ),
        open
          ? select.positioner(h.div.class("z-50 outline-none")).children(
              select.popup(h.div.class(popupClass, "min-w-[var(--anchor-width)]")).children(
                select.list(h.div.class("max-h-[min(320px,var(--available-height))] overflow-y-auto p-1")).children(
                  options.placeholder === undefined ? null : item({ value: NONE, label: options.placeholder }),
                  options.options.map((o) =>
                    "group" in o
                      ? select
                          .group({ element: h.div.key(`g-${o.group}`), group: o.group })
                          .children(
                            select.groupLabel({ element: h.div.class("px-2 pb-1 pt-2 text-[11px] text-faint"), group: o.group }).children(o.group),
                            o.options.map(item),
                          )
                      : item(o),
                  ),
                ),
              ),
            )
          : null,
      )
    },
  })
}

export { cx }
