import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { AppContext } from "#components/app-context"
import { Calendar } from "#components/dates"
import { FocusSelectOnMount, focusRef, focusSelected } from "#components/dom"
import { Popover } from "#components/overlays"
import { Input } from "#components/ui"
import { formatDayInput, formatDayLong, formatDayShort, monthOf, parseDayInput } from "#domain/dates"

const Message = UiSchema.TaggedEnum({
  Opened: {},
  /** `save` is false for Escape: the popover closes without changing the date. */
  Closed: { save: Schema.Boolean },
  Typed: { text: Schema.String },
  Picked: { day: Schema.String },
})

export const InlineDateEvents = UiSchema.TaggedEnum({ Changed: { day: Schema.String } })

const Field = Html.ref("InlineDateField", "input")

/**
 * An operation's date as a button that opens a field and a calendar. Leaving the popover saves
 * the typed date, Escape drops it; `Changed` is only sent for another day.
 */
export const InlineDate = Html.component({
  name: "InlineDate",
  props: Schema.Struct({
    date: Schema.String,
    disabled: Schema.Boolean,
    /** Starts open, for a date whose button was already pressed. */
    autoOpen: Schema.optional(Schema.Boolean),
  }),
  model: Schema.Struct({ open: Schema.Boolean, text: Schema.String }),
  message: Message,
  events: InlineDateEvents,
  reads: { app: AppContext },
}).make({
  init: ($) => ($.props.autoOpen ? { open: true, text: formatDayInput($.props.date) } : { open: false, text: "" }),
  update: {
    Opened: ($) =>
      $.evolve({ open: true, text: formatDayInput($.props.date) })
        .run(focusRef(Field))
        .run(focusSelected(Field)),
    Closed: ($, { save }) => {
      if (!$.model.open) return $.model
      const closed = $.evolve({ open: false })
      const day = parseDayInput($.model.text, $.props.date)
      return save && day && day !== $.props.date ? closed.emit(InlineDateEvents.Changed({ day })) : closed
    },
    Typed: ($, { text }) => $.evolve({ text }),
    Picked: ($, { day }) => {
      const closed = $.evolve({ open: false })
      return day !== $.props.date ? closed.emit(InlineDateEvents.Changed({ day })) : closed
    },
  },
  view: (h, model) => {
    const { date, disabled } = h.props
    const draft = (model.open && parseDayInput(model.text, date)) || date
    return Popover(h, {
      id: "date",
      overlay: model.open ? { id: "date", sub: null } : null,
      onOverlay: (overlay) => (overlay ? Message.Opened() : Message.Closed({ save: true })),
      onClose: (reason) => Message.Closed({ save: reason !== "escape-key" }),
      trigger: h.button
        .attrs({ type: "button", title: formatDayLong(date) })
        .disabled(disabled)
        .class("num text-left text-[12px] text-muted")
        .children(formatDayShort(date)),
      children: model.open
        ? [
            h.div.class("border-b border-line p-2.5").children(
              Input(h, "num")
                .ref(Field)
                .onMount(FocusSelectOnMount({}))
                .attrs({ "aria-label": "Date", inputmode: "numeric", placeholder: "jj/mm/aaaa" })
                .value(model.text)
                .on("input", ({ value }) => Message.Typed({ text: value }))
                .on("keydown", ({ key }) => (key === "Enter" ? Message.Closed({ save: true }) : undefined), { preventDefault: true }),
            ),
            // Keyed by month: a typed date in another month shows that month.
            Calendar(h, { key: `calendar-${monthOf(draft)}`, props: { value: draft }, onEmit: ({ day }) => Message.Picked({ day }) }),
          ]
        : null,
    })
  },
})
