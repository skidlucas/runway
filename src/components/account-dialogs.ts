import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { act, CreateAccount, DeleteAccount, ReconcileAccount, UpdateAccount } from "#data/commands"
import type { AccountItem } from "#data/types"
import { ACCOUNT_KINDS } from "#domain/accounts"
import type { AccountKind } from "#domain/accounts"
import { amountInput, formatMoney, parseAmount } from "#domain/money"
import { dto } from "#domain/rpc"
import { count } from "#domain/text"
import { DateInput } from "./dates.ts"
import { Lock, Pencil, Trash2 } from "./icons.ts"
import { Confirm, Dialog, Overlay, Select } from "./overlays.ts"
import type { MenuEntry } from "./overlays.ts"
import { toastThen } from "./toast.ts"
import { Button, Field, Input, Switch } from "./ui.ts"

type H<M> = Html.H<M>

export const ACCOUNT_KIND_LABELS: Record<AccountKind, string> = {
  checking: "Compte courant",
  savings: "Épargne",
  credit: "Carte de crédit",
  investment: "Placement",
  other: "Autre",
}
const ACCOUNT_KIND_OPTIONS = ACCOUNT_KINDS.map((value) => ({ value, label: ACCOUNT_KIND_LABELS[value] }))

const SwitchRow = <M>(h: H<M>, options: { label: string; hint: string; checked: boolean; onChange: (checked: boolean) => M }) =>
  h.label
    .class("flex items-center justify-between gap-3")
    .children(
      h.span.children(options.label, h.span.class("block text-[12px] text-faint").children(options.hint)),
      Switch(h, { checked: options.checked, onChange: options.onChange, label: options.label }),
    )

// --- Actions -------------------------------------------------------------------------

const Account = dto<AccountItem>()

/** What can be opened about an account: its dialogs, and the question before deleting it. */
export const AccountDialogKind = Schema.Literals(["create", "edit", "reconcile", "delete"])
export type AccountDialogKind = typeof AccountDialogKind.Type
/** `account` is a copy taken on opening: a deleted account must stay on screen until its toast is shown. */
export const AccountDialogState = Schema.NullOr(Schema.Struct({ kind: AccountDialogKind, id: Schema.String, account: Schema.optional(Account) }))
export type AccountDialogState = typeof AccountDialogState.Type

/** The actions on an account, shared by its page, the accounts page and the sidebar. */
export const accountActions = <M>(
  account: AccountItem,
  on: { readonly open: (kind: AccountDialogKind, account: AccountItem) => M; readonly setClosed: (id: string, closed: boolean) => M },
): ReadonlyArray<MenuEntry<M>> => [
  { label: "Modifier le compte", icon: Pencil, msg: on.open("edit", account) },
  { label: "Rapprocher", icon: Lock, msg: on.open("reconcile", account) },
  { label: account.closed ? "Rouvrir le compte" : "Clôturer le compte", msg: on.setClosed(account.id, !account.closed) },
  { separator: true },
  { label: "Supprimer le compte", icon: Trash2, danger: true, msg: on.open("delete", account) },
]

/**
 * The dialog `state` names, over the page that opened it. `onRemoved` follows a deletion, for a
 * page that showed the deleted account.
 */
export const AccountDialogs = <M>(
  h: H<M>,
  options: {
    readonly state: AccountDialogState
    readonly accounts: ReadonlyArray<AccountItem>
    readonly today: string
    readonly onClose: M
    readonly onRemoved?: (id: string) => M
    readonly onCreated?: (id: string) => M
  },
) => {
  const state = options.state
  if (state === null) return null
  const close = () => options.onClose
  if (state.kind === "create")
    return CreateAccountDialog(h, {
      key: "create-account",
      props: { today: options.today },
      onEmit: (event) => (event._tag === "Created" && options.onCreated ? options.onCreated(event.id) : options.onClose),
    })
  const account = options.accounts.find((a) => a.id === state.id) ?? state.account
  if (!account) return null
  switch (state.kind) {
    case "edit":
      return EditAccountDialog(h, { key: `edit-${account.id}`, props: { account }, onEmit: close })
    case "reconcile":
      return ReconcileDialog(h, { key: `reconcile-${account.id}`, props: { account }, onEmit: close })
    case "delete":
      return DeleteAccountDialog(h, {
        key: `delete-${account.id}`,
        props: { account },
        onEmit: (event) => (event._tag === "Removed" && options.onRemoved ? options.onRemoved(account.id) : options.onClose),
      })
  }
}

const Closed = { Closed: {} }

// --- Create --------------------------------------------------------------------------

const CreateMessage = UiSchema.TaggedEnum({
  TypedName: { name: Schema.String },
  PickedKind: { kind: Schema.String },
  TypedBalance: { balance: Schema.String },
  PickedDate: { date: Schema.String },
  ToggledOffBudget: { offBudget: Schema.Boolean },
  ChangedOverlay: { overlay: Overlay },
  Submitted: {},
  Created: { id: Schema.String },
  Announced: { id: Schema.String },
  Cancelled: {},
})

export const CreateAccountDialog = Html.component({
  name: "CreateAccountDialog",
  props: Schema.Struct({ today: Schema.String }),
  model: Schema.Struct({
    name: Schema.String,
    kind: Schema.String,
    offBudget: Schema.Boolean,
    balance: Schema.String,
    date: Schema.String,
    overlay: Overlay,
  }),
  message: CreateMessage,
  events: UiSchema.TaggedEnum({ ...Closed, Created: { id: Schema.String } }),
}).make({
  init: ($) => ({ name: "", kind: "checking", offBudget: false, balance: "", date: $.props.today, overlay: null }),
  update: {
    TypedName: ($, { name }) => $.evolve({ name }),
    // Savings and investments are usually followed apart from the budget.
    PickedKind: ($, { kind }) => $.evolve({ kind, offBudget: kind === "investment" || kind === "savings" }),
    TypedBalance: ($, { balance }) => $.evolve({ balance }),
    PickedDate: ($, { date }) => $.evolve({ date }),
    ToggledOffBudget: ($, { offBudget }) => $.evolve({ offBudget }),
    ChangedOverlay: ($, { overlay }) => $.evolve({ overlay }),
    Submitted: ($) => {
      const m = $.model
      const cents = m.balance.trim() === "" ? 0 : parseAmount(m.balance)
      if (m.name.trim() === "" || cents === null) return $.model
      return $.run(
        CreateAccount.make({
          name: m.name,
          kind: m.kind as AccountKind,
          offBudget: m.offBudget,
          startingBalance: cents,
          startingDate: m.date,
        }).pipe(act((id) => CreateMessage.Created({ id }))),
      )
    },
    Created: ($, { id }) => $.run(toastThen("Compte créé", CreateMessage.Announced({ id }))),
    Announced: ($, { id }) => $.emit({ _tag: "Created", id }),
    Cancelled: ($) => $.emit({ _tag: "Closed" }),
  },
  view: (h, m) => {
    const cents = m.balance.trim() === "" ? 0 : parseAmount(m.balance)
    return Dialog(h, {
      open: true,
      onClose: CreateMessage.Cancelled(),
      title: "Nouveau compte",
      width: 440,
      body: h.form
        .attr("id", h.id("form"))
        .class("flex flex-col gap-3 px-5 py-4")
        .on("submit", CreateMessage.Submitted())
        .children(
          Field(h, {
            label: "Nom",
            children: Input(h)
              .attrs({ autofocus: "", placeholder: "Compte courant" })
              .value(m.name)
              .on("input", ({ value }) => CreateMessage.TypedName({ name: value })),
          }),
          Field(h, {
            label: "Type",
            children: Select(h, {
              id: "kind",
              overlay: m.overlay,
              onOverlay: (overlay) => CreateMessage.ChangedOverlay({ overlay }),
              value: m.kind,
              onChange: (kind) => CreateMessage.PickedKind({ kind }),
              options: ACCOUNT_KIND_OPTIONS,
            }),
          }),
          h.div.class("grid grid-cols-2 gap-3").children(
            Field(h, {
              label: "Solde actuel",
              children: Input(h, "num")
                .attrs({ placeholder: "0,00", inputmode: "decimal" })
                .value(m.balance)
                .on("input", ({ value }) => CreateMessage.TypedBalance({ balance: value })),
            }),
            Field(h, {
              label: "Au",
              children: DateInput(h, {
                key: "date",
                props: { value: m.date },
                onEmit: { Changed: ({ day }) => CreateMessage.PickedDate({ date: day }), Entered: () => undefined },
              }),
            }),
          ),
          SwitchRow(h, {
            label: "Hors budget",
            hint: "Suivi du solde seulement (épargne, placements, prêt)",
            checked: m.offBudget,
            onChange: (offBudget) => CreateMessage.ToggledOffBudget({ offBudget }),
          }),
          h.button.attrs({ type: "submit", hidden: "" }),
        ),
      footer: [
        h.span,
        h.div.class("flex gap-2").children(
          Button(h).on("click", CreateMessage.Cancelled()).children("Annuler"),
          Button(h, { variant: "primary", disabled: m.name.trim() === "" || cents === null, loading: h.isRunning(CreateAccount) })
            .on("click", CreateMessage.Submitted())
            .children("Créer"),
        ),
      ],
    })
  },
})

// --- Edit ----------------------------------------------------------------------------

const EditMessage = UiSchema.TaggedEnum({
  TypedName: { name: Schema.String },
  PickedKind: { kind: Schema.String },
  Toggled: { field: Schema.Literals(["offBudget", "inForecast", "inNetWorth"]), value: Schema.Boolean },
  ChangedOverlay: { overlay: Overlay },
  Submitted: {},
  Saved: {},
  Closing: {},
  Cancelled: {},
})

export const EditAccountDialog = Html.component({
  name: "EditAccountDialog",
  props: Schema.Struct({ account: Account }),
  model: Schema.Struct({
    name: Schema.String,
    kind: Schema.String,
    offBudget: Schema.Boolean,
    inForecast: Schema.Boolean,
    inNetWorth: Schema.Boolean,
    overlay: Overlay,
  }),
  message: EditMessage,
  events: UiSchema.TaggedEnum(Closed),
}).make({
  init: ({ props: { account } }) => ({
    name: account.name,
    kind: account.kind,
    offBudget: account.offBudget,
    inForecast: account.inForecast,
    inNetWorth: account.inNetWorth,
    overlay: null,
  }),
  update: {
    TypedName: ($, { name }) => $.evolve({ name }),
    PickedKind: ($, { kind }) => $.evolve({ kind }),
    Toggled: ($, { field, value }) => $.evolve({ [field]: value }),
    ChangedOverlay: ($, { overlay }) => $.evolve({ overlay }),
    Submitted: ($) => {
      const m = $.model
      return $.run(
        UpdateAccount.make({
          id: $.props.account.id,
          name: m.name,
          kind: m.kind as AccountKind,
          inForecast: m.inForecast,
          offBudget: m.offBudget,
          inNetWorth: m.inNetWorth,
        }).pipe(act(() => EditMessage.Saved(), { awaitRefresh: false })),
      )
    },
    Saved: ($) => $.run(toastThen("Compte modifié", EditMessage.Closing())),
    Closing: ($) => $.emit({ _tag: "Closed" }),
    Cancelled: ($) => $.emit({ _tag: "Closed" }),
  },
  view: (h, m) =>
    Dialog(h, {
      open: true,
      onClose: EditMessage.Cancelled(),
      title: "Modifier le compte",
      width: 440,
      body: h.form
        .class("flex flex-col gap-3 px-5 py-4")
        .on("submit", EditMessage.Submitted())
        .children(
          Field(h, {
            label: "Nom",
            children: Input(h)
              .value(m.name)
              .on("input", ({ value }) => EditMessage.TypedName({ name: value })),
          }),
          Field(h, {
            label: "Type",
            children: Select(h, {
              id: "kind",
              overlay: m.overlay,
              onOverlay: (overlay) => EditMessage.ChangedOverlay({ overlay }),
              value: m.kind,
              onChange: (kind) => EditMessage.PickedKind({ kind }),
              options: ACCOUNT_KIND_OPTIONS,
            }),
          }),
          SwitchRow(h, {
            label: "Hors budget",
            hint: "Les opérations ne comptent plus dans le budget",
            checked: m.offBudget,
            onChange: (value) => EditMessage.Toggled({ field: "offBudget", value }),
          }),
          SwitchRow(h, {
            label: "Inclus dans la prévision",
            hint: "Son solde compte dans « Fin de mois »",
            checked: m.inForecast,
            onChange: (value) => EditMessage.Toggled({ field: "inForecast", value }),
          }),
          SwitchRow(h, {
            label: "Compté dans le patrimoine",
            hint: "Sinon, il reste suivi à part, sous « Hors patrimoine »",
            checked: m.inNetWorth,
            onChange: (value) => EditMessage.Toggled({ field: "inNetWorth", value }),
          }),
          h.button.attrs({ type: "submit", hidden: "" }),
        ),
      footer: [
        h.span,
        Button(h, { variant: "primary", loading: h.isRunning(UpdateAccount) })
          .on("click", EditMessage.Submitted())
          .children("Enregistrer"),
      ],
    }),
})

// --- Reconcile -----------------------------------------------------------------------

const ReconcileMessage = UiSchema.TaggedEnum({
  TypedStatement: { statement: Schema.String },
  Submitted: {},
  Reconciled: { adjustment: Schema.Number },
  Closing: {},
  Cancelled: {},
})

export const ReconcileDialog = Html.component({
  name: "ReconcileDialog",
  props: Schema.Struct({ account: Account }),
  model: Schema.Struct({ statement: Schema.String }),
  message: ReconcileMessage,
  events: UiSchema.TaggedEnum(Closed),
}).make({
  init: ({ props: { account } }) => ({ statement: amountInput(account.clearedBalance) }),
  update: {
    TypedStatement: ($, { statement }) => $.evolve({ statement }),
    Submitted: ($) => {
      const cents = parseAmount($.model.statement)
      if (cents === null) return $.model
      return $.run(
        ReconcileAccount.make({ id: $.props.account.id, statementBalance: cents }).pipe(
          act((result) => ReconcileMessage.Reconciled({ adjustment: result.adjustment })),
        ),
      )
    },
    Reconciled: ($, { adjustment }) =>
      $.run(toastThen(adjustment === 0 ? "Compte rapproché" : `Compte rapproché · ajustement de ${formatMoney(adjustment)}`, ReconcileMessage.Closing())),
    Closing: ($) => $.emit({ _tag: "Closed" }),
    Cancelled: ($) => $.emit({ _tag: "Closed" }),
  },
  view: (h, m) => {
    const account = h.props.account
    const cents = parseAmount(m.statement)
    const diff = cents === null ? null : cents - account.clearedBalance
    return Dialog(h, {
      open: true,
      onClose: ReconcileMessage.Cancelled(),
      title: `Rapprocher ${account.name}`,
      description: "Saisis le solde de ton relevé bancaire. Les opérations pointées seront verrouillées.",
      width: 440,
      body: h.form
        .class("flex flex-col gap-3 px-5 py-4")
        .on("submit", ReconcileMessage.Submitted())
        .children(
          h.div
            .class("flex justify-between text-muted")
            .children(h.span.children("Solde pointé"), h.span.class("num text-fg").children(formatMoney(account.clearedBalance))),
          h.div
            .class("flex justify-between text-muted")
            .children(h.span.children("Non pointé"), h.span.class("num text-fg").children(formatMoney(account.balance - account.clearedBalance))),
          Field(h, {
            label: "Solde du relevé",
            children: Input(h, "num")
              .attr("autofocus", "")
              .value(m.statement)
              .on("input", ({ value }) => ReconcileMessage.TypedStatement({ statement: value })),
          }),
          h.button.attrs({ type: "submit", hidden: "" }),
        ),
      footer: [
        h.span
          .class("text-[12px] text-muted")
          .children(diff === null ? "Montant invalide" : diff === 0 ? "Tout correspond" : `Écart de ${formatMoney(diff)} : un ajustement sera créé`),
        Button(h, { variant: "primary", disabled: cents === null, loading: h.isRunning(ReconcileAccount) })
          .on("click", ReconcileMessage.Submitted())
          .children("Rapprocher"),
      ],
    })
  },
})

// --- Delete --------------------------------------------------------------------------

const DeleteMessage = UiSchema.TaggedEnum({ Confirmed: {}, Removed: {}, Announced: {}, Cancelled: {} })

const DeleteAccountDialog = Html.component({
  name: "DeleteAccountDialog",
  props: Schema.Struct({ account: Account }),
  model: Schema.Null,
  message: DeleteMessage,
  events: UiSchema.TaggedEnum({ ...Closed, Removed: {} }),
}).make({
  init: () => null,
  update: {
    Confirmed: ($) => $.run(DeleteAccount.make({ id: $.props.account.id }).pipe(act(() => DeleteMessage.Removed(), { awaitRefresh: false }))),
    Removed: ($) => $.run(toastThen("Compte supprimé", DeleteMessage.Announced())),
    Announced: ($) => $.emit({ _tag: "Removed" }),
    Cancelled: ($) => $.emit({ _tag: "Closed" }),
  },
  view: (h) => {
    const account = h.props.account
    const n = account.transactionCount
    return Confirm(h, {
      open: true,
      onClose: DeleteMessage.Cancelled(),
      onConfirm: DeleteMessage.Confirmed(),
      pending: h.isRunning(DeleteAccount),
      title: `Supprimer « ${account.name} »${n === 1 ? " et son opération" : n > 1 ? ` et ses ${count(n, "opération")}` : ""} ?`,
    })
  },
})
