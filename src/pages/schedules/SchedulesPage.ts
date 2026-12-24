import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { AppContext } from "#components/app-context"
import { Check, MoreHorizontal, Pencil, Plus, SkipForward, Sparkles } from "#components/icons"
import { ContextMenu, Menu, type MenuEntry, Overlay, type RowTrigger } from "#components/overlays"
import { dataOf } from "#components/pickers"
import { ScheduleDialog, ScheduleInitial } from "#components/schedule-dialog"
import { Fab, PageHeader } from "#components/shell"
import { toast } from "#components/toast"
import { Button, Chip, EmptyState, ErrorState, Icon, IconButton, Kpi, Money, SectionTitle, SkeletonRows } from "#components/ui"
import { PostSchedule, RefreshData, SkipSchedule } from "#data/commands"
import { GetSchedules, GetScheduleSuggestions } from "#data/queries"
import type { ScheduleItem, ScheduleSuggestion } from "#data/types"
import { formatDayNear, formatMonthLong, monthOf } from "#domain/dates"
import { formatMoney } from "#domain/money"
import { describeRecurrence, periodDays } from "#domain/recurrence"
import { dto } from "#domain/rpc"

const Dialog = Schema.NullOr(
  Schema.Union([
    // Carries the schedule: deleting it from the dialog refreshes the list without it before the dialog closes.
    Schema.Struct({ kind: Schema.Literal("edit"), schedule: dto<ScheduleItem>() }),
    Schema.Struct({ kind: Schema.Literal("create"), initial: ScheduleInitial }),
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
  reads: { app: AppContext },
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
        // The floating button does it on a phone.
        right: h.reads.app.mobile ? null : Button(h, { icon: Plus }).on("click", create({})).children("Nouvelle échéance"),
      }),
      AsyncResult.isSuccess(h.queries.schedules) || schedules.length > 0
        ? body(h, m, { schedules, suggestions, create, ...h.reads.app })
        : AsyncResult.isFailure(h.queries.schedules)
          ? ErrorState(h, { onRetry: Message.Retried(), class: "px-5 py-4" })
          : SkeletonRows(h, { rows: 6 }),
      Fab(h, { label: "Ajouter une échéance", onClick: create({}), inHeader: true }),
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
  options: {
    readonly schedules: ReadonlyArray<ScheduleItem>
    readonly suggestions: ReadonlyArray<ScheduleSuggestion>
    readonly create: (initial: ScheduleInitial) => Message
    readonly today: string
    readonly mobile: boolean
  },
) => {
  const { schedules, suggestions, create, today } = options
  const active = schedules.filter((s) => s.active)
  const ended = schedules.filter((s) => !s.active)
  // A one-off has an infinite period, so it adds nothing to the monthly total.
  const monthlyTotal = active.filter((s) => s.amount < 0).reduce((sum, s) => sum + (s.amount * (365.25 / 12)) / periodDays(s.recurrence), 0)
  const committed = active.filter((s) => s.amount < 0).reduce((sum, s) => sum + (s.remaining?.total ?? 0), 0)
  const byId = new Map(schedules.map((s) => [s.id, s]))
  const row = (s: ScheduleItem, trigger: RowTrigger) => scheduleRow(h, s, { ...m, mobile: options.mobile, today, trigger })
  const month = monthOf(today)
  const overdue = active.filter((s) => s.overdue)
  const thisMonth = active.filter((s) => !s.overdue && monthOf(s.nextDate) === month)
  const later = active.filter((s) => !s.overdue && monthOf(s.nextDate) > month)
  const section = (title: string, list: ReadonlyArray<ScheduleItem>, trigger: RowTrigger) =>
    list.length === 0
      ? null
      : h.section
          .key(title)
          .attr("aria-label", title)
          .class("contents")
          .children(
            SectionTitle(
              h,
              title,
              Money(
                h,
                list.reduce((sum, s) => sum + s.amount, 0),
                { sign: "always", class: "text-[13px] text-muted" },
              ),
            ),
            list.map((s) => row(s, trigger)),
          )
  return ContextMenu(h, {
    id: "schedules",
    overlay: m.overlay,
    onOverlay: (overlay) => Message.ChangedOverlay({ overlay }),
    itemsFor: (id) => {
      const s = byId.get(id)
      return s ? scheduleActions(s, m.busy !== null) : []
    },
    rows: (trigger) =>
      h.div.class("max-w-[960px]").children(
        active.length > 0
          ? h.div
              .class("flex flex-wrap gap-x-12 gap-y-3 px-5 pb-1 pt-5 max-md:pt-1")
              .children(
                Kpi(h, { id: "monthly", size: "lg", label: "Dépenses récurrentes par mois", value: formatMoney(Math.round(monthlyTotal)) }),
                committed > 0 ? Kpi(h, { id: "committed", size: "lg", label: "Engagements restants", value: formatMoney(-committed) }) : null,
              )
          : null,
        active.length === 0 && suggestions.length === 0
          ? EmptyState(h, {
              title: "Aucune échéance. Ajoute tes prélèvements (loyer, abonnements, assurances) pour les voir dans la prévision.",
              action: Button(h, { variant: "primary" }).on("click", create({})).children("Nouvelle échéance"),
            })
          : null,
        section("En retard", overdue, trigger),
        section("Ce mois-ci", thisMonth, trigger),
        section(overdue.length + thisMonth.length > 0 ? "Ensuite" : "À venir", later, trigger),
        suggestions.length > 0
          ? h.div.class("contents").children(
              SectionTitle(
                h,
                h.span.class("flex items-center gap-2").children(Icon(h, Sparkles, { size: 14, class: "text-accent-fg" }), " Prélèvements récurrents détectés"),
              ),
              suggestions.map((c) =>
                h.div
                  .key(`${c.payeeId}-${c.accountId}`)
                  .class(
                    "grid grid-cols-[minmax(0,1fr)_160px_120px_110px] items-center gap-3 border-t border-line-subtle px-5 py-2.5 max-md:grid-cols-[minmax(0,1fr)_auto]",
                  )
                  .children(
                    h.span
                      .class("flex min-w-0 flex-col")
                      .children(
                        h.span.class("truncate").attr("title", c.payeeName).children(c.payeeName),
                        h.span
                          .class("text-[13px] text-muted md:hidden")
                          .children(`${formatMoney(c.amount, { sign: "always" })} · ${describeRecurrence(c.recurrence)}`),
                        h.span
                          .class("text-[12px] text-faint")
                          .children(
                            `${c.occurrences} fois depuis ${formatDayNear(c.firstDate, today)} · ${c.accountName}${c.categoryName ? ` · ${c.categoryName}` : ""}`,
                          ),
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
        ended.length > 0
          ? h.div.class("contents").children(
              SectionTitle(h, "Terminées"),
              ended.map((s) => row(s, trigger)),
            )
          : null,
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

const dueActions = (h: H, s: ScheduleItem, busy: Busy, size: "sm" | "md") => [
  Button(h, { size, variant: "ghost", loading: busy?.id === s.id && busy.action === "skip", disabled: busy !== null })
    .on("click", Message.Skipped({ id: s.id }))
    .children("Passer"),
  Button(h, { size, loading: busy?.id === s.id && busy.action === "post", disabled: busy !== null })
    .on("click", Message.Posted({ id: s.id }))
    .children("Enregistrer"),
]

const scheduleRow = (
  h: H,
  s: ScheduleItem,
  options: { readonly overlay: Overlay; readonly busy: Busy; readonly mobile: boolean; readonly today: string; readonly trigger: RowTrigger },
) => {
  const { busy } = options
  const name = s.name ?? s.payeeName ?? "Échéance"
  return options.trigger(
    h.div
      .key(s.id)
      .attrs({ "data-testid": "schedule-row", tabindex: "-1" })
      .class(
        "grid grid-cols-[104px_minmax(0,1fr)_170px_120px_190px] items-center gap-3 border-b border-line-subtle px-5 py-2 hover:bg-hover data-[popup-open]:bg-hover max-md:min-h-16 max-md:grid-cols-[68px_minmax(0,1fr)_auto_auto] max-md:gap-2 max-md:pr-2",
        !s.active && "text-muted",
      )
      .children(
        h.span.class("num text-[12px]", s.overdue ? "text-warning" : "text-muted").children(formatDayNear(s.nextDate, options.today)),
        h.button
          .attr("type", "button")
          .class("flex min-w-0 flex-col text-left max-md:min-h-[44px] max-md:justify-center")
          .on("click", Message.OpenedDialog({ dialog: { kind: "edit", schedule: s } }))
          .children(
            h.span.class("truncate font-medium").attr("title", name).children(name),
            h.span.class("truncate text-[12px] text-faint").children(`${s.recurrenceLabel} · ${s.accountName}`),
            s.remaining
              ? h.span
                  .class("truncate text-[12px] text-faint")
                  .children(
                    `reste ${s.remaining.count} × ${formatMoney(Math.abs(s.amount))} = ${formatMoney(s.remaining.total)} · jusqu'en ${formatMonthLong(monthOf(s.remaining.until)).toLowerCase()}`,
                  )
              : null,
          ),
        options.mobile
          ? null
          : h.span.children(
              s.categoryName ? Chip(h).children(s.categoryName) : Chip(h, "warning").children("Sans catégorie"),
              s.autoPost ? h.span.class("ml-2 text-[11px] text-faint").children("auto") : null,
            ),
        Money(h, s.amount, { class: "text-right text-[12px] max-md:text-[14px]", colored: true, sign: "always" }),
        options.mobile
          ? Menu(h, {
              id: `row:${s.id}`,
              overlay: options.overlay,
              onOverlay: (overlay) => Message.ChangedOverlay({ overlay }),
              trigger: IconButton(h, { label: `Actions de ${name}`, icon: MoreHorizontal }),
              items: scheduleActions(s, busy !== null),
            })
          : h.span.class("flex justify-end gap-1.5").children(s.active ? dueActions(h, s, busy, "sm") : null),
        // Late ones wait for an answer: on a phone, their two actions show without opening the menu.
        options.mobile && s.active && s.overdue
          ? h.span.class("col-span-full flex justify-end gap-2 pb-1.5 pr-3").children(dueActions(h, s, busy, "md"))
          : null,
      ),
    s.id,
  )
}
