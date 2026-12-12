import { Schema } from "effect"
import { Html } from "effect/ui/html"
import { defaultForecastAccount, forecastScope } from "#data/forecast"
import { GetAccounts, GetForecast } from "#data/queries"
import { formatMoney } from "#domain/money"
import { AppRoute } from "#routes"
import { dataOf } from "./pickers.ts"
import { StatChip } from "./ui.ts"

/** The projected end-of-month balance, shown in the top bar of the budget. */
export const ForecastChip = Html.component({
  name: "ForecastChip",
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
      .class("flex items-center gap-2 max-md:hidden")
      .children(
        StatChip(h, {
          tone: "accent",
          label: "Fin de mois",
          value: h.span.attr("data-testid", "chip-end-of-month").children(formatMoney(forecast.projectedEndBalance)),
        }),
      )
  },
})
