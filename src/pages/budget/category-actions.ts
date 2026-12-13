import type { FillMode } from "#domain/rpcs/BudgetRpcs"
import { ArrowDown, ArrowLeftRight, ArrowUp, Eye, EyeOff, FolderPlus, List, Pencil, Plus, Repeat, Settings2, Trash2 } from "#components/icons"
import type { MenuEntry } from "#components/overlays"
import type { CategoryGroup } from "#data/types"
import type { BudgetCategoryRow, BudgetGroupRow } from "#server/services/budget"
import { BudgetMessage } from "./messages.ts"

type Entry = MenuEntry<BudgetMessage>

/**
 * The order of every group and category with `c` moved past its next shown neighbour, or null when
 * it already comes first or last. The order sent to the server covers hidden ones too.
 */
const orderAfterMove = (tree: ReadonlyArray<CategoryGroup>, c: BudgetCategoryRow, delta: -1 | 1, showHidden: boolean) => {
  const group = tree.find((g) => g.categories.some((x) => x.id === c.id))
  if (!group) return null
  const ids = group.categories.map((x) => x.id)
  const from = ids.indexOf(c.id)
  let to = from + delta
  while (to >= 0 && to < ids.length && !showHidden && group.categories[to]?.hidden) to += delta
  if (to < 0 || to >= ids.length) return null
  ids.splice(from, 1)
  ids.splice(to, 0, c.id)
  return tree.map((g) => ({ groupId: g.id, categoryIds: g.id === group.id ? ids : g.categories.map((x) => x.id) }))
}

const manage = (tree: ReadonlyArray<CategoryGroup>, c: BudgetCategoryRow, showHidden: boolean): Entry => {
  const up = orderAfterMove(tree, c, -1, showHidden)
  const down = orderAfterMove(tree, c, 1, showHidden)
  return {
    label: "Gestion de la catégorie",
    icon: Settings2,
    items: [
      { label: "Modifier…", icon: Pencil, msg: BudgetMessage.OpenedDialog({ dialog: { kind: "edit", categoryId: c.id } }) },
      { label: "Monter", icon: ArrowUp, disabled: !up, msg: BudgetMessage.Reordered({ order: up ?? [] }) },
      { label: "Descendre", icon: ArrowDown, disabled: !down, msg: BudgetMessage.Reordered({ order: down ?? [] }) },
      { separator: true },
      { label: c.hidden ? "Afficher" : "Masquer", icon: c.hidden ? Eye : EyeOff, msg: BudgetMessage.SetHidden({ id: c.id, hidden: !c.hidden }) },
      { label: "Supprimer…", icon: Trash2, danger: true, msg: BudgetMessage.OpenedDialog({ dialog: { kind: "delete", categoryId: c.id, name: c.name } }) },
    ],
  }
}

const top = (c: BudgetCategoryRow): ReadonlyArray<Entry> => [
  { label: "Ajouter une opération…", icon: Plus, msg: BudgetMessage.AddedTransaction({ categoryId: c.id }) },
  { label: "Voir les opérations", icon: List, msg: BudgetMessage.ViewedTransactions({ categoryId: c.id }) },
]

export const expenseActions = (tree: ReadonlyArray<CategoryGroup>, c: BudgetCategoryRow, showHidden: boolean): ReadonlyArray<Entry> => {
  const fill = (mode: typeof FillMode.Type) => BudgetMessage.Filled({ mode, categoryIds: [c.id] })
  return [
    ...top(c),
    { separator: true },
    // The server leaves hidden categories out of a fill.
    { label: "Copier le budget du mois dernier", msg: fill({ kind: "copyLastMonth" }), disabled: c.hidden },
    { label: "Moyenne des 3 derniers mois", msg: fill({ kind: "average", months: 3 }), disabled: c.hidden },
    { label: "Budgéter ce qui a été dépensé", msg: fill({ kind: "spent" }), disabled: c.hidden },
    { label: "Budgéter les échéances", msg: fill({ kind: "planned" }), disabled: c.hidden || !c.planned },
    { label: "Remettre à zéro", msg: fill({ kind: "zero" }), disabled: c.hidden || c.budgeted === 0 },
    { separator: true },
    {
      label: c.available < 0 ? "Couvrir le dépassement…" : "Prendre dans une autre catégorie…",
      icon: ArrowLeftRight,
      msg: BudgetMessage.OpenedDialog({ dialog: { kind: "move", categoryId: c.id, mode: "cover" } }),
    },
    ...(c.available > 0
      ? [
          {
            label: "Transférer vers une autre catégorie…",
            icon: ArrowLeftRight,
            msg: BudgetMessage.OpenedDialog({ dialog: { kind: "move", categoryId: c.id, mode: "transfer" } }),
          },
        ]
      : []),
    {
      label: c.carryover ? "Ne plus reporter le dépassement" : "Reporter le dépassement",
      icon: Repeat,
      msg: BudgetMessage.SetCarryover({ categoryId: c.id, carryover: !c.carryover }),
    },
    { separator: true },
    manage(tree, c, showHidden),
  ]
}

export const incomeActions = (tree: ReadonlyArray<CategoryGroup>, c: BudgetCategoryRow, showHidden: boolean): ReadonlyArray<Entry> => [
  ...top(c),
  { separator: true },
  manage(tree, c, showHidden),
]

export const groupActions = (g: BudgetGroupRow): ReadonlyArray<Entry> => [
  { label: "Ajouter une catégorie…", icon: Plus, msg: BudgetMessage.OpenedDialog({ dialog: { kind: "newCategory", groupId: g.id } }) },
  { label: "Renommer le groupe…", icon: Pencil, msg: BudgetMessage.OpenedDialog({ dialog: { kind: "renameGroup", groupId: g.id } }) },
  { separator: true },
  { label: "Nouveau groupe…", icon: FolderPlus, msg: BudgetMessage.OpenedDialog({ dialog: { kind: "newGroup" } }) },
]

/** Rows of the budget's context menu are told apart by a prefix: `c:` an expense category, `i:` an income one, `g:` a group. */
export const rowActions = (
  rowId: string,
  options: {
    readonly groups: ReadonlyArray<BudgetGroupRow>
    readonly tree: ReadonlyArray<CategoryGroup>
    readonly showHidden: boolean
  },
): ReadonlyArray<Entry> => {
  const [kind, id] = [rowId.slice(0, 1), rowId.slice(2)]
  if (kind === "g") {
    const group = options.groups.find((g) => g.id === id)
    return group ? groupActions(group) : []
  }
  const category = options.groups.flatMap((g) => g.categories).find((c) => c.id === id)
  if (!category) return []
  return kind === "i" ? incomeActions(options.tree, category, options.showHidden) : expenseActions(options.tree, category, options.showHidden)
}
