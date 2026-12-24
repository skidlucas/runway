import { Effect, Schema, Stream } from "effect"
import { Component, Router, Subscription } from "effect/ui"
import { Html } from "effect/ui/html"
import { dataOf } from "#components/pickers"
import { SkeletonRows } from "#components/ui"
import { defaultForecastAccount } from "#data/forecast"
import { GetAccounts } from "#data/queries"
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

type Route<Tag extends AppRoute["_tag"]> = Extract<AppRoute, { readonly _tag: Tag }>

const lazyPages: Partial<Record<AppRoute["_tag"], { readonly preload: () => Promise<void> }>> = {
  // In the order `preloadPages` loads them: the phone's tabs come first.
  Forecast: ForecastPage,
  Register: RegisterPage,
  Schedules: SchedulesPage,
  Budget: BudgetPage,
  Accounts: AccountsPage,
  Dashboard: DashboardPage,
  Insights: InsightsPage,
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

const savesData = () => (navigator as { connection?: { saveData?: boolean } }).connection?.saveData === true

const whenIdle = (run: () => void) => (window.requestIdleCallback ?? ((later: () => void) => setTimeout(later, 0)))(run)

/**
 * Loads every page's code, so that moving to another page doesn't wait for it. One page at a time,
 * each when the browser is idle: run together, their code would hold up the first clicks.
 */
export const preloadPages = () => {
  if (savesData()) return
  const queue = Object.values(lazyPages)
  const next = () => {
    const page = queue.shift()
    if (page) void page.preload().finally(() => whenIdle(next))
  }
  whenIdle(next)
}

/** The page's props, shared by its rendering and by the early loading of its data: both must ask for the same thing. */
const pageProps = {
  Accounts: ({ search }: Route<"Accounts">) => ({ creating: search.new === true }),
  Budget: ({ search }: Route<"Budget">) => (search.month === undefined ? {} : { month: search.month }),
  Register: ({ params, search }: Route<"Register">) => ({ accountId: params.accountId, ...search }),
}

/**
 * Loads a page's data ahead of its display: as soon as a link to it is touched or hovered, and for
 * the phone's main tabs once the app is idle, so that the first tap on them doesn't wait.
 * It renders nothing.
 */
export const PageData = Html.component({
  name: "PageData",
  props: Schema.Struct({ mobile: Schema.Boolean }),
  model: Schema.Null,
  message: Schema.Never,
  queries: { accounts: { query: GetAccounts, args: () => ({}) } },
}).make({
  init: () => null,
  update: ($) => $.model,
  subscriptions: ({ props, queries }) => {
    const accounts = dataOf(queries.accounts)
    const account = accounts && defaultForecastAccount(accounts)
    return [
      Router.prefetch(AppRoute, {
        Accounts: (route) => [Router.page(AccountsPage, pageProps.Accounts(route))],
        Budget: (route) => [Router.page(BudgetPage, pageProps.Budget(route))],
        Register: (route) => [Router.page(RegisterPage, pageProps.Register(route))],
        // Queries waiting for another one's result are not loaded early, so the page gets the account it would wait for.
        Forecast: ({ search }) => [Router.page(ForecastPage, account === undefined ? search : { account, ...search })],
        Insights: ({ search }) => [Router.page(InsightsPage, search)],
        Schedules: () => [Router.page(SchedulesPage)],
        Wealth: ({ search }) => [Router.page(WealthPage, search)],
        Dashboard: () => [],
        Index: () => [],
        Login: () => [],
        More: () => [],
        Settings: () => [],
        SettingsCategories: () => [],
        SettingsRules: () => [],
        SettingsPayees: () => [],
        SettingsData: () => [],
        NotFound: () => [],
      }),
      props.mobile && account !== undefined && account !== "all" && Subscription.make("main-tabs", loadMainTabs(account)),
    ]
  },
  view: (h) => h.span.class("hidden"),
})

const loadMainTabs = (accountId: string) =>
  Stream.fromEffectDrain(
    Effect.gen(function* () {
      if (savesData()) return
      const router = yield* Router.Router
      // After the page's own requests.
      yield* Effect.sleep("300 millis")
      const tabs = [AppRoute.Forecast.href(), AppRoute.Register.href({ params: { accountId } }), AppRoute.Schedules.href(), AppRoute.Budget.href()]
      for (const href of tabs) {
        yield* Effect.callback<void>((resume) => void whenIdle(() => resume(Effect.void)))
        yield* router.intent(href)
      }
    }),
  )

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
    Accounts: (route) => AccountsPage(h, { ...loading(h), key: "accounts", props: pageProps.Accounts(route) }),
    Budget: (route) => BudgetPage(h, { ...loading(h), key: "budget", props: pageProps.Budget(route) }),
    Register: (route) => RegisterPage(h, { ...loading(h), key: `register:${route.params.accountId}`, props: pageProps.Register(route) }),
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
