import { Html } from "effect/ui/html"
import { ChevronDown, ChevronRight } from "#components/icons"
import { type Overlay, Popover } from "#components/overlays"
import { HeroMoney, Icon, Kpi, Money, NotYet, OverspentMark, touchHitArea } from "#components/ui"
import type { AccountItem, Forecast } from "#data/types"
import { addDays, formatDayShort, monthOf } from "#domain/dates"
import { formatMoney } from "#domain/money"
import { count } from "#domain/text"
import { AppRoute } from "#routes"
import { DAYS_AHEAD } from "./filter.ts"

/** The account's forecast, on the month of its coming overdraft if it has one: that is where its cause is listed. */
const forecastHref = (accountId: string, f: Forecast) => {
  const month = f.overdraft ? monthOf(f.overdraft) : f.month
  return AppRoute.Forecast.href({ search: { account: accountId, ...(month === f.month ? {} : { month }) } })
}

/** The balances of an account above its operations; `forecast` is undefined while it loads. */
export const accountSummary = <M>(h: Html.H<M>, account: AccountItem, forecast: Forecast | undefined) => {
  const f = forecast?.accountId === account.id ? forecast : undefined
  const overdraft = f?.overdraft
  const uncleared = account.balanceToday - account.clearedBalance
  return h.div.class("contents").children(
    h.div.class("flex flex-wrap gap-x-12 gap-y-4 px-5 pb-4 pt-5").children(
      Kpi(h, {
        id: "today",
        label: "Aujourd'hui",
        value: formatMoney(account.balanceToday),
        size: "lg",
        ...(account.balanceToday < 0 ? { valueClass: "text-negative" } : {}),
      }),
      Kpi(h, {
        id: "cleared",
        label: "Pointé",
        value: formatMoney(account.clearedBalance),
        size: "lg",
        ...(account.clearedBalance < 0 ? { valueClass: "text-negative" } : {}),
        hint: uncleared === 0 ? "Tout est pointé" : `${formatMoney(uncleared, { sign: "always" })} non pointés`,
      }),
      Kpi(h, {
        id: "projected",
        label: f ? `Prévu au ${formatDayShort(f.days.at(-1)?.date ?? f.today)}` : "Fin de mois",
        value: f ? formatMoney(f.projectedEndBalance) : "…",
        size: "lg",
        valueClass: f && f.projectedEndBalance < 0 ? "text-negative" : "text-accent-fg",
        hint: account.offBudget
          ? "Échéances comprises"
          : h.a
              .attr("href", f ? forecastHref(account.id, f) : AppRoute.Forecast.href({ search: { account: account.id } }))
              .class(overdraft ? "text-negative" : "hover:text-fg")
              .children(`${overdraft ? `À découvert dès le ${formatDayShort(overdraft)}` : "Échéances comprises"} · détail`),
      }),
    ),
  )
}

/** The balances of the phone header, which stays on screen while the operations scroll. */
export const mobileAccountSummary = <M>(h: Html.H<M>, account: AccountItem, forecast: Forecast | undefined) => {
  const f = forecast?.accountId === account.id ? forecast : undefined
  const overdraft = f?.overdraft
  return h.div.class("flex flex-wrap items-end justify-between gap-x-3 gap-y-1 pb-1.5").children(
    h.span.class("flex min-w-0 flex-col gap-0.5").children(
      h.span.class("text-[12px]").children("Aujourd'hui"),
      HeroMoney(h, account.balanceToday, "text-[clamp(28px,9vw,36px)]"),
    ),
    h.span.class("ml-auto flex shrink-0 flex-col items-end text-[12px] leading-[1.6]").children(
      h.span.class("whitespace-nowrap").children("Pointé ", Money(h, account.clearedBalance)),
      f
        ? h.a
            .attr("href", forecastHref(account.id, f))
            .class("flex flex-col items-end whitespace-nowrap", touchHitArea)
            .children(
              h.span.class(!overdraft && "underline decoration-line underline-offset-4").children("Fin de mois ", Money(h, f.projectedEndBalance)),
              overdraft
                ? h.span
                    .class("inline-flex items-center gap-1.5 rounded-[6px] bg-red px-2 font-semibold")
                    .children(OverspentMark(h), `À découvert dès le ${formatDayShort(overdraft)}`)
                : null,
            )
        : null,
    ),
  )
}

/** Under a phone's search field: the schedules of the month that are too far ahead to show among the operations. */
export const furtherSchedules = <M>(h: Html.H<M>, account: AccountItem, forecast: Forecast | undefined) => {
  if (forecast?.accountId !== account.id) return null
  const shown = addDays(forecast.today, DAYS_AHEAD)
  const further = forecast.upcoming.filter((u) => u.source === "schedule" && u.date > shown)
  if (further.length === 0) return null
  const end = forecast.days.at(-1)?.date ?? forecast.today
  return h.a
    .attr("href", AppRoute.Forecast.href({ search: { account: account.id } }))
    .class("flex min-h-[44px] items-center gap-3 border-b border-line-subtle px-5 text-[13px] text-muted active:bg-hover")
    .children(
      NotYet(h),
      h.span.class("min-w-0 flex-1 truncate").children(`+${count(further.length, "échéance")} d'ici le ${formatDayShort(end)}`),
      Money(h, further.reduce((sum, u) => sum + u.amount, 0), { sign: "always", class: "text-[14px]" }),
      Icon(h, ChevronRight, { size: 14, class: "-mr-1 text-faint" }),
    )
}

/** The name of the account in the phone header, which opens the others. */
export const accountSwitcher = <M>(
  h: Html.H<M>,
  options: {
    readonly current: string
    readonly accounts: ReadonlyArray<AccountItem>
    readonly overlay: Overlay
    readonly onOverlay: (overlay: Overlay) => M
  },
) => {
  const open = options.accounts.filter((a) => !a.closed)
  const name = options.current === "all" ? "Toutes les opérations" : (options.accounts.find((a) => a.id === options.current)?.name ?? "Compte")
  const item = (label: string, href: string, active: boolean, balance?: number) =>
    h.a
      .key(href)
      .attrs({ href, ...(active ? { "aria-current": "page" } : {}) })
      .class("flex min-h-[44px] items-center gap-2 rounded-[7px] px-3 active:bg-hover", active && "font-semibold")
      .children(
        h.span.class("line-clamp-2 break-words").children(label),
        active ? h.span.attr("aria-hidden", "true").class("dash h-[6px] w-[15px] shrink-0") : null,
        balance === undefined ? null : Money(h, balance, { class: "ml-auto shrink-0 pl-3 text-[13px]" }),
      )
  const section = (title: string, list: ReadonlyArray<AccountItem>) =>
    list.length === 0
      ? null
      : h.div.key(title).class("flex flex-col").children(
          h.span.class("px-3 pb-1 pt-2 text-[12px] text-muted").children(title),
          list.map((a) => item(a.name, AppRoute.Register.href({ params: { accountId: a.id } }), a.id === options.current, a.balanceToday)),
        )
  return Popover(h, {
    id: "accounts",
    overlay: options.overlay,
    onOverlay: options.onOverlay,
    align: "start",
    class: "max-h-[70dvh] w-[calc(100vw-40px)] max-w-[360px] overflow-y-auto p-1.5 text-[15px]",
    trigger: h.button
      .attrs({ type: "button", "aria-label": `Changer de compte : ${name}` })
      .class("-ml-1 flex min-h-[44px] min-w-0 max-w-[calc(100%+4px)] items-center gap-1.5 rounded-[7px] px-1")
      .children(h.span.class("truncate").children(name), Icon(h, ChevronDown, { size: 18, class: "shrink-0" })),
    children: h.nav.attr("aria-label", "Comptes").class("flex flex-col").children(
      section("Comptes", open.filter((a) => !a.offBudget)),
      section("Hors budget", open.filter((a) => a.offBudget)),
      h.span.class("my-1.5 h-px bg-line"),
      item("Toutes les opérations", AppRoute.Register.href({ params: { accountId: "all" } }), options.current === "all"),
      item("Gérer les comptes", AppRoute.Accounts.href(), false),
    ),
  })
}
