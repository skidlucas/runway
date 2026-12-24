import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Bookmark, Check, ChevronDown, Sparkles, X } from "#components/icons"
import { MonthlyChart } from "#components/monthly-chart"
import { Confirm, Dialog, Menu, Overlay, Popover } from "#components/overlays"
import { type CommandGroup, CommandList, dataOf, MAX_PAYEE_OPTIONS, showActive } from "#components/pickers"
import { PageHeader } from "#components/shell"
import { toast } from "#components/toast"
import { BigMoney, Button, ChipButton, Dot, EmptyState, ErrorState, Field, Icon, Input, Kpi, SkeletonRows, Spinner, Tabs } from "#components/ui"
import { DeleteView, GetAiAnalysis, InterpretQuestion, RefreshData, SaveView } from "#data/commands"
import { GetAiStatus, GetCategories, GetFindings, GetInsightView, GetPayees, GetSavedViews } from "#data/queries"
import type { CategoryGroup, InsightView, Payee } from "#data/types"
import { formatMonthName } from "#domain/dates"
import { type Finding, type FindingTone, INSIGHT_MONTHS, INSIGHT_ROLLING } from "#domain/insights"
import { formatMoney } from "#domain/money"
import { normalizeText } from "#domain/rules"
import { capitalize, count } from "#domain/text"
import { parseInsightSearch, queryToSearch, searchToQuery } from "#lib/insight-search"
import { AppNavigation } from "#navigation"
import type { InsightViewConfig } from "#server/db/schema"

const Search = Schema.Struct({
  measure: Schema.optional(Schema.Literal("income")),
  target: Schema.optional(Schema.String),
  months: Schema.optional(Schema.Number),
  rolling: Schema.optional(Schema.Number),
})
type Search = typeof Search.Type

const Analysis = Schema.Struct({
  headline: Schema.String,
  points: Schema.Array(Schema.Struct({ tone: Schema.Literals(["positive", "negative", "neutral"]), title: Schema.String, detail: Schema.String })),
})
type Analysis = typeof Analysis.Type

const Message = UiSchema.TaggedEnum({
  ChangedOverlay: { overlay: Overlay },
  Went: { search: Search },
  PickedView: { id: Schema.String },
  AskedDelete: { id: Schema.String, name: Schema.String },
  ClosedConfirm: {},
  ConfirmedDelete: {},
  Deleted: { ok: Schema.Boolean },
  OpenedSave: { name: Schema.String },
  ClosedSave: {},
  TypedName: { name: Schema.String },
  SubmittedSave: {},
  Saved: { ok: Schema.Boolean },
  TypedTarget: { query: Schema.String },
  MovedTarget: { index: Schema.Number },
  TypedQuestion: { question: Schema.String },
  Asked: {},
  Answered: { search: Schema.NullOr(Search), message: Schema.NullOr(Schema.String) },
  Analyzed: { analysis: Schema.NullOr(Analysis) },
  RequestedAnalysis: {},
  SelectedMonth: { month: Schema.String },
  Retried: {},
})
type Message = typeof Message.Type

const EXPLORE = "explore"
const TARGET = "target"

const TONE_COLOR: Record<FindingTone, string> = {
  negative: "var(--negative)",
  positive: "var(--positive)",
  warning: "var(--warning)",
  accent: "var(--accent)",
}

const AI_TONE: Record<Analysis["points"][number]["tone"], string> = {
  positive: "var(--positive)",
  negative: "var(--negative)",
  neutral: "var(--text-muted)",
}

const queryOf = (search: Search) => searchToQuery(parseInsightSearch(search))
const go = (search: Search) => AppNavigation.Insights.push({ search }).pipe(Command.asNoop)
const sameQuery = (a: InsightViewConfig, b: InsightViewConfig) => JSON.stringify(queryToSearch(a)) === JSON.stringify(queryToSearch(b))

// Payees are searched by a key normalized once per list, not on each keystroke: an import can bring thousands.
const payeeKeys = new WeakMap<ReadonlyArray<Payee>, ReadonlyArray<{ readonly payee: Payee; readonly key: string }>>()
const searchablePayees = (payees: ReadonlyArray<Payee>) => {
  let keyed = payeeKeys.get(payees)
  if (!keyed) {
    keyed = payees.filter((p) => !p.transferAccountId && p.transactionCount > 0).map((payee) => ({ payee, key: normalizeText(payee.name) }))
    payeeKeys.set(payees, keyed)
  }
  return keyed
}

/** Spending or income over the months, for everything or one category, group or payee: the query lives in the URL. */
export const InsightsPage = Html.component({
  name: "InsightsPage",
  props: Search,
  model: Schema.Struct({
    overlay: Overlay,
    deleting: Schema.NullOr(Schema.Struct({ id: Schema.String, name: Schema.String })),
    /** The name typed in the save dialog, null while it is closed. */
    saving: Schema.NullOr(Schema.String),
    pending: Schema.Boolean,
    targetQuery: Schema.String,
    targetActive: Schema.Number,
    question: Schema.String,
    asking: Schema.Boolean,
    answer: Schema.NullOr(Schema.String),
    analysis: Schema.NullOr(Analysis),
    analyzing: Schema.Boolean,
  }),
  message: Message,
  queries: {
    view: { query: GetInsightView, args: ({ props }) => queryOf(props) },
    findings: { query: GetFindings, args: () => ({}) },
    views: { query: GetSavedViews, args: () => ({}) },
    ai: { query: GetAiStatus, args: () => ({}) },
    categories: { query: GetCategories, args: () => ({}) },
    payees: { query: GetPayees, args: () => ({}) },
  },
}).make({
  init: () => ({
    overlay: null,
    deleting: null,
    saving: null,
    pending: false,
    targetQuery: "",
    targetActive: 0,
    question: "",
    asking: false,
    answer: null,
    analysis: null,
    analyzing: false,
  }),
  update: {
    ChangedOverlay: ($, { overlay }) =>
      overlay?.id === TARGET && $.model.overlay?.id !== TARGET ? $.evolve({ overlay, targetQuery: "", targetActive: 0 }) : $.evolve({ overlay }),
    Went: ($, { search }) => $.evolve({ overlay: null }).run(go(search)),
    PickedView: ($, { id }) => {
      const view = (dataOf($.queries.views) ?? []).find((v) => v.id === id)
      return $.run(go(view ? queryToSearch(view.config) : {}))
    },
    AskedDelete: ($, { id, name }) => $.evolve({ deleting: { id, name } }),
    ClosedConfirm: ($) => $.evolve({ deleting: null }),
    ConfirmedDelete: ($) =>
      $.model.deleting === null || $.model.pending
        ? $.model
        : $.evolve({ pending: true }).run(
            DeleteView.make({ id: $.model.deleting.id }).pipe(
              Command.match({ onSuccess: () => Message.Deleted({ ok: true }), onFailure: () => Message.Deleted({ ok: false }) }),
            ),
          ),
    Deleted: ($, { ok }) => (ok ? $.evolve({ pending: false, deleting: null }).run(toast("Vue supprimée")) : $.evolve({ pending: false })),
    OpenedSave: ($, { name }) => $.evolve({ saving: name }),
    ClosedSave: ($) => $.evolve({ saving: null }),
    TypedName: ($, { name }) => $.evolve({ saving: name }),
    SubmittedSave: ($) => {
      const name = $.model.saving?.trim() ?? ""
      if (!name || $.model.pending) return $.model
      return $.evolve({ pending: true }).run(
        SaveView.make({ name, config: queryOf($.props) }).pipe(
          Command.match({ onSuccess: () => Message.Saved({ ok: true }), onFailure: () => Message.Saved({ ok: false }) }),
        ),
      )
    },
    Saved: ($, { ok }) => (ok ? $.evolve({ pending: false, saving: null }).run(toast("Vue enregistrée")) : $.evolve({ pending: false })),
    TypedTarget: ($, { query }) => $.evolve({ targetQuery: query, targetActive: 0 }),
    MovedTarget: ($, { index }) => $.evolve({ targetActive: index }).run(showActive(TARGET, index)),
    TypedQuestion: ($, { question }) => $.evolve({ question }),
    Asked: ($) =>
      !$.model.question.trim() || $.model.asking
        ? $.model
        : $.evolve({ asking: true, answer: null }).run(
            InterpretQuestion.make({ question: $.model.question }).pipe(
              Command.match({
                onSuccess: (result) =>
                  Message.Answered({ search: result.query ? queryToSearch(result.query) : null, message: result.message }),
                onFailure: () => Message.Answered({ search: null, message: null }),
              }),
            ),
          ),
    Answered: ($, { search, message }) =>
      search ? $.evolve({ asking: false, question: "" }).run(go(search)) : $.evolve({ asking: false, answer: message }),
    RequestedAnalysis: ($) =>
      $.model.analyzing
        ? $.model
        : $.evolve({ analyzing: true }).run(
            GetAiAnalysis.make({}).pipe(
              Command.match({
                onSuccess: (analysis) => Message.Analyzed({ analysis: { headline: analysis.headline, points: analysis.points } }),
                onFailure: () => Message.Analyzed({ analysis: null }),
              }),
            ),
          ),
    Analyzed: ($, { analysis }) => $.evolve({ analyzing: false, analysis: analysis ?? $.model.analysis }),
    SelectedMonth: ($, { month }) => {
      const target = queryOf($.props).target
      return target.kind === "category"
        ? $.run(AppNavigation.Register.push({ params: { accountId: "all" }, search: { categoryId: target.id, month } }).pipe(Command.asNoop))
        : $.model
    },
    Retried: ($) => $.run(RefreshData.make({ kinds: ["budgets"] })),
  },
  view: (h, m) => {
    const query = queryOf(h.props)
    const v = dataOf(h.queries.view)
    const findings = dataOf(h.queries.findings)?.findings
    const ai = dataOf(h.queries.ai)
    const views = dataOf(h.queries.views) ?? []
    const patch = (p: Partial<InsightViewConfig>) => Message.Went({ search: queryToSearch({ ...query, ...p }) })
    const chip = (label: string, value: string) => {
      const c = ChipButton(h, { label })
      return c.button.children(c.label, h.span.class("max-w-[220px] truncate").attr("title", value).children(value))
    }
    const overlay = m.overlay
    const onOverlay = (next: Overlay) => Message.ChangedOverlay({ overlay: next })
    const active = views.find((view) => sameQuery(view.config, query))
    const deleting = m.deleting
    return h.div.class("contents").children(
      PageHeader(h, {
        fromMore: true,
        title: "Insights",
        crumb: v?.label ?? "…",
        right: ai?.analysis ? askBox(h, m) : null,
      }),
      views.length
        ? Tabs(h, {
            label: "Vues enregistrées",
            value: active?.id ?? EXPLORE,
            onChange: (id) => Message.PickedView({ id }),
            items: [
              { value: EXPLORE, label: "Exploration" },
              ...views.map((view) => ({
                value: view.id,
                label: view.name,
                action: { label: `Supprimer la vue ${view.name}`, icon: X, msg: Message.AskedDelete({ id: view.id, name: view.name }) },
              })),
            ],
          })
        : null,
      h.div
        .class("flex h-12 items-center gap-1.5 overflow-x-auto overflow-y-hidden border-b border-line px-5 max-md:h-[52px] max-md:border-none")
        .children(
          Menu(h, {
            id: "measure",
            overlay,
            onOverlay,
            align: "start",
            trigger: chip("Mesure", query.measure === "income" ? "Revenus" : "Dépenses"),
            items: [
              { label: "Dépenses", msg: patch({ measure: "expenses", target: { kind: "all" } }) },
              { label: "Revenus", msg: patch({ measure: "income", target: { kind: "all" } }) },
            ],
          }),
          targetPicker(h, m, query, v, dataOf(h.queries.categories) ?? [], dataOf(h.queries.payees) ?? []),
          Menu(h, {
            id: "months",
            overlay,
            onOverlay,
            align: "start",
            trigger: chip("Période", `${query.months} mois`),
            items: INSIGHT_MONTHS.map((n) => ({ label: `${n} mois`, msg: patch({ months: n }) })),
          }),
          Menu(h, {
            id: "rolling",
            overlay,
            onOverlay,
            align: "start",
            trigger: chip("Moyenne", query.rolling ? `${query.rolling} mois glissants` : "aucune"),
            items: INSIGHT_ROLLING.map((r) => ({ label: r ? `${r} mois glissants` : "Aucune", msg: patch({ rolling: r }) })),
          }),
          Button(h, { variant: "ghost", size: "sm", icon: Bookmark, class: "ml-1 shrink-0" })
            .on("click", Message.OpenedSave({ name: v ? `${v.label} · ${query.months} mois` : "" }))
            .children("Enregistrer la vue"),
        ),
      !v
        ? AsyncResult.isFailure(h.queries.view)
          ? ErrorState(h, { onRetry: Message.Retried(), class: "px-5 py-6" })
          : SkeletonRows(h, { rows: 10 })
        : h.div.class("contents").children(
            h.div
              .class("grid min-h-[calc(100vh-48px)] grid-cols-[minmax(0,1fr)_360px] max-[1100px]:grid-cols-1 max-md:hidden")
              .children(
                h.div
                  .class("flex min-w-0 flex-col border-r border-line pb-6 max-[1100px]:border-r-0")
                  .children(
                    viewKpis(h, v),
                    MonthlyChart(h, {
                      v,
                      ...(query.target.kind === "category" ? { onSelect: (month: string) => Message.SelectedMonth({ month }) } : {}),
                    }),
                    breakdown(h, v, query),
                  ),
                h.aside
                  .class("flex flex-col bg-panel max-[1100px]:border-t max-[1100px]:border-line")
                  .children(findingsPanel(h, findings), aiPanel(h, m, ai, false)),
              ),
            h.div.class("md:hidden").children(mobileInsights(h, m, v, findings, ai)),
          ),
      m.saving !== null
        ? Dialog(h, {
            key: "save",
            open: true,
            onClose: Message.ClosedSave(),
            title: "Enregistrer la vue",
            description: "Elle apparaîtra dans les onglets d'Insights.",
            width: 420,
            body: h.form
              .attr("id", h.id("save"))
              .class("p-5")
              .on("submit", Message.SubmittedSave())
              .children(
                Field(h, {
                  label: "Nom",
                  children: Input(h)
                    .attr("autofocus", "")
                    .value(m.saving)
                    .on("input", ({ value }) => Message.TypedName({ name: value })),
                }),
              ),
            footer: [
              h.span,
              Button(h, { variant: "primary", type: "submit", disabled: !m.saving.trim() || m.pending })
                .attr("form", h.id("save"))
                .children("Enregistrer"),
            ],
          })
        : null,
      Confirm(h, {
        open: deleting !== null,
        onClose: Message.ClosedConfirm(),
        onConfirm: Message.ConfirmedDelete(),
        title: deleting ? `Supprimer la vue « ${deleting.name} » ?` : "",
        pending: m.pending,
      }),
    )
  },
})

type H = Html.H<Message>

const askBox = (h: H, m: { readonly question: string; readonly asking: boolean; readonly answer: string | null }) =>
  h.form
    .class("relative flex items-center max-md:w-full")
    .on("submit", Message.Asked())
    .children(
      h.span
        .class("pointer-events-none absolute left-2.5 text-faint")
        .children(m.asking ? Spinner(h, "h-3.5 w-3.5") : Icon(h, Sparkles, { size: 14 })),
      Input(h, "h-8 w-[260px] pl-8 max-md:w-full")
        .attrs({
          placeholder: "Pose une question…",
          "aria-label": "Poser une question sur tes dépenses",
          title: "Ex. : « restos sur 6 mois », « Monoprix cette année »",
        })
        .value(m.question)
        .on("input", ({ value }) => Message.TypedQuestion({ question: value })),
      m.answer
        ? h.span
            .class(
              "absolute right-0 top-[calc(100%+6px)] z-20 w-[300px] rounded-[8px] border border-line-strong bg-elevated px-3 py-2 text-[12px] text-muted",
            )
            .children(m.answer)
        : null,
    )

const targetPicker = (
  h: H,
  m: { readonly overlay: Overlay; readonly targetQuery: string; readonly targetActive: number },
  query: InsightViewConfig,
  v: InsightView | undefined,
  categories: ReadonlyArray<CategoryGroup>,
  payees: ReadonlyArray<Payee>,
) => {
  const open = m.overlay?.id === TARGET
  const kindLabel = { all: "Catégorie", category: "Catégorie", group: "Groupe", payee: "Bénéficiaire" }[query.target.kind]
  const current = query.target.kind === "all" ? "" : query.target.id
  const c = ChipButton(h, { label: kindLabel })
  const value = query.target.kind === "all" ? "Toutes" : (v?.label ?? "…")
  const select = (target: InsightViewConfig["target"]) => Message.Went({ search: queryToSearch({ ...query, target }) })
  const check = (id: string) => (current === id ? Icon(h, Check, { size: 13, class: "text-accent-fg" }) : null)
  const groups: Array<CommandGroup<Message>> = []
  if (open) {
    const income = query.measure === "income"
    const parts = normalizeText(m.targetQuery).split(" ").filter(Boolean)
    const matches = (text: string) => {
      const key = normalizeText(text)
      return parts.every((part) => key.includes(part))
    }
    const categoryGroups = categories.filter((g) => g.isIncome === income && !g.hidden)
    const allLabel = income ? "Tous les revenus" : "Toutes les dépenses"
    if (matches(`${allLabel} toutes tout`))
      groups.push({
        items: [
          {
            key: "__all",
            pick: select({ kind: "all" }),
            children: [h.span.class("flex-1").children(allLabel), query.target.kind === "all" ? Icon(h, Check, { size: 13, class: "text-accent-fg" }) : null],
          },
        ],
      })
    const groupItems = categoryGroups
      .filter((g) => matches(g.name))
      .map((g) => ({
        key: `group-${g.id}`,
        pick: select({ kind: "group", id: g.id }),
        title: g.name,
        children: [h.span.class("flex-1 truncate").children(g.name), check(g.id)],
      }))
    if (groupItems.length) groups.push({ heading: "Groupes", items: groupItems })
    const categoryItems = categoryGroups.flatMap((g) =>
      g.categories
        .filter((cat) => !cat.hidden && matches(`${cat.name} ${g.name}`))
        .map((cat) => ({
          key: `category-${cat.id}`,
          pick: select({ kind: "category", id: cat.id }),
          title: cat.name,
          children: [h.span.class("flex-1 truncate").children(cat.name), h.span.class("text-[12px] text-faint").children(g.name), check(cat.id)],
        })),
    )
    if (categoryItems.length) groups.push({ heading: "Catégories", items: categoryItems })
    const payeeItems = searchablePayees(payees)
      .filter((p) => parts.every((part) => p.key.includes(part)))
      .slice(0, MAX_PAYEE_OPTIONS)
      .map(({ payee }) => ({
        key: `payee-${payee.id}`,
        pick: select({ kind: "payee", id: payee.id }),
        title: payee.name,
        children: [h.span.class("flex-1 truncate").children(payee.name), check(payee.id)],
      }))
    if (payeeItems.length) groups.push({ heading: "Bénéficiaires", items: payeeItems })
  }
  return Popover(h, {
    id: TARGET,
    overlay: m.overlay,
    onOverlay: (overlay) => Message.ChangedOverlay({ overlay }),
    class: "w-[320px]",
    trigger: c.button.children(
      c.label,
      h.span.class("max-w-[220px] truncate").attr("title", value).children(value),
      Icon(h, ChevronDown, { size: 12, class: "text-faint" }),
    ),
    children: open
      ? CommandList(h, {
          id: TARGET,
          query: m.targetQuery,
          onQuery: (q) => Message.TypedTarget({ query: q }),
          active: m.targetActive,
          onActive: (index) => Message.MovedTarget({ index }),
          placeholder: "Catégorie, groupe ou bénéficiaire",
          groups,
        })
      : null,
  })
}

const viewKpis = (h: H, v: InsightView) => {
  const monthLabel = capitalize(formatMonthName(v.month))
  return h.div
    .class("grid grid-cols-3 gap-5 px-5 pt-5")
    .children(
      Kpi(h, { id: "insight-current", size: "lg", label: `${monthLabel} (en cours)`, value: formatMoney(v.current) }),
      v.average !== null
        ? Kpi(h, { id: "insight-average", size: "lg", label: `Moyenne ${v.query.rolling} mois`, value: formatMoney(v.average) })
        : Kpi(h, { id: "insight-average", size: "lg", label: `Moyenne sur ${v.query.months} mois`, value: formatMoney(v.periodAverage) }),
      Kpi(h, {
        id: "insight-projection",
        size: "lg",
        label: "Projection fin de mois",
        value: formatMoney(v.projection),
        ...(v.projectionAlert ? { valueClass: "text-negative" } : {}),
        ...(v.budget ? { hint: `Budget ${formatMoney(v.budget)}` } : {}),
      }),
    )
}

const breakdown = (h: H, v: InsightView, query: InsightViewConfig) => {
  const rows = v.breakdown.rows
  const top = rows[0]?.amount ?? 1
  const title = v.breakdown.by === "payee" ? "Par bénéficiaire" : "Par catégorie"
  const kind = v.breakdown.by === "payee" ? "payee" : "category"
  return h.div.class("contents").children(
    h.div.class("mt-6 px-5 pb-2 font-medium").children(`${title} · ${v.query.months} mois`),
    rows.length === 0
      ? h.p.class("px-5 text-muted").children("Aucune opération sur la période.")
      : rows.map((r) =>
          h.button
            .key(r.id ?? r.name)
            .attr("type", "button")
            .disabled(!r.id)
            .class(
              "grid h-[34px] w-full grid-cols-[180px_minmax(0,1fr)_100px_80px] items-center gap-3.5 border-t border-line-subtle px-5 text-left hover:bg-hover disabled:hover:bg-transparent",
            )
            .on("click", () => (r.id ? Message.Went({ search: queryToSearch({ ...query, target: { kind, id: r.id } }) }) : undefined))
            .children(
              h.span.class("truncate").attr("title", r.name).children(r.name),
              h.span
                .class("h-1 rounded-[2px] bg-active")
                .children(h.span.class("block h-1 rounded-[2px] bg-accent").style({ width: `${(r.amount / top) * 100}%` })),
              h.span.class("num text-right text-[12px]").children(formatMoney(r.amount)),
              h.span.class("num text-right text-[12px] text-muted").children(`${r.count} opé.`),
            ),
        ),
  )
}

const findingRow = (h: H, f: Finding, i: number, mobile: boolean) =>
  h.div
    .key(`${f.kind}-${i}`)
    .class("flex gap-2.5 border-t border-line-subtle", mobile ? "px-5 py-3.5" : "px-[18px] py-3")
    .children(
      Dot(h, TONE_COLOR[f.tone], "mt-[7px]"),
      h.span
        .class("flex min-w-0 flex-col gap-[3px]")
        .children(h.span.class("leading-[1.45] [text-wrap:pretty]").children(f.text), h.span.class("text-[12px] text-faint").children(f.context)),
    )

const findingsPanel = (h: H, findings: ReadonlyArray<Finding> | undefined) =>
  h.section
    .attr("aria-label", "Constats du mois")
    .children(
      h.div.class("px-[18px] pb-2.5 pt-4 font-medium").children("Constats du mois"),
      !findings
        ? SkeletonRows(h, { rows: 4, height: 56 })
        : findings.length === 0
          ? h.p.class("border-t border-line-subtle px-[18px] py-3 text-muted").children("Rien de notable pour l'instant ce mois-ci.")
          : findings.map((f, i) => findingRow(h, f, i, false)),
    )

const aiPanel = (
  h: H,
  m: { readonly analysis: Analysis | null; readonly analyzing: boolean },
  ai: { readonly analysis: boolean; readonly model?: string | null | undefined } | undefined,
  mobile: boolean,
) => {
  const px = mobile ? "px-5" : "px-[18px]"
  if (ai && !ai.analysis)
    return h.p
      .class("border-t border-line-subtle py-3 text-[12px] text-faint", px)
      .children("L'analyse rédigée par l'IA n'est pas activée sur ce serveur.")
  const analysis = m.analysis
  return h.section
    .attr("aria-label", "Analyse IA")
    .class("border-t border-line")
    .children(
      h.div
        .class("flex items-center justify-between pb-2.5 pt-4", px)
        .children(
          h.span.class("flex items-center gap-1.5 font-medium").children(Icon(h, Sparkles, { size: 14, class: "text-accent-fg" }), " Analyse IA"),
          Button(h, { size: "sm", loading: m.analyzing })
            .on("click", Message.RequestedAnalysis())
            .children(analysis ? "Relancer" : "Analyser le mois"),
        ),
      analysis
        ? h.div.class("flex flex-col").children(
            h.p.class("pb-3 leading-[1.45] text-fg-2", px).children(analysis.headline),
            analysis.points.map((p, i) =>
              h.div
                .key(String(i))
                .class("flex gap-2.5 border-t border-line-subtle py-3", px)
                .children(
                  Dot(h, AI_TONE[p.tone], "mt-[7px]"),
                  h.span
                    .class("flex min-w-0 flex-col gap-[3px]")
                    .children(h.span.class("leading-[1.45]").children(p.title), h.span.class("text-[12px] text-faint").children(p.detail)),
                ),
            ),
            h.p.class("pb-4 pt-2 text-[11px] text-faint", px).children(`Rédigé par ${ai?.model ?? "l'IA"} à partir de tes chiffres ; peut se tromper.`),
          )
        : h.p.class("pb-4 text-[12px] text-faint", px).children("Une lecture rédigée de ton mois : tendances, dérives et pistes d'ajustement."),
    )
}

const mobileInsights = (
  h: H,
  m: { readonly analysis: Analysis | null; readonly analyzing: boolean },
  v: InsightView,
  findings: ReadonlyArray<Finding> | undefined,
  ai: { readonly analysis: boolean; readonly model?: string | null | undefined } | undefined,
) => {
  const vsAverage = v.average && v.query.rolling > 0 ? v.projection / v.average - 1 : null
  return h.div.class("flex flex-col pb-8").children(
    h.div.class("px-5 pb-3.5 text-[13px] text-muted").children(`Insights · ${formatMonthName(v.month)}`),
    h.div
      .class("mx-5 flex flex-col hero gap-1.5 rounded-[14px] p-4")
      .children(
        h.span.class("text-[13px] font-medium").children(`${v.label} · ce mois`),
        BigMoney(h, v.current, "text-[34px]"),
        h.span
          .class("text-[13px]")
          .children(
            `Projection ${formatMoney(v.projection)}`,
            vsAverage !== null && Math.abs(vsAverage) >= 0.01
              ? `, soit ${Math.round(Math.abs(vsAverage) * 100)} % ${vsAverage > 0 ? "au-dessus" : "en dessous"} de ta moyenne sur ${v.query.rolling} mois.`
              : ".",
          ),
      ),
    v.bars.length > 6 ? h.div.class("px-5 pt-5 text-[13px] text-muted").children("6 derniers mois") : null,
    MonthlyChart(h, { v, compact: true }),
    h.div
      .class("mt-2")
      .children(
        !findings
          ? SkeletonRows(h, { rows: 3, height: 56 })
          : findings.length === 0
            ? EmptyState(h, { title: "Rien de notable pour l'instant ce mois-ci.", class: "py-8" })
            : findings.map((f, i) => findingRow(h, f, i, true)),
      ),
    aiPanel(h, m, ai, true),
    h.div
      .class("px-5 pb-1 pt-5 text-[13px] text-muted")
      .children(`${v.breakdown.by === "payee" ? "Par bénéficiaire" : "Par catégorie"} · ${v.query.months} mois`),
    v.breakdown.rows.map((r) =>
      h.div
        .key(r.id ?? r.name)
        .class("flex items-center justify-between border-b border-line-subtle px-5 py-3")
        .children(
          h.span
            .class("flex min-w-0 flex-col")
            .children(
              h.span.class("truncate font-medium").attr("title", r.name).children(r.name),
              h.span.class("text-[12px] text-faint").children(count(r.count, "opération")),
            ),
          h.span.class("num").children(formatMoney(r.amount)),
        ),
    ),
  )
}
