import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, UiSchema } from "effect/ui"
import type { View } from "effect/ui"
import { Html } from "effect/ui/html"
import { AppContext } from "#components/app-context"
import { MonthStepper } from "#components/dates"
import { dataOf } from "#components/pickers"
import { PageHeader } from "#components/shell"
import { BigMoney, buttonClass, Chip, EmptyState, ErrorState, Money, SectionTitle, SkeletonRows, Tabs, touchHitArea } from "#components/ui"
import { RefreshData } from "#data/commands"
import { defaultForecastAccount, forecastScope } from "#data/forecast"
import { GetAccounts, GetForecast } from "#data/queries"
import type { Forecast } from "#data/types"
import { addMonths, firstDay, formatDayShort, isMonth, monthOf } from "#domain/dates"
import { MAX_FORECAST_MONTHS, type UpcomingTag } from "#domain/forecast"
import { formatMoney } from "#domain/money"
import { count } from "#domain/text"
import { AppNavigation } from "#navigation"
import { AppRoute } from "#routes"
import { BalanceChart } from "./balance-chart.ts"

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
    const mobile = h.reads.app.mobile
    const accountTabs = Tabs(h, {
      label: "Compte",
      class: mobile ? "hero" : "",
      value: account,
      onChange: (picked) => Message.PickedAccount({ account: picked }),
      items: [...tabs.map((a) => ({ value: a.id, label: a.name })), { value: "all", label: "Tous" }],
    })
    return h.div.class("contents").children(
      PageHeader(h, {
        title: "Prévision",
        crumb: MonthStepper(h, { month, onChange: (next) => Message.ChangedMonth({ month: next }), min: current, max: last }),
        class: mobile ? "hero" : "",
      }),
      accountTabs,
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
          : h.div.class("contents").children(
              hero(h, f),
              SectionTitle(
                h,
                f.isFuture ? "Échéances du mois" : "Échéances à venir",
                h.a.attr("href", AppRoute.Schedules.href()).class("font-medium text-accent-fg", touchHitArea).children("Tout gérer"),
              ),
              mobile ? upcomingList(h, f) : upcomingTable(h, f),
              h.p
                .class("px-5 pb-8 pt-4 text-[12px] text-faint")
                .children(
                  "Seules les échéances et les opérations déjà saisies sont comptées.",
                  account === "all" && included.length ? ` Comptes inclus : ${included.join(", ")}.` : "",
                ),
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

const tagView = <M>(h: Html.H<M>, tag: UpcomingTag) =>
  tag === "income" ? Chip(h, "positive").children("Revenu") : tag === "booked" ? Chip(h).children("Déjà saisie") : Chip(h).children("Échéance")

const figure = <M>(h: Html.H<M>, options: { readonly id: string; readonly label: string; readonly value: number; readonly hint?: string }) =>
  h.div
    .attrs({ role: "group", "aria-labelledby": `kpi-${options.id}` })
    .class("flex min-w-0 flex-col")
    .children(
      h.span.attr("id", `kpi-${options.id}`).class("text-[13px] font-medium").children(options.label),
      h.span.class("display whitespace-nowrap text-[25px] leading-tight max-md:text-[23px]").children(formatMoney(options.value)),
      options.hint ? h.span.class("text-[12px] max-md:hidden").children(options.hint) : null,
    )

/** The poster of the month: where the balance ends, where it stands and how it gets there. */
const hero = <M>(h: Html.H<M>, f: Forecast) =>
  h.section
    .attr("aria-label", "Solde du mois")
    .class("hero overflow-hidden px-5 pb-4 pt-4 md:mx-5 md:mt-5 md:rounded-[18px] md:px-7 md:pt-6")
    .children(
      h.div.class("flex flex-wrap items-start gap-x-11 gap-y-4").children(
        h.div
          .attrs({ role: "group", "aria-labelledby": "kpi-forecast-end" })
          .class("flex flex-col max-md:w-full")
          .children(
            h.span
              .attr("id", "kpi-forecast-end")
              .class("text-[13px] font-medium")
              .children(`Solde projeté au ${formatDayShort(f.days[f.days.length - 1]?.date ?? f.today)}`),
            h.span.class("mt-1.5 flex items-end").children(
              BigMoney(h, f.projectedEndBalance, "text-[clamp(38px,13.5vw,54px)] md:text-[62px]"),
              h.span.attr("aria-hidden", "true").class("dash mb-[7px] ml-2.5 h-3 w-8 md:mb-[9px] md:h-[14px] md:w-10"),
            ),
            h.span.class("mt-1.5 text-[12px] max-md:hidden").children(projectionHint(f)),
          ),
        h.div.class("grid grid-cols-2 gap-x-9 max-md:w-full md:ml-auto").children(
          figure(h, {
            id: "forecast-today",
            label: f.isFuture ? `Solde projeté au ${formatDayShort(firstDay(f.month))}` : "Solde aujourd'hui",
            value: f.balanceToday,
          }),
          figure(h, {
            id: "forecast-scheduled",
            label: f.isFuture ? "Échéances du mois" : "Échéances à venir",
            value: f.scheduledUpcoming,
            hint: f.isFuture ? `sur ${count(f.daysLeft, "jour")}` : `d'ici ${count(f.daysLeft, "jour")}`,
          }),
        ),
      ),
      h.div.class("mb-8 mt-7 flex items-center justify-between gap-4 text-[12px] md:mb-11").children(
        h.h2.class("text-[13px] font-medium max-md:sr-only").children("Solde projeté jour par jour"),
        h.span.attr("aria-hidden", "true").class("flex gap-4").children(
          f.isFuture ? null : legend(h, h.span.class("h-[3px] w-4 rounded-full bg-cream"), "Réel"),
          legend(
            h,
            h.span.class("flex gap-[4px]").children(
              h.span.class("h-[3.5px] w-[3.5px] rounded-full bg-cream"),
              h.span.class("h-[3.5px] w-[3.5px] rounded-full bg-cream"),
              h.span.class("h-[3.5px] w-[3.5px] rounded-full bg-cream"),
            ),
            "Prévu",
          ),
          legend(h, h.span.class("h-[10px] w-[10px] rounded-full border-2 border-cream"), "Échéance"),
        ),
      ),
      BalanceChart(h, { key: `balance:${f.accountId ?? "all"}:${f.month}`, props: { forecast: f } }),
    )

const legend = <M>(h: Html.H<M>, mark: View.Input<M>, label: string) => h.span.class("flex items-center gap-1.5").children(mark, label)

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
            .class("grid h-9 grid-cols-[28px_80px_minmax(0,1fr)_160px_120px] items-center border-t border-line-subtle px-5")
            .children(
              notYet(h),
              h.span.class("num text-[12px]", u.overdue ? "text-warning" : "text-muted").children(u.overdue ? "en retard" : formatDayShort(u.date)),
              h.span.class("truncate font-medium").attr("title", u.name).children(u.name),
              h.span.children(tagView(h, u.tag)),
              Money(h, u.amount, { class: "text-right text-[12px]", colored: true }),
            ),
        ),
      )

const upcomingList = <M>(h: Html.H<M>, f: Forecast) =>
  h.div.class("px-5").children(
    f.upcoming.length === 0 ? h.p.class("text-muted").children(f.isFuture ? "Rien de prévu ce mois-ci." : "Rien de prévu d'ici la fin du mois.") : null,
    f.upcoming.map((u, i) =>
      h.div
        .key(String(i))
        .class("flex min-h-[58px] items-center gap-3.5 border-b border-line-subtle py-2")
        .children(
          notYet(h),
          h.span
            .class("flex min-w-0 flex-1 flex-col")
            .children(
              h.span.class("truncate font-medium").children(u.name),
              h.span
                .class("text-[13px]", u.overdue ? "text-warning" : "text-muted")
                .children(u.overdue ? "en retard" : u.date === f.today ? "aujourd'hui" : formatDayShort(u.date)),
            ),
          Money(h, u.amount, { class: "text-[14px]", colored: true }),
        ),
    ),
  )

const notYet = <M>(h: Html.H<M>) => h.span.attr("aria-hidden", "true").class("halftone h-4 w-4 shrink-0 rounded-[3px] text-accent-fg")
