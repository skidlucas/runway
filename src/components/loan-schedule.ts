import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { act, fire, SetLoanPayments } from "#data/commands"
import { formatMonthLong, monthOf } from "#domain/dates"
import { amountInput, parseAmount } from "#domain/money"
import { dto } from "#domain/rpc"
import { type LoanRow, type LoanTerms, loanSchedule, nextInstallment } from "#domain/wealth"
import { CenterOnMount } from "./dom.ts"
import { InlineEdit } from "./dates.ts"
import { MoreHorizontal, RotateCcw } from "./icons.ts"
import { Dialog, Menu, Overlay } from "./overlays.ts"
import { Button, Chip, Field, IconButton, Input, Money } from "./ui.ts"

const Payment = Schema.NullOr(Schema.Union([Schema.Number, Schema.Literal("interest_only")]))

const Message = UiSchema.TaggedEnum({
  ChangedOverlay: { overlay: Overlay },
  Changed: { installment: Schema.Number, payment: Payment },
  OpenedStep: { installment: Schema.Number },
  ClosedStep: {},
  TypedStep: { text: Schema.String },
  SubmittedStep: {},
  Closed: {},
})
type Message = typeof Message.Type
type H = Html.H<Message>

// Schedules are computed from the terms they are given, which only change when the loan does.
const schedules = new WeakMap<LoanTerms, ReadonlyArray<LoanRow>>()
const scheduleOf = (terms: LoanTerms) => {
  let rows = schedules.get(terms)
  if (!rows) {
    rows = loanSchedule(terms)
    schedules.set(terms, rows)
  }
  return rows
}

/** The amortization schedule of a loan, for the whole contract, with every installment editable. */
export const LoanScheduleDialog = Html.component({
  name: "LoanScheduleDialog",
  props: Schema.Struct({ assetId: Schema.String, terms: dto<LoanTerms>(), today: Schema.String }),
  model: Schema.Struct({ overlay: Overlay, step: Schema.NullOr(Schema.Number), stepText: Schema.String }),
  message: Message,
  events: UiSchema.TaggedEnum({ Closed: {} }),
}).make({
  init: () => ({ overlay: null, step: null, stepText: "" }),
  update: {
    ChangedOverlay: ($, { overlay }) => $.evolve({ overlay }),
    Changed: ($, { installment, payment }) =>
      $.evolve({ overlay: null }).run(fire(SetLoanPayments.make({ id: $.props.assetId, changes: [{ installment, payment }] }))),
    OpenedStep: ($, { installment }) => {
      const row = scheduleOf($.props.terms).find((r) => r.installment === installment)
      return $.evolve({ overlay: null, step: installment, stepText: row ? amountInput(row.payment) : "" })
    },
    ClosedStep: ($) => $.evolve({ step: null }),
    TypedStep: ($, { text }) => $.evolve({ stepText: text }),
    SubmittedStep: ($) => {
      const payment = parseAmount($.model.stepText)
      const installment = $.model.step
      if (installment === null || payment === null || payment <= 0) return $.model
      return $.run(
        SetLoanPayments.make({ id: $.props.assetId, changes: [{ installment, payment, onward: true }] }).pipe(act(() => Message.ClosedStep())),
      )
    },
    Closed: ($) => $.emit({ _tag: "Closed" }),
  },
  view: (h, m) => {
    const { terms, today } = h.props
    const schedule = scheduleOf(terms)
    const next = nextInstallment(terms, schedule, today)
    const insurance = (terms.insurance ?? 0) > 0 ? (terms.insurance ?? 0) : null
    const columns =
      insurance !== null
        ? "grid-cols-[140px_minmax(250px,1fr)_110px_110px_100px_120px_130px_28px] max-md:grid-cols-[96px_minmax(0,1fr)_110px_28px]"
        : "grid-cols-[140px_minmax(250px,1fr)_120px_120px_140px_28px] max-md:grid-cols-[96px_minmax(0,1fr)_110px_28px]"
    const header = (label: string, className?: string) => h.span.attr("role", "columnheader").class(className).children(label)
    const stepRow = m.step === null ? undefined : schedule.find((r) => r.installment === m.step)
    const stepPayment = parseAmount(m.stepText)
    const stepValid = stepPayment !== null && stepPayment > 0
    return h.div.class("contents").children(
      Dialog(h, {
        open: true,
        onClose: Message.Closed(),
        title: "Tableau d'amortissement",
        description:
          "Montants du contrat entier. Une mensualité modifiée ne vaut que pour son échéance, une nouvelle mensualité vaut aussi pour les suivantes. Un report repousse la fin du prêt, un remboursement anticipé la rapproche.",
        width: 1120,
        body: h.div
          .attrs({ role: "table", "aria-label": "Échéances du prêt" })
          .class("text-[13px]")
          .children(
            h.div
              .attr("role", "row")
              .class("sticky top-0 z-10 grid items-center gap-3 border-b border-line bg-elevated px-5 py-2 text-faint", columns)
              .children(
                header("Échéance"),
                header("Mensualité", "text-right"),
                header("Intérêts", "text-right max-md:hidden"),
                header("Capital", "text-right max-md:hidden"),
                insurance !== null ? header("Assurance", "text-right max-md:hidden") : null,
                insurance !== null ? header("Total", "text-right max-md:hidden") : null,
                header("Restant dû", "text-right"),
                h.span,
              ),
            schedule.map((row) =>
              scheduleRow(h, { row, columns, insurance, overlay: m.overlay, paid: row.date <= today, current: row.installment === next?.installment }),
            ),
          ),
      }),
      stepRow
        ? Dialog(h, {
            key: "step",
            open: true,
            onClose: Message.ClosedStep(),
            title: `Nouvelle mensualité à partir de ${formatMonthLong(monthOf(stepRow.date)).toLowerCase()}`,
            description: "Capital et intérêts, hors assurance. Elle s'applique à cette échéance et aux suivantes, jusqu'à la prochaine nouvelle mensualité.",
            width: 420,
            body: h.form
              .class("px-5 py-4")
              .on("submit", Message.SubmittedStep())
              .children(
                Field(h, {
                  label: "Mensualité",
                  children: Input(h, "num")
                    .attrs({ inputmode: "decimal", autofocus: "" })
                    .value(m.stepText)
                    .on("input", ({ value }) => Message.TypedStep({ text: value })),
                }),
              ),
            footer: [
              h.span,
              Button(h, { variant: "primary", disabled: !stepValid, loading: h.isRunning(SetLoanPayments) })
                .on("click", Message.SubmittedStep())
                .children("Appliquer"),
            ],
          })
        : null,
    )
  },
})

const scheduleRow = (
  h: H,
  options: {
    readonly row: LoanRow
    readonly columns: string
    readonly insurance: number | null
    readonly overlay: Overlay
    readonly paid: boolean
    readonly current: boolean
  },
) => {
  const { row, insurance } = options
  const month = formatMonthLong(monthOf(row.date))
  const change = (payment: typeof Payment.Type) => Message.Changed({ installment: row.installment, payment })
  const element = h.div
    .key(String(row.installment))
    .attrs({ role: "row", "data-testid": "loan-row" })
    .class("grid h-10 items-center gap-3 border-b border-line-subtle px-5", options.columns, options.paid && "text-muted", options.current && "bg-accent-soft")
  return (options.current ? element.onMount(CenterOnMount({})) : element).children(
    h.span.attr("role", "cell").class("truncate").children(month),
    h.span
      .attr("role", "cell")
      .class("flex min-w-0 items-center justify-end gap-1.5 overflow-hidden")
      .children(
        row.override === "interest_only" ? Chip(h, "neutral", "min-w-0 truncate").children("Intérêts seuls") : null,
        row.override === "amount" ? Chip(h, "neutral", "min-w-0 truncate").children("Modifiée") : null,
        row.override === "step" ? Chip(h, "neutral", "min-w-0 truncate").children("Nouvelle mensualité") : null,
        InlineEdit(h, {
          key: `payment-${row.installment}`,
          props: {
            value: amountInput(row.payment),
            label: `Mensualité de ${month}`,
            inputMode: "decimal",
            class: "num shrink-0 text-right hover:text-fg",
            inputClass: "num w-28 text-right text-[13px]",
          },
          onEmit: ({ text }) => {
            const payment = parseAmount(text)
            return payment !== null && payment >= 0 && payment !== row.payment ? change(payment) : undefined
          },
          slots: { content: Money(h, row.payment) },
        }),
      ),
    Money(h, row.interest, { key: "interest", class: "text-right max-md:hidden" }),
    Money(h, row.capital, { key: "capital", class: "text-right max-md:hidden" }),
    insurance !== null ? Money(h, insurance, { key: "insurance", class: "text-right max-md:hidden" }) : null,
    insurance !== null ? Money(h, row.payment + insurance, { key: "total", class: "text-right max-md:hidden" }) : null,
    Money(h, row.remaining, { key: "remaining", class: "text-right" }),
    Menu(h, {
      id: `row-${row.installment}`,
      overlay: options.overlay,
      onOverlay: (overlay) => Message.ChangedOverlay({ overlay }),
      trigger: IconButton(h, { label: `Actions de l'échéance de ${month}`, icon: MoreHorizontal, size: "sm", iconSize: 14 }),
      items: [
        { label: "Intérêts seuls", disabled: row.override === "interest_only", msg: change("interest_only") },
        { label: "Nouvelle mensualité à partir d'ici…", msg: Message.OpenedStep({ installment: row.installment }) },
        { label: "Rétablir le calcul", icon: RotateCcw, disabled: row.override === null, msg: change(null) },
      ],
    }),
  )
}

