import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { VirtualList } from "effect/ui/kit"
import { AppContext } from "#components/app-context"
import { InlineEdit } from "#components/dates"
import { MoreHorizontal, Trash2 } from "#components/icons"
import { Confirm, Dialog, Menu, Overlay, Select } from "#components/overlays"
import { dataOf } from "#components/pickers"
import { PageHeader } from "#components/shell"
import { toast, toastThen } from "#components/toast"
import { Button, Checkbox, EmptyState, ErrorState, Field, IconButton, SearchInput, SkeletonRows, touchHitArea } from "#components/ui"
import { act, DeleteUnusedPayees, fire, MergePayees, RefreshData, RenamePayee } from "#data/commands"
import { GetCategories, GetPayees } from "#data/queries"
import type { CategoryGroup, Payee } from "#data/types"
import { formatDayShort } from "#domain/dates"
import { normalizeText } from "#domain/rules"
import { count, plural } from "#domain/text"
import { AppRoute } from "#routes"

const MergeOption = Schema.Struct({ id: Schema.String, name: Schema.String, transactionCount: Schema.Number })

const Message = UiSchema.TaggedEnum({
  Retried: {},
  Filtered: { filter: Schema.String },
  Toggled: { id: Schema.String, checked: Schema.Boolean },
  Renamed: { id: Schema.String, name: Schema.String },
  OpenedMerge: {},
  ClosedMerge: {},
  Merged: {},
  AskedCleanup: { open: Schema.Boolean },
  ChangedOverlay: { overlay: Overlay },
  ConfirmedCleanup: {},
  CleanedUp: { deleted: Schema.Number },
})
type Message = typeof Message.Type
type H = Html.H<Message>

const COLUMNS = "grid grid-cols-[20px_minmax(0,1fr)_minmax(0,1fr)_90px_90px] items-center gap-3 px-5 max-md:grid-cols-[20px_minmax(0,1fr)_70px]"

// The payees list is only rebuilt when the server answers: filtering reads its normalized names.
const indexes = new WeakMap<ReadonlyArray<Payee>, ReadonlyArray<{ readonly payee: Payee; readonly key: string }>>()
const indexOf = (payees: ReadonlyArray<Payee>) => {
  let index = indexes.get(payees)
  if (!index) {
    index = payees.filter((p) => !p.transferAccountId).map((payee) => ({ payee, key: normalizeText(payee.name) }))
    indexes.set(payees, index)
  }
  return index
}

const categoryNames = new WeakMap<ReadonlyArray<CategoryGroup>, ReadonlyMap<string, string>>()
const categoryNamesOf = (groups: ReadonlyArray<CategoryGroup>) => {
  let names = categoryNames.get(groups)
  if (!names) {
    names = new Map(groups.flatMap((g) => g.categories.map((c) => [c.id, c.name] as const)))
    categoryNames.set(groups, names)
  }
  return names
}

const visible = (payees: ReadonlyArray<Payee>, filter: string) => {
  const needle = normalizeText(filter)
  return indexOf(payees)
    .filter((p) => p.key.includes(needle))
    .map((p) => p.payee)
}

/** Payees: renamed in place, merged, and the unused ones cleaned up. */
export const PayeesSettings = Html.component({
  name: "PayeesSettings",
  model: Schema.Struct({
    filter: Schema.String,
    /** Survives filtering and cleanups: only the selected payees on screen get merged. */
    selected: Schema.Array(Schema.String),
    /** The payees being merged, captured when the dialog opens: the merge removes them from the list. */
    merging: Schema.NullOr(Schema.Array(MergeOption)),
    cleaning: Schema.Boolean,
    overlay: Overlay,
  }),
  message: Message,
  reads: { app: AppContext },
  queries: {
    payees: { query: GetPayees, args: () => ({}) },
    categories: { query: GetCategories, args: () => ({}) },
  },
}).make({
  init: () => ({ filter: "", selected: [], merging: null, cleaning: false, overlay: null }),
  update: {
    Retried: ($) => $.run(RefreshData.make({ kinds: ["payees"] })),
    Filtered: ($, { filter }) => $.evolve({ filter }),
    Toggled: ($, { id, checked }) => $.evolve({ selected: checked ? [...$.model.selected, id] : $.model.selected.filter((s) => s !== id) }),
    Renamed: ($, { id, name }) => (name.trim() === "" ? $.model : $.run(fire(RenamePayee.make({ id, name })))),
    OpenedMerge: ($) => {
      const selected = new Set($.model.selected)
      const chosen = visible(dataOf($.queries.payees) ?? [], $.model.filter).filter((p) => selected.has(p.id))
      return chosen.length < 2 ? $.model : $.evolve({ merging: chosen.map(({ id, name, transactionCount }) => ({ id, name, transactionCount })) })
    },
    ClosedMerge: ($) => $.evolve({ merging: null }),
    Merged: ($) => $.evolve({ merging: null, selected: [] }),
    AskedCleanup: ($, { open }) => $.evolve({ cleaning: open, overlay: null }),
    ChangedOverlay: ($, { overlay }) => $.evolve({ overlay }),
    ConfirmedCleanup: ($) =>
      $.evolve({ cleaning: false }).run(DeleteUnusedPayees.make({}).pipe(act((deleted) => Message.CleanedUp({ deleted }), { awaitRefresh: false }))),
    CleanedUp: ($, { deleted }) => $.run(toast(`${count(deleted, "bénéficiaire")} ${plural(deleted, "supprimé")}`)),
  },
  view: (h, m) => {
    const payees = dataOf(h.queries.payees)
    const list = payees ? visible(payees, m.filter) : []
    const selected = new Set(m.selected)
    const chosen = list.filter((p) => selected.has(p.id))
    const names = categoryNamesOf(dataOf(h.queries.categories) ?? [])
    const search = SearchInput(h, { class: "max-md:h-[44px]", wrapperClass: "mx-5 my-3 w-[300px] max-md:w-auto" })
    return h.div.class("contents").children(
      PageHeader(h, {
        fromMore: true,
        title: "Réglages",
        crumb: "Bénéficiaires",
        right: [
          chosen.length >= 2 ? Button(h, { variant: "primary" }).on("click", Message.OpenedMerge()).children(`Fusionner ${chosen.length} bénéficiaires`) : null,
          h.reads.app.mobile
            ? Menu(h, {
                id: "actions",
                overlay: m.overlay,
                onOverlay: (overlay) => Message.ChangedOverlay({ overlay }),
                trigger: IconButton(h, { label: "Actions", icon: MoreHorizontal }),
                items: [{ label: "Supprimer les inutilisés", icon: Trash2, danger: true, msg: Message.AskedCleanup({ open: true }) }],
              })
            : Button(h, { variant: "ghost", loading: h.isRunning(DeleteUnusedPayees) })
                .on("click", Message.AskedCleanup({ open: true }))
                .children("Supprimer les inutilisés"),
        ],
      }),
      search.wrap(
        search.input
          .attrs({ placeholder: "Filtrer", "aria-label": "Filtrer les bénéficiaires" })
          .value(m.filter)
          .on("input", ({ value }) => Message.Filtered({ filter: value })),
      ),
      !payees
        ? h.queries.payees._tag === "Failure"
          ? ErrorState(h, { onRetry: Message.Retried(), class: "px-5 py-4" })
          : SkeletonRows(h)
        : list.length === 0
          ? EmptyState(h, {
              title:
                m.filter.trim() === ""
                  ? "Aucun bénéficiaire pour l'instant : ils apparaissent avec vos opérations."
                  : `Aucun bénéficiaire ne correspond à « ${m.filter.trim()} ».`,
            })
          : h.div.children(
              h.div
                .class(COLUMNS, "h-[34px] border-y border-line text-[12px] text-faint")
                .children(
                  h.span,
                  h.span.children("Nom"),
                  h.span.class("max-md:hidden").children("Catégorie habituelle"),
                  h.span.class("text-right").children("Opérations"),
                  h.span.class("text-right max-md:hidden").children("Dernière"),
                ),
              VirtualList(h, {
                key: "payees",
                props: {
                  count: list.length,
                  itemSize: h.reads.app.mobile ? 44 : 36,
                  keys: list.map((p) => p.id),
                  overscan: 10,
                  initialCount: 30,
                  layout: "absolute",
                },
                view: (rows) =>
                  rows.list(h.div).children(
                    rows.items.map((index) => {
                      const p = list[index]!
                      return rows
                        .item({ element: h.div.key(p.id).class(COLUMNS, "h-9 max-md:h-[44px] border-b border-line-subtle hover:bg-hover"), index })
                        .children(payeeLine(h, p, selected.has(p.id), p.lastCategoryId ? names.get(p.lastCategoryId) : undefined))
                    }),
                  ),
              }),
            ),
      m.merging
        ? MergeDialog(h, { key: "merge", props: { options: m.merging }, onEmit: (e) => (e._tag === "Merged" ? Message.Merged() : Message.ClosedMerge()) })
        : null,
      Confirm(h, {
        key: "confirm-cleanup",
        open: m.cleaning,
        onClose: Message.AskedCleanup({ open: false }),
        onConfirm: Message.ConfirmedCleanup(),
        title: "Supprimer les bénéficiaires sans opération, règle ni échéance ?",
      }),
    )
  },
})

const payeeLine = (h: H, p: Payee, checked: boolean, categoryName: string | undefined) => [
  Checkbox(h, { checked, label: `Sélectionner ${p.name}`, onChange: (on) => Message.Toggled({ id: p.id, checked: on }) }),
  InlineEdit(h, {
    key: `name:${p.id}`,
    props: { value: p.name, label: "Nom du bénéficiaire", class: "truncate text-left hover:underline max-md:h-[44px]" },
    onEmit: ({ text }) => Message.Renamed({ id: p.id, name: text }),
    slots: { content: p.name },
  }),
  h.span.class("truncate text-muted max-md:hidden").children(categoryName ?? "—"),
  h.a
    .attr("href", AppRoute.Register.href({ params: { accountId: "all" }, search: { q: p.name } }))
    .class("num text-right text-[12px] text-muted hover:text-fg", touchHitArea)
    .children(String(p.transactionCount)),
  h.span.class("num text-right text-[12px] text-faint max-md:hidden").children(p.lastUsed ? formatDayShort(p.lastUsed) : "—"),
]

const MergeMessage = UiSchema.TaggedEnum({
  Picked: { target: Schema.String },
  ChangedOverlay: { overlay: Overlay },
  Submitted: {},
  Done: {},
  Announced: {},
  Cancelled: {},
})

const MergeDialog = Html.component({
  name: "MergePayeesDialog",
  props: Schema.Struct({ options: Schema.Array(MergeOption) }),
  model: Schema.Struct({ target: Schema.String, overlay: Overlay }),
  message: MergeMessage,
  events: UiSchema.TaggedEnum({ Merged: {}, Closed: {} }),
}).make({
  init: ($) => ({ target: $.props.options.toSorted((a, b) => b.transactionCount - a.transactionCount)[0]?.id ?? "", overlay: null }),
  update: {
    Picked: ($, { target }) => $.evolve({ target }),
    ChangedOverlay: ($, { overlay }) => $.evolve({ overlay }),
    Submitted: ($) => $.run(MergePayees.make({ sourceIds: $.props.options.map((o) => o.id), targetId: $.model.target }).pipe(act(() => MergeMessage.Done()))),
    Done: ($) => $.run(toastThen("Bénéficiaires fusionnés", MergeMessage.Announced())),
    Announced: ($) => $.emit({ _tag: "Merged" }),
    Cancelled: ($) => $.emit({ _tag: "Closed" }),
  },
  view: (h, m) => {
    const sorted = h.props.options.toSorted((a, b) => b.transactionCount - a.transactionCount)
    return h.div.class("contents").children(
      Dialog(h, {
        open: true,
        onClose: MergeMessage.Cancelled(),
        title: "Fusionner des bénéficiaires",
        description: "Toutes les opérations, échéances et règles pointeront vers le bénéficiaire conservé.",
        width: 420,
        body: h.div.class("px-5 py-4").children(
          Field(h, {
            label: "Conserver",
            group: true,
            children: Select(h, {
              id: "target",
              overlay: m.overlay,
              onOverlay: (overlay) => MergeMessage.ChangedOverlay({ overlay }),
              value: m.target,
              onChange: (target) => MergeMessage.Picked({ target: target || m.target }),
              options: sorted.map((o) => ({ value: o.id, label: `${o.name} (${o.transactionCount})` })),
              ariaLabel: "Conserver",
            }),
          }),
        ),
        footer: [
          h.span,
          Button(h, { variant: "primary", loading: h.isRunning(MergePayees) })
            .on("click", MergeMessage.Submitted())
            .children("Fusionner"),
        ],
      }),
    )
  },
})
