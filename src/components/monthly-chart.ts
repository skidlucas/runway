import { barY, defineChart, lineY } from "@tanstack/charts"
import { scaleBand } from "@tanstack/charts/scales/band"
import { scaleLinear } from "@tanstack/charts/scales/linear"
import { tooltip } from "@tanstack/charts/tooltip"
import { Schema } from "effect"
import { Mount } from "effect/ui"
import type { Html } from "effect/ui/html"
import type { InsightView } from "#data/types"
import { formatMonthLong, formatMonthShort } from "#domain/dates"
import { formatMoney } from "#domain/money"
import { capitalize } from "#domain/text"
import { chartHost, chartMount } from "./chart.ts"

const Bar = Schema.Struct({ month: Schema.String, value: Schema.Number, average: Schema.NullOr(Schema.Number), current: Schema.Boolean })
type Bar = typeof Bar.Type

const barColor = (b: Bar) => (b.current ? "var(--accent)" : "var(--bar-inactive)")

const MonthlyBars = chartMount(
  "MonthlyChart",
  { bars: Schema.Array(Bar), compact: Schema.Boolean, label: Schema.String, clickable: Schema.Boolean },
  ({ bars, compact, label, clickable }, select: (month: string) => void) => ({
    definition: defineChart({
      marks: [
        barY(bars, { x: "month", y: "value", fill: barColor, radius: { end: 3 } }),
        lineY(
          bars.filter((b) => b.average !== null),
          { x: "month", y: "average", stroke: "var(--warning)", strokeWidth: 1.25, strokeDasharray: "4 3" },
        ),
      ],
      scales: {
        x: {
          scale: () => scaleBand<string>().padding(bars.length > 12 ? 0.2 : 0.25),
          axis: {
            line: { stroke: "var(--border-control)" },
            ticks: {
              size: 0,
              format: (month: string) => formatMonthShort(month) + (month.endsWith("-01") && bars.length > 6 ? ` ${month.slice(2, 4)}` : ""),
            },
          },
        },
        y: { scale: scaleLinear, nice: true, axis: false },
      },
      margin: { left: 0, right: 0, top: 4 },
      focus: "group-x",
      // A compact chart sits inside a link: it must not add its own tab stop.
      keyboard: !compact,
      tooltip: {
        use: tooltip,
        sticky: false,
        content: (points) => {
          const bar = points[0]?.datum as Bar | undefined
          if (!bar) return { rows: [] }
          return {
            title: capitalize(formatMonthLong(bar.month)),
            rows: [
              { label: "Total", value: formatMoney(bar.value), color: barColor(bar) },
              ...(bar.average === null ? [] : [{ label: "Moyenne", value: formatMoney(bar.average), color: "var(--warning)" }]),
            ],
          }
        },
      },
    }),
    height: compact ? 160 : 250,
    initialWidth: compact ? 360 : 720,
    ariaLabel: `${label} par mois`,
    ...(clickable
      ? {
          onSelect: (point: { readonly datum: unknown } | null) => {
            const bar = point?.datum as Bar | undefined
            if (bar) select(bar.month)
          },
        }
      : {}),
  }),
)

/**
 * Monthly totals of an insight view, with its rolling average as a dashed line. With `onSelect`, a
 * click on a month sends its message (the full chart of a category opens its operations).
 */
export const MonthlyChart = <M>(
  h: Html.H<M>,
  options: { readonly v: InsightView; readonly compact?: boolean; readonly onSelect?: (month: string) => M },
) => {
  const { v, compact = false, onSelect } = options
  const bars = compact ? v.bars.slice(-6) : v.bars
  const hasAverage = bars.some((b) => b.average !== null)
  const height = compact ? 160 : 250
  const mount = MonthlyBars({
    bars: bars.map((b) => ({ month: b.month, value: b.value, average: b.average, current: b.current })),
    compact,
    label: v.label,
    clickable: onSelect !== undefined,
  })
  return h.div
    .class(compact ? "px-5 pt-4" : "px-5 pt-6")
    .children(
      chartHost(
        h,
        Mount.map(mount, (month) => onSelect?.(month) as M),
        { height, class: onSelect && "cursor-pointer" },
      ),
      hasAverage && !compact
        ? h.p
            .class("mt-1 flex items-center justify-end gap-1.5 text-[11px] text-warning")
            .children(h.span.class("w-4 border-t border-dashed border-warning").attr("aria-hidden", "true"), `moy. glissante ${v.query.rolling} m`)
        : null,
    )
}
