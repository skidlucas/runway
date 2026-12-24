import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { addDays, addMonths, daysInMonth, firstDay, formatDayInput, formatDayLong, formatMonthLong, monthOf, parseDayInput, weekday } from "#domain/dates"
import type { Day, Month } from "#domain/dates"
import { AppContext } from "./app-context.ts"
import { FocusSelectOnMount, focusRef, focusSelected } from "./dom.ts"
import { CalendarDays, ChevronLeft, ChevronRight } from "./icons.ts"
import { Popover } from "./overlays.ts"
import { Button, cx, Icon, IconButton, Input, keepNativeMenu } from "./ui.ts"

type H<M> = Html.H<M>

const WEEKDAYS = ["lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."]

const inRange = (day: Day, min?: Day, max?: Day) => (!min || day >= min) && (!max || day <= max)

// --- Month stepper -------------------------------------------------------------------

/** On a phone the month is the title, with both steps side by side at the end of the row. */
const STEP = "max-md:h-[44px] max-md:w-[44px] max-md:text-fg max-md:last:-mr-3 max-md:[&>svg]:size-5"

export const MonthStepper = <M>(
  h: H<M>,
  options: { readonly month: Month; readonly onChange: (month: Month) => M; readonly min?: Month; readonly max?: Month },
) =>
  h.span.class("flex items-center gap-1.5 max-md:w-full max-md:gap-0").children(
    IconButton(h, {
      label: "Mois précédent",
      icon: ChevronLeft,
      size: "sm",
      iconSize: 15,
      class: STEP,
      disabled: options.min !== undefined && options.month <= options.min,
    }).on("click", options.onChange(addMonths(options.month, -1))),
    h.span.class("min-w-[118px] text-center max-md:order-first max-md:mr-auto max-md:display max-md:text-[23px]").children(formatMonthLong(options.month)),
    IconButton(h, {
      label: "Mois suivant",
      icon: ChevronRight,
      size: "sm",
      iconSize: 15,
      class: STEP,
      disabled: options.max !== undefined && options.month >= options.max,
    }).on("click", options.onChange(addMonths(options.month, 1))),
  )

// --- Calendar ------------------------------------------------------------------------

export const CalendarEvents = UiSchema.TaggedEnum({ Selected: { day: Schema.String } })

const CalendarMessage = UiSchema.TaggedEnum({
  ShowedMonth: { month: Schema.String },
  MovedTo: { day: Schema.String },
  Selected: { day: Schema.String },
})

const CalendarDay = Html.ref("CalendarDay", "button")

/** A month grid. The arrows move by day and week, Page Up and Page Down by month. */
export const Calendar = Html.component({
  name: "Calendar",
  props: Schema.Struct({ value: Schema.String, min: Schema.optional(Schema.String), max: Schema.optional(Schema.String) }),
  model: Schema.Struct({ active: Schema.NullOr(Schema.String), month: Schema.NullOr(Schema.String) }),
  message: CalendarMessage,
  events: CalendarEvents,
  reads: { app: AppContext },
}).make({
  init: ($) => ({ active: $.props.value || null, month: $.props.value ? monthOf($.props.value) : null }),
  update: {
    ShowedMonth: ($, { month }) => $.evolve({ month }),
    MovedTo: ($, { day }) => $.evolve({ active: day, month: monthOf(day) }).run(focusRef(CalendarDay.at(day))),
    Selected: ($, { day }) => $.emit(CalendarEvents.Selected({ day })),
  },
  view: (h, model) => {
    const { value, min, max } = h.props
    const today = h.reads.app.today
    const active = model.active ?? (value || today)
    const month = model.month ?? monthOf(active)
    const start = firstDay(month)
    const days = Array.from({ length: daysInMonth(month) }, (_, i) => addDays(start, i))
    const moveTo = (day: Day) => CalendarMessage.MovedTo({ day })
    return h.div.class("w-[260px] p-2.5 max-md:w-[min(328px,calc(100vw-24px))]").children(
      h.div
        .class("flex items-center justify-between pb-2")
        .children(
          IconButton(h, { label: "Mois précédent", icon: ChevronLeft, size: "sm", iconSize: 14 }).on(
            "click",
            CalendarMessage.ShowedMonth({ month: addMonths(month, -1) }),
          ),
          h.span.class("text-[13px] font-medium").children(formatMonthLong(month)),
          IconButton(h, { label: "Mois suivant", icon: ChevronRight, size: "sm", iconSize: 14 }).on(
            "click",
            CalendarMessage.ShowedMonth({ month: addMonths(month, 1) }),
          ),
        ),
      h.div
        .class("grid grid-cols-7 gap-0.5 text-center max-md:gap-0")
        .on(
          "keydown",
          ({ key }) => {
            const step = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 } as Record<string, number>)[key]
            if (step !== undefined) return moveTo(addDays(active, step))
            if (key === "PageUp" || key === "PageDown") {
              const target = addMonths(monthOf(active), key === "PageUp" ? -1 : 1)
              return moveTo(`${target}-${String(Math.min(Number(active.slice(8)), daysInMonth(target))).padStart(2, "0")}`)
            }
            return undefined
          },
          { preventDefault: true },
        )
        .children(
          WEEKDAYS.map((d) => h.span.key(d).class("pb-1 text-[11px] text-faint").children(d)),
          Array.from({ length: weekday(start) }, (_, i) => h.span.key(`blank-${i}`)),
          days.map((day) => {
            const selected = day === value
            return h.button
              .key(day)
              .ref(CalendarDay.at(day))
              .attrs({
                type: "button",
                "data-day": day,
                tabindex: day === active || (monthOf(active) !== month && day === start) ? "0" : "-1",
                "aria-label": formatDayLong(day),
                "aria-pressed": selected ? "true" : "false",
              })
              .disabled(!inRange(day, min, max))
              .class(
                "num h-8 rounded-[6px] text-[12px] max-md:h-[clamp(30px,calc((var(--available-height)-118px)/6),44px)] max-md:text-[14px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent-line disabled:opacity-30",
                selected ? "bg-accent-solid font-medium text-cream" : "text-fg-2 hover:bg-hover",
                !selected && day === today && "font-semibold underline decoration-amber decoration-2 underline-offset-4",
              )
              .on("click", CalendarMessage.Selected({ day }))
              .children(String(Number(day.slice(8))))
          }),
        ),
      h.div.class("flex justify-end pt-2").children(
        Button(h, { size: "sm", variant: "ghost", disabled: !inRange(today, min, max) })
          .on("click", CalendarMessage.Selected({ day: today }))
          .children("Aujourd'hui"),
      ),
    )
  },
})

// --- Date input ----------------------------------------------------------------------

/** `Entered` follows Enter, after the `Changed` it may cause: a form can submit on it with the committed day. */
export const DateInputEvents = UiSchema.TaggedEnum({ Changed: { day: Schema.String }, Entered: {} })

const DateInputMessage = UiSchema.TaggedEnum({
  Typed: { text: Schema.String },
  Committed: { entered: Schema.Boolean },
  Stepped: { delta: Schema.Number },
  ChangedCalendar: { open: Schema.Boolean },
  PickedDay: { day: Schema.String },
  ChangedValue: {},
})

const FULL_DATE = /^\d{1,2}[/.-]\d{1,2}[/.-]\d{4}$|^\d{4}-\d{2}-\d{2}$/

/**
 * A date typed as "jj/mm/aaaa" (or "15", "15/3"…) with a calendar beside it. A complete date is
 * applied as it is typed, a short one when the field is left or Enter is pressed. With
 * `optional`, emptying the field clears the date (`Changed` with "") instead of restoring it.
 */
export const DateInput = Html.component({
  name: "DateInput",
  props: Schema.Struct({
    value: Schema.String,
    min: Schema.optional(Schema.String),
    max: Schema.optional(Schema.String),
    calendar: Schema.optional(Schema.Boolean),
    optional: Schema.optional(Schema.Boolean),
    class: Schema.optional(Schema.String),
    id: Schema.optional(Schema.String),
    ariaLabel: Schema.optional(Schema.String),
    autofocus: Schema.optional(Schema.Boolean),
  }),
  model: Schema.Struct({ text: Schema.String, open: Schema.Boolean }),
  message: DateInputMessage,
  events: DateInputEvents,
  reads: { app: AppContext },
}).make({
  init: ($) => ({ text: $.props.value ? formatDayInput($.props.value) : "", open: false }),
  onPropsChange: (props, previous) => (props.value === previous.value ? undefined : DateInputMessage.ChangedValue()),
  update: ($, message) => {
    const { value, min, max, optional } = $.props
    const today = $.reads.app.today
    const accept = (day: Day | null) => (day && inRange(day, min, max) && day !== value ? [DateInputEvents.Changed({ day })] : [])
    switch (message._tag) {
      case "ChangedValue":
        return parseDayInput($.model.text, value || today) === value ? $.model : $.evolve({ text: value ? formatDayInput(value) : "" })
      case "Typed": {
        const next = $.evolve({ text: message.text })
        return FULL_DATE.test(message.text.trim()) ? accept(parseDayInput(message.text, today)).reduce((n, e) => n.emit(e), next) : next
      }
      case "Committed": {
        const entered = message.entered ? [DateInputEvents.Entered()] : []
        if (optional && !$.model.text.trim())
          return [...(value ? [DateInputEvents.Changed({ day: "" })] : []), ...entered].reduce((n, e) => n.emit(e), $.evolve({}))
        const day = parseDayInput($.model.text, value || today)
        const kept = day && inRange(day, min, max) ? day : value
        return [...accept(day), ...entered].reduce((n, e) => n.emit(e), $.evolve({ text: kept ? formatDayInput(kept) : "" }))
      }
      case "Stepped":
        return value ? accept(addDays(value, message.delta)).reduce((n, e) => n.emit(e), $.evolve({})) : $.model
      case "ChangedCalendar":
        return $.evolve({ open: message.open })
      case "PickedDay":
        return accept(message.day).reduce((n, e) => n.emit(e), $.evolve({ text: formatDayInput(message.day), open: false }))
    }
  },
  view: (h, model) => {
    const props = h.props
    const calendar = props.calendar ?? true
    return h.div.class("relative w-full", props.class).children(
      Input(h, cx("num", calendar && "pr-8"))
        .attrs({
          inputmode: "numeric",
          placeholder: "jj/mm/aaaa",
          ...(props.id ? { id: props.id } : {}),
          ...(props.ariaLabel ? { "aria-label": props.ariaLabel } : {}),
          ...(props.autofocus ? { autofocus: "" } : {}),
        })
        .value(model.text)
        .on("input", ({ value }) => DateInputMessage.Typed({ text: value }))
        .on("blur", DateInputMessage.Committed({ entered: false }))
        .on(
          "keydown",
          ({ key }) => {
            if (key === "Enter") return DateInputMessage.Committed({ entered: true })
            if ((key === "ArrowUp" || key === "ArrowDown") && props.value) return DateInputMessage.Stepped({ delta: key === "ArrowUp" ? 1 : -1 })
            return undefined
          },
          { preventDefault: true },
        ),
      calendar
        ? Popover(h, {
            id: "calendar",
            overlay: model.open ? { id: "calendar", sub: null } : null,
            onOverlay: (overlay) => DateInputMessage.ChangedCalendar({ open: overlay !== null }),
            align: "end",
            trigger: h.button
              .attrs({ type: "button", "aria-label": "Calendrier" })
              .class(
                "absolute right-1 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-[6px] text-faint hover:bg-hover hover:text-fg max-md:after:absolute max-md:after:-inset-2.5",
              )
              .children(Icon(h, CalendarDays, { size: 14 })),
            children: model.open
              ? Calendar(h, {
                  key: "calendar",
                  props: { value: props.value, ...(props.min ? { min: props.min } : {}), ...(props.max ? { max: props.max } : {}) },
                  onEmit: ({ day }) => DateInputMessage.PickedDay({ day }),
                })
              : null,
          })
        : null,
    )
  },
})

// --- Inline edit ---------------------------------------------------------------------

export const InlineEditEvents = UiSchema.TaggedEnum({ Committed: { text: Schema.String } })

const InlineEditMessage = UiSchema.TaggedEnum({
  Started: {},
  Typed: { text: Schema.String },
  /** `refocus` when the field goes away with the focus in it, on Enter or Escape. */
  Finished: { commit: Schema.Boolean, refocus: Schema.Boolean },
})

const InlineField = Html.ref("InlineField", "input")
const InlineTrigger = Html.ref("InlineTrigger", "button")

/**
 * A value shown as a button that turns into a field when clicked. Enter or leaving the field
 * commits, Escape cancels; `Committed` is only sent when the text changed. The button's content
 * is the `content` slot.
 */
export const InlineEdit = Html.component({
  name: "InlineEdit",
  props: Schema.Struct({
    value: Schema.String,
    label: Schema.String,
    disabled: Schema.optional(Schema.Boolean),
    class: Schema.optional(Schema.String),
    inputClass: Schema.optional(Schema.String),
    inputMode: Schema.optional(Schema.String),
    /** Starts as the field, for a value whose button was already pressed. */
    autoStart: Schema.optional(Schema.Boolean),
  }),
  model: Schema.Struct({ editing: Schema.Boolean, text: Schema.String }),
  message: InlineEditMessage,
  events: InlineEditEvents,
  slots: ["content"],
}).make({
  init: ($) => ($.props.autoStart ? { editing: true, text: $.props.value } : { editing: false, text: "" }),
  update: {
    Started: ($) => $.evolve({ editing: true, text: $.props.value }).run(focusRef(InlineField)).run(focusSelected(InlineField)),
    Typed: ($, { text }) => $.evolve({ text }),
    // Enter and Escape remove the field, which also fires its blur: the first finish wins.
    Finished: ($, { commit, refocus }) => {
      if (!$.model.editing) return $.model
      const ended = $.evolve({ editing: false })
      // Enter and Escape remove the focused field: the focus goes back to the value.
      const next = refocus ? ended.run(focusRef(InlineTrigger)) : ended
      return commit && $.model.text !== $.props.value ? next.emit(InlineEditEvents.Committed({ text: $.model.text })) : next
    },
  },
  view: (h, model) => {
    const props = h.props
    if (model.editing)
      return h.input
        .ref(InlineField)
        .attrs({ "aria-label": props.label, ...(props.inputMode ? { inputmode: props.inputMode } : {}) })
        .value(model.text)
        .class("h-7 min-w-0 rounded-[6px] border border-accent-line bg-bg px-2 outline-none", props.inputClass)
        .onMount(FocusSelectOnMount({}))
        .on("input", ({ value }) => InlineEditMessage.Typed({ text: value }))
        .on("contextmenu", keepNativeMenu)
        .on("blur", InlineEditMessage.Finished({ commit: true, refocus: false }))
        .on(
          "keydown",
          ({ key }) =>
            key === "Enter"
              ? InlineEditMessage.Finished({ commit: true, refocus: true })
              : key === "Escape"
                ? InlineEditMessage.Finished({ commit: false, refocus: true })
                : undefined,
          { preventDefault: true },
        )
    return h.button
      .ref(InlineTrigger)
      .attrs({ type: "button" })
      .disabled(props.disabled ?? false)
      .class(props.class)
      .on("click", InlineEditMessage.Started())
      .children(h.slots.content)
  },
})
