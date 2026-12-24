import { Schema } from "effect"
import { Command, Component, UiSchema } from "effect/ui"
import type { View } from "effect/ui"
import { Html } from "effect/ui/html"
import { act, SetAccountClosed } from "#data/commands"
import { defaultForecastAccount } from "#data/forecast"
import { GetAccounts, GetWealthAssets } from "#data/queries"
import type { AccountItem } from "#data/types"
import { formatMoney } from "#domain/money"
import { assetTypeTotals, TYPE_PLURAL_LABELS } from "#domain/wealth"
import { dto } from "#domain/rpc"
import { AppNavigation } from "#navigation"
import { AppRoute } from "#routes"
import { AccountDialogKind, AccountDialogs, AccountDialogState, accountActions } from "./account-dialogs.ts"
import { AppContext } from "./app-context.ts"
import { OpenEntry, OpenPalette } from "./app-ui.ts"
import { AwayOnScrollDown } from "./dom.ts"
import { CalendarClock, ChartColumn, ChevronLeft, Gem, Home, Landmark, LayoutDashboard, MoreHorizontal, Plus, Settings, TrendingUp, Wallet } from "./icons.ts"
import type { IconNode } from "./icons.ts"
import { Logo, LogoMark } from "./Logo.ts"
import { ContextMenu, Overlay, type RowTrigger } from "./overlays.ts"
import { dataOf } from "./pickers.ts"
import { toast } from "./toast.ts"
import { cx, Icon, Kbd, touchHitArea } from "./ui.ts"

type H<M> = Html.H<M>
type Content<M, R = never> = View.Input<M, R>

type NavItem = { readonly href: string; readonly label: string; readonly icon: IconNode; readonly active: (route: AppRoute) => boolean }

const is =
  (...tags: ReadonlyArray<AppRoute["_tag"]>) =>
  (route: AppRoute) =>
    tags.includes(route._tag)

const NAV: ReadonlyArray<NavItem> = [
  { href: AppRoute.Budget.href(), label: "Budget", icon: Wallet, active: is("Budget") },
  { href: AppRoute.Forecast.href(), label: "Prévision", icon: TrendingUp, active: is("Forecast") },
  { href: AppRoute.Insights.href(), label: "Insights", icon: ChartColumn, active: is("Insights") },
  { href: AppRoute.Dashboard.href(), label: "Tableau de bord", icon: LayoutDashboard, active: is("Dashboard") },
  { href: AppRoute.Wealth.href(), label: "Patrimoine", icon: Gem, active: is("Wealth") },
  { href: AppRoute.Schedules.href(), label: "Échéances", icon: CalendarClock, active: is("Schedules") },
]

/** Only in the narrow sidebar, which hides the account sections that lead there otherwise. */
const ACCOUNTS: NavItem = { href: AppRoute.Accounts.href(), label: "Comptes", icon: Landmark, active: is("Accounts", "Register") }

const SETTINGS: NavItem = {
  href: AppRoute.Settings.href(),
  label: "Réglages",
  icon: Settings,
  active: is("Settings", "SettingsCategories", "SettingsRules", "SettingsPayees", "SettingsData"),
}

/** The icon's amber dash, next to the page the user is on. */
const hereDash = <M>(h: H<M>, className: string) => h.span.attr("aria-hidden", "true").class("dash", className)

const sidebarLink = <M>(h: H<M>, item: NavItem, active: boolean) =>
  h.a
    .key(item.href)
    .attrs({ href: item.href, title: item.label, ...(active ? { "aria-current": "page" } : {}) })
    .class(
      "relative flex items-center gap-2 rounded-[7px] px-2 py-1.5 transition-colors duration-[120ms] max-[1100px]:justify-center",
      active ? "font-semibold text-fg max-[1100px]:bg-active" : "text-fg-2 hover:bg-hover hover:text-fg",
    )
    .children(
      Icon(h, item.icon, { size: 16, class: cx("hidden max-[1100px]:block", active ? "text-fg" : "text-muted") }),
      h.span.class("max-[1100px]:sr-only").children(item.label),
      active ? hereDash(h, "absolute -left-2.5 h-[5px] w-3 max-[1100px]:hidden") : null,
    )

const sectionHeader = <M>(h: H<M>, title: string, href: string, add?: { readonly href: string; readonly label: string }) =>
  h.div.class("flex items-center justify-between px-2 py-1").children(
    h.a.attr("href", href).class("text-[11px] font-medium text-faint hover:text-fg-3").children(title),
    add
      ? h.a
          .attrs({ href: add.href, "aria-label": add.label })
          .class("text-faint hover:text-fg")
          .children(Icon(h, Plus, { size: 13 }))
      : null,
  )

const amount = <M>(h: H<M>, value: number, decimals?: 0) =>
  h.span
    .class("num shrink-0 text-[12px]", value < 0 ? "text-negative" : "text-muted")
    .children(formatMoney(value, decimals === undefined ? undefined : { decimals }))

const SidebarMessage = UiSchema.TaggedEnum({
  ClickedPalette: {},
  ChangedOverlay: { overlay: Overlay },
  OpenedAccountDialog: { kind: AccountDialogKind, account: dto<AccountItem>() },
  ClosedAccountDialog: {},
  SetAccountClosed: { id: Schema.String, closed: Schema.Boolean },
  Toasted: { message: Schema.String },
  RemovedAccount: { id: Schema.String },
})

export const Sidebar = Html.component({
  name: "Sidebar",
  props: Schema.Struct({ route: AppRoute }),
  model: Schema.Struct({ overlay: Overlay, dialog: AccountDialogState }),
  message: SidebarMessage,
  reads: { app: AppContext },
  queries: {
    accounts: { query: GetAccounts, args: () => ({}) },
    wealth: { query: GetWealthAssets, args: () => ({}) },
  },
}).make({
  init: () => ({ overlay: null, dialog: null }),
  update: {
    ClickedPalette: ($) => $.run(OpenPalette.make({}).pipe(Command.asNoop)),
    ChangedOverlay: ($, { overlay }) => $.evolve({ overlay }),
    OpenedAccountDialog: ($, { kind, account }) => $.evolve({ dialog: { kind, id: account.id, account }, overlay: null }),
    ClosedAccountDialog: ($) => $.evolve({ dialog: null }),
    SetAccountClosed: ($, { id, closed }) =>
      $.run(SetAccountClosed.make({ id, closed }).pipe(act(() => SidebarMessage.Toasted({ message: "Compte mis à jour" })))),
    Toasted: ($, { message }) => $.run(toast(message)),
    RemovedAccount: ($, { id }) => {
      const route = $.props.route
      const next = $.evolve({ dialog: null })
      return route._tag === "Register" && route.params.accountId === id ? next.run(AppNavigation.Accounts.push().pipe(Command.asNoop)) : next
    },
  },
  view: (h, model) => {
    const route = h.props.route
    const accounts = dataOf(h.queries.accounts) ?? []
    const open = accounts.filter((a) => !a.closed)
    const budgeted = open.filter((a) => !a.offBudget)
    const tracked = open.filter((a) => a.offBudget)
    const byId = new Map(accounts.map((a) => [a.id, a]))
    const types = assetTypeTotals(dataOf(h.queries.wealth)?.items ?? [], { includeAccounts: false })
    const activeAccount = route._tag === "Register" ? route.params.accountId : null
    const accountLink = (trigger: RowTrigger, a: AccountItem) =>
      trigger(
        h.div
          .key(a.id)
          .attr("tabindex", "-1")
          .class("group/row rounded-[6px] outline-none")
          .children(
            h.a
              .attrs({ href: AppRoute.Register.href({ params: { accountId: a.id } }), ...(activeAccount === a.id ? { "aria-current": "page" } : {}) })
              .class(
                "relative flex items-center justify-between gap-2 rounded-[6px] px-2 py-1.5 transition-colors duration-[120ms]",
                activeAccount === a.id ? "font-semibold text-fg" : "text-fg-2 hover:bg-hover group-data-[popup-open]/row:bg-hover",
              )
              .children(
                h.span.class("truncate").attr("title", a.name).children(a.name),
                activeAccount === a.id ? hereDash(h, "absolute -left-2.5 h-[5px] w-3") : null,
                amount(h, a.balance),
              ),
          ),
        a.id,
      )
    const section = (title: string, list: ReadonlyArray<AccountItem>, trigger: RowTrigger, canAdd: boolean) =>
      h.div
        .key(title)
        .class("flex flex-col gap-px max-[1100px]:hidden")
        .children(
          sectionHeader(
            h,
            title,
            AppRoute.Accounts.href(),
            canAdd ? { href: AppRoute.Accounts.href({ search: { new: true } }), label: "Ajouter un compte" } : undefined,
          ),
          list.map((a) => accountLink(trigger, a)),
        )
    return h.aside
      .class("sticky top-0 flex h-dvh flex-col gap-[18px] overflow-y-auto bg-sidebar px-3 py-4 max-[1100px]:items-center max-[1100px]:px-2")
      .children(
        h.div
          .class("flex items-center gap-2 px-1.5 max-[1100px]:px-0")
          .children(
            h.a.attrs({ href: AppRoute.Budget.href(), "aria-label": "runway" }).class("max-[1100px]:hidden").children(Logo(h)),
            h.a.attrs({ href: AppRoute.Budget.href(), "aria-label": "runway" }).class("hidden max-[1100px]:block").children(LogoMark(h, 32)),
            h.button
              .attrs({ type: "button", "aria-label": "Ouvrir la palette de commandes" })
              .class("ml-auto max-[1100px]:hidden")
              .on("click", SidebarMessage.ClickedPalette())
              .children(Kbd(h).children("⌘K")),
          ),
        h.nav
          .attr("aria-label", "Navigation principale")
          .class("flex flex-col gap-px")
          .children(
            NAV.map((item) => sidebarLink(h, item, item.active(route))),
            h.div
              .key("accounts")
              .class("hidden max-[1100px]:block")
              .children(sidebarLink(h, ACCOUNTS, ACCOUNTS.active(route))),
          ),
        ContextMenu(h, {
          id: "accounts",
          overlay: model.overlay,
          onOverlay: (overlay) => SidebarMessage.ChangedOverlay({ overlay }),
          itemsFor: (id) => {
            const account = byId.get(id)
            return account
              ? accountActions<typeof SidebarMessage.Type>(account, {
                  open: (kind, account) => SidebarMessage.OpenedAccountDialog({ kind, account }),
                  setClosed: (id, closed) => SidebarMessage.SetAccountClosed({ id, closed }),
                })
              : []
          },
          rows: (trigger) =>
            h.div
              .class("contents")
              .children(section("Comptes", budgeted, trigger, true), tracked.length > 0 ? section("Hors budget", tracked, trigger, false) : null),
        }),
        types.length > 0
          ? h.div.class("flex flex-col gap-px max-[1100px]:hidden").children(
              sectionHeader(h, "Biens", AppRoute.Wealth.href(), { href: AppRoute.Wealth.href({ search: { new: true } }), label: "Ajouter un bien" }),
              types.map((t) => {
                const active = route._tag === "Wealth" && route.search.type === t.type
                return h.a
                  .key(t.type)
                  .attrs({ href: AppRoute.Wealth.href({ search: { type: t.type } }), ...(active ? { "aria-current": "page" } : {}) })
                  .class(
                    "flex items-center justify-between gap-2 rounded-[6px] px-2 py-1.5 transition-colors duration-[120ms]",
                    active ? "font-semibold text-fg" : "text-fg-2 hover:bg-hover",
                  )
                  .children(h.span.class("truncate").children(TYPE_PLURAL_LABELS[t.type]), amount(h, t.total, 0))
              }),
            )
          : null,
        h.div.class("mt-auto flex flex-col gap-px").children(sidebarLink(h, SETTINGS, SETTINGS.active(route))),
        AccountDialogs(h, {
          state: model.dialog,
          accounts,
          today: h.reads.app.today,
          onClose: SidebarMessage.ClosedAccountDialog(),
          onRemoved: (id) => SidebarMessage.RemovedAccount({ id }),
        }),
      )
  },
})

// --- Phone navigation ----------------------------------------------------------------

type Tab = { readonly name: string; readonly label: string; readonly icon: IconNode; readonly active: (route: AppRoute) => boolean }

/** `href` is left out of the account tab: it opens an account that only the loaded data names. */
const TABS: ReadonlyArray<Tab & { readonly href?: string }> = [
  { name: "home", href: AppRoute.Forecast.href(), label: "Accueil", icon: Home, active: is("Forecast") },
  { name: "budget", href: AppRoute.Budget.href(), label: "Budget", icon: Wallet, active: is("Budget") },
  { name: "account", label: "Compte", icon: Landmark, active: is("Register") },
  { name: "schedules", href: AppRoute.Schedules.href(), label: "Échéances", icon: CalendarClock, active: is("Schedules") },
  {
    name: "more",
    href: AppRoute.More.href(),
    label: "Plus",
    icon: MoreHorizontal,
    active: is("More", "Accounts", "Insights", "Dashboard", "Wealth", "Settings", "SettingsCategories", "SettingsRules", "SettingsPayees", "SettingsData"),
  },
]

/** The tab a page belongs to on a phone. */
export const tabOf = (route: AppRoute): Tab | undefined => TABS.find((tab) => tab.active(route))

/** The phone's tabs. The account tab opens the operations of the account the forecast opens on. */
export const TabBar = Html.component({
  name: "TabBar",
  props: Schema.Struct({ route: AppRoute }),
  model: Schema.Null,
  message: Schema.Never,
  queries: { accounts: { query: GetAccounts, args: () => ({}) } },
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const current = tabOf(h.props.route)
    const account = defaultForecastAccount(dataOf(h.queries.accounts) ?? [])
    const accountHref = account === "all" ? AppRoute.Accounts.href() : AppRoute.Register.href({ params: { accountId: account } })
    return h.nav
      .attr("aria-label", "Navigation")
      .class("tab-bar safe-bottom fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-line bg-sidebar pt-2 md:hidden")
      .children(
        TABS.map((tab) =>
          h.a
            .key(tab.name)
            .attrs({ href: tab.href ?? accountHref, ...(tab === current ? { "aria-current": "page" } : {}) })
            .class("relative flex h-[56px] flex-col items-center gap-1 text-[11.5px]", tab === current ? "font-semibold text-fg" : "text-muted")
            .children(tab === current ? hereDash(h, "absolute -top-3 h-[7px] w-[26px]") : null, Icon(h, tab.icon, { size: 22 }), tab.label),
        ),
      )
  },
})

/** The floating button that adds what the page is about; also on a touch screen wide enough for the desktop layout. */
export const Fab = <M>(
  h: H<M>,
  options: { readonly label: string; readonly onClick: M; /** The header has the same button on a wide screen. */ readonly inHeader?: boolean },
) =>
  h.button
    .attrs({ type: "button", "aria-label": options.label })
    .onMount(AwayOnScrollDown({}))
    .class(
      "fab fixed bottom-[calc(82px+env(safe-area-inset-bottom))] right-[18px] z-40 flex h-[54px] w-[54px] -rotate-6 items-center justify-center rounded-[15px] bg-fg text-bg active:scale-95 md:bottom-5",
      options.inHeader ? "md:hidden" : "md:not-pointer-coarse:hidden",
    )
    .on("click", options.onClick)
    .children(Icon(h, Plus, { size: 26 }))

const TITLE = "display text-[23px] leading-tight"

/** Desktop top bar: the page and its crumb on the left, status and actions on the right. */
export const PageHeader = <M, R = never>(
  h: H<M>,
  options: {
    readonly title: Content<M, R>
    readonly crumb?: Content<M, R>
    readonly crumbTitle?: string
    readonly right?: Content<M, R>
    /** A phone's second row, under the title. */
    readonly below?: Content<M, R>
    /** On a phone, a page reached from the "Plus" tab leads back to it. */
    readonly fromMore?: boolean
    readonly class?: string
  },
) =>
  h.header
    .class(
      "page-header sticky top-0 z-30 flex h-[60px] shrink-0 items-center gap-3.5 border-b border-line-subtle bg-bg px-5 max-md:h-auto max-md:min-h-[60px] max-md:flex-wrap max-md:gap-y-0 max-md:border-none max-md:py-2",
      options.class,
    )
    .children(
      options.fromMore
        ? h.a
            .attrs({ href: AppRoute.More.href(), "aria-label": "Retour à Plus" })
            .class("-ml-1.5 -mr-1.5 flex md:hidden", touchHitArea)
            .children(Icon(h, ChevronLeft, { size: 22 }))
        : null,
      // From no width of its own, a long title is cut short instead of pushing the actions to a second row.
      h.h1.class("flex min-w-0 items-center gap-2.5 max-md:grow max-md:basis-0").children(
        options.crumb !== undefined && options.crumb !== null
          ? [
              h.span.class(typeof options.crumb === "string" ? "text-muted" : TITLE, "max-md:sr-only").children(options.title),
              typeof options.crumb === "string" ? h.span.attr("aria-hidden", "true").class("text-faint max-md:hidden").children("/") : null,
              // Only text is truncated: the hidden overflow would also cut the touch area of a button.
              h.span
                .class("min-w-0", typeof options.crumb === "string" ? cx(TITLE, "truncate") : "flex items-center font-medium max-md:grow")
                .attrs(options.crumbTitle ? { title: options.crumbTitle } : {})
                .children(options.crumb),
            ]
          : h.span.class(TITLE, "min-w-0", typeof options.title === "string" && "truncate").children(options.title),
      ),
      options.right ? h.div.class("ml-auto flex items-center gap-2").children(options.right) : null,
      options.below ? h.div.class("w-full").children(options.below) : null,
    )

/** Opens the new operation dialog from anywhere, with what the page already knows. */
export const openEntry = (defaults: { readonly accountId?: string; readonly categoryId?: string } = {}) => OpenEntry.make(defaults).pipe(Command.asNoop)

export { Component }
