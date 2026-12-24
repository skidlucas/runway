import type { Html } from "effect/ui/html"
import { AlertTriangle, CalendarClock } from "#components/icons"
import { cx, Icon } from "#components/ui"
import { formatDayLong, formatDayShort, formatMonthLong, monthOf } from "#domain/dates"
import { formatMoney } from "#domain/money"
import { type PlannedCategory, type PlannedStatus, plannedStatus } from "#domain/planned"
import type { BudgetCategoryRow } from "#server/services/budget"

type H<M> = Html.H<M>

export const statusOf = (category: BudgetCategoryRow): PlannedStatus => (category.planned ? plannedStatus(category.planned, category.budgeted) : "covered")

export const StatusIcon = <M>(h: H<M>, status: PlannedStatus, size: number) =>
  status === "short"
    ? h.span
        .attrs({ role: "img", "aria-label": "Échéances du mois non couvertes" })
        .class("inline-flex shrink-0 text-warning")
        .children(Icon(h, AlertTriangle, { size }))
    : status === "upcoming"
      ? h.span
          .attrs({ role: "img", "aria-label": "Échéances à venir à anticiper" })
          .class("inline-flex shrink-0 text-muted")
          .children(Icon(h, CalendarClock, { size }))
      : null

export const PlannedStatusNote = <M>(h: H<M>, category: BudgetCategoryRow) => {
  const planned = category.planned
  const status = statusOf(category)
  if (!planned || status === "covered") return null
  return h.p
    .class("mt-3 text-[12px]", status === "short" ? "text-warning" : "text-muted")
    .children(
      status === "short"
        ? `Il manque ${formatMoney(planned.thisMonth - planned.saved - planned.expected - category.budgeted)} pour les échéances de ce mois.`
        : `Ce mois-ci est couvert. ${formatMoney(planned.target - category.budgeted)} de plus à mettre de côté pour les échéances à venir.`,
    )
}

const total = <M>(h: H<M>, label: string, value: number, strong = false) =>
  h.span
    .key(label)
    .class(cx("flex justify-between gap-3", strong ? "font-medium text-fg" : "text-muted"))
    .children(h.span(label), h.span.class("num").children(formatMoney(value)))

export const PlannedDetail = <M>(h: H<M>, planned: PlannedCategory) => {
  const spaced = planned.lines.some((l) => l.kind === "setAside")
  return h.div.class("flex flex-col gap-2 text-[12px]").children(
    planned.lines.map((l) =>
      h.div
        .key(l.scheduleId)
        .class("flex flex-col")
        .children(
          h.span
            .class("flex items-baseline justify-between gap-3")
            .children(
              h.span.class("truncate text-fg-2").attr("title", l.name).children(l.name),
              h.span.class("num shrink-0").children(`${l.count > 1 ? `${l.count} × ` : ""}${formatMoney(l.amount)}`),
            ),
          h.span
            .class("text-[11px] text-faint")
            .children(
              (l.kind === "due"
                ? `${l.count > 1 ? "dès le" : "le"} ${formatDayShort(l.date)}`
                : `le ${formatDayLong(l.date)}${l.monthsLeft === 1 ? ", ce mois-ci" : `, lissé sur ${l.monthsLeft} mois`}`) +
                (l.remaining
                  ? ` · encore ${l.remaining.count} × ${formatMoney(l.amount)} jusqu'en ${formatMonthLong(monthOf(l.remaining.until)).toLowerCase()}`
                  : ""),
            ),
        ),
    ),
    h.div
      .class("mt-1 flex flex-col gap-1 border-t border-line pt-2")
      .children(
        planned.expected ? total(h, "Rentrées prévues ce mois", planned.expected) : null,
        planned.due && spaced ? total(h, "À payer ce mois", planned.due) : null,
        spaced ? total(h, `À mettre de côté (déjà ${formatMoney(Math.max(0, planned.saved - planned.due))})`, planned.setAside) : null,
        total(h, "Prévu ce mois", planned.amount, true),
        planned.target < planned.amount
          ? [total(h, "Déjà dans l'enveloppe", planned.target - planned.amount), total(h, "À mettre ce mois", planned.target, true)]
          : null,
      ),
  )
}
