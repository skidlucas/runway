import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command } from "effect/ui"
import { Html, HtmlSubscription } from "effect/ui/html"
import { AppContext } from "#components/app-context"
import { DeleteCategoriesDialog, EditCategoryDialog, NewCategoryDialog, NewGroupDialog, RenameGroupDialog } from "#components/category-dialogs"
import { MonthStepper } from "#components/dates"
import { focusRef, focusSelected } from "#components/dom"
import { EndOfMonth } from "#components/end-of-month"
import { AlertTriangle, ChevronDown, Eye, EyeOff } from "#components/icons"
import { shortcutBlocked } from "#components/keys"
import { Overlay, Popover } from "#components/overlays"
import { dataOf } from "#components/pickers"
import { openEntry, PageHeader } from "#components/shell"
import { toast } from "#components/toast"
import { BigMoney, Button, buttonClass, cx, EmptyState, ErrorState, Icon, Kpi, Money, SkeletonRows, touchHitArea } from "#components/ui"
import {
  act,
  CreateStarterCategories,
  fire,
  FillBudget,
  MoveBudget,
  RefreshData,
  ReorderCategories,
  SeedDemo,
  SetBudgetAmount,
  SetBudgetCarryover,
  UpdateCategory,
} from "#data/commands"
import { GetBudgetMonth, GetCategories } from "#data/queries"
import type { CategoryGroup } from "#data/types"
import { addMonths, monthOf } from "#domain/dates"
import { amountInput, formatMoney, parseAmountChange } from "#domain/money"
import { count, plural } from "#domain/text"
import { AppNavigation } from "#navigation"
import { AppRoute } from "#routes"
import type { BudgetMonthDto } from "#server/services/budget"
import { budgetTable } from "./budget-table.ts"
import { AvailableTrigger, BudgetDialog, BudgetInput, BudgetMessage, BudgetTrigger } from "./messages.ts"
import { MobileBudgetDialog, mobileBudget } from "./mobile-budget.ts"
import { MoveMoneyDialog } from "./MoveMoneyDialog.ts"

type H = Html.H<BudgetMessage>

/** An empty field sets the budget to zero; `null` is an amount that does not parse. */
const parseBudget = (text: string, budgeted: number) => (text.trim() === "" ? 0 : parseAmountChange(text, budgeted))

const monthIn = ($: { readonly props: { readonly month?: string | undefined }; readonly reads: { readonly app: { readonly today: string } } }) =>
  $.props.month ?? monthOf($.reads.app.today)

const goTo = (month: string) => AppNavigation.Budget.push({ search: { month } }).pipe(Command.asNoop)

const saveBudget = (month: string, categoryId: string, budgeted: number, amount: number | null) =>
  amount === null || amount === budgeted ? null : fire(SetBudgetAmount.make({ month, categoryId, amount }))

const BudgetModel = Schema.Struct({
  showHidden: Schema.Boolean,
  overlay: Overlay,
  /** The last row popover opened, which stays drawn once closed. */
  livePopover: Schema.NullOr(Schema.String),
  dialog: BudgetDialog,
  editing: Schema.NullOr(Schema.String),
  editText: Schema.String,
  editInvalid: Schema.Boolean,
})
type BudgetModel = typeof BudgetModel.Type

/** The month of the budget, with its categories; arrows step through the months. */
export const BudgetPage = Html.component({
  name: "BudgetPage",
  props: Schema.Struct({ month: Schema.optional(Schema.String) }),
  model: BudgetModel,
  message: BudgetMessage,
  reads: { app: AppContext },
  queries: {
    budget: { query: GetBudgetMonth, args: ({ props, reads }) => ({ month: props.month ?? monthOf(reads.app.today) }) },
    categories: { query: GetCategories, args: () => ({}) },
  },
}).make({
  init: () => ({ showHidden: false, overlay: null, livePopover: null, dialog: null, editing: null, editText: "", editInvalid: false }),
  update: {
    ChangedMonth: ($, { month }) => $.run(goTo(month)),
    SteppedMonth: ($, { delta }) => $.run(goTo(addMonths(monthIn($), delta))),
    ToggledHidden: ($) => $.evolve({ showHidden: !$.model.showHidden }),
    ChangedOverlay: ($, { overlay }) => $.evolve({ overlay, livePopover: overlay?.id ?? $.model.livePopover }),
    OpenedDialog: ($, { dialog }) => $.evolve({ dialog, overlay: null }),
    // The move dialog opens from an item of the available popover, which is gone by the time it closes.
    ClosedDialog: ($) =>
      $.model.dialog?.kind === "move" ? $.evolve({ dialog: null }).run(focusRef(AvailableTrigger.at($.model.dialog.categoryId))) : $.evolve({ dialog: null }),
    Moved: ($, { categoryId, from, to, amount }) =>
      $.evolve({ dialog: null })
        .run(focusRef(AvailableTrigger.at(categoryId)))
        .run(
          MoveBudget.make({ month: monthIn($), from, to, amount }).pipe(
            act(() => BudgetMessage.Toasted({ message: "Budget mis à jour" }), { awaitRefresh: false }),
          ),
        ),
    StartedEdit: ($, { target }) =>
      target === null
        ? $.evolve({ editing: null })
        : $.evolve({ editing: target.categoryId, editText: target.text, editInvalid: false }).run(focusRef(BudgetInput)).run(focusSelected(BudgetInput)),
    TypedBudget: ($, { text }) => $.evolve({ editText: text, editInvalid: false }),
    CommittedBudget: ($, { categoryId, budgeted, moveTo }) => {
      if ($.model.editing !== categoryId) return $.model
      const amount = parseBudget($.model.editText, budgeted)
      if (amount === null) return $.evolve({ editInvalid: true })
      const next =
        moveTo === null
          ? $.evolve({ editing: null }).run(focusRef(BudgetTrigger.at(categoryId)))
          : $.evolve({ editing: moveTo.categoryId, editText: moveTo.text, editInvalid: false }).run(focusRef(BudgetInput)).run(focusSelected(BudgetInput))
      const save = saveBudget(monthIn($), categoryId, budgeted, amount)
      return save === null ? next : next.run(save)
    },
    // Leaving with Enter or Tab already moved the editing on: the blur of the old field is then ignored.
    BlurredBudget: ($, { categoryId, budgeted }) => {
      if ($.model.editing !== categoryId) return $.model
      const closed = $.evolve({ editing: null, editInvalid: false })
      const save = saveBudget(monthIn($), categoryId, budgeted, parseBudget($.model.editText, budgeted))
      return save === null ? closed : closed.run(save)
    },
    CancelledEdit: ($, { categoryId }) => $.evolve({ editing: null, editInvalid: false }).run(focusRef(BudgetTrigger.at(categoryId))),
    SetBudget: ($, { categoryId, amount }) =>
      $.evolve({ overlay: null, dialog: null }).run(fire(SetBudgetAmount.make({ month: monthIn($), categoryId, amount }))),
    Filled: ($, { mode, categoryIds }) =>
      $.run(
        FillBudget.make({ month: monthIn($), mode, ...(categoryIds === undefined ? {} : { categoryIds }) }).pipe(
          act((n) => BudgetMessage.Toasted({ message: `${count(n, "catégorie")} ${plural(n, "mise")} à jour` })),
        ),
      ),
    SetCarryover: ($, { categoryId, carryover }) => $.run(fire(SetBudgetCarryover.make({ month: monthIn($), categoryId, carryover }))),
    SetHidden: ($, { id, hidden }) => $.run(fire(UpdateCategory.make({ id, hidden }))),
    Reordered: ($, { order }) => $.run(fire(ReorderCategories.make({ order }))),
    AddedTransaction: ($, { categoryId }) => $.run(openEntry({ categoryId })),
    ViewedTransactions: ($, { categoryId }) =>
      $.run(AppNavigation.Register.push({ params: { accountId: "all" }, search: { categoryId, month: monthIn($) } }).pipe(Command.asNoop)),
    CreatedStarter: ($) => $.run(CreateStarterCategories.make({}).pipe(act(() => BudgetMessage.Toasted({ message: "Catégories créées" })))),
    SeededDemo: ($) => $.run(SeedDemo.make({}).pipe(act((r) => BudgetMessage.Toasted({ message: `Démo chargée : ${count(r.transactions, "opération")}` })))),
    Toasted: ($, { message }) => $.run(toast(message)),
    Retried: ($) => $.run(RefreshData.make({ kinds: ["budgets", "categories"] })),
  },
  subscriptions: () => [
    HtmlSubscription.onDocument("keydown", (key) => {
      if (shortcutBlocked(key)) return undefined
      if (key.key === "ArrowLeft") return BudgetMessage.SteppedMonth({ delta: -1 })
      if (key.key === "ArrowRight") return BudgetMessage.SteppedMonth({ delta: 1 })
      return undefined
    }),
  ],
  view: (h, m) => {
    const month = h.props.month ?? monthOf(h.reads.app.today)
    const budget = dataOf(h.queries.budget)
    return h.div.class("contents").children(
      PageHeader(h, {
        title: "Budget",
        crumb: MonthStepper(h, { month, onChange: (next) => BudgetMessage.ChangedMonth({ month: next }) }),
      }),
      AsyncResult.match(h.queries.budget, {
        onInitial: () => SkeletonRows(h, { rows: 12 }),
        onFailure: () => ErrorState(h, { onRetry: BudgetMessage.Retried(), class: "px-5 py-4" }),
        onSuccess: ({ value }) =>
          value.groups.some((g) => !g.isIncome && g.categories.length > 0)
            ? budgetBody(h, { budget: value, tree: dataOf(h.queries.categories) ?? [], month, mobile: h.reads.app.mobile, model: m })
            : starterEmptyState(h),
      }),
      budget ? dialogView(h, budget, month, m.dialog) : null,
    )
  },
})

const budgetBody = (
  h: H,
  options: {
    readonly budget: BudgetMonthDto
    readonly tree: ReadonlyArray<CategoryGroup>
    readonly month: string
    readonly mobile: boolean
    readonly model: BudgetModel
  },
) => {
  const { budget, tree, month, model: m } = options
  return [
    h.div
      .key("kpis")
      .class("flex items-center gap-x-8 px-5 pb-5 pt-4 md:gap-x-10 md:py-6 lg:gap-x-12")
      .children(
        toBudgetCutout(h, budget, m.overlay),
        options.mobile
          ? Kpi(h, {
              id: "spent",
              class: "min-w-0",
              label: "Dépensé",
              valueClass: "max-[22.5rem]:text-[17px]",
              value: formatMoney(budget.spent),
              hint: `sur ${formatMoney(budget.budgeted)} budgétés`,
            })
          : h.div
              .class("flex items-center gap-x-10 lg:gap-x-12")
              .children(
                Kpi(h, { id: "income", label: "Revenus", value: formatMoney(budget.income) }),
                Kpi(h, { id: "budgeted", label: "Budgété", value: formatMoney(budget.budgeted) }),
                Kpi(h, { id: "spent", label: "Dépensé", value: formatMoney(budget.spent) }),
                EndOfMonth(h, { key: "forecast" }),
              ),
      ),
    budget.uncategorized.count > 0
      ? h.a
          .key("uncategorized")
          .attr("href", AppRoute.Register.href({ params: { accountId: "all" }, search: { uncategorized: true, month } }))
          .class("mx-5 mb-4 flex items-center gap-2 rounded-[8px] bg-warning-soft px-3 py-2 text-warning")
          .children(
            Icon(h, AlertTriangle, { size: 14 }),
            `${count(budget.uncategorized.count, "opération")} à catégoriser (${formatMoney(budget.uncategorized.amount)}) · non comptées dans le budget`,
          )
      : null,
    options.mobile ? mobileBudget(h, { budget, tree, overlay: m.overlay, showHidden: m.showHidden }) : budgetTable(h, { budget, tree, month, state: m }),
    h.div
      .key("footer")
      .class("flex items-center gap-2 px-5 py-4 text-muted")
      .children(
        Button(h, { variant: "ghost", size: "sm", icon: m.showHidden ? EyeOff : Eye })
          .on("click", BudgetMessage.ToggledHidden())
          .children(m.showHidden ? "Masquer les catégories cachées" : "Afficher les catégories cachées"),
        h.a
          .attr("href", AppRoute.SettingsCategories.href())
          .class("ml-auto text-[12px] text-faint hover:text-fg", touchHitArea)
          .children("Gérer les catégories"),
      ),
  ]
}

const toBudgetCutout = (h: H, budget: BudgetMonthDto, overlay: Overlay) => {
  const negative = budget.toBudget < 0
  const line = (label: string, value: number, strong = false) =>
    h.div
      .key(label)
      .class("flex justify-between gap-3")
      .children(h.span.class(strong ? "font-medium text-fg" : "text-muted").children(label), Money(h, value, { class: strong ? "font-medium" : "" }))
  return Popover(h, {
    id: "to-budget",
    overlay,
    onOverlay: (next) => BudgetMessage.ChangedOverlay({ overlay: next }),
    align: "start",
    class: "w-[300px] p-4",
    trigger: h.button
      .attrs({ type: "button", "data-testid": "to-budget" })
      .class("cutout mb-1.5 flex shrink-0 flex-col items-start px-[18px] pb-2.5 pt-2 text-left")
      .children(
        h.span
          .class("flex items-center gap-1 text-[12px] font-semibold")
          .children(negative ? "Trop budgété" : "À budgéter", Icon(h, ChevronDown, { size: 13 })),
        BigMoney(h, budget.toBudget, cx("text-[27px] max-md:text-[31px]", negative && "text-red")),
      ),
    children: h.div
      .class("flex flex-col gap-2 text-[12px]")
      .children(
        line("Revenus du mois", budget.income),
        line("Reste du mois dernier", budget.fromLastMonth),
        line("Dépassements du mois dernier", budget.lastMonthOverspent),
        line("Budgété ce mois", -budget.budgeted),
        budget.buffered ? line("Réservé pour le mois prochain", -budget.buffered) : null,
        h.div.class("my-1 h-px bg-line"),
        line("À budgéter", budget.toBudget, true),
      ),
  })
}

const starterEmptyState = (h: H) =>
  EmptyState(h, {
    title: "Aucune catégorie pour l'instant. Pars d'un jeu de catégories types, ou importe ton budget Actual.",
    action: h.div.class("flex gap-2 max-md:w-full max-md:flex-col").children(
      Button(h, { variant: "primary", loading: h.isRunning(CreateStarterCategories), class: "max-md:h-[44px]" })
        .on("click", BudgetMessage.CreatedStarter())
        .children("Créer les catégories types"),
      h.a.attr("href", AppRoute.SettingsData.href()).class(buttonClass(), "max-md:h-[44px]").children("Importer depuis Actual"),
      Button(h, { variant: "ghost", loading: h.isRunning(SeedDemo), class: "max-md:h-[44px]" })
        .on("click", BudgetMessage.SeededDemo())
        .children("Charger une démo"),
    ),
  })

const dialogView = (h: H, budget: BudgetMonthDto, month: string, dialog: BudgetDialog) => {
  if (dialog === null) return null
  const closed = () => BudgetMessage.ClosedDialog()
  switch (dialog.kind) {
    case "newGroup":
      return NewGroupDialog(h, { key: "new-group", onEmit: closed })
    case "newCategory":
    case "renameGroup": {
      const group = budget.groups.find((g) => g.id === dialog.groupId)
      if (!group) return null
      return dialog.kind === "newCategory"
        ? NewCategoryDialog(h, { key: `new-category:${group.id}`, props: { groupId: group.id, groupName: group.name }, onEmit: closed })
        : RenameGroupDialog(h, { key: `rename-group:${group.id}`, props: { id: group.id, name: group.name }, onEmit: closed })
    }
    case "delete":
      return DeleteCategoriesDialog(h, {
        key: `delete:${dialog.categoryId}`,
        props: {
          kind: "category",
          id: dialog.categoryId,
          title: `Supprimer « ${dialog.name} »`,
          description: "Choisis où transférer ses opérations et son budget, ou laisse-les sans catégorie.",
          exclude: [dialog.categoryId],
        },
        onEmit: closed,
      })
  }
  const group = budget.groups.find((g) => g.categories.some((c) => c.id === dialog.categoryId))
  const category = group?.categories.find((c) => c.id === dialog.categoryId)
  if (!group || !category) return null
  switch (dialog.kind) {
    case "move":
      return MoveMoneyDialog(h, {
        key: `move:${category.id}:${dialog.mode}`,
        props: { mode: dialog.mode, month, categoryId: category.id, name: category.name, available: category.available },
        onEmit: (event) =>
          event._tag === "Submitted"
            ? BudgetMessage.Moved({ categoryId: category.id, from: event.from, to: event.to, amount: event.amount })
            : BudgetMessage.ClosedDialog(),
      })
    case "edit":
      return EditCategoryDialog(h, {
        key: `edit:${category.id}`,
        props: { id: category.id, name: category.name, groupId: group.id, isIncome: group.isIncome },
        onEmit: closed,
      })
    case "mobileEdit":
      return MobileBudgetDialog(h, {
        key: `mobile-edit:${category.id}`,
        props: { month, categoryId: category.id, text: category.budgeted ? amountInput(category.budgeted) : "" },
        onEmit: (event) =>
          event._tag === "Moving"
            ? BudgetMessage.OpenedDialog({ dialog: { kind: "move", categoryId: category.id, mode: event.mode } })
            : event._tag === "Submitted"
              ? BudgetMessage.SetBudget({ categoryId: category.id, amount: event.amount })
              : BudgetMessage.ClosedDialog(),
      })
  }
}
