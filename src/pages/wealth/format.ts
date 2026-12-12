import type { Html } from "effect/ui/html"
import type { WealthItem } from "#data/types"
import { formatDayLong, formatDayShort, formatMonthLong, formatMonthShort, type Month } from "#domain/dates"
import { formatMoney, formatPercent } from "#domain/money"
import { isAutomaticSource, type WealthBucket, type WealthChange } from "#domain/wealth"
import type { CoinTrend } from "#server/services/wealth"

export const BUCKET_COLOR: Record<WealthBucket, string> = {
  real_estate: "var(--chart-1)",
  loans: "var(--negative)",
  investments: "var(--chart-2)",
  crypto: "var(--chart-6)",
  objects: "var(--chart-3)",
  vehicles: "var(--chart-4)",
  cash: "var(--chart-5)",
}

const BUCKET_ORDER: ReadonlyArray<WealthBucket> = ["real_estate", "loans", "investments", "crypto", "vehicles", "objects", "cash"]

export const euros = (cents: number) => formatMoney(cents, { decimals: 0 })

export const sortItems = (items: ReadonlyArray<WealthItem>) =>
  [...items].sort(
    (a, b) =>
      BUCKET_ORDER.indexOf(a.bucket) - BUCKET_ORDER.indexOf(b.bucket) ||
      Number(a.kind === "account") - Number(b.kind === "account") ||
      Number(a.trend === null) - Number(b.trend === null) ||
      b.value - a.value,
  )

/** DVF publishes sales months late: the estimate says which month its data stops at. */
export const dataAge = (e: { readonly asOf: string | null }) => (e.asOf ? ` · ventes jusqu'à ${formatMonthLong(e.asOf).toLowerCase()}` : "")

export const captionTone = { live: "text-positive", stale: "text-warning", manual: "text-faint" } as const

export const estimateCaption = (item: WealthItem, today: string): { text: string; tone: "live" | "manual" | "stale" } => {
  const e = item.estimate
  if (!e) return { text: isAutomaticSource(item.source) ? "En attente de cotation" : "Déclarative uniquement", tone: "manual" }
  if (item.stale) return { text: `À mettre à jour · ${formatDayLong(e.date)}`, tone: "stale" }
  const when = e.kind === "valuation" ? ` · ${e.date === today ? "aujourd'hui" : formatDayShort(e.date)}` : ""
  return { text: `${e.label}${when}${dataAge(e)}`, tone: e.automatic ? "live" : "manual" }
}

export const Change = <M>(h: Html.H<M>, change: WealthChange | null, months: ReadonlyArray<Month>, className?: string) => {
  if (!change) return null
  const { amount, ratio, since } = change
  const period = since === months[0] ? "sur 12 mois" : `depuis ${formatMonthShort(since).replace(".", "")}`
  if (amount === 0) return h.span.class("text-muted", className).children(`Stable ${period}`)
  return h.span
    .class(amount > 0 ? "text-positive" : "text-negative", className)
    .children(
      formatMoney(amount, { sign: "always", decimals: 0 }),
      // Against a near-empty starting point the ratio (+1 500 %) says nothing.
      ratio !== null && Math.abs(ratio) < 10 ? ` · ${formatPercent(ratio, { sign: true })}` : "",
      ` ${period}`,
    )
}

/** A change as a signed percentage; `label` names it for screen readers when no visible header does. */
export const Trend = <M>(h: Html.H<M>, change: number | null, options: { readonly label?: string; readonly class?: string } = {}) => {
  const name = options.label ? h.span.class("sr-only").children(`${options.label} `) : null
  if (change === null) return h.span.class("text-faint", options.class).children(name, "—")
  // Below 0,05 % the rounded figure reads 0,0 %: neither up nor down.
  const flat = Math.abs(change) < 0.0005
  return h.span
    .class(flat ? "text-muted" : change > 0 ? "text-positive" : "text-negative", options.class)
    .children(name, formatPercent(flat ? 0 : change, { sign: true }))
}

// Fixed-width cells, so the 24h and 7-day changes line up row after row under one label.
const TREND_CELL = "num w-[8ch] text-right"

export const TrendCells = <M>(h: Html.H<M>, trend: CoinTrend, className?: string) =>
  h.span
    .class("flex gap-1.5", className)
    .children(Trend(h, trend.change24h, { label: "24 h", class: TREND_CELL }), Trend(h, trend.change7d, { label: "7 jours", class: TREND_CELL }))

export const TrendLabels = <M>(h: Html.H<M>) =>
  h.span.class("flex gap-1.5").children(h.span.class(TREND_CELL).children("24 h"), h.span.class(TREND_CELL).children("7 j"))

// Rows come grouped by bucket, so the coins with a trend follow each other: label them once.
export const startsTrends = (items: ReadonlyArray<WealthItem>, i: number) => items[i]!.trend !== null && (i === 0 || items[i - 1]!.trend === null)

export const HistoryBars = <M>(h: Html.H<M>, values: ReadonlyArray<number>, months: ReadonlyArray<Month>) => {
  const max = Math.max(...values.map(Math.abs))
  const min = Math.min(...values.map(Math.abs))
  if (max === 0) return null
  // Zoom on the range of values unless it would exaggerate tiny moves.
  const floor = max - min > max * 0.02 ? Math.max(0, min - (max - min) * 0.5) : 0
  return h.div.class("flex flex-col gap-2").children(
    h.span.class("text-[12px] text-faint").children("Valeur sur 12 mois"),
    h.div
      .class("grid h-[90px] items-end gap-[3px]")
      .style({ gridTemplateColumns: `repeat(${values.length}, minmax(0, 1fr))` })
      .children(
        values.map((v, i) =>
          h.div
            .key(months[i] ?? String(i))
            .attr("title", `${formatMonthShort(months[i]!)} ${months[i]!.slice(0, 4)} · ${euros(v)}`)
            .class("rounded-[2px]")
            .style({
              height: `${Math.max(2, ((Math.abs(v) - floor) / (max - floor)) * 100)}%`,
              background: i === values.length - 1 ? "var(--accent)" : "var(--bar-inactive)",
            }),
        ),
      ),
  )
}

