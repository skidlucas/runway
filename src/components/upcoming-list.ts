import type { Html } from "effect/ui/html"
import { addDays, formatDayShort } from "#domain/dates"
import { formatMoney } from "#domain/money"
import { count } from "#domain/text"
import type { Upcoming } from "#data/types"
import { Chip, Money } from "./ui.ts"

const dayLabel = (date: string, today: string, overdue: boolean) =>
  overdue ? "en retard" : date <= today ? "aujourd'hui" : date === addDays(today, 1) ? "demain" : formatDayShort(date)

/** Money expected in the coming days, schedules and transactions already entered with a later date. */
export const UpcomingList = <M>(
  h: Html.H<M>,
  options: { readonly items: Upcoming["items"] | undefined; readonly today: string | undefined; readonly limit: number },
) => {
  const { items, today, limit } = options
  if (!items || !today) return h.span.class("skeleton mt-2 h-3 w-1/2")
  if (items.length === 0) return h.span.class("text-muted").children("Rien de prévu.")
  return h.ul.class("@container flex flex-col").children(
    items.slice(0, limit).map((u, i) =>
      h.li
        .key(`${u.scheduleId ?? "tx"}-${u.date}-${i}`)
        .class("grid h-7 grid-cols-[72px_minmax(0,1fr)_auto_auto] items-center gap-2")
        .children(
          h.span.class("num text-[12px]", u.overdue ? "text-warning" : "text-muted").children(dayLabel(u.date, today, u.overdue)),
          h.span.class("truncate").attr("title", u.name).children(u.name),
          u.source === "schedule" ? Chip(h, "neutral", "@max-[360px]:hidden").children("Échéance") : h.span,
          Money(h, u.amount, { sign: "always", colored: true, class: "min-w-[72px] text-right text-[12px]" }),
        ),
    ),
    items.length > limit
      ? h.li
          .key("more")
          .class("text-[12px] text-faint")
          .children(
            `et ${count(items.length - limit, "autre")} · ${formatMoney(
              items.slice(limit).reduce((sum, u) => sum + u.amount, 0),
              { sign: "always" },
            )}`,
          )
      : null,
  )
}
