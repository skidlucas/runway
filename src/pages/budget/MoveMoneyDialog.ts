import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Dialog } from "#components/overlays"
import { CategoryPicker, dataOf } from "#components/pickers"
import { toastThen } from "#components/toast"
import { Button, cx, Field, Input, Money } from "#components/ui"
import { act, MoveBudget } from "#data/commands"
import { GetBudgetMonth } from "#data/queries"
import { amountInput, parseAmount } from "#domain/money"
import { MoveTarget } from "#domain/rpcs/BudgetRpcs"
import { MoveMode } from "./messages.ts"

const MoveMessage = UiSchema.TaggedEnum({
  Typed: { amount: Schema.String },
  Picked: { other: Schema.NullOr(MoveTarget) },
  Submitted: {},
  Moved: {},
  Closing: {},
  Cancelled: {},
})

/** Moves money between a category and another one, or "À budgéter". */
export const MoveMoneyDialog = Html.component({
  name: "MoveMoneyDialog",
  props: Schema.Struct({ mode: MoveMode, month: Schema.String, categoryId: Schema.String, name: Schema.String, available: Schema.Number }),
  model: Schema.Struct({ other: Schema.NullOr(MoveTarget), amount: Schema.String }),
  message: MoveMessage,
  events: UiSchema.TaggedEnum({ Closed: {} }),
  queries: { budget: { query: GetBudgetMonth, args: ({ props }) => ({ month: props.month }) } },
}).make({
  init: ($) => {
    const { mode, available } = $.props
    return { other: null, amount: mode === "cover" ? (available < 0 ? amountInput(-available) : "") : amountInput(available) }
  },
  update: {
    Typed: ($, { amount }) => $.evolve({ amount }),
    Picked: ($, { other }) => $.evolve({ other }),
    Submitted: ($) => {
      const cents = parseAmount($.model.amount)
      const other = $.model.other
      if (cents === null || cents <= 0 || other === null) return $.model
      const self = { kind: "category", id: $.props.categoryId } as const
      const cover = $.props.mode === "cover"
      return $.run(
        MoveBudget.make({ month: $.props.month, from: cover ? other : self, to: cover ? self : other, amount: cents }).pipe(
          act(() => MoveMessage.Moved(), { awaitRefresh: false }),
        ),
      )
    },
    Moved: ($) => $.run(toastThen("Budget mis à jour", MoveMessage.Closing())),
    Closing: ($) => $.emit({ _tag: "Closed" }),
    Cancelled: ($) => $.emit({ _tag: "Closed" }),
  },
  view: (h, m) => {
    const { mode, name, available, categoryId } = h.props
    const budget = dataOf(h.queries.budget)
    const availableById = Object.fromEntries((budget?.groups ?? []).flatMap((g) => g.categories.map((c) => [c.id, c.available] as const)))
    // Income categories have no budget to take from or add to.
    const income = (budget?.groups ?? []).filter((g) => g.isIncome).flatMap((g) => g.categories.map((c) => c.id))
    const cents = parseAmount(m.amount)
    const fromToBudget = m.other?.kind === "toBudget"
    return Dialog(h, {
      open: true,
      onClose: MoveMessage.Cancelled(),
      title: mode === "transfer" ? `Transférer depuis ${name}` : available < 0 ? `Couvrir ${name}` : `Alimenter ${name}`,
      width: 420,
      body: h.form
        .class("flex flex-col gap-4 px-5 py-4")
        .on("submit", MoveMessage.Submitted())
        .children(
          Field(h, {
            label: "Montant",
            children: Input(h, "num")
              .attrs({ inputmode: "decimal", autofocus: "" })
              .value(m.amount)
              .on("input", ({ value }) => MoveMessage.Typed({ amount: value })),
          }),
          Field(h, {
            label: mode === "cover" ? "Prendre dans" : "Vers",
            group: true,
            children: h.div.class("flex flex-col gap-2").children(
              h.button
                .attr("type", "button")
                .class(
                  cx(
                    "flex h-8 items-center justify-between rounded-[8px] border px-2.5",
                    fromToBudget ? "border-accent-line bg-accent-soft" : "border-line-control",
                  ),
                )
                .on("click", MoveMessage.Picked({ other: { kind: "toBudget" } }))
                .children(
                  h.span(mode === "cover" ? "À budgéter" : "Remettre dans « À budgéter »"),
                  Money(h, budget?.toBudget ?? 0, { class: "text-[12px] text-muted" }),
                ),
              CategoryPicker(h, {
                key: "other",
                props: {
                  value: m.other?.kind === "category" ? m.other.id : null,
                  exclude: [categoryId, ...income],
                  available: availableById,
                  allowNone: false,
                  placeholder: "Une catégorie",
                },
                onEmit: ({ value }) => MoveMessage.Picked({ other: value ? { kind: "category", id: value } : null }),
              }),
            ),
          }),
          h.button.attrs({ type: "submit", hidden: "" }),
        ),
      footer: [
        h.span,
        h.div.class("flex gap-2").children(
          Button(h).on("click", MoveMessage.Cancelled()).children("Annuler"),
          Button(h, { variant: "primary", disabled: m.other === null || cents === null || cents <= 0, loading: h.isRunning(MoveBudget) })
            .on("click", MoveMessage.Submitted())
            .children("Valider"),
        ),
      ],
    })
  },
})
