import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { act, type RuleDraft, SaveRule } from "#data/commands"
import { GetAccounts, GetCategories, GetPayeeNames } from "#data/queries"
import type { AccountItem, CategoryGroup, PayeeName, RuleItem } from "#data/types"
import { amountInput, parseAmount } from "#domain/money"
import { dto } from "#domain/rpc"
import {
  describeRule,
  RULE_CONDITION_FIELDS,
  RULE_FIELD_LABELS,
  RULE_OPS_BY_FIELD,
  type RuleAction,
  type RuleCondition,
  type RuleConditionField,
  type RuleConditionOp,
  type RuleNames,
  ruleOpLabel,
} from "#domain/rules"
import { capitalize, count, plural } from "#domain/text"
import { Plus, Trash2 } from "./icons.ts"
import { Dialog, Overlay, Select } from "./overlays.ts"
import { CategoryPicker, dataOf, PayeePicker, PayeeValue } from "./pickers.ts"
import { toastThen } from "./toast.ts"
import { Button, IconButton, Input, Switch } from "./ui.ts"

type H<M> = Html.H<M>

/** How the rules read the ids they point at, for their sentence. */
export const ruleNames = (categories: ReadonlyArray<CategoryGroup>, payees: ReadonlyArray<PayeeName>, accounts: ReadonlyArray<AccountItem>): RuleNames => {
  const cats = new Map(categories.flatMap((g) => g.categories.map((c) => [c.id, c.name] as const)))
  const pays = new Map(payees.map((p) => [p.id, p.name] as const))
  const accs = new Map(accounts.map((a) => [a.id, a.name] as const))
  return { category: (id) => cats.get(id), payee: (id) => pays.get(id), account: (id) => accs.get(id) }
}

const FIELD_OPTIONS = RULE_CONDITION_FIELDS.map((field) => ({ value: field, label: capitalize(RULE_FIELD_LABELS[field]) }))

const opOptions = (field: RuleConditionField) =>
  RULE_OPS_BY_FIELD[field].map((op) => ({ value: op, label: op === "matches" ? `${ruleOpLabel(field, op)} (regex)` : ruleOpLabel(field, op) }))

// Bank labels carry dates and reference numbers around the merchant: "contient" is what matches them.
const DEFAULT_OP: Partial<Record<RuleConditionField, RuleConditionOp>> = { imported_payee: "contains", notes: "contains" }
const defaultOp = (field: RuleConditionField) => DEFAULT_OP[field] ?? RULE_OPS_BY_FIELD[field][0]!

const ACTION_TYPES = [
  { value: "set_category", label: "Catégoriser en" },
  { value: "set_payee", label: "Renommer en" },
  { value: "set_notes", label: "Ajouter la note" },
] as const
type ActionType = RuleAction["type"]

const Field = Schema.Literals(RULE_CONDITION_FIELDS)
const Op = Schema.Literals(["is", "contains", "starts_with", "matches", "gt", "lt", "between"])
const ActionKind = Schema.Literals(["set_category", "set_payee", "set_notes"])

const ConditionRow = Schema.Struct({ key: Schema.Number, field: Field, op: Op, text: Schema.String, text2: Schema.String })
type ConditionRow = typeof ConditionRow.Type
const ActionRow = Schema.Struct({
  key: Schema.Number,
  type: ActionKind,
  categoryId: Schema.NullOr(Schema.String),
  payee: PayeeValue,
  notes: Schema.String,
})
type ActionRow = typeof ActionRow.Type

const rowOfCondition = (c: RuleCondition, key: number): ConditionRow => ({
  key,
  field: c.field,
  op: c.op,
  text: c.field === "amount" ? amountInput(Number(Array.isArray(c.value) ? c.value[0] : c.value)) : String(c.value),
  text2: c.field === "amount" && Array.isArray(c.value) ? amountInput(Number(c.value[1])) : "",
})

// The payee's name is filled in by the view, which has the payees.
const rowOfAction = (a: RuleAction, key: number): ActionRow => ({
  key,
  type: a.type,
  categoryId: a.type === "set_category" ? a.categoryId : null,
  payee: a.type === "set_payee" ? { kind: "id", id: a.payeeId, name: "" } : { kind: "none" },
  notes: a.type === "set_notes" ? a.notes : "",
})

const conditionOf = (c: ConditionRow): RuleCondition | null => {
  if (c.field !== "amount") return c.text.trim() ? { field: c.field, op: c.op, value: c.text.trim() } : null
  const a = parseAmount(c.text)
  if (a === null) return null
  if (c.op !== "between") return { field: c.field, op: c.op, value: Math.abs(a) }
  const b = parseAmount(c.text2)
  return b === null ? null : { field: c.field, op: c.op, value: [Math.abs(a), Math.abs(b)] }
}

const actionOf = (a: ActionRow): RuleDraft["actions"][number] | null => {
  switch (a.type) {
    case "set_category":
      return a.categoryId ? { type: "set_category", categoryId: a.categoryId } : null
    case "set_payee":
      return a.payee.kind === "id" ? { type: "set_payee", payeeId: a.payee.id } : a.payee.kind === "name" ? { type: "new_payee", name: a.payee.name } : null
    case "set_notes":
      return a.notes.trim() ? { type: "set_notes", notes: a.notes.trim() } : null
  }
}

/** The rule the rows describe, or null while one of them is incomplete. */
const draftOf = (conditionsOp: "and" | "or", conditionRows: ReadonlyArray<ConditionRow>, actionRows: ReadonlyArray<ActionRow>): RuleDraft | null => {
  const conditions = conditionRows.map(conditionOf)
  const actions = actionRows.map(actionOf)
  if (conditions.length === 0 || actions.length === 0) return null
  if (conditions.some((c) => c === null) || actions.some((a) => a === null)) return null
  return { conditionsOp, conditions: conditions as Array<RuleCondition>, actions: actions as RuleDraft["actions"] }
}

// The preview reads a payee to create by its name.
const describeDraft = (draft: RuleDraft, names: RuleNames) =>
  describeRule(
    { ...draft, actions: draft.actions.map((a): RuleAction => (a.type === "new_payee" ? { type: "set_payee", payeeId: `new:${a.name}` } : a)) },
    { ...names, payee: (id) => (id.startsWith("new:") ? id.slice(4) : names.payee(id)) },
  )

const Message = UiSchema.TaggedEnum({
  PickedJoin: { op: Schema.Literals(["and", "or"]) },
  PickedField: { key: Schema.Number, field: Field },
  PickedOp: { key: Schema.Number, op: Op },
  TypedValue: { key: Schema.Number, text: Schema.String },
  TypedMax: { key: Schema.Number, text: Schema.String },
  RemovedCondition: { key: Schema.Number },
  AddedCondition: {},
  PickedActionType: { key: Schema.Number, type: ActionKind },
  PickedCategory: { key: Schema.Number, categoryId: Schema.NullOr(Schema.String) },
  PickedPayee: { key: Schema.Number, payee: PayeeValue },
  TypedNotes: { key: Schema.Number, notes: Schema.String },
  RemovedAction: { key: Schema.Number },
  AddedAction: {},
  ToggledApplyNow: { on: Schema.Boolean },
  ChangedOverlay: { overlay: Overlay },
  Submitted: {},
  Saved: { applied: Schema.Number },
  Closing: {},
  Cancelled: {},
})
type Message = typeof Message.Type

const patchRow = <R extends { readonly key: number }>(rows: ReadonlyArray<R>, key: number, patch: Partial<R>) =>
  rows.map((row) => (row.key === key ? { ...row, ...patch } : row))

/** Creates a rule, or edits `rule`. */
export const RuleEditor = Html.component({
  name: "RuleEditor",
  props: Schema.Struct({ rule: Schema.NullOr(dto<RuleItem>()) }),
  model: Schema.Struct({
    join: Schema.Literals(["and", "or"]),
    conditions: Schema.Array(ConditionRow),
    actions: Schema.Array(ActionRow),
    nextKey: Schema.Number,
    applyNow: Schema.Boolean,
    overlay: Overlay,
  }),
  message: Message,
  events: UiSchema.TaggedEnum({ Closed: {} }),
  queries: {
    categories: { query: GetCategories, args: () => ({}) },
    payees: { query: GetPayeeNames, args: () => ({}) },
    accounts: { query: GetAccounts, args: () => ({}) },
  },
}).make({
  init: ($) => {
    const { rule } = $.props
    const conditions = rule
      ? rule.conditions.map((c, i) => rowOfCondition(c, i))
      : [{ key: 0, field: "imported_payee" as const, op: "contains" as const, text: "", text2: "" }]
    const actions = rule
      ? rule.actions.map((a, i) => rowOfAction(a, conditions.length + i))
      : [{ key: conditions.length, type: "set_category" as const, categoryId: null, payee: { kind: "none" as const }, notes: "" }]
    return { join: rule?.conditionsOp ?? "and", conditions, actions, nextKey: conditions.length + actions.length, applyNow: true, overlay: null }
  },
  update: {
    PickedJoin: ($, { op }) => $.evolve({ join: op }),
    PickedField: ($, { key, field }) => $.evolve({ conditions: patchRow($.model.conditions, key, { field, op: defaultOp(field), text: "" }) }),
    PickedOp: ($, { key, op }) => $.evolve({ conditions: patchRow($.model.conditions, key, { op }) }),
    TypedValue: ($, { key, text }) => $.evolve({ conditions: patchRow($.model.conditions, key, { text }) }),
    TypedMax: ($, { key, text }) => $.evolve({ conditions: patchRow($.model.conditions, key, { text2: text }) }),
    RemovedCondition: ($, { key }) => $.evolve({ conditions: $.model.conditions.filter((c) => c.key !== key) }),
    AddedCondition: ($) =>
      $.evolve({
        conditions: [...$.model.conditions, { key: $.model.nextKey, field: "payee", op: "is", text: "", text2: "" }],
        nextKey: $.model.nextKey + 1,
      }),
    PickedActionType: ($, { key, type }) => $.evolve({ actions: patchRow($.model.actions, key, { type }) }),
    PickedCategory: ($, { key, categoryId }) => $.evolve({ actions: patchRow($.model.actions, key, { categoryId }) }),
    PickedPayee: ($, { key, payee }) => $.evolve({ actions: patchRow($.model.actions, key, { payee }) }),
    TypedNotes: ($, { key, notes }) => $.evolve({ actions: patchRow($.model.actions, key, { notes }) }),
    RemovedAction: ($, { key }) => $.evolve({ actions: $.model.actions.filter((a) => a.key !== key) }),
    AddedAction: ($) =>
      $.evolve({
        actions: [...$.model.actions, { key: $.model.nextKey, type: "set_payee", categoryId: null, payee: { kind: "none" }, notes: "" }],
        nextKey: $.model.nextKey + 1,
      }),
    ToggledApplyNow: ($, { on }) => $.evolve({ applyNow: on }),
    ChangedOverlay: ($, { overlay }) => $.evolve({ overlay }),
    Submitted: ($) => {
      const draft = draftOf($.model.join, $.model.conditions, $.model.actions)
      const { rule } = $.props
      if (!draft) return $.model
      return $.run(
        SaveRule.make({ id: rule?.id ?? null, enabled: rule?.enabled ?? true, draft, applyNow: !rule && $.model.applyNow }).pipe(
          act((applied) => Message.Saved({ applied })),
        ),
      )
    },
    Saved: ($, { applied }) =>
      $.run(
        toastThen(
          $.props.rule ? "Règle modifiée" : applied ? `Règle créée · ${count(applied, "opération")} ${plural(applied, "catégorisée")}` : "Règle créée",
          Message.Closing(),
        ),
      ),
    Closing: ($) => $.emit({ _tag: "Closed" }),
    Cancelled: ($) => $.emit({ _tag: "Closed" }),
  },
  view: (h, m) => {
    const { rule } = h.props
    const names = ruleNames(dataOf(h.queries.categories) ?? [], dataOf(h.queries.payees) ?? [], dataOf(h.queries.accounts) ?? [])
    const draft = draftOf(m.join, m.conditions, m.actions)
    const preview = draft ? describeDraft(draft, names) : null
    const saving = h.isRunning(SaveRule)
    return h.div.class("contents").children(
      Dialog(h, {
        open: true,
        onClose: Message.Cancelled(),
        title: rule ? "Modifier la règle" : "Nouvelle règle",
        width: 640,
        body: h.div
          .class("flex flex-col gap-4 px-5 py-4")
          .children(
            conditionsEditor(h, m, dataOf(h.queries.accounts) ?? []),
            actionsEditor(h, m, names),
            preview
              ? h.p
                  .class("rounded-[8px] border border-line bg-subtle px-3 py-2 text-fg-2")
                  .children(`${preview.conditions}, ${preview.actions.charAt(0).toLowerCase()}${preview.actions.slice(1)}.`)
              : null,
          ),
        footer: [
          rule
            ? h.span
            : h.label
                .class("flex items-center gap-2 text-muted")
                .children(
                  Switch(h, { checked: m.applyNow, onChange: (on) => Message.ToggledApplyNow({ on }), label: "Appliquer maintenant" }),
                  "Appliquer aux opérations non catégorisées",
                ),
          Button(h, { variant: "primary", disabled: !draft, loading: saving }).on("click", Message.Submitted()).children("Enregistrer"),
        ],
      }),
    )
  },
})

type Model = {
  readonly join: "and" | "or"
  readonly conditions: ReadonlyArray<ConditionRow>
  readonly actions: ReadonlyArray<ActionRow>
  readonly overlay: Overlay
}
const onOverlay = (overlay: Overlay) => Message.ChangedOverlay({ overlay })

const conditionsEditor = (h: H<Message>, m: Model, accounts: ReadonlyArray<AccountItem>) =>
  h.div.class("flex flex-col gap-2").children(
    h.div.class("flex items-center gap-2 text-[12px] text-muted").children(
      "Si",
      Select(h, {
        id: "join",
        overlay: m.overlay,
        onOverlay,
        fit: true,
        value: m.join,
        onChange: (op) => Message.PickedJoin({ op: op === "or" ? "or" : "and" }),
        options: [
          { value: "and", label: "toutes les" },
          { value: "or", label: "au moins une des" },
        ],
        ariaLabel: "Combinaison",
      }),
      m.join === "and" ? "conditions suivantes sont remplies :" : "conditions suivantes est remplie :",
    ),
    m.conditions.map((row) => conditionFields(h, m, row, accounts)),
    Button(h, { size: "sm", variant: "ghost", icon: Plus, class: "self-start" }).on("click", Message.AddedCondition()).children("Ajouter une condition"),
  )

const conditionFields = (h: H<Message>, m: Model, row: ConditionRow, accounts: ReadonlyArray<AccountItem>) => {
  const amount = row.field === "amount"
  const key = row.key
  return h.div
    .key(`c${key}`)
    .class("grid grid-cols-[170px_150px_minmax(0,1fr)_32px] items-center gap-2 max-md:grid-cols-1")
    .children(
      Select(h, {
        id: `field-${key}`,
        overlay: m.overlay,
        onOverlay,
        value: row.field,
        onChange: (field) => Message.PickedField({ key, field: field || row.field }),
        options: FIELD_OPTIONS,
        ariaLabel: "Champ",
      }),
      Select(h, {
        id: `op-${key}`,
        overlay: m.overlay,
        onOverlay,
        value: row.op,
        onChange: (op) => Message.PickedOp({ key, op: op || row.op }),
        options: opOptions(row.field),
        ariaLabel: "Opérateur",
      }),
      row.field === "account"
        ? Select(h, {
            id: `account-${key}`,
            overlay: m.overlay,
            onOverlay,
            value: row.text,
            onChange: (text) => Message.TypedValue({ key, text }),
            options: accounts.map((a) => ({ value: a.id, label: a.name })),
            placeholder: "Choisir",
            ariaLabel: "Compte",
          })
        : h.div.class("flex items-center gap-2").children(
            Input(h, amount ? "num" : undefined)
              .attrs({ "aria-label": "Valeur", placeholder: amount ? "0,00" : "Texte", ...(amount ? { inputmode: "decimal" } : {}) })
              .value(row.text)
              .on("input", ({ value }) => Message.TypedValue({ key, text: value })),
            row.op === "between"
              ? [
                  h.span.class("text-muted").children("et"),
                  Input(h, "num")
                    .attrs({ "aria-label": "Valeur max", inputmode: "decimal" })
                    .value(row.text2)
                    .on("input", ({ value }) => Message.TypedMax({ key, text: value })),
                ]
              : null,
          ),
      IconButton(h, { label: "Retirer la condition", icon: Trash2, iconSize: 13, disabled: m.conditions.length === 1 }).on(
        "click",
        Message.RemovedCondition({ key }),
      ),
    )
}

const actionsEditor = (h: H<Message>, m: Model, names: RuleNames) =>
  h.div.class("flex flex-col gap-2").children(
    h.span.class("text-[12px] text-muted").children("Alors :"),
    m.actions.map((row) => actionFields(h, m, row, names)),
    Button(h, { size: "sm", variant: "ghost", icon: Plus, class: "self-start" }).on("click", Message.AddedAction()).children("Ajouter une action"),
  )

const actionFields = (h: H<Message>, m: Model, row: ActionRow, names: RuleNames) => {
  const key = row.key
  const payee: PayeeValue = row.payee.kind === "id" && row.payee.name === "" ? { ...row.payee, name: names.payee(row.payee.id) ?? "" } : row.payee
  return h.div
    .key(`a${key}`)
    .class("grid grid-cols-[170px_minmax(0,1fr)_32px] items-center gap-2 max-md:grid-cols-1")
    .children(
      Select<Message, ActionType>(h, {
        id: `action-${key}`,
        overlay: m.overlay,
        onOverlay,
        value: row.type,
        onChange: (type) => Message.PickedActionType({ key, type: type || row.type }),
        options: ACTION_TYPES,
        ariaLabel: "Action",
      }),
      row.type === "set_category"
        ? CategoryPicker(h, {
            key: `category-${key}`,
            props: { value: row.categoryId, allowNone: false },
            onEmit: ({ value }) => Message.PickedCategory({ key, categoryId: value }),
          })
        : row.type === "set_payee"
          ? PayeePicker(h, {
              key: `payee-${key}`,
              props: { value: payee, transfers: false },
              onEmit: ({ value }) => Message.PickedPayee({ key, payee: value }),
            })
          : Input(h)
              .attrs({ "aria-label": "Note" })
              .value(row.notes)
              .on("input", ({ value }) => Message.TypedNotes({ key, notes: value })),
      IconButton(h, { label: "Retirer l'action", icon: Trash2, iconSize: 13, disabled: m.actions.length === 1 }).on("click", Message.RemovedAction({ key })),
    )
}
