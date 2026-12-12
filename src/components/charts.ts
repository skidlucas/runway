import { areaY, defineChart, lineY, ruleY } from "@tanstack/charts"
import { crosshair } from "@tanstack/charts/crosshair"
import { scaleLinear } from "@tanstack/charts/scales/linear"
import { tooltip } from "@tanstack/charts/tooltip"
import { Schema } from "effect"
import type { Html } from "effect/ui/html"
import { formatMoney } from "#domain/money"
import { chartHost, chartMount } from "./chart.ts"

const Series = Schema.Struct({
  label: Schema.String,
  /** One value per slot from the left; a shorter series stops early (the days still to come). */
  values: Schema.Array(Schema.Number),
  color: Schema.String,
  area: Schema.optional(Schema.Boolean),
  dashed: Schema.optional(Schema.Boolean),
})
export type LineSeries = typeof Series.Type

type Slot = { slot: number; value: number; series: string }

const Lines = chartMount(
  "LineChart",
  { series: Schema.Array(Series), labels: Schema.Array(Schema.String), height: Schema.Number, ariaLabel: Schema.String },
  ({ series, labels, height, ariaLabel }) => {
    const rows = series.map((s) => s.values.map((value, slot): Slot => ({ slot, value, series: s.label })))
    // The scale hugs the values so a variation stays visible; areas fill down to the bottom edge.
    const all = series.flatMap((s) => s.values)
    const hi = Math.max(...all, 0)
    const lo = Math.min(...all, hi)
    const pad = (hi - lo) * 0.08 || 1
    const bottom = lo - pad
    return {
      definition: defineChart({
        marks: [
          ruleY(lo < 0 && hi > 0 ? [0] : [], { stroke: "var(--border-control)", strokeWidth: 1 }),
          ...series.flatMap((s, i) =>
            s.area ? [areaY(rows[i] ?? [], { x: "slot", y1: bottom, y2: "value", fill: s.color, fillOpacity: 0.12 })] : [],
          ),
          ...series.map((s, i) =>
            lineY(rows[i] ?? [], {
              x: "slot",
              y: "value",
              stroke: s.color,
              strokeWidth: 1.75,
              ...(s.dashed ? { strokeDasharray: "4 3" } : {}),
            }),
          ),
          crosshair({ y: false, stroke: "var(--border-strong)", strokeWidth: 1 }),
        ],
        scales: {
          x: { scale: () => scaleLinear().domain([0, Math.max(1, labels.length - 1)]) },
          y: { scale: () => scaleLinear().domain([bottom, hi + pad]) },
        },
        guides: false,
        margin: 0,
        focus: "group-x",
        maxFocusDistance: Number.POSITIVE_INFINITY,
        tooltip: {
          use: tooltip,
          sticky: false,
          anchor: { x: "value", y: "plot-top" },
          placement: ["right", "left"],
          content: (points) => {
            // The area and the line of a series share their rows, so each series is focused twice.
            const bySeries = new Map(points.map((p) => [(p.datum as Slot).series, p.datum as Slot]))
            const slot = points[0] ? (points[0].datum as Slot).slot : 0
            return {
              title: labels[slot] ?? "",
              rows: series.flatMap((s) => {
                const row = bySeries.get(s.label)
                return row ? [{ label: s.label, value: formatMoney(row.value), color: s.color }] : []
              }),
            }
          },
        },
      }),
      height,
      initialWidth: 480,
      ariaLabel,
    }
  },
)

/** Lines over the slots of `labels` (months, days), with the first, middle and last label under them. */
export const LineChart = <M>(
  h: Html.H<M>,
  options: {
    readonly series: ReadonlyArray<LineSeries>
    /** One label per slot: the number of slots, and what the tooltip and the axis show. */
    readonly labels: ReadonlyArray<string>
    readonly height?: number
    readonly class?: string
    readonly ariaLabel: string
  },
) => {
  const { labels } = options
  const height = options.height ?? 150
  const slots = labels.length
  return h.div
    .class(options.class)
    .children(
      chartHost(h, Lines({ series: options.series, labels, height, ariaLabel: options.ariaLabel }), { height }),
      h.div
        .class("num mt-1.5 flex justify-between text-[11px] text-faint")
        .children(
          h.span.children(labels[0] ?? ""),
          slots > 2 ? h.span.children(labels[Math.floor((slots - 1) / 2)] ?? "") : null,
          h.span.children(labels[slots - 1] ?? ""),
        ),
    )
}

/** A bare trend line, green when it ends above its start: light enough for one per table row. */
export const Sparkline = <M>(
  h: Html.H<M>,
  options: { readonly values: ReadonlyArray<number>; readonly width?: number; readonly height?: number; readonly class?: string },
) => {
  const { values } = options
  if (values.length < 2) return null
  const width = options.width ?? 120
  const height = options.height ?? 28
  const lo = Math.min(...values)
  const span = Math.max(...values) - lo || 1
  const points = values.map(
    (v, i) => `${((i / (values.length - 1)) * width).toFixed(1)},${(height - 1 - ((v - lo) / span) * (height - 2)).toFixed(1)}`,
  )
  const rising = (values.at(-1) ?? 0) >= (values[0] ?? 0)
  return h.svg
    .attrs({ width: String(width), height: String(height), viewBox: `0 0 ${width} ${height}`, "aria-hidden": "true" })
    .class(options.class)
    .children(
      h.polyline.attrs({
        points: points.join(" "),
        fill: "none",
        stroke: rising ? "var(--positive)" : "var(--negative)",
        "stroke-width": "1.25",
        "stroke-linejoin": "round",
        "stroke-linecap": "round",
      }),
    )
}
