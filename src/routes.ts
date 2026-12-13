import { Schema } from "effect"
import { Route } from "effect/ui"
import { AssetType, Month } from "#domain/inputs"

const optional = Schema.optional

export const AppRoute = Route.union({
  Index: Route.make("/"),
  Login: Route.make("/login"),
  Budget: Route.make("/budget", { search: { month: optional(Month) } }),
  Accounts: Route.make("/accounts", { search: { new: optional(Schema.Boolean) } }),
  Register: Route.make("/accounts/:accountId", {
    params: { accountId: Schema.String },
    search: {
      categoryId: optional(Schema.String),
      month: optional(Month),
      uncategorized: optional(Schema.Boolean),
      q: optional(Schema.String),
    },
  }),
  Dashboard: Route.make("/dashboard", { search: { id: optional(Schema.String) } }),
  Forecast: Route.make("/forecast", { search: { account: optional(Schema.String), month: optional(Month) } }),
  Insights: Route.make("/insights", {
    search: {
      measure: optional(Schema.Literal("income")),
      target: optional(Schema.String),
      months: optional(Schema.Number),
      rolling: optional(Schema.Number),
    },
  }),
  Schedules: Route.make("/schedules"),
  Wealth: Route.make("/wealth", { search: { type: optional(AssetType), new: optional(Schema.Boolean) } }),
  More: Route.make("/more"),
  Settings: Route.make("/settings"),
  SettingsCategories: Route.make("/settings/categories"),
  SettingsRules: Route.make("/settings/rules"),
  SettingsPayees: Route.make("/settings/payees"),
  SettingsData: Route.make("/settings/data"),
  NotFound: Route.make("/*"),
})

export type AppRoute = typeof AppRoute.Type
