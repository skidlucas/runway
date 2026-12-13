import { Component } from "effect/ui"
import type { Html } from "effect/ui/html"
import { SkeletonRows } from "#components/ui"
import { AppRoute } from "#routes"
import { MorePage } from "./more/MorePage.ts"
import { SettingsLayout } from "./settings/SettingsLayout.ts"

// Each page is a chunk of its own, loaded on its first visit, so a page load only downloads and
// runs the code of the page it shows. Nothing else may import these modules statically, or the
// bundler puts them back in the main chunk.
const AccountsPage = Component.lazy("AccountsPage", () => import("./accounts/AccountsPage.ts").then((m) => m.AccountsPage))
const BudgetPage = Component.lazy("BudgetPage", () => import("./budget/BudgetPage.ts").then((m) => m.BudgetPage))
const DashboardPage = Component.lazy("DashboardPage", () => import("./dashboard/DashboardPage.ts").then((m) => m.DashboardPage))
const WealthPage = Component.lazy("WealthPage", () => import("./wealth/WealthPage.ts").then((m) => m.WealthPage))
const CategoriesSettings = Component.lazy("CategoriesSettings", () => import("./settings/CategoriesSettings.ts").then((m) => m.CategoriesSettings))
const GeneralSettings = Component.lazy("GeneralSettings", () => import("./settings/GeneralSettings.ts").then((m) => m.GeneralSettings))
const DataSettings = Component.lazy("DataSettings", () => import("./settings/DataSettings.ts").then((m) => m.DataSettings))
const PayeesSettings = Component.lazy("PayeesSettings", () => import("./settings/PayeesSettings.ts").then((m) => m.PayeesSettings))
const RulesSettings = Component.lazy("RulesSettings", () => import("./settings/RulesSettings.ts").then((m) => m.RulesSettings))
const ForecastPage = Component.lazy("ForecastPage", () => import("./forecast/ForecastPage.ts").then((m) => m.ForecastPage))
const InsightsPage = Component.lazy("InsightsPage", () => import("./insights/InsightsPage.ts").then((m) => m.InsightsPage))
const RegisterPage = Component.lazy("RegisterPage", () => import("./register/RegisterPage.ts").then((m) => m.RegisterPage))
const SchedulesPage = Component.lazy("SchedulesPage", () => import("./schedules/SchedulesPage.ts").then((m) => m.SchedulesPage))

const lazyPages: Partial<Record<AppRoute["_tag"], { readonly preload: () => Promise<void> }>> = {
  Accounts: AccountsPage,
  Budget: BudgetPage,
  Register: RegisterPage,
  Dashboard: DashboardPage,
  Forecast: ForecastPage,
  Insights: InsightsPage,
  Schedules: SchedulesPage,
  Wealth: WealthPage,
  Settings: GeneralSettings,
  SettingsCategories: CategoriesSettings,
  SettingsRules: RulesSettings,
  SettingsPayees: PayeesSettings,
  SettingsData: DataSettings,
}

/**
 * Loads the code of a route's page. The page shown at load must be loaded before hydrating: a
 * lazy page still loading then is adopted late, a path on which it stopped following its queries.
 */
export const preloadPage = (route: AppRoute): Promise<void> => lazyPages[route._tag]?.preload() ?? Promise.resolve()

/**
 * Loads every page's code, so that moving to another page doesn't wait for it. One page at a time,
 * each when the browser is idle: run together, their code would hold up the first clicks.
 */
export const preloadPages = () => {
  if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return
  const whenIdle = window.requestIdleCallback ?? ((run: () => void) => setTimeout(run, 0))
  const queue = Object.values(lazyPages)
  const next = () => {
    const page = queue.shift()
    if (page) void page.preload().finally(() => whenIdle(next))
  }
  whenIdle(next)
}

const loading = <M>(h: Html.H<M>) => ({
  fallback: (result: Component.Lazy.Result) =>
    result._tag === "Failure"
      ? h.p.class("p-8 text-muted").children("La page n'a pas pu être chargée. Rechargez la page pour réessayer.")
      : SkeletonRows(h, { rows: 10, height: 46 }),
})

/** The page of a route, inside the app's shell. */
export const Pages = <M>(h: Html.H<M>, route: AppRoute) =>
  AppRoute.match(route, {
    Login: () => null,
    Index: () => null,
    Accounts: ({ search }) => AccountsPage(h, { ...loading(h), key: "accounts", props: { creating: search.new === true } }),
    Budget: ({ search }) => BudgetPage(h, { ...loading(h), key: "budget", props: search.month === undefined ? {} : { month: search.month } }),
    Register: ({ params, search }) =>
      RegisterPage(h, { ...loading(h), key: `register:${params.accountId}`, props: { accountId: params.accountId, ...search } }),
    Dashboard: ({ search }) => DashboardPage(h, { ...loading(h), key: "dashboard", props: search }),
    Forecast: ({ search }) => ForecastPage(h, { ...loading(h), key: "forecast", props: search }),
    Insights: ({ search }) => InsightsPage(h, { ...loading(h), key: "insights", props: search }),
    Schedules: () => SchedulesPage(h, { ...loading(h), key: "schedules" }),
    Wealth: ({ search }) => WealthPage(h, { ...loading(h), key: "wealth", props: search }),
    More: () => MorePage(h),
    Settings: () => SettingsLayout(h, "Settings", GeneralSettings(h, { ...loading(h), key: "settings" })),
    SettingsCategories: () => SettingsLayout(h, "SettingsCategories", CategoriesSettings(h, { ...loading(h), key: "settings-categories" })),
    SettingsRules: () => SettingsLayout(h, "SettingsRules", RulesSettings(h, { ...loading(h), key: "settings-rules" })),
    SettingsPayees: () => SettingsLayout(h, "SettingsPayees", PayeesSettings(h, { ...loading(h), key: "settings-payees" })),
    SettingsData: () => SettingsLayout(h, "SettingsData", DataSettings(h, { ...loading(h), key: "settings-data" })),
    NotFound: () =>
      h.div
        .class("flex flex-col items-start gap-3 p-8")
        .children(
          h.h1.class("font-medium").children("Page introuvable."),
          h.a.attr("href", AppRoute.Budget.href()).class("text-accent-fg").children("Retour au budget"),
        ),
  })
