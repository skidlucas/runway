import { Effect } from "effect"
import { Mount } from "effect/ui"
import type { View } from "effect/ui"
import { Html } from "effect/ui/html"
import { VirtualList } from "effect/ui/kit"
import { InlineEdit } from "#components/dates"
import { CalendarClock, Check, ChevronDown, ChevronRight, MoreHorizontal, X } from "#components/icons"
import { ContextMenu, Menu, type Overlay } from "#components/overlays"
import { CategoryPicker, DormantPicker, payeeLabel, PayeePicker } from "#components/pickers"
import { ClearedMark, needsCategory, payeeValueOf } from "#components/transactions"
import { asCells, Button, Checkbox, Chip, cx, Icon, IconButton, Money, revealOnHover } from "#components/ui"
import type { ScheduledRow, TxRow } from "#data/types"
import { formatDayLong, formatDayShort } from "#domain/dates"
import { amountInput, formatMoney } from "#domain/money"
import { CONFIDENT, rowActions, scheduledActions } from "./actions.ts"
import { scheduledKey } from "./filter.ts"
import { InlineDate } from "./inline-date.ts"
import { RegisterMessage } from "./messages.ts"
import type { ActiveCell, Suggestion } from "./messages.ts"

type H = Html.H<RegisterMessage>

export type Line = { readonly kind: "tx" | "split"; readonly tx: TxRow } | { readonly kind: "scheduled"; readonly row: ScheduledRow }

export const lineKey = (line: Line) => (line.kind === "scheduled" ? scheduledKey(line.row) : line.tx.id)

/** What the register needs to draw its rows, besides the rows themselves. */
export type RowContext = {
  readonly today: string
  readonly overlay: Overlay
  readonly cell: ActiveCell
  readonly suggestions: ReadonlyMap<string, Suggestion>
  readonly categoryName: (id: string) => string | undefined
  readonly accountName: (id: string) => string
}

const onOverlay = (overlay: Overlay) => RegisterMessage.ChangedOverlay({ overlay })

type Field = NonNullable<ActiveCell>["field"]

// A register draws hundreds of editable cells, and each picker, popover and field is a component
// that loading the page pays for. Until a cell is pressed it is drawn as a plain button that looks
// the same; pressing it mounts the real one, already open.
const isActive = (ctx: RowContext, id: string, field: Field) => ctx.cell?.id === id && ctx.cell.field === field
const activate = (id: string, field: Field) => RegisterMessage.ActivatedCell({ cell: { id, field, opening: true } })

const CellMounted = Mount.make("register/CellMounted", {}, () => Effect.succeed(true))

/**
 * The real field of the pressed cell. It opens only as it first mounts: once mounted, the cell
 * stops asking, so a row the list draws again after scrolling away comes back closed.
 */
const liveCell = <R>(h: H, field: View.Input<RegisterMessage, R>) =>
  h.div.class("contents").onMount(Mount.map(CellMounted({}), () => RegisterMessage.OpenedCell())).children(field)
const opening = (ctx: RowContext) => ctx.cell?.opening ?? false

/** The scheduled line's category, or what it is instead. */
export const scheduledCategory = (row: ScheduledRow, ctx: RowContext) =>
  (row.categoryId ? ctx.categoryName(row.categoryId) : undefined) ?? (row.transferAccountId ? "Virement" : "Sans catégorie")

export const scheduledDate = (row: ScheduledRow) => (row.overdue ? "en retard" : formatDayShort(row.date))

/** The AI's proposal next to an uncategorized operation, if any. */
export const suggestionChip = (h: H, tx: TxRow, ctx: RowContext, compact = false) => {
  const suggestion = needsCategory(tx) ? ctx.suggestions.get(tx.id) : undefined
  if (!suggestion) return null
  const name = ctx.categoryName(suggestion.categoryId) ?? "?"
  const percent = Math.round(suggestion.confidence * 100)
  return h.span
    .attr("data-testid", "category-suggestion")
    .class(
      "flex shrink-0 items-center overflow-hidden rounded-[5px] border border-dashed border-accent-line text-[12px]",
      compact && "max-w-[60%]",
    )
    .children(
      h.button
        .attrs({ type: "button", title: `Accepter « ${name} » (confiance ${percent} %)` })
        .class("flex min-w-0 items-center gap-1 px-1.5 py-0.5 text-accent-fg hover:bg-accent-soft")
        .on("click", RegisterMessage.Accepted({ ids: [tx.id] }))
        .children(
          Icon(h, Check, { size: 11, class: "shrink-0" }),
          h.span.class("truncate").children(name),
          h.span.class("num", percent >= CONFIDENT * 100 ? "text-accent-fg" : "text-faint").children(`${percent} %`),
        ),
      h.button
        .attrs({ type: "button", "aria-label": "Rejeter la suggestion" })
        .class("self-stretch border-l border-dashed border-accent-line px-1 py-0.5 text-faint hover:text-fg max-md:px-2.5")
        .on("click", RegisterMessage.Dismissed({ id: tx.id }))
        .children(Icon(h, X, { size: 11 })),
    )
}

const inlineCategory = (h: H, tx: TxRow, ctx: RowContext) => {
  const triggerClass = cx("truncate", !tx.categoryId && "text-warning")
  return h.span.class("flex min-w-0 items-center gap-1.5").children(
    isActive(ctx, tx.id, "category")
      ? liveCell(
          h,
          CategoryPicker(h, {
            key: `category:${tx.id}`,
            props: { value: tx.categoryId, variant: "inline", class: "min-w-0", triggerClass, placeholder: "À catégoriser", autoOpen: opening(ctx) },
            onEmit: ({ value }) => RegisterMessage.ChangedCategory({ id: tx.id, categoryId: value }),
          }),
        )
      : DormantPicker(h, {
          class: "min-w-0",
          triggerClass,
          label: (tx.categoryId ? ctx.categoryName(tx.categoryId) : undefined) ?? "",
          placeholder: "À catégoriser",
          onPress: activate(tx.id, "category"),
        }),
    suggestionChip(h, tx, ctx),
  )
}

/** The desktop register: a virtual table that scrolls with the page, under a header row. */
export const transactionTable = (
  h: H,
  options: {
    readonly lines: ReadonlyArray<Line>
    readonly rows: ReadonlyArray<TxRow>
    readonly childrenByParent: Readonly<Record<string, ReadonlyArray<TxRow>>>
    readonly showAccount: boolean
    readonly showBalance: boolean
    readonly selected: ReadonlySet<string>
    readonly expanded: ReadonlySet<string>
    readonly ctx: RowContext
  },
) => {
  const { lines, rows, ctx, showAccount, selected } = options
  const showBalance = options.showBalance && !showAccount
  const columns = cx(
    "grid items-center gap-3",
    showAccount
      ? "grid-cols-[20px_88px_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,0.8fr)_120px_24px_28px]"
      : showBalance
        ? "grid-cols-[20px_88px_minmax(0,1.3fr)_minmax(0,1fr)_120px_120px_24px_28px]"
        : "grid-cols-[20px_88px_minmax(0,1.3fr)_minmax(0,1fr)_120px_24px_28px]",
  )
  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.id))
  const byKey = new Map(lines.map((line) => [lineKey(line), line]))

  const scheduledLine = (row: ScheduledRow) => {
    const category = scheduledCategory(row, ctx)
    const account = ctx.accountName(row.accountId)
    return [
      Icon(h, CalendarClock, { size: 13, class: "text-faint" }).attr("aria-label", "Échéance"),
      h.span.class("num text-[12px]", row.overdue && "text-warning").children(scheduledDate(row)),
      h.span.class("flex min-w-0 items-center gap-2").children(
        h.span.class("truncate italic").attr("title", row.name).children(row.name),
        Chip(h, "neutral", "shrink-0 max-[1100px]:hidden").children("Échéance"),
        row.next
          ? h.span.class("ml-auto flex shrink-0 gap-1", revealOnHover).children(
              Button(h, { size: "sm", variant: "ghost" })
                .on("click", RegisterMessage.OpenedDialog({ dialog: { kind: "skip", scheduleId: row.scheduleId, name: row.name } }))
                .children("Passer"),
              Button(h, { size: "sm" }).on("click", RegisterMessage.PostedSchedule({ scheduleId: row.scheduleId })).children("Enregistrer"),
            )
          : null,
      ),
      h.span.class("truncate").attr("title", category).children(category),
      showAccount ? h.span.class("truncate").attr("title", account).children(account) : null,
      Money(h, row.amount, { sign: "always", class: "text-right italic" }),
      showBalance ? h.span : null,
      h.span,
      h.span,
    ]
  }

  const splitLine = (tx: TxRow) => [
    h.span,
    h.span,
    h.span.class("truncate pl-4").attr("title", tx.notes ?? "").children(tx.notes ?? ""),
    inlineCategory(h, tx, ctx),
    showAccount ? h.span : null,
    Money(h, tx.amount, { class: "text-right", colored: true }),
    showBalance ? h.span : null,
    h.span,
    h.span,
  ]

  const transactionLine = (tx: TxRow) => {
    const future = tx.date > ctx.today
    const describe = `${tx.payeeName ?? "opération"} du ${formatDayShort(tx.date)}, ${formatMoney(tx.amount)}`
    const expanded = options.expanded.has(tx.id)
    const splits = options.childrenByParent[tx.id]
    const clearedLabel = tx.reconciled ? "Rapprochée" : tx.cleared ? "Pointée" : "Non pointée"
    const amount = Money(h, tx.amount, { sign: "always", colored: !future, class: "text-[12px]" })
    const menuId = `menu:${tx.id}`
    const actionsId = `actions:${tx.id}`
    const actionsButton = IconButton(h, { label: `Actions ${describe}`, icon: MoreHorizontal, size: "sm", iconSize: 14, class: revealOnHover }).attr(
      "id",
      actionsId,
    )
    return [
      Checkbox(h, {
        checked: selected.has(tx.id),
        onChange: (checked) => RegisterMessage.ToggledRow({ id: tx.id, checked }),
        label: `Sélectionner ${describe}`,
      }),
      isActive(ctx, tx.id, "date")
        ? liveCell(
            h,
            InlineDate(h, {
              key: `date:${tx.id}`,
              props: { date: tx.date, disabled: !!tx.parentId, autoOpen: opening(ctx) },
              onEmit: ({ day }) => RegisterMessage.ChangedDate({ id: tx.id, day }),
            }),
          )
        : h.div.class("contents").children(
            h.button
              .attrs({ type: "button", title: formatDayLong(tx.date), "aria-haspopup": "dialog", "aria-expanded": "false" })
              .disabled(!!tx.parentId)
              .class("num text-left text-[12px] text-muted")
              .on("click", activate(tx.id, "date"))
              .children(formatDayShort(tx.date)),
          ),
      h.span.class("flex min-w-0 items-center gap-1.5").children(
        isActive(ctx, tx.id, "payee")
          ? liveCell(
              h,
              PayeePicker(h, {
                key: `payee:${tx.id}`,
                props: {
                  value: payeeValueOf(tx),
                  currentAccountId: tx.accountId,
                  variant: "inline",
                  class: "min-w-0 flex-1",
                  triggerClass: "truncate",
                  placeholder: "—",
                  autoOpen: opening(ctx),
                },
                onEmit: ({ value }) => RegisterMessage.ChangedPayee({ id: tx.id, payee: value }),
              }),
            )
          : DormantPicker(h, {
              class: "min-w-0 flex-1",
              triggerClass: "truncate",
              label: payeeLabel(payeeValueOf(tx)),
              placeholder: "—",
              transfer: !!tx.transferAccountId,
              onPress: activate(tx.id, "payee"),
            }),
        tx.notes ? h.span.class("truncate text-[12px] text-faint").attr("title", tx.notes).children(tx.notes) : null,
      ),
      tx.isParent
        ? h.button
            .attr("type", "button")
            .class("flex items-center gap-1 text-muted hover:text-fg")
            .on("click", RegisterMessage.ToggledExpanded({ id: tx.id }))
            .children(Icon(h, expanded ? ChevronDown : ChevronRight, { size: 13 }), `Ventilée (${splits?.length ?? 0})`)
        : tx.transferAccountId && !tx.categoryId
          ? h.span.class("text-faint").children("Virement")
          : tx.offBudget
            ? h.span.class("text-faint").children("Hors budget")
            : inlineCategory(h, tx, ctx),
      showAccount ? h.span.class("truncate text-muted").attr("title", tx.accountName).children(tx.accountName) : null,
      isActive(ctx, tx.id, "amount")
        ? liveCell(
            h,
            InlineEdit(h, {
              key: `amount:${tx.id}`,
              props: {
                value: amountInput(tx.amount),
                label: "Montant",
                inputMode: "decimal",
                disabled: tx.isParent || !!tx.parentId,
                class: "text-right",
                inputClass: "num w-full text-right text-[12px]",
                autoStart: opening(ctx),
              },
              onEmit: ({ text }) => RegisterMessage.ChangedAmount({ id: tx.id, text }),
              slots: { content: amount },
            }),
          )
        : h.button
            .attrs({ type: "button" })
            .disabled(tx.isParent || !!tx.parentId)
            .class("text-right")
            .on("click", activate(tx.id, "amount"))
            .children(amount),
      showBalance ? Money(h, tx.balance ?? 0, { class: "text-right text-[12px] text-muted" }) : null,
      h.button
        .attrs({ type: "button", "aria-label": clearedLabel, title: tx.reconciled ? "Rapprochée (verrouillée)" : clearedLabel })
        .disabled(tx.reconciled)
        .class("flex h-6 w-6 items-center justify-center")
        .on("click", RegisterMessage.ToggledCleared({ id: tx.id }))
        .children(ClearedMark(h, tx)),
      isActive(ctx, tx.id, "menu") || ctx.overlay?.id === menuId
        ? Menu(h, { id: menuId, overlay: ctx.overlay, onOverlay, trigger: actionsButton, items: rowActions(tx), triggerId: actionsId })
        : h.div
            .class("contents")
            .children(actionsButton.attrs({ "aria-haspopup": "menu", "aria-expanded": "false" }).on("click", activate(tx.id, "menu"))),
    ]
  }

  return ContextMenu(h, {
    id: "rows",
    overlay: ctx.overlay,
    onOverlay,
    itemsFor: (key) => {
      const line = byKey.get(key)
      if (!line || line.kind === "split") return []
      return line.kind === "scheduled" ? (line.row.next ? scheduledActions(line.row) : []) : rowActions(line.tx)
    },
    rows: (trigger) =>
      VirtualList(h, {
        key: "list",
        props: {
          count: lines.length,
          itemSize: 36,
          sizes: lines.map((line) => (line.kind === "split" ? 32 : 36)),
          keys: lines.map(lineKey),
          overscan: 8,
          initialCount: 30,
          firstPosition: 2,
          setSize: lines.length + 1,
          layout: "absolute",
        },
        onEmit: ({ last, atEnd }) => RegisterMessage.Scrolled({ last, atEnd }),
        view: (list) =>
          list.table(h.div.attrs({ role: "table", "aria-label": "Opérations" })).children(
            h.div
              .attrs({ role: "row", "aria-rowindex": "1" })
              .class(columns, "h-[34px] border-b border-line px-5 text-[12px] text-faint")
              .children(
                asCells(h, "columnheader", [
                  Checkbox(h, { checked: allSelected, onChange: (checked) => RegisterMessage.ToggledAll({ checked }), label: "Tout sélectionner" }),
                  h.span.children("Date"),
                  h.span.children("Bénéficiaire"),
                  h.span.children("Catégorie"),
                  showAccount ? h.span.children("Compte") : null,
                  h.span.class("text-right").children("Montant"),
                  showBalance ? h.span.class("text-right").children("Solde") : null,
                  h.span.children(h.span.class("sr-only").children("Pointage")),
                  h.span.children(h.span.class("sr-only").children("Actions")),
                ]),
              ),
            list.list(h.div.attr("role", "rowgroup")).children(
              list.items.map((index) => {
                const line = lines[index]!
                const key = lineKey(line)
                if (line.kind === "split")
                  return list
                    .item({ element: h.div.key(key).attr("role", "row").class(columns, "h-8 border-b border-line-subtle px-5 text-[12px] text-muted"), index })
                    .children(asCells(h, "cell", splitLine(line.tx)))
                if (line.kind === "scheduled")
                  return list
                    .item({
                      element: trigger(
                        h.div
                          .key(key)
                          .attrs({ role: "row", "data-testid": "scheduled-row", ...(line.row.next ? { tabindex: "-1" } : {}) })
                          .class(columns, "group h-9 border-b border-line-subtle px-5 text-muted hover:bg-hover data-[popup-open]:bg-hover"),
                        key,
                      ),
                      index,
                    })
                    .children(asCells(h, "cell", scheduledLine(line.row)))
                const isSelected = selected.has(line.tx.id)
                return list
                  .item({
                    element: trigger(
                      h.div
                        .key(key)
                        .attrs({ role: "row", "data-testid": "tx-row", tabindex: "-1" })
                        .class(
                          columns,
                          "group h-9 border-b border-line-subtle px-5 hover:bg-hover data-[popup-open]:bg-hover",
                          isSelected && "bg-accent-soft hover:bg-accent-soft data-[popup-open]:bg-accent-soft",
                          line.tx.date > ctx.today && "text-muted",
                        ),
                      key,
                    ),
                    index,
                  })
                  .children(asCells(h, "cell", transactionLine(line.tx)))
              }),
            ),
          ),
      }),
  })
}
