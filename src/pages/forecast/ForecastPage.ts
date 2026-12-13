import { barY, defineChart, ruleY } from "@tanstack/charts"
import { scaleBand } from "@tanstack/charts/scales/band"
import { scaleLinear } from "@tanstack/charts/scales/linear"
import { tooltip } from "@tanstack/charts/tooltip"
import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { AppContext } from "#components/app-context"
import { chartHost, chartMount } from "#components/chart"
import { MonthStepper } from "#components/dates"
import { dataOf } from "#components/pickers"
import { PageHeader } from "#components/shell"
import {
  buttonClass,
  Chip,
  cx,
  EmptyState,
  ErrorState,
  heroAmountClass,
  Kpi,
  Money,
  SectionTitle,
  SkeletonRows,
  StatChip,
  Tabs,
} from "#components/ui"
import { RefreshData } from "#data/commands"
import { defaultForecastAccount, forecastScope } from "#data/forecast"
import { GetAccounts, GetForecast } from "#data/queries"
import type { Forecast } from "#data/types"
import { addMonths, firstDay, formatDayShort, formatMonthName, isMonth, monthOf, parseDay } from "#domain/dates"
import { MAX_FORECAST_MONTHS, type UpcomingTag } from "#domain/forecast"
import { formatMoney } from "#domain/money"
import { capitalize, count } from "#domain/text"
import { AppNavigation } from "#navigation"
import { AppRoute } from "#routes"

const Message = UiSchema.TaggedEnum({
  PickedAccount: { account: Schema.String },
  ChangedMonth: { month: Schema.String },
  Retried: {},
})

const monthBounds = (today: string) => {
  const current = monthOf(today)
  return { current, last: addMonths(current, MAX_FORECAST_MONTHS) }
}

/** Only a month after the current one, within the forecast's reach, is kept: any other shows the current month. */
const validMonth = (month: string | undefined, today: string) => {
  if (month === undefined || !isMonth(month)) return undefined
  const { current, last } = monthBounds(today)
  return month > current && month <= last ? month : undefined
}

type ForecastDay = Forecast["days"][number]

const dayColor = (d: Pick<ForecastDay, "balance" | "kind" | "hasSchedule">) =>
  d.balance < 0
    ? "var(--negative)"
    : d.kind !== "future"
      ? "var(--text-2)"
      : d.hasSchedule
        ? "var(--forecast-scheduled)"
        : "var(--forecast-projected)"

const DailyChart = chartMount(
  "ForecastDailyChart",
  { days: Schema.Array(Schema.Struct({ date: Schema.String, balance: Schema.Number, kind: Schema.Literals(["past", "today", "future"]), hasSchedule: Schema.Boolean })) },
  ({ days }) => {
    const values = days.map((d) => d.balance)
    const max = Math.max(...values)
    const min = Math.min(...values)
    // While the balance stays positive, bars grow from a floor under the lowest one so day-to-day
    // variations stay readable. Once it goes below zero, zero is the axis and overdrafts hang under it.
    const base = min < 0 ? 0 : Math.max(0, min - Math.max((max - min) * 0.6, Math.abs(max) * 0.02))
    type Day = (typeof days)[number]
    return {
      definition: defineChart({
        marks: [
          ruleY(min < 0 ? [0] : [], { stroke: "var(--border-strong)", strokeWidth: 1 }),
          barY(days, { x: "date", y1: base, y2: "balance", fill: dayColor, radius: { end: 2 } }),
        ],
        scales: {
          x: { scale: () => scaleBand<string>().padding(0.15), axis: { line: { stroke: "var(--border-control)" }, ticks: false } },
          y: { scale: () => scaleLinear().domain([Math.min(min, base), Math.max(max, base)]), axis: false },
        },
        margin: 0,
        tooltip: {
          use: tooltip,
          sticky: false,
          content: (points) => {
            const d = points[0]?.datum as Day | undefined
            if (!d) return { rows: [] }
            return {
              title: formatDayShort(d.date),
              rows: [{ label: d.kind === "future" ? "projeté" : "réel", value: formatMoney(d.balance), color: dayColor(d) }],
            }
          },
        },
      }),
      height: 200,
      initialWidth: 720,
      ariaLabel: "Solde jour par jour",
    }
  },
)

/** The balance day by day until the end of the month, from the schedules and the operations already entered. */
export const ForecastPage = Html.component({
  name: "ForecastPage",
  props: Schema.Struct({ account: Schema.optional(Schema.String), month: Schema.optional(Schema.String) }),
  model: Schema.Struct({}),
  message: Message,
  reads: { app: AppContext },
  queries: {
    accounts: { query: GetAccounts, args: () => ({}) },
    forecast: {
      query: GetForecast,
      args: ({ props, reads, queries }) => {
        const accounts = dataOf(queries.accounts)
        const account = props.account ?? (accounts ? defaultForecastAccount(accounts) : undefined)
        return account === undefined ? undefined : forecastScope(account, validMonth(props.month, reads.app.today))
      },
    },
  },
}).make({
  init: () => ({}),
  update: {
    PickedAccount: ($, { account }) =>
      $.run(AppNavigation.Forecast.push({ search: { account, month: validMonth($.props.month, $.reads.app.today) } }).pipe(Command.asNoop)),
    ChangedMonth: ($, { month }) => {
      const { current } = monthBounds($.reads.app.today)
      return $.run(
        AppNavigation.Forecast.push({ search: { account: $.props.account, month: month === current ? undefined : month } }).pipe(Command.asNoop),
      )
    },
    Retried: ($) => $.run(RefreshData.make({ kinds: ["accounts"] })),
  },
  view: (h) => {
    const today = h.reads.app.today
    const accounts = dataOf(h.queries.accounts) ?? []
    const account = h.props.account ?? defaultForecastAccount(accounts)
    const f = dataOf(h.queries.forecast)
    const failed = AsyncResult.isFailure(h.queries.forecast) || AsyncResult.isFailure(h.queries.accounts)
    const open = accounts.filter((a) => !a.closed || a.id === account)
    // "Tous" is the money available now: savings and closed accounts stay out unless picked.
    const included = open.filter((a) => a.inForecast && !a.closed && !a.offBudget).map((a) => a.name)
    // Off-budget accounts (investments) have no month to plan; one stays reachable by URL.
    const tabs = open.filter((a) => !a.offBudget || a.id === account)
    const { current, last } = monthBounds(today)
    const month = validMonth(h.props.month, today) ?? current
    return h.div.class("contents").children(
      PageHeader(h, {
        title: "Prévision",
        crumb: MonthStepper(h, { month, onChange: (next) => Message.ChangedMonth({ month: next }), min: current, max: last }),
        right: f
          ? h.span
              .class("flex items-center gap-2 max-md:hidden")
              .children(
                StatChip(h, { label: "Échéances à venir", value: Money(h, f.scheduledUpcoming) }),
                StatChip(h, { tone: "accent", label: "Fin de mois", value: Money(h, f.projectedEndBalance) }),
              )
          : null,
      }),
      Tabs(h, {
        label: "Compte",
        value: account,
        onChange: (picked) => Message.PickedAccount({ account: picked }),
        items: [...tabs.map((a) => ({ value: a.id, label: a.name })), { value: "all", label: "Tous" }],
      }),
      f
        ? h.p
            .class("border-b border-line px-5 py-2.5 text-[12px] text-faint max-md:hidden")
            .children(
              "Seules les échéances et les opérations déjà saisies sont comptées.",
              account === "all" && included.length ? ` Comptes inclus : ${included.join(", ")}.` : "",
            )
        : null,
      !f
        ? failed
          ? ErrorState(h, { onRetry: Message.Retried(), class: "px-5 py-6" })
          : SkeletonRows(h, { rows: 10 })
        : f.accounts.length === 0
          ? EmptyState(h, {
              title: "Ajoute un compte courant pour voir ce qu'il te reste jusqu'à la fin du mois.",
              action: h.a
                .attr("href", AppRoute.Accounts.href({ search: { new: true } }))
                .class(buttonClass({ variant: "primary" }))
                .children("Ajouter un compte"),
            })
          : h.div
              .class("contents")
              .children(
                h.div.class("max-md:hidden").children(desktopView(h, f)),
                h.div.class("md:hidden").children(mobileView(h, f)),
              ),
    )
  },
})

const projectionHint = (f: Forecast) => {
  const parts: Array<string> = []
  if (f.scheduledUpcoming) parts.push(`${formatMoney(f.scheduledUpcoming)} d'échéances`)
  if (f.upcomingIncome) parts.push(`${formatMoney(f.upcomingIncome)} de revenus attendus`)
  if (f.bookedUpcoming) parts.push(`${formatMoney(f.bookedUpcoming)} déjà saisis à venir`)
  return parts.length ? parts.join(" · ") : "aucune échéance"
}

const legend = <M>(h: Html.H<M>, color: string, label: string) =>
  h.span.class("flex items-center gap-1.5").children(h.span.class("h-2 w-2 rounded-[2px]").style({ background: color }), label)

const tagView = <M>(h: Html.H<M>, tag: UpcomingTag) =>
  tag === "income" ? Chip(h, "positive").children("Revenu") : tag === "booked" ? Chip(h).children("Déjà saisie") : Chip(h).children("Échéance")

const desktopView = <M>(h: Html.H<M>, f: Forecast) => {
  const todayIndex = f.days.findIndex((d) => d.kind === "today")
  return h.div.class("contents").children(
    h.div
      .class("grid grid-cols-3 border-b border-line")
      .children(
        h.div
          .class("border-r border-line p-5")
          .children(
            Kpi(h, {
              id: "forecast-today",
              size: "lg",
              label: f.isFuture ? `Solde projeté au ${formatDayShort(firstDay(f.month))}` : "Solde aujourd'hui",
              value: formatMoney(f.balanceToday),
            }),
          ),
        h.div.class("border-r border-line p-5").children(
          Kpi(h, {
            id: "forecast-scheduled",
            size: "lg",
            label: f.isFuture ? "Échéances du mois" : "Échéances à venir",
            value: formatMoney(f.scheduledUpcoming),
            hint: f.isFuture ? `sur ${count(f.daysLeft, "jour")}` : `d'ici ${count(f.daysLeft, "jour")}`,
          }),
        ),
        h.div.class("p-5").children(
          Kpi(h, {
            id: "forecast-end",
            size: "lg",
            label: `Solde projeté au ${formatDayShort(f.days[f.days.length - 1]?.date ?? f.today)}`,
            value: formatMoney(f.projectedEndBalance),
            valueClass: f.projectedEndBalance < 0 ? "text-negative" : "text-accent-fg",
            hint: projectionHint(f),
          }),
        ),
      ),
    h.div
      .class("flex items-center justify-between px-5 pt-5")
      .children(
        h.span.class("font-medium").children("Solde projeté jour par jour"),
        h.span
          .class("flex gap-3.5 text-[12px] text-muted")
          .children(
            legend(h, "var(--text-2)", "Réel"),
            legend(h, "var(--forecast-projected)", "Projeté"),
            legend(h, "var(--forecast-scheduled)", "Échéance"),
          ),
      ),
    h.div.class("px-5 pt-3.5").children(
      chartHost(h, DailyChart({ days: f.days }), { height: 200 }),
      h.div
        .class("num mt-1.5 flex justify-between text-[11px] text-faint")
        .children(
          h.span.children(formatDayShort(f.days[0]?.date ?? "")),
          todayIndex >= 0 ? h.span.children(`aujourd'hui · ${parseDay(f.today).d}`) : null,
          h.span.children(formatDayShort(f.days[f.days.length - 1]?.date ?? "")),
        ),
    ),
    SectionTitle(h, f.isFuture ? "Échéances du mois" : "Échéances à venir"),
    upcomingTable(h, f),
  )
}

const upcomingTable = <M>(h: Html.H<M>, f: Forecast) =>
  f.upcoming.length === 0
    ? h.p
        .class("px-5 pb-2 text-muted")
        .children(
          f.isFuture ? "Aucune échéance ce mois-ci. " : "Aucune échéance d'ici la fin du mois. ",
          h.a.attr("href", AppRoute.Schedules.href()).class("text-accent-fg").children("Gérer les échéances"),
        )
    : h.div.children(
        f.upcoming.map((u, i) =>
          h.div
            .key(`${u.scheduleId ?? "tx"}-${u.date}-${i}`)
            .class("grid h-9 grid-cols-[80px_minmax(0,1fr)_160px_120px] items-center border-t border-line-subtle px-5")
            .children(
              h.span.class("num text-[12px]", u.overdue ? "text-warning" : "text-muted").children(u.overdue ? "en retard" : formatDayShort(u.date)),
              h.span.class("truncate").attr("title", u.name).children(u.name),
              h.span.children(tagView(h, u.tag)),
              Money(h, u.amount, { class: "text-right text-[12px]", colored: true }),
            ),
        ),
      )

const mobileView = <M>(h: Html.H<M>, f: Forecast) =>
  h.div.class("flex flex-col pb-6").children(
    h.div.class("px-5 pt-3 text-[13px] text-muted").children(`${capitalize(formatMonthName(f.month))} · fin de mois`),
    Money(h, f.projectedEndBalance, { class: cx(heroAmountClass, "px-5 pt-1", f.projectedEndBalance < 0 && "text-negative") }),
    h.div
      .class("mx-5 mt-6 grid grid-cols-2 gap-2.5")
      .children(
        h.div
          .class("flex min-w-0 flex-col gap-1 rounded-[12px] border border-line p-3.5")
          .children(
            h.span.class("text-[12px] text-muted").children(f.isFuture ? `Au ${formatDayShort(firstDay(f.month))}` : "Aujourd'hui"),
            Money(h, f.balanceToday, { class: "text-[20px] leading-tight whitespace-normal! [overflow-wrap:anywhere]" }),
          ),
        h.div
          .class("flex min-w-0 flex-col gap-1 rounded-[12px] border border-line p-3.5")
          .children(
            h.span.class("text-[12px] text-muted").children(f.isFuture ? "Échéances du mois" : "Échéances à venir"),
            Money(h, f.scheduledUpcoming, { class: "text-[20px] leading-tight whitespace-normal! [overflow-wrap:anywhere]" }),
          ),
      ),
    h.div.class("px-5 pb-2 pt-6 text-[13px] text-muted").children(f.isFuture ? "Échéances du mois" : "Prochaines échéances"),
    h.div.class("mx-5").children(
      f.upcoming.length === 0 ? h.p.class("text-muted").children(f.isFuture ? "Rien de prévu ce mois-ci." : "Rien de prévu d'ici la fin du mois.") : null,
      f.upcoming.map((u, i) =>
        h.div
          .key(String(i))
          .class("flex justify-between border-b border-line-subtle py-2.5")
          .children(
            h.span
              .class("flex flex-col gap-0.5")
              .children(
                h.span.children(u.name),
                h.span
                  .class("text-[12px] text-faint")
                  .children(u.overdue ? "en retard" : u.date === f.today ? "aujourd'hui" : formatDayShort(u.date)),
              ),
            Money(h, u.amount, { class: "text-[13px]", colored: true }),
          ),
      ),
    ),
  )
