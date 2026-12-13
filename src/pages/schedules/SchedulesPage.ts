import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Check, Pencil, Plus, SkipForward, Sparkles } from "#components/icons"
import { ContextMenu, type MenuEntry, Overlay, type RowTrigger } from "#components/overlays"
import { dataOf } from "#components/pickers"
import { ScheduleDialog, ScheduleInitial } from "#components/schedule-dialog"
import { PageHeader } from "#components/shell"
import { toast } from "#components/toast"
import { Button, Chip, EmptyState, ErrorState, Icon, Money, SectionTitle, SkeletonRows } from "#components/ui"
import { PostSchedule, RefreshData, SkipSchedule } from "#data/commands"
import { GetSchedules, GetScheduleSuggestions } from "#data/queries"
import type { ScheduleItem, ScheduleSuggestion } from "#data/types"
import { formatDayShort, formatMonthLong, monthOf } from "#domain/dates"
import { formatMoney } from "#domain/money"
import { describeRecurrence, periodDays } from "#domain/recurrence"
import { dto } from "#domain/rpc"

const Dialog = Schema.NullOr(
  Schema.Union([
    // Carries the schedule: deleting it from the dialog refreshes the list without it before the dialog closes.
    Schema.Struct({ kind: Schema.Literal("edit"), schedule: dto<ScheduleItem>() }), Schema.Struct({ kind: Schema.Literal("create"), initial: ScheduleInitial }),
  ]),
)

const Message = UiSchema.TaggedEnum({
  OpenedDialog: { dialog: Dialog },
  ClosedDialog: {},
  ChangedOverlay: { overlay: Overlay },
  Posted: { id: Schema.String },
  Skipped: { id: Schema.String },
  Done: { message: Schema.NullOr(Schema.String) },
  Retried: {},
})
type Message = typeof Message.Type

/** The recurring operations, the ones detected in the history, then those that ended. */
export const SchedulesPage = Html.component({
  name: "SchedulesPage",
  model: Schema.Struct({
    dialog: Dialog,
    overlay: Overlay,
    /** The schedule whose next occurrence is being booked or skipped. */
    busy: Schema.NullOr(Schema.Struct({ id: Schema.String, action: Schema.Literals(["post", "skip"]) })),
  }),
  message: Message,
  queries: {
    schedules: { query: GetSchedules, args: () => ({}) },
    suggestions: { query: GetScheduleSuggestions, args: () => ({}) },
  },
}).make({
  init: () => ({ dialog: null, overlay: null, busy: null }),
  update: {
    OpenedDialog: ($, { dialog }) => $.evolve({ dialog, overlay: null }),
    ClosedDialog: ($) => $.evolve({ dialog: null }),
    ChangedOverlay: ($, { overlay }) => $.evolve({ overlay }),
    Posted: ($, { id }) =>
      $.model.busy
        ? $.model
        : $.evolve({ busy: { id, action: "post" }, overlay: null }).run(
            PostSchedule.make({ id }).pipe(
              Command.match({ onSuccess: () => Message.Done({ message: "Opération enregistrée" }), onFailure: () => Message.Done({ message: null }) }),
            ),
          ),
    Skipped: ($, { id }) =>
      $.model.busy
        ? $.model
        : $.evolve({ busy: { id, action: "skip" }, overlay: null }).run(
            SkipSchedule.make({ id }).pipe(
              Command.match({ onSuccess: () => Message.Done({ message: "Échéance passée" }), onFailure: () => Message.Done({ message: null }) }),
            ),
          ),
    Done: ($, { message }) => {
      const next = $.evolve({ busy: null })
      return message === null ? next : next.run(toast(message))
    },
    Retried: ($) => $.run(RefreshData.make({ kinds: ["schedules"] })),
  },
  view: (h, m) => {
    const create = (initial: ScheduleInitial) => Message.OpenedDialog({ dialog: { kind: "create", initial } })
    const suggestions = dataOf(h.queries.suggestions) ?? []
    const schedules = dataOf(h.queries.schedules) ?? []
    const dialog = m.dialog
    const editing = dialog?.kind === "edit" ? (schedules.find((s) => s.id === dialog.schedule.id) ?? dialog.schedule) : null
    return h.div.class("contents").children(
      PageHeader(h, {
        title: "Échéances",
        right: Button(h, { icon: Plus }).on("click", create({})).children("Nouvelle échéance"),
      }),
      AsyncResult.isSuccess(h.queries.schedules) || schedules.length > 0
        ? body(h, m, schedules, suggestions, create)
        : AsyncResult.isFailure(h.queries.schedules)
          ? ErrorState(h, { onRetry: Message.Retried(), class: "px-5 py-4" })
          : SkeletonRows(h, { rows: 6 }),
      editing
        ? ScheduleDialog(h, { key: `edit:${editing.id}`, props: { schedule: editing }, onEmit: () => Message.ClosedDialog() })
        : dialog?.kind === "create"
          ? ScheduleDialog(h, { key: "create", props: { schedule: null, initial: dialog.initial }, onEmit: () => Message.ClosedDialog() })
          : null,
    )
  },
})

type H = Html.H<Message>

const body = (
  h: H,
  m: { readonly overlay: Overlay; readonly busy: Busy },
  schedules: ReadonlyArray<ScheduleItem>,
  suggestions: ReadonlyArray<ScheduleSuggestion>,
  create: (initial: ScheduleInitial) => Message,
) => {
  const active = schedules.filter((s) => s.active)
  const ended = schedules.filter((s) => !s.active)
  // A one-off has an infinite period, so it adds nothing to the monthly total.
  const monthlyTotal = active.filter((s) => s.amount < 0).reduce((sum, s) => sum + (s.amount * (365.25 / 12)) / periodDays(s.recurrence), 0)
  const committed = active.filter((s) => s.amount < 0).reduce((sum, s) => sum + (s.remaining?.total ?? 0), 0)
  const byId = new Map(schedules.map((s) => [s.id, s]))
  const row = (s: ScheduleItem, trigger: RowTrigger) => scheduleRow(h, s, m.busy, trigger)
  return ContextMenu(h, {
    id: "schedules",
    overlay: m.overlay,
    onOverlay: (overlay) => Message.ChangedOverlay({ overlay }),
    itemsFor: (id) => {
      const s = byId.get(id)
      return s ? scheduleActions(s, m.busy !== null) : []
    },
    rows: (trigger) =>
      h.div.class("contents").children(
        active.length > 0
          ? h.div.class("flex flex-wrap items-baseline gap-x-10 gap-y-2 border-b border-line px-5 py-4").children(
              h.span
                .class("flex items-baseline gap-3")
                .children(Money(h, Math.round(monthlyTotal), { class: "text-[24px]" }), h.span.class("text-muted").children("de dépenses récurrentes par mois")),
              committed > 0
                ? h.span
                    .class("flex items-baseline gap-3")
                    .children(Money(h, -committed, { class: "text-[24px]" }), h.span.class("text-muted").children("d'engagements restants"))
                : null,
            )
          : null,
        active.length === 0 && suggestions.length === 0
          ? EmptyState(h, {
              title: "Aucune échéance. Ajoute tes prélèvements (loyer, abonnements, assurances) pour les voir dans la prévision.",
              action: Button(h, { variant: "primary" }).on("click", create({})).children("Nouvelle échéance"),
            })
          : null,
        active.map((s) => row(s, trigger)),
        suggestions.length > 0
          ? h.div.class("contents").children(
              SectionTitle(h, h.span.class("flex items-center gap-2").children(Icon(h, Sparkles, { size: 14, class: "text-accent-fg" }), " Prélèvements récurrents détectés")),
              suggestions.map((c) =>
                h.div
                  .key(`${c.payeeId}-${c.accountId}`)
                  .class(
                    "grid grid-cols-[minmax(0,1fr)_160px_120px_110px] items-center gap-3 border-t border-line-subtle px-5 py-2.5 max-md:grid-cols-[minmax(0,1fr)_auto]",
                  )
                  .children(
                    h.span.class("flex min-w-0 flex-col").children(
                      h.span.class("truncate").attr("title", c.payeeName).children(c.payeeName),
                      h.span
                        .class("text-[12px] text-faint")
                        .children(`${c.occurrences} fois depuis ${formatDayShort(c.firstDate)} · ${c.accountName}${c.categoryName ? ` · ${c.categoryName}` : ""}`),
                    ),
                    h.span.class("text-muted max-md:hidden").children(describeRecurrence(c.recurrence)),
                    Money(h, c.amount, { class: "text-right text-[12px] max-md:hidden", colored: true }),
                    Button(h, { size: "sm" })
                      .on(
                        "click",
                        create({
                          name: c.payeeName,
                          payee: { kind: "id", id: c.payeeId, name: c.payeeName },
                          accountId: c.accountId,
                          categoryId: c.categoryId,
                          amount: c.amount,
                          startDate: c.nextDate,
                          recurrence: c.recurrence,
                        }),
                      )
                      .children("Ajouter"),
                  ),
              ),
            )
          : null,
        ended.length > 0 ? h.div.class("contents").children(SectionTitle(h, "Terminées"), ended.map((s) => row(s, trigger))) : null,
      ),
  })
}

const scheduleActions = (s: ScheduleItem, busy: boolean): ReadonlyArray<MenuEntry<Message>> => [
  { label: "Modifier…", icon: Pencil, msg: Message.OpenedDialog({ dialog: { kind: "edit", schedule: s } }) },
  ...(s.active
    ? [
        { label: "Enregistrer", icon: Check, msg: Message.Posted({ id: s.id }), disabled: busy },
        { label: "Passer", icon: SkipForward, msg: Message.Skipped({ id: s.id }), disabled: busy },
      ]
    : []),
]

type Busy = { readonly id: string; readonly action: "post" | "skip" } | null

const scheduleRow = (h: H, s: ScheduleItem, busy: Busy, trigger: RowTrigger) => {
  const name = s.name ?? s.payeeName ?? "Échéance"
  return trigger(
    h.div
      .key(s.id)
      .attrs({ "data-testid": "schedule-row", tabindex: "-1" })
      .class(
        "grid grid-cols-[90px_minmax(0,1fr)_170px_120px_190px] items-center gap-3 border-b border-line-subtle px-5 py-2 hover:bg-hover data-[popup-open]:bg-hover max-md:grid-cols-[minmax(0,1fr)_auto]",
        !s.active && "text-muted",
      )
      .children(
        h.span.class("num text-[12px] text-muted max-md:hidden").children(s.overdue ? h.span.class("text-warning").children("en retard") : formatDayShort(s.nextDate)),
        h.button
          .attr("type", "button")
          .class("flex min-w-0 flex-col text-left")
          .on("click", Message.OpenedDialog({ dialog: { kind: "edit", schedule: s } }))
          .children(
            h.span.class("truncate font-medium").attr("title", name).children(name),
            h.span
              .class("truncate text-[12px] text-faint")
              .children(`${s.recurrenceLabel} · ${s.accountName}`, h.span.class("md:hidden").children(` · ${formatDayShort(s.nextDate)}`)),
            s.remaining
              ? h.span
                  .class("truncate text-[12px] text-faint")
                  .children(
                    `reste ${s.remaining.count} × ${formatMoney(Math.abs(s.amount))} = ${formatMoney(s.remaining.total)} · jusqu'en ${formatMonthLong(monthOf(s.remaining.until)).toLowerCase()}`,
                  )
              : null,
          ),
        h.span
          .class("max-md:hidden")
          .children(
            s.categoryName ? Chip(h).children(s.categoryName) : Chip(h, "warning").children("Sans catégorie"),
            s.autoPost ? h.span.class("ml-2 text-[11px] text-faint").children("auto") : null,
          ),
        Money(h, s.amount, { class: "text-right text-[12px]", colored: true }),
        h.span.class("flex justify-end gap-1.5 max-md:hidden").children(
          s.active
            ? [
                Button(h, { size: "sm", variant: "ghost", loading: busy?.id === s.id && busy.action === "skip", disabled: busy !== null })
                  .on("click", Message.Skipped({ id: s.id }))
                  .children("Passer"),
                Button(h, { size: "sm", loading: busy?.id === s.id && busy.action === "post", disabled: busy !== null }).on("click", Message.Posted({ id: s.id })).children("Enregistrer"),
              ]
            : null,
        ),
      ),
    s.id,
  )
}
