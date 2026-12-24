import { Effect, Schema } from "effect"
import { Command, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { focusRef } from "#components/dom"
import { ArrowLeft, ArrowRight, Check, ChevronDown, MoreHorizontal, Pencil, Plus, Trash2 } from "#components/icons"
import { Confirm, Dialog, Menu, type MenuEntry, Overlay } from "#components/overlays"
import { dataOf } from "#components/pickers"
import { PageHeader } from "#components/shell"
import { Button, cx, EmptyState, ErrorState, Field, Icon, IconButton, Input, SkeletonRows } from "#components/ui"
import { CreateDashboard, DeleteDashboard, fire, RefreshData, SaveDashboard } from "#data/commands"
import { GetDashboards, GetSavedViews } from "#data/queries"
import type { Dashboard, SavedView } from "#data/types"
import { DashboardWidget } from "#domain/inputs"
import { REPORT_MONTHS, UPCOMING_DAYS } from "#domain/reports"
import { AppNavigation } from "#navigation"
import { WidgetBody } from "./widgets.ts"

type Widget = typeof DashboardWidget.Type
type Kind = Widget["kind"]

const TITLES: Record<Kind, string> = {
  net_worth: "Total des comptes",
  wealth: "Patrimoine net",
  cash_flow: "Flux de trésorerie",
  spending_comparison: "Dépenses du mois",
  category_spending: "Dépenses par catégorie",
  account_balances: "Soldes des comptes",
  upcoming: "À venir",
  age_of_money: "Âge de l'argent",
  insight_view: "Vue enregistrée",
}

/** What a new widget of each kind starts with. */
const DEFAULTS: Record<Exclude<Kind, "insight_view">, Omit<Widget, "id" | "kind">> = {
  net_worth: { size: 2, months: 12 },
  wealth: { size: 2, months: 12 },
  cash_flow: { size: 1, months: 1 },
  spending_comparison: { size: 1 },
  category_spending: { size: 1, months: 1 },
  account_balances: { size: 1 },
  upcoming: { size: 1, days: 7 },
  age_of_money: { size: 1 },
}

const SPAN = { 1: "", 2: "md:col-span-2", 3: "md:col-span-3" } as const

/** The wealth page keeps a year of history. */
const WEALTH_MONTHS = 12

const periodsOf = (kind: Kind) =>
  kind === "wealth" ? REPORT_MONTHS.filter((m) => m > 1 && m <= WEALTH_MONTHS) : kind === "net_worth" ? REPORT_MONTHS.filter((m) => m > 1) : REPORT_MONTHS

const periodLabel = (months: number) => (months === 1 ? "Ce mois" : `${months} mois`)

/** An icon-sized blank, so the entries of a menu with check marks stay aligned. */
const BLANK: typeof Check = []

/** The arrows that move a widget: the one just used keeps the focus while the widget changes place. */
const MoveArrow = Html.ref("DashboardMoveArrow", "button")

const NewWidget = Schema.Struct({ kind: DashboardWidget.fields.kind, viewId: Schema.optional(Schema.String) })

const Message = UiSchema.TaggedEnum({
  Retried: {},
  ChangedOverlay: { overlay: Overlay },
  Went: { id: Schema.NullOr(Schema.String) },
  ToggledEditing: {},
  OpenedNaming: { mode: Schema.Literals(["create", "rename"]) },
  ClosedNaming: {},
  TypedName: { name: Schema.String },
  SubmittedName: {},
  Created: { id: Schema.NullOr(Schema.String) },
  AskedDelete: {},
  ClosedConfirm: {},
  ConfirmedDelete: {},
  Deleted: { ok: Schema.Boolean },
  Added: { widget: NewWidget },
  Placed: { widget: DashboardWidget },
  Changed: { widget: DashboardWidget },
  Moved: { id: Schema.String, delta: Schema.Number },
  Removed: { id: Schema.String },
})
type Message = typeof Message.Type
type H = Html.H<Message>

/** Gives a new widget its id: an id is drawn outside of `update`, which stays a pure function of its messages. */
const PlaceWidget = Command.make("PlaceWidget", { args: { widget: NewWidget } }, ({ widget }) =>
  Effect.sync(() => {
    const kind = widget.kind
    const defaults = kind === "insight_view" ? { size: 1 as const, ...(widget.viewId ? { viewId: widget.viewId } : {}) } : DEFAULTS[kind]
    return Message.Placed({ widget: { id: crypto.randomUUID(), kind, ...defaults } })
  }),
)

const currentOf = (list: ReadonlyArray<Dashboard>, id: string | undefined) => list.find((d) => d.id === id) ?? list[0]

const saveWidgets = (dashboard: Dashboard, widgets: ReadonlyArray<Widget>) => fire(SaveDashboard.make({ id: dashboard.id, widgets: [...widgets] }))

const go = (id: string | null) => AppNavigation.Dashboard.push({ search: id === null ? {} : { id } }).pipe(Command.asNoop)

/** Dashboards of widgets (reports, balances, saved views), arranged and set up in edit mode. */
export const DashboardPage = Html.component({
  name: "DashboardPage",
  props: Schema.Struct({ id: Schema.optional(Schema.String) }),
  model: Schema.Struct({
    editing: Schema.Boolean,
    naming: Schema.NullOr(Schema.Literals(["create", "rename"])),
    name: Schema.String,
    overlay: Overlay,
    /** The last move, announced to screen readers. */
    moved: Schema.NullOr(Schema.Struct({ id: Schema.String, message: Schema.String })),
    deleting: Schema.Boolean,
    pending: Schema.Boolean,
  }),
  message: Message,
  queries: {
    dashboards: { query: GetDashboards, args: () => ({}) },
    views: { query: GetSavedViews, args: () => ({}) },
  },
}).make({
  init: () => ({ editing: false, naming: null, name: "", overlay: null, moved: null, deleting: false, pending: false }),
  update: {
    Retried: ($) => $.run(RefreshData.make({ kinds: ["dashboards", "savedViews"] })),
    ChangedOverlay: ($, { overlay }) => $.evolve({ overlay }),
    Went: ($, { id }) => $.evolve({ overlay: null }).run(go(id)),
    ToggledEditing: ($) => $.evolve({ editing: !$.model.editing, overlay: null }),
    OpenedNaming: ($, { mode }) => {
      const current = currentOf(dataOf($.queries.dashboards) ?? [], $.props.id)
      return $.evolve({ naming: mode, name: mode === "rename" ? (current?.name ?? "") : "", overlay: null })
    },
    ClosedNaming: ($) => $.evolve({ naming: null }),
    TypedName: ($, { name }) => $.evolve({ name }),
    SubmittedName: ($) => {
      const name = $.model.name.trim()
      if (!name || $.model.pending) return $.model
      if ($.model.naming === "create")
        return $.evolve({ pending: true }).run(
          CreateDashboard.make({ name }).pipe(
            Command.match({ onSuccess: (created) => Message.Created({ id: created.id }), onFailure: () => Message.Created({ id: null }) }),
          ),
        )
      const current = currentOf(dataOf($.queries.dashboards) ?? [], $.props.id)
      return current ? $.evolve({ naming: null }).run(fire(SaveDashboard.make({ id: current.id, name }))) : $.evolve({ naming: null })
    },
    Created: ($, { id }) => (id === null ? $.evolve({ pending: false }) : $.evolve({ pending: false, naming: null, editing: true }).run(go(id))),
    AskedDelete: ($) => $.evolve({ deleting: true, overlay: null }),
    ClosedConfirm: ($) => $.evolve({ deleting: false }),
    ConfirmedDelete: ($) => {
      const current = currentOf(dataOf($.queries.dashboards) ?? [], $.props.id)
      if (!current || $.model.pending) return $.model
      return $.evolve({ pending: true }).run(
        DeleteDashboard.make({ id: current.id }).pipe(
          Command.match({ onSuccess: () => Message.Deleted({ ok: true }), onFailure: () => Message.Deleted({ ok: false }) }),
        ),
      )
    },
    Deleted: ($, { ok }) => (ok ? $.evolve({ pending: false, deleting: false }).run(go(null)) : $.evolve({ pending: false })),
    Added: ($, { widget }) => $.evolve({ overlay: null }).run(PlaceWidget.make({ widget })),
    Placed: ($, { widget }) => {
      const current = currentOf(dataOf($.queries.dashboards) ?? [], $.props.id)
      return current ? $.run(saveWidgets(current, [...current.widgets, widget])) : $.model
    },
    Changed: ($, { widget }) => {
      const current = currentOf(dataOf($.queries.dashboards) ?? [], $.props.id)
      return current
        ? $.evolve({ overlay: null }).run(
            saveWidgets(
              current,
              current.widgets.map((w) => (w.id === widget.id ? widget : w)),
            ),
          )
        : $.model
    },
    Removed: ($, { id }) => {
      const current = currentOf(dataOf($.queries.dashboards) ?? [], $.props.id)
      return current
        ? $.evolve({ overlay: null }).run(
            saveWidgets(
              current,
              current.widgets.filter((w) => w.id !== id),
            ),
          )
        : $.model
    },
    Moved: ($, { id, delta }) => {
      const current = currentOf(dataOf($.queries.dashboards) ?? [], $.props.id)
      const index = current?.widgets.findIndex((w) => w.id === id) ?? -1
      const item = current?.widgets[index]
      if (!current || !item) return $.model
      const widgets = current.widgets.filter((w) => w.id !== id)
      const to = Math.max(0, Math.min(widgets.length, index + delta))
      widgets.splice(to, 0, item)
      const first = to === 0
      const last = to === widgets.length - 1
      const arrow = (delta < 0 && !first) || last ? "before" : "after"
      return $.evolve({ moved: { id, message: `${TITLES[item.kind]} déplacé en position ${to + 1} sur ${widgets.length}` } }).run(
        saveWidgets(current, widgets),
        focusRef(MoveArrow.at(`${id}:${arrow}`)),
      )
    },
  },
  view: (h, m) => {
    const list = dataOf(h.queries.dashboards) ?? []
    const views = dataOf(h.queries.views) ?? []
    const current = currentOf(list, h.props.id)
    if (!current)
      return h.div
        .class("contents")
        .children(
          PageHeader(h, { title: "Tableau de bord", fromMore: true }),
          h.queries.dashboards._tag === "Failure"
            ? ErrorState(h, { onRetry: Message.Retried(), class: "px-5 py-4" })
            : h.queries.dashboards._tag === "Success"
              ? null
              : SkeletonRows(h, { rows: 8, height: 46 }),
        )
    const onOverlay = (overlay: Overlay) => Message.ChangedOverlay({ overlay })
    const addItems: Array<MenuEntry<Message>> = [
      ...(Object.keys(DEFAULTS) as Array<keyof typeof DEFAULTS>).map((kind) => ({ label: TITLES[kind], msg: Message.Added({ widget: { kind } }) })),
      { separator: true },
      ...(views.length
        ? views.map((view) => ({ label: `Vue « ${view.name} »`, msg: Message.Added({ widget: { kind: "insight_view", viewId: view.id } }) }))
        : [{ label: "Aucune vue enregistrée dans Insights", msg: Message.ChangedOverlay({ overlay: null }), disabled: true }]),
    ]
    const addMenu = (id: string, primary: boolean) =>
      Menu(h, {
        id,
        overlay: m.overlay,
        onOverlay,
        ...(primary ? { align: "start" as const } : {}),
        trigger: Button(h, primary ? { variant: "primary" } : { icon: Plus }).children("Ajouter un widget"),
        items: addItems,
      })
    return h.div.class("contents").children(
      PageHeader(h, {
        fromMore: true,
        title: "Tableau de bord",
        crumb: Menu(h, {
          id: "dashboards",
          overlay: m.overlay,
          onOverlay,
          align: "start",
          trigger: Button(h, { variant: "ghost", size: "sm", class: "-ml-2.5 max-md:h-auto max-md:text-[23px] max-md:display max-md:text-fg" })
            .attr("title", "Changer de tableau de bord")
            .children(current.name, Icon(h, ChevronDown, { size: 13 })),
          items: [
            ...list.map((d) => ({ label: d.name, icon: d.id === current.id ? Check : BLANK, msg: Message.Went({ id: d.id }) })),
            { separator: true },
            { label: "Nouveau tableau de bord…", icon: Plus, msg: Message.OpenedNaming({ mode: "create" }) },
            { label: "Renommer…", icon: Pencil, msg: Message.OpenedNaming({ mode: "rename" }) },
            { label: "Supprimer", icon: Trash2, danger: true, disabled: list.length < 2, msg: Message.AskedDelete() },
          ],
        }),
        right: [
          m.editing ? addMenu("add", false) : null,
          Button(h, { variant: m.editing ? "primary" : "secondary" })
            .on("click", Message.ToggledEditing())
            .children(m.editing ? "Terminer" : "Modifier"),
        ],
      }),
      current.widgets.length === 0
        ? EmptyState(h, { title: "Ce tableau de bord est vide.", action: addMenu("add-empty", true) })
        : h.div
            .class("grid grid-cols-3 gap-4 p-5 max-md:grid-cols-1 max-md:gap-3 max-md:px-4")
            .children(
              current.widgets.map((widget, index) =>
                widgetCard(h, { widget, editing: m.editing, overlay: m.overlay, views, first: index === 0, last: index === current.widgets.length - 1 }),
              ),
            ),
      h.span
        .class("sr-only")
        .attr("aria-live", "polite")
        .children(m.moved?.message ?? ""),
      Confirm(h, {
        open: m.deleting,
        onClose: Message.ClosedConfirm(),
        onConfirm: Message.ConfirmedDelete(),
        title: `Supprimer le tableau de bord « ${current.name} » ?`,
        pending: m.pending,
      }),
      m.naming
        ? Dialog(h, {
            key: "naming",
            open: true,
            onClose: Message.ClosedNaming(),
            title: m.naming === "create" ? "Nouveau tableau de bord" : "Renommer le tableau de bord",
            width: 400,
            body: h.form
              .attr("id", h.id("naming"))
              .class("px-5 py-4")
              .on("submit", Message.SubmittedName())
              .children(
                Field(h, {
                  label: "Nom",
                  children: Input(h)
                    .attr("autofocus", "")
                    .value(m.name)
                    .on("input", ({ value }) => Message.TypedName({ name: value })),
                }),
              ),
            footer: h.div
              .class("ml-auto flex gap-2")
              .children(
                Button(h).on("click", Message.ClosedNaming()).children("Annuler"),
                Button(h, { variant: "primary", type: "submit", disabled: !m.name.trim(), loading: m.pending })
                  .attr("form", h.id("naming"))
                  .children("Enregistrer"),
              ),
          })
        : null,
    )
  },
})

const widgetCard = (
  h: H,
  options: {
    readonly widget: Widget
    readonly editing: boolean
    readonly overlay: Overlay
    readonly views: ReadonlyArray<SavedView>
    readonly first: boolean
    readonly last: boolean
  },
) => {
  const { widget, editing, first, last } = options
  const view = widget.kind === "insight_view" ? options.views.find((v) => v.id === widget.viewId) : undefined
  const title = view?.name ?? TITLES[widget.kind]
  const mark = (on: boolean) => (on ? Check : BLANK)
  const settings: Array<MenuEntry<Message>> = [
    ...([1, 2, 3] as const).map((size) => ({
      label: size === 3 ? "Pleine largeur" : `Largeur ${size}/3`,
      icon: mark(widget.size === size),
      msg: Message.Changed({ widget: { ...widget, size } }),
    })),
    ...(widget.months !== undefined
      ? [
          { separator: true } as const,
          ...periodsOf(widget.kind).map((months) => ({
            label: periodLabel(months),
            icon: mark(widget.months === months),
            msg: Message.Changed({ widget: { ...widget, months } }),
          })),
        ]
      : []),
    ...(widget.days !== undefined
      ? [
          { separator: true } as const,
          ...UPCOMING_DAYS.map((days) => ({
            label: `${days} prochains jours`,
            icon: mark(widget.days === days),
            msg: Message.Changed({ widget: { ...widget, days } }),
          })),
        ]
      : []),
    { separator: true },
    { label: "Retirer", icon: Trash2, danger: true, msg: Message.Removed({ id: widget.id }) },
  ]
  const arrow = (side: "before" | "after", disabled: boolean) =>
    IconButton(h, {
      label: side === "before" ? "Déplacer avant" : "Déplacer après",
      icon: side === "before" ? ArrowLeft : ArrowRight,
      size: "sm",
      class: cx(disabled && "opacity-40"),
    })
      .ref(MoveArrow.at(`${widget.id}:${side}`))
      .attr("aria-disabled", disabled ? "true" : "false")
      .on("click", disabled ? () => undefined : Message.Moved({ id: widget.id, delta: side === "before" ? -1 : 1 }))
  return h.section
    .key(widget.id)
    .attrs({ "aria-label": title, "data-testid": "dashboard-widget" })
    .class("flex min-w-0 md:min-h-[220px] flex-col rounded-[10px] border border-line p-4", SPAN[widget.size], editing && "border-dashed")
    .children(
      h.header.class("flex items-center gap-2 pb-3").children(
        h.h2.class("truncate font-medium").children(title),
        h.span
          .class("text-[12px] text-faint")
          .children(widget.months !== undefined ? periodLabel(widget.months) : widget.days !== undefined ? `${widget.days} jours` : ""),
        editing
          ? h.span.class("ml-auto flex items-center gap-0.5").children(
              arrow("before", first),
              arrow("after", last),
              Menu(h, {
                id: `settings-${widget.id}`,
                overlay: options.overlay,
                onOverlay: (overlay) => Message.ChangedOverlay({ overlay }),
                trigger: IconButton(h, { label: `Réglages de ${title}`, icon: MoreHorizontal, size: "sm", iconSize: 14 }),
                items: settings,
              }),
            )
          : null,
      ),
      h.div.class("flex min-h-0 flex-1 flex-col").children(WidgetBody(h, { key: `body-${widget.id}`, props: { widget } })),
    )
}
