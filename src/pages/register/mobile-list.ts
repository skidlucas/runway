import { Html } from "effect/ui/html"
import { VirtualList } from "effect/ui/kit"
import { MoreHorizontal } from "#components/icons"
import { ContextMenu, Menu } from "#components/overlays"
import { categoryLabel, ClearedMark, needsCategory } from "#components/transactions"
import { cx, IconButton, Money, NotYet } from "#components/ui"
import type { ScheduledRow, TxRow } from "#data/types"
import { formatDayShort } from "#domain/dates"
import { rowActions, scheduledActions } from "./actions.ts"
import { RegisterMessage } from "./messages.ts"
import type { Swipe } from "./messages.ts"
import { type Line, lineKey, type RowContext, scheduledCategory, scheduledDate, suggestionChip } from "./transaction-table.ts"

type H = Html.H<RegisterMessage>

const ACTION_WIDTH = 96

/** The actions a row reveals when swiped to the left. */
export const swipeActions = (tx: TxRow) => [
  ...(tx.reconciled ? [] : [{ label: tx.cleared ? "Dépointer" : "Pointer", tone: "accent" as const, msg: RegisterMessage.ToggledCleared({ id: tx.id }) }]),
  { label: "Supprimer", tone: "danger" as const, msg: RegisterMessage.Deleted({ ids: [tx.id] }) },
]

export const swipeWidth = (tx: TxRow) => swipeActions(tx).length * ACTION_WIDTH

const scheduledLine = (h: H, row: ScheduledRow, ctx: RowContext, showAccount: boolean) =>
  h.div
    .attr("data-testid", "scheduled-row")
    .class("flex items-center gap-3 border-b border-line-subtle px-5 py-3 text-muted")
    .children(
      NotYet(h),
      h.div
        .class("flex min-w-0 flex-1 flex-col gap-0.5")
        .children(
          h.span.class("truncate font-medium").attr("title", row.name).children(row.name),
          h.span
            .class("truncate text-[12px] text-faint")
            .children(
              h.span.class(row.overdue && "text-warning").children(scheduledDate(row)),
              showAccount ? [h.span.class("sr-only").children(" · Échéance"), ` · ${ctx.accountName(row.accountId)}`] : " · Échéance",
              ` · ${scheduledCategory(row, ctx)}`,
            ),
        ),
      Money(h, row.amount, { sign: "always", class: "text-[14px]" }),
      row.next
        ? Menu(h, {
            id: `menu:${lineKey({ kind: "scheduled", row })}`,
            overlay: ctx.overlay,
            onOverlay: (overlay) => RegisterMessage.ChangedOverlay({ overlay }),
            trigger: IconButton(h, { label: "Actions de l'échéance", icon: MoreHorizontal }),
            items: scheduledActions(row),
          })
        : null,
    )

/** The phone register: rows that open the editor when tapped and reveal actions when swiped. */
export const mobileList = (
  h: H,
  options: { readonly lines: ReadonlyArray<Line>; readonly swipe: Swipe; readonly ctx: RowContext; readonly showAccount: boolean },
) => {
  const { lines, swipe, ctx, showAccount } = options
  const byKey = new Map(lines.map((line) => [lineKey(line), line]))

  const transactionLine = (tx: TxRow) => {
    const offset = swipe?.id === tx.id ? swipe.offset : 0
    const future = tx.date > ctx.today
    return h.div
      .class("relative overflow-hidden border-b border-line-subtle")
      .attrs(offset === 0 ? {} : { "data-swiped": "" })
      .children(
        // Hidden under the row until it is swiped open: out of reach for Tab and screen readers until then.
        // One pixel short of the row on each side: rows sit at fractional offsets, and an edge the row
        // only half covers would show as a coloured line under every row.
        h.div
          .class("absolute inset-y-px right-0 flex")
          .attrs(offset === 0 ? { inert: "" } : {})
          .children(
            swipeActions(tx).map((a) =>
              h.button
                .key(a.label)
                .attr("type", "button")
                .class("w-24 text-[13px] font-medium text-cream", a.tone === "danger" ? "bg-negative-solid" : "bg-accent-solid")
                .on("click", a.msg)
                .children(a.label),
            ),
          ),
        h.div
          .class("relative flex touch-pan-y items-center gap-3 bg-bg px-5 py-[11px]", !swipe?.dragging && "transition-transform duration-150")
          .style({ transform: `translateX(${offset}px)` })
          .on("pointerdown", ({ x, y, pointerType }) => (pointerType === "touch" ? RegisterMessage.SwipeStarted({ id: tx.id, x, y }) : undefined))
          .on("pointermove", ({ x, y, pointerType }) =>
            pointerType === "touch" && swipe?.id === tx.id && swipe.dragging ? RegisterMessage.SwipeMoved({ x, y }) : undefined,
          )
          .on("pointerup", () => (swipe?.dragging ? RegisterMessage.SwipeEnded() : undefined))
          .on("pointercancel", () => (swipe?.dragging ? RegisterMessage.SwipeEnded() : undefined))
          .on("click", RegisterMessage.TappedRow({ id: tx.id }))
          .children(
            // Keyboard users open the row through this button; its click reaches the row's handler.
            h.button
              .attr("type", "button")
              .class("flex min-w-0 flex-1 flex-col gap-0.5 text-left")
              .children(
                h.span.class("truncate font-medium", future && "text-muted").children(tx.payeeName ?? tx.notes ?? tx.categoryName ?? "—"),
                h.span
                  .class("truncate text-[12px] text-faint", needsCategory(tx) && "text-warning")
                  .children(`${formatDayShort(tx.date)}${future ? " · À venir" : ""} · ${showAccount ? `${tx.accountName} · ` : ""}${categoryLabel(tx)}`),
              ),
            suggestionChip(h, tx, ctx, true),
            Money(h, tx.amount, { sign: "always", colored: !future, class: cx("text-[14px]", future && "text-muted") }),
            ClearedMark(h, tx),
          ),
      )
  }

  return ContextMenu(h, {
    id: "mobile-rows",
    overlay: ctx.overlay,
    onOverlay: (overlay) => RegisterMessage.ChangedOverlay({ overlay }),
    itemsFor: (key) => {
      const line = byKey.get(key)
      if (!line || line.kind === "split") return []
      return line.kind === "scheduled" ? (line.row.next ? scheduledActions(line.row) : []) : rowActions(line.tx)
    },
    rows: (trigger) =>
      VirtualList(h, {
        key: "mobile-list",
        props: { count: lines.length, itemSize: 64, keys: lines.map(lineKey), overscan: 6, initialCount: 20, layout: "absolute" },
        onEmit: ({ last, atEnd }) => RegisterMessage.Scrolled({ last, atEnd }),
        view: (list) =>
          list.list(h.div).children(
            list.items.map((index) => {
              const line = lines[index]!
              const key = lineKey(line)
              const element = trigger(h.div.key(key).attr("tabindex", "-1"), key)
              return list.item({ element, index }).children(line.kind === "scheduled" ? scheduledLine(h, line.row, ctx, showAccount) : transactionLine(line.tx))
            }),
          ),
      }),
  })
}
