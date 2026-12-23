import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { AppContext } from "#components/app-context"
import { cx } from "#components/ui"
import type { Forecast } from "#data/types"
import { formatDayShort, parseDay } from "#domain/dates"
import { formatMoney } from "#domain/money"
import { dto } from "#domain/rpc"
import { plural } from "#domain/text"
import { balanceScale, spread } from "./balance-scale.ts"

const Message = UiSchema.TaggedEnum({ Pointed: { day: Schema.NullOr(Schema.Number) } })
type H = Html.H<typeof Message.Type>
type Day = Forecast["days"][number]

const pct = (n: number) => `${Math.round(n * 1000) / 1000}%`

/** Within the first or last days, a label aligns on the edge instead of running past it. */
const anchor = (slot: number, slots: number, edge: number) =>
  slot < edge ? { left: "0" } : slot >= slots - edge ? { right: "0" } : { left: pct(((slot + 0.5) / slots) * 100), transform: "translateX(-50%)" }

/**
 * The balance of each day of the month, as steps: it only moves on the days something is paid. A
 * solid line for the days gone by, dots for the days to come. Plain SVG rather than the chart
 * library: the server draws it, so a phone shows it before any script runs.
 */
export const BalanceChart = Html.component({
  name: "BalanceChart",
  props: Schema.Struct({ forecast: dto<Forecast>() }),
  model: Schema.Struct({ day: Schema.NullOr(Schema.Number) }),
  message: Message,
  reads: { app: AppContext },
}).make({
  init: () => ({ day: null }),
  update: { Pointed: ($, { day }) => $.evolve({ day }) },
  view: (h, m) => {
    const { days, upcoming, today } = h.props.forecast
    const slots = days.length
    const scale = balanceScale(days.map((d) => d.balance))
    const y = (value: number) => ((scale.max - value) / (scale.max - scale.min)) * 100
    const x = (slot: number) => ((slot + 0.5) / slots) * 100
    const firstFuture = days.findIndex((d) => d.kind === "future")
    const split = firstFuture === -1 ? slots : firstFuture
    const steps = (from: number, to: number, start: string) =>
      days.slice(from, to).reduce((path, d, i) => `${path}V${y(d.balance).toFixed(2)}H${from + i + 1}`, start)
    const pastLine = split > 0 ? steps(0, split, `M0 ${y(days[0]!.balance).toFixed(2)}`) : ""
    const futureLine = split < slots ? steps(split, slots, `M${split} ${y(days[Math.max(0, split - 1)]!.balance).toFixed(2)}`) : ""
    const zero = y(Math.max(scale.min, 0))
    // Overdrawn days, under the zero line.
    const overdrawn = days.flatMap((d, i) => (d.balance < 0 ? [`M${i} ${zero}V${y(d.balance).toFixed(2)}H${i + 1}V${zero}Z`] : [])).join("")

    const dueOn = (d: Day) => upcoming.filter((u) => u.date === d.date)
    const due = days.flatMap((d, slot) => (d.kind === "future" && d.hasSchedule ? [{ slot, day: d, items: dueOn(d) }] : []))
    const todaySlot = days.findIndex((d) => d.kind === "today")
    const totalOf = (items: ReadonlyArray<{ readonly amount: number }>) => items.reduce((sum, u) => sum + u.amount, 0)
    // The largest amounts are named first; the others keep their mark, and the list below names them all.
    const named = new Set(spread(due.toSorted((a, b) => Math.abs(totalOf(b.items)) - Math.abs(totalOf(a.items))).map((e) => e.slot), 5))
    const dayLabels = spread([...(todaySlot >= 0 ? [todaySlot] : []), 0, slots - 1, ...due.map((e) => e.slot)], 2, {
      slot: todaySlot,
      gap: h.reads.app.mobile ? 9 : 4,
    })

    const pointed = m.day === null ? undefined : days[m.day]
    const end = days[slots - 1]!
    return h.div.children(
      h.div
        .class("grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5")
        .children(
          h.div
            .attr("aria-hidden", "true")
            .class("num relative text-right text-[11px]")
            .children(
              // Takes the width of the widest label, which the absolute ones cannot give the column.
              h.span.class("invisible").children(formatMoney(scale.ticks.reduce((a, b) => (formatMoney(b, { decimals: 0 }).length > formatMoney(a, { decimals: 0 }).length ? b : a)), { decimals: 0 })),
              scale.ticks.map((t) =>
                h.span
                  .key(String(t))
                  .class("absolute right-0 -translate-y-1/2 whitespace-nowrap")
                  .style({ top: pct(y(t)) })
                  .children(formatMoney(t, { decimals: 0 })),
              ),
            ),
          h.div
            .class("relative h-[170px] md:h-[210px]")
            .attrs({
              role: "img",
              "aria-label": `Solde jour par jour : ${todaySlot >= 0 ? `${formatMoney(days[todaySlot]!.balance)} aujourd'hui, ` : ""}${formatMoney(end.balance)} le ${formatDayShort(end.date)}`,
            })
            .on("pointerleave", ({ pointerType }) => (pointerType === "touch" ? undefined : Message.Pointed({ day: null })))
            .children(
              scale.ticks.map((t) =>
                h.span
                  .key(String(t))
                  .class("absolute inset-x-0 border-t", t === 0 && scale.min < 0 ? "border-cream" : "border-line")
                  .style({ top: pct(y(t)) }),
              ),
              h.svg
                .attrs({ viewBox: `0 0 ${slots} 100`, preserveAspectRatio: "none", class: "absolute inset-0 h-full w-full overflow-visible", fill: "none" })
                .children(
                  split > 0 ? h.path.attrs({ d: `${pastLine}V${zero}H0Z`, fill: "var(--hero-fill)" }) : null,
                  overdrawn ? h.path.attrs({ d: overdrawn, fill: "var(--red)" }) : null,
                  line(h, pastLine, { "stroke-width": "3", "stroke-linejoin": "round" }),
                  line(h, futureLine, { "stroke-width": "3.5", "stroke-linecap": "round", "stroke-dasharray": "0.1 7" }),
                ),
              due.map((e) =>
                h.span
                  .key(`due-${e.slot}`)
                  .class("absolute h-[11px] w-[11px] -translate-x-1/2 -translate-y-1/2 rounded-full border-[2.5px] border-cream bg-hero")
                  .style({ left: pct(x(e.slot)), top: pct(y(e.day.balance)) }),
              ),
              due
                .filter((e) => named.has(e.slot))
                .map((e) => {
                  const before = days[e.slot - 1]?.balance ?? e.day.balance
                  return h.span
                    .key(`name-${e.slot}`)
                    .attr("aria-hidden", "true")
                    .class("absolute flex max-w-[120px] flex-col text-center text-[12px] leading-tight max-md:hidden", pointed && "opacity-0")
                    .style({ ...anchor(e.slot, slots, 2), bottom: `calc(${pct(100 - y(Math.max(before, e.day.balance)))} + 10px)` })
                    .children(
                      h.span.class("truncate font-medium").children(e.items.length === 1 ? e.items[0]!.name : `${e.items.length} ${plural(e.items.length, "échéance")}`),
                      h.span.class("num whitespace-nowrap").children(formatMoney(totalOf(e.items), { sign: "always" })),
                    )
                }),
              todaySlot >= 0
                ? h.span
                    .class("absolute h-[15px] w-[15px] -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-hero bg-cream outline-[2.5px] outline-cream outline-solid")
                    .style({ left: pct(x(todaySlot)), top: pct(y(days[todaySlot]!.balance)) })
                : null,
              pointed && m.day !== null ? pointer(h, pointed, m.day, slots, dueOn(pointed)) : null,
              // One strip per day, over everything: the finger or the pointer aims at a day, not at the line.
              h.div
                .class("absolute inset-0 flex")
                .children(
                  days.map((d, slot) =>
                    h.span
                      .key(d.date)
                      .class("flex-1")
                      .on("pointerenter", ({ pointerType }) => (pointerType === "touch" ? undefined : Message.Pointed({ day: slot })))
                      .on("click", Message.Pointed({ day: m.day === slot ? null : slot })),
                  ),
                ),
            ),
          h.span,
          h.div
            .attr("aria-hidden", "true")
            .class("num relative mt-3 h-7 text-[11px]")
            .children(
              dayLabels.map((slot) =>
                h.span
                  .key(String(slot))
                  .class("absolute flex flex-col items-center gap-1 whitespace-nowrap", slot === todaySlot && "font-medium")
                  .style(anchor(slot, slots, slot === todaySlot ? 3 : 1))
                  .children(
                    slot === todaySlot ? `aujourd'hui · ${parseDay(today).d}` : String(parseDay(days[slot]!.date).d),
                    slot === todaySlot ? h.span.class("dash h-[6px] w-[18px]") : null,
                  ),
              ),
            ),
        ),
    )
  },
})

const line = (h: H, d: string, attrs: Record<string, string>) =>
  d ? h.path.attrs({ d, stroke: "var(--cream)", "vector-effect": "non-scaling-stroke", ...attrs } as never) : null

/** What a day holds, next to it: on its left in the second half of the month, so it stays in the chart. */
const pointer = (h: H, d: Day, slot: number, slots: number, items: Forecast["upcoming"]) => {
  const left = ((slot + 0.5) / slots) * 100
  return [
    h.span.key("pointer").class("absolute inset-y-0 w-0 border-l border-dashed border-cream").style({ left: pct(left) }),
    h.div
      .key("day")
      .class("pointer-events-none absolute top-0 z-10 flex w-max max-w-[210px] flex-col rounded-[8px] bg-cream px-3 py-2 text-[12px] leading-snug text-ink")
      .style(slot < slots / 2 ? { left: `calc(${pct(left)} + 10px)` } : { right: `calc(${pct(100 - left)} + 10px)` })
      .children(
        h.span.children(`${formatDayShort(d.date)} · ${d.kind === "future" ? "prévu" : "réel"}`),
        h.span.class("display text-[17px]").children(formatMoney(d.balance)),
        items.map((u, i) =>
          h.span
            .key(String(i))
            .class(cx("flex justify-between gap-3", i === 0 && "mt-1"))
            .children(h.span.class("truncate").children(u.name), h.span.class("num").children(formatMoney(u.amount, { sign: "always" }))),
        ),
      ),
  ]
}
