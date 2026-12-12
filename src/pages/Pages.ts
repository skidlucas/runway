import type { Html } from "effect/ui/html"
import { AppRoute } from "#routes"
import { AccountsPage } from "./accounts/AccountsPage.ts"
import { BudgetPage } from "./budget/BudgetPage.ts"
import { DashboardPage } from "./dashboard/DashboardPage.ts"
import { WealthPage } from "./wealth/WealthPage.ts"
import { MorePage } from "./more/MorePage.ts"
import { CategoriesSettings } from "./settings/CategoriesSettings.ts"
import { GeneralSettings } from "./settings/GeneralSettings.ts"
import { DataSettings } from "./settings/DataSettings.ts"
import { PayeesSettings } from "./settings/PayeesSettings.ts"
import { RulesSettings } from "./settings/RulesSettings.ts"
import { SettingsLayout } from "./settings/SettingsLayout.ts"
import { ForecastPage } from "./forecast/ForecastPage.ts"
import { InsightsPage } from "./insights/InsightsPage.ts"
import { RegisterPage } from "./register/RegisterPage.ts"
import { SchedulesPage } from "./schedules/SchedulesPage.ts"

/** The page of a route, inside the app's shell. */
export const Pages = <M>(h: Html.H<M>, route: AppRoute) =>
  AppRoute.match(route, {
    Login: () => null,
    Index: () => null,
    Accounts: ({ search }) => AccountsPage(h, { key: "accounts", props: { creating: search.new === true } }),
    Budget: ({ search }) => BudgetPage(h, { key: "budget", props: search.month === undefined ? {} : { month: search.month } }),
    Register: ({ params, search }) =>
      RegisterPage(h, { key: `register:${params.accountId}`, props: { accountId: params.accountId, ...search } }),
    Dashboard: ({ search }) => DashboardPage(h, { key: "dashboard", props: search }),
    Forecast: ({ search }) => ForecastPage(h, { key: "forecast", props: search }),
    Insights: ({ search }) => InsightsPage(h, { key: "insights", props: search }),
    Schedules: () => SchedulesPage(h, { key: "schedules" }),
    Wealth: ({ search }) => WealthPage(h, { key: "wealth", props: search }),
    More: () => MorePage(h),
    Settings: () => SettingsLayout(h, "Settings", GeneralSettings(h, { key: "settings" })),
    SettingsCategories: () => SettingsLayout(h, "SettingsCategories", CategoriesSettings(h, { key: "settings-categories" })),
    SettingsRules: () => SettingsLayout(h, "SettingsRules", RulesSettings(h, { key: "settings-rules" })),
    SettingsPayees: () => SettingsLayout(h, "SettingsPayees", PayeesSettings(h, { key: "settings-payees" })),
    SettingsData: () => SettingsLayout(h, "SettingsData", DataSettings(h, { key: "settings-data" })),
    NotFound: () =>
      h.div
        .class("flex flex-col items-start gap-3 p-8")
        .children(
          h.p.class("font-medium").children("Page introuvable."),
          h.a.attr("href", AppRoute.Budget.href()).class("text-accent-fg").children("Retour au budget"),
        ),
  })
