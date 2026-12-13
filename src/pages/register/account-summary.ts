import { Html } from "effect/ui/html"
import { cx, Kpi, Money } from "#components/ui"
import type { AccountItem, Out } from "#data/types"
import { formatDayShort } from "#domain/dates"
import { formatMoney } from "#domain/money"
import { AppRoute } from "#routes"

type Forecast = Out<"GetForecast">

/** The balances of an account above its operations; `forecast` is undefined while it loads. */
export const accountSummary = <M>(h: Html.H<M>, account: AccountItem, forecast: Forecast | undefined) => {
  const f = forecast?.accountId === account.id ? forecast : undefined
  const uncleared = account.balanceToday - account.clearedBalance
  return h.div.class("border-b border-line").children(
    h.div.class("grid grid-cols-3 gap-4 px-5 py-4").children(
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
              .attr("href", AppRoute.Forecast.href({ search: { account: account.id } }))
              .class("hover:text-fg")
              .children("Échéances comprises · détail"),
      }),
    ),
  )
}

/** The balances of the mobile header, which stays on screen while the operations scroll. */
export const mobileAccountSummary = <M>(h: Html.H<M>, account: AccountItem, forecast: Forecast | undefined) => {
  const f = forecast?.accountId === account.id ? forecast : undefined
  return h.div.class("flex min-w-0 flex-1 flex-col").children(
    h.span.class("flex items-baseline gap-2").children(
      Money(h, account.balanceToday, { class: cx("text-[20px] font-medium tracking-[-0.02em]", account.balanceToday < 0 && "text-negative") }),
      h.span.class("truncate text-[12px] text-muted").children("Pointé ", Money(h, account.clearedBalance)),
    ),
    h.span
      .class("truncate text-[12px] text-faint")
      .children(`Aujourd'hui${f ? ` · ${formatMoney(f.projectedEndBalance)} prévus en fin de mois` : ""}`),
  )
}
