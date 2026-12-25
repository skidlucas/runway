import { Layer, Schema, Stream } from "effect"
import { Command, Component, Head, Router, Subscription, UiSchema } from "effect/ui"
import { Html, HtmlSubscription } from "effect/ui/html"
import { AppContext } from "#components/app-context"
import { AppUi, AppUiCommands, EntryDefaults } from "#components/app-ui"
import { TransactionEntry } from "#components/transaction-entry"
import { CommandPalette } from "#components/command-palette"
import { FocusAnchorOnClick, NoClickAfterLongPress } from "#components/dom"
import { Fab, Sidebar, TabBar } from "#components/shell"
import { shortcutBlocked } from "#components/keys"
import { followSystemTheme } from "#components/theme"
import { ToastCommands, Toaster, Toasts } from "#components/toast"
import { CommandsLive, RefreshData, SyncSchedules } from "#data/commands"
import { QueriesLive } from "#data/queries"
import { browserTimeZone, localToday } from "#lib/local-time"
import { pageTransition } from "#lib/page-transitions"
import { PageData, Pages } from "#pages/Pages"
import { LoginPage } from "#pages/login/LoginPage"
import { AppRoute } from "#routes"

export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  ChangedMobile: { mobile: Schema.Boolean },
  Ticked: { today: Schema.String },
  ToggledPalette: {},
  ClosedPalette: {},
  RequestedEntry: { defaults: EntryDefaults },
  SentEntry: { id: Schema.Number },
  FailedEntry: { id: Schema.Number },
  ClosedEntry: { id: Schema.Number },
  SyncedSchedules: { changed: Schema.Number },
  ChangedSystemTheme: {},
  ReloadedData: {},
})

export const AppProps = Schema.Struct({
  route: AppRoute,
  /** A guess from the user agent until the browser measures the screen, so phones never flash the desktop layout. */
  mobile: Schema.Boolean,
  today: Schema.String,
})

const PAGE_TITLES: Record<AppRoute["_tag"], string | null> = {
  Index: null,
  Login: "Connexion",
  Budget: "Budget",
  Accounts: "Comptes",
  Register: "Opérations",
  Dashboard: "Tableau de bord",
  Forecast: "Prévision",
  Insights: "Insights",
  Schedules: "Échéances",
  Wealth: "Patrimoine",
  More: "Plus",
  Settings: "Réglages",
  SettingsCategories: "Catégories · Réglages",
  SettingsRules: "Règles · Réglages",
  SettingsPayees: "Bénéficiaires · Réglages",
  SettingsData: "Données · Réglages",
  NotFound: "Page introuvable",
}

const pageTitle = (route: AppRoute) => {
  const title = PAGE_TITLES[route._tag]
  return title ? `${title} · runway` : "runway"
}

/** The pages with a floating button that adds an operation. The others add something else, or nothing. */
const ENTRY_PAGES: ReadonlySet<AppRoute["_tag"]> = new Set(["Forecast", "Budget", "Register"])

/** A new operation goes to the account on screen. */
const entryDefaults = (route: AppRoute): EntryDefaults => {
  const account = route._tag === "Register" ? route.params.accountId : route._tag === "Forecast" ? route.search.account : undefined
  return account === undefined || account === "all" ? {} : { accountId: account }
}

const syncSchedules = () =>
  SyncSchedules.make({ timeZone: browserTimeZone() }).pipe(
    Command.match({
      onSuccess: ({ posted, matched, converted }) => AppMessage.SyncedSchedules({ changed: posted + matched + converted }),
      onFailure: () => AppMessage.SyncedSchedules({ changed: -1 }),
    }),
  )

/** A new operation being typed, or `sent` and waiting for the server behind the page. */
const Entry = Schema.Struct({ id: Schema.Number, defaults: EntryDefaults, sent: Schema.Boolean })

/** The form on screen: the latest one still being typed, which one that failed to save waits for. */
const openEntryOf = (entries: ReadonlyArray<typeof Entry.Type>) => entries.findLast((entry) => !entry.sent)

const AppNoDeps = Html.component({
  name: "App",
  props: AppProps,
  model: Schema.Struct({
    route: AppRoute,
    mobile: Schema.Boolean,
    today: Schema.String,
    palette: Schema.Boolean,
    entries: Schema.Array(Entry),
    nextEntry: Schema.Number,
    syncedOn: Schema.NullOr(Schema.String),
  }),
  message: AppMessage,
}).make({
  init: ($) => ({ ...$.props, palette: false, entries: [], nextEntry: 0, syncedOn: null }),
  update: {
    ChangedRoute: ($, { route }) => {
      if (route._tag === "Index") return $.run(Router.replace(AppRoute, AppRoute.Budget({ search: {} })).pipe(Command.asNoop))
      const transition = pageTransition($.model.route, route, $.model.mobile)
      const next = transition ? $.evolve({ route }).viewTransition([transition]) : $.evolve({ route })
      // Signing in leads here without a page load: the day's sync, skipped on the login page, runs now.
      const signedIn = $.model.route._tag === "Login" && route._tag !== "Login"
      return signedIn && $.model.syncedOn !== $.model.today ? next.evolve({ syncedOn: $.model.today }).run(syncSchedules()) : next
    },
    ChangedMobile: ($, { mobile }) => $.evolve({ mobile }),
    // Due schedules are booked by an explicit call once a day per tab, not by the data reads: a
    // read must not write. What it books then refreshes the data on screen.
    Ticked: ($, { today }) => {
      const newDay = $.evolve({ today })
      // Forecasts and due dates count from today: a page left open past midnight would keep yesterday's.
      const next = today === $.model.today ? newDay : newDay.run(RefreshData.make({ kinds: ["transactions", "schedules"] }).pipe(Command.asNoop))
      if ($.model.syncedOn === today || $.model.route._tag === "Login") return next
      return next.evolve({ syncedOn: today }).run(syncSchedules())
    },
    SyncedSchedules: ($, { changed }) =>
      changed < 0
        ? $.evolve({ syncedOn: null })
        : changed > 0
          ? $.run(RefreshData.make({ kinds: ["transactions", "schedules"] }).pipe(Command.asNoop))
          : $.model,
    ToggledPalette: ($) => $.evolve({ palette: !$.model.palette }),
    ClosedPalette: ($) => $.evolve({ palette: false }),
    RequestedEntry: ($, { defaults }) =>
      openEntryOf($.model.entries)
        ? $.evolve({ palette: false })
        : $.evolve({
            entries: [...$.model.entries, { id: $.model.nextEntry, defaults, sent: false }],
            nextEntry: $.model.nextEntry + 1,
            palette: false,
          }),
    SentEntry: ($, { id }) => $.evolve({ entries: $.model.entries.map((entry) => (entry.id === id ? { ...entry, sent: true } : entry)) }),
    FailedEntry: ($, { id }) => $.evolve({ entries: $.model.entries.map((entry) => (entry.id === id ? { ...entry, sent: false } : entry)) }),
    ClosedEntry: ($, { id }) => $.evolve({ entries: $.model.entries.filter((entry) => entry.id !== id) }),
    ChangedSystemTheme: ($) => $.run(followSystemTheme()),
    ReloadedData: ($) => $.run(RefreshData.make({ kinds: ["everything"] }).pipe(Command.asNoop)),
  },
  head: ({ model }) => [Head.title(pageTitle(model.route))],
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
    HtmlSubscription.onMediaQuery("(max-width: 767px)", (mobile) => AppMessage.ChangedMobile({ mobile })),
    HtmlSubscription.onMediaQuery("(prefers-color-scheme: dark)", () => AppMessage.ChangedSystemTheme()),
    Subscription.make("clock", Stream.tick("60 seconds").pipe(Stream.map(() => AppMessage.Ticked({ today: localToday() })))),
    HtmlSubscription.onWindow("focus", () => AppMessage.Ticked({ today: localToday() })),
    Subscription.make(
      "app-ui",
      Stream.unwrap(AppUi.useSync((ui) => ui.requests)).pipe(
        Stream.map((request) =>
          request._tag === "OpenPalette"
            ? AppMessage.ToggledPalette()
            : request._tag === "ReloadData"
              ? AppMessage.ReloadedData()
              : AppMessage.RequestedEntry({ defaults: request.defaults }),
        ),
      ),
    ),
    model.route._tag !== "Login" &&
      HtmlSubscription.onDocument(
        "keydown",
        (key) => {
          if ((key.meta || key.ctrl) && key.key.toLowerCase() === "k") return AppMessage.ToggledPalette()
          if ((key.key === "n" || key.key === "N") && !shortcutBlocked(key)) return AppMessage.RequestedEntry({ defaults: entryDefaults(model.route) })
          return undefined
        },
        { preventDefault: true },
      ),
  ],
  view: (h, model) =>
    AppContext(h, {
      key: "context",
      props: { today: model.today, mobile: model.mobile },
      view: () =>
        h.div
          .class("contents")
          .onMount(NoClickAfterLongPress({}))
          .children(
            model.route._tag === "Login"
              ? LoginPage(h, { key: "login" })
              : [
                  h.a
                    .attr("href", "#main")
                    .onMount(FocusAnchorOnClick({}))
                    .class("sr-only rounded-[6px] border border-line bg-panel px-3 py-2 focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50")
                    .children("Aller au contenu"),
                  h.div
                    .class("grid min-h-dvh grid-cols-[232px_minmax(0,1fr)] max-[1100px]:grid-cols-[56px_minmax(0,1fr)] max-md:grid-cols-1")
                    .children(
                      h.div.class("max-md:hidden").children(Sidebar(h, { key: "sidebar", props: { route: model.route } })),
                      h.main
                        .attrs({ id: "main", tabindex: "-1" })
                        .class("flex min-w-0 flex-col outline-none max-md:pb-[calc(148px+env(safe-area-inset-bottom))] md:pointer-coarse:pb-[88px]")
                        .children(Pages(h, model.route)),
                    ),
                  TabBar(h, { key: "tabs", props: { route: model.route } }),
                  PageData(h, { key: "page-data", props: { mobile: model.mobile } }),
                  ENTRY_PAGES.has(model.route._tag)
                    ? Fab(h, {
                        label: "Nouvelle opération",
                        onClick: AppMessage.RequestedEntry({ defaults: entryDefaults(model.route) }),
                        inHeader: model.route._tag === "Register",
                      })
                    : null,
                  model.palette ? CommandPalette(h, { key: "palette", onEmit: () => AppMessage.ClosedPalette() }) : null,
                  ...model.entries.map(({ id, defaults }) =>
                    TransactionEntry(h, {
                      key: `entry:${id}`,
                      props: { ...defaults, open: openEntryOf(model.entries)?.id === id },
                      onEmit: {
                        Sent: () => AppMessage.SentEntry({ id }),
                        Failed: () => AppMessage.FailedEntry({ id }),
                        Closed: () => AppMessage.ClosedEntry({ id }),
                      },
                    }),
                  ),
                ],
            Toaster(h, { key: "toaster" }),
          ),
    }),
})

const UiLive = Layer.mergeAll(QueriesLive, CommandsLive, ToastCommands, AppUiCommands).pipe(Layer.provideMerge(Layer.mergeAll(Toasts.layer, AppUi.layer)))

export const App = AppNoDeps.pipe(Component.provide(UiLive))
