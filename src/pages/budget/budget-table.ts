import type { FillMode } from "#domain/rpcs/BudgetRpcs"
import type { Html } from "effect/ui/html"
import { MoreHorizontal, Plus } from "#components/icons"
import { ContextMenu, Menu, Overlay, RowPopover, type RowTrigger } from "#components/overlays"
import { AmountPill, asCells, Button, cx, Icon, IconButton, keepNativeMenu, revealOnHover, Switch } from "#components/ui"
import { groupName } from "#components/budget/group-icon"
import { formatSpent } from "#components/budget/spent"
import type { CategoryGroup } from "#data/types"
import { amountInput, formatMoney } from "#domain/money"
import { AppRoute } from "#routes"
import type { BudgetCategoryRow, BudgetGroupRow, BudgetMonthDto } from "#server/services/budget"
import { rowActions } from "./category-actions.ts"
import { AvailableTrigger, BudgetInput, BudgetMessage, BudgetTrigger, type EditTarget } from "./messages.ts"
import { PlannedDetail, PlannedStatusNote, StatusIcon, statusOf } from "./planned.ts"

type H = Html.H<BudgetMessage>

const GROUP_ROW = "mx-2 mt-1 h-[34px] items-center rounded-[7px] bg-row-group px-3 text-fg data-[popup-open]:bg-hover"

const GRID = "grid grid-cols-[minmax(0,1fr)_140px_140px_140px_140px] max-lg:grid-cols-[minmax(0,1fr)_100px_110px_110px_120px]"

export type TableState = {
  readonly overlay: Overlay
  readonly livePopover: string | null
  readonly editing: string | null
  readonly editText: string
  readonly editInvalid: boolean
  readonly showHidden: boolean
}

const onOverlay = (overlay: Overlay) => BudgetMessage.ChangedOverlay({ overlay })

const FILLS: ReadonlyArray<readonly [string, typeof FillMode.Type]> = [
  ["Copier le budget du mois dernier", { kind: "copyLastMonth" }],
  ["Moyenne des 3 derniers mois", { kind: "average", months: 3 }],
  ["Moyenne des 6 derniers mois", { kind: "average", months: 6 }],
  ["Moyenne des 12 derniers mois", { kind: "average", months: 12 }],
  ["Budgéter ce qui a été dépensé", { kind: "spent" }],
  ["Budgéter les échéances", { kind: "planned" }],
]

export const budgetTable = (
  h: H,
  options: { readonly budget: BudgetMonthDto; readonly tree: ReadonlyArray<CategoryGroup>; readonly month: string; readonly state: TableState },
) => {
  const { budget, month, state } = options
  const shown = <C extends { readonly hidden: boolean }>(items: ReadonlyArray<C>) => items.filter((c) => state.showHidden || !c.hidden)
  const groups = shown(budget.groups)
  const expenseGroups = groups.filter((g) => !g.isIncome)
  const incomeGroups = groups.filter((g) => g.isIncome)
  // Tab and Enter move the editing on to the next editable row.
  const editable = expenseGroups.flatMap((g) => shown(g.categories))
  const targetOf = (c: BudgetCategoryRow | undefined): EditTarget =>
    c === undefined ? null : { categoryId: c.id, text: c.budgeted ? amountInput(c.budgeted) : "" }
  const neighbours = (c: BudgetCategoryRow) => {
    const i = editable.findIndex((x) => x.id === c.id)
    return { next: targetOf(editable[i + 1]), prev: targetOf(editable[i - 1]) }
  }

  const header = h.div
    .attr("role", "row")
    .class(GRID, "h-[30px] items-center px-5 text-[12px] text-faint")
    .children(
      h.span
        .attr("role", "columnheader")
        .class("flex items-center gap-2")
        .children(
          "Catégorie",
          Menu(h, {
            id: "fill",
            overlay: state.overlay,
            onOverlay,
            align: "start",
            trigger: IconButton(h, { label: "Remplir le budget", icon: MoreHorizontal, size: "sm", iconSize: 14 }),
            items: [
              ...FILLS.map(([label, mode]) => ({ label, msg: BudgetMessage.Filled({ mode }) })),
              { separator: true },
              { label: "Tout remettre à zéro", danger: true, msg: BudgetMessage.Filled({ mode: { kind: "zero" } }) },
            ],
          }),
        ),
      ...["Prévu", "Budgété", "Dépensé", "Disponible"].map((label) => h.span.key(label).attr("role", "columnheader").class("text-right").children(label)),
    )

  const rows = (trigger: RowTrigger) => [
    ...expenseGroups.flatMap((g) => [
      groupRow(h, trigger, g),
      ...shown(g.categories).map((c) => categoryRow(h, trigger, { category: c, month, budget, state, ...neighbours(c) })),
    ]),
    ...incomeGroups.flatMap((g) => [
      trigger(
        h.div
          .key(`g:${g.id}`)
          .attr("role", "row")
          .class(GRID, GROUP_ROW)
          .children(
            ...asCells(h, "cell", [
              groupName(h, g),
              h.span,
              h.span,
              h.span.class("num text-right text-[12px] text-muted").children("Reçu"),
              h.span.class("num text-right text-[12px]").children(formatMoney(g.spent)),
            ]),
          ),
        `g:${g.id}`,
      ),
      ...shown(g.categories).map((c) =>
        trigger(
          h.div
            .key(`i:${c.id}`)
            .attrs({ role: "row", tabindex: "-1" })
            .class(GRID, "h-9 items-center border-b border-line-subtle pl-[41px] pr-5 hover:bg-hover data-[popup-open]:bg-hover")
            .children(
              ...asCells(h, "cell", [
                categoryLink(h, c, month),
                h.span,
                h.span,
                h.span,
                h.span.class("num text-right text-[12px] text-positive").children(formatMoney(c.spent)),
              ]),
            ),
          `i:${c.id}`,
        ),
      ),
    ]),
  ]

  return h.div.attrs({ role: "table", "aria-label": "Budget du mois" }).children(
    header,
    ContextMenu(h, {
      id: "rows",
      overlay: state.overlay,
      onOverlay,
      itemsFor: (rowId) => rowActions(rowId, { groups: budget.groups, tree: options.tree, showHidden: state.showHidden }),
      rows: (trigger) => h.div.class("contents").children(rows(trigger)),
    }),
  )
}

const groupRow = (h: H, trigger: RowTrigger, g: BudgetGroupRow) =>
  trigger(
    h.div
      .key(`g:${g.id}`)
      .attr("role", "row")
      .class(GRID, GROUP_ROW)
      .children(
        ...asCells(h, "cell", [
          groupName(h, g),
          h.span.class("num text-right text-[12px] text-faint").children(g.plannedTotal ? formatMoney(g.plannedTotal) : "—"),
          h.span.class("num text-right text-[12px]").children(formatMoney(g.budgeted)),
          h.span.class("num text-right text-[12px] text-muted").children(formatSpent(g.spent)),
          h.span.class("num text-right text-[12px]").children(formatMoney(g.available)),
        ]),
      ),
    `g:${g.id}`,
  )

export const categoryLink = (h: H, category: BudgetCategoryRow, month: string) =>
  h.a
    .attr("href", AppRoute.Register.href({ params: { accountId: "all" }, search: { categoryId: category.id, month } }))
    .class(cx("truncate hover:underline", category.hidden && "text-faint"))
    .children(category.name)

const categoryRow = (
  h: H,
  trigger: RowTrigger,
  options: {
    readonly category: BudgetCategoryRow
    readonly month: string
    readonly budget: BudgetMonthDto
    readonly state: TableState
    readonly next: EditTarget
    readonly prev: EditTarget
  },
) => {
  const c = options.category
  return trigger(
    h.div
      .key(`c:${c.id}`)
      .attrs({ role: "row", "data-testid": `category-row-${c.name}`, tabindex: "-1" })
      .class(GRID, "group h-9 items-center border-b border-line-subtle pl-[41px] pr-5 hover:bg-hover data-[popup-open]:bg-hover")
      .children(
        ...asCells(h, "cell", [
          h.span.class("flex min-w-0 items-center gap-2").children(
            categoryLink(h, c, options.month),
            c.carryover ? h.span.class("text-[11px] text-faint").attr("title", "Le dépassement est reporté sur le mois suivant").children("↻") : null,
            h.button
              .attrs({ type: "button", "aria-label": `Ajouter une opération dans ${c.name}` })
              .class(cx("text-faint hover:text-fg", revealOnHover))
              .on("click", BudgetMessage.AddedTransaction({ categoryId: c.id }))
              .children(Icon(h, Plus, { size: 13 })),
          ),
          plannedCell(h, c, options.state),
          budgetedCell(h, options),
          h.span.class("num text-right text-[12px] text-muted").children(formatSpent(c.spent)),
          h.span.class("flex justify-end").children(availableMenu(h, c, options.state)),
        ]),
      ),
    `c:${c.id}`,
  )
}

const budgetedCell = (
  h: H,
  options: { readonly category: BudgetCategoryRow; readonly state: TableState; readonly next: EditTarget; readonly prev: EditTarget },
) => {
  const c = options.category
  if (options.state.editing === c.id) {
    const commit = (moveTo: EditTarget) => BudgetMessage.CommittedBudget({ categoryId: c.id, budgeted: c.budgeted, moveTo })
    return h.input
      .ref(BudgetInput)
      .attrs({
        inputmode: "decimal",
        "aria-label": `Budget ${c.name}`,
        ...(options.state.editInvalid ? { "aria-invalid": "true" } : {}),
      })
      .value(options.state.editText)
      .class(
        "num h-7 w-full rounded-[6px] border bg-bg px-2 text-right text-[12px] outline-none",
        options.state.editInvalid ? "border-negative" : "border-accent-line",
      )
      .on("input", ({ value }) => BudgetMessage.TypedBudget({ text: value }))
      .on("contextmenu", keepNativeMenu)
      .on("blur", BudgetMessage.BlurredBudget({ categoryId: c.id, budgeted: c.budgeted }))
      .on(
        "keydown",
        ({ key, shift }) =>
          key === "Enter"
            ? commit(options.next)
            : key === "Tab"
              ? commit(shift ? options.prev : options.next)
              : key === "Escape"
                ? BudgetMessage.CancelledEdit({ categoryId: c.id })
                : undefined,
        { preventDefault: true },
      )
  }
  return h.button
    .ref(BudgetTrigger.at(c.id))
    .attrs({ type: "button", "aria-label": `Budget ${c.name} : ${formatMoney(c.budgeted)}` })
    .class("num -mr-2 h-7 rounded-[6px] px-2 text-right text-[12px] text-fg-2 hover:bg-active")
    .on("click", BudgetMessage.StartedEdit({ target: { categoryId: c.id, text: c.budgeted ? amountInput(c.budgeted) : "" } }))
    .children(formatMoney(c.budgeted))
}

const plannedCell = (h: H, c: BudgetCategoryRow, { overlay, livePopover }: TableState) => {
  const planned = c.planned
  if (!planned) return h.span.class("num text-right text-[12px] text-faint").children("—")
  const status = statusOf(c)
  return h.span.class("flex justify-end").children(
    RowPopover(h, {
      id: `planned:${c.id}`,
      live: livePopover,
      overlay,
      onOverlay,
      align: "end",
      class: "w-[340px] p-3",
      trigger: h.button
        .attrs({ type: "button", "aria-label": `Prévu ${c.name} : ${formatMoney(planned.amount)}` })
        .class(
          "num -mr-2 flex h-7 items-center gap-1.5 rounded-[6px] px-2 text-[12px] hover:bg-active",
          status === "short" ? "text-warning" : "text-accent-fg",
        )
        .children(
          StatusIcon(h, status, 12) ?? h.span.attr("aria-hidden", "true").class("halftone h-[9px] w-[9px] rounded-[2px]"),
          formatMoney(planned.amount),
        ),
      children: [
        PlannedDetail(h, planned),
        PlannedStatusNote(h, c),
        status === "covered"
          ? null
          : Button(h, { variant: "primary", size: "sm", class: "mt-3 w-full" })
              .on("click", BudgetMessage.SetBudget({ categoryId: c.id, amount: planned.target }))
              .children(`Budgéter ${formatMoney(planned.target)}`),
      ],
    }),
  )
}

const menuButtonClass = "rounded-[6px] px-2 py-1.5 text-left text-fg-2 hover:bg-hover hover:text-fg"

const availableMenu = (h: H, c: BudgetCategoryRow, { overlay, livePopover }: TableState) =>
  RowPopover(h, {
    id: `available:${c.id}`,
    live: livePopover,
    overlay,
    onOverlay,
    align: "end",
    class: "w-[260px] p-1",
    trigger: h.button
      .ref(AvailableTrigger.at(c.id))
      .attrs({ type: "button", "aria-label": `Disponible ${c.name} : ${formatMoney(c.available)}` })
      .class("rounded-[5px]")
      .children(AmountPill(h, c.available)),
    children: h.div.class("flex flex-col").children(
      h.button
        .attr("type", "button")
        .class(menuButtonClass)
        .on("click", BudgetMessage.OpenedDialog({ dialog: { kind: "move", categoryId: c.id, mode: "cover" } }))
        .children(c.available < 0 ? "Couvrir le dépassement…" : "Prendre dans une autre catégorie…"),
      c.available > 0
        ? h.button
            .attr("type", "button")
            .class(menuButtonClass)
            .on("click", BudgetMessage.OpenedDialog({ dialog: { kind: "move", categoryId: c.id, mode: "transfer" } }))
            .children("Transférer vers une autre catégorie…")
        : null,
      h.label.class("flex items-center justify-between gap-3 rounded-[6px] px-2 py-1.5 text-fg-2").children(
        h.span.children("Reporter le dépassement", h.span.class("block text-[11px] text-faint").children("Sinon il est retiré du mois suivant")),
        Switch(h, {
          checked: c.carryover,
          label: "Reporter le dépassement",
          onChange: (carryover) => BudgetMessage.SetCarryover({ categoryId: c.id, carryover }),
        }),
      ),
      h.div
        .class("mt-1 border-t border-line px-2 pb-1 pt-2 text-[11px] text-faint")
        .children(
          "Reporté du mois dernier ",
          h.span.class("num").children(formatMoney(c.carryIn)),
          " · moyenne 3 mois ",
          h.span.class("num").children(formatMoney(c.average3)),
        ),
    ),
  })
