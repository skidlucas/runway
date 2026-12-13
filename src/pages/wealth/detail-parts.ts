import { AsyncResult } from "effect/reactivity"
import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { AppContext } from "#components/app-context"
import { LineChart } from "#components/charts"
import { DateInput } from "#components/dates"
import { dataOf } from "#components/pickers"
import { Button, Input, Segmented } from "#components/ui"
import { act, AddAssetValuation } from "#data/commands"
import { GetCoinHistory } from "#data/queries"
import { addDays, formatDayLong, formatDayShort } from "#domain/dates"
import { parseAmount } from "#domain/money"
import { applyShare } from "#domain/wealth"
import { toast } from "#components/toast"
import { HistoryBars, Trend } from "./format.ts"

const ChartPeriod = Schema.Literals(["day", "week", "month", "year"])
type ChartPeriod = typeof ChartPeriod.Type

const PERIODS: ReadonlyArray<{ value: ChartPeriod; label: string; caption: string }> = [
  { value: "day", label: "24 h", caption: "24 heures" },
  { value: "week", label: "Semaine", caption: "7 jours" },
  { value: "month", label: "Mois", caption: "30 jours" },
  { value: "year", label: "Année", caption: "12 mois" },
]

const hourLabel = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit" })
const weekdayHourLabel = new Intl.DateTimeFormat("fr-FR", { weekday: "short", hour: "2-digit" })
const HOUR = 3_600_000

/**
 * The value of a crypto asset at today's quantity: hourly over the last 24 hours or 7 days (as of
 * the last refresh), daily over 30 days or a year. Every period slices one stored history, so
 * switching never calls the server again. Without enough history it shows the monthly bars.
 */
export const CoinChart = Html.component({
  name: "CoinChart",
  props: Schema.Struct({
    coinId: Schema.String,
    quantity: Schema.Number,
    share: Schema.Number,
    today: Schema.String,
    history: Schema.Array(Schema.Number),
    months: Schema.Array(Schema.String),
  }),
  model: Schema.Struct({ chosen: ChartPeriod }),
  message: UiSchema.TaggedEnum({ Chose: { period: ChartPeriod } }),
  queries: { history: { query: GetCoinHistory, args: ($) => ({ coinId: $.props.coinId }) } },
}).make({
  init: () => ({ chosen: "year" }),
  update: { Chose: ($, { period }) => $.evolve({ chosen: period }) },
  view: (h, m) => {
    const { quantity, share, today } = h.props
    const result = h.queries.history
    const data = dataOf(result)
    const fallback = HistoryBars(h, h.props.history, h.props.months) ?? h.div.class("contents")
    // Holds the chart's place while loading, instead of flashing the monthly bars first.
    if (!data) return AsyncResult.isFailure(result) ? fallback : h.div.attr("aria-hidden", "true").class("h-[146px]")
    const hourly = data.hourly
    const daily = data.daily
    const available = PERIODS.filter((p) => (p.value === "day" || p.value === "week" ? hourly !== null : daily.length >= 2))
    const period = available.find((p) => p.value === m.chosen) ?? available.at(-1)
    if (!period) return fallback
    let prices: ReadonlyArray<number>
    let labels: ReadonlyArray<string>
    if ((period.value === "day" || period.value === "week") && hourly) {
      const shown = hourly.prices.slice(period.value === "day" ? -25 : 0)
      const end = Date.parse(hourly.at)
      const format = period.value === "day" ? hourLabel : weekdayHourLabel
      prices = shown
      labels = shown.map((_, i) => format.format(end - (shown.length - 1 - i) * HOUR))
    } else {
      const since = addDays(today, period.value === "year" ? -365 : -30)
      const shown = daily.filter((p) => p.date >= since)
      prices = shown.map((p) => p.price)
      labels = shown.map((p) => (period.value === "year" ? formatDayLong : formatDayShort)(p.date))
    }
    const values = prices.map((price) => applyShare(Math.round(price * quantity * 100), share))
    const change = values.length >= 2 && values[0]! > 0 ? values.at(-1)! / values[0]! - 1 : null
    return h.div.class("flex flex-col gap-2").children(
      h.div.class("flex flex-wrap items-center justify-between gap-2").children(
        h.span
          .class("flex min-w-0 items-baseline gap-2 text-[12px]")
          .children(h.span.class("text-faint").children(`Valeur sur ${period.caption}`), Trend(h, change)),
        Segmented(h, {
          key: "period",
          size: "sm",
          class: "ml-auto",
          label: "Période du graphique",
          value: period.value,
          onChange: (value) => ({ _tag: "Chose" as const, period: value }),
          options: available.map((p) => ({ value: p.value, label: p.label })),
        }),
      ),
      values.length >= 2
        ? LineChart(h, {
            ariaLabel: `Valeur sur ${period.caption}`,
            series: [{ label: "Valeur", values, color: change !== null && change < 0 ? "var(--negative)" : "var(--positive)", area: true }],
            labels,
            height: 110,
          })
        : null,
    )
  },
})

const EstimateMessage = UiSchema.TaggedEnum({
  TypedAmount: { amount: Schema.String },
  PickedDate: { date: Schema.String },
  Submitted: {},
  Added: {},
})

/** Records a new estimate of a manually valued asset, dated today unless another day is picked. */
export const AddEstimate = Html.component({
  name: "AddEstimate",
  props: Schema.Struct({ assetId: Schema.String, shared: Schema.Boolean }),
  model: Schema.Struct({ amount: Schema.String, date: Schema.String }),
  message: EstimateMessage,
  reads: { app: AppContext },
}).make({
  init: () => ({ amount: "", date: "" }),
  update: {
    TypedAmount: ($, { amount }) => $.evolve({ amount }),
    PickedDate: ($, { date }) => $.evolve({ date }),
    Submitted: ($) => {
      const cents = parseAmount($.model.amount)
      if (cents === null) return $.model
      return $.run(
        AddAssetValuation.make({ assetId: $.props.assetId, date: $.model.date || $.reads.app.today, amount: cents }).pipe(
          act(() => EstimateMessage.Added()),
        ),
      )
    },
    Added: ($) => $.evolve({ amount: "" }).run(toast("Estimation ajoutée")),
  },
  view: (h, m) => {
    const today = h.reads.app.today
    const cents = parseAmount(m.amount)
    return h.form
      .class("flex flex-col gap-2")
      .on("submit", EstimateMessage.Submitted())
      .children(
        h.span.class("text-[12px] text-faint").children(`Nouvelle estimation${h.props.shared ? " du bien entier" : ""}`),
        h.div.class("grid grid-cols-[1fr_130px_auto] gap-2").children(
          Input(h, "num")
            .attrs({ inputmode: "decimal", placeholder: "Montant", "aria-label": "Montant de l'estimation" })
            .value(m.amount)
            .on("input", ({ value }) => EstimateMessage.TypedAmount({ amount: value })),
          DateInput(h, {
            key: "date",
            props: { value: m.date || today, max: today, ariaLabel: "Date de l'estimation" },
            onEmit: { Changed: ({ day }) => EstimateMessage.PickedDate({ date: day }), Entered: () => undefined },
          }),
          Button(h, { type: "submit", disabled: cents === null, loading: h.isRunning(AddAssetValuation) }).children("Ajouter"),
        ),
      )
  },
})
