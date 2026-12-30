import { Effect, Layer, Schema } from "effect"
import { Command, Component, UiRpc } from "effect/ui"
import { dto } from "#domain/rpc"
import { AppRpcs } from "#domain/rpcs/AppRpcs"
import { writes } from "#domain/written"
import { withAdvancedSchedule } from "#lib/advanced-schedule"
import { withBudgetChanges } from "#lib/budget-changes"
import { withNewRow } from "#lib/new-transaction-row"
import type { BudgetMonthDto, MoveTarget } from "#server/services/budget"
import type { TxPage, TxRow } from "#server/services/transactions"
import { failureMessage, Toasts, UndoToast } from "#components/toast"
import type { Written } from "#domain/written"
import { Api } from "./Api.ts"
import { DataCommands } from "./data-commands.ts"
import type { RuleAction, RuleCondition, RuleConditionsOp } from "#domain/rules"
import { GetAccounts, GetBudgetMonth, GetCategories, GetDashboards, GetRules, GetScheduledRows, GetSchedules, ListTransactions } from "./queries.ts"

const rpc = { group: AppRpcs, client: Api } as const

/**
 * Runs a server action from an `update`. `Api` already toasts a failure, so only the success
 * becomes a message. That message waits for the data the action changed to be refetched (up to
 * 5 seconds), so a dialog that closes on it never shows the old data: pass `awaitRefresh: false`
 * for a form used several times in a row, which should neither wait nor stay pending.
 */
export const act =
  <A, M>(onSuccess: (value: A) => M, options: { readonly awaitRefresh?: boolean } = {}) =>
  <E, R>(command: Command.Unmatched<A, E, R, "Effect">) =>
    (Command.afterRefetch(command as never, options.awaitRefresh === false ? 0 : "5 seconds") as typeof command).pipe(
      Command.match({ onSuccess, onFailure: () => Component.noop }),
    )

/** Runs a server action whose success needs no message. */
export const fire = <A, E, R>(command: Command.Unmatched<A, E, R, "Effect">) =>
  command.pipe(Command.match({ onSuccess: () => Component.noop, onFailure: () => Component.noop }))

// --- Optimistic patches -------------------------------------------------------------

/**
 * Shows an edit on the register rows at once. The refetch that follows the write replaces them with
 * the server's version, which also brings what the patch leaves stale (running balances, order by date).
 */
const patchTransactionRows = (ids: ReadonlyArray<string>, patch: Partial<TxRow>) => {
  const wanted = new Set(ids)
  const apply = (rows: ReadonlyArray<TxRow>) => rows.map((row) => (wanted.has(row.id) ? { ...row, ...patch } : row))
  return ListTransactions.patchAll((page): TxPage => ({
    ...page,
    rows: apply(page.rows),
    children: Object.fromEntries(Object.entries(page.children).map(([parent, rows]) => [parent, apply(rows)])),
  }))
}

/** Takes deleted operations off the registers at once, with their split lines. */
const removeTransactionRows = (ids: ReadonlyArray<string>) => {
  const gone = new Set(ids)
  return ListTransactions.patchAll((page): TxPage => ({
    ...page,
    rows: page.rows.filter((row) => !gone.has(row.id)),
    children: Object.fromEntries(Object.entries(page.children).filter(([parent]) => !gone.has(parent))),
  }))
}

/**
 * Takes the occurrence a schedule just booked or skipped off the registers at once; its next one
 * shown there, if any, becomes the one to act on.
 */
const removeScheduledRow = (scheduleId: string) =>
  GetScheduledRows.patchAll((data) => {
    const rows = data.rows.filter((row) => !(row.scheduleId === scheduleId && row.next))
    // Newest first: the last remaining row of the schedule is its next occurrence.
    const following = rows.findLastIndex((row) => row.scheduleId === scheduleId)
    return { ...data, rows: rows.map((row, i) => (i === following ? { ...row, next: true } : row)) }
  })

/** Moves a schedule on to its next occurrence, on the registers and the schedules page. */
const advanceSchedule = (id: string, today: string) => [
  removeScheduledRow(id),
  GetSchedules.patch({}, (schedules) => withAdvancedSchedule(schedules, id, today)),
]

const patchBudget = (month: string, changesOf: (budget: BudgetMonthDto) => ReadonlyMap<string, number>) =>
  GetBudgetMonth.patch({ month }, (budget) => withBudgetChanges(budget, changesOf(budget)))

const moveChanges = (move: { readonly from: MoveTarget; readonly to: MoveTarget; readonly amount: number }) => {
  const changes = new Map<string, number>()
  if (move.from.kind === "category") changes.set(move.from.id, -move.amount)
  if (move.to.kind === "category") changes.set(move.to.id, (changes.get(move.to.id) ?? 0) + move.amount)
  return changes
}

/** Shows categories in their new order inside their groups at once, in the settings and on every budget month loaded. */
const patchCategoryOrder = (order: ReadonlyArray<{ readonly groupId: string; readonly categoryIds: ReadonlyArray<string> }>) => {
  const rank = new Map(order.flatMap((g) => g.categoryIds.map((id, i) => [id, i] as const)))
  const groupRank = new Map(order.map((g, i) => [g.groupId, i] as const))
  const sorted = <C extends { readonly id: string }>(categories: ReadonlyArray<C>) =>
    categories.toSorted((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0))
  const sortedGroups = <G extends { readonly id: string; readonly categories: ReadonlyArray<{ readonly id: string }> }>(groups: ReadonlyArray<G>) =>
    groups.toSorted((a, b) => (groupRank.get(a.id) ?? 0) - (groupRank.get(b.id) ?? 0)).map((g) => ({ ...g, categories: sorted(g.categories) }))
  return [GetCategories.patch({}, (tree) => sortedGroups(tree)), GetBudgetMonth.patchAll((budget) => ({ ...budget, groups: sortedGroups(budget.groups) }))]
}

const Row = dto<TxRow>()
const RowPatch = dto<Partial<TxRow>>()

// --- Accounts ----------------------------------------------------------------------

export class CreateAccount extends UiRpc.CommandService<CreateAccount>()("data/CreateAccount", {
  ...rpc,
  tag: "CreateAccount",
  invalidates: () => writes("accounts", "transactions"),
}) {}
export class UpdateAccount extends UiRpc.CommandService<UpdateAccount>()("data/UpdateAccount", {
  ...rpc,
  tag: "UpdateAccount",
  invalidates: () => writes("accounts", "transactionCategories"),
}) {}
export class SetAccountClosed extends UiRpc.CommandService<SetAccountClosed>()("data/SetAccountClosed", {
  ...rpc,
  tag: "SetAccountClosed",
  invalidates: () => writes("accounts"),
}) {}
export class DeleteAccount extends UiRpc.CommandService<DeleteAccount>()("data/DeleteAccount", {
  ...rpc,
  tag: "DeleteAccount",
  invalidates: () => writes("everything"),
}) {}
export class ReorderAccounts extends UiRpc.CommandService<ReorderAccounts>()("data/ReorderAccounts", {
  ...rpc,
  tag: "ReorderAccounts",
  mode: "queue",
  invalidates: () => writes("accounts"),
  // At once, so that a second click moves from the new position rather than the old one.
  optimistic: ({ ids }) => {
    const rank = new Map(ids.map((id, i) => [id, i]))
    return [GetAccounts.patch({}, (accounts) => accounts.toSorted((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0)))]
  },
}) {}
export class ReconcileAccount extends UiRpc.CommandService<ReconcileAccount>()("data/ReconcileAccount", {
  ...rpc,
  tag: "ReconcileAccount",
  invalidates: () => writes("transactions", "accounts"),
}) {}

// --- Categories and budget -----------------------------------------------------------

export class CreateStarterCategories extends UiRpc.CommandService<CreateStarterCategories>()("data/CreateStarterCategories", {
  ...rpc,
  tag: "CreateStarterCategories",
  invalidates: () => writes("categories"),
}) {}
export class CreateCategoryGroup extends UiRpc.CommandService<CreateCategoryGroup>()("data/CreateCategoryGroup", {
  ...rpc,
  tag: "CreateCategoryGroup",
  invalidates: () => writes("categories"),
}) {}
export class UpdateCategoryGroup extends UiRpc.CommandService<UpdateCategoryGroup>()("data/UpdateCategoryGroup", {
  ...rpc,
  tag: "UpdateCategoryGroup",
  invalidates: () => writes("categories"),
}) {}
// Operations, schedules, budgets, rules and saved views move to the replacement.
const deletedCategories = () => writes("categories", "transactionCategories", "schedules", "budgets", "rules", "savedViews")
export class DeleteCategoryGroup extends UiRpc.CommandService<DeleteCategoryGroup>()("data/DeleteCategoryGroup", {
  ...rpc,
  tag: "DeleteCategoryGroup",
  invalidates: deletedCategories,
}) {}
export class CreateCategory extends UiRpc.CommandService<CreateCategory>()("data/CreateCategory", {
  ...rpc,
  tag: "CreateCategory",
  invalidates: () => writes("categories"),
}) {}
export class UpdateCategory extends UiRpc.CommandService<UpdateCategory>()("data/UpdateCategory", {
  ...rpc,
  tag: "UpdateCategory",
  invalidates: () => writes("categories"),
}) {}
export class DeleteCategory extends UiRpc.CommandService<DeleteCategory>()("data/DeleteCategory", {
  ...rpc,
  tag: "DeleteCategory",
  invalidates: deletedCategories,
}) {}
export class ReorderCategories extends UiRpc.CommandService<ReorderCategories>()("data/ReorderCategories", {
  ...rpc,
  tag: "ReorderCategories",
  mode: "queue",
  invalidates: () => writes("categories"),
  optimistic: ({ order }) => patchCategoryOrder(order),
}) {}

export class SetBudgetAmount extends UiRpc.CommandService<SetBudgetAmount>()("data/SetBudgetAmount", {
  ...rpc,
  tag: "SetBudgetAmount",
  // Not `queue`: a queued run would only reach the server after a reset or a move made later. Budget
  // writes are kept in order by `Api` instead.
  invalidates: () => writes("budgets"),
  optimistic: ({ month, categoryId, amount }) => [
    patchBudget(month, (budget) => {
      const current = budget.groups.flatMap((g) => g.categories).find((c) => c.id === categoryId)?.budgeted ?? 0
      return new Map([[categoryId, amount - current]])
    }),
  ],
}) {}
export class SetBudgetCarryover extends UiRpc.CommandService<SetBudgetCarryover>()("data/SetBudgetCarryover", {
  ...rpc,
  tag: "SetBudgetCarryover",
  invalidates: () => writes("budgets"),
}) {}
export class FillBudget extends UiRpc.CommandService<FillBudget>()("data/FillBudget", {
  ...rpc,
  tag: "FillBudget",
  invalidates: () => writes("budgets"),
}) {}
export class MoveBudget extends UiRpc.CommandService<MoveBudget>()("data/MoveBudget", {
  ...rpc,
  tag: "MoveBudget",
  invalidates: () => writes("budgets"),
  optimistic: (move) => [patchBudget(move.month, () => moveChanges(move))],
}) {}

// --- Transactions -------------------------------------------------------------------

const CreateTransactionFields = UiRpc.schemas({ group: AppRpcs, tag: "CreateTransaction" }).args.fields

/**
 * A new operation. `show` is its row in the registers until the server answers: it needs the `id` sent
 * with it, so that the row can be edited or deleted meanwhile.
 */
export class CreateTransaction extends UiRpc.CommandService<CreateTransaction>()("data/CreateTransaction", {
  ...rpc,
  tag: "CreateTransaction",
  args: { ...CreateTransactionFields, show: Schema.optional(Row) },
  request: ({ show: _show, ...payload }) => ({ payload }),
  invalidates: () => writes("transactions", "schedules"),
  optimistic: ({ show }) => (show ? [ListTransactions.patchAll((page, filter, index) => (index === 0 ? withNewRow(page, filter, show) : page))] : []),
}) {}

const UpdateTransactionFields = UiRpc.schemas({ group: AppRpcs, tag: "UpdateTransaction" }).args.fields

/** An edit of an operation. `show` is what the register shows of it until the server answers. */
export class UpdateTransaction extends UiRpc.CommandService<UpdateTransaction>()("data/UpdateTransaction", {
  ...rpc,
  tag: "UpdateTransaction",
  args: { ...UpdateTransactionFields, show: Schema.optional(RowPatch) },
  request: ({ show: _show, ...payload }) => ({ payload }),
  invalidates: () => writes("transactions", "schedules"),
  optimistic: ({ id, show }) => (show ? [patchTransactionRows([id], show)] : []),
}) {}

/** The operations of a capture, once reviewed. No register shows them before the server answers. */
export class RecordCapture extends UiRpc.CommandService<RecordCapture>()("data/RecordCapture", {
  ...rpc,
  tag: "RecordCapture",
  invalidates: () => writes("transactions", "schedules"),
}) {}

export class DeleteTransactions extends UiRpc.CommandService<DeleteTransactions>()("data/DeleteTransactions", {
  ...rpc,
  tag: "DeleteTransactions",
  // `hide` adds the transfer mirrors the register shows, which the server deletes with them.
  args: { ids: UiRpc.schemas({ group: AppRpcs, tag: "DeleteTransactions" }).args.fields.ids, hide: Schema.Array(Schema.String) },
  request: ({ ids }) => ({ payload: { ids } }),
  invalidates: () => writes("transactions", "schedules"),
  optimistic: ({ hide }) => [removeTransactionRows(hide)],
}) {}
export class RestoreTransactions extends UiRpc.CommandService<RestoreTransactions>()("data/RestoreTransactions", {
  ...rpc,
  tag: "RestoreTransactions",
  invalidates: () => writes("transactions", "schedules"),
}) {}
export class SetTransactionsCleared extends UiRpc.CommandService<SetTransactionsCleared>()("data/SetTransactionsCleared", {
  ...rpc,
  tag: "SetTransactionsCleared",
  invalidates: () => writes("cleared"),
  optimistic: ({ ids, cleared }) => [patchTransactionRows(ids, { cleared })],
}) {}

const SetCategoryFields = UiRpc.schemas({ group: AppRpcs, tag: "SetTransactionsCategory" }).args.fields

/** `categoryName` is the name the register shows until the server answers. */
export class SetTransactionsCategory extends UiRpc.CommandService<SetTransactionsCategory>()("data/SetTransactionsCategory", {
  ...rpc,
  tag: "SetTransactionsCategory",
  args: { ...SetCategoryFields, categoryName: Schema.NullOr(Schema.String) },
  request: ({ ids, categoryId }) => ({ payload: { ids, categoryId } }),
  invalidates: () => writes("transactionCategories"),
  optimistic: ({ ids, categoryId, categoryName }) => [patchTransactionRows(ids, { categoryId, categoryName })],
}) {}
export class ReadReceipt extends UiRpc.CommandService<ReadReceipt>()("data/ReadReceipt", { ...rpc, tag: "ReadReceipt", mode: "switch" }) {}

// --- Payees ------------------------------------------------------------------------

export class RenamePayee extends UiRpc.CommandService<RenamePayee>()("data/RenamePayee", {
  ...rpc,
  tag: "RenamePayee",
  invalidates: () => writes("payees"),
}) {}
export class MergePayees extends UiRpc.CommandService<MergePayees>()("data/MergePayees", {
  ...rpc,
  tag: "MergePayees",
  invalidates: () => writes("payees", "rules", "schedules", "savedViews"),
}) {}
export class DeleteUnusedPayees extends UiRpc.CommandService<DeleteUnusedPayees>()("data/DeleteUnusedPayees", {
  ...rpc,
  tag: "DeleteUnusedPayees",
  invalidates: () => writes("payees"),
}) {}
export class ResolvePayee extends UiRpc.CommandService<ResolvePayee>()("data/ResolvePayee", {
  ...rpc,
  tag: "ResolvePayee",
  invalidates: () => writes("payees"),
}) {}

// --- Schedules ---------------------------------------------------------------------

export class CreateSchedule extends UiRpc.CommandService<CreateSchedule>()("data/CreateSchedule", {
  ...rpc,
  tag: "CreateSchedule",
  invalidates: () => writes("schedules", "payees"),
}) {}
export class UpdateSchedule extends UiRpc.CommandService<UpdateSchedule>()("data/UpdateSchedule", {
  ...rpc,
  tag: "UpdateSchedule",
  invalidates: () => writes("schedules", "payees"),
}) {}
export class DeleteSchedule extends UiRpc.CommandService<DeleteSchedule>()("data/DeleteSchedule", {
  ...rpc,
  tag: "DeleteSchedule",
  invalidates: () => writes("schedules"),
}) {}
const SkipScheduleFields = UiRpc.schemas({ group: AppRpcs, tag: "SkipSchedule" }).args.fields
const PostScheduleFields = UiRpc.schemas({ group: AppRpcs, tag: "PostSchedule" }).args.fields

/** `today` tells whether the schedule is still late once moved on, until the server answers. */
export class SkipSchedule extends UiRpc.CommandService<SkipSchedule>()("data/SkipSchedule", {
  ...rpc,
  tag: "SkipSchedule",
  args: { ...SkipScheduleFields, today: Schema.String },
  request: ({ today: _today, ...payload }) => ({ payload }),
  invalidates: () => writes("schedules"),
  optimistic: ({ id, today }) => advanceSchedule(id, today),
}) {}
export class PostSchedule extends UiRpc.CommandService<PostSchedule>()("data/PostSchedule", {
  ...rpc,
  tag: "PostSchedule",
  args: { ...PostScheduleFields, today: Schema.String },
  request: ({ today: _today, ...payload }) => ({ payload }),
  invalidates: () => writes("transactions", "schedules"),
  optimistic: ({ id, today }) => advanceSchedule(id, today),
}) {}
/** Books the schedules that fell due; only what it booked needs a refetch, which the caller decides. */
export class SyncSchedules extends UiRpc.CommandService<SyncSchedules>()("data/SyncSchedules", { ...rpc, tag: "SyncSchedules" }) {}

// --- Rules -------------------------------------------------------------------------

export class CreateRule extends UiRpc.CommandService<CreateRule>()("data/CreateRule", {
  ...rpc,
  tag: "CreateRule",
  invalidates: () => writes("rules", "transactions"),
}) {}
export class UpdateRule extends UiRpc.CommandService<UpdateRule>()("data/UpdateRule", {
  ...rpc,
  tag: "UpdateRule",
  invalidates: () => writes("rules"),
}) {}
export class DeleteRule extends UiRpc.CommandService<DeleteRule>()("data/DeleteRule", {
  ...rpc,
  tag: "DeleteRule",
  invalidates: () => writes("rules"),
}) {}
export class ReorderRules extends UiRpc.CommandService<ReorderRules>()("data/ReorderRules", {
  ...rpc,
  tag: "ReorderRules",
  mode: "queue",
  invalidates: () => writes("rules"),
  // Shown at once, so that a second click moves from the new position rather than the old one.
  optimistic: ({ ids }) => {
    const rank = new Map(ids.map((id, i) => [id, i] as const))
    return [GetRules.patch({}, (rules) => rules.toSorted((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0)))]
  },
}) {}

/** A rule as the editor saves it: a "rename to" action may name a payee that does not exist yet. */
export type RuleDraft = {
  readonly conditionsOp: RuleConditionsOp
  readonly conditions: ReadonlyArray<RuleCondition>
  readonly actions: ReadonlyArray<RuleAction | { readonly type: "new_payee"; readonly name: string }>
}

/**
 * Saves the rule editor's draft: creates the payees it names first, then the rule (`id` null, and
 * then applied to the uncategorized operations if `applyNow`) or its update. Answers how many
 * operations the new rule categorized.
 */
export class SaveRule extends Command.Service<SaveRule>()("data/SaveRule", {
  args: { id: Schema.NullOr(Schema.String), enabled: Schema.Boolean, draft: dto<RuleDraft>(), applyNow: Schema.Boolean },
  success: Schema.Number,
  error: Schema.String,
  invalidates: () => writes("rules", "transactions", "payees"),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* Api
      return ({ id, enabled, draft, applyNow }) =>
        Effect.gen(function* () {
          const actions = yield* Effect.forEach(draft.actions, (a) =>
            a.type === "new_payee"
              ? api.ResolvePayee({ name: a.name }).pipe(Effect.map((payeeId): RuleAction => ({ type: "set_payee", payeeId })))
              : Effect.succeed(a),
          )
          const rule = { conditionsOp: draft.conditionsOp, conditions: draft.conditions, actions }
          if (id !== null) {
            yield* api.UpdateRule({ id, rule: { ...rule, enabled } })
            return 0
          }
          return (yield* api.CreateRule({ rule, applyNow })).applied
        }).pipe(Effect.mapError(() => "La règle n'a pas été enregistrée"))
    }),
  )
}
export class ApplyRule extends UiRpc.CommandService<ApplyRule>()("data/ApplyRule", {
  ...rpc,
  tag: "ApplyRule",
  invalidates: () => writes("transactions"),
}) {}

// --- Insights and reports -------------------------------------------------------------

export class SaveView extends UiRpc.CommandService<SaveView>()("data/SaveView", { ...rpc, tag: "SaveView", invalidates: () => writes("savedViews") }) {}
export class DeleteView extends UiRpc.CommandService<DeleteView>()("data/DeleteView", {
  ...rpc,
  tag: "DeleteView",
  invalidates: () => writes("savedViews", "dashboards"),
}) {}
export class GetAiAnalysis extends UiRpc.CommandService<GetAiAnalysis>()("data/GetAiAnalysis", { ...rpc, tag: "GetAiAnalysis", mode: "switch" }) {}
export class InterpretQuestion extends UiRpc.CommandService<InterpretQuestion>()("data/InterpretQuestion", {
  ...rpc,
  tag: "InterpretQuestion",
  mode: "switch",
}) {}
export class SuggestCategories extends UiRpc.CommandService<SuggestCategories>()("data/SuggestCategories", {
  ...rpc,
  tag: "SuggestCategories",
  mode: "switch",
}) {}
export class CreateDashboard extends UiRpc.CommandService<CreateDashboard>()("data/CreateDashboard", {
  ...rpc,
  tag: "CreateDashboard",
  invalidates: () => writes("dashboards"),
}) {}
export class SaveDashboard extends UiRpc.CommandService<SaveDashboard>()("data/SaveDashboard", {
  ...rpc,
  tag: "SaveDashboard",
  // Each save sends the whole widget list: they reach the server in the order they were made.
  mode: "queue",
  invalidates: () => writes("dashboards"),
  // Moving or resizing a widget shows at once, without waiting for the server.
  optimistic: ({ id, name, widgets }) => [
    GetDashboards.patch({}, (list) =>
      list.map((d) => (d.id === id ? { ...d, ...(name === undefined ? {} : { name }), ...(widgets === undefined ? {} : { widgets: [...widgets] }) } : d)),
    ),
  ],
}) {}
export class DeleteDashboard extends UiRpc.CommandService<DeleteDashboard>()("data/DeleteDashboard", {
  ...rpc,
  tag: "DeleteDashboard",
  invalidates: () => writes("dashboards"),
}) {}

// --- Wealth ------------------------------------------------------------------------

export class CreateAsset extends UiRpc.CommandService<CreateAsset>()("data/CreateAsset", { ...rpc, tag: "CreateAsset", invalidates: () => writes("assets") }) {}
export class UpdateAsset extends UiRpc.CommandService<UpdateAsset>()("data/UpdateAsset", { ...rpc, tag: "UpdateAsset", invalidates: () => writes("assets") }) {}
export class DeleteAsset extends UiRpc.CommandService<DeleteAsset>()("data/DeleteAsset", { ...rpc, tag: "DeleteAsset", invalidates: () => writes("assets") }) {}
export class AddAssetValuation extends UiRpc.CommandService<AddAssetValuation>()("data/AddAssetValuation", {
  ...rpc,
  tag: "AddAssetValuation",
  invalidates: () => writes("assets"),
}) {}
export class SetLoanPayments extends UiRpc.CommandService<SetLoanPayments>()("data/SetLoanPayments", {
  ...rpc,
  tag: "SetLoanPayments",
  mode: "queue",
  invalidates: () => writes("assets"),
}) {}
export class RefreshValuations extends UiRpc.CommandService<RefreshValuations>()("data/RefreshValuations", {
  ...rpc,
  tag: "RefreshValuations",
  invalidates: () => writes("assets"),
}) {}
export class SearchCoins extends UiRpc.CommandService<SearchCoins>()("data/SearchCoins", { ...rpc, tag: "SearchCoins", mode: "switch" }) {}
export class SearchSymbols extends UiRpc.CommandService<SearchSymbols>()("data/SearchSymbols", { ...rpc, tag: "SearchSymbols", mode: "switch" }) {}
export class SearchCommunes extends UiRpc.CommandService<SearchCommunes>()("data/SearchCommunes", { ...rpc, tag: "SearchCommunes", mode: "switch" }) {}

export const RemoteHit = Schema.Struct({ id: Schema.String, title: Schema.String, hint: Schema.String, label: Schema.String })
export type RemoteHit = typeof RemoteHit.Type
export const RemoteKind = Schema.Literals(["commune", "coin", "symbol"])
export type RemoteKind = typeof RemoteKind.Type

const REMOTE_DEBOUNCE = "300 millis"
const REMOTE_FRESH_MS = 5 * 60_000

/**
 * A search in an outside catalog (communes, coins, listed securities) as the user types. It waits
 * for a pause in typing, and a later keystroke cancels it. Answers stay reused for 5 minutes, so
 * retyping a search does not call the provider again.
 */
export class RemoteSearch extends Command.Service<RemoteSearch>()("data/RemoteSearch", {
  args: { kind: RemoteKind, query: Schema.String },
  success: Schema.Array(RemoteHit),
  error: Schema.String,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* Api
      const cache = new Map<string, { readonly at: number; readonly hits: ReadonlyArray<RemoteHit> }>()
      const search = (kind: RemoteKind, query: string) => {
        switch (kind) {
          case "commune":
            return api
              .SearchCommunes({ query })
              .pipe(Effect.map((hits) => hits.map((c) => ({ id: c.code, title: c.name, hint: c.postcode ?? c.code, label: c.name }))))
          case "coin":
            return api
              .SearchCoins({ query })
              .pipe(Effect.map((hits) => hits.map((c) => ({ id: c.id, title: c.name, hint: c.symbol, label: `${c.name} (${c.symbol})` }))))
          case "symbol":
            return api
              .SearchSymbols({ query })
              .pipe(
                Effect.map((hits) => hits.map((s) => ({ id: s.symbol, title: s.name, hint: `${s.symbol} · ${s.exchange}`, label: `${s.name} (${s.symbol})` }))),
              )
        }
      }
      return ({ kind, query }) => {
        const key = `${kind}:${query}`
        const cached = cache.get(key)
        if (cached && Date.now() - cached.at < REMOTE_FRESH_MS) return Effect.succeed(cached.hits)
        return Effect.sleep(REMOTE_DEBOUNCE).pipe(
          Effect.andThen(search(kind, query)),
          Effect.tap((hits) => Effect.sync(() => cache.set(key, { at: Date.now(), hits }))),
          Effect.mapError((error) => failureMessage(error) ?? "La recherche a échoué."),
        )
      }
    }),
  )
}

// --- Data --------------------------------------------------------------------------

export class SeedDemo extends UiRpc.CommandService<SeedDemo>()("data/SeedDemo", { ...rpc, tag: "SeedDemo", invalidates: () => writes("everything") }) {}
export class WipeAllData extends UiRpc.CommandService<WipeAllData>()("data/WipeAllData", {
  ...rpc,
  tag: "WipeAllData",
  invalidates: () => writes("everything"),
}) {}

/** Every server write, over one client. */
/** Refetches what shows these kinds of data, after a change the app learnt of some other way. */
export class RefreshData extends Command.Service<RefreshData>()("data/RefreshData", {
  args: { kinds: Schema.Array(dto<Written>()) },
  invalidates: ({ kinds }) => writes(...kinds),
}) {
  static readonly layer = this.toLayer(() => Effect.void)
}

const UndoDeletion = UndoToast.toLayer(
  Effect.gen(function* () {
    const api = yield* Api
    const toasts = yield* Toasts
    return ({ undoId }) => api.RestoreTransactions({ undoId }).pipe(Effect.andThen(toasts.show("Suppression annulée")), Effect.ignore)
  }),
)

export const CommandsLive = Layer.mergeAll(
  RefreshData.layer,
  RemoteSearch.layer,
  UndoDeletion,
  CreateAccount.layer,
  UpdateAccount.layer,
  SetAccountClosed.layer,
  DeleteAccount.layer,
  ReorderAccounts.layer,
  ReconcileAccount.layer,
  CreateStarterCategories.layer,
  CreateCategoryGroup.layer,
  UpdateCategoryGroup.layer,
  DeleteCategoryGroup.layer,
  CreateCategory.layer,
  UpdateCategory.layer,
  DeleteCategory.layer,
  ReorderCategories.layer,
  SetBudgetAmount.layer,
  SetBudgetCarryover.layer,
  FillBudget.layer,
  MoveBudget.layer,
  CreateTransaction.layer,
  UpdateTransaction.layer,
  DeleteTransactions.layer,
  RestoreTransactions.layer,
  SetTransactionsCleared.layer,
  SetTransactionsCategory.layer,
  ReadReceipt.layer,
  RecordCapture.layer,
  RenamePayee.layer,
  MergePayees.layer,
  DeleteUnusedPayees.layer,
  ResolvePayee.layer,
  CreateSchedule.layer,
  UpdateSchedule.layer,
  DeleteSchedule.layer,
  SkipSchedule.layer,
  PostSchedule.layer,
  SyncSchedules.layer,
  CreateRule.layer,
  UpdateRule.layer,
  DeleteRule.layer,
  ReorderRules.layer,
  ApplyRule.layer,
  SaveRule.layer,
  SaveView.layer,
  DeleteView.layer,
  GetAiAnalysis.layer,
  InterpretQuestion.layer,
  SuggestCategories.layer,
  CreateDashboard.layer,
  SaveDashboard.layer,
  DeleteDashboard.layer,
  CreateAsset.layer,
  UpdateAsset.layer,
  DeleteAsset.layer,
  AddAssetValuation.layer,
  SetLoanPayments.layer,
  RefreshValuations.layer,
  SearchCoins.layer,
  SearchSymbols.layer,
  SearchCommunes.layer,
  SeedDemo.layer,
  WipeAllData.layer,
  ...DataCommands,
).pipe(Layer.provide(Api.layer))
