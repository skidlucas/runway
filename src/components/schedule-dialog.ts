import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { act, CreateSchedule, DeleteSchedule, UpdateSchedule } from "#data/commands"
import { GetAccounts } from "#data/queries"
import type { ScheduleItem } from "#data/types"
import { amountInput, parseAmount } from "#domain/money"
import { describeRecurrence, type Recurrence } from "#domain/recurrence"
import { dto } from "#domain/rpc"
import { capitalize } from "#domain/text"
import { AppContext } from "./app-context.ts"
import { DateInput } from "./dates.ts"
import { Confirm, Dialog, Overlay, Select } from "./overlays.ts"
import { AccountSelect, CategoryPicker, dataOf, PayeePicker, PayeeValue } from "./pickers.ts"
import { toastThen } from "./toast.ts"
import { payeeInputOf } from "./transactions.ts"
import { Button, Field, Input, Segmented, Switch } from "./ui.ts"

/** What a new schedule starts from, such as the operation it is made from. */
export const ScheduleInitial = Schema.Struct({
  name: Schema.optional(Schema.String),
  payee: Schema.optional(PayeeValue),
  accountId: Schema.optional(Schema.String),
  categoryId: Schema.optional(Schema.NullOr(Schema.String)),
  amount: Schema.optional(Schema.Number),
  startDate: Schema.optional(Schema.String),
  recurrence: Schema.optional(dto<Recurrence>()),
  notes: Schema.optional(Schema.NullOr(Schema.String)),
})
export type ScheduleInitial = typeof ScheduleInitial.Type

const FREQUENCIES: ReadonlyArray<{ value: string; label: string; recurrence: Recurrence }> = [
  { value: "once-1", label: "Une seule fois", recurrence: { unit: "once", interval: 1 } },
  { value: "week-1", label: "Toutes les semaines", recurrence: { unit: "week", interval: 1 } },
  { value: "week-2", label: "Toutes les 2 semaines", recurrence: { unit: "week", interval: 2 } },
  { value: "month-1", label: "Tous les mois", recurrence: { unit: "month", interval: 1 } },
  { value: "month-2", label: "Tous les 2 mois", recurrence: { unit: "month", interval: 2 } },
  { value: "month-3", label: "Tous les trimestres", recurrence: { unit: "month", interval: 3 } },
  { value: "month-6", label: "Tous les 6 mois", recurrence: { unit: "month", interval: 6 } },
  { value: "year-1", label: "Tous les ans", recurrence: { unit: "year", interval: 1 } },
]

const keyOf = (r: Recurrence) => `${r.unit}-${r.interval}`

// A rhythm imported from Actual ("every 5 weeks") stays selectable instead of falling back to monthly.
const frequenciesFor = (own: Recurrence | undefined) =>
  !own || FREQUENCIES.some((f) => f.value === keyOf(own))
    ? FREQUENCIES
    : [...FREQUENCIES, { value: keyOf(own), label: capitalize(describeRecurrence({ unit: own.unit, interval: own.interval })), recurrence: own }]

const baseOf = (schedule: ScheduleItem | null, initial: ScheduleInitial | undefined): ScheduleInitial =>
  schedule
    ? {
        name: schedule.name ?? "",
        payee: schedule.payeeId ? { kind: "id", id: schedule.payeeId, name: schedule.payeeName ?? "" } : { kind: "none" },
        accountId: schedule.accountId,
        categoryId: schedule.categoryId,
        amount: schedule.amount,
        startDate: schedule.nextDate,
        recurrence: schedule.recurrence,
        notes: schedule.notes,
      }
    : (initial ?? {})

const Message = UiSchema.TaggedEnum({
  TypedName: { name: Schema.String },
  PickedKind: { kind: Schema.Literals(["expense", "income"]) },
  TypedAmount: { amount: Schema.String },
  PickedFrequency: { frequency: Schema.String },
  PickedPayee: { payee: PayeeValue },
  PickedAccount: { accountId: Schema.String },
  PickedCategory: { categoryId: Schema.NullOr(Schema.String) },
  PickedStart: { date: Schema.String },
  PickedEnd: { date: Schema.String },
  ToggledAutoPost: { on: Schema.Boolean },
  ToggledSkipWeekend: { on: Schema.Boolean },
  TypedNotes: { notes: Schema.String },
  ChangedOverlay: { overlay: Overlay },
  Submitted: {},
  AskedDelete: { asking: Schema.Boolean },
  ConfirmedDelete: {},
  Done: { message: Schema.String },
  Closing: {},
  Cancelled: {},
})

/** Creates a recurring operation ("échéance"), or edits `schedule`. */
export const ScheduleDialog = Html.component({
  name: "ScheduleDialog",
  props: Schema.Struct({ schedule: Schema.NullOr(dto<ScheduleItem>()), initial: Schema.optional(ScheduleInitial) }),
  model: Schema.Struct({
    name: Schema.String,
    payee: PayeeValue,
    accountId: Schema.String,
    categoryId: Schema.NullOr(Schema.String),
    kind: Schema.Literals(["expense", "income"]),
    amount: Schema.String,
    startDate: Schema.String,
    frequency: Schema.String,
    endDate: Schema.String,
    autoPost: Schema.Boolean,
    skipWeekend: Schema.Boolean,
    notes: Schema.String,
    overlay: Overlay,
    asking: Schema.Boolean,
  }),
  message: Message,
  events: UiSchema.TaggedEnum({ Closed: {} }),
  reads: { app: AppContext },
  queries: { accounts: { query: GetAccounts, args: () => ({}) } },
}).make({
  init: ($) => {
    const { schedule } = $.props
    const base = baseOf(schedule, $.props.initial)
    return {
      name: base.name ?? "",
      payee: base.payee ?? { kind: "none" },
      accountId: base.accountId ?? "",
      categoryId: base.categoryId ?? null,
      kind: (base.amount ?? -1) > 0 ? "income" : "expense",
      amount: base.amount ? amountInput(Math.abs(base.amount)) : "",
      // Empty for today, which only the update and the view can read.
      startDate: base.startDate ?? "",
      frequency: keyOf(base.recurrence ?? { unit: "month", interval: 1 }),
      endDate: schedule?.endDate ?? "",
      autoPost: schedule?.autoPost ?? false,
      skipWeekend: base.recurrence?.skipWeekend ?? false,
      notes: base.notes ?? "",
      overlay: null,
      asking: false,
    }
  },
  update: {
    TypedName: ($, { name }) => $.evolve({ name }),
    PickedKind: ($, { kind }) => $.evolve({ kind }),
    TypedAmount: ($, { amount }) => $.evolve({ amount }),
    PickedFrequency: ($, { frequency }) => $.evolve({ frequency }),
    PickedPayee: ($, { payee }) => $.evolve({ payee }),
    PickedAccount: ($, { accountId }) => $.evolve({ accountId }),
    PickedCategory: ($, { categoryId }) => $.evolve({ categoryId }),
    PickedStart: ($, { date }) => $.evolve({ startDate: date }),
    PickedEnd: ($, { date }) => $.evolve({ endDate: date }),
    ToggledAutoPost: ($, { on }) => $.evolve({ autoPost: on }),
    ToggledSkipWeekend: ($, { on }) => $.evolve({ skipWeekend: on }),
    TypedNotes: ($, { notes }) => $.evolve({ notes }),
    ChangedOverlay: ($, { overlay }) => $.evolve({ overlay }),
    Submitted: ($) => {
      const m = $.model
      const { schedule } = $.props
      const accountId = m.accountId || defaultAccount(dataOf($.queries.accounts) ?? [])
      const cents = parseAmount(m.amount)
      const startDate = m.startDate || $.reads.app.today
      if (cents === null || cents === 0 || accountId === "") return $.model
      const recurrence = recurrenceOf(m.frequency, m.skipWeekend, baseOf(schedule, $.props.initial).recurrence)
      const once = recurrence.unit === "once"
      const input = {
        name: m.name.trim() || null,
        payee: payeeInputOf(m.payee),
        accountId,
        categoryId: m.categoryId,
        amount: m.kind === "expense" ? -Math.abs(cents) : Math.abs(cents),
        recurrence,
        // The form shows the next date; the rhythm keeps its original anchor unless that date is moved
        // (a schedule on the 31st that went through February must stay on the 31st).
        startDate: schedule && startDate === schedule.nextDate ? schedule.startDate : startDate,
        endDate: once ? null : m.endDate || null,
        autoPost: m.autoPost,
        notes: m.notes.trim() || null,
      }
      return schedule
        ? $.run(UpdateSchedule.make({ id: schedule.id, input }).pipe(act(() => Message.Done({ message: "Échéance modifiée" }), { awaitRefresh: false })))
        : $.run(CreateSchedule.make(input).pipe(act(() => Message.Done({ message: "Échéance créée" }), { awaitRefresh: false })))
    },
    AskedDelete: ($, { asking }) => $.evolve({ asking }),
    ConfirmedDelete: ($) => {
      const { schedule } = $.props
      if (!schedule) return $.model
      return $.evolve({ asking: false }).run(
        DeleteSchedule.make({ id: schedule.id }).pipe(act(() => Message.Done({ message: "Échéance supprimée" }), { awaitRefresh: false })),
      )
    },
    Done: ($, { message }) => $.run(toastThen(message, Message.Closing())),
    Closing: ($) => $.emit({ _tag: "Closed" }),
    Cancelled: ($) => $.emit({ _tag: "Closed" }),
  },
  view: (h, m) => {
    const { schedule } = h.props
    const base = baseOf(schedule, h.props.initial)
    const frequencies = frequenciesFor(base.recurrence)
    const accounts = dataOf(h.queries.accounts) ?? []
    const accountId = m.accountId || defaultAccount(accounts)
    const recurrence = recurrenceOf(m.frequency, m.skipWeekend, base.recurrence)
    const once = recurrence.unit === "once"
    const cents = parseAmount(m.amount)
    const valid = cents !== null && cents !== 0 && accountId !== ""
    const onOverlay = (overlay: Overlay) => Message.ChangedOverlay({ overlay })
    const switchRow = (label: string, hint: string, checked: boolean, onChange: (on: boolean) => typeof Message.Type) =>
      h.label
        .class("flex items-center justify-between gap-3 self-end pb-1.5")
        .children(h.span.children(label, h.span.class("block text-[12px] text-faint").children(hint)), Switch(h, { checked, onChange, label }))
    return h.div.class("contents").children(
      Dialog(h, {
        open: true,
        onClose: Message.Cancelled(),
        title: schedule ? "Modifier l'échéance" : "Nouvelle échéance",
        width: 500,
        body: h.div.class("grid grid-cols-2 gap-3 px-5 py-4 max-md:grid-cols-1").children(
          Field(h, {
            label: "Nom",
            class: "col-span-2 max-md:col-span-1",
            children: Input(h)
              .attrs({ placeholder: "Assurance habitation", autofocus: "" })
              .value(m.name)
              .on("input", ({ value }) => Message.TypedName({ name: value })),
          }),
          Segmented(h, {
            key: "kind",
            value: m.kind,
            onChange: (kind) => Message.PickedKind({ kind }),
            options: [
              { value: "expense", label: "Dépense" },
              { value: "income", label: "Revenu" },
            ],
            class: "col-span-2 max-md:col-span-1",
          }),
          Field(h, {
            label: "Montant",
            children: Input(h, "num")
              .attrs({ inputmode: "decimal", "aria-label": "Montant" })
              .value(m.amount)
              .on("input", ({ value }) => Message.TypedAmount({ amount: value })),
          }),
          Field(h, {
            label: "Fréquence",
            group: true,
            children: Select(h, {
              id: "frequency",
              overlay: m.overlay,
              onOverlay,
              value: m.frequency,
              onChange: (frequency) => Message.PickedFrequency({ frequency }),
              options: frequencies.map(({ value, label }) => ({ value, label })),
              ariaLabel: "Fréquence",
            }),
          }),
          Field(h, {
            label: "Bénéficiaire",
            group: true,
            children: PayeePicker(h, {
              key: "payee",
              props: { value: m.payee, ...(accountId ? { currentAccountId: accountId } : {}) },
              onEmit: ({ value }) => Message.PickedPayee({ payee: value }),
            }),
          }),
          Field(h, {
            label: "Compte",
            group: true,
            children: AccountSelect(h, {
              id: "account",
              overlay: m.overlay,
              onOverlay,
              accounts,
              value: accountId,
              onChange: (id) => Message.PickedAccount({ accountId: id }),
            }),
          }),
          Field(h, {
            label: "Catégorie",
            group: true,
            hint: "Sans catégorie budgétée, l'échéance est comptée « hors budget » dans la prévision",
            children: CategoryPicker(h, {
              key: "category",
              props: { value: m.categoryId },
              onEmit: ({ value }) => Message.PickedCategory({ categoryId: value }),
            }),
          }),
          Field(h, {
            label: once ? "Date" : schedule ? "Prochaine date" : "Première date",
            children: DateInput(h, {
              key: "start",
              props: { value: m.startDate || h.reads.app.today },
              onEmit: { Changed: ({ day }) => Message.PickedStart({ date: day }), Entered: () => undefined },
            }),
          }),
          once
            ? null
            : Field(h, {
                label: "Fin (optionnel)",
                children: DateInput(h, {
                  key: "end",
                  props: { value: m.endDate, optional: true },
                  onEmit: { Changed: ({ day }) => Message.PickedEnd({ date: day }), Entered: () => undefined },
                }),
              }),
          switchRow("Saisie automatique", "Crée l'opération le jour J", m.autoPost, (on) => Message.ToggledAutoPost({ on })),
          once
            ? null
            : switchRow("Reporter au lundi si week-end", "Un samedi ou un dimanche passe au lundi", m.skipWeekend, (on) => Message.ToggledSkipWeekend({ on })),
          Field(h, {
            label: "Note",
            class: "col-span-2 max-md:col-span-1",
            children: Input(h)
              .attrs({ placeholder: "Optionnel" })
              .value(m.notes)
              .on("input", ({ value }) => Message.TypedNotes({ notes: value })),
          }),
        ),
        footer: [
          schedule
            ? Button(h, { variant: "danger", loading: h.isRunning(DeleteSchedule) })
                .on("click", Message.AskedDelete({ asking: true }))
                .children("Supprimer")
            : h.span.class("text-[12px] text-faint").children(describeRecurrence(recurrence)),
          h.div.class("flex gap-2").children(
            Button(h).on("click", Message.Cancelled()).children("Annuler"),
            Button(h, { variant: "primary", disabled: !valid, loading: h.isRunning(CreateSchedule) || h.isRunning(UpdateSchedule) })
              .on("click", Message.Submitted())
              .children("Enregistrer"),
          ),
        ],
      }),
      schedule && m.asking
        ? Confirm(h, {
            key: "confirm-delete",
            open: true,
            onClose: Message.AskedDelete({ asking: false }),
            onConfirm: Message.ConfirmedDelete(),
            title: `Supprimer l'échéance « ${schedule.name ?? schedule.payeeName ?? ""} » ?`,
            description: "Les opérations déjà passées restent.",
          })
        : null,
    )
  },
})

const defaultAccount = (accounts: ReadonlyArray<{ readonly id: string; readonly closed: boolean; readonly offBudget: boolean }>) =>
  (accounts.find((a) => !a.closed && !a.offBudget) ?? accounts[0])?.id ?? ""

const recurrenceOf = (frequency: string, skipWeekend: boolean, own: Recurrence | undefined): Recurrence => {
  const rhythm = frequenciesFor(own).find((f) => f.value === frequency)?.recurrence ?? { unit: "month", interval: 1 }
  return { unit: rhythm.unit, interval: rhythm.interval, ...(skipWeekend && rhythm.unit !== "once" ? { skipWeekend: true } : {}) }
}
