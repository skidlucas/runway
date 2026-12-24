import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { groupName } from "#components/budget/group-icon"
import { formatSpent } from "#components/budget/spent"
import { ContextMenu, Dialog, Overlay } from "#components/overlays"
import { dataOf } from "#components/pickers"
import { AmountPill, Button, Field, Input } from "#components/ui"
import { act, SetBudgetAmount } from "#data/commands"
import { GetBudgetMonth } from "#data/queries"
import type { CategoryGroup } from "#data/types"
import { amountInput, formatMoney, parseAmountChange } from "#domain/money"
import type { BudgetMonthDto } from "#server/services/budget"
import { rowActions } from "./category-actions.ts"
import { BudgetMessage, MoveMode } from "./messages.ts"
import { PlannedDetail, PlannedStatusNote, StatusIcon, statusOf } from "./planned.ts"

type H = Html.H<BudgetMessage>

// Every row shares the columns of the outer grid (subgrid), so the amount columns are as wide as
// their largest figure instead of a fixed width that big amounts overflow. The 12px edge tracks
// plus the gap make the side padding while row backgrounds still reach the edges.
const MOBILE_TABLE = "grid grid-cols-[12px_minmax(0,1fr)_auto_auto_auto_12px] gap-x-2 max-[22.5rem]:grid-cols-[12px_minmax(0,1fr)_auto_auto_12px]"
const MOBILE_GRID = "col-span-full grid grid-cols-subgrid [&>:first-child]:col-start-2 [&_.num]:whitespace-nowrap"

export const mobileBudget = (
  h: H,
  options: { readonly budget: BudgetMonthDto; readonly tree: ReadonlyArray<CategoryGroup>; readonly overlay: Overlay; readonly showHidden: boolean },
) => {
  const { budget, showHidden } = options
  const groups = budget.groups.filter((g) => !g.isIncome && (showHidden || !g.hidden))
  return h.div.class(MOBILE_TABLE).children(
    h.div
      .class(MOBILE_GRID, "sticky top-[60px] z-10 border-b border-line-subtle bg-bg py-2 text-[12px] text-muted")
      .children(
        h.span("Catégorie"),
        h.span.class("text-right").children("Budgété"),
        h.span.class("text-right max-[22.5rem]:hidden").children("Dépensé"),
        h.span.class("text-right").children("Disponible"),
      ),
    ContextMenu(h, {
      id: "mobile-rows",
      overlay: options.overlay,
      onOverlay: (overlay) => BudgetMessage.ChangedOverlay({ overlay }),
      itemsFor: (rowId) => rowActions(rowId, { groups: budget.groups, tree: options.tree, showHidden }),
      rows: (trigger) =>
        h.div.class("contents").children(
          groups.map((g) =>
            h.section
              .key(g.id)
              .class("col-span-full grid grid-cols-subgrid")
              .children(
                trigger(
                  h.div
                    .class(MOBILE_GRID, "min-h-[44px] items-center bg-row-group py-2")
                    .children(
                      groupName(h, g),
                      h.span.class("num text-right text-[12px]").children(formatMoney(g.budgeted, { currency: false })),
                      h.span.class("num text-right text-[12px] text-muted max-[22.5rem]:hidden").children(formatSpent(g.spent, { currency: false })),
                      h.span.class("num text-right text-[12px]").children(formatMoney(g.available, { currency: false })),
                    ),
                  `g:${g.id}`,
                ),
                g.categories
                  .filter((c) => showHidden || !c.hidden)
                  .map((c) =>
                    trigger(
                      h.div
                        .key(c.id)
                        .attr("tabindex", "-1")
                        .class("col-span-full grid grid-cols-subgrid outline-none")
                        .children(
                          h.button
                            .attr("type", "button")
                            .class(MOBILE_GRID, "min-h-[48px] w-full items-center border-b border-line-subtle py-2 text-left")
                            .on("click", BudgetMessage.OpenedDialog({ dialog: { kind: "mobileEdit", categoryId: c.id } }))
                            .children(
                              h.span
                                .class("flex min-w-0 items-center gap-1.5")
                                .children(h.span.class("line-clamp-2 break-words text-[14px] leading-tight").children(c.name), StatusIcon(h, statusOf(c), 13)),
                              h.span.class("num text-right text-[12px]").children(formatMoney(c.budgeted, { currency: false })),
                              h.span.class("num text-right text-[12px] text-muted max-[22.5rem]:hidden").children(formatSpent(c.spent, { currency: false })),
                              h.span.class("flex justify-end").children(AmountPill(h, c.available, { currency: false })),
                            ),
                        ),
                      `c:${c.id}`,
                    ),
                  ),
              ),
          ),
        ),
    }),
  )
}

const MobileEditMessage = UiSchema.TaggedEnum({
  Typed: { text: Schema.String },
  Submitted: {},
  Saved: {},
  Cancelled: {},
  ClickedMove: { mode: MoveMode },
})

/** The budget of one category on a phone, where the table has no room for a field per row. */
export const MobileBudgetDialog = Html.component({
  name: "MobileBudgetDialog",
  props: Schema.Struct({ month: Schema.String, categoryId: Schema.String, text: Schema.String }),
  model: Schema.Struct({ text: Schema.String }),
  message: MobileEditMessage,
  events: UiSchema.TaggedEnum({ Closed: {}, Moving: { mode: MoveMode } }),
  queries: { budget: { query: GetBudgetMonth, args: ({ props }) => ({ month: props.month }) } },
}).make({
  init: ($) => ({ text: $.props.text }),
  update: {
    Typed: ($, { text }) => $.evolve({ text }),
    Submitted: ($) => {
      const category = dataOf($.queries.budget)
        ?.groups.flatMap((g) => g.categories)
        .find((c) => c.id === $.props.categoryId)
      if (!category) return $.model
      const amount = $.model.text.trim() === "" ? 0 : parseAmountChange($.model.text, category.budgeted)
      if (amount === null) return $.model
      return $.run(
        SetBudgetAmount.make({ month: $.props.month, categoryId: category.id, amount }).pipe(act(() => MobileEditMessage.Saved(), { awaitRefresh: false })),
      )
    },
    Saved: ($) => $.emit({ _tag: "Closed" }),
    Cancelled: ($) => $.emit({ _tag: "Closed" }),
    ClickedMove: ($, { mode }) => $.emit({ _tag: "Moving", mode }),
  },
  view: (h, m) => {
    const category = dataOf(h.queries.budget)
      ?.groups.flatMap((g) => g.categories)
      .find((c) => c.id === h.props.categoryId)
    if (!category) return h.span.class("hidden")
    const value = m.text.trim() === "" ? 0 : parseAmountChange(m.text, category.budgeted)
    return Dialog(h, {
      open: true,
      onClose: MobileEditMessage.Cancelled(),
      title: category.name,
      description: `Dépensé ${formatMoney(category.spent)} · moyenne 3 mois ${formatMoney(category.average3)}`,
      body: h.form
        .class("flex flex-col gap-4 px-5 py-4")
        .on("submit", MobileEditMessage.Submitted())
        .children(
          category.planned ? h.div.children(PlannedDetail(h, category.planned), PlannedStatusNote(h, category)) : null,
          Field(h, {
            label: "Budget du mois",
            children: Input(h, "num h-11 text-[18px]")
              .attrs({ inputmode: "decimal", autofocus: "" })
              .value(m.text)
              .on("input", ({ value }) => MobileEditMessage.Typed({ text: value })),
          }),
          h.div.class("flex gap-2").children(
            Button(h, { class: "flex-1" })
              .on("click", MobileEditMessage.ClickedMove({ mode: "cover" }))
              .children(category.available < 0 ? "Couvrir…" : "Prendre ailleurs…"),
            category.available > 0
              ? Button(h, { class: "flex-1" })
                  .on("click", MobileEditMessage.ClickedMove({ mode: "transfer" }))
                  .children("Transférer…")
              : null,
          ),
          h.button.attrs({ type: "submit", hidden: "" }),
        ),
      footer: [
        Button(h, { variant: "ghost" })
          .on("click", MobileEditMessage.Typed({ text: amountInput(category.average3) }))
          .children("Moyenne"),
        category.planned && statusOf(category) !== "covered"
          ? Button(h, { variant: "ghost" })
              .on("click", MobileEditMessage.Typed({ text: amountInput(category.planned.target) }))
              .children("Échéances")
          : null,
        Button(h, { variant: "primary", disabled: value === null, loading: h.isRunning(SetBudgetAmount) })
          .on("click", MobileEditMessage.Submitted())
          .children("Enregistrer"),
      ],
    })
  },
})
