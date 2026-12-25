import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component } from "effect/ui"
import { Html, HtmlSubscription } from "effect/ui/html"
import { accountActions, AccountDialogs } from "#components/account-dialogs"
import { AppContext } from "#components/app-context"
import { focusRef } from "#components/dom"
import { MoreHorizontal, Plus, Sparkles, Trash2 } from "#components/icons"
import { shortcutBlocked } from "#components/keys"
import { Confirm, Menu, Overlay } from "#components/overlays"
import { CategoryPicker, dataOf } from "#components/pickers"
import { ScheduleDialog } from "#components/schedule-dialog"
import { openEntry, PageHeader } from "#components/shell"
import { toast, undoToast } from "#components/toast"
import { deletedMessage, editedMessage, RuleFromTransactionDialog, TransactionEditor } from "#components/transaction-editor"
import { categoryNameOf, deletedRowIds, needsCategory, payeeInputOf, payeeValueOf, recordedMessage } from "#components/transactions"
import { Button, EmptyState, ErrorState, IconButton, RemovableChip, SearchInput, SkeletonRows } from "#components/ui"
import {
  act,
  CreateTransaction,
  DeleteTransactions,
  fire,
  PostSchedule,
  RefreshData,
  SetAccountClosed,
  SetTransactionsCategory,
  SetTransactionsCleared,
  SkipSchedule,
  SuggestCategories,
  UpdateTransaction,
} from "#data/commands"
import { GetAccounts, GetAiStatus, GetCategories, GetForecast, GetScheduledRows, ListTransactions } from "#data/queries"
import type { TxPage, TxRow } from "#data/types"
import { formatMonthLong } from "#domain/dates"
import { parseAmount } from "#domain/money"
import { count } from "#domain/text"
import { AppNavigation } from "#navigation"
import { accountSummary, accountSwitcher, furtherSchedules, mobileAccountSummary } from "./account-summary.ts"
import { CONFIDENT, ruleCandidate } from "./actions.ts"
import { interleave, isFiltered, scheduledFilterOf, txFilterOf } from "./filter.ts"
import { ActiveCell, RegisterDialog, RegisterMessage, SearchField, Suggestion, Swipe } from "./messages.ts"
import { mobileList, swipeWidth } from "./mobile-list.ts"
import { type Line, type RowContext, transactionTable } from "./transaction-table.ts"

type H = Html.H<RegisterMessage>

const RuleOffer = Schema.NullOr(
  Schema.Struct({ payeeName: Schema.NullOr(Schema.String), importedPayee: Schema.NullOr(Schema.String), categoryId: Schema.String }),
)

const RegisterModel = Schema.Struct({
  /** The search as typed; the list follows it after a pause. */
  text: Schema.String,
  /** Ids of selected operations: those no longer shown don't count. */
  selected: Schema.Array(Schema.String),
  /** Split operations whose lines are shown. */
  expanded: Schema.Array(Schema.String),
  overlay: Overlay,
  cell: ActiveCell,
  dialog: RegisterDialog,
  /** Edits the server did not save, each shown once no other dialog is open. */
  failed: Schema.Array(RegisterDialog),
  suggestions: Schema.Array(Suggestion),
  /** How many groups of accepted suggestions still wait for the server. */
  accepting: Schema.Number,
  accepted: Schema.Array(Suggestion),
  /** A payee rule offered after accepting suggestions that agree. */
  ruleOffer: RuleOffer,
  swipe: Swipe,
})

const RegisterProps = Schema.Struct({
  /** "all" for the operations of every account. */
  accountId: Schema.String,
  categoryId: Schema.optional(Schema.String),
  month: Schema.optional(Schema.String),
  uncategorized: Schema.optional(Schema.Boolean),
  q: Schema.optional(Schema.String),
})
type RegisterProps = typeof RegisterProps.Type

type TxResult = AsyncResult.AsyncResult<{ readonly items: ReadonlyArray<TxRow>; readonly pages: ReadonlyArray<TxPage> }, unknown>

const rowsOf = (result: TxResult) => dataOf(result)?.items ?? []

const deleteRows = (ids: ReadonlyArray<string>, rows: ReadonlyArray<TxRow>) =>
  DeleteTransactions.make({ ids, hide: deletedRowIds(ids, rows) }).pipe(
    act(({ undoId }) => RegisterMessage.DeletedDone({ undoId, count: ids.length }), { awaitRefresh: false }),
  )

const childrenOf = (result: TxResult): Readonly<Record<string, ReadonlyArray<TxRow>>> =>
  Object.assign({}, ...(dataOf(result)?.pages ?? []).map((page) => page.children))

/** An operation on screen, a split line included. */
const findRow = (result: TxResult, id: string) =>
  rowsOf(result).find((r) => r.id === id) ??
  Object.values(childrenOf(result))
    .flat()
    .find((r) => r.id === id)

const visibleSelection = (result: TxResult, selected: ReadonlyArray<string>) => {
  const visible = new Set(rowsOf(result).map((r) => r.id))
  return selected.filter((id) => visible.has(id))
}

const sameFilters = (a: RegisterProps, b: RegisterProps) =>
  a.categoryId === b.categoryId && a.month === b.month && a.uncategorized === b.uncategorized && a.accountId === b.accountId

/** Closes the dialog on the next edit to show again, if any. */
const nextDialog = ({ failed }: Pick<typeof RegisterModel.Type, "failed">) => ({ dialog: failed[0] ?? null, failed: failed.slice(1) })

/** Rows from the end of what is loaded where the next page starts loading. */
const LOAD_AHEAD = 40

export const RegisterPage = Html.component({
  name: "RegisterPage",
  props: RegisterProps,
  model: RegisterModel,
  message: RegisterMessage,
  reads: { app: AppContext },
  queries: {
    accounts: { query: GetAccounts, args: () => ({}) },
    categories: { query: GetCategories, args: () => ({}) },
    txs: { query: ListTransactions, args: ($) => txFilterOf($.props.accountId, { ...$.props, q: $.model.text }), debounce: "250 millis" },
    // Schedules due soon read as forecast lines among the operations, unless the list is filtered.
    scheduled: {
      query: GetScheduledRows,
      args: ($) => (isFiltered($.props) || $.model.text.trim() ? undefined : scheduledFilterOf($.props.accountId)),
    },
    forecast: { query: GetForecast, args: ($) => ($.props.accountId === "all" ? undefined : { accountId: $.props.accountId }) },
    ai: { query: GetAiStatus, args: () => ({}) },
  },
}).make({
  init: ($) => ({
    text: $.props.q ?? "",
    selected: [],
    expanded: [],
    overlay: null,
    cell: null,
    dialog: null,
    failed: [],
    suggestions: [],
    accepting: 0,
    accepted: [],
    ruleOffer: null,
    swipe: null,
  }),
  onPropsChange: (props, previous) => (sameFilters(props, previous) ? undefined : RegisterMessage.ChangedFilters()),
  update: {
    TypedSearch: ($, { text }) => $.evolve({ text, selected: [] }),
    FocusedSearch: ($) => $.run(focusRef(SearchField)),
    RemovedFilter: ($, { filter }) => {
      const { accountId, ...search } = $.props
      const { [filter]: _removed, ...kept } = search
      return $.run(AppNavigation.Register.push({ params: { accountId }, search: kept }).pipe(Command.asNoop))
    },
    ClearedSearch: ($) => {
      const { accountId, ...search } = $.props
      const cleared = $.evolve({ text: "", selected: [] }).run(focusRef(SearchField))
      return isFiltered(search) ? cleared.run(AppNavigation.Register.push({ params: { accountId }, search: {} }).pipe(Command.asNoop)) : cleared
    },
    ChangedFilters: ($) => $.evolve({ selected: [], suggestions: [], overlay: null }),
    ToggledRow: ($, { id, checked }) =>
      $.evolve({ selected: checked ? [...$.model.selected.filter((s) => s !== id), id] : $.model.selected.filter((s) => s !== id) }),
    ToggledAll: ($, { checked }) => $.evolve({ selected: checked ? rowsOf($.queries.txs).map((r) => r.id) : [] }),
    ClearedSelection: ($) => $.evolve({ selected: [] }),
    ToggledExpanded: ($, { id }) =>
      $.evolve({ expanded: $.model.expanded.includes(id) ? $.model.expanded.filter((e) => e !== id) : [...$.model.expanded, id] }),
    ChangedOverlay: ($, { overlay }) => $.evolve({ overlay }),
    // The row's actions button opens its menu as it mounts it; it stays mounted once closed, so
    // that the focus goes back to it.
    ActivatedCell: ($, { cell }) => $.evolve(cell?.field === "menu" ? { cell, overlay: { id: `menu:${cell.id}`, sub: null } } : { cell }),
    OpenedCell: ($) => ($.model.cell?.opening ? $.evolve({ cell: { ...$.model.cell, opening: false } }) : $.model),
    OpenedDialog: ($, { dialog }) => $.evolve({ dialog, overlay: null, swipe: null }),
    ClosedDialog: ($) => $.evolve(nextDialog($.model)),
    Scrolled: ($, { last, atEnd }) => {
      const data = dataOf($.queries.txs)
      if (!data || data.more._tag !== "Available") return $.model
      return atEnd || last >= data.items.length - LOAD_AHEAD ? $.loadMore("txs") : $.model
    },
    LoadedMore: ($) => $.loadMore("txs"),

    ChangedPayee: ($, { id, payee }) => {
      const tx = findRow($.queries.txs, id)
      if (!tx) return $.model
      // Only an existing payee shows at once: a new one has no id yet, and a transfer adds or removes its mirror operation.
      const show = payee.kind === "id" && !tx.transferAccountId ? { payeeId: payee.id, payeeName: payee.name } : undefined
      return $.run(fire(UpdateTransaction.make({ id, payee: payeeInputOf(payee), ...(show ? { show } : {}) })))
    },
    ChangedCategory: ($, { id, categoryId }) => {
      const categoryName = categoryNameOf(dataOf($.queries.categories) ?? [], categoryId)
      return $.run(fire(UpdateTransaction.make({ id, categoryId, show: { categoryId, categoryName } })))
    },
    ChangedAmount: ($, { id, text }) => {
      const tx = findRow($.queries.txs, id)
      const amount = parseAmount(text)
      if (!tx || amount === null || amount === tx.amount) return $.model
      return $.run(fire(UpdateTransaction.make({ id, amount, show: { amount } })))
    },
    ChangedDate: ($, { id, day }) =>
      // A date in the future turns the operation into a schedule: it leaves the register on the refetch.
      $.run(
        UpdateTransaction.make({ id, date: day, ...(day <= $.reads.app.today ? { show: { date: day } } : {}) }).pipe(
          act((recorded) =>
            recorded.kind === "schedule"
              ? RegisterMessage.Toasted({ message: recordedMessage(recorded, "", "Opération transformée en échéance du") })
              : Component.noop,
          ),
        ),
      ),
    ToggledCleared: ($, { id }) => {
      const tx = findRow($.queries.txs, id)
      if (!tx || tx.reconciled) return $.evolve({ swipe: null })
      return $.evolve({ swipe: null }).run(fire(SetTransactionsCleared.make({ ids: [id], cleared: !tx.cleared })))
    },
    Duplicated: ($, { id }) => {
      const tx = findRow($.queries.txs, id)
      if (!tx) return $.model
      return $.run(
        CreateTransaction.make({
          accountId: tx.accountId,
          date: $.reads.app.today,
          amount: tx.amount,
          payee: payeeInputOf(payeeValueOf(tx)),
          categoryId: tx.categoryId,
          notes: tx.notes,
        }).pipe(act(() => RegisterMessage.Toasted({ message: "Opération dupliquée" }))),
      )
    },
    Deleted: ($, { ids }) => $.evolve({ swipe: null }).run(deleteRows(ids, rowsOf($.queries.txs))),
    DeletedFromEditor: ($, { id }) => $.evolve(nextDialog($.model)).run(deleteRows([id], rowsOf($.queries.txs))),
    SubmittedEditor: ($, { change, draft }) =>
      $.evolve(nextDialog($.model)).run(
        UpdateTransaction.make(change).pipe(
          Command.match({
            onSuccess: (recorded) => RegisterMessage.Toasted({ message: editedMessage(recorded) }),
            onFailure: () => RegisterMessage.FailedEditor({ id: change.id, draft }),
          }),
        ),
      ),
    FailedEditor: ($, { id, draft }) => {
      const failed = [...$.model.failed, { kind: "retry", id, key: crypto.randomUUID(), draft } as const]
      return $.evolve($.model.dialog === null ? nextDialog({ failed }) : { failed })
    },
    DeletedDone: ($, { undoId, count: n }) => $.evolve({ selected: [] }).run(undoToast(deletedMessage(n), undoId)),

    BulkCategory: ($, { categoryId }) => {
      const ids = visibleSelection($.queries.txs, $.model.selected)
      const categoryName = categoryNameOf(dataOf($.queries.categories) ?? [], categoryId)
      return $.run(
        SetTransactionsCategory.make({ ids, categoryId, categoryName }).pipe(act(() => RegisterMessage.BulkDone({ message: "Catégorie appliquée" }))),
      )
    },
    BulkCleared: ($, { cleared }) =>
      $.run(
        SetTransactionsCleared.make({ ids: visibleSelection($.queries.txs, $.model.selected), cleared }).pipe(
          act(() => RegisterMessage.BulkDone({ message: null })),
        ),
      ),
    BulkDone: ($, { message }) => {
      const next = $.evolve({ selected: [] })
      return message === null ? next : next.run(toast(message))
    },

    // An overdue occurrence is booked on its due day, one not due yet on today.
    PostedSchedule: ($, { scheduleId }) =>
      $.evolve({ overlay: null }).run(
        PostSchedule.make({ id: scheduleId, today: $.reads.app.today }).pipe(
          act(() => RegisterMessage.Toasted({ message: "Opération enregistrée" }), { awaitRefresh: false }),
        ),
      ),
    ConfirmedSkip: ($, { scheduleId }) =>
      $.evolve({ dialog: null }).run(
        SkipSchedule.make({ id: scheduleId, today: $.reads.app.today }).pipe(
          act(() => RegisterMessage.Toasted({ message: "Échéance passée" }), { awaitRefresh: false }),
        ),
      ),

    AskedSuggestions: ($) => {
      const ids = rowsOf($.queries.txs)
        .filter(needsCategory)
        .map((r) => r.id)
      return $.evolve({ ruleOffer: null }).run(
        SuggestCategories.make({ ids }).pipe(
          act(
            ({ suggestions }) =>
              RegisterMessage.GotSuggestions({
                suggestions: suggestions.map(({ transactionId, categoryId, confidence }) => ({ transactionId, categoryId, confidence })),
              }),
            { awaitRefresh: false },
          ),
        ),
      )
    },
    GotSuggestions: ($, { suggestions }) => {
      const next = $.evolve({ suggestions })
      return suggestions.length === 0 ? next.run(toast("Aucune suggestion pour ces opérations.")) : next
    },
    // Grouped by category so that accepting 300 rows is a handful of bulk updates, not 300 calls.
    Accepted: ($, { ids }) => {
      const wanted = new Set(ids)
      const accepted = $.model.suggestions.filter((s) => wanted.has(s.transactionId))
      if (accepted.length === 0) return $.model
      const groups = new Map<string, Array<string>>()
      for (const s of accepted) groups.set(s.categoryId, [...(groups.get(s.categoryId) ?? []), s.transactionId])
      const categories = dataOf($.queries.categories) ?? []
      return $.evolve({
        suggestions: $.model.suggestions.filter((s) => !wanted.has(s.transactionId)),
        accepting: $.model.accepting + groups.size,
        accepted: [...$.model.accepted, ...accepted],
        ruleOffer: null,
      }).run(
        ...[...groups].map(([categoryId, txIds]) =>
          SetTransactionsCategory.make({ ids: txIds, categoryId, categoryName: categoryNameOf(categories, categoryId) }).pipe(
            Command.match({ onSuccess: () => RegisterMessage.AcceptedGroup(), onFailure: () => RegisterMessage.AcceptedGroup() }),
          ),
        ),
      )
    },
    AcceptedGroup: ($) => {
      const accepting = Math.max(0, $.model.accepting - 1)
      if (accepting > 0) return $.evolve({ accepting })
      const accepted = $.model.accepted
      const done = $.evolve({ accepting, accepted: [] })
      if (accepted.length < 2) return done
      return done.evolve({ ruleOffer: ruleCandidate(accepted, rowsOf($.queries.txs)) }).run(toast(`${accepted.length} opérations catégorisées`))
    },
    Dismissed: ($, { id }) => $.evolve({ suggestions: $.model.suggestions.filter((s) => s.transactionId !== id) }),
    ClearedSuggestions: ($) => $.evolve({ suggestions: [], ruleOffer: null }),

    SwipeStarted: ($, { id, x, y }) => {
      const current = $.model.swipe
      const base = current?.id === id ? current.offset : 0
      return $.evolve({ swipe: { id, offset: base, startX: x, startY: y, base, dragging: true } })
    },
    SwipeMoved: ($, { x, y }) => {
      const swipe = $.model.swipe
      const tx = swipe ? findRow($.queries.txs, swipe.id) : undefined
      if (!swipe || !tx) return $.model
      const dx = x - swipe.startX
      if (Math.abs(dx) < Math.abs(y - swipe.startY)) return $.model
      return $.evolve({ swipe: { ...swipe, offset: Math.max(-swipeWidth(tx), Math.min(0, swipe.base + dx)) } })
    },
    SwipeEnded: ($) => {
      const swipe = $.model.swipe
      const tx = swipe ? findRow($.queries.txs, swipe.id) : undefined
      if (!swipe || !tx) return $.evolve({ swipe: null })
      const width = swipeWidth(tx)
      return $.evolve({ swipe: swipe.offset < -width / 2 ? { ...swipe, offset: -width, dragging: false } : null })
    },
    TappedRow: ($, { id }) => {
      const swipe = $.model.swipe
      // The tap that ends a swipe opens nothing; one on a row pushed aside closes it.
      if (swipe && (swipe.offset !== 0 || swipe.base !== 0)) return swipe.dragging ? $.model : $.evolve({ swipe: null })
      return $.evolve({ swipe: null, dialog: { kind: "edit", id } })
    },

    SetAccountClosed: ($, { id, closed }) =>
      $.evolve({ overlay: null }).run(SetAccountClosed.make({ id, closed }).pipe(act(() => RegisterMessage.Toasted({ message: "Compte mis à jour" })))),
    RemovedAccount: ($) => $.evolve({ dialog: null }).run(AppNavigation.Accounts.push().pipe(Command.asNoop)),
    AddedTransaction: ($) => $.run(openEntry($.props.accountId === "all" ? {} : { accountId: $.props.accountId })),
    Toasted: ($, { message }) => $.run(toast(message)),
    Retried: ($) => $.run(RefreshData.make({ kinds: ["transactions", "schedules"] }).pipe(Command.asNoop)),
  },
  subscriptions: () => [
    HtmlSubscription.onDocument("keydown", (key) => (key.key === "/" && !shortcutBlocked(key) ? RegisterMessage.FocusedSearch() : undefined), {
      preventDefault: true,
    }),
  ],
  view: (h, m) => {
    const props = h.props
    const { today, mobile } = h.reads.app
    const all = props.accountId === "all"
    const accounts = dataOf(h.queries.accounts) ?? []
    const account = accounts.find((a) => a.id === props.accountId)
    const categories = dataOf(h.queries.categories) ?? []
    const names = new Map(categories.flatMap((g) => g.categories.map((c) => [c.id, c.name] as const)))
    const forecast = dataOf(h.queries.forecast)
    const result = h.queries.txs
    const data = dataOf(result)
    const rows = data?.items ?? []
    const children = childrenOf(result)
    const total = data?.pages[0]?.total ?? 0
    const filtered = isFiltered(props)
    const scheduled = filtered || m.text.trim() ? [] : (dataOf(h.queries.scheduled)?.rows ?? [])
    const selected = visibleSelection(result, m.selected)
    const suggestions = new Map(m.suggestions.map((s) => [s.transactionId, s]))
    const candidates = rows.filter(needsCategory)
    const pending = candidates.flatMap((r) => suggestions.get(r.id) ?? [])
    const aiReady = Boolean(dataOf(h.queries.ai)?.classification) && candidates.length > 0
    const expanded = new Set(m.expanded)
    const lines = interleave<Line>(
      rows,
      scheduled,
      (tx) =>
        tx.isParent && expanded.has(tx.id)
          ? [{ kind: "tx", tx }, ...(children[tx.id] ?? []).map((child): Line => ({ kind: "split", tx: child }))]
          : [{ kind: "tx", tx }],
      (row) => ({ kind: "scheduled", row }),
    )
    const ctx: RowContext = {
      today,
      overlay: m.overlay,
      cell: m.cell,
      suggestions,
      categoryName: (id) => names.get(id),
      accountName: (id) => accounts.find((a) => a.id === id)?.name ?? "",
    }
    const onOverlay = (overlay: Overlay) => RegisterMessage.ChangedOverlay({ overlay })
    const search = SearchInput(h, {
      ...(mobile ? {} : { shortcut: "/" }),
      class: "max-md:h-[44px] max-md:border-none max-md:bg-subtle",
      wrapperClass: "w-[280px] max-md:w-full",
    })
    const filterChip = (label: string, filter: "categoryId" | "month" | "uncategorized") =>
      RemovableChip(h, { removeLabel: `Retirer le filtre ${label}`, onRemove: RegisterMessage.RemovedFilter({ filter }), children: label })

    return h.div.class("contents").children(
      PageHeader(h, {
        title: mobile ? accountSwitcher(h, { current: props.accountId, accounts, overlay: m.overlay, onOverlay }) : "Comptes",
        crumb: mobile ? null : all ? "Toutes les opérations" : (account?.name ?? "Compte"),
        class: mobile ? "hero" : "",
        below: mobile && account ? mobileAccountSummary(h, account, forecast) : null,
        right: [
          Button(h, { variant: "primary", icon: Plus, class: "max-md:hidden" }).on("click", RegisterMessage.AddedTransaction()).children("Opération"),
          account
            ? Button(h, { class: "max-md:hidden" })
                .on("click", RegisterMessage.OpenedDialog({ dialog: { kind: "account", state: { kind: "reconcile", id: account.id, account } } }))
                .children("Rapprocher")
            : null,
          account
            ? Menu(h, {
                id: "account-actions",
                overlay: m.overlay,
                onOverlay,
                trigger: IconButton(h, { label: "Actions du compte", icon: MoreHorizontal }),
                items: accountActions<RegisterMessage>(account, {
                  open: (kind, account) => RegisterMessage.OpenedDialog({ dialog: { kind: "account", state: { kind, id: account.id, account } } }),
                  setClosed: (id, closed) => RegisterMessage.SetAccountClosed({ id, closed }),
                }),
              })
            : null,
        ],
      }),
      account && !mobile ? accountSummary(h, account, forecast) : null,
      h.div.class("flex flex-wrap items-center gap-2 border-b border-line px-5 py-2 max-md:border-none max-md:pt-3").children(
        search.wrap(
          search.input
            .ref(SearchField)
            .attrs({ placeholder: "Rechercher", "aria-label": "Rechercher une opération" })
            .value(m.text)
            .on("input", ({ value }) => RegisterMessage.TypedSearch({ text: value })),
        ),
        props.categoryId ? filterChip(`Catégorie : ${names.get(props.categoryId) ?? "…"}`, "categoryId") : null,
        props.month ? filterChip(formatMonthLong(props.month), "month") : null,
        props.uncategorized ? filterChip("À catégoriser", "uncategorized") : null,
        aiReady && pending.length === 0
          ? Button(h, { size: "sm", icon: Sparkles, loading: h.isRunning(SuggestCategories) })
              .on("click", RegisterMessage.AskedSuggestions())
              .children("Suggérer des catégories")
          : null,
        data ? h.span.class("ml-auto text-[12px] text-faint max-md:hidden").children(count(total, "opération")) : null,
      ),
      selected.length > 0
        ? bulkBar(h, selected, rows)
        : pending.length > 0
          ? suggestionsBar(h, pending, h.isRunning(SetTransactionsCategory))
          : m.ruleOffer
            ? ruleOfferBar(h, m.ruleOffer)
            : null,
      !data
        ? AsyncResult.isFailure(result)
          ? ErrorState(h, { onRetry: RegisterMessage.Retried(), class: "px-5 py-6" })
          : SkeletonRows(h, { rows: 14 })
        : rows.length === 0 && scheduled.length === 0
          ? filtered || m.text.trim()
            ? EmptyState(h, {
                title: "Aucune opération ne correspond.",
                action: Button(h)
                  .on("click", RegisterMessage.ClearedSearch())
                  .children(filtered ? "Effacer la recherche et les filtres" : "Effacer la recherche"),
              })
            : EmptyState(h, {
                title: "Aucune opération sur ce compte.",
                action: Button(h, { variant: "primary" }).on("click", RegisterMessage.AddedTransaction()).children("Ajouter"),
              })
          : mobile
            ? h.div
                .class("contents")
                .children(
                  account && !filtered && !m.text.trim() ? furtherSchedules(h, account, forecast) : null,
                  mobileList(h, { lines, swipe: m.swipe, ctx, showAccount: all }),
                )
            : transactionTable(h, {
                lines,
                rows,
                childrenByParent: children,
                showAccount: all,
                showBalance: rows[0] !== undefined && rows[0].balance !== null,
                selected: new Set(selected),
                expanded,
                ctx,
              }),
      data && data.more._tag !== "End"
        ? h.div.class("flex justify-center py-4").children(
            Button(h, { variant: "ghost", loading: data.more._tag === "Loading" })
              .on("click", RegisterMessage.LoadedMore())
              .children(`Afficher plus (${count(Math.max(0, total - rows.length), "restante")})`),
          )
        : null,
      dialogView(h, m.dialog, { result, today, accountId: props.accountId, accounts }),
    )
  },
})

const bulkBar = (h: H, ids: ReadonlyArray<string>, rows: ReadonlyArray<TxRow>) => {
  const chosen = new Set(ids)
  const allCleared = rows.filter((r) => chosen.has(r.id)).every((r) => r.cleared)
  return h.div.class("sticky top-[60px] z-20 flex items-center gap-2 border-b border-line bg-accent-soft px-5 py-2").children(
    h.span.class("font-medium").children(count(ids.length, "sélectionnée")),
    CategoryPicker(h, {
      key: "bulk-category",
      props: { value: null, placeholder: "Catégoriser…", class: "w-[200px]" },
      onEmit: ({ value }) => RegisterMessage.BulkCategory({ categoryId: value }),
    }),
    Button(h, { size: "sm" })
      .on("click", RegisterMessage.BulkCleared({ cleared: !allCleared }))
      .children(allCleared ? "Dépointer" : "Pointer"),
    Button(h, { size: "sm", variant: "danger", icon: Trash2, loading: h.isRunning(DeleteTransactions) })
      .on("click", RegisterMessage.Deleted({ ids }))
      .children("Supprimer"),
    Button(h, { size: "sm", variant: "ghost", class: "ml-auto" }).on("click", RegisterMessage.ClearedSelection()).children("Annuler"),
  )
}

const suggestionsBar = (h: H, pending: ReadonlyArray<Suggestion>, accepting: boolean) => {
  const confident = pending.filter((p) => p.confidence >= CONFIDENT)
  return h.div.class("flex flex-wrap items-center gap-2 border-b border-line bg-accent-soft px-5 py-2").children(
    h.span.children(count(pending.length, "suggestion"), h.span.class("text-muted").children(" · relis-les dans la colonne Catégorie")),
    Button(h, { size: "sm", variant: "primary", class: "ml-auto", disabled: confident.length === 0, loading: accepting })
      .on("click", RegisterMessage.Accepted({ ids: confident.map((s) => s.transactionId) }))
      .children(`Accepter ≥ ${CONFIDENT * 100} % (${confident.length})`),
    Button(h, { size: "sm", variant: "ghost" }).on("click", RegisterMessage.ClearedSuggestions()).children("Ignorer"),
  )
}

/** After accepting suggestions that agree on a payee, offers to make it a rule. */
const ruleOfferBar = (h: H, offer: NonNullable<typeof RuleOffer.Type>) =>
  h.div.class("flex flex-wrap items-center gap-2 border-b border-line bg-accent-soft px-5 py-2").children(
    h.span.children(`Toujours catégoriser « ${offer.payeeName ?? offer.importedPayee ?? ""} » ainsi ?`),
    Button(h, { size: "sm", variant: "primary", class: "ml-auto" })
      .on("click", RegisterMessage.OpenedDialog({ dialog: { kind: "ruleDraft", ...offer } }))
      .children(`Règle pour « ${offer.payeeName ?? offer.importedPayee ?? ""} »`),
    Button(h, { size: "sm", variant: "ghost" }).on("click", RegisterMessage.ClearedSuggestions()).children("Ignorer"),
  )

const dialogView = (
  h: H,
  dialog: RegisterDialog,
  data: {
    readonly result: TxResult
    readonly today: string
    readonly accountId: string
    readonly accounts: Parameters<typeof AccountDialogs>[1]["accounts"]
  },
) => {
  if (dialog === null) return null
  const closed = () => RegisterMessage.ClosedDialog()
  switch (dialog.kind) {
    case "skip":
      return Confirm(h, {
        key: `skip:${dialog.scheduleId}`,
        open: true,
        onClose: RegisterMessage.ClosedDialog(),
        onConfirm: RegisterMessage.ConfirmedSkip({ scheduleId: dialog.scheduleId }),
        title: `Passer l'échéance « ${dialog.name} » ?`,
        confirmLabel: "Passer",
        tone: "primary",
      })
    case "account":
      return AccountDialogs(h, {
        state: dialog.state,
        accounts: data.accounts,
        today: data.today,
        onClose: RegisterMessage.ClosedDialog(),
        onRemoved: () => RegisterMessage.RemovedAccount(),
      })
    case "ruleDraft":
      return RuleFromTransactionDialog(h, {
        key: `rule-draft:${dialog.payeeName ?? dialog.importedPayee ?? ""}`,
        props: { payeeName: dialog.payeeName, importedPayee: dialog.importedPayee, categoryId: dialog.categoryId },
        onEmit: closed,
      })
  }
  const tx = findRow(data.result, dialog.id)
  if (!tx) return null
  switch (dialog.kind) {
    case "edit":
    case "retry":
      return TransactionEditor(h, {
        key: dialog.kind === "retry" ? `retry:${dialog.key}` : `edit:${tx.id}`,
        props: {
          tx,
          splits: childrenOf(data.result)[tx.id] ?? null,
          today: data.today,
          ...(dialog.kind === "retry" ? { draft: dialog.draft } : {}),
        },
        onEmit: (event) =>
          event._tag === "Deleting"
            ? RegisterMessage.DeletedFromEditor({ id: tx.id })
            : event._tag === "Submitted"
              ? RegisterMessage.SubmittedEditor({ change: event.change, draft: event.draft })
              : closed(),
      })
    case "schedule":
      return ScheduleDialog(h, {
        key: `schedule:${tx.id}`,
        props: {
          schedule: null,
          initial: {
            name: tx.payeeName ?? "",
            payee: payeeValueOf(tx),
            accountId: data.accountId === "all" ? tx.accountId : data.accountId,
            categoryId: tx.categoryId,
            amount: tx.amount,
            startDate: tx.date,
          },
        },
        onEmit: closed,
      })
  }
}
