import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { RecordCapture, RefreshData } from "#data/commands"
import { GetAccounts, GetCategories, GetPayeeNames, GetRules, GetSchedules, ListTransactions } from "#data/queries"
import type { TxRow } from "#data/types"
import { DUPLICATE_DAYS, type RowChoice } from "#domain/capture"
import { addDays, formatDayRelative, formatDayShort, isDay } from "#domain/dates"
import { formatMoney, parseAmount } from "#domain/money"
import { dto } from "#domain/rpc"
import { count } from "#domain/text"
import { AppContext } from "./app-context.ts"
import { captureRequest, isBlocked, isKept, type ReviewData, type ReviewedRow, ReviewRow, reviewRows, toggledChoice } from "./capture-rows.ts"
import { DateInput } from "./dates.ts"
import { ChevronDown, Split } from "./icons.ts"
import { Confirm, Dialog, Overlay, Sheet } from "./overlays.ts"
import { AccountSelect, CategoryPicker, dataOf, payeeLabel, PayeePicker, PayeeValue } from "./pickers.ts"
import { changeSplit, SplitChange, SplitLines } from "./split-lines.ts"
import { toastThen } from "./toast.ts"
import { categoryLabel, categoryNameOf } from "./transactions.ts"
import { Button, Checkbox, Chip, cx, Field, Icon, Input, SkeletonRows, touchHitArea } from "./ui.ts"

const Message = UiSchema.TaggedEnum({
  ChangedOverlay: { overlay: Overlay },
  PickedAccount: { accountId: Schema.String },
  Toggled: { id: Schema.String },
  Opened: { id: Schema.NullOr(Schema.String) },
  Chose: { id: Schema.String, choice: dto<RowChoice>() },
  PickedPayee: { id: Schema.String, payee: PayeeValue },
  PickedCategory: { id: Schema.String, categoryId: Schema.NullOr(Schema.String) },
  PickedDate: { id: Schema.String, date: Schema.String },
  TypedAmount: { id: Schema.String, amount: Schema.String },
  ChangedSplit: { id: Schema.String, change: SplitChange },
  LoadedMore: {},
  Retried: {},
  Submitted: {},
  Recorded: { added: Schema.Number, cleared: Schema.Number },
  FailedRecording: {},
  AskedClose: {},
  KeptOpen: {},
  Closing: {},
})
type Message = typeof Message.Type

/** The days around those of the rows where an operation may already be recorded. */
const daysAround = (rows: ReadonlyArray<ReviewRow>) => {
  const days = rows
    .map((r) => r.date)
    .filter(isDay)
    .sort()
  const [first, last] = [days[0], days.at(-1)]
  return first && last ? { from: addDays(first, -DUPLICATE_DAYS), to: addDays(last, DUPLICATE_DAYS) } : undefined
}

const edited = (rows: ReadonlyArray<ReviewRow>, id: string, change: Partial<ReviewRow>) => ({
  edited: true,
  rows: rows.map((row) => (row.id === id ? { ...row, ...change } : row)),
})

const recordedLabel = (added: number, cleared: number) =>
  added + cleared === 0
    ? "Opérations déjà enregistrées"
    : [added > 0 ? count(added, "opération ajoutée", "opérations ajoutées") : null, cleared > 0 ? count(cleared, "pointée") : null].filter(Boolean).join(" · ")

const submitLabel = (adding: number, clearing: number) =>
  adding > 0 && clearing > 0
    ? `Ajouter ${adding}, pointer ${clearing}`
    : adding > 0
      ? `Ajouter ${count(adding, "opération")}`
      : clearing > 0
        ? `Pointer ${count(clearing, "opération")}`
        : "Rien à ajouter"

/**
 * The operations read on a capture of a bank app, checked and corrected before any is recorded. Rows
 * the budget already holds are cleared or left out; the rest is recorded in one go.
 */
export const CaptureReview = Html.component({
  name: "CaptureReview",
  props: Schema.Struct({
    rows: Schema.Array(ReviewRow),
    /** Lines of the capture that could not be read. */
    unreadable: Schema.Number,
    accountId: Schema.String,
  }),
  model: Schema.Struct({
    rows: Schema.Array(ReviewRow),
    accountId: Schema.String,
    /** The row being corrected. */
    open: Schema.NullOr(Schema.String),
    overlay: Overlay,
    edited: Schema.Boolean,
    saving: Schema.Boolean,
    closing: Schema.Boolean,
  }),
  message: Message,
  events: UiSchema.TaggedEnum({ Closed: {} }),
  reads: { app: AppContext },
  queries: {
    accounts: { query: GetAccounts, args: () => ({}) },
    payees: { query: GetPayeeNames, args: () => ({}) },
    categories: { query: GetCategories, args: () => ({}) },
    rules: { query: GetRules, args: () => ({}) },
    schedules: { query: GetSchedules, args: () => ({}) },
    // Every page is needed: an operation left out would be added a second time.
    txs: {
      query: ListTransactions,
      args: ($) => daysAround($.model.rows),
      onChange: (result) => (dataOf(result)?.more._tag === "Available" && !result.waiting ? Message.LoadedMore() : undefined),
    },
  },
}).make({
  init: ($) => ({ rows: $.props.rows, accountId: $.props.accountId, open: null, overlay: null, edited: false, saving: false, closing: false }),
  update: {
    ChangedOverlay: ($, { overlay }) => $.evolve({ overlay }),
    // A transfer to the account now chosen no longer makes sense.
    PickedAccount: ($, { accountId }) =>
      $.evolve({
        accountId,
        edited: true,
        rows: $.model.rows.map((row) => (row.payee?.kind === "transfer" && row.payee.accountId === accountId ? { ...row, payee: null } : row)),
      }),
    Toggled: ($, { id }) => {
      const data = reviewDataOf($.queries, $.model, $.reads.app.today)
      return data ? $.evolve(edited($.model.rows, id, { choice: toggledChoice(id, $.model.rows, data) })) : $.model
    },
    Opened: ($, { id }) => $.evolve({ open: id }),
    Chose: ($, { id, choice }) => $.evolve(edited($.model.rows, id, { choice })),
    PickedPayee: ($, { id, payee }) => $.evolve(edited($.model.rows, id, { payee })),
    PickedCategory: ($, { id, categoryId }) => $.evolve(edited($.model.rows, id, { category: { id: categoryId } })),
    PickedDate: ($, { id, date }) => $.evolve(edited($.model.rows, id, { date })),
    TypedAmount: ($, { id, amount }) => $.evolve(edited($.model.rows, id, { amount })),
    ChangedSplit: ($, { id, change }) => {
      const row = $.model.rows.find((r) => r.id === id)
      return row ? $.evolve(edited($.model.rows, id, changeSplit(row, change, parseAmount(row.amount)))) : $.model
    },
    LoadedMore: ($) => $.loadMore("txs"),
    Retried: ($) => $.run(RefreshData.make({ kinds: REFRESHED })),
    Submitted: ($) => {
      const data = reviewDataOf($.queries, $.model, $.reads.app.today)
      if (!data || !isUpToDate($.queries, $.model) || $.model.saving) return $.model
      const reviewed = reviewRows($.model.rows, data)
      if (reviewed.some(isBlocked) || !reviewed.some(isKept)) return $.model
      return $.evolve({ saving: true, overlay: null }).run(
        RecordCapture.make(captureRequest(reviewed, data.accountId)).pipe(
          Command.match({ onSuccess: ({ added, cleared }) => Message.Recorded({ added, cleared }), onFailure: () => Message.FailedRecording() }),
        ),
      )
    },
    Recorded: ($, { added, cleared }) => $.run(toastThen(recordedLabel(added, cleared), Message.Closing())),
    // The answer may be all that was lost: what was recorded then shows as already there.
    FailedRecording: ($) => $.evolve({ saving: false }).run(RefreshData.make({ kinds: REFRESHED })),
    AskedClose: ($) => ($.model.saving ? $.model : $.model.edited ? $.evolve({ closing: true }) : $.emit({ _tag: "Closed" })),
    KeptOpen: ($) => $.evolve({ closing: false }),
    Closing: ($) => $.emit({ _tag: "Closed" }),
  },
  view: (h, m) => {
    const { today, mobile } = h.reads.app
    const data = reviewDataOf(h.queries, m, today)
    const failed = hasFailed(h.queries)
    const ready = data !== null && !failed && isUpToDate(h.queries, m)
    const reviewed = data ? reviewRows(m.rows, data) : []
    const adding = reviewed.filter((r) => r.action.kind === "add").length
    const clearing = reviewed.filter((r) => r.action.kind === "clear").length
    const blocked = reviewed.filter(isBlocked).length
    const left = reviewed.filter((r) => !isKept(r)).length
    const title = `${count(m.rows.length, "opération")} ${m.rows.length > 1 ? "lues" : "lue"}`
    const unreadable = h.props.unreadable
    const status =
      blocked > 0
        ? count(blocked, "ligne à compléter", "lignes à compléter")
        : left > 0
          ? count(left, "ligne décochée", "lignes décochées")
          : data
            ? "Toutes les lignes sont cochées"
            : ""
    const canSubmit = ready && blocked === 0 && adding + clearing > 0
    const loading = m.saving || (!ready && !failed)

    const account = AccountSelect(h, {
      id: "account",
      overlay: m.overlay,
      onOverlay: (overlay) => Message.ChangedOverlay({ overlay }),
      accounts: dataOf(h.queries.accounts) ?? [],
      value: m.accountId,
      onChange: (accountId) => Message.PickedAccount({ accountId }),
    })

    const warning = failed
      ? h.div
          .attr("role", "alert")
          .class("mx-5 mb-3 flex items-center justify-between gap-3 rounded-[8px] bg-warning-soft px-3 py-2 text-warning")
          .children(
            "Impossible de vérifier ce qui est déjà enregistré.",
            Button(h, { size: "sm" })
              .on("click", dataOf(h.queries.txs)?.more._tag === "Failed" ? Message.LoadedMore() : Message.Retried())
              .children("Réessayer"),
          )
      : null
    const skipped =
      unreadable > 0
        ? h.p.class("px-5 pb-3 text-[12px] text-warning").children(`${count(unreadable, "ligne illisible", "lignes illisibles")} : à ajouter à la main`)
        : null

    const list = data
      ? h.div
          .attrs({ role: "list", "aria-label": "Opérations lues" })
          .class("border-t border-line")
          .children(
            reviewed.map((r, i) => {
              const header = i === 0 || reviewed[i - 1]!.date !== r.date
              return h.div
                .key(r.row.id)
                .attr("role", "listitem")
                .children(
                  header
                    ? h.div
                        .class("bg-subtle px-5 py-1.5 text-[12px] text-muted")
                        .children(r.date === null ? "Date à compléter" : formatDayRelative(r.date, today))
                    : null,
                  rowView(h, r, { data, mobile, open: m.open === r.row.id, categoryName: (id) => categoryNameOf(dataOf(h.queries.categories) ?? [], id) }),
                )
            }),
          )
      : failed
        ? null
        : SkeletonRows(h, { rows: m.rows.length, height: 48 })

    const confirm = m.closing
      ? Confirm(h, {
          key: "confirm-close",
          open: true,
          onClose: Message.KeptOpen(),
          onConfirm: Message.Closing(),
          title: "Abandonner la relecture ?",
          description: "Aucune opération n'est encore enregistrée. Tes corrections seront perdues.",
          confirmLabel: "Abandonner",
        })
      : null

    if (mobile)
      return h.div.class("contents").children(
        Sheet(h, {
          open: true,
          onClose: Message.AskedClose(),
          title,
          children: h.div.class("flex h-full flex-col pt-[env(safe-area-inset-top)]").children(
            h.div
              .class("grid shrink-0 grid-cols-[1fr_auto_1fr] items-center px-5 pb-3 pt-3")
              .children(
                h.button
                  .attr("type", "button")
                  .disabled(m.saving)
                  .class("justify-self-start text-muted", touchHitArea)
                  .on("click", Message.AskedClose())
                  .children("Annuler"),
                h.span.class("display text-[17px]").children(title),
              ),
            h.fieldset
              .disabled(m.saving)
              .class("flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto")
              .children(h.div.class("shrink-0 px-5 pb-3").children(account), warning, skipped, list),
            h.div.class("hero flex shrink-0 flex-col gap-2 px-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-2.5").children(
              h.p.attr("aria-live", "polite").class("text-center text-[12px]").children(status),
              Button(h, {
                variant: "inverse",
                size: "lg",
                disabled: !canSubmit,
                loading,
                class: "h-[50px]! w-full bg-ink! text-[16px]! font-semibold! text-cream!",
              })
                .on("click", Message.Submitted())
                .children(submitLabel(adding, clearing)),
            ),
          ),
        }),
        confirm,
      )

    return h.div.class("contents").children(
      Dialog(h, {
        open: true,
        onClose: Message.AskedClose(),
        title,
        description: "Vérifie-les avant de les ajouter. Rien n'est encore enregistré.",
        width: 680,
        body: h.fieldset
          .disabled(m.saving)
          .class("min-w-0")
          .children(
            h.div
              .class("flex items-center justify-between gap-3 px-5 py-3")
              .children(h.span.class("text-muted").children("Dans le compte"), h.div.class("w-[240px]").children(account)),
            warning,
            skipped,
            list,
          ),
        footer: [
          h.span
            .attr("aria-live", "polite")
            .class("text-[12px]", blocked > 0 ? "text-warning" : "text-muted")
            .children(status),
          h.div
            .class("flex gap-2")
            .children(
              Button(h).disabled(m.saving).on("click", Message.AskedClose()).children("Annuler"),
              Button(h, { variant: "primary", disabled: !canSubmit, loading }).on("click", Message.Submitted()).children(submitLabel(adding, clearing)),
            ),
        ],
      }),
      confirm,
    )
  },
})

const REFRESHED = ["transactions", "schedules", "rules"] as const

type Queries = {
  readonly accounts: AsyncResult.AsyncResult<ReviewData["accounts"], unknown>
  readonly payees: AsyncResult.AsyncResult<ReviewData["payees"], unknown>
  readonly categories: AsyncResult.AsyncResult<unknown, unknown>
  readonly rules: AsyncResult.AsyncResult<ReviewData["rules"], unknown>
  readonly schedules: AsyncResult.AsyncResult<ReviewData["schedules"], unknown>
  readonly txs: AsyncResult.AsyncResult<{ readonly items: ReviewData["transactions"]; readonly more: { readonly _tag: string } }, unknown>
}
type Reviewing = { readonly rows: ReadonlyArray<ReviewRow>; readonly accountId: string }

/** Null until everything the rows are compared with has loaded once. */
const reviewDataOf = (queries: Queries, { rows, accountId }: Reviewing, today: string): ReviewData | null => {
  const accounts = dataOf(queries.accounts)
  const payees = dataOf(queries.payees)
  const rules = dataOf(queries.rules)
  const schedules = dataOf(queries.schedules)
  const transactions = daysAround(rows) ? dataOf(queries.txs)?.items : []
  if (!accounts || !payees || !rules || !schedules || !transactions) return null
  return { accountId, today, accounts, payees, rules, schedules, transactions }
}

const lookups = ({ accounts, payees, categories, rules, schedules }: Queries) => [accounts, payees, categories, rules, schedules]

/** False while anything is refetched, such as the operations around a date just corrected. */
const isUpToDate = (queries: Queries, { rows }: Reviewing) =>
  lookups(queries).every((r) => AsyncResult.isSuccess(r) && !r.waiting) &&
  (!daysAround(rows) || (AsyncResult.isSuccess(queries.txs) && !queries.txs.waiting && queries.txs.value.more._tag === "End"))

const hasFailed = (queries: Queries) =>
  [...lookups(queries), queries.txs].some((r) => AsyncResult.isFailure(r) && !r.waiting) || dataOf(queries.txs)?.more._tag === "Failed"

/** "Boulanger, 27 déc., non pointée" */
const described = (tx: TxRow) => `${tx.payeeName ?? "Sans bénéficiaire"}, ${formatDayShort(tx.date)}, ${tx.cleared || tx.reconciled ? "déjà" : "non"} pointée`

/** What is said of a row under it, with what can be done about it. */
const noteOf = ({ row, action, match, splitProblem }: ReviewedRow): { text: string; warning?: boolean; actions?: ReadonlyArray<[string, Message]> } | null => {
  const id = row.id
  const chose = (choice: RowChoice) => Message.Chose({ id, choice })
  switch (action.kind) {
    case "clear":
      return match.transaction ? { text: `Correspond à : ${described(match.transaction)}.`, actions: [["Ajouter quand même", chose("add")]] } : null
    case "skip":
      if (action.reason === "future") return { text: "À ajouter une fois débitée." }
      if (action.reason === "duplicate" && match.transaction) return { text: `Correspond à : ${described(match.transaction)}.` }
      if (action.reason === "scheduled" && match.schedule) return { text: `Sera ajoutée par l'échéance du ${formatDayShort(match.schedule.nextDate)}.` }
      return null
    case "blocked":
      if (action.reason === "date") return { text: "Date à compléter.", warning: true, actions: [["Compléter", Message.Opened({ id })]] }
      if (action.reason === "amount") return { text: "Montant à compléter.", warning: true, actions: [["Compléter", Message.Opened({ id })]] }
      if (action.reason === "targetChanged") return { text: "L'opération à pointer ne correspond plus.", warning: true, actions: [["Revoir", chose("auto")]] }
      return match.otherSide
        ? {
            text: `Déjà saisi sur ${match.otherSide.accountName} le ${formatDayShort(match.otherSide.date)}.`,
            warning: true,
            actions: [
              ["Ajouter sans virement", Message.PickedPayee({ id, payee: { kind: "none" } })],
              ["Ignorer", chose("skip")],
            ],
          }
        : null
    case "add":
      if (splitProblem) return { text: `${splitProblem}.`, warning: true, actions: [["Compléter", Message.Opened({ id })]] }
      if (row.choice === "add") return { text: "Sera ajoutée quand même.", actions: [["Annuler", chose("auto")]] }
      return match.schedule ? { text: `Échéance prévue le ${formatDayShort(match.schedule.nextDate)}.` } : null
  }
}

const rowView = (
  h: Html.H<Message>,
  r: ReviewedRow,
  options: { readonly data: ReviewData; readonly mobile: boolean; readonly open: boolean; readonly categoryName: (id: string | null) => string | null },
) => {
  const { row, action, match } = r
  const { data, mobile, open } = options
  const id = row.id
  const kept = isKept(r)
  const offBudget = data.accounts.find((a) => a.id === data.accountId)?.offBudget ?? false
  // One to clear shows what is recorded: nothing the capture says of it will be kept.
  const recorded = action.kind === "clear" ? match.transaction : null
  const payee = (recorded ? recorded.payeeName : payeeLabel(r.payee)) || "Sans bénéficiaire"
  const missing = !recorded && !r.categoryLocked && !offBudget && r.categoryId === null && row.lines.length === 0
  const category = recorded
    ? categoryLabel(recorded)
    : row.lines.length > 0
      ? "Ventilée"
      : r.categoryLocked
        ? "Virement"
        : (options.categoryName(r.categoryId) ?? (offBudget ? "Hors budget" : "À catégoriser"))
  const chip =
    action.kind === "clear"
      ? Chip(h, "accent").children("à pointer")
      : action.kind === "skip" && action.reason === "duplicate"
        ? Chip(h).children("déjà là")
        : row.captured.pending
          ? Chip(h).children("en attente")
          : null
  const amount = r.amount ?? row.captured.amount
  const summary = [
    h.span
      .class("flex min-w-0 flex-col")
      .children(
        h.span.class("flex min-w-0 items-center gap-2").children(h.span.class("truncate font-medium").children(payee), chip),
        mobile
          ? h.span.class("truncate text-[12px]", missing ? "text-accent-fg" : "text-muted").children(category)
          : h.span.class("truncate text-[12px] text-muted").children(row.captured.label),
      ),
    mobile ? null : h.span.class("truncate", missing ? "text-accent-fg" : "text-fg-2").children(category),
    h.span.class("num whitespace-nowrap text-right", amount > 0 && "text-positive").children(formatMoney(amount, { sign: "always" })),
  ]
  const summaryClass = cx(
    "grid min-w-0 flex-1 items-center gap-3 py-2 text-left max-md:min-h-[56px]",
    mobile ? "grid-cols-[minmax(0,1fr)_auto_12px]" : "grid-cols-[minmax(0,1fr)_160px_96px_12px]",
    !kept && "opacity-60",
  )
  const note = noteOf(r)
  return h.div.class("border-b border-line-subtle").children(
    h.div.class("flex items-center gap-3 px-5", open ? "bg-hover" : "hover:bg-hover").children(
      Checkbox(h, {
        checked: kept,
        label: `${payee}, ${formatMoney(amount)}`,
        disabled: action.kind === "skip" && action.reason === "future",
        onChange: () => Message.Toggled({ id }),
      }),
      recorded && !open
        ? h.div.class(summaryClass).children(summary, h.span)
        : h.button
            .attrs({ type: "button", "aria-expanded": open ? "true" : "false", "aria-label": `Corriger ${payee}, ${formatMoney(amount)}` })
            .class(summaryClass)
            .on("click", Message.Opened({ id: open ? null : id }))
            .children(summary, Icon(h, ChevronDown, { size: 12, class: cx("text-faint transition-transform", open && "rotate-180") })),
    ),
    note
      ? h.div
          .class("flex flex-wrap items-center gap-x-3 gap-y-1 pb-2 pl-12 pr-5 text-[12px]", open && "pt-2", note.warning ? "text-warning" : "text-muted")
          .children(
            h.span.children(note.text),
            note.actions
              ?.filter(([, message]) => !(open && message._tag === "Opened"))
              .map(([label, message]) =>
                h.button
                  .key(label)
                  .attr("type", "button")
                  .class("text-accent-fg underline underline-offset-2", touchHitArea)
                  .on("click", message)
                  .children(label),
              ),
          )
      : null,
    open ? editorView(h, r, data.accountId, offBudget) : null,
  )
}

const editorView = (h: Html.H<Message>, { row, amount, payee, categoryId, categoryLocked }: ReviewedRow, accountId: string, offBudget: boolean) => {
  const id = row.id
  const splitting = row.lines.length > 0
  const onSplit = (change: SplitChange) => Message.ChangedSplit({ id, change })
  return h.div
    .key("editor")
    .class("flex flex-col gap-3 pb-4 pl-12 pr-5 pt-1 max-md:pl-5")
    .children(
      h.div.class("grid grid-cols-2 gap-3").children(
        Field(h, {
          label: "Bénéficiaire",
          group: true,
          children: PayeePicker(h, {
            key: `payee:${id}`,
            props: { value: payee, currentAccountId: accountId },
            onEmit: ({ value }) => Message.PickedPayee({ id, payee: value }),
          }),
        }),
        splitting
          ? null
          : Field(h, {
              label: "Catégorie",
              group: true,
              children: categoryLocked
                ? Input(h).attr("aria-label", "Catégorie").disabled(true).value("Virement")
                : CategoryPicker(h, {
                    key: `category:${id}`,
                    props: { value: categoryId },
                    onEmit: ({ value }) => Message.PickedCategory({ id, categoryId: value }),
                  }),
            }),
        Field(h, {
          label: "Date",
          group: true,
          children: DateInput(h, {
            key: `date:${id}`,
            props: { value: row.date, ariaLabel: "Date" },
            onEmit: { Changed: ({ day }) => Message.PickedDate({ id, date: day }), Entered: () => undefined },
          }),
        }),
        Field(h, {
          label: "Montant",
          children: Input(h, "num")
            .attrs({ inputmode: "decimal", "aria-label": "Montant" })
            .value(row.amount)
            .on("input", ({ value }) => Message.TypedAmount({ id, amount: value })),
        }),
      ),
      splitting
        ? h.div.class("rounded-[10px] border border-line p-3").children(
            SplitLines(h, {
              lines: row.lines,
              total: amount,
              blocked: payee.kind === "transfer" ? "Un virement ne peut pas être ventilé" : null,
              onChange: onSplit,
            }),
          )
        : null,
      h.div.class("flex items-center justify-between gap-3").children(
        h.span.class("min-w-0 truncate text-[12px] text-faint").children(`Lu sur la capture : ${row.captured.label}`),
        !splitting && payee.kind !== "transfer" && !offBudget
          ? Button(h, { size: "sm", variant: "ghost", icon: Split })
              .attr("title", "Répartir sur plusieurs catégories")
              .on("click", onSplit(SplitChange.Started({ categoryId })))
              .children("Ventiler")
          : null,
      ),
    )
}
