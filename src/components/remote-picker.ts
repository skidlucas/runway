import { Schema } from "effect"
import { Command, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { RemoteHit, RemoteKind, RemoteSearch } from "#data/commands"
import { ChevronDown } from "./icons.ts"
import { Popover } from "./overlays.ts"
import { CommandList, pickerTriggerClass, showActive } from "./pickers.ts"
import { Icon } from "./ui.ts"

const MIN_QUERY = 2

export const RemotePickerEvents = UiSchema.TaggedEnum({ Picked: { hit: RemoteHit } })

const Message = UiSchema.TaggedEnum({
  ChangedOpen: { open: Schema.Boolean },
  TypedQuery: { query: Schema.String },
  MovedActive: { index: Schema.Number },
  Found: { query: Schema.String, hits: Schema.Array(RemoteHit) },
  Failed: { query: Schema.String, message: Schema.String },
  Picked: { hit: RemoteHit },
})

/** Picks an entry of an outside catalog (a commune, a coin, a security) found by a search as one types. */
export const RemotePicker = Html.component({
  name: "RemotePicker",
  props: Schema.Struct({
    kind: RemoteKind,
    value: Schema.NullOr(Schema.String),
    placeholder: Schema.String,
    searchPlaceholder: Schema.String,
  }),
  model: Schema.Struct({
    open: Schema.Boolean,
    query: Schema.String,
    active: Schema.Number,
    hits: Schema.Array(RemoteHit),
    status: Schema.Literals(["idle", "searching", "done", "failed"]),
    error: Schema.String,
  }),
  message: Message,
  events: RemotePickerEvents,
}).make({
  init: () => ({ open: false, query: "", active: 0, hits: [], status: "idle", error: "" }),
  update: {
    ChangedOpen: ($, { open }) => $.evolve({ open, query: "", active: 0, hits: [], status: "idle" }),
    TypedQuery: ($, { query }) => {
      const wanted = query.trim()
      if (wanted.length < MIN_QUERY) return $.evolve({ query, active: 0, status: "idle" })
      return $.evolve({ query, active: 0, status: "searching" }).run(
        RemoteSearch.make({ kind: $.props.kind, query: wanted }).pipe(
          Command.match({
            onSuccess: (hits) => Message.Found({ query: wanted, hits: [...hits] }),
            onFailure: (error) => Message.Failed({ query: wanted, message: error }),
          }),
        ),
      )
    },
    MovedActive: ($, { index }) => $.evolve({ active: index }).run(showActive("picker", index)),
    Found: ($, { query, hits }) => (query === $.model.query.trim() ? $.evolve({ hits, status: "done" }) : $.model),
    Failed: ($, { query, message }) => (query === $.model.query.trim() ? $.evolve({ status: "failed", error: message }) : $.model),
    Picked: ($, { hit }) => $.evolve({ open: false, query: "", active: 0, hits: [], status: "idle" }).emit(RemotePickerEvents.Picked({ hit })),
  },
  view: (h, m) => {
    const { value, placeholder, searchPlaceholder } = h.props
    const note = (text: string, tone = "text-faint") => h.div.class("px-2 py-2 text-[12px]", tone).children(text)
    const status =
      m.status === "idle"
        ? note("Tape au moins 2 caractères.")
        : m.status === "searching"
          ? note("Recherche…")
          : m.status === "failed"
            ? note(m.error, "text-negative")
            : m.hits.length === 0
              ? note("Aucun résultat.")
              : undefined
    return Popover(h, {
      id: "picker",
      overlay: m.open ? { id: "picker", sub: null } : null,
      onOverlay: (overlay) => Message.ChangedOpen({ open: overlay !== null }),
      class: "w-[340px]",
      trigger: h.button
        .attr("type", "button")
        .class(pickerTriggerClass)
        .children(
          h.span.class("flex-1 truncate", !value && "text-faint").children(value ?? placeholder),
          Icon(h, ChevronDown, { size: 14, class: "shrink-0 text-faint" }),
        ),
      children: m.open
        ? CommandList(h, {
            id: "picker",
            query: m.query,
            onQuery: (query) => Message.TypedQuery({ query }),
            active: m.active,
            onActive: (index) => Message.MovedActive({ index }),
            placeholder: searchPlaceholder,
            ...(status ? { status } : {}),
            groups: [
              {
                items: m.hits.map((hit) => ({
                  key: hit.id,
                  pick: Message.Picked({ hit }),
                  children: [h.span.class("flex-1 truncate").children(hit.title), h.span.class("shrink-0 text-[12px] text-faint").children(hit.hint)],
                })),
              },
            ],
          })
        : null,
    })
  },
})
