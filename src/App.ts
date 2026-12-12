import { Schema } from "effect"
import { Router, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { AccountsPage } from "./pages/accounts/AccountsPage.ts"
import { LoginPage } from "./pages/login/LoginPage.ts"
import { AppRoute } from "./routes.ts"

export const AppMessage = UiSchema.TaggedEnum({ ChangedRoute: { route: AppRoute } })

export const App = Html.component({
  name: "App",
  props: Schema.Struct({ route: AppRoute }),
  model: Schema.Struct({ route: AppRoute }),
  message: AppMessage,
}).make({
  init: ($) => ({ route: $.props.route }),
  update: {
    ChangedRoute: ($, { route }) => $.evolve({ route }),
  },
  subscriptions: ({ model }) => [Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route }))],
  view: (h, { route }) =>
    AppRoute.match(route, {
      Login: () => LoginPage(h, { key: "login" }),
      Accounts: (route) => AccountsPage(h, { key: AppRoute.printPath(route) }),
      Index: () => h.p("…"),
      Budget: () => h.p("Budget"),
      Register: () => h.p("Register"),
      Dashboard: () => h.p("Dashboard"),
      Forecast: () => h.p("Forecast"),
      Insights: () => h.p("Insights"),
      Schedules: () => h.p("Schedules"),
      Wealth: () => h.p("Wealth"),
      More: () => h.p("More"),
      Settings: () => h.p("Settings"),
      SettingsCategories: () => h.p("Settings"),
      SettingsRules: () => h.p("Settings"),
      SettingsPayees: () => h.p("Settings"),
      SettingsData: () => h.p("Settings"),
      NotFound: () => h.p("Page introuvable"),
    }),
})
