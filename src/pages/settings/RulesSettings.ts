import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { ArrowDown, ArrowUp, MoreHorizontal, Pencil, Play, Plus, Sparkles, Trash2 } from "#components/icons"
import { Confirm, ContextMenu, Menu, type MenuEntry, Overlay, type RowTrigger } from "#components/overlays"
import { dataOf } from "#components/pickers"
import { RuleEditor, ruleNames } from "#components/rule-editor"
import { PageHeader } from "#components/shell"
import { toast } from "#components/toast"
import { Button, Chip, cx, EmptyState, ErrorState, Icon, IconButton, revealOnHover, SectionTitle, SkeletonRows, Switch } from "#components/ui"
import { act, ApplyRule, CreateRule, DeleteRule, fire, RefreshData, ReorderRules, UpdateRule } from "#data/commands"
import { GetAccounts, GetCategories, GetPayeeNames, GetRules, GetRuleSuggestions } from "#data/queries"
import type { RuleItem, RuleSuggestionItem } from "#data/types"
import { dto } from "#domain/rpc"
import { describeRule, type RuleNames } from "#domain/rules"
import { count, plural } from "#domain/text"

const Editing = Schema.NullOr(Schema.Union([Schema.Literal("new"), dto<RuleItem>()]))

const Message = UiSchema.TaggedEnum({
  Retried: {},
  ChangedOverlay: { overlay: Overlay },
  OpenedEditor: { editing: Editing },
  ClosedEditor: {},
  Moved: { id: Schema.String, delta: Schema.Number },
  Toggled: { id: Schema.String, enabled: Schema.Boolean },
  Applied: { id: Schema.String },
  AppliedDone: { updated: Schema.Number },
  AskedDelete: { id: Schema.NullOr(Schema.String) },
  ConfirmedDelete: {},
  Deleted: {},
  CreatedSuggested: { payeeName: Schema.String, categoryId: Schema.String },
  CreatedDone: { applied: Schema.Number },
})
type Message = typeof Message.Type
type H = Html.H<Message>

/** The rules that categorize and rename operations as they arrive, and the ones the history suggests. */
export const RulesSettings = Html.component({
  name: "RulesSettings",
  model: Schema.Struct({
    overlay: Overlay,
    editing: Editing,
    deleting: Schema.NullOr(Schema.String),
    /** The payee of the suggestion being turned into a rule, for its button's spinner. */
    creating: Schema.NullOr(Schema.String),
  }),
  message: Message,
  queries: {
    rules: { query: GetRules, args: () => ({}) },
    suggestions: { query: GetRuleSuggestions, args: () => ({}) },
    categories: { query: GetCategories, args: () => ({}) },
    payees: { query: GetPayeeNames, args: () => ({}) },
    accounts: { query: GetAccounts, args: () => ({}) },
  },
}).make({
  init: () => ({ overlay: null, editing: null, deleting: null, creating: null }),
  update: {
    Retried: ($) => $.run(RefreshData.make({ kinds: ["rules"] })),
    ChangedOverlay: ($, { overlay }) => $.evolve({ overlay }),
    OpenedEditor: ($, { editing }) => $.evolve({ editing, overlay: null }),
    ClosedEditor: ($) => $.evolve({ editing: null }),
    Moved: ($, { id, delta }) => {
      const ids = (dataOf($.queries.rules) ?? []).map((r) => r.id)
      const from = ids.indexOf(id)
      const to = from + delta
      if (from < 0 || to < 0 || to >= ids.length) return $.model
      ids.splice(from, 1)
      ids.splice(to, 0, id)
      return $.evolve({ overlay: null }).run(fire(ReorderRules.make({ ids })))
    },
    Toggled: ($, { id, enabled }) => {
      const rule = dataOf($.queries.rules)?.find((r) => r.id === id)
      if (!rule) return $.model
      const { conditionsOp, conditions, actions, origin } = rule
      return $.run(fire(UpdateRule.make({ id, rule: { conditionsOp, conditions, actions, origin, enabled } })))
    },
    Applied: ($, { id }) =>
      $.evolve({ overlay: null }).run(ApplyRule.make({ id }).pipe(act((updated) => Message.AppliedDone({ updated }), { awaitRefresh: false }))),
    AppliedDone: ($, { updated }) => $.run(toast(`${count(updated, "opération")} ${plural(updated, "mise")} à jour`)),
    AskedDelete: ($, { id }) => $.evolve({ deleting: id, overlay: null }),
    ConfirmedDelete: ($) => {
      const id = $.model.deleting
      return id === null ? $.model : $.evolve({ deleting: null }).run(DeleteRule.make({ id }).pipe(act(() => Message.Deleted(), { awaitRefresh: false })))
    },
    Deleted: ($) => $.run(toast("Règle supprimée")),
    CreatedSuggested: ($, { payeeName, categoryId }) =>
      $.evolve({ creating: payeeName }).run(
        CreateRule.make({
          rule: {
            conditionsOp: "and",
            conditions: [{ field: "payee", op: "is", value: payeeName }],
            actions: [{ type: "set_category", categoryId }],
            origin: "suggested",
          },
          applyNow: true,
        }).pipe(act(({ applied }) => Message.CreatedDone({ applied }))),
      ),
    CreatedDone: ($, { applied }) =>
      $.evolve({ creating: null }).run(toast(applied ? `Règle créée · ${count(applied, "opération")} ${plural(applied, "catégorisée")}` : "Règle créée")),
  },
  view: (h, m) => {
    const rules = dataOf(h.queries.rules)
    const suggestions = (dataOf(h.queries.suggestions) ?? []).slice(0, 8)
    const names = ruleNames(dataOf(h.queries.categories) ?? [], dataOf(h.queries.payees) ?? [], dataOf(h.queries.accounts) ?? [])
    return h.div.class("contents").children(
      PageHeader(h, {
        fromMore: true,
        title: "Réglages",
        crumb: "Règles",
        right: Button(h, { icon: Plus })
          .on("click", Message.OpenedEditor({ editing: "new" }))
          .children("Nouvelle règle"),
      }),
      h.p
        .class("max-w-[760px] px-5 pt-4 text-muted")
        .children(
          "Les règles catégorisent et renomment les opérations à leur arrivée (saisie, import). Elles s'appliquent dans l'ordre : pour chaque champ, la première règle qui correspond l'emporte.",
        ),
      suggestions.length > 0
        ? [
            SectionTitle(
              h,
              h.span
                .class("flex items-center gap-2")
                .children(Icon(h, Sparkles, { size: 14, class: "text-accent-fg" }), "Suggestions tirées de ton historique"),
            ),
            h.div.class("mb-2").children(suggestions.map((s) => suggestionRow(h, s, names, m.creating))),
          ]
        : null,
      SectionTitle(h, "Règles actives"),
      !rules
        ? h.queries.rules._tag === "Failure"
          ? ErrorState(h, { onRetry: Message.Retried(), class: "px-5 py-4" })
          : SkeletonRows(h, { rows: 5 })
        : rules.length === 0
          ? EmptyState(h, { title: "Aucune règle. Crée-en une, ou utilise « Toujours catégoriser ainsi » depuis une opération." })
          : ContextMenu(h, {
              id: "rules",
              overlay: m.overlay,
              onOverlay: (overlay) => Message.ChangedOverlay({ overlay }),
              itemsFor: (id) => {
                const i = rules.findIndex((r) => r.id === id)
                return i < 0 ? [] : [...moveEntries(id, i, rules.length), { separator: true }, ...ruleActions(rules[i]!)]
              },
              rows: (trigger) => h.div.children(rules.map((rule, i) => ruleRow(h, rule, i, rules.length, names, m.overlay, trigger))),
            }),
      m.editing
        ? RuleEditor(h, {
            key: m.editing === "new" ? "new-rule" : `rule:${m.editing.id}`,
            props: { rule: m.editing === "new" ? null : m.editing },
            onEmit: () => Message.ClosedEditor(),
          })
        : null,
      Confirm(h, {
        key: "confirm-delete-rule",
        open: m.deleting !== null,
        onClose: Message.AskedDelete({ id: null }),
        onConfirm: Message.ConfirmedDelete(),
        title: "Supprimer cette règle ?",
      }),
    )
  },
})

const suggestionRow = (h: H, s: RuleSuggestionItem, names: RuleNames, creating: string | null) =>
  h.div
    .key(`${s.payeeId}-${s.categoryId}`)
    .class("flex items-center gap-3 border-t border-line-subtle px-5 py-2")
    .children(
      h.span
        .class("flex min-w-0 flex-1 items-center gap-2")
        .children(
          h.span
            .class("flex min-w-0 max-md:flex-col")
            .children(
              h.span.class("truncate").children(`« ${s.payeeName} »`),
              h.span.class("truncate text-fg md:pl-1").children(`→ ${names.category(s.categoryId) ?? "?"}`),
            ),
          h.span
            .class("shrink-0 text-[12px] text-faint")
            .children(
              `${s.matching}/${s.total}`,
              h.span.class("max-md:hidden").children(` opérations${s.uncategorized ? ` · ${s.uncategorized} à catégoriser` : ""}`),
            ),
        ),
      Button(h, { size: "sm", loading: creating === s.payeeName })
        .on("click", Message.CreatedSuggested({ payeeName: s.payeeName, categoryId: s.categoryId }))
        .children("Créer la règle"),
    )

const moveEntries = (id: string, i: number, total: number): Array<MenuEntry<Message>> => [
  { label: "Monter", icon: ArrowUp, msg: Message.Moved({ id, delta: -1 }), disabled: i === 0 },
  { label: "Descendre", icon: ArrowDown, msg: Message.Moved({ id, delta: 1 }), disabled: i === total - 1 },
]

const ruleActions = (rule: RuleItem): Array<MenuEntry<Message>> => [
  { label: "Appliquer aux opérations non catégorisées", icon: Play, msg: Message.Applied({ id: rule.id }) },
  { label: "Modifier…", icon: Pencil, msg: Message.OpenedEditor({ editing: rule }) },
  { separator: true },
  { label: "Supprimer", danger: true, icon: Trash2, msg: Message.AskedDelete({ id: rule.id }) },
]

const ruleRow = (h: H, rule: RuleItem, i: number, total: number, names: RuleNames, overlay: Overlay, trigger: RowTrigger) => {
  const text = describeRule(rule, names)
  return trigger(
    h.div
      .key(rule.id)
      .attrs({ "data-testid": "rule-row", tabindex: "-1" })
      .class(
        cx("group flex items-center gap-3 border-t border-line-subtle px-5 py-2.5 hover:bg-hover data-[popup-open]:bg-hover", !rule.enabled && "text-muted"),
      ),
    rule.id,
  ).children(
    Switch(h, { checked: rule.enabled, label: "Activer la règle", onChange: (enabled) => Message.Toggled({ id: rule.id, enabled }) }),
    h.button
      .attr("type", "button")
      .class("flex min-w-0 flex-1 flex-col text-left")
      .on("click", Message.OpenedEditor({ editing: rule }))
      .children(
        h.span.class(cx("truncate", rule.enabled && "text-fg-2")).children(`${text.conditions},`),
        h.span.class("truncate").children(`${text.actions}.`),
      ),
    rule.origin !== "manual" ? Chip(h).children(rule.origin === "imported" ? "importée" : "suggérée") : null,
    h.span
      .class(cx("flex items-center gap-1 max-md:gap-[22px]", revealOnHover))
      .children(
        IconButton(h, { label: "Monter", icon: ArrowUp, size: "sm", iconSize: 13, disabled: i === 0 }).on("click", Message.Moved({ id: rule.id, delta: -1 })),
        IconButton(h, { label: "Descendre", icon: ArrowDown, size: "sm", iconSize: 13, disabled: i === total - 1 }).on(
          "click",
          Message.Moved({ id: rule.id, delta: 1 }),
        ),
      ),
    Menu(h, {
      id: `rule-${rule.id}`,
      overlay,
      onOverlay: (o) => Message.ChangedOverlay({ overlay: o }),
      trigger: IconButton(h, { label: "Actions", icon: MoreHorizontal, size: "sm", iconSize: 14 }),
      items: ruleActions(rule),
    }),
  )
}
