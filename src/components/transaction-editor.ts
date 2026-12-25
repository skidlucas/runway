import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { act, CreateRule, UpdateTransaction } from "#data/commands"
import { GetAccounts, GetCategories } from "#data/queries"
import type { TxRow } from "#data/types"
import { amountInput, formatMoney, parseAmount } from "#domain/money"
import { dto } from "#domain/rpc"
import { count, plural } from "#domain/text"
import { DateInput } from "./dates.ts"
import { Plus, Trash2 } from "./icons.ts"
import { Dialog, Overlay, Select } from "./overlays.ts"
import { AccountSelect, CategoryPicker, dataOf, PayeePicker, PayeeValue } from "./pickers.ts"
import { toastThen } from "./toast.ts"
import { categoryNameOf, payeeInputOf, payeeValueOf, recordedMessage } from "./transactions.ts"
import { Button, Checkbox, Field, IconButton, Input, Switch } from "./ui.ts"

const Row = dto<TxRow>()

/** The toast of a deletion, with its undo offer. */
export const deletedMessage = (n: number) => `${count(n, "opération")} ${plural(n, "supprimée")}`

// --- Editor --------------------------------------------------------------------------

const SplitLine = Schema.Struct({ key: Schema.Number, amount: Schema.String, categoryId: Schema.NullOr(Schema.String), notes: Schema.String })
type SplitLine = typeof SplitLine.Type

const EditorMessage = UiSchema.TaggedEnum({
  TypedAmount: { amount: Schema.String },
  PickedDate: { date: Schema.String },
  PickedPayee: { payee: PayeeValue },
  PickedAccount: { accountId: Schema.String },
  PickedCategory: { categoryId: Schema.NullOr(Schema.String) },
  TypedNotes: { notes: Schema.String },
  ToggledCleared: { cleared: Schema.Boolean },
  StartedSplit: {},
  ChangedLine: {
    key: Schema.Number,
    amount: Schema.optional(Schema.String),
    categoryId: Schema.optional(Schema.NullOr(Schema.String)),
    notes: Schema.optional(Schema.String),
  },
  RemovedLine: { key: Schema.Number },
  AddedLine: {},
  CancelledSplit: {},
  ChangedOverlay: { overlay: Overlay },
  Submitted: {},
  Saved: { message: Schema.String },
  ClickedDelete: {},
  Closing: {},
  Cancelled: {},
})

const sumOf = (lines: ReadonlyArray<SplitLine>) => {
  const parsed = lines.map((l) => parseAmount(l.amount))
  return { parsed, sum: parsed.reduce<number>((a, b) => a + (b ?? 0), 0) }
}

/** What the editor holds, as typed. */
export const EditorDraft = Schema.Struct({
  date: Schema.String,
  amount: Schema.String,
  payee: PayeeValue,
  categoryId: Schema.NullOr(Schema.String),
  accountId: Schema.String,
  notes: Schema.String,
  cleared: Schema.Boolean,
  lines: Schema.Array(SplitLine),
  nextKey: Schema.Number,
  overlay: Overlay,
})

/** The save of an operation, as `UpdateTransaction` takes it. */
export const TransactionChange = dto<Parameters<typeof UpdateTransaction.make>[0]>()

/** The toast of a saved operation. */
export const editedMessage = (recorded: Parameters<typeof recordedMessage>[0]) =>
  recordedMessage(recorded, "Opération modifiée", "Opération transformée en échéance du")

/**
 * The full editor of an operation, with its split lines. `splits` is null when they are not loaded. `draft` is what was
 * typed before a save that failed.
 */
export const TransactionEditor = Html.component({
  name: "TransactionEditor",
  props: Schema.Struct({ tx: Row, splits: Schema.NullOr(Schema.Array(Row)), today: Schema.String, draft: Schema.optional(EditorDraft) }),
  model: EditorDraft,
  message: EditorMessage,
  // `Deleting` asks the page to delete: the deleted row leaves the list, which unmounts the editor
  // before its own command could show the undo toast. `Submitted` asks it to save, and to close without
  // waiting for the server: only when the row can show the change at once, else the editor saves and waits.
  events: UiSchema.TaggedEnum({ Closed: {}, Deleting: {}, Submitted: { change: TransactionChange, draft: EditorDraft } }),
  queries: {
    accounts: { query: GetAccounts, args: () => ({}) },
    categories: { query: GetCategories, args: () => ({}) },
  },
}).make({
  init: ($) => {
    const { tx, splits, draft } = $.props
    if (draft) return draft
    const lines = tx.isParent && splits ? splits.map((s, i) => ({ key: i, amount: amountInput(s.amount), categoryId: s.categoryId, notes: s.notes ?? "" })) : []
    return {
      date: tx.date,
      amount: amountInput(tx.amount),
      payee: payeeValueOf(tx),
      categoryId: tx.categoryId,
      accountId: tx.accountId,
      notes: tx.notes ?? "",
      cleared: tx.cleared,
      lines,
      nextKey: lines.length,
      overlay: null,
    }
  },
  update: {
    TypedAmount: ($, { amount }) => $.evolve({ amount }),
    PickedDate: ($, { date }) => $.evolve({ date }),
    PickedPayee: ($, { payee }) => $.evolve({ payee }),
    PickedAccount: ($, { accountId }) => $.evolve({ accountId }),
    PickedCategory: ($, { categoryId }) => $.evolve({ categoryId }),
    TypedNotes: ($, { notes }) => $.evolve({ notes }),
    ToggledCleared: ($, { cleared }) => $.evolve({ cleared }),
    StartedSplit: ($) => {
      const k = $.model.nextKey
      return $.evolve({
        lines: [
          { key: k, amount: $.model.amount, categoryId: $.model.categoryId, notes: "" },
          { key: k + 1, amount: "0", categoryId: null, notes: "" },
        ],
        nextKey: k + 2,
      })
    },
    ChangedLine: ($, { key, ...change }) =>
      $.evolve({
        lines: $.model.lines.map((l) =>
          l.key !== key
            ? l
            : {
                ...l,
                ...(change.amount !== undefined ? { amount: change.amount } : {}),
                ...(change.categoryId !== undefined ? { categoryId: change.categoryId } : {}),
                ...(change.notes !== undefined ? { notes: change.notes } : {}),
              },
        ),
      }),
    RemovedLine: ($, { key }) => $.evolve({ lines: $.model.lines.filter((l) => l.key !== key) }),
    AddedLine: ($) => {
      const remaining = (parseAmount($.model.amount) ?? 0) - sumOf($.model.lines).sum
      return $.evolve({
        lines: [...$.model.lines, { key: $.model.nextKey, amount: amountInput(remaining), categoryId: null, notes: "" }],
        nextKey: $.model.nextKey + 1,
      })
    },
    CancelledSplit: ($) => $.evolve({ lines: [] }),
    ChangedOverlay: ($, { overlay }) => $.evolve({ overlay }),
    Submitted: ($) => {
      const { tx, splits, today } = $.props
      const m = $.model
      const total = parseAmount(m.amount)
      const splitting = m.lines.length > 0
      const { parsed, sum } = sumOf(m.lines)
      const splitsValid = !splitting || (m.lines.length >= 2 && parsed.every((p) => p !== null) && total !== null && total - sum === 0)
      if (total === null || !splitsValid) return $.model
      const payee = payeeInputOf(m.payee)
      const payeeChanged = JSON.stringify(payee) !== JSON.stringify(payeeInputOf(payeeValueOf(tx)))
      // A split parent opened without its lines must keep them: only send splits the editor knows.
      const splitsKnown = !tx.isParent || splits !== null
      const splitsChanged = splitsKnown && (tx.isParent || splitting)
      const accountChanged = m.accountId !== tx.accountId
      const notes = m.notes.trim() || null
      const categoryId = splitting || !splitsKnown ? undefined : m.categoryId
      // The row shows the fields typed at once. Left to the refetch: a move to the future (it becomes a
      // schedule), another account, new split lines, and a new or transfer payee (no id yet, or a mirror).
      const optimistic = m.date <= today && !accountChanged && !splitsChanged && (!payeeChanged || payee.kind === "id")
      const show: Partial<TxRow> = {
        date: m.date,
        amount: total,
        notes,
        cleared: m.cleared,
        ...(payeeChanged && m.payee.kind === "id" && !tx.transferAccountId ? { payeeId: m.payee.id, payeeName: m.payee.name } : {}),
        ...(categoryId !== undefined ? { categoryId, categoryName: categoryNameOf(dataOf($.queries.categories) ?? [], categoryId) } : {}),
      }
      const change = {
        id: tx.id,
        date: m.date,
        amount: total,
        ...(payeeChanged ? { payee } : {}),
        ...(accountChanged ? { accountId: m.accountId } : {}),
        ...(categoryId !== undefined ? { categoryId } : {}),
        notes,
        cleared: m.cleared,
        ...(splitsChanged
          ? {
              splits: splitting ? m.lines.map((l, i) => ({ amount: parsed[i] ?? 0, categoryId: l.categoryId, notes: l.notes.trim() || null })) : null,
            }
          : {}),
      }
      if (optimistic) return $.emit({ _tag: "Submitted", change: { ...change, show }, draft: { ...m, overlay: null } })
      return $.run(UpdateTransaction.make(change).pipe(act((recorded) => EditorMessage.Saved({ message: editedMessage(recorded) }), { awaitRefresh: false })))
    },
    Saved: ($, { message }) => $.run(toastThen(message, EditorMessage.Closing())),
    Closing: ($) => $.emit({ _tag: "Closed" }),
    ClickedDelete: ($) => $.emit({ _tag: "Deleting" }),
    Cancelled: ($) => $.emit({ _tag: "Closed" }),
  },
  view: (h, m) => {
    const { tx } = h.props
    const accounts = dataOf(h.queries.accounts) ?? []
    const offBudget = accounts.find((a) => a.id === m.accountId)?.offBudget ?? tx.offBudget
    const total = parseAmount(m.amount)
    const splitting = m.lines.length > 0
    const { parsed, sum } = sumOf(m.lines)
    const remaining = (total ?? 0) - sum
    const splitsValid = !splitting || (m.lines.length >= 2 && parsed.every((p) => p !== null) && remaining === 0)
    const onOverlay = (overlay: Overlay) => EditorMessage.ChangedOverlay({ overlay })
    return Dialog(h, {
      open: true,
      onClose: EditorMessage.Cancelled(),
      title: "Modifier l'opération",
      width: 560,
      body: [
        h.div.class("grid grid-cols-2 gap-3 px-5 py-4 max-md:grid-cols-1").children(
          Field(h, {
            label: "Montant",
            children: Input(h, "num")
              .attrs({ inputmode: "decimal", "aria-label": "Montant" })
              .value(m.amount)
              .on("input", ({ value }) => EditorMessage.TypedAmount({ amount: value })),
          }),
          Field(h, {
            label: "Date",
            children: DateInput(h, {
              key: "date",
              props: { value: m.date },
              onEmit: { Changed: ({ day }) => EditorMessage.PickedDate({ date: day }), Entered: () => undefined },
            }),
          }),
          Field(h, {
            label: "Bénéficiaire",
            group: true,
            children: PayeePicker(h, {
              key: "payee",
              props: { value: m.payee, currentAccountId: m.accountId },
              onEmit: ({ value }) => EditorMessage.PickedPayee({ payee: value }),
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
              value: m.accountId,
              onChange: (accountId) => EditorMessage.PickedAccount({ accountId }),
            }),
          }),
          !splitting && !offBudget
            ? Field(h, {
                label: "Catégorie",
                group: true,
                children: h.div.class("flex gap-2").children(
                  CategoryPicker(h, {
                    key: "category",
                    props: { value: m.categoryId, class: "flex-1" },
                    onEmit: ({ value }) => EditorMessage.PickedCategory({ categoryId: value }),
                  }),
                  m.payee.kind !== "transfer"
                    ? Button(h).attr("title", "Répartir sur plusieurs catégories").on("click", EditorMessage.StartedSplit()).children("Ventiler")
                    : null,
                ),
              })
            : null,
          Field(h, {
            label: "Note",
            class: splitting || offBudget ? "col-span-2 max-md:col-span-1" : "",
            children: Input(h)
              .attrs({ placeholder: "Optionnel" })
              .value(m.notes)
              .on("input", ({ value }) => EditorMessage.TypedNotes({ notes: value })),
          }),
          h.label
            .class("col-span-2 flex items-center gap-2 text-fg-2 max-md:col-span-1")
            .children(Switch(h, { checked: m.cleared, onChange: (cleared) => EditorMessage.ToggledCleared({ cleared }), label: "Pointée" }), "Pointée"),
        ),
        splitting
          ? h.div.class("border-t border-line px-5 py-4").children(
              h.div
                .class("mb-2 flex items-center justify-between")
                .children(
                  h.span.class("font-medium").children("Ventilation"),
                  h.span
                    .class("num text-[12px]", remaining === 0 ? "text-muted" : "text-warning")
                    .children(remaining === 0 ? "Équilibrée" : `Reste ${formatMoney(remaining)} à répartir`),
                ),
              h.div.class("flex flex-col gap-2").children(
                m.lines.map((line, i) =>
                  h.div
                    .key(String(line.key))
                    .class("grid grid-cols-[110px_minmax(0,1fr)_minmax(0,1fr)_32px] items-center gap-2 max-md:grid-cols-[90px_minmax(0,1fr)_32px]")
                    .children(
                      Input(h, "num text-right")
                        .attrs({ "aria-label": `Montant ligne ${i + 1}` })
                        .value(line.amount)
                        .on("input", ({ value }) => EditorMessage.ChangedLine({ key: line.key, amount: value })),
                      CategoryPicker(h, {
                        key: `line-${line.key}`,
                        props: { value: line.categoryId },
                        onEmit: ({ value }) => EditorMessage.ChangedLine({ key: line.key, categoryId: value }),
                      }),
                      Input(h, "max-md:hidden")
                        .attrs({ placeholder: "Note" })
                        .value(line.notes)
                        .on("input", ({ value }) => EditorMessage.ChangedLine({ key: line.key, notes: value })),
                      IconButton(h, { label: "Retirer la ligne", icon: Trash2, iconSize: 13 }).on("click", EditorMessage.RemovedLine({ key: line.key })),
                    ),
                ),
              ),
              h.div
                .class("mt-2 flex gap-2")
                .children(
                  Button(h, { size: "sm", variant: "ghost", icon: Plus }).on("click", EditorMessage.AddedLine()).children("Ajouter une ligne"),
                  Button(h, { size: "sm", variant: "ghost" }).on("click", EditorMessage.CancelledSplit()).children("Annuler la ventilation"),
                ),
            )
          : null,
      ],
      footer: [
        Button(h, { variant: "danger", icon: Trash2 }).on("click", EditorMessage.ClickedDelete()).children("Supprimer"),
        h.div.class("flex gap-2").children(
          Button(h).on("click", EditorMessage.Cancelled()).children("Annuler"),
          Button(h, { variant: "primary", disabled: total === null || !splitsValid, loading: h.isRunning(UpdateTransaction) })
            .on("click", EditorMessage.Submitted())
            .children("Enregistrer"),
        ),
      ],
    })
  },
})

// --- Rule from an operation ----------------------------------------------------------

const RuleField = Schema.Literals(["payee", "imported_payee"])
const RuleOp = Schema.Literals(["is", "contains"])

const RuleMessage = UiSchema.TaggedEnum({
  PickedField: { field: RuleField },
  PickedOp: { op: RuleOp },
  TypedValue: { value: Schema.String },
  PickedCategory: { categoryId: Schema.NullOr(Schema.String) },
  ToggledApplyNow: { applyNow: Schema.Boolean },
  ChangedOverlay: { overlay: Overlay },
  Submitted: {},
  Created: { applied: Schema.Number },
  Closing: {},
  Cancelled: {},
})

/** "Toujours catégoriser X en Y": creates a payee rule from an example operation. */
export const RuleFromTransactionDialog = Html.component({
  name: "RuleFromTransactionDialog",
  props: Schema.Struct({ payeeName: Schema.NullOr(Schema.String), importedPayee: Schema.NullOr(Schema.String), categoryId: Schema.NullOr(Schema.String) }),
  model: Schema.Struct({
    field: RuleField,
    op: RuleOp,
    value: Schema.String,
    categoryId: Schema.NullOr(Schema.String),
    applyNow: Schema.Boolean,
    overlay: Overlay,
  }),
  message: RuleMessage,
  events: UiSchema.TaggedEnum({ Closed: {} }),
  queries: { categories: { query: GetCategories, args: () => ({}) } },
}).make({
  init: ($) => {
    const imported = $.props.importedPayee !== null && $.props.importedPayee !== ""
    return {
      field: imported ? "imported_payee" : "payee",
      op: imported ? "contains" : "is",
      value: (imported ? $.props.importedPayee : $.props.payeeName) ?? "",
      categoryId: $.props.categoryId,
      applyNow: true,
      overlay: null,
    }
  },
  update: {
    PickedField: ($, { field }) => $.evolve({ field }),
    PickedOp: ($, { op }) => $.evolve({ op }),
    TypedValue: ($, { value }) => $.evolve({ value }),
    PickedCategory: ($, { categoryId }) => $.evolve({ categoryId }),
    ToggledApplyNow: ($, { applyNow }) => $.evolve({ applyNow }),
    ChangedOverlay: ($, { overlay }) => $.evolve({ overlay }),
    Submitted: ($) => {
      const m = $.model
      if (!m.categoryId || m.value.trim() === "") return $.model
      return $.run(
        CreateRule.make({
          rule: {
            conditionsOp: "and",
            conditions: [{ field: m.field, op: m.op, value: m.value.trim() }],
            actions: [{ type: "set_category", categoryId: m.categoryId }],
          },
          applyNow: m.applyNow,
        }).pipe(act(({ applied }) => RuleMessage.Created({ applied }))),
      )
    },
    Created: ($, { applied }) =>
      $.run(toastThen(applied ? `Règle créée · ${count(applied, "opération")} ${plural(applied, "catégorisée")}` : "Règle créée", RuleMessage.Closing())),
    Closing: ($) => $.emit({ _tag: "Closed" }),
    Cancelled: ($) => $.emit({ _tag: "Closed" }),
  },
  view: (h, m) => {
    const categoryName = categoryNameOf(dataOf(h.queries.categories) ?? [], m.categoryId)
    const onOverlay = (overlay: Overlay) => RuleMessage.ChangedOverlay({ overlay })
    const fieldLabel = m.field === "payee" ? "le bénéficiaire" : "le libellé bancaire"
    return Dialog(h, {
      open: true,
      onClose: RuleMessage.Cancelled(),
      title: "Créer une règle",
      description: "Les prochaines opérations qui correspondent seront catégorisées automatiquement.",
      width: 460,
      body: h.div.class("flex flex-col gap-3 px-5 py-4").children(
        h.div.class("grid grid-cols-2 gap-2").children(
          Field(h, {
            label: "Si",
            group: true,
            children: Select(h, {
              id: "field",
              overlay: m.overlay,
              onOverlay,
              value: m.field,
              onChange: (field) => RuleMessage.PickedField({ field: field || "payee" }),
              options: [
                { value: "payee", label: "le bénéficiaire" },
                { value: "imported_payee", label: "le libellé bancaire" },
              ],
            }),
          }),
          Field(h, {
            label: "Opérateur",
            group: true,
            children: Select(h, {
              id: "op",
              overlay: m.overlay,
              onOverlay,
              value: m.op,
              onChange: (op) => RuleMessage.PickedOp({ op: op || "is" }),
              options: [
                { value: "is", label: "est" },
                { value: "contains", label: "contient" },
              ],
            }),
          }),
        ),
        Field(h, {
          label: "Texte",
          children: Input(h)
            .value(m.value)
            .on("input", ({ value }) => RuleMessage.TypedValue({ value })),
        }),
        Field(h, {
          label: "Alors catégoriser en",
          group: true,
          children: CategoryPicker(h, {
            key: "category",
            props: { value: m.categoryId, allowNone: false },
            onEmit: ({ value }) => RuleMessage.PickedCategory({ categoryId: value }),
          }),
        }),
        categoryName && m.value
          ? h.p
              .class("text-[12px] text-muted")
              .children(`Si ${fieldLabel} ${m.op === "is" ? "est" : "contient"} « ${m.value} », catégoriser en ${categoryName}.`)
          : null,
      ),
      footer: [
        h.label
          .class("flex items-center gap-2 text-muted")
          .children(
            Checkbox(h, { checked: m.applyNow, onChange: (applyNow) => RuleMessage.ToggledApplyNow({ applyNow }), label: "Appliquer maintenant" }),
            "Appliquer aux opérations non catégorisées",
          ),
        Button(h, { variant: "primary", disabled: !m.categoryId || m.value.trim() === "", loading: h.isRunning(CreateRule) })
          .on("click", RuleMessage.Submitted())
          .children("Créer"),
      ],
    })
  },
})
