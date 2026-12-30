import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import type { Html } from "effect/ui/html"
import { amountInput, formatMoney, parseAmount } from "#domain/money"
import { Plus, Trash2 } from "./icons.ts"
import { CategoryPicker } from "./pickers.ts"
import { Button, IconButton, Input } from "./ui.ts"

const SplitLine = Schema.Struct({ key: Schema.Number, amount: Schema.String, categoryId: Schema.NullOr(Schema.String), notes: Schema.String })

/** The split lines of a form, as typed. No line means the operation is not split. */
export const SplitFields = { lines: Schema.Array(SplitLine), nextKey: Schema.Number }
const Split = Schema.Struct(SplitFields)
type Split = typeof Split.Type

export const SplitChange = UiSchema.TaggedEnum({
  Started: { categoryId: Schema.NullOr(Schema.String) },
  Changed: {
    key: Schema.Number,
    amount: Schema.optional(Schema.String),
    categoryId: Schema.optional(Schema.NullOr(Schema.String)),
    notes: Schema.optional(Schema.String),
  },
  Removed: { key: Schema.Number },
  Added: {},
  Cancelled: {},
})
export type SplitChange = typeof SplitChange.Type

/** How the lines stand against `total`, in cents and with the same sign convention as the lines. */
export const splitState = (lines: Split["lines"], total: number | null) => {
  const amounts = lines.map((l) => parseAmount(l.amount))
  const remaining = (total ?? 0) - amounts.reduce<number>((sum, a) => sum + (a ?? 0), 0)
  const splitting = lines.length > 0
  return {
    splitting,
    remaining,
    valid: !splitting || (lines.length >= 2 && total !== null && remaining === 0 && amounts.every((a) => a !== null)),
  }
}

/** The lines as the server takes them. `sign` is -1 for a form that types an expense as a positive amount. */
export const splitInputs = (lines: Split["lines"], sign: 1 | -1 = 1) =>
  lines.map((l) => ({ amount: sign * (parseAmount(l.amount) ?? 0), categoryId: l.categoryId, notes: l.notes.trim() || null }))

export const changeSplit = ({ lines, nextKey }: Split, change: SplitChange, total: number | null): Split => {
  switch (change._tag) {
    case "Started":
      return {
        lines: [
          { key: nextKey, amount: amountInput(total ?? 0), categoryId: change.categoryId, notes: "" },
          { key: nextKey + 1, amount: "0", categoryId: null, notes: "" },
        ],
        nextKey: nextKey + 2,
      }
    case "Changed":
      return {
        lines: lines.map((l) =>
          l.key !== change.key
            ? l
            : {
                ...l,
                ...(change.amount !== undefined ? { amount: change.amount } : {}),
                ...(change.categoryId !== undefined ? { categoryId: change.categoryId } : {}),
                ...(change.notes !== undefined ? { notes: change.notes } : {}),
              },
        ),
        nextKey,
      }
    case "Removed":
      return { lines: lines.filter((l) => l.key !== change.key), nextKey }
    case "Added":
      return {
        lines: [...lines, { key: nextKey, amount: amountInput(splitState(lines, total).remaining), categoryId: null, notes: "" }],
        nextKey: nextKey + 1,
      }
    case "Cancelled":
      return { lines: [], nextKey }
  }
}

/** The lines of a split operation, with what is left to spread over them. */
export const SplitLines = <M>(
  h: Html.H<M>,
  options: {
    readonly lines: Split["lines"]
    readonly total: number | null
    readonly onChange: (change: SplitChange) => M
    /** Why the operation can't be split as it stands, shown in place of the balance. */
    readonly blocked?: string | null
    readonly available?: Readonly<Record<string, number>>
  },
) => {
  const { lines, onChange, blocked } = options
  const { remaining } = splitState(lines, options.total)
  return [
    h.div.class("mb-2 flex items-center justify-between gap-3").children(
      h.span.class("font-medium").children("Ventilation"),
      h.span
        .attr("aria-live", "polite")
        .class("text-[12px]", !blocked && "num", blocked || remaining !== 0 ? "text-warning" : "text-muted")
        .children(blocked ?? (remaining === 0 ? "Équilibrée" : `Reste ${formatMoney(remaining)} à répartir`)),
    ),
    h.div.class("flex flex-col gap-2").children(
      lines.map((line, i) =>
        h.div
          .key(String(line.key))
          .class("grid grid-cols-[110px_minmax(0,1fr)_minmax(0,1fr)_32px] items-center gap-2 max-md:grid-cols-[90px_minmax(0,1fr)_32px]")
          .children(
            Input(h, "num text-right")
              .attrs({ inputmode: "decimal", "aria-label": `Montant ligne ${i + 1}` })
              .value(line.amount)
              .on("input", ({ value }) => onChange(SplitChange.Changed({ key: line.key, amount: value }))),
            CategoryPicker(h, {
              key: `line-${line.key}`,
              props: { value: line.categoryId, ...(options.available ? { available: options.available } : {}) },
              onEmit: ({ value }) => onChange(SplitChange.Changed({ key: line.key, categoryId: value })),
            }),
            Input(h, "max-md:hidden")
              .attrs({ placeholder: "Note" })
              .value(line.notes)
              .on("input", ({ value }) => onChange(SplitChange.Changed({ key: line.key, notes: value }))),
            IconButton(h, { label: "Retirer la ligne", icon: Trash2, iconSize: 13 }).on("click", onChange(SplitChange.Removed({ key: line.key }))),
          ),
      ),
    ),
    h.div
      .class("mt-2 flex gap-2")
      .children(
        Button(h, { size: "sm", variant: "ghost", icon: Plus }).on("click", onChange(SplitChange.Added())).children("Ajouter une ligne"),
        Button(h, { size: "sm", variant: "ghost" }).on("click", onChange(SplitChange.Cancelled())).children("Annuler la ventilation"),
      ),
  ]
}
