import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { DeleteCategoriesDialog, NewGroupDialog } from "#components/category-dialogs"
import { InlineEdit } from "#components/dates"
import { AppContext } from "#components/app-context"
import { ArrowDown, ArrowUp, Eye, EyeOff, MoreHorizontal, Plus, Trash2 } from "#components/icons"
import { ContextMenu, Menu, type MenuEntry, Overlay, type RowTrigger } from "#components/overlays"
import { dataOf } from "#components/pickers"
import { PageHeader } from "#components/shell"
import { Button, cx, EmptyState, ErrorState, Icon, IconButton, Input, revealOnHover, SkeletonRows } from "#components/ui"
import { act, fire, CreateCategory, RefreshData, ReorderCategories, UpdateCategory, UpdateCategoryGroup } from "#data/commands"
import { GetCategories } from "#data/queries"
import type { CategoryGroup } from "#data/types"

// The dialog's props are captured when it opens: after the delete, its refresh removes the
// item from the tree before the dialog has shown its toast and closed.
const Deleting = Schema.Struct({
  kind: Schema.Literals(["category", "group"]),
  id: Schema.String,
  title: Schema.String,
  description: Schema.String,
  exclude: Schema.Array(Schema.String),
})
type Deleting = typeof Deleting.Type

const deletingGroup = (g: CategoryGroup): Deleting => ({
  kind: "group",
  id: g.id,
  title: `Supprimer le groupe « ${g.name} »`,
  description: `Ses ${g.categories.length} catégories seront supprimées. Leurs opérations et budgets peuvent être transférés.`,
  exclude: g.categories.map((c) => c.id),
})

const deletingCategory = (c: { readonly id: string; readonly name: string }): Deleting => ({
  kind: "category",
  id: c.id,
  title: `Supprimer « ${c.name} »`,
  description: "Choisis où transférer ses opérations et son budget, ou laisse-les sans catégorie.",
  exclude: [c.id],
})

const Message = UiSchema.TaggedEnum({
  Retried: {},
  ChangedOverlay: { overlay: Overlay },
  MovedGroup: { id: Schema.String, delta: Schema.Number },
  MovedCategory: { id: Schema.String, delta: Schema.Number },
  RenamedGroup: { id: Schema.String, name: Schema.String },
  RenamedCategory: { id: Schema.String, name: Schema.String },
  ToggledGroup: { id: Schema.String, hidden: Schema.Boolean },
  ToggledCategory: { id: Schema.String, hidden: Schema.Boolean },
  AskedDelete: { deleting: Deleting },
  ClosedDelete: {},
  OpenedNewGroup: {},
  ClosedNewGroup: {},
  OpenedAdd: { groupId: Schema.String },
  TypedAdd: { name: Schema.String },
  SubmittedAdd: {},
  Added: {},
  ClosedAdd: {},
})
type Message = typeof Message.Type
type H = Html.H<Message>

/** The order the server takes, with one group or category moved by `delta` places. */
const reordered = (tree: ReadonlyArray<CategoryGroup>, move: { kind: "group" | "category"; id: string; delta: number }) => {
  const shift = <A extends { readonly id: string }>(list: ReadonlyArray<A>) => {
    const from = list.findIndex((item) => item.id === move.id)
    const to = from + move.delta
    if (from < 0 || to < 0 || to >= list.length) return null
    const next = [...list]
    const [item] = next.splice(from, 1)
    next.splice(to, 0, item!)
    return next
  }
  const groups =
    move.kind === "group"
      ? shift(tree)
      : tree.map((g) => {
          if (!g.categories.some((c) => c.id === move.id)) return g
          const categories = shift(g.categories)
          return categories ? { ...g, categories } : g
        })
  return groups?.map((g) => ({ groupId: g.id, categoryIds: g.categories.map((c) => c.id) })) ?? null
}

/** Groups and categories: names, order, visibility, and deletion with where their operations go. */
export const CategoriesSettings = Html.component({
  name: "CategoriesSettings",
  model: Schema.Struct({
    overlay: Overlay,
    deleting: Schema.NullOr(Deleting),
    newGroup: Schema.Boolean,
    /** The group whose "add a category" field is open. */
    adding: Schema.NullOr(Schema.String),
    name: Schema.String,
  }),
  message: Message,
  reads: { app: AppContext },
  queries: { categories: { query: GetCategories, args: () => ({}) } },
}).make({
  init: () => ({ overlay: null, deleting: null, newGroup: false, adding: null, name: "" }),
  update: {
    Retried: ($) => $.run(RefreshData.make({ kinds: ["categories"] })),
    ChangedOverlay: ($, { overlay }) => $.evolve({ overlay }),
    MovedGroup: ($, { id, delta }) => {
      const order = reordered(dataOf($.queries.categories) ?? [], { kind: "group", id, delta })
      return order ? $.evolve({ overlay: null }).run(fire(ReorderCategories.make({ order }))) : $.model
    },
    MovedCategory: ($, { id, delta }) => {
      const order = reordered(dataOf($.queries.categories) ?? [], { kind: "category", id, delta })
      return order ? $.evolve({ overlay: null }).run(fire(ReorderCategories.make({ order }))) : $.model
    },
    RenamedGroup: ($, { id, name }) => (name.trim() === "" ? $.model : $.run(fire(UpdateCategoryGroup.make({ id, name })))),
    RenamedCategory: ($, { id, name }) => (name.trim() === "" ? $.model : $.run(fire(UpdateCategory.make({ id, name })))),
    ToggledGroup: ($, { id, hidden }) => $.evolve({ overlay: null }).run(fire(UpdateCategoryGroup.make({ id, hidden }))),
    ToggledCategory: ($, { id, hidden }) => $.evolve({ overlay: null }).run(fire(UpdateCategory.make({ id, hidden }))),
    AskedDelete: ($, { deleting }) => $.evolve({ deleting, overlay: null }),
    ClosedDelete: ($) => $.evolve({ deleting: null }),
    OpenedNewGroup: ($) => $.evolve({ newGroup: true }),
    ClosedNewGroup: ($) => $.evolve({ newGroup: false }),
    OpenedAdd: ($, { groupId }) => $.evolve({ adding: groupId, name: "" }),
    TypedAdd: ($, { name }) => $.evolve({ name }),
    SubmittedAdd: ($) => {
      const groupId = $.model.adding
      if (groupId === null || $.model.name.trim() === "") return $.model
      return $.run(CreateCategory.make({ groupId, name: $.model.name }).pipe(act(() => Message.Added(), { awaitRefresh: false })))
    },
    Added: ($) => $.evolve({ name: "" }),
    ClosedAdd: ($) => $.evolve({ adding: null }),
  },
  view: (h, m) => {
    const tree = dataOf(h.queries.categories)
    return h.div.class("contents").children(
      PageHeader(h, {
        fromMore: true,
        title: "Réglages",
        crumb: "Catégories",
        right: Button(h, { icon: Plus })
          .attr("aria-label", "Nouveau groupe")
          .on("click", Message.OpenedNewGroup())
          .children(h.span.children(h.span.class("max-[22.5rem]:hidden").children("Nouveau "), h.span.class("max-[22.5rem]:capitalize").children("groupe"))),
      }),
      tree?.length === 0
        ? EmptyState(h, {
            title: "Aucune catégorie pour l'instant.",
            action: Button(h, { icon: Plus }).on("click", Message.OpenedNewGroup()).children("Nouveau groupe"),
          })
        : tree
          ? ContextMenu(h, {
              id: "categories",
              overlay: m.overlay,
              onOverlay: (overlay) => Message.ChangedOverlay({ overlay }),
              itemsFor: (rowId) => menuFor(tree, rowId),
              rows: (trigger) =>
                h.div.class("max-w-[860px]").children(tree.map((g, gi) => groupSection(h, tree, g, gi, { ...m, mobile: h.reads.app.mobile }, trigger))),
            })
          : h.queries.categories._tag === "Failure"
            ? ErrorState(h, { onRetry: Message.Retried(), class: "px-5 py-4" })
            : SkeletonRows(h),
      m.newGroup ? NewGroupDialog(h, { key: "new-group", onEmit: () => Message.ClosedNewGroup() }) : null,
      m.deleting ? DeleteCategoriesDialog(h, { key: `delete:${m.deleting.id}`, props: m.deleting, onEmit: () => Message.ClosedDelete() }) : null,
    )
  },
})

// The rows' menu ids: `g:<id>` for a group, `c:<id>` for a category.
const groupMoves = (tree: ReadonlyArray<CategoryGroup>, gi: number) => {
  const g = tree[gi]!
  return {
    up: gi > 0 && !g.isIncome && !tree[gi - 1]!.isIncome,
    down: gi < tree.length - 1 && !g.isIncome && !tree[gi + 1]!.isIncome,
  }
}

const groupActions = (group: CategoryGroup): Array<MenuEntry<Message>> => [
  {
    label: group.hidden ? "Afficher" : "Masquer",
    icon: group.hidden ? Eye : EyeOff,
    msg: Message.ToggledGroup({ id: group.id, hidden: !group.hidden }),
  },
  { label: "Supprimer…", danger: true, icon: Trash2, msg: Message.AskedDelete({ deleting: deletingGroup(group) }) },
]

const moveEntries = (moves: { up: boolean; down: boolean }, msg: (delta: number) => Message): Array<MenuEntry<Message>> => [
  { label: "Monter", icon: ArrowUp, msg: msg(-1), disabled: !moves.up },
  { label: "Descendre", icon: ArrowDown, msg: msg(1), disabled: !moves.down },
]

const menuFor = (tree: ReadonlyArray<CategoryGroup>, rowId: string): Array<MenuEntry<Message>> => {
  const id = rowId.slice(2)
  if (rowId.startsWith("g:")) {
    const gi = tree.findIndex((g) => g.id === id)
    if (gi < 0) return []
    const group = tree[gi]!
    return [...moveEntries(groupMoves(tree, gi), (delta) => Message.MovedGroup({ id, delta })), { separator: true }, ...groupActions(group)]
  }
  for (const g of tree) {
    const ci = g.categories.findIndex((c) => c.id === id)
    if (ci < 0) continue
    const category = g.categories[ci]!
    return [
      ...moveEntries({ up: ci > 0, down: ci < g.categories.length - 1 }, (delta) => Message.MovedCategory({ id, delta })),
      { separator: true },
      {
        label: category.hidden ? "Afficher" : "Masquer",
        icon: category.hidden ? Eye : EyeOff,
        msg: Message.ToggledCategory({ id, hidden: !category.hidden }),
      },
      { label: "Supprimer…", danger: true, icon: Trash2, msg: Message.AskedDelete({ deleting: deletingCategory(category) }) },
    ]
  }
  return []
}

const inlineName = (h: H, options: { key: string; value: string; onSave: (name: string) => Message; class?: string | undefined }) =>
  InlineEdit(h, {
    key: options.key,
    props: { value: options.value, label: "Nom", class: cx("truncate text-left hover:underline max-md:h-[44px] max-md:min-w-[44px]", options.class) },
    onEmit: ({ text }) => options.onSave(text),
    slots: { content: options.value },
  })

const moveButtons = (h: H, moves: { up: boolean; down: boolean }, msg: (delta: number) => Message) => [
  IconButton(h, { label: "Monter", icon: ArrowUp, size: "sm", iconSize: 13, disabled: !moves.up }).on("click", msg(-1)),
  IconButton(h, { label: "Descendre", icon: ArrowDown, size: "sm", iconSize: 13, disabled: !moves.down }).on("click", msg(1)),
]

const groupSection = (
  h: H,
  tree: ReadonlyArray<CategoryGroup>,
  g: CategoryGroup,
  gi: number,
  m: { overlay: Overlay; adding: string | null; name: string; mobile: boolean },
  trigger: RowTrigger,
) => {
  const moves = groupMoves(tree, gi)
  // A phone row has room for one button: it opens the menu a right click or a long press opens.
  const rowMenu = (rowId: string, name: string) =>
    Menu(h, {
      id: `row:${rowId}`,
      overlay: m.overlay,
      onOverlay: (overlay) => Message.ChangedOverlay({ overlay }),
      trigger: IconButton(h, { label: `Actions de ${name}`, icon: MoreHorizontal, class: "ml-auto" }),
      items: menuFor(tree, rowId),
    })
  return h.section.key(g.id).children(
    trigger(
      h.div
        .key(`g:${g.id}`)
        .attr("tabindex", "-1")
        .class(
          "group flex h-[34px] items-center gap-2 max-md:h-[48px] border-b border-line-subtle bg-row-group px-5 font-medium text-fg-2 data-[popup-open]:bg-hover",
        ),
      `g:${g.id}`,
    ).children(
      inlineName(h, { key: `name:${g.id}`, value: g.name, onSave: (name) => Message.RenamedGroup({ id: g.id, name }) }),
      g.isIncome ? h.span.class("text-[11px] font-normal text-faint").children("revenus") : null,
      g.hidden ? h.span.class("text-[11px] font-normal text-faint").children("masqué") : null,
      m.mobile
        ? rowMenu(`g:${g.id}`, g.name)
        : h.span.class(cx("ml-auto flex items-center gap-1", revealOnHover)).children(
            moveButtons(h, moves, (delta) => Message.MovedGroup({ id: g.id, delta })),
            Menu(h, {
              id: `group-${g.id}`,
              overlay: m.overlay,
              onOverlay: (overlay) => Message.ChangedOverlay({ overlay }),
              trigger: IconButton(h, { label: "Actions du groupe", icon: MoreHorizontal, size: "sm", iconSize: 13 }),
              items: groupActions(g),
            }),
          ),
    ),
    g.categories.map((c, ci) =>
      trigger(
        h.div
          .key(`c:${c.id}`)
          .attrs({ "data-testid": "category-settings-row", tabindex: "-1" })
          .class("group flex h-9 items-center gap-2 max-md:h-[48px] border-b border-line-subtle pl-9 pr-5 hover:bg-hover data-[popup-open]:bg-hover"),
        `c:${c.id}`,
      ).children(
        inlineName(h, {
          key: `name:${c.id}`,
          value: c.name,
          class: c.hidden ? "text-faint" : undefined,
          onSave: (name) => Message.RenamedCategory({ id: c.id, name }),
        }),
        c.hidden ? h.span.class("text-[11px] text-faint").children("masquée") : null,
        m.mobile
          ? rowMenu(`c:${c.id}`, c.name)
          : h.span.class(cx("ml-auto flex items-center gap-1", revealOnHover)).children(
              moveButtons(h, { up: ci > 0, down: ci < g.categories.length - 1 }, (delta) => Message.MovedCategory({ id: c.id, delta })),
              IconButton(h, { label: c.hidden ? "Afficher" : "Masquer", icon: c.hidden ? Eye : EyeOff, size: "sm", iconSize: 13 }).on(
                "click",
                Message.ToggledCategory({ id: c.id, hidden: !c.hidden }),
              ),
              IconButton(h, { label: "Supprimer", icon: Trash2, size: "sm", iconSize: 13 }).on("click", Message.AskedDelete({ deleting: deletingCategory(c) })),
            ),
      ),
    ),
    m.adding === g.id
      ? h.form
          .key("add")
          .class("flex h-9 items-center gap-2 border-b border-line-subtle pl-9 pr-5 max-md:h-[56px]")
          .on("submit", Message.SubmittedAdd(), { preventDefault: true })
          .children(
            Input(h, "h-7 max-w-[280px]")
              .attrs({ placeholder: "Nom de la catégorie", autofocus: "" })
              .value(m.name)
              .on("input", ({ value }) => Message.TypedAdd({ name: value })),
            Button(h, { size: "sm", type: "submit", variant: "primary", loading: h.isRunning(CreateCategory) }).children("Ajouter"),
            Button(h, { size: "sm", variant: "ghost" }).on("click", Message.ClosedAdd()).children("Fermer"),
          )
      : h.button
          .key("add")
          .attr("type", "button")
          .class("flex h-8 w-full items-center gap-1.5 max-md:h-[44px] border-b border-line-subtle pl-9 text-[12px] text-faint hover:text-fg")
          .on("click", Message.OpenedAdd({ groupId: g.id }))
          .children(Icon(h, Plus, { size: 12 }), "Ajouter une catégorie"),
  )
}
