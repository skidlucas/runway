import { Schema, Stream } from "effect"
import { Command, Subscription, UiSchema, type View } from "effect/ui"
import { Html } from "effect/ui/html"
import { AppContext } from "#components/app-context"
import { AssetDialog } from "#components/asset-dialog"
import { Sparkline } from "#components/charts"
import { creditOf, DataCredit } from "#components/data-credit"
import { List, MoreHorizontal, Pencil, Plus, RefreshCw, Trash2 } from "#components/icons"
import { LoanScheduleDialog } from "#components/loan-schedule"
import { Confirm, ContextMenu, Menu, type MenuEntry, Overlay, type RowTrigger, Sheet } from "#components/overlays"
import { dataOf } from "#components/pickers"
import { PageHeader } from "#components/shell"
import { ShowToast, toast } from "#components/toast"
import {
  Button,
  Chip,
  cx,
  EmptyState,
  ErrorState,
  heroAmountClass,
  Icon,
  IconButton,
  Money,
  SectionTitle,
  SkeletonRows,
  Tabs,
  touchHitArea,
} from "#components/ui"
import { act, DeleteAsset, fire, RefreshData, RefreshValuations, UpdateAsset } from "#data/commands"
import { GetWealth } from "#data/queries"
import type { RefreshResult, WealthItem, WealthOverview } from "#data/types"
import { type Day, formatDayLong, formatDayShort, formatMonthLong, type Month } from "#domain/dates"
import { formatMoney, formatPercent, formatUnitPrice } from "#domain/money"
import { count, plural } from "#domain/text"
import {
  type AllocationSlice,
  ASSET_TYPES,
  type AssetType,
  applyShare,
  assetTypeTotals,
  FULL_SHARE,
  formatShare,
  historyChange,
  isAutomaticSource,
  loanEndMonth,
  loanMonthlyPayment,
  loanSchedule,
  nextInstallment,
  PROPERTY_TYPE_LABELS,
  RETAINED_KINDS,
  RETAINED_LABELS,
  type RetainedKind,
  TYPE_LABELS,
  TYPE_PLURAL_LABELS,
  type WealthBucket,
} from "#domain/wealth"
import { AppNavigation } from "#navigation"
import { AppRoute } from "#routes"
import { AddEstimate, CoinChart } from "./detail-parts.ts"
import {
  BUCKET_COLOR,
  Change,
  captionTone,
  dataAge,
  estimateCaption,
  euros,
  HistoryBars,
  sortItems,
  startsTrends,
  Trend,
  TrendCells,
  TrendLabels,
} from "./format.ts"

const Filter = Schema.Literals(["all", "real_estate", "loans", "investments", "crypto", "objects", "vehicles", "cash"])
type Filter = typeof Filter.Type

const MOBILE_FILTERS: ReadonlyArray<{ value: Filter; label: string }> = [
  { value: "all", label: "Tout" },
  { value: "real_estate", label: "Immo" },
  { value: "loans", label: "Emprunts" },
  { value: "investments", label: "Placements" },
  { value: "crypto", label: "Crypto" },
  { value: "objects", label: "Objets" },
  { value: "vehicles", label: "Véhicules" },
  { value: "cash", label: "Liquidités" },
]

/** The id of the rows' context menu: the row's id follows it. */
const ROWS = "assets"

const Message = UiSchema.TaggedEnum({
  Retried: {},
  ChangedOverlay: { overlay: Overlay },
  ChangedRowMenu: { overlay: Overlay },
  Selected: { id: Schema.String },
  ClosedSheet: {},
  PickedType: { type: Schema.NullOr(Schema.Literals(ASSET_TYPES)) },
  PickedFilter: { filter: Filter },
  OpenedDialog: { id: Schema.NullOr(Schema.String) },
  ClosedDialog: {},
  SavedAsset: { id: Schema.String },
  Refreshed: { ids: Schema.Array(Schema.String) },
  RefreshedStale: {},
  ToastedRefresh: { updated: Schema.Number, failures: Schema.Array(Schema.Struct({ name: Schema.String, message: Schema.String })) },
  AskedDelete: { id: Schema.String },
  ClosedConfirm: {},
  ConfirmedDelete: {},
  Deleted: {},
  OpenedLoan: { id: Schema.String },
  ClosedLoan: {},
  PickedRetained: { id: Schema.String, retained: Schema.Literals(RETAINED_KINDS) },
  Retained: {},
  WentToAccount: { id: Schema.String },
})
type Message = typeof Message.Type
type H = Html.H<Message>

const refreshed = (r: RefreshResult) => Message.ToastedRefresh({ updated: r.updated, failures: r.failures.map((f) => ({ name: f.name, message: f.message })) })

/** Real estate, investments, loans and other assets beside the accounts, with their history and estimates. */
export const WealthPage = Html.component({
  name: "WealthPage",
  props: Schema.Struct({ type: Schema.optional(Schema.Literals(ASSET_TYPES)), new: Schema.optional(Schema.Boolean) }),
  model: Schema.Struct({
    selectedId: Schema.NullOr(Schema.String),
    /** The asset being edited, or `null` inside for a new one. */
    dialog: Schema.NullOr(Schema.Struct({ id: Schema.NullOr(Schema.String) })),
    overlay: Overlay,
    deleting: Schema.NullOr(Schema.String),
    loan: Schema.NullOr(Schema.String),
    filter: Filter,
    /** Out-of-date automatic estimates are fetched once per visit. */
    autoRefreshed: Schema.Boolean,
  }),
  message: Message,
  reads: { app: AppContext },
  queries: { wealth: { query: GetWealth, args: () => ({}) } },
}).make({
  init: () => ({ selectedId: null, dialog: null, overlay: null, deleting: null, loan: null, filter: "all", autoRefreshed: false }),
  update: {
    Retried: ($) => $.run(RefreshData.make({ kinds: ["assets"] })),
    ChangedOverlay: ($, { overlay }) => $.evolve({ overlay }),
    // On desktop, a right click on a row also selects it, as the detail then shows what the menu acts on.
    // Not on mobile, where the selected row is the one open in a sheet.
    ChangedRowMenu: ($, { overlay }) => {
      const row = overlay?.id.startsWith(`${ROWS}:`) ? overlay.id.slice(ROWS.length + 1) : null
      return $.evolve(row ? { overlay, selectedId: row } : { overlay })
    },
    Selected: ($, { id }) => $.evolve({ selectedId: id }),
    ClosedSheet: ($) => $.evolve({ selectedId: null }),
    PickedType: ($, { type }) => $.run(AppNavigation.Wealth.push({ search: type === null ? {} : { type } }).pipe(Command.asNoop)),
    PickedFilter: ($, { filter }) => $.evolve({ filter }),
    OpenedDialog: ($, { id }) => $.evolve({ dialog: { id }, overlay: null }),
    ClosedDialog: ($) => {
      const closed = $.evolve({ dialog: null })
      const { type } = $.props
      return $.props.new ? closed.run(AppNavigation.Wealth.push({ search: type ? { type } : {} }).pipe(Command.asNoop)) : closed
    },
    SavedAsset: ($, { id }) => $.evolve({ selectedId: id }),
    Refreshed: ($, { ids }) => $.evolve({ overlay: null }).run(RefreshValuations.make({ ids: [...ids] }).pipe(act(refreshed, { awaitRefresh: false }))),
    RefreshedStale: ($) => $.evolve({ autoRefreshed: true }).run(fire(RefreshValuations.make({}))),
    ToastedRefresh: ($, { updated, failures }) =>
      $.run(
        failures.length === 0
          ? toast(`${count(updated, "estimation")} ${plural(updated, "mise")} à jour`)
          : ShowToast.make({
              message: `${updated} à jour · échec pour ${failures.map((f) => f.name).join(", ")} : ${failures[0]!.message}`,
              duration: 7000,
            }),
      ),
    AskedDelete: ($, { id }) => $.evolve({ deleting: id, overlay: null }),
    ClosedConfirm: ($) => $.evolve({ deleting: null }),
    ConfirmedDelete: ($) => {
      const id = $.model.deleting
      if (id === null) return $.model
      return $.run(DeleteAsset.make({ id }).pipe(act(() => Message.Deleted(), { awaitRefresh: false })))
    },
    Deleted: ($) => $.evolve({ deleting: null }).run(toast("Bien supprimé")),
    OpenedLoan: ($, { id }) => $.evolve({ loan: id }),
    ClosedLoan: ($) => $.evolve({ loan: null }),
    PickedRetained: ($, { id, retained }) => {
      const item = dataOf($.queries.wealth)?.items.find((i) => i.id === id)
      if (!item || item.kind !== "asset" || retained === item.retained || !item.source) return $.model
      const input = {
        name: item.name,
        type: item.type,
        subtitle: item.subtitle,
        purchase: item.purchase,
        declared: item.declared,
        retained,
        share: item.share,
        source: item.source,
        notes: item.notes,
      }
      return $.run(UpdateAsset.make({ id, input }).pipe(act(() => Message.Retained(), { awaitRefresh: false })))
    },
    Retained: ($) => $.run(toast("Valeur retenue modifiée")),
    WentToAccount: ($, { id }) => $.evolve({ overlay: null }).run(AppNavigation.Register.push({ params: { accountId: id }, search: {} }).pipe(Command.asNoop)),
  },
  subscriptions: ({ model, queries }) => [
    !model.autoRefreshed && dataOf(queries.wealth)?.needsRefresh === true && Subscription.make("refresh-stale", Stream.make(Message.RefreshedStale())),
  ],
  view: (h, m) => {
    const data = dataOf(h.queries.wealth)
    const { mobile } = h.reads.app
    const refreshing = h.isRunning(RefreshValuations)
    const items = data ? sortedOf(data.items) : []
    const allExcluded = data ? sortedOf(data.excluded) : []
    const editing = m.dialog ?? (h.props.new ? { id: null } : null)
    const editedItem = editing?.id ? ([...items, ...allExcluded].find((i) => i.id === editing.id) ?? null) : null
    const credits = [...new Set(items.map((i) => creditOf(i.source)).filter((c) => c !== null))]
    const actionsFor = (item: WealthItem): Array<MenuEntry<Message>> =>
      item.kind === "account"
        ? [{ label: "Voir les opérations", icon: List, msg: Message.WentToAccount({ id: item.id }) }]
        : [
            { label: "Modifier", icon: Pencil, msg: Message.OpenedDialog({ id: item.id }) },
            ...(isAutomaticSource(item.source)
              ? [{ label: "Mettre à jour l'estimation", icon: RefreshCw, msg: Message.Refreshed({ ids: [item.id] }), disabled: refreshing }]
              : []),
            { separator: true },
            { label: "Supprimer", danger: true, icon: Trash2, msg: Message.AskedDelete({ id: item.id }) },
          ]
    const deleting = m.deleting === null ? undefined : items.find((i) => i.id === m.deleting)
    const loanItem = m.loan === null ? undefined : items.find((i) => i.id === m.loan)
    const ctx: Ctx = { overlay: m.overlay, refreshing, actionsFor, today: data?.today ?? h.reads.app.today, months: data?.months ?? [] }
    return h.div.class("contents").children(
      PageHeader(h, {
        fromMore: true,
        title: "Patrimoine",
        right: [
          Button(h, { variant: "ghost", disabled: refreshing, class: "max-md:hidden" })
            .on("click", Message.Refreshed({ ids: items.filter((i) => isAutomaticSource(i.source)).map((i) => i.id) }))
            .children(Icon(h, RefreshCw, { size: 14, class: cx(refreshing && "animate-spin") }), "Mettre à jour"),
          Button(h, { icon: Plus })
            .on("click", Message.OpenedDialog({ id: null }))
            .children("Ajouter un bien"),
        ],
      }),
      !data
        ? h.queries.wealth._tag === "Failure"
          ? ErrorState(h, { onRetry: Message.Retried(), class: "px-5 py-4" })
          : SkeletonRows(h, { rows: 10, height: 46 })
        : mobile
          ? mobileWealth(h, data, items, allExcluded, m, ctx)
          : desktopWealth(h, data, items, allExcluded, h.props.type, m.selectedId, ctx),
      credits.length > 0 ? h.p.class("flex flex-wrap gap-x-3 px-5 py-3 max-md:pb-6").children(credits.map((c) => DataCredit(h, c))) : null,
      editing && (editing.id === null || editedItem)
        ? AssetDialog(h, {
            key: `asset:${editing.id ?? "new"}`,
            props: { item: editedItem },
            onEmit: { Saved: ({ id }) => Message.SavedAsset({ id }), Closed: () => Message.ClosedDialog() },
          })
        : null,
      Confirm(h, {
        open: deleting !== undefined,
        onClose: Message.ClosedConfirm(),
        onConfirm: Message.ConfirmedDelete(),
        title: `Supprimer « ${deleting?.name ?? ""} » et son historique ?`,
        pending: h.isRunning(DeleteAsset),
      }),
      loanItem?.source?.kind === "loan"
        ? LoanScheduleDialog(h, {
            key: `loan:${loanItem.id}`,
            props: { assetId: loanItem.id, terms: loanItem.source, today: ctx.today },
            onEmit: () => Message.ClosedLoan(),
          })
        : null,
    )
  },
})

// The overview's lists only change with the data: sorting them once per answer is enough.
const sorted = new WeakMap<ReadonlyArray<WealthItem>, ReadonlyArray<WealthItem>>()
const sortedOf = (items: ReadonlyArray<WealthItem>) => {
  let list = sorted.get(items)
  if (!list) {
    list = sortItems(items)
    sorted.set(items, list)
  }
  return list
}

type Ctx = {
  readonly overlay: Overlay
  readonly refreshing: boolean
  readonly actionsFor: (item: WealthItem) => Array<MenuEntry<Message>>
  readonly today: Day
  readonly months: ReadonlyArray<Month>
}

type Model = { readonly selectedId: string | null; readonly filter: Filter; readonly overlay: Overlay }

const rowMenu = (
  h: H,
  ctx: Ctx,
  items: ReadonlyArray<WealthItem>,
  onOverlay: (overlay: Overlay) => Message,
  rows: (trigger: RowTrigger) => View.Input<Message>,
) =>
  ContextMenu(h, {
    id: ROWS,
    overlay: ctx.overlay,
    onOverlay,
    itemsFor: (id) => {
      const item = items.find((i) => i.id === id)
      return item ? ctx.actionsFor(item) : []
    },
    rows,
  })

// --- Desktop ---------------------------------------------------------------------

const desktopWealth = (
  h: H,
  data: WealthOverview,
  items: ReadonlyArray<WealthItem>,
  allExcluded: ReadonlyArray<WealthItem>,
  type: AssetType | undefined,
  selectedId: string | null,
  ctx: Ctx,
) => {
  const shown = type ? items.filter((i) => i.type === type) : items
  const excluded = allExcluded.filter((i) => !type || i.type === type)
  const selected = [...shown, ...excluded].find((i) => i.id === selectedId) ?? shown.find((i) => i.kind === "asset") ?? shown[0] ?? excluded[0] ?? null
  const types = assetTypeTotals([...items, ...allExcluded], { includeAccounts: true })
  const selectedRowId = selected?.id ?? null
  return h.div.class("grid min-h-[calc(100vh-48px)] grid-cols-[minmax(0,1fr)_340px] max-[1100px]:grid-cols-1").children(
    h.div.class("flex min-w-0 flex-col border-r border-line max-[1100px]:border-r-0").children(
      types.length > 0
        ? Tabs(h, {
            key: "types",
            label: "Type de bien",
            value: type ?? "all",
            onChange: (v) => Message.PickedType({ type: v === "all" ? null : v }),
            items: [{ value: "all" as const, label: "Tout" }, ...types.map((t) => ({ value: t.type, label: TYPE_PLURAL_LABELS[t.type] }))],
            class: "pt-1",
          })
        : null,
      type
        ? typeSummary(
            h,
            type,
            shown,
            data.closed.filter((c) => c.type === type),
            data.months,
          )
        : summary(h, data),
      rowMenu(
        h,
        ctx,
        [...shown, ...excluded],
        (overlay) => Message.ChangedRowMenu({ overlay }),
        (trigger) =>
          h.div.class("contents").children(
            shown.length === 0
              ? excluded.length > 0
                ? null
                : EmptyState(h, {
                    title: "Aucun bien pour l'instant.",
                    action: Button(h, { variant: "primary" })
                      .on("click", Message.OpenedDialog({ id: null }))
                      .children("Ajouter un bien"),
                  })
              : type === "crypto"
                ? cryptoTable(h, shown, selectedRowId, ctx.today, trigger)
                : assetTable(h, "Biens", shown, selectedRowId, ctx.today, trigger),
            excluded.length > 0
              ? h.section
                  .attr("aria-label", "Hors patrimoine")
                  .class("mt-4")
                  .children(excludedTitle(h, excluded), assetTable(h, "Comptes", excluded, selectedRowId, ctx.today, trigger))
              : null,
          ),
      ),
    ),
    h.aside.class("bg-panel max-[1100px]:border-t max-[1100px]:border-line").children(selected ? detail(h, selected, ctx).key(selected.id) : null),
  )
}

const typeSummary = (h: H, type: AssetType, items: ReadonlyArray<WealthItem>, closed: WealthOverview["closed"], months: ReadonlyArray<Month>) => {
  const total = items.reduce((sum, i) => sum + i.value, 0)
  const history = months.map((_, m) => [...items, ...closed].reduce((sum, i) => sum + i.history[m]!, 0))
  return h.div
    .class("flex items-baseline gap-3 border-b border-line px-5 pb-4 pt-5")
    .children(
      h.span.class(heroAmountClass).children(euros(total)),
      Change(h, historyChange(history, months, total), months),
      h.span.class("ml-auto text-faint").children(TYPE_PLURAL_LABELS[type]),
    )
}

const allocationBar = (h: H, slices: ReadonlyArray<AllocationSlice>, className?: string) => {
  const visible = slices.filter((s) => s.fraction > 0)
  if (visible.length === 0) return null
  return h.div
    .attrs({ role: "img", "aria-label": "Répartition du patrimoine" })
    .class("flex h-2 gap-[2px] overflow-hidden rounded-[4px]", className)
    .children(
      visible.map((s) =>
        h.div
          .key(s.bucket)
          .attr("title", `${s.label} · ${euros(s.value)}`)
          .style({ width: `${s.fraction * 100}%`, background: BUCKET_COLOR[s.bucket] }),
      ),
    )
}

const summary = (h: H, data: WealthOverview) =>
  h.div.class("flex flex-col gap-3 border-b border-line px-5 pb-4 pt-5").children(
    h.div
      .class("flex items-baseline gap-3")
      .children(
        h.span.class(heroAmountClass).attr("data-testid", "net-worth").children(euros(data.netWorth)),
        Change(h, data.change, data.months),
        h.span.class("ml-auto text-faint").children("Patrimoine net"),
      ),
    allocationBar(h, data.allocation),
    h.div.class("flex flex-wrap gap-x-[18px] gap-y-1 text-[12px] text-fg-3").children(
      data.allocation.map((s) =>
        h.span
          .key(s.bucket)
          .class("flex items-center gap-1.5")
          .children(
            h.span.class("h-2 w-2 rounded-[2px]").style({ background: BUCKET_COLOR[s.bucket] }),
            `${s.label} `,
            h.span.class("num").children(euros(s.value)),
          ),
      ),
    ),
  )

const excludedTitle = (h: H, items: ReadonlyArray<WealthItem>) =>
  SectionTitle(h, "Hors patrimoine", h.span.class("num text-muted").children(euros(items.reduce((sum, i) => sum + i.value, 0))))

const COLUMNS = "grid grid-cols-[minmax(0,1fr)_110px_110px_160px] items-center gap-3 px-5"
const ROW = "h-[46px] w-full border-b border-line-subtle text-left hover:bg-hover"

const nameCell = (h: H, item: WealthItem) =>
  h.span
    .class("flex min-w-0 items-center gap-1.5")
    .children(
      h.span.class("truncate").attr("title", item.name).children(item.name),
      item.share === FULL_SHARE ? null : Chip(h, "neutral", "shrink-0").children(formatShare(item.share)),
    )

const assetTable = (h: H, label: string, items: ReadonlyArray<WealthItem>, selectedId: string | null, today: Day, trigger: RowTrigger) =>
  h.div.attrs({ role: "group", "aria-label": label }).children(
    h.div
      .attr("aria-hidden", "true")
      .class(COLUMNS, "h-[34px] border-b border-line text-[12px] text-faint")
      .children(
        h.span.children("Bien"),
        h.span.class("text-right").children("Achat"),
        h.span.class("text-right").children("Déclarée"),
        h.span.class("text-right").children("Estimée"),
      ),
    items.flatMap((item, i) => {
      const caption = estimateCaption(item, today)
      const sign = item.isLiability ? -1 : 1
      const own = (amount: number) => applyShare(amount, item.share)
      return [
        startsTrends(items, i)
          ? h.div
              .key(`trends-${item.id}`)
              .attr("aria-hidden", "true")
              .class(COLUMNS, "h-[24px] border-b border-line-subtle text-[11px] text-faint")
              .children(h.span.class("col-start-4 flex justify-end").children(TrendLabels(h)))
          : null,
        trigger(h.div.key(item.id).attr("tabindex", "-1").class("data-[popup-open]:bg-hover"), item.id).children(
          h.button
            .attrs({ type: "button", "aria-pressed": selectedId === item.id ? "true" : "false", "data-testid": "asset-row" })
            .class(COLUMNS, ROW, selectedId === item.id && "bg-hover")
            .on("click", Message.Selected({ id: item.id }))
            .children(
              h.span
                .class("flex min-w-0 flex-col gap-0.5")
                .children(
                  nameCell(h, item),
                  h.span
                    .class("truncate text-[11px] text-faint")
                    .children(
                      `${item.isLiability ? "Passif" : TYPE_LABELS[item.type]}${item.subtitle ? ` · ${item.subtitle}` : ""}${item.trend && item.trend.date !== today ? ` · ${formatDayShort(item.trend.date)}` : ""}`,
                    ),
                ),
              h.span.class("num text-right text-[12px] text-muted").children(item.purchase ? euros(own(item.purchase.amount)) : "—"),
              h.span.class("num text-right text-[12px] text-fg-2").children(item.declared ? euros(own(item.declared.amount)) : "—"),
              h.span
                .class("flex min-w-0 flex-col items-end gap-0.5")
                .children(
                  h.span
                    .class("num text-[12px]", item.retainedUsed !== "estimated" && "text-muted")
                    .children(item.estimate ? euros(sign * own(item.estimate.amount)) : "—"),
                  item.trend
                    ? TrendCells(h, item.trend, "text-[11px]")
                    : h.span.class("max-w-full truncate text-[11px]", captionTone[caption.tone]).children(caption.text),
                ),
            ),
        ),
      ]
    }),
  )

// Between 1100 and 1300 px the detail panel sits beside the table and leaves no room for the sparkline.
const CRYPTO_COLUMNS =
  "grid grid-cols-[minmax(0,1fr)_96px_64px_64px_96px_96px] min-[1101px]:max-[1300px]:grid-cols-[minmax(0,1fr)_96px_64px_64px_96px] items-center gap-3 px-5"
const SPARKLINE_COLUMN = "min-[1101px]:max-[1300px]:hidden"

/** The Crypto tab: price and trends instead of the purchase and declared values. */
const cryptoTable = (h: H, items: ReadonlyArray<WealthItem>, selectedId: string | null, today: Day, trigger: RowTrigger) =>
  h.div.attrs({ role: "group", "aria-label": "Crypto" }).children(
    h.div
      .attr("aria-hidden", "true")
      .class(CRYPTO_COLUMNS, "h-[34px] border-b border-line text-[12px] text-faint")
      .children(
        h.span.children("Bien"),
        h.span.class("text-right").children("Cours"),
        h.span.class("text-right").children("24 h"),
        h.span.class("text-right").children("7 j"),
        h.span.class("text-right", SPARKLINE_COLUMN).children("7 derniers jours"),
        h.span.class("text-right").children("Valeur"),
      ),
    items.map((item) => {
      const unit = item.estimate?.unitPrice ?? null
      const caption = estimateCaption(item, today)
      return trigger(h.div.key(item.id).attr("tabindex", "-1").class("data-[popup-open]:bg-hover"), item.id).children(
        h.button
          .attrs({ type: "button", "aria-pressed": selectedId === item.id ? "true" : "false", "data-testid": "asset-row" })
          .class(CRYPTO_COLUMNS, ROW, selectedId === item.id && "bg-hover")
          .on("click", Message.Selected({ id: item.id }))
          .children(
            h.span
              .class("flex min-w-0 flex-col gap-0.5")
              .children(nameCell(h, item), h.span.class("truncate text-[11px]", captionTone[caption.tone]).children(caption.text)),
            h.span.class("num text-right text-[12px]").children(unit === null ? "—" : formatUnitPrice(unit)),
            Trend(h, item.trend?.change24h ?? null, { class: "num text-right text-[12px]" }),
            Trend(h, item.trend?.change7d ?? null, { class: "num text-right text-[12px]" }),
            h.span.class("flex justify-end", SPARKLINE_COLUMN).children(item.trend ? Sparkline(h, { values: item.trend.sparkline, width: 96 }) : null),
            h.span.class("num text-right text-[12px]").children(euros(item.value)),
          ),
      )
    }),
  )

// --- Detail ----------------------------------------------------------------------

const sourceDescription = (item: WealthItem, today: Day): string | null => {
  const s = item.source
  const unit = item.estimate?.unitPrice
  if (!s) return null
  switch (s.kind) {
    case "real_estate":
      return `${s.label ?? `Commune ${s.inseeCode}`} · ${s.surface} m² (${PROPERTY_TYPE_LABELS[s.propertyType].toLowerCase()})${unit ? ` × ${euros(unit * 100)}/m²` : ""}`
    case "crypto":
      return `${String(s.quantity).replace(".", ",")} × ${s.label ?? s.coinId}${unit ? ` à ${formatMoney(Math.round(unit * 100))}` : ""}`
    case "stock":
      return `${String(s.quantity).replace(".", ",")} parts de ${s.label ?? s.symbol}${unit ? ` à ${formatMoney(Math.round(unit * 100))}` : ""}`
    case "loan": {
      // The installment due next, which a deferral or an early repayment may have changed.
      const payment = nextInstallment(s, loanSchedule(s), today)?.payment ?? Math.round(loanMonthlyPayment(s))
      const insurance = s.insurance ? ` + assurance ${formatMoney(applyShare(s.insurance, item.share))}` : ""
      const yours =
        item.share === FULL_SHARE
          ? `mensualité ${formatMoney(payment)}${insurance}`
          : `ta part de la mensualité ${formatMoney(applyShare(payment, item.share))}${insurance} sur ${formatMoney(payment)}`
      return `${euros(s.principal)} à ${String(s.annualRatePct).replace(".", ",")} % sur ${s.months / 12} ans · ${yours} · fin ${formatMonthLong(loanEndMonth(s)).toLowerCase()}`
    }
    default:
      return null
  }
}

const detail = (h: H, item: WealthItem, ctx: Ctx) => {
  const { today, months } = ctx
  const isAsset = item.kind === "asset"
  const shared = item.share !== FULL_SHARE
  const purchase = item.purchase ? applyShare(item.purchase.amount, item.share) : null
  const gain = purchase !== null && !item.isLiability && item.retainedUsed !== "purchase" ? item.value - purchase : null
  const description = sourceDescription(item, today)
  const credit = creditOf(item.source)
  const value = (kind: RetainedKind, label: string, whole: number | null, caption: string) => ({
    kind,
    label,
    amount: whole === null ? null : applyShare(whole, item.share),
    caption: shared && whole !== null ? [caption, `sur ${euros(whole)} au total`].filter(Boolean).join(" · ") : caption,
  })
  const values = [
    value("purchase", "Achat", item.purchase?.amount ?? null, item.purchase?.date ? formatMonthLong(item.purchase.date.slice(0, 7)).toLowerCase() : ""),
    value("declared", "Déclarée", item.declared?.amount ?? null, item.declared?.date ? `saisie le ${formatDayLong(item.declared.date)}` : ""),
    value(
      "estimated",
      "Estimée",
      item.estimate?.amount ?? null,
      item.estimate ? `${item.estimate.label} · ${formatDayShort(item.estimate.date)}${dataAge(item.estimate)}` : "aucune estimation",
    ),
  ]
  const history = HistoryBars(h, item.history, months)
  return h.div
    .attr("data-testid", "asset-detail")
    .class("flex flex-col")
    .children(
      h.div.class("flex h-12 items-center gap-2 border-b border-line px-[18px]").children(
        h.span.class("min-w-0 flex-1 truncate font-medium").attr("title", item.name).children(item.name),
        isAutomaticSource(item.source)
          ? IconButton(h, {
              label: "Mettre à jour l'estimation",
              icon: RefreshCw,
              size: "sm",
              iconSize: 14,
              disabled: ctx.refreshing,
              class: cx(ctx.refreshing && "[&_svg]:animate-spin"),
            }).on("click", Message.Refreshed({ ids: [item.id] }))
          : null,
        isAsset
          ? Menu(h, {
              id: `detail-${item.id}`,
              overlay: ctx.overlay,
              onOverlay: (overlay) => Message.ChangedOverlay({ overlay }),
              trigger: IconButton(h, { label: "Actions du bien", icon: MoreHorizontal, size: "sm", iconSize: 14 }),
              items: ctx.actionsFor(item),
            })
          : null,
      ),
      h.div.class("flex flex-col gap-[18px] p-[18px]").children(
        h.div
          .class("flex flex-col gap-1")
          .children(
            h.span
              .class("text-[12px] text-faint")
              .children(
                `Valeur retenue${item.retainedUsed ? ` · ${RETAINED_LABELS[item.retainedUsed].toLowerCase()}` : ""}${shared ? ` · ta part ${formatShare(item.share)}` : ""}`,
              ),
            h.span.class("display text-[28px]").children(euros(item.value)),
            gain !== null && purchase! > 0
              ? h.span
                  .class(gain >= 0 ? "text-positive" : "text-negative")
                  .children(
                    `${formatMoney(gain, { sign: "always", decimals: 0 })} depuis l'achat (${formatPercent(gain / purchase!, { sign: true, decimals: 0 })})`,
                  )
              : null,
          ),
        isAsset && !item.isLiability
          ? h.div.class("flex flex-col rounded-[8px] border border-line-control").children(
              values.map((v, i) => {
                const active = item.retainedUsed === v.kind
                return h.button
                  .key(v.kind)
                  .attrs({ type: "button", ...(v.amount === null ? {} : { title: "Retenir cette valeur" }) })
                  .disabled(v.amount === null)
                  .class(
                    "flex items-center justify-between gap-3 px-3 py-2.5 text-left disabled:cursor-default",
                    i < values.length - 1 && "border-b border-line",
                    active ? "bg-accent-soft" : "enabled:hover:bg-hover",
                  )
                  .on("click", Message.PickedRetained({ id: item.id, retained: v.kind }))
                  .children(
                    h.span
                      .class("flex min-w-0 flex-col gap-0.5")
                      .children(
                        h.span.children(v.label, active ? h.span.class("text-accent-fg").children(" · retenue") : null),
                        v.caption ? h.span.class("truncate text-[11px] text-faint").attr("title", v.caption).children(v.caption) : null,
                      ),
                    h.span.class("num shrink-0 text-[12px]").children(v.amount === null ? "—" : euros(v.amount)),
                  )
              }),
            )
          : null,
        item.source?.kind === "crypto"
          ? CoinChart(h, {
              key: `coin:${item.id}`,
              props: {
                coinId: item.source.coinId,
                quantity: item.source.quantity,
                share: item.share,
                today,
                history: item.history,
                months,
              },
            })
          : history,
        isAsset && item.source?.kind === "manual" ? AddEstimate(h, { key: `estimate:${item.id}`, props: { assetId: item.id, shared } }) : null,
        description || item.notes || item.kind === "account"
          ? h.div.class("flex flex-col gap-1.5 text-fg-3").children(
              h.span.class("text-[12px] text-faint").children("Infos"),
              description ? h.span.children(description) : null,
              item.source?.kind === "loan"
                ? h.button
                    .attr("type", "button")
                    .class("self-start text-accent-fg hover:underline")
                    .on("click", Message.OpenedLoan({ id: item.id }))
                    .children("Tableau d'amortissement")
                : null,
              credit ? DataCredit(h, credit) : null,
              item.notes ? h.span.class("whitespace-pre-line").children(item.notes) : null,
              item.kind === "account"
                ? h.span.children(
                    "Repris automatiquement du budget · ",
                    h.a
                      .attr("href", AppRoute.Register.href({ params: { accountId: item.id }, search: {} }))
                      .class("text-accent-fg hover:underline")
                      .children("voir les opérations"),
                  )
                : null,
            )
          : null,
      ),
    )
}

// --- Mobile ----------------------------------------------------------------------

const mobileWealth = (h: H, data: WealthOverview, items: ReadonlyArray<WealthItem>, allExcluded: ReadonlyArray<WealthItem>, m: Model, ctx: Ctx) => {
  const present = new Set<WealthBucket>([...items, ...allExcluded].map((i) => i.bucket))
  const inFilter = (i: WealthItem) => m.filter === "all" || i.bucket === m.filter
  const shown = items.filter(inFilter)
  const excluded = allExcluded.filter(inFilter)
  const open = [...items, ...allExcluded].find((i) => i.id === m.selectedId) ?? null
  return h.div.class("flex flex-col pb-8").children(
    h.span.class("px-5 pt-2 text-[13px] text-muted").children("Patrimoine net"),
    h.span.class(heroAmountClass, "px-5 pt-1").children(euros(data.netWorth)),
    Change(h, data.change, data.months, "px-5 pt-1 text-[13px]"),
    allocationBar(h, data.allocation, "mx-5 mt-4"),
    // The padding gives each filter its full touch area, which the scrolling row would otherwise clip.
    h.div.class("-mb-[7px] mt-[9px] flex gap-1.5 overflow-x-auto px-5 py-[7px] text-[13px]").children(
      MOBILE_FILTERS.filter((f) => f.value === "all" || present.has(f.value)).map((f) =>
        h.button
          .key(f.value)
          .attrs({ type: "button", "aria-pressed": m.filter === f.value ? "true" : "false" })
          .class("shrink-0 rounded-[7px] px-2.5 py-1.5", touchHitArea, m.filter === f.value ? "bg-fg text-bg" : "bg-subtle")
          .on("click", Message.PickedFilter({ filter: f.value }))
          .children(f.label),
      ),
    ),
    rowMenu(
      h,
      ctx,
      [...shown, ...excluded],
      (overlay) => Message.ChangedOverlay({ overlay }),
      (trigger) =>
        h.div.class("contents").children(
          mobileRows(h, shown, ctx.today, trigger, "mt-2.5"),
          excluded.length > 0
            ? h.section
                .attr("aria-label", "Hors patrimoine")
                .class("mt-4")
                .children(excludedTitle(h, excluded), mobileRows(h, excluded, ctx.today, trigger))
            : null,
        ),
    ),
    Sheet(h, {
      key: "asset-sheet",
      open: open !== null,
      onClose: Message.ClosedSheet(),
      title: open?.name ?? "",
      children: [
        h.div.class("flex h-12 shrink-0 items-center px-3").children(
          Button(h, { variant: "ghost" }).on("click", Message.ClosedSheet()).children("Fermer"),
          open?.kind === "asset"
            ? Button(h, { variant: "ghost", class: "ml-auto" })
                .on("click", Message.OpenedDialog({ id: open.id }))
                .children("Modifier")
            : null,
        ),
        h.div.class("min-h-0 flex-1 overflow-y-auto").children(open ? detail(h, open, ctx).key(open.id) : null),
      ],
    }),
  )
}

const mobileRows = (h: H, items: ReadonlyArray<WealthItem>, today: Day, trigger: RowTrigger, className?: string) =>
  h.div.class(className).children(
    items.flatMap((item, i) => [
      startsTrends(items, i)
        ? h.div
            .key(`trends-${item.id}`)
            .attr("aria-hidden", "true")
            .class("flex justify-end border-b border-line-subtle px-5 py-1 text-[12px] text-faint")
            .children(TrendLabels(h))
        : null,
      trigger(h.div.key(item.id), item.id).children(
        h.button
          .attr("type", "button")
          .class("flex w-full items-center gap-3 border-b border-line-subtle px-5 py-[11px] text-left")
          .on("click", Message.Selected({ id: item.id }))
          .children(
            h.span
              .class("flex min-w-0 flex-1 flex-col gap-0.5")
              .children(
                h.span.class("truncate font-medium").attr("title", item.name).children(item.name),
                h.span.class("truncate text-[12px] text-faint").children(estimateCaption(item, today).text),
              ),
            h.span
              .class("flex shrink-0 flex-col items-end gap-0.5")
              .children(Money(h, item.value, { decimals: 0, class: "text-[14px]" }), item.trend ? TrendCells(h, item.trend, "text-[12px]") : null),
          ),
      ),
    ]),
  )
