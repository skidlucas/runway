import { Schema } from "effect"
import { Html } from "effect/ui/html"
import { defaultForecastAccount, forecastScope } from "#data/forecast"
import { GetAccounts, GetForecast } from "#data/queries"
import { formatMoney } from "#domain/money"
import { AppRoute } from "#routes"
import { ChevronRight } from "./icons.ts"
import { dataOf } from "./pickers.ts"
import { Icon, Kpi } from "./ui.ts"

/** The projected end-of-month balance, next to the totals of the budget. It leads to the forecast. */
export const EndOfMonth = Html.component({
  name: "EndOfMonth",
  model: Schema.Null,
  message: Schema.Never,
  queries: {
    accounts: { query: GetAccounts, args: () => ({}) },
    forecast: {
      query: GetForecast,
      args: ({ queries }) => {
        const accounts = dataOf(queries.accounts)
        return accounts === undefined ? undefined : forecastScope(defaultForecastAccount(accounts))
      },
    },
  },
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const forecast = dataOf(h.queries.forecast)
    if (forecast === undefined) return h.span.class("hidden")
    return h.a
      .attrs({ href: AppRoute.Forecast.href(), "aria-label": "Voir la prévision" })
      .class("group/end rounded-[6px]")
      .children(
        Kpi(h, {
          id: "end-of-month",
          label: h.span
            .class("inline-flex items-center gap-1 text-accent-fg group-hover/end:underline")
            .children("Fin de mois", Icon(h, ChevronRight, { size: 12 })),
          value: h.span.attr("data-testid", "chip-end-of-month").children(formatMoney(forecast.projectedEndBalance)),
        }),
      )
  },
})
