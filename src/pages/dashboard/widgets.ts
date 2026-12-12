import { barY, defineChart, group } from "@tanstack/charts"
import { scaleBand } from "@tanstack/charts/scales/band"
import { scaleLinear } from "@tanstack/charts/scales/linear"
import { tooltip } from "@tanstack/charts/tooltip"
import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { UiSchema, type View } from "effect/ui"
import { Html } from "effect/ui/html"
import { AppContext } from "#components/app-context"
import { chartHost, chartMount } from "#components/chart"
import { LineChart } from "#components/charts"
import { MonthlyChart } from "#components/monthly-chart"
import { dataOf } from "#components/pickers"
import { cx, ErrorState, Money } from "#components/ui"
import { UpcomingList } from "#components/upcoming-list"
import { RefreshData } from "#data/commands"
import {
  GetAccounts,
  GetAccountsTotal,
  GetAgeOfMoney,
  GetCashFlow,
  GetCategorySpending,
  GetInsightView,
  GetSavedViews,
  GetSpendingComparison,
  GetUpcoming,
  GetWealth,
} from "#data/queries"
import { formatDayShort, formatMonthLong, formatMonthShort, monthOf } from "#domain/dates"
import { DashboardWidget } from "#domain/inputs"
import { formatMoney } from "#domain/money"
import { capitalize, count } from "#domain/text"
import { queryToSearch } from "#lib/insight-search"
import { AppRoute } from "#routes"

const Message = UiSchema.TaggedEnum({ Retried: {} })
type Message = typeof Message.Type
type H = Html.H<Message>

const FLOW_COLOR = { Revenus: "var(--positive)", Dépenses: "var(--bar-inactive)" } as const
type FlowBar = { month: string; kind: keyof typeof FLOW_COLOR; value: number }

const CashFlowBars = chartMount(
  "CashFlowBars",
  { months: Schema.Array(Schema.Struct({ month: Schema.String, income: Schema.Number, expenses: Schema.Number })) },
  ({ months }) => {
    const rows = months.flatMap((m): Array<FlowBar> => [
      { month: m.month, kind: "Revenus", value: m.income },
      { month: m.month, kind: "Dépenses", value: m.expenses },
    ])
    return {
      definition: defineChart({
        marks: [
          barY(rows, {
            x: "month",
            y: "value",
            z: "kind",
            fill: (b: FlowBar) => FLOW_COLOR[b.kind],
            layout: group({ padding: 0.1 }),
            radius: { end: 2 },
          }),
        ],
        scales: { x: { scale: () => scaleBand<string>().padding(0.25), axis: false }, y: { scale: scaleLinear, axis: false } },
        margin: 0,
        focus: "group-x",
        tooltip: {
          use: tooltip,
          sticky: false,
          content: (points) => ({
            title: capitalize(formatMonthLong((points[0]?.datum as FlowBar | undefined)?.month ?? months[0]?.month ?? "")),
            rows: points
              .map((p) => p.datum as FlowBar)
              .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "Revenus" ? -1 : 1))
              .map((b) => ({ label: b.kind, value: formatMoney(b.value), color: FLOW_COLOR[b.kind] })),
          }),
        },
      }),
      height: 120,
      initialWidth: 360,
      ariaLabel: "Revenus et dépenses par mois",
    }
  },
)

const loading = (h: H) => h.div.class("skeleton h-full min-h-[120px] w-full rounded-[6px]").attrs({ "aria-busy": "true", "aria-label": "Chargement" })

/** What a widget shows until its data is there: a skeleton, or the error once the query has given up. */
const pending = (h: H, result: AsyncResult.AsyncResult<unknown, unknown>) =>
  AsyncResult.isFailure(result) ? ErrorState(h, { onRetry: Message.Retried() }) : loading(h)

const headline = (h: H, value: number, children: View.Input<Message>, negative = false) =>
  h.div
    .class("flex items-baseline gap-2 pb-3")
    .children(
      Money(h, value, { class: cx("text-[22px] font-medium tracking-[-0.02em]", negative && "text-negative") }),
      children ? h.span.class("text-[12px] text-muted").children(children) : null,
    )

const change = (h: H, value: number) => h.span.class(value < 0 ? "text-negative" : "text-positive").children(formatMoney(value, { sign: "always" }))

/**
 * The content of a dashboard widget. Each kind reads its own report: the queries of the other kinds
 * stay off, so a dashboard loads what its widgets show and nothing more, all at once.
 */
export const WidgetBody = Html.component({
  name: "DashboardWidgetBody",
  props: Schema.Struct({ widget: DashboardWidget }),
  model: Schema.Struct({}),
  message: Message,
  reads: { app: AppContext },
  queries: {
    accountsTotal: {
      query: GetAccountsTotal,
      args: ({ props: { widget } }) => (widget.kind === "net_worth" ? { months: widget.months ?? 12 } : undefined),
    },
    wealth: { query: GetWealth, args: ({ props: { widget } }) => (widget.kind === "wealth" ? {} : undefined) },
    cashFlow: { query: GetCashFlow, args: ({ props: { widget } }) => (widget.kind === "cash_flow" ? { months: widget.months ?? 1 } : undefined) },
    comparison: { query: GetSpendingComparison, args: ({ props: { widget } }) => (widget.kind === "spending_comparison" ? {} : undefined) },
    categories: {
      query: GetCategorySpending,
      args: ({ props: { widget } }) => (widget.kind === "category_spending" ? { months: widget.months ?? 1 } : undefined),
    },
    accounts: { query: GetAccounts, args: ({ props: { widget } }) => (widget.kind === "account_balances" ? {} : undefined) },
    upcoming: { query: GetUpcoming, args: ({ props: { widget } }) => (widget.kind === "upcoming" ? { days: widget.days ?? 7 } : undefined) },
    age: {
      query: GetAgeOfMoney,
      args: ({ props: { widget }, reads }) => (widget.kind === "age_of_money" ? { month: monthOf(reads.app.today) } : undefined),
    },
    views: { query: GetSavedViews, args: ({ props: { widget } }) => (widget.kind === "insight_view" ? {} : undefined) },
    insight: {
      query: GetInsightView,
      args: ({ props: { widget }, queries }) =>
        widget.kind === "insight_view" ? dataOf(queries.views)?.find((v) => v.id === widget.viewId)?.config : undefined,
    },
  },
}).make({
  init: () => ({}),
  update: { Retried: ($) => $.run(RefreshData.make({ kinds: ["accountsTotal", "wealth", "cashFlow", "spendingComparison", "categorySpending", "accounts", "upcoming", "ageOfMoney", "savedViews", "insightView"] })) },
  view: (h) => {
    const { widget } = h.props
    const q = h.queries
    switch (widget.kind) {
      case "net_worth": {
        const r = dataOf(q.accountsTotal)
        if (!r) return pending(h, q.accountsTotal)
        return h.div.class("contents").children(
          headline(h, r.current, [change(h, r.change), " sur la période"], r.current < 0),
          LineChart(h, {
            series: [{ label: "Total des comptes", values: r.months.map((m) => m.value), color: "var(--chart-1)", area: true }],
            labels: r.months.map((m) => capitalize(formatMonthShort(m.month))),
            ariaLabel: "Évolution du total des comptes",
            class: "mt-auto",
          }),
        )
      }
      case "wealth": {
        const w = dataOf(q.wealth)
        if (!w) return pending(h, q.wealth)
        const months = widget.months ?? 12
        const values = w.history.slice(-months)
        // Measured from the month before the window, like the accounts total.
        const delta = w.netWorth - (w.history.at(-months - 1) ?? values[0] ?? w.netWorth)
        return h.div.class("contents").children(
          headline(
            h,
            w.netWorth,
            [change(h, delta), " sur la période · ", h.a.attr("href", AppRoute.Wealth.href()).class("hover:text-fg").children("détail")],
            w.netWorth < 0,
          ),
          LineChart(h, {
            series: [{ label: "Patrimoine net", values, color: "var(--chart-2)", area: true }],
            labels: w.months.slice(-months).map((m) => capitalize(formatMonthShort(m))),
            ariaLabel: "Évolution du patrimoine net",
            class: "mt-auto",
          }),
        )
      }
      case "cash_flow": {
        const r = dataOf(q.cashFlow)
        if (!r) return pending(h, q.cashFlow)
        const max = Math.max(1, ...r.months.flatMap((m) => [m.income, m.expenses]))
        const legend = (color: string, label: string, value: number) =>
          h.span
            .class("flex items-center gap-1.5")
            .children(
              h.span.class("h-2 w-2 rounded-[2px]", color),
              h.span.class("text-muted").children(label),
              h.span.class("num").children(formatMoney(value)),
            )
        return h.div.class("contents").children(
          headline(h, r.net, "solde net", r.net < 0),
          h.div.class("flex gap-4 pb-3 text-[12px]").children(legend("bg-positive", "Revenus", r.income), legend("bg-bar", "Dépenses", r.expenses)),
          (widget.months ?? 1) === 1
            ? h.div.class("mt-auto flex flex-col gap-2").children(
                [
                  { label: "Revenus", value: r.income, color: "var(--positive)" },
                  { label: "Dépenses", value: r.expenses, color: "var(--bar-inactive)" },
                ].map((b) =>
                  h.div
                    .key(b.label)
                    .class("h-3 rounded-[3px] bg-pill")
                    .attr("title", `${b.label} · ${formatMoney(b.value)}`)
                    .children(h.div.class("h-3 rounded-[3px]").style({ width: `${(b.value / max) * 100}%`, background: b.color })),
                ),
              )
            : h.div
                .class("mt-auto")
                .children(
                  chartHost(h, CashFlowBars({ months: r.months }), { height: 120 }),
                  h.div
                    .class("num mt-1.5 flex justify-between text-[11px] text-faint")
                    .children(
                      h.span.children(capitalize(formatMonthShort(r.months[0]?.month ?? ""))),
                      h.span.children(capitalize(formatMonthShort(r.months.at(-1)?.month ?? ""))),
                    ),
                ),
        )
      }
      case "spending_comparison": {
        const r = dataOf(q.comparison)
        if (!r) return pending(h, q.comparison)
        const diff = r.total - r.previousToDate
        const slots = Math.max(r.current.length, r.previousSeries.length)
        return h.div.class("contents").children(
          headline(h, r.total, [
            h.span.class(diff > 0 ? "text-negative" : "text-positive").children(formatMoney(diff, { sign: "always" })),
            ` vs ${formatMonthLong(r.previous).toLowerCase()} à la même date`,
          ]),
          LineChart(h, {
            series: [
              { label: capitalize(formatMonthLong(r.previous)), values: r.previousSeries, color: "var(--chart-5)", dashed: true },
              { label: capitalize(formatMonthLong(r.month)), values: r.current, color: "var(--chart-1)" },
            ],
            labels: Array.from({ length: slots }, (_, i) => `Jour ${i + 1}`),
            ariaLabel: "Dépenses cumulées du mois comparées au mois précédent",
            class: "mt-auto",
          }),
        )
      }
      case "category_spending": {
        const r = dataOf(q.categories)
        if (!r) return pending(h, q.categories)
        if (r.rows.length === 0) return h.p.class("text-muted").children("Aucune dépense sur la période.")
        const top = r.rows[0]?.amount ?? 1
        const rowClass = "grid h-7 grid-cols-[minmax(0,1fr)_minmax(0,1fr)_88px] items-center gap-3"
        const months = widget.months ?? 1
        return h.div.class("contents").children(
          headline(h, r.total, "dépensés"),
          h.div.class("flex flex-col").children(
            r.rows.map((row) => {
              const content = [
                h.span.class("truncate").attr("title", row.name).children(row.name),
                h.span
                  .class("h-1 rounded-[2px] bg-pill")
                  .children(h.span.class("block h-1 rounded-[2px] bg-accent").style({ width: `${(row.amount / top) * 100}%` })),
                h.span.class("num text-right text-[12px]").children(formatMoney(row.amount)),
              ]
              return row.id
                ? h.a
                    .key(row.id)
                    .attr(
                      "href",
                      AppRoute.Register.href({
                        params: { accountId: "all" },
                        search: { categoryId: row.id, ...(months === 1 ? { month: r.to } : {}) },
                      }),
                    )
                    .class(rowClass, "rounded-[4px] hover:bg-hover")
                    .children(...content)
                : h.div
                    .key(row.name)
                    .class(rowClass, "text-muted")
                    .children(...content)
            }),
          ),
        )
      }
      case "account_balances": {
        const accounts = dataOf(q.accounts)
        if (!accounts) return pending(h, q.accounts)
        const open = accounts.filter((a) => !a.closed)
        if (open.length === 0) return h.p.class("text-muted").children("Aucun compte ouvert.")
        const total = open.reduce((sum, a) => sum + a.balanceToday, 0)
        return h.div.class("contents").children(
          headline(h, total, "aujourd'hui", total < 0),
          h.div.class("flex flex-col").children(
            open.map((a) =>
              h.a
                .key(a.id)
                .attr("href", AppRoute.Register.href({ params: { accountId: a.id } }))
                .class("flex h-7 items-center justify-between gap-3 rounded-[4px] hover:bg-hover")
                .children(
                  h.span.class("truncate", a.offBudget && "text-muted").children(a.name),
                  Money(h, a.balanceToday, { class: cx("text-[12px]", a.balanceToday < 0 && "text-negative") }),
                ),
            ),
          ),
        )
      }
      case "upcoming": {
        const u = dataOf(q.upcoming)
        if (!u && AsyncResult.isFailure(q.upcoming)) return pending(h, q.upcoming)
        const net = u?.items.reduce((sum, item) => sum + item.amount, 0) ?? 0
        return h.div
          .class("contents")
          .children(
            u ? headline(h, net, `d'ici le ${formatDayShort(u.until)}`, net < 0) : null,
            UpcomingList(h, { items: u?.items, today: u?.today, limit: 6 }),
          )
      }
      case "age_of_money": {
        const age = dataOf(q.age)
        if (age === undefined) return pending(h, q.age)
        return h.div
          .class("contents")
          .children(
            h.div
              .class("pb-3 text-[22px] font-medium tracking-[-0.02em]")
              .attr("data-testid", "age-of-money")
              .children(age === null ? "—" : count(age, "jour")),
            h.p
              .class("mt-auto text-[12px] text-muted")
              .children(
                age === null ? "Pas encore assez d'opérations pour le calculer." : "Depuis combien de temps l'argent dépensé est arrivé, en moyenne.",
              ),
          )
      }
      case "insight_view": {
        const views = dataOf(q.views)
        if (!views) return pending(h, q.views)
        const config = views.find((v) => v.id === widget.viewId)?.config
        if (!config) return h.p.class("text-muted").children("Cette vue a été supprimée.")
        const v = dataOf(q.insight)
        if (!v) return pending(h, q.insight)
        return h.div
          .class("contents")
          .children(
            headline(h, v.current, `${formatMonthLong(v.month).toLowerCase()} · ${v.label}`),
            h.a
              .attr("href", AppRoute.Insights.href({ search: queryToSearch(config) }))
              .class("-mx-4 mt-auto block")
              .children(MonthlyChart(h, { v, compact: true })),
          )
      }
    }
  },
})
