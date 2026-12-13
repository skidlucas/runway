import { Schema } from "effect"
import { Command, Component, UiSchema } from "effect/ui"
import type { View } from "effect/ui"
import { Html } from "effect/ui/html"
import { act, SetAccountClosed } from "#data/commands"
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
import { CalendarClock, ChartColumn, Gem, Home, Landmark, LayoutDashboard, MoreHorizontal, Plus, Settings, TrendingUp, Wallet } from "./icons.ts"
import type { IconNode } from "./icons.ts"
import { Logo } from "./Logo.ts"
import { ContextMenu, Overlay, type RowTrigger } from "./overlays.ts"
import { dataOf } from "./pickers.ts"
import { toast } from "./toast.ts"
import { cx, Icon, Kbd } from "./ui.ts"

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

const sidebarLink = <M>(h: H<M>, item: NavItem, active: boolean) =>
  h.a
    .key(item.href)
    .attrs({ href: item.href, title: item.label, ...(active ? { "aria-current": "page" } : {}) })
    .class(
      "flex items-center gap-2 rounded-[6px] px-2 py-1.5 transition-colors duration-[120ms] max-[1100px]:justify-center",
      active ? "bg-active font-medium text-fg" : "text-fg-3 hover:bg-hover hover:text-fg",
    )
    .children(
      Icon(h, item.icon, { size: 16, class: cx("hidden max-[1100px]:block", active ? "text-fg" : "text-muted") }),
      h.span.class("max-[1100px]:sr-only").children(item.label),
    )

const sectionHeader = <M>(h: H<M>, title: string, href: string, add?: { readonly href: string; readonly label: string }) =>
  h.div.class("flex items-center justify-between px-2 py-1").children(
    h.a.attr("href", href).class("text-[11px] font-medium text-faint hover:text-fg-3").children(title),
    add ? h.a.attrs({ href: add.href, "aria-label": add.label }).class("text-faint hover:text-fg").children(Icon(h, Plus, { size: 13 })) : null,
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
                "flex items-center justify-between gap-2 rounded-[6px] px-2 py-1.5 transition-colors duration-[120ms]",
                activeAccount === a.id ? "bg-active text-fg" : "text-fg-2 hover:bg-hover group-data-[popup-open]/row:bg-hover",
              )
              .children(h.span.class("truncate").attr("title", a.name).children(a.name), amount(h, a.balance)),
          ),
        a.id,
      )
    const section = (title: string, list: ReadonlyArray<AccountItem>, trigger: RowTrigger, canAdd: boolean) =>
      h.div.key(title).class("flex flex-col gap-px max-[1100px]:hidden").children(
        sectionHeader(h, title, AppRoute.Accounts.href(), canAdd ? { href: AppRoute.Accounts.href({ search: { new: true } }), label: "Ajouter un compte" } : undefined),
        list.map((a) => accountLink(trigger, a)),
      )
    return h.aside
      .class(
        "sticky top-0 flex h-dvh flex-col gap-[18px] overflow-y-auto border-r border-line bg-sidebar px-2.5 py-3.5 max-[1100px]:items-center max-[1100px]:px-2",
      )
      .children(
        h.div.class("flex items-center gap-2 px-2 py-1 max-[1100px]:px-0").children(
          h.a.attrs({ href: AppRoute.Budget.href(), "aria-label": "runway" }).class("max-[1100px]:hidden").children(Logo(h)),
          h.a
            .attrs({ href: AppRoute.Budget.href(), "aria-label": "runway" })
            .class("hidden text-[16px] font-semibold max-[1100px]:block")
            .children("r", h.span.class("ml-px inline-block h-[3px] w-[5px] rounded-[1px] bg-[var(--logo-dash)]")),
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
            h.div.key("accounts").class("hidden max-[1100px]:block").children(sidebarLink(h, ACCOUNTS, ACCOUNTS.active(route))),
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
                    active ? "bg-active text-fg" : "text-fg-2 hover:bg-hover",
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

const TABS: ReadonlyArray<NavItem> = [
  { href: AppRoute.Forecast.href(), label: "Accueil", icon: Home, active: is("Forecast") },
  { href: AppRoute.Budget.href(), label: "Budget", icon: Wallet, active: is("Budget") },
  { href: AppRoute.Accounts.href(), label: "Comptes", icon: Landmark, active: is("Accounts", "Register") },
  { href: AppRoute.Insights.href(), label: "Insights", icon: ChartColumn, active: is("Insights") },
  {
    href: AppRoute.More.href(),
    label: "Plus",
    icon: MoreHorizontal,
    active: is("More", "Dashboard", "Wealth", "Schedules", "Settings", "SettingsCategories", "SettingsRules", "SettingsPayees", "SettingsData"),
  },
]

/** The tab a page belongs to on a phone. */
export const tabOf = (route: AppRoute) => TABS.find((tab) => tab.active(route))

export const TabBar = <M>(h: H<M>, route: AppRoute) => {
  const current = tabOf(route)
  return h.nav
    .attr("aria-label", "Navigation")
    .class("tab-bar safe-bottom fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-line bg-bg/95 pt-2 backdrop-blur md:hidden")
    .children(
      TABS.map((tab) =>
        h.a
          .key(tab.href)
          .attrs({ href: tab.href, ...(tab === current ? { "aria-current": "page" } : {}) })
          .class("flex h-[52px] flex-col items-center gap-1 text-[11px]", tab === current ? "font-semibold text-fg" : "text-faint")
          .children(Icon(h, tab.icon, { size: 20 }), tab.label),
      ),
    )
}

export const Fab = <M>(h: H<M>, onClick: M) =>
  h.button
    .attrs({ type: "button", "aria-label": "Nouvelle opération" })
    .class(
      "fab fixed bottom-[calc(84px+env(safe-area-inset-bottom))] right-5 z-40 flex h-12 w-12 items-center justify-center rounded-full bg-accent-solid text-white shadow-[0_10px_30px_rgba(0,0,0,0.35)] md:hidden",
    )
    .on("click", onClick)
    .children(Icon(h, Plus, { size: 22 }))

/** Desktop top bar: the page and its crumb on the left, status and actions on the right. */
export const PageHeader = <M, R = never>(
  h: H<M>,
  options: { readonly title: Content<M, R>; readonly crumb?: Content<M, R>; readonly crumbTitle?: string; readonly right?: Content<M, R>; readonly class?: string },
) =>
  h.header
    .class(
      "sticky top-0 z-30 flex h-12 shrink-0 items-center gap-3.5 border-b border-line bg-bg/95 px-5 backdrop-blur max-md:h-auto max-md:flex-wrap max-md:border-none max-md:px-5 max-md:pb-1 max-md:pt-4",
      options.class,
    )
    .children(
      h.h1.class("flex min-w-0 items-center gap-2.5 max-md:text-[22px] max-md:font-semibold max-md:tracking-[-0.02em]").children(
        options.crumb !== undefined && options.crumb !== null
          ? [
              h.span.class("text-muted max-md:sr-only").children(options.title),
              h.span.attr("aria-hidden", "true").class("text-ghost max-md:hidden").children("/"),
              // Only text is truncated: the hidden overflow would also cut the touch area of a button.
              h.span
                .class("min-w-0 font-medium", typeof options.crumb === "string" ? "truncate" : "flex items-center")
                .attrs(options.crumbTitle ? { title: options.crumbTitle } : {})
                .children(options.crumb),
            ]
          : h.span.class("font-medium").children(options.title),
      ),
      options.right ? h.div.class("ml-auto flex items-center gap-2 max-md:ml-0 max-md:w-full").children(options.right) : null,
    )

/** Opens the new operation dialog from anywhere, with what the page already knows. */
export const openEntry = (defaults: { readonly accountId?: string; readonly categoryId?: string } = {}) =>
  OpenEntry.make(defaults).pipe(Command.asNoop)

export { Component }
