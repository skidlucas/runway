import { Effect, Schema } from "effect"
import { Command, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { CreateTransaction, ReadReceipt, RefreshData } from "#data/commands"
import { GetAccounts, GetAiStatus, GetBudgetMonth, GetCategories, GetPayeeNames } from "#data/queries"
import type { AccountItem, TxRow } from "#data/types"
import { formatDayRelative, monthOf } from "#domain/dates"
import { ReceiptFile } from "#domain/inputs"
import { amountInput, formatMoney, parseAmount } from "#domain/money"
import { matchPayee } from "#domain/payee-match"
import { dto } from "#domain/rpc"
import { prepareReceiptFile, RECEIPT_ACCEPT } from "#lib/receipt-file"
import type { CapturedList, ReceiptDraft } from "#server/services/receipts"
import { AppContext } from "./app-context.ts"
import { EntryDefaults } from "./app-ui.ts"
import { CaptureReview } from "./capture-review.ts"
import { ReviewRow, reviewRow } from "./capture-rows.ts"
import { DateInput } from "./dates.ts"
import { Camera, Delete, Split } from "./icons.ts"
import { Dialog, Overlay, Sheet } from "./overlays.ts"
import { AccountSelect, CategoryPicker, dataOf, PayeePicker, PayeeValue } from "./pickers.ts"
import { changeSplit, SplitChange, SplitFields, splitInputs, SplitLines, splitState } from "./split-lines.ts"
import { toast, toastThen } from "./toast.ts"
import { categoryNameOf, payeeInputOf, recordedMessage } from "./transactions.ts"
import { Button, DropZone, Field, Icon, Input, Segmented, Spinner, Switch, touchHitArea } from "./ui.ts"

const Kind = Schema.Literals(["expense", "income"])

/** The operations of a bank app read on a capture, reviewed in place of the form. */
const Capture = Schema.Struct({ rows: Schema.Array(ReviewRow), unreadable: Schema.Number })

const Message = UiSchema.TaggedEnum({
  PickedKind: { kind: Kind },
  TypedAmount: { amount: Schema.String },
  PressedKey: { key: Schema.String },
  TabbedTo: { picker: Schema.Literals(["payee", "category"]) },
  PickedPayee: { payee: PayeeValue },
  PickedCategory: { categoryId: Schema.NullOr(Schema.String) },
  PickedAccount: { accountId: Schema.String },
  PickedDate: { date: Schema.String },
  TypedNotes: { notes: Schema.String },
  ToggledCleared: { cleared: Schema.Boolean },
  ChangedSplit: { change: SplitChange },
  ChangedOverlay: { overlay: Overlay },
  DraggedOver: { over: Schema.Boolean },
  GotFile: { file: Schema.instanceOf(File) },
  Prepared: { file: ReceiptFile, narrow: Schema.Boolean },
  FailedReading: { message: Schema.NullOr(Schema.String) },
  FailedSaving: {},
  Read: { reading: dto<ReceiptDraft>() },
  ReadList: { list: dto<CapturedList>() },
  Captured: { captured: Capture },
  Submitted: {},
  Created: { message: Schema.String },
  Closing: {},
  Cancelled: {},
})
type Message = typeof Message.Type

/** Shrinks an image or reads a PDF in the browser, before the server reads what it shows. */
const PrepareReceipt = Command.make("PrepareReceipt", { args: { file: Schema.instanceOf(File) }, mode: "switch" }, ({ file }) =>
  Effect.tryPromise(() => prepareReceiptFile(file)).pipe(
    Effect.match({
      onSuccess: (prepared) => Message.Prepared(prepared),
      onFailure: ({ cause }) => Message.FailedReading({ message: cause instanceof Error ? cause.message : "Fichier illisible" }),
    }),
  ),
)

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ",", "0", "⌫"] as const

/** The amount typed on the phone keypad: one comma, two decimals at most. */
const pressKey = (amount: string, key: string) => {
  if (key === "⌫") return amount.slice(0, -1)
  if (key === ",") return amount.includes(",") ? amount : (amount || "0") + ","
  const decimals = amount.split(",")[1]
  if (decimals !== undefined && decimals.length >= 2) return amount
  return amount === "0" ? key : amount + key
}

/** "12345,6" as "12 345,6": the amount being typed keeps its unfinished decimals. */
const grouped = (amount: string) => amount.replace(/^\d+/, (whole) => whole.replace(/\B(?=(\d{3})+$)/g, "\u202f"))

const defaultAccount = (accounts: ReadonlyArray<{ readonly id: string; readonly closed: boolean; readonly offBudget: boolean }>) =>
  (accounts.find((a) => !a.closed && !a.offBudget) ?? accounts[0])?.id ?? ""

type PayeeName = { readonly id: string; readonly name: string; readonly transferAccountId: string | null; readonly lastCategoryId: string | null }

/** A known payee brings the category last used with it, unless one was chosen; a transfer has none. */
const withPayee = <T extends { readonly categoryId: string | null; readonly categoryTouched: boolean }>(
  model: T,
  payee: PayeeValue,
  payees: ReadonlyArray<PayeeName>,
): Partial<{ payee: PayeeValue; categoryId: string | null }> => {
  if (payee.kind === "transfer") return { payee, categoryId: null }
  const known = !model.categoryTouched && payee.kind === "id" ? payees.find((p) => p.id === payee.id)?.lastCategoryId : undefined
  return known ? { payee, categoryId: known } : { payee }
}

/** The register row of an operation being saved. The server drops the category of a transfer that stays inside or outside the budget. */
const newRow = (
  tx: Pick<TxRow, "id" | "date" | "amount" | "categoryId" | "categoryName" | "notes" | "cleared">,
  account: AccountItem,
  payee: PayeeValue,
  accounts: ReadonlyArray<AccountItem>,
): TxRow => {
  const other = payee.kind === "transfer" ? accounts.find((a) => a.id === payee.accountId) : undefined
  return {
    ...tx,
    ...(other?.offBudget === account.offBudget ? { categoryId: null, categoryName: null } : {}),
    accountId: account.id,
    accountName: account.name,
    offBudget: account.offBudget,
    payeeId: payee.kind === "id" ? payee.id : null,
    payeeName: payee.kind === "none" ? null : payee.name,
    transferAccountId: payee.kind === "transfer" ? payee.accountId : null,
    reconciled: false,
    transferId: null,
    isParent: false,
    parentId: null,
    importedPayee: null,
    scheduleId: null,
    balance: null,
  }
}

/**
 * The form that adds an operation, from the + button, the N shortcut or a page. `Sent` asks to close it
 * without waiting for the server. It must then stay mounted with `open: false` until `Closed`: it still
 * runs the save, and `Failed` asks to show it again with what was typed.
 */
export const TransactionEntry = Html.component({
  name: "TransactionEntry",
  props: Schema.Struct({ ...EntryDefaults.fields, open: Schema.Boolean }),
  model: Schema.Struct({
    kind: Kind,
    /** As typed, such as "42,18". */
    amount: Schema.String,
    payee: PayeeValue,
    categoryId: Schema.NullOr(Schema.String),
    /** Once a category is chosen, picking a payee no longer replaces it. */
    categoryTouched: Schema.Boolean,
    /** Empty for the first open budget account, known once the accounts load. */
    accountId: Schema.String,
    /** Null for today, which only the update and the view can read. */
    date: Schema.NullOr(Schema.String),
    notes: Schema.String,
    cleared: Schema.Boolean,
    /** Typed without a sign, like the amount: the kind gives it to all of them. */
    ...SplitFields,
    overlay: Overlay,
    over: Schema.Boolean,
    /** From a dropped file until the form is filled from it, or the reading fails. */
    reading: Schema.Boolean,
    captured: Schema.NullOr(Capture),
    saving: Schema.Boolean,
    /** Tab opens the next picker: each count mounts a fresh picker that starts open. */
    payeeOpens: Schema.Number,
    categoryOpens: Schema.Number,
  }),
  message: Message,
  events: UiSchema.TaggedEnum({ Sent: {}, Failed: {}, Closed: {} }),
  reads: { app: AppContext },
  queries: {
    accounts: { query: GetAccounts, args: () => ({}) },
    payees: { query: GetPayeeNames, args: () => ({}) },
    categories: { query: GetCategories, args: () => ({}) },
    budget: { query: GetBudgetMonth, args: ($) => ({ month: monthOf($.model.date ?? $.reads.app.today) }) },
    ai: { query: GetAiStatus, args: () => ({}) },
  },
}).make({
  init: ($) => ({
    kind: "expense",
    amount: "",
    payee: { kind: "none" },
    categoryId: $.props.categoryId ?? null,
    categoryTouched: $.props.categoryId !== undefined,
    accountId: $.props.accountId ?? "",
    date: null,
    notes: "",
    cleared: false,
    lines: [],
    nextKey: 0,
    overlay: null,
    over: false,
    reading: false,
    captured: null,
    saving: false,
    payeeOpens: 0,
    categoryOpens: 0,
  }),
  update: {
    PickedKind: ($, { kind }) => $.evolve({ kind }),
    TypedAmount: ($, { amount }) => $.evolve({ amount }),
    PressedKey: ($, { key }) => $.evolve({ amount: pressKey($.model.amount, key) }),
    TabbedTo: ($, { picker }) => $.evolve(picker === "payee" ? { payeeOpens: $.model.payeeOpens + 1 } : { categoryOpens: $.model.categoryOpens + 1 }),
    PickedPayee: ($, { payee }) => $.evolve(withPayee($.model, payee, dataOf($.queries.payees) ?? [])),
    PickedCategory: ($, { categoryId }) => $.evolve({ categoryId, categoryTouched: true }),
    PickedAccount: ($, { accountId }) => $.evolve({ accountId }),
    PickedDate: ($, { date }) => $.evolve({ date }),
    TypedNotes: ($, { notes }) => $.evolve({ notes }),
    ToggledCleared: ($, { cleared }) => $.evolve({ cleared }),
    ChangedSplit: ($, { change }) => $.evolve(changeSplit($.model, change, totalOf($.model.amount))),
    ChangedOverlay: ($, { overlay }) => $.evolve({ overlay }),
    DraggedOver: ($, { over }) => $.evolve({ over }),
    GotFile: ($, { file }) => {
      const available = dataOf($.queries.ai)?.analysis === true
      if (!available || $.model.reading) return $.evolve({ over: false })
      return $.evolve({ over: false, reading: true }).run(PrepareReceipt.make({ file }))
    },
    // The server already reports its own failures.
    Prepared: ($, { file, narrow }) =>
      $.run(
        ReadReceipt.make({ file, today: $.reads.app.today, lists: true }).pipe(
          Command.match({
            onSuccess: (reading) =>
              reading.kind !== "operations"
                ? Message.Read({ reading })
                : narrow
                  ? Message.FailedReading({ message: "Capture trop longue pour être bien lue : découpe-la en plusieurs" })
                  : Message.ReadList({ list: reading }),
            onFailure: () => Message.FailedReading({ message: null }),
          }),
        ),
      ),
    FailedReading: ($, { message }) => {
      const next = $.evolve({ reading: false })
      return message === null ? next : next.run(toast(message, "error"))
    },
    // The rows are compared with what is recorded now, on another device included.
    ReadList: ($, { list }) => {
      const captured = { rows: list.rows.map((row) => reviewRow(row, crypto.randomUUID())), unreadable: list.unreadable }
      return $.run(RefreshData.make({ kinds: ["transactions", "schedules", "rules"] }).pipe(Command.as(Message.Captured({ captured }))))
    },
    Captured: ($, { captured }) => $.evolve({ reading: false, captured }),
    // Fields the document did not show keep what the form already holds.
    Read: ($, { reading }) => {
      const payees = dataOf($.queries.payees) ?? []
      const known = reading.payee === null ? null : matchPayee(reading.payee, payees)
      const payee: PayeeValue | null =
        reading.payee === null ? null : known ? { kind: "id", id: known.id, name: known.name } : { kind: "name", name: reading.payee }
      const next = $.evolve({
        reading: false,
        kind: reading.kind,
        amount: reading.amount === null ? $.model.amount : amountInput(reading.amount),
        date: reading.date ?? $.model.date,
        notes: reading.notes ?? $.model.notes,
        ...(payee ? withPayee($.model, payee, payees) : {}),
      })
      return reading.foreign && reading.foreign.rate === null
        ? next.run(toast(`Taux ${reading.foreign.currency} → EUR indisponible : saisis le montant en euros`, "error"))
        : next
    },
    Submitted: ($) => {
      const m = $.model
      const accounts = dataOf($.queries.accounts) ?? []
      const accountId = m.accountId || defaultAccount(accounts)
      const signed = signedOf(m.kind, m.amount)
      const date = m.date ?? $.reads.app.today
      if (signed === null || signed === 0 || accountId === "" || date === "" || m.saving) return $.model
      const { splitting, valid } = splitState(m.lines, totalOf(m.amount))
      if (!valid || (splitting && splitBlock(m.payee, date > $.reads.app.today) !== null)) return $.model
      const id = crypto.randomUUID()
      const entered = { id, date, amount: signed, categoryId: splitting ? null : m.categoryId, notes: m.notes.trim() || null, cleared: m.cleared }
      const account = accounts.find((a) => a.id === accountId)
      // Dated in the future it becomes a schedule, and a split operation comes with its lines: no register
      // shows them at once, so the form waits for the server.
      const show =
        account && !splitting && date <= $.reads.app.today
          ? newRow({ ...entered, categoryName: categoryNameOf(dataOf($.queries.categories) ?? [], m.categoryId) }, account, m.payee, accounts)
          : undefined
      const saving = $.evolve({ saving: true }).run(
        CreateTransaction.make({
          ...entered,
          accountId,
          payee: payeeInputOf(m.payee),
          ...(splitting ? { splits: splitInputs(m.lines, m.kind === "expense" ? -1 : 1) } : {}),
          ...(show ? { show } : {}),
        }).pipe(
          Command.match({
            onSuccess: (recorded) => Message.Created({ message: recordedMessage(recorded, "Opération ajoutée") }),
            onFailure: () => Message.FailedSaving(),
          }),
        ),
      )
      return show ? saving.emit({ _tag: "Sent" }) : saving
    },
    // The counts go back to zero: shown again, the form would otherwise open its last picker by itself.
    FailedSaving: ($) => $.evolve({ saving: false, payeeOpens: 0, categoryOpens: 0 }).emit({ _tag: "Failed" }),
    Created: ($, { message }) => $.run(toastThen(message, Message.Closing())),
    Closing: ($) => $.emit({ _tag: "Closed" }),
    Cancelled: ($) => $.emit({ _tag: "Closed" }),
  },
  view: (h, m) => {
    if (!h.props.open) return h.div.class("hidden")
    const { today, mobile } = h.reads.app
    const accounts = dataOf(h.queries.accounts) ?? []
    const accountId = m.accountId || defaultAccount(accounts)
    if (m.captured) return CaptureReview(h, { key: "capture", props: { ...m.captured, accountId }, onEmit: () => Message.Cancelled() })
    const date = m.date ?? today
    const signed = signedOf(m.kind, m.amount)
    const available: Record<string, number> = {}
    for (const g of dataOf(h.queries.budget)?.groups ?? []) for (const c of g.categories) available[c.id] = c.available
    // Dated after today, the entry is saved as a one-off schedule.
    const future = date > today
    const total = totalOf(m.amount)
    const { splitting, valid } = splitState(m.lines, total)
    const remaining = !splitting && m.categoryId !== null && m.categoryId in available ? (available[m.categoryId] ?? 0) + (signed ?? 0) : null
    const blocked = splitBlock(m.payee, future)
    const canSplit = !splitting && blocked === null && !(accounts.find((a) => a.id === accountId)?.offBudget ?? false)
    const canSubmit = signed !== null && signed !== 0 && accountId !== "" && date !== "" && valid && !(splitting && blocked !== null)
    const pending = m.saving
    const reading = m.reading
    const readable = dataOf(h.queries.ai)?.analysis === true
    const onOverlay = (overlay: Overlay) => Message.ChangedOverlay({ overlay })
    const kindPicker = (cls: string) =>
      Segmented(h, {
        key: "kind",
        value: m.kind,
        onChange: (kind) => Message.PickedKind({ kind }),
        options: [
          { value: "expense", label: "Dépense" },
          { value: "income", label: "Revenu" },
        ],
        class: cls,
      })
    const payeePicker = (inline: boolean) =>
      PayeePicker(h, {
        key: inline ? "payee" : `payee:${m.payeeOpens}`,
        props: {
          value: m.payee,
          ...(inline ? {} : { triggerId: "entry-payee", autoOpen: m.payeeOpens > 0 }),
          ...(accountId ? { currentAccountId: accountId } : {}),
          ...(inline
            ? {
                variant: "inline",
                class: "min-w-0 flex-1",
                triggerClass: "justify-end text-right font-medium after:absolute after:inset-0",
                placeholder: "Choisir",
              }
            : {}),
        },
        onEmit: ({ value }) => Message.PickedPayee({ payee: value }),
      })
    const categoryPicker = (inline: boolean) =>
      CategoryPicker(h, {
        key: inline ? "category" : `category:${m.categoryOpens}`,
        props: {
          value: m.categoryId,
          ...(inline ? {} : { triggerId: "entry-category", autoOpen: m.categoryOpens > 0 }),
          available,
          ...(inline
            ? { variant: "inline", class: "min-w-0", triggerClass: "justify-end text-right font-medium after:absolute after:inset-0", placeholder: "Choisir" }
            : {}),
        },
        onEmit: ({ value }) => Message.PickedCategory({ categoryId: value }),
      })
    const splitButton = (cls?: string) =>
      Button(h, { size: "sm", variant: "ghost", icon: Split, class: cls })
        .attr("title", "Répartir sur plusieurs catégories")
        .on("click", Message.ChangedSplit({ change: SplitChange.Started({ categoryId: m.categoryId }) }))
        .children("Ventiler")
    const splitLines = () => SplitLines(h, { lines: m.lines, total, blocked, available, onChange: (change) => Message.ChangedSplit({ change }) })
    const remainingTone = remaining !== null && remaining < 0 ? "text-negative" : "text-positive"

    if (mobile) {
      const chips = readable
      const rowBase = "relative flex min-h-[44px] items-center justify-between gap-3 px-3.5"
      const row = `${rowBase} border-b border-line`
      // The whole row opens the picker, not its value alone.
      const wholeRow = "after:absolute after:inset-0"
      return Sheet(h, {
        open: true,
        onClose: Message.Cancelled(),
        title: "Nouvelle opération",
        children: h.div.class("flex h-full flex-col pt-[env(safe-area-inset-top)]").children(
          h.div.class("grid shrink-0 grid-cols-[1fr_auto_1fr] items-center px-5 pb-3 pt-3").children(
            h.button.attr("type", "button").class("justify-self-start text-muted", touchHitArea).on("click", Message.Cancelled()).children("Annuler"),
            h.span.class("display text-[17px]").children(future ? "Nouvelle échéance" : "Nouvelle opération"),
            // On a taller screen, the button under the keypad takes its place.
            Button(h, { variant: "primary", disabled: !canSubmit, loading: pending, class: "justify-self-end tall:hidden" })
              .on("click", Message.Submitted())
              .children(pending ? null : "OK"),
          ),
          // The keypad always stays on screen: what does not fit above it scrolls.
          // Its padding leaves room above for the touch area of the first control, which it would cut.
          h.div.class("-mt-2 flex min-h-0 flex-1 flex-col overflow-y-auto pb-3 pt-2").children(
            kindPicker("mx-5 shrink-0"),
            chips
              ? h.div.class("mx-5 mt-2 flex shrink-0 justify-center gap-2").children(
                  readable
                    ? // A label opens its file input itself, which a phone allows from a tap.
                      h.label
                        .class(
                          "flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-[6px] border border-line-control bg-subtle px-2.5 text-[13px]",
                          reading && "pointer-events-none opacity-60",
                        )
                        .children(
                          reading ? Spinner(h) : Icon(h, Camera, { size: 14, class: "text-muted" }),
                          reading ? "Lecture du document…" : "Depuis une photo",
                          h.input
                            .attrs({ type: "file", accept: RECEIPT_ACCEPT })
                            .class("hidden")
                            .on("change", ({ files }) => (files[0] ? Message.GotFile({ file: files[0] }) : undefined)),
                        )
                    : null,
                )
              : null,
            h.div
              .attr("aria-live", "polite")
              .class(
                "flex shrink-0 items-end justify-center px-5 pb-3 pt-2 text-[46px] leading-[1.1] tall:pb-4 tall:text-[54px]",
                chips ? "tall:pt-3" : "tall:pt-8",
              )
              .children(
                h.span
                  .class("display whitespace-nowrap")
                  .children(
                    grouped(m.amount) || "0",
                    h.span.attr("aria-hidden", "true").class("ml-1 inline-block h-[0.75em] w-[2.5px] rounded-full bg-accent-fg align-baseline"),
                    h.span.class("text-[0.58em] text-muted").children(" €"),
                  ),
              ),
            h.div.class("mx-5 flex shrink-0 flex-col rounded-[10px] border border-line").children(
              h.div.class(row).children(h.span.class("text-muted").children("Bénéficiaire"), payeePicker(true)),
              splitting
                ? null
                : h.div
                    .class(row)
                    .children(
                      h.span.class("text-muted").children("Catégorie"),
                      h.span
                        .class("flex min-w-0 flex-1 items-center justify-end gap-2")
                        .children(
                          categoryPicker(true),
                          remaining !== null ? h.span.class("num shrink-0 text-[12px]", remainingTone).children(`${formatMoney(remaining)} dispo`) : null,
                        ),
                    ),
              h.div.class(row).children(
                h.span.class("text-muted").children("Compte"),
                AccountSelect(h, {
                  id: "account",
                  overlay: m.overlay,
                  onOverlay,
                  accounts,
                  value: accountId,
                  onChange: (id) => Message.PickedAccount({ accountId: id }),
                  class: `h-auto flex-1 border-0 px-0 font-medium hover:bg-transparent [&>span:first-child]:text-right ${wholeRow}`,
                }),
              ),
              h.label.class(row).children(
                h.span.class("text-muted").children("Date"),
                h.span.class("font-medium").children(
                  date ? formatDayRelative(date, today) : "—",
                  h.input
                    .attrs({ type: "date", "aria-label": "Date" })
                    .class("absolute inset-0 opacity-0")
                    .value(date)
                    .on("change", ({ value }) => Message.PickedDate({ date: value })),
                ),
              ),
              h.label.class(rowBase, !future && "border-b border-line").children(
                h.span.class("shrink-0 text-muted").children("Note"),
                Input(h, "h-auto min-w-0 flex-1 border-0 px-0 text-right font-medium max-md:h-auto!")
                  .attr("placeholder", "Optionnel")
                  .value(m.notes)
                  .on("input", ({ value }) => Message.TypedNotes({ notes: value })),
              ),
              future
                ? null
                : h.div
                    .class(rowBase)
                    .children(
                      h.span.class("text-muted").children("Pointée"),
                      Switch(h, { checked: m.cleared, onChange: (cleared) => Message.ToggledCleared({ cleared }), label: "Pointée" }),
                    ),
            ),
            future ? h.p.class("mx-5 mt-2 shrink-0 text-[12px] text-muted").children("Datée dans le futur : sera créée comme échéance.") : null,
            splitting ? h.div.class("mx-5 mt-3 shrink-0").children(splitLines()) : canSplit ? splitButton("mx-5 mt-2 shrink-0 self-start") : null,
          ),
          h.div.class("hero flex shrink-0 flex-col gap-2.5 px-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-3").children(
            h.div.class("grid grid-cols-3 gap-1.5").children(
              KEYS.map((k) =>
                h.button
                  .key(k)
                  .attrs({ type: "button", "aria-label": k === "⌫" ? "Effacer" : k })
                  .class("display flex h-[46px] items-center justify-center tall:h-[50px] rounded-[9px] bg-cream text-[23px] text-ink active:opacity-80")
                  .on("click", Message.PressedKey({ key: k }))
                  .children(k === "⌫" ? Icon(h, Delete, { size: 20 }) : k),
              ),
            ),
            Button(h, {
              variant: "inverse",
              size: "lg",
              disabled: !canSubmit,
              loading: pending,
              class: "h-[50px]! w-full bg-ink! text-[16px]! font-semibold! text-cream! not-tall:hidden",
            })
              .on("click", Message.Submitted())
              .children(future ? "Créer l'échéance" : "Ajouter"),
          ),
        ),
      })
    }

    return Dialog(h, {
      open: true,
      onClose: Message.Cancelled(),
      title: "Nouvelle opération",
      width: splitting ? 560 : 480,
      body: h.form
        .class("flex flex-col gap-4 px-5 py-4")
        .on("submit", Message.Submitted(), { preventDefault: true })
        .on("paste", ({ files }) => (readable && files[0] ? Message.GotFile({ file: files[0] }) : undefined), { preventDefault: true })
        .children(
          readable
            ? DropZone(h, {
                onFile: (file) => Message.GotFile({ file }),
                onDragOver: (over) => Message.DraggedOver({ over }),
                over: m.over,
                busy: reading,
                label: "Déposer une facture ou une capture",
                busyLabel: "Lecture du document…",
                hint: "image ou PDF · ⌘V pour coller",
                accept: RECEIPT_ACCEPT,
                class: "h-[72px]",
              })
            : null,
          kindPicker("w-full"),
          // The focus ring goes around the amount and its "€" together, not the borderless field alone.
          h.div
            .class(
              "mx-auto flex items-baseline justify-center gap-1 rounded-[10px] px-3 py-2 has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-[var(--accent)] has-[input:focus-visible]:outline-solid",
            )
            .children(
              h.input
                .attrs({ "aria-label": "Montant", autofocus: "", inputmode: "decimal", placeholder: "0,00" })
                .style({ outline: "none" })
                .class("display w-[260px] bg-transparent text-center text-[44px] placeholder:text-faint")
                .value(m.amount)
                .on("input", ({ value }) => Message.TypedAmount({ amount: value }))
                .on("keydown", ({ key, shift }) => (key === "Tab" && !shift ? Message.TabbedTo({ picker: "payee" }) : undefined), {
                  preventDefault: true,
                }),
              h.span.class("display text-[28px] text-muted").children("€"),
            ),
          h.div.class("grid grid-cols-2 gap-3").children(
            Field(h, {
              label: "Bénéficiaire",
              group: true,
              // Only the closed trigger reaches this listener: the open picker's search field handles its own keys.
              children: h.div
                .on(
                  "keydown",
                  ({ key, shift }) => (key === "Tab" && !shift && m.categoryId === null && !splitting ? Message.TabbedTo({ picker: "category" }) : undefined),
                  {
                    preventDefault: true,
                  },
                )
                .children(payeePicker(false)),
            }),
            splitting
              ? null
              : h.div
                  .attrs({ role: "group", "aria-label": "Catégorie" })
                  .class("relative flex flex-col gap-1.5")
                  .children(
                    h.span.class("text-[12px] text-muted").children("Catégorie"),
                    categoryPicker(false),
                    remaining !== null
                      ? h.span.class("num text-[12px]", remainingTone).children(`${formatMoney(remaining)} dispo après cette opération`)
                      : null,
                    // Last, so that Tab goes from the payee to the category first.
                    canSplit ? h.span.class("absolute -top-1.5 right-0").children(splitButton()) : null,
                  ),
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
              label: "Date",
              hint: future ? "Sera créée comme échéance" : undefined,
              children: DateInput(h, {
                key: "date",
                props: { value: date },
                onEmit: { Changed: ({ day }) => Message.PickedDate({ date: day }), Entered: () => Message.Submitted() },
              }),
            }),
          ),
          splitting ? h.div.class("rounded-[10px] border border-line p-3").children(splitLines()) : null,
          Field(h, {
            label: "Note",
            children: Input(h)
              .attr("placeholder", "Optionnel")
              .value(m.notes)
              .on("input", ({ value }) => Message.TypedNotes({ notes: value })),
          }),
          future
            ? null
            : h.label
                .class("flex items-center gap-2 text-fg-2")
                .children(Switch(h, { checked: m.cleared, onChange: (cleared) => Message.ToggledCleared({ cleared }), label: "Pointée" }), "Pointée"),
          // Enter in a field submits the form: the browser does it only for a form with a submit button.
          h.button.attrs({ type: "submit", tabindex: "-1", "aria-hidden": "true" }).class("sr-only"),
        ),
      footer: [
        h.span.class("text-[12px] text-faint").children("Entrée pour valider"),
        h.div.class("flex gap-2").children(
          Button(h).on("click", Message.Cancelled()).children("Annuler"),
          Button(h, { variant: "primary", disabled: !canSubmit, loading: pending })
            .on("click", Message.Submitted())
            .children(future ? "Créer l'échéance" : "Ajouter"),
        ),
      ],
    })
  },
})

const signedOf = (kind: "expense" | "income", amount: string) => {
  const cents = parseAmount(amount)
  return cents === null ? null : kind === "expense" ? -Math.abs(cents) : Math.abs(cents)
}

/** The amount without its sign, which the split lines add up to. */
const totalOf = (amount: string) => {
  const cents = parseAmount(amount)
  return cents === null ? null : Math.abs(cents)
}

/** The server refuses to split these. */
const splitBlock = (payee: PayeeValue, future: boolean) =>
  payee.kind === "transfer" ? "Un virement ne peut pas être ventilé" : future ? "Pas de ventilation à une date future" : null
